<script module lang="ts">
	// 原提交和重连订阅可能同时收到同一批自动执行结果。
	let lastMutation = {runId:'', count:0};
</script>

<script lang="ts">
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
	let scroll: HTMLDivElement, thread: HTMLDivElement, editor: HTMLTextAreaElement;
	let following = true, initialScrollDone = false;
	let plansOpen = $state(false);
	const prompts = ['今天有哪些待办？', '帮我复盘今天的日迹', '明天怎么安排？'];
	let online = $state(true);
	const commands = [
		['/new','开始新对话，保留历史'], ['/history','查看之前的对话'], ['/memory','查看和编辑长期记忆'],
		['/plans','查看近期计划'], ['/compact','整理当前上下文'], ['/settings','助理设置'], ['/help','查看命令']
	];
	let help=$state(false), historyOpen=$state(false);
	let issue=$state('');
	let thought=$state('');
	const matches=$derived(/^\/[a-z]*$/i.test(input.trim()) ? commands.filter(([name])=>name.startsWith(input.trim().toLowerCase())) : []);
	const canSend = $derived(input.trim() && online && (sending ? !!activeRunId : !busy && (assistantState?.enabled || matches.length)));
	const messages=$derived(assistantState?.messages??[]);
	const boundary=$derived(messages.findLastIndex(m=>m.kind==='new_thread'));
	let idleTimer:ReturnType<typeof setTimeout>|undefined;
	let compactTimer:ReturnType<typeof setTimeout>|undefined;

	const displayMessages=$derived([...messages.slice(boundary+1),...draftMessages]);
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

	function usePrompt(prompt: string) {
		input = prompt;
		editor.focus();
	}

	function scheduleIdle() {
		if (!mounted) return;
		clearTimeout(idleTimer);
		idleTimer=setTimeout(()=>{
			if (!sending && !busy) void api.assistantReviewMemory().then(()=>refresh()).catch(()=>{});
		},5*60_000);
	}

	function scheduleCompaction(activity:string|undefined) {
		if (!mounted) return;
		clearTimeout(compactTimer);
		if(!activity)return;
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
			if(assistantState?.settings?.proactive_daily||assistantState?.settings?.proactive_review||assistantState?.settings?.proactive_weekly){
				try{const result=await api.assistantProactive();if(result.generated)await refresh();}catch{}
			}
			const activity=assistantState?.settings?.last_activity_at;
			if(activity&&Date.now()-Date.parse(activity)>=30*60_000&&assistantState?.settings?.last_compacted_activity_at!==activity) {
				try { await api.assistantCompact(false); await refresh(); } catch {}
			}
			scheduleCompaction(activity);
			try { await api.assistantReviewMemory(); if (!sending && !busy) await refresh(); } catch {}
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

	async function run(path:string, body?:{message?:string;decision?:string;indices?:number[]}, approval?:AssistantApproval) {
		++revision;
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
				method:body ? 'POST' : 'GET', credentials:'same-origin', headers:{'Content-Type':'application/json',Accept:'text/event-stream'},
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
				const {done,value}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});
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
					if(event==='error' && !payload.message)error='智能体请求失败';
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
			scheduleIdle();
			scheduleCompaction(new Date().toISOString());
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
		if(!confirm('清空当前和历史对话并取消待审批改动？长期记忆、任务和日迹会保留。'))return;
		try{await api.assistantClear();await refresh();settingsOpen=false;}catch(e){error=errorText(e);}
	}

	function selectAction(approval: AssistantApproval, index: number, checked: boolean) {
		approvalSelection[approval.id][index] = checked;
	}

	function onVoice(text:string){input=(input?input+' ':'')+text;}
</script>

<svelte:head><title>AI 助理 · Candy</title></svelte:head>

<div class="assistant-page stack">
	<header class="head">
		<h1 class="h1">AI 助理</h1>
		<span class="spacer"></span>
		{#if assistantState?.plans.length}
			<button class="filter-chip" onclick={()=>plansOpen=true}>近期计划 · {assistantState.plans.length}</button>
		{/if}
		<button class="icon-btn tap" aria-label="AI 设置" title="AI 设置" onclick={()=>settingsOpen=true}>
			<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round">
				<path d="M4 8h8m5.5 0H20M4 16h2.5m5.5 0h8"/><circle cx="15" cy="8" r="2.5"/><circle cx="9" cy="16" r="2.5"/>
			</svg>
		</button>
	</header>
	{#if historyOpen}
		<Sheet title="之前的对话" close={()=>historyOpen=false} wide>
			<div class="stack">
				{#each messages.slice(0,Math.max(0,boundary)) as item (item.id)}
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
			<label class="switch-row"><span>显示工具详情</span><input type="checkbox" checked={!!assistantState?.settings?.show_tool_details} onchange={e=>setting('show_tool_details',e.currentTarget.checked)}/></label>
			<label class="switch-row"><span>允许 AI 自动执行部分写入</span><input type="checkbox" checked={!!assistantState?.settings?.auto_execute} onchange={e=>setting('auto_execute',e.currentTarget.checked)}/></label>
			<div class="setting-note">开启后可自动新增或修改待办、日迹和计划。删除、标签、分类、日迹设置及长期记忆仍需逐项审批。</div>
			<label class="switch-row"><span>允许联网搜索与读取网页</span><input type="checkbox" checked={assistantState?.settings?.web_enabled!==0} onchange={e=>setting('web_enabled',e.currentTarget.checked)}/></label>
			<div class="section-label">主动功能（打开助理时显示）</div>
			<label class="switch-row"><span>每日重点</span><input type="checkbox" checked={!!assistantState?.settings?.proactive_daily} onchange={e=>setting('proactive_daily',e.currentTarget.checked)}/></label>
			<label class="switch-row"><span>日迹补填提示</span><input type="checkbox" checked={!!assistantState?.settings?.proactive_review} onchange={e=>setting('proactive_review',e.currentTarget.checked)}/></label>
			<label class="switch-row"><span>每周回顾</span><input type="checkbox" checked={!!assistantState?.settings?.proactive_weekly} onchange={e=>setting('proactive_weekly',e.currentTarget.checked)}/></label>
			<div class="row wrap-row">
				<button class="btn ghost sm" onclick={()=>{memoryDraft=assistantState?.memory.content??'';memoryOpen=!memoryOpen;}}>编辑长期记忆</button>
				<button class="btn ghost sm" disabled={busy} onclick={compact}>整理上下文</button>
				<button class="btn ghost sm" disabled={busy || sending} onclick={clearChat}>清空所有对话</button>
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
	{#if plansOpen && assistantState}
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
			{:else if !displayMessages.length && assistantState?.enabled}
				<section class="card welcome">
					<h2 class="h2">今天想一起处理什么？</h2>
					<div class="label">可以直接查询待办和日迹，改动前会请你确认。</div>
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
					<div class="date-divider">{dayLabel(message.created_at)}</div>
				{/if}
				{#if message.kind==='event'}
					<div class="system-event">{message.content}<time>{timeLabel(message.created_at)}</time></div>
				{:else}
					<article class="card message" class:user={message.role==='user'}>
						{#if message.role==='assistant'}
							<div class="speaker">Candy <time>{timeLabel(message.created_at)}</time></div>
							<div class="markdown">{@html renderAssistantMarkdown(message.content)}</div>
						{:else}
							<div class="plain">{message.content}</div>
							<time>{timeLabel(message.created_at)}</time>
						{/if}
						{#if approval}
							<section class="approval">
								<h3>需要你审批 · {approval.actions.length} 项改动</h3>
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
									<button class="btn ghost sm" disabled={busy || sending} onclick={()=>decide(approval,'reject')}>拒绝全部</button>
									<button class="btn pink sm" disabled={busy || sending || !approvalSelection[approval.id]?.some(Boolean)} onclick={()=>decide(approval,'approve')}>批准所选并执行</button>
								</div>
							</section>
						{/if}
					</article>
				{/if}
			{/each}
			{#if sending}
				<article class="card message">
					<div class="speaker">Candy{#if thought}<Thinking text={thought}/>{/if}</div>
					{#if issue}<div class="notice warn" role="status">{issue} 助理正在核对。</div>{/if}
					{#if liveText}
						<div class="markdown">{@html renderAssistantMarkdown(liveText)}</div>
					{:else if !thought}
						<div class="label" role="status">
							{#if toolCount && assistantState?.settings?.show_tool_details}
								{toolNames.map(toolLabel).join('、') || '调用工具中'} · {toolCount} 次
							{:else}
								{toolCount ? '正在整理结果…' : '正在思考…'}
							{/if}
						</div>
					{/if}
				</article>
			{/if}
			{#if steeringQueue.length}
				<div class="steering-queued" role="status">新指令已排队，当前步骤完成后接入
					{#each steeringQueue as item}<span>{item.text}</span>{/each}
				</div>
			{/if}
			{#if (error || connectionError) && !settingsOpen}<div class="notice warn" role="alert">{error || connectionError}</div>{/if}
			{#if assistantState && !assistantState.enabled}
				<div class="notice warn">AI 对话未启用。请在服务器 .env 中配置 DEEPSEEK_API_KEY 并重启 Candy。</div>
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
	<div class="quick-entry composer">
		<textarea bind:this={editor} bind:value={input} rows="1" placeholder={sending ? '输入新指令，当前步骤完成后接入…' : '发消息或输入 /'} oninput={()=>help=false} aria-label="给 AI 助理发消息"
			onkeydown={e=>{if(e.key==='Escape'){help=false;if(matches.length)input='';}if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();void send();}}}></textarea>
		<VoiceInput mode="transcript" onTranscript={onVoice}/>
		<button class="submit tap" aria-label={sending?'发送指令接管':'发送'} title={sending?'当前步骤完成后接入新指令':'发送'} disabled={!canSend} onclick={send}>
			<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V4m-7 7 7-7 7 7"/></svg>
		</button>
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
</style>
