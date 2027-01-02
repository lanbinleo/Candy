import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accounts } from '../src/accounts.ts';
import { createApp } from '../src/app.ts';
import { createSession, COOKIE } from '../src/auth.ts';
import { openDb } from '../src/db.ts';
import { policy } from '../src/policy.ts';

const pass='guest-password';
function setup(file=':memory:') {
	const root=openDb(file);
	const dir=accounts(root);
	const app=createApp(root,dir);
	const sessions=new Map<string,string>();
	const owner=COOKIE+'='+createSession(root,null).token;
	async function call(cookie:string,path:string,body?:unknown, method=body?'POST':'GET', user?:string) {
		user ??= sessions.get(cookie);
		const result=await app.request('/api'+path,{method,headers:{
			cookie,'content-type':'application/json',...(user?{'X-Candy-User':user}:{})
		},body:JSON.stringify(body)});
		return {status:result.status,headers:result.headers,json:async()=>JSON.parse(await result.text())};
	}
	async function joinMember(username='member', simple=true) {
		const invite=await call(owner,'/admin/invites',{simple});
		const {token}=await invite.json();
		const result=await call('','/auth/register',{token,username,password:pass});
		expect(result.status).toBe(204);
		const cookie=result.headers.get('set-cookie')!.split(';')[0];
		const profile=await (await call(cookie,'/auth/me')).json();
		sessions.set(cookie,profile.id);
		return {cookie,profile,token};
	}
	return {root,dir,owner,call,joinMember,close(){dir.close();root.close();}};
}

describe('邀请、账号归属与权限',()=>{
	it('注册只接受有效的一次性邀请，个人选择不能越过管理员授权',async()=>{
		const {call,owner,joinMember,root}=setup();
		const {cookie,profile,token}=await joinMember();
		expect(profile).toMatchObject({simple:true,admin:false,home:'assistant',onboarded:false});
		expect((await call('','/auth/register',{token,username:'reuse',password:pass})).status).toBe(400);
		for(const expired of [false,true]) {
			const next=await (await call(owner,'/admin/invites',{simple:true})).json();
			if(expired) root.prepare("UPDATE invitation SET expires='2000-01-01' WHERE id=?").run(next.id);
			else expect((await call(owner,'/admin/invites/'+next.id,undefined,'DELETE')).status).toBe(204);
			expect((await call('','/auth/register',{token:next.token,username:'gone',password:pass})).status).toBe(400);
		}
		expect((await call(cookie,'/admin')).status).toBe(403);
		expect((await call(cookie,'/profile',{admin:true},'PATCH')).status).toBe(400);
		expect((await call(cookie,'/time/config')).status).toBe(403);
		expect((await call(cookie,'/profile',{selected:['time','voice']},'PATCH')).status).toBe(200);
		expect((await call(cookie,'/time/config')).status).toBe(200);
		expect((await call(owner,'/admin/users/'+profile.id,{allowed:['voice']},'PATCH')).status).toBe(204);
		const changed=await (await call(cookie,'/profile',{selected:['time','voice','ai']},'PATCH')).json();
		expect(changed.features).toEqual(['voice']);
		for(const path of ['/stats','/time/config','/assistant/state','/push/device'])
			expect((await call(cookie,path)).status).toBe(403);
	});
	it('独立处理相同任务 ID、导出与恢复，旧队列不会写到新账号',async()=>{
		const {call,owner,joinMember}=setup();
		const {cookie,profile}=await joinMember();
		for(const [session,title] of [[owner,'旧账号'],[cookie,'新账号']])
			expect((await call(session,'/tasks',{id:'same',title})).status).toBe(201);
		const payload={changes:[{id:'same',updated_at:'2099-10-10T10:00:00Z',fields:{title:'错误队列'}}]};
		expect((await call(cookie,'/sync',payload,'POST','')).status).toBe(401);
		expect((await call(cookie,'/time/entries',[],'POST','')).status).toBe(401);
		expect((await call(cookie,'/sync',payload,'POST','owner')).status).toBe(401);
		expect((await (await call(cookie,'/sync',undefined,'GET',profile.id)).json()).tasks[0].title).toBe('新账号');
		const backup=await (await call(cookie,'/export')).json();
		expect(backup.version).toBe(1);
		expect(backup.time).toBeUndefined();
		const full=await (await call(owner,'/export')).json();
		expect(full.version).toBe(2);
		expect((await call(cookie,'/import',full)).status).toBe(400);
		expect((await call(cookie,'/import',{version:1,tasks:[]})).status).toBe(200);
		expect((await (await call(owner,'/tasks')).json()).tasks[0].title).toBe('旧账号');
		expect((await call(cookie,'/import',backup)).status).toBe(200);
		expect((await (await call(cookie,'/tasks')).json()).tasks[0].title).toBe('新账号');
	});
	it('收紧提醒权限保留旧值，支持分钟级编辑、离线改标题与恢复显示',async()=>{
		const {call,joinMember}=setup();
		const {cookie,profile}=await joinMember();
		const fields={id:'a',title:'缴费',remind_at:'2027-03-02T09:10',due_date:'2027-03-05',due_time:'12:30'};
		expect((await call(cookie,'/tasks',fields)).status).toBe(201);
		await call(cookie,'/profile',{selected:[]},'PATCH');
		expect((await call(cookie,'/tasks/a',{remind_at:'2027-03-02T11:10'},'PATCH')).status).toBe(400);
		const synced=await call(cookie,'/sync',{changes:[{id:'a',updated_at:'2099-02-01T10:00:00Z',fields:{title:'交电费',remind_at:'2027-03-02T11:10'}}]},'POST',profile.id);
		expect((await synced.json()).tasks[0]).toMatchObject({title:'交电费',remind_at:null});
		await call(cookie,'/profile',{selected:['reminders']},'PATCH');
		expect((await (await call(cookie,'/tasks')).json()).tasks[0]).toMatchObject({...fields,title:'交电费'});
	});
	it('按账号限制 AI 请求，后台不回显密钥、密码或对话',async()=>{
		const {call,owner,joinMember,dir}=setup();
		const {profile}=await joinMember();
		await call(owner,'/admin/provider',{key:'unit-key-only',model:'m1'},'PATCH');
		await call(owner,'/admin/users/'+profile.id,{quota:1},'PATCH');
		const service=policy(dir.database(profile.id));
		expect(service.model).toBe('m1');
		service.charge();
		expect(service.charge).toThrow(/用完/);
		const admin=await (await call(owner,'/admin')).json();
		expect(admin.members.find((m:{id:string})=>m.id===profile.id).used).toBe(1);
		expect(JSON.stringify(admin)).not.toMatch(/unit-key-only|hash|memory|password/);
	});
	it('密码变更、撤销会话与账号停用立即生效，重启后仍沿用独立文件',async()=>{
		const path=join(mkdtempSync(join(tmpdir(),'candy-accounts-')),'main.db');
		const first=setup(path);
		const {cookie,profile}=await first.joinMember('家庭用户');
		await first.call(cookie,'/tasks',{title:'保留'});
		first.close();
		const {call,owner,close}=setup(path);
		expect((await (await call(cookie,'/tasks',undefined,'GET',profile.id)).json()).tasks[0].title).toBe('保留');
		const reset=(data:unknown)=>call(owner,'/admin/users/'+profile.id,data,'PATCH');
		await reset({password:'new-test-pass'});
		expect((await call(cookie,'/tasks')).status).toBe(401);
		const login=(password:string)=>call('','/auth/login',{username:'家庭用户',password});
		expect((await login(pass)).status).toBe(401);
		const next=(await login('new-test-pass')).headers.get('set-cookie')!.split(';')[0];
		expect((await call(next,'/tasks',undefined,'GET',profile.id)).status).toBe(200);
		await reset({revoke:true});
		expect((await call(next,'/tasks',undefined,'GET',profile.id)).status).toBe(401);
		await reset({disabled:true});
		expect((await login('new-test-pass')).status).toBe(401);
		close();
	});
});

it('旧库首次迁移自动快照，失败回滚、重试与从快照恢复都能读到原始记录',async()=>{
	const folder=mkdtempSync(join(tmpdir(),'candy-legacy-'));
	const path=join(folder,'candy.db');
	const old=setup(path);
	await old.call(old.owner,'/tasks',{title:'老清单'});
	old.root.exec(`UPDATE assistant_memory SET content='历史记忆';
		DROP TABLE account;
		ALTER TABLE session DROP COLUMN account_id;
		ALTER TABLE task DROP COLUMN planned_date;
		ALTER TABLE task DROP COLUMN remind_at;`);
	old.close();
	const before=new DatabaseSync(path);
	before.exec("CREATE TRIGGER fail_once BEFORE INSERT ON assistant_memory BEGIN SELECT RAISE(ABORT, '模拟迁移异常'); END");
	before.close();
	expect(()=>openDb(path)).toThrow('模拟迁移异常');
	const retry=new DatabaseSync(path);
	expect(retry.prepare("SELECT 1 FROM pragma_table_info('session') WHERE name='account_id'").get()).toBeUndefined();
	retry.exec('DROP TRIGGER fail_once');
	retry.close();
	for(const attempt of [1,2]) {
		const migrated=setup(path);
		expect((await (await migrated.call(old.owner,'/tasks')).json()).tasks[0].title).toBe('老清单');
		expect(migrated.root.prepare('SELECT content FROM assistant_memory').get()?.content).toBe('历史记忆');
		migrated.close();
		expect(readdirSync(folder).filter(f=>f.includes('.pre-accounts-'))).toHaveLength(2);
	}
	const snap=readdirSync(folder).filter(f=>f.includes('.pre-accounts-')).sort().at(-1)!;
	const restored=join(folder,'restored.db');
	copyFileSync(join(folder,snap),restored);
	const copy=setup(restored);
	expect((await (await copy.call(old.owner,'/auth/me')).json()).admin).toBe(true);
	expect((await (await copy.call(old.owner,'/tasks')).json()).tasks[0].title).toBe('老清单');
	copy.close();
});

it('模式切换分别恢复两套偏好与助理上下文，共用清单且保留日迹',async()=>{
	const {call,owner,close}=setup();
	const patch=async (data:unknown)=> (await call(owner,'/profile',data,'PATCH')).json();
	const original={home:'list',simple:false,selected:['ai','time','reminders','voice','plans'],advance:false,morning:true,defaultTime:'08:17',morningTime:'06:31'};
	await patch(original);
	await call(owner,'/assistant/memory',{content:'原有偏好'},'PATCH');
	await call(owner,'/tasks',{title:'保留清单'});
	const backup=await (await call(owner,'/export')).json();
	expect(await patch({simple:true})).toMatchObject({simple:true,home:'assistant',otherMode:original});
	expect((await call(owner,'/time/config')).status).toBe(403);
	expect((await (await call(owner,'/assistant/state')).json()).memory.content).toBe('');
	await patch({morningTime:'11:11',selected:['ai','reminders']});
	await call(owner,'/tasks',{title:'简洁模式新增'});
	expect(await patch({simple:false})).toMatchObject(original);
	expect((await (await call(owner,'/assistant/state')).json()).memory.content).toBe('原有偏好');
	const restored=await (await call(owner,'/export')).json();
	expect(restored.time).toEqual(backup.time);
	expect(restored.tasks).toHaveLength(2);
	expect(await patch({simple:true})).toMatchObject({selected:['ai','reminders'],morningTime:'11:11'});
	close();
});
