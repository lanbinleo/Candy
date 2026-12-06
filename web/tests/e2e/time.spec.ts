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
	await expect(page.getByText(/平均 8.0 分/)).toBeVisible();
	await row.click();
	await dialog.getByText('拆分或删除原记录').click();
	await dialog.getByLabel('拆分点').fill('08:20');
	await dialog.getByRole('button',{name:'拆成两段'}).click();
	await expect(page.getByRole('button',{name:/08:20 08:40 阅读/})).toBeVisible();
	await page.reload();
	await expect(page.getByRole('heading',{name:'日迹',exact:true})).toBeVisible();
	await page.getByLabel('记录日期').fill(date);
	await expect(page.getByRole('button',{name:/08:00 08:20 阅读/})).toBeVisible();
	expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('空段补齐、待办关联和切换颗粒度',async({page},info)=>{
	const date=info.project.name==='mobile'?'2026-11-08':'2026-11-09';
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	await expect(page.getByTestId('quick-add')).toBeVisible();
	const title='复习笔记-'+info.project.name;
	const task=await (await page.request.post('/api/tasks',{data:{title,status:'doing'}})).json();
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
	await sheet.getByRole('button',{name:title,exact:true}).click();
	await sheet.getByRole('button',{name:'跳过评分，保存'}).click();
	await expect(sheet.getByLabel('开始时间')).toHaveValue('02:10');
	await sheet.getByRole('button',{name:'关闭'}).click();
	const rows=await (await page.request.get('/api/time/entries?date='+date)).json();
	expect(rows.at(-1)).toMatchObject({duration_min:30,happiness:null,task_id:task.id});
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
