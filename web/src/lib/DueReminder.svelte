<script lang="ts">
	import { goto } from '$app/navigation';
	import { store } from './store.svelte.ts';
</script>

{#if store.dueToday||store.overdue}
	<div class="reminder" role="status">
		<span>{#if store.overdue}已过期 {store.overdue} 项{/if}{#if store.overdue&&store.dueToday} · {/if}{#if store.dueToday}今天截止 {store.dueToday} 项{/if}</span>
		<button onclick={()=>goto('/')}>查看待办</button>
	</div>
{/if}

<style>
	.reminder { display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;border-radius:var(--r-sm);background:var(--pink-soft);color:var(--pink-ink);font-size:13px; }
	.reminder button { flex:none;min-height:36px;padding-inline:4px;text-decoration:underline;text-underline-offset:3px; }
</style>
