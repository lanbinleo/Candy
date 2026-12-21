import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { isISODate } from '../lib/time.ts';
import { badRequest } from '../lib/errors.ts';

export const bucket = z.enum(['necessary', 'discretionary', 'sleep', 'stolen']);
export const weights = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)])
	.refine((w) => Math.abs(w[0] + w[1] + w[2] - 1) < 0.00001, '三原色比例之和须为 1');
export const day = z.string().refine(isISODate, '日期须为 YYYY-MM-DD');
const minute = z.number().int().min(0).max(1439);
export const prefsSchema = z.strictObject({
	unit_min: z.union([z.literal(5), z.literal(10), z.literal(15)]),
	sleep_start: minute, sleep_end: minute
}).refine((p) => p.sleep_start !== p.sleep_end, '睡眠起止时间不能相同');
const id = z.string().min(1).max(64).regex(/^[\w-]+$/);
export const tagSchema = z.strictObject({
	id, kind: z.enum(['person','place']), name: z.string().trim().min(1).max(80), description: z.string().max(500),
	archived: z.boolean().default(false), self: z.boolean().default(false)
});
export const entryFields = z.strictObject({
	date: day, start_min: minute, duration_min: z.number().int().min(1).max(1440),
	category_id: z.string().min(1).max(64).regex(/^[\w-]+$/), // 是否存在在写入时按数据库里的分类检查
	title: z.string().trim().min(1).max(500),
	task_id: id.nullable().default(null),
	source_ref: z.string().trim().min(1).max(240).nullable().default(null),
	bucket: bucket.nullable().default(null),
	custom_weights: weights.nullable().default(null),
	happiness: z.number().int().min(1).max(10).nullable().default(null),
	meaning: z.enum(['high','neutral','negative']).nullable().default(null),
	elements: z.array(z.enum(['flow','connection','meaning','dopamine'])).max(4).default([]),
	people: z.array(id).max(50).refine((a) => new Set(a).size === a.length).default([]),
	location: id.nullable().default(null), note: z.string().max(5000).default(''),
	reviewed_at: z.iso.datetime().nullable().default(null)
});
export const storedSchema = entryFields.extend({ id, created_at: z.iso.datetime(), updated_at: z.iso.datetime() });
export type Entry = z.infer<typeof storedSchema>;
export type Input = z.infer<typeof entryFields>;
export type Tag = z.infer<typeof tagSchema>;
export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
	const result = schema.safeParse(value);
	if (!result.success) throw badRequest(result.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' · ')).join('；'));
	return result.data;
}

export function migrateTime(db: DatabaseSync) {
	let version = db.prepare("SELECT value FROM meta WHERE key='time_schema'").get()?.value;
	if (version === undefined) {
		db.exec(`
			CREATE TABLE time_entry (
				id TEXT PRIMARY KEY, date TEXT NOT NULL, start_min INTEGER NOT NULL, duration_min INTEGER NOT NULL,
				source_ref TEXT, data TEXT NOT NULL CHECK(json_valid(data)),
				CHECK(start_min >= 0 AND duration_min > 0 AND start_min + duration_min <= 1440),
				UNIQUE(date,source_ref)
			);
			CREATE INDEX idx_time_day ON time_entry(date,start_min);
			CREATE TABLE time_tag (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL, UNIQUE(kind,name));
			CREATE TABLE time_settings (id INTEGER PRIMARY KEY CHECK(id=1), unit_min INTEGER NOT NULL, sleep_start INTEGER NOT NULL, sleep_end INTEGER NOT NULL);
			INSERT INTO time_settings VALUES(1,10,1350,480);
			INSERT INTO meta VALUES('time_schema',1);
		`);
		version = 1;
	}
	if (version === 1) {
		// v2：分类可编辑。内置分类只存改动过的字段，自建分类存完整定义
		db.exec(`
			CREATE TABLE time_category (id TEXT PRIMARY KEY, data TEXT NOT NULL CHECK(json_valid(data)));
			UPDATE meta SET value=2 WHERE key='time_schema';
		`);
		version = 2;
	}
	if (version === 2) {
		db.exec(`
			ALTER TABLE time_entry ADD COLUMN task_id TEXT;
			UPDATE time_entry SET task_id = json_extract(data, '$.task_id'), data = json_remove(data, '$.task_id')
			WHERE json_type(data, '$.task_id') IS NOT NULL;
			ALTER TABLE time_tag ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1));
			UPDATE meta SET value=3 WHERE key='time_schema';
		`);
		version = 3;
	}
	if (version === 3) {
		db.exec(`
			ALTER TABLE time_tag ADD COLUMN self INTEGER NOT NULL DEFAULT 0 CHECK(self=0 OR (self=1 AND kind='person'));
			CREATE UNIQUE INDEX time_tag_self ON time_tag(self) WHERE self=1;
			UPDATE meta SET value=4 WHERE key='time_schema';
		`);
		version = 4;
	}
	if (version !== 4) throw new Error('无法打开更新版本的日迹数据库');
}
