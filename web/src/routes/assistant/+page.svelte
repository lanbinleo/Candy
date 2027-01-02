<script module lang="ts">
	// 原提交和重连订阅可能同时收到同一批自动执行结果。
	let lastMutation = {runId:'', count:0};
</script>

<script lang="ts">
	import CandyMark from '#lib/CandyMark.svelte';
	import SimpleToday from '#lib/SimpleToday.svelte';
	import { account, enabled } from '#lib/account.svelte.ts';
	import { toast } from '#lib/toast.svelte.ts';
	import type { Status } from '#lib/api.ts';
	import Thinking from '#lib/Thinking.svelte';
	import Sheet from '#lib/Sheet.svelte';
	import { store } from '#lib/store.svelte.ts';
	import { invalidateJournal } from '#lib/time/storage.ts';
	import { onMount, tick } from 'svelte';
	import VoiceInput from '#lib/VoiceInput.svelte';
	import { api, ApiError, errorText, type AssistantApproval, type AssistantMessage, type AssistantState } from '#lib/api.ts';
	import { renderAssistantMarkdown } from '#lib/assistant-markdown.ts';

	let assistantState=$state<AssistantState|null>(null);
	let loading=$state(true), sending=$state(false), busy=$state(false), input=$state(''), error=$state('');
	let settingsOpen=$state(false), memoryOpen=$state(false), memoryDraft=$state('');
	let draftMessages=$state<AssistantMessage[]>([]);
	let approvalSelection=$state<Record<string,boolean[]>>({});
	let liveText=$state(''), toolCount=$state(0), toolNames=$state<string[]>([]);
	let activeRunId=$state('');
	let steeringQueue=$state<{id:string;text:string}[]>([]);
	let scroll: HTMLDivElement, thread: HTMLDivElement;
	let editor = $state<HTMLTextAreaElement>();
	let following = true, initialScrollDone = false;
	let plansOpen = $state(false);
	const simple = $derived(account.simple);
	const details = $derived(!simple && enabled('details'));
	// Choose the initial input once. A resized window or the soft keyboard must not interrupt a recording.
	let typing = $state(!matchMedia('(pointer: coarse) and (max-width: 899px)').matches), online = $state(true);
	const voiceFirst = $derived(simple && !typing && !input && enabled('voice') && assistantState?.enabled && online);
	const example = $derived(enabled('reminders') ? '明天下午三点提醒我去取快递' : '帮我记一下，明天去取快递');
	const prompts = $derived(['今天有哪些待办？', ...(enabled('time') ? ['帮我复盘今天的日迹'] : []), '明天怎么安排？']);
	const commands = $derived([
		['/new','开始新对话，保留历史'], ['/history','查看之前的对话'], ['/memory','查看和编辑长期记忆'],
		['/plans','查看近期计划'], ['/compact','整理当前上下文'], ['/settings','助理设置'], ['/help','查看命令']
	].filter(([name]) => (!simple && (name !== '/plans' || enabled('plans')) && (name !== '/compact' || details))));
	let help=$state(false), historyOpen=$state(false);
	let issue=$state('');
	let thought=$state('');
	const matches=$derived(/^\/[a-z]*$/i.test(input.trim()) ? commands.filter(([name])=>name.startsWith(input.trim().toLowerCase())) : []);
	const canSend = $derived(input.trim() && online && (sending ? !!activeRunId : !busy && (assistantState?.enabled || matches.length)));
	const messages=$derived(assistantState?.messages??[]);
	const boundary=$derived(messages.findLastIndex(m=>m.kind==='new_thread'));
	let idleTimer:ReturnType<typeof setTimeout>|undefined;
	let compactTimer:ReturnType<typeof setTimeout>|undefined;

	const displayMessages=$derived([...messages.slice(boundary+1),...draftMessages].filter(message =>
		(details || message.meta?.event !== 'compacted') &&
		(!simple || message.kind !== 'event' || ['approved','rejected','rolled_back'].includes(message.meta?.event))
	));
	const timeZone = $derived(assistantState?.time_zone ?? 'Asia/Shanghai');
	const timeLabel=(iso:string)=>new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',timeZone}).format(new Date(iso));
	const dayLabel=(iso:string)=>new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',weekday:'short',timeZone}).format(new Date(iso));
	const dateKey=(iso:string)=>new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(iso));
	const approvalFor=(message:AssistantMessage)=>assistantState?.approvals.find(a=>a.id===message.meta?.approval_id);
	const toolLabel=(name:string)=>({get_free_time:'查找空档',get_review_suggestions:'查询复盘建议',get_task_stats:'查询完成统计',search_journal:'搜索日迹',get_time_entry:'读取日迹详情',get_task:'读取任务详情',list_tasks:'查询待办',get_day_journal:'查询日迹',get_time_context:'查询日迹分类与标签',get_time_summary:'分析日迹统计',get_plans:'查询计划',create_task:'新增待办',update_task:'修改待办',delete_task:'删除待办',create_time_entry:'补记日迹',update_time_entry:'修改日迹',delete_time_entry:'删除日迹',create_tag:'新增标签',update_tag:'修改标签',create_category:'新增分类',update_category:'修改分类',update_time_settings:'修改日迹设置',create_plan:'安排日程',update_plan:'调整计划',update_memory:'更新记忆',search_web:'搜索网页',fetch_webpage:'读取网页'} as Record<string,string>)[name]??name;
	const planTime=(minute:number)=>[Math.floor(minute/60),minute%60].map(n=>String(n).padStart(2,'0')).join(':');

	let revision = 0;
	let mounted = false, streaming = false;
	let subscription: AbortController | undefined;
	let retryTimer: ReturnType<typeof setTimeout> | undefined;
	let connectionError=$state('');

	function reconnectLater() {
		if (!mounted || !online) return;
		clearTimeout(retryTimer);
		retryTimer=setTimeout(()=>void refresh(),2000);
	}

	function applyState(state:AssistantState) {
		assistantState=state;
		if (!memoryOpen) memoryDraft=state.memory.content;
		loading=false;
		for(const approval of state.approvals)if(!approvalSelection[approval.id])approvalSelection[approval.id]=approval.actions.map(action=>!!action.description?.trim());
	}

	async function refresh() {
		if (!mounted || streaming) return;
		clearTimeout(retryTimer);
		retryTimer=undefined;
		const current = ++revision;
		try {
			const state = await api.assistantState();
			if (!mounted || current !== revision) return;
			// 并发刷新中只有最后一份状态生效，由它统一替换临时消息和运行状态。
			draftMessages=[]; liveText=''; thought=''; activeRunId=''; steeringQueue=[];
			sending=!!state.active_run_id;
			connectionError='';
			applyState(state);
			if (state.active_run_id) {
				void run('/runs/'+encodeURIComponent(state.active_run_id));
			}
			await tick();
			if (scroll && (!initialScrollDone || following)) scroll.scrollTop = scroll.scrollHeight;
			initialScrollDone = true;
		}
		catch(e){
			if (!mounted || current !== revision) return;
			connectionError=errorText(e);
			if (e instanceof ApiError && e.status===0) reconnectLater();
			else sending=false;
		}
		finally {loading=false;}
	}

	function trackScroll() {
		following = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 24;
	}

	async function usePrompt(prompt: string) {
		typing = true;
		input = prompt;
		await tick();
		editor?.focus();
	}

	async function reviewMemory() {
		const activity = assistantState?.settings.last_activity_at;
		if (!mounted || !assistantState?.enabled || sending || busy || !activity ||
			assistantState.settings.last_memory_review_activity_at === activity || Date.now() - Date.parse(activity) < 300_000) return;
		try {
			await api.assistantReviewMemory();
			if (!sending && !busy) await refresh();
		} catch { /* 后台整理失败不打断对话 */ }
	}

	function scheduleIdle() {
		if (!mounted) return;
		clearTimeout(idleTimer);
		idleTimer=setTimeout(reviewMemory,5*60_000);
	}

	function scheduleCompaction(activity:string|undefined) {
		if (!mounted) return;
		clearTimeout(compactTimer);
		if(!activity || assistantState?.settings.last_compacted_activity_at===activity)return;
		const wait=Math.max(1000,30*60_000-(Date.now()-Date.parse(activity)));
		compactTimer=setTimeout(async()=>{
			try{const result=await api.assistantCompact(false);if(result.compacted)await refresh();}
			catch{}
		},wait);
	}

	onMount(()=>{
		mounted=true;
		// 消息增长或输入区变高时保持贴底。用户上滑阅读后，流式更新不抢滚动位置。
		const observer = new ResizeObserver(() => {
			if (following) scroll.scrollTop = scroll.scrollHeight;
		});
		observer.observe(scroll);
		observer.observe(thread);
		online=navigator.onLine;
		const onlineChange=()=>{
			online=navigator.onLine;
			if (online && !streaming) void refresh();
		};
		window.addEventListener('online',onlineChange);window.addEventListener('offline',onlineChange);
		void refresh().then(async()=>{
			if (!mounted || streaming) return;
			if(!simple && (assistantState?.settings?.proactive_daily || (enabled('time') && (assistantState?.settings?.proactive_review || assistantState?.settings?.proactive_weekly)))){
				try{const result=await api.assistantProactive();if(result.generated)await refresh();}catch{}
			}
			const activity=assistantState?.settings?.last_activity_at;
			if(activity&&Date.now()-Date.parse(activity)>=30*60_000&&assistantState?.settings?.last_compacted_activity_at!==activity) {
				try { await api.assistantCompact(false); await refresh(); } catch {}
			}
			scheduleCompaction(activity);
			await reviewMemory();
		});
		scheduleIdle();
		return ()=>{
			mounted=false;
			subscription?.abort();
			observer.disconnect();
			clearTimeout(idleTimer);clearTimeout(compactTimer);clearTimeout(retryTimer);
			window.removeEventListener('online',onlineChange);window.removeEventListener('offline',onlineChange);
		};
	});

	async function command(name:string) {
		if (busy || sending) return;
		error='';
		help=false;
		input='';
		if (name==='/new') {
			const pending=!!assistantState?.approvals.length;
			if (pending && !confirm('开始新对话会取消所有待审批的改动。继续吗？')) return;
			busy=true;
			try {
				await api.assistantNew(pending);
				clearTimeout(compactTimer);
				approvalSelection={}; following=true;
				await refresh();
			} catch(e) { error=errorText(e); }
			finally { busy=false; }
		} else if (name==='/compact') await compact();
		else if (name==='/plans') plansOpen=true;
		else if (name==='/history') historyOpen=true;
		else if (name==='/help') help=true;
		else {
			memoryDraft=assistantState?.memory.content??'';
			memoryOpen=name==='/memory';
			settingsOpen=true;
		}
	}

	async function send() {
		if (!canSend) return;
		const message = input.trim();
		if (sending) {
			const runId = activeRunId;
			const item={id:'steer-'+crypto.randomUUID(),text:message};
			input='';
			error='';
			steeringQueue=[...steeringQueue,item];
			try { await api.assistantSteer(runId,message); }
			catch(e) {
				steeringQueue=steeringQueue.filter(x=>x.id!==item.id);
				input = input ? item.text+'\n'+input : item.text;
				if (activeRunId === runId && e instanceof ApiError && e.code === 'ASSISTANT_IDLE') activeRunId='';
				error=errorText(e);
			}
			return;
		}
		if (matches.length) {
			const exact=matches.find(([name])=>name===message.toLowerCase());
			await command(exact?.[0]??'/help');
			return;
		}
		following = true;
		input='';error='';sending=true;liveText='';activeRunId='';steeringQueue=[];toolCount=0;toolNames=[];scheduleIdle();
		const created_at=new Date().toISOString();
		draftMessages=[{id:'local-'+crypto.randomUUID(),role:'user',content:message,kind:'message',meta:{},created_at}];
		await run('/chat',{message});
	}

	async function decide(approval:AssistantApproval,decision:'approve'|'reject') {
		if (busy || sending) return;
		const indices = approvalSelection[approval.id].flatMap((yes,index)=>yes ? [index] : []);
		busy=true;
		error='';
		following=true;
		toolCount=0;
		toolNames=[];
		try {
			await run('/approvals/'+approval.id,{decision,indices},approval);
		} finally { busy=false; }
	}

	function offerUndo(undo: {id:string;status:Status;rev:number}, owner: string) {
		const unchanged = () => {
			const task = store.tasks[undo.id];
			return account.id === owner && task?.rev === undo.rev && !task.deleted_at && task.status === 'done';
		};
		if (!unchanged()) return;
		toast.show('已完成一项待办', () => {
			if (unchanged()) store.edit(undo.id, {status:undo.status, completed_at:null});
			else toast.show('待办已变动，请在清单中查看');
		}, 10000);
	}

	async function run(path:string, body?:{message?:string;decision?:string;indices?:number[]}, approval?:AssistantApproval) {
		++revision;
		const owner = account.id;
		streaming=true;
		clearTimeout(retryTimer);
		retryTimer=undefined;
		// 切页后原提交仍可同步待办、日迹。只读的重连订阅随页面释放。
		subscription=body ? undefined : new AbortController();
		thought=''; issue='';
		let synced = false;
		async function committed() {
			if (!approval || !body || synced) return;
			synced=true;
			if (assistantState) assistantState.approvals = assistantState.approvals.filter(a=>a.id!==approval.id);
			if (body.decision!=='approve') return;
			sending=true;
			if (assistantState) assistantState.messages.push({
				id:'approved-'+approval.id,role:'system',kind:'event',content:'审批通过',meta:{},created_at:new Date().toISOString()
			});
			await syncChanges(body.indices!.map(i=>approval!.actions[i].name));
		}
		async function syncChanges(names: string[]) {
			if (names.some(name=>/_(time_entry|tag|category|time_settings)$/.test(name))) {
				invalidateJournal({type:'config',summaries:true});
			}
			try { localStorage.setItem('candy-assistant-change',crypto.randomUUID()); } catch {}
			await store.sync();
			if (names.some(name=>name.endsWith('_plan') || name==='update_memory')) {
				try {
					const state=await api.assistantState();
					if (assistantState) {
						assistantState.plans=state.plans;
						assistantState.memory=state.memory;
					}
				} catch (e) { error=errorText(e); }
			}
			if (!store.online || store.error) error='改动已保存，暂时无法同步清单。联网后会自动重试。';
		}
		try {
			const response=await fetch('/api/assistant'+path,{
				method:body ? 'POST' : 'GET', credentials:'same-origin', headers:{'Content-Type':'application/json',Accept:'text/event-stream','X-Candy-User':owner},
				body:JSON.stringify(body), signal:subscription?.signal
			});
			// 读取状态和订阅之间可能刚好完成，直接在 finally 里获取最终结果。
			if (response.status===204) return;
			if (!response.ok) {
				const json = await response.json().catch(()=>null);
				if (body?.message) input = input ? body.message+'\n'+input : body.message;
				throw new Error(json?.error?.message ?? '智能体请求失败');
			}
			if (approval && response.headers.get('content-type')?.includes('application/json')) {
				await response.json();
				await committed();
				return;
			}
			if(!response.body)throw new Error('浏览器未收到流式响应');
			const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
			while(true){
				const {done,value}=await reader.read();if(done)break;
				if (account.id !== owner) { await reader.cancel(); return; }
				buffer+=decoder.decode(value,{stream:true});
				let end:number;while((end=buffer.indexOf('\n\n'))>=0){
					const packet=buffer.slice(0,end);buffer=buffer.slice(end+2);
					const event=packet.match(/(?:^|\n)event:[ \t]*([^\r\n]+)/)?.[1]?.trim();
					const data=packet.match(/(?:^|\n)data:[ \t]*([^\r\n]+)/)?.[1];
					if (!data) continue;
					let payload:any;try{payload=JSON.parse(data)}catch{continue;}
					if(event==='snapshot') {
						applyState(payload.state);
						activeRunId=payload.accepting ? payload.state.active_run_id : '';
						liveText=payload.text;
						thought=payload.thought;
						toolCount=payload.count;
						toolNames=payload.names;
						issue=payload.issue;
						steeringQueue=payload.pending.map((item:AssistantMessage)=>({id:item.id,text:item.content}));
						connectionError='';
					}
					if(event==='run') activeRunId=payload.id;
					if(event==='committed') await committed();
					if(event==='mutated') {
						if (payload.runId && payload.runId===lastMutation.runId && payload.count===lastMutation.count) continue;
						lastMutation={runId:payload.runId,count:payload.count};
						await syncChanges(payload.names ?? []);
						if (payload.undo) offerUndo(payload.undo,owner);
					}
					if(event==='tool_error' || event==='rolled_back') {
						issue=payload.message;
						if(event==='rolled_back') {
							synced=true;
							sending=true;
							if(assistantState && approval) assistantState.approvals=assistantState.approvals.filter(a=>a.id!==approval.id);
							issue='整批未写入。'+issue;
						}
					}
					if(event==='thinking') thought=(thought+payload.text).slice(-512);
					if(event==='delta' || event==='tool') thought='';
					if(event==='delta'){liveText+=payload.text;}
					if(event==='tool'){toolCount=Math.max(toolCount,payload.count??0);if(payload.name&&!toolNames.includes(payload.name))toolNames=[...toolNames,payload.name];}
					if (event === 'steered') {
						if (liveText.trim()) draftMessages.push({
							id:'interim-'+crypto.randomUUID(), role:'assistant', content:liveText,
							kind:'message', meta:{interim:true}, created_at:new Date().toISOString()
						});
						for (const item of payload.messages as AssistantMessage[]) {
							const index = steeringQueue.findIndex(queued => queued.text === item.content);
							if (index >= 0) steeringQueue.splice(index,1);
							draftMessages.push(item);
						}
						liveText = '';
						thought = '';
						issue = '';
					}
					if (event === 'approval' || event === 'done' || event === 'error') activeRunId = '';
					if(event==='error' && (!payload.message || payload.code==='MODULE_DISABLED'))
						error=payload.message || '助理暂时没能处理，请稍后重试';
				}
			}
		} catch(e) {
			if (!mounted && !body) return;
			if (!body || (e instanceof TypeError && activeRunId)) connectionError=errorText(e);
			else error=errorText(e);
			if (approval && !synced && body?.decision==='approve') {
				// 断线可能发生在事务提交和收到事件之间，只核对状态，绝不重复提交。
				const state=await api.assistantState().catch(()=>null);
				if (state && !state.approvals.some(a=>a.id===approval.id)) await committed();
			}
			if (!body) reconnectLater();
		} finally {
			streaming=false;
			activeRunId='';
			if (mounted && !retryTimer) await refresh();
			if (simple && input) typing = true;
			scheduleIdle();
			scheduleCompaction(assistantState?.settings.last_activity_at);
		}
	}

	async function compact() {
		if(busy)return;busy=true;error='';
		try{const result=await api.assistantCompact(true);if(result.compacted)await refresh();else error=result.reason??'暂时不能整理上下文';}
		catch(e){error=errorText(e);}finally{busy=false;}
	}

	async function saveMemory() {
		if(busy||!assistantState)return;busy=true;error='';
		try{await api.assistantMemory(memoryDraft);memoryOpen=false;await refresh();}
		catch(e){error=errorText(e);}finally{busy=false;}
	}

	async function setting(key:string,value:boolean) {
		if(!assistantState)return;const next={...assistantState.settings,[key]:value};assistantState={...assistantState,settings:next};
		try{const saved=await api.assistantSettings({[key]:value});assistantState={...assistantState,settings:saved};}
		catch(e){error=errorText(e);await refresh();}
	}

	async function clearChat() {
		if(!confirm('清空当前功能组合下的所有对话并取消待审批改动？长期记忆和已保存的数据会保留。'))return;
		try{await api.assistantClear();await refresh();settingsOpen=false;}catch(e){error=errorText(e);}
	}

	function selectAction(approval: AssistantApproval, index: number, checked: boolean) {
		approvalSelection[approval.id][index] = checked;
	}

	function reply(message:AssistantMessage) {
		if (simple && message.meta?.error &&
			!/已自动执行|所选改动已执行|改动未写入|今天的 AI 次数/.test(message.content)) {
			return '助理暂时没能处理这条消息。请先查看清单，再决定是否重试。';
		}
		return message.content;
	}

	function onVoice(text:string) {
		input = (input ? input + ' ' : '') + text;
		if (!simple) return;
		if (canSend) void send();
		else typing = true;
	}
</script>

<svelte:head><title>AI 助理 · Candy</title></svelte:head>

<div class="assistant-page stack" class:simple class:quiet={simple && !displayMessages.length && !sending}>
	{#if simple}
		<SimpleToday chatting={!!displayMessages.length || sending}/>
	{:else}
	<header class="head">
		<h1 class="h1">AI 助理</h1>
		<span class="spacer"></span>
		{#if enabled('plans') && assistantState?.plans.length}
			<button class="filter-chip" onclick={()=>plansOpen=true}>近期计划 · {assistantState.plans.length}</button>
		{/if}
		<button class="icon-btn tap" aria-label="AI 设置" title="AI 设置" onclick={()=>settingsOpen=true}>
			<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round">
				<path d="M4 8h8m5.5 0H20M4 16h2.5m5.5 0h8"/><circle cx="15" cy="8" r="2.5"/><circle cx="9" cy="16" r="2.5"/>
			</svg>
		</button>
	</header>
	{/if}
	{#if historyOpen}
		<Sheet title="之前的对话" close={()=>historyOpen=false} wide>
			<div class="stack">
				{#each messages.slice(0,Math.max(0,boundary)).filter(m=>details || m.meta?.event!=='compacted') as item (item.id)}
					{#if item.kind==='new_thread'}<div class="date-divider">新对话</div>
					{:else}
						<div class="history">
							<div class="speaker">{item.role==='user'?'我':item.role==='assistant'?'Candy':'系统'} <time>{dayLabel(item.created_at)} {timeLabel(item.created_at)}</time></div>
							{#if item.role==='assistant'}<div class="markdown">{@html renderAssistantMarkdown(item.content)}</div>
							{:else}<div class="plain">{item.content}</div>{/if}
						</div>
					{/if}
				{:else}<span class="label">还没有之前的对话</span>{/each}
			</div>
		</Sheet>
	{/if}
	{#if settingsOpen}
		<Sheet title="助理设置" close={()=>{settingsOpen=false;memoryOpen=false;}} locked={busy}
			dirty={memoryOpen && memoryDraft !== assistantState?.memory.content}>
			<div class="settings">
			{#if error}<div class="notice warn" role="alert">{error}</div>{/if}
			{#if details}<label class="switch-row"><span>显示工具详情</span><input type="checkbox" checked={!!assistantState?.settings?.show_tool_details} onchange={e=>setting('show_tool_details',e.currentTarget.checked)}/></label>{/if}
			<label class="switch-row"><span>允许 AI 自动执行部分写入</span><input type="checkbox" checked={!!assistantState?.settings?.auto_execute} onchange={e=>setting('auto_execute',e.currentTarget.checked)}/></label>
			<div class="setting-note">开启后可自动新增或修改待办{enabled('time') ? '、日迹' : ''}{enabled('plans') ? '、计划' : ''}。{enabled('time')?'删除、标签、分类、日迹设置及长期记忆仍需逐项审批。':'删除及长期记忆仍需逐项审批。'}</div>
			<label class="switch-row"><span>允许联网搜索与读取网页</span><input type="checkbox" checked={assistantState?.settings?.web_enabled!==0} onchange={e=>setting('web_enabled',e.currentTarget.checked)}/></label>
			<div class="section-label">主动功能（打开助理时显示）</div>
			<label class="switch-row"><span>每日重点</span><input type="checkbox" checked={!!assistantState?.settings?.proactive_daily} onchange={e=>setting('proactive_daily',e.currentTarget.checked)}/></label>
			{#if enabled('time')}
			<label class="switch-row"><span>日迹补填提示</span><input type="checkbox" checked={!!assistantState?.settings?.proactive_review} onchange={e=>setting('proactive_review',e.currentTarget.checked)}/></label>
			<label class="switch-row"><span>每周回顾</span><input type="checkbox" checked={!!assistantState?.settings?.proactive_weekly} onchange={e=>setting('proactive_weekly',e.currentTarget.checked)}/></label>
			{/if}
			<div class="row wrap-row">
				<button class="btn ghost sm" onclick={()=>{memoryDraft=assistantState?.memory.content??'';memoryOpen=!memoryOpen;}}>编辑长期记忆</button>
				{#if details}<button class="btn ghost sm" disabled={busy} onclick={compact}>整理上下文</button>{/if}
				<button class="btn ghost sm" disabled={busy || sending} onclick={clearChat}>清空本组对话</button>
			</div>
			{#if memoryOpen}
				<label class="memory-editor">长期记忆
					{#if assistantState?.memory.version}
						<small>更新于 {new Date(assistantState.memory.updated_at).toLocaleString('zh-CN',{timeZone})}</small>
					{/if}
					<textarea bind:value={memoryDraft} rows="7" maxlength="12000" placeholder="只记录以后仍然有用的长期偏好"></textarea></label>
				<div class="row"><span class="spacer"></span><button class="btn sm" disabled={busy} onclick={()=>memoryOpen=false}>取消</button><button class="btn pink sm" disabled={busy} onclick={saveMemory}>保存记忆</button></div>
			{/if}
			</div>
		</Sheet>
	{/if}
	{#if enabled('plans') && plansOpen && assistantState}
		<Sheet title="近期计划" close={()=>plansOpen=false}>
			{#each assistantState.plans as plan (plan.id)}
				<div class="plan-row"><time>{plan.date} · {planTime(plan.start_min)}</time><span>{plan.title}</span><small>{plan.duration_min} 分钟</small></div>
			{:else}<span class="label">还没有近期计划</span>{/each}
		</Sheet>
	{/if}
	<div class="conversation" bind:this={scroll} onscroll={trackScroll}>
		<div class="thread stack" bind:this={thread} role="log" aria-label="对话">
			{#if loading}
				<div class="label empty">正在读取对话…</div>
			{:else if !displayMessages.length && assistantState?.enabled && simple}
				<section class="simple-welcome">
					<div class="little-mark"><CandyMark/></div>
					<h2>想记点什么？</h2>
					<button class="example" onclick={()=>usePrompt(example)} disabled={!!input}>
						<span>{example}</span>
						<svg aria-hidden="true" width="18" height="18" fill="none" viewBox="0 0 20 20" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 16 16 4M5 4h11v11"/></svg>
					</button>
				</section>
			{:else if !displayMessages.length && assistantState?.enabled}
				<section class="card welcome">
					<h2 class="h2">今天想一起处理什么？</h2>
					<div class="label">可以直接查询待办{enabled('time') ? '和日迹' : ''}，重要改动前会请你确认。</div>
					{#each prompts as prompt}
						<button disabled={!!input} onclick={()=>usePrompt(prompt)}>
							{prompt}
							<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>
						</button>
					{/each}
				</section>
			{/if}
			{#each displayMessages as message,i (message.id)}
				{@const approval = approvalFor(message)}
				{#if i===0 || dateKey(message.created_at)!==dateKey(displayMessages[i-1].created_at)}
					{#if !simple || dateKey(message.created_at)!==store.today}
						<div class="date-divider">{dayLabel(message.created_at)}</div>
					{/if}
				{/if}
				{#if message.kind==='event'}
					<div class="system-event">{message.content}<time>{timeLabel(message.created_at)}</time></div>
				{:else}
					<article class="card message" class:user={message.role==='user'}>
						{#if message.role==='assistant'}
							<div class="speaker">{#if simple}<span class="mini"><CandyMark/></span>{/if}Candy <time>{timeLabel(message.created_at)}</time></div>
							<div class="markdown">{@html renderAssistantMarkdown(reply(message))}</div>
						{:else}
							<div class="plain">{message.content}</div>
							{#if !simple}<time>{timeLabel(message.created_at)}</time>{/if}
						{/if}
						{#if approval}
							<section class="approval">
								<h3>{simple ? '请确认' : '需要你审批'} · {approval.actions.length} 项改动</h3>
								{#each approval.actions as action,index}
									<label class="action">
										<input type="checkbox" disabled={busy || sending || !action.description?.trim()} checked={approvalSelection[approval.id]?.[index] ?? true}
											onchange={e=>selectAction(approval,index,e.currentTarget.checked)}/>
										<span>
											{action.description || '无法读取改动内容，请拒绝并重新生成'}
											{#if action.args?.subtasks?.length}
												<ul>
													{#each action.args.subtasks as task}
														<li>
															{typeof task==='string'?task:task.title}
															{#if typeof task!=='string' && task.subtasks?.length}
																<ul>{#each task.subtasks as child}<li>{child}</li>{/each}</ul>
															{/if}
														</li>
													{/each}
												</ul>
											{/if}
											{#if action.name==='update_memory' && action.args}
												<span class="memory-preview">{action.args.content || '将清空全部长期记忆'}</span>
											{/if}
										</span>
									</label>
								{/each}
								<div class="row wrap-row approval-actions">
									<button class="btn ghost sm" disabled={busy || sending} onclick={()=>decide(approval,'reject')}>{simple ? '不改了' : '拒绝全部'}</button>
									<button class="btn pink sm" disabled={busy || sending || !approvalSelection[approval.id]?.some(Boolean)} onclick={()=>decide(approval,'approve')}>{simple ? '确认修改' : '批准所选并执行'}</button>
								</div>
							</section>
						{/if}
					</article>
				{/if}
			{/each}
			{#if sending}
				<article class="card message">
					<div class="speaker">Candy{#if details && thought}<Thinking text={thought}/>{/if}</div>
					{#if issue}<div class="notice warn" role="status">{simple ? '正在核对，请稍等。' : issue + ' 助理正在核对。'}</div>{/if}
					{#if liveText}
						<div class="markdown">{@html renderAssistantMarkdown(liveText)}</div>
					{:else if !details || !thought}
						<div class="label" role="status">
							{#if details && toolCount && assistantState?.settings?.show_tool_details}
								{toolNames.map(toolLabel).join('、') || '调用工具中'} · {toolCount} 次
							{:else}
								{toolCount ? '正在整理结果…' : '正在思考…'}
							{/if}
						</div>
					{/if}
				</article>
			{/if}
			{#if steeringQueue.length}
				<div class="steering-queued" role="status">{simple ? '已收到补充' : '新指令已排队，当前步骤完成后接入'}
					{#each steeringQueue as item}<span>{item.text}</span>{/each}
				</div>
			{/if}
			{#if (error || connectionError) && !settingsOpen}<div class="notice warn" role="alert">{error || connectionError}</div>{/if}
			{#if assistantState && !assistantState.enabled}
				<div class="notice warn">助理还未启用，可以先去<a class="list-link" href="/">清单</a>记下事情。</div>
			{:else if simple && !online}
				<div class="notice warn">暂时没有网络，仍可在<a class="list-link" href="/">清单</a>中添加待办。</div>
			{/if}
		</div>
	</div>

	{#if help || matches.length}
		<div class="commands card" role="group" aria-label="助理命令">
			{#each help ? commands : matches as [name,label]}
				<button disabled={busy || sending} onclick={()=>command(name)}><b>{name}</b>{label}</button>
			{/each}
		</div>
	{/if}
	<div class="quick-entry composer" class:texting={simple && !voiceFirst}>
		{#if voiceFirst}
			<VoiceInput mode="transcript" holdToSend disabled={busy || (sending && !activeRunId)} onTranscript={onVoice}/>
			<button class="switch-input" aria-label="切换到文字" onclick={()=>usePrompt(input)}>
				<svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
					<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8"/>
				</svg>
			</button>
		{:else}
		{#if simple && enabled('voice') && assistantState?.enabled && online}
			<button class="switch-input" aria-label="切换到语音" disabled={!!input} onclick={()=>typing=false}>
				<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
					<rect x="8.5" y="2" width="7" height="13" rx="3.5"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4m-3 0h6"/>
				</svg>
			</button>
		{/if}
		<textarea bind:this={editor} bind:value={input} rows="1" placeholder={simple ? '给 Candy 发消息…' : sending ? '输入新指令，当前步骤完成后接入…' : '发消息或输入 /'} oninput={()=>help=false} aria-label="给 AI 助理发消息"
			onkeydown={e=>{if(e.key==='Escape'){help=false;if(matches.length)input='';}if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();void send();}}}></textarea>
		{#if !simple && enabled('voice')}<VoiceInput mode="transcript" onTranscript={onVoice}/>{/if}
		<button class="submit tap" aria-label={sending?'发送指令接管':'发送'} title={sending?'当前步骤完成后接入新指令':'发送'} disabled={!canSend} onclick={send}>
			<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V4m-7 7 7-7 7 7"/></svg>
		</button>
		{/if}
	</div>
</div>

<style>
	.history { overflow-wrap: anywhere; line-height: 1.65; font-size: 15px; }
	.commands { max-height: min(38dvh, 310px); overflow-y: auto; padding: 6px; flex: none; }
	.commands button { width: 100%; display: flex; align-items: center; padding: 0 12px; min-height: 42px; font-size: 14px; border-radius: var(--r-sm); }
	.commands button:is(:hover,:focus-visible) { background: var(--soft); }
	.commands b { width: 88px; text-align: left; color: var(--pink-ink); font-weight: 500; }
	.assistant-page { flex: 1; min-height: 0; }
	.head { display: flex; align-items: center; gap: 8px; padding: 2px 2px 0; }
	.head .icon-btn { width: 36px; height: 36px; background: transparent; }
	.conversation { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
	.thread { overflow-wrap: anywhere; }
	.empty { text-align: center; padding: 20px; }
	.welcome .label { line-height: 1.6; margin-bottom: 12px; }
	.welcome button { width: 100%; display: flex; align-items: center; justify-content: space-between; padding: 0 2px; min-height: 46px; border-top: 1px solid var(--line); font-size: 15px; }
	.welcome button:disabled, .welcome svg { color: var(--muted); }
	.welcome button:enabled:hover { color: var(--pink-ink); }

	.date-divider, .system-event { display: flex; align-items: center; justify-content: center; gap: 10px; color: var(--muted); font-size: 12px; }
	.date-divider::before, .date-divider::after { content: ''; height: 1px; background: var(--line); width: min(14vw, 80px); }
	.message { align-self: flex-start; width: min(100%, 720px); font-size: 15px; line-height: 1.65; }
	.message.user { align-self: flex-end; width: fit-content; max-width: 88%; display: flex; align-items: baseline; gap: 10px; background: var(--pink-soft); border-color: var(--pink-line); padding: 9px 14px; border-radius: var(--r-md); }
	.plain { white-space: pre-wrap; min-width: 0; }
	.speaker { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; color: var(--pink-ink); margin-bottom: 5px; }
	time { font-size: 12px; font-weight: 400; font-variant-numeric: tabular-nums; color: var(--muted); white-space: nowrap; }

	.markdown :global(p) { margin: 0 0 8px; }
	.markdown :global(h1), .markdown :global(h2), .markdown :global(h3) { font-weight: 600; line-height: 1.4; margin: 14px 0 6px; }
	.markdown :global(h1) { font-size: 19px; }
	.markdown :global(h2) { font-size: 17px; }
	.markdown :global(h3) { font-size: 15px; }
	.markdown :global(ul) { margin: 6px 0 8px; padding-left: 22px; }
	.markdown :global(code) { background: var(--soft); border-radius: 5px; padding: 1px 4px; font-size: .9em; }
	.markdown :global(a) { color: var(--pink-ink); text-decoration: underline; }
	.markdown :global(.table-scroll) { overflow-x: auto; margin: 12px 0; border: 1px solid var(--line); border-radius: var(--r-sm); }
	.markdown :global(table) { border-collapse: collapse; width: 100%; font-size: 14px; font-variant-numeric: tabular-nums; }
	.markdown :global(th), .markdown :global(td) { padding: 8px 10px; min-width: 5.5em; text-align: left; vertical-align: top; }
	.markdown :global(th) { background: var(--soft); font-weight: 500; white-space: nowrap; }
	.markdown :global(td) { border-top: 1px solid var(--line); }
	.markdown :global(.right) { text-align: right; }
	.markdown :global(.center) { text-align: center; }
	.markdown > :global(:first-child) { margin-top: 0; }
	.markdown > :global(:last-child) { margin-bottom: 0; }

	.approval { margin-top: 14px; border-top: 1px solid var(--line); padding-top: 12px; }
	.approval h3 { margin: 0; font-size: 15px; font-weight: 600; }
	.action { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 6px 0; font-size: 14px; cursor: pointer; }
	.action ul { margin: 5px 0; padding-left: 18px; color: var(--muted); }
	.action:has(ul, .memory-preview) { align-items: flex-start; }
	.action:has(ul, .memory-preview) input { margin-top: 3px; }
	.memory-preview { display: block; white-space: pre-wrap; background: var(--soft); border-radius: var(--r-sm); padding: 10px; margin-top: 8px; }
	.assistant-page :global(dialog) { box-shadow: none; }
	.action input, .switch-row input { width: 18px; height: 18px; accent-color: var(--pink-ink); flex: none; margin: 0; }
	.approval-actions { justify-content: flex-end; margin-top: 6px; }
	.composer { flex: none; }
	.composer textarea { field-sizing: content; height: auto; min-height: 46px; max-height: clamp(46px, 25dvh, 142px); line-height: 24px; padding: 10px 16px; border-radius: 23px; resize: none; }
	.plan-row, .switch-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; font-size: 14px; min-height: 44px; }
	.plan-row span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
	.plan-row small, .section-label { color: var(--muted); font-size: 13px; }
	.section-label, .settings .wrap-row { border-top: 1px solid var(--line); padding-top: 14px; margin-top: 8px; }
	.setting-note { color: var(--muted); font-size: 12px; line-height: 1.5; }
	.steering-queued { align-self: flex-end; max-width: 88%; display: grid; gap: 4px; padding: 8px 12px; border-radius: var(--r-sm); background: var(--soft); color: var(--muted); font-size: 12px; }
	.steering-queued span { color: var(--ink); overflow-wrap: anywhere; }
	.memory-editor { display: grid; gap: 6px; color: var(--muted); font-size: 13px; margin: 14px 0; }
	.memory-editor textarea { width: 100%; border: 1px solid var(--line); border-radius: var(--r-sm); padding: 10px; background: var(--soft); color: var(--ink); resize: vertical; font-size: 16px; line-height: 1.5; }
	.simple {gap:14px;width:100%;max-width:740px;margin:0 auto}
	.simple .thread {gap:14px;padding:4px 2px 8px;min-height:100%;justify-content:flex-end;justify-content:safe flex-end}
	.simple .message {font-size:17px;line-height:1.6;width:fit-content;max-width:min(94%,560px);border-radius:20px 20px 20px 5px;padding:13px 17px}
	.simple .message.user {max-width:86%;border-radius:20px 20px 5px 20px;background:var(--pink);color:var(--on-pink);border:none;align-items:end}
	.simple .plain, .simple .markdown :global(p) {text-wrap:pretty}
	.simple .speaker {font-size:14px;color:var(--ink);gap:6px}
	.simple .mini {display:block;width:26px;margin-left:-3px}
	.simple .message time {color:color-mix(in srgb,currentColor 68%, transparent);font-weight:400;font-size:12px}
	.simple .speaker time {margin-left:4px}
	.simple .action, .simple .btn { font-size: 16px; min-height: 44px; }
	.simple.quiet .thread {justify-content:center;justify-content:safe center}
	.simple-welcome {padding:8px;text-align:center}
	.little-mark {width:70px;margin:0 auto 10px}
	.simple-welcome h2 {font-size:23px;font-weight:550;margin:0 0 18px}
	.example {display:inline-flex;align-items:center;text-align:left;gap:10px;padding:13px 17px;border-radius:24px;background:var(--card);font-size:16px;color:var(--ink)}
	.example svg { flex:none;color:var(--pink-ink) }
	.switch-input {width:54px;height:54px;display:grid;place-items:center;background:var(--card);border-radius:50%;flex:none}
	.list-link {text-decoration:underline;padding:0 4px}
	.simple .composer {min-height:58px;gap:10px}
	.texting {background:var(--card);border:1px solid var(--line);padding:6px;border-radius:30px}
	.texting:focus-within {border-color:var(--pink)}
	.texting .switch-input {width:44px;height:44px;color:var(--ink)}
	.texting .switch-input:disabled {opacity:.4}
	.texting textarea {background:transparent;min-height:44px;border:none;padding:10px 0;font-size:17px}
	.texting textarea:first-child {padding-left:14px}
	.texting .submit {width:44px;height:44px}
	@media (min-width:900px) {
		.simple {gap:24px}
		.simple .thread {padding:6px 8px;gap:20px}
		.simple .message {padding:15px 20px}
		.simple-welcome {padding:12px 0 22px}
		.simple-welcome h2 {font-size:26px}
		.simple .texting {padding:9px;border-radius:32px}
		.simple .texting textarea {font-size:18px}
		.switch-input:enabled:hover {background:var(--soft)}
	}
	@media (max-height:640px) {
		.simple {gap:8px}
		.little-mark {display:none}
		.simple-welcome {padding-block:0}
		.simple-welcome h2 {font-size:18px;margin-bottom:8px}
	}
</style>
