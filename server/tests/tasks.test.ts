import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.ts';
import { applyChange, changeSchema, getTask, parseTitle, subtreeIds } from '../src/tasks.ts';
import { computeStats } from '../src/stats.ts';

const T = (s: number) => new Date(Date.UTC(2026, 11, 3, 0, 0, s)).toISOString();

describe('任务树同步', () => {
	it('新任务插入，重复提交幂等', () => {
		const db = openDb(':memory:');
		const ch = { id: 'a1', updated_at: T(1), fields: { title: '写 PRD', tier: 1 } };
		expect(applyChange(db, ch)).toBe(true);
		expect(applyChange(db, ch)).toBe(false);
		expect(getTask(db, 'a1')?.title).toBe('写 PRD');
	});

	it('字段级最新者胜，互不覆盖', () => {
		const db = openDb(':memory:');
		applyChange(db, { id: 'a1', updated_at: T(1), fields: { title: 'A', tier: 2 } });
		applyChange(db, { id: 'a1', updated_at: T(5), fields: { title: 'B' } });
		// 旧设备较晚到达：title 的更新更旧会被丢弃，tier 的更新更新所以生效
		applyChange(db, { id: 'a1', updated_at: T(3), fields: { title: 'C', tier: 3 } });
		const t = getTask(db, 'a1')!;
		expect(t.title).toBe('B');
		expect(t.tier).toBe(3);
	});

	it('source_ref 幂等：已存在时不重复创建', () => {
		const db = openDb(':memory:');
		applyChange(db, { id: 'a1', updated_at: T(1), fields: { title: '邮件待办', source_ref: 'msg-1' } });
		expect(applyChange(db, { id: 'a2', updated_at: T(2), fields: { title: '邮件待办', source_ref: 'msg-1' } })).toBe(false);
		expect(getTask(db, 'a2')).toBeUndefined();
	});

	it('rev 单调递增，软删除也可被增量拉到', () => {
		const db = openDb(':memory:');
		applyChange(db, { id: 'a1', updated_at: T(1), fields: { title: 'A' } });
		const r1 = getTask(db, 'a1')!.rev;
		applyChange(db, { id: 'a1', updated_at: T(2), fields: { deleted_at: T(2) } });
		expect(getTask(db, 'a1')!.rev).toBeGreaterThan(r1);
	});

	it('子树包含所有后代', () => {
		const db = openDb(':memory:');
		applyChange(db, { id: 'p', updated_at: T(1), fields: { title: 'P' } });
		applyChange(db, { id: 'c', updated_at: T(1), fields: { title: 'C', parent_id: 'p' } });
		applyChange(db, { id: 'g', updated_at: T(1), fields: { title: 'G', parent_id: 'c' } });
		expect(subtreeIds(db, 'p').sort()).toEqual(['c', 'g', 'p']);
	});

	it('标题里的 Tier 前缀被识别并剥掉', () => {
		expect(parseTitle('T2 复习化学')).toEqual({ tier: 2, title: '复习化学' });
		expect(parseTitle('买牛奶')).toEqual({ tier: null, title: '买牛奶' });
	});

	it('截止日是可选的日历日期，并在字段级同步中独立更新', () => {
		const db = openDb(':memory:');
		applyChange(db, { id: 'dated', updated_at: T(1), fields: { title: '报告', due_date: '2026-12-05' } });
		expect(getTask(db, 'dated')?.due_date).toBe('2026-12-05');
		applyChange(db, { id: 'dated', updated_at: T(2), fields: { due_date: null } });
		expect(getTask(db, 'dated')?.due_date).toBeNull();
		expect(changeSchema.safeParse({ id: 'bad-date', updated_at: T(3), fields: { title: '无效日期', due_date: '2026-02-30' } }).success).toBe(false);
	});
});

describe('糖果罐统计', () => {
	it('按完成时间统计今日、连续天数与 Tier', () => {
		const db = openDb(':memory:');
		const now = new Date('2026-12-03T06:00:00Z');
		const done = (id: string, at: string, tier: number) => applyChange(db, { id, updated_at: at, fields: { title: id, status: 'done', completed_at: at, tier } });
		done('x', '2026-12-03T01:00:00Z', 1);
		done('y', '2026-12-02T01:00:00Z', 2);
		done('z', '2026-12-01T01:00:00Z', 2);
		const s = computeStats(db, now);
		expect(s.today_done).toBe(1);
		expect(s.streak).toBe(3);
		expect(s.by_tier['2']).toBe(2);
		expect(s.candies).toHaveLength(3);
	});

	it('哨兵完成时间（导入的历史任务）只计累计，不计今日/热力图/连续天数/时间线', () => {
		const db = openDb(':memory:');
		const now = new Date('2026-12-03T06:00:00Z');
		const old = '1970-01-01T00:00:00.000Z';
		applyChange(db, { id: 'h1', updated_at: old, fields: { title: 'h1', status: 'done', completed_at: old, tier: 1 } });
		applyChange(db, { id: 'h2', updated_at: old, fields: { title: 'h2', status: 'done', completed_at: old, tier: 2 } });
		const s = computeStats(db, now);
		expect(s.total).toBe(2);
		expect(s.candies).toHaveLength(2);
		expect(s.by_tier['1']).toBe(1);
		expect(s.today_done).toBe(0);
		expect(s.week_done).toBe(0);
		expect(s.streak).toBe(0);
		expect(Object.keys(s.heat)).toHaveLength(0);
		expect(s.timeline).toHaveLength(0);
	});
});

describe('分钟级截止与合并', () => {
	it('拒绝非法时刻，改期保留时间，清除日期后旧时间不复活', () => {
		const db = openDb(':memory:');
		const change = (s: number, fields: Parameters<typeof applyChange>[1]['fields']) =>
			applyChange(db, { id: 'x', updated_at:T(s), fields });
		expect(changeSchema.safeParse({ id:'x', updated_at:T(0), fields:{due_time:'24:00'} }).success).toBe(false);
		expect(() => change(0,{title:'x', due_time:'00:00'})).toThrow();
		change(1,{ title:'x', due_date:'2026-12-05', due_time:'00:00' });
		change(2,{ due_date:'2026-12-06' });
		expect(getTask(db,'x')?.due_time).toBe('00:00');
		change(4,{ due_date:null });
		change(3,{ due_time:'11:22' });
		expect(getTask(db,'x')).toMatchObject({due_date:null, due_time:null});
	});

	it('预览并原子迁移子项、计划和备注，撤销可以恢复', async () => {
		const { routes } = await import('../src/routes.ts');
		const db = openDb(':memory:');
		for (const [pos,id] of ['a','b','c'].entries()) applyChange(db, {id,updated_at:T(1),
			fields:{ title:id, pos, note:id, parent_id:id === 'c' ? 'b' : null }});
		db.exec("INSERT INTO assistant_plan (id,date,start_min,duration_min,title,task_id,created_at) VALUES ('p','2026-12-01',0,10,'p','b','2026-12-01')");
		const app = routes(db);
		const post = async (body:unknown) => (await app.request('/tasks/merge',{method:'POST',body:JSON.stringify(body)})).json() as Promise<any>;
		const request = {target:'a',source:'b',targetRev:1,sourceRev:2};
		const preview = await post(request);
		expect(preview.preview).toContain('计划');
		const result = await post({...request,confirm:preview.version});
		expect(getTask(db,'a')).toMatchObject({title:'ab',note:'a\n\nb'});
		expect(getTask(db,'c')?.parent_id).toBe('a');
		expect(db.prepare('SELECT task_id FROM assistant_plan').get()?.task_id).toBe('a');
		await post({undo:result.undo});
		expect(getTask(db,'b')?.deleted_at).toBeNull();
		expect(getTask(db,'c')?.parent_id).toBe('b');
		expect(db.prepare('SELECT task_id FROM assistant_plan').get()?.task_id).toBe('b');
	});
});

describe('跨设备变更', () => {
	it('已清除的日期不接受孤立时分，同一毫秒清除优先', () => {
		for (const order of [[2,3],[3,2],[2,2]]) {
			const db=openDb(':memory:');
			applyChange(db,{id:'x',updated_at:T(1),fields:{title:'x',due_date:'2026-12-31'}});
			applyChange(db,{id:'x',updated_at:T(order[0]!),fields:{due_time:'11:00'}});
			applyChange(db,{id:'x',updated_at:T(order[1]!),fields:{due_date:null}});
			applyChange(db,{id:'x',updated_at:T(4),fields:{due_time:'21:00',note:'保留'}});
			expect(getTask(db,'x')).toMatchObject({due_date:null,due_time:null,note:'保留'});
		}
	});

	it('合并后补传的子项跟随目标，离线备注保留，未改的字段不推进时间戳', async () => {
		const { taskMerge } = await import('../src/task-merge.ts');
		const db=openDb(':memory:');
		for(const id of ['a','b']) applyChange(db,{id,updated_at:T(1),fields:{title:id}});
		taskMerge(db)({target:'a',source:'b',targetRev:1,sourceRev:2});
		applyChange(db,{id:'x',updated_at:T(2),fields:{title:'x',parent_id:'b'}});
		expect(getTask(db,'x')?.parent_id).toBe('a');
		for(const id of ['a','b']) {
			applyChange(db,{id,updated_at:T(2),fields:{note:'离线修改'}});
			expect(getTask(db,id)).toMatchObject({note:'离线修改',deleted_at:null});
		}
	});

	it('升级旧库不产生默认时间，导出再导入保留分钟', async () => {
		const { routes } = await import('../src/routes.ts');
		const { mkdtempSync } = await import('node:fs');
		const path=mkdtempSync('/tmp/candy-migrate-')+'/test.db';
		const old=openDb(path);
		applyChange(old,{id:'o',updated_at:T(1),fields:{title:'旧任务',due_date:'2026-12-30'}});
		old.exec('ALTER TABLE task DROP COLUMN due_time');
		old.close();
		const db=openDb(path);
		expect(getTask(db,'o')?.due_time).toBeNull();
		applyChange(db,{id:'o',updated_at:T(2),fields:{due_time:'23:59'}});
		const app=routes(db);
		const backup=await (await app.request('/export')).text();
		expect((await app.request('/import',{method:'POST',body:backup})).ok).toBe(true);
		expect(getTask(db,'o')?.due_time).toBe('23:59');
		db.close();
	});
});
