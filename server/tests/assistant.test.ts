import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSession, COOKIE } from '../src/auth.ts';
import { openDb } from '../src/db.ts';
import { createApp } from '../src/app.ts';
import { applyChange, getTask } from '../src/tasks.ts';

vi.mock('../src/config.ts', async importOriginal => ({ ...await importOriginal<typeof import('../src/config.ts')>(), DEEPSEEK_API_KEY:'test-key' }));

let db:ReturnType<typeof openDb>;
let app:ReturnType<typeof createApp>;
let cookie:string;
beforeEach(()=>{db=openDb(':memory:');app=createApp(db);cookie=COOKIE+'='+createSession(db,null).token;});
const request=(path:string,init:RequestInit={})=>app.request('/api/assistant'+path,{...init,headers:{cookie,...init.headers}});
const sse=(items:unknown[])=>new Response(new ReadableStream({start(c){for(const item of items)c.enqueue(new TextEncoder().encode('data: '+JSON.stringify(item)+'\n\n'));c.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));c.close();}}),{headers:{'Content-Type':'text/event-stream'}});
function toolStream(name:string,args:unknown) {
	return sse([{choices:[{delta:{tool_calls:[{index:0,id:'call-1',type:'function',function:{name,arguments:JSON.stringify(args)}}]},finish_reason:'tool_calls'}]}]);
}

afterEach(()=>vi.unstubAllGlobals());

it('stores one cloud-backed conversation and requires approval for task writes',async()=>{
	vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(toolStream('create_task',{title:'整理行李',tier:2,subtasks:['准备护照']})));
	const response=await request('/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:'帮我准备出差行李'})});
	expect(response.status).toBe(200);
	const stream=await response.text();expect(stream).toContain('event: approval');expect(stream).toContain('整理行李');
	expect(db.prepare('SELECT count(*) AS n FROM task').get()?.n).toBe(0);
	const state=await (await request('/state')).json() as any;
	expect(state.messages.some((m:any)=>m.role==='user'&&m.content==='帮我准备出差行李')).toBe(true);
	expect(state.approvals).toHaveLength(1);
	const approved=await request('/approvals/'+state.approvals[0].id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({decision:'approve'})});
	expect(approved.status).toBe(200);expect(db.prepare('SELECT count(*) AS n FROM task').get()?.n).toBe(2);
	expect([...db.prepare('SELECT id FROM task').all()].map((r:any)=>getTask(db,r.id)?.title)).toContain('整理行李');
});

it('rejecting an approval leaves Candy task data unchanged and persists the event',async()=>{
	vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(toolStream('create_task',{title:'买牛奶'})));
	const chat=await request('/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:'帮我加一条买牛奶'})});
	const stream=await chat.text();expect(stream).toContain('event: approval');
	const state=await (await request('/state')).json() as any;
	expect(state.approvals).toHaveLength(1);
	await request('/approvals/'+state.approvals[0].id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({decision:'reject'})});
	expect(db.prepare('SELECT count(*) AS n FROM task').get()?.n).toBe(0);
	expect(db.prepare("SELECT count(*) AS n FROM assistant_message WHERE kind='event' AND content='审批已拒绝'").get()?.n).toBe(1);
});

it('executes only the approved subset of a batched proposal',async()=>{
	vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(sse([{choices:[{delta:{tool_calls:[
		{index:0,id:'call-1',type:'function',function:{name:'create_task',arguments:JSON.stringify({title:'任务甲'})}},
		{index:1,id:'call-2',type:'function',function:{name:'create_task',arguments:JSON.stringify({title:'任务乙'})}}
		]},finish_reason:'tool_calls'}]}])));
	const response=await request('/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:'建两条任务'})});
	expect((await response.text())).toContain('event: approval');
	const state=await (await request('/state')).json() as any;expect(state.approvals[0].actions).toHaveLength(2);
	await request('/approvals/'+state.approvals[0].id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({decision:'approve',indices:[1]})});
	const rows=db.prepare('SELECT id FROM task').all() as any[];
	expect(rows).toHaveLength(1);expect(getTask(db,rows[0].id)?.title).toBe('任务乙');
});

it('uses DeepSeek Search API as an approved read-only tool and cites sources',async()=>{
	const upstream=vi.fn()
		.mockResolvedValueOnce(toolStream('search_web',{query:'Candy official documentation'}))
		.mockResolvedValueOnce(Response.json({results:[{title:'Candy Docs',url:'https://example.com/docs',snippet:'Official documentation'}]}))
		.mockResolvedValueOnce(sse([{choices:[{delta:{content:'我找到官方资料。'},finish_reason:'stop'}]}]));
	vi.stubGlobal('fetch',upstream);
	const response=await request('/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:'帮我搜索 Candy 文档'})});
	const body=await response.text();expect(body).toContain('我找到官方资料。');expect(body).toContain('https://example.com/docs');
	expect(upstream.mock.calls[1]?.[0]).toBe('https://api.deepseek.com/v1/tools/search');
	expect(db.prepare("SELECT count(*) AS n FROM assistant_approval").get()?.n).toBe(0);
});

it('puts actual journal writes behind approval and stores them outside future plans',async()=>{
	vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(toolStream('create_time_entry',{date:'2026-12-18',start_min:600,duration_min:30,category_id:'growth',title:'读书',happiness:8})));
	const response=await request('/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:'补记今天十点读书半小时，快乐八分'})});
	expect(await response.text()).toContain('event: approval');
	const before=await (await request('/state')).json() as any;expect(before.approvals).toHaveLength(1);
	expect(db.prepare('SELECT count(*) AS n FROM time_entry').get()?.n).toBe(0);
	await request('/approvals/'+before.approvals[0].id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({decision:'approve'})});
	expect(db.prepare('SELECT count(*) AS n FROM time_entry').get()?.n).toBe(1);
	expect(db.prepare('SELECT count(*) AS n FROM assistant_plan').get()?.n).toBe(0);
});

it('rejects private-network webpage targets before contacting DeepSeek Fetch',async()=>{
	const upstream=vi.fn().mockResolvedValueOnce(toolStream('fetch_webpage',{url:'http://127.0.0.1:3000/private'})).mockResolvedValueOnce(sse([{choices:[{delta:{content:'我不能读取本机地址。'},finish_reason:'stop'}]}]));
	vi.stubGlobal('fetch',upstream);
	const response=await request('/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:'读取这个页面'})});
	const text=await response.text();
	expect(text).toContain('event: done');
	expect(upstream).toHaveBeenCalledTimes(2);
	expect(upstream.mock.calls[1]?.[0]).toBe('https://api.deepseek.com/chat/completions');
});

it('memory edits are stored separately from task records and clearing chat preserves memory',async()=>{
	await request('/memory',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({content:'用户偏好晚上安排专注任务。'})});
	await request('/messages',{method:'DELETE'});
	const state=await (await request('/state')).json() as any;
	expect(state.memory.content).toContain('晚上安排');
	expect(state.messages.some((m:any)=>m.kind==='memory_context')).toBe(false);
	expect(state.messages.at(-1).content).toContain('长期记忆已保留');
});

it('includes readable impact descriptions in pending approval state',async()=>{
	vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(toolStream('create_task',{title:'从东莞回深圳后整理行李'})));
	const response=await request('/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:'增加一个待办'})});
	expect(await response.text()).toContain('event: approval');
	const stateResponse=await request('/state');
	expect(stateResponse.status).toBe(200);
	const state=await stateResponse.json() as any;
	expect(state.approvals[0].actions[0].description).toBe('新增待办「从东莞回深圳后整理行李」');
});

it('passes each message send time and route context to DeepSeek with thinking enabled',async()=>{
	const upstream=vi.fn().mockResolvedValueOnce(sse([{choices:[{delta:{content:'收到。'},finish_reason:'stop'}]}]));
	vi.stubGlobal('fetch',upstream);
	await (await request('/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:'今天从东莞回深圳，后续出去旅游'})})).text();
	const payload=JSON.parse(String(upstream.mock.calls[0]?.[1]?.body));
	const all=payload.messages.map((m:any)=>String(m.content??'')).join('\n');
	expect(payload.thinking).toEqual({type:'enabled'});
	expect(all).toContain('对应的发送时间');
	expect(all).toContain('今天从东莞回深圳，后续出去旅游');
	expect(all).toContain('不把刚离开的城市推荐成此行目的地');
});

it('offers no memory change when the review finds nothing worth retaining and supplies timestamps',async()=>{
	const oldTime=new Date(Date.now()-10*60_000).toISOString();
	db.prepare("UPDATE assistant_settings SET last_activity_at=?").run(oldTime);
	db.prepare("INSERT INTO assistant_message(id,role,content,kind,meta,created_at) VALUES('travel','user','今天从东莞回深圳，后续出去旅游','message','{}',?)").run(oldTime);
	const upstream=vi.fn().mockImplementation(async(_url:any,init:any)=>{
		const payload=JSON.parse(init.body);
		const joined=payload.messages.map((m:any)=>String(m.content??'')).join('\n');
		expect(joined).toContain('对应的发送时间');
		expect(joined).toContain('整体更新时间：');
		expect(joined).toContain('默认不更新');
		expect(payload.thinking).toEqual({type:'enabled'});
		return Response.json({choices:[{message:{content:JSON.stringify({content:'',reason:''})}}]});
	});
	vi.stubGlobal('fetch',upstream);
	const response=await request('/memory/review',{method:'POST'});
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({reviewed:true,changed:false});
	expect(db.prepare("SELECT count(*) AS n FROM assistant_approval WHERE status='pending'").get()?.n).toBe(0);
});

const post = (path:string,body:unknown,stream=false) => request(path,{
	method:'POST',headers:{'Content-Type':'application/json',Accept:stream?'text/event-stream':'application/json'},body:JSON.stringify(body)
});
const getState = async () => await (await request('/state')).json() as any;

it('resumes thinking tool turns with execution IDs, skipped actions and a fresh approval for the next write',async()=>{
	const batch = [{index:0,id:'first',type:'function',function:{name:'create_task',arguments:'{"title":"甲"}'}},
		{index:1,id:'second',type:'function',function:{name:'create_task',arguments:'{"title":"乙"}'}}];
	const upstream=vi.fn()
		.mockResolvedValueOnce(sse([{choices:[{delta:{reasoning_content:'test-only',tool_calls:batch}}]}]))
		.mockResolvedValueOnce(toolStream('list_tasks',{}))
		.mockResolvedValueOnce(toolStream('create_task',{title:'丙'}))
		.mockResolvedValueOnce(sse([{choices:[{delta:{content:'已完成核对。'}}]}]));
	vi.stubGlobal('fetch',upstream);
	const chat=await (await post('/chat',{message:'按步骤安排'})).text();
	expect(chat).toContain('event: thinking');
	const state=await getState();
	expect(JSON.stringify(state)).not.toContain('test-only');
	const path='/approvals/'+state.approvals[0].id;
	const stream=await (await post(path,{decision:'approve',indices:[1]},true)).text();
	expect(stream).toContain('event: committed');
	expect(stream).toContain('event: approval');
	const turns=JSON.parse(upstream.mock.calls[1][1].body).messages;
	expect(turns.at(-3).reasoning_content).toBe('test-only');
	expect(turns.at(-2)).toMatchObject({role:'tool',tool_call_id:'first',content:expect.stringContaining('skipped')});
	expect(turns.at(-1)).toMatchObject({role:'tool',tool_call_id:'second',content:expect.stringContaining('executed')});
	const tasks=db.prepare('SELECT id FROM task').all();
	expect(tasks).toHaveLength(1);
	expect(turns.at(-1).content).toContain(tasks[0].id);
	expect((await post(path,{decision:'approve'})).status).toBe(400);
	const next=await getState();
	expect(next.approvals).toHaveLength(1);
	expect(next.approvals[0].actions[0].description).toContain('丙');
	await post('/approvals/'+next.approvals[0].id,{decision:'approve'});
	const chain=JSON.parse(upstream.mock.calls[3][1].body).messages;
	const current=chain.slice(chain.findLastIndex((m:any)=>m.role==='user')+1);
	expect(current.map((m:any)=>m.role)).toEqual(['assistant','tool','tool','assistant','tool','assistant','tool']);
	expect(current[0].reasoning_content).toBe('test-only');
	expect(current[1].content).toContain('skipped');
	expect(current[2].content).toContain(tasks[0].id);
	expect(current.filter((m:any)=>m.role==='assistant').every((m:any)=>typeof m.reasoning_content==='string')).toBe(true);
	expect(chain.some((m:any)=>m.role==='assistant' && m.content?.startsWith('审批执行结果'))).toBe(false);
	expect((await getState()).messages.at(-1).content).toBe('已完成核对。');
	expect(db.prepare("SELECT count(*) AS n FROM assistant_message WHERE kind='continuation'").get()?.n).toBe(0);
});

it('resumes a legacy second approval without treating historical receipts as fresh assistant turns',async()=>{
	const upstream=vi.fn().mockResolvedValueOnce(toolStream('create_task',{title:'甲'}))
		.mockResolvedValueOnce(toolStream('create_task',{title:'乙'})).mockResolvedValueOnce(reply('完成'));
	vi.stubGlobal('fetch',upstream);
	await (await post('/chat',{message:'分步创建'})).text();
	await post('/approvals/'+(await getState()).approvals[0].id,{decision:'approve'});
	const pending=(await getState()).approvals[0];
	const saved=db.prepare("SELECT content FROM assistant_message WHERE id=?").get(pending.id);
	db.prepare("UPDATE assistant_message SET meta='{}',content=? WHERE id=?").run(JSON.stringify(JSON.parse(String(saved!.content)).slice(-2)),pending.id);
	await post('/approvals/'+pending.id,{decision:'approve'});
	const {messages}=JSON.parse(upstream.mock.calls[2][1].body);
	expect(messages.at(-4).content).toContain('审批执行结果');
	expect(messages.at(-3)).toMatchObject({role:'user',content:expect.stringContaining('审批反馈')});
	expect(messages.at(-2).tool_calls).toHaveLength(1);
	expect(messages.at(-1).content).toContain('executed');
	expect(db.prepare('SELECT count(*) AS n FROM task').get()?.n).toBe(2);
});

it('retries a temporary model outage once without replaying the transaction',async()=>{
	const upstream=vi.fn().mockResolvedValueOnce(toolStream('create_task',{title:'唯一待办'}))
		.mockResolvedValueOnce(new Response(null,{status:503})).mockResolvedValueOnce(reply('核对完成'));
	vi.stubGlobal('fetch',upstream);
	await (await post('/chat',{message:'创建'})).text();
	const path='/approvals/'+(await getState()).approvals[0].id;
	const stream=await (await post(path,{decision:'approve'},true)).text();
	expect(upstream).toHaveBeenCalledTimes(3);
	expect(upstream.mock.calls[1][1].body).toBe(upstream.mock.calls[2][1].body);
	expect(stream.match(/event: committed/g)).toHaveLength(1);
	expect(stream).toContain('核对完成');
	expect(stream).not.toContain('event: error');
	expect(db.prepare('SELECT count(*) AS n FROM task').get()?.n).toBe(1);
	expect((await post(path,{decision:'approve'})).status).toBe(400);
});

it('keeps committed data and closes approval even if the agent cannot continue',async()=>{
	vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(toolStream('create_task',{title:'唯一待办'})).mockResolvedValueOnce(new Response('sensitive upstream detail',{status:400})));
	await (await post('/chat',{message:'创建'})).text();
	const path='/approvals/'+(await getState()).approvals[0].id;
	const body=await (await post(path,{decision:'approve'},true)).text();
	expect(body).toContain('event: committed');
	expect(body).toContain('所选改动已执行');
	expect(body).toContain('MODEL_HTTP_400');
	expect(body).not.toContain('sensitive upstream detail');
	expect(fetch).toHaveBeenCalledTimes(2);
	expect((await getState()).approvals).toHaveLength(0);
	expect(db.prepare('SELECT count(*) AS n FROM task').get()?.n).toBe(1);
});

it('attributes new preferences to the original statement, preserves existing entries and requires approval',async()=>{
	const source='2026-01-10T16:01:02.000Z';
	db.prepare("UPDATE assistant_settings SET last_activity_at=?").run(source);
	db.prepare("UPDATE assistant_memory SET content='旧偏好'").run();
	db.prepare("INSERT INTO assistant_message(id,role,content,created_at) VALUES('m','user','我一直偏好坐高铁',?)").run(source);
	const upstream=vi.fn().mockResolvedValueOnce(Response.json({choices:[{message:{content:JSON.stringify({
		changed:true,preference:'偏好高铁',reason:'用于推荐交通方式',quote:'我一直偏好坐高铁'
	})}}]})).mockResolvedValueOnce(sse([{choices:[{delta:{content:'已记下。'}}]}]));
	vi.stubGlobal('fetch',upstream);
	const result=await (await post('/memory/review',{})).json() as any;
	expect(result.changed).toBe(true);
	const state=await getState();
	expect(state.memory.content).toBe('旧偏好');
	const args=state.approvals[0].actions[0].args;
	expect(args.source_at).toBe(source);
	expect(args.content).toContain('旧偏好\n[来源 ');
	expect(args.content).toContain('01:02');
	await post('/approvals/'+result.approval_id,{decision:'approve'});
	const body=JSON.parse(upstream.mock.calls[1][1].body);
	expect(body.messages[1].content).toContain(args.content);
	expect(body.messages[1].content).toContain('整体更新时间');
});

const reply = (content:string) => sse([{choices:[{delta:{content},finish_reason:'stop'}]}]);
async function propose(name:string,args:unknown) {
	const upstream=vi.fn().mockResolvedValueOnce(toolStream(name,args)).mockResolvedValueOnce(reply('已处理'));
	vi.stubGlobal('fetch',upstream);
	const chat=await (await post('/chat',{message:'处理这项变更'})).text();
	expect(chat).toContain('event: approval');
	return (await getState()).approvals.at(-1);
}

it('keeps time metadata separate, hides split legacy prefixes, and isolates new threads',async()=>{
	const prefix='[Candy 消息时间：2026/12/18周五 GMT+8 14:15:40]';
	const upstream=vi.fn().mockResolvedValueOnce(sse(['[Ca','ndy 消息时间：',prefix.split('：')[1],'午安'].map(content=>({choices:[{delta:{content}}]}))))
		.mockResolvedValueOnce(reply('收到')).mockResolvedValueOnce(reply('新的回复'));
	vi.stubGlobal('fetch',upstream);
	const body=await (await post('/chat',{message:'之前的问题'})).text();
	expect(body).not.toContain('消息时间');
	expect(body).toContain('午安');
	db.prepare("UPDATE assistant_message SET content=? WHERE role='assistant'").run(prefix+'午安');
	await (await post('/chat',{message:'继续'})).text();
	const {messages}=JSON.parse(upstream.mock.calls[1][1].body);
	expect(messages.find((m:any)=>m.role==='assistant').content).toBe('午安');
	expect(messages.at(-1).content).toBe('继续');
	expect(messages[2].content).toContain('2 assistant');
	expect((await getState()).messages[1].content).toBe('午安');
	await post('/new',{});
	await (await post('/chat',{message:'新问题'})).text();
	expect(upstream.mock.calls[2][1].body).not.toContain('之前的问题');
	expect((await getState()).messages.some((m:any)=>m.content==='之前的问题')).toBe(true);
});

it('creates a tree and edits, moves and inspects a grandchild without touching siblings', async()=>{
	const approval=await propose('create_task',{title:'出行',subtasks:[{title:'证件',subtasks:['护照','签证']},'电子产品']});
	expect((await post('/approvals/'+approval.id,{decision:'approve'})).status).toBe(200);
	const id=(title:string)=>String(db.prepare('SELECT id FROM task WHERE title=?').get(title)!.id);
	const passport=id('护照'),visa=id('签证'),device=id('电子产品');
	expect(getTask(db,passport)!.parent_id).toBe(id('证件'));
	const nested=await propose('create_task',{title:'备份复印件',parent_id:passport});
	expect(nested.actions[0].description).toContain('出行 › 证件 › 护照');
	await post('/approvals/'+nested.id,{decision:'approve'});
	expect(getTask(db,id('备份复印件'))!.parent_id).toBe(passport);
	const change=await propose('update_task',{id:passport,parent_id:device,title:'电子护照',flag:'star',note:'只带一份',status:'done',tier:2,pos:3});
	expect(change.actions[0].description).toContain('电子产品');
	expect((await post('/approvals/'+change.id,{decision:'approve'})).status).toBe(200);
	expect(getTask(db,passport)).toMatchObject({parent_id:device,title:'电子护照',flag:'star',note:'只带一份',tier:2,pos:3,status:'done',completed_at:expect.any(String)});
	expect(getTask(db,visa)!.parent_id).toBe(id('证件'));
	const upstream=vi.fn().mockResolvedValueOnce(toolStream('list_tasks',{status:'done',parent_id:device,search:'一份'}))
		.mockResolvedValueOnce(toolStream('get_task',{id:passport})).mockResolvedValueOnce(reply('已查到'));
	vi.stubGlobal('fetch',upstream);
	await (await post('/chat',{message:'查一下'})).text();
	expect(upstream.mock.calls[1][1].body).toContain('电子护照');
	const result=JSON.parse(JSON.parse(upstream.mock.calls[2][1].body).messages.at(-1).content).result;
	expect(result.path.map((t:any)=>t.title)).toEqual(['出行','电子产品','电子护照']);
	expect(result.children[0].title).toBe('备份复印件');
});

it('rejects cycles at the shared sync boundary and does not apply stale approvals',async()=>{
	const pending=await propose('create_task',{title:'父',subtasks:['子']});
	expect((await post('/new',{})).status).toBe(400);
	await post('/approvals/'+pending.id,{decision:'approve'});
	const root=db.prepare('SELECT id FROM task WHERE parent_id IS NULL').get()!.id;
	const child=db.prepare('SELECT id FROM task WHERE parent_id IS NOT NULL').get()!.id;
	const edit=await propose('update_task',{id:child,title:'变更'});
	const sync=(changes:unknown[])=>app.request('/api/sync',{method:'POST',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify({changes})});
	const updated_at=new Date(Date.now()+5000).toISOString();
	expect((await sync([{id:root,updated_at,fields:{parent_id:child}}])).status).toBe(400);
	expect((await sync([{id:child,updated_at,fields:{title:'手动修改'}}])).status).toBe(200);
	expect((await post('/approvals/'+edit.id,{decision:'approve'})).status).toBe(400);
	expect(getTask(db,String(child))?.title).toBe('手动修改');
	await post('/new',{cancelPending:true});
	expect((await getState()).approvals).toHaveLength(0);
});

it('finds same and similar journal titles across dates and accepts legacy approvals with tag names',async()=>{
	db.exec("INSERT INTO time_tag(id,kind,name,description,self) VALUES('p','person','本人','',1),('loc','place','学校附近','',0)");
	for (const [i,title] of ['通勤','通勤','通勤回家','读书'].entries()){
		const proposal=await propose('create_time_entry',{date:'2026-01-0'+(i+1),start_min:540,duration_min:20,title,category_id:'maintenance'});
		await post('/approvals/'+proposal.id,{decision:'approve'});
	}
	const entry=db.prepare("SELECT id FROM time_entry WHERE date='2026-01-02'").get()!.id;
	const fields={people:['自己'],location:'学校附近',bucket:'necessary',meaning:'neutral',happiness:7,note:'收到礼物'};
	db.prepare("INSERT INTO assistant_approval(id,actions,status,created_at) VALUES('old',?,'pending',?)")
		.run(JSON.stringify([{name:'update_time_entry',args:{id:entry,fields}}]),new Date().toISOString());
	vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(reply('改好了')));
	expect((await post('/approvals/old',{decision:'approve'})).status).toBe(200);
	const find=async (name:string,args:unknown)=>{
		const upstream=vi.fn().mockResolvedValueOnce(toolStream(name,args)).mockResolvedValueOnce(reply('查到了'));
		vi.stubGlobal('fetch',upstream);
		await (await post('/chat',{message:'回查'})).text();
		return JSON.parse(JSON.parse(upstream.mock.calls[1][1].body).messages.at(-1).content).result;
	};
	expect(await find('search_journal',{query:'通勤',match:'exact',limit:1})).toMatchObject({total:2,total_minutes:40,next_offset:1});
	expect((await find('search_journal',{query:'通勤到家',match:'similar'})).items.some((r:any)=>r.title==='通勤回家')).toBe(true);
	expect((await find('search_journal',{query:'礼物',location:'学校附近',person:'自己',from:'2026-01-02'})).total).toBe(1);
	expect(await find('get_time_entry',{id:entry})).toMatchObject({people:['p'],location:'loc',happiness:7,note:'收到礼物'});
	fields.location='不存在的位置';
	db.prepare("INSERT INTO assistant_approval(id,actions,status,created_at) VALUES('bad',?,'pending',?)")
		.run(JSON.stringify([{name:'update_time_entry',args:{id:entry,fields}}]),new Date().toISOString());
	const response=await post('/approvals/bad',{decision:'approve'});
	expect(response.status).toBe(400);
	expect(await response.text()).toContain('找不到地点');
});

it('returns individual validation failures and defers the entire mixed write batch before correction',async()=>{
	const batch=[{name:'create_task',arguments:'{"title":"准备资料"}'},{name:'create_task',arguments:'{"title":"提交","tier":7}'}];
	const upstream=vi.fn().mockResolvedValueOnce(sse([{choices:[{delta:{tool_calls:batch.map((fn,index)=>({id:'c'+index,index,type:'function',function:fn}))}}]}]))
		.mockResolvedValueOnce(toolStream('create_task',{title:'提交',tier:2}));
	vi.stubGlobal('fetch',upstream);
	const body=await (await post('/chat',{message:'安排提交'})).text();
	expect(body).toContain('event: tool_error');
	expect(body).toContain('event: approval');
	const turn=JSON.parse(upstream.mock.calls[1][1].body).messages;
	expect(turn.at(-2)).toMatchObject({role:'tool',tool_call_id:'c0',content:expect.stringContaining('deferred')});
	expect(JSON.parse(turn.at(-1).content).result).toMatchObject({status:'failed',code:'INVALID_ARGUMENTS',written:false,fields:[{field:'tier'}]});
	expect((await getState()).approvals[0].actions).toHaveLength(1);
	expect(db.prepare('SELECT count(*) AS n FROM task').get()?.n).toBe(0);
});

it('rolls back an entire approved batch on a conflict and passes the outcome to the agent before requesting fresh approval',async()=>{
	const entry={date:'2026-01-04',title:'通勤',start_min:480,duration_min:30,category_id:'maintenance'};
	const first=await propose('create_time_entry',entry);
	await post('/approvals/'+first.id,{decision:'approve'});
	const batch=[{name:'create_task',arguments:'{"title":"先创建"}'},{name:'create_time_entry',arguments:JSON.stringify(entry)}];
	const upstream=vi.fn().mockResolvedValueOnce(sse([{choices:[{delta:{tool_calls:batch.map((fn,index)=>({id:'c'+index,index,type:'function',function:fn}))}}]}]))
		.mockResolvedValueOnce(toolStream('get_day_journal',{date:entry.date}))
		.mockResolvedValueOnce(toolStream('create_time_entry',{...entry,start_min:540}))
		.mockResolvedValueOnce(reply('重新核对完成'));
	vi.stubGlobal('fetch',upstream);
	await (await post('/chat',{message:'安排早上通勤'})).text();
	const path='/approvals/'+(await getState()).approvals[0].id;
	const result=await (await post(path,{decision:'approve'},true)).text();
	expect(result).toContain('event: rolled_back');
	expect(result).not.toContain('event: committed');
	expect(result).toContain('event: approval');
	const tools=JSON.parse(upstream.mock.calls[1][1].body).messages;
	expect(JSON.parse(tools.at(-2).content).result.status).toBe('rolled_back');
	expect(JSON.parse(tools.at(-1).content).result).toMatchObject({status:'failed',written:false,code:'TIME_OVERLAP'});
	expect((await getState()).approvals[0].actions[0].args.start_min).toBe(540);
	expect(db.prepare('SELECT count(*) AS n FROM task').get()?.n).toBe(0);
	expect(db.prepare('SELECT count(*) AS n FROM time_entry').get()?.n).toBe(1);
	expect((await post(path,{decision:'approve'})).status).toBe(400);
	const corrected=(await getState()).approvals[0];
	await post('/approvals/'+corrected.id,{decision:'approve'});
	const chain=JSON.parse(upstream.mock.calls[3][1].body).messages;
	const current=chain.slice(chain.findLastIndex((m:any)=>m.role==='user')+1);
	expect(current[1].content).toContain('rolled_back');
	expect(current[2].content).toContain('TIME_OVERLAP');
	expect(current.at(-1).content).toContain('executed');
	expect(db.prepare('SELECT count(*) AS n FROM time_entry').get()?.n).toBe(2);
});

it('opens bounded read tools for statistics, schedule gaps, journal suggestions and time preferences',async()=>{
	const p=await propose('create_time_entry',{date:'2026-01-04',title:'通勤',start_min:480,duration_min:30,category_id:'maintenance'});
	await post('/approvals/'+p.id,{decision:'approve'});
	const id=db.prepare('SELECT id FROM time_entry').get()!.id;
	const upstream=vi.fn().mockResolvedValueOnce(toolStream('get_free_time',{date:'2026-01-04',source:'journal',start_min:450,end_min:540}))
		.mockResolvedValueOnce(toolStream('get_task_stats',{}))
		.mockResolvedValueOnce(toolStream('get_review_suggestions',{id}))
		.mockResolvedValueOnce(toolStream('get_time_context',{}))
		.mockResolvedValueOnce(toolStream('update_time_settings',{unit_min:15}))
		.mockResolvedValueOnce(reply('已设置'));
	vi.stubGlobal('fetch',upstream);
	const stream=await (await post('/chat',{message:'检查空档并调整录入单位'})).text();
	expect(stream).not.toContain('event: tool_error');
	const result=(i:number)=>JSON.parse(JSON.parse(upstream.mock.calls[i][1].body).messages.at(-1).content).result;
	expect(result(1).gaps).toEqual([{start_min:450,duration_min:30},{start_min:510,duration_min:30}]);
	expect(result(2).today_done).toBe(0);
	expect(result(3)).toEqual([]);
	expect(result(4).settings.unit_min).toBe(10);
	await post('/approvals/'+(await getState()).approvals[0].id,{decision:'approve'});
	expect(db.prepare('SELECT unit_min FROM time_settings').get()?.unit_min).toBe(15);
});

it('continues past the former eight-round model limit',async()=>{
	const upstream=vi.fn();
	for(let i=0;i<10;i++)upstream.mockResolvedValueOnce(toolStream('get_task_stats',{}));
	upstream.mockResolvedValueOnce(reply('十轮查询已完成。'));
	vi.stubGlobal('fetch',upstream);
	const stream=await (await post('/chat',{message:'持续核对十步'})).text();
	expect(upstream).toHaveBeenCalledTimes(11);
	expect(stream).toContain('十轮查询已完成。');
	expect(stream).toContain('"tools":10');
	expect(stream).not.toContain('查询次数已达上限');
});

it('optionally executes task, journal and plan writes while keeping deletes behind approval',async()=>{
	await request('/settings',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({auto_execute:true})});
	const upstream=vi.fn()
		.mockResolvedValueOnce(toolStream('create_task',{title:'自动新增',due_date:'2026-12-31'}))
		.mockResolvedValueOnce(toolStream('create_time_entry',{date:'2026-12-31',start_min:600,duration_min:30,category_id:'growth',title:'自动日迹'}))
		.mockResolvedValueOnce(toolStream('create_plan',{date:'2026-12-31',start_min:660,duration_min:30,title:'自动计划'}))
		.mockResolvedValueOnce(reply('已完成。'));
	vi.stubGlobal('fetch',upstream);
	const stream=await (await post('/chat',{message:'新增一条截止周四的任务'})).text();
	expect(stream).toContain('event: mutated');
	expect(stream.match(/event: mutated/g)).toHaveLength(3);
	expect(stream).not.toContain('event: approval');
	expect(getTask(db,String(db.prepare("SELECT id FROM task WHERE title='自动新增'").get()!.id))?.due_date).toBe('2026-12-31');
	expect(db.prepare("SELECT count(*) AS n FROM time_entry WHERE json_extract(data,'$.title')='自动日迹'").get()?.n).toBe(1);
	expect(db.prepare("SELECT count(*) AS n FROM assistant_plan WHERE title='自动计划'").get()?.n).toBe(1);
	applyChange(db,{id:'remove-me',updated_at:new Date().toISOString(),fields:{title:'需要审批删除'}});
	vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(toolStream('delete_task',{id:'remove-me'})));
	const pending=await (await post('/chat',{message:'删除任务'})).text();
	expect(pending).toContain('event: approval');
	expect(getTask(db,'remove-me')?.deleted_at).toBeNull();
});

it('rolls back one auto-executed tool batch when any operation conflicts',async()=>{
	await request('/settings',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({auto_execute:true})});
	const upstream=vi.fn().mockResolvedValueOnce(sse([{choices:[{delta:{tool_calls:[
		{index:0,id:'p1',type:'function',function:{name:'create_plan',arguments:JSON.stringify({date:'2026-12-31',start_min:600,duration_min:60,title:'第一段'})}},
		{index:1,id:'p2',type:'function',function:{name:'create_plan',arguments:JSON.stringify({date:'2026-12-31',start_min:630,duration_min:60,title:'冲突段'})}}
		]},finish_reason:'tool_calls'}]}])).mockResolvedValueOnce(reply('计划冲突，未创建。'));
	vi.stubGlobal('fetch',upstream);
	const result=await (await post('/chat',{message:'安排两段计划'})).text();
	expect(result).toContain('event: tool_error');
	expect(result).not.toContain('event: approval');
	expect(db.prepare('SELECT count(*) AS n FROM assistant_plan').get()?.n).toBe(0);
	const follow=JSON.parse(upstream.mock.calls[1][1].body).messages;
	expect(follow.at(-2).content).toContain('rolled_back');
	expect(follow.at(-1).content).toContain('该时段已有计划');
});

async function pendingChat() {
	let release!: (response: Response) => void;
	const gate = new Promise<Response>(resolve => { release = resolve; });
	const upstream = vi.fn().mockReturnValueOnce(gate);
	vi.stubGlobal('fetch', upstream);
	const response = await post('/chat', {message:'创建一个任务'}, true);
	const reader = response.body!.getReader();
	const decoder = new TextDecoder();
	let body = '';
	async function read() {
		const part = await reader.read();
		if (part.done) return false;
		body += decoder.decode(part.value, {stream:true});
		return true;
	}
	while (!body.includes('\n\n')) {
		if (!await read()) throw new Error('run 事件未发送');
	}
	const runId = JSON.parse(body.match(/event: run\ndata: (.+)/)![1]).id;
	async function finish(reply: Response) {
		release(reply);
		while (await read()) { /* 读取剩余事件 */ }
		return body;
	}
	return {runId, upstream, finish, reader, release};
}

const setAuto = (auto_execute: boolean) => request('/settings', {
	method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({auto_execute})
});

it('finishes a chat without any connected readers and releases the active run', async () => {
	const {runId,reader,release,upstream} = await pendingChat();
	await reader.cancel();
	expect((await getState()).active_run_id).toBe(runId);
	expect((await post('/chat',{message:'重复发送'})).status).toBe(409);
	release(reply('已在后台完成'));
	await vi.waitFor(async()=>expect((await getState()).active_run_id).toBeUndefined());
	expect((await getState()).messages.map((m:any)=>m.content)).toEqual(['创建一个任务','已在后台完成']);
	expect((await request('/runs/'+runId)).status).toBe(204);
	expect(upstream).toHaveBeenCalledTimes(1);
});

it('resumes an approval response after disconnection without replaying its write', async () => {
	const approval = await propose('create_task',{title:'只执行一次'});
	let release!: (response:Response)=>void;
	const upstream = vi.fn().mockReturnValueOnce(new Promise<Response>(resolve=>{release=resolve;}));
	vi.stubGlobal('fetch',upstream);
	const response = await post('/approvals/'+approval.id, {decision:'approve'}, true);
	await response.body!.cancel();
	const id = (await getState()).active_run_id;
	const resumed = await request('/runs/'+id);
	expect(resumed.status).toBe(200);
	release(reply('已经完成审批后的处理'));
	const events = await resumed.text();
	expect(events).toContain('event: snapshot');
	expect(events).toContain('event: delta');
	expect(events).toContain('event: done');
	expect((await getState()).messages.at(-1).content).toBe('已经完成审批后的处理');
	expect(db.prepare('SELECT count(*) AS n FROM task').get()?.n).toBe(1);
	expect(upstream).toHaveBeenCalledTimes(1);
});

it('queues a steering message until the current model step completes, then skips stale writes',async()=>{
	await setAuto(true);
	const {runId, upstream, finish} = await pendingChat();
	upstream.mockResolvedValueOnce(reply('已按新指令调整。'));
	const accepted=await post('/steer',{run_id:runId,message:'先不要创建旧方向任务'});
	expect(accepted.status).toBe(202);
	const body=await finish(toolStream('create_task',{title:'旧方向任务'}));
	expect(body).toContain('event: steered');
	expect(body).toContain('已按新指令调整。');
	expect(db.prepare('SELECT count(*) AS n FROM task').get()?.n).toBe(0);
	const next=JSON.parse(upstream.mock.calls[1][1].body);
	expect(JSON.stringify(next.messages)).toContain('先不要创建旧方向任务');
});

it('requires approval if automatic execution was disabled during a model request', async () => {
	await setAuto(true);
	const {finish} = await pendingChat();
	await setAuto(false);
	const body = await finish(toolStream('create_task', {title:'等待审批'}));
	expect(body).toContain('event: approval');
	expect(db.prepare('SELECT count(*) AS n FROM task').get()?.n).toBe(0);
});

it('discards an old automatic write when the first conversation is cleared', async () => {
	await setAuto(true);
	const {finish} = await pendingChat();
	await request('/messages', {method:'DELETE'});
	await finish(toolStream('create_task', {title:'已取消'}));
	expect(db.prepare('SELECT count(*) AS n FROM task').get()?.n).toBe(0);
	expect((await getState()).messages.map((m:any)=>m.kind)).toEqual(['event']);
});

it('keeps accepted steering instructions if the model step fails', async () => {
	const {runId,finish} = await pendingChat();
	expect((await post('/steer', {run_id:runId, message:'改成周三'})).status).toBe(202);
	await finish(new Response(null, {status:503}));
	expect((await getState()).messages.map((m:any)=>m.content)).toContain('改成周三');
});

it('keeps a pending approval intact while another request is active', async () => {
	const approval = await propose('create_task', {title:'稍后审批'});
	const {finish} = await pendingChat();
	const res = await post('/approvals/'+approval.id, {decision:'approve'});
	await finish(reply('完成'));
	expect(res.status).toBe(409);
	expect((await getState()).approvals[0].id).toBe(approval.id);
});

it('preserves automatic write receipts if the reply fails and the user continues', async () => {
	await setAuto(true);
	const upstream = vi.fn()
		.mockResolvedValueOnce(toolStream('create_task', {title:'只建一次'}))
		.mockResolvedValueOnce(new Response(null, {status:503}))
		.mockResolvedValueOnce(reply('已完成'));
	vi.stubGlobal('fetch', upstream);
	const result = await (await post('/chat',{message:'新增任务'})).text();
	expect(result).toContain('已自动执行 1 项');
	await (await post('/chat',{message:'继续'})).text();
	const created = db.prepare('SELECT id FROM task').get()!;
	expect(upstream.mock.calls[2][1].body).toContain(created.id);
});

it('checks the original task version once per batch and resumes only the pending operations', async () => {
	await setAuto(true);
	applyChange(db,{id:'task',updated_at:new Date().toISOString(),fields:{title:'原任务'}});
	const calls = [
		{name:'update_task', args:{id:'task',title:'周报'}},
		{name:'update_task', args:{id:'task',due_date:'2026-12-31'}},
		{name:'create_tag', args:{kind:'person',name:'小王'}}
	].map(({name,args},index)=>({index,id:'c'+index,type:'function',function:{name,arguments:JSON.stringify(args)}}));
	const upstream = vi.fn()
		.mockResolvedValueOnce(sse([{choices:[{delta:{tool_calls:calls},finish_reason:'tool_calls'}]}]))
		.mockResolvedValueOnce(reply('已处理'));
	vi.stubGlobal('fetch',upstream);
	const stream = await (await post('/chat',{message:'修改标题与截止日，再添加人物'})).text();
	expect(stream).toContain('event: mutated');
	expect(getTask(db,'task')).toMatchObject({title:'周报',due_date:'2026-12-31'});
	const pending = (await getState()).approvals[0];
	expect(pending.actions.map((a:any)=>a.name)).toEqual(['create_tag']);
	const rev = getTask(db,'task')!.rev;
	expect((await post('/approvals/'+pending.id,{decision:'approve'})).status).toBe(200);
	expect(getTask(db,'task')!.rev).toBe(rev);
	const {messages} = JSON.parse(upstream.mock.calls[1][1].body);
	expect(messages.filter((m:any)=>m.role==='tool').map((m:any)=>m.tool_call_id)).toEqual(['c0','c1','c2']);
	expect(messages.some((m:any)=>m.content?.includes('自动执行结果'))).toBe(false);
});

it('does not execute a truncated model response or accept invalid steering input', async () => {
	expect((await post('/steer',{message:'缺少运行 ID'})).status).toBe(400);
	await setAuto(true);
	const call = {index:0,id:'partial',type:'function',function:{name:'create_task',arguments:'{"title":"残缺任务"}'}};
	vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(sse([{choices:[{delta:{tool_calls:[call]},finish_reason:'length'}]}])));
	const body = await (await post('/chat',{message:'创建任务'})).text();
	expect(body).toContain('event: error');
	expect(db.prepare('SELECT count(*) AS n FROM task').get()?.n).toBe(0);
});

async function accountPatch(path:string,body:unknown) {
	const result = await app.request('/api'+path,{method:'PATCH',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify(body)});
	expect(result.ok).toBe(true);
}
const simpleProfile = (extra:string[]=[]) => accountPatch('/profile',{simple:true,selected:['ai','voice','reminders',...extra],defaultTime:'08:35'});

it('keeps task day, deadline minute, and explicit reminder independent in both create and update',async()=>{
	await simpleProfile();
	await accountPatch('/admin/provider',{key:'custom-test',model:'custom-model'});
	const schedule={planned_date:'2030-01-02',due_date:'2030-01-04',due_time:'17:00',remind_at:'2030-01-02T08:35'};
	const upstream=vi.fn().mockResolvedValueOnce(toolStream('create_task',{title:'交费',...schedule}))
		.mockResolvedValueOnce(reply('已记下'));
	vi.stubGlobal('fetch',upstream);
	expect(await (await post('/chat',{message:'周五下午五点前交费，周三去处理，周三提醒'})).text()).toContain('event: mutated');
	const {model,messages,tools}=JSON.parse(upstream.mock.calls[0][1].body);
	expect(model).toBe('custom-model');
	expect(upstream.mock.calls[0][1].headers.Authorization).toBe('Bearer custom-test');
	expect(JSON.stringify(messages)).toContain('08:35');
	expect(tools.find((t:any)=>t.function.name==='create_task').function.parameters.properties)
		.toEqual(expect.objectContaining({due_time:expect.anything(),remind_at:expect.anything(),planned_date:expect.anything()}));
	const id=String(db.prepare("SELECT id FROM task WHERE title='交费'").get()!.id);
	expect(getTask(db,id)).toMatchObject(schedule);
	upstream.mockResolvedValueOnce(toolStream('update_task',{id,due_time:'17:25'})).mockResolvedValueOnce(reply('已改期'));
	await (await post('/chat',{message:'截止时间改成下午五点二十五'})).text();
	expect(getTask(db,id)).toMatchObject({...schedule,due_time:'17:25'});
});

it('clarifies uncertain progress and unsupported recurring reminders without writing or calling the model',async()=>{
	await simpleProfile();
	const upstream=vi.fn();
	vi.stubGlobal('fetch',upstream);
	expect(await (await post('/chat',{message:'那个牛奶的进度有推进'})).text()).toContain('具体推进到了哪一步');
	expect(await (await post('/chat',{message:'每周二提醒我买牛奶'})).text()).toContain('暂时还不支持');
	expect(upstream).not.toHaveBeenCalled();
	expect(db.prepare('SELECT count(*) AS n FROM task').get()?.n).toBe(0);
});

it('only auto executes a single task in simple mode and includes a revision-aware undo for completion',async()=>{
	await simpleProfile();
	applyChange(db,{id:'milk',updated_at:new Date().toISOString(),fields:{title:'买牛奶',status:'doing'}});
	const batch=['甲','乙'].map((title,index)=>({index,id:'c'+index,type:'function',function:{name:'create_task',arguments:JSON.stringify({title})}}));
	const upstream=vi.fn().mockResolvedValueOnce(toolStream('update_task',{id:'milk',status:'done'}))
		.mockResolvedValueOnce(reply('已完成'))
		.mockResolvedValueOnce(sse([{choices:[{delta:{tool_calls:batch},finish_reason:'tool_calls'}]}]))
		.mockResolvedValueOnce(toolStream('delete_task',{id:'milk'}));
	vi.stubGlobal('fetch',upstream);
	const stream=await (await post('/chat',{message:'牛奶已经买了'})).text();
	expect(getTask(db,'milk')?.status).toBe('done');
	expect(JSON.parse(stream.match(/event: mutated\ndata: (.+)/)![1]).undo)
		.toEqual({id:'milk',title:'买牛奶',status:'doing',rev:getTask(db,'milk')!.rev});
	expect(await (await post('/chat',{message:'记下甲和乙'})).text()).toContain('event: approval');
	expect(await (await post('/chat',{message:'删除牛奶'})).text()).toContain('event: approval');
	expect(db.prepare('SELECT title FROM task WHERE deleted_at IS NULL').all()).toEqual([{title:'买牛奶'}]);
});

it('does not replay old journal approvals, memory, summaries or plan data under a reduced scope, and restores them later',async()=>{
	await request('/memory',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({content:'旧记忆'})});
	const previous=await propose('create_time_entry',{date:'2026-01-04',title:'旧日迹',start_min:480,duration_min:30,category_id:'maintenance'});
	db.exec("UPDATE assistant_settings SET summary='旧摘要'; INSERT INTO assistant_plan(id,title,date,start_min,duration_min,created_at) VALUES('old','旧计划','2099-01-01',90,30,'2026-01-01')");
	await simpleProfile();
	const reduced=await getState();
	expect(reduced.approvals).toEqual([]);
	expect(reduced.plans).toEqual([]);
	expect(JSON.stringify(reduced)).not.toMatch(/旧日迹|旧记忆|旧摘要|旧计划/);
	expect((await post('/approvals/'+previous.id,{decision:'approve'})).status).toBe(404);
	const upstream=vi.fn().mockResolvedValueOnce(toolStream('create_time_entry',{date:'2026-01-04',title:'禁用',start_min:480,duration_min:30,category_id:'maintenance'}))
		.mockResolvedValueOnce(reply('日迹未开启'));
	vi.stubGlobal('fetch',upstream);
	expect(await (await post('/chat',{message:'查看当天事项'})).text()).toContain('event: tool_error');
	const first=JSON.parse(upstream.mock.calls[0][1].body);
	expect(first.tools.map((tool:any)=>tool.function.name).join(',')).not.toMatch(/time|journal|plan|stats|tag|category|review/);
	expect(JSON.stringify(first.messages)).not.toMatch(/旧日迹|旧记忆|旧摘要|旧计划/);
	expect((await getState()).approvals).toEqual([]);
	expect(db.prepare('SELECT COUNT(*) AS n FROM time_entry').get()?.n).toBe(0);
	await simpleProfile(['time','plans','stats']);
	const restored=await getState();
	expect(restored.memory.content).toBe('旧记忆');
	expect(restored.settings.summary).toBe('旧摘要');
	expect(restored.approvals[0].id).toBe(previous.id);
	expect(restored.plans[0].title).toBe('旧计划');
});

it('stops pending writes when module access changes while awaiting a model',async()=>{
	await simpleProfile();
	const {finish}=await pendingChat();
	await accountPatch('/profile',{selected:['ai']});
	expect(await finish(toolStream('create_task',{title:'过时的提醒',remind_at:'2030-01-01T09:00'}))).toContain('MODULE_DISABLED');
	expect(db.prepare('SELECT COUNT(*) AS n FROM task').get()?.n).toBe(0);
});

it('excludes disabled journal context from proactive calls and charges only requests sent to the provider',async()=>{
	await request('/settings',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({proactive_daily:true,proactive_review:true,proactive_weekly:true})});
	await simpleProfile();
	await accountPatch('/admin/users/owner',{quota:1});
	const upstream=vi.fn().mockResolvedValueOnce(Response.json({choices:[{message:{content:'今日重点'}}]}));
	vi.stubGlobal('fetch',upstream);
	await post('/memory/review',{});
	expect((await post('/proactive',{})).status).toBe(200);
	const context=JSON.parse(JSON.parse(upstream.mock.calls[0][1].body).messages[1].content);
	expect(context).toMatchObject({review:false,weekly:false,day_entries:[],week_entries:[]});
	expect((await post('/chat',{message:'再看一下'})).status).toBe(429);
	expect(upstream).toHaveBeenCalledTimes(1);
});

it('asks which task was meant when completing one of two open tasks with the same title',async()=>{
	await simpleProfile();
	for (const id of ['milkA','milkB']) applyChange(db,{id,updated_at:new Date().toISOString(),fields:{title:'买牛奶'}});
	vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(toolStream('update_task',{id:'milkA',status:'done'})));
	expect(await (await post('/chat',{message:'牛奶买好了'})).text()).toContain('有多项同名待办');
	expect(['milkA','milkB'].map(id=>getTask(db,id)!.status)).toEqual(['todo','todo']);
});

it('defaults a day-only reminder without inventing a deadline, and blocks reminders when disabled',async()=>{
	await simpleProfile();
	const upstream=vi.fn().mockResolvedValueOnce(toolStream('create_task',{title:'买牛奶',remind_at:'2030-04-05'}))
		.mockResolvedValueOnce(reply('已记下')).mockResolvedValueOnce(toolStream('create_task',{title:'买面包',remind_at:'2030-04-05T09:00'}))
		.mockResolvedValueOnce(reply('提醒已关闭'));
	vi.stubGlobal('fetch',upstream);
	await (await post('/chat',{message:'2030 年 4 月 5 日提醒我买牛奶'})).text();
	expect(db.prepare('SELECT due_date,due_time,remind_at FROM task').get()).toEqual({due_date:null,due_time:null,remind_at:'2030-04-05T08:35'});
	await accountPatch('/profile',{selected:['ai']});
	expect(await (await post('/chat',{message:'记得买面包'})).text()).toContain('event: tool_error');
	const {tools}=JSON.parse(upstream.mock.calls[2][1].body);
	expect(tools.find((t:any)=>t.function.name==='create_task').function.parameters.properties).not.toHaveProperty('remind_at');
	expect(db.prepare("SELECT count(*) AS n FROM task WHERE title='买面包'").get()?.n).toBe(0);
});

it('isolates concurrent runs, conversations and memory for two signed-in users on one instance',async()=>{
	const headers={cookie,'Content-Type':'application/json'};
	const invite=await app.request('/api/admin/invites',{method:'POST',headers,body:JSON.stringify({simple:true})});
	expect(invite.status).toBe(201);
	const {token}=await invite.json() as {token:string};
	const signup=await app.request('/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},
		body:JSON.stringify({token,username:'audrey',password:'test-pass'})});
	expect(signup.status).toBe(204);
	const otherCookie=signup.headers.get('set-cookie')!.split(';')[0];
	const self=await app.request('/api/auth/me',{headers:{cookie:otherCookie}});
	expect(self.status).toBe(200);
	const {id}=await self.json() as {id:string};
	const other=async (path:string,body?:Record<string,unknown>)=>app.request('/api/assistant'+path,{
		method:body?'POST':'GET',headers:{cookie:otherCookie,'X-Candy-User':id,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined
	});
	await request('/memory',{method:'PATCH',headers,body:JSON.stringify({content:'我的私人偏好'})});
	const {runId,upstream,finish}=await pendingChat();
	expect((await other('/runs/'+runId)).status).toBe(204);
	expect((await other('/steer',{message:'继续',run_id:runId})).status).toBe(409);
	upstream.mockResolvedValueOnce(reply('独立回复'));
	expect(await (await other('/chat',{message:'我的独立清单'})).text()).toContain('独立回复');
	expect(JSON.stringify(upstream.mock.calls[1])).not.toContain('我的私人偏好');
	await finish(reply('管理员对话'));
	const otherState=await (await other('/state')).text();
	expect(otherState).toContain('我的独立清单');
	expect(otherState).not.toMatch(/我的私人偏好|管理员对话/);
	const original=JSON.stringify(await getState());
	expect(original).toContain('我的私人偏好');
	expect(original).not.toContain('独立回复');
});

it.each(['reminders','stats'])('isolates history, memory, results and approvals after disabling %s, then restores full mode',async module=>{
	const all=['ai','voice','time','plans','jar','stats','reminders','details'];
	await request('/memory',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({content:'原功能偏好'})});
	await setAuto(true);
	const upstream=vi.fn().mockResolvedValueOnce(toolStream('create_task',{title:'仅原上下文可见',remind_at:'2031-10-01T10:15'}))
		.mockResolvedValueOnce(reply('原上下文消息'));
	vi.stubGlobal('fetch',upstream);
	await (await post('/chat',{message:'新增任务'})).text();
	await setAuto(false);
	const previous=await propose('create_task',{title:'待审批旧操作'});
	db.exec("UPDATE assistant_settings SET summary='原功能摘要'");
	await accountPatch('/profile',{selected:all.filter(f=>f!==module)});
	const limited=await getState();
	expect(JSON.stringify(limited)).not.toMatch(/原功能|原上下文|待审批旧操作/);
	expect(limited.approvals).toEqual([]);
	expect((await post('/approvals/'+previous.id,{decision:'approve'})).status).toBe(404);
	const fresh=vi.fn().mockResolvedValueOnce(reply('新上下文消息'));
	vi.stubGlobal('fetch',fresh);
	await (await post('/chat',{message:'你好'})).text();
	expect(fresh.mock.calls[0][1].body).not.toMatch(/原功能|原上下文|待审批旧操作|2031-10-01T10:15/);
	await accountPatch('/profile',{selected:all});
	const restored=await getState();
	expect(restored.memory.content).toBe('原功能偏好');
	expect(restored.settings.summary).toBe('原功能摘要');
	expect(restored.approvals[0].id).toBe(previous.id);
	expect(JSON.stringify(restored.messages)).toContain('原上下文消息');
	expect(JSON.stringify(restored.messages)).not.toContain('新上下文消息');
});

it.each(['update_task','delete_task'])('requires full mode approval before a multi-task batch containing %s',async name=>{
	await setAuto(true);
	for (const id of ['a','b']) applyChange(db,{id,updated_at:new Date().toISOString(),fields:{title:id}});
	const calls=[
		{name:'update_task',args:{id:'a',status:'done'}},
		{name,args:name==='update_task'?{id:'b',status:'done'}:{id:'b'}}
	].map(({name,args},index)=>({index,id:'change-'+index,type:'function',function:{name,arguments:JSON.stringify(args)}}));
	const upstream=vi.fn().mockResolvedValueOnce(sse([{choices:[{delta:{tool_calls:calls},finish_reason:'tool_calls'}]}]))
		.mockResolvedValueOnce(reply('处理完成'));
	vi.stubGlobal('fetch',upstream);
	const stream=await (await post('/chat',{message:'处理甲和乙'})).text();
	expect(stream).not.toContain('event: mutated');
	expect(stream).toContain('event: approval');
	expect(getTask(db,'a')!.status).toBe('todo');
	expect(getTask(db,'b')).toMatchObject({status:'todo',deleted_at:null});
	const pending=(await getState()).approvals[0];
	expect(pending.actions).toHaveLength(2);
	expect((await post('/approvals/'+pending.id,{decision:'approve'})).status).toBe(200);
	expect(getTask(db,'a')!.status).toBe('done');
	if (name==='delete_task') expect(getTask(db,'b')!.deleted_at).toBeTruthy();
	else expect(getTask(db,'b')!.status).toBe('done');
});

it('does not auto-complete a second task when the model splits a multi-task request into separate steps',async()=>{
	await setAuto(true);
	for (const id of ['a','b']) applyChange(db,{id,updated_at:new Date().toISOString(),fields:{title:id}});
	const upstream=vi.fn().mockResolvedValueOnce(toolStream('update_task',{id:'a',status:'done'}))
		.mockResolvedValueOnce(toolStream('update_task',{id:'b',status:'done'}));
	vi.stubGlobal('fetch',upstream);
	const stream=await (await post('/chat',{message:'甲做完了'})).text();
	expect(stream).toContain('event: approval');
	expect(getTask(db,'a')!.status).toBe('done');
	expect(getTask(db,'b')!.status).toBe('todo');
});
