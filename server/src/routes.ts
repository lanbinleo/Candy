import { policy } from './policy.ts';
// API 路由：同步、任务查询与增删改（会话校验在 app.ts 里已经做完）
import { taskMerge } from './task-merge.ts';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { tx } from './db.ts';
import { computeStats } from './stats.ts';
import { exportTime, restoreTime, timeBackup } from './time/backup.ts';
import { badRequest, notFound } from './lib/errors.ts';
import { nowISO } from './lib/time.ts';
import { STATUS, applyChange, changeSchema, changesSince, fieldsSchema, getTask, idSchema, nextPos, parseTitle, subtreeIds, toTask, type TaskRow } from './tasks.ts';

async function json(c: Context): Promise<Record<string, any>> {
	const b = await c.req.json().catch(() => ({}));
	return b && typeof b === 'object' ? b : {};
}

function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
	const p = schema.safeParse(data);
	if (!p.success) throw badRequest('参数不合法', p.error.issues);
	return p.data;
}

/** 状态变化时同步维护完成时间（调用方没显式给时才补） */
function withCompletion(f: Record<string, any>, now: string): Record<string, any> {
	if (f.status === undefined || f.completed_at !== undefined) return f;
	return { ...f, completed_at: f.status === 'done' ? now : null };
}

export function routes(db: DatabaseSync) {
	const r = new Hono();
	const merge = taskMerge(db);
	const reminders=()=>policy(db).features.includes('reminders');
	function visible(row:TaskRow) {
		return reminders() ? toTask(row) : {...toTask(row),remind_at:null};
	}
	function changes(since:number) {
		const result=changesSince(db,since);
		if (!reminders()) for(const task of result.tasks) task.remind_at=null;
		return result;
	}
	function guardReminder(fields:Record<string,unknown>) {
		if (fields.remind_at && !reminders()) throw badRequest('请先开启待办提醒');
		if (!reminders()) delete fields.remind_at;
	}
	r.post('/tasks/merge', async c => c.json(merge(await json(c))));

	// —— 同步：GET 拉增量；POST 提交一批变更并带回增量
	r.get('/sync', (c) => {
		const since = Number(c.req.query('since') ?? 0);
		if (!Number.isInteger(since) || since < 0) throw badRequest('since 必须是非负整数');
		return c.json(changes(since));
	});

	r.post('/sync', async (c) => {
		const b = parse(z.object({ since: z.number().int().min(0).default(0), changes: z.array(changeSchema).max(500) }), await json(c));
		tx(db, () => {
			// A device can be offline while access is revoked. Keep its unrelated edits.
			const allowed=reminders();
			for (const ch of b.changes) {
				if (!allowed) delete ch.fields.remind_at;
				applyChange(db, ch);
			}
		});
		return c.json(changes(b.since));
	});

	// —— 查询（供前端和 Agent 读取）
	r.get('/tasks', (c) => {
		const { status, tier, parent_id } = c.req.query();
		const w = ['deleted_at IS NULL'];
		const a: (string | number)[] = [];
		if (status) {
			if (!(STATUS as readonly string[]).includes(status)) throw badRequest('status 不合法');
			w.push('status = ?');
			a.push(status);
		}
		if (tier) {
			const n = Number(tier);
			if (!Number.isInteger(n) || n < 1 || n > 4) throw badRequest('tier 必须是 1~4');
			w.push('tier = ?');
			a.push(n);
		}
		if (parent_id === 'null') w.push('parent_id IS NULL');
		else if (parent_id) {
			w.push('parent_id = ?');
			a.push(parent_id);
		}
		const rows = db.prepare(`SELECT * FROM task WHERE ${w.join(' AND ')} ORDER BY COALESCE(tier, 9), pos`).all(...a) as unknown as TaskRow[];
		return c.json({ tasks: rows.map(reminders()? toTask : row=>({...toTask(row),remind_at:null})) });
	});

	// —— 新增：带 source_ref 且已存在时返回已有记录（幂等）
	r.post('/tasks', async (c) => {
		const { id: rawId, ...rest } = await json(c);
		const id = rawId === undefined ? randomUUID() : parse(idSchema, rawId);
		const f: Record<string, any> = parse(fieldsSchema, rest);
		guardReminder(f);
		if (!f.title) throw badRequest('缺少 title');
		if (typeof f.source_ref === 'string') {
			const dup = db.prepare('SELECT * FROM task WHERE source_ref = ?').get(f.source_ref) as TaskRow | undefined;
			if (dup) return c.json(visible(dup));
		}
		const now = nowISO();
		if (f.parent_id == null && f.tier === undefined) Object.assign(f, parseTitle(f.title));
		f.pos ??= nextPos(db, f.parent_id ?? null);
		f.created_at ??= now;
		tx(db, () => applyChange(db, { id, updated_at: now, fields: withCompletion(f, now) }));
		return c.json(visible(getTask(db, id)!), 201);
	});

	// —— 修改：状态、标题、Tier、标记、排序、父级
	r.patch('/tasks/:id', async (c) => {
		const id = c.req.param('id');
		const f: Record<string, any> = parse(fieldsSchema, await json(c));
		guardReminder(f);
		const row = getTask(db, id);
		if (!row) throw notFound('任务');
		if (f.due_time && f.due_date === undefined) {
			if (!row.due_date) throw badRequest('请先设置截止日期');
			f.due_date = row.due_date;
		}
		const now = new Date(Math.max(Date.now(), Date.parse(row.updated_at) + 1)).toISOString();
		tx(db, () => applyChange(db, { id, updated_at: now, fields: withCompletion(f, now) }));
		return c.json(visible(getTask(db, id)!));
	});

	// —— 糖果罐统计
	r.get('/stats', (c) => c.json(computeStats(db)));

	// —— 全量备份（含软删除项，恢复后各端同步一致）
	r.get('/export', (c) => {
		const rows = db.prepare('SELECT * FROM task ORDER BY created_at').all() as unknown as TaskRow[];
		c.header('Content-Disposition', 'attachment; filename="candy-backup.json"');
		if (!policy(db).features.includes('time')) return c.json({ version:1, exported_at:nowISO(), tasks:rows.map(reminders()? toTask : row=>({...toTask(row),remind_at:null})) });
		return c.json({ version: 2, exported_at: nowISO(), tasks: rows.map(reminders()? toTask : row=>({...toTask(row),remind_at:null})), time: exportTime(db) });
	});

	// —— 恢复：dry_run=1 只预览；否则整库替换，并给每条任务分配新的 rev
	r.post('/import', async (c) => {
		const tasks = z.array(z.object({ id: idSchema, updated_at: z.string().max(40), fields: z.undefined().optional() }).passthrough()).max(20000);
		const b = parse(z.discriminatedUnion('version', [
			z.object({ version: z.literal(1), tasks }),
			z.object({ version: z.literal(2), tasks, time: timeBackup })
		]), await json(c));
		if (b.version === 2 && !policy(db).features.includes('time')) throw badRequest('请先启用日迹再恢复含日迹的备份');
		const items = b.tasks.map((t) => {
			const { id, updated_at, rev: _r, fa: _f, ...rest } = t as Record<string, any>;
			return { id: id as string, updated_at: updated_at as string, fields: parse(fieldsSchema, rest) };
		});
		for (const it of items) {
			parse(changeSchema, it);
			guardReminder(it.fields);
		}
		if (!reminders() && db.prepare('SELECT 1 FROM task WHERE remind_at IS NOT NULL LIMIT 1').get())
			throw badRequest('恢复操作会替换已有提醒，请先启用待办提醒');
		const dry = c.req.query('dry_run') === '1';
		const current = db.prepare('SELECT COUNT(*) AS n FROM task WHERE deleted_at IS NULL').get()!.n;
		tx(db, () => {
			if (dry) db.exec('SAVEPOINT preview');
			db.exec('DELETE FROM task');
			const ids = new Set<string>();
			for (const it of items) {
				if (ids.has(it.id) || !applyChange(db, it)) throw badRequest('备份有重复任务');
				ids.add(it.id);
			}
			if (b.version === 2) restoreTime(db,b.time);
			if (dry) db.exec('ROLLBACK TO preview; RELEASE preview');
		});
		if (dry) return c.json({ dry_run:true, current, incoming:items.length, time_entries:b.version === 2 ? b.time.entries.length : null });
		return c.json({ dry_run: false, imported: items.length, time_entries:b.version===2 ? b.time.entries.length : null, ...changesSince(db, 0) });
	});

	// —— 删除：软删除，连同整棵子树
	r.delete('/tasks/:id', (c) => {
		const id = c.req.param('id');
		if (!getTask(db, id)) throw notFound('任务');
		const now = nowISO();
		tx(db, () => {
			for (const sid of subtreeIds(db, id)) applyChange(db, { id: sid, updated_at: now, fields: { deleted_at: now } });
		});
		return c.body(null, 204);
	});

	return r;
}
