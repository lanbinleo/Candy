// 任务详情弹层：用浅路由（shallow routing）记在历史里，返回键先关弹层；
// 弹层里点父级/子任务再压一层，返回逐层退回。刷新后弹层状态不保留，独立页面 /task/:id 仍可直接打开。
import { pushState } from '$app/navigation';
import { page } from '$app/state';

export function openTask(id: string) {
	if (page.state.taskSheet === id) return;
	pushState('', { ...page.state, taskSheet: id });
}

export function closeTask() {
	if (page.state.taskSheet) history.back();
}
