import { afterEach, expect, it, vi } from 'vitest';
import { createSession, COOKIE } from '../src/auth.ts';
import { openDb } from '../src/db.ts';
import { createApp } from '../src/app.ts';
import { MAX_AUDIO_BYTES } from '../src/voice.ts';

vi.mock('../src/config.ts', async importOriginal => ({
	...await importOriginal<typeof import('../src/config.ts')>(),
	DEEPSEEK_API_KEY: 'test-only'
}));

function wav(bytes = 32000) {
	const audio = Buffer.alloc(44 + bytes);
	audio.write('RIFF');
	audio.writeUInt32LE(audio.length - 8, 4);
	audio.write('WAVEfmt ', 8);
	audio.writeUInt32LE(16, 16);
	audio.writeUInt16LE(1, 20);
	audio.writeUInt16LE(1, 22);
	audio.writeUInt32LE(16000, 24);
	audio.writeUInt32LE(32000, 28);
	audio.writeUInt16LE(2, 32);
	audio.writeUInt16LE(16, 34);
	audio.write('data', 36);
	audio.writeUInt32LE(bytes, 40);
	return audio;
}

const db = openDb(':memory:');
const app = createApp(db);
const cookie = COOKIE + '=' + createSession(db, null).token;
const send = (body = wav(), session = cookie) => app.request('/api/voice', {
	method: 'POST', headers: { cookie: session, 'Content-Type': 'audio/wav' }, body
});

const task = { title: '准备汇报', tier: 1, subtasks: ['整理上月数据'], question: '' };
const text = '准备汇报，最高优先级，整理上周，改成上月数据。';
function completion(args: unknown, name = 'create_task') {
	const call = { type: 'function', function: { name, arguments: JSON.stringify(args) } };
	return Response.json({ choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [call] } }] });
}

afterEach(() => vi.unstubAllGlobals());

it('先检查登录、格式和时长，超限与空录音都不发给模型', async () => {
	const upstream = vi.fn();
	vi.stubGlobal('fetch', upstream);
	expect((await send(wav(), '')).status).toBe(401);
	expect((await send(wav(0))).status).toBe(400);
	expect((await send(wav(MAX_AUDIO_BYTES))).status).toBe(413);
	expect(upstream).not.toHaveBeenCalled();
});

it('转写完整录音，传递含有改口的原文，校验一次工具调用后交给客户端执行', async () => {
	const upstream = vi.fn().mockResolvedValueOnce(Response.json({ text })).mockResolvedValueOnce(completion(task));
	vi.stubGlobal('fetch', upstream);
	const response = await send(wav(MAX_AUDIO_BYTES - 44));
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({ task: { ...task, due_date: null } });
	expect(upstream).toHaveBeenCalledTimes(2);
	const [[asr, upload], [chat, request]] = upstream.mock.calls;
	expect(asr).toBe('https://api.deepseek.com/v1/tools/asr');
	expect(upload.body.get('file').size).toBe(MAX_AUDIO_BYTES);
	expect(chat).toBe('https://api.deepseek.com/chat/completions');
	const body = JSON.parse(request.body);
	expect(body).toMatchObject({ model: 'deepseek-flash', thinking: { type: 'disabled' }, tool_choice: 'required' });
	expect(body.messages[1]).toEqual({ role: 'user', content: text });
	expect(body.messages[0].content).toContain('Candy 当前业务日期为');
	expect(body.tools[0].function.name).toBe('create_task');
	expect(db.prepare('SELECT count(*) AS n FROM task').get()?.n).toBe(0);
});

it('有歧义才附上原话，整件取消则跳过', async () => {
	const draft = { ...task, due_date: null, question: '时间是周二还是周三？' };
	vi.stubGlobal('fetch', vi.fn()
		.mockResolvedValueOnce(Response.json({ text })).mockResolvedValueOnce(completion(draft))
		.mockResolvedValueOnce(Response.json({ text })).mockResolvedValueOnce(completion({}, 'skip_task')));
	expect(await (await send()).json()).toEqual({ task: draft, transcript: text });
	expect(await (await send()).json()).toEqual({ task: null });
});

it('拒绝超出范围的参数、未开放的操作和空转写，隐藏上游错误详情', async () => {
	const upstream = vi.fn()
		.mockResolvedValueOnce(Response.json({ text })).mockResolvedValueOnce(completion({ ...task, tier: 5 }))
		.mockResolvedValueOnce(Response.json({ text })).mockResolvedValueOnce(completion(task, 'delete_task'))
		.mockResolvedValueOnce(Response.json({ text: ' ' }))
		.mockResolvedValueOnce(new Response('private details', { status: 401 }));
	vi.stubGlobal('fetch', upstream);
	expect((await send()).status).toBe(502);
	expect((await send()).status).toBe(502);
	expect((await send()).status).toBe(422);
	const response = await send();
	expect(response.status).toBe(503);
	expect(await response.text()).not.toContain('private details');
});

it('returns distinct dates and minute-level times for a voice draft, rejecting times without a deadline', async () => {
	const schedule = {planned_date:'2030-03-05',due_date:'2030-03-08',due_time:'17:40',remind_at:'2030-03-07T11:00'};
	const upstream = vi.fn().mockResolvedValueOnce(Response.json({text:'周二准备，周五下午五点四十前汇报，周四十一点提醒我'}))
		.mockResolvedValueOnce(completion({...task,...schedule}))
		.mockResolvedValueOnce(Response.json({text:'汇报'})).mockResolvedValueOnce(completion({...task,due_time:'17:40'}));
	vi.stubGlobal('fetch',upstream);
	expect(await (await send()).json()).toEqual({task:{...task,...schedule}});
	expect((await send()).status).toBe(502);
});

it('does not silently turn recurring voice requests into a single reminder', async () => {
	const upstream = vi.fn().mockResolvedValueOnce(Response.json({text:'每月十五号提醒我交水费'}));
	vi.stubGlobal('fetch',upstream);
	const response=await send();
	expect(response.status).toBe(422);
	expect(await response.text()).toContain('重复提醒');
	expect(upstream).toHaveBeenCalledTimes(1);
});
