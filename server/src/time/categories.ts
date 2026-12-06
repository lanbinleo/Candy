// 日迹分类：内置 9 个（含系统用的「略过」）+ 用户自建。
// 内置分类可改名称、颜色、默认时间用途、常用事件，可「恢复默认」，不能删除或改三原色（它们是混色和三原色统计的锚点）。
// 自建分类可选三原色归属；没被记录用过才能删除，用过的只能停用（不再出现在快录里，历史记录照常显示）。
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { bucket } from './model.ts';

export type Category = {
	id: string; name: string; color: string; weights: number[]; bucket: z.infer<typeof bucket>; titles: string[];
	builtin: boolean; system: boolean; archived: boolean;
};
type Def = Omit<Category, 'builtin' | 'system' | 'archived'>;

export const SKIPPED = 'skipped';
const DEFAULTS: Def[] = [
	{ id: 'growth', name: '思维 / 成长', color: '#4A90E2', weights: [1,0,0], bucket: 'discretionary', titles: ['阅读','编程','上课','自习'] },
	{ id: 'connection', name: '联结 / 亲友', color: '#F5B74F', weights: [0,1,0], bucket: 'discretionary', titles: ['聊天','陪家人','社团'] },
	{ id: 'body', name: '身体 / 享受', color: '#E86A58', weights: [0,0,1], bucket: 'discretionary', titles: ['运动','散步','看电影'] },
	{ id: 'together', name: '共创 / 一起学', color: '#82AC89', weights: [.5,.5,0], bucket: 'discretionary', titles: ['一起学习','排练','讨论'] },
	{ id: 'social', name: '一起玩 / 聚餐', color: '#EB9654', weights: [0,.5,.5], bucket: 'discretionary', titles: ['聚餐','出游'] },
	{ id: 'creative', name: '心流 / 创作', color: '#A38AC4', weights: [.5,0,.5], bucket: 'discretionary', titles: ['写作','画画','听音乐'] },
	{ id: 'maintenance', name: '睡眠 / 维护', color: '#E5E7EB', weights: [0,0,0], bucket: 'necessary', titles: ['睡眠','通勤','用餐','洗漱','课间·过渡'] },
	{ id: 'stolen', name: '被偷走的时间', color: '#D93848', weights: [0,0,0], bucket: 'stolen', titles: ['刷手机','短视频'] },
	// 略过：忘记记或不想记的时段。占住时间线（不再算待补），但不进入任何统计；不在分类编辑器里出现
	{ id: SKIPPED, name: '略过', color: '#D1D5DB', weights: [0,0,0], bucket: 'necessary', titles: [] }
];
const builtinIds = new Set(DEFAULTS.map((c) => c.id));
const MAX_CUSTOM = 24;
// 分类的三原色：和为 1，或全 0（中性，不参与三原色统计）
const weights = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)])
	.refine((w) => w.every((v) => v === 0) || Math.abs(w[0] + w[1] + w[2] - 1) < 0.00001, '三原色比例之和须为 1，或全为 0');

const editable = z.strictObject({
	name: z.string().trim().min(1, '分类名不能为空').max(40),
	color: z.string().regex(/^#[0-9a-fA-F]{6}$/, '颜色须为 #RRGGBB'),
	bucket,
	titles: z.array(z.string().trim().min(1).max(80)).max(20).refine((a) => new Set(a).size === a.length, '常用事件有重复')
});
export const categoryInput = editable.extend({ weights: weights.optional(), archived: z.boolean().optional() });
const stored = editable.partial().extend({ weights: weights.optional(), archived: z.boolean().optional() });
export const categoryBackup = stored.extend({ id: z.string().min(1).max(64).regex(/^[\w-]+$/) });

function rows(db: DatabaseSync) {
	return db.prepare('SELECT id, data FROM time_category ORDER BY rowid').all()
		.map((r) => ({ id: String(r.id), ...stored.parse(JSON.parse(String(r.data))) }));
}

export function listCategories(db: DatabaseSync): Category[] {
	const saved = rows(db);
	const byId = new Map(saved.map((r) => [r.id, r]));
	const builtins = DEFAULTS.map((d) => {
		const { weights: _w, archived: _a, ...o } = byId.get(d.id) ?? {};
		return { ...d, ...o, id: d.id, builtin: true, system: d.id === SKIPPED, archived: false };
	});
	const custom = saved.filter((r) => !builtinIds.has(r.id)).map((r) => ({
		name: r.name ?? '未命名', color: r.color ?? '#9CA3AF', bucket: r.bucket ?? 'discretionary', titles: r.titles ?? [],
		weights: r.weights ?? [0,0,0], id: r.id, builtin: false, system: false, archived: r.archived ?? false
	}));
	// 「略过」放最后，前端按下标给快录分类配键盘字母
	return [...builtins.filter((c) => !c.system), ...custom, ...builtins.filter((c) => c.system)];
}

export function findCategory(db: DatabaseSync, id: string) {
	return listCategories(db).find((c) => c.id === id);
}

function usage(db: DatabaseSync, id: string) {
	return Number(db.prepare("SELECT COUNT(*) AS n FROM time_entry WHERE json_extract(data,'$.category_id')=?").get(id)!.n);
}

function put(db: DatabaseSync, id: string, data: object) {
	db.prepare('INSERT INTO time_category(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(id, JSON.stringify(data));
}

export function createCategory(db: DatabaseSync, input: z.infer<typeof categoryInput>) {
	if (listCategories(db).filter((c) => !c.builtin).length >= MAX_CUSTOM) throw badRequest(`自建分类最多 ${MAX_CUSTOM} 个`);
	const id = 'c-' + randomUUID().slice(0, 8);
	put(db, id, { ...input, weights: input.weights ?? [0,0,0], archived: input.archived ?? false });
	return findCategory(db, id)!;
}

export function updateCategory(db: DatabaseSync, id: string, input: z.infer<typeof categoryInput>) {
	const current = findCategory(db, id);
	if (!current || current.system) throw notFound('分类');
	if (current.builtin) {
		if (input.weights && input.weights.some((w, i) => w !== current.weights[i])) throw badRequest('内置分类的三原色不能修改');
		if (input.archived) throw badRequest('内置分类不能停用');
		const { name, color, bucket, titles } = input;
		put(db, id, { name, color, bucket, titles });
	} else {
		if (input.weights && !input.weights.some(Boolean) && current.weights.some(Boolean)) {
			const mixedEntry = db.prepare(`SELECT 1 FROM time_entry
				WHERE json_extract(data, '$.category_id') = ? AND json_type(data, '$.custom_weights') = 'array' LIMIT 1`).get(id);
			if (mixedEntry) throw conflict('CATEGORY_IN_USE', '已有记录单独调整了三原色，请先在复盘中恢复预设，再改为中性分类');
		}
		put(db, id, { ...input, weights: input.weights ?? current.weights, archived: input.archived ?? current.archived });
	}
	return findCategory(db, id)!;
}

/** 内置：恢复默认；自建：没用过才删除 */
export function removeCategory(db: DatabaseSync, id: string) {
	const current = findCategory(db, id);
	if (!current || current.system) throw notFound('分类');
	if (!current.builtin) {
		const n = usage(db, id);
		if (n) throw conflict('CATEGORY_IN_USE', `已有 ${n} 段记录用了这个分类，可以改为停用`);
	}
	db.prepare('DELETE FROM time_category WHERE id=?').run(id);
	return current.builtin ? findCategory(db, id)! : null;
}

export function exportCategories(db: DatabaseSync) {
	return rows(db);
}

export function restoreCategories(db: DatabaseSync, list: z.infer<typeof categoryBackup>[]) {
	if (new Set(list.map(c => c.id)).size !== list.length) throw badRequest('备份中的分类 ID 有重复');
	if (list.filter(c => !builtinIds.has(c.id)).length > MAX_CUSTOM) throw badRequest(`自建分类最多 ${MAX_CUSTOM} 个`);
	db.exec('DELETE FROM time_category');
	for (const { id, ...data } of list) {
		if (id === SKIPPED) throw badRequest('不能覆盖系统分类');
		if (builtinIds.has(id)) {
			if (data.archived !== undefined || data.weights !== undefined) throw badRequest('内置分类只允许恢复名称、颜色、时间用途和常用事件');
		} else if (!categoryInput.safeParse(data).success) throw badRequest('备份中的自建分类缺少必填字段');
		put(db, id, data);
	}
}
