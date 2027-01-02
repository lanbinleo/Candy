// Run against a build with --features automation. Needs Xvfb, dbus-daemon, dbus-send, xdotool
// and the WebKitWebDriver matching WebKitGTK 4.1. Never inherit the desktop session.
import { chromium, expect } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, openSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';

if (!process.env.CANDY_DESKTOP_BIN) throw Error('Set CANDY_DESKTOP_BIN to the automation build');
const binary = resolve(process.env.CANDY_DESKTOP_BIN);
const driver = process.env.CANDY_WEBKIT_DRIVER || 'WebKitWebDriver';
const temp = mkdtempSync(join(tmpdir(), 'candy-shell-'));
const logfile = openSync(join(temp, 'desktop.log'), 'a');
const database = join(temp, 'test.db');
const host = '127.0.0.1';
const env = {
	PATH: process.env.PATH,
	LANG: 'C.UTF-8',
	HOME: temp,
	XDG_CONFIG_HOME: join(temp, 'config'),
	XDG_RUNTIME_DIR: join(temp, 'run'),
	XDG_DATA_HOME: join(temp, 'data'),
	XDG_CACHE_HOME: join(temp, 'cache'),
	XDG_STATE_HOME: join(temp, 'state'),
	GDK_BACKEND: 'x11',
	NO_AT_BRIDGE: '1',
	WEBKIT_DISABLE_DMABUF_RENDERER: '1'
};
mkdirSync(env.XDG_RUNTIME_DIR, { mode: 0o700 });
const autostart = join(env.XDG_CONFIG_HOME, 'autostart', 'candy-capture.desktop');
console.log('Test artifacts:', temp);

const children = new Set();
function start(program, args, options = {}) {
	const child = spawn(program, args, { env, stdio: ['ignore', 'pipe', logfile], ...options });
	children.add(child);
	child.once('exit', () => children.delete(child));
	return child;
}
async function ready(child, stream = child.stdout) {
	const signal = AbortSignal.timeout(10000);
	return Promise.race([
		once(stream, 'data', { signal }).then(([chunk]) => chunk.toString().trim()),
		once(child, 'exit', { signal }).then(([code]) => {
			throw Error(child.spawnfile + ' exited before startup (' + code + '), see desktop.log');
		})
	]);
}
async function freePort() {
	const sock = createServer().listen(0, host);
	await once(sock, 'listening');
	const { port } = sock.address();
	await new Promise((done) => sock.close(done));
	return port;
}
const port = await freePort();
const url = 'http://' + host + ':' + port;
async function server() {
	const child = start(process.execPath, ['src/index.ts'], {
		cwd: resolve(import.meta.dirname, '../../server'),
		env: {
			...env,
			PORT: port,
			HOST: host,
			CANDY_DB: database,
			CANDY_PUBLIC: '../web/build',
			CANDY_INSECURE_COOKIE: '1',
			CANDY_PASSWORD_HASH:
				'$argon2id$v=19$m=65536,t=3,p=1$FL3dKcwQ5L9jeZz7EiYZwA$MOhDNCII2vchfCC7OEtYsAbW4mWaoXJZRGZsSqYXLAo'
		}
	});
	expect(await ready(child)).toContain('listening on ' + url);
	return child;
}

// W3C WebDriver controls the actual GTK WebView. Native X events exercise GTK
// shortcuts and window visibility without relying on DOM visibility heuristics.
let endpoint, session = '', windowId;
async function request(path, body, method = body === undefined ? 'GET' : 'POST') {
	const response = await fetch(endpoint + session + path, {
		method,
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(15000)
	});
	const { value } = await response.json();
	if (!response.ok) throw Error(path + ' ' + value.error + ': ' + value.message);
	return value;
}
const poll = (fn, message) => expect.poll(fn, { timeout: 10000, message });
const evaluate = (script) => request('/execute/sync', { script: 'return ' + script, args: [] });
const until = (expression) => poll(() => evaluate('!!(' + expression + ')'), expression).toBe(true);
async function element(selector, action, body = {}) {
	let nodes;
	await poll(async () => {
		nodes = await request('/elements', { using: 'css selector', value: selector });
		return nodes.length;
	}, selector).toBe(1);
	const id = nodes[0]['element-6066-11e4-a52e-4f735466cecf'];
	return request('/element/' + id + '/' + action, body);
}
const click = (selector) => element(selector, 'click');
const type = (selector, text) => element(selector, 'value', { text });
async function screenshot(name) {
	// WebKit can return the preceding frame just after it dispatches the final key.
	await request('/execute/async', {
		script: `const done = arguments[0];
			if (document.hidden) done(false);
			else requestAnimationFrame(() => requestAnimationFrame(() => done(true)));`,
		args: []
	});
	const data = Buffer.from(await request('/screenshot'), 'base64');
	expect(data.subarray(1, 4).toString()).toBe('PNG');
	writeFileSync(join(temp, name + '.png'), data);
}
function xdotool(...args) {
	return execFileSync('xdotool', args, { env, encoding: 'utf8', timeout: 3000 }).trim();
}
function windows() {
	try {
		return xdotool('search', '--onlyvisible', '--name', '^Candy').split('\n');
	} catch (error) {
		if (error.status === 1 && !error.stderr) return [];
		throw error;
	}
}
function dbus(destination, path, ...args) {
	return execFileSync('dbus-send', ['--session', '--print-reply', '--dest=' + destination, path, ...args], {
		env, encoding: 'utf8', timeout: 3000
	});
}
function tray(...args) {
	const names = dbus('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus.ListNames');
	const [name] = names.match(/org\.kde\.StatusNotifierItem-\d+-\d+/g) ?? [];
	expect(name, 'Candy registered a tray item on the private bus').toBeTruthy();
	return dbus(name, '/StatusNotifierItem', ...args);
}
const trayTitle = () => tray('org.freedesktop.DBus.Properties.Get', 'string:org.kde.StatusNotifierItem', 'string:Title');
const key = (name) => xdotool('key', name);
const quick = '[data-testid="quick-add"]';
const focused = () => until(`document.activeElement.matches('${quick}')`);
async function launch() {
	const result = await request('/session', {
		capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary, args: [] } } }
	});
	session = '/session/' + result.sessionId;
	await poll(windows, 'one visible Candy window').toHaveLength(1);
	[windowId] = windows();
	// Xvfb has no window manager to grant initial keyboard focus.
	xdotool('windowfocus', '--sync', windowId);
}
async function close() {
	if (session) {
		await request('', undefined, 'DELETE');
		session = '';
	}
}
function relaunch() {
	execFileSync(binary, [], { env, timeout: 5000, stdio: ['ignore', logfile, logfile] });
}
async function hideAndWake(wake = relaunch) {
	key('Escape');
	await poll(windows, 'Esc hides the window').toEqual([]);
	wake();
	await poll(windows, 'restored the same window').toEqual([windowId]);
	await focused();
	xdotool('windowfocus', '--sync', windowId);
}

async function checkWeb() {
	const browser = await chromium.launch({ executablePath: process.env.CANDY_CHROMIUM_BIN, env });
	try {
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
		await browser.close();
	}
}

try {
	const display = start('Xvfb', ['-displayfd', '3', '-screen', '0', '1280x900x24', '-nolisten', 'tcp'], {
		stdio: ['ignore', logfile, logfile, 'pipe']
	});
	env.DISPLAY = ':' + (await ready(display, display.stdio[3]));
	env.DBUS_SESSION_BUS_ADDRESS = await ready(start('dbus-daemon', ['--session', '--nofork', '--print-address=1']));
	let source;
	if (process.env.CANDY_DBUS_PYTHON) {
		// This process and the WebView only see the temporary session bus started above.
		source = start(process.env.CANDY_DBUS_PYTHON,[join(import.meta.dirname,'appearance-portal.py')], {
			env:{ ...env, PYTHONPATH:process.env.PYTHONPATH, GI_TYPELIB_PATH:process.env.GI_TYPELIB_PATH }
		});
		await ready(source);
	}
	const backend = await server();
	const driverPort = await freePort();
	endpoint = 'http://' + host + ':' + driverPort;
	const webdriver = start(driver, ['--host=' + host, '--port=' + driverPort], {
		env: { ...env, CANDY_DESKTOP_AUTOMATION: '1' },
		stdio: ['ignore', logfile, logfile]
	});
	await once(webdriver, 'spawn');
	await poll(() => request('/status').then((result) => result.ready).catch(() => false), 'WebKitWebDriver')
		.toBe(true);
	await launch();
	await type('#server', url);
	await click('form button');
	await type('input[type=password]', 'e2e-pass');
	await click('form button.pink');
	await focused();
	if (source) {
		await type(quick,'未提交的草稿');
		for (const [value, expected] of [[1,'dark'],[2,'light']]) {
			dbus('org.freedesktop.portal.Desktop','/org/freedesktop/portal/desktop','org.candy.Test.Change','uint32:'+value);
			await until("document.documentElement.dataset.theme==='"+expected+"'");
			expect(await evaluate("document.querySelector('[data-testid=quick-add]').value")).toBe('未提交的草稿');
		}
		key('ctrl+a');
		key('BackSpace');
		source.kill();
		console.log('Live portal dark → light change kept the draft intact');
	}
	expect(existsSync(autostart)).toBe(false);
	for (const text of ['T1 明天下午三点 讨论发布计划', 'T2 测试手机端备注', '整理会议记录']) {
		await type(quick, text);
		key('ctrl+Return');
		await until(`document.querySelector('${quick}').value === ''`);
	}
	await until(`document.querySelector('.results').innerText.includes('整理会议记录')`);
	await until(`!document.querySelector('footer').innerText.includes('待同步')`);
	await poll(trayTitle, 'tray reflects T1 count').toContain('T1 1');
	await type(quick, 'T1 Fri 1800 提交报告');
	await until(`document.querySelector('.tags')?.innerText.includes('18:00')`);
	await screenshot('desktop');
	const thumb = () => evaluate(`getComputedStyle(document.querySelector('.results')).getPropertyValue('--thumb')`);
	const pink = await thumb();
	expect(pink).toBeTruthy();
	const [x, y] = await evaluate(`(() => {
		const {left,top,width,height} = document.querySelector('.results').getBoundingClientRect();
		return [Math.floor(left + width / 2), Math.floor(top + height / 2)];
	})()`);
	xdotool('mousemove', '--window', windowId, String(x), String(y), 'click', '5');
	await until(`document.querySelector('.results').scrollTop > 0`);
	await until(`document.querySelector('${quick}').getBoundingClientRect().top >= 0`);
	await until(`document.querySelector('${quick}').getBoundingClientRect().bottom <= innerHeight`);
	await click('header button:first-of-type');
	await click('.settings label:first-of-type select option:nth-child(2)');
	await until(`document.querySelector('main.gray')`);
	await screenshot('settings');
	const startup = '.settings label:nth-of-type(2) input[type=checkbox]';
	await click(startup);
	await poll(() => existsSync(autostart), 'enable startup').toBe(true);
	await click(startup);
	await poll(() => existsSync(autostart), 'disable startup').toBe(false);
	await hideAndWake();
	expect(await thumb()).not.toBe(pink);
	expect(await evaluate(`document.querySelector('${quick}').value`)).toBe('T1 Fri 1800 提交报告');
	key('shift+Return');
	await type('.ProseMirror', '浮窗备注');
	await hideAndWake(() => tray('org.kde.StatusNotifierItem.Activate', 'int32:0', 'int32:0'));
	await until(`document.querySelector('.extra').innerText.includes('浮窗备注')`);
	console.log('Login, creation, scrolling, autostart, Esc, launcher, tray and drafts OK');

	backend.kill();
	await once(backend, 'exit');
	key('ctrl+Return');
	const pending = `document.querySelector('footer').innerText.includes('1 条待同步')`;
	await until(pending);
	await poll(trayTitle, 'tray reflects offline queue').toContain('待同步 1');
	await type(quick, '下次继续');
	// Give WebKit's asynchronous localStorage writes time to reach disk.
	await wait(1000);
	await close();
	await launch();
	await focused();
	await until(`document.querySelector('main.gray')`);
	await until(`document.querySelector('${quick}').value === '下次继续'`);
	await until(`document.querySelector('.results').innerText.includes('提交报告')`);
	await until(pending);
	await screenshot('offline');
	key('ctrl+f');
	await type('input[type=search]', '浮窗备注');
	await until(`document.querySelectorAll('[data-result]').length === 1`);
	expect(await evaluate(`document.querySelector('[data-result]').textContent`)).toBe('提交报告');
	await hideAndWake();
	await server();
	await click('footer button');
	await until(`!document.querySelector('footer').innerText.includes('待同步')`);
	await click(quick);
	await focused();
	key('Return');
	await poll(windows, 'Enter hides the window').toEqual([]);
	const db = new DatabaseSync(database, { readOnly: true });
	try {
		const tasks = db.prepare('SELECT note, tier, due_time FROM task WHERE title = ?');
		await poll(() => tasks.all('下次继续'), 'final task synced once').toHaveLength(1);
		expect(tasks.all('提交报告')).toEqual([{ note: '浮窗备注', tier: 1, due_time: '18:00' }]);
	} finally {
		db.close();
	}
	console.log('WebKitGTK offline creation, restart and server sync OK');
	await close();
	if (process.env.CANDY_CHROMIUM_BIN) {
		await checkWeb();
		console.log('Chromium mobile and desktop checks OK');
		// checkWeb added a child to the first of two T1 tasks.
		await launch();
		await until(`document.querySelector('.results .row .expand:enabled')`);
		const headings = () => evaluate(`Array.from(document.querySelectorAll('.results .tier'), el => el.textContent)`);
		const expected = ['T1', 'T2', '未分级'];
		expect(await headings()).toEqual(expected);
		await click('.results .row .expand:enabled');
		await until(`document.querySelector('.results').innerText.includes('准备演示材料')`);
		await screenshot('expanded');
		expect(await headings()).toEqual(expected);
		await click('.results .row .expand:enabled');
		await until(`!document.querySelector('.results').innerText.includes('准备演示材料')`);
		expect(await headings()).toEqual(expected);
		console.log('Tier headings stable across expand and collapse');

		// Switch to a second account on the same origin. The embedded client must
		// bind its own cookie and user header, including after a process restart.
		const post = async (path, data, cookie='') => {
			const response=await fetch(url+'/api/'+path, {
				method:'POST',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify(data)
			});
			expect(response.ok).toBe(true);
			return response;
		};
		const login=await post('auth/login',{password:'e2e-pass'});
		const owner=login.headers.get('set-cookie').split(';')[0];
		const {token}=await (await post('admin/invites',{simple:true},owner)).json();
		await post('auth/register',{token,username:'second',password:'test-member'});
		await click('header button:first-of-type');
		await click('.settings button:last-child');
		await type('input[autocomplete=username]','second');
		await type('input[type=password]','test-member');
		await click('form button.pink');
		await focused();
		await until("document.querySelectorAll('[data-result]').length===0");
		await type(quick,'明天上午九点提醒我取快递');
		key('ctrl+Return');
		await until("document.querySelector('.results').innerText.includes('取快递')");
		await until("!document.querySelector('footer').innerText.includes('待同步')");
		const adminTasks=await (await fetch(url+'/api/tasks',{headers:{cookie:owner}})).json();
		expect(adminTasks.tasks.some(t=>t.title.includes('取快递'))).toBe(false);
		await close();
		await launch();
		await focused();
		await until("document.querySelector('.results').innerText.includes('取快递')");
		expect(await evaluate("document.querySelectorAll('[data-result]').length")).toBe(1);
		console.log('Second account, scoped sync, local storage and restart OK');
		await close();
	}
} catch (error) {
	if (session) {
		console.error(await evaluate('document.body?.innerText').catch(() => 'No page available'));
		await screenshot('failure').catch(() => {});
	}
	throw error;
} finally {
	await close().catch(() => {});
	for (const child of [...children].reverse()) child.kill();
}
