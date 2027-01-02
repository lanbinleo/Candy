<script lang="ts">
	import { scoped,known,applyProfile,observeProfile } from '#lib/account.svelte.ts';
	import { onMount, tick } from 'svelte';
	import QuickEntry from '#lib/QuickEntry.svelte';
	import { api, type Task } from '#lib/api.ts';
	import { store } from '#lib/store.svelte.ts';
	import { setTheme, theme, type ThemeMode } from '#lib/theme.svelte.ts';
	import { toast } from '#lib/toast.svelte.ts';

	type Desktop = {
		server?: string;
		hide: () => void;
		open: (id: string) => void;
		configure: () => void;
		tray: (label: string, icon: string) => void;
		startup: (on: boolean) => void;
		auto: boolean;
		onHide: (fn: () => void) => () => void;
		onShow: (fn: (settings: boolean) => void) => () => void;
	};
	const app = (window as Window & { candy?: Desktop }).candy;
	const serverName = app?.server ? new URL(app.server).host : location.host;
	const defaults = { tray: 'T1', scope: '全部', smart: true, remember: true, scrollbar: '糖果粉' };
	const prefKey = scoped('candy-desktop');
	let prefs = $state({ ...defaults, ...JSON.parse(localStorage.getItem(prefKey) ?? '{}') });
	let startup = $state(app?.auto ?? false);
	let settings = $state(false),
		searching = $state(false),
		query = $state(''),
		active = $state(-1);
	let expanded = $state<Record<string, boolean>>({});
	let entry = $state<QuickEntry>()!,
		searchInput = $state<HTMLInputElement>()!;
	let username = $state('');
	let password = $state(''),
		error = $state(''),
		busy = $state(false);
	const connectedKey = scoped('candy-desktop-connected');
	let verified = $state(false);
	let stop: (()=>void) | undefined;
	const locked = $derived(store.error === '登录已过期');
	const roots = $derived(store.roots(false));
	const count = (tier: number) => roots.filter((t) => t.tier === tier).length;
	const badge = $derived.by(() => {
		switch (prefs.tray) {
			case '仅图标':
				return '';
			case 'T1 + T2':
				return count(1) + '·' + count(2);
			case '全部':
				return String(roots.length);
			case '今日':
				return String(store.dueToday);
			case '逾期':
				return String(store.overdue);
			default:
				return String(count(1));
		}
	});
	const rows = $derived.by(() => {
		const out: { task: Task; depth: number; children: boolean; startsTier?: boolean }[] = [];
		const list = new Map<string, Task[]>();
		for (const task of store.live) {
			if (!task.parent_id || task.status === 'cancelled') continue;
			const kids = list.get(task.parent_id) ?? [];
			kids.push(task);
			list.set(task.parent_id, kids);
		}
		const activeBranch = (task: Task): boolean =>
			task.status !== 'done' || !!list.get(task.id)?.some(activeBranch);
		const add = (task: Task, depth: number, startsTier = false) => {
			const kids = (list.get(task.id) ?? []).filter(activeBranch);
			out.push({ task, depth, children: kids.length > 0, startsTier });
			if (expanded[task.id]) for (const k of kids.sort((a, b) => a.pos - b.pos)) add(k, depth + 1);
		};
		if (searching && query.trim()) {
			const needle = query.trim().toLowerCase();
			for (const task of store.live)
				if ((task.title + ' ' + (task.note ?? '')).toLowerCase().includes(needle))
					out.push({ task, depth: 0, children: false });
		} else {
			// 只比较相邻的可见顶层任务，展开的子项不改变分组。
			let previous: Task | undefined;
			for (const root of roots) {
				if (prefs.scope !== '全部' && (root.tier ?? 5) > (prefs.scope === 'T1' ? 1 : 2)) continue;
				add(root, 0, !previous || previous.tier !== root.tier);
				previous = root;
			}
		}
		return out;
	});
	$effect(() => {
		try { localStorage.setItem(prefKey, JSON.stringify(prefs)); }
		catch { toast.show('本机空间不足，偏好设置未保存'); }
	});
	$effect(() => {
		if (!app) return;
		const label = locked ? '' : badge;
		const pending = store.pending;
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = 64;
		const ctx = canvas.getContext('2d')!;
		ctx.fillStyle = '#ffb3d9';
		ctx.beginPath();
		ctx.arc(32, 32, 31, 0, Math.PI * 2);
		ctx.fill();
		ctx.fillStyle = '#33232e';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.font = 'bold ' + Math.min(43, Math.floor(88 / (label.length || 1))) + 'px sans-serif';
		ctx.fillText(label || 'C', 32, 34, 58);
		if (pending) {
			ctx.fillStyle = '#e6642a';
			ctx.beginPath();
			ctx.arc(54, 10, 9, 0, Math.PI * 2);
			ctx.fill();
		}
		app.tray(
			'Candy · ' + (locked ? '请登录' : prefs.tray + ' ' + label) + (pending ? ' · 待同步 ' + pending : ''),
			canvas.toDataURL()
		);
	});
	async function show(openSettings = false) {
		settings = openSettings;
		searching = false;
		query = '';
		active = -1;
		await tick();
		if (!openSettings) {
			if (locked) document.querySelector<HTMLInputElement>('input[type=password]')?.focus();
			else entry?.focus();
		}
		if(verified) store.refresh();
	}
	async function connect(offline=true) {
		error = '';
		try {
			if(!applyProfile(await api.me())) return;
			stop ??= store.init();
			localStorage.setItem(connectedKey, '1');
			verified = true;
			await show();
		} catch (e) {
			if ((e as {status:number}).status===401) store.error='登录已过期';
			else if ((e as {status:number}).status===0 && offline && known()) {
				stop ??= store.init(); verified=true; await show();
			} else error = (e as Error).message;
		}
	}
	onMount(() => {
		window.addEventListener('storage',observeProfile);
		const unsubscribe = app?.onShow(show);
		const unhide = app?.onHide(() => {
			if (!prefs.remember) entry?.clear();
		});
		void connect();
		return () => {
			window.removeEventListener('storage',observeProfile);
			stop?.();
			unsubscribe?.();
			unhide?.();
		};
	});
	async function login() {
		if (!password || busy) return;
		busy = true;
		verified=false;
		stop?.();
		stop=undefined;
		try {
			await api.login(password,username);
			password = error = '';
			store.error = '';
			await connect(false);
		} catch (e) {
			error = (e as Error).message;
		} finally {
			busy = false;
		}
	}
	function hide() {
		if (!prefs.remember) entry?.clear();
		app?.hide();
	}
	function open(task: Task) {
		if (app) app.open(task.id);
		else window.open('/task/' + encodeURIComponent(task.id), '_blank', 'noopener');
	}
	function complete(t: Task) {
		if (!t.parent_id && t.status !== 'done') toast.show('已完成', store.complete(t.id));
		else {
			const { status, completed_at } = t;
			store.toggle(t.id);
			toast.show('已更新', () => store.edit(t.id, { status, completed_at }));
		}
	}
	async function select(index: number) {
		active = Math.min(index, rows.length - 1);
		await tick();
		if (active < 0) {
			if (searching) searchInput?.focus();
			else entry?.focus();
		} else document.querySelector<HTMLButtonElement>('[data-result="' + active + '"]')?.focus();
	}
	async function search() {
		searching = true;
		active = -1;
		await tick();
		searchInput.focus();
	}
	function key(e: KeyboardEvent) {
		if (e.defaultPrevented || e.isComposing) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			if (settings || searching) void show();
			else hide();
		}
		if (settings || locked || !verified) return;
		if (e.ctrlKey && e.key.toLowerCase() === 'f') {
			e.preventDefault();
			void search();
			return;
		}
		const target = e.target as HTMLElement;
		if (target === searchInput && e.key === 'ArrowDown') {
			e.preventDefault();
			void select(0);
			return;
		}
		if (!target.hasAttribute('data-result')) return;
		const row = rows[Number(target.dataset.result)];
		if (!row) return;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			void select(active + (e.key === 'ArrowUp' ? -1 : 1));
		}
		if (e.key === ' ') {
			e.preventDefault();
			complete(row.task);
			void select(active);
		}
		if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
			e.preventDefault();
			expanded[row.task.id] = e.key === 'ArrowRight';
		}
	}
</script>

<svelte:window
	onkeydowncapture={(e) => {
		if (!app || e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return;
		e.preventDefault();
		e.stopPropagation();
		hide();
	}}
	onkeydown={key}
	onfocus={() => {
		if (!settings && !searching) entry?.focus();
	}}
/>
<svelte:head><title>Candy · 速记</title></svelte:head>
<main class:styled={prefs.scrollbar !== '系统'} class:gray={prefs.scrollbar === '柔灰'}>
	<header>
		<img src="/icon-32.png" alt="" width="23" height="23" /> Candy
		<span class="grow"></span>
		{#if !locked && verified}
			<button onclick={() => (settings ? show() : (settings = true))}>{settings ? '返回速记' : '设置'}</button>
		{/if}
		{#if app}<button aria-label="收起" onclick={hide}>✕</button>{/if}
	</header>
	{#if locked}
		<form
			onsubmit={(e) => {
				e.preventDefault();
				void login();
			}}
		>
			<p>登录到 {serverName}</p>
			<input aria-label="用户名" placeholder="用户名（原账号可留空）" bind:value={username} autocomplete="username" />
			<input type="password" placeholder="Candy 密码" bind:value={password} autocomplete="current-password" />
			<button class="btn pink block" disabled={busy}>登录</button>
			{#if error}<p>{error}</p>{/if}
			{#if app}<button type="button" onclick={app.configure}>更换服务器</button>{/if}
		</form>
	{:else if !verified}
		<p>{error || '正在连接…'}</p>
		<button onclick={()=>connect(false)}>重试</button>
		{#if app}<button onclick={app.configure}>更换服务器</button>{/if}
	{:else}
		<section hidden={settings}>
			<div hidden={searching}>
				<QuickEntry
					bind:this={entry}
					desktop
					placeholder="添加待办…"
					smart={prefs.smart}
					remember={prefs.remember}
					browse={() => select(0)}
					submitted={(keep) => {
						if (!keep) hide();
					}}
				/>
			</div>
			{#if searching}
				<input type="search" placeholder="搜索标题和备注…" bind:this={searchInput} bind:value={query} />
			{/if}
			<div class="results">
				{#each rows as { task, depth, children, startsTier }, i (task.id)}
					{#if startsTier}
						<div class="tier">{task.tier ? 'T' + task.tier : '未分级'}</div>
					{/if}
					<div class="row" style:padding-left={Math.min(depth, 6) * 18 + 'px'}>
						<button
							class="expand"
							disabled={!children}
							aria-label="切换子任务"
							onclick={() => (expanded[task.id] = !expanded[task.id])}
						>
							{children ? (expanded[task.id] ? '⌄' : '›') : ''}
						</button>
						<button class="check" aria-label={'完成 ' + task.title} onclick={() => complete(task)}
							>{task.status === 'done' ? '✓' : ''}</button
						>
						<button class="name" data-result={i} onfocus={() => (active = i)} onclick={() => open(task)}
							>{task.title}</button
						>
						{#if task.due_date}<small class:late={store.isOverdue(task)}
								>{task.due_date === store.today ? '今天' : task.due_date.slice(5)} {task.due_time ?? ''}</small
							>{/if}
					</div>
				{:else}
					<p class="empty">{searching ? '没有找到任务' : '暂无待办'}</p>
				{/each}
			</div>
		</section>
		{#if settings}
			<section class="settings">
				<div class="shortcut">快捷键　左 Alt + C · niri</div>
				<label>滚动条
					<select bind:value={prefs.scrollbar}>
						{#each ['糖果粉', '柔灰', '系统'] as style}<option>{style}</option>{/each}
					</select>
				</label>
				{#if app}<label
						>登录桌面时启动 <input
							type="checkbox"
							bind:checked={startup}
							onchange={(e) => app.startup(e.currentTarget.checked)}
						/></label
					>{/if}
				<label
					>托盘显示<select bind:value={prefs.tray}
						>{#each ['仅图标', 'T1', 'T1 + T2', '全部', '今日', '逾期'] as label}<option>{label}</option
							>{/each}</select
					></label
				>
				<label
					>待办范围<select bind:value={prefs.scope}
						>{#each ['全部', 'T1', 'T1 + T2'] as label}<option>{label}</option>{/each}</select
					></label
				>
				<label
					>外观<select value={theme.mode} onchange={(e) => setTheme(e.currentTarget.value as ThemeMode)}>
						<option value="system">跟随系统</option><option value="dark">深色</option><option value="light"
							>浅色</option
						>
					</select></label
				>
				<label>识别日期和时间<input type="checkbox" bind:checked={prefs.smart} /></label>
				<label>关闭后保留草稿<input type="checkbox" bind:checked={prefs.remember} /></label>
				{#if app}<button onclick={app.configure}>更换服务器 · {serverName}</button>{/if}
				<button
					disabled={!!store.pending}
					onclick={async () => {
						await api.logout();
						localStorage.removeItem(connectedKey);
						store.reset();
						entry?.clear();
						location.reload();
					}}>退出登录</button
				>
			</section>
		{/if}
		<footer>
			{#if store.pending || !store.online || store.error}
				<button onclick={() => store.sync()}
					>{store.error || (!store.online ? '离线' : '')} · {store.pending} 条待同步 · 重试</button
				>
			{:else if settings}已同步
			{:else}
				<span>↵ 创建　↑↓ 浏览　空格完成{app ? '　Esc 收起' : ''}</span>
				<button onclick={() => (searching ? show() : search())}>{searching ? '返回' : '⌕ 搜索　Ctrl F'}</button>
			{/if}
		</footer>
	{/if}
</main>

<style>
	main {
		display: flex;
		flex-direction: column;
		background: var(--card);
		height: 100dvh;
		overflow: auto;
		padding: 14px 20px;
		color: var(--ink);
	}
	header,
	footer,
	label,
	.row {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	header {
		margin-bottom: 10px;
		font-weight: 600;
		-webkit-app-region: drag;
	}
	header button {
		-webkit-app-region: no-drag;
		font-weight: 400;
		font-size: 14px;
		color: var(--muted);
	}
	.grow,
	.name {
		flex: 1;
	}
	.results {
		margin-top: 8px;
		overflow-y: auto;
		min-height: 0;
		flex: 1;
		overscroll-behavior: contain;
	}
	.styled {
		--thumb: var(--pink);
		--thumb-hover: var(--pink-ink);
	}
	.styled.gray {
		--thumb: var(--ring);
		--thumb-hover: var(--muted);
	}
	/* Chromium 优先应用通用 scrollbar 属性，先取消全站的默认值。 */
	.styled, .styled :global(*) {
		scrollbar-width: auto;
		scrollbar-color: auto;
	}
	@supports not selector(::-webkit-scrollbar) {
		.styled, .styled :global(*) {
			scrollbar-width: thin;
			scrollbar-color: var(--thumb) transparent;
		}
	}
	.styled :is(section, .results, section > div:first-child) {
		padding-right: 6px;
		margin-right: -6px;
	}
	.styled::-webkit-scrollbar,
	.styled :global(*::-webkit-scrollbar) {
		width: 8px;
		height: 8px;
		background: transparent;
	}
	.styled::-webkit-scrollbar-thumb,
	.styled :global(*::-webkit-scrollbar-thumb) {
		background: var(--thumb);
		border: 2px solid transparent;
		background-clip: padding-box;
		border-radius: 10px;
	}
	.styled::-webkit-scrollbar-thumb:hover,
	.styled :global(*::-webkit-scrollbar-thumb:hover) {
		background-color: var(--thumb-hover);
	}
	.tier {
		padding: 10px 8px 4px;
		font-size: 12px;
		color: var(--pink-ink);
		font-weight: 600;
	}
	.row {
		min-height: 42px;
		border-radius: 12px;
		gap: 7px;
	}
	.row:hover,
	.row:focus-within {
		background: var(--soft);
	}
	.name {
		text-align: left;
		padding: 9px 2px;
		overflow-wrap: anywhere;
		outline: none;
	}
	.check {
		width: 20px;
		height: 20px;
		border: 2px solid var(--ring);
		border-radius: 50%;
		padding: 0;
	}
	.check:hover {
		border-color: var(--pink);
	}
	.expand {
		width: 17px;
		font-size: 18px;
		color: var(--muted);
		padding: 0;
	}
	small,
	.empty,
	footer {
		color: var(--muted);
	}
	small {
		padding-right: 8px;
	}
	.late {
		color: var(--danger);
	}
	.empty {
		text-align: center;
		padding: 30px;
	}
	section:not([hidden]) {
		flex: 1;
		min-height: 0;
	}
	section:not(.settings, [hidden]) {
		display: flex;
		flex-direction: column;
	}
	section:not(.settings) > div:first-child {
		max-height: 65%;
		overflow-y: auto;
	}
	section :global(.tags) {
		margin-top: 10px;
	}
	footer {
		background: var(--card);
		position: sticky;
		bottom: 0;
		margin-top: 8px;
		justify-content: space-between;
		padding: 8px 0 0;
		border-top: 1px solid var(--line);
		font-size: 13px;
	}
	input:not([type='checkbox']),
	select {
		border-radius: 12px;
		border: 1px solid var(--line);
		padding: 10px;
		background: var(--soft);
		color: var(--ink);
	}
	input:not([type='checkbox']) {
		width: 100%;
		margin-bottom: 12px;
	}
	.shortcut {
		padding: 12px 0;
	}
	label {
		justify-content: space-between;
		min-height: 44px;
	}
	.settings {
		display: grid;
		gap: 6px;
		overflow-y: auto;
	}
	button:disabled {
		opacity: 0.5;
	}
</style>
