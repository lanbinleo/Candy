<script lang="ts">
	// 已完成：按完成日期倒序分组展示全部已完成任务
	import { goto } from '$app/navigation';
	import { store } from '#lib/store.svelte.ts';

	let tier = $state<number | 'all'>('all');
	let q = $state('');
	let showSearch = $state(false);

	const dayOf = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });

	const tops = $derived(store.live.filter((t) => t.parent_id == null && t.status === 'done' && t.completed_at));

	const filtered = $derived(
		tops.filter((t) => (tier === 'all' || t.tier === tier) && (!q.trim() || t.title.toLowerCase().includes(q.trim().toLowerCase())))
	);

	// 按完成日期分组（同日按完成时间倒序）
	const groups = $derived.by(() => {
		const m = new Map<string, typeof filtered>();
		for (const t of [...filtered].sort((a, b) => (b.completed_at! > a.completed_at! ? 1 : -1))) {
			const d = dayOf(t.completed_at!);
			m.set(d, [...(m.get(d) ?? []), t]);
		}
		return [...m.entries()];
	});

	const subs = (id: string) => store.children(id).length;
	const weekday = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('zh-CN', { weekday: 'short' });
	const time = (iso: string) => new Date(iso).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Shanghai' });
	const today = $derived(new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }));
</script>

<div class="stack page">
	<header class="head">
		<h1 class="h1">已完成</h1>
		<span class="label">{tops.length}</span>
		<span class="spacer"></span>
		<button class="icon-btn" aria-label="搜索" onclick={() => (showSearch = !showSearch)}>
			<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></svg>
		</button>
	</header>

	<div class="filters">
		<button class="chip" class:on={tier === 'all'} onclick={() => (tier = 'all')}>全部 {tops.length}</button>
		{#each [1, 2, 3, 4] as t}
			<button class="chip" class:on={tier === t} onclick={() => (tier = t)}>T{t} {tops.filter((x) => x.tier === t).length}</button>
		{/each}
		<button class="chip" class:on={tier === null} onclick={() => (tier = null as unknown as number)}>未分级</button>
	</div>

	{#if showSearch}
		<input class="search" placeholder="搜索已完成的标题" bind:value={q} />
	{/if}

	{#if !groups.length}
		<div class="card empty"><div class="label">没有匹配的已完成任务</div></div>
	{/if}

	{#each groups as [d, items] (d)}
		<section class="card">
			<div class="head">
				<span class="date">{d.slice(5).replace('-', ' / ')}</span>
				<span class="label">{weekday(d)}{d === today ? ' · 今天' : ''}</span>
				<span class="spacer"></span>
				<span class="pill">{items.length}</span>
			</div>
			{#each items as t (t.id)}
				<button class="item" onclick={() => goto('/task/' + t.id)}>
					<span class="tick">✓</span>
					{#if t.tier}<span class="pill">T{t.tier}</span>{/if}
					<span class="tt">{t.title}</span>
					{#if subs(t.id)}<span class="label subs">{subs(t.id)} 子项</span>{/if}
					<span class="label at">{time(t.completed_at!)}</span>
				</button>
			{/each}
		</section>
	{/each}
</div>

<style>
	.head { display: flex; align-items: center; padding: 2px 2px 0; }
	.filters { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; scrollbar-width: none; }
	.filters::-webkit-scrollbar { display: none; }
	.chip { height: 32px; padding: 0 12px; border-radius: 999px; background: var(--card); border: 1px solid var(--line); font-size: 13px; color: var(--muted); flex: none; }
	.chip.on { background: var(--ink); border-color: var(--ink); color: #fff; }
	.search { height: 42px; border-radius: 999px; border: 1px solid var(--line); background: var(--card); padding: 0 20px; font-size: 16px; outline: none; }
	.search:focus { border-color: var(--pink); }
	.head { display: flex; align-items: baseline; gap: 10px; padding-bottom: 10px; border-bottom: 1px solid var(--line); }
	.date { font-size: 18px; font-weight: 500; font-variant-numeric: tabular-nums; }
	.item { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 42px; padding: 4px 0; text-align: left; border-bottom: 1px solid var(--line); }
	.item:last-child { border-bottom: 0; }
	.tick { width: 22px; height: 22px; border-radius: 50%; background: var(--pink); color: var(--ink); display: grid; place-items: center; font-size: 13px; flex: none; }
	.tt { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.subs, .at { flex: none; }
	.empty { text-align: center; padding: 32px 20px; }
</style>
