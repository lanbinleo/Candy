<script lang="ts">
	import {labels,all,type Feature} from './account.svelte.ts';
	let {chosen=$bindable(), options=all}:{chosen:Feature[];options?:Feature[]}=$props();
</script>
<div class="choices">
	{#each options as feature}
		<label class:checked={chosen.includes(feature)}>
			<input type="checkbox" value={feature} bind:group={chosen} />
			{labels[feature]}
		</label>
	{/each}
</div>
<style>
	.choices {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,140px),1fr));gap:8px}
	label {display:flex;align-items:center;gap:9px;border-radius:14px;background:var(--soft);padding:12px;font-size:15px;cursor:pointer}
	label.checked {background:var(--pink-soft)}
	input {margin:0;accent-color:var(--pink-ink);width:18px;height:18px}
</style>
