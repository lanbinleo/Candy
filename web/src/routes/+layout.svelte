<script lang="ts">
	import '../app.css';
	import { version } from '$app/env';
	import { page } from '$app/state';
	import { untrack } from 'svelte';
	import { account, enabled, applyProfile, known, observeProfile } from '#lib/account.svelte.ts';
	import { goto } from '$app/navigation';
	import { api } from '#lib/api.ts';
	import { store } from '#lib/store.svelte.ts';
	import { outbox } from '#lib/time/outbox.svelte.ts';
	import Toast from '#lib/Toast.svelte';
	import DueReminder from '#lib/DueReminder.svelte';
	import Sheet from '#lib/Sheet.svelte';
	import TaskDetail from '#lib/TaskDetail.svelte';
	import { openTask, closeTask } from '#lib/task-sheet.ts';
	import { theme, toggleTheme } from '#lib/theme.svelte.ts';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	let ready = $state(false);

	const links = [
		{ href: '/', label: '清单', paths: ['M5 6.5h14', 'M5 12h14', 'M5 17.5h9'] },
		{ href: '/time', label: '日迹', paths: ['M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18', 'M12 7v5l3 2'] },
		{ href: '/assistant', label: 'AI', paths: ['M12 3v4', 'M12 17v4', 'M3 12h4', 'M17 12h4', 'm5.6 5.6 2.8 2.8', 'm15.6 15.6 2.8 2.8', 'm18.4 5.6-2.8 2.8', 'm8.4 15.6-2.8 2.8'] },
		{ href: '/jar', label: '糖果罐', paths: ['M8 4h8', 'M7 4v2.5L5.5 9v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V9L17 6.5V4', 'M9 14.5h.01', 'M13.5 15.5h.01', 'M11.5 12h.01'] },
		{ href: '/settings', label: '设置', paths: ['M4 8h8', 'M17.5 8H20', 'M4 16h2.5', 'M12 16h8', 'M15 5.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z', 'M9.5 13.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z'] }
	];

	const compact = $derived(page.url.pathname === '/capture');
	const isLogin = $derived(page.url.pathname === '/login');
	const active = (href: string) => (href === '/' ? page.url.pathname === '/' : href === '/jar' ? page.url.pathname.startsWith('/jar') || page.url.pathname === '/done' : page.url.pathname.startsWith(href));

	function allowed(path:string) {
		if(path.startsWith('/time')) return enabled('time');
		if(path.startsWith('/jar') || path==='/done') return enabled('jar') || enabled('stats');
		if(path.startsWith('/assistant')) return enabled('ai');
		if(path.startsWith('/settings/admin')) return account.admin;
		return true;
	}
	const nav=$derived(links.filter(n=>allowed(n.href)));
	$effect(()=>{
		if(isLogin || compact) return;
		let disposed=false;
		let stop:(()=>void)|undefined;
		const refresh=async (initial=false)=>{
			try {
				const profile=await api.me();
				if(disposed || !applyProfile(profile)) return;
			} catch (err) {
				if(disposed) return;
				if ((err as {status:number}).status!==0 || !known()) { location.replace('/login'); return; }
			}
			if(initial) {
				stop=store.init();
				if (page.url.pathname==='/' && account.home==='assistant' && account.onboarded) await goto('/assistant',{replaceState:true});
				ready=true;
			}
		};
		untrack(()=>void refresh(true));
		const check=()=>{if(document.visibilityState==='visible' && ready) void refresh();};
		window.addEventListener('storage',observeProfile);
		document.addEventListener('visibilitychange',check);
		return ()=>{disposed=true;stop?.();window.removeEventListener('storage',observeProfile);document.removeEventListener('visibilitychange',check);};
	});
	$effect(()=>{
		if(!ready || isLogin || compact) return;
		if(!account.onboarded && page.url.pathname!=='/welcome') void goto('/welcome',{replaceState:true});
		else if(!allowed(page.url.pathname)) void goto('/',{replaceState:true});
	});
	$effect(() => {
		if (compact || import.meta.env.DEV || typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !window.isSecureContext) return;
		navigator.serviceWorker.register(`/sw.js?v=${encodeURIComponent(version)}`, { updateViaCache: 'none' }).catch(() => {});
	});

	$effect(() => {
		if (!compact && !isLogin && ready && enabled('time')) return untrack(() => outbox.start());
	});

	$effect(()=>{
		if(!ready || isLogin || compact) return;
		const reminders=enabled('reminders');
		untrack(()=>store.checkReminderAccess(reminders));
	});

	// 只在「离线」或「有待同步」时提示；平时不占版面
	const pending = $derived(store.pending + outbox.items.length);
	const status = $derived(!store.online ? (pending ? `离线 · ${pending} 条待同步` : '离线') : pending ? `${pending} 条待同步` : '');
	const showStatus = $derived(!!status);
</script>

<svelte:head>
	<title>Candy</title>
</svelte:head>

{#if isLogin || compact}
	{@render children()}
{:else if ready && page.url.pathname==='/welcome'}
	{@render children()}
{:else if ready && account.onboarded && allowed(page.url.pathname)}
	<div class="shell" class:chat={page.url.pathname === '/assistant'}>
		<aside class:simple={account.simple}>
			<div class="brand">Candy
				<button class="theme" onclick={toggleTheme} aria-label={theme.dark ? '切换到浅色' : '切换到深色'} title={theme.dark ? '切换到浅色' : '切换到深色'}>
					{#if theme.dark}
						<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/></svg>
					{:else}
						<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>
					{/if}
				</button>
			</div>
			{#each nav as n}
				<a href={n.href} class:on={active(n.href)}>
					<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
						{#each n.paths as d}<path {d} />{/each}
					</svg>
					<span>{n.href==='/assistant' && account.simple ? '助理' : n.href==='/jar' && !enabled('jar') ? '统计' : n.label}</span>
				</a>
			{/each}
			{#if showStatus}
				<div class="sync" class:off={!store.online}>
					<i></i><span>{status}</span>
				</div>
			{/if}
		</aside>
		<main>
			{#if showStatus}
				<div class="sync top" class:off={!store.online}><i></i><span>{status}</span></div>
			{/if}
			{#if page.url.pathname !== '/' && !(account.simple && page.url.pathname==='/assistant')}<DueReminder />{/if}
			{#key account.features.join(',') + ':' + account.simple}
				{@render children()}
			{/key}
		</main>
	</div>
	{#if page.state.taskSheet}
		{@const sheetTask = store.tasks[page.state.taskSheet]}
		{#key page.state.taskSheet}
			<Sheet title={sheetTask && !sheetTask.parent_id ? '任务详情' : '子任务详情'} close={closeTask} wide>
				<TaskDetail id={page.state.taskSheet} open={openTask} removed={closeTask} />
				<Toast />
			</Sheet>
		{/key}
	{/if}
{/if}
{#if !isLogin && !page.state.taskSheet}<Toast />{/if}

<style>
	.shell { min-height: 100dvh; }
	main { max-width: 960px; margin: 0 auto; padding: 10px 10px 88px; }
	aside { position: fixed; z-index: 10; bottom: 0; left: 0; right: 0; display: flex; justify-content: space-around; background: var(--card); border-top: 1px solid var(--line); padding: 8px 8px calc(8px + env(safe-area-inset-bottom)); }
	aside a { display: flex; flex-direction: column; align-items: center; gap: 2px; font-size: 11px; color: var(--faint); padding: 4px 16px; position: relative; }
	aside a.on { color: var(--ink); }
	@media (max-width: 899px) { aside a { flex: 1; padding: 4px 0; } }
	aside.simple a { color:color-mix(in srgb,var(--ink) 70%,var(--card)); font-size:14px }
	aside.simple a.on { color:var(--ink);font-weight:600 }
	aside a.on::before { content: ''; position: absolute; top: -9px; width: 28px; height: 3px; border-radius: 2px; background: var(--pink); }
	.brand { display: none; }
	.sync { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); }
	.sync i { width: 7px; height: 7px; border-radius: 50%; background: var(--pink); }
	.sync.off i { background: var(--muted); }
	.sync.top { justify-content: flex-end; margin-bottom: 6px; }
	aside .sync { display: none; }
	@media (min-width: 900px) {
		aside { top: 0; right: auto; width: 220px; flex-direction: column; justify-content: flex-start; gap: 4px; border-top: 0; border-right: 1px solid var(--line); padding: 28px 16px; }
		aside a { flex-direction: row; gap: 12px; font-size: 15px; padding: 12px 14px; border-radius: 14px; color: var(--muted); }
		aside a.on { background: var(--ink); color: var(--on-ink); }
		aside.simple a.on { color:var(--on-ink) }
		aside a.on::before { display: none; }
		.brand { display: flex; align-items: center; justify-content: space-between; font-size: 22px; font-weight: 600; padding: 0 4px 24px 14px; }
		.theme { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; color: var(--muted); transition: background-color var(--dur-fast), color var(--dur-fast); }
		.theme:hover { background: var(--soft); color: var(--ink); }
		aside .sync { display: flex; margin-top: auto; padding: 0 14px; }
		.sync.top { display: none; }
		main { margin-left: calc(220px + max(0px, (100vw - 220px - 960px) / 2)); margin-right: auto; padding: 40px 40px 60px; }
	}
	/* 聊天只滚动消息区，底栏连同安全区按实际高度占位。 */
	.chat { height: 100dvh; display: flex; flex-direction: column-reverse; }
	.chat main { width: 100%; flex: 1; min-height: 0; display: flex; flex-direction: column; padding-bottom: 10px; }
	@media (max-width: 899px) {
		.chat aside { position: relative; flex: none; }
	}
	@media (min-width: 900px) {
		.chat main { width: calc(100% - 220px); padding-bottom: 24px; }
	}
</style>
