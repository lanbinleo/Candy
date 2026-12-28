import { store } from './store.svelte.ts';

type DragOptions = { taskId:string; onMove:(date:string)=>void };

export function dueDateHandle(handle: HTMLButtonElement, initial: DragOptions) {
	let options=initial;
	const controller = new AbortController();
	const listenerOptions = { signal: controller.signal };
	let pointer: number | undefined;
	let target: HTMLElement | undefined;

	function down(event: PointerEvent) {
		if (!event.isPrimary || event.button !== 0 || pointer !== undefined) return;
		pointer = event.pointerId;
		handle.setPointerCapture(pointer);
		handle.closest('[data-due-task]')?.setAttribute('data-dragging', '');
	}
	function move(event: PointerEvent) {
		if (event.pointerId !== pointer) return;
		const next = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-calendar-day]') ?? undefined;
		if (target && target !== next) delete target.dataset.drop;
		target = next;
		if (target) target.dataset.drop = '';
	}
	function finish(event: PointerEvent, commit: boolean) {
		if (event.pointerId !== pointer) return;
		if (commit) move(event);
		const date = target?.dataset.calendarDay;
		if (target) delete target.dataset.drop;
		handle.closest('[data-due-task]')?.removeAttribute('data-dragging');
		const captured=pointer;
		if (captured!==undefined&&handle.hasPointerCapture(captured)) handle.releasePointerCapture(captured);
		pointer = undefined;
		target = undefined;
		if (commit && date) {
			const {taskId,onMove}=options;
			onMove(date);
			store.edit(taskId, { due_date: date });
		}
	}
	function cancel(event: PointerEvent) { finish(event, false); }

	handle.addEventListener('pointerdown', down, listenerOptions);
	handle.addEventListener('pointermove', move, listenerOptions);
	handle.addEventListener('pointerup', event => finish(event, true), listenerOptions);
	handle.addEventListener('pointercancel', cancel, listenerOptions);
	handle.addEventListener('lostpointercapture', cancel, listenerOptions);
	return { update: (next:DragOptions) => { options=next; }, destroy: () => controller.abort() };
}
