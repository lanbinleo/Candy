import { test, expect } from '@playwright/test';

test('日迹连录、睡眠、复盘标签和原子拆分',async({page},info)=>{
	const mobile=info.project.name==='mobile';
	const date=mobile?'2026-11-03':'2026-11-04';
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	await page.getByRole('link',{name:'日迹'}).click();
	await page.getByLabel('记录日期').fill(date);
	await page.getByRole('button',{name:'填入睡眠'}).click();
	await expect(page.getByRole('button',{name:/00:00 08:00 睡眠/})).toBeVisible();
	const dialog=page.getByRole('dialog');
	if (mobile) {
		await page.getByRole('button',{name:'记一段',exact:true}).click();
		await dialog.getByRole('button',{name:'40 分钟',exact:true}).click();
		await dialog.getByRole('button',{name:/思维 \/ 成长/}).click();
		await dialog.getByRole('button',{name:'阅读',exact:true}).click();
		await dialog.getByRole('button',{name:'8',exact:true}).click();
	} else {
		await page.getByRole('heading',{name:'日迹',exact:true}).click();
		for (const key of ['n','4','0','Enter','a']) await page.keyboard.press(key);
		await dialog.getByRole('textbox',{name:'事件名'}).fill('阅读');
		await page.keyboard.press('Enter');
		await page.keyboard.press('8');
		await page.keyboard.press('Enter');
	}
	await page.getByRole('button',{name:/记下一段/}).click();
	await expect(dialog.getByLabel('开始时间')).toHaveValue('08:40');
	await dialog.getByRole('button',{name:'关闭'}).click();
	await page.getByRole('button',{name:'复盘',exact:true}).click();
	const row=page.getByRole('button',{name:/08:00 08:40 阅读/});
	await row.click();
	await dialog.getByLabel('新增人物').fill('同行者');
	await dialog.getByLabel('新增人物').press('Enter');
	await expect(dialog.getByRole('button',{name:'同行者'})).toHaveAttribute('aria-pressed','true');
	await dialog.getByRole('group',{name:'意义感'}).getByRole('button',{name:'高意义'}).click();
	await dialog.getByLabel('一句话细节').fill('记住这一段');
	await dialog.getByRole('button',{name:'保存复盘'}).click();
	await expect(page.getByRole('table',{name:'人物'}).getByRole('row',{name:/同行者 1 8.0 0.0/})).toBeVisible();
	await row.click();
	await dialog.getByText('拆分或删除原记录').click();
	await dialog.getByLabel('拆分点').fill('08:20');
	await dialog.getByRole('button',{name:'拆成两段'}).click();
	await expect(page.getByRole('button',{name:/08:20 08:40 阅读/})).toBeVisible();
	await page.reload();
	await expect(page.getByRole('heading',{name:'日迹',exact:true})).toBeVisible();
	await page.getByLabel('记录日期').fill(date);
	await expect(page.getByRole('button',{name:/08:00 08:20 阅读/})).toBeVisible();
	expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
});

test('空段补齐、待办关联和切换颗粒度',async({page},info)=>{
	const date=info.project.name==='mobile'?'2026-11-08':'2026-11-09';
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	await expect(page.getByTestId('quick-add')).toBeVisible();
	const title='复习笔记-'+info.project.name;
	const parent=await (await page.request.post('/api/tasks',{data:{title:'复习项目-'+info.project.name}})).json();
	const task=await (await page.request.post('/api/tasks',{data:{title,status:'delayed',parent_id:parent.id}})).json();
	await page.request.post('/api/time/entries',{data:[
		{date,start_min:0,duration_min:40,title:'早餐',category_id:'maintenance'},
		{date,start_min:60,duration_min:40,title:'散步',category_id:'body'}
	]});
	await page.reload();
	await page.getByRole('link',{name:'日迹'}).click();
	await page.getByLabel('记录日期').fill(date);
	await page.getByRole('button',{name:/00:40 01:00 未填时段/}).click();
	await page.getByRole('button',{name:'并入「早餐」'}).click();
	await expect(page.getByRole('button',{name:/00:00 01:00 早餐/})).toBeVisible();
	await page.getByRole('button',{name:'记一段',exact:true}).click();
	const sheet=page.getByRole('dialog');
	await sheet.getByRole('button',{name:'30 分钟',exact:true}).click();
	await sheet.getByRole('button',{name:/思维 \/ 成长/}).click();
	await sheet.getByRole('button',{name:'关联任务',exact:true}).click();
	await sheet.getByRole('searchbox',{name:'搜索任务'}).fill(parent.title);
	await sheet.getByRole('button',{name:new RegExp(title)}).click();
	await expect(sheet.getByLabel('事件名')).toHaveValue(title);
	await sheet.getByLabel('事件名').fill('复习了第三章');
	await sheet.getByRole('button',{name:'下一步',exact:true}).click();
	await sheet.getByRole('button',{name:'跳过评分，保存'}).click();
	await page.getByRole('button',{name:/记下一段/}).click();
	await expect(sheet.getByLabel('开始时间')).toHaveValue('02:10');
	await sheet.getByRole('button',{name:'关闭'}).click();
	const rows=await (await page.request.get('/api/time/entries?date='+date)).json();
	expect(rows.at(-1)).toMatchObject({duration_min:30,happiness:null,title:'复习了第三章',task_id:task.id});
	await page.getByRole('button',{name:/复习了第三章/}).click();
	const review=page.getByRole('dialog',{name:'时间块复盘'});
	await review.getByRole('button',{name:title,exact:true}).click();
	const linked=page.getByRole('dialog',{name:'子任务详情'});
	await expect(linked.getByLabel('任务标题')).toHaveValue(title);
	await linked.getByRole('button',{name:'关闭',exact:true}).click();
	await review.getByRole('button',{name:'更换关联任务'}).click();
	await review.getByRole('searchbox',{name:'搜索任务'}).fill(parent.title);
	await review.getByRole('button',{name:new RegExp('^'+parent.title+' 待办$')}).click();
	await expect(review.getByLabel('事件名')).toHaveValue('复习了第三章');
	await review.getByRole('button',{name:'保存复盘'}).click();
	await expect.poll(async () => (await (await page.request.get('/api/time/entries?date='+date)).json()).at(-1).task_id).toBe(parent.id);
	await page.getByRole('link',{name:'设置',exact:true}).first().click();
	await page.getByLabel('每份时长').selectOption('15');
	await page.getByRole('button',{name:'保存日迹设置'}).click();
	await expect(page.getByText('日迹设置已保存')).toBeVisible();
	await page.getByRole('link',{name:'日迹',exact:true}).click();
	await page.getByLabel('记录日期').fill(date);
	await page.getByRole('button',{name:'记一段',exact:true}).click();
	await expect(sheet.getByRole('button',{name:'45 分钟',exact:true})).toBeVisible();
	await expect(sheet.getByRole('button',{name:'40 分钟',exact:true})).toHaveCount(0);
	await sheet.getByRole('button',{name:'关闭'}).click();
	await page.request.put('/api/time/settings',{data:{unit_min:10,sleep_start:1350,sleep_end:480}});
});

test('略过空段：占住时间线、不进统计，可恢复',async({page},info)=>{
	const date=info.project.name==='mobile'?'2026-11-10':'2026-11-12';
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	await expect(page.getByTestId('quick-add')).toBeVisible();
	await page.request.post('/api/time/entries',{data:{date,start_min:0,duration_min:60,title:'阅读',category_id:'growth'}});
	await page.goto('/time?date='+date);
	await page.getByRole('button',{name:'记一段',exact:true}).click();
	const sheet=page.getByRole('dialog');
	await sheet.getByRole('button',{name:'2 小时',exact:true}).click();
	await sheet.getByRole('button',{name:'时间',exact:true}).click();
	await sheet.getByRole('button',{name:'略过这段'}).click();
	await expect(sheet).toHaveCount(0);
	const row=page.getByRole('button',{name:/01:00 03:00 略过/});
	await expect(row).toBeVisible();
	const stats=await (await page.request.get(`/api/time/stats?from=${date}&to=${date}`)).json();
	expect(stats.total_min).toBe(60);
	await row.click();
	await page.getByRole('dialog').getByRole('button',{name:'恢复为未填'}).click();
	await expect(page.getByRole('button',{name:/01:00 24:00 未填时段/})).toBeVisible();

	await page.getByRole('button',{name:'记一段',exact:true}).click();
	await sheet.getByLabel('开始时间').fill('23:50');
	await sheet.getByLabel('结束时间').fill('00:10');
	await sheet.getByRole('button',{name:'略过这段'}).click();
	await expect(page.getByRole('button',{name:/23:50 24:00 略过/})).toBeVisible();
	await page.getByRole('button',{name:'后一天'}).click();
	await expect(page.getByRole('button',{name:/00:00 00:10 略过/})).toBeVisible();
});

test('当日和近七天展示加权均分，可从热力条返回当日', async ({ page }, info) => {
	const date = info.project.name === 'mobile' ? '2026-07-10' : '2026-07-20';
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	await expect(page.getByTestId('quick-add')).toBeVisible();
	const base = {date, category_id:'growth', title:'活动', duration_min:30};
	const res = await page.request.post('/api/time/entries', {data:[
		{...base, start_min:0, happiness:6}, {...base, start_min:30, bucket:'stolen', happiness:10}
	]});
	expect(res.ok()).toBe(true);
	await page.goto('/time?view=review&date=' + date);
	const scores = page.getByRole('region',{name:'快乐小结'});
	await expect(scores.locator('dd').first()).toHaveText('8.0');
	await expect(scores.locator('dd .long')).toHaveText(['30 分钟 / 0 分钟','1 小时 / 1 小时']);
	await expect(page.getByText('被偷走 50% · 30 分钟')).toBeVisible();
	await page.getByRole('button',{name:'近七天'}).click();
	const days = scores.getByRole('button',{name:/当日小结/});
	await expect(days).toHaveCount(7);
	await expect(days.last()).toContainText('8.0');
	await days.last().click();
	await expect(scores.getByRole('heading',{name:'快乐轮廓'})).toBeVisible();
});

test('待复盘筛选、建议和队列绕回，最后一段保存后返回列表', async ({page},info) => {
	const date=info.project.name==='mobile'?'2024-03-01':'2024-03-02';
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	await expect(page.getByTestId('quick-add')).toBeVisible();
	const tag=async (kind:string,name:string)=>(await (await page.request.post('/api/time/tags',{data:{kind,name,description:''}})).json()).id;
	const person=await tag('person','复盘伙伴 '+info.project.name), place=await tag('place','复盘地点 '+info.project.name);
	const base={date,duration_min:10,title:'周会',category_id:'growth',happiness:8};
	const fixture=await page.request.post('/api/time/entries',{data:[
		{...base,start_min:0,people:[person],location:place},{...base,start_min:10},{...base,start_min:20},
		{...base,start_min:30,bucket:'sleep'},{...base,start_min:40,category_id:'skipped'}
	]});
	expect(fixture.ok()).toBe(true);
	const entries: {id:string}[] = await fixture.json();
	try {
		await page.goto('/time?view=review&date='+date);
		const list=page.getByRole('region',{name:'逐段复盘'});
		await list.getByRole('button',{name:'待复盘 2'}).click();
		await expect(page).toHaveURL(/filter=pending/);
		await page.goBack();
		await expect(list.getByRole('button',{name:'全部'})).toHaveAttribute('aria-pressed','true');
		await page.goForward();
		await expect(list.getByRole('button',{name:'待复盘 2'})).toHaveAttribute('aria-pressed','true');
		await page.reload();
		await list.getByRole('button',{name:/00:20 00:30/}).click();
		const editor=page.getByRole('dialog',{name:'时间块复盘'});
		await editor.getByLabel('一句话细节').fill('部分复盘');
		await editor.getByRole('button',{name:'保存复盘'}).click();
		await expect(editor).toHaveCount(0);
		await expect(list.getByRole('button',{name:'待复盘 2'})).toBeVisible();
		await list.getByRole('button',{name:/00:20 00:30/}).click();
		await editor.getByRole('button',{name:/上次「周会」/}).click();
		await editor.getByRole('button',{name:'保存复盘'}).click();
		await expect(editor.getByLabel('开始时间')).toHaveValue('00:10');
		await expect(editor.getByText('还剩 1 段')).toBeVisible();
		await editor.getByRole('button',{name:/同上一段/}).click();
		await editor.getByRole('button',{name:'保存复盘'}).click();
		await expect(editor).toHaveCount(0);
		await expect(list.getByText('今天都复盘完了')).toBeVisible();
	} finally {
		await Promise.all(entries.map(entry => page.request.delete('/api/time/entries/'+entry.id)));
	}
});

test('时间轴扩展到整点，跨小时评分按分钟分摊，键盘可打开复盘',async({page},info)=>{
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	await expect(page.getByTestId('quick-add')).toBeVisible();
	const original=(await (await page.request.get('/api/time/config')).json()).settings;
	const date=info.project.name==='mobile'?'2024-05-08':'2024-06-09';
	try {
		await page.request.put('/api/time/settings',{data:{...original,sleep_end:480,sleep_start:30}});
		const block={date,title:'专注',category_id:'growth'};
		await page.request.post('/api/time/entries',{data:[
			{...block,start_min:455,duration_min:65,happiness:8},
			{...block,title:'休息',start_min:520,duration_min:1,happiness:3},
			{...block,start_min:521,duration_min:10},
			{...block,start_min:0,duration_min:60,bucket:'sleep'}
		]});
		await page.goto('/time?view=review&date='+date);
		const area=page.getByRole('region',{name:'快乐小结'});
		await expect(area.getByText('07:00',{exact:true})).toBeVisible();
		await expect(area.getByText('24:00',{exact:true})).toBeVisible();
		const profile=area.getByRole('group',{name:'当日快乐轮廓'});
		const bar=profile.getByRole('button',{name:/专注 · 07:35/});
		await bar.focus();
		await page.keyboard.press('ArrowRight');
		const short=profile.getByRole('button',{name:/休息 · 08:40/});
		await expect(short).toBeFocused();
		expect((await short.boundingBox())!.width).toBeGreaterThanOrEqual(1.95);
		await page.keyboard.press('Enter');
		await expect(area.locator('#score-detail')).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(page.getByRole('dialog').getByLabel('事件名')).toHaveValue('休息');
		await page.keyboard.press('Escape');
		await page.getByRole('button',{name:'近七天'}).click();
		const hours=area.getByRole('group',{name:'每小时的时长加权均分'});
		await expect(hours.getByRole('button')).toHaveCount(2);
		await expect(hours.getByRole('button').first()).toHaveAccessibleName('07:00 – 08:00 · 25 分钟 · 1 天有评分 · 8.0 分');
		await expect(hours.getByRole('button').last()).toHaveAccessibleName('08:00 – 09:00 · 41 分钟 · 1 天有评分 · 7.9 分');
	} finally { await page.request.put('/api/time/settings',{data:original}); }
});

test('未来课程与今天尚未结束的时间块不计入待复盘',async({page},info)=>{
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	await expect(page.getByTestId('quick-add')).toBeVisible();
	const date=info.project.name==='mobile'?'2030-05-01':'2030-05-03';
	await page.clock.setFixedTime(new Date(date+'T09:00:00+08:00'));
	await page.request.post('/api/time/entries',{data:[
		{date,start_min:480,duration_min:60,title:'已结束',category_id:'growth'},
		{date,start_min:540,duration_min:30,title:'进行中',category_id:'growth'},
		{date,start_min:570,duration_min:30,title:'未开始',category_id:'growth'}
	]});
	await page.goto('/time?view=review&filter=pending&date='+date);
	const list=page.getByRole('region',{name:'逐段复盘'});
	await expect(list.getByRole('button',{name:'待复盘 1'})).toBeVisible();
	await expect(list.getByRole('button',{name:/已结束/})).toBeVisible();
	await expect(list.getByRole('button',{name:/进行中|未开始/})).toHaveCount(0);
	await page.clock.setFixedTime(new Date('2029-12-30T00:00:00Z'));
	await page.reload();
	await expect(list.getByRole('button',{name:'待复盘 0'})).toBeVisible();
});
