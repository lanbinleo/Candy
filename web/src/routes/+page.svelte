<script lang="ts">
	import { onMount } from 'svelte';
	import TaskNode from '#lib/TaskNode.svelte';
	import Toast from '#lib/Toast.svelte';
	import type { Task } from '#lib/api.ts';
	import { dayOf } from '#lib/stats.ts';
	import { store } from '#lib/store.svelte.ts';
	import { toggleKids, ui } from '#lib/ui.svelte.ts';

	let text = $state('');
	let showDelayed = $state(false);
	let showToday = $state(true);
	let day = $state(dayOf(new Date().toISOString()));

	onMount(() => {
		const updateDay = () => (day = dayOf(new Date().toISOString()));
		const timer = setInterval(updateDay, 30_000);
		document.addEventListener('visibilitychange', updateDay);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', updateDay);
		};
	});

	const tiers = [1, 2, 3, 4, null];
	const active = $derived(store.roots(false));
	const delayed = $derived(store.roots(true));

	const today = $derived(
		store.live.filter((t) => t.status === 'done' && t.completed_at && dayOf(t.completed_at) === day)
	);
	const todayIds = $derived(new Set(today.map((t) => t.id)));
	const todayRoots = $derived(
		today.filter((t) => !t.parent_id || !todayIds.has(t.parent_id))
			.sort((a, b) => Date.parse(b.completed_at!) - Date.parse(a.completed_at!))
	);

	function add() {
		if (store.add(text)) text = '';
	}

</script>

<div class="stack page">
	<header class="head">
		<h1 class="h1">待办</h1>
		<span class="label date">{new Date().toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric', weekday: 'short' })}</span>
		<span class="spacer"></span>
		<button class="icon-btn fold" data-testid="toggle-kids" onclick={toggleKids} aria-label={ui.hideKids ? '展开所有子项' : '收起所有子项'} title={ui.hideKids ? '展开所有子项' : '收起所有子项'}>
			<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
				{#if ui.hideKids}
					<path d="M4 6h16" /><path d="M7 12h10" /><path d="M10 18h4" />
				{:else}
					<path d="M4 6h16" /><path d="M7 12h10" /><path d="m9 16 3 3 3-3" />
				{/if}
			</svg>
		</button>
	</header>

	<div class="quick">
		<input data-testid="quick-add" placeholder="记一件事…" bind:value={text} onkeydown={(e) => e.key === 'Enter' && !e.isComposing && add()} />
		<button class="add-btn" data-testid="quick-submit" disabled={!text.trim()} onclick={add} aria-label="添加">
			<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
		</button>
	</div>

	{#if !active.length && !delayed.length && !today.length}
		<div class="card empty">
			<div class="big">🍬</div>
			<div class="label">没有待办，去罐子里看看战绩吧</div>
		</div>
	{/if}

	{#if active.length}
		<section class="card" data-testid="todo-card">
			{@render tierGroups(active)}
		</section>
	{/if}

	{#if delayed.length}
		<section class="card">
			{@render fold('Delayed', delayed.length, showDelayed, () => (showDelayed = !showDelayed))}
			{#if showDelayed}
				{@render tierGroups(delayed)}
			{/if}
		</section>
	{/if}

	<section class="card" data-testid="today-done">
		{@render fold('今日完成', today.length, showToday, () => (showToday = !showToday))}
		{#if showToday}
			{#each todayRoots as t (t.id)}
				<TaskNode id={t.id} completed={todayIds} />
			{:else}
				<p class="label no-completions">今天还没有完成的任务</p>
			{/each}
		{/if}
	</section>
</div>

{#snippet tierGroups(tasks: Task[])}
	{#each tiers as tier (tier)}
		{@const group = tasks.filter((t) => t.tier === tier)}
		{#if group.length}
			<div data-sort-tier={tier ?? 'none'}>
				{#each group as t (t.id)}
					<TaskNode id={t.id} sortable={group.length > 1} />
				{/each}
			</div>
		{/if}
	{/each}
{/snippet}

{#snippet fold(label: string, count: number, open: boolean, toggle: () => void)}
	<button class="section-fold" aria-expanded={open} onclick={toggle}>
		<span class="h2">{label}</span>
		<span class="section-count">{count}</span>
		<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class:down={open} aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
	</button>
{/snippet}

<Toast />

<style>
	.head { display: flex; align-items: center; gap: 8px; padding: 2px 2px 0; }
	.head .date { margin-top: 4px; }
	.head .fold { width: 36px; height: 36px; background: transparent; }
	.quick { display: flex; gap: 8px; }
	.quick input { flex: 1; min-width: 0; height: 46px; border-radius: 999px; border: 1px solid var(--line); background: var(--card); padding: 0 16px; font-size: 16px; outline: none; }
	.quick input:focus { border-color: var(--pink); }
	.add-btn { width: 46px; height: 46px; border-radius: 50%; background: var(--pink); color: var(--ink); display: grid; place-items: center; flex: none; }
	.add-btn:disabled { opacity: .45; }
	.empty { text-align: center; padding: 28px 12px; }
	.section-fold { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 44px; padding: 0 2px; text-align: left; }
	.section-fold .h2 { margin: 0; }
	.section-fold svg { margin-left: auto; color: var(--muted); transition: transform .18s; }
	.section-fold svg.down { transform: rotate(90deg); }
	.section-count { color: var(--muted); font-size: 13px; font-variant-numeric: tabular-nums; }
	[data-testid='today-done'] .section-count { padding: 2px 8px; border-radius: 999px; background: var(--pink-soft); color: #9e3f71; }
	.no-completions { margin: 4px 2px 8px; }
</style>
