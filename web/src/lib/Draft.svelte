<script lang="ts">
	// 草稿输入行：Enter 提交并继续下一条，Tab 缩进为子任务，Shift+Tab 反缩进，Esc 退出
	import { store } from './store.svelte.ts';
	import { setKidsHidden, ui, type Draft } from './ui.svelte.ts';

	let { depth }: { depth: number } = $props();
	let input = $state<HTMLInputElement>();
	let owner: Draft | null = null;

	$effect(() => {
		owner = ui.draft;
		if (owner) input?.focus();
	});

	function onkey(e: KeyboardEvent) {
		const d = ui.draft;
		if (!d || e.isComposing) return;
		if (e.key === 'Enter') {
			e.preventDefault();
			if (!d.text.trim()) {
				ui.draft = null;
				return;
			}
			const nid = store.add(d.text, d.parent, { after: d.after });
			if (nid) ui.draft = { parent: d.parent, after: nid, text: '' };
		} else if (e.key === 'Tab') {
			e.preventDefault();
			if (e.shiftKey) {
				const p = d.parent ? store.tasks[d.parent] : null;
				if (p) ui.draft = { parent: p.parent_id, after: p.id, text: d.text };
			} else if (d.after) {
				setKidsHidden(d.after, false);
				ui.draft = { parent: d.after, text: d.text };
			}
		} else if (e.key === 'Escape') {
			ui.draft = null;
		}
	}

	function onblur() {
		const d = owner;
		// 草稿被换成新对象（Tab 移位）时旧输入会失焦，此时不能关闭
		if (d && !d.text.trim()) setTimeout(() => {
			if (ui.draft === d && document.activeElement !== input) ui.draft = null;
		}, 0);
	}
</script>

<!-- 几何与 TaskNode 对齐：折叠槽位 + 勾选框列 + 标题，保证草稿输入框和任务标题左边界一致 -->
<div class="draft task-level" style="--d:{depth}">
	<span class="fold-slot"></span>
	<span class="chk"><span class="dot"></span></span>
	<input
		bind:this={input}
		data-testid="draft"
		placeholder={depth === 0 ? '新任务（可写 T2 开头）' : '子任务'}
		value={ui.draft?.text ?? ''}
		oninput={(e) => ui.draft && (ui.draft.text = e.currentTarget.value)}
		onkeydown={onkey}
		{onblur}
	/>
</div>

<style>
	.draft { display: flex; align-items: center; gap: var(--task-gap); min-height: 44px; padding-left: calc(var(--task-inset) + var(--level-indent)); }
	.fold-slot { width: var(--task-fold); height: 28px; flex: none; }
	.chk { width: var(--task-check); height: 44px; display: grid; place-items: center; flex: none; }
	.dot { width: var(--task-ring); height: var(--task-ring); border-radius: 50%; border: 2px dashed var(--line); flex: none; }
	input { flex: 1; min-width: 0; height: 40px; border: 0; border-bottom: 2px solid var(--pink); background: transparent; font-size: 16px; outline: none; padding: 0; }
	@media (min-width: 900px) {
		.draft { min-height: 48px; }
		input { font-size: 17px; }
	}
</style>
