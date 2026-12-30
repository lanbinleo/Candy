const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, shell, session, net } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

app.setName('Candy');
app.setPath('userData', path.join(app.getPath('appData'), 'candy-desktop'));
const config = path.join(app.getPath('userData'), 'settings.json');
const root = path.resolve(__dirname, '../web/build');
const setup = 'https://candy.invalid';
const autostart = path.join(app.getPath('appData'), 'autostart', 'candy-capture.desktop');
let settings = { auto: false, origin: '' };
if (fs.existsSync(config)) settings = JSON.parse(fs.readFileSync(config, 'utf8'));
function save() {
	fs.mkdirSync(path.dirname(config), { recursive: true });
	fs.writeFileSync(config, JSON.stringify(settings), { mode: 0o600 });
}
function startup(on) {
	if (on) {
		fs.mkdirSync(path.dirname(autostart), { recursive: true });
		const exec = process.env.CANDY_LAUNCHER || '"' + process.execPath + '" "' + __filename + '"';
		fs.writeFileSync(autostart, '[Desktop Entry]\nType=Application\nName=Candy\nExec=' + exec + ' --background\n');
	} else if (fs.existsSync(autostart)) fs.unlinkSync(autostart);
	settings.auto = on;
	save();
}
let win,
	tray,
	quitting = false,
	configuring = false;
function show(prefs = false) {
	if (!win) return;
	win.show();
	win.focus();
	win.webContents.send('show', prefs);
}
function create(configure = false) {
	configuring = configure;
	const old = win;
	const w = (win = new BrowserWindow({
		width: 560,
		height: 500,
		minWidth: 380,
		minHeight: 340,
		frame: false,
		show: false,
		title: 'Candy · 速记',
		icon: path.join(root, 'icon-192.png'),
		autoHideMenuBar: true,
		webPreferences: {
			preload: path.join(__dirname, 'preload.cjs'),
			nodeIntegration: false,
			contextIsolation: true,
			sandbox: true,
			additionalArguments: ['--candy-origin=' + settings.origin, ...(settings.auto ? ['--candy-autostart'] : [])]
		}
	}));
	old?.destroy();
	w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	w.webContents.on('will-navigate', (e) => e.preventDefault());
	w.on('hide', () => {
		if (!w.isDestroyed()) w.webContents.send('hidden');
	});
	w.on('close', (e) => {
		if (!quitting) {
			e.preventDefault();
			w.hide();
		}
	});
	w.on('blur', () => {
		if (!configuring && w.isVisible()) w.hide();
	});
	w.once('ready-to-show', () => {
		if (configure || old || !process.argv.includes('--background')) show();
	});
	w.loadURL(configure ? setup + '/' : settings.origin + '/capture');
}

// The renderer only receives bundled files. Same-origin API traffic uses Chromium's
// cookie jar and HTTPS validation. Never load a server-supplied script into the shell.
async function serve(req) {
	const { origin, pathname } = new URL(req.url);
	if (origin === setup) return net.fetch(pathToFileURL(path.join(__dirname, 'setup.html')).href);
	if (origin !== settings.origin) return new Response(null, { status: 403 });
	if (pathname.startsWith('/api/')) {
		if (!/^\/api\/(health|auth\/(login|logout|me)|sync)$/.test(pathname))
			return new Response(null, { status: 403 });
		return session.defaultSession.fetch(req.url, {
			method: req.method,
			headers: { 'Content-Type': 'application/json', Origin: origin },
			body: req.method === 'POST' ? await req.text() : undefined,
			credentials: 'include',
			redirect: 'error',
			bypassCustomProtocolHandlers: true
		});
	}
	const file = path.resolve(root, '.' + (pathname === '/capture' ? '/index.html' : pathname));
	if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return new Response(null, { status: 404 });
	return net.fetch(pathToFileURL(file).href);
}
if ((process.argv.includes('--background') && !settings.auto) || !app.requestSingleInstanceLock()) app.quit();
else {
	app.on('second-instance', (_event, argv) => {
		if (!argv.includes('--background')) show();
	});
	app.on('before-quit', () => {
		quitting = true;
	});
	app.whenReady().then(() => {
		for (const scheme of ['http', 'https']) session.defaultSession.protocol.handle(scheme, serve);
		session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
		tray = new Tray(path.join(root, 'icon-32.png'));
		tray.setToolTip('Candy');
		tray.setContextMenu(
			Menu.buildFromTemplate([
				{ label: '打开 Candy', click: () => show() },
				{ label: '设置', click: () => show(true) },
				{ label: '退出', click: () => app.quit() }
			])
		);
		tray.on('click', () => show());
		ipcMain.handle('connect', (e, address) => {
			if (e.sender !== win.webContents || !configuring) return;
			let url;
			try {
				url = new URL(address);
			} catch {
				return '地址无效';
			}
			const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
			if (
				(url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
				url.origin === setup ||
				url.username ||
				url.password ||
				url.pathname !== '/' ||
				url.search ||
				url.hash
			)
				return '请输入 HTTPS 站点根地址，本机可用 HTTP';
			settings.origin = url.origin;
			save();
			create();
		});
		ipcMain.on('startup', (_, on) => startup(on === true));
		ipcMain.on('configure', () => create(true));
		ipcMain.on('hide', () => win.hide());
		ipcMain.on('open', (_, id) => {
			if (typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id))
				void shell.openExternal(settings.origin + '/task/' + id);
		});
		ipcMain.on('badge', (_, label, data) => {
			if (
				typeof label !== 'string' ||
				typeof data !== 'string' ||
				!data.startsWith('data:image/png;base64,') ||
				data.length > 50000
			)
				return;
			const img = nativeImage.createFromDataURL(data);
			if (!img.isEmpty()) tray.setImage(img);
			tray.setToolTip(label.slice(0, 100));
		});
		create(!settings.origin);
	});
}
