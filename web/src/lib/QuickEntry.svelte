<script lang="ts">
	import { scoped, account, enabled } from '#lib/account.svelte.ts';
	import { untrack } from 'svelte';
	import VoiceInput from './VoiceInput.svelte';
	import Note from './Note.svelte';
	import { store } from './store.svelte.ts';
	import { capture } from './capture.ts';
	import { toast } from './toast.svelte.ts';

	let {
		placeholder,
		date = null,
		desktop = false,
		smart = true,
		remember = false,
		submitted,
		browse
	}: {
		placeholder: string;
		date?: string | null;
		desktop?: boolean;
		smart?: boolean;
		remember?: boolean;
		submitted?: (keep: boolean) => void;
		browse?: () => void;
	} = $props();
	const key = scoped('candy-capture-draft');
	function restore() {
		try {
			return JSON.parse(localStorage.getItem(key) ?? '{}') ?? {};
		} catch {
			return {};
		}
	}
	const draft = untrack(() => (desktop && remember ? restore() : {}));
	let text = $state<string>(draft.text ?? ''),
		note = $state<string>(draft.note ?? ''),
		ignored = $state<string[]>(draft.ignored ?? []);
	let input: HTMLInputElement,
		editor: Note,
		caret = 0;
	const result = $derived(capture(text, store.clock, date, ignored, smart, enabled('reminders')?account.defaultTime:null));
	$effect(() => {
		if (!desktop) return;
		try {
			if (remember && (text || note)) localStorage.setItem(key, JSON.stringify({ text, note, ignored }));
			else localStorage.removeItem(key);
		} catch {
			toast.show('本机空间不足，草稿仅暂存在此窗口');
		}
	});
	export function focus() {
		input.focus();
	}
	export function clear() {
		editor?.exit(false);
		text = note = '';
		ignored = [];
	}
	function add(keep = false) {
		if (!result.title) return;
		if (result.title.length > 500) return toast.show('标题最多 500 字');
		const { title, tier, due_time, due_date, remind_at } = result;
		if (result.warning) {toast.show(result.warning);return;}
		if (store.add(title, null, { tier, due_date, due_time, remind_at, note, requireQueue: desktop })) {
			clear();
			focus();
			submitted?.(keep);
		} else toast.show('未创建任务，本地待同步队列无法保存，请释放空间后重试');
	}
	function edit() {
		caret = input.selectionStart ?? text.length;
		void editor.edit();
	}
	function back() {
		focus();
		input.setSelectionRange(caret, caret);
	}
	function keydown(e: KeyboardEvent) {
		if (e.isComposing) return;
		if (e.key === 'Enter') {
			e.preventDefault();
			if (e.shiftKey) edit();
			else add(e.ctrlKey);
		}
		if (e.key === 'ArrowDown' && browse) {
			e.preventDefault();
			browse();
		}
	}
</script>

<div class="quick-entry">
	<input
		bind:this={input}
		data-testid="quick-add"
		{placeholder}
		aria-label={placeholder}
		value={text}
		oninput={(e) => {
			text = e.currentTarget.value;
			ignored = ignored.filter((key) => result.seen.includes(key));
		}}
		onkeydown={keydown}
	/>
	{#if !desktop}
		<button class="write" aria-label="添加备注" title="添加备注 · Shift+Enter" onclick={edit}>
			<svg
				width="20"
				height="20"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="1.7"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
				><path
					d="M5 3h14a2 2 0 0 1 2 2v10l-6 6H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z M15 21v-6h6 M8 8h8 M8 12h5"
				/></svg
			>
		</button>
		<VoiceInput defaultDueDate={date} />
	{/if}
	<button
		class="submit"
		data-testid="quick-submit"
		disabled={!result.title}
		onclick={() => add()}
		aria-label="添加"
	>
		<svg
			viewBox="0 0 24 24"
			width="22"
			height="22"
			fill="none"
			stroke="currentColor"
			stroke-width="2.4"
			stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg
		>
	</button>
</div>
{#if result.warning}<div class="label" role="status">{result.warning}</div>{/if}
{#if result.tags.length}
	<div class="tags">
		{#each result.tags as tag}
			<button
				aria-label={'取消识别 ' + tag.label}
				onclick={() => {
					ignored = [...ignored, tag.key];
					focus();
				}}>{tag.label} ×</button
			>
		{/each}
	</div>
{/if}
<div class="extra"><Note bind:this={editor} value={note} change={(v) => (note = v)} {back} /></div>

<style>
	.write {
		width: 38px;
		height: 44px;
		display: grid;
		place-items: center;
		color: var(--muted);
	}
	.write:hover {
		color: var(--pink-ink);
	}
	.tags {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}
	.tags button {
		border-radius: 30px;
		background: var(--pink-soft);
		color: var(--pink-ink);
		padding: 5px 12px;
		font-size: 13px;
	}
	.extra {
		padding: 0 16px;
	}
	.extra:empty {
		display: none;
	}
</style>
