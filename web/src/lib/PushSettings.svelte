<script lang="ts">
	import { onMount } from 'svelte';
	import { req, errorText } from './api.ts';

	let {welcome=false}:{welcome?:boolean}=$props();
	let reg: ServiceWorkerRegistration | undefined;
	let key = '';
	let available = $state(false);
	let subscribed = $state(false);
	let busy = $state(false);
	let note = $state('');
	let error = $state('');
	let install = $state(false);
	let disposed=false;
	let localCheck=$state(false);
	const sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
	function canReceive(worker: ServiceWorker | null) {
		return new Promise<boolean>(resolve=>{
			if(!worker || worker.state!=='activated') return resolve(false);
			const channel=new MessageChannel();
			const timer=setTimeout(()=>finish(false),550);
			function finish(received:boolean) {
				clearTimeout(timer);
				channel.port1.close();
				resolve(received);
			}
			channel.port1.onmessage=e=>finish(e.data==='candy-push-v1');
			try {worker.postMessage('candy-push-ready',[channel.port2]);}
			catch {finish(false);}
		});
	}

	async function readyWorker() {
		if(!reg) throw new Error('通知服务尚未就绪');
		if(await canReceive(reg.active)) return;
		note='正在更新本机通知服务…';
		if(!reg.installing) void reg.update().catch(()=>{});
		const end=Date.now()+15000;
		while(!disposed && Date.now()<end) {
			await sleep(250);
			if(await canReceive(reg.active)) { note=''; return; }
		}
		throw new Error('后台通知服务还没更新。请关闭所有 Candy 标签页和窗口，重新打开后再试。');
	}
	const blocked = '系统已关闭通知。请先在设备的通知设置里允许 Candy 发送通知。';

	onMount(() => {
		const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
			(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
		install = appleMobile && !matchMedia('(display-mode: standalone)').matches &&
			!(navigator as Navigator & {standalone?: boolean}).standalone;
		if (!window.isSecureContext) note = '请通过 HTTPS 打开 Candy，再开启通知。';
		else if (install) note = '在 Safari 里轻点分享，选择“添加到主屏幕”，然后从主屏幕打开 Candy。';
		else if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) {
			note = '当前浏览器暂不支持推送。你仍可以在清单里查看提醒。';
		} else void load();
		return ()=>{ disposed=true; };
	});

	async function load() {
		busy = true;
		error = '';
		try {
			const config = await req<{publicKey:string; endpoint:string|null}>('GET', '/push/device');
			key = config.publicKey;
			reg = await Promise.race([
				navigator.serviceWorker.ready,
				new Promise<never>((_, reject) => setTimeout(() => reject(new Error('通知服务尚未就绪，请刷新页面后重试。')), 8000))
			]);
			await readyWorker();
			const subscription = await reg.pushManager.getSubscription();
			subscribed = !!config.endpoint && config.endpoint === subscription?.endpoint;
			available = true;
			if (Notification.permission === 'denied') note = blocked;
		} catch (e) {
			error = errorText(e);
		} finally { busy = false; }
	}

	async function toggle() {
		if (!reg || busy) return;
		busy = true;
		error = note = '';
		localCheck=false;
		try {
			if (subscribed) {
				await req('DELETE', '/push/device');
				subscribed = false;
				await (await reg.pushManager.getSubscription())?.unsubscribe();
				note = '本机已关闭通知，其他设备不受影响。';
			} else {
				// 必须在用户点击时直接请求授权，不能等后续网络请求完成。
				const permission = await Notification.requestPermission();
				if (permission !== 'granted') {
					note = permission === 'denied' ? blocked : '尚未开启，可以稍后再试。';
					return;
				}
				const raw = atob(key.replaceAll('-', '+').replaceAll('_', '/'));
				const applicationServerKey = Uint8Array.from(raw, ch => ch.charCodeAt(0));
				let subscription = await reg.pushManager.getSubscription();
				const oldKey = subscription?.options.applicationServerKey;
				if (subscription && oldKey && !applicationServerKey.every((n, i) => new Uint8Array(oldKey)[i] === n)) {
					await subscription.unsubscribe();
					subscription = null;
				}
				subscription ??= await reg.pushManager.subscribe({ userVisibleOnly:true, applicationServerKey });
				await req('POST', '/push/device', subscription.toJSON());
				subscribed = true;
				note = welcome ? '本机通知已开启。' : '已开启。可以发一条测试通知，确认能收到提醒。';
			}
		} catch (e) {
			error = e instanceof DOMException ? '通知服务连接失败，请检查网络和系统通知权限后重试。' : errorText(e);
		} finally { busy = false; }
	}

	async function test() {
		busy=true;
		error=note='';
		localCheck=false;
		try {
			if(Notification.permission!=='granted') throw new Error(blocked);
			await readyWorker();
			note='正在发送测试通知…';
			const result=await req<{id:string}>('POST','/push/test');
			if (!result?.id) throw new Error('请刷新页面更新通知服务。');
			note='已提交推送，正在等待浏览器确认…';
			for(let attempt=0;attempt<10;attempt++){
				await sleep(attempt===0?350:1100);
				if(disposed) return;
				const {status}=await req<{status:string|null}>('GET','/push/events/'+result.id+'/receipt');
				if(status==='shown') {
					note='浏览器已确认展示通知。若没看到横幅，请检查系统通知和勿扰模式。';
					return;
				}
				if(status==='failed') throw new Error('浏览器收到了推送，但无法显示通知。请检查系统权限。');
				if(status==='fallback') throw new Error('浏览器已收到推送，但未能读取提醒内容。请检查网络和登录状态。');
			}
			throw new Error('推送服务已接收，但浏览器尚未确认。可以单独测试本机通知。');
		} catch(e) {
			note='';
			error=errorText(e);
			localCheck=Notification.permission==='granted';
		} finally {busy=false;}
	}

	async function checkLocal() {
		if(!reg) return;
		try {
			await reg.showNotification('Candy · 本机测试',{body:'这条通知由浏览器直接显示，未经过远程推送。',tag:'candy-local-test',icon:'/icon-192.png'});
			error='';
			note='本机已请求显示通知。若能看到这条横幅，请检查浏览器与推送服务的网络连接。';
		} catch {error=blocked}
	}
</script>

<section class="device" class:welcome aria-label="本机通知">
	{#if !welcome}
	<div class="row wrap-row">
		<strong>本机通知</strong>
		{#if available}<span class="pill" class:gray={!subscribed}>{subscribed ? '已开启' : '未开启'}</span>{/if}
	</div>
	{/if}
	<div class="label" role="status">{note || (welcome ? '关闭 Candy 也能收到通知。你可以稍后在设置里开启。':'开启后，即使关闭 Candy，也可以在这台设备上收到待办提醒。')}</div>
	{#if error}<div class="notice warn" role="alert">{error}</div>{/if}
	{#if available}
		<div class="row wrap-row">
			{#if !welcome || !subscribed}
			<button type="button" class="btn sm" class:ghost={subscribed} disabled={busy} onclick={toggle}>
				{subscribed ? '关闭本机通知' : '开启本机通知'}
			</button>
			{/if}
			{#if subscribed && !welcome}<button type="button" class="btn sm" disabled={busy} onclick={test}>发送测试通知</button>{/if}
			{#if localCheck}<button type="button" class="btn ghost sm" onclick={checkLocal}>仅测试本机</button>{/if}
		</div>
	{:else if error}
		<button type="button" class="btn ghost sm" disabled={busy} onclick={load}>重新检查</button>
	{/if}
</section>

<style>
	.device.welcome {justify-items:center;gap:20px;max-width:310px;margin:16px auto 0}
	.welcome .label {font-size:17px;color:var(--secondary)}
	.welcome .btn {background:var(--pink);color:var(--on-pink);height:50px;font-size:17px;padding-inline:28px}
	.device { display: grid; gap: 10px; justify-items: start; }
	.label { line-height: 1.55; color: var(--ink); }
</style>
