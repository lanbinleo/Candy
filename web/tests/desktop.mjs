// Run from web/ in a private X session. Use a separate profile and ephemeral server.
import { _electron, chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const temp = mkdtempSync(join(tmpdir(), 'candy-shell-'));
if (!process.env.CANDY_ELECTRON_BIN) throw Error('Set CANDY_ELECTRON_BIN to the Electron executable');
const port = process.env.CANDY_DESKTOP_TEST_PORT || '3247';
const url = 'http://127.0.0.1:' + port;
console.log('Test artifacts:', temp);
async function server() {
	const child = spawn(process.execPath, ['src/index.ts'], {
		cwd: '../server',
		stdio: ['ignore', 'pipe', 'inherit'],
		env: {
			...process.env,
			PORT: port,
			HOST: '127.0.0.1',
			CANDY_DB: join(temp, 'test.db'),
			CANDY_PUBLIC: '../web/build',
			CANDY_INSECURE_COOKIE: '1',
			CANDY_PASSWORD_HASH:
				'$argon2id$v=19$m=65536,t=3,p=1$FL3dKcwQ5L9jeZz7EiYZwA$MOhDNCII2vchfCC7OEtYsAbW4mWaoXJZRGZsSqYXLAo'
		}
	});
	await once(child.stdout, 'data');
	return child;
}
async function launch() {
	const app = await _electron.launch({
		executablePath: process.env.CANDY_ELECTRON_BIN,
		args: [resolve('../desktop/main.cjs'), '--ozone-platform=x11', '--disable-gpu'],
		env: { ...process.env, XDG_CONFIG_HOME: temp, HOME: temp, XDG_CACHE_HOME: temp, XDG_DATA_HOME: temp },
		timeout: 12000
	});
	app.on('window', (p) => {
		p.on('pageerror', (e) => console.error(e.message));
		p.on('console', (m) => {
			if (m.type() === 'error') console.error(m.text().slice(0, 180));
		});
		p.setDefaultTimeout(7000);
	});
	return app;
}
let backend = await server(),
	app,
	browser;
try {
	app = await launch();
	const setup = await app.firstWindow();
	await setup.locator('input').fill(url);
	const next = app.waitForEvent('window', { timeout: 8000 });
	await setup.locator('button').click();
	const page = await next;
	await page.getByPlaceholder('Candy 密码').fill('e2e-pass');
	await page.getByText('登录', { exact: true }).click();
	const input = page.getByTestId('quick-add');
	await expect(input).toBeFocused();
	expect(existsSync(join(temp, 'autostart', 'candy-capture.desktop'))).toBe(false);
	for (const text of ['T1 明天下午三点 讨论发布计划', 'T2 测试手机端备注', '整理会议记录']) {
		await input.fill(text);
		await input.press('Control+Enter');
	}
	await expect(page.getByText('整理会议记录', { exact: true })).toBeVisible();
	await expect(page.getByText(/条待同步/)).toHaveCount(0);
	await input.fill('T1 Fri 1800 提交报告');
	await wait(250);
	await page.screenshot({ path: join(temp, 'desktop.png') });
	backend.kill();
	await once(backend, 'exit');
	await input.press('Control+Enter');
	await expect(page.getByText(/条待同步/)).toHaveCount(1);
	await input.fill('下次继续');
	await wait(250);
	await app.close();
	app = await launch();
	const offline = await app.firstWindow();
	await expect(offline.getByTestId('quick-add')).toHaveValue('下次继续');
	await expect(offline.getByText('提交报告', { exact: true })).toBeVisible();
	backend = await server();
	await offline.getByText(/重试/).click();
	await expect(offline.getByText(/条待同步/)).toHaveCount(0);
	await offline.getByTestId('quick-add').press('Enter');
	await expect
		.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()))
		.toBe(false);
	console.log('Electron capture, restart and sync OK');
	browser = await chromium.launch({ executablePath: process.env.CANDY_CHROMIUM_BIN });
	for (const width of [390, 1280]) {
		const web = await browser.newPage({ viewport: { width, height: 820 } });
		await web.goto(url + '/login');
		await web.getByTestId('password').fill('e2e-pass');
		await web.getByTestId('login-submit').click();
		await expect(web.getByLabel('排序 提交报告')).toHaveCount(1);
		await expect(web.getByLabel('排序 下次继续')).toHaveCount(1);
		const first = web.getByTestId('title').first();
		if (width === 390) {
			await first.press('Shift+Enter');
			await web.keyboard.type('1. **Candy**');
			await web.keyboard.press('Enter');
			await web.keyboard.insertText('确认时间与分工');
			await web.keyboard.press('Shift+Enter');
			await first.press('End');
			await first.press('Enter');
			await web.getByTestId('draft').fill('准备演示材料');
			await web.getByTestId('quick-add').focus();
			await expect(web.getByText(/条待同步/)).toHaveCount(0);
		}
		await web.getByTestId('quick-add').fill('T2 明天下午三点 讨论提纲');
		await web.getByRole('button', { name: '取消识别 15:00' }).waitFor();
		await wait(450);
		await web.screenshot({ path: join(temp, width + '.png') });
		await web.close();
	}
} finally {
	await browser?.close();
	await app?.close().catch(() => {});
	backend.kill();
}
