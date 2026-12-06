<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { errorText } from '#lib/api.ts';
	import { store } from '#lib/store.svelte.ts';
	import { dayOf } from '#lib/stats.ts';
	import { clock, minute, duration, time, type Config, type Slot, type Entry } from './client.ts';
	let { config, date, slot, saved, skip, offline = false, busy = $bindable(false) }: {
		config: Config; date: string; slot: Slot; saved: (newEntries: Entry[]) => void; skip: (start: number, end: number) => void; offline?: boolean; busy?: boolean;
	} = $props();

	const STEPS = ['时间', '分类', '事件', '快乐分'];
	const PRESETS: Record<number, number[]> = { 5: [5, 10, 15, 20, 30, 45, 60], 10: [10, 20, 30, 40, 60, 90, 120], 15: [15, 30, 45, 60, 90, 120] };

	let start = $state(untrack(() => clock(slot.start)));
	let length = $state(0);
	let typed = '';
	let step = $state(0), categoryIndex = $state(0), title = $state(''), task = $state<string | null>(null);
	let score = $state<number | null>(null), err = $state('');
	let history = $state<string[] | null>(null);
	let input = $state<HTMLInputElement>();
	let preview: HTMLDivElement;
	let choiceRequest = 0;
	const key = crypto.randomUUID();
	const fine = typeof matchMedia !== 'undefined' && matchMedia('(pointer: fine)').matches;

	const begin = $derived(minute(start));
	const limit = $derived(slot.end === 1440 ? 2880 : slot.end);
	const finish = $derived(begin + length);
	const valid = $derived(length > 0 && length <= 1440 && begin >= slot.start && begin < slot.end && finish <= limit);
	const endText = $derived(Number.isFinite(begin) && length ? clock(finish % 1440) : '');
	// 快录只列可用分类：「略过」只从略过按钮写入，停用的自建分类不再出现
	const palette = $derived(config.categories.filter((c) => !c.system && !c.archived));
	const cat = $derived(palette[categoryIndex] ?? palette[0]);
	const suggestions = $derived([...new Set([...(history ?? []), ...cat.titles])].slice(0, 10));
	const tasks = $derived(store.live.filter((t) => t.status === 'doing' || (t.status === 'done' && t.completed_at && dayOf(t.completed_at) === date)).slice(0, 10));

	// 「到现在」：补记刚结束的这段最常用
	const now = $derived.by(() => {
		if (date !== config.today) return null;
		const parts = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: config.time_zone ?? 'Asia/Shanghai' }).formatToParts(new Date());
		const m = Number(parts.find((p) => p.type === 'hour')?.value) * 60 + Number(parts.find((p) => p.type === 'minute')?.value);
		return m > begin && m <= slot.end ? m : null;
	});
	const chips = $derived.by(() => {
		const list: { label: string; minutes: number }[] = (PRESETS[config.settings.unit_min] ?? PRESETS[10])
			.filter((m) => begin + m <= limit && (slot.end === 1440 || begin + m <= slot.end))
			.map((m) => ({ label: m < 60 ? m + ' 分钟' : m / 60 + ' 小时', minutes: m }));
		if (now !== null && !list.some((c) => c.minutes === now - begin)) list.unshift({ label: '到现在 ' + clock(now), minutes: now - begin });
		const rest = slot.end - begin;
		if (rest > 0 && slot.end !== 1440 && !list.some((c) => c.minutes === rest)) list.push({ label: '到 ' + clock(slot.end), minutes: rest });
		return list;
	});

	function goStep(n: number) {
		step = n;
		err = '';
		if (n === 2 && fine) void tick().then(() => input?.focus());
		else preview.focus({ preventScroll: true });
	}
	function next() { if (valid) goStep(1); else err = '请在这段空闲时间内选择起止时间'; }
	function pick(minutes: number) { length = minutes; typed = ''; next(); }
	function setEnd(value: string) {
		let m = minute(value);
		if (!Number.isFinite(m) || !Number.isFinite(begin)) { length = 0; typed = ''; return; }
		if (m <= begin && slot.end === 1440) m += 1440;
		length = Math.max(0, m - begin);
		typed = '';
	}
	async function choose(i: number) {
		const request = ++choiceRequest;
		if (i !== categoryIndex) { title = ''; task = null; }
		categoryIndex = i; history = null; goStep(2);
		// 先冻结候选再显示可点的选项：迟到的历史不能在手指按下和松开之间换掉选项
		let timer: ReturnType<typeof setTimeout> | undefined;
		const names = offline ? [] : await Promise.race([
			time.suggestions(palette[i].id).catch(() => [] as string[]),
			new Promise<string[]>(resolve => { timer = setTimeout(() => resolve([]), 240); })
		]);
		clearTimeout(timer);
		if (request === choiceRequest) history = names;
	}
	function named(name: string, id: string | null = null) { if (name.trim()) { title = name.trim(); task = id; goStep(3); } }
	async function save(value: number | null) {
		if (busy || offline) return;
		busy = true; err = '';
		try {
			const result = await time.add({ date, start_min: begin, duration_min: length, category_id: cat.id, title, task_id: task, happiness: value, source_ref: key,
				bucket: cat.id === 'maintenance' && title === '睡眠' ? 'sleep' : cat.id === 'growth' && title === '上课' ? 'necessary' : null });
			await saved(result);
		} catch (e) { err = errorText(e); } finally { busy = false; }
	}
	function keyboard(e: KeyboardEvent) {
		if (busy || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.key === 'Tab' || e.key === 'Escape') return;
		const k = e.key;
		if (e.target instanceof HTMLInputElement) {
			// 事件名为空时退格 = 回上一步
			if (step === 2 && k === 'Backspace' && e.target === input && !title) { e.preventDefault(); goStep(1); }
			return;
		}
		if (k === 'Enter' && e.target instanceof HTMLButtonElement) return;
		if (step === 0 && /^\d$/.test(k)) { typed = (typed + k).slice(-4); length = Number(typed); }
		else if (step === 0 && k === 'Backspace') { typed = typed.slice(0, -1); length = Number(typed); }
		else if (step === 0 && k === 'Enter') next();
		else if (step === 1 && /^[a-z]$/i.test(k) && k.toLowerCase().charCodeAt(0) - 97 < palette.length) choose(k.toLowerCase().charCodeAt(0) - 97);
		else if (step === 1 && ['ArrowDown', 'ArrowRight', 'ArrowLeft', 'ArrowUp'].includes(k)) {
			const count = palette.length;
			const offset = k === 'ArrowDown' ? 2 : k === 'ArrowUp' ? -2 : k === 'ArrowRight' ? 1 : -1;
			categoryIndex = (categoryIndex + offset + count) % count;
		}
		else if (step === 1 && k === 'Enter') choose(categoryIndex);
		else if (step === 2 && k.length === 1 && k !== ' ') { input?.focus(); return; }
		else if (step === 3 && /^\d$/.test(k)) score = Number(k) || 10;
		else if (step === 3 && k === 'Enter') void save(score);
		else if (step > 0 && k === 'Backspace') goStep(step - 1);
		else return;
		e.preventDefault();
	}
</script>
<svelte:window onkeydown={keyboard}/>
<div class="capture">
	<div class="steps">{#each STEPS as label, i}<button disabled={busy || i >= step} aria-current={i === step ? 'step' : undefined} class:on={i === step} class:past={i < step} onclick={() => goStep(i)}>{label}</button>{/each}</div>
	<div class="preview" tabindex="-1" bind:this={preview}>
		<span>{start}{endText ? ' → ' + endText : ''}{finish >= 1440 ? ' 次日' : ''}</span>
		<small>{length ? duration(length) : '选择时长'}{step >= 1 ? ' · ' + cat.name : ''}</small>
	</div>
	{#if offline}<div class="notice" role="status">已离线，可以继续填写，联网后再保存。</div>{/if}
	{#key step}<div class="step-body">
	{#if step === 0}
		<div class="times">
			<label>开始时间<input type="time" bind:value={start}/></label>
			<label>结束时间<input type="time" value={endText} onchange={(e) => setEnd(e.currentTarget.value)}/></label>
		</div>
		<div class="chips">{#each chips as c (c.label)}<button class:selected={length === c.minutes} onclick={() => pick(c.minutes)}>{c.label}</button>{/each}</div>
		{#if fine}<small class="tip">也可以直接敲分钟数，回车继续</small>{/if}
		<div class="sheet-foot">
			<button class="btn ghost sm" title="忘了记或不想记：占住这段，但不计入统计" disabled={busy || offline || !(begin >= slot.start && begin < slot.end) || (length > 0 && !valid)}
				onclick={() => skip(begin, length ? finish : slot.end)}>略过{length ? '这段' : '到 ' + clock(slot.end)}</button>
			<button class="btn sm grow" disabled={!valid} onclick={next}>下一步</button>
		</div>
	{:else if step === 1}
		<div class="palette">{#each palette as c, i}<button class:selected={categoryIndex === i} onclick={() => choose(i)}><i style:background={c.color}></i><span>{c.name}</span>{#if fine && i < 26}<kbd>{String.fromCharCode(65 + i)}</kbd>{/if}</button>{/each}</div>
	{:else if step === 2}
		<form onsubmit={(e) => { e.preventDefault(); named(title); }}>
			<input bind:this={input} aria-label="事件名" placeholder="做了什么？" enterkeyhint="next" bind:value={title} maxlength="500"/>
			<button class="btn sm" disabled={!title.trim()}>下一步</button>
		</form>
		{#if history !== null}
			<div class="chips">{#each suggestions as name (name)}<button onclick={() => named(name)}>{name}</button>{/each}</div>
			{#if tasks.length}<small>关联待办</small><div class="chips">{#each tasks as t (t.id)}<button class="task" onclick={() => named(t.title, t.id)}>{t.title}</button>{/each}</div>{/if}
		{:else}<small role="status">正在读取常用事件…</small>{/if}
	{:else}
		<strong class="named">{title}</strong><small>这段时间有多快乐？点一下就保存</small>
		<div class="scores">{#each Array.from({ length: 10 }, (_, i) => i + 1) as n}<button disabled={busy || offline} class:selected={score === n} onclick={() => save(n)}>{n}</button>{/each}</div>
		<div class="sheet-foot"><button class="btn ghost sm block" disabled={busy || offline} onclick={() => save(score)}>{score === null ? '跳过评分，保存' : '保存 ' + score + ' 分'}</button></div>
	{/if}
	</div>{/key}
	{#if err}<div role="alert" class="notice warn">{err}</div>{/if}
</div>
<style>
	.capture { min-height: min(330px, 60dvh); display: flex; flex-direction: column; gap: 14px; }
	.step-body { display: grid; align-content: start; gap: 12px; }
	@media (prefers-reduced-motion: no-preference) { .step-body { animation: rise var(--dur) var(--ease) both; } }
	.steps, .chips, form { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
	.steps { background: var(--soft); border-radius: 999px; gap: 0; padding: 3px; flex-wrap: nowrap; }
	.steps button { flex: 1; min-height: 34px; border-radius: 999px; font-size: 13px; color: var(--muted); transition: background-color var(--dur-fast), color var(--dur-fast); }
	.steps .past { color: var(--ink); }
	.steps .on { background: var(--ink); color: var(--on-ink); font-weight: 500; }
	.preview { display: grid; gap: 2px; outline: 0; }
	.preview span { font-size: 24px; font-variant-numeric: tabular-nums; letter-spacing: -.01em; }
	.preview small { overflow-wrap: anywhere; }
	small, kbd { color: var(--muted); font-size: 13px; }
	.tip { margin-top: -4px; }
	.grow { flex: 1; }
	.named { font-weight: 500; font-size: 17px; overflow-wrap: anywhere; margin-bottom: -6px; }
	.times { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
	label { display: grid; gap: 4px; font-size: 13px; color: var(--muted); }
	input { width: 100%; min-width: 0; border: 1px solid var(--line); border-radius: var(--r-sm); min-height: 44px; background: var(--soft); padding: 5px 12px; font-size: 16px; color: var(--ink); outline: none; }
	input:focus { border-color: var(--ink); background: var(--card); }
	form input { flex: 1; }
	.scores, .palette { display: grid; gap: 6px; }
	.scores { grid-template-columns: repeat(5, 1fr); } .palette { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	.scores button, .chips button, .palette button { min-height: 44px; background: var(--soft); border-radius: var(--r-sm); border: 1px solid var(--line); transition: border-color var(--dur-fast), background-color var(--dur-fast); }
	.chips button, .scores button { border-radius: 999px; } .chips button { padding: 4px 14px; max-width: 100%; overflow-wrap: anywhere; font-size: 14px; }
	.chips .task { background: var(--pink-soft); border-color: var(--pink-line); }
	.palette .selected, .scores .selected, .chips .selected { border-color: var(--ink); background: var(--card); box-shadow: inset 0 0 0 1px var(--ink); }
	.step-body button:disabled { opacity: .45; cursor: default; }
	@media (hover: hover) { .step-body button:not(.btn):not(:disabled):hover { border-color: var(--ink); } }
	.palette button { display: flex; align-items: center; gap: 8px; text-align: left; padding: 8px 10px; font-size: 14px; }
	.palette span { min-width: 0; }
	i { width: 12px; height: 12px; border-radius: 50%; flex: none; } kbd { margin-left: auto; font-family: inherit; font-size: 12px; }
</style>
