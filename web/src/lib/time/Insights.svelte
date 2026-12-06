<script lang="ts">
	import { duration, type Summary, type Category } from './client.ts';
	let { stats,categories }: {stats:Summary; categories:Category[]}=$props();
	const sum=$derived(stats.spectrum.reduce((a,b)=>a+b,0));
	const pct=(n:number)=>sum ? Math.round(100*n/sum) : 0;
	const columns=['消耗','中性','高意义'];
	const x=(s:string|null)=>s==='high'?83.33:s==='neutral'?50:16.67;
</script>
<section class="card insights" aria-label="复盘小结">
	<div class="metrics"><div><small>可支配时间</small><strong>{duration(stats.buckets.discretionary)}</strong></div>
	<div><small>被偷走的时间</small><strong>{duration(stats.buckets.stolen)}</strong></div>
	<div><small>每日 2–5 小时</small><strong>{stats.target_days} / {stats.days} 天</strong></div></div>
	<h3>三原色分布</h3><div class="spectrum">{#each stats.spectrum as v,i}<i style:width={sum ? 100*v/sum+'%' : '0%'} style:background={categories[i].color}></i>{/each}</div>
	<div class="legend">{#each ['成长','联结','身体'] as name,i}<span><b style:background={categories[i].color}></b>{name} {pct(stats.spectrum[i])}%</span>{/each}</div>
	{#if stats.highest && stats.lowest}
		<div class="pair"><div><small>最高分 <b class="pill">{stats.highest.happiness}</b></small><p>{stats.highest.title}</p></div><div><small>最低分 <b class="pill gray">{stats.lowest.happiness}</b></small><p>{stats.lowest.title}</p></div></div>
	{/if}
	<h3>快乐 × 意义</h3>
	{#if stats.points.length}
		<div class="chart" role="img" aria-label="快乐分从下到上，意义感从左到右"><span>10</span><span>1</span>
			{#each stats.points as p (p.id)}<i title={p.title+' · '+p.happiness+'分'} style:left={x(p.meaning)+'%'} style:bottom={(5+(p.happiness-1)*10)+'%'}></i>{/each}
		</div><div class="axes">{#each columns as v}<small>{v}</small>{/each}</div>
	{:else}<p class="muted">记录快乐分和意义感后，这里会显示对应的时间块。</p>{/if}
	{#each [{label:'高分事件 · 8–10',points:stats.high},{label:'低分事件 · 1–3',points:stats.low}] as group}
		{#if group.points.length}<h3>{group.label}</h3>{#each group.points as p}<div class="rank"><span>{p.title}</span><b>{p.happiness} 分</b></div>{/each}{/if}
	{/each}
	{#if stats.tags.length}<h3>人物与地点</h3>{#each stats.tags as tag}<div class="rank"><span>{tag.name} · {tag.kind==='person'?'人物':'地点'}</span><small>{tag.count} 段 · 平均 {tag.average.toFixed(1)} 分</small></div>{/each}{/if}
</section>
<style>
	.metrics,.pair,.axes { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); }
	.metrics>div { text-align:center; padding:0 5px; }
	.metrics>div+div,.pair>div+div { border-left:1px solid var(--line); }
	.metrics strong { display:block; font-size:18px; font-weight:500; margin-top:3px; line-height:1.35; font-variant-numeric:tabular-nums; }
	small,.muted { color:var(--muted); font-size:13px; } h3 { font-size:16px; font-weight:500; margin:20px 0 8px; }
	.spectrum { height:10px; display:flex; border-radius:999px; overflow:hidden; background:var(--soft); }
	.spectrum i { transition:width .2s ease; }
	.legend { display:flex; gap:14px; flex-wrap:wrap; font-size:13px; margin-top:8px; }
	.legend b { display:inline-block; width:8px; height:8px; border-radius:50%; margin-right:5px; }
	.pair { grid-template-columns:repeat(2,minmax(0,1fr)); margin-top:16px; padding:12px 0; border-block:1px solid var(--line); }
	.pair>div { padding-right:12px; } .pair>div+div { padding:0 0 0 12px; }
	.pair small { display:flex; align-items:center; gap:6px; } .pill { font-variant-numeric:tabular-nums; }
	p { margin:4px 0 0; font-size:14px; overflow-wrap:anywhere; }
	.chart { position:relative; height:150px; background:var(--soft); border-radius:var(--r-sm); overflow:hidden; }
	.chart::before,.chart::after { content:''; position:absolute; background:var(--line); }
	.chart::before { top:50%; width:100%; height:1px; } .chart::after { left:50%; height:100%; width:1px; }
	.chart i { position:absolute; z-index:1; width:10px; height:10px; border-radius:50%; background:var(--pink-ink); border:1px solid var(--card); transform:translate(-50%,50%); }
	.chart span { position:absolute; top:3px; left:6px; font-size:11px; color:var(--muted); } .chart span+span { top:auto; bottom:3px; }
	.axes { text-align:center; padding-top:3px; } .rank { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:baseline; gap:8px; border-bottom:1px solid var(--line); padding:8px 0; font-size:14px; overflow-wrap:anywhere; }
	.rank:last-child {border:0;} .rank b {font-weight:500; font-variant-numeric:tabular-nums;}
	@media(max-width:380px) { .metrics strong {font-size:16px;} .metrics small {font-size:12px;} }
</style>
