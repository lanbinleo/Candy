// 底部提示条：可带「撤销」，几秒后自动消失
class Toast {
	msg = $state('');
	undo = $state<(() => void) | null>(null);
	view = $state<(() => void) | null>(null);
	/** 每次 show 递增，让提示条重新进顶层 */
	seq = $state(0);
	private timer: ReturnType<typeof setTimeout> | undefined;

	show(msg: string, undo: (() => void) | null = null, ms = 6000, view: (() => void) | null = null) {
		clearTimeout(this.timer);
		this.msg = msg;
		this.seq++;
		this.undo = undo;
		this.view = view;
		this.timer = setTimeout(() => this.hide(), ms);
	}

	hide() {
		clearTimeout(this.timer);
		this.msg = '';
		this.undo = null;
		this.view = null;
	}

	runUndo() {
		const u = this.undo;
		this.hide();
		u?.();
	}
}

export const toast = new Toast();
