<script lang="ts">
	import {enabled} from '#lib/account.svelte.ts';
	import { openTask } from '#lib/task-sheet.ts';
	import { goto } from '$app/navigation';
	import Jar from '#lib/Jar.svelte';
	import Heatmap from '#lib/Heatmap.svelte';
	import { store } from '#lib/store.svelte.ts';
	import { statsFrom } from '#lib/stats.ts';
	import { page } from '$app/state';
	import DoneList from '#lib/DoneList.svelte';

	// 直接由本地任务表计算：秒开、离线可用、勾完立刻更新（不依赖网络）
	const s = $derived(statsFrom(Object.values(store.tasks), store.today, store.dayOf));

	const COLORS: Record<string, string> = { '1': '#ffb3d9', '2': '#ffcfa0', '3': '#b6e8ae', '4': '#b3d9ff', other: '#d6c2f7' };

	let showSubs = $state(false);
	const timeline = $derived(s.timeline.filter((t) => showSubs || !t.parent_id));

	const fmt = (iso: string) => new Date(iso).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: store.timeZone });
	const tab = $derived(page.url.searchParams.get('tab') === 'done' ? 'done' : 'overview');
</script>

<div class="stack page">
	<header class="head">
		<h1 class="h1">{enabled('jar')?'糖果罐':'完成统计'}</h1>
		<span class="spacer"></span>
		<div class="seg" role="group" aria-label="糖果罐页面">
			<button aria-pressed={tab==='overview'} onclick={()=>goto('/jar')}>概览</button>
			<button aria-pressed={tab==='done'} onclick={()=>goto('/jar?tab=done')}>已完成</button>
		</div>
	</header>

	{#if tab==='overview'}
	{#if enabled('stats')}
	<div class="card stats">
		<div class="cell"><b>{s.today_done}</b><span>今天</span></div>
		<div class="cell"><b>{s.week_done}</b><span>本周</span></div>
		<div class="cell"><b>{s.streak}</b><span>连续</span></div>
		<div class="cell"><b>{s.total}</b><span>累计</span></div>
	</div>

	{/if}
	{#if enabled('jar')}
	<div class="card jarcard">
		<Jar candies={s.candies} onclick={(id) => openTask(id)} />
		<div class="legend row wrap-row">
			{#each ['1', '2', '3', '4'] as k}
				<span class="label"><i style="background:{COLORS[k]}"></i>T{k} · {s.by_tier[k]}</span>
			{/each}
			{#if s.by_tier.other}<span class="label"><i style="background:{COLORS.other}"></i>未分级 · {s.by_tier.other}</span>{/if}
		</div>
	</div>

	{/if}
	{#if enabled('stats')}
	<div class="card">
		<div class="h2">每日完成</div>
		<Heatmap heat={s.heat} today={s.today} />
	</div>

	<div class="card">
		<div class="row" style="margin-bottom:8px">
			<div class="h2" style="margin:0">完成时间线</div>
			<span class="spacer"></span>
			<button class="pill-btn" data-testid="toggle-subs" onclick={() => (showSubs = !showSubs)}>{showSubs ? '只看主任务' : '显示子项'}</button>
			<button class="label link" onclick={() => goto('/jar?tab=done')}>全部 ›</button>
		</div>
		{#if timeline.length}
			{#each timeline.slice(0, 30) as t (t.id)}
				<button class="line" class:sub={t.parent_id} onclick={() => openTask(t.id)}>
					<span class="time label">{fmt(t.completed_at)}</span>
					{#if !t.parent_id && t.tier}<span class="pill">T{t.tier}</span>{/if}
					<span class="tt">{t.title}</span>
				</button>
			{/each}
		{:else}
			<div class="label">还没有完成的任务，去清单里勾第一颗糖吧</div>
		{/if}
	</div>
	{/if}
	{:else}
		<DoneList/>
	{/if}
</div>

<style>
	.head { display: flex; align-items: center; padding: 2px 2px 0; }
	.stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); padding: 10px 4px; }
	.cell { display: flex; flex-direction: column; align-items: center; gap: 1px; border-right: 1px solid var(--line); }
	.cell:last-child { border-right: 0; }
	.cell b { font-size: 22px; font-weight: 500; font-variant-numeric: tabular-nums; line-height: 1.2; }
	.cell span { font-size: 11px; color: var(--muted); }
	@media (max-width: 899px) {
		.jarcard { padding: 8px; gap: 8px; }
		.jarcard :global(.jarwrap) { max-width: 210px; }
	}
	.jarcard { display: flex; flex-direction: column; align-items: center; gap: 12px; background: var(--pink-soft); border-color: var(--pink-line); }
	.legend { justify-content: center; }
	.legend i { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; }
	.pill-btn { font-size: 13px; color: var(--pink-ink); background: var(--pink-soft); border-radius: 999px; padding: 6px 12px; }
	.line { display: flex; align-items: baseline; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--line); width: 100%; text-align: left; }
	.line:last-child { border-bottom: 0; }
	.line.sub { padding-left: 20px; }
	.line.sub .tt { color: var(--muted); font-size: 14px; }
	.time { width: 88px; flex: none; font-variant-numeric: tabular-nums; }
	.tt { min-width: 0; overflow-wrap: anywhere; }
	.link { text-decoration: underline; }
	@media (min-width: 900px) {
		.jarcard { flex-direction: row; align-items: center; justify-content: center; gap: 32px; padding: 24px 32px; }
		.legend { flex-direction: column; justify-content: flex-start; gap: 10px; }
		.stats { padding: 14px 8px; }
		.cell b { font-size: 26px; }
	}
</style>
