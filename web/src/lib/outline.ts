import { invalidateJournal } from './time/storage.ts';
import { tick } from 'svelte';
import { req, type Task } from './api.ts';
import { store } from './store.svelte.ts';
import { toast } from './toast.svelte.ts';

type Title = HTMLInputElement | HTMLTextAreaElement;

export async function focusTitle(id: string, at = Infinity) {
	await tick();
	const el = document.querySelector<Title>('[data-tid="' + id + '"]');
	if (el) place(el, at);
}
function place(el: Title, at: number) {
	el.focus();
	const pos = Math.min(el.value.length, at);
	el.setSelectionRange(pos, pos);
	el.scrollIntoView({ block: 'nearest' });
}

// 当前 DOM 已排除折叠分支和只读区。草稿失焦会移除自身，先确定目标。
export function navigate(e: KeyboardEvent, el: Title) {
	if (
		!e.key.startsWith('Arrow') ||
		e.shiftKey ||
		e.altKey ||
		e.ctrlKey ||
		e.metaKey ||
		el.selectionStart !== el.selectionEnd ||
		e.isComposing
	)
		return false;
	const forward = e.key === 'ArrowDown' || e.key === 'ArrowRight';
	const boundary = forward ? el.value.length : 0;
	if (el.selectionStart !== boundary) {
		if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') return false;
		place(el, boundary);
	} else {
		const rows = Array.from(
			document.querySelectorAll<Title>('[data-tid],input[data-testid="draft"]')
		);
		const target = rows[rows.indexOf(el) + (forward ? 1 : -1)];
		if (target) place(target, e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 0 : Infinity);
	}
	e.preventDefault();
	return true;
}

type Result = { dates?: string[]; undo?: string; preview?: string; version?: string };
const merge = (body: unknown) => req<Result>('POST', '/tasks/merge', body);
let merging = false;
export async function joinPrevious(t: Task) {
	if (merging) return;
	const siblings = t.parent_id
		? store.children(t.parent_id)
		: store.roots(t.status === 'delayed').filter((s) => s.tier === t.tier);
	const prev = siblings[siblings.findIndex((s) => s.id === t.id) - 1];
	if (!prev) {
		if (t.parent_id) {
			store.outdent(t.id);
			await focusTitle(t.id, 0);
		}
		return;
	}
	merging = true;
	try {
		await store.sync();
		if (!store.online || store.pending || store.error) throw Error('请在同步完成后再合并');
		const a = store.tasks[prev.id],
			b = store.tasks[t.id];
		if (!a || !b || a.title !== prev.title || b.title !== t.title) throw Error('任务有变化，请重试');
		const body = { target: a.id, source: b.id, targetRev: a.rev, sourceRev: b.rev };
		let result = await merge(body);
		if (result.preview) {
			if (!window.confirm('合并为「' + a.title + b.title + '」？\n' + result.preview + '\n可在合并后撤销。'))
				return;
			result = await merge({ ...body, confirm: result.version });
		}
		if (!result.undo) throw Error('任务有变化，请重试');
		await store.sync();
		if (result.dates?.length) invalidateJournal({ type: 'dates', dates: result.dates });
		await focusTitle(a.id, a.title.length);
		toast.show('已合并', async () => {
			try {
				await store.sync();
				await merge({ undo: result.undo });
				await store.sync();
				if (result.dates?.length) invalidateJournal({ type: 'dates', dates: result.dates });
				await focusTitle(b.id, 0);
			} catch (err) {
				toast.show((err as Error).message);
			}
		});
	} catch (err) {
		toast.show((err as Error).message);
	} finally {
		merging = false;
	}
}
