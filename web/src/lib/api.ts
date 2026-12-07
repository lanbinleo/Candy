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
	deleted_at: string | null;
	rev: number;
}

/** 可同步的字段（和服务端 fieldsSchema 对应） */
export type Fields = Partial<Pick<Task, 'parent_id' | 'pos' | 'title' | 'status' | 'tier' | 'flag' | 'note' | 'source' | 'source_ref' | 'created_at' | 'completed_at' | 'deleted_at'>>;
export interface Change { id: string; updated_at: string; fields: Fields }
export interface SyncResult { rev: number; tasks: Task[] }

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

export async function req<T>(method: string, path: string, body?: unknown, expected?: string): Promise<T> {
	const res = await fetch('/api' + path, {
		method,
		credentials: 'same-origin',
		headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(expected ? { 'If-Match':expected } : {}) },
		body: body === undefined ? undefined : JSON.stringify(body)
	}).catch(() => { throw new ApiError(0, 'NETWORK', '连不上服务器，检查网络后重试'); });
	if (!res.ok) {
		if (res.status === 401 && path !== '/auth/login') invalidateJournal({ type:'logout', expired:true });
		const j = await res.json().catch(() => null);
		throw new ApiError(res.status, j?.error?.code ?? 'HTTP', j?.error?.message ?? res.statusText);
	}
	return (res.status === 204 ? undefined : await res.json()) as T;
}

export const api = {
	login: (password: string) => req<void>('POST', '/auth/login', { password }),
	logout: () => req<void>('POST', '/auth/logout').finally(() => invalidateJournal({ type:'logout' })),
	me: () => req<void>('GET', '/auth/me'),
	pull: (since: number) => req<SyncResult>('GET', '/sync?since=' + since),
	push: (since: number, changes: Change[]) => req<SyncResult>('POST', '/sync', { since, changes }),
	stats: () => req<Stats>('GET', '/stats'),
	exportBackup: () => req<unknown>('GET', '/export'),
	importBackup: (b: unknown, dry: boolean) =>
		req<{ dry_run: boolean; incoming?: number; current?: number; imported?: number; time_entries?: number | null }>('POST', '/import' + (dry ? '?dry_run=1' : ''), b)
			.then((result) => {
				if (!dry) invalidateJournal({ type:'reset' });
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
