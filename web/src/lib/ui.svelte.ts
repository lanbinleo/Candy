import { scoped } from '#lib/account.svelte.ts';
// 共享的界面状态：草稿行、子项折叠
export interface Draft {
	parent: string | null;
	/** null = first child; undefined = append; id = after that sibling */
	after?: string | null;
	before?: string;
	tier?: number | null;
	delayed?: boolean;
	text: string;
}

export const ui = $state({
	draft: null as Draft | null,
	/** 全局收起所有子项（清单页顶部那个一键开关） */
	hideKids: localStorage.getItem(scoped('candy-hide-kids')) === '1',
	/** 单个父项的折叠状态 */
	collapsed: {} as Record<string, boolean>,
	expanded: {} as Record<string, boolean>
});

export function toggleKids() {
	ui.hideKids = !ui.hideKids;
	ui.expanded = {};
	try {
		localStorage.setItem(scoped('candy-hide-kids'), ui.hideKids ? '1' : '0');
	} catch {
		// 存不下就只在本次会话生效
	}
}

export const kidsHidden = (id: string) => ui.hideKids ? !ui.expanded[id] : !!ui.collapsed[id];

export function setKidsHidden(id: string, hidden: boolean) {
	if (ui.hideKids) ui.expanded[id] = !hidden;
	else ui.collapsed[id] = hidden;
}
