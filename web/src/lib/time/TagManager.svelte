<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { errorText } from '#lib/api.ts';
	import Sheet from '#lib/Sheet.svelte';
	import { cachedConfig, loadConfig } from './cache.ts';
	import { compareTagNames, matchesTag, TAG_LABELS, time, type Tag, type TagUsage } from './client.ts';

	let { loadInitialConfig }: { loadInitialConfig: typeof loadConfig } = $props();
	const kinds = ['person', 'place'] as const;
	const pageSize = 36;
	let tags = $state.raw<Tag[] | null>(null), usage = $state.raw<TagUsage>({});
	let kind = $state<Tag['kind']>('person'), query = $state(''), sort = $state('usage');
	let archived = $state(false), limit = $state(pageSize);
	let loadError = $state(''), message = $state('');
	let editor = $state<{ tag: Tag | null } | null>(null);
	let name = $state(''), description = $state(''), error = $state(''), busy = $state(false);
	let self = $state(false);
	let input = $state<HTMLInputElement>();

	const label = $derived(TAG_LABELS[kind]);
	const matches = $derived((tags ?? []).filter(tag => tag.kind === kind && Boolean(tag.archived) === archived && matchesTag(tag, query.trim().toLowerCase()))
		.sort((a, b) => (sort === 'usage' ? count(b) - count(a) : 0) || compareTagNames(a, b)));
	const dirty = $derived(self !== Boolean(editor?.tag?.self) || name !== (editor?.tag?.name ?? '') || description !== (editor?.tag?.description ?? ''));
	const count = (tag: Tag) => usage[tag.id] ?? 0;

	async function load(fetchConfig = loadConfig) {
		try {
			const config = await fetchConfig();
			if (!config) return;
			tags = config.tags;
			usage = config.tag_usage ?? {};
			loadError = '';
		} catch (e) { loadError = errorText(e); }
	}
	onMount(() => {
		const config = cachedConfig();
		if (config) { tags = config.tags; usage = config.tag_usage ?? {}; }
		void load(loadInitialConfig);
	});

	async function edit(tag: Tag | null) {
		self = Boolean(tag?.self);
		name = tag?.name ?? '';
		description = tag?.description ?? '';
		message = error = '';
		editor = { tag };
		await tick();
		input?.focus();
	}
	async function save(archive?: boolean) {
		if (!editor || busy || !name.trim()) return;
		const { tag } = editor;
		const nextName = name.trim(), nextDescription = description.trim();
		busy = true;
		error = '';
		try {
			if (tag) {
				const archived = archive ?? Boolean(tag.archived);
				const changedSelf = kind === 'person' && self !== Boolean(tag.self) ? self : undefined;
				await time.editTag(tag, nextName, nextDescription, archived, changedSelf);
				tags = (tags ?? []).map(item => {
					if (item.id === tag.id) return { ...item, name:nextName, description:nextDescription, archived, self };
					return changedSelf && item.self ? { ...item, self:false } : item;
				});
				message = archive === undefined ? '标签已更新' : archive ? '标签已归档' : '标签已恢复';
			} else {
				const created = await time.createTag(kind, nextName, nextDescription, kind === 'person' ? self : undefined);
				tags = [...(tags ?? []).map(t => created.self && t.self ? { ...t, self:false } : t), created];
				query = '';
				archived = false;
				message = `已新增${label}`;
			}
			editor = null;
			void load();
		} catch (e) { error = errorText(e); }
		finally { busy = false; }
	}
</script>

<section class="card stack" aria-labelledby="tag-heading">
	<header>
		<h2 class="h2" id="tag-heading">管理人物与地点</h2>
		{#if tags}<button class="btn ghost sm" onclick={() => edit(null)}><span aria-hidden="true">＋</span> 新增{label}</button>{/if}
	</header>
	{#if tags}
		<div class="seg" role="group" aria-label="标签类型">
			{#each kinds as option (option)}<button aria-pressed={kind === option} onclick={() => { kind = option; query = ''; limit = pageSize; }}>{TAG_LABELS[option]}</button>{/each}
		</div>
		<div class="filters">
			<input type="search" aria-label={'搜索' + label} placeholder={'搜索' + label} bind:value={query} oninput={() => limit = pageSize}/>
			<select aria-label="排序标签" bind:value={sort} onchange={() => limit = pageSize}>
				<option value="usage">按使用次数</option><option value="name">按名称</option>
			</select>
		</div>
		<div class="status-line">
			<span class="label">{matches.length} 个{label}</span>
			<button class="filter" aria-pressed={archived} onclick={() => { archived = !archived; limit = pageSize; }}>已归档</button>
		</div>
		{#if matches.length}
			<div class="tags">
				{#each matches.slice(0, limit) as tag (tag.id)}
					<button class="tag" aria-haspopup="dialog" onclick={() => edit(tag)}><span>{tag.name}{tag.self ? ' · 自己' : ''}</span><small aria-label={`${count(tag)} 次使用`}>{count(tag)}</small></button>
				{/each}
			</div>
			{#if matches.length > limit}<button class="btn ghost sm" onclick={() => limit += pageSize}>显示更多</button>{/if}
		{:else}<p class="label empty">{query.trim() ? '没有匹配的结果' : `暂无${archived ? '已归档的' : ''}${label}`}</p>{/if}
	{:else if !loadError}<p class="label empty" role="status">正在读取人物与地点…</p>{/if}
	{#if loadError}<div class="notice warn" role="alert">{loadError} <button onclick={() => load()}>重试</button></div>{/if}
	{#if message}<div class="notice ok" role="status">{message}</div>{/if}
</section>

{#if editor}
	<Sheet title={(editor.tag ? '编辑' : '新增') + label} locked={busy} {dirty} close={() => editor = null}>
		<form class="stack editor" onsubmit={event => { event.preventDefault(); void save(); }}>
			<label class="field"><span class="label">名称</span><input bind:this={input} bind:value={name} maxlength="80" required disabled={busy}/></label>
			<label class="field"><span class="label">描述</span><textarea bind:value={description} maxlength="500" rows="3" disabled={busy}></textarea></label>
			{#if kind === 'person'}<label><input class="self" type="checkbox" bind:checked={self}/> 这是我</label>{/if}
			{#if editor.tag}<p class="label empty">{count(editor.tag)} 次使用{editor.tag.archived ? ' · 已归档' : ''}</p>{/if}
			{#if error}<div class="notice warn" role="alert">{error}</div>{/if}
			<div class="sheet-foot">
				{#if editor.tag}<button class="btn ghost sm" type="button" disabled={busy || dirty} onclick={() => save(!editor?.tag?.archived)}>{editor.tag.archived ? '恢复' : '归档'}</button>{/if}
				<button class="btn sm grow" disabled={busy || !name.trim()}>保存标签</button>
			</div>
		</form>
	</Sheet>
{/if}

<style>
	header, .status-line { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
	h2, .empty { margin: 0; }
	.seg { align-self: start; }
	.filters { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
	input, select, textarea { width: 100%; min-width: 0; min-height: 44px; padding: 8px 12px; font: inherit; font-size: 16px; color: var(--ink); background: var(--soft); border: 1px solid var(--line); border-radius: var(--r-sm); }
	.self { width:auto; min-height:0; }
	textarea { resize: vertical; }
	.tags { display: flex; gap: 8px; flex-wrap: wrap; }
	.tag, .filter { border: 1px solid var(--line); border-radius: 999px; font-size: 14px; }
	.tag { display: flex; align-items: center; gap: 8px; max-width: 100%; min-height: 44px; padding: 5px 13px; background: var(--soft); text-align: start; }
	.tag span { overflow-wrap: anywhere; }
	.tag small { color: var(--muted); font-variant-numeric: tabular-nums; }
	.filter { min-height: 36px; padding: 4px 10px; color: var(--muted); }
	.filter[aria-pressed=true] { background: var(--ink); border-color: var(--ink); color: var(--on-ink); }
	.grow { flex: 1; }
	.btn:disabled { opacity: .45; }
	@media (hover: hover) { .tag:hover { border-color: var(--ink); } }
</style>
