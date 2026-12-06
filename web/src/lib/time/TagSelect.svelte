<script lang="ts">
	import { errorText } from '#lib/api.ts';
	import { time, type Tag } from './client.ts';
	let {kind,tags,selected,change,created,offline=false,busy=$bindable(false)}: {kind:Tag['kind']; tags:Tag[]; selected:string[]; change:(ids:string[])=>void; created:(t:Tag)=>void; offline?:boolean; busy?:boolean}=$props();
	let name=$state(''), error=$state('');
	const label=$derived(kind==='person'?'人物':'地点');
	function toggle(id:string) { change(selected.includes(id)?selected.filter((v)=>v!==id):kind==='place'?[id]:[...selected,id]); }
	async function add() {
		if (!name.trim() || busy || offline) return;
		busy=true; error='';
		try {
			const tag=await time.tag(kind,name.trim());
			created(tag); if (!selected.includes(tag.id)) toggle(tag.id); name='';
		} catch(e) { error=errorText(e); } finally { busy=false; }
	}
</script>
<fieldset><legend>{label}</legend>
	<div class="tags">{#each tags.filter((t)=>t.kind===kind && (selected.includes(t.id) || t.name.includes(name.trim()))) as t}<button type="button" aria-pressed={selected.includes(t.id)} onclick={()=>toggle(t.id)}>{t.name}</button>{/each}</div>
	<form onsubmit={(e)=>{e.preventDefault();void add();}}><input aria-label={'新增'+label} placeholder={'新增'+label} maxlength="80" bind:value={name}/><button class="add tap" aria-label={'添加'+label} title={'添加'+label} disabled={!name.trim()||busy||offline}>
		<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
	</button></form>
	{#if error}<small role="alert">{error}</small>{/if}
</fieldset>
<style>
	fieldset { border:0; margin:0; padding:0; } legend { font-size:13px; color:var(--muted); margin-bottom:6px; padding:0; }
	form,.tags { display:flex; flex-wrap:wrap; gap:6px; } form { margin-top:4px; }
	button,input { padding:6px 12px; min-height:40px; border:1px solid var(--line); border-radius:999px; font-size:16px; }
	.tags button { font-size:14px; transition:background-color var(--dur-fast),color var(--dur-fast); }
	input { flex:1; min-width:0; border-radius:var(--r-sm); background:var(--soft); }
	input:focus-visible { background:var(--card); outline:1px solid var(--ink); border-color:var(--ink); }
	[aria-pressed=true] { background:var(--ink); color:var(--on-ink); border-color:var(--ink); }
	.add { width:42px; height:42px; padding:0; border:0; display:grid; place-items:center; background:var(--pink); color:var(--on-pink); } .add:disabled {opacity:.4;}
</style>
