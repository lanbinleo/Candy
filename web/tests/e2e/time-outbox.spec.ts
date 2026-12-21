import { expect, test, type Locator, type Page } from '@playwright/test';

async function login(page: Page) {
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').tap();
	await expect(page.getByTestId('quick-add')).toBeVisible();
}

async function beginCapture(page: Page, date: string, title: string, start?: string) {
	await page.goto('/time?date=' + date);
	await page.getByRole('button', { name: '记一段', exact: true }).tap();
	const sheet = page.getByRole('dialog', { name: '记一段' });
	if (start) await sheet.getByLabel('开始时间').fill(start);
	await sheet.getByRole('button', { name: '20 分钟', exact: true }).tap();
	await sheet.getByRole('button', { name: /思维 \/ 成长/ }).tap();
	await sheet.getByRole('textbox', { name: '事件名' }).fill(title);
	await sheet.getByRole('button', { name: '下一步' }).tap();
	return sheet;
}

async function saveCapture(sheet: Locator) {
	await sheet.getByRole('button', { name: '8', exact: true }).tap();
}

async function serverEntries(page: Page, date: string) {
	return (await (await page.request.get('/api/time/entries?date=' + date)).json()) as Array<{ title: string }>;
}

test.beforeEach(async ({ page }, info) => {
	test.skip(info.project.name !== 'mobile');
	await page.setViewportSize({ width: 360, height: 780 });
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await login(page);
});

test('完成页等待指定记录上传确认后打开复盘', async ({ page }) => {
	const date = '2024-08-12';
	const title = '慢网立即保存';
	let release!: () => void;
	let started!: () => void;
	const held = new Promise<void>(resolve => { release = resolve; });
	const requestStarted = new Promise<void>(resolve => { started = resolve; });
	await page.route('**/api/time/entries', async route => {
		if (route.request().method() !== 'POST') return route.continue();
		started();
		await held;
		await route.continue();
	});
	const sheet = await beginCapture(page, date, title);
	await saveCapture(sheet);
	await requestStarted;
	await sheet.getByRole('button',{name:'接着复盘这一段'}).click();
	await expect(sheet.getByRole('button',{name:'同步中…'})).toBeDisabled();
	expect(await serverEntries(page, date)).toEqual([]);
	const pendingKey = await page.evaluate(() => Object.keys(localStorage).find(key => key.startsWith('candy-capture:')));
	expect(pendingKey).toBeTruthy();
	release();
	await expect(page.getByRole('dialog',{name:'时间块复盘'}).getByLabel('事件名')).toHaveValue(title);
	await expect.poll(async () => (await serverEntries(page, date)).length).toBe(1);
	await expect.poll(() => page.evaluate(key => localStorage.getItem(key), pendingKey!)).toBeNull();
});

test('离线录入刷新后保留，并在恢复连接后自动同步一次', async ({ page, context }) => {
	const date = '2024-08-13';
	const title = '断网继续记录';
	await page.goto('/time?date=' + date);
	await expect(page.getByRole('button', { name: '记一段', exact: true })).toBeEnabled();
	await page.waitForFunction(() => !!navigator.serviceWorker.controller);
	await context.setOffline(true);
	const sheet = await beginCapture(page, date, title);
	await saveCapture(sheet);
	await expect(sheet.getByRole('button',{name:'联网后可复盘'})).toBeDisabled();
	await page.getByRole('button',{name:/记下一段/}).click();
	await expect(page.getByLabel('开始时间')).toHaveValue('00:20');
	await sheet.getByRole('button', { name: '关闭' }).tap();
	await expect(page.getByRole('button', { name: new RegExp(title) })).toBeVisible();
	await page.reload();
	await expect(page.getByRole('button', { name: new RegExp(title) })).toBeVisible();
	expect(await serverEntries(page, date)).toEqual([]);
	await context.setOffline(false);
	await expect.poll(async () => (await serverEntries(page, date)).length).toBe(1);
	await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('candy-capture:')).length)).toBe(0);
	expect(await serverEntries(page, date)).toMatchObject([{ title }]);
});

test('服务器拒绝时仍保留本机记录，手动重试后上传', async ({ page }) => {
	const date = '2024-08-14';
	const title = '保留失败记录';
	await page.route('**/api/time/entries', async route => {
		if (route.request().method() === 'POST') {
			await route.fulfill({ status: 409, json: { error: { code: 'TIME_OVERLAP', message: '时段需要重新选择' } } });
		} else await route.continue();
	});
	const sheet = await beginCapture(page, date, title);
	await saveCapture(sheet);
	await expect(sheet.getByRole('button',{name:'时段需要重新选择'})).toBeDisabled();
	await sheet.getByRole('button', { name: '关闭' }).tap();
	const failure = page.getByRole('alert').filter({ hasText: title });
	await expect(failure).toContainText('时段需要重新选择');
	await expect(page.getByRole('button', { name: /00:00 24:00 未填时段/ })).toBeVisible();
	await page.unroute('**/api/time/entries');
	await failure.getByRole('button', { name: '重试上传' }).tap();
	await expect.poll(async () => (await serverEntries(page, date)).length).toBe(1);
	expect(await serverEntries(page, date)).toMatchObject([{ title }]);
});

test('跨夜记录在服务器收到了请求但回执丢失时，两天都只写入一次', async ({ page }) => {
	const first = '2024-08-15', second = '2024-08-16';
	const title = '跨夜阅读';
	await page.route('**/api/time/entries', async route => {
		await route.fetch();
		await route.abort('connectionreset');
	}, { times: 1 });
	const sheet = await beginCapture(page, first, title, '23:50');
	await saveCapture(sheet);
	await page.getByRole('button',{name:/记下一段/}).click();
	await expect(sheet.getByLabel('开始时间')).toHaveValue('00:10');
	await sheet.getByRole('button', { name: '关闭' }).tap();
	await expect(page.getByLabel('记录日期')).toHaveValue(second);
	await expect.poll(async () => (await serverEntries(page, second)).length).toBe(1);
	await page.reload();
	await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('candy-capture:')).length)).toBe(0);
	expect(await serverEntries(page, first)).toMatchObject([{ title, start_min: 1430, duration_min: 10 }]);
	expect(await serverEntries(page, second)).toMatchObject([{ title, start_min: 0, duration_min: 10 }]);
	await expect(page.getByRole('button', { name: /00:00 00:10 跨夜阅读/ })).toBeEnabled();
});

test('末段完成页支持 R、同步超时后重试及 Esc 关闭',async({page})=>{
	const date='2024-08-18';
	let release!:()=>void;
	const hold=new Promise<void>(resolve=>release=resolve);
	await page.route('**/api/time/entries',async route=>{
		if(route.request().method()==='POST') await hold;
		await route.continue();
	});
	try {
		const sheet=await beginCapture(page,date,'末段','23:40');
		await saveCapture(sheet);
		await expect(sheet.getByRole('button',{name:/记下一段/})).toHaveCount(0);
		await expect(sheet.getByRole('button',{name:'完成',exact:true})).toBeFocused();
		await page.keyboard.press('r');
		await expect(sheet.getByRole('button',{name:'同步中…'})).toBeDisabled();
		await expect(sheet.getByText('还在同步，稍后在列表里复盘')).toBeVisible({timeout:12000});
		await expect(sheet.getByRole('button',{name:'接着复盘这一段'})).toBeEnabled();
		await page.keyboard.press('Escape');
		await expect(sheet).toHaveCount(0);
	} finally { release(); }
});
