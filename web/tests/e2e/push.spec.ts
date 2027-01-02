import { expect, test } from '@playwright/test';

// 只模拟推送提供商和事件正文。设备绑定、登出、网页授权与 SW 的展示逻辑走正式实现。
test('授权本机通知、收取系统提醒，过期或换号后不展示原任务内容', async ({ context, page, baseURL }) => {
	const origin = new URL(baseURL!).origin;
	await context.grantPermissions(['notifications'], {origin});
	const cdp = await context.newCDPSession(page);
	let registrationId = '';
	cdp.on('ServiceWorker.workerRegistrationUpdated', ({registrations}) => {
		const reg = registrations.find(r => r.scopeURL === origin + '/' && !r.isDeleted);
		if (reg) registrationId = reg.registrationId;
	});
	await cdp.send('ServiceWorker.enable');
	await page.addInitScript(() => {
		let active = false;
		const endpoint = 'https://web.push.apple.com/test-' + Math.random().toString(36).slice(2);
		const sub = {
			endpoint, options:{}, unsubscribe: async () => { active = false; return true; },
			toJSON: () => ({ endpoint, keys: {auth:'x'.repeat(22), p256dh:'B'+'x'.repeat(86)} })
		};
		Object.defineProperties(PushManager.prototype, {
			getSubscription: {value: async () => active ? sub : null},
			subscribe: {value: async (opts: PushSubscriptionOptionsInit) => {
				if (!opts.userVisibleOnly || !(opts.applicationServerKey instanceof Uint8Array) || opts.applicationServerKey.length !== 65) {
					throw Error('订阅需携带服务端公钥');
				}
				active = true;
				return sub;
			}}
		});
	});
	const login = await page.request.post('/api/auth/login', {data:{password:'e2e-pass'}});
	expect(login.ok()).toBeTruthy();
	await page.goto('/settings');
	await page.locator('summary').filter({hasText:'功能与首页'}).click();
	await page.getByRole('button', {name:'开启本机通知'}).click();
	await expect(page.getByRole('button', {name:'发送测试通知'})).toBeVisible();
	const device = async () => (await (await page.request.get('/api/push/device')).json()).endpoint;
	expect(await device()).toMatch(/^https:\/\/web.push.apple.com\/test-/);
	await expect.poll(() => registrationId).toBeTruthy();

	const id = '73dd6fe0-148c-4f7e-bc6a-99d4edbad999';
	const event = '**/api/push/events/' + id;
	await context.route(event, route => route.fulfill({json:{title:'Candy · 待办提醒',body:'去拿眼镜',task:'glasses'}}));
	const push = () => cdp.send('ServiceWorker.deliverPushMessage', {origin, registrationId, data:JSON.stringify({id})});
	const notifications = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications())
		.map(n => ({title:n.title, body:n.body, data:n.data})));
	let status:string|null=null;
	await context.route(event+'/receipt',async route=>{
		if(route.request().method()==='POST') {
			status=route.request().postDataJSON().status;
			return route.fulfill({status:204});
		}
		return route.fulfill({json:{status}});
	});
	await page.route('**/api/push/test',route=>route.fulfill({json:{id}}));
	await page.getByRole('button',{name:'发送测试通知'}).click();
	await expect(page.getByText(/正在等待浏览器确认/)).toBeVisible();
	await push();
	await expect(page.getByText(/浏览器已确认展示通知/)).toBeVisible();
	await expect.poll(notifications).toContainEqual({title:'Candy · 待办提醒', body:'去拿眼镜', data:{id}});
	await page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).forEach(n => n.close()));
	await context.unroute(event);
	await page.getByRole('button', {name:'关闭本机通知'}).click();
	await expect(page.getByRole('button', {name:'开启本机通知'})).toBeVisible();
	expect(await device()).toBeNull();
	await page.request.post('/api/auth/logout');
	await push();
	await expect.poll(notifications).toContainEqual({title:'Candy',body:'打开 Candy 查看最新清单',data:{id}});
});
