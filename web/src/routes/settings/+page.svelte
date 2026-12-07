<script lang="ts">
	import { goto } from '$app/navigation';
	import { api, errorText } from '#lib/api.ts';
	import { store } from '#lib/store.svelte.ts';
	import { outbox } from '#lib/time/outbox.svelte.ts';
	import Preferences from '#lib/time/Preferences.svelte';
	import Categories from '#lib/time/Categories.svelte';
	import TagManager from '#lib/time/TagManager.svelte';
	import { loadConfig } from '#lib/time/cache.ts';
	import { theme, setTheme, type ThemeMode } from '#lib/theme.svelte.ts';
	const MODES: [ThemeMode, string][] = [['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']];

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
		if (unsynced && !confirm(`还有 ${unsynced} 条改动没同步到服务器，登出会丢掉它们。继续吗？`)) return;
		try {
			await api.logout();
		} catch {}
		store.reset();
		goto('/login');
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
	{#key settingsVersion}
		<Preferences {loadInitialConfig}/>
		<TagManager {loadInitialConfig}/>
		<Categories {loadInitialConfig}/>
	{/key}

	{#if msg}<div class="notice ok">{msg}</div>{/if}
	{#if err}<div class="notice warn">{err}</div>{/if}

	<div class="card stack">
		<div class="h2" style="margin:0">数据</div>
		<div class="label">备份包含任务、日迹、复盘标签和日迹设置。导入前可预览替换范围。</div>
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
		<div class="h2" style="margin:0">账号</div>
		<div class="label">待同步改动：{unsynced} 条 · {store.online ? '在线' : '离线'}</div>
		<button class="btn ghost sm" onclick={logout}>登出</button>
	</div>
</div>

<style>
	.appearance { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
</style>
