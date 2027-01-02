<script module lang="ts">
	const month = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short' });
	function shortDueDate(date: string) {
		return month.format(new Date(date)) + '. ' + Number(date.slice(-2));
	}
</script>

<script lang="ts">
	import { account, enabled } from './account.svelte.ts';
	import { openTask } from '#lib/task-sheet.ts';
	// 递归任务行：层数不限；顶层打勾 = 整块进糖果罐（带撤销），子项打勾只勾自己
	import TaskNode from './TaskNode.svelte';
	import Draft from './Draft.svelte';
	import Note from './Note.svelte';
	import { focusTitle, joinPrevious, navigate } from './outline.ts';
	let editor=$state<Note>()!, title=$state<HTMLInputElement|HTMLTextAreaElement>()!, caret=0;
	import { sortHandle } from './task-sort.ts';
	import { store } from './store.svelte.ts';
	import { toast } from './toast.svelte.ts';
	import { kidsHidden, setKidsHidden, ui } from './ui.svelte.ts';
	import { addDays,dayOf } from './stats.ts';

	let { id, depth = 0, sortable = false, completed, today = dayOf(new Date().toISOString()) }: {
		id: string;
		depth?: number;
		sortable?: boolean;
		completed?: ReadonlySet<string>;
		today?: string;
	} = $props();

	const t = $derived(store.tasks[id]);
	const children = $derived(store.children(id));
	const kids = $derived(completed ? children.filter(k => completed.has(k.id)) : children);
	const total = $derived(children.filter(k => k.status !== 'cancelled').length);
	const finished = $derived(children.filter(k => k.status === 'done').length);
	const isTop = $derived(t?.parent_id == null);
	const done = $derived(t?.status === 'done');
	const dueState = $derived(!t?.due_date ? '' : (t.status === 'done' || t.status === 'cancelled') ? 'completed' : store.isOverdue(t) ? 'overdue' : t.due_date === today ? 'today' : 'future');
	function dateText(date:string) {
		if (!account.simple) return shortDueDate(date);
		if (date===store.today) return '今天';
		if (date===addDays(store.today,1)) return '明天';
		return Number(date.slice(5,7))+'月'+Number(date.slice(8))+'日';
	}
	const dueLabel = $derived(t?.due_date ? dateText(t.due_date) : '');
	const allKidsDone = $derived(children.length > 0 && finished === total);
	let completedHidden = $state(true);
	const hidden = $derived(kids.length > 0 && (completed ? completedHidden : kidsHidden(id)));

	function fold() {
		if (completed) completedHidden = !hidden;
		else setKidsHidden(id, !hidden);
	}

	function addChild(first: boolean) {
		setKidsHidden(id, false);
		ui.draft = { parent: id, after: first ? null : undefined, text: '' };
	}

	function check() {
		if (isTop && !done) toast.show(enabled('jar')?'已放进糖果罐 🍬':'已完成', store.complete(id));
		else store.toggle(id);
	}

	function editNote() {
		caret=title.selectionStart ?? title.value.length;
		void editor.edit();
	}

	function listenNote(el:HTMLInputElement|HTMLTextAreaElement) {
		el.addEventListener('edit-note',editNote);
		return ()=>el.removeEventListener('edit-note',editNote);
	}

	function onkey(e: KeyboardEvent) {
		if (e.isComposing || navigate(e,title)) return;
		const pos=title.selectionStart ?? 0;
		const value=title.value;
		if (e.key === 'Enter') {
			e.preventDefault();
			if (e.shiftKey) {
				editNote();
				return;
			}
			if (!value.trim()) { title.value=t.title; return; }
			const start=value.slice(0,pos).trim(), end=value.slice(pos).trim();
			const group={tier:t.tier,delayed:t.status==='delayed'};
			if (start && end && title.selectionEnd===pos) {
				title.value=start;
				store.edit(id,{title:start});
				const next=store.add(end,t.parent_id,{...group,after:id});
				if (next) void focusTitle(next,0);
			} else {
				if (value.trim() !== t.title) store.edit(id,{title:value.trim()});
				if (!start && title.selectionEnd===0) ui.draft={parent:t.parent_id,before:id,text:'',...group};
				else if (isTop) addChild(true);
				else ui.draft = { parent: t.parent_id, after: id, text: '' };
			}
		} else if (e.key === 'Tab') {
			e.preventDefault();
			if (value.trim() && value.trim() !== t.title) store.edit(id,{title:value.trim()});
			if (e.shiftKey) store.outdent(id);
			else {
				store.indent(id);
				const parent = store.tasks[id]?.parent_id;
				if (parent) setKidsHidden(parent,false);
			}
			void focusTitle(id,pos);
		} else if (e.key === 'Backspace' && !pos && !title.selectionEnd && !e.ctrlKey && !e.altKey && !e.metaKey) {
			e.preventDefault();
			if (!value) toast.show('已删除', store.remove(id));
			else if(value.trim()){
				if(value.trim()!==t.title) store.edit(id,{title:value.trim()});
				void joinPrevious(store.tasks[id]!);
			}
		}
	}

	function commit(e: Event) {
		const v = (e.currentTarget as HTMLInputElement).value.trim();
		if (!v && t) (e.currentTarget as HTMLInputElement).value=t.title;
		if (v && t && v !== t.title) store.edit(id, { title: v });
	}
</script>

{#if t && !t.deleted_at}
{#if !completed && ui.draft?.before===id}<Draft {depth}/>{/if}
<div class="task task-level" class:top-level={depth === 0} data-sort-id={completed ? undefined : id} style="--d:{depth}">
	<div class="row" class:capsule={depth === 0} data-id={completed ? undefined : id} data-tier={isTop ? t.tier : null} class:done>
		<!-- 折叠槽位常驻：没有子项时也占位，保证所有标题左对齐 -->
		{#if kids.length}
			<button class="fold-btn" data-testid="fold" aria-label={hidden ? '展开子项' : '收起子项'} aria-expanded={!hidden} onclick={fold}>
				<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" class:down={!hidden}><path d="m9 6 6 6-6 6" /></svg>
			</button>
		{:else}
			<span class="fold-slot"></span>
		{/if}
		{#snippet ring()}
			<span class="ring">{#if done}<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>{/if}</span>
		{/snippet}
		{#if completed}
			<span class="chk on" role="img" aria-label="已完成">{@render ring()}</span>
		{:else}
			<button class="chk" class:on={done} data-testid="check" onclick={check} aria-label={done ? '取消完成' : '完成'}>
				{@render ring()}
			</button>
		{/if}
		{#if t.flag === 'important'}<span class="flag">!</span>{:else if t.flag === 'star'}<span class="flag">★</span>{/if}
		<div class="title-field">
			{#if completed}
				<span class="completed-title">{t.title}</span>
			{:else if account.simple}
				<textarea rows="1" aria-label="任务标题" bind:this={title} {@attach listenNote} maxlength="500" data-tid={id} data-testid="title" value={t.title} onkeydown={onkey} onchange={commit}></textarea>
			{:else}
				<input bind:this={title} {@attach listenNote} maxlength="500" data-tid={id} data-testid="title" value={t.title} onkeydown={onkey} onchange={commit} />
			{/if}
			<Note bind:this={editor} value={t.note} readonly={!!completed} change={v=>store.edit(id,{note:v||null})}
				back={()=>{title?.focus();title?.setSelectionRange(caret,caret);}} />
		</div>
		{#if (isTop && t.tier) || t.due_date || t.planned_date || (enabled('reminders') && t.remind_at) || total || t.status === 'cancelled'}
			<div class="meta">
				{#if isTop && t.tier}<span class="tier">{account.simple?['','今天必做','重要','普通','有空再做'][t.tier]:'T'+t.tier}</span>{/if}
				{#if t.status === 'cancelled'}<span>已取消</span>{/if}
				{#if t.due_date}
					<span class="due" class:overdue={dueState === 'overdue'} class:due-today={dueState === 'today'} title={dueState === 'overdue' ? '已过期' : '截止日期'}>
						<svg aria-hidden="true" viewBox="0 0 16 16"><rect x="2" y="3.5" width="12" height="11" rx="2"/><path d="M5 2v3m6-3v3M2 7h12"/></svg>
						<time datetime={t.due_date} aria-label="截止日期 {t.due_date}">{dueLabel}{t.due_time ? ' ' + t.due_time : ''}{account.simple?' 截止':''}</time>
					</span>
				{/if}
				{#if t.planned_date}<span class="due">{account.simple ? dateText(t.planned_date)+' 做' : '安排 '+dateText(t.planned_date)}</span>{/if}
				{#if enabled('reminders') && t.remind_at}
					<span class="due" title="提醒时间">{dateText(t.remind_at.slice(0,10))} {t.remind_at.slice(11)} 提醒</span>
				{/if}
				{#if total}
					<span class="count" class:complete={allKidsDone} title="已完成 {finished} 个子任务，共 {total} 个（不含已取消）" role="img" aria-label="子任务已完成 {finished} 项，共 {total} 项">
						<svg aria-hidden="true" viewBox="0 0 16 16"><rect x="2" y="2" width="12" height="12" rx="3"/><path d="m5 8 2 2 4-4"/></svg>
						{finished}/{total}
					</span>
				{/if}
			</div>
		{/if}
		{#if !completed}
			<button class="icon-btn add" data-testid="add-sub" onclick={() => addChild(false)} aria-label="添加子任务">
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
			</button>
			<button class="grip" use:sortHandle disabled={!sortable} aria-label="排序 {t.title}" title="拖拽排序" aria-keyshortcuts="ArrowUp ArrowDown">
				<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="3" r="1.25"/><circle cx="10.5" cy="3" r="1.25"/><circle cx="5.5" cy="8" r="1.25"/><circle cx="10.5" cy="8" r="1.25"/><circle cx="5.5" cy="13" r="1.25"/><circle cx="10.5" cy="13" r="1.25"/></svg>
			</button>
		{/if}
		<button class="icon-btn open" class:always={!!completed} data-testid="open-detail" onclick={() => openTask(id)} aria-label="查看详情">
			<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6" /></svg>
		</button>
	</div>

	{#if !completed && ui.draft?.parent === id && ui.draft.after === null}
		<Draft depth={depth + 1} />
	{/if}

	{#if !completed && isTop && !done && allKidsDone && !hidden && ui.draft?.parent !== id}
		<div class="hint" data-hint-for={id}>子项都完成了 · <button onclick={check}>整体打勾？</button></div>
	{/if}

	{#if !hidden && kids.length}
		<div>
			{#each kids as k (k.id)}
				<TaskNode id={k.id} depth={depth + 1} sortable={kids.length > 1} {completed} {today} />
			{/each}
		</div>
	{/if}

	<!-- 草稿：追加为本任务的子项 / 插在本任务整块之后成为同级 -->
	{#if !completed && ui.draft?.parent === id && ui.draft.after === undefined && !ui.draft.before}
		<Draft depth={depth + 1} />
	{/if}
	{#if !completed && ui.draft?.after === id}
		<Draft {depth} />
	{/if}
</div>
{/if}

<style>
	.row { display: flex; align-items: center; gap: var(--task-gap); min-height: 48px; padding-left: calc(var(--task-inset) + var(--level-indent)); }
	.task { position: relative; transition: opacity .15s ease-out; }
	.task.top-level { padding-block: 3px; }
	.capsule { border-radius: 999px; background: var(--tier-fill, var(--soft)); padding-right: var(--task-inset); }
	.capsule input, .capsule .completed-title { font-weight: 500; }
	.capsule:has(input:focus-visible) { outline: 2px solid var(--tier-accent, var(--line)); outline-offset: -2px; }
	.task:global([data-dragging]) { opacity: .4; }
	.task:global([data-drop])::after { content: ''; position: absolute; z-index: 1; inset-inline: calc(var(--level-indent) + var(--lead)) 0; height: 3px; border-radius: 2px; background: var(--pink-ink); pointer-events: none; }
	.task:global([data-drop='before'])::after { top: -1px; }
	.task:global([data-drop='after'])::after { bottom: -1px; }
	.chk { width: var(--task-check); height: 44px; min-width: 0; display: grid; place-items: center; flex: none; padding: 0; }
	.fold-btn, .fold-slot { width: var(--task-fold); height: 44px; flex: none; display: grid; place-items: center; padding: 0; margin: 0; }
	.fold-btn { color: var(--muted); }
	.fold-btn:hover, .fold-btn:focus-visible { color: var(--tier-ink, var(--ink)); }
	.fold-btn svg { transition: transform .18s; }
	.fold-btn svg.down { transform: rotate(90deg); }
	.meta {max-width:100%;flex-wrap:wrap}
	.meta, .due, .count { display: flex; align-items: center; gap: 4px; flex: none; white-space: nowrap; }
	.meta { gap: 10px; font-size: 12px; color: color-mix(in srgb, var(--ink) 40%, var(--muted)); font-variant-numeric: tabular-nums; }
	.meta svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
	@media (max-width: 899px) {
		.row { min-height: 44px; }
		.add { display: none; }
	}
	.ring { width: var(--task-ring); height: var(--task-ring); border-radius: 50%; border: 2px solid var(--ring); display: grid; place-items: center; color: var(--on-pink); transition: background-color .2s, border-color .2s, transform .15s; }
	.chk:active .ring { transform: scale(.85); }
	.chk:hover .ring { border-color: var(--pink); }
	.chk.on .ring { background: var(--pink); border-color: var(--pink); }
	.row:has(:global(.note)) { align-items:flex-start; border-radius:var(--r-md); }
	.row:has(:global(.note)) :is(.meta,.flag) { margin-top:13px; }
	.row:has(:global(.note)) :is(.add,.open,.grip) { margin-top:5px; }
	.title-field { grid-template-columns:minmax(0,1fr); flex: 1; min-width: 0; display: grid; align-items: center; min-height: 44px; }
	.row[data-tier='1'] { --tier-fill: #fce8f1; --tier-accent: #f5c8de; --tier-ink: #8a365e; }
	.row[data-tier='2'] { --tier-fill: #fff0dc; --tier-accent: #f8d9af; --tier-ink: #825019; }
	.row[data-tier='3'] { --tier-fill: #e8f5e3; --tier-accent: #cde8c3; --tier-ink: #37682b; }
	.row[data-tier='4'] { --tier-fill: #e7f1ff; --tier-accent: #c7def8; --tier-ink: #2f5d85; }
	:global([data-theme='dark']) .row[data-tier='1'] { --tier-fill: #34222c; --tier-accent: #5a3448; --tier-ink: #f6bcd8; }
	:global([data-theme='dark']) .row[data-tier='2'] { --tier-fill: #33291d; --tier-accent: #5a4326; --tier-ink: #f2cd98; }
	:global([data-theme='dark']) .row[data-tier='3'] { --tier-fill: #20301e; --tier-accent: #35502f; --tier-ink: #b7dfa9; }
	:global([data-theme='dark']) .row[data-tier='4'] { --tier-fill: #1d2a39; --tier-accent: #2f4560; --tier-ink: #aecdf0; }
	input { padding:0; width: 100%; min-width: 0; height: 44px; border: 0; background: transparent; font-size: 17px; outline: none; }
	textarea {
		field-sizing:content; min-height:44px; width:100%; resize:none;
		border:none; padding:9px 0; line-height:26px; background:transparent; font-size:17px;
		overflow-wrap:anywhere; color:inherit; border-radius:8px
	}
	textarea:focus {outline:2px solid var(--pink)}
	.completed-title { padding: 6px 2px; overflow-wrap: anywhere; }
	.done input { color: var(--muted); text-decoration: line-through; }
	.tier { font-size: 10px; font-weight: 600; line-height: 1; padding: 4px 7px; border-radius: 999px; flex: none; background: var(--tier-accent); color: var(--tier-ink); }
	.count.complete { color: var(--green-ink); }
	.due.due-today { color: var(--pink-ink); }
	.due.overdue { color: var(--danger); }
	.flag { color: var(--pink-ink); font-weight: 700; font-size: 14px; flex: none; }
	.add, .open { background: transparent; opacity: 0; width: 32px; height: 32px; }
	.grip { display: grid; place-items: center; flex: none; width: 28px; height: 44px; padding: 0; color: var(--muted); cursor: grab; touch-action: none; user-select: none; opacity: .45; }
	.grip:disabled { visibility: hidden; }
	.grip:active { cursor: grabbing; }
	.grip:hover, .grip:focus-visible, .row:hover .grip { opacity: 1; }
	.row:hover .add, .row:hover .open, .row:focus-within .add, .row:focus-within .open { opacity: 1; }
	.open.always, .open:focus-visible { opacity: .65; }
	@media (hover: none) { .add, .open { opacity: .6; } .grip { opacity: .75; } }
	@media (max-width: 899px) {
		.open { width: 26px; }
		.grip { width: 36px; }
		input { font-size: 16px; }
	}
	@media (max-width: 540px) {
		.row:has(.due, .count) { flex-wrap: wrap; row-gap: 0; padding-bottom: 9px; }
		.capsule:has(.due, .count) { border-radius: var(--r-md); }
		.row:has(.due, .count) .meta { order: 1; width: 100%; padding-left: calc(var(--task-fold) + var(--task-check) + 2 * var(--task-gap)); margin-top: -4px; }
	}
	.hint { font-size: 13px; color: var(--muted); margin: 0 0 4px calc(var(--level-indent) + var(--lead)); }
	.hint button { color: var(--pink-ink); font-weight: 500; text-decoration: underline; }
</style>
