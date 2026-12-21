import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { tx } from '../db.ts';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { nowISO, today } from '../lib/time.ts';
import { TZ_APP } from '../config.ts';
import { day, entryFields, parse, prefsSchema, tagSchema } from './model.ts';
import { categoryInput, createCategory, listCategories, removeCategory, updateCategory } from './categories.ts';
import { applySleep, asTag, createEntries, entries, one, settings, splitEntry, tags, tagUsage, reviewSuggestions, writeEntry } from './entries.ts';
import { summarize } from './stats.ts';

async function body(c: Context) {
	return c.req.json().catch(() => { throw badRequest('请求体须为 JSON'); });
}
function range(c: Context) {
	const date = c.req.query('date');
	const from = parse(day, date ?? c.req.query('from') ?? today());
	const to = parse(day, date ?? c.req.query('to') ?? from);
	const days = (Date.parse(to) - Date.parse(from))/86400000 + 1;
	if (days < 1 || days > 366) throw badRequest('查询范围须在 1 到 366 天内');
	return { from, to, days };
}

export function timeRoutes(db: DatabaseSync) {
	const r = new Hono();
	r.get('/config', (c) => c.json({ today: today(), time_zone: TZ_APP, categories: listCategories(db), settings: settings(db), tags: tags(db), tag_usage: tagUsage(db) }));
	r.put('/settings', async (c) => {
		const p = parse(prefsSchema, await body(c));
		db.prepare('UPDATE time_settings SET unit_min=?,sleep_start=?,sleep_end=? WHERE id=1').run(p.unit_min,p.sleep_start,p.sleep_end);
		return c.json(p);
	});
	r.post('/categories', async (c) => {
		const input = parse(categoryInput, await body(c));
		return c.json(tx(db, () => createCategory(db, input)), 201);
	});
	r.put('/categories/:id', async (c) => {
		const input = parse(categoryInput, await body(c));
		return c.json(tx(db, () => updateCategory(db, c.req.param('id'), input)));
	});
	r.delete('/categories/:id', (c) => c.json({ category: tx(db, () => removeCategory(db, c.req.param('id'))) }));
	r.post('/tags', async (c) => {
		const t = parse(tagSchema.omit({ id:true, archived:true }).extend({ self: z.boolean().optional(), create_only: z.boolean().optional() }), await body(c));
		if (t.kind === 'place' && t.self !== undefined) throw badRequest('只有人物可以设为自己');
		return c.json(tx(db, () => {
			const result = db.prepare('INSERT INTO time_tag(id,kind,name,description) VALUES(?,?,?,?) ON CONFLICT(kind,name) DO NOTHING')
				.run(randomUUID(),t.kind,t.name,t.description);
			const tag = asTag(db.prepare('SELECT * FROM time_tag WHERE kind=? AND name=?').get(t.kind,t.name)!);
			if (tag.archived) throw conflict('TAG_ARCHIVED', '同名标签已归档，可在设置中恢复');
			if (!result.changes && t.create_only) throw conflict('TAG_EXISTS', '已有同名标签');
			if (t.self !== undefined) {
				if (t.self) db.exec('UPDATE time_tag SET self=0 WHERE self=1');
				db.prepare('UPDATE time_tag SET self=? WHERE id=?').run(Number(t.self),tag.id);
				tag.self = t.self;
			}
			return tag;
		}));
	});
	r.patch('/tags/:id', async (c) => {
		const t = parse(z.strictObject({ name: tagSchema.shape.name.optional(), description: tagSchema.shape.description.optional(), archived: z.boolean().optional(), self: z.boolean().optional() }), await body(c));
		const id = c.req.param('id');
		tx(db, () => {
			const current = db.prepare('SELECT * FROM time_tag WHERE id=?').get(id);
			if (!current) throw notFound('标签');
			if (current.kind === 'place' && t.self !== undefined) throw badRequest('只有人物可以设为自己');
			if (t.name && db.prepare('SELECT 1 FROM time_tag WHERE kind=? AND name=? AND id<>?').get(current.kind!,t.name,id)) throw conflict('TAG_EXISTS','已有同名标签');
			if (t.self) db.exec('UPDATE time_tag SET self=0 WHERE self=1');
			db.prepare('UPDATE time_tag SET name=?,description=?,archived=?,self=? WHERE id=?')
				.run(t.name ?? current.name!,t.description ?? current.description!,Number(t.archived ?? current.archived),Number(t.self ?? current.self),id);
		});
		return c.body(null,204);
	});
	r.get('/entries', (c) => {
		const { from,to } = range(c);
		return c.json(entries(db,from,to));
	});
	r.get('/suggestions', (c) => {
		const category_id = parse(entryFields.shape.category_id,c.req.query('category_id'));
		const rows = db.prepare(`SELECT json_extract(data,'$.title') AS title FROM time_entry
			WHERE json_extract(data,'$.category_id')=? GROUP BY title ORDER BY COUNT(*) DESC, MAX(date) DESC, MAX(start_min) DESC LIMIT 10`).all(category_id);
		return c.json(rows.map((r) => r.title));
	});
	r.get('/entries/:id/review-suggestions', c => c.json(reviewSuggestions(db,one(db,c.req.param('id')))));
	r.post('/entries', async (c) => {
		const raw = await body(c);
		const inputs = parse(z.array(entryFields).min(1).max(500), Array.isArray(raw) ? raw : [raw]);
		return c.json(tx(db, () => inputs.flatMap((e) => createEntries(db,e))),201);
	});
	r.patch('/entries/:id', async (c) => {
		const raw = await body(c);
		const parsed = parse(entryFields.omit({source_ref:true}).partial(), raw);
		const patch = Object.fromEntries(Object.entries(parsed).filter(([key]) => Object.hasOwn(raw,key)));
		return c.json(tx(db, () => {
			const e = one(db,c.req.param('id'),c.req.header('If-Match'));
			const next = { ...e, ...patch, updated_at: nowISO() };
			const changed = (['happiness','meaning','location','note'] as const).some(k => next[k] !== e[k]) ||
				(['elements','people'] as const).some(k => JSON.stringify([...next[k]].sort()) !== JSON.stringify([...e[k]].sort()));
			next.reviewed_at = changed ? next.updated_at : e.reviewed_at;
			return writeEntry(db,next,true);
		}));
	});
	r.post('/entries/:id/split', async (c) => {
		const { split_at_min } = parse(z.strictObject({ split_at_min:z.number().int() }), await body(c));
		return c.json(tx(db, () => splitEntry(db,one(db,c.req.param('id'),c.req.header('If-Match')),split_at_min)));
	});
	r.delete('/entries/:id', (c) => {
		tx(db, () => {
			const e = one(db,c.req.param('id'),c.req.header('If-Match'));
			db.prepare('DELETE FROM time_entry WHERE id=?').run(e.id);
		});
		return c.body(null,204);
	});
	r.post('/sleep/apply', (c) => c.json(tx(db, () => applySleep(db,parse(day,c.req.query('date'))))));
	r.get('/stats', (c) => {
		const { from,to,days } = range(c);
		return c.json(summarize(entries(db,from,to),tags(db),from,days,listCategories(db)));
	});
	return r;
}
