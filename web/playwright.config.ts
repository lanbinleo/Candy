import { defineConfig, devices } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// 端到端测试：起一个独立端口的服务 + 临时数据库，不碰本机日常数据
const PORT = Number(process.env.CANDY_E2E_PORT ?? 3100);
const DB = '/tmp/candy-e2e-' + randomUUID() + '.db';

export default defineConfig({
	testDir: './tests/e2e',
	fullyParallel: false, // 单用户单库，串行更稳
	workers: 1,
	timeout: 30_000,
	reporter: [['list']],
	use: {
		baseURL: `http://127.0.0.1:${PORT}`,
		// NixOS 上 Playwright 自带的 Chromium 缺少系统库，可用 CANDY_CHROMIUM_BIN 指向本机 Chromium
		launchOptions: process.env.CANDY_CHROMIUM_BIN ? { executablePath: process.env.CANDY_CHROMIUM_BIN } : {},
		locale: 'zh-CN',
		timezoneId: 'Asia/Shanghai',
		trace: 'retain-on-failure'
	},
	projects: [
		{ name: 'mobile', use: { ...devices['Pixel 7'] } },
		{ name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } } }
	],
	webServer: {
		command: 'node src/index.ts',
		cwd: '../server',
		port: PORT,
		reuseExistingServer: false,
		timeout: 30_000,
		env: {
			PORT: String(PORT),
			HOST: '127.0.0.1',
			CANDY_DB: DB,
			CANDY_PUBLIC: '../web/build',
			CANDY_INSECURE_COOKIE: '1',
			// 测试专用密码 e2e-pass
			CANDY_PASSWORD_HASH:
				'$argon2id$v=19$m=65536,t=3,p=1$FL3dKcwQ5L9jeZz7EiYZwA$MOhDNCII2vchfCC7OEtYsAbW4mWaoXJZRGZsSqYXLAo'
		}
	}
});
