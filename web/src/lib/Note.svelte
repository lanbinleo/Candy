<script lang="ts">
	import { tick, onDestroy } from 'svelte';
	import { Selection } from 'prosemirror-state';
	import type { EditorView } from 'prosemirror-view';
	import { preview, mountNote, format, safeLink } from './notes.ts';
	import { toast } from './toast.svelte.ts';

	let {
		value,
		change,
		back,
		readonly = false,
		add = false
	}: {
		value: string | null;
		change: (text: string) => void;
		back?: () => void;
		readonly?: boolean;
		add?: boolean;
	} = $props();
	let host = $state<HTMLDivElement>()!;
	let box = $state<HTMLDivElement>()!;
	let view: EditorView | undefined;
	let editing = $state(false),
		selected = $state(false),
		linking = $state(false),
		url = $state('');
	let position = $state('');
	const tools = [
		['strong', '粗体', 'B'],
		['em', '斜体', 'I'],
		['strike', '删除线', 'S'],
		['code', '行内代码', '<>'],
		['link', '链接', '↗']
	] as const;

	function selection(v: EditorView) {
		selected = !v.state.selection.empty;
		if (selected) {
			const rect = v.coordsAtPos(v.state.selection.from);
			position =
				'top:' +
				Math.max(4, rect.top - 46) +
				'px;left:' +
				Math.max(4, Math.min(innerWidth - 216, rect.left - 60)) +
				'px';
		}
	}
	export function exit(returnFocus = true) {
		view?.destroy();
		view = undefined;
		editing = false;
		selected = linking = false;
		if (returnFocus) back?.();
	}
	function link() {
		if (!view) return;
		url =
			view.state.doc
				.resolve(view.state.selection.from)
				.marks()
				.find((m) => m.type.name === 'link')?.attrs.href ?? 'https://';
		linking = true;
		void tick().then(() => box?.querySelector('input')?.focus());
	}
	export async function edit(x?: number, y?: number) {
		if (readonly) return;
		if (view) return view.focus();
		editing = true;
		await tick();
		if (!host || !editing) return;
		view = mountNote(host, value ?? '', change, exit, link, selection, () => toast.show('备注最多 5000 字符'));
		if (x !== undefined && y !== undefined) {
			const pos = view.posAtCoords({ left: x, top: y });
			if (pos) view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(pos.pos))));
		}
	}
	onDestroy(() => view?.destroy());
</script>

{#if editing}
	<div
		class="note editing"
		bind:this={box}
		onfocusout={() => {
			void tick().then(() => {
				if (editing && !box?.contains(document.activeElement)) exit(false);
			});
		}}
	>
		<div bind:this={host}></div>
		{#if linking}
			<form
				onsubmit={(e) => {
					e.preventDefault();
					if (view && safeLink(url)) {
						linking = false;
						format(view, 'link', url);
					}
				}}
			>
				<input
					type="url"
					aria-label="链接地址"
					bind:value={url}
					onkeydown={(e) => {
						if (e.key === 'Escape') {
							e.preventDefault();
							e.stopPropagation();
							linking = false;
							view?.focus();
						}
					}}
				/>
				<button disabled={!safeLink(url)}>应用</button>
				<button
					type="button"
					onclick={() => {
						linking = false;
						view?.focus();
					}}>取消</button
				>
			</form>
		{:else}
			<div class="tools" class:selected style={position}>
				{#each tools as [mark, label, symbol]}
					<button
						type="button"
						aria-label={label}
						title={label}
						onmousedown={(e) => e.preventDefault()}
						onclick={() => {
							if (mark === 'link') link();
							else if (view) format(view, mark);
						}}>{symbol}</button
					>
				{/each}
				<button class="finish" type="button" onmousedown={(e) => e.preventDefault()} onclick={() => exit()}
					>完成</button
				>
			</div>
		{/if}
	</div>
{:else if value}
	<div
		class="note"
		role="button"
		aria-label="编辑备注"
		aria-disabled={readonly}
		tabindex={readonly ? -1 : 0}
		onclick={(e) => {
			if (!(e.target as Element).closest('a')) void edit(e.clientX, e.clientY);
		}}
		onkeydown={(e) => {
			if (e.key === 'Enter' && e.currentTarget === e.target) void edit();
		}}
		use:preview={value}
	></div>
{:else if add}
	<button class="add-note" type="button" onclick={() => edit()}>＋ 添加备注</button>
{/if}

<style>
	.note {
		color: color-mix(in srgb, var(--ink) 45%, var(--muted));
		font-size: 15px;
		line-height: 1.55;
		overflow-wrap: anywhere;
		cursor: text;
		min-width: 0;
		padding: 2px 0 6px;
	}
	.editing {
		color: var(--ink);
	}
	.note :global(.ProseMirror) {
		outline: none;
		min-height: 1.6em;
		caret-color: var(--pink-ink);
	}
	.note :global(.ProseMirror > p:only-child:has(> br:only-child)::before) {
		content: '添加备注…';
		color: var(--muted);
		position: absolute;
		pointer-events: none;
	}
	.note :global(:is(p, ol, ul, pre, blockquote)) {
		margin: 0;
	}
	.note :global(:is(ol, ul)) {
		padding: 0;
		list-style: none;
	}
	.note :global(li) {
		position: relative;
		padding-left: 1.65em;
	}
	.note :global(ol:has(> li:nth-child(10)) > li) {
		padding-left: 2.2em;
	}
	.note :global(li::before) {
		position: absolute;
		left: 0;
		content: '•';
	}
	.note :global(ol > li::before) {
		content: counter(list-item) '.';
	}
	.note :global(a) {
		color: var(--pink-ink);
		text-decoration: underline;
	}
	.note :global(blockquote) {
		padding-left: 0.8em;
		border-left: 2px solid var(--line);
	}
	.note :global(code) {
		background: var(--soft);
		border-radius: 4px;
		padding: 1px 3px;
		font-size: 0.92em;
	}
	.note :global(pre) {
		white-space: pre-wrap;
	}
	.add-note {
		color: var(--muted);
		text-align: left;
		padding: 8px 0;
	}
	.tools,
	form {
		display: flex;
		gap: 2px;
		padding: 4px;
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 12px;
		box-shadow: 0 4px 18px var(--shadow);
	}
	.tools {
		display: none;
		position: fixed;
		z-index: 30;
	}
	.tools.selected {
		display: flex;
	}
	button {
		border-radius: 8px;
		padding: 5px 9px;
		min-width: 36px;
	}
	button:hover {
		background: var(--soft);
	}
	form input {
		flex: 1;
		min-width: 0;
		background: var(--soft);
		border: none;
		border-radius: 6px;
	}
	.finish {
		display: none;
	}
	@media (max-width: 599px), (pointer: coarse) {
		.tools {
			display: flex;
			position: sticky;
			bottom: 0;
			justify-content: space-between;
			flex-wrap: wrap;
			top: auto !important;
			left: auto !important;
		}
		.finish {
			display: block;
			color: var(--pink-ink);
		}
		.tools button {
			min-height: 38px;
		}
	}
</style>
