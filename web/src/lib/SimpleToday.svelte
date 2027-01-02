<script lang="ts">
	import { MediaQuery } from 'svelte/reactivity';
	import { store } from './store.svelte.ts';
	import { enabled } from './account.svelte.ts';
	import type { Task } from './api.ts';
	import { openTask } from './task-sheet.ts';
	import { toast } from './toast.svelte.ts';

	let { chatting=false }: {chatting?:boolean}=$props();
	let open=$state<boolean>();
	const dateLabel = $derived(new Intl.DateTimeFormat('zh-CN', {
		timeZone: 'UTC', month: 'long', day: 'numeric', weekday: 'long'
	}).format(new Date(store.today + 'T00:00Z')));
	const reminder = (task: Task) => enabled('reminders') && task.remind_at?.startsWith(store.today + 'T')
		? task.remind_at.slice(11) : '';
	const deadline = (task: Task) => task.due_date === store.today ? task.due_time || '' : '';
	const order = (task: Task) => store.isOverdue(task) ? '' : reminder(task) || deadline(task) || '24:00';
	// 子项只有在父项仍然有效时才参加今日清单，与晨报保持一致。
	function active(task: Task) {
		let current: Task | undefined = task;
		const seen = new Set<string>();
		while (current && !seen.has(current.id)) {
			if (current.deleted_at || current.status === 'done' || current.status === 'cancelled') return false;
			if (!current.parent_id) return true;
			seen.add(current.id);
			current = store.tasks[current.parent_id];
		}
		return false;
	}
	const items = $derived(store.live.filter(task => active(task) &&
		((task.tier === 1 && !task.parent_id) || task.planned_date === store.today ||
			(task.due_date && task.due_date <= store.today) || reminder(task))
	).sort((a,b) => order(a).localeCompare(order(b)) || a.pos - b.pos));

	const spacious = new MediaQuery('(min-width: 900px) and (min-height: 740px)');
	const expanded=$derived(open ?? (!chatting || spacious.current || items.length===1));

	function complete(task: Task) {
		if (task.parent_id === null) {
			toast.show('已完成', store.complete(task.id));
		} else {
			const { id, status, completed_at } = task;
			store.toggle(id);
			toast.show('已完成', () => store.edit(id, {status, completed_at}));
		}
	}
</script>

<section class="today" class:compact={!expanded} aria-label="今日事项">
	<header>
		<div>
			{#if expanded}<div class="date">{dateLabel}</div>{/if}
			<h1>
				{#if items.length}
					<button class="disclosure" aria-expanded={expanded} onclick={()=>open=!expanded}>
						今天有 {items.length} 件事
						<svg class:expanded aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5 8 5 5 5-5"/></svg>
					</button>
				{:else}今天暂无待办{/if}
			</h1>
		</div>
		<a href="/" class="hit" aria-label="查看全部待办">
			全部清单
			<svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="m8 5 5 5-5 5"/></svg>
		</a>
	</header>
	{#if items.length && expanded}
		<ul>
			{#each items as task (task.id)}
				<li>
					<button class="hit check" aria-label="完成 {task.title}" onclick={() => complete(task)}>
						<span></span>
					</button>
					<button class="detail" onclick={() => openTask(task.id)}>
						<span>{task.title}</span>
						{#if store.isOverdue(task)}
							<small class="late">已过期</small>
						{:else if reminder(task)}
							<small>{reminder(task)} 提醒</small>
						{:else if task.due_date === store.today}
							<small>{deadline(task) || '今天'} 截止</small>
						{/if}
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	.today {
		display: flex;
		flex-direction: column;
		flex: none;
		max-height: min(40dvh,345px);
		border-radius: var(--r-lg);
		border: 1px solid var(--line);
		background: var(--card);
		overflow: hidden;
	}
	header { display: flex; align-items: center; justify-content: space-between; gap: 4px; padding: 18px 16px 9px 20px; }
	.date, small, a { font-size: 14px; color: color-mix(in srgb, var(--ink) 72%, var(--card)); }
	.disclosure {display:flex;align-items:center;gap:8px;min-height:44px;font-weight:inherit;padding:0}
	.disclosure svg {color:var(--muted);transition:transform .2s}
	.disclosure .expanded {transform:rotate(180deg)}
	.compact header {padding-block:6px}
	.compact h1 {font-size:17px}
	.today:not(:has(ul)) header {padding-bottom:16px}
	.today.compact header {padding-bottom:6px}
	h1 { margin: 0; font-size: clamp(20px, 4vw, 24px); font-weight: 600; }
	a { flex: none; gap: 2px; font-size: 15px; }
	ul { flex: auto; overflow-y: auto; margin: 0; padding: 0 20px 10px 8px; list-style: none; overscroll-behavior: contain; }
	li { display: flex; align-items: center; min-height: 51px; }
	li + li { border-top: 1px solid var(--line); }
	.check span { width: 23px; height: 23px; border: 2px solid var(--ring); border-radius: 50%; }
	.check:active span { background: var(--pink); }
	.detail { flex: 1; min-width: 0; min-height: 44px; padding: 8px 0; display: flex; align-items: center; gap: 8px; text-align: left; font-size: 17px; }
	.detail span { flex: 1; overflow-wrap: anywhere; }
	small { font-variant-numeric: tabular-nums; white-space: nowrap; }
	.late { color: var(--danger); }
	@media (min-width:900px) {
		header {padding-inline:26px 20px}
		ul {padding-inline:14px 26px}
		.today {max-height:min(42dvh,360px)}
	}
	@media (max-height: 510px) {
		header { padding-block: 0; }
		.date { display: none; }
		h1 { margin: 0; font-size: 17px; }
		li { min-height: 44px; }
	}
</style>
