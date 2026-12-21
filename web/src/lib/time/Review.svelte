<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { errorText } from '#lib/api.ts';
	import { clock, minute, duration, entryColor, time, BUCKETS, type ReviewSuggestion, type Entry, type Config, type Tag } from './client.ts';
	import TagSelect from './TagSelect.svelte';
	import TaskLink from './TaskLink.svelte';
	let { entry, config, done, created, remaining, offline = false, busy = $bindable(false), dirty = $bindable(false) }: {
		entry: Entry; config: Config; done: (saved?:Entry) => void; remaining?:number; created: (tag: Tag) => void; offline?: boolean; busy?: boolean; dirty?: boolean;
	} = $props();
	let form: HTMLDivElement;
	onMount(() => {
		const dialog = form.closest('dialog');
		if (form.parentElement) form.parentElement.scrollTop = 0;
		dialog?.querySelector<HTMLElement>('h2')?.focus({preventScroll:true});
	});
	const original = untrack(() => structuredClone($state.snapshot(entry)));
	let draft = $state<Entry>(structuredClone(original));
	let start = $state(clock(original.start_min));
	let cut = $state(untrack(() => clock(entry.start_min + Math.max(1, Math.min(entry.duration_min - 1, config.settings.unit_min)))));
	let error = $state(''), remove = $state(false);
	let addingPerson = $state(false), addingPlace = $state(false);
	const blocked = $derived(offline || busy || addingPerson || addingPlace);
	const validTime = $derived(Number.isInteger(draft.duration_min) && draft.duration_min > 0 && minute(start) + draft.duration_min <= 1440);
	const cat = $derived(config.categories.find((c) => c.id === draft.category_id)!);
	const w = $derived(draft.custom_weights ?? cat.weights);
	const end = $derived(entry.start_min + entry.duration_min);
	const elements = [['flow', '投入'], ['connection', '联结'], ['meaning', '意义'], ['dopamine', '多巴胺']];
	const endMin = $derived(minute(start) + draft.duration_min);
	const meanings = [['negative', '消耗'], ['neutral', '中性'], ['high', '高意义']] as const;
	$effect(() => { dirty = start !== clock(original.start_min) || JSON.stringify($state.snapshot(draft)) !== JSON.stringify(original); });

	let suggestions = $state<ReviewSuggestion[]>([]);
	const needsSuggestions = $derived(!draft.people.length || !draft.location);
	$effect(() => {
		if (offline || !needsSuggestions) return;
		let active = true;
		time.reviewSuggestions(entry.id).then(rows => { if (active) suggestions = rows; }).catch(() => {});
		return () => { active = false; };
	});

	async function run(action: () => Promise<Entry | Entry[] | void>) {
		if (blocked) return; busy = true; error = '';
		try { const saved = await action(); dirty = false; done(saved && !Array.isArray(saved) ? saved : undefined); } catch (e) { error = errorText(e); } finally { busy = false; }
	}
	function save() {
		const { title, task_id, duration_min, category_id, bucket, custom_weights, happiness, meaning, elements, people, location, note } = draft;
		return run(() => time.patch(entry, { title, task_id, start_min: minute(start), duration_min, category_id, bucket, custom_weights, happiness, meaning, elements, people, location, note }));
	}
	function mix(e: PointerEvent) {
		const svg = e.currentTarget as SVGSVGElement;
		const rect = svg.getBoundingClientRect();
		const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
		const x = Math.min(.5 + y / 2, Math.max(.5 - y / 2, (e.clientX - rect.left) / rect.width));
		const c = Math.max(0, x - (1 - y) / 2);
		draft.custom_weights = [1 - y, Math.max(0, y - c), c];
	}
	function setWeight(index: number, percent: number) {
		const next = percent / 100;
		const other = w.reduce((sum, v, i) => i === index ? sum : sum + v, 0);
		draft.custom_weights = w.map((v, i) => i === index ? next : (1 - next) * (other ? v / other : .5));
	}
</script>
<div class="review" bind:this={form}>
	{#if offline}<div class="notice" role="status">已离线，可以继续填写，联网后再保存。</div>{/if}
	<label>事件名<input bind:value={draft.title} maxlength="500"/></label>
	<TaskLink value={draft.task_id} change={task => draft.task_id = task?.id ?? null} showDetails/>
	<div class="pair"><label>开始时间<input type="time" bind:value={start}/></label><label>时长（分钟）<input type="number" inputmode="numeric" min="1" max="1440" bind:value={draft.duration_min}/></label></div>
	{#if validTime}<small class="span" aria-live="polite">{clock(minute(start))} – {clock(endMin)} · 共 {duration(draft.duration_min)}</small>{/if}
	<div class="pair"><label>分类<select bind:value={draft.category_id} onchange={() => { draft.custom_weights = null; draft.bucket = null; }}>{#each config.categories.filter((c) => !c.system && (!c.archived || c.id === original.category_id)) as c}<option value={c.id}>{c.name}</option>{/each}</select></label>
	<label>时间用途<select bind:value={draft.bucket}><option value={null}>跟随分类（{BUCKETS[cat.bucket]}）</option><option value="necessary">必要事务</option><option value="discretionary">可支配</option><option value="sleep">睡眠</option><option value="stolen">被偷走</option></select></label></div>

	<div class="group" role="group" aria-label="快乐分">
		<span class="legend">快乐分<small>{draft.happiness === null ? '未评分' : draft.happiness + ' 分'}</small></span>
		<div class="scores">{#each Array.from({ length: 10 }, (_, i) => i + 1) as n}<button aria-pressed={draft.happiness === n} onclick={() => draft.happiness = draft.happiness === n ? null : n}>{n}</button>{/each}</div>
	</div>
	<div class="group" role="group" aria-label="意义感">
		<span class="legend">意义感</span>
		<div class="seg">{#each meanings as [id, name]}<button aria-pressed={draft.meaning === id} onclick={() => draft.meaning = draft.meaning === id ? null : id}>{name}</button>{/each}</div>
	</div>
	<div class="group" role="group" aria-label="体验">
		<span class="legend">体验<small>可多选</small></span>
		<div class="chips">{#each elements as [id, name]}<button aria-pressed={draft.elements.includes(id)} onclick={() => draft.elements = draft.elements.includes(id) ? draft.elements.filter((v) => v !== id) : [...draft.elements, id]}>{name}</button>{/each}</div>
	</div>
	{#if needsSuggestions && suggestions.length}
		<div class="chips">{#each suggestions as s}<button onclick={() => { draft.people = [...s.people]; draft.location = s.location; }}>{s.label}：{[...s.people,s.location].map(id => config.tags.find(t => t.id === id)?.name).filter(Boolean).join(' · ')}</button>{/each}</div>
	{/if}
	<TagSelect kind="person" tags={config.tags} usage={config.tag_usage} selected={draft.people} change={(ids) => draft.people = ids} {created} {offline} bind:busy={addingPerson}/>
	<TagSelect kind="place" tags={config.tags} usage={config.tag_usage} selected={draft.location ? [draft.location] : []} change={(ids) => draft.location = ids[0] ?? null} {created} {offline} bind:busy={addingPlace}/>
	<label>一句话细节<textarea bind:value={draft.note} maxlength="5000" rows="2" placeholder="记下一个值得留住的瞬间"></textarea></label>

	<div class="more">
		{#if cat.weights.some(Boolean)}
			<details><summary>微调三原色</summary>
				<div class="mix"><svg viewBox="0 0 100 80" preserveAspectRatio="none" role="img" aria-label="调整三原色权重" onpointerdown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); mix(e); }} onpointermove={(e) => { if (e.buttons === 1) mix(e); }}>
					<polygon points="50,0 0,80 100,80" fill="var(--line)"/><circle cx="50" cy="4" r="4" fill="#4A90E2"/><circle cx="5" cy="76" r="4" fill="#F5B74F"/><circle cx="95" cy="76" r="4" fill="#E86A58"/>
					<circle cx={50 * w[0] + 100 * w[2]} cy={80 * (1 - w[0])} r="4" fill={entryColor(draft, config.categories)} stroke="black"/>
				</svg><div class="axes">
					{#each ['成长', '联结', '身体'] as axis, i}
						<label>{axis}<input type="range" aria-label={axis + '占比'} min="0" max="100" value={Math.round(w[i] * 100)} oninput={e => setWeight(i, e.currentTarget.valueAsNumber)}/><output>{Math.round(w[i] * 100)}%</output></label>
					{/each}
				</div></div>
				<button class="btn ghost sm" disabled={!draft.custom_weights} onclick={() => draft.custom_weights = null}>恢复预设</button>
			</details>
		{/if}
		<details><summary>拆分或删除原记录</summary>
			<p>{clock(entry.start_min)} – {clock(end)} · {entry.title}</p>
			<div class="pair"><label>拆分点<input type="time" bind:value={cut}/></label><button class="btn ghost sm" disabled={blocked || !(minute(cut) > entry.start_min && minute(cut) < end)} onclick={() => run(() => time.split(entry, minute(cut)))}>拆成两段</button></div>
			<button class="danger" disabled={blocked} onclick={() => remove ? run(() => time.remove(entry)) : remove = true} onblur={() => remove = false}>{remove ? '确认删除这段记录' : '删除时间块'}</button>
		</details>
	</div>
	{#if error}<div role="alert" class="notice warn">{error}</div>{/if}
	<div class="sheet-foot">{#if remaining !== undefined}<small>还剩 {remaining} 段</small>{/if}<button class="btn sm block" disabled={blocked || !draft.title.trim() || !validTime} onclick={save}>保存复盘</button></div>
</div>
<style>
	.sheet-foot small { white-space:nowrap; }
	.review { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
	label, .group { display: grid; gap: 6px; font-size: 13px; color: var(--muted); min-width: 0; }
	.legend { display: flex; justify-content: space-between; align-items: baseline; }
	.legend small { font-size: 12px; font-variant-numeric: tabular-nums; }
	input, select, textarea { min-width: 0; width: 100%; border: 1px solid var(--line); border-radius: var(--r-sm); padding: 8px 10px; min-height: 44px; background: var(--soft); color: var(--ink); font: inherit; font-size: 16px; }
	textarea { resize: vertical; field-sizing: content; min-height: 66px; }
	input:focus-visible, select:focus-visible, textarea:focus-visible { border-color: var(--ink); background: var(--card); outline: 1px solid var(--ink); }
	.span { margin-top: -8px; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
	.pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; align-items: end; }
	.scores { display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 4px; }
	.scores button { height: 40px; border-radius: 10px; background: var(--soft); border: 1px solid var(--line); color: var(--ink); font-variant-numeric: tabular-nums; transition: background-color var(--dur-fast), color var(--dur-fast); }
	.seg { display: grid; grid-template-columns: repeat(3, 1fr); width: 100%; }
	.seg button { color: var(--ink); }
	.chips { display: flex; gap: 6px; flex-wrap: wrap; }
	.chips button { min-height: 40px; padding: 4px 14px; background: var(--card); border: 1px solid var(--line); border-radius: 999px; color: var(--ink); transition: background-color var(--dur-fast), color var(--dur-fast); }
	.chips [aria-pressed=true], .scores [aria-pressed=true] { background: var(--ink); color: var(--on-ink); border-color: var(--ink); }
	.seg [aria-pressed=true] { color: var(--on-ink); }
	.more { border-top: 1px solid var(--line); }
	details { border-bottom: 1px solid var(--line); }
	details[open] { padding-bottom: 12px; }
	summary { cursor: pointer; padding: 12px 0; font-size: 14px; color: var(--ink); min-height: 44px; box-sizing: border-box; }
	.danger { color: var(--danger); min-height: 44px; }
	.mix { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; padding: 6px 0 12px; }
	.mix svg { width: 104px; height: 84px; touch-action: none; overflow: visible; } .axes { flex: 1; min-width: 150px; }
	.axes label { display: grid; align-items: center; grid-template-columns: auto 1fr 4ch; font-size: 13px; gap: 4px; }
	.axes input { min-height: 28px; padding: 0; accent-color: var(--ink); } output { text-align: right; font-variant-numeric: tabular-nums; }
	p { font-size: 13px; color: var(--muted); margin: 0 0 8px; overflow-wrap: anywhere; }
	@media (max-width: 380px) { .scores { grid-template-columns: repeat(5, 1fr); } }
</style>
