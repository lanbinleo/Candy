<script lang="ts">
	import TaskNode from '#lib/TaskNode.svelte';
	import TodoCalendar, { type CalendarView } from '#lib/TodoCalendar.svelte';
	import VoiceInput from '#lib/VoiceInput.svelte';
	import type { Task } from '#lib/api.ts';
	import { store } from '#lib/store.svelte.ts';
	import { toggleKids, ui } from '#lib/ui.svelte.ts';

	let text = $state('');
	let showDelayed = $state(false);
	let showToday = $state(true);
	const day = $derived(store.today);
	const views = [
		['list', '清单'], ['week', '周历'], ['fortnight', '双周历'], ['month', '月历']
	] as const;
	let view = $state<'list' | CalendarView>('list');
	let selectedDate = $state('');
	const calendarSelected = $derived(selectedDate || day);
	const dateFormat = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', month: 'long', day: 'numeric' });
	const entryDate = $derived(calendarSelected === day ? '今天' : dateFormat.format(new Date(calendarSelected)));
	const placeholder = $derived(view === 'list' ? '记一件事…' : `添加${entryDate}截止的待办…`);

	function switchView(next: typeof view) {
		if (view === 'list') selectedDate = '';
		view = next;
	}

	const tiers = [1, 2, 3, 4, null];
	const active = $derived(store.roots(false));
	const delayed = $derived(store.roots(true));
	const today = $derived(
		store.live.filter((t) => t.status === 'done' && t.completed_at && store.dayOf(t.completed_at) === day)
	);
	const todayIds = $derived(new Set(today.map((t) => t.id)));
	const todayRoots = $derived(
		today.filter((t) => !t.parent_id || !todayIds.has(t.parent_id))
			.sort((a, b) => Date.parse(b.completed_at!) - Date.parse(a.completed_at!))
	);

	function add() {
		if (store.add(text, null, view !== 'list' ? { due_date: calendarSelected } : {})) text = '';
	}

</script>

<div class="stack page">
	<header class="head">
		<h1 class="h1">待办</h1>
		<span class="label date">{new Date(day + 'T12:00:00Z').toLocaleDateString('zh-CN', { timeZone: 'UTC', month: 'long', day: 'numeric', weekday: 'short' })}</span>
		<span class="spacer"></span>
		{#if view === 'list'}
			<button class="icon-btn fold" data-testid="toggle-kids" onclick={toggleKids} aria-label={ui.hideKids ? '展开所有子项' : '收起所有子项'} title={ui.hideKids ? '展开所有子项' : '收起所有子项'}>
				<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
					{#if ui.hideKids}<path d="M4 6h16" /><path d="M7 12h10" /><path d="M10 18h4" />
					{:else}<path d="M4 6h16" /><path d="M7 12h10" /><path d="m9 16 3 3 3-3" />{/if}
				</svg>
			</button>
		{/if}
		<div class="seg views" role="group" aria-label="待办视图">
			{#each views as [key, label]}
				<button aria-pressed={view === key} onclick={() => switchView(key)}>{label}</button>
			{/each}
		</div>
	</header>

	<div class="quick-entry">
		<input data-testid="quick-add" {placeholder} aria-label={placeholder} bind:value={text} onkeydown={(e) => e.key === 'Enter' && !e.isComposing && add()} />
		<VoiceInput defaultDueDate={view !== 'list' ? calendarSelected : null} />
		<button class="submit" data-testid="quick-submit" disabled={!text.trim()} onclick={add} aria-label="添加">
			<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
		</button>
	</div>

	{#if view === 'list' && (store.dueToday || store.overdue)}
		<div class="due-reminder notice" role="status">
			<span>{#if store.overdue}已过期 {store.overdue} 项{/if}{#if store.overdue && store.dueToday} · {/if}{#if store.dueToday}今天截止 {store.dueToday} 项{/if}</span>
			<button class="reminder-link" onclick={() => switchView('week')}>查看周历</button>
		</div>
	{/if}

	{#if view !== 'list'}
		{#key view}
			<TodoCalendar {view} tasks={store.dueTasks} today={day} bind:selected={() => calendarSelected, date => selectedDate = date} />
		{/key}
	{:else}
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
					<TaskNode id={t.id} completed={todayIds} today={day} />
				{:else}
					<p class="label no-completions">今天还没有完成的任务</p>
				{/each}
			{/if}
		</section>
	{/if}
</div>

{#snippet tierGroups(tasks: Task[])}
	{#each tiers as tier (tier)}
		{@const group = tasks.filter((t) => t.tier === tier)}
		{#if group.length}
			<div data-sort-tier={tier ?? 'none'}>
				{#each group as t (t.id)}
					<TaskNode id={t.id} sortable={group.length > 1} today={day} />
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


<style>
	.head { display: flex; align-items: center; gap: 8px; padding: 2px 2px 0; }
	.head .date { margin-top: 4px; }
	.head .fold { width: 36px; height: 36px; background: transparent; }
	.views button { white-space: nowrap; }
	@media (max-width: 540px) {
		.head { gap: 4px; }
		.head .date { display: none; }
		.views button { padding-inline: 10px; font-size: 13px; }
	}
	@media (max-width: 360px) {
		.views button { padding-inline: 7px; }
	}
	.due-reminder { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 12px; border-radius: var(--r-sm); background: var(--pink-soft); color: var(--pink-ink); font-size: 13px; }
	.reminder-link { flex: none; min-height: 36px; padding-inline: 4px; text-decoration: underline; text-underline-offset: 3px; }
	.empty { text-align: center; padding: 28px 12px; }
	.section-fold { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 44px; padding: 0 2px; text-align: left; }
	.section-fold .h2 { margin: 0; }
	.section-fold svg { margin-left: auto; color: var(--muted); transition: transform .18s; }
	.section-fold svg.down { transform: rotate(90deg); }
	.section-count { color: var(--muted); font-size: 13px; font-variant-numeric: tabular-nums; }
	[data-testid='today-done'] .section-count { padding: 2px 8px; border-radius: 999px; background: var(--pink-soft); color: var(--pink-ink); }
	.no-completions { margin: 4px 2px 8px; }
</style>
