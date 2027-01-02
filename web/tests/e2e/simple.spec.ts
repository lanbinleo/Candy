import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

async function selectInput(page:Page, mode:'语音'|'文字') {
	await expect(page.locator('.composer')).toBeVisible();
	await expect(page.getByText('正在读取对话…')).toHaveCount(0);
	const toggle=page.getByRole('button',{name:'切换到'+mode});
	if(await toggle.isVisible()) await toggle.click();
}

async function member(page:Page) {
	return {'X-Candy-User':(await (await page.request.get('/api/auth/me')).json()).id};
}

async function join(page:Page) {
	const request = page.request;
	const password = 'e2e-pass';
	await request.post('/api/auth/login', { data:{password}, failOnStatusCode:true });
	const invite = await request.post('/api/admin/invites', { data:{simple:true}, failOnStatusCode:true });
	const {token} = await invite.json();
	await request.post('/api/auth/register', {
		data:{username:randomUUID(), password, token}, failOnStatusCode:true
	});
	const profile = await request.patch('/api/profile', {headers:await member(page),data:{onboarded:true}, failOnStatusCode:true});
	return (await profile.json()).id as string;
}

async function assistant(page:Page) {
	const id = await join(page);
	const messages = [
		{id:'c1',role:'system',kind:'event',meta:{event:'compacted'},content:'已整理较早的对话内容',created_at:new Date().toISOString()}
	];
	const posts:string[] = [];
	await page.route('**/api/assistant/state', route=>route.fulfill({json:{
		enabled:true, messages, memory:{content:'',version:0}, approvals:[], plans:[], settings:{}
	}}));
	await page.route('**/api/assistant/chat', async route=>{
		expect(route.request().headers()['x-candy-user']).toBe(id);
		const {message} = route.request().postDataJSON();
		posts.push(message);
		messages.push({id:randomUUID(),role:'assistant',kind:'message',meta:{event:''},content:'收到你的消息',created_at:new Date().toISOString()});
		await route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: {}\n\n'});
	});
	return posts;
}

test('简洁首页展示今日任务，去重、完成和撤销，隐藏技术信息并支持文字',async({page},info)=>{
	const posts = await assistant(page);
	const today = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai'}).format(new Date());
	for (const data of [
		{title:'买牛奶',tier:1,due_date:today,planned_date:today},
		{title:'检查水电费',due_date:'2021-04-01'},
		{title:'去银行',planned_date:today},
		{title:'取包裹',remind_at:today+'T14:10'},
		{title:'完成的事',status:'done',tier:1},
		{title:'改天做',tier:3}
	]) await page.request.post('/api/tasks',{headers:await member(page),data, failOnStatusCode:true});
	await page.goto('/assistant');
	const card = page.getByRole('region',{name:'今日事项'});
	await expect(card.getByRole('heading')).toHaveText('今天有 4 件事');
	await expect(card.getByText('14:10 提醒')).toBeVisible();
	await expect(card.getByText('已过期')).toBeVisible();
	await expect(card.getByText('买牛奶')).toHaveCount(1);
	await expect(page.getByText(/已整理较早的对话内容/)).toHaveCount(0);
	await expect(page.getByRole('button',{name:'AI 设置'})).toHaveCount(0);
	const sizes = info.project.name==='mobile' ? [[320,480], [390,844]] : [[1280,900]];
	for (const [width,height] of sizes) {
		await page.setViewportSize({width,height});
		const initial=info.project.name==='mobile'?page.getByRole('button',{name:'按住说话'}):page.getByLabel('给 AI 助理发消息');
		await expect(initial).toBeInViewport({ratio:1});
		expect(await page.evaluate(()=>document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
	}
	await page.screenshot({path:info.outputPath('simple-home.png')});
	await card.getByRole('button',{name:'完成 买牛奶'}).click();
	await expect(card.getByRole('heading')).toHaveText('今天有 3 件事');
	await page.getByTestId('toast-undo').click();
	await expect(card.getByRole('heading')).toHaveText('今天有 4 件事');
	await selectInput(page,'文字');
	const field = page.getByLabel('给 AI 助理发消息');
	await field.fill('牛奶还有多少？');
	await field.press('Enter');
	await expect(page.getByText('收到你的消息')).toBeVisible();
	expect(posts).toEqual(['牛奶还有多少？']);
	await page.getByRole('button',{name:'切换到语音'}).click();
	await expect(page.getByRole('button',{name:'按住说话'})).toBeVisible();
});

test('简洁语音全屏录制，松手发送，上滑取消，失败后重试保留录音',async({page,context},info)=>{
	const posts = await assistant(page);
	const audio: Buffer[] = [];
	await page.clock.install();
	await page.addInitScript(()=>{
		navigator.mediaDevices.getUserMedia = async () => {
			const context = new AudioContext();
			const tone = context.createOscillator();
			const output = context.createMediaStreamDestination();
			tone.connect(output);
			tone.start();
			return output.stream;
		};
	});
	await page.route('**/api/voice/transcribe', route=>{
		audio.push(route.request().postDataBuffer()!);
		if (audio.length===1) return route.fulfill({status:502,json:{error:{message:'语音处理失败，请重试'}}});
		return route.fulfill({json:{transcript:'明天下午三点提醒我取快递'}});
	});
	await page.goto('/assistant');
	await selectInput(page,'语音');
	const mic=page.getByRole('button',{name:'按住说话'});
	await expect(mic).toBeVisible();
	const box=(await mic.boundingBox())!;
	const x=box.x+box.width/2, y=box.y+box.height/2;
	const cdp=await context.newCDPSession(page);
	const mobile=info.project.name==='mobile';
	async function down() {
		if (mobile) await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
		else { await page.mouse.move(x,y); await page.mouse.down(); }
	}
	const up=()=>mobile ? cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}) : page.mouse.up();
	await down();
	await expect(page.getByText('松开发送 · 上滑取消')).toBeVisible();
	const overlay=await page.locator('.voice.overlay').boundingBox();
	expect(overlay).toMatchObject({...page.viewportSize(),x:0,y:0});
	const dock=(await page.locator('.voice.overlay .dock').boundingBox())!;
	expect(Math.abs(dock.x+dock.width/2-x)).toBeLessThan(1);
	expect(Math.abs(dock.y+dock.height/2-y)).toBeLessThan(1);
	await expect(page.getByText('00:01',{exact:true})).toBeVisible();
	await page.screenshot({path:info.outputPath('simple-recording.png')});
	if(mobile) await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-70}]});
	else await page.mouse.move(x,y-70);
	await expect(page.getByText('松开取消',{exact:true})).toBeVisible();
	await page.screenshot({path:info.outputPath('simple-cancel.png')});
	await up();
	await expect(page.locator('.voice.overlay')).toHaveCount(0);
	expect(audio).toHaveLength(0);
	await down();
	await expect(page.getByText('00:01',{exact:true})).toBeVisible();
	await up();
	await page.getByRole('button',{name:'重试'}).click();
	await expect(page.getByText('收到你的消息')).toBeVisible();
	expect(audio).toHaveLength(2);
	expect(audio[0].equals(audio[1])).toBe(true);
	expect(posts).toEqual(['明天下午三点提醒我取快递']);
	// 只加速页面上的计时，合成音仍走真正的 MediaRecorder 和转码。
	await down();
	await expect(page.getByText('00:01',{exact:true})).toBeVisible();
	await page.clock.fastForward(110000);
	await expect(page.getByText(/还剩 .+ 秒，随后自动提交/)).toBeVisible();
	await page.clock.fastForward(10000);
	await expect(page.locator('.voice.overlay')).toHaveCount(0);
	await up();
	await expect.poll(()=>posts.length).toBe(2);
	expect(audio).toHaveLength(3);
});

test('简洁助理自动完成单个待办后，可以撤销并还原之前的进度', async ({page})=>{
	await assistant(page);
	const create = await page.request.post('/api/tasks', {headers:await member(page),
		data:{title:'整理资料',tier:1,status:'doing'}, failOnStatusCode:true
	});
	const {id} = await create.json();
	await page.route('**/api/assistant/chat', async route=>{
		// 只替代模型回复，实际任务写入和撤销都走服务端接口。
		const done = await page.request.patch('/api/tasks/'+id, {headers:await member(page),data:{status:'done'}, failOnStatusCode:true});
		const {rev} = await done.json();
		const event = {runId:randomUUID(),count:1,names:['update_task'],undo:{id,status:'doing',rev}};
		await route.fulfill({
			contentType:'text/event-stream',
			body:'event: mutated\ndata: '+JSON.stringify(event)+'\n\nevent: done\ndata: {}\n\n'
		});
	});
	await page.goto('/assistant');
	await expect(page.getByText('整理资料',{exact:true})).toBeVisible();
	await selectInput(page,'文字');
	const input = page.getByLabel('给 AI 助理发消息');
	await input.fill('资料已整理完');
	await input.press('Enter');
	await expect(page.getByTestId('toast-undo')).toBeVisible();
	await expect(page.getByText('整理资料',{exact:true})).toHaveCount(0);
	await page.getByTestId('toast-undo').click();
	await expect(page.getByText('整理资料',{exact:true})).toBeVisible();
	await expect.poll(async()=>{
		const {tasks} = await (await page.request.get('/api/tasks',{headers:await member(page)})).json();
		return tasks[0].status;
	}).toBe('doing');
});

test('拒绝麦克风后仍可切换文字，关闭语音功能后不再请求录音',async({page})=>{
	const posts = await assistant(page);
	await page.addInitScript(()=>{
		navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('请授权','NotAllowedError'); };
	});
	await page.goto('/assistant');
	await selectInput(page,'语音');
	await page.getByRole('button',{name:'按住说话'}).click();
	await expect(page.getByText('请在浏览器的网站设置中允许使用麦克风')).toBeVisible();
	await selectInput(page,'文字');
	const field = page.getByLabel('给 AI 助理发消息');
	await field.fill('明天有哪些事？');
	await field.press('Enter');
	await expect(page.getByText('收到你的消息')).toBeVisible();
	expect(posts).toEqual(['明天有哪些事？']);
	await page.request.patch('/api/profile',{headers:await member(page),data:{selected:['ai']},failOnStatusCode:true});
	await page.reload();
	await expect(field).toBeVisible();
	await expect(page.getByRole('button',{name:/按住说话|切换到语音/})).toHaveCount(0);
});

test('简洁清单的长标题可以换行，返回助理后今日事项可收起展开',async({page},info)=>{
	await assistant(page);
	const title='去图书馆还书，顺便把借给小林的两本画册和上次的收据带上';
	await page.request.post('/api/tasks',{headers:await member(page),data:{title,tier:1},failOnStatusCode:true});
	if(info.project.name==='mobile') await page.setViewportSize({width:320,height:568});
	await page.goto('/assistant');
	const summary=page.getByRole('region',{name:'今日事项'});
	await expect(summary.getByText(title)).toBeVisible();
	await summary.getByRole('button',{name:'今天有 1 件事'}).click();
	await expect(summary.getByText(title)).toBeHidden();
	await summary.getByRole('button',{name:'今天有 1 件事'}).click();
	await summary.getByRole('link',{name:'查看全部待办'}).click();
	const task=page.getByTestId('title');
	await expect(task).toHaveValue(title);
	expect(await task.evaluate(el=>el.scrollHeight<=el.clientHeight+1)).toBe(true);
	expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
	await page.getByTestId('open-detail').click();
	await expect(page.getByRole('dialog')).toBeVisible();
});
