<script lang="ts">
	// 设置页 · 日迹分类：列表 + 弹层编辑。内置分类可改名、颜色、默认时间用途、常用事件；自建分类另可选三原色、停用、删除。
	import { onMount } from 'svelte';
	import { ApiError, errorText } from '#lib/api.ts';
	import Sheet from '#lib/Sheet.svelte';
	import { toast } from '#lib/toast.svelte.ts';
	import { cachedConfig, loadConfig } from './cache.ts';
	let { loadInitialConfig }: { loadInitialConfig: typeof loadConfig } = $props();
	import { BUCKETS, time, type Bucket, type Category, type CategoryInput } from './client.ts';

	const SWATCHES = ['#4A90E2', '#F5B74F', '#E86A58', '#82AC89', '#EB9654', '#A38AC4', '#5BB5B0', '#E57FA8', '#8D99AE', '#C9A27E', '#E5E7EB', '#D93848'];
	const MIXES: { label: string; weights: number[] }[] = [
		{ label: '不参与', weights: [0, 0, 0] }, { label: '成长', weights: [1, 0, 0] }, { label: '联结', weights: [0, 1, 0] }, { label: '身体', weights: [0, 0, 1] },
		{ label: '成长 + 联结', weights: [.5, .5, 0] }, { label: '联结 + 身体', weights: [0, .5, .5] }, { label: '成长 + 身体', weights: [.5, 0, .5] }
	];
	const mixLabel = (w: number[]) => MIXES.find((m) => m.weights.every((v, i) => Math.abs(v - w[i]) < 1e-6))?.label ?? '自定义';

	let list = $state<Category[] | null>(null);
	let error = $state('');
	let editing = $state<{ id: string | null; base: Category | null } | null>(null);
	let form = $state<CategoryInput & { weights: number[]; archived: boolean }>({ name: '', color: SWATCHES[0], bucket: 'discretionary', titles: [], weights: [0, 0, 0], archived: false });
	let original = '';
	let newTitle = $state('');
	let busy = $state(false), formError = $state(''), confirmDelete = $state(false);
	const dirty = $derived(!!editing && (Boolean(newTitle.trim()) || JSON.stringify(form) !== original));
	const visible = $derived((list ?? []).filter((c) => !c.system));

	async function load(fetchConfig = loadConfig) {
		try {
			const conf = await fetchConfig();
			if (conf) list = conf.categories;
			error = '';
		} catch (e) { error = errorText(e); }
	}
	onMount(() => {
		list = cachedConfig()?.categories ?? null;
		void load(loadInitialConfig);
	});

	function open(c: Category | null) {
		form = c ? { name: c.name, color: c.color, bucket: c.bucket, titles: [...c.titles], weights: [...c.weights], archived: c.archived }
			: { name: '', color: SWATCHES[(visible.length) % SWATCHES.length], bucket: 'discretionary', titles: [], weights: [0, 0, 0], archived: false };
		original = JSON.stringify(form);
		newTitle = ''; formError = ''; confirmDelete = false;
		editing = { id: c?.id ?? null, base: c };
	}
	const close = () => { if (!busy) editing = null; };

	function addTitle() {
		const t = newTitle.trim();
		if (t && !form.titles.includes(t) && form.titles.length < 20) form.titles = [...form.titles, t];
		newTitle = '';
	}

	async function run(action: () => Promise<unknown>, message: string) {
		if (busy) return;
		busy = true; formError = '';
		try {
			await action();
			original = JSON.stringify(form);
			editing = null;
			toast.show(message, null, 2400);
			await load();
		} catch (e) {
			formError = e instanceof ApiError && e.status === 409 ? e.message : errorText(e);
		} finally { busy = false; }
	}
	function save() {
		addTitle();
		const input: CategoryInput = { name: form.name.trim(), color: form.color, bucket: form.bucket, titles: form.titles };
		if (!editing?.base?.builtin) Object.assign(input, { weights: form.weights, archived: form.archived });
		const id = editing?.id;
		void run(() => id ? time.saveCategory(id, input) : time.addCategory(input), id ? '分类已保存' : '已新增分类');
	}
	function remove() {
		if (!editing?.id) return;
		if (!confirmDelete) { confirmDelete = true; return; }
		const id = editing.id, builtin = editing.base?.builtin;
		void run(() => time.removeCategory(id), builtin ? '已恢复默认' : '分类已删除');
	}
</script>

<section class="card stack" aria-label="日迹分类">
	<div class="head"><h2 class="h2">日迹分类</h2><button class="btn ghost sm" disabled={!list} onclick={() => open(null)}>新增分类</button></div>
	<p class="label">快录时可选的分类。默认时间用途决定这类时间在统计里算可支配、必要事务、睡眠还是被偷走；单段记录仍可在复盘里单独改。</p>
	{#if list}
		<div class="list">
			{#each visible as c (c.id)}
				<button class="item" class:off={c.archived} onclick={() => open(c)}>
					<i style:background={c.color}></i>
					<span><strong>{c.name}</strong><small>{BUCKETS[c.bucket]} · 三原色 {mixLabel(c.weights)}{c.titles.length ? ' · ' + c.titles.length + ' 个常用事件' : ''}{c.archived ? ' · 已停用' : ''}</small></span>
					<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>
				</button>
			{/each}
		</div>
	{:else if !error}<p class="label">正在读取分类…</p>{/if}
	{#if error}<div class="notice warn" role="alert">{error} <button onclick={() => load()}>重试</button></div>{/if}
</section>

{#if editing}
	<Sheet title={editing.id ? '编辑分类' : '新增分类'} {close} {dirty} locked={busy}>
		<form class="form" onsubmit={(e) => { e.preventDefault(); save(); }}>
			<label>名称<input bind:value={form.name} maxlength="40" placeholder="比如：练琴" required/></label>

			<div class="group" role="group" aria-label="颜色">
				<span>颜色</span>
				<div class="swatches">
					{#each SWATCHES as s}<button type="button" class="swatch" style:background={s} aria-label={'颜色 ' + s} aria-pressed={form.color.toLowerCase() === s.toLowerCase()} onclick={() => (form.color = s)}></button>{/each}
					<label class="swatch custom" title="自选颜色" style:background={SWATCHES.some((s) => s.toLowerCase() === form.color.toLowerCase()) ? undefined : form.color}>
						<input type="color" aria-label="自选颜色" bind:value={form.color}/>
						<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
					</label>
				</div>
			</div>

			<div class="group" role="group" aria-label="默认时间用途">
				<span>默认时间用途</span>
				<div class="seg grid4">{#each Object.entries(BUCKETS) as [id, name]}<button type="button" aria-pressed={form.bucket === id} onclick={() => (form.bucket = id as Bucket)}>{name}</button>{/each}</div>
			</div>

			{#if editing.base?.builtin}
				<p class="label">三原色：{mixLabel(form.weights)}（内置分类固定，用于混色和三原色统计）</p>
			{:else}
				<label>三原色归属
					<select value={mixLabel(form.weights)} onchange={(e) => (form.weights = [...MIXES.find((m) => m.label === e.currentTarget.value)!.weights])}>
						{#each MIXES as m}<option value={m.label}>{m.label}</option>{/each}
					</select>
				</label>
			{/if}

			<div class="group" role="group" aria-label="常用事件">
				<span>常用事件<small>快录时作为候选，最多 20 个</small></span>
				{#if form.titles.length}
					<div class="titles">{#each form.titles as t (t)}<span class="title-chip">{t}<button type="button" aria-label={'移除 ' + t} onclick={() => (form.titles = form.titles.filter((v) => v !== t))}>×</button></span>{/each}</div>
				{/if}
				<div class="add">
					<input aria-label="新增常用事件" placeholder="输入后回车添加" bind:value={newTitle} maxlength="80"
						onkeydown={(e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addTitle(); } }}/>
					<button type="button" class="btn ghost sm" disabled={!newTitle.trim()} onclick={addTitle}>添加</button>
				</div>
			</div>

			{#if editing.id && !editing.base?.builtin}
				<label class="toggle"><input type="checkbox" bind:checked={form.archived}/><span>停用<small>不再出现在快录里，已有记录照常显示和统计</small></span></label>
			{/if}

			{#if formError}<div class="notice warn" role="alert">{formError}</div>{/if}
			<div class="sheet-foot">
				{#if editing.id}
					<button type="button" class="danger" disabled={busy} onclick={remove} onblur={() => (confirmDelete = false)}>
						{editing.base?.builtin ? (confirmDelete ? '确认恢复默认' : '恢复默认') : (confirmDelete ? '确认删除' : '删除')}
					</button>
				{/if}
				<button class="btn sm grow" disabled={busy || !form.name.trim()}>保存</button>
			</div>
		</form>
	</Sheet>
{/if}

<style>
	.head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
	.head h2 { margin: 0; }
	p { margin: 0; }
	.list { display: grid; }
	.item { display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 6px 0; text-align: left; border-top: 1px solid var(--line); }
	.item i { width: 14px; height: 14px; border-radius: 50%; flex: none; box-shadow: inset 0 0 0 1px #0000001a; }
	.item span { flex: 1; min-width: 0; display: grid; gap: 2px; }
	.item strong { font-weight: 500; font-size: 15px; overflow-wrap: anywhere; }
	.item small { font-size: 12px; color: var(--muted); }
	.item svg { color: var(--muted); flex: none; }
	.item.off strong { color: var(--muted); }
	@media (hover: hover) { .item:hover strong { text-decoration: underline; text-underline-offset: 3px; } }

	.form { display: grid; gap: 16px; }
	label, .group { display: grid; gap: 6px; font-size: 13px; color: var(--muted); min-width: 0; }
	.group > span { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
	.group small { font-size: 12px; }
	input:not([type=color]):not([type=checkbox]), select { width: 100%; min-width: 0; min-height: 44px; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--soft); padding: 0 12px; font: inherit; font-size: 16px; color: var(--ink); outline: none; }
	input:focus-visible, select:focus-visible { border-color: var(--ink); background: var(--card); }
	.swatches { display: flex; flex-wrap: wrap; gap: 8px; }
	.swatch { width: 34px; height: 34px; border-radius: 50%; box-shadow: inset 0 0 0 1px #0000001f; position: relative; display: grid; place-items: center; cursor: pointer; }
	.swatch[aria-pressed=true] { outline: 2px solid var(--ink); outline-offset: 2px; }
	.custom { background: conic-gradient(#E86A58, #F5B74F, #82AC89, #4A90E2, #A38AC4, #E86A58); color: #fff; }
	.custom input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
	.custom:has(input:focus-visible) { outline: 2px solid var(--ink); outline-offset: 2px; }
	.grid4 { display: grid; grid-template-columns: repeat(4, 1fr); width: 100%; }
	.grid4 button { padding: 0 4px; color: var(--ink); }
	.grid4 [aria-pressed=true] { color: var(--on-ink); }
	.titles { display: flex; flex-wrap: wrap; gap: 6px; }
	.title-chip { display: inline-flex; align-items: center; gap: 2px; max-width: 100%; overflow-wrap: anywhere; padding-left: 12px; min-height: 36px; border-radius: 999px; background: var(--soft); border: 1px solid var(--line); color: var(--ink); font-size: 14px; }
	.title-chip button { flex: none; width: 32px; height: 34px; color: var(--muted); font-size: 16px; }
	.add { display: flex; gap: 8px; }
	.add input { flex: 1; }
	.toggle { display: flex; align-items: flex-start; gap: 10px; color: var(--ink); font-size: 15px; cursor: pointer; }
	.toggle input { width: 20px; height: 20px; margin: 2px 0 0; accent-color: var(--ink); flex: none; }
	.toggle span { display: grid; gap: 2px; } .toggle small { color: var(--muted); font-size: 12px; }
	.danger { min-height: 44px; padding: 0 8px; color: var(--danger); font-size: 14px; flex: none; }
	.grow { flex: 1; }
</style>
