// Candy service worker：只缓存应用外壳与静态资源，让离线也能打开；/api 一律不碰（数据缓存归前端 store 管）
const VERSION = 'candy-shell-__BUILD_ID__';

// 安装时预缓存：外壳 + 构建产物清单（全部路由 chunk），离线切页面才不用联网取 JS
self.addEventListener('install', (e) => {
	e.waitUntil(
		(async () => {
			const res = await fetch(`/sw-manifest.json?v=${VERSION}`, { cache: 'no-store' });
			if (!res.ok) throw new Error('无法读取离线资源清单');
			const manifest = await res.json();
			if (VERSION !== 'candy-shell-' + manifest.build || !Array.isArray(manifest.files)) throw new Error('离线资源版本不一致');
			const c = await caches.open(VERSION);
			// Only activate a complete shell. Existing tabs can finish using the previous build.
			await c.addAll(manifest.files.map(path => new Request(path, { cache: 'reload' })));
		})()
	);
});

self.addEventListener('activate', (e) => {
	e.waitUntil(
		caches
			.keys()
			.then((ks) => Promise.all(ks.filter((k) => k !== VERSION && /^(candy-v\d+$|candy-shell-)/.test(k)).map((k) => caches.delete(k))))
			.then(() => self.clients.claim())
	);
});

self.addEventListener('fetch', (e) => {
	const req = e.request;
	if (req.method !== 'GET') return;
	const url = new URL(req.url);
	if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

	// 页面导航：网络优先，断网回落到缓存的外壳（SPA 路由由前端接管）
	if (req.mode === 'navigate') {
		// Offline navigation must use HTML from the same build as the cached chunks.
		e.respondWith(fetch(req).catch(() => caches.open(VERSION).then(c => c.match('/index.html'))));
		return;
	}

	e.respondWith(caches.open(VERSION).then(async cache => (await cache.match(req)) || fetch(req)));
});
