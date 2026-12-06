<script lang="ts">
	// 任务详情：父子链条、子任务、时间戳，可改状态 / Tier / 标记
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { store } from '#lib/store.svelte.ts';
	import { toast } from '#lib/toast.svelte.ts';
	import Toast from '#lib/Toast.svelte';

	const id = $derived(page.params.id ?? '');
	const t = $derived(store.tasks[id]);

	// 父级链条（从最顶层往下）
	const chain = $derived.by(() => {
		const out = [];
		let p = t?.parent_id ? store.tasks[t.parent_id] : null;
		while (p) {
			out.unshift(p);
			p = p.parent_id ? store.tasks[p.parent_id] : null;
		}
		return out;
	});

	const kids = $derived(store.children(id));
	let newKid = $state('');
	function addKid() {
		if (store.add(newKid, id)) newKid = '';
	}
	const full = (iso: string | null) => (iso ? new Date(iso).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '—');
	const STATUS: [string, string][] = [['todo', '待办'], ['doing', '进行中'], ['done', '已完成'], ['cancelled', '已取消'], ['delayed', '延期']];

	function setStatus(v: string) {
		if (v === 'done') {
			toast.show('已放进糖果罐 🍬', store.complete(id));
			return;
		}
		store.edit(id, { status: v as never, completed_at: null });
	}
	function del() {
		toast.show('已删除', store.remove(id));
		goto('/');
	}
</script>

<Toast />

<div class="stack page">
	{#if !t}
		<div class="card empty">
			<div class="h2">找不到这个任务</div>
			<div class="label">可能已被删除，或还在同步。</div>
			<button class="btn ghost sm" onclick={() => goto('/')}>回清单</button>
		</div>
	{:else}
		<header>
			<button class="back label" onclick={() => (window.history.length > 1 ? window.history.back() : goto('/'))}>← 返回</button>
			{#if chain.length}
				<div class="chain">
					{#each chain as c, i (c.id)}
						{#if i > 0}<span class="label">›</span>{/if}
						<button class="label link" onclick={() => goto('/task/' + c.id)}>{c.title}</button>
					{/each}
				</div>
			{/if}
			<h1 class="h1">{t.title}</h1>
		</header>

		<div class="card stack">
			<div class="row wrap-row">
				{#each STATUS as [v, label]}
					<button class="chip" class:on={t.status === v} class:done={v === 'done'} onclick={() => setStatus(v)}>{label}</button>
				{/each}
			</div>

			<div class="row wrap-row">
				<span class="label">Tier</span>
				{#each [1, 2, 3, 4] as n}
					<button class="chip" class:on={t.tier === n} onclick={() => store.edit(id, { tier: t.tier === n ? null : n })}>T{n}</button>
				{/each}
				<span class="sep"></span>
				<span class="label">标记</span>
				<button class="chip" class:on={t.flag === 'important'} onclick={() => store.edit(id, { flag: t.flag === 'important' ? null : 'important' })}>重要</button>
				<button class="chip" class:on={t.flag === 'star'} onclick={() => store.edit(id, { flag: t.flag === 'star' ? null : 'star' })}>星标</button>
			</div>

			<div class="times">
				<div><span class="label">创建</span><span>{full(t.created_at)}</span></div>
				<div><span class="label">完成</span><span>{full(t.completed_at)}</span></div>
			</div>
		</div>

		<div class="card">
			<div class="h2">子任务 <span class="label">{kids.length}</span></div>
			<div class="addrow">
				<input bind:value={newKid} placeholder="添加子任务…" onkeydown={(e) => e.key === 'Enter' && !e.isComposing && addKid()} />
				<button class="addbtn" disabled={!newKid.trim()} onclick={addKid} aria-label="添加子任务">
					<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
				</button>
			</div>
			{#if kids.length}
				{#each kids as k (k.id)}
					<button class="kid" onclick={() => goto('/task/' + k.id)}>
						<span class="tick" class:on={k.status === 'done'}>{k.status === 'done' ? '✓' : ''}</span>
						<span class="tt">{k.title}</span>
						<span class="label">{store.children(k.id).length ? `${store.children(k.id).length} 子项` : ''}</span>
					</button>
				{/each}
			{:else}
				<div class="label" style="padding:6px 0">还没有子任务</div>
			{/if}
		</div>

		<div class="row">
			<button class="btn ghost sm" onclick={del}>删除任务</button>
		</div>
	{/if}
</div>

<style>
	.back { margin-bottom: 6px; }
	.link { text-decoration: underline; font-size: 13px; }
	.chain { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 6px; }
	.chip { height: 40px; padding: 0 16px; border-radius: 999px; background: var(--card); border: 1px solid var(--line); font-size: 14px; color: var(--muted); }
	.chip.on { background: var(--ink); border-color: var(--ink); color: #fff; }
	.chip.done.on { background: var(--pink); border-color: var(--pink); color: var(--ink); }
	.sep { width: 1px; height: 24px; background: var(--line); margin: 0 4px; }
	.times { display: flex; flex-direction: column; gap: 6px; font-size: 14px; font-variant-numeric: tabular-nums; }
	.times div { display: flex; gap: 12px; }
	.times .label { width: 40px; flex: none; }
	.addrow { display: flex; gap: 8px; margin-bottom: 6px; }
	.addrow input { flex: 1; min-width: 0; height: 42px; border-radius: 10px; border: 1px solid var(--line); background: var(--soft); padding: 0 12px; font-size: 15px; outline: none; }
	.addrow input:focus { border-color: var(--pink); background: #fff; }
	.addbtn { width: 42px; height: 42px; border-radius: 50%; background: var(--pink); color: var(--ink); display: grid; place-items: center; flex: none; }
	.addbtn:disabled { opacity: .4; }
	.kid { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 46px; text-align: left; border-bottom: 1px solid var(--line); }
	.kid:last-child { border-bottom: 0; }
	.tick { width: 22px; height: 22px; border-radius: 50%; border: 2px solid #c9cdd2; display: grid; place-items: center; font-size: 12px; flex: none; }
	.tick.on { background: var(--pink); border-color: var(--pink); color: var(--ink); }
	.tt { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.empty { display: flex; flex-direction: column; gap: 12px; align-items: flex-start; }
</style>
