import { expect, test, type Page } from '@playwright/test';

async function login(page: Page) {
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	await expect(page.getByTestId('quick-add')).toBeVisible();
}
const settingsLink = (page: Page) => page.locator('aside').getByRole('link', { name: '设置', exact: true });

test('日夜间：设置里切换立即生效，刷新后保持，跟随系统', async ({ page }) => {
	await page.emulateMedia({ colorScheme: 'light' });
	await login(page);
	const html = page.locator('html');
	await expect(html).toHaveAttribute('data-theme', 'light');
	await settingsLink(page).click();
	const group = page.getByRole('group', { name: '主题' });
	await expect(page.getByLabel('每份时长')).toBeVisible();
	await expect(page.getByRole('button', { name: '新增分类' })).toBeEnabled();
	await group.getByRole('button', { name: '深色' }).click();
	await expect(html).toHaveAttribute('data-theme', 'dark');
	const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
	expect(bg).not.toBe('rgb(238, 240, 242)');
	await page.reload();
	await expect(html).toHaveAttribute('data-theme', 'dark');
	await expect(group.getByRole('button', { name: '深色' })).toHaveAttribute('aria-pressed', 'true');
	await group.getByRole('button', { name: '跟随系统' }).click();
	await expect(html).toHaveAttribute('data-theme', 'light');
	await page.emulateMedia({ colorScheme: 'dark' });
	await expect(html).toHaveAttribute('data-theme', 'dark');
	await page.emulateMedia({ colorScheme: 'light' });
});

test('分类编辑：改名、新增、停用都反映到快录', async ({ page }, info) => {
	await login(page);
	const tag = info.project.name;
	await settingsLink(page).click();
	const card = page.getByRole('region', { name: '日迹分类' });

	// 新增
	await card.getByRole('button', { name: '新增分类' }).click();
	const sheet = page.getByRole('dialog', { name: '新增分类' });
	await sheet.getByLabel('名称').fill('练琴' + tag);
	await sheet.getByRole('group', { name: '默认时间用途' }).getByRole('button', { name: '必要事务' }).click();
	await sheet.getByLabel('新增常用事件').fill('音阶');
	await sheet.getByLabel('新增常用事件').press('Enter');
	await sheet.getByRole('button', { name: '保存' }).click();
	await expect(sheet).toHaveCount(0);
	const row = card.getByRole('button', { name: new RegExp('练琴' + tag) });
	await expect(row).toContainText('必要事务');

	// 快录里能选到，并带出常用事件
	await page.goto('/time?date=' + (tag === 'mobile' ? '2026-08-01' : '2026-08-02'));
	await page.getByRole('button', { name: '记一段', exact: true }).click();
	const capture = page.getByRole('dialog', { name: '记一段' });
	await capture.getByRole('button', { name: '30 分钟', exact: true }).click();
	await capture.getByRole('button', { name: new RegExp('练琴' + tag) }).click();
	await expect(capture.getByRole('button', { name: '音阶', exact: true })).toBeVisible();
	await capture.getByRole('button', { name: '关闭' }).click();

	// 停用后快录里不再出现
	await settingsLink(page).click();
	await row.click();
	const edit = page.getByRole('dialog', { name: '编辑分类' });
	await edit.getByLabel(/停用/).check();
	await edit.getByRole('button', { name: '保存' }).click();
	await expect(row).toContainText('已停用');
	await page.goto('/time?date=' + (tag === 'mobile' ? '2026-08-01' : '2026-08-02'));
	await page.getByRole('button', { name: '记一段', exact: true }).click();
	await capture.getByRole('button', { name: '30 分钟', exact: true }).click();
	await expect(capture.getByRole('button', { name: /思维/ })).toBeVisible();
	await expect(capture.getByRole('button', { name: new RegExp('练琴' + tag) })).toHaveCount(0);
	await capture.getByRole('button', { name: '关闭' }).click();

	// 没用过的自建分类可以删除；有未保存修改时点遮罩不会丢
	await settingsLink(page).click();
	await row.click();
	await edit.getByLabel('名称').fill('改了没存');
	await page.keyboard.press('Escape');
	await expect(edit.getByText('有未保存的修改')).toBeVisible();
	await edit.getByRole('button', { name: '删除' }).click();
	await edit.getByRole('button', { name: '确认删除' }).click();
	await expect(edit).toHaveCount(0);
	await expect(row).toHaveCount(0);
});
