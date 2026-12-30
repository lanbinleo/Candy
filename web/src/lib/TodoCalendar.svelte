<script module lang="ts">
	export type CalendarView = 'week' | 'fortnight' | 'month';
</script>

<script lang="ts">
	import type { Task } from './api.ts';
	import { addDays, weekStart } from './stats.ts';
	import DueTaskRow from './DueTaskRow.svelte';

	let { view, tasks, today, selected = $bindable() }: {
		view: CalendarView; tasks: Task[]; today: string; selected: string;
	} = $props();

	const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
	const dayFormat = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', month: 'long', day: 'numeric' });
	const monthFormat = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', year: 'numeric', month: 'long' });
	const weekdayFormat = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', weekday: 'short' });
	const month = $derived(selected.slice(0, 7));
	const monthView = $derived(view === 'month');
	const period = $derived(monthView ? '个月' : view === 'week' ? '周' : '两周');

	function monthStart(offset: number) {
		const date = new Date(month + '-01');
		date.setUTCMonth(date.getUTCMonth() + offset);
		return date.toISOString().slice(0, 10);
	}

	// 选中双周历第二行时，保持两周的位置不变。
	let secondWeek = $state(false);
	const start = $derived(monthView ? weekStart(month + '-01') : weekStart(addDays(selected, secondWeek ? -7 : 0)));
	const end = $derived(monthView ? addDays(weekStart(addDays(monthStart(1), -1)), 6) : addDays(start, view === 'week' ? 6 : 13));
	const cells = $derived.by(() => {
		const dates: string[] = [];
		for (let date = start; date <= end; date = addDays(date, 1)) dates.push(date);
		return dates;
	});
	const title = $derived(monthView ? monthFormat.format(new Date(selected))
		: dayFormat.format(new Date(start)) + ' – ' + dayFormat.format(new Date(end)));
	const counts = $derived.by(() => {
		const result: Record<string, number> = {};
		for (const task of tasks) if (task.due_date) result[task.due_date] = (result[task.due_date] ?? 0) + 1;
		return result;
	});
	const selectedTasks = $derived(tasks.filter(task => task.due_date === selected).sort((a, b) => a.title.localeCompare(b.title, 'zh-CN')));

	function shift(direction: number) {
		if (monthView) {
			const lastDay = addDays(monthStart(direction + 1), -1);
			const sameDay = monthStart(direction).slice(0, 8) + selected.slice(-2);
			selected = sameDay > lastDay ? lastDay : sameDay;
		} else {
			selected = addDays(selected, direction * (view === 'week' ? 7 : 14));
		}
	}
	function choose(date: string) {
		secondWeek = view === 'fortnight' && date >= cells[7];
		selected = date;
	}
</script>

<section class="calendar card" aria-label="待办截止日">
	<header class="calendar-head">
		<button class="nav" aria-label="上{period}" onclick={() => shift(-1)}>
			<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg>
		</button>
		<h2 aria-live="polite">{title}</h2>
		<button class="nav" aria-label="下{period}" onclick={() => shift(1)}>
			<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>
		</button>
		<button class="today-btn" onclick={() => { secondWeek = false; selected = today; }}>今天</button>
	</header>
	<div class="days" class:compact={monthView} role="group" aria-label={title}>
		{#each weekdays as weekday}<div class="weekday">{weekday}</div>{/each}
		{#each cells as date (date)}
			{@const count = counts[date] ?? 0}
			<button class="day" class:outside={monthView && !date.startsWith(month)} class:today={date === today}
				data-calendar-day={date} aria-label="{date}，{count} 项截止" title="{date}，{count} 项截止"
				aria-current={date === today ? 'date' : undefined} aria-pressed={date === selected} onclick={() => choose(date)}>
				<span>{Number(date.slice(-2))}</span>
				<div class="load" aria-hidden="true">
					{#each Array(Math.min(count, 5)) as _}<i></i>{/each}
				</div>
			</button>
		{/each}
	</div>
</section>

<section class="card agenda" aria-label="当日待办">
	<header aria-live="polite">
		<h2>{#if selected.slice(0, 4) !== today.slice(0, 4)}{selected.slice(0, 4)}年{/if}{dayFormat.format(new Date(selected))}</h2>
		<span>{weekdayFormat.format(new Date(selected))}</span>
		{#if selectedTasks.length}<span class="total">{selectedTasks.length} 项截止</span>{/if}
	</header>
	{#each selectedTasks as task (task.id)}
		<DueTaskRow {task} {today} onMove={choose} />
	{:else}
		<p class="label">这天没有待办截止</p>
	{/each}
</section>

<style>
	header { display: flex; align-items: center; gap: 8px; }
	h2 { margin: 0; font-size: 17px; font-weight: 600; color: var(--ink); }
	.calendar-head { margin: -4px 0 12px; }
	.nav, .today-btn { display: grid; place-items: center; height: 40px; border-radius: 999px; }
	.nav { width: 40px; }
	.nav svg { width: 19px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
	.nav:hover { background: var(--soft); }
	.today-btn { margin-left: auto; padding-inline: 16px; background: var(--soft); font-size: 14px; }
	.today-btn:hover { background: var(--line); }
	.days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px; }
	.weekday { text-align: center; padding-bottom: 4px; color: var(--muted); font-size: 13px; }
	.day { display: grid; justify-items: center; align-content: center; gap: 8px; min-height: 76px; padding: 0;
		border: 1px solid transparent; border-radius: var(--r-md); background: var(--soft); font-size: 19px; font-weight: 500; font-variant-numeric: tabular-nums; }
	.compact .day { min-height: 46px; gap: 4px; font-size: 15px; background: transparent; border-radius: var(--r-sm); }
	.day.outside { color: var(--faint); }
	.day.today { color: var(--pink-ink); font-weight: 700; }
	.day:hover { border-color: var(--pink-line); }
	.day[aria-pressed=true] { background: var(--pink-soft); border-color: var(--pink); color: var(--pink-ink); font-weight: 700; }
	.load { display: flex; justify-content: center; gap: 2px; height: 4px; width: min(80%, 58px); }
	.load i { flex: 0 1 10px; border-radius: 4px; background: var(--pink-ink); }
	.day:global([data-drop]) { outline: 2px solid var(--pink-ink); outline-offset: -2px; }
	.agenda header { color: var(--muted); font-size: 14px; margin: 0 4px 8px; }
	.total { margin-left: auto; }
	.agenda p { margin: 12px 4px 0; }
	@media (max-width: 540px) {
		.calendar-head { gap: 2px; margin-bottom: 8px; }
		h2 { font-size: 15px; }
		.nav { width: 34px; }
		.today-btn { height: 36px; padding-inline: 12px; font-size: 13px; }
		.days { gap: 4px; }
		.day { min-height: 60px; font-size: 16px; border-radius: var(--r-sm); }
		.compact .day { min-height: 42px; font-size: 14px; }
		.load { height: 3px; }
		.load i { flex-basis: 6px; }
		.agenda header { font-size: 13px; }
	}
</style>
