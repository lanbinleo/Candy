<script lang="ts">
	import type { Task } from './api.ts';
	import { store } from './store.svelte.ts';
	import { openTask } from './task-sheet.ts';
	import { toast } from './toast.svelte.ts';
	import { dueDateHandle } from './due-date-drag.ts';

	let { task, today, onMove }: { task: Task; today: string; onMove:(date:string)=>void } = $props();
	const dueState = $derived(task.due_date! < today ? 'overdue' : task.due_date === today ? 'today' : 'future');
	function complete() {
		if (task.parent_id === null) toast.show('已放进糖果罐 🍬', store.complete(task.id));
		else store.toggle(task.id);
	}
</script>

<div class="due-task" data-due-task>
	<button class="check" aria-label="完成 {task.title}" onclick={complete}>
		<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
	</button>
	<button class="task-title" onclick={() => openTask(task.id)}>{task.title}</button>
	<span class="badge" class:overdue={dueState === 'overdue'}>{dueState === 'overdue' ? '已过期' : dueState === 'today' ? '今天' : task.due_date}</span>
	<button class="grip" use:dueDateHandle={{taskId:task.id,onMove}} aria-label="拖动以更改截止日期" title="拖到月历上的日期以更改截止日期">
		<svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><circle cx="5.5" cy="3" r="1.25"/><circle cx="10.5" cy="3" r="1.25"/><circle cx="5.5" cy="8" r="1.25"/><circle cx="10.5" cy="8" r="1.25"/><circle cx="5.5" cy="13" r="1.25"/><circle cx="10.5" cy="13" r="1.25"/></svg>
	</button>
</div>

<style>
	.due-task { display: flex; align-items: center; gap: 8px; min-height: 48px; border-top: 1px solid var(--line); }
	.due-task:global([data-dragging]) { opacity: .45; }
	.check { width: 32px; height: 40px; flex: none; display: grid; place-items: center; color: var(--muted); }
	.check:hover { color: var(--pink-ink); }
	.task-title { flex: 1; min-width: 0; min-height: 44px; text-align: left; overflow-wrap: anywhere; }
	.badge { flex: none; color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }
	.badge.overdue { color: var(--danger); }
	.grip { flex: none; width: 36px; height: 44px; display: grid; place-items: center; color: var(--muted); opacity: .65; touch-action: none; user-select: none; cursor: grab; }
	.grip:active { cursor: grabbing; }
	:global([data-calendar-day][data-drop]) { outline: 2px solid var(--pink-ink); outline-offset: -2px; }
</style>
