<script lang="ts">
	import Happiness from './Happiness.svelte';
	import MeaningChart from './MeaningChart.svelte';
	import { duration, type Summary, type Category, type Prefs } from './client.ts';
	let { stats,categories,prefs,day,open }: {stats:Summary; categories:Category[];prefs:Prefs;day:(date:string)=>void;open:(id:string,date?:string)=>void}=$props();
	const parts = $derived((stats.daily ? ['growth','connection','body','stolen'] : ['growth','connection','body']).map((id,i) => ({
		name: ['成长','联结','身体','被偷走'][i], minutes: i === 3 ? stats.buckets.stolen : stats.spectrum[i],
		color: categories.find(c => c.id === id)?.color ?? 'var(--muted)'
	})));
	const sum = $derived(parts.reduce((n, part) => n + part.minutes, 0));
	const rated = $derived(stats.daily?.reduce((n, d) => n + d.rated_min, 0) ?? 0);
	const baseline = $derived(rated ? stats.daily!.reduce((n, d) => n + d.score_min, 0) / rated : null);
	function difference(score: number, mean: number) {
		const delta = Math.round((score - mean) * 10) / 10;
		return delta > 0 ? '+' + delta.toFixed(1) : delta.toFixed(1);
	}
	const pct=(n:number)=>sum ? Math.round(100*n/sum) : 0;
</script>
<section class="card insights" aria-label="复盘小结">
	{#if stats.histogram && stats.blocks && stats.daily && stats.categories}<Happiness {stats} {categories} {prefs} {day} {open}/>
	{:else}<p class="muted">联网更新后可查看快乐统计。</p>{/if}
	<h3>三原色分布</h3>
	{#if sum}
		<div class="spectrum" aria-hidden="true">{#each parts as part}<i class:stolen={part.name === '被偷走'} style:width={100 * part.minutes / sum + '%'} style:background-color={part.color}></i>{/each}</div>
		<div class="legend">{#each parts as part}<span><b class:stolen={part.name === '被偷走'} style:background-color={part.color}></b>{part.name} {pct(part.minutes)}% · {duration(Math.round(part.minutes))}</span>{/each}</div>
	{:else}<p class="muted">当前区间暂无参与分布的时间。</p>{/if}
	{#key (stats.daily?.at(-1)?.date ?? '') + '/' + stats.days}
		<MeaningChart points={stats.points} {open}/>
	{/key}
	{#if stats.highest && stats.lowest}
		<div class="pair"><div><small>最高分 <b class="pill">{stats.highest.happiness}</b></small><p>{stats.highest.title}</p></div><div><small>最低分 <b class="pill gray">{stats.lowest.happiness}</b></small><p>{stats.lowest.title}</p></div></div>
	{/if}
	{#each [{label:'高分事件 · 8–10',points:stats.high},{label:'低分事件 · 1–5',points:stats.histogram ? stats.low : []}] as group}
		{#if group.points.length}<h3>{group.label}</h3>{#each group.points as p}<div class="rank"><span>{p.title}</span><b>{p.happiness} 分</b></div>{/each}{/if}
	{/each}
	{#if stats.histogram && (stats.tags.length || stats.company)}
		<h3>人物与地点</h3>
		{#if stats.company}<div class="pair">{#each [stats.company.alone,stats.company.together] as c,i}<div><small>{i===0?'独处':'和别人一起'}</small><p>{c.rated_min?(c.score_min/c.rated_min).toFixed(1):'—'} · {c.count} 段 · {duration(c.rated_min)}</p></div>{/each}</div>{/if}
		{#if baseline !== null}<p class="muted">和本期已评时长的加权均分（{baseline.toFixed(1)} 分）比较。</p>{/if}
		{#each ['person','place'] as kind}
			{@const rows = stats.tags.filter(tag => tag.kind === kind)}
			{#if rows.length}<table><caption>{kind === 'person' ? '人物' : '地点'}</caption>
				<thead><tr><th scope="col">名称</th><th scope="col">已评段数</th><th scope="col">平均分</th>{#if baseline !== null}<th scope="col">较本期</th>{/if}</tr></thead>
				<tbody>{#each rows as tag (tag.id)}<tr><th scope="row">{tag.name}</th><td>{tag.count}</td>
					<td>{tag.average.toFixed(1)}<span class="score-bar" aria-hidden="true"><i style:width={tag.average * 10 + '%'}></i></span></td>
					{#if baseline !== null}<td>{difference(tag.average, baseline)}</td>{/if}</tr>{/each}</tbody>
			</table>{/if}
		{/each}
	{/if}
</section>
<style>
	small,.muted { color:var(--muted); font-size:13px; } h3 { font-size:16px; font-weight:500; margin:20px 0 8px; }
	.spectrum { height:10px; display:flex; border-radius:999px; overflow:hidden; background:var(--soft); }
	.spectrum i { transition:width var(--dur) var(--ease); }
	.legend { display:flex; gap:14px; flex-wrap:wrap; font-size:13px; margin-top:8px; }
	.legend b { display:inline-block; width:8px; height:8px; border-radius:50%; margin-right:5px; }
	.pair { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); margin-top:16px; padding:12px 0; border-block:1px solid var(--line); }
	.pair>div { padding-right:12px; } .pair>div+div { padding:0 0 0 12px; }
	.pair small { display:flex; align-items:center; gap:6px; } .pill { font-variant-numeric:tabular-nums; }
	p { margin:4px 0 0; font-size:14px; overflow-wrap:anywhere; }
	.rank { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:baseline; gap:8px; border-bottom:1px solid var(--line); padding:8px 0; font-size:14px; overflow-wrap:anywhere; }
	.rank:last-child {border:0;} .rank b {font-weight:500; font-variant-numeric:tabular-nums;}
	.stolen { background-image:repeating-linear-gradient(135deg, transparent 0 3px,var(--stripe) 3px 5px); }
	table { border-collapse:collapse; width:100%; table-layout:fixed; font-size:13px; font-variant-numeric:tabular-nums; }
	caption { text-align:left; font-size:14px; font-weight:500; margin:12px 0 3px; }
	th,td { text-align:right; padding:7px 0 7px 4px; border-bottom:1px solid var(--line); font-weight:400; }
	th:first-child { width:40%; text-align:left; padding-left:0; overflow-wrap:anywhere; } thead { font-size:12px; color:var(--muted); }
	.score-bar { display:block; height:3px; background:var(--soft); border-radius:9px; margin:3px 0 0 auto; width:75%; }
	.score-bar i { display:block; height:100%; background:var(--pink-ink); border-radius:inherit; }
</style>
