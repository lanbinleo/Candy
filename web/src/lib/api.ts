import {identity,forget,type Profile} from './account.svelte.ts';
// 后端客户端（接口见 docs/01-prd.md）
import { goto } from '$app/navigation';
import { invalidateJournal } from './time/storage.ts';

export type Status = 'todo' | 'doing' | 'done' | 'cancelled' | 'delayed';
export type Flag = 'important' | 'star' | null;

export interface Task {
	id: string;
	parent_id: string | null;
	pos: number;
	title: string;
	status: Status;
	tier: number | null;
	flag: Flag;
	note: string | null;
	source: string | null;
	source_ref: string | null;
	created_at: string;
	updated_at: string;
	completed_at: string | null;
	due_date: string | null;
	due_time?: string | null;
	remind_at?: string | null;
	planned_date?: string | null;
	deleted_at: string | null;
	rev: number;
}

/** 可同步的字段（和服务端 fieldsSchema 对应） */
export type Fields = Partial<Pick<Task, 'parent_id' | 'pos' | 'title' | 'status' | 'tier' | 'flag' | 'note' | 'source' | 'source_ref' | 'created_at' | 'completed_at' | 'due_date' | 'due_time' | 'remind_at' | 'planned_date' | 'deleted_at'>>;
export interface Change { id: string; updated_at: string; fields: Fields }
export interface SyncResult { rev: number; tasks: Task[] }
export interface VoiceTask { title: string; tier: number; due_date?: string | null; due_time?:string|null; remind_at?:string|null; planned_date?:string|null; subtasks: string[]; question: string }
export interface VoiceResult { task: VoiceTask | null; transcript?: string }
export interface AssistantMessage { id:string; role:'user'|'assistant'|'system'|'tool'; content:string; kind:string; meta:Record<string, any>; created_at:string }
export interface AssistantApproval { id:string; created_at:string; actions:{name:string;description:string;args?:{title?:string;content?:string;subtasks?:(string|{title:string;subtasks?:string[]})[];source_at?:string}}[] }
export interface AssistantPlan { id:string;date:string;start_min:number;duration_min:number;title:string;task_id:string|null;status:'planned'|'done'|'cancelled';created_at:string }
export interface AssistantState { active_run_id?:string; time_zone?:string; enabled:boolean; messages:AssistantMessage[]; approvals:AssistantApproval[]; memory:{content:string;version:number;updated_at:string}; settings:Record<string,any>; plans:AssistantPlan[] }

export interface Candy { id: string; title: string; tier: number | null; subs: number; completed_at: string }
export interface Stats {
	today: string;
	total: number;
	today_done: number;
	week_done: number;
	streak: number;
	by_tier: Record<string, number>;
	heat: Record<string, number>;
	candies: Candy[];
	timeline: { id: string; title: string; tier: number | null; parent_id: string | null; completed_at: string }[];
}

export class ApiError extends Error {
	constructor(public status: number, public code: string, message: string) { super(message); }
}

export async function req<T>(method: string, path: string, body?: unknown, expected?: string, signal?: AbortSignal): Promise<T> {
	const contentType = body instanceof Blob ? body.type : 'application/json';
	// The native Linux app supplies an origin-scoped HTTP client. The web app uses same-origin fetch.
	const transport = (window as Window & { candy?: { request?: (path: string, init: RequestInit) => Promise<Response> } }).candy?.request ?? fetch;
	const res = await transport('/api' + path, {
		method, signal,
		credentials: 'same-origin',
		headers: { 'X-Candy-User':identity, ...(body === undefined ? {} : { 'Content-Type': contentType }), ...(expected ? { 'If-Match':expected } : {}) },
		body: body instanceof Blob ? body : JSON.stringify(body)
	}).catch(() => { throw new ApiError(0, 'NETWORK', '连不上服务器，检查网络后重试'); });
	if (!res.ok) {
		if (res.status === 401 && path !== '/auth/login') { forget(); invalidateJournal({ type:'logout', expired:true }); }
		const j = await res.json().catch(() => null);
		throw new ApiError(res.status, j?.error?.code ?? 'HTTP', j?.error?.message ?? res.statusText);
	}
	return (res.status === 204 ? undefined : await res.json()) as T;
}

export const api = {
	runtimeConfig: () => req<{time_zone:string}>('GET','/health'),
	login: (password: string, username='') => req<void>('POST', '/auth/login', { password, username:username.trim()||'admin' }),
	register: (username:string,password:string,token:string)=>req<void>('POST','/auth/register',{username,password,token}),
	logout: () => req<void>('POST', '/auth/logout').then(() => { forget(); invalidateJournal({ type:'logout' }); }),
	me: () => req<Profile>('GET', '/auth/me'),
	voiceConfig: () => req<{ enabled: boolean }>('GET', '/voice'),
	voice: (audio: Blob, signal: AbortSignal) => req<VoiceResult>('POST', '/voice', audio, undefined, signal),
	voiceTranscribe: (audio: Blob, signal: AbortSignal) => req<{transcript:string}>('POST','/voice/transcribe',audio,undefined,signal),
	assistantState: () => req<AssistantState>('GET','/assistant/state'),
	assistantSteer: (run_id:string,message:string) => req<{accepted:boolean;queued:number}>('POST','/assistant/steer',{run_id,message}),
	assistantMemory: (content:string) => req<{version:number;updated_at:string}>('PATCH','/assistant/memory',{content}),
	assistantSettings: (settings:Record<string,boolean>) => req<Record<string,any>>('PATCH','/assistant/settings',settings),
	assistantReviewMemory: () => req<unknown>('POST','/assistant/memory/review',{}),
	assistantProactive: () => req<{generated:boolean;id?:string;content?:string;reason?:string}>('POST','/assistant/proactive',{}),
	assistantNew: (cancelPending:boolean) => req<void>('POST','/assistant/new',{cancelPending}),
	assistantClear: () => req<void>('DELETE','/assistant/messages'),
	assistantCompact: (manual=true) => req<{compacted:boolean;summary?:string;reason?:string}>('POST','/assistant/compact',{manual}),
	pull: (since: number) => req<SyncResult>('GET', '/sync?since=' + since),
	push: (since: number, changes: Change[]) => req<SyncResult>('POST', '/sync', { since, changes }),
	stats: () => req<Stats>('GET', '/stats'),
	exportBackup: () => req<unknown>('GET', '/export'),
	importBackup: (b: unknown, dry: boolean) =>
		req<{ dry_run: boolean; incoming?: number; current?: number; imported?: number; time_entries?: number | null }>('POST', '/import' + (dry ? '?dry_run=1' : ''), b)
			.then((result) => {
				if (!dry && result.time_entries!=null) invalidateJournal({ type:'reset' });
				return result;
			})
};

/** 统一错误文案；401 回登录页 */
export function errorText(e: unknown): string {
	if (e instanceof ApiError) {
		if (e.status === 401) { goto('/login'); return '登录已过期，请重新登录'; }
		return e.message || '请求失败';
	}
	return (e as Error)?.message || '出错了，请重试';
}
