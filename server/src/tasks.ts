// 任务树：字段级 LWW 合并、增量查询、子树与排序辅助
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { currentRev, nextRev } from './db.ts';
import { badRequest } from './lib/errors.ts';
import { isISODate } from './lib/time.ts';

export const STATUS = ['todo', 'doing', 'done', 'cancelled', 'delayed'] as const;
export const idSchema = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
const iso = z.string().max(40).refine((s) => !Number.isNaN(Date.parse(s)), '时间格式不合法');

/** 可同步的字段；每个字段独立带时间戳，互不覆盖 */
export const fieldsSchema = z
	.object({
		parent_id: idSchema.nullable(),
		pos: z.number().finite(),
		title: z.string().trim().min(1).max(500),
		status: z.enum(STATUS),
		tier: z.number().int().min(1).max(4).nullable(),
		flag: z.enum(['important', 'star']).nullable(),
		note: z.string().max(5000).nullable(),
		source: z.string().max(40).nullable(),
		source_ref: z.string().max(300).nullable(),
		created_at: iso,
		completed_at: iso.nullable(),
		due_date: z.string().nullable().refine((value) => value === null || isISODate(value), '截止日期须为 YYYY-MM-DD'),
		deleted_at: iso.nullable()
	})
	.partial()
	.strict();

export const changeSchema = z.object({ id: idSchema, updated_at: iso, fields: fieldsSchema });
export type Change = z.infer<typeof changeSchema>;

export interface TaskRow {
	id: string;
	parent_id: string | null;
	pos: number;
	title: string;
	status: string;
	tier: number | null;
	flag: string | null;
	note: string | null;
	source: string | null;
	source_ref: string | null;
	created_at: string;
	updated_at: string;
	completed_at: string | null;
	due_date: string | null;
	deleted_at: string | null;
	fa: string;
	rev: number;
}

/** 对外不暴露内部的字段时间戳 fa 和 rev */
export function toTask(row: TaskRow) {
	const { fa, ...t } = row;
	return t;
}

export function getTask(db: DatabaseSync, id: string): TaskRow | undefined {
	return db.prepare('SELECT * FROM task WHERE id = ?').get(id) as TaskRow | undefined;
}

/** 标题里的 T1~T4 前缀：返回 Tier 并把前缀剥掉 */
export function parseTitle(title: string): { tier: number | null; title: string } {
	const m = /^ *[Tt]([1-4]) +(.+)$/.exec(title);
	return m ? { tier: Number(m[1]), title: m[2]!.trim() } : { tier: null, title: title.trim() };
}

/** 同级末尾的排序值 */
export function nextPos(db: DatabaseSync, parentId: string | null): number {
	const r = db.prepare('SELECT COALESCE(MAX(pos), 0) + 1 AS p FROM task WHERE parent_id IS ? AND deleted_at IS NULL').get(parentId) as { p: number };
	return r.p;
}

/** 任务自身加所有未删除后代的 id */
export function subtreeIds(db: DatabaseSync, id: string): string[] {
	const rows = db
		.prepare(`WITH RECURSIVE s(id) AS (SELECT ? UNION SELECT t.id FROM task t JOIN s ON t.parent_id = s.id WHERE t.deleted_at IS NULL) SELECT id FROM s`)
		.all(id) as { id: string }[];
	return rows.map((r) => r.id);
}

export function changesSince(db: DatabaseSync, since: number) {
	const rows = db.prepare('SELECT * FROM task WHERE rev > ? ORDER BY rev').all(since) as unknown as TaskRow[];
	return { rev: currentRev(db), tasks: rows.map(toTask) };
}

/**
 * 应用一次变更（幂等）：新任务直接插入；已有任务逐字段比较时间戳，较新者胜。
 * 返回是否真的改动了数据。须在事务里调用。
 */
export function applyChange(db: DatabaseSync, ch: Change): boolean {
	const f = ch.fields as Record<string, any>;
	const ts = new Date(ch.updated_at).toISOString();
	const row = getTask(db, ch.id);
	// 只校验会被合并的父级变更。同步和导入允许子项先到，最后一条成环的边仍会被拦截。
	if (f.parent_id && (!row || (JSON.parse(row.fa).parent_id ?? '') < ts)) {
		const seen = new Set([ch.id]);
		const parent = db.prepare('SELECT parent_id FROM task WHERE id=?');
		let id: string | null = f.parent_id;
		while (id) {
			if (seen.has(id)) throw badRequest('任务不能是自己或后代的子任务');
			seen.add(id);
			id = parent.get(id)?.parent_id as string | null;
		}
	}

	if (!row) {
		if (typeof f.source_ref === 'string' && db.prepare('SELECT 1 FROM task WHERE source_ref = ?').get(f.source_ref)) return false;
		if (!f.title) throw badRequest('新任务必须带 title');
		const fa: Record<string, string> = {};
		for (const k of Object.keys(f)) fa[k] = ts;
		db.prepare(
			`INSERT INTO task (id, parent_id, pos, title, status, tier, flag, note, source, source_ref, created_at, updated_at, completed_at, due_date, deleted_at, fa, rev)
			 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
		).run(ch.id, f.parent_id ?? null, f.pos ?? 0, f.title, f.status ?? 'todo', f.tier ?? null, f.flag ?? null, f.note ?? null, f.source ?? null, f.source_ref ?? null, f.created_at ?? ts, ts, f.completed_at ?? null, f.due_date ?? null, f.deleted_at ?? null, JSON.stringify(fa), nextRev(db));
		return true;
	}

	const fa = JSON.parse(row.fa) as Record<string, string>;
	const sets: string[] = [];
	const vals: any[] = [];
	for (const [k, v] of Object.entries(f)) {
		if (fa[k] && fa[k] >= ts) continue;
		sets.push(`${k} = ?`);
		vals.push(v ?? null);
		fa[k] = ts;
	}
	if (!sets.length) return false;
	const updated = row.updated_at > ts ? row.updated_at : ts;
	db.prepare(`UPDATE task SET ${sets.join(', ')}, updated_at = ?, fa = ?, rev = ? WHERE id = ?`).run(...vals, updated, JSON.stringify(fa), nextRev(db), ch.id);
	return true;
}
