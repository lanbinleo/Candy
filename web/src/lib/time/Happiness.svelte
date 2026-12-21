<script lang="ts">
	import { duration, type Category, type Prefs, type Summary } from './client.ts';
	import HappinessTimeline from './HappinessTimeline.svelte';
	let { stats, categories, prefs, day, open }: {
		stats: Summary; categories: Category[]; prefs: Prefs; day: (date: string) => void; open: (id: string) => void;
	} = $props();
	const daily = $derived(stats.daily ?? []);
	const blocks = $derived(stats.blocks ?? []);
	const hist = $derived(stats.histogram ?? []);
	const total = $derived.by(() => {
		const result = { rated:0, sum:0, minutes:0, weighted:0, logged:0 };
		for (const d of daily) {
			result.rated += d.rated;
			result.sum += d.total;
			result.minutes += d.rated_min;
			result.weighted += d.score_min;
			result.logged += d.logged_min;
		}
		return result;
	});
	const mean = $derived(total.minutes ? total.weighted / total.minutes : null);
	const segment = $derived(total.rated ? total.sum / total.rated : null);
	const bands = $derived([hist.slice(0,5), hist.slice(5,7), hist.slice(7)].map(values => values.reduce((a,b) => a+b,0)));
	const labels = ['低','中','高'];
	const maxBand = $derived(Math.max(0, ...hist));
	const fmt = (n: number | null) => n === null ? '—' : n.toFixed(1);
	const compact = (minutes: number) => {
		const hours = Math.floor(minutes / 60);
		const rest = minutes % 60;
		return (hours ? hours + 'h' : '') + (rest || !hours ? rest + 'm' : '');
	};
	const categoryRows = $derived((stats.categories ?? []).map(row => ({
		...row,
		category: categories.find(category => category.id === row.id),
		average: row.rated_min ? row.score_min / row.rated_min : null
	})));
</script>
<section aria-label="快乐小结">
	<dl>
		<div><dt>时长加权均分</dt><dd>{fmt(mean)}</dd><small>按段 {fmt(segment)}</small></div>
		<div><dt>高分 / 低分</dt><dd class="times">
			<span class="long">{duration(bands[2])} / {duration(bands[0])}</span>
			<span class="compact" aria-hidden="true"><span>{compact(bands[2])} /</span> <span>{compact(bands[0])}</span></span>
		</dd></div>
		<div><dt>已评 / 已记</dt><dd class="times">
			<span class="long">{duration(total.minutes)} / {duration(total.logged)}</span>
			<span class="compact" aria-hidden="true"><span>{compact(total.minutes)} /</span> <span>{compact(total.logged)}</span></span>
		</dd></div>
	</dl>
	{#if mean !== null && segment !== null && Math.abs(mean - segment) >= .4 - 1e-9}
		<p>{mean > segment ? '时长加权比按段均分高，较长的时间块整体评分更高。' : '时长加权比按段均分低，较长的时间块整体评分更低。'}</p>
	{/if}

	{#key (daily.at(-1)?.date ?? '') + '/' + daily.length}
		<HappinessTimeline {daily} {blocks} {categories} {prefs} {mean} {day} {open}/>
	{/key}
	<h3>快乐分布</h3>
	{#if maxBand}
		<div class="distribution" aria-label="各分数对应的时长">
			<div class="scale" aria-hidden="true"><small>{compact(maxBand)}</small><small>0</small></div>
			<div class="hist">
				{#each hist as minutes, index}
					<div class="bin">
						<div class="bin-track" role="img" aria-label={(index + 1) + ' 分 · ' + duration(minutes)}>
							<i class={'band' + (index < 5 ? 0 : index < 7 ? 1 : 2)} style:height={100 * minutes / maxBand + '%'}></i>
						</div>
						<small aria-hidden="true">{index + 1}</small>
					</div>
				{/each}
			</div>
		</div>
		<div class="strip" aria-hidden="true">
			{#each bands as minutes, index}<i class={'band' + index} style:width={100 * minutes / total.minutes + '%'}></i>{/each}
		</div>
		<ul class="legend">
			{#each bands as minutes, index}
				<li><i class={'band' + index} aria-hidden="true"></i>{labels[index]} · {duration(minutes)} · {Math.round(100 * minutes / total.minutes)}%</li>
			{/each}
		</ul>
	{:else}
		<p class="empty">这个区间还没有快乐评分。</p>
	{/if}

	{#if categoryRows.length}
		<h3 id="category-happiness">分类 · 时长 × 快乐</h3>
		<table aria-labelledby="category-happiness">
			<colgroup><col class="label-col"/><col/><col class="duration-col"/><col class="mean-col"/></colgroup>
			<thead><tr><th scope="col">分类</th><th scope="col" colspan="2">时长</th><th scope="col">均分</th></tr></thead>
			<tbody>
				{#each categoryRows as row (row.id)}
					<tr>
						<th scope="row">{row.category?.name ?? '分类'}</th>
						<td class="bar-cell"><span class="bar" aria-hidden="true"><i style:width={100 * row.minutes / categoryRows[0].minutes + '%'} style:background-color={row.category?.color}></i></span></td>
						<td class="duration">{duration(row.minutes)}</td>
						<td class="average" class:low={row.average !== null && mean !== null && row.average <= mean - 1}>
							{fmt(row.average)}
							{#if row.average !== null && row.rated_min <= row.minutes / 2}
								<small aria-label="评分覆盖少于或等于一半" title="评分覆盖少于或等于一半">少</small>
							{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}
</section>
<style>
	h3 { font-size:16px; font-weight:500; margin:20px 0 8px; }
	dl { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); margin:0; gap:8px; }
	dt, small, p { font-size:12px; color:var(--muted); }
	dd { margin:4px 0; font-size:17px; font-variant-numeric:tabular-nums; font-weight:550; }
	.times .compact { display:none; }
	.times .compact span { white-space:nowrap; }
	dl > div+div { border-left:1px solid var(--line); padding-left:8px; }
	.distribution { display:grid; grid-template-columns:auto minmax(0,1fr); gap:8px; align-items:start; }
	.scale { display:flex; flex-direction:column; justify-content:space-between; height:84px; text-align:right; }
	.hist { display:grid; grid-template-columns:repeat(10,minmax(0,1fr)); gap:4px; text-align:center; }
	.bin-track { height:84px; display:flex; align-items:flex-end; border-bottom:1px solid var(--line); }
	.bin-track i { display:block; width:100%; border-radius:2px 2px 0 0; }
	.band0 { background:var(--danger); }
	.band1 { background:var(--faint); }
	.band2 { background:var(--pink-ink); }
	.strip { display:flex; height:7px; margin:8px 0; border-radius:8px; overflow:hidden; }
	.legend { display:flex; flex-wrap:wrap; gap:4px 12px; margin:0; padding:0; list-style:none; font-size:12px; color:var(--muted); }
	.legend li { display:flex; align-items:center; gap:5px; }
	.legend i { width:7px; height:7px; border-radius:50%; }
	.empty { margin:0; }
	table { width:100%; border-collapse:collapse; table-layout:fixed; font-size:13px; font-variant-numeric:tabular-nums; }
	.label-col { width:27%; }
	.duration-col { width:8em; }
	.mean-col { width:5em; }
	th, td { padding:6px 0; text-align:left; font-weight:400; }
	thead { color:var(--muted); font-size:12px; }
	th[scope=row] { overflow-wrap:anywhere; padding-right:10px; }
	th:last-child:not([scope=row]), td.duration, td.average { text-align:right; }
	td.duration { color:var(--muted); white-space:nowrap; }
	td.average { font-weight:550; padding-left:4px; }
	.average small { background:var(--soft); border-radius:3px; padding:1px 3px; }
	.bar { display:block; width:100%; height:10px; border-radius:4px; background:var(--soft); overflow:hidden; }
	.bar i { display:block; height:100%; border-radius:4px; background:var(--faint); }
	.low { color:var(--danger); }
	@media (max-width:430px) {
		.label-col { width:7em; }
		.duration-col { width:7.1em; }
		.mean-col { width:3.4em; }
		td.average small { display:inline-block; margin-left:2px; padding:0 1px; }
		dl { gap:5px; }
		dd { font-size:15px; }
		.times .long { position:absolute; width:1px; height:1px; clip-path:inset(50%); overflow:hidden; white-space:nowrap; }
		.times .compact { display:inline; }
	}
</style>
