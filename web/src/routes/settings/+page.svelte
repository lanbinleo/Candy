<script lang="ts">
	import { goto } from '$app/navigation';
	import { api, errorText } from '#lib/api.ts';
	import { store } from '#lib/store.svelte.ts';

	let msg = $state('');
	let err = $state('');
	let pending = $state<unknown>(null);
	let preview = $state<{ incoming?: number; current?: number } | null>(null);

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
		if (store.pending && !confirm(`还有 ${store.pending} 条改动没同步到服务器，登出会丢掉它们。继续吗？`)) return;
		try {
			await api.logout();
		} catch {}
		store.reset();
		goto('/login');
	}
</script>

<div class="stack page">
	<header><h1 class="h1">设置</h1></header>

	{#if msg}<div class="notice ok">{msg}</div>{/if}
	{#if err}<div class="notice warn">{err}</div>{/if}

	<div class="card stack">
		<div class="h2" style="margin:0">数据</div>
		<div class="label">导出完整备份（含已完成任务和时间戳）。导入会整库替换，先预览再确认。</div>
		<div class="row wrap-row">
			<button class="btn ghost sm" onclick={exportJson}>导出 JSON</button>
			<label class="btn ghost sm">选择备份文件<input type="file" accept="application/json,.json" onchange={pick} hidden /></label>
		</div>
		{#if preview}
			<div class="notice">将用 {preview.incoming} 条任务替换现有的 {preview.current} 条（未完成 + 已完成）。</div>
			<button class="btn pink sm" onclick={confirmImport}>确认替换</button>
		{/if}
	</div>

	<div class="card stack">
		<div class="h2" style="margin:0">账号</div>
		<div class="label">待同步改动：{store.pending} 条 · {store.online ? '在线' : '离线'}</div>
		<button class="btn ghost sm" onclick={logout}>登出</button>
	</div>
</div>
