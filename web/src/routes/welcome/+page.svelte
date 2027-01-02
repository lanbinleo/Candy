<script lang="ts">
	import { tick } from 'svelte';
	import { account, enabled, applyProfile, type Profile } from '#lib/account.svelte.ts';
	import { req, errorText } from '#lib/api.ts';
	import ProfileSettings from '#lib/ProfileSettings.svelte';
	import PushSettings from '#lib/PushSettings.svelte';
	import CandyMark from '#lib/CandyMark.svelte';

	let step = $state(0);
	let demo = $state(0);
	let custom = $state(false);
	let busy = $state(false);
	let error = $state('');
	let title=$state<HTMLHeadingElement>();
	const examples = $derived([
		{ label:'记一件事', text:enabled('reminders')?'明天下午三点提醒我取眼镜':'帮我记一下，明天去取眼镜', when:enabled('reminders')?'明天 15:00 提醒':'明天' },
		{ label:'改时间', text:enabled('reminders')?'取眼镜改到后天下午四点':'取眼镜改到后天', when:enabled('reminders')?'后天 16:00 提醒':'后天' },
		{ label:'完成', text:'眼镜已经取好了', when:'已完成' }
	]);
	const last = $derived(enabled('reminders') ? 2 : 1);
	const canDemo = $derived(enabled('ai'));
	const total = $derived(last + Number(canDemo));
	async function move(next:number) {
		custom=false;
		step=next;
		demo=0;
		await tick();
		title?.focus({preventScroll:true});
		window.scrollTo(0,0);
	}
	async function start() {
		busy=true;
		try {
			const next=await req<Profile>('PATCH','/profile',{onboarded:true});
			if(applyProfile(next)) location.replace(next.home==='assistant'?'/assistant':'/');
		} catch(e) {error=errorText(e);busy=false}
	}
</script>
<svelte:head><title>欢迎使用 Candy</title></svelte:head>
<main class="landing">
	<nav>
		{#if custom || step}
			<button class="hit" onclick={()=>move(custom ? step : step===2 && !canDemo ? 0 : step-1)}>
				<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 5-7 7 7 7"/></svg>返回
			</button>
		{/if}
		{#if !custom}<button class="hit adjust" onclick={()=>custom=true}>自选功能</button>{/if}
	</nav>
	{#if custom}
		<ProfileSettings welcome/>
	{:else}
		{#key step}
			<section aria-live="polite">
				{#if step===0}
					<div class="mark"><CandyMark animate/></div>
					<h1 bind:this={title} tabindex="-1">欢迎使用 Candy</h1>
					<p class="intro">{canDemo?'想到什么，就跟我说。':'把想做的事，记在这里。'}</p>
				{:else if step===1}
					<h1 bind:this={title} tabindex="-1">像聊天一样记事</h1>
					<p>{enabled('voice')?'说一句，或打几个字。':'在助理里输入你想做的事。'}</p>
					<div class="demo">
						{#key demo}
							<div class="utterance">{examples[demo].text}</div>
							<div class="result" class:done={demo===2}>
								<span class="ring" aria-hidden="true">
									{#if demo===2}<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m3 8 3 3 7-7"/></svg>{/if}
								</span>
								<strong>取眼镜</strong><span>{examples[demo].when}</span>
							</div>
						{/key}
					</div>
					<div class="seg" role="group" aria-label="切换示例">
						{#each examples as example,i}
							<button aria-pressed={demo===i} onclick={()=>demo=i}>{example.label}</button>
						{/each}
					</div>
				{:else}
					<svg class="bell" viewBox="0 0 92 92" width="92" height="92" aria-hidden="true">
						<circle cx="46" cy="46" r="46" fill="var(--pink)"/>
						<g stroke="var(--on-pink)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" fill="none">
							<path d="M46 25c-10 0-17 7-17 17 0 13-6 13-6 17h46c0-4-6-4-6-17 0-10-7-17-17-17Zm0 0v-4M40 66q6 7 12 0"/>
						</g>
					</svg>
					<h1 bind:this={title} tabindex="-1">要我到时提醒你吗？</h1>
					<PushSettings welcome/>
				{/if}
			</section>
		{/key}
		<footer>
			{#if error}<div role="alert" class="notice warn">{error}</div>{/if}
			{#if total>1}
				<div class="dots" aria-hidden="true">
					{#each Array(total) as _,i}<i class:current={i===(canDemo ? step : Number(step>0))}></i>{/each}
				</div>
			{/if}
			{#if step===2 || (step===1 && last===1) || total===1}
				<button class="btn block" disabled={busy} onclick={start}>开始使用 Candy</button>
			{:else}
				<button class="btn block" onclick={()=>move(!canDemo ? 2 : step+1)}>{!step && canDemo ? '看看怎么用' : '下一步'}</button>
			{/if}
			{#if !step && total>1}<button class="skip hit" disabled={busy} onclick={start}>直接开始</button>{/if}
		</footer>
	{/if}
</main>

<style>
	.landing {
		width:min(100%,520px); margin:auto; min-height:100dvh; display:flex; flex-direction:column;
		padding:max(14px,env(safe-area-inset-top)) 24px max(28px,env(safe-area-inset-bottom));
		--secondary:color-mix(in srgb,var(--ink) 69%,var(--bg));
	}
	nav {display:flex;align-items:center;justify-content:space-between;color:var(--secondary)}
	nav button,.skip {font-size:16px}
	.adjust {margin-left:auto}
	section {margin:auto 0; text-align:center; padding:36px 0 48px}
	.mark {width:148px;margin:0 auto 26px}
	h1 {margin:0; font-size:clamp(26px,6vw,34px);letter-spacing:-.035em;font-weight:600;outline:none}
	p {margin:12px 0 0;color:var(--secondary);font-size:18px;line-height:1.6}
	.bell {margin:0 auto 24px;transform-origin:50% 24%}
	.demo {margin:36px auto 26px;width:min(100%,360px);display:grid;gap:18px;font-size:17px;text-align:left}
	.utterance {background:var(--pink);color:var(--on-pink);justify-self:end;padding:14px 19px;border-radius:23px 23px 5px 23px}
	.result {display:flex;align-items:center;gap:12px;border-radius:var(--r-md);padding:18px;background:var(--card);border:1px solid var(--line)}
	.result strong {font-weight:500}
	.result span:last-child {margin-left:auto;font-size:14px;color:var(--secondary)}
	.ring {width:24px;height:24px;display:grid;place-items:center;border-radius:50%;border:2px solid var(--ring)}
	.done .ring {background:var(--pink);border-color:var(--pink);color:var(--on-pink)}
	.done strong {text-decoration:line-through;color:var(--muted)}
	.seg button {color:var(--secondary);min-height:40px;font-size:15px}
	.seg button[aria-pressed=true] {color:var(--on-ink)}
	footer {width:min(100%,320px);margin-inline:auto;text-align:center;padding-bottom:clamp(12px,6vh,80px)}
	footer .btn {height:56px;font-size:18px}
	.skip {color:var(--secondary);margin-top:8px}
	.dots {display:flex;justify-content:center;gap:6px;margin-bottom:22px}
	.dots i {width:7px;height:7px;border-radius:5px;background:var(--ring)}
	.dots .current {width:20px;background:var(--ink)}
	@media(min-width:700px) {
		.landing {min-height:min(100dvh,780px);padding-top:28px}
		section {padding-block:70px}
	}
	@media(max-height:640px) { section {padding:18px 0 24px} .demo {margin-block:18px} footer {padding-bottom:0} }
	@media(prefers-reduced-motion:no-preference) {
		h1,p,.seg,footer,.utterance,.result {animation:enter .4s var(--ease) backwards}
		.mark + h1 {animation-delay:.41s}
		.intro {animation-delay:.63s}
		footer {animation-delay:.81s}
		section:not(:has(.mark)) + footer {animation-delay:.12s}
		.utterance {animation-delay:.12s}
		.result {animation-delay:.52s}
		.bell {animation:ring .65s var(--ease)}
		@keyframes enter {from{opacity:0;transform:translateY(12px)}}
		@keyframes ring {0%{transform:rotate(-16deg)}40%{transform:rotate(14deg)}70%{transform:rotate(-6deg)}}
	}
</style>
