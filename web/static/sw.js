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
			// Never leave a pre-push worker active behind an open Candy tab.
			await c.addAll(manifest.files.map(path => new Request(path, { cache: 'reload' })));
			await self.skipWaiting();
		})()
	);
});

self.addEventListener('activate', event => {
	event.waitUntil((async () => {
		// Keep the previous application's immutable chunks available to open tabs.
		const prior = (await caches.keys()).filter(k => k !== VERSION && /^(candy-v\d+$|candy-shell-)/.test(k));
		await Promise.all(prior.slice(0,-1).map(k => caches.delete(k)));
		await self.clients.claim();
	})());
});

self.addEventListener('message', event => {
	if (event.data === 'candy-push-ready') event.ports[0]?.postMessage('candy-push-v1');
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

	e.respondWith(caches.open(VERSION).then(async cache => {
		const match = await cache.match(req);
		if (match) return match;
		if (url.pathname.startsWith('/_app/immutable/')) {
			for (const key of await caches.keys()) {
				if (key !== VERSION && key.startsWith('candy-shell-')) {
					const old = await caches.match(req, {cacheName:key});
					if (old) return old;
				}
			}
		}
		return fetch(req);
	}));
});

// 系统可能在用户切换账号之后才投递通知。展示和点击都必须重新验证会话，
// 不在推送负载、缓存或 notification.data 中保存待办内容和跳转地址。
async function loadReminder(id) {
	if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return null;
	try {
		const res = await fetch('/api/push/events/' + id, {
			cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(4500)
		});
		return res.ok ? await res.json() : null;
	} catch {
		return null;
	}
}

self.addEventListener('push', event => {
	event.waitUntil((async () => {
		let id;
		try { id = event.data?.json()?.id; } catch {}
		const item = await loadReminder(id);
		// userVisibleOnly 要求每个 push 事件都展示通知；失效或离线时不显示私人内容。
		let status = 'failed';
		try {
			await self.registration.showNotification(item?.title || 'Candy', {
				body: item?.body || '打开 Candy 查看最新清单',
				icon: '/icon-192.png',
				tag: item ? 'candy-' + id : 'candy-refresh',
				data: { id }
			});
			status = item ? 'shown' : 'fallback';
		} finally {
			// The browser accepted the notification. This does not imply the user saw it.
			if (typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)) {
				await fetch('/api/push/events/'+id+'/receipt', {
					method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
					body:JSON.stringify({status}),signal:AbortSignal.timeout(4500)
				}).catch(()=>{});
			}
		}
	})());
});

self.addEventListener('notificationclick', event => {
	event.notification.close();
	event.waitUntil((async () => {
		const item = await loadReminder(event.notification.data?.id);
		const target = item?.task && /^[\w-]{1,64}$/.test(item.task) ? '/task/' + item.task : '/';
		await self.clients.openWindow(new URL(target, self.location.origin).href);
	})());
});
