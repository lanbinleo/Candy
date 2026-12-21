<script lang="ts">
	let { text }: { text: string } = $props();
	let panel: HTMLSpanElement;
	function follow() { panel.scrollLeft = panel.scrollWidth; }

	$effect(() => {
		const observer = new ResizeObserver(follow);
		observer.observe(panel);
		return () => observer.disconnect();
	});

	$effect(() => {
		if (!text) return;
		const frame = requestAnimationFrame(follow);
		return () => cancelAnimationFrame(frame);
	});
</script>

<span class="thinking" role="status">思考中</span>
<span class="preview" bind:this={panel} aria-hidden="true">{text}</span>

<style>
	.thinking, .preview { color: var(--muted); font-weight: 400; line-height: 21px; }
	.thinking { flex: none; }
	.preview {
		flex: 1;
		min-width: 0;
		white-space: nowrap;
		overflow-x: auto;
		overflow-y: hidden;
		scrollbar-width: none;
	}
</style>
