<script lang="ts">
	// 直接打开链接时的独立详情页；应用内点任务走弹层（见 lib/task-sheet.ts）
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import TaskDetail from '#lib/TaskDetail.svelte';

	const id = $derived(page.params.id ?? '');
	const back = () => (window.history.length > 1 ? window.history.back() : goto('/'));
</script>

<div class="stack page">
	<header><button class="back label" onclick={back}>← 返回</button></header>
	<div class="card">
		{#key id}<TaskDetail {id} open={(next) => goto('/task/' + next)} removed={() => goto('/')} />{/key}
	</div>
</div>

<style>
	.back { min-height: 44px; }
</style>
