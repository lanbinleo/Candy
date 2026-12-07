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
		ALTER TABLE time_tag DROP COLUMN archived;
		UPDATE meta SET value=1 WHERE key='time_schema';
	`);
	const { migrateTime } = await import('../src/time/model.ts');
	migrateTime(db);
	expect(db.prepare("SELECT value FROM meta WHERE key='time_schema'").get()!.value).toBe(3);
	expect(db.prepare('SELECT COUNT(*) AS n FROM time_category').get()!.n).toBe(0);
	migrateTime(db);
});

it('migrates existing task IDs and keeps links independent of titles and backups', async () => {
	const { db, request } = api();
	db.exec(`
		ALTER TABLE time_entry DROP COLUMN task_id;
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
