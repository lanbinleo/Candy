<script lang="ts">
	import type { Task } from './api.ts';
	import { store } from './store.svelte.ts';
	import { openTask } from './task-sheet.ts';
	import { toast } from './toast.svelte.ts';
	import { dueDateHandle } from './due-date-drag.ts';

	let { task, today, onMove }: { task: Task; today: string; onMove:(date:string)=>void } = $props();

	function complete() {
		if (task.parent_id === null) toast.show('已放进糖果罐 🍬', store.complete(task.id));
		else store.toggle(task.id);
	}
</script>

<div class="due-task" data-due-task>
	<button class="check" aria-label="完成 {task.title}" onclick={complete}>
		<span></span>
	</button>
	<button class="task-title" onclick={() => openTask(task.id)}>{task.title}</button>
	{#if task.due_time}<time>{task.due_time}</time>{/if}
	{#if task.due_date && (task.due_date < today || store.isOverdue(task))}<span class="overdue">已过期</span>{/if}
	<button class="grip" use:dueDateHandle={{taskId:task.id,onMove}} aria-label="拖动以更改截止日期" title="拖到上方日期以改期">
		<svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><circle cx="5.5" cy="3" r="1.25"/><circle cx="10.5" cy="3" r="1.25"/><circle cx="5.5" cy="8" r="1.25"/><circle cx="10.5" cy="8" r="1.25"/><circle cx="5.5" cy="13" r="1.25"/><circle cx="10.5" cy="13" r="1.25"/></svg>
	</button>
</div>

<style>
	.due-task { display: flex; align-items: center; gap: 8px; min-height: 48px; }
	.due-task:global([data-dragging]) { opacity: .45; }
	.check { width: 32px; height: 40px; flex: none; display: grid; place-items: center; color: var(--muted); }
	.check span { width: var(--task-ring); height: var(--task-ring); border: 2px solid var(--ring); border-radius: 50%; }
	.check:hover span { border-color: var(--pink); }
	.task-title { flex: 1; min-width: 0; min-height: 44px; text-align: left; overflow-wrap: anywhere; }
	.overdue { flex: none; color: var(--danger); font-size: 12px; }
	.grip { flex: none; width: 36px; height: 44px; display: grid; place-items: center; color: var(--muted); opacity: .65; touch-action: none; user-select: none; cursor: grab; }
	.grip:active { cursor: grabbing; }
</style>
