import { scoped } from '#lib/account.svelte.ts';
// 日夜间主题：跟随系统 / 浅色 / 深色。选择存在 localStorage；
// theme-init.js 在首屏前应用同一偏好，并将 data-theme 同步给浏览器和 PWA。
export type ThemeMode = 'system' | 'light' | 'dark';
const KEY = scoped('candy-theme');

const media = typeof matchMedia === 'undefined' ? null : matchMedia('(prefers-color-scheme: dark)');
function systemDark() {
	const native = (window as Window & {__candySystemDark?:boolean|null}).__candySystemDark;
	return native ?? (typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches);
}
const stored = (): ThemeMode => {
	try {
		const v = localStorage.getItem(KEY);
		return v === 'light' || v === 'dark' ? v : 'system';
	} catch { return 'system'; }
};

export const theme = $state({ mode: stored(), dark: false });

function apply(animate: boolean) {
	const dark = theme.mode === 'dark' || (theme.mode === 'system' && systemDark());
	if (animate && theme.dark === dark) return;
	theme.dark = dark;
	const root = document.documentElement;
	if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
		// 切换时颜色平滑过渡一下，之后撤掉，平时不给所有元素挂 transition
		root.classList.add('theme-fade');
		setTimeout(() => root.classList.remove('theme-fade'), 320);
	}
	root.dataset.theme = dark ? 'dark' : 'light';
}

export function setTheme(mode: ThemeMode) {
	theme.mode = mode;
	try {
		if (mode === 'system') localStorage.removeItem(KEY);
		else localStorage.setItem(KEY, mode);
	} catch { /* 存不下就只在本次会话生效 */ }
	apply(true);
}

/** 浅 ↔ 深 一键切换（侧栏按钮）：以当前看到的为准取反 */
export const toggleTheme = () => setTheme(theme.dark ? 'light' : 'dark');

if (typeof document !== 'undefined') {
	apply(false);
	const refresh = () => { if (theme.mode === 'system') apply(true); };
	if (media?.addEventListener) media.addEventListener('change', refresh);
	else media?.addListener(refresh);
	// A suspended PWA or hidden WebKit view may miss a media change.
	window.addEventListener('pageshow',refresh);
	window.addEventListener('focus',refresh);
	window.addEventListener('candy-show',refresh);
	window.addEventListener('candy-system-theme',refresh);
	document.addEventListener('visibilitychange',()=>{ if(!document.hidden) refresh(); });
	// 其他标签页改了主题
	window.addEventListener('storage', (e) => { if (e.key === KEY) { theme.mode = stored(); apply(true); } });
}
