<script lang="ts">
	// 全站只挂一个（在布局里）。用 popover 进顶层，弹层打开时提示条也不会被遮罩盖住。
	import { toast } from './toast.svelte.ts';
	let el = $state<HTMLDivElement>();
	$effect(() => {
		if (!el || !toast.msg) return;
		// 每条新提示都重新进顶层，保证压在之后打开的弹层之上
		void toast.seq;
		if (el.matches(':popover-open')) el.hidePopover();
		el.showPopover();
	});
</script>

{#if toast.msg}
	<div class="toast pop" popover="manual" role="status" data-testid="toast" bind:this={el}>
		<span>{toast.msg}</span>
		{#if toast.undo}
			<button data-testid="toast-undo" onclick={() => toast.runUndo()}>撤销</button>
		{/if}
	</div>
{/if}

<style>
	/* 手机：悬在底栏上方；电脑：靠右下角，避开左侧栏 */
	.toast { position: fixed; inset: auto 16px calc(76px + env(safe-area-inset-bottom)); margin: 0; border: 0; overflow: visible; display: flex; align-items: center; gap: 12px; padding: 6px 8px 6px 20px; min-height: 52px; border-radius: 999px; background: var(--ink); color: var(--on-ink); font-size: 15px; box-shadow: 0 8px 28px var(--shadow); }
	.toast span { flex: 1; min-width: 0; }
	button { height: 40px; padding: 0 18px; border-radius: 999px; background: var(--pink); color: var(--on-pink); font-size: 14px; font-weight: 500; }
	/* 底部抽屉打开时改到顶部，不挡抽屉里的按钮 */
	:global(html:has(dialog[open])) .toast { top: calc(8px + env(safe-area-inset-top)); bottom: auto; }
	@media (min-width: 900px) {
		.toast, :global(html:has(dialog[open])) .toast { top: auto; left: auto; right: 32px; bottom: 32px; width: 360px; }
	}
</style>
