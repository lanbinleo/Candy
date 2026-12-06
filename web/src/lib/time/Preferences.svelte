<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { errorText } from '#lib/api.ts';
	import { time, clock, minute, type Tag, type Config } from './client.ts';
	import { cachedConfig, loadConfig } from './cache.ts';
	let { loadInitialConfig }: { loadInitialConfig: typeof loadConfig } = $props();
	let ready=$state(false), busy=$state(false), error=$state(''), msg=$state('');
	let unit=$state(10), bedtime=$state('22:30'), wake=$state('08:00'), tags=$state<Tag[]>([]);
	let edited=$state(''), name=$state(''), description=$state('');
	let nameInput=$state<HTMLInputElement>();
	function applySettings(conf:Config) {
		unit=conf.settings.unit_min;
		bedtime=clock(conf.settings.sleep_start);
		wake=clock(conf.settings.sleep_end);
	}
	async function load(fetchConfig = loadConfig) {
		const before={unit,bedtime,wake};
		try {
			const conf=await fetchConfig();
			if (!conf) return;
			if (unit===before.unit && bedtime===before.bedtime && wake===before.wake) applySettings(conf);
			tags=conf.tags; ready=true; error='';
		} catch(e) {error=errorText(e);}
	}
	onMount(()=>{
		const saved=cachedConfig();
		if (saved) {applySettings(saved); tags=saved.tags; ready=true;}
		void load(loadInitialConfig);
	});
	async function save(action:()=>Promise<void>,message:string) {
		if (busy) return;
		busy=true;error=msg='';
		try { await action(); msg=message; void loadConfig().catch(()=>{}); } catch(e) {error=errorText(e);} finally {busy=false;}
	}
	async function editTag(tag:Tag) {
		edited=tag.id;
		name=tag.name;
		description=tag.description;
		await tick();
		nameInput?.focus();
	}
	function saveTag(tag:Tag) {
		const label=name.trim();
		const detail=description.trim();
		void save(async()=>{
			await time.editTag(tag,label,detail);
			tags=tags.map(item=>item.id===tag.id ? {...item,name:label,description:detail} : item);
			edited='';
		},'标签已更新');
	}
	function savePrefs() {
		void save(async()=>{
			const settings=await time.prefs({unit_min:unit,sleep_start:minute(bedtime),sleep_end:minute(wake)});
			unit=settings.unit_min;
			bedtime=clock(settings.sleep_start);
			wake=clock(settings.sleep_end);
		},'日迹设置已保存');
	}
</script>
<section class="card stack"><h2 class="h2">日迹设置</h2>
	{#if ready}
		<form class="stack prefs" onsubmit={(event)=>{event.preventDefault();savePrefs();}}>
			<div class="fields">
				<label class="field unit"><span class="label">每份时长</span><select disabled={busy} bind:value={unit}>{#each [5,10,15] as n}<option value={n}>{n} 分钟</option>{/each}</select></label>
				<label class="field"><span class="label">入睡</span><input type="time" required disabled={busy} bind:value={bedtime}/></label>
				<label class="field"><span class="label">起床</span><input type="time" required disabled={busy} bind:value={wake}/></label>
			</div>
			<button class="btn ghost sm" disabled={busy || !bedtime || !wake || bedtime===wake}>保存日迹设置</button>
		</form>
		<details><summary>管理人物与地点 <span class="pill gray">{tags.length}</span><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></summary>
			{#each tags as t (t.id)}
				{#if edited===t.id}
					<form class="stack tag-form" onsubmit={(e)=>{e.preventDefault();saveTag(t);}}>
						<label class="field"><span class="label">名称</span><input bind:this={nameInput} bind:value={name} disabled={busy} maxlength="80"/></label>
						<label class="field"><span class="label">描述</span><input bind:value={description} disabled={busy} maxlength="500"/></label>
						<div class="row wrap-row"><button class="btn sm" disabled={busy||!name.trim()}>保存标签</button><button class="btn ghost sm" type="button" disabled={busy} onclick={()=>edited=''}>取消</button></div>
					</form>
				{:else}<button class="tag" disabled={busy} onclick={()=>editTag(t)}><span><strong>{t.name}</strong><small>{t.kind==='person'?'人物':'地点'}{t.description?' · '+t.description:''}</small></span><span class="edit">编辑</span></button>{/if}
			{:else}<p class="label">复盘时可输入人物或地点，按回车创建。</p>{/each}
		</details>
	{/if}
	{#if error}<div class="notice warn" role="alert">{error} <button onclick={() => load()}>重试</button></div>{/if}
	{#if msg}<div class="notice ok" role="status">{msg}</div>{/if}
</section>
<style>
	h2 { margin:0; }
	.fields { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; }
	.field { min-width:0; }
	.fields input,.fields select,.tag-form input { min-height:44px; height:44px; width:100%; padding:0 12px; margin:0; font:inherit; font-size:16px; color:var(--ink); background:var(--soft); border:1px solid var(--line); border-radius:var(--r-sm); }
	.fields select:focus-visible { outline:2px solid var(--ink); outline-offset:2px; }
	.prefs .btn,.tag-form .btn { min-height:44px; }
	.tag-form { padding:8px 0 12px; }
	summary,.tag { display:flex; align-items:center; gap:8px; min-height:44px; }
	details { border-top:1px solid var(--line); padding-top:4px; }
	summary { cursor:pointer; list-style:none; }
	summary::-webkit-details-marker { display:none; }
	summary svg { width:18px; height:18px; stroke:currentColor; fill:none; stroke-width:2; stroke-linecap:round; stroke-linejoin:round; margin-left:auto; transition:transform .18s; color:var(--muted); }
	details[open] summary svg { transform:rotate(90deg); }
	.tag { width:100%; padding:8px 0; border-bottom:1px solid var(--line); text-align:left; justify-content:space-between; }
	.tag:last-child { border-bottom:0; }
	.tag span:first-child { min-width:0; overflow-wrap:anywhere; }
	.tag strong,.tag small { display:block; }
	.tag strong { font-size:15px; font-weight:500; }
	.tag small,.edit { font-size:13px; color:var(--muted); }
	.edit { flex:none; }
	@media(max-width:480px) {
		.fields { grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
		.unit { grid-column:1/-1; }
	}
</style>
