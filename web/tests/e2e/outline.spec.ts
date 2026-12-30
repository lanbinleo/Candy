import { expect, test, type Locator, type Page } from '@playwright/test';

// 手机和桌面共用 Playwright 的临时库，只定位本次创建的任务。
const name = (text: string) => `${text}-${Date.now().toString(36)}`;
const row = (page: Page, text: string) =>
	page.locator('.row').filter({ has: page.getByLabel('排序 ' + text, { exact: true }) });
const title = (page: Page, text: string) => row(page, text).getByTestId('title');

async function add(page: Page, text: string, prefix = '') {
	const quick = page.getByTestId('quick-add');
	await quick.fill(prefix + text);
	await quick.press('Enter');
	await expect(title(page, text)).toHaveValue(text);
}

async function child(page: Page, parent: string, text: string) {
	await title(page, parent).press('End');
	await page.keyboard.press('Enter');
	const draft = page.getByTestId('draft');
	await expect(draft).toBeFocused();
	await draft.fill(text);
	await page.getByTestId('quick-add').focus();
	await expect(draft).toHaveCount(0);
	await expect(title(page, text)).toHaveValue(text);
}

async function caret(input: Locator, position: number) {
	await expect(input).toBeFocused();
	await expect(input).toHaveJSProperty('selectionStart', position);
	await expect(input).toHaveJSProperty('selectionEnd', position);
}

async function note(page: Page, text: string) {
	await page.keyboard.press('Shift+Enter');
	const editor = page.getByRole('textbox', { name: '备注', exact: true });
	await expect(editor).toBeFocused();
	await page.keyboard.insertText(text);
	await page.keyboard.press('Shift+Enter');
}

test.beforeEach(async ({ page }) => {
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	await expect(page.getByTestId('quick-add')).toBeVisible();
});

test('上下先到边界再跨行，左右衔接标题，折叠隐藏子项并保留备注', async ({ page }) => {
	const first = name('行首'), second = name('行尾'), sub = name('隐藏子项');
	await add(page, first);
	await add(page, second);
	await child(page, first, sub);
	const a = title(page, first), b = title(page, second);
	await a.press('Home');
	await page.keyboard.press('ArrowRight');
	await note(page, '父项说明');
	await caret(a, 1);
	await row(page, first).getByTestId('fold').click();
	await expect(title(page, sub)).toHaveCount(0);
	await expect(row(page, first).getByText('父项说明')).toBeVisible();
	await a.press('Home');
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ArrowDown');
	await caret(a, first.length);
	await a.dispatchEvent('keydown', { key: 'ArrowDown', isComposing: true });
	await a.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
	await caret(a, first.length);
	await expect(page.getByTestId('draft')).toHaveCount(0);
	await page.keyboard.press('Shift+ArrowLeft');
	await expect(a).toHaveJSProperty('selectionStart', first.length - 1);
	await expect(a).toHaveJSProperty('selectionEnd', first.length);
	await page.keyboard.press('ArrowRight');
	await caret(a, first.length);
	await page.keyboard.press('ArrowDown');
	await caret(b, second.length);
	await page.keyboard.press('ArrowUp');
	await caret(b, 0);
	await page.keyboard.press('ArrowUp');
	await caret(a, 0);
	await page.keyboard.press('End');
	await page.keyboard.press('ArrowRight');
	await caret(b, 0);
	await page.keyboard.press('ArrowLeft');
	await caret(a, first.length);
	await row(page, first).getByTestId('fold').click();
	await a.press('End');
	await page.keyboard.press('ArrowRight');
	await caret(title(page, sub), 0);
});

test('标题中间拆分，前半保留备注、截止时刻和子树，后半同组并聚焦行首', async ({ page }) => {
	const left = name('拆分前'), right = name('拆分后'), sub = name('原有子项');
	await add(page, left + right, 'T2 明天 18:00 ');
	await child(page, left + right, sub);
	const original = title(page, left + right);
	await original.focus();
	await original.evaluate((el: HTMLInputElement, pos) => el.setSelectionRange(pos, pos), left.length);
	await note(page, '原有说明');
	await caret(original, left.length);
	await page.keyboard.press('Enter');
	await caret(title(page, right), 0);
	await expect(row(page, left)).toContainText('原有说明');
	await expect(row(page, left).locator('time')).toContainText('18:00');
	await expect(row(page, right).locator('time')).toHaveCount(0);
	await expect(row(page, right)).not.toContainText('原有说明');
	for (const part of [left, right]) await expect(row(page, part)).toHaveAttribute('data-tier', '2');
	await row(page, left).getByTestId('fold').click();
	await expect(title(page, sub)).toHaveCount(0);
	await title(page, left).press('End');
	await page.keyboard.press('ArrowRight');
	await caret(title(page, right), 0);
});

test('行首插入的草稿失焦取消空行，有内容时保存一次并继续跨行', async ({ page }) => {
	const current = name('原行'), before = name('插入行');
	await add(page, current, 'T3 ');
	const input = title(page, current), draft = page.getByTestId('draft');
	const count = await page.getByTestId('title').count();
	await input.press('Home');
	await page.keyboard.press('Enter');
	await expect(draft).toBeFocused();
	await draft.fill('   ');
	await input.focus();
	await expect(draft).toHaveCount(0);
	await expect(page.getByTestId('title')).toHaveCount(count);
	await input.press('Home');
	await page.keyboard.press('Enter');
	await draft.fill(before);
	await draft.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
	await expect(draft).toHaveValue(before);
	await draft.press('End');
	await page.keyboard.press('ArrowRight');
	await caret(input, 0);
	await expect(draft).toHaveCount(0);
	await expect(page.getByTestId('title')).toHaveCount(count + 1);
	await expect(row(page, before)).toHaveAttribute('data-tier', '3');
	await page.keyboard.press('ArrowLeft');
	await caret(title(page, before), before.length);
});

test('退格直接合并普通同级，撤销后首个子项退格提升到父项之后', async ({ page }) => {
	const parent = name('提升父项'), first = name('甲'), second = name('乙');
	await add(page, parent, 'T2 ');
	await child(page, parent, first);
	await title(page, first).press('End');
	await page.keyboard.press('Enter');
	await page.getByTestId('draft').fill(second);
	await page.getByTestId('quick-add').focus();
	await title(page, second).press('Home');
	await page.keyboard.press('Backspace');
	await caret(title(page, first + second), first.length);
	await page.getByTestId('toast-undo').click();
	await caret(title(page, second), 0);
	await title(page, first).press('Home');
	await page.keyboard.press('Backspace');
	await caret(title(page, first), 0);
	await expect(row(page, first)).toHaveAttribute('data-tier', '2');
	await row(page, parent).getByTestId('fold').click();
	await expect(title(page, second)).toHaveCount(0);
	await expect(title(page, first)).toBeVisible();
});

test('带属性的合并预览可取消，确认后迁移备注及子项，一次撤销恢复原树', async ({ page }) => {
	const first = name('合并目标'), second = name('合并来源'), sub = name('迁移子项');
	await add(page, first);
	await add(page, second, '明天 18:00 ');
	await child(page, second, sub);
	await title(page, second).press('Home');
	await note(page, '迁移说明');
	await row(page, second).getByTestId('fold').click();
	const merge = async (confirm: boolean) => {
		await title(page, second).press('Home');
		const preview = page.waitForEvent('dialog');
		await page.keyboard.press('Backspace');
		const dialog = await preview;
		const message = dialog.message();
		if (confirm) await dialog.accept();
		else await dialog.dismiss();
		expect(message).toContain('18:00');
		expect(message).toContain('备注');
		expect(message).toContain('1 个子任务');
	};
	await merge(false);
	await expect(title(page, first)).toHaveValue(first);
	await expect(title(page, second)).toHaveValue(second);
	await merge(true);
	await caret(title(page, first + second), first.length);
	await expect(row(page, first + second)).toContainText('迁移说明');
	await expect(row(page, first + second).locator('time')).toContainText('18:00');
	await expect(title(page, sub)).toBeVisible();
	await page.getByTestId('toast-undo').click();
	await caret(title(page, second), 0);
	await expect(row(page, first).getByTestId('fold')).toHaveCount(0);
	await expect(row(page, first).locator('time')).toHaveCount(0);
	await expect(row(page, first)).not.toContainText('迁移说明');
	await expect(row(page, second)).toContainText('迁移说明');
	await expect(row(page, second).locator('time')).toContainText('18:00');
	await row(page, second).getByTestId('fold').click();
	await expect(title(page, sub)).toBeVisible();
});

test('Tab 缩进到折叠的上一行后，仍能看到并编辑移入的标题', async ({ page }) => {
	const first = name('折叠父项'), second = name('移入标题'), sub = name('已有子项');
	await add(page, first);
	await add(page, second);
	await child(page, first, sub);
	await row(page, first).getByTestId('fold').click();
	await title(page, second).press('Tab');
	await expect(title(page, second)).toBeFocused();
	await expect(title(page, sub)).toBeVisible();
	await page.keyboard.press('Shift+Tab');
	await expect(title(page, second)).toBeFocused();
	await row(page, first).getByTestId('fold').click();
	await expect(title(page, second)).toBeVisible();
});

test('子项草稿 Shift+Tab 提升后按父项分组，标题中的 T1 保留原文', async ({ page }) => {
	const parent = name('草稿父项'), promoted = name('T1 型号');
	await add(page, parent, 'T3 ');
	await title(page, parent).press('End');
	await page.keyboard.press('Enter');
	const draft = page.getByTestId('draft');
	await draft.fill(promoted);
	await draft.press('Shift+Tab');
	await expect(draft).toBeFocused();
	await expect(draft).toHaveValue(promoted);
	await page.getByTestId('quick-add').focus();
	await expect(row(page, promoted)).toHaveAttribute('data-tier', '3');
});
