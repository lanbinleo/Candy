// 底部提示条：可带「撤销」，几秒后自动消失
class Toast {
	msg = $state('');
	undo = $state<(() => void) | null>(null);
	private timer: ReturnType<typeof setTimeout> | undefined;

	show(msg: string, undo: (() => void) | null = null, ms = 6000) {
		clearTimeout(this.timer);
		this.msg = msg;
		this.undo = undo;
		this.timer = setTimeout(() => this.hide(), ms);
	}

	hide() {
		clearTimeout(this.timer);
		this.msg = '';
		this.undo = null;
	}

	runUndo() {
		const u = this.undo;
		this.hide();
		u?.();
	}
}

export const toast = new Toast();
