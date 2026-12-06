// Candy service worker：只缓存应用外壳与静态资源，让离线也能打开；/api 一律不碰（数据缓存归前端 store 管）
const VERSION = 'candy-v5';
const SHELL = ['/', '/manifest.webmanifest', '/icon.svg', '/icon-192.png'];

// 安装时预缓存：外壳 + 构建产物清单（全部路由 chunk），离线切页面才不用联网取 JS
self.addEventListener('install', (e) => {
	e.waitUntil(
		(async () => {
			const c = await caches.open(VERSION);
			const urls = new Set(SHELL);
			try {
				const res = await fetch('/sw-manifest.json', { cache: 'no-store' });
				if (res.ok) for (const f of (await res.json()).files ?? []) urls.add(f);
			} catch {
				// 拿不到清单就只缓存外壳，不影响首次使用
			}
			// 逐个缓存：任一失败不应拖垮整次安装
			await Promise.all([...urls].map((u) => c.add(u).catch(() => {})));
			await self.skipWaiting();
		})()
	);
});

self.addEventListener('activate', (e) => {
	e.waitUntil(
		caches
			.keys()
			.then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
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
		e.respondWith(
			fetch(req)
				.then((res) => {
					const copy = res.clone();
					caches.open(VERSION).then((c) => c.put('/', copy));
					return res;
				})
				.catch(() => caches.match('/'))
		);
		return;
	}

	// 带 hash 的构建产物不会变：缓存优先
	if (url.pathname.startsWith('/_app/immutable/')) {
		e.respondWith(
			caches.match(req).then(
				(hit) =>
					hit ||
					fetch(req).then((res) => {
						if (res.ok) {
							const copy = res.clone();
							caches.open(VERSION).then((c) => c.put(req, copy));
						}
						return res;
					})
			)
		);
		return;
	}

	// 其他静态文件（图标、manifest）：先缓存后更新
	e.respondWith(
		caches.match(req).then((hit) => {
			const net = fetch(req)
				.then((res) => {
					if (res.ok) {
						const copy = res.clone();
						caches.open(VERSION).then((c) => c.put(req, copy));
					}
					return res;
				})
				.catch(() => hit);
			return hit || net;
		})
	);
});
