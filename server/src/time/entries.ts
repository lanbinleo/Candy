import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { conflict, badRequest, notFound } from '../lib/errors.ts';
import { nowISO } from '../lib/time.ts';
import { day, entryFields, parse, prefsSchema, type Entry, type Input, type Tag } from './model.ts';
import { findCategory, SKIPPED } from './categories.ts';

function unpack(row: Record<string, SQLOutputValue>): Entry {
	const { data, ...base } = row;
	return { ...JSON.parse(String(data)), ...base };
}

export function entries(db: DatabaseSync, from: string, to: string) {
	return db.prepare('SELECT * FROM time_entry WHERE date BETWEEN ? AND ? ORDER BY date,start_min').all(from,to).map(unpack);
}
export function one(db: DatabaseSync, id: string, expected?: string) {
	const row = db.prepare('SELECT * FROM time_entry WHERE id=?').get(id);
	if (!row) throw notFound('时间块');
	const e = unpack(row);
	if (expected && expected !== e.updated_at) throw conflict('STALE', '这段记录已更新，请关闭并刷新后再编辑');
	return e;
}
export function reviewSuggestions(db: DatabaseSync, entry: Entry) {
	const choices: {label:string; people:string[]; location:string}[] = [];
	const previousRow = db.prepare('SELECT * FROM time_entry WHERE date=? AND start_min+duration_min=?')
		.get(entry.date,entry.start_min);
	if (previousRow) {
		const previous = unpack(previousRow);
		const bucket = previous.bucket ?? findCategory(db,previous.category_id)?.bucket;
		if (previous.category_id !== SKIPPED && bucket !== 'sleep' && previous.people.length && previous.location) {
			choices.push({label:'同上一段',people:previous.people,location:previous.location});
		}
	}
	const last = db.prepare(`
		SELECT data FROM time_entry
		WHERE (date,start_min)<(?,?) AND json_extract(data,'$.title')=?
			AND json_array_length(data,'$.people')>0 AND json_extract(data,'$.location') IS NOT NULL
		ORDER BY date DESC,start_min DESC LIMIT 1
	`).get(entry.date,entry.start_min,entry.title);
	if (last) {
		const {people,location} = JSON.parse(String(last.data)) as {people:string[];location:string};
		const same = choices.some(c => c.location === location && c.people.length === people.length && c.people.every(id => people.includes(id)));
		if (!same) choices.push({label:'上次「'+entry.title+'」',people,location});
	}
	return choices;
}

export function tags(db: DatabaseSync) {
	return db.prepare('SELECT * FROM time_tag ORDER BY kind,name').all().map(asTag);
}
export function asTag(row: Record<string, SQLOutputValue>): Tag {
	return { ...row, archived: Boolean(row.archived), self: Boolean(row.self) } as Tag;
}
export function tagUsage(db: DatabaseSync): Record<string, number> {
	const rows = db.prepare(`
		SELECT tag_id, COUNT(*) AS total FROM (
			SELECT person.value AS tag_id FROM time_entry, json_each(time_entry.data, '$.people') AS person
			UNION ALL
			SELECT json_extract(data, '$.location') AS tag_id FROM time_entry
		) WHERE tag_id IS NOT NULL GROUP BY tag_id
	`).all();
	return Object.fromEntries(rows.map(({ tag_id, total }) => [String(tag_id), Number(total)]));
}
export function settings(db: DatabaseSync) {
	return parse(prefsSchema, db.prepare('SELECT unit_min,sleep_start,sleep_end FROM time_settings WHERE id=1').get());
}
export function writeEntry(db: DatabaseSync, entry: Entry, update = false) {
	const { id, date, start_min, duration_min, source_ref, task_id, ...data } = entry;
	if (start_min + duration_min > 1440) throw badRequest('时间块超出当天范围');
	const overlap = db.prepare('SELECT 1 FROM time_entry WHERE date=? AND id<>? AND start_min < ? AND start_min+duration_min > ? LIMIT 1')
		.get(date, id, start_min + duration_min, start_min);
	if (overlap) throw conflict('TIME_OVERLAP', '这段时间已有记录，请刷新时间线并选择空段');
	const hasTag = db.prepare('SELECT 1 FROM time_tag WHERE id=? AND kind=?');
	if (data.people.some((p) => !hasTag.get(p,'person')) || (data.location && !hasTag.get(data.location,'place'))) throw badRequest('人物或地点不存在');
	const cat = findCategory(db, data.category_id);
	if (!cat) throw badRequest('未知分类');
	if (data.custom_weights && !cat.weights.some(Boolean)) throw badRequest('中性与警示轨不参与混色');
	const args = [date, start_min, duration_min, source_ref, task_id, JSON.stringify(data), id] as const;
	if (update) db.prepare('UPDATE time_entry SET date=?, start_min=?, duration_min=?, source_ref=?, task_id=?, data=? WHERE id=?').run(...args);
	else db.prepare('INSERT INTO time_entry(date,start_min,duration_min,source_ref,task_id,data,id) VALUES(?,?,?,?,?,?,?)').run(...args);
	return entry;
}

// Writes run inside the caller's transaction, including both sides of midnight.
export function createEntries(db: DatabaseSync, input: Input): Entry[] {
	if (input.source_ref) {
		const prior = db.prepare('SELECT * FROM time_entry WHERE date=? AND source_ref=?').get(input.date,input.source_ref);
		if (prior) return [unpack(prior)];
	}
	const now = nowISO();
	const duration = Math.min(input.duration_min, 1440 - input.start_min);
	const first = writeEntry(db, { ...input, duration_min: duration, created_at: now, updated_at: now, id: randomUUID() });
	if (duration === input.duration_min) return [first];
	const nextDay = parse(day, new Date(Date.parse(input.date) + 86400000).toISOString().slice(0,10));
	return [first, writeEntry(db, { ...first, date: nextDay, start_min: 0, duration_min: input.duration_min - duration, source_ref: null, id: randomUUID() })];
}
export function splitEntry(db: DatabaseSync, entry: Entry, at: number) {
	const end = entry.start_min + entry.duration_min;
	if (at <= entry.start_min || at >= end) throw badRequest('拆分点须在这段记录中间');
	const updated_at = nowISO();
	return [
		writeEntry(db, { ...entry, duration_min: at - entry.start_min, updated_at }, true),
		writeEntry(db, { ...entry, id: randomUUID(), source_ref: null, start_min: at, duration_min: end-at, created_at: updated_at, updated_at })
	];
}
export function applySleep(db: DatabaseSync, date: string) {
	const { sleep_start: start, sleep_end: end } = settings(db);
	const periods = start < end ? [[start,end]] : [[0,end],[start,1440]];
	const existing = entries(db,date,date);
	const added: Entry[] = [];
	const fill = (a: number,b: number) => {
		if (b > a) added.push(...createEntries(db, parse(entryFields, { date, start_min:a, duration_min:b-a, title:'睡眠', category_id:'maintenance', bucket:'sleep' })));
	};
	for (const [a,b] of periods) {
		let cursor = a;
		for (const e of existing) {
			if (e.start_min >= b) break;
			fill(cursor,e.start_min);
			cursor = Math.max(cursor,e.start_min + e.duration_min);
		}
		fill(cursor,b);
	}
	return added;
}
