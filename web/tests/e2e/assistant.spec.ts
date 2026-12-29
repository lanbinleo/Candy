import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { expect, test, type Page } from '@playwright/test';

async function login(page:Page){
	await page.goto('/login');await page.getByTestId('password').fill('e2e-pass');await page.getByTestId('login-submit').click();await expect(page.getByTestId('quick-add')).toBeVisible();
}

test('AI 主会话流式渲染 Markdown，并在批准后展示执行结果',async({page})=>{
	await login(page);
	const now=new Date().toISOString();
	let state:any={enabled:true,messages:[],approvals:[],memory:{content:'',version:0,updated_at:now},settings:{show_tool_details:0,web_enabled:1,proactive_daily:0,proactive_review:0,proactive_weekly:0,last_activity_at:null,last_compacted_activity_at:null},plans:[]};
	await page.route('**/api/assistant/state',route=>route.fulfill({json:state}));
	await page.route('**/api/assistant/chat',async route=>{
		const body=route.request().postDataJSON();const id='approval-e2e';
		state.messages=[{id:'u1',role:'user',content:body.message,kind:'message',meta:{},created_at:now},{id:'p1',role:'assistant',content:'我建议这样安排：\n\n- 新增「准备周报」',kind:'proposal',meta:{approval_id:id},created_at:new Date(Date.now()+1).toISOString()}];
		state.approvals=[{id,created_at:now,actions:[{name:'create_task',description:'新增待办「准备周报」'}]}];
		await route.fulfill({status:200,headers:{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-cache'},body:'event: delta\ndata: {"text":"我建议这样安排：\\n\\n- 新增「准备周报」"}\n\nevent: approval\ndata: {"id":"approval-e2e","actions":[]}\n\nevent: done\ndata: {}\n\n'});
	});
	await page.route('**/api/assistant/approvals/*',async route=>{
		state.approvals=[];state.messages.push({id:'e1',role:'system',content:'审批通过',kind:'event',meta:{event:'approved'},created_at:new Date().toISOString()},{id:'a1',role:'assistant',content:'已执行 1 项改动。',kind:'message',meta:{},created_at:new Date().toISOString()});
		await route.fulfill({json:{decision:'approve',actions:[],result:'已执行 1 项改动。',pending:[]}});
	});
	await page.getByRole('link',{name:'AI',exact:true}).click();
	const input=page.getByLabel('给 AI 助理发消息');await input.fill('帮我准备周报');await input.press('Enter');
	await expect(page.getByText('新增「准备周报」')).toBeVisible();
	await expect(page.getByText('需要你审批 · 1 项改动')).toBeVisible();
	await page.getByRole('button',{name:'批准所选并执行'}).click();
	await expect(page.getByText('审批通过')).toBeVisible();
	await expect(page.getByText('已执行 1 项改动。')).toBeVisible();
});

test('手机底栏将糖果罐概览和已完成收在同一页',async({page},info)=>{
	test.skip(info.project.name!=='mobile');
	await login(page);await page.getByRole('link',{name:'糖果罐'}).click();
	await expect(page.getByRole('group',{name:'糖果罐页面'}).getByRole('button',{name:'概览'})).toBeVisible();
	await page.getByRole('button',{name:'已完成',exact:true}).click();
	await expect(page).toHaveURL(/\/jar\?tab=done/);
	await expect(page.getByRole('heading',{name:'已完成'})).toBeVisible();
	await expect(page.getByRole('link',{name:'已完成'})).toHaveCount(0);
});

test('已取消顶层任务在糖果罐的已取消归档中可找到',async({page})=>{
	await login(page);
	const title='取消归档回归-'+Date.now();
	const input=page.getByTestId('quick-add');await input.fill(title);await input.press('Enter');
	const findId=()=>page.getByTestId('title').evaluateAll((inputs,expected)=>
		inputs.find(el=>(el as HTMLInputElement).value===expected)?.getAttribute('data-tid'),title);
	await expect.poll(findId).toBeTruthy();
	const row=page.locator(`div.row[data-id="${await findId()}"]`);
	await row.getByTestId('open-detail').click();
	const detail=page.getByRole('dialog',{name:'任务详情'});
	await detail.getByRole('button',{name:'已取消',exact:true}).click();
	await detail.getByRole('button',{name:'关闭'}).click();
	await page.getByRole('link',{name:'糖果罐'}).click();
	await page.getByRole('button',{name:'已完成',exact:true}).click();
	await page.getByRole('button',{name:'已取消',exact:true}).click();
	await expect(page.getByText(title,{exact:true})).toBeVisible();
});

test('AI 表格、输入控件和底栏在窄屏与矮屏内对齐',async({page},info)=>{
	test.skip(info.project.name!=='mobile');
	await login(page);
	const now=new Date().toISOString();
	const state:any={enabled:true,messages:[],approvals:[],memory:{content:'',version:0,updated_at:now},
		settings:{show_tool_details:0,web_enabled:1,proactive_daily:0,proactive_review:0,proactive_weekly:0,
		last_activity_at:null,last_compacted_activity_at:null},plans:[]};
	await page.route('**/api/voice',route=>route.fulfill({json:{enabled:true}}));
	await page.route('**/api/assistant/state',route=>route.fulfill({json:state}));
	await page.getByRole('link',{name:'AI',exact:true}).tap();
	const composer=page.locator('.composer');
	const mic=page.locator('.composer .mic');
	const send=page.getByRole('button',{name:'发送'});
	for(const [width,height] of [[320,568],[360,360],[390,844]]){
		await page.setViewportSize({width,height});
		await expect(composer).toBeInViewport({ratio:1});
		await expect(mic).toBeVisible();
		const input=page.getByLabel('给 AI 助理发消息');
		const box=(await input.boundingBox())!;
		const nav=(await page.locator('aside').boundingBox())!;
		expect(nav.y-box.y-box.height).toBeCloseTo(10,0);
		expect(await input.evaluate(el=>getComputedStyle(el).paddingTop===getComputedStyle(el).paddingBottom)).toBe(true);
		const [c,m,s]=await Promise.all([composer.boundingBox(),mic.boundingBox(),send.boundingBox()]);
		expect(Math.abs(box.y+box.height/2-(s!.y+s!.height/2))).toBeLessThanOrEqual(1);
		expect(Math.abs((m!.y+m!.height/2)-(s!.y+s!.height/2))).toBeLessThanOrEqual(1);
		expect(c!.y+c!.height).toBeLessThan(await page.locator('aside').evaluate(el=>el.getBoundingClientRect().top));
		expect(await page.locator('html').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
	}
	await page.emulateMedia({colorScheme:'dark'});
	await expect(composer).toBeVisible();
});

test('Markdown 安排表格显示为可读的真实表格',async({page},info)=>{
	await login(page);
	const now=new Date().toISOString();
	const state:any={enabled:true,messages:[
		{id:'u',role:'user',content:'安排今天的行程',kind:'message',meta:{},created_at:now},
		{id:'a',role:'assistant',content:'| 时间 | 地点 |\n| --- | --- |\n| 09:00 | 深圳 |',kind:'message',meta:{},created_at:now}
	],approvals:[],memory:{content:'',version:0,updated_at:now},settings:{},plans:[]};
	await page.route('**/api/assistant/state',route=>route.fulfill({json:state}));
	await page.getByRole('link',{name:'AI',exact:true}).click();
	const table=page.locator('.markdown table');
	await expect(table).toBeVisible();
	await expect(table.locator('tbody tr')).toHaveCount(1);
	if(info.project.name==='mobile') await expect(page.locator('.composer')).toBeInViewport();
});

test('真实审批显示子任务，刷新后定位到底部，提交即同步并由助理继续',async({page},info)=>{
	const server=spawn(process.execPath,['../web/tests/assistant-server.mjs'],{
		cwd:'../server',env:{...process.env,CANDY_PASSWORD_HASH:info.config.webServer!.env!.CANDY_PASSWORD_HASH}
	});
	try {
		const [line]=await once(server.stdout,'data');
		const url=String(line).match(/http:\/\/127.0.0.1:\d+/)![0];
		await page.goto(url+'/login');
		await page.getByTestId('password').fill('e2e-pass');
		await page.getByTestId('login-submit').click();
		await page.getByTestId('quick-add').waitFor();
		await page.getByRole('link',{name:'AI',exact:true}).click();
		const input=page.getByLabel('给 AI 助理发消息');
		await expect(page.getByText('今天想一起处理什么？')).toBeVisible();
		await input.fill('检查进度');
		await input.press('Enter');
		const preview=page.locator('.preview');
		await expect(preview).toContainText('核对修改项');
		async function checkLine() {
			await expect.poll(()=>preview.evaluate(el=>el.scrollWidth-el.scrollLeft-el.clientWidth)).toBeLessThan(2);
			expect(await preview.evaluate(el=>el.scrollWidth>el.clientWidth && el.scrollHeight===el.clientHeight)).toBe(true);
			expect((await preview.boundingBox())!.height).toBeLessThanOrEqual(21);
			expect(await page.locator('html').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
		}
		await checkLine();
		await snapshot(page,info.outputPath('thinking.png'));
		if (info.project.name==='mobile') {
			const viewport=page.viewportSize()!;
			await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
			await page.setViewportSize({width:320,height:480});
			await checkLine();
			await snapshot(page,info.outputPath('thinking-compact.png'));
			await page.setViewportSize(viewport);
			await page.emulateMedia({colorScheme:'light'});
		}
		await expect(page.getByText('已经核对。',{exact:true})).toBeVisible();
		await expect(page.getByText(/Candy 消息时间/)).toHaveCount(0);
		await expect(preview).toHaveCount(0);
		await expect(page.getByText('思考过程')).toHaveCount(0);
		await input.fill('/');
		await expect(page.getByRole('group',{name:'助理命令'})).toBeVisible();
		await snapshot(page,info.outputPath('commands.png'));
		await input.fill('/new');
		await input.press('Enter');
		await expect(page.getByText('今天想一起处理什么？')).toBeVisible();
		await input.fill('/history');
		await input.press('Enter');
		await expect(page.getByRole('dialog').getByText('检查进度')).toBeVisible();
		await page.getByRole('button',{name:'关闭'}).click();
		await expect(page.getByRole('dialog')).toHaveCount(0);
		await input.fill('帮我列一份出行打包清单，再补记整理行李的时间。');
		await input.press('Enter');
		const accept=page.getByRole('button',{name:'批准所选并执行'});
		await expect(accept).toBeVisible();
		await page.reload();
		await expect(page.getByText(/新增待办「出行打包清单」/)).toBeVisible();
		await expect(page.getByText('带好身份证')).toBeVisible();
		await expect(page.getByText('检查有效期')).toBeVisible();
		await expect(page.getByText(/补记日迹 .*整理行李/)).toBeVisible();
		await expect(page.getByRole('cell',{name:'充电器'})).toBeVisible();
		await expect(accept).toBeInViewport({ratio:1});
		await info.attach('approval',{path:await snapshot(page,info.outputPath('approval.png')),contentType:'image/png'});
		if(info.project.name==='mobile'){
			await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
			await page.setViewportSize({width:320,height:480});
			await page.reload();
			await expect(accept).toBeInViewport({ratio:1});
			const conversation=page.locator('.conversation');
			await expect.poll(()=>conversation.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeLessThan(2);
			await info.attach('compact',{path:await snapshot(page,info.outputPath('compact.png')),contentType:'image/png'});
		}
		await page.evaluate(()=>localStorage.setItem('candy-time-v1:config','stale'));
		await accept.click();
		await input.fill('确认一下');
		const steer = page.getByRole('button',{name:'发送指令接管'});
		await expect(steer).toBeEnabled();
		await steer.click();
		await expect.poll(()=>page.evaluate(()=>localStorage.getItem('candy-time-v1:config'))).toBeNull();
		await expect.poll(()=>page.evaluate(()=>localStorage.getItem('candy-tasks'))).toContain('出行打包清单');
		await expect(page.getByText('已经把出行打包清单和日迹保存好了。')).toBeVisible();
		await expect(page.getByText('已确认保存结果。',{exact:true})).toBeVisible();
		await expect(accept).toHaveCount(0);
		await page.getByRole('link',{name:'清单',exact:true}).click();
		await expect(page.getByTestId('title')).toHaveCount(4);
		await expect(page.getByTestId('title').nth(2)).toHaveValue('检查有效期');
		await expect(page.getByTestId('title').first()).toHaveValue('出行打包清单');
	} finally { server.kill(); }
});

test('切到清单再返回、刷新后都能接着看同一条回复并追加指令',async({page},info)=>{
	const server=spawn(process.execPath,['../web/tests/assistant-server.mjs'],{
		cwd:'../server',env:{...process.env,CANDY_PASSWORD_HASH:info.config.webServer!.env!.CANDY_PASSWORD_HASH}
	});
	try {
		const [line]=await once(server.stdout,'data');
		const url=String(line).match(/http:\/\/127\.0\.0\.1:\d+/)![0];
		await page.goto(url+'/login');
		await page.getByTestId('password').fill('e2e-pass');
		await page.getByTestId('login-submit').click();
		await page.getByTestId('quick-add').waitFor();
		const ai=page.getByRole('link',{name:'AI',exact:true});
		await ai.click();
		const input=page.getByLabel('给 AI 助理发消息');
		await input.fill('切页测试\u2028含分隔符');
		await input.press('Enter');
		const partial=page.getByText('回复前半段',{exact:true});
		await expect(partial).toBeVisible();
		await page.getByRole('link',{name:'清单',exact:true}).click();
		await page.getByTestId('quick-add').waitFor();
		await ai.click();
		await expect(partial).toBeVisible();
		await input.fill('确认一下');
		const accepted=page.waitForResponse(url+'/api/assistant/steer');
		await page.getByRole('button',{name:'发送指令接管'}).click();
		expect((await accepted).status()).toBe(202);
		const queue=page.locator('.steering-queued');
		await expect(queue).toContainText('确认一下');
		await page.reload();
		await expect(partial).toBeVisible();
		await expect(queue).toContainText('确认一下');
		// 延迟流结束后的首次刷新，用保存记忆触发并发刷新。
		const stateUrl=url+'/api/assistant/state';
		let release!:()=>void;
		const hold=new Promise<void>(resolve=>{release=resolve;});
		await page.route(stateUrl,async route=>{await hold;await route.continue();},{times:1});
		const finishing=page.waitForRequest(stateUrl);
		server.stdin.write('finish\n');
		await finishing;
		await page.getByRole('button',{name:'AI 设置'}).click();
		const settings=page.getByRole('dialog');
		await settings.getByRole('button',{name:'编辑长期记忆'}).click();
		await settings.locator('textarea').fill('测试并发刷新');
		await settings.getByRole('button',{name:'保存记忆'}).click();
		await expect(settings.locator('textarea')).toHaveCount(0);
		release();
		await settings.getByRole('button',{name:'关闭'}).click();
		await expect(page.getByText('回复前半段和后半段。',{exact:true})).toBeVisible();
		await expect(page.getByText('已确认保存结果。',{exact:true})).toBeVisible();
		await expect(page.getByRole('button',{name:'发送',exact:true})).toBeVisible();
		await expect(page.getByText(/切页测试.*含分隔符/s)).toHaveCount(1);
		await expect(page.getByText('确认一下',{exact:true})).toHaveCount(1);
		await expect(page.getByText(/回复中断/)).toHaveCount(0);
	} finally { server.kill(); }
});

test('AI 运行中允许提交追加指令，完成当前步骤后切换工作方向',async({page},info)=>{
	const server=spawn(process.execPath,['../web/tests/assistant-server.mjs'],{
		cwd:'../server',env:{...process.env,CANDY_PASSWORD_HASH:info.config.webServer!.env!.CANDY_PASSWORD_HASH}
	});
	try {
		const [line]=await once(server.stdout,'data');
		const url=String(line).match(/http:\/\/127\.0\.0\.1:\d+/)![0];
		await page.goto(url+'/login');
		await page.getByTestId('password').fill('e2e-pass');
		await page.getByTestId('login-submit').click();
		await page.getByTestId('quick-add').waitFor();
		await page.getByRole('link',{name:'AI',exact:true}).click();
		const input=page.getByLabel('给 AI 助理发消息');
		await input.fill('检查进度');
		await input.press('Enter');
		await expect(page.locator('.preview')).toContainText('核对修改项');
		await input.fill('先别查了');
		await page.getByRole('button',{name:'发送指令接管'}).click();
		await expect(page.getByText('新指令已排队，当前步骤完成后接入')).toBeVisible();
		await expect(page.getByText('已按新指令停止旧方向工作。')).toBeVisible({timeout:10000});
		await expect(page.getByText('先别查了',{exact:true})).toBeVisible();
		await expect(page.getByRole('button',{name:'批准所选并执行'})).toHaveCount(0);
	} finally { server.kill(); }
});

test('AI 设置明确展示自动执行范围且默认关闭',async({page})=>{
	await login(page);
	const now=new Date().toISOString();
	await page.route('**/api/assistant/state',route=>route.fulfill({json:{
		enabled:true,messages:[],approvals:[],memory:{content:'',version:0,updated_at:now},
		settings:{show_tool_details:0,auto_execute:0,web_enabled:1,proactive_daily:0,proactive_review:0,proactive_weekly:0},plans:[]
	}}));
	await page.getByRole('link',{name:'AI',exact:true}).click();
	await page.getByRole('button',{name:'AI 设置'}).click();
	const toggle=page.getByLabel('允许 AI 自动执行部分写入');
	await expect(toggle).not.toBeChecked();
	await expect(page.getByText('删除、标签、分类、日迹设置及长期记忆仍需逐项审批。')).toBeVisible();
});

async function snapshot(page: Page, path: string) {
	await page.screenshot({path,scale:'css'});
	return path;
}
