import { expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { openDb, currentRev } from '../src/db.ts';
import { COOKIE, createSession } from '../src/auth.ts';
import type { Entry, Tag } from '../src/time/model.ts';
import type { summarize } from '../src/time/stats.ts';
import type { exportTime } from '../src/time/backup.ts';

type Backup = {version:number; tasks:unknown[]; time:ReturnType<typeof exportTime>};
async function read<T>(response:Promise<Response>|Response):Promise<T> {
	const res=await response;
	expect(res.ok).toBe(true);
	return await res.json() as T;
}

const day = '2026-12-06';
const block = { date:day, start_min:480, duration_min:40, title:'阅读', category_id:'growth' };
function api() {
	const db=openDb(':memory:'), app=createApp(db), session=createSession(db,null);
	const request=(method:string,path:string,data?:unknown,headers:Record<string,string>={}) =>
		app.request('/api'+path,{method,headers:{Cookie:COOKIE+'='+session.token,'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
	return { db,app,request };
}

it('batch adapters retry by source_ref, split midnight, and roll back on either day', async()=>{
	const {request,app}=api();
	expect((await app.request('/api/time/config')).status).toBe(401);
	const row={...block,start_min:1430,duration_min:30,source_ref:'external:lesson:1'};
	const first=await request('POST','/time/entries',[row]);
	expect(first.status).toBe(201);
	expect((await read<Entry[]>(first)).map(e=>[e.date,e.start_min,e.duration_min])).toEqual([[day,1430,10],['2026-12-07',0,20]]);
	expect((await request('POST','/time/entries',[row])).status).toBe(201);
	expect((await request('POST','/time/entries',[block,{...block,start_min:490}])).status).toBe(409);
	expect(await (await request('GET','/time/entries?date='+day)).json()).toHaveLength(1);
	expect((await request('POST','/time/entries',{...block,date:'2026-12-05',start_min:1435,duration_min:1440})).status).toBe(409);
	expect(await (await request('GET','/time/entries?date=2026-12-05')).json()).toEqual([]);
});

it('sleep fills only uncovered minutes and split preserves totals and review data',async()=>{
	const {request}=api();
	const [e]=await read<Entry[]>(request('POST','/time/entries',{...block,start_min:30,happiness:8,custom_weights:[.7,.3,0]}));
	const added=await read<Entry[]>(request('POST','/time/sleep/apply?date='+day));
	expect(added.map(s=>[s.start_min,s.duration_min])).toEqual([[0,30],[70,410],[1350,90]]);
	expect(await (await request('POST','/time/sleep/apply?date='+day)).json()).toEqual([]);
	const updated=await read<Entry>(request('PATCH','/time/entries/'+e.id,{note:'复盘'}));
	expect(updated.happiness).toBe(8);
	expect((await request('PATCH','/time/entries/'+e.id,{title:'stale'},{'If-Match':'stale'})).status).toBe(409);
	expect((await request('POST','/time/entries/'+e.id+'/split',{split_at_min:70})).status).toBe(400);
	const pair=await read<Entry[]>(request('POST','/time/entries/'+e.id+'/split',{split_at_min:47}));
	expect(pair.map(v=>[v.start_min,v.duration_min,v.note])).toEqual([[30,17,'复盘'],[47,23,'复盘']]);
	expect((await request('PUT','/time/settings',{unit_min:15,sleep_start:1350,sleep_end:480})).status).toBe(200);
	const stats=await read<ReturnType<typeof summarize>>(request('GET','/time/stats?date='+day));
	expect(stats.total_min).toBe(570);expect(stats.buckets.sleep).toBe(530);expect(stats.spectrum[0]).toBeCloseTo(28);expect(stats.spectrum.slice(1)).toEqual([12,0]);
});

it('v1 preserves the journal, v2 restores it and invalid or previewed imports leave both modules intact',async()=>{
	const {db,request}=api();
	const tag=await read<Tag>(request('POST','/time/tags',{kind:'person',name:'同学',description:'旧名'}));
	await request('POST','/time/entries',{...block,people:[tag.id],happiness:9});
	await request('PATCH','/time/tags/'+tag.id,{name:'伙伴',description:'新描述'});
	await request('PUT','/time/settings',{unit_min:5,sleep_start:1345,sleep_end:475});
	const v1={version:1,tasks:[{id:'legacy',title:'旧任务',updated_at:'2026-12-03T08:00:00.000Z'}]};
	expect((await request('POST','/import',v1)).status).toBe(200);
	const data=await read<Backup>(request('GET','/export'));
	expect(data.version).toBe(2);expect(data.time.entries).toHaveLength(1);expect(data.time.tags[0].name).toBe('伙伴');
	const rev=currentRev(db);
	expect((await request('POST','/import?dry_run=1',data)).status).toBe(200);expect(currentRev(db)).toBe(rev);
	const broken=structuredClone(data);broken.tasks=[];broken.time.tags=[];
	expect((await request('POST','/import',broken)).status).toBe(400);
	expect(currentRev(db)).toBe(rev);
	expect((await read<Backup>(request('GET','/export'))).time).toEqual(data.time);
	expect((await read<{tasks:unknown[]}>(request('GET','/tasks'))).tasks).toHaveLength(1);
	const fresh=api();
	expect((await fresh.request('POST','/import',data)).status).toBe(200);
	expect((await read<Backup>(fresh.request('GET','/export'))).time).toEqual(data.time);
	expect((await read<ReturnType<typeof summarize>>(fresh.request('GET','/time/stats?date='+day))).tags[0]).toMatchObject({name:'伙伴',average:9,count:1});
});

it('skipped blocks fill the timeline but stay out of every statistic',async()=>{
	const {request}=api();
	await read(request('POST','/time/entries',block));
	await read(request('POST','/time/entries',{date:day,start_min:600,duration_min:120,title:'略过',category_id:'skipped',happiness:null}));
	expect(await (await request('GET','/time/entries?date='+day)).json()).toHaveLength(2);
	const stats=await read<ReturnType<typeof summarize>>(request('GET','/time/stats?date='+day));
	expect(stats.total_min).toBe(40);
	expect(stats.buckets.necessary).toBe(0);
	expect(stats.spectrum[0]).toBe(40);
});

it('categories: edit built-ins, create custom ones, protect used ones, and survive backups',async()=>{
	const {request}=api();
	type Cat={id:string;name:string;bucket:string;builtin:boolean;archived:boolean;weights:number[];titles:string[]};
	const cats=async()=>(await read<{categories:Cat[]}>(request('GET','/time/config'))).categories;
	const growth=(await cats()).find(c=>c.id==='growth')!;
	const edited=await read<Cat>(request('PUT','/time/categories/growth',{name:'学习',color:'#4A90E2',bucket:'necessary',titles:['刷题']}));
	expect(edited).toMatchObject({name:'学习',bucket:'necessary',titles:['刷题'],weights:[1,0,0],builtin:true});
	expect((await request('PUT','/time/categories/growth',{name:'学习',color:'#4A90E2',bucket:'necessary',titles:[],weights:[0,1,0]})).status).toBe(400);
	await read(request('POST','/time/entries',block));
	let stats=await read<ReturnType<typeof summarize>>(request('GET','/time/stats?date='+day));
	expect(stats.buckets.necessary).toBe(40);
	const reset=await read<{category:Cat}>(request('DELETE','/time/categories/growth'));
	expect(reset.category.name).toBe(growth.name);

	const custom=await read<Cat>(request('POST','/time/categories',{name:'练琴',color:'#123456',bucket:'discretionary',titles:['音阶'],weights:[0,0,1]}));
	expect(custom).toMatchObject({builtin:false,archived:false});
	expect((await cats()).at(-1)!.id).toBe('skipped');
	await read(request('POST','/time/entries',{...block,start_min:600,category_id:custom.id}));
	expect((await request('POST','/time/entries',{...block,start_min:700,category_id:'nope'})).status).toBe(400);
	stats=await read<ReturnType<typeof summarize>>(request('GET','/time/stats?date='+day));
	expect(stats.spectrum[2]).toBe(40);
	expect((await request('DELETE','/time/categories/'+custom.id)).status).toBe(409);
	await read(request('PUT','/time/categories/'+custom.id,{name:'练琴',color:'#123456',bucket:'discretionary',titles:[],archived:true}));
	expect((await cats()).find(c=>c.id===custom.id)).toMatchObject({archived:true,weights:[0,0,1]});

	const backup=await read<Backup>(request('GET','/export'));
	expect(backup.time.categories).toHaveLength(1);
	const fresh=api();
	expect((await fresh.request('POST','/import',backup)).status).toBe(200);
	const restored=(await read<{categories:Cat[]}>(fresh.request('GET','/time/config'))).categories;
	expect(restored.find(c=>c.id===custom.id)).toMatchObject({name:'练琴',archived:true});
	const unused=await read<Cat>(request('POST','/time/categories',{name:'临时',color:'#654321',bucket:'necessary',titles:[]}));
	expect((await request('DELETE','/time/categories/'+unused.id)).status).toBe(200);
});

it('upgrades a v1 journal database in place',async()=>{
	const {db}=api();
	db.exec(`
		DROP TABLE time_category;
		ALTER TABLE time_entry DROP COLUMN task_id;
		DROP INDEX time_tag_self;
		ALTER TABLE time_tag DROP COLUMN self;
		ALTER TABLE time_tag DROP COLUMN archived;
		UPDATE meta SET value=1 WHERE key='time_schema';
	`);
	const { migrateTime } = await import('../src/time/model.ts');
	migrateTime(db);
	expect(db.prepare("SELECT value FROM meta WHERE key='time_schema'").get()!.value).toBe(4);
	expect(db.prepare('SELECT COUNT(*) AS n FROM time_category').get()!.n).toBe(0);
	migrateTime(db);
});

it('migrates existing task IDs and keeps links independent of titles and backups', async () => {
	const { db, request } = api();
	db.exec(`
		ALTER TABLE time_entry DROP COLUMN task_id;
		DROP INDEX time_tag_self;
		ALTER TABLE time_tag DROP COLUMN self;
		ALTER TABLE time_tag DROP COLUMN archived;
		UPDATE meta SET value=2 WHERE key='time_schema';
	`);
	const { migrateTime, entryFields } = await import('../src/time/model.ts');
	const { date, start_min, duration_min, source_ref, ...data } = entryFields.parse({ ...block, task_id: 'old-task' });
	const stamp = '2026-12-06T00:00:00.000Z';
	const insert = db.prepare('INSERT INTO time_entry(id,date,start_min,duration_min,source_ref,data) VALUES(?,?,?,?,?,?)');
	insert.run('linked', date, start_min, duration_min, source_ref, JSON.stringify({ ...data, created_at: stamp, updated_at: stamp }));
	insert.run('unlinked', date, start_min + duration_min, duration_min, null, JSON.stringify({ ...data, task_id: undefined, created_at: stamp, updated_at: stamp }));
	migrateTime(db);
	expect(await read<Entry[]>(request('GET', '/time/entries?date=' + date))).toMatchObject([
		{ id: 'linked', title: block.title, task_id: 'old-task', updated_at: stamp },
		{ id: 'unlinked', title: block.title, task_id: null }
	]);
	const renamed = await read<Entry>(request('PATCH', '/time/entries/linked', { title: '独立标题' }));
	expect(renamed).toMatchObject({ title: '独立标题', task_id: 'old-task' });
	const backup = await read<Backup>(request('GET', '/export'));
	const fresh = api();
	expect((await fresh.request('POST', '/import', backup)).status).toBe(200);
	expect((await read<Backup>(fresh.request('GET', '/export'))).time.entries).toEqual(backup.time.entries);
	expect(await read<Entry>(request('PATCH', '/time/entries/linked', { task_id: null }))).toMatchObject({ title: '独立标题', task_id: null });
});

it('counts saved tag usage and retains references when archiving or restoring tags', async () => {
	const { request } = api();
	const person = await read<Tag>(request('POST', '/time/tags', { kind: 'person', name: '伙伴', description: '' }));
	const place = await read<Tag>(request('POST', '/time/tags', { kind: 'place', name: '书店', description: '' }));
	const [entry] = await read<Entry[]>(request('POST', '/time/entries', { ...block, people: [person.id], location: place.id }));
	await read<Entry[]>(request('POST', '/time/entries', { ...block, start_min: 600, people: [person.id] }));
	expect((await read<{ tag_usage: Record<string, number> }>(request('GET', '/time/config'))).tag_usage).toEqual({ [person.id]: 2, [place.id]: 1 });
	expect((await request('PATCH', '/time/tags/' + person.id, { name: person.name, description: '', archived: true })).status).toBe(204);
	expect((await request('POST', '/time/tags', { kind: person.kind, name: person.name, description: '' })).status).toBe(409);
	expect(await read<Entry>(request('PATCH', '/time/entries/' + entry.id, { note: '仍可编辑' }))).toMatchObject({ people: [person.id] });
	const backup = await read<Backup>(request('GET', '/export'));
	const fresh = api();
	expect((await fresh.request('POST', '/import', backup)).status).toBe(200);
	expect((await read<{ tags: Tag[] }>(fresh.request('GET', '/time/config'))).tags).toContainEqual({ ...person, archived: true });
	expect((await fresh.request('PATCH', '/time/tags/' + person.id, { name: person.name, description: '', archived: false })).status).toBe(204);
	expect((await read<{ tags: Tag[] }>(fresh.request('GET', '/time/config'))).tags).toContainEqual(person);
});

it('preserves entry-level mixes when editing or restoring categories', async () => {
	const { request } = api();
	const input = { name: '练琴', color: '#123456', bucket: 'discretionary', titles: [], weights: [1, 0, 0] };
	const cat = await read<{ id: string }>(request('POST', '/time/categories', input));
	await read(request('POST', '/time/entries', { ...block, category_id: cat.id, custom_weights: [.5, .5, 0] }));
	expect((await request('PUT', '/time/categories/' + cat.id, { ...input, weights: [0, 0, 0] })).status).toBe(409);
	const backup = await read<Backup>(request('GET', '/export'));
	const fresh = api();
	expect((await fresh.request('POST', '/import', backup)).status).toBe(200);
	for (const categories of [[{ id: 'skipped', name: '覆盖' }], [...backup.time.categories, ...backup.time.categories]]) {
		const invalid = { ...backup, time: { ...backup.time, categories } };
		expect((await fresh.request('POST', '/import', invalid)).status).toBe(400);
	}
	expect((await read<Backup>(fresh.request('GET', '/export'))).time).toEqual(backup.time);
});

it('逐日评分覆盖空日期，覆盖为被偷走的时间只计一次', async () => {
	const { request } = api();
	await read(request('POST','/time/entries', [
		{...block, date:'2026-11-30', happiness:8},
		{...block, date:'2026-11-30', start_min:600, duration_min:20, bucket:'stolen', happiness:4},
		{...block, date:'2026-11-30', start_min:700, category_id:'skipped'},
		{...block, date:'2026-12-02', category_id:'stolen'}
	]));
	const stats = await read<ReturnType<typeof summarize>>(request('GET','/time/stats?from=2026-11-30&to=2026-12-02'));
	expect(stats.daily).toMatchObject([
		{date:'2026-11-30', entries:2, rated:2, total:12},
		{date:'2026-12-01', entries:0, rated:0, total:0},
		{date:'2026-12-02', entries:1, rated:0, total:0}
	]);
	expect(stats.spectrum).toEqual([40,0,0]);
	expect(stats.buckets.stolen).toBe(60);
});

it('匿名快照保留时长加权分、直方图和陪伴口径', async () => {
	const {request} = api();
	const {readFileSync} = await import('node:fs');
	const fixture: {company:string;score:number;count:number;minutes:number}[] = JSON.parse(readFileSync(new URL('./fixtures/review-minutes.json',import.meta.url),'utf8'));
	const me = await read<Tag>(request('POST','/time/tags',{kind:'person',name:'本人',description:'',self:true}));
	const other = await read<Tag>(request('POST','/time/tags',{kind:'person',name:'伙伴',description:''}));
	let index=0;
	for (const row of fixture) {
		const minutes=Math.floor(row.minutes/row.count);
		for(let i=0;i<row.count;i++) {
			const date=new Date(Date.UTC(2000,0,++index)).toISOString().slice(0,10);
			const people=row.company==='alone'?[me.id]:row.company==='together'?(i%2?[me.id,other.id]:[other.id]):[];
			await read(request('POST','/time/entries',{...block,date,duration_min:minutes+Number(i<row.minutes%row.count),happiness:row.score,people}));
		}
	}
	const stats=await read<ReturnType<typeof summarize>>(request('GET','/time/stats?from=2000-01-01&to=2000-04-01'));
	expect(stats.histogram).toEqual([0,0,20,56,42,376,823,505,283,0]);
	expect(stats.company).toEqual({alone:{count:41,rated_min:1003,score_min:6869},together:{count:25,rated_min:810,score_min:6369}});
	expect(stats.daily.reduce((n,d)=>n+d.rated_min,0)).toBe(2105);
	expect(stats.daily.reduce((n,d)=>n+d.score_min,0)).toBe(15098);
});

it('更换自己具有唯一性，兼容旧备份，修改时长保留复盘时间', async () => {
	const {request}=api();
	const add=(name:string,kind='person',self?:boolean)=>request('POST','/time/tags',{kind,name,description:'',self});
	const first=await read<Tag>(add('人物甲','person',true));
	const second=await read<Tag>(add('人物乙'));
	expect((await request('PATCH','/time/tags/'+second.id,{self:true})).status).toBe(204);
	const config=await read<{tags:Tag[]}>(request('GET','/time/config'));
	expect(config.tags.filter(t=>t.self).map(t=>t.id)).toEqual([second.id]);
	expect((await add('地点甲','place',false)).status).toBe(400);
	const [entry]=await read<Entry[]>(request('POST','/time/entries',{...block,people:[first.id,second.id]}));
	const patch=(data:unknown)=>read<Entry>(request('PATCH','/time/entries/'+entry.id,data));
	expect((await patch({duration_min:30})).reviewed_at).toBeNull();
	const stamp=(await patch({note:'复盘'})).reviewed_at;
	expect(stamp).toBeTruthy();
	expect((await patch({title:'新名称',people:[second.id,first.id]})).reviewed_at).toBe(stamp);
	const backup=await read<Backup>(request('GET','/export'));
	const fresh=api();
	expect((await fresh.request('POST','/import',backup)).status).toBe(200);
	expect((await read<Backup>(fresh.request('GET','/export'))).time.tags).toEqual(backup.time.tags);
	const old={...backup,time:{...backup.time,tags:backup.time.tags.map(({self,...tag})=>tag)}};
	expect((await fresh.request('POST','/import',old)).status).toBe(200);
	expect((await read<Backup>(fresh.request('GET','/export'))).time.tags.every(t=>!t.self)).toBe(true);
});

it('按分钟加权，已评睡眠计入覆盖且不重复计入分类',async()=>{
	const {request}=api();
	await read(request('POST','/time/entries',[
		{...block,start_min:0,duration_min:3,happiness:9},
		{...block,start_min:3,duration_min:60,happiness:8,bucket:'sleep'},
		{...block,start_min:63,duration_min:10,bucket:'sleep'},
		{...block,start_min:73,duration_min:10}
	]));
	const stats=await read<ReturnType<typeof summarize>>(request('GET','/time/stats?date='+day));
	expect(stats.daily[0]).toMatchObject({rated:2,total:17,logged_min:73,rated_min:63,score_min:507});
	expect(stats.blocks).toHaveLength(3);
	expect(stats.histogram.reduce((sum,n)=>sum+n,0)).toBe(63);
	expect(stats.categories).toEqual([{id:'growth',minutes:73,rated_min:63,score_min:507}]);
	expect(stats.company).toBeNull();
});

it('人物地点建议排除相邻睡眠、略过和未来同名记录',async()=>{
	const {request}=api();
	const tag=async(kind:string,name:string)=>(await read<Tag>(request('POST','/time/tags',{kind,name,description:''}))).id;
	const person=await tag('person','示例人物'), location=await tag('place','示例地点');
	const previous={...block,date:'2026-12-05',people:[person],location};
	const [, adjacent, current]=await read<Entry[]>(request('POST','/time/entries',[
		previous,{...previous,date:day,title:'午休',bucket:'sleep'},
		{...block,start_min:520},{...previous,date:'2026-12-07'}
	]));
	const choices=()=>read<{label:string;people:string[];location:string}[]>(request('GET','/time/entries/'+current.id+'/review-suggestions'));
	const last={label:'上次「阅读」',people:[person],location};
	expect(await choices()).toEqual([last]);
	await read(request('PATCH','/time/entries/'+adjacent.id,{category_id:'skipped',bucket:null}));
	expect(await choices()).toEqual([last]);
	await read(request('PATCH','/time/entries/'+adjacent.id,{category_id:'growth'}));
	expect(await choices()).toEqual([{...last,label:'同上一段'}]);
});
