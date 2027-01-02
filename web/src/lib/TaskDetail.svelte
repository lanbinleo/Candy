<script lang="ts">
	import { enabled } from './account.svelte.ts';
	import Note from './Note.svelte';
	let editor=$state<Note>()!, title=$state<HTMLTextAreaElement>()!, caret=0;
	// 任务详情内容：父级链条、状态、Tier / 标记、子任务、时间戳。弹层和独立页面共用。
	import { store } from './store.svelte.ts';
	import { toast } from './toast.svelte.ts';

	let { id, open, removed }: { id: string; open: (id: string) => void; removed: () => void } = $props();
	const t = $derived(store.tasks[id]);

	const chain = $derived.by(() => {
		const out = [];
		let p = t?.parent_id ? store.tasks[t.parent_id] : null;
		const seen=new Set([id]);
		while (p && !seen.has(p.id)) {
			seen.add(p.id);
			out.unshift(p);
			p = p.parent_id ? store.tasks[p.parent_id] : null;
		}
		return out;
	});

	const kids = $derived(store.children(id));
	let newKid = $state('');
	let addingTime = $state('');
	function addKid() {
		if (store.add(newKid, id)) newKid = '';
	}
	const full = (iso: string | null) => (iso ? new Date(iso).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '—');
	const STATUS: [string, string][] = [['todo', '待办'], ['doing', '进行中'], ['done', '已完成'], ['cancelled', '已取消'], ['delayed', '延期']];

	function setStatus(v: string) {
		if (v === t.status) return;
		if (v === 'done') {
			toast.show(t.parent_id || !enabled('jar') ? '已完成' : '已放进糖果罐 🍬', store.complete(id));
			return;
		}
		store.edit(id, { status: v as never, completed_at: null });
	}
	function del() {
		toast.show('已删除', store.remove(id));
		removed();
	}
	function rename(e: Event) {
		const v = (e.currentTarget as HTMLTextAreaElement).value.trim();
		if (v && v !== t.title) store.edit(id, { title: v });
		else (e.currentTarget as HTMLTextAreaElement).value = t.title;
	}
</script>

{#if t}
	<div class="detail">
		{#if chain.length}
			<nav class="chain" aria-label="父级任务">
				{#each chain as c, i (c.id)}
					{#if i > 0}<span aria-hidden="true">›</span>{/if}
					<button onclick={() => open(c.id)}>{c.title}</button>
				{/each}
			</nav>
		{/if}

		<textarea bind:this={title} maxlength="500" class="title" aria-label="任务标题" rows="1" value={t.title} onchange={rename}
			onkeydown={(e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault();
				if(e.shiftKey){caret=title.selectionStart;void editor.edit();} else title.blur();
			} }}></textarea>
		{#key id}
			<Note bind:this={editor} value={t.note} add change={v=>store.edit(id,{note:v||null})}
				back={()=>{title.focus();title.setSelectionRange(caret,caret);}} />
		{/key}

		<section>
			<span class="label">状态</span>
			<div class="chips">
				{#each STATUS as [v, label]}
					<button class="chip" class:on={t.status === v} class:done={v === 'done'} aria-pressed={t.status === v} onclick={() => setStatus(v)}>{label}</button>
				{/each}
			</div>
		</section>

		<section>
			<span class="label">Tier 与标记</span>
			<div class="chips">
				{#each [1, 2, 3, 4] as n}
					<button class="chip" class:on={t.tier === n} aria-pressed={t.tier === n} onclick={() => store.edit(id, { tier: t.tier === n ? null : n })}>T{n}</button>
				{/each}
				<span class="sep" aria-hidden="true"></span>
				<button class="chip" class:on={t.flag === 'important'} aria-pressed={t.flag === 'important'} onclick={() => store.edit(id, { flag: t.flag === 'important' ? null : 'important' })}>重要</button>
				<button class="chip" class:on={t.flag === 'star'} aria-pressed={t.flag === 'star'} onclick={() => store.edit(id, { flag: t.flag === 'star' ? null : 'star' })}>星标</button>
			</div>
		</section>

		<section>
			<label class="label" for="task-due-date">截止日期</label>
			<div class="due-edit">
				<input id="task-due-date" aria-label="截止日期" type="date" max="9999-12-31" value={t.due_date ?? ''}
					onchange={e => {
						if (e.currentTarget.reportValidity()) store.edit(id, { due_date: e.currentTarget.value || null });
					}} />
				{#if t.due_date}<button class="clear-date" onclick={() => { addingTime=''; store.edit(id, { due_date: null }); }}>清除</button>{/if}
			</div>
			<div class="due-edit">
				{#if t.due_date}
					{#if t.due_time || addingTime === id}
						<input type="time" aria-label="截止时间" value={t.due_time ?? ''}
							onchange={e => store.edit(id, {due_time:e.currentTarget.value || null})} />
						<button class="clear-date" onclick={() => { addingTime=''; store.edit(id,{due_time:null}); }}>清除时间</button>
					{:else}
						<button class="clear-date" onclick={() => addingTime=id}>＋ 添加时间</button>
					{/if}
				{/if}
			</div>
		</section>

		<details open={!!(t.planned_date || (enabled('reminders') && t.remind_at))}>
			<summary>{enabled('reminders') ? '安排与提醒' : '安排日期'}</summary>
			<label class="label" for="task-day">安排日期</label>
			<div class="due-edit">
				<input id="task-day" type="date" max="9999-12-31" value={t.planned_date ?? ''}
					onchange={e=>{if(e.currentTarget.reportValidity()) store.edit(id,{planned_date:e.currentTarget.value||null})}}/>
				{#if t.planned_date}<button class="clear-date" onclick={()=>store.edit(id,{planned_date:null})}>清除安排</button>{/if}
			</div>
			{#if enabled('reminders')}
				<label class="label" for="task-reminder">提醒时间 · {store.timeZone}</label>
				<div class="due-edit">
					<input id="task-reminder" type="datetime-local" max="9999-12-31T23:59" value={t.remind_at ?? ''}
						onchange={e=>{if(e.currentTarget.reportValidity()) store.edit(id,{remind_at:e.currentTarget.value||null})}}/>
					{#if t.remind_at}<button class="clear-date" onclick={()=>store.edit(id,{remind_at:null})}>清除提醒</button>{/if}
				</div>
				<p class="label">指定提醒时间后不会再提前通知。请在设置里开启本机通知。</p>
			{/if}
		</details>
		<section>
			<span class="label">子任务 {kids.length || ''}</span>
			{#each kids as k (k.id)}
				<div class="kid">
					<button class="tick" class:on={k.status === 'done'} aria-label={k.status === 'done' ? '取消完成' : '完成'} onclick={() => store.toggle(k.id)}>
						{#if k.status === 'done'}<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>{/if}
					</button>
					<button class="kid-open" onclick={() => open(k.id)}>
						<span class="tt" class:struck={k.status === 'done'}>{k.title}</span>
						{#if store.children(k.id).length}<span class="label">{store.children(k.id).length} 子项</span>{/if}
						<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6" /></svg>
					</button>
				</div>
			{/each}
			<div class="addrow">
				<input bind:value={newKid} placeholder="添加子任务…" enterkeyhint="done" onkeydown={(e) => e.key === 'Enter' && !e.isComposing && addKid()} />
				<button class="addbtn tap" disabled={!newKid.trim()} onclick={addKid} aria-label="添加子任务">
					<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
				</button>
			</div>
		</section>

		<footer>
			<div class="times">
				<span>创建 {full(t.created_at)}</span>
				{#if t.completed_at}<span>完成 {full(t.completed_at)}</span>{/if}
			</div>
			<button class="danger" onclick={del}>删除任务</button>
		</footer>
	</div>
{:else}
	<div class="missing">
		<strong>找不到这个任务</strong>
		<span class="label">可能已被删除，或还在同步。</span>
	</div>
{/if}

<style>
	.detail { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; }
	section { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
	.chain { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; font-size: 13px; color: var(--muted); margin-bottom: -10px; }
	.chain button { max-width: 100%; overflow-wrap: anywhere; text-align: start; color: var(--muted); padding: 4px 2px; text-decoration: underline; text-underline-offset: 3px; }
	.title { width: 100%; field-sizing: content; min-height: 44px; resize: none; border: 1px solid transparent; border-radius: var(--r-sm); background: transparent; padding: 6px 8px; margin: 0 -8px; font-size: 20px; font-weight: 500; line-height: 1.4; outline: none; overflow-wrap: anywhere; }
	.title:hover { background: var(--soft); }
	.title:focus { background: var(--soft); border-color: var(--line); }
	.chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
	.chip { height: 40px; padding: 0 16px; border-radius: 999px; background: var(--card); border: 1px solid var(--line); font-size: 14px; color: var(--muted); transition: color var(--dur-fast), background-color var(--dur-fast), border-color var(--dur-fast); }
	.chip.on { background: var(--ink); border-color: var(--ink); color: var(--on-ink); }
	.chip.done.on { background: var(--pink); border-color: var(--pink); color: var(--on-pink); }
	summary { cursor:pointer; padding:10px 0; font-size:15px }
	details label {display:block;margin:8px 0}
	details .clear-date {flex:none}
	.due-edit { display: flex; align-items: center; gap: 8px; }
	.due-edit input { min-width: 0; min-height: 44px; width: min(100%, 240px); padding: 0 12px; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--soft); color: var(--ink); font-size: 15px; }
	.clear-date { min-height: 44px; padding: 0 10px; color: var(--muted); font-size: 14px; }
	.sep { width: 1px; height: 24px; background: var(--line); margin: 0 4px; }
	.kid { display: flex; align-items: center; gap: 4px; min-height: 46px; border-bottom: 1px solid var(--line); }
	.tick { width: 36px; height: 44px; display: grid; place-items: center; flex: none; }
	.tick::before { content: ''; grid-area: 1 / 1; width: 20px; height: 20px; border-radius: 50%; border: 2px solid var(--ring); box-sizing: border-box; transition: background-color var(--dur-fast), border-color var(--dur-fast); }
	.tick svg { grid-area: 1 / 1; z-index: 1; }
	.tick.on::before { background: var(--pink); border-color: var(--pink); }
	.tick.on { color: var(--on-pink); }
	.kid-open { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; min-height: 44px; text-align: left; color: var(--ink); }
	.kid-open svg { color: var(--muted); flex: none; }
	.tt { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.struck { color: var(--muted); text-decoration: line-through; }
	.addrow { display: flex; gap: 8px; padding-top: 4px; }
	.addrow input { flex: 1; min-width: 0; height: 42px; border-radius: var(--r-sm); border: 1px solid var(--line); background: var(--soft); padding: 0 12px; font-size: 16px; outline: none; }
	.addrow input:focus { border-color: var(--ink); background: var(--card); }
	.addbtn { width: 42px; height: 42px; border-radius: 50%; background: var(--pink); color: var(--on-pink); display: grid; place-items: center; flex: none; }
	.addbtn:disabled { opacity: .4; }
	footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding-top: 4px; border-top: 1px solid var(--line); }
	.times { display: grid; gap: 2px; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
	.danger { min-height: 44px; padding: 0 4px; color: var(--danger); font-size: 14px; }
	.missing { display: grid; gap: 6px; padding: 12px 0; }
	@media (hover: hover) { .kid-open:hover .tt { text-decoration: underline; text-underline-offset: 3px; } }
</style>
