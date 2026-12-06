<script lang="ts">
	// 每日完成热力图：按容器宽度自适应列数（铺满整行），带月份与星期刻度
	import { onMount } from 'svelte';

	let { heat, today }: { heat: Record<string, number>; today: string } = $props();

	const GAP = 4;
	const LABEL_W = 22;
	let box: HTMLDivElement;
	let weeks = $state(18);
	let cell = $state(14);

	// 目标格子约 15px：按可用宽度反推列数，最少 12 周、最多 53 周（一年）
	onMount(() => {
		const ro = new ResizeObserver(([e]) => {
			const w = (e?.contentRect.width ?? 0) - LABEL_W;
			if (w <= 0) return;
			const n = Math.max(12, Math.min(53, Math.round((w + GAP) / (15 + GAP))));
			weeks = n;
			cell = (w - (n - 1) * GAP) / n;
		});
		ro.observe(box);
		return () => ro.disconnect();
	});

	const addDays = (d: Date, n: number) => {
		const x = new Date(d);
		x.setUTCDate(x.getUTCDate() + n);
		return x;
	};

	// 网格：列=周（周一起），行=周一..周日
	const grid = $derived.by(() => {
		const end = new Date(today + 'T00:00:00Z');
		const dow = (end.getUTCDay() + 6) % 7;
		end.setUTCDate(end.getUTCDate() + (6 - dow)); // 本周周日
		const cols: { d: string; n: number }[][] = [];
		for (let w = weeks - 1; w >= 0; w--) {
			const col: { d: string; n: number }[] = [];
			for (let i = 0; i < 7; i++) {
				const d = addDays(end, -w * 7 - (6 - i));
				const iso = d.toISOString().slice(0, 10);
				col.push({ d: iso, n: iso > today ? -1 : (heat[iso] ?? 0) });
			}
			cols.push(col);
		}
		return cols;
	});

	// 月份刻度：某列含 1 号且与上一列不同月时打标，太挤就跳过
	const months = $derived.by(() => {
		const out: { left: number; text: string }[] = [];
		let last = '';
		grid.forEach((col, i) => {
			const first = col.find((c) => c.n >= 0)?.d ?? col[0].d;
			const m = first.slice(0, 7);
			if (m !== last) {
				last = m;
				const left = i * (cell + GAP);
				const prev = out[out.length - 1];
				// 和前一个刻度靠太近就不画（避免文字重叠）
				if (!prev || left - prev.left > 30) out.push({ left, text: `${Number(first.slice(5, 7))}月` });
			}
		});
		return out;
	});

	const shade = (n: number) => (n < 0 ? 'transparent' : n === 0 ? 'var(--heat-0)' : n <= 2 ? 'var(--heat-1)' : n <= 5 ? 'var(--heat-2)' : 'var(--heat-3)');
	const WD = ['一', '二', '三', '四', '五', '六', '日'];
	const total = $derived(Object.values(heat).reduce((a, b) => a + b, 0));
</script>

<div class="heat" bind:this={box}>
	<div class="months" style="height:18px">
		{#each months as m}<span class="m" style="left:{LABEL_W + m.left}px">{m.text}</span>{/each}
	</div>
	<div class="rows">
		<div class="wday" style="width:{LABEL_W}px">
			{#each WD as w, i}
				<span style="height:{cell}px;line-height:{cell}px">{i % 2 === 0 ? w : ''}</span>
			{/each}
		</div>
		<div class="cols">
			{#each grid as col, ci}
				<div class="col">
					{#each col as c}
						<i style="background:{shade(c.n)};height:{cell}px;width:{cell}px" title={c.n >= 0 ? `${c.d}：${c.n} 件` : c.d}></i>
					{/each}
				</div>
			{/each}
		</div>
	</div>
	<div class="foot">
		<span class="label">近 {weeks} 周共 {total} 件</span>
		<span class="spacer"></span>
		<span class="label scale">少
			{#each [0, 1, 3, 6, 9] as n}<i style="background:{shade(n)}"></i>{/each}
			多</span>
	</div>
</div>

<style>
	.heat { display: flex; flex-direction: column; gap: 2px; }
	.months { position: relative; }
	.m { position: absolute; top: 0; font-size: 11px; color: var(--muted); white-space: nowrap; }
	.rows { display: flex; gap: 0; }
	.wday { display: flex; flex-direction: column; gap: 4px; flex: none; }
	.wday span { font-size: 10px; color: var(--muted); }
	.cols { display: flex; gap: 4px; flex: 1; min-width: 0; }
	.col { display: flex; flex-direction: column; gap: 4px; }
	.col i { border-radius: 3px; display: block; }
	.foot { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
	.scale { display: inline-flex; align-items: center; gap: 3px; }
	.scale i { width: 10px; height: 10px; border-radius: 2px; display: inline-block; }
</style>
