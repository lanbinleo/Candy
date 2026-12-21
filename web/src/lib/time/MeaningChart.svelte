<script lang="ts">
	import { tick } from 'svelte';
	import { duration, type Summary } from './client.ts';

	let { points, open }: { points: Summary['points']; open: (id: string, date: string) => void } = $props();
	const columns = [
		{key:'negative', label:'消耗'},
		{key:'neutral', label:'中性'},
		{key:'high', label:'高意义'}
	] as const;
	const levels = Array.from({length:10}, (_, i) => 10 - i);
	const keyOf = (meaning: string | null, score: number) => meaning + '/' + score;
	const clusters = $derived.by(() => {
		const groups = new Map<string, { items: Summary['points']; minutes: number }>();
		for (const point of points) {
			const key = keyOf(point.meaning, point.happiness);
			const group = groups.get(key) ?? { items: [], minutes: 0 };
			group.items.push(point);
			group.minutes += point.duration_min ?? 0;
			groups.set(key, group);
		}
		for (const group of groups.values()) group.items.sort((a, b) => b.date.localeCompare(a.date));
		return groups;
	});
	const largest = $derived(Math.max(1, ...[...clusters.values()].map(group => group.minutes)));
	let selected = $state<{key: string; label: string; score: number} | null>(null);
	const detail = $derived(selected ? clusters.get(selected.key) : undefined);
	let opener: HTMLButtonElement | undefined;
	let detailHeading = $state<HTMLElement>();

	async function select(event: MouseEvent, key: string, label: string, score: number) {
		selected = selected?.key === key ? null : { key, label, score };
		opener = event.currentTarget as HTMLButtonElement;
		if (selected) { await tick(); detailHeading?.focus(); }
	}

	function close() {
		selected = null;
		opener?.focus();
	}
	function escape(event: KeyboardEvent) {
		if (event.key === 'Escape' && selected && event.target instanceof Element && event.target.closest('#meaning-detail')) close();
	}
</script>

<svelte:window onkeydown={escape}/>

<h3>快乐 × 意义</h3>
{#if points.length}
	<div class="matrix" role="group" aria-label="按快乐分和意义感分组，圆点面积表示总时长，数字表示段数">
		<div aria-hidden="true"></div>
		{#each columns as column}<small class="heading">{column.label}</small>{/each}
		{#each levels as score}
			<small class="scale">{score}</small>
			{#each columns as column}
				{@const key = keyOf(column.key,score)}
				{@const group = clusters.get(key)}
				<div class="cell" class:has-data={group}>
					{#if group}
						<button type="button" aria-label={column.label + ' · ' + score + ' 分 · ' + group.items.length + ' 段' + (group.minutes ? ' · ' + duration(group.minutes) : '')}
							aria-expanded={selected?.key === key} aria-controls={selected?.key === key ? 'meaning-detail' : undefined}
							onclick={event => select(event,key,column.label,score)}>
							<span class="dot" style:--size={Math.sqrt(12 ** 2 + (28 ** 2 - 12 ** 2) * group.minutes / largest) + 'px'} aria-hidden="true">
								{#if group.items.length > 1}<span class="count">{group.items.length}</span>{/if}
							</span>
						</button>
					{/if}
				</div>
			{/each}
		{/each}
	</div>
	{#if !selected}<small class="legend">圆点大小表示总时长 · 数字表示段数</small>{/if}
	{#if selected && detail}
		<section id="meaning-detail" aria-label="该组时间块">
			<header>
				<strong tabindex="-1" bind:this={detailHeading}>{selected.label} · {selected.score} 分</strong>
				<small>{detail.items.length} 段{detail.minutes ? ' · ' + duration(detail.minutes) : ''}</small>
				<button aria-label="收起该组时间块" onclick={close}>收起</button>
			</header>
			<ul>
				{#each detail.items as item (item.id)}
					<li><button onclick={() => open(item.id,item.date)}>
						<span>{item.title}</span><small>{item.date.slice(5)}{item.duration_min ? ' · ' + duration(item.duration_min) : ''}</small>
					</button></li>
				{/each}
			</ul>
		</section>
	{/if}
{:else}
	<p>记录快乐分和意义感后，这里会显示对应的时间块。</p>
{/if}

<style>
	h3 { font-size:16px; font-weight:500; margin:20px 0 8px; }
	small, p { font-size:12px; color:var(--muted); }
	p { margin:0; }
	.matrix { display:grid; grid-template-columns:2.3rem repeat(3,minmax(0,1fr)); align-items:stretch; }
	.heading { text-align:center; padding:4px 0 6px; }
	.scale { align-self:center; text-align:right; padding-right:10px; font-variant-numeric:tabular-nums; }
	.cell { min-height:31px; display:grid; border-top:1px solid var(--line); background:var(--soft); }
	.cell + .cell { border-left:1px solid var(--line); }
	.cell.has-data { background:color-mix(in srgb,var(--pink-soft) 65%,var(--soft)); }
	.cell button { width:100%; min-height:31px; display:grid; place-items:center; padding:0; }
	.cell button:focus-visible { outline-offset:-2px; outline:2px solid var(--ink); }
	.cell button[aria-expanded=true] { background:var(--pink-soft); box-shadow:inset 0 0 0 1px var(--pink-ink); }
	@media (hover:hover) { .cell button:hover { background:var(--pink-soft); } }
	.dot { position:relative; width:var(--size); height:var(--size); border-radius:50%; background:var(--pink-ink); }
	.count { position:absolute; top:50%; left:calc(100% + 4px); transform:translateY(-50%); color:var(--ink); font-size:11px; font-weight:550; font-variant-numeric:tabular-nums; }
	.legend { display:block; margin-top:5px; }
	section { border:1px solid var(--line); border-radius:var(--r-sm); margin-top:9px; padding:5px 10px; }
	header { display:flex; align-items:center; gap:8px; min-height:40px; flex-wrap:wrap; }
	header strong { font-size:14px; }
	header button { margin-left:auto; min-height:36px; color:var(--muted); font-size:13px; text-decoration:underline; }
	ul { list-style:none; padding:0; margin:0; }
	li { border-top:1px solid var(--line); }
	li button { display:grid; gap:2px; min-height:40px; width:100%; text-align:left; align-content:center; overflow-wrap:anywhere; padding:6px 0; font-size:14px; }
	@media (pointer:coarse) {
		.cell button { min-height:36px; }
		li button, header button { min-height:44px; }
	}
</style>
