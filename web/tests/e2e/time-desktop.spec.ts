import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page, isMobile }) => {
	test.skip(isMobile, '桌面物理键盘和焦点操作');
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	await expect(page.getByTestId('quick-add')).toBeVisible();
});

async function openDay(page: Page, date: string) {
	await page.getByRole('link', { name: '日迹', exact: true }).click();
	await page.getByLabel('记录日期').fill(date);
	await expect(page.getByRole('button', {name: /记一段/})).toBeEnabled();
}

test('快录允许 Enter 激活聚焦的按钮，Escape 返回原按钮', async ({page}) => {
	await openDay(page, '2026-10-13');
	const opener = page.getByRole('button', {name:/记一段/});
	await opener.focus();
	await page.keyboard.press('Enter');
	const sheet = page.getByRole('dialog', {name:'记一段'});
	await expect(sheet.getByRole('heading')).toBeFocused();
	await sheet.getByRole('button', {name:'40 分钟',exact:true}).press('Enter');
	await expect(sheet.getByRole('button', {name:/思维 \/ 成长/})).toBeVisible();
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await expect(sheet.getByRole('button',{name:'散步',exact:true})).toBeVisible();
	await sheet.getByRole('button',{name:'散步',exact:true}).press('Enter');
	await page.keyboard.press('Backspace');
	await expect(sheet.getByRole('button',{name:'散步',exact:true})).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(sheet).toHaveCount(0);
	await expect(opener).toBeFocused();
});

test('缩短动画时保留完整键盘连录，0 保存十分', async ({page}) => {
	await page.emulateMedia({reducedMotion:'reduce'});
	const date = '2026-10-14';
	await openDay(page,date);
	await page.getByRole('button',{name:/记一段/}).focus();
	await page.keyboard.press('n');
	const sheet = page.getByRole('dialog');
	await expect(sheet).toHaveCSS('animation-name','none');
	for (const key of ['4','0','Enter','a']) await page.keyboard.press(key);
	await sheet.getByRole('textbox',{name:'事件名'}).fill('键盘复盘');
	await page.keyboard.press('Enter');
	await page.keyboard.press('0');
	await page.keyboard.press('Enter');
	await expect(sheet.getByRole('button',{name:/记下一段/})).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(sheet.getByLabel('开始时间')).toHaveValue('00:40');
	await sheet.getByRole('button',{name:'关闭'}).press('Enter');
	await expect(sheet).toHaveCount(0);
	const rows = await (await page.request.get('/api/time/entries?date='+date)).json();
	expect(rows).toHaveLength(1);
	expect(rows[0]).toMatchObject({title:'键盘复盘', start_min:0, duration_min:40, happiness:10});
});

test('复盘三原色支持键盘调节，拒绝超出当天的时长', async ({page}) => {
	const date = '2026-10-15';
	await page.request.post('/api/time/entries', {data:{date, start_min:480, duration_min:60, title:'一起学习',category_id:'growth'}});
	await openDay(page,date);
	const row=page.getByRole('button',{name:/一起学习/});
	await row.click();
	const sheet=page.getByRole('dialog',{name:'时间块复盘'});
	await sheet.getByLabel('时长（分钟）').fill('1440');
	await expect(sheet.getByRole('button',{name:'保存复盘'})).toBeDisabled();
	await sheet.getByLabel('时长（分钟）').fill('60');
	await sheet.getByText('微调三原色',{exact:true}).click();
	const slider=sheet.getByRole('slider',{name:'成长占比'});
	await slider.press('ArrowLeft');
	await expect(slider).toHaveValue('99');
	await sheet.getByRole('button',{name:'保存复盘'}).click();
	await expect(sheet).toHaveCount(0);
	await row.click();
	await sheet.getByText('微调三原色',{exact:true}).click();
	await expect(slider).toHaveValue('99');
	await page.keyboard.press('Escape');
	await expect(row).toBeFocused();
});

test('点遮罩关闭弹层；有未保存修改时只提示不关闭', async ({page}) => {
	const date = '2026-10-16';
	await page.request.post('/api/time/entries', {data:{date, start_min:600, duration_min:30, title:'遮罩测试',category_id:'growth'}});
	await openDay(page,date);
	const row = page.getByRole('button',{name:/遮罩测试/});
	const sheet = page.getByRole('dialog',{name:'时间块复盘'});
	await row.click();
	await expect(sheet).toBeVisible();
	await page.mouse.click(12, 12);
	await expect(sheet).toHaveCount(0);
	await row.click();
	await sheet.getByLabel('一句话细节').fill('还没保存');
	await page.mouse.click(12, 12);
	await expect(sheet.getByText('有未保存的修改')).toBeVisible();
	await expect(sheet).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(sheet).toBeVisible();
	await sheet.getByRole('button',{name:'关闭'}).click();
	await expect(sheet).toHaveCount(0);
});
