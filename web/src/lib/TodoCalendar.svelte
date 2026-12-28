<script lang="ts">
	import type { Task } from './api.ts';
	import DueTaskRow from './DueTaskRow.svelte';

	let { tasks, today, selected = $bindable() }: { tasks: Task[]; today: string; selected: string } = $props();
	let monthSelection = $state('');
	const month = $derived(monthSelection || today.slice(0, 7) + '-01');
	const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
	const monthTitle = $derived(new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', year: 'numeric', month: 'long' }).format(new Date(month + 'T12:00:00Z')));
	const counts = $derived.by(() => {
		const result: Record<string, number> = {};
		for (const task of tasks) if (task.due_date) result[task.due_date] = (result[task.due_date] ?? 0) + 1;
		return result;
	});
	const cells = $derived.by(() => {
		const first = new Date(month + 'T00:00:00Z');
		const mondayOffset = (first.getUTCDay() + 6) % 7;
		const start = new Date(first);
		start.setUTCDate(first.getUTCDate() - mondayOffset);
		return Array.from({ length: 42 }, (_, i) => {
			const d = new Date(start);
			d.setUTCDate(start.getUTCDate() + i);
			return d.toISOString().slice(0, 10);
		});
	});
	const selectedTasks = $derived(tasks.filter(task => task.due_date === selected).sort((a,b) => a.title.localeCompare(b.title, 'zh-CN')));
	const dayNumber = (date: string) => String(Number(date.slice(-2)));
	const monthOf = (date: string) => date.slice(0, 7);
	function shiftMonth(amount: number) {
		const d = new Date(month + 'T12:00:00Z');
		d.setUTCMonth(d.getUTCMonth() + amount);
		monthSelection = d.toISOString().slice(0, 7) + '-01';
	}
	function choose(date: string) {
		selected = date;
		if (monthOf(date) !== month.slice(0, 7)) monthSelection = monthOf(date) + '-01';
	}
	const moved = (date:string) => choose(date);
</script>

<section class="calendar card" aria-label="Todo 截止日月历">
	<header class="calendar-head">
		<button class="month-nav" aria-label="上个月" onclick={() => shiftMonth(-1)}>‹</button>
		<h2>{monthTitle}</h2>
		<button class="month-nav" aria-label="下个月" onclick={() => shiftMonth(1)}>›</button>
		<button class="today-btn" onclick={() => choose(today)}>今天</button>
	</header>
	<div class="month-grid" role="group" aria-label={monthTitle}>
		{#each weekdays as weekday}<div class="weekday">{weekday}</div>{/each}
		{#each cells as date (date)}
			<button class="day" class:outside={monthOf(date) !== month.slice(0, 7)} class:selected={date === selected} class:today={date === today}
				data-calendar-day={date} aria-label="{date}，{counts[date] ?? 0} 项截止" aria-pressed={date === selected} onclick={() => choose(date)}>
				<span>{dayNumber(date)}</span>
				{#if counts[date]}<span class="count">{counts[date]}</span>{/if}
			</button>
		{/each}
	</div>
	<div class="day-heading"><h3>{new Intl.DateTimeFormat('zh-CN', {timeZone:'UTC', month:'long', day:'numeric', weekday:'long'}).format(new Date(selected+'T12:00:00Z'))}</h3><span class="label">{selectedTasks.length} 项截止</span></div>
	{#if selectedTasks.length}
		<div class="day-tasks">
			{#each selectedTasks as task (task.id)}<DueTaskRow {task} {today} onMove={moved}/>{/each}
		</div>
	{:else}
		<p class="label empty-day">这天没有待办截止</p>
	{/if}
	<p class="calendar-help label">拖动日期旁的手柄，把任务移到新的截止日。点击任务可打开详情。</p>
</section>

<style>
	.calendar { display: grid; gap: 12px; }
	.calendar-head { display: flex; align-items: center; justify-content: center; gap: 10px; }
	.calendar-head h2 { min-width: 120px; margin: 0; text-align: center; font-size: 18px; font-weight: 600; }
	.month-nav, .today-btn { min-width: 40px; min-height: 40px; border-radius: 999px; color: var(--ink); }
	.month-nav { font-size: 28px; line-height: 1; }
	.month-nav:hover, .today-btn:hover { background: var(--soft); }
	.today-btn { margin-left: auto; padding: 0 12px; border: 1px solid var(--line); font-size: 13px; }
	.month-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 3px; }
	.weekday { display: grid; place-items: center; min-height: 28px; color: var(--muted); font-size: 12px; }
	.day { min-width: 0; min-height: 46px; padding: 5px 2px; border: 1px solid transparent; border-radius: var(--r-sm); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; font-size: 13px; font-variant-numeric: tabular-nums; }
	.day:hover { background: var(--soft); }
	.day.outside { color: var(--muted); opacity: .6; }
	.day.selected { background: var(--pink-soft); border-color: var(--pink-line); color: var(--pink-ink); }
	.day.today > span:first-child { font-weight: 700; text-decoration: underline; text-underline-offset: 3px; }
	.day .count { min-width: 16px; padding: 0 4px; border-radius: 999px; background: var(--pink); color: var(--on-pink); font-size: 10px; line-height: 15px; }
	.day-heading { display: flex; align-items: baseline; gap: 8px; padding-top: 4px; border-top: 1px solid var(--line); }
	.day-heading h3 { margin: 0; font-size: 15px; font-weight: 600; }
	.day-tasks { display: grid; }
	.empty-day { margin: 0; padding: 6px 0 2px; }
	.calendar-help { margin: 0; font-size: 12px; }
	:global([data-calendar-day][data-drop]) { outline: 2px solid var(--pink-ink); outline-offset: -2px; }
	@media (max-width: 420px) { .day { min-height: 42px; } .month-grid { gap: 1px; } .day .count { min-width: 14px; padding-inline: 3px; } }
</style>
