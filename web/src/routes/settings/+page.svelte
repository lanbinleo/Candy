<script lang="ts">
	import { account,enabled,applyProfile,type Profile } from '#lib/account.svelte.ts';
	import ProfileSettings from '#lib/ProfileSettings.svelte';
	import { api, req, errorText } from '#lib/api.ts';
	import { store } from '#lib/store.svelte.ts';
	import { outbox } from '#lib/time/outbox.svelte.ts';
	import Preferences from '#lib/time/Preferences.svelte';
	import Categories from '#lib/time/Categories.svelte';
	import TagManager from '#lib/time/TagManager.svelte';
	import { loadConfig } from '#lib/time/cache.ts';
	import { theme, setTheme, type ThemeMode } from '#lib/theme.svelte.ts';
	const MODES: [ThemeMode, string][] = [['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']];

	let switching=$state(false);
	async function switchMode(){
		if (switching) return;
		switching=true;
		err='';
		try {
			const next=await req<Profile>('PATCH','/profile',{simple:!account.simple});
			if(applyProfile(next)) location.replace(next.home==='assistant'?'/assistant':'/');
		} catch(e) {err=errorText(e);switching=false}
	}

	let msg = $state('');
	let err = $state('');
	let pending = $state<unknown>(null);
	const unsynced = $derived(store.pending + outbox.items.length);
	let preview = $state<{ incoming?: number; current?: number; time_entries?: number | null } | null>(null);
	let initialConfig: ReturnType<typeof loadConfig> | undefined;
	const loadInitialConfig = () => initialConfig ??= loadConfig();
	let settingsVersion = $state(0);

	async function exportJson() {
		err = '';
		try {
			const data = await api.exportBackup();
			const a = document.createElement('a');
			a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
			a.download = `candy-backup-${new Date().toISOString().slice(0, 10)}.json`;
			a.click();
			URL.revokeObjectURL(a.href);
			msg = '已导出';
		} catch (e) {
			err = errorText(e);
		}
	}

	async function pick(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		preview = null;
		pending = null;
		msg = err = '';
		if (!f) return;
		try {
			const json = JSON.parse(await f.text());
			const r = await api.importBackup(json, true);
			pending = json;
			preview = r;
		} catch (e) {
			err = e instanceof SyntaxError ? '文件不是合法的 JSON' : errorText(e);
		}
	}

	async function confirmImport() {
		if (!pending) return;
		if (unsynced) { err='请先完成同步再恢复备份';return; }
		try {
			const r = await api.importBackup(pending, false);
			initialConfig = undefined;
			settingsVersion++;
			store.reset();
			await store.sync();
			msg = `已恢复 ${r.imported} 条任务`;
			pending = null;
			preview = null;
		} catch (e) {
			err = errorText(e);
		}
	}

	async function logout() {
		if (unsynced && !confirm(`还有 ${unsynced} 条改动没同步到服务器。登出后将保留在本机，重新登录此账号后再同步。继续吗？`)) return;
		try {
			await api.logout();
		 } catch(e) { err=errorText(e);return; }
		if (!store.pending) store.reset();
		location.replace('/login');
	}
</script>

<div class="stack page">
	<header><h1 class="h1">设置</h1></header>
	<section class="card appearance" aria-label="外观">
		<div class="h2" style="margin:0">外观</div>
		<div class="seg" role="group" aria-label="主题">
			{#each MODES as [mode, label]}<button aria-pressed={theme.mode === mode} onclick={() => setTheme(mode)}>{label}</button>{/each}
		</div>
	</section>
	{#if account.admin}
		<a href="/settings/admin" class="card row"><strong>管理中心</strong><span class="spacer"></span><span class="label">用户、邀请与 AI 服务 ›</span></a>
	{/if}
	{#if enabled('time')}
	{#key settingsVersion}
		<Preferences {loadInitialConfig}/>
		<TagManager {loadInitialConfig}/>
		<Categories {loadInitialConfig}/>
	{/key}
	{/if}

	<section class="card modes">
		<div class="mode-heading row wrap-row">
			<div>
				<strong>{account.simple?'简洁模式':'完整模式'}</strong>
				<p class="label">同一份清单，两套偏好。切换会同步到其他设备，随时可以切回。</p>
			</div>
			<button class="btn ghost sm" disabled={switching} onclick={switchMode}>
				{switching?'正在切换…':account.simple?'切回完整模式':'体验简洁模式'}
			</button>
		</div>
		<details>
			<summary>功能与首页</summary>
			<ProfileSettings/>
		</details>
	</section>
	{#if msg}<div class="notice ok">{msg}</div>{/if}
	{#if err}<div class="notice warn">{err}</div>{/if}

	<div class="card stack">
		<div class="h2" style="margin:0">数据</div>
		<div class="label">{enabled('time') ? '备份包含任务、日迹、复盘标签和日迹设置。' : '备份只包含自己的任务。'}导入前可预览替换范围。</div>
		<div class="row wrap-row">
			<button class="btn ghost sm" onclick={exportJson}>导出 JSON</button>
			<label class="btn ghost sm">选择备份文件<input type="file" accept="application/json,.json" onchange={pick} hidden /></label>
		</div>
		{#if preview}
			<div class="notice">将用 {preview.incoming} 条任务替换现有的 {preview.current} 条（未完成 + 已完成）。</div>
			<div class="notice">{preview.time_entries == null ? '旧版备份只恢复任务，保留已有日迹。' : '同时替换全部日迹、标签和日迹设置，导入 ' + preview.time_entries + ' 段记录。'}</div>
			<button class="btn pink sm" onclick={confirmImport}>确认替换</button>
		{/if}
	</div>

	<div class="card stack">
		<div class="h2" style="margin:0">账号 · {account.username}</div>
		<div class="label">待同步改动：{unsynced} 条 · {store.online ? '在线' : '离线'}</div>
		<button class="btn ghost sm" onclick={logout}>登出</button>
	</div>
</div>

<style>
	.mode-heading {justify-content:space-between;gap:12px;padding-bottom:14px}
	.mode-heading > div {flex:1 1 220px}
	.mode-heading p {margin:6px 0 0;line-height:1.55;color:color-mix(in srgb,var(--ink) 69%,var(--card))}
	.modes {padding-bottom:4px}
	.modes details {border-top:1px solid var(--line)}
	.modes summary {cursor:pointer;padding:16px 0;font-size:17px;font-weight:500}
	.modes :global(.profile) {border:none;padding:0 0 14px}
	.modes :global(.profile h2) {display:none}
	.modes :global(.profile .spacer) {display:none}
	.appearance { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
</style>
