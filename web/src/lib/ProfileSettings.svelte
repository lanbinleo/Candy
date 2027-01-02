<script lang="ts">
	import {untrack} from 'svelte';
	import { account, enabled, basic, all, applyProfile, type Profile } from './account.svelte.ts';
	import { req,errorText } from './api.ts';
	import FeatureChoices from './FeatureChoices.svelte';
	import PushSettings from './PushSettings.svelte';
	let {welcome=false}:{welcome?:boolean}=$props();
	let draft=$state(untrack(()=>$state.snapshot(account)));
	let busy=$state(false);

	let message=$state('');
	let failure=$state('');
	const wants=(feature:Profile['features'][number])=>account.allowed.includes(feature)&&draft.selected.includes(feature);
	function mode(simple:boolean) {
		if (draft.simple===simple) return;
		const previous=simple===account.simple ? account : account.otherMode;
		if (previous) {
			Object.assign(draft,$state.snapshot(previous));
			return;
		}
		draft.simple=simple;
		draft.selected=[...(simple?basic:all)];
		draft.home=simple&&wants('ai')?'assistant':'list';
	}
	async function save(){
		busy=true;
		failure=message='';
		const {simple,selected,morning,morningTime,defaultTime,advance}=draft;
		try{
			const next=await req<Profile>('PATCH','/profile',{simple,selected,morning,morningTime,defaultTime,advance,
				home:wants('ai')?draft.home:'list',onboarded:true});
			if(!applyProfile(next)) return;
			if(welcome) location.replace(next.home==='assistant'?'/assistant':'/');
			message='已保存';
		}catch(e){failure=errorText(e)}
		finally{busy=false}
	}
</script>
<section class="card stack profile" aria-label="功能与首页">
	<div class="row wrap-row">
		<h2 class="h2">{welcome?'选择使用方式':'功能与首页'}</h2>
		<span class="spacer"></span>
		<div class="seg">
			<button aria-pressed={draft.simple} onclick={()=>mode(true)}>简洁</button>
			<button aria-pressed={!draft.simple} onclick={()=>mode(false)}>完整</button>
		</div>
	</div>
	<p>{draft.simple ? (wants('ai') ? '在助理首页看看今天的事，随时记一笔。':'打开清单，随时记一笔。'):'清单和其他功能有独立的页面。'} 清单始终可用，关闭功能会保留数据。</p>
	<FeatureChoices bind:chosen={draft.selected} options={account.allowed}/>
	{#if wants('ai')}
		<div class="row wrap-row">
			<strong>默认首页</strong><span class="spacer"></span>
			<div class="seg">
				<button aria-pressed={draft.home==='list'} onclick={()=>draft.home='list'}>清单</button>
				<button aria-pressed={draft.home==='assistant'} onclick={()=>draft.home='assistant'}>助理</button>
			</div>
		</div>
	{/if}
	{#if wants('reminders')}
		<div class="rule"></div>
		<label>只说日期时的提醒时间 <input type="time" bind:value={draft.defaultTime}/></label>
		<label>有截止时刻时提前 30 分钟提醒 <input type="checkbox" bind:checked={draft.advance}/></label>
		<label>每日晨报 <input type="checkbox" bind:checked={draft.morning}/></label>
		{#if draft.morning}<label>晨报时间 <input type="time" bind:value={draft.morningTime}/></label>{/if}
	{/if}
	{#if !welcome && wants('ai')}
		<p>日迹、计划、提醒和统计的开关会影响助理能读取的信息。切换后，助理会使用独立的对话和记忆。恢复原组合即可找回旧对话。</p>
	{/if}
	{#if wants('reminders')}
		{#if enabled('reminders')}
			<PushSettings/>
		{:else}
			<p>保存后可在设置里开启本机通知。</p>
		{/if}
	{/if}
	{#if failure}<div role="alert" class="notice warn">{failure}</div>{/if}
	<div class="row wrap-row">
		<button class="btn pink" disabled={busy || !draft.defaultTime || !draft.morningTime} onclick={save}>{busy?'保存中…':welcome?'开始使用 Candy':'保存偏好'}</button>
		<span role="status">{message}</span>
	</div>
</section>
<style>
	.profile {gap:16px}
	h2,p {margin:0}
	p {line-height:1.7;color:color-mix(in srgb,var(--ink) 74%,var(--card));font-size:15px}
	label {display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:36px}
	input[type=checkbox]{accent-color:var(--pink-ink);width:21px;height:21px;flex:none}
	input[type=time]{padding:9px;border-radius:12px;color:inherit;background:var(--soft);border:1px solid var(--line);font:inherit}
	.rule {border-top:1px solid var(--line)}
</style>
