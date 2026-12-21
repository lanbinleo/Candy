import { expect, test, type Page } from '@playwright/test';

async function signIn(page: Page) {
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	await expect(page.getByTestId('quick-add')).toBeVisible();
}
async function seed(page: Page, date: string, title: string) {
	const result = await page.request.post('/api/time/entries', {
		data: { date, title, start_min:480, duration_min:20, category_id:'growth' }
	});
	expect(result.ok()).toBe(true);
}
function cacheKeys(page: Page) {
	return page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('candy-time-v1:')));
}
function dayNumber(project: string, offset: number) {
	return '2025-10-' + String((project === 'mobile' ? 1 : 16) + offset).padStart(2,'0');
}
test.beforeEach(async ({ page }) => { await signIn(page); });

test('离线重开已看过的日期、切到未缓存日期、恢复连接后补读', async ({ page,context },info) => {
	const day = dayNumber(info.project.name,0);
	const missing = dayNumber(info.project.name,1);
	await seed(page,day,'缓存的阅读');
	await seed(page,missing,'重连后的新记录');
	await page.goto('/time?date='+day);
	await expect(page.getByText('缓存的阅读',{exact:true})).toBeVisible();
	await page.waitForFunction(() => !!navigator.serviceWorker.controller);
	await context.setOffline(true);
	await page.reload();
	await expect(page.getByText('缓存的阅读',{exact:true})).toBeVisible();
	await expect(page.getByRole('button',{name:/记一段/})).toBeEnabled();
	await page.getByLabel('记录日期').fill(missing);
	await expect(page.getByText('缓存的阅读',{exact:true})).toHaveCount(0);
	await expect(page.getByText(/缓存/).first()).toBeVisible();
	await context.setOffline(false);
	await expect(page.getByText('重连后的新记录',{exact:true})).toBeVisible();
});

test('断网时保留已打开的复盘草稿，重连后可以保存', async ({ page,context },info) => {
	const day = dayNumber(info.project.name,6);
	await seed(page,day,'散步后复盘');
	await page.goto('/time?date='+day+'&view=review');
	await page.getByRole('region',{name:'逐段复盘'}).getByRole('button',{name:/散步后复盘/}).click();
	const sheet = page.getByRole('dialog',{name:'时间块复盘'});
	const note = sheet.getByLabel('一句话细节');
	const save = sheet.getByRole('button',{name:'保存复盘'});
	await note.fill('走过河边');
	await context.setOffline(true);
	await expect(save).toBeDisabled();
	await note.fill('走过河边，看到了落日');
	await context.setOffline(false);
	await expect(save).toBeEnabled();
	await expect(note).toHaveValue('走过河边，看到了落日');
	await save.click();
	await expect(sheet).toHaveCount(0);
	const rows = await (await page.request.get('/api/time/entries?date='+day)).json();
	expect(rows).toMatchObject([{title:'散步后复盘',note:'走过河边，看到了落日'}]);
});

test('慢响应返回时保留当前日期和对应的时间线', async ({ page },info) => {
	const first = dayNumber(info.project.name,2), second = dayNumber(info.project.name,3);
	await seed(page,first,'较慢的第一天');
	await seed(page,second,'先返回的第二天');
	await page.goto('/time?date='+second);
	await expect(page.getByText('先返回的第二天',{exact:true})).toBeVisible();
	let release!: () => void;
	const held = new Promise<void>((resolve) => { release = resolve; });
	let started!: () => void;
	const pending = new Promise<void>((resolve) => { started = resolve; });
	await page.route('**/api/time/entries?date='+first,async (route) => {
		const res = await route.fetch();
		started();
		await held;
		await route.fulfill({response:res});
	});
	await page.getByLabel('记录日期').fill(first);
	await pending;
	await page.getByLabel('记录日期').fill(second);
	await expect(page.getByText('先返回的第二天',{exact:true})).toBeVisible();
	const response = page.waitForResponse((r) => r.url().endsWith('/entries?date='+first));
	release();
	await (await response).finished();
	await expect(page.getByLabel('记录日期')).toHaveValue(second);
	await expect(page.getByText('较慢的第一天',{exact:true})).toHaveCount(0);
	await expect(page.getByText('先返回的第二天',{exact:true})).toBeVisible();
});

test('另一窗口的写入更新当前时间线，登出后两窗清除日迹', async ({ page,context },info) => {
	const day = dayNumber(info.project.name,4);
	await page.goto('/time?date='+day);
	await expect(page.getByRole('button',{name:'填入睡眠'})).toBeEnabled();
	const second = await context.newPage();
	await second.goto('/time?date='+day);
	await second.getByRole('button',{name:'填入睡眠'}).click();
	await expect(second.getByRole('button',{name:/00:00 08:00 睡眠/})).toBeVisible();
	await expect(page.getByRole('button',{name:/00:00 08:00 睡眠/})).toBeVisible();
	await second.getByRole('link',{name:'设置',exact:true}).first().click();
	await second.getByRole('button',{name:'登出'}).click();
	await expect(page).toHaveURL(/\/login/);
	await expect(second).toHaveURL(/\/login/);
	expect(await cacheKeys(page)).toEqual([]);
});

test('恢复备份立即更新其他窗口，会话过期清除已存记录', async ({ page,context },info) => {
	const day = dayNumber(info.project.name,5);
	await seed(page,day,'恢复前的记录');
	await page.goto('/time?date='+day);
	await expect(page.getByText('恢复前的记录',{exact:true})).toBeVisible();
	const backup = await (await page.request.get('/api/export')).json();
	backup.time.entries.find((e: {date:string}) => e.date === day).title = '备份中的记录';
	const other = await context.newPage();
	await other.goto('/settings');
	await other.locator('input[type=file]').setInputFiles({name:'journal-test.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
	await other.getByRole('button',{name:'确认替换'}).click();
	await expect(page.getByText('备份中的记录',{exact:true})).toBeVisible();
	await expect(page.getByText('恢复前的记录',{exact:true})).toHaveCount(0);
	await context.clearCookies();
	await page.reload();
	await expect(page).toHaveURL(/\/login/);
	expect(await cacheKeys(page)).toEqual([]);
});

test('逐日浏览会淘汰最早的快照并保留最近的日期', async ({ page }) => {
	const iso = (day: number) => '2024-03-'+String(day).padStart(2,'0');
	const key = (day: number) => 'candy-time-v1:'+iso(day)+'/'+iso(day);
	await page.goto('/time?date='+iso(1));
	for (let day=1; day<=26; day++) {
		if (day > 1) await page.getByLabel('记录日期').fill(iso(day));
		await page.waitForFunction((k) => localStorage.getItem(k) !== null,key(day));
	}
	const days = (await cacheKeys(page)).filter((key) => !key.endsWith('config'));
	expect(days).toHaveLength(24);
	expect(days).not.toContain(key(1));
	expect(days).not.toContain(key(2));
	expect(days).toContain(key(26));
});
