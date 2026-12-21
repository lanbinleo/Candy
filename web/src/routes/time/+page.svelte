<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { goto, pushState, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { ApiError, errorText } from '#lib/api.ts';
	import { toast } from '#lib/toast.svelte.ts';
	import { watchJournal } from '#lib/time/cache.ts';
	import { outbox } from '#lib/time/outbox.svelte.ts';
	import { calendarDate, Journal, type JournalMode } from '#lib/time/journal.svelte.ts';
	import { time, timeline, nextGap, clock, duration, entryColor, skipped, SKIPPED, type Entry, type Slot } from '#lib/time/client.ts';
	import CaptureDone from '#lib/time/CaptureDone.svelte';
	import EntryDetails from '#lib/time/EntryDetails.svelte';
	import Capture from '#lib/time/Capture.svelte';
	import Review from '#lib/time/Review.svelte';
	import Insights from '#lib/time/Insights.svelte';
	import Sheet from '#lib/Sheet.svelte';
	import DayOverview from '#lib/time/DayOverview.svelte';

	const journal = new Journal();
	const slots = $derived(timeline(journal.rows ?? []));
	const cursor = $derived(nextGap(slots));
	const review = $derived(journal.mode === 'review');
	let busy = $state(false);
	let sheetBusy = $state(false), sheetDirty = $state(false);
	let sheet = $state<ReturnType<typeof Sheet>>();
	let mounted = false;
	let overlay = $state.raw<{ descriptor: NonNullable<App.PageState['journalDialog']>; slot: Slot } | null>(null);
	const hasPendingCapture = $derived(outbox.rows.some(entry => entry.date === journal.date));
	const canWrite = $derived(!journal.offline && !busy && journal.rows !== null && !hasPendingCapture);
	const canCapture = $derived(!busy && !!journal.config && !!journal.date && (journal.rows !== null || journal.offline));

	let now = $state(Date.now());
	let lastPartial = $state<string | null>(null);
	const formatter = $derived(new Intl.DateTimeFormat('sv-SE', {
		timeZone: journal.config?.time_zone ?? 'Asia/Shanghai', year:'numeric', month:'2-digit',
		day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'
	}));
	const local = $derived(formatter.format(now));
	const today = $derived(local.slice(0,10));
	const currentMinute = $derived(Number(local.slice(11,13))*60 + Number(local.slice(14,16)));
	function status(entry: Entry) {
		const category = journal.config?.categories.find(c => c.id === entry.category_id);
		if (skipped(entry) || (entry.bucket ?? category?.bucket) === 'sleep') return null;
		if (entry.date > today || (entry.date === today && entry.start_min+entry.duration_min > currentMinute)) return null;
		return entry.happiness !== null && entry.people.length && entry.location !== null ? 'complete' : 'pending';
	}
	const pending = $derived(slots.filter(s => s.entry && status(s.entry) === 'pending'));
	const currentUrl = $derived(page.shallow?.url ?? page.url);
	const filtered = $derived(review && currentUrl.searchParams.get('filter') === 'pending');
	function filter(on: boolean) {
		const url = viewUrl();
		if (on) url.searchParams.set('filter','pending'); else url.searchParams.delete('filter');
		if (url.href !== currentUrl.href) pushState(url,page.state);
	}

	function viewUrl() {
		const url = new URL(currentUrl.href);
		if (journal.date) url.searchParams.set('date', journal.date);
		if (review) url.searchParams.set('view', 'review'); else url.searchParams.delete('view');
		if (review && journal.week) url.searchParams.set('span', 'week'); else url.searchParams.delete('span');
		return url;
	}

	function navigate(date: string, mode = journal.mode, week = journal.week) {
		if (!calendarDate(date) || busy) return;
		const previousRange = journal.from;
		const previousDate = journal.date;
		journal.select(date);
		journal.mode = mode;
		journal.week = week;
		void replaceState(viewUrl(), page.state);
		if (previousDate !== date || previousRange !== journal.from || !journal.rows) return journal.refresh();
	}

	async function showDay(date: string) {
		await navigate(date, 'review', false);
		if (journal.date !== date || !review || journal.week) return;
		const heading = document.getElementById('happiness-heading');
		heading?.focus({ preventScroll:true });
		heading?.scrollIntoView({ block:'start' });
	}

	async function openEntry(id: string, date = journal.date) {
		if (date !== journal.date) await navigate(date, 'review', false);
		if (journal.date !== date || !review) return;
		const slot = slots.find(s => s.entry?.id === id);
		if (slot) show('review', slot);
		else toast.show(journal.offline ? '这一天的记录尚未缓存' : '这段记录已经更新，请刷新小结');
	}

	function jumpToReview() {
		filter(true);
		const heading = document.getElementById('review-heading');
		heading?.focus({ preventScroll:true });
		heading?.scrollIntoView({ block:'start' });
	}

	function show(kind: 'capture' | 'gap' | 'review', slot?: Slot) {
		if (!slot || busy || (kind !== 'review' && !canCapture)) return;
		const descriptor = { kind, date: journal.date, start: slot.start, id: slot.entry?.id };
		const navigate = page.state.journalDialog ? replaceState : pushState;
		void navigate(viewUrl(), { ...page.state, journalDialog: descriptor });
	}

	function close() {
		if (page.state.journalDialog) history.back();
	}
	// 程序关闭（保存成功等）也走弹层的退场动画
	const finish = () => (sheet ? sheet.dismiss(true) : close());

	// Shallow history lets Back close the sheet and Forward reopen the same block.
	// Keep the entry snapshot for an open editor, including its concurrency token.
	$effect(() => {
		const next = page.state.journalDialog;
		if (!next) {
			if (overlay) {
				overlay = null;
				untrack(() => {
					if (mounted && currentUrl.pathname === '/time' && currentUrl.href !== viewUrl().href) void replaceState(viewUrl(), page.state);
				});
			}
			return;
		}
		const current = overlay?.descriptor;
		if (current && current.kind === next.kind && current.date === next.date && current.start === next.start && current.id === next.id) return;
		if ((!journal.rows && !journal.offline) || journal.date !== next.date) return;
		const slot = next.saved ? { start:next.saved.start_min, end:next.saved.start_min+next.saved.duration_min, entry:next.saved } : slots.find(s => next.id ? s.entry?.id === next.id : !s.entry && s.start === next.start);
		if (slot) overlay = { descriptor: next, slot };
		else close();
	});

	onMount(() => {
		mounted = true;
		journal.start(new URL(currentUrl.href));
		const resume = () => { if (!document.hidden) void journal.reload(); };
		const offline = () => { journal.offline = true; };
		const unsubscribe = watchJournal(change => {
			if (change.type === 'logout') {
				journal.clear();
				overlay = null;
				void goto('/login', { replaceState: true });
			} else if (change.type === 'reset') {
				if (overlay) close();
				journal.clear();
				void journal.reload();
			} else if (change.type === 'confirmed') {
				journal.accept(change.entries);
			} else if (change.type === 'config' || (change.type === 'dates' && change.tagUsage)) {
				void journal.reload();
			} else if (change.type === 'dates' && change.dates.some(d => d >= journal.from && d <= journal.date)) {
				void journal.refresh();
			}
		});
		window.addEventListener('online', resume);
		window.addEventListener('offline', offline);
		document.addEventListener('visibilitychange', resume);
		let clockTimer: number;
		const updateClock = () => {
			now = Date.now();
			clockTimer = window.setTimeout(updateClock, 60_000 - now % 60_000);
		};
		updateClock();
		const timer = window.setInterval(() => {
			if (!document.hidden && navigator.onLine && !overlay && !busy && !journal.refreshing) void journal.reload();
		}, 30_000);
		return () => {
			mounted = false;
			journal.stop();
			unsubscribe();
			clearInterval(timer);
			clearTimeout(clockTimer);
			window.removeEventListener('online', resume);
			window.removeEventListener('offline', offline);
			document.removeEventListener('visibilitychange', resume);
		};
	});

	function shortcut(e: KeyboardEvent) {
		if (overlay || e.repeat || e.metaKey || e.altKey || e.ctrlKey || e.isComposing || review) return;
		if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches('input,select,textarea'))) return;
		if (e.key.toLowerCase() === 'n' && canCapture) { e.preventDefault(); show('capture', cursor); }
	}

	function logged(added: Entry[]) {
		const last = added.at(-1)!;
		if (!mounted || !overlay || !page.state.journalDialog) return;
		if (journal.date !== last.date) {
			journal.select(last.date);
			void journal.refresh();
		}
		replaceState(viewUrl(),{...page.state,journalDialog:{kind:'done',date:last.date,start:last.start_min,saved:last,key:added[0].id,firstStart:added.length>1 ? added[0].start_min : undefined}});
	}

	async function mutate(action: () => Promise<unknown>, message: string) {
		if (!canWrite) return;
		busy = true;
		if (overlay) finish();
		try {
			await action();
			if (mounted) { toast.show(message, null, 2400); await journal.refresh(); }
		} catch (e) {
			if (mounted) {
				if (e instanceof ApiError && !e.status) journal.offline = true;
				journal.error = errorText(e);
			}
		} finally { busy = false; }
	}

	function fill(slot: Slot, title: string) {
		if (!canCapture) return;
		try {
			outbox.add({ date: journal.date, start_min: slot.start, duration_min: slot.end - slot.start,
				title, category_id: title === '略过' ? SKIPPED : title === '刷手机' ? 'stolen' : 'maintenance' });
			finish();
			toast.show(title === '略过' ? '已略过，这段不计入统计' : '空段已补齐', null, 2400);
		} catch (e) { toast.show(errorText(e)); }
	}

	function skip(slot: Slot) { fill(slot, '略过'); }

	function merge(slot: Slot, previous: Entry) {
		void mutate(() => time.patch(previous, { duration_min: slot.end - previous.start_min }), '已合并到上一段');
	}

	function reviewed(id:string, saved?:Entry) {
		const dialog = page.state.journalDialog;
		if (!mounted || dialog?.kind !== 'review' || dialog.id !== id) return;
		lastPartial = saved && filtered && status(saved) === 'pending' ? saved.id : null;
		if (saved && filtered && status(saved) === 'complete') {
			const rest = pending.filter(s => s.entry?.id !== saved.id && !outbox.rows.some(e => e.id === s.entry?.id));
			const next = rest.find(s => s.start > saved.start_min) ?? rest[0];
			if (next) { show('review', next); void journal.refresh(); return; }
			if (!pending.some(s => s.entry?.id !== saved.id)) { finish(); toast.show('今天都复盘完了'); void journal.refresh(); return; }
		}
		finish();
		toast.show('时间线已更新', null, 2400);
		void journal.refresh();
	}
</script>

<svelte:head><title>日迹 · Candy</title></svelte:head>
<svelte:window onkeydown={shortcut}/>
<div class="stack page journal">
	<header class="page-head">
		<h1 class="h1">日迹</h1><span class="spacer"></span>
		<div class="seg" role="group" aria-label="日迹视图">
			{#each [{ id: 'capture', label: '记录' }, { id: 'review', label: '复盘' }] as m}
				<button aria-pressed={journal.mode === m.id} disabled={!journal.config || busy}
					onclick={() => navigate(journal.date, m.id as JournalMode)}>{m.label}</button>
			{/each}
		</div>
	</header>

	{#if journal.config && journal.date}
		<DayOverview date={journal.date} today={journal.config.today} slots={journal.rows ? slots : null}
			categories={journal.config.categories} {review} change={(d) => navigate(d)} />
	{/if}
	{#if journal.offline}
		<div class="notice state-note feedback" role="status">
			<span>{journal.rows ? '离线 · 正在查看已缓存的日迹' : '离线 · 这一天尚无缓存'}</span>
			<button disabled={journal.refreshing} onclick={() => journal.reload()}>重试</button>
		</div>
	{/if}
	{#if journal.error}
		<div class="notice warn feedback" role="alert"><span>{journal.error}</span><button onclick={() => journal.reload()}>重新加载</button></div>
	{/if}
	{#each outbox.failures as item (item.key)}
		<div class="notice warn feedback failure" role="alert">
			<span>「{item.input.title}」上传失败，已保存在本机。{item.input.date} {clock(item.input.start_min)} · {duration(item.input.duration_min)} · {item.error}</span>
			<button onclick={() => outbox.retry(item)}>重试上传</button>
			<button onclick={() => { if (confirm('移除这条尚未上传的本机记录？')) outbox.discard(item); }}>移除本机记录</button>
		</div>
	{/each}

	{#if journal.config && (journal.rows || journal.offline)}
		{#if review}
			<div class="range"><div class="seg" role="group" aria-label="统计范围">
				<button aria-pressed={!journal.week} onclick={() => navigate(journal.date, 'review', false)}>当日小结</button>
				<button aria-pressed={journal.week} onclick={() => navigate(journal.date, 'review', true)}>近七天</button>
			</div>{#if pending.length}<button class="jump-review" onclick={jumpToReview}>待复盘 {pending.length} 段 <span aria-hidden="true">↓</span></button>{/if}</div>
			{#if journal.summary}<Insights stats={journal.summary} categories={journal.config.categories} prefs={journal.config.settings} day={showDay} open={openEntry}/>
			{:else}<div class="notice" role="status">{journal.offline ? '这个统计区间尚无缓存' : '正在读取小结…'}</div>{/if}
		{:else}
			<div class="actions">
				<button class="btn pink sm" title="记一段（快捷键 N）" aria-keyshortcuts="N" disabled={!canCapture || !cursor} onclick={() => show('capture', cursor)}>
					<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>记一段
				</button>
				<button class="btn ghost sm" title="按设置里的入睡、起床时间填满空白" disabled={!canWrite || !cursor} onclick={() => mutate(() => time.sleep(journal.date), '已填入睡眠')}>填入睡眠</button>
				<a class="icon-btn prefs" href="/settings" title="日迹设置" aria-label="日迹设置">
					<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h7m5 0h4M4 17h3m5 0h8"/><circle cx="13.5" cy="7" r="2.5"/><circle cx="9.5" cy="17" r="2.5"/></svg>
				</a>
			</div>
		{/if}

		<section class="card timeline" aria-label={review ? '逐段复盘' : '时间线'}>
			<div class="list-head"><h2 class="h2" id="review-heading" tabindex="-1">{review ? '逐段复盘' : '时间线'}</h2>{#if review}<div class="seg" role="group" aria-label="复盘筛选"><button aria-pressed={!filtered} onclick={() => filter(false)}>全部</button><button aria-pressed={filtered} onclick={() => filter(true)}>待复盘 {pending.length}</button></div>{:else}<span class="pill">{journal.rows?.length ?? 0} 段</span>{/if}</div>
			{#each (filtered ? pending : slots) as s (s.entry?.id ?? 'gap-' + s.start)}
				{#if s.entry && skipped(s.entry)}
					{#if !review}
					<button class="slot empty passed" disabled={outbox.rows.some(row => row.id === s.entry?.id)} onclick={() => show('review', s)}>
							<time>{clock(s.start)}<small>{clock(s.end)}</small></time><i></i>
							<span class="event">略过<small>{duration(s.end - s.start)} · 不计入统计</small></span>
						</button>
					{/if}
				{:else if s.entry}
					{@const e = s.entry}
						{@const cat = journal.config.categories.find(c => c.id === e.category_id)}
					<button class="slot" class:partial={filtered && lastPartial === e.id} disabled={outbox.rows.some(row => row.id === e.id)} onclick={() => show('review', s)}>
						<time>{clock(s.start)}<small>{clock(s.end)}</small></time>
							<i class:warning={(e.bucket ?? cat?.bucket) === 'stolen'} style:background-color={entryColor(e, journal.config.categories)}></i>
							<span class="event"><strong>{e.title}</strong><small>{cat?.name ?? '分类待同步'} · {duration(e.duration_min)}{outbox.rows.some(row => row.id === e.id) ? ' · 待同步' : ''}<EntryDetails entry={e} tags={journal.config.tags}/></small></span>
						{#if status(e) || e.happiness !== null}<span class="pill score" class:incomplete={status(e)==='pending'} aria-label={status(e)==='pending' && e.happiness!==null ? e.happiness+' 分，待复盘' : undefined}>{e.happiness === null ? '待复盘' : e.happiness+' 分'}</span>{/if}
					</button>
				{:else if !review}
					<button class="slot empty" disabled={!canCapture} onclick={() => show(s.end-s.start <= 30 ? 'gap' : 'capture', s)}>
						<time>{clock(s.start)}<small>{clock(s.end)}</small></time><i></i>
						<span class="event">未填时段<small>{duration(s.end - s.start)}</small></span><b aria-hidden="true">＋</b>
					</button>
				{/if}
			{/each}
			{#if filtered && journal.rows && !pending.length}<p class="label">今天都复盘完了</p>{:else if review && !journal.rows?.length}<p class="label">当天还没有记录。</p>{/if}
			{#if !review && journal.summary}
				<div class="totals"><span>可支配 {duration(journal.summary.buckets.discretionary)} / 目标 2–5 小时</span><span>被偷走 {duration(journal.summary.buckets.stolen)}</span></div>
			{/if}
		</section>
	{:else if !journal.offline && !journal.error}
		<div class="card pending" role="status">正在读取日迹…</div>
	{/if}
</div>

{#if overlay && journal.config}
	{@const slot = overlay.slot}
	{@const kind = overlay.descriptor.kind}
	<Sheet bind:this={sheet} title={kind === 'capture' || kind === 'done' ? '记一段' : kind === 'review' ? (skipped(slot.entry) ? '略过 ' + clock(slot.start) + ' – ' + clock(slot.end) : '时间块复盘') : '补齐 ' + clock(slot.start) + ' – ' + clock(slot.end)}
		{close} locked={sheetBusy || busy} dirty={kind === 'review' && sheetDirty} wide={kind === 'review'}>
		{#key overlay}
			{#if kind === 'done' && slot.entry}
				{@const saved = slot.entry}
				<CaptureDone entry={saved} firstStart={overlay.descriptor.firstStart} confirmed={journal.rows?.find(e => e.source_ref === saved.source_ref && e.id !== saved.id)} failure={outbox.failures.find(f => f.key === overlay?.descriptor.key)?.error} offline={journal.offline} next={slots.find(s => !s.entry && s.start >= slot.end)} capture={s => show('capture',s)} review={e => show('review',{start:e.start_min,end:e.start_min+e.duration_min,entry:e})} {finish}/>
			{:else if kind === 'capture'}
				<Capture config={journal.config} date={journal.date} {slot} saved={logged} offline={journal.offline} bind:busy={sheetBusy}
					skip={(start, end) => skip({ start, end })}/>
			{:else if kind === 'review' && slot.entry && skipped(slot.entry)}
				{@const entry = slot.entry}
				<div class="gap-sheet">
					<p class="label">这 {duration(slot.end - slot.start)}已略过，不计入统计。想补记的话先恢复成空白。</p>
					<button class="btn sm block" disabled={!canWrite} onclick={() => mutate(() => time.remove(entry), '已恢复为未填')}>恢复为未填</button>
				</div>
			{:else if kind === 'review' && slot.entry}
				{@const entry = slot.entry}
				{#if journal.config.categories.some(c => c.id === entry.category_id)}
				<Review entry={slot.entry} config={journal.config} done={saved => reviewed(entry.id,saved)} remaining={filtered ? pending.length : undefined} offline={journal.offline} bind:busy={sheetBusy} bind:dirty={sheetDirty}
					created={tag => { if (journal.config && !journal.config.tags.some(t => t.id === tag.id)) journal.config = { ...journal.config, tags: [...journal.config.tags, tag] }; }}/>
				{:else}
					<p class="notice">这条记录的分类尚未同步。<button onclick={() => journal.reload()}>重新加载</button></p>
				{/if}
			{:else}
				{@const previous = journal.rows?.find(e => e.start_min + e.duration_min === slot.start)}
				<div class="gap-sheet">
					<p class="label">这 {duration(slot.end - slot.start)}在做什么？</p>
					<div class="gap-actions">
						{#each ['通勤','课间·过渡','刷手机'] as name}<button class="btn ghost sm" disabled={!canCapture} onclick={() => fill(slot, name)}>{name}</button>{/each}
						{#if previous && !skipped(previous)}<button class="btn ghost sm" disabled={!canWrite} onclick={() => merge(slot, previous)}>并入「{previous.title}」</button>{/if}
						<button class="btn ghost sm" disabled={!canCapture} onclick={() => skip(slot)}>略过</button>
					</div>
					<button class="btn sm block" disabled={!canCapture} onclick={() => show('capture', slot)}>自己填写…</button>
				</div>
			{/if}
		{/key}
	</Sheet>
{/if}

<style>
	.page-head, .actions, .list-head, .feedback, .totals { display: flex; align-items: center; gap: 8px; }
	.page-head { padding: 2px 2px 0; }
	.actions > *, .feedback button { min-height: 44px; }
	.actions { flex-wrap: wrap; } .prefs { margin-left: auto; }
	.actions svg { width: 19px; height: 19px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
	.gap-sheet { display: grid; gap: 12px; } .gap-sheet p { margin: 0; }
	.gap-actions { display: flex; flex-wrap: wrap; gap: 8px; }
	.gap-actions button { max-width: 100%; height: auto; min-height: 44px; overflow-wrap: anywhere; }
	.range { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px; }
	.jump-review { min-height:36px; padding:0 8px; font-size:13px; color:var(--ink); }
	.jump-review span { color:var(--pink-ink); }
	#review-heading { scroll-margin-top:16px; }
	.list-head .seg {margin-left:auto;} .score { align-self:start; min-width:3.5rem; text-align:center; justify-content:center; }
	.slot.partial { background:var(--pink-soft); } .score.incomplete {border:1px dashed var(--pink-ink);background:var(--pink-soft);color:var(--pink-ink)}
	.list-head { padding-bottom: 8px; } .list-head h2 { margin: 0; }
	.slot { width: 100%; display: grid; grid-template-columns: 45px 5px minmax(0,1fr) auto; align-items: center; gap: 12px; padding: 9px 2px; min-height: 56px; text-align: left; border-top: 1px solid var(--line); }
	.slot i { align-self: stretch; border-radius: 999px; }
	.slot time, .score, .totals { font-variant-numeric: tabular-nums; }
	.slot time { font-size: 13px; } .event { min-width: 0; overflow-wrap: anywhere; font-size: 15px; }
	.slot strong { font-weight: 550; } .slot small { display: block; margin-top: 2px; color: var(--muted); font-size: 12px; }
	.empty .event, .empty b { color: var(--muted); } .empty i { border: 1px dashed var(--faint); }
	.passed .event { color: var(--faint); } .passed i { border-style: solid; border-color: var(--line); background: repeating-linear-gradient(135deg,transparent 0 3px,var(--hatch) 3px 4px); }
	.empty b { width: 30px; text-align: center; font-weight: 400; }
	.warning { background-image: repeating-linear-gradient(135deg,transparent 0 4px,var(--stripe) 4px 6px); }
	.totals { border-top: 1px solid var(--line); padding-top: 10px; flex-wrap: wrap; justify-content: space-between; font-size: 12px; color: var(--muted); }
	.pending, .state-note { color: var(--muted); } .pending { min-height: 96px; }
	.feedback { justify-content: space-between; flex-wrap: wrap; } .feedback button { text-decoration: underline; }
	.failure { justify-content: flex-start; } .failure span { width: 100%; overflow-wrap: anywhere; }
	.slot { transition: background-color var(--dur-fast); border-radius: 0; }
	.slot:not(:disabled):active { background: var(--soft); }
	@media(hover: hover) { .slot:not(:disabled):hover { background: var(--soft); } }
	@media(max-width: 380px) { .slot { gap: 8px; } }
</style>
