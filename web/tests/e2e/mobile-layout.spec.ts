import { expect, test, type Locator, type Page } from '@playwright/test';

async function expectFit(container: Locator) {
	await expect.poll(() => container.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
}

const sheetBody = (page: Page) => page.getByRole('dialog').locator('.sheet-body');

test.beforeEach(async ({ page }, info) => {
	test.skip(info.project.name !== 'mobile');
	await page.setViewportSize({ width: 320, height: 568 });
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/login');
	await expectFit(page.locator('html'));
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').tap();
	await expect(page.getByTestId('quick-add')).toBeVisible();
});

test('多层子任务的标题、草稿和详情适应手机宽度', async ({ page }) => {
	const longTitle = 'TaskWithoutSpaces'.repeat(10);
	let parent: string | null = null;
	for (let depth = 0; depth <= 20; depth++) {
		const response = await page.request.post('/api/tasks', { data: {
			title: depth === 0 ? longTitle : '子任务 ' + depth, parent_id: parent
		} });
		expect(response.ok()).toBe(true);
		parent = (await response.json()).id;
	}
	await page.reload();
	const row = page.locator(`.row[data-id="${parent}"]`);
	const title = row.getByTestId('title');
	await expect(title).toHaveValue('子任务 20');
	for (const width of [320, 360, 390, 430]) {
		await page.setViewportSize({ width, height: 700 });
		await expectFit(page.locator('html'));
		expect((await title.boundingBox())!.width).toBeGreaterThan(80);
	}
	await page.setViewportSize({ width: 320, height: 568 });
	await title.press('Enter');
	const draft = page.getByTestId('draft');
	await expect(draft).toBeFocused();
	expect((await draft.boundingBox())!.width).toBeGreaterThan(80);
	await draft.press('Escape');
	await row.getByTestId('open-detail').tap();
	await expectFit(sheetBody(page));
	const childTitle = longTitle + '-child';
	await sheetBody(page).getByPlaceholder('添加子任务…').fill(childTitle);
	await sheetBody(page).getByRole('button', { name: '添加子任务' }).tap();
	await expect(sheetBody(page).getByRole('button', { name: childTitle, exact: true })).toBeVisible();
	await expectFit(sheetBody(page));
	await page.goto('/task/' + parent);
	await expect(page.getByLabel('任务标题')).toHaveValue('子任务 20');
	await expectFit(page.locator('html'));
});

test('已完成清单的搜索框与所有筛选项随屏宽排列', async ({ page }) => {
	await page.getByRole('link', { name: '糖果罐' }).tap();
	await page.getByRole('button', { name: '已完成', exact: true }).tap();
	await page.getByRole('button', { name: '搜索', exact: true }).tap();
	await page.getByPlaceholder('搜索已完成的标题').fill('搜索');
	await expectFit(page.locator('html'));
	await expectFit(page.locator('.filters'));
	await expect(page.getByRole('button', { name: '未分级' })).toBeInViewport({ ratio: 1 });
});

test('日迹表单中的时间、长标签和事件名适应手机宽度', async ({ page }) => {
	const date = '2026-10-08';
	const longName = 'UnbrokenName'.repeat(6);
	const tag = await page.request.post('/api/time/tags', { data: { kind: 'place', name: longName, description: '' } });
	expect(tag.ok()).toBe(true);
	const entries = await page.request.post('/api/time/entries', { data: [
		{ date, start_min: 0, duration_min: 20, title: longName, category_id: 'growth' }
	] });
	expect(entries.ok()).toBe(true);
	await page.goto('/time?date=' + date);
	await page.getByRole('button', { name: '记一段', exact: true }).tap();
	await expect(sheetBody(page).getByLabel('开始时间')).toBeVisible();
	await expectFit(sheetBody(page));
	await page.getByRole('button', { name: '关闭', exact: true }).tap();
	await page.getByRole('button', { name: new RegExp(longName) }).tap();
	const sheet = sheetBody(page);
	await sheet.getByText('拆分或删除原记录', { exact: true }).tap();
	await expectFit(sheet);
	await sheet.getByLabel('新增地点').fill('新地点');
	await expectFit(sheet);
	await page.getByRole('button', { name: '关闭', exact: true }).tap();
	await page.goto('/settings');
	await page.getByRole('button', { name: '新增分类' }).tap();
	await sheet.getByLabel('新增常用事件').fill(longName);
	await sheet.getByLabel('新增常用事件').press('Enter');
	await expect(sheet.getByRole('button', { name: '移除 ' + longName })).toBeVisible();
	await expectFit(sheet);
});
