import type { DatabaseSync } from 'node:sqlite';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb } from '../src/db.ts';
import { applyChange, type Change } from '../src/tasks.ts';
import { COOKIE, createSession, destroySession } from '../src/auth.ts';
import { errorResponse } from '../src/lib/errors.ts';
import { bindPolicy, policy } from '../src/policy.ts';
import { dispatchPush, pushRoutes, revokePush } from '../src/push.ts';

vi.mock('../src/config.ts', async importOriginal => ({
	...await importOriginal<typeof import('../src/config.ts')>(), TZ_APP: 'Asia/Shanghai'
}));

const endpoint = 'https://web.push.apple.com/abc123';
const keys = { auth:'x'.repeat(22), p256dh:'B' + 'x'.repeat(86) };
const set = (time: string) => vi.setSystemTime(new Date('2027-01-' + time + ':00+08:00'));
const opened = new Set<DatabaseSync>();
function database(path = ':memory:') {
	const db = openDb(path);
	opened.add(db);
	return db;
}
function task(db: DatabaseSync, id: string, fields: Change['fields']) {
	applyChange(db, {id, updated_at: new Date().toISOString(), fields});
}
function client(root: DatabaseSync, db = root, uid = 'owner', token = createSession(root, null, uid).token, send?:Parameters<typeof pushRoutes>[3]) {
	const api = pushRoutes(root, db, uid, send);
	api.onError((err,c) => errorResponse(c,err));
	const call = (path: string, method='GET', body?: unknown) => api.request(path, {
		method, headers: {Cookie: COOKIE + '=' + token}, body: JSON.stringify(body)
	});
	return {
		token, call, config: async () => (await call('/device')).json() as Promise<{publicKey:string;endpoint:string|null}>,
		subscribe: (url=endpoint) => call('/device', 'POST', {endpoint: url, keys}),
		tick: (send: Parameters<typeof dispatchPush>[2]) => dispatchPush(root, () => [{id: uid,db}], send)
	};
}

describe('设备通知与定时提醒', () => {
	beforeEach(() => {
		vi.useFakeTimers({toFake:['Date']});
		set('01T07:00');
	});
	afterEach(() => {
		vi.useRealTimers();
		for (const db of opened) db.close();
		opened.clear();
	});

	it('区分推送服务接收和浏览器展示回执，只有原设备能确认',async()=>{
		const root=database();
		const c=client(root,root,'owner',undefined,async()=>({statusCode:201}));
		const other=client(root);
		await c.subscribe();
		const sent=await c.call('/test','POST');
		const {id}=await sent.json() as {id:string};
		expect(id).toBeTruthy();
		const path='/events/'+id+'/receipt';
		expect(await (await c.call(path)).json()).toEqual({status:null});
		expect((await other.call(path,'POST',{status:'shown'})).status).toBe(404);
		expect((await c.call(path,'POST',{status:'shown'})).status).toBe(204);
		expect(await (await c.call(path)).json()).toEqual({status:'shown'});
		expect((await c.call('/test','POST')).status).toBe(429);
		await c.call('/device','DELETE');
		expect((await c.call(path)).status).toBe(404);
	});

	it('只接受浏览器推送服务，禁用功能后不再投递或返回正文', async () => {
		const root = database();
		const c = client(root);
		expect((await c.subscribe('https://example.org/test')).status).toBe(400);
		expect((await c.subscribe()).status).toBe(204);
		expect((await c.config()).publicKey).toHaveLength(87);
		task(root,'a',{title:'买牛奶',remind_at:'2027-01-01T07:00'});
		const send = vi.fn().mockResolvedValue(undefined);
		const prefs = policy(root);
		bindPolicy(root, () => ({...prefs,features:[]}));
		await c.tick(send);
		expect(send).not.toHaveBeenCalled();
		expect((await c.call('/device')).status).toBe(403);
	});

	it('显式时间优先，投递和点击都核对当前账号与已改期/完成的任务', async () => {
		const root = database();
		const c = client(root);
		const other = client(root, database(), 'other');
		await c.subscribe();
		task(root, 'milk', {title:'牛奶', due_date:'2027-01-01',due_time:'09:00', remind_at:'2027-01-01T08:55'});
		const send = vi.fn().mockResolvedValue(undefined);
		set('01T08:30');
		await c.tick(send);
		expect(send).not.toHaveBeenCalled();
		set('01T08:55');
		await Promise.all([c.tick(send), c.tick(send)]);
		expect(send).toHaveBeenCalledTimes(1);
		const path = '/events/' + send.mock.calls[0][1];
		expect(await (await c.call(path)).json()).toMatchObject({body:'牛奶',task:'milk'});
		expect((await other.call(path)).status).toBe(404);
		task(root, 'milk', {remind_at:'2027-01-01T09:55'});
		expect((await c.call(path)).status).toBe(404);
		set('01T09:55');
		await c.tick(send);
		expect(send).toHaveBeenCalledTimes(2);
		task(root, 'milk', {status:'done'});
		expect((await c.call('/events/' + send.mock.calls[1][1])).status).toBe(404);
	});

	it('跨午夜提前半小时、排除已完成父任务下的子项和纯日期，晨报每日一次', async () => {
		const root = database();
		const c = client(root);
		const prefs = {...policy(root), morning:true};
		bindPolicy(root, () => prefs);
		await c.subscribe();
		task(root,'a',{title:'提交',due_date:'2027-01-02',due_time:'00:10'});
		task(root,'b',{title:'牛奶',due_date:'2027-01-01',tier:1,planned_date:'2027-01-01'});
		task(root,'c',{title:'邮件',status:'cancelled'});
		task(root,'d',{title:'回复',parent_id:'c',tier:1,remind_at:'2027-01-01T08:00'});
		const send = vi.fn().mockResolvedValue(undefined);
		set('01T08:00');
		await c.tick(send);
		await c.tick(send);
		expect(send).toHaveBeenCalledTimes(1);
		expect(await (await c.call('/events/' + send.mock.calls[0][1])).json()).toMatchObject({body:'牛奶',title:'Candy · 今天有 1 件事'});
		prefs.morningTime = '08:30';
		set('01T08:30');
		await c.tick(send);
		expect(send).toHaveBeenCalledTimes(1);
		set('01T23:40');
		await c.tick(send);
		expect(send).toHaveBeenCalledTimes(2);
		expect(await (await c.call('/events/' + send.mock.calls[1][1])).json()).toMatchObject({task:'a',title:'Candy · 00:10 截止'});
	});

	it('重启后沿用原密钥，已发不重复，短时停机可追赶', async ({onTestFinished}) => {
		const dir = mkdtempDisposableSync(join(tmpdir(),'candy-push-'));
		onTestFinished(() => dir.remove());
		const path = join(dir.path, 'root.sqlite');
		const db = database(path);
		const c = client(db);
		await c.subscribe();
		const config = await c.config();
		task(db,'a',{title:'一',remind_at:'2027-01-01T07:10'});
		task(db,'b',{title:'二',remind_at:'2027-01-01T07:20'});
		const send = vi.fn().mockResolvedValue(undefined);
		set('01T07:10');
		await c.tick(send);
		expect(send).toHaveBeenCalledTimes(1);
		db.close();
		opened.delete(db);
		set('01T07:30');
		const reopened = database(path);
		const restart = client(reopened, reopened, 'owner', c.token);
		expect(await restart.config()).toEqual(config);
		await restart.tick(send);
		expect(send).toHaveBeenCalledTimes(2);
	});

	it('网络失败后等待重试，失效订阅自动移除', async () => {
		const root = database();
		const c = client(root);
		await c.subscribe();
		task(root,'a',{title:'测试',remind_at:'2027-01-01T07:10'});
		const send = vi.fn().mockRejectedValueOnce({statusCode:503}).mockRejectedValueOnce({statusCode:410});
		set('01T07:10');
		await c.tick(send);
		await c.tick(send);
		expect(send).toHaveBeenCalledTimes(1);
		set('01T07:11');
		await c.tick(send);
		expect(send.mock.calls[0][1]).toBe(send.mock.calls[1][1]);
		expect((await c.config()).endpoint).toBeNull();
	});

	it('同设备换号替换绑定，撤销、登出和过期后停止投递', async () => {
		const root = database();
		const first = client(root);
		const db = database();
		const other = client(root, db, 'other');
		await first.subscribe();
		await other.subscribe();
		expect((await first.config()).endpoint).toBeNull();
		task(root,'a',{title:'一',remind_at:'2027-01-01T08:00'});
		task(db,'a',{title:'二',remind_at:'2027-01-01T08:00'});
		const send = vi.fn().mockResolvedValue(undefined);
		set('01T08:00');
		await first.tick(send);
		expect(send).not.toHaveBeenCalled();
		await other.tick(send);
		expect(send).toHaveBeenCalledTimes(1);
		destroySession(root,other.token);
		expect((await other.call('/events/' + send.mock.calls[0][1])).status).toBe(404);
		await first.subscribe();
		revokePush(root, 'owner');
		expect((await first.config()).endpoint).toBeNull();
		await first.subscribe();
		vi.setSystemTime(new Date('2027-03-01T08:00:00+08:00'));
		await first.tick(send);
		expect((await first.config()).endpoint).toBeNull();
	});
});
