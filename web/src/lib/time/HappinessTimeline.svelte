<script lang="ts">
	import { tick } from 'svelte';
	import { clock, duration, type Category, type DailyHappiness, type Prefs, type ScoreBlock } from './client.ts';

	let { daily, blocks, categories, prefs, mean, day, open }: {
		daily: DailyHappiness[]; blocks: ScoreBlock[]; categories: Category[]; prefs: Prefs; mean: number | null;
		day: (date: string) => void; open: (id: string) => void;
	} = $props();

	const week = $derived(daily.length > 1);
	const begin = $derived(60 * Math.floor(blocks.reduce((first, b) => Math.min(first, b.start_min), prefs.sleep_end) / 60));
	const bed = $derived(prefs.sleep_start <= prefs.sleep_end ? 1440 : prefs.sleep_start);
	const end = $derived(60 * Math.ceil(blocks.reduce((last, b) => Math.max(last, b.start_min + b.duration_min), bed) / 60));
	const span = $derived(end - begin);
	const perDay = $derived.by(() => {
		const days = new Map<string, ScoreBlock[]>();
		for (const block of blocks) {
			const rows = days.get(block.date);
			if (rows) rows.push(block);
			else days.set(block.date, [block]);
		}
		return days;
	});

	const hours = $derived.by(() => {
		const bins = Array.from({ length: 24 }, (_, hour) => ({ start: hour * 60, minutes: 0, weighted: 0, days: new Set<string>() }));
		for (const block of blocks) {
			if (block.happiness === null) continue;
			const finish = block.start_min + block.duration_min;
			for (let hour = Math.floor(block.start_min / 60); hour < Math.ceil(finish / 60); hour++) {
				const bin = bins[hour];
				const overlap = Math.min((hour + 1) * 60, finish) - Math.max(hour * 60, block.start_min);
				bin.minutes += overlap;
				bin.weighted += overlap * block.happiness;
				bin.days.add(block.date);
			}
		}
		return bins.filter(bin => bin.minutes);
	});
	const maxHour = $derived(Math.max(1, ...hours.map(hour => hour.minutes)));
	let width = $state(340);
	const unit = $derived(span / Math.max(1, width));
	const ticks = $derived.by(() => {
		const step = width < 360 ? 240 : 180;
		const values = [begin];
		for (let time = begin + step; time < end; time += step) {
			if ((end - time) / unit >= 52) values.push(time);
		}
		return [...values, end];
	});

	const score = (value: number) => value.toFixed(1);
	const categoryNames = $derived(new Map(categories.map(category => [category.id, category.name])));
	const blockTime = (block: ScoreBlock) =>
		clock(block.start_min) + ' – ' + clock(block.start_min + block.duration_min) + ' · ' + duration(block.duration_min);
	const shade = (value: number) => 'color-mix(in srgb, var(--pink-ink) ' + (24 + 76 * (value - 1) / 9) + '%, var(--soft))';

	type Detail = { key: string; x: number; title: string; supporting: string; score: string; id?: string; category?: string };
	type Mark = Detail & { minutes: number; value: number | null; opacity: number; stolen: boolean };
	const timeline: Mark[] = $derived(week ? hours.map(hour => {
		const average = hour.weighted / hour.minutes;
		return {
			key: 'hour-' + hour.start, x: hour.start, minutes: 60, value: average,
			title: clock(hour.start) + ' – ' + clock(hour.start + 60),
			supporting: duration(hour.minutes) + ' · ' + hour.days.size + ' 天有评分',
			score: score(average) + ' 分', opacity: .38 + .62 * hour.minutes / maxHour,
			stolen: false
		};
	}) : blocks.map(block => ({
		key: block.id, id: block.id, x: block.start_min, minutes: block.duration_min, value: block.happiness,
		title: block.title, supporting: blockTime(block), category: categoryNames.get(block.category_id),
		score: block.happiness === null ? '未评分' : block.happiness + ' 分', opacity: 1, stolen: block.stolen
	})));
	const markDetail = (mark: Mark): Detail => ({ ...mark, x: mark.x + mark.minutes / 2 });
	const label = (mark: Mark) => [mark.title,mark.supporting,mark.score].join(' · ');

	let hovered = $state.raw<Detail | null>(null);
	let focused = $state.raw<Detail | null>(null);
	let pinned = $state.raw<Detail | null>(null);
	let previewHasFocus = $state(false);
	const active = $derived(pinned ?? hovered ?? focused);
	let plot = $state<HTMLDivElement>();
	let preview = $state<HTMLButtonElement>();
	let marks: SVGGElement[] = [];
	let focusIndex = $state(0);
	let skipNextFocus = false;
	let below = $state(false);
	let heatPreview = $state.raw<{ date: string; detail: Detail; below: boolean } | null>(null);

	function updatePlacement(touch = false) {
		below = touch || (plot?.getBoundingClientRect().top ?? 0) < 150;
	}

	function hover(event: PointerEvent, mark: Mark) {
		if (event.pointerType !== 'mouse') return;
		updatePlacement();
		hovered = markDetail(mark);
	}

	function hoverHeat(event: PointerEvent, date: string) {
		if (event.pointerType !== 'mouse') return;
		const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
		const minute = begin + (event.clientX - rect.left) / rect.width * span;
		const block = perDay.get(date)?.find(b => minute >= b.start_min && minute < b.start_min + b.duration_min);
		// The heat row stays the navigation target. Its preview follows the time under the pointer.
		heatPreview = block ? { date, below: rect.top < 110, detail: {
			key: block.id, x: block.start_min + block.duration_min / 2, title: block.title,
			supporting: blockTime(block), category: categoryNames.get(block.category_id),
			score: block.happiness === null ? '未评分' : block.happiness + ' 分'
		} } : null;
	}

	function focus(event: FocusEvent, index: number, mark: Mark) {
		focusIndex = index;
		if (skipNextFocus || !(event.currentTarget as Element).matches(':focus-visible')) return;
		updatePlacement();
		focused = markDetail(mark);
	}

	function dismiss(restoreFocus = false) {
		if (restoreFocus && previewHasFocus) {
			skipNextFocus = true;
			marks[focusIndex]?.focus({ preventScroll: true });
			skipNextFocus = false;
		}
		pinned = hovered = focused = heatPreview = null;
	}

	function dismissOnPointerDown(event: PointerEvent) {
		if (!active || !(event.target instanceof Element)) return;
		if (preview?.contains(event.target) || plot?.contains(event.target.closest('g[role="button"]'))) return;
		dismiss();
	}

	function activate(event: MouseEvent, mark: Mark) {
		const pointer = event instanceof PointerEvent ? event.pointerType : (event.detail > 0 ? 'mouse' : '');
		updatePlacement(pointer === 'touch' || pointer === 'pen');
		// Touch first reveals the name and time. A second tap or the preview opens the entry.
		if (pointer === 'mouse' && !mark.id) return;
		if (mark.id && (pointer === 'mouse' || pinned?.key === mark.key)) {
			open(mark.id);
			dismiss();
		} else {
			pinned = pinned?.key === mark.key ? null : markDetail(mark);
		}
	}

	async function barKey(event: KeyboardEvent, mark: Mark, index: number) {
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			updatePlacement();
			pinned = markDetail(mark);
			if (mark.id) {
				await tick();
				preview?.focus({ preventScroll: true });
			}
		}
		if (!['ArrowRight','ArrowLeft','Home','End'].includes(event.key)) return;
		event.preventDefault();
		const offset = event.key === 'ArrowRight' ? 1 : -1;
		const next = event.key === 'Home' ? 0 : event.key === 'End' ? timeline.length - 1 : (index + offset + timeline.length) % timeline.length;
		pinned = hovered = null;
		marks[next]?.focus();
	}

	function escape(event: KeyboardEvent) {
		if (event.key !== 'Escape' || (!active && !heatPreview)) return;
		dismiss(true);
	}
</script>

<svelte:window onpointerdown={dismissOnPointerDown} onkeydown={escape} />
<h3 id="happiness-heading" tabindex="-1">{week ? '平均的一天' : '快乐轮廓'}</h3>
{#if blocks.length || week}
	<div class="timeline-charts" class:week>
		<div class="chart">
			<div class="scale" aria-hidden="true"><span>10</span><span>5</span><span>0</span></div>
			<div class="plot" bind:this={plot} bind:clientWidth={width} onpointerleave={() => hovered = null} role="presentation">
				<svg class="profile" viewBox={'0 0 ' + span + ' 100'} preserveAspectRatio="none" role="group"
					aria-label={week ? '每小时的时长加权均分' : '当日快乐轮廓'}>
					<defs>
						<pattern id="stolen-bars" patternUnits="userSpaceOnUse" width={6 * unit} height="6">
							<path d={'M0 6 L' + 6 * unit + ' 0'} stroke="var(--stripe)" vector-effect="non-scaling-stroke"/>
						</pattern>
					</defs>
					<line class="gridline" x1="0" x2={span} y1="50" y2="50"/>
					{#each timeline as mark, index (mark.key)}
						{@const x = mark.x - begin}
						{@const hitWidth = Math.max(2 * unit, mark.minutes)}
						{@const height = (mark.value ?? 0) * 10}
						<g role="button" tabindex={index === Math.min(focusIndex, timeline.length - 1) ? 0 : -1}
							bind:this={marks[index]} aria-label={label(mark)} class:active={active?.key === mark.key}
							onpointerenter={event => hover(event,mark)} onpointerleave={() => { if (hovered?.key === mark.key) hovered = null; }}
							onclick={event => activate(event,mark)}
							onfocus={event => focus(event, index, mark)} onblur={() => focused = null}
							onkeydown={event => barKey(event,mark,index)}>
							{#if mark.value === null}
								<line class="unrated-line" x1={x} x2={x + mark.minutes} y1="99" y2="99"/>
							{:else}
								<rect class="score-fill" {x} y={100 - height} width={mark.minutes} {height}
									fill={week ? 'var(--pink-ink)' : shade(mark.value)} opacity={mark.opacity}/>
								{#if mark.minutes < unit}
									<line class="short-score" x1={x + mark.minutes / 2} x2={x + mark.minutes / 2}
										y1={100 - height} y2="100" stroke={shade(mark.value)}/>
								{/if}
								{#if mark.stolen}
									<rect {x} y={100 - height} width={mark.minutes} {height} fill="url(#stolen-bars)"/>
								{/if}
							{/if}
							<rect class="hit" x={Math.min(x, span - hitWidth)} y="0" width={hitWidth} height="100"/>
						</g>
					{/each}
					{#if !week && mean !== null}
						<line class="mean-line" x1="0" x2={span} y1={100 - mean * 10} y2={100 - mean * 10}/>
					{/if}
				</svg>
				{#if !week && mean !== null}
					<small class="mean" style:top={100 - mean * 10 + '%'} aria-label={'加权均分 ' + score(mean)}>{score(mean)}</small>
				{/if}
				{#if active}
					{@const x = (active.x - begin) / span * 100 + '%'}
					{#if pinned?.id}
						<button class="preview interactive" class:below id="score-detail" style:--anchor={x}
							bind:this={preview} onfocus={() => previewHasFocus = true} onblur={() => {
								previewHasFocus = false;
								pinned = null;
							}} onclick={() => { if (active.id) open(active.id); dismiss(); }}>
							<strong>{active.title}</strong>
							{#if active.category}<span class="preview-category">{active.category}</span>{/if}
							<span>{active.supporting} · {active.score}</span>
							<span class="action">打开复盘 ›</span>
						</button>
					{:else}
						<div class="preview" class:below role="tooltip" style:--anchor={x}>
							<strong>{active.title}</strong>
							{#if active.category}<span class="preview-category">{active.category}</span>{/if}
							<span>{active.supporting} · {active.score}</span>
							{#if active.id && hovered}<span class="action">点击打开复盘</span>{/if}
						</div>
					{/if}
				{/if}
			</div>
			<div class="ticks" aria-hidden="true">
				{#each ticks as time, index}
					<span style:left={100 * (time - begin) / span + '%'} class:first={index === 0} class:last={time === end}>{clock(time)}</span>
				{/each}
			</div>
		</div>
		{#if week}
			<div class="heat" aria-label="近七天每日评分">
				{#each daily as item (item.date)}
					{@const value = item.rated_min ? score(item.score_min / item.rated_min) : '—'}
					<button aria-label={item.date + ' 当日小结 · ' + (item.rated_min ? value + ' 分' : item.entries ? '未评分' : '无记录')}
						onclick={() => day(item.date)}>
						<span class="day"><time datetime={item.date}>{item.date.slice(5)}</time><strong>{value}</strong></span>
						<span class="track" onpointermove={event => hoverHeat(event,item.date)} onpointerleave={() => heatPreview = null} role="presentation">
							{#each perDay.get(item.date) ?? [] as block (block.id)}
								<span class="heat-block" class:unrated={block.happiness === null} aria-hidden="true"
									style:left={(block.start_min - begin) / span * 100 + '%'}
									style:width={block.duration_min / span * 100 + '%'}
									style:background-color={block.happiness === null ? undefined : shade(block.happiness)}></span>
							{/each}
							{#if heatPreview?.date === item.date}
								<span class="preview" class:below={heatPreview.below} role="tooltip" style:--anchor={(heatPreview.detail.x - begin) / span * 100 + '%'}>
									<strong>{heatPreview.detail.title}</strong>
									{#if heatPreview.detail.category}<span class="preview-category">{heatPreview.detail.category}</span>{/if}
									<span>{heatPreview.detail.supporting} · {heatPreview.detail.score}</span>
								</span>
							{/if}
						</span>
					</button>
				{/each}
			</div>
		{:else}
			<div class="legend">
				{#if blocks.some(block => block.happiness !== null)}<span><i class="gradient"></i>快乐分 1–10</span>{/if}
				{#if blocks.some(block => block.happiness === null)}<span><i class="dashed"></i>未评分</span>{/if}
				{#if blocks.some(block => block.stolen && block.happiness !== null)}<span><i class="striped"></i>被偷走</span>{/if}
			</div>
		{/if}
	</div>
{:else}
	<p class="empty">当天暂无可显示的时间块。</p>
{/if}

<style>
	h3 { scroll-margin-top:16px; font-size:16px; font-weight:500; margin:20px 0 8px; }
	.timeline-charts { --scale-width:2.3rem; }
	.timeline-charts.week { --scale-width:3rem; }
	.chart { display:grid; grid-template-columns:var(--scale-width) minmax(0,1fr); }
	.scale { display:flex; flex-direction:column; justify-content:space-between; padding-right:10px; text-align:right; }
	.scale, .ticks, .legend, .empty { color:var(--muted); font-size:12px; }
	.plot { position:relative; min-width:0; }
	.profile { display:block; width:100%; height:clamp(112px, 17vw, 168px); background:var(--soft); border-radius:6px; }
	.gridline, .mean-line, .unrated-line { pointer-events:none; vector-effect:non-scaling-stroke; }
	.gridline { stroke:var(--line); }
	.score-fill { shape-rendering:crispEdges; }
	.short-score { pointer-events:none; vector-effect:non-scaling-stroke; }
	.mean-line { stroke:var(--ink); stroke-dasharray:4 3; }
	.unrated-line { stroke:var(--muted); stroke-width:2; stroke-dasharray:3 2; }
	.hit { fill:transparent; cursor:pointer; }
	g.active .hit { fill:color-mix(in srgb, var(--ink) 11%, transparent); }
	g:focus-visible .hit { stroke:var(--ink); vector-effect:non-scaling-stroke; }
	.mean { position:absolute; right:0; transform:translateY(-100%); background:var(--card); color:var(--ink); padding:0 4px; border-radius:3px; font-size:12px; pointer-events:none; }
	.ticks { grid-column:2; position:relative; min-height:22px; margin-top:4px; font-variant-numeric:tabular-nums; }
	.ticks span { position:absolute; transform:translateX(-50%); }
	.ticks .first { transform:none; }
	.ticks .last { transform:translateX(-100%); }
	.preview { --preview-width:min(16rem,100%); position:absolute; z-index:2; bottom:calc(100% + 6px);
		left:clamp(0px, calc(var(--anchor) - var(--preview-width) / 2), calc(100% - var(--preview-width)));
		width:var(--preview-width); display:grid; gap:4px; pointer-events:none; padding:8px 10px; border:1px solid var(--line);
		border-radius:var(--r-sm); background:var(--card); color:var(--ink); box-shadow:0 4px 16px var(--shadow); text-align:left;
		font-size:13px; overflow-wrap:anywhere; }
	.preview.below { bottom:auto; top:calc(100% + 24px); }
	.preview.interactive { pointer-events:auto; }
	.preview strong { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; line-clamp:2; overflow:hidden; font-weight:550; }
	.preview span { color:var(--muted); }
	.preview .preview-category { font-size:11px; }
	.preview .action { color:var(--ink); font-weight:550; }
	.heat { margin-top:6px; }
	.heat button { display:grid; grid-template-columns:var(--scale-width) minmax(0,1fr); align-items:center; width:100%;
		min-height:42px; padding:0; text-align:left; font-variant-numeric:tabular-nums; border-radius:6px; }
	.heat button:focus-visible { background:var(--soft); }
	@media (hover:hover) { .heat button:hover { background:var(--soft); } }
	.heat .preview.below { top:calc(100% + 5px); }
	.day { display:grid; justify-items:end; padding-right:10px; font-size:11px; line-height:1.25; }
	.day time { color:var(--muted); white-space:nowrap; }
	.day strong { font-size:13px; font-weight:550; }
	.track { position:relative; display:block; height:15px; }
	.heat-block { position:absolute; height:100%; }
	.heat-block.unrated { border-bottom:2px dashed var(--muted); }
	.legend { display:flex; gap:12px; flex-wrap:wrap; margin-top:4px; }
	.legend span { display:flex; align-items:center; gap:5px; }
	.legend i { display:inline-block; width:20px; height:7px; border-radius:2px; }
	.gradient { background:linear-gradient(90deg,color-mix(in srgb,var(--pink-ink) 24%,var(--soft)),var(--pink-ink)); }
	.dashed { border-bottom:2px dashed var(--muted); }
	.striped { background:repeating-linear-gradient(135deg,transparent 0 3px,var(--stripe) 3px 5px), var(--pink); }
	.empty { margin:0; }
	@media (pointer:coarse) { .heat button { min-height:44px; } }
</style>
