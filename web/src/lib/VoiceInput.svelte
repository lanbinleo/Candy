<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { api, errorText, type VoiceTask } from './api.ts';
	import { MAX_SECONDS, record, toWav } from './voice.ts';
	import { store } from './store.svelte.ts';
	import { toast } from './toast.svelte.ts';
	import { closeTask, openTask } from './task-sheet.ts';
	import Sheet from './Sheet.svelte';

	let { mode = 'task', defaultDueDate = null, onTranscript = (_text:string) => {} }: { mode?: 'task'|'transcript'; defaultDueDate?:string|null; onTranscript?: (text:string)=>void } = $props();
	let enabled = $state(false);
	let phase = $state<'idle' | 'starting' | 'recording' | 'processing' | 'failed'>('idle');
	let press: { id: number; y: number; start: number } | undefined;
	let holding = $state(false);
	let cancelling = $state(false);
	let holdTimer: ReturnType<typeof setTimeout>;
	let timer: ReturnType<typeof setInterval>;
	let seconds = $state(0);
	let levels = $state<number[]>([]);
	let session: AbortController | undefined;
	let recorder: ReturnType<typeof record> | undefined;
	let retryAudio = $state<Blob>();
	let recordingDate: string | null = null;
	let failure = $state('');
	let draft = $state<VoiceTask | null>(null);
	let transcript = $state('');
	const time = $derived([Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':'));

	async function loadConfig() {
		try {
			enabled = (await api.voiceConfig()).enabled;
		} catch {
			// 离线打开清单时，联网后重新获取。
		}
	}

	onMount(() => {
		void loadConfig();
		window.addEventListener('online', loadConfig);
		return () => {
			window.removeEventListener('online', loadConfig);
			reset();
		};
	});

	function clearPress() {
		clearTimeout(holdTimer);
		press = undefined;
		holding = false;
		cancelling = false;
	}

	function reset() {
		clearPress();
		clearInterval(timer);
		session?.abort();
		session = undefined;
		recorder?.cancel();
		recorder = undefined;
		retryAudio = undefined;
		phase = 'idle';
	}

	function fail(message: string, audio?: Blob) {
		reset();
		phase = 'failed';
		failure = message;
		retryAudio = audio;
	}

	async function start() {
		if (!navigator.onLine) return fail('语音速记需要联网，请先用文字记录');
		if (!window.isSecureContext) return fail('请使用 HTTPS 打开 Candy 以启用麦克风');
		if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !window.OfflineAudioContext) {
			return fail('当前浏览器不支持录音，请用手机系统浏览器打开');
		}
		retryAudio = undefined;
		recordingDate = defaultDueDate;
		phase = 'starting';
		session = new AbortController();
		const { signal } = session;
		let stream: MediaStream | undefined;
		try {
			stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
			if (signal.aborted) {
				stream.getTracks().forEach(track => track.stop());
				return;
			}
			recorder = record(stream, () => {
				if (!signal.aborted) fail('录音中断，请再说一次');
			});
			phase = 'recording';
			seconds = 0;
			levels = Array(32).fill(0);
			const started = performance.now();
			timer = setInterval(() => {
				seconds = Math.floor((performance.now() - started) / 1000);
				levels = [...levels.slice(1), recorder!.level()];
				if (seconds >= MAX_SECONDS) finish();
			}, 80);
		} catch (error) {
			stream?.getTracks().forEach(track => track.stop());
			if (signal.aborted) return;
			fail(error instanceof DOMException && error.name === 'NotAllowedError'
				? '请在浏览器的网站设置中允许使用麦克风'
				: '无法启动录音，请检查麦克风后重试');
		}
	}

	function down(event: PointerEvent) {
		if (!event.isPrimary || event.button !== 0 || press || phase === 'processing' || phase === 'starting') return;
		if (phase === 'recording') {
			void finish();
			return;
		}
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		press = { id: event.pointerId, y: event.clientY, start: performance.now() };
		holdTimer = setTimeout(() => holding = true, 350);
		void start();
	}

	function move(event: PointerEvent) {
		if (press?.id === event.pointerId) cancelling = press.y - event.clientY >= 48;
	}

	function up(event: PointerEvent) {
		if (press?.id !== event.pointerId) return;
		move(event);
		const release = holding || performance.now() - press.start >= 350;
		if (cancelling) return reset();
		if (release && phase === 'starting') return fail('麦克风还在准备，请允许录音后再按住说话');
		clearPress();
		if (release) void finish();
	}

	function cancelPress(event: PointerEvent) {
		if (press?.id === event.pointerId) reset();
	}

	async function finish() {
		if (cancelling) return reset();
		if (!recorder || !session) return;
		clearPress();
		clearInterval(timer);
		const current = recorder;
		recorder = undefined;
		const { signal } = session;
		phase = 'processing';
		try {
			const audio = await toWav(await current.finish());
			if (!signal.aborted) await submit(audio);
		} catch (error) {
			if (!signal.aborted) fail(error instanceof DOMException ? '录音无法读取，请再说一次' : errorText(error));
		}
	}

	async function submit(audio: Blob) {
		phase = 'processing';
		session = new AbortController();
		const { signal } = session;
		const timeout = setTimeout(() => {
			if (!signal.aborted) fail('语音处理超时，请重试', audio);
		}, 90_000);
		try {
			const result = mode === 'transcript' ? await api.voiceTranscribe(audio, signal) : await api.voice(audio, signal);
			if (signal.aborted) return;
			reset();
			if (mode === 'transcript') { onTranscript('transcript' in result ? result.transcript ?? '' : ''); return; }
			const taskResult = result as import('./api.ts').VoiceResult;
			if (!taskResult.task) return toast.show('没有需要创建的待办');
			const task = { ...taskResult.task, due_date: taskResult.task.due_date ?? recordingDate };
			if (task.question) {
				transcript = taskResult.transcript ?? '';
				draft = task;
			} else create(task);
		} catch (error) {
			if (!signal.aborted) fail(errorText(error), audio);
		} finally {
			clearTimeout(timeout);
		}
	}

	function create(task: VoiceTask) {
		const subtasks = task.subtasks.map(s => s.trim()).filter(Boolean);
		const id = store.addVoiceTask({ ...task, title: task.title.trim(), due_date: task.due_date || null, subtasks });
		draft = null;
		transcript = '';
		const message = subtasks.length ? `已创建 1 项待办和 ${subtasks.length} 个子任务` : '已创建 1 项待办';
		toast.show(message, () => {
			if (page.state.taskSheet === id) closeTask();
			store.remove(id);
		}, 6000, () => openTask(id));
	}
</script>

<svelte:document onvisibilitychange={() => {
	if (document.hidden && (phase === 'starting' || phase === 'recording')) reset();
}} />
<svelte:window onkeydown={(e) => { if (e.key === 'Escape' && phase !== 'idle') reset(); }} />

{#if enabled}
	<button class="mic" class:active={phase === 'recording'} class:cancelling
		aria-label={phase === 'recording' ? (mode === 'transcript' ? '结束录音并转写' : '结束录音并创建') : '语音速记'}
		title="点击录音，或按住说话" disabled={phase === 'processing'}
		onpointerdown={down} onpointermove={move} onpointerup={up}
		onpointercancel={cancelPress} onlostpointercapture={cancelPress}
		oncontextmenu={e => e.preventDefault()}
		onclick={(e) => {
			if (e.detail !== 0 || phase === 'starting') return;
			if (phase === 'recording') void finish();
			else void start();
		}}>
		{#if phase === 'recording'}
			<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="4"/></svg>
		{:else}
			<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true">
				<rect x="8.5" y="2" width="7" height="13" rx="3.5"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4m-3 0h6"/>
			</svg>
		{/if}
	</button>

	{#if phase !== 'idle'}
		<div class="voice" class:cancelling class:failed={phase === 'failed'}>
			{#if phase === 'recording'}
				<div class="meter" aria-hidden="true">
					{#each levels as level}
						<i style:height={4 + level * 28 + 'px'}></i>
					{/each}
				</div>
				<div class="row">
					<span class="clock">{time}</span>
					<span role="status">{cancelling ? '松开取消' : holding ? (mode === 'transcript' ? '松开转写 · 上滑取消' : '松开创建 · 上滑取消') : '正在聆听'}</span>
					{#if !holding}
						<button class="hit cancel" onclick={reset}>取消</button>
						<button class="btn pink sm" onclick={finish}>完成</button>
					{/if}
				</div>
				{#if seconds >= 110}<div class="remaining">还剩 {MAX_SECONDS - seconds} 秒，随后自动提交</div>{/if}
			{:else}
				<div class="row">
					<span class="spacer" role="status">{phase === 'failed' ? failure : phase === 'starting' ? '正在准备麦克风…' : mode === 'transcript' ? '正在转写…' : '正在整理待办…'}</span>
					<button class="hit" onclick={reset}>{phase === 'failed' ? '关闭' : '取消'}</button>
					{#if phase === 'failed' && retryAudio}
						<button class="btn sm" onclick={() => retryAudio && submit(retryAudio)}>重试</button>
					{/if}
				</div>
			{/if}
		</div>
	{/if}
{/if}

{#if draft}
	<Sheet title="确认待办" close={() => { draft = null; transcript = ''; }}>
		<div class="stack">
			<div class="notice ok">{draft.question}</div>
			{#if transcript}<details><summary>查看原话</summary>{transcript}</details>{/if}
			<label class="field"><span class="label">待办</span><input bind:value={draft.title} maxlength="500" /></label>
			<label class="field"><span class="label">截止日期</span><input aria-label="截止日期" type="date" max="9999-12-31" bind:value={draft.due_date} /></label>
			<div class="seg" role="group" aria-label="优先级">
				{#each [1, 2, 3, 4] as tier}
					<button aria-pressed={draft.tier === tier} onclick={() => { if (draft) draft.tier = tier; }}>T{tier}</button>
				{/each}
			</div>
			{#each draft.subtasks as _, i}
				<label class="field"><span class="label">子任务 {i + 1}</span>
					<input bind:value={draft.subtasks[i]} maxlength="500" placeholder="留空移除此项" />
				</label>
			{/each}
			<button class="btn pink" disabled={!draft.title.trim() || (draft.due_date?.length ?? 0) > 10} onclick={() => draft && create(draft)}>确认创建</button>
		</div>
	</Sheet>
{/if}

<style>
	.mic { flex: none; display: grid; place-items: center; width: 46px; height: 46px; border-radius: 50%; background: var(--card); color: var(--ink); border: 1px solid var(--line); touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
	.mic svg { pointer-events: none; }
	.mic.active { background: var(--pink); color: var(--on-pink); border-color: var(--pink); }
	.voice { order: 1; flex: 0 0 100%; min-width: 0; padding: 8px 12px; background: var(--card); border: 1px solid var(--pink-line); border-radius: var(--r-md); font-size: 14px; }
	.voice .row { min-height: 44px; justify-content: center; gap: 6px; flex-wrap: wrap; }
	.voice .spacer { min-width: 80px; overflow-wrap: anywhere; }
	.cancel { margin-left: auto; }
	.remaining { text-align: center; color: var(--danger); }
	.clock { font-variant-numeric: tabular-nums; font-weight: 600; }
	.meter { display: flex; align-items: center; justify-content: center; gap: 4px; height: 36px; margin: 6px 0; }
	.meter i { background: var(--pink-ink); width: 4px; border-radius: 2px; transition: height 80ms linear; }
	.cancelling, .failed { background: var(--red-soft); color: var(--danger); border-color: var(--warn-line); }
	.cancelling i { background: var(--red); }
	.seg button { flex: 1; }
	details, .notice { overflow-wrap: anywhere; }
	summary { cursor: pointer; color: var(--muted); }
</style>
