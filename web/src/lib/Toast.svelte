<script lang="ts">
	import { toast } from './toast.svelte.ts';
</script>

{#if toast.msg}
	<div class="toast pop" role="status" data-testid="toast">
		<span>{toast.msg}</span>
		{#if toast.undo}
			<button data-testid="toast-undo" onclick={() => toast.runUndo()}>撤销</button>
		{/if}
	</div>
{/if}

<style>
	/* 手机：悬在底栏上方；电脑：靠右下角，避开左侧栏 */
	.toast { position: fixed; z-index: 40; left: 16px; right: 16px; bottom: calc(76px + env(safe-area-inset-bottom)); display: flex; align-items: center; gap: 12px; padding: 6px 8px 6px 20px; min-height: 52px; border-radius: 999px; background: var(--ink); color: #fff; font-size: 15px; }
	.toast span { flex: 1; min-width: 0; }
	button { height: 40px; padding: 0 18px; border-radius: 999px; background: var(--pink); color: var(--ink); font-size: 14px; font-weight: 500; }
	@media (min-width: 900px) {
		.toast { left: auto; right: 32px; bottom: 32px; width: 360px; }
	}
</style>
