import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	await expect(page.getByTestId('quick-add')).toBeVisible();
});

test('速记否决型号、重新识别时间，备注与标题对齐，详情可单独清除时间', async ({ page }, info) => {
	const quick = page.getByTestId('quick-add');
	const title = '光轮 2000 ' + info.project.name;
	await quick.fill('T1 ' + title);
	await page.getByRole('button', { name: /取消识别 .*20:00/ }).click();
	await quick.fill('T1 ' + title + ' 明天 18:0');
	await expect(page.getByRole('button', { name: /取消识别 .*18:/ })).toHaveCount(0);
	await quick.press('End');
	await quick.press('0');
	await expect(page.getByRole('button', { name: '取消识别 18:00' })).toBeVisible();
	await quick.press('Shift+Enter');
	const editor = page.getByRole('textbox', { name: '备注', exact: true });
	await expect(editor).toBeFocused();
	await page.keyboard.type('1. **Candy**');
	await expect(editor.locator('ol strong')).toHaveText('Candy');
	await page.keyboard.press('Shift+Enter');
	await expect(quick).toBeFocused();
	await quick.press('Enter');
	const row = page.locator('.row').filter({ has: page.getByLabel('排序 ' + title, { exact: true }) });
	await expect(row.locator('ol strong')).toHaveText('Candy');
	await expect(row.locator('time')).toContainText('18:00');
	expect((await row.locator('ol').boundingBox())!.x).toBeCloseTo(
		(await row.getByTestId('title').boundingBox())!.x,
		0
	);
	await row.getByTestId('open-detail').click();
	const dialog = page.getByRole('dialog', { name: '任务详情' });
	await expect(dialog.locator('ol strong')).toHaveText('Candy');
	await dialog.getByText('清除时间').click();
	await expect(dialog.getByText('＋ 添加时间')).toBeVisible();
	await expect(dialog.getByLabel('截止日期')).not.toHaveValue('');
	await dialog.getByLabel('关闭').click();
	await expect(row.locator('time')).not.toContainText(':');
});

test('轻量浮窗离线保存、勾选与撤销，搜索备注，恢复草稿', async ({ page, context }, info) => {
	const title = '记下会议要点 ' + info.project.name;
	await page.goto('/capture');
	const input = page.getByTestId('quick-add');
	await expect(input).toBeFocused();
	await context.setOffline(true);
	await input.fill('T1 ' + title);
	await input.press('Shift+Enter');
	await page.keyboard.insertText('准备报价单');
	await page.keyboard.press('Shift+Enter');
	await input.press('Control+Enter');
	await expect(page.getByText(title, { exact: true })).toBeVisible();
	await expect(page.getByText('准备报价单')).toHaveCount(0);
	await page.keyboard.press('Control+f');
	await page.getByRole('searchbox').fill('准备报价');
	const check = page.getByLabel('完成 ' + title, { exact: true });
	await check.click();
	await page.getByTestId('toast-undo').click();
	await page.keyboard.press('Escape');
	await input.fill('尚未提交的草稿');
	await context.setOffline(false);
	await expect(page.getByText(/条待同步/)).toHaveCount(0);
	await page.reload();
	await expect(input).toHaveValue('尚未提交的草稿');
	await expect(check).toBeVisible();
});

test('行首插入和草稿 Shift+Enter，在手机与桌面都能保存备注', async ({ page }, info) => {
	const name = '移动端记录-' + info.project.name;
	const quick = page.getByTestId('quick-add');
	await quick.fill('T3 '+name);
	await quick.press('Enter');
	const row = page.locator('.row').filter({has:page.getByLabel('排序 '+name,{exact:true})});
	await row.getByTestId('title').press('Home');
	await page.keyboard.press('Enter');
	const draft=page.getByTestId('draft');
	await draft.fill('前置-'+name);
	await draft.press('Shift+Enter');
	const editor=page.getByRole('textbox',{name:'备注',exact:true});
	await expect(editor).toBeFocused();
	await page.keyboard.type('- ');
	await page.keyboard.insertText('演示内容');
	await page.keyboard.press('Shift+Enter');
	const added=page.locator('.row').filter({has:page.getByLabel('排序 前置-'+name,{exact:true})});
	await expect(added).toHaveAttribute('data-tier','3');
	await expect(added.locator('ul li')).toHaveText('演示内容');
	expect((await added.boundingBox())!.y).toBeLessThan((await row.boundingBox())!.y);
	await row.getByTestId('open-detail').click();
	const detail=page.getByRole('dialog',{name:'任务详情'});
	await detail.getByText('＋ 添加备注').click();
	await page.keyboard.insertText('先写下想法');
	await page.keyboard.press('Escape');
	await expect(detail).toBeVisible();
	await expect(detail.getByText('先写下想法')).toBeVisible();
});

test('待同步队列写满时保留速记内容，恢复后允许再次离线创建', async ({ page, context },info) => {
	const title = '断网后保留 ' + info.project.name;
	await page.goto('/capture');
	const input = page.getByTestId('quick-add');
	await expect(input).toBeFocused();
	await context.setOffline(true);
	await page.evaluate(() => {
		const save = Storage.prototype.setItem;
		Storage.prototype.setItem = function (k,v) {
			if (k === 'candy-queue') throw new DOMException('Full', 'QuotaExceededError');
			return save.call(this,k,v);
		};
	});
	await input.fill(title);
	await input.press('Enter');
	await expect(input).toHaveValue(title);
	await expect(page.getByText('未创建任务', {exact:false})).toBeVisible();
	await expect(page.getByText(title,{exact:true})).toHaveCount(0);
	await context.setOffline(false);
	await page.reload();
	await expect(input).toHaveValue(title);
	await context.setOffline(true);
	await input.press('Enter');
	await expect(page.getByText(title,{exact:true})).toBeVisible();
	await context.setOffline(false);
});
