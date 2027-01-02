import { scoped, enabled } from '#lib/account.svelte.ts';
// 本地优先的任务仓库：缓存 + 离线队列 + 同步（见 docs/01-prd.md「同步协议」）
import { api, ApiError, type Change, type Fields, type Task, type VoiceTask } from './api.ts';
import { clockAt } from './capture.ts';
import { dayFormatter } from './stats.ts';

const K_TASKS = scoped('candy-tasks');
const K_QUEUE = scoped('candy-queue');
const K_REV = scoped('candy-rev');
const K_REMINDERS=scoped('candy-cache-reminders');
const K_ZONE = scoped('candy-time-zone');

function load<T>(key: string, d: T): T {
	try {
		const raw = localStorage.getItem(key);
		return raw == null ? d : (JSON.parse(raw) as T);
	} catch {
		return d;
	}
}
function save(key: string, v: unknown) {
	try {
		localStorage.setItem(key, JSON.stringify(v));
		return true;
	} catch {
		return false;
	}
}

const uuid = () => crypto.randomUUID();
const nowISO = () => new Date().toISOString();

class Store {
	/** 全部任务（含已完成、软删除的，视图层自行过滤） */
	tasks = $state<Record<string, Task>>({});
	/** 待发送队列：同一任务的改动合并为一条 */
	queue = $state<Change[]>([]);
	rev = 0;
	online = $state(true);
	syncing = $state(false);
	error = $state('');
	ready = $state(false);
	timeZone = $state('Asia/Shanghai');
	dayOf = $derived(dayFormatter(this.timeZone));
	clock = $state(clockAt(new Date(), this.timeZone));
	today = $derived(this.clock.today);

	private timer: ReturnType<typeof setInterval> | undefined;
	private again = false;
	private inFlight?: Promise<void>;
	private inited = false;
	private lastPull = -Infinity;
	private accessGeneration = 0;
	private reminders = true;

	checkReminderAccess(current:boolean) {
		if (current===this.reminders) return;
		this.reminders=current;
		this.accessGeneration++;
		this.rev=0;
		if (!current) {
			for (const row of Object.values(this.tasks)) row.remind_at=null;
			for (const pending of this.queue) delete pending.fields.remind_at;
		}
		this.persist();
		void this.sync();
	}

	pending = $derived(this.queue.length);

	/** 启动：先读本地缓存立刻可用，再后台同步。只跑一次，重入直接忽略 */
	init() {
		if (this.inited) return () => {};
		this.inited = true;
		this.tasks = load<Record<string, Task>>(K_TASKS, {});
		this.queue = load<Change[]>(K_QUEUE, []);
		// 旧语音草稿清空日期时可能保存空串，服务端要求显式传 null。
		for (const change of this.queue) {
			if (change.fields.due_date === '') change.fields.due_date = null;
			// The queue may be newer than the cache after a full disk or a crash.
			const { id, fields, updated_at } = change;
			const previous: Task | undefined = this.tasks[id];
			if (previous || (fields.title && fields.created_at)) {
				const base = previous ?? { note:null, source_ref:null, completed_at:null, deleted_at:null, rev:0 };
				this.tasks[id] = { ...base, ...fields, id, updated_at } as Task;
			}
		}
		this.reminders=enabled('reminders');
		const changed=load(K_REMINDERS,true)!==this.reminders;
		this.rev=changed?0:load<number>(K_REV,0);
		if(!this.reminders) {
			for(const row of Object.values(this.tasks)) row.remind_at=null;
			for(const pending of this.queue) delete pending.fields.remind_at;
		}
		this.ready = true;
		this.online = navigator.onLine;

		// 监听器存下来，卸载时能真正撤掉（否则切页面会越积越多）
		const updateDay = () => { this.clock = clockAt(new Date(), this.timeZone); };
		const setZone = (zone: string) => {
			if (!zone || zone === this.timeZone) return;
			try {
				const clock = clockAt(new Date(), zone);
				this.timeZone = zone;
				this.clock = clock;
				save(K_ZONE, zone);
			} catch { /* 浏览器无法识别的时区沿用上次配置 */ }
		};
		setZone(load(K_ZONE, ''));
		updateDay();
		const kick = () => { updateDay(); void this.sync(); };
		const onOnline = () => {
			void api.runtimeConfig().then(config => setZone(config.time_zone)).catch(() => {});
			kick();
		};
		const onChange = (event: StorageEvent) => {
			if (event.key === 'candy-assistant-change') kick();
		};
		window.addEventListener('storage', onChange);
		const onOffline = () => (this.online = false);
		const onVisible = () => {
			if (document.visibilityState === 'visible') this.refresh();
		};
		window.addEventListener('online', onOnline);
		window.addEventListener('offline', onOffline);
		document.addEventListener('visibilitychange', onVisible);
		this.timer = setInterval(kick, 30_000);
		onOnline();

		return () => {
			clearInterval(this.timer);
			window.removeEventListener('storage', onChange);
			window.removeEventListener('online', onOnline);
			window.removeEventListener('offline', onOffline);
			document.removeEventListener('visibilitychange', onVisible);
			this.inited = false;
		};
	}

	/** 登出时清空本地数据 */
	reset() {
		this.tasks = {};
		this.queue = [];
		this.rev = 0;
		for (const k of [K_TASKS, K_QUEUE, K_REV]) localStorage.removeItem(k);
	}

	private persist() {
		// Do not advance the cached revision without the corresponding tasks.
		save(K_QUEUE, this.queue);
		if (save(K_TASKS, this.tasks) && save(K_REV, this.rev)) save(K_REMINDERS,this.reminders);
	}

	/** 本地改动：立即生效 + 入队（同一任务合并，字段取最新） + 触发同步 */
	private enqueue(id: string, fields: Fields) {
		const cur = this.tasks[id];
		const ts = new Date(Math.max(Date.now(), cur ? Date.parse(cur.updated_at) + 1 : 0)).toISOString();
		if (cur) this.tasks[id] = { ...cur, ...fields, updated_at: ts } as Task;
		const i = this.queue.findIndex((q) => q.id === id);
		if (i >= 0) this.queue[i] = { id, updated_at: ts, fields: { ...this.queue[i].fields, ...fields } };
		else this.queue.push({ id, updated_at: ts, fields });
	}

	private flush() {
		this.persist();
		void this.sync();
	}

	private mutate(id: string, fields: Fields) {
		this.enqueue(id, fields);
		this.flush();
	}

	// —— 视图查询 ——
	live = $derived(Object.values(this.tasks).filter((t) => !t.deleted_at));
	dueTasks = $derived(this.live.filter(t => t.due_date && t.status !== 'done' && t.status !== 'cancelled'));
	isOverdue(t: Task) {
		return !!t.due_date && (t.due_date < this.today ||
			(t.due_date === this.today && !!t.due_time && t.due_time < this.clock.time));
	}
	dueToday = $derived(this.dueTasks.filter(t => t.due_date === this.today && !this.isOverdue(t)).length);
	overdue = $derived(this.dueTasks.filter(t => this.isOverdue(t)).length);

	children(parentId: string | null): Task[] {
		return this.live.filter((t) => t.parent_id === parentId).sort((a, b) => a.pos - b.pos || a.id.localeCompare(b.id));
	}

	roots(delayed: boolean): Task[] {
		return this.children(null)
			.filter((t) => t.status !== 'done' && t.status !== 'cancelled' && (t.status === 'delayed') === delayed)
			.sort((a, b) => (a.tier ?? 5) - (b.tier ?? 5));
	}

	/** 任务自身加所有未删除后代 */
	subtree(id: string): Task[] {
		const out: Task[] = [];
		const walk = (pid: string) => {
			for (const c of this.children(pid)) {
				out.push(c);
				walk(c.id);
			}
		};
		const self = this.tasks[id];
		if (self) out.push(self);
		walk(id);
		return out;
	}

	// —— 写操作 ——
	/** 新建任务；顶层会识别标题里的 T1~T4 前缀。返回新任务 id */
	add(title: string, parentId: string | null = null, opts: { after?: string | null; before?: string; due_date?: string | null; due_time?: string | null; remind_at?:string|null; tier?: number | null; note?: string; delayed?: boolean; requireQueue?: boolean } = {}): string | null {
		let t = title.trim();
		if (!t) return null;
		let tier = opts.tier ?? null;
		if (parentId == null && opts.tier === undefined) {
			const m = /^[Tt]([1-4])\s+(.+)$/.exec(t);
			if (m) {
				tier = Number(m[1]);
				t = m[2].trim();
			}
		}
		const sibs = this.children(parentId);
		const anchor = sibs.findIndex((s) => s.id === opts.after);
		const index = opts.before ? Math.max(0,sibs.findIndex(s => s.id === opts.before)) : opts.after === null ? 0 : anchor < 0 ? sibs.length : anchor + 1;
		const pos = this.positionAt(sibs, index);
		const id = this.insert(t, parentId, pos, tier, 'manual', opts.due_date ?? null);
		if (opts.note || opts.due_time || opts.remind_at || opts.delayed) this.enqueue(id, {
			note:opts.note || null, due_time:opts.due_time ?? null, ...(opts.remind_at?{remind_at:opts.remind_at}:{}), ...(opts.delayed ? {status:'delayed' as const} : {})
		});
		if (opts.requireQueue) {
			if (!save(K_QUEUE, this.queue)) {
				this.queue = this.queue.filter(change => change.id !== id);
				delete this.tasks[id];
				return null;
			}
			// The queue contains everything needed to recreate this new item.
			// Defer serializing the entire cache until the server acknowledges it.
			void this.sync();
		} else this.flush();
		return id;
	}

	/** 校验过的 create_task 工具调用，父子项一起入队、持久化和推送。 */
	addVoiceTask({ title, tier, due_date, due_time, remind_at, planned_date, subtasks }: VoiceTask): string {
		const roots = this.children(null);
		const id = this.insert(title, null, this.positionAt(roots, roots.length), tier, 'voice', due_date ?? null);
		if (due_time || remind_at || planned_date) this.enqueue(id,{due_time:due_date ? due_time ?? null : null, remind_at:remind_at??null,planned_date:planned_date??null});
		for (const [index, child] of subtasks.entries()) {
			this.insert(child, id, index + 1, null, 'voice');
		}
		this.flush();
		return id;
	}

	private insert(title: string, parentId: string | null, pos: number, tier: number | null, source: string, due_date: string | null = null) {
		const id = uuid();
		const ts = nowISO();
		const fields = { parent_id: parentId, pos, title, status: 'todo' as const, tier, flag: null, created_at: ts, source, due_date };
		this.tasks[id] = { id, ...fields, note: null, source_ref: null, updated_at: ts, completed_at: null, deleted_at: null, rev: 0 };
		this.queue.push({ id, updated_at: ts, fields });
		return id;
	}

	private positionAt(sibs: Task[], index: number): number {
		const prev = sibs[index - 1]?.pos;
		const next = sibs[index]?.pos;
		const pos = prev === undefined ? (next ?? 2) - 1 : next === undefined ? prev + 1 : prev / 2 + next / 2;
		if (Number.isFinite(pos) && (prev === undefined || pos > prev) && (next === undefined || pos < next)) return pos;

		// Equal or tightly packed positions leave no representable midpoint.
		for (const [i, sibling] of sibs.entries()) {
			const pos = i < index ? i + 1 : i + 2;
			if (sibling.pos !== pos) this.enqueue(sibling.id, { pos });
		}
		return index + 1;
	}

	move(id: string, targetId: string, side: 'before' | 'after') {
		const task = this.tasks[id];
		const target = this.tasks[targetId];
		if (!task || !target || task.deleted_at || target.deleted_at || id === targetId || task.parent_id !== target.parent_id) return;
		if (task.parent_id === null && (
			task.tier !== target.tier || (task.status === 'delayed') !== (target.status === 'delayed')
			|| task.status === 'done' || task.status === 'cancelled' || target.status === 'done' || target.status === 'cancelled'
		)) return;
		const sibs = this.children(task.parent_id);
		const from = sibs.findIndex((s) => s.id === id);
		const to = sibs.findIndex((s) => s.id === targetId);
		if (from < 0 || to < 0) return;
		if ((side === 'before' && from === to - 1) || (side === 'after' && from === to + 1)) return;
		sibs.splice(from, 1);
		const index = sibs.findIndex((s) => s.id === targetId) + (side === 'after' ? 1 : 0);
		this.mutate(id, { pos: this.positionAt(sibs, index) });
	}

	edit(id: string, fields: Fields) {
		const t=this.tasks[id];
		if (!t) return;
		if (fields.due_time && fields.due_date === undefined) fields={ ...fields, due_date:t.due_date };
		this.mutate(id, fields.due_date === null ? { ...fields, due_time:null } : fields);
	}

	/** 勾选子项（单个，不连带） */
	toggle(id: string) {
		const t = this.tasks[id];
		if (!t) return;
		if (t.status === 'done') this.mutate(id, { status: 'todo', completed_at: null });
		else this.mutate(id, { status: 'done', completed_at: nowISO() });
	}

	/**
	 * 完成顶层任务：整棵子树一起标记（未完成的子项也记完成时间，整块进罐子）。
	 * 返回撤销函数：把每个节点的状态与完成时间还原。
	 */
	complete(id: string): () => void {
		const before = this.subtree(id).map((t) => ({ id: t.id, status: t.status, completed_at: t.completed_at }));
		const ts = nowISO();
		for (const b of before) {
			if (b.status !== 'done') this.mutate(b.id, { status: 'done', completed_at: ts });
		}
		// 顶层自己一定要带完成时间
		if (this.tasks[id]?.completed_at == null) this.mutate(id, { status: 'done', completed_at: ts });
		return () => {
			for (const b of before) this.mutate(b.id, { status: b.status, completed_at: b.completed_at });
		};
	}

	/** 软删除（连同子树）；返回撤销函数 */
	remove(id: string): () => void {
		const ids = this.subtree(id).map((t) => t.id);
		const ts = nowISO();
		for (const i of ids) this.enqueue(i, { deleted_at: ts });
		this.flush();
		return () => {
			for (const i of ids) this.enqueue(i, { deleted_at: null });
			this.flush();
		};
	}

	/** Tab 缩进：成为上一个同级的最后一个子项 */
	indent(id: string) {
		const t = this.tasks[id];
		if (!t) return;
		const sibs = t.parent_id === null ? this.roots(t.status === 'delayed') : this.children(t.parent_id);
		const i = sibs.findIndex((s) => s.id === id);
		if (i <= 0) return;
		const prev = sibs[i - 1];
		const kids = this.children(prev.id);
		this.mutate(id, { parent_id: prev.id, pos: (kids.length ? kids[kids.length - 1].pos : 0) + 1, tier: null });
	}

	/** Shift+Tab 反缩进：成为父级的下一个同级 */
	outdent(id: string) {
		const t = this.tasks[id];
		if (!t || t.parent_id == null) return;
		const parent = this.tasks[t.parent_id];
		if (!parent) return;
		const sibs = this.children(parent.parent_id);
		const i = sibs.findIndex((s) => s.id === parent.id);
		const pos = sibs[i + 1] ? (parent.pos + sibs[i + 1].pos) / 2 : parent.pos + 1;
		this.mutate(id, { parent_id: parent.parent_id, pos, tier: parent.parent_id == null ? parent.tier : null,
			...(parent.parent_id == null && parent.status === 'delayed' && t.status === 'todo' ? {status:'delayed' as const} : {}) });
	}

	// —— 同步 ——
	/** Wayland may emit both a show and a visibility event for one keypress. */
	refresh() {
		this.clock = clockAt(new Date(), this.timeZone);
		if (!this.inFlight && (this.pending || performance.now() - this.lastPull > 750)) void this.sync();
	}

	/** 推送队列并拉增量；并发调用会合并成紧接着的下一轮 */
	sync(): Promise<void> {
		if (this.inFlight) {
			this.again = true;
			return this.inFlight;
		}
		this.inFlight = this.runSync();
		return this.inFlight;
	}

	private async runSync() {
		this.syncing = true;
		try {
			do {
				this.again = false;
				this.lastPull = performance.now();
				const sent = this.queue.slice(0, 500).map((q) => ({ ...q, fields: { ...q.fields } }));
				const requested=this.accessGeneration;
				const res = sent.length ? await api.push(this.rev, sent) : await api.pull(this.rev);
				if (requested!==this.accessGeneration) { this.again=true;continue; }
				// 已发出的改动出队；发送期间新产生的改动（同一任务 updated_at 更新）保留
				this.queue = this.queue.filter((q) => {
					const s = sent.find((x) => x.id === q.id);
					return !(s && s.updated_at === q.updated_at);
				});
				if (sent.length || res.tasks.length || res.rev > this.rev) {
					this.merge(res.tasks);
					this.rev = Math.max(this.rev, res.rev);
					this.persist();
				}
				this.online = true;
				this.error = '';
			} while (this.again || this.queue.length);
		} catch (e) {
			if (e instanceof ApiError && e.status === 0) this.online = false;
			else if (e instanceof ApiError && e.status === 401) {
				this.error = '登录已过期';
				if (location.pathname !== '/capture') window.location.href = '/login';
			} else this.error = (e as Error).message;
		} finally {
			this.inFlight = undefined;
			this.syncing = false;
		}
	}

	/** 合并服务端数据：队列里还有未发出改动的字段，以本地为准 */
	private merge(remote: Task[]) {
		for (const r of remote) {
			const q = this.queue.find((x) => x.id === r.id);
			this.tasks[r.id] = q ? ({ ...r, ...q.fields } as Task) : r;
		}
	}
}

export const store = new Store();
