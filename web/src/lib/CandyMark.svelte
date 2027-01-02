<script lang="ts">
	let { animate = false }: { animate?: boolean } = $props();
</script>

<svg aria-hidden="true" class:animate viewBox="0 0 160 120" fill="none">
	<g class="sweet">
		<path class="left" d="M49 51 23 37Q18 34 18 41V79Q18 86 23 83L49 69Z" fill="#f690c4"/>
		<path class="right" d="M111 51 137 37Q142 34 142 41V79Q142 86 137 83L111 69Z" fill="#f690c4"/>
		<circle cx="80" cy="60" r="40" fill="#ffb3d9"/>
		<path class="shine" d="M57 52A25 25 0 0 1 84 35" stroke="#fff2f8" stroke-linecap="round" stroke-width="6"/>
	</g>
	{#if animate}
		<g class="flecks" stroke-width="4" stroke-linecap="round" stroke="var(--ink)">
			<path d="m27 17 5 6m95 74 6 6"/>
			<path d="m30 100 4-5m92-70 6-7" stroke="var(--pink-ink)"/>
		</g>
	{/if}
</svg>
<style>
	svg { display:block; width:100%; height:auto }
	g,path {transform-origin:center;transform-box:fill-box}
	.sweet {transform:rotate(-12deg)}
	@media (prefers-reduced-motion:no-preference) {
		.animate .sweet {animation: unwrap .85s var(--ease) both}
		.left {transform-origin:right}
		.right {transform-origin:left}
		.animate .left,.animate .right {animation: open .44s .31s var(--ease) both}
		.shine {stroke-dasharray:42}
		.animate .shine {animation: draw .5s .43s var(--ease) both}
		.animate .flecks {animation: sparkle .56s .44s var(--ease) both}
	}
	@keyframes unwrap {
		0% {opacity:0;transform:translateY(-36px) scale(.55) rotate(-55deg)}
		48% {opacity:1;transform:translateY(5px) scale(1.06) rotate(2deg)}
		74% {transform:translateY(-2px) scale(.98) rotate(-15deg)}
	}
	@keyframes open {from{transform:scaleX(0)} 65%{transform:scaleX(1.12)}}
	@keyframes draw {from{stroke-dashoffset:42}}
	@keyframes sparkle {0%{opacity:0;transform:scale(.45)}50%{opacity:1}100%{opacity:0;transform:scale(1.14)}}
</style>
