import { expect, test, type Page } from '@playwright/test';

async function login(page:Page) {
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').tap();
	await expect(page.getByTestId('quick-add')).toBeVisible();
}

async function expectNoOverflow(page:Page) {
	await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

test('迟到的常用事件不改变手指下的选项', async ({page}, info) => {
	test.skip(info.project.name !== 'mobile');
	await login(page);
	const date = '2026-09-06';
	await page.goto('/time?date=' + date);
	let release!: () => void;
	const held = new Promise<void>(resolve => { release = resolve; });
	await page.route('**/api/time/suggestions?category_id=growth', async route => {
		await held;
		await route.fulfill({json: ['迟到的历史事件']});
	});
	await page.getByRole('button', {name: '记一段', exact: true}).tap();
	const sheet = page.getByRole('dialog');
	await sheet.getByRole('button', {name:'20 分钟', exact: true}).tap();
	await sheet.getByRole('button', {name: /思维 \/ 成长/}).tap();
	const reading = sheet.getByRole('button', {name: '阅读', exact: true});
	await reading.tap({trial: true});
	const bounds = (await reading.boundingBox())!;
	const response = page.waitForResponse(r => r.url().includes('/api/time/suggestions?'));
	release();
	await (await response).finished();
	await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
	await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
	await expect(sheet.getByText('阅读', {exact: true})).toBeVisible();
	await sheet.getByRole('button', {name: '8', exact: true}).tap();
	await page.getByRole('button',{name:/记下一段/}).click();
	await expect(sheet.getByLabel('开始时间')).toHaveValue('00:20');
	const rows = await (await page.request.get('/api/time/entries?date=' + date)).json();
	expect(rows).toMatchObject([{title: '阅读', happiness: 8, duration_min: 20}]);
});

test('历史事件排满仍显示分类预设', async ({page}, info) => {
	test.skip(info.project.name !== 'mobile');
	await login(page);
	await page.goto('/time?date=2026-09-07');
	await page.route('**/api/time/suggestions?category_id=growth', route => route.fulfill({
		json:Array.from({length:10}, (_, index) => '历史事件 '+(index+1))
	}));
	await page.getByRole('button',{name:'记一段',exact:true}).tap();
	const sheet = page.getByRole('dialog',{name:'记一段'});
	await sheet.getByRole('button',{name:'20 分钟',exact:true}).tap();
	await sheet.getByRole('button',{name:/思维 \/ 成长/}).tap();
	await expect(sheet.getByRole('button',{name:'历史事件 1',exact:true})).toBeVisible();
	await sheet.getByRole('button',{name:'阅读',exact:true}).tap();
	await expect(sheet.getByRole('button',{name:'跳过评分，保存'})).toBeVisible();
});

test('连续快录保留一层浏览器历史，返回先关闭快录再回清单', async({page}, info)=>{
	test.skip(info.project.name !== 'mobile');
	await login(page);
	await page.locator('aside').getByRole('link', {name:'日迹'}).tap();
	const date='2026-09-05';
	await page.getByLabel('记录日期').fill(date);
	const add=page.getByRole('button',{name:'记一段',exact:true});
	await expect(add).toBeEnabled();
	const initialLength=await page.evaluate(()=>history.length);
	await add.tap();
	const sheet=page.getByRole('dialog',{name:'记一段'});
	for (const end of ['00:20','00:40']) {
		await sheet.getByRole('button',{name:'20 分钟',exact:true}).tap();
		await sheet.getByRole('button',{name:/思维 \/ 成长/}).tap();
		await sheet.getByRole('button',{name:'阅读',exact:true}).tap();
		await sheet.getByRole('button',{name:'8',exact:true}).tap();
		await page.getByRole('button',{name:/记下一段/}).click();
		await expect(sheet.getByLabel('开始时间')).toHaveValue(end);
	}
	expect(await page.evaluate(()=>history.length)).toBe(initialLength+1);
	await page.goBack();
	await expect(sheet).toHaveCount(0);
	await expect(add).toBeVisible();
	await expect(page.getByLabel('记录日期')).toHaveValue(date);
	await expect(page.getByRole('button',{name:/阅读/})).toHaveCount(2);
	await page.goBack();
	await expect(page.getByTestId('quick-add')).toBeVisible();
});

for (const width of [320,390]) {
	test(`触屏 ${width}px 下的长标题、统计、底部导航和设置编辑`, async({page}, info)=>{
		test.skip(info.project.name!=='mobile');
		await page.setViewportSize({width,height:width===320?568:844});
		await page.emulateMedia({reducedMotion:'reduce'});
		await login(page);

		const date=width===320?'2026-09-02':'2026-09-03';
		const title='ReadingJournalWithoutSpaces'.repeat(5);
		const name='伙伴'+width;
		const tag=await (await page.request.post('/api/time/tags',{data:{kind:'person',name,description:''}})).json();
		const entries=await page.request.post('/api/time/entries',{
			data:[{date,start_min:0,duration_min:40,title,category_id:'growth',happiness:9,meaning:'high',people:[tag.id]},
				{date,start_min:40,duration_min:20,title:'散步',category_id:'body',happiness:3,meaning:'neutral'}]
		});
		expect(entries.ok()).toBe(true);
		const nav=page.locator('aside');
		await nav.getByRole('link',{name:'日迹',exact:true}).tap();
		await page.getByLabel('记录日期').fill(date);
		await expect(page.getByRole('button',{name:new RegExp(title)})).toBeVisible();
		await expectNoOverflow(page);
		await page.getByRole('button',{name:'复盘',exact:true}).tap();
		await expect(page.getByRole('heading',{name:'三原色分布'})).toBeVisible();
		await expect(page.getByRole('heading',{name:'人物与地点'})).toBeVisible();
		await expectNoOverflow(page);
		await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
		const bottom=page.getByRole('button',{name:/散步/}).last();
		const lastRow=await bottom.boundingBox();
		const bar=await nav.boundingBox();
		expect(lastRow!.y+lastRow!.height).toBeLessThanOrEqual(bar!.y+1);
		await bottom.tap();
		await expect(page.getByRole('dialog')).toBeVisible();
		await page.getByRole('button',{name:'关闭',exact:true}).tap();
		await nav.getByRole('link',{name:'设置',exact:true}).tap();
		await expect(page.getByLabel('每份时长')).toBeVisible();
		const sleep=page.getByLabel('入睡',{exact:true});
		const wake=page.getByLabel('起床',{exact:true});
		await expect.poll(async()=>{
			const positions=await Promise.all([sleep.boundingBox(),wake.boundingBox()]);
			return positions.every(Boolean) ? Math.abs(positions[1]!.y-positions[0]!.y) : Infinity;
		}).toBeLessThan(2);
		expect((await wake.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		const manager=page.getByRole('region',{name:'管理人物与地点'});
		await expect(manager.getByRole('heading',{name:'管理人物与地点'})).toBeVisible();
		await manager.getByRole('searchbox',{name:'搜索人物'}).fill(name);
		await manager.getByLabel('排序标签').selectOption('name');
		const savedUnit=await page.getByLabel('每份时长').inputValue();
		const unsavedUnit=savedUnit==='15'?'5':'15';
		await page.getByLabel('每份时长').selectOption(unsavedUnit);
		await manager.getByRole('button',{name:new RegExp(name)}).tap();
		await expect(page.getByRole('dialog',{name:'编辑人物'})).toBeVisible();
		await expect(page.getByLabel('名称',{exact:true})).toBeFocused();
		await page.getByLabel('描述',{exact:true}).fill('长描述'.repeat(32));
		await page.getByRole('button',{name:'保存标签'}).tap();
		await expect(page.getByText('标签已更新')).toBeVisible();
		await expect(page.getByLabel('每份时长')).toHaveValue(unsavedUnit);
		await expectNoOverflow(page);
		await page.goBack();
		await expect(page.getByRole('heading',{name:'日迹',exact:true})).toBeVisible();
		const persisted=await (await page.request.get('/api/time/config')).json();
		expect(String(persisted.settings.unit_min)).toBe(savedUnit);
		expect(persisted.tags.find((t:{id:string})=>t.id===tag.id)?.description).toBe('长描述'.repeat(32));
	});
}

test('底部抽屉下滑关闭，任务详情在抽屉里打开', async({page}, info)=>{
	test.skip(info.project.name!=='mobile');
	await login(page);
	await page.goto('/time?date=2026-09-07');
	await page.getByRole('button',{name:'记一段',exact:true}).tap();
	const sheet=page.getByRole('dialog',{name:'记一段'});
	await expect(sheet).toBeVisible();
	await sheet.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
	const head=(await sheet.locator('header').boundingBox())!;
	const x=head.x+head.width/3, y=head.y+head.height/2;
	const cdp=await page.context().newCDPSession(page);
	await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
	for (let i=1;i<=8;i++) await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+i*30}]});
	await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
	await expect(sheet).toHaveCount(0);

	const title='抽屉详情-'+Date.now();
	const task=await (await page.request.post('/api/tasks',{data:{title}})).json();
	await page.goto('/');
	await page.locator(`div.row[data-id="${task.id}"]`).getByTestId('open-detail').tap();
	const detail=page.getByRole('dialog',{name:'任务详情'});
	await expect(detail.getByLabel('任务标题')).toHaveValue(title);
	await expect(page).toHaveURL(/\/$/);
	await page.goBack();
	await expect(detail).toHaveCount(0);
	await expect(page.getByTestId('quick-add')).toBeVisible();
});
