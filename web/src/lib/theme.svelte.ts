// 日夜间主题：跟随系统 / 浅色 / 深色。选择存在 localStorage；
// app.html 里有一段同样逻辑的内联脚本在首屏前设置 data-theme，避免先白后黑的闪烁。
export type ThemeMode = 'system' | 'light' | 'dark';
const KEY = 'candy-theme';
const BG = { light: '#eef0f2', dark: '#121315' };

const media = typeof matchMedia === 'undefined' ? null : matchMedia('(prefers-color-scheme: dark)');
const stored = (): ThemeMode => {
	try {
		const v = localStorage.getItem(KEY);
		return v === 'light' || v === 'dark' ? v : 'system';
	} catch { return 'system'; }
};

export const theme = $state({ mode: stored(), dark: false });

function apply(animate: boolean) {
	const dark = theme.mode === 'dark' || (theme.mode === 'system' && !!media?.matches);
	theme.dark = dark;
	const root = document.documentElement;
	if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
		// 切换时颜色平滑过渡一下，之后撤掉，平时不给所有元素挂 transition
		root.classList.add('theme-fade');
		setTimeout(() => root.classList.remove('theme-fade'), 320);
	}
	root.dataset.theme = dark ? 'dark' : 'light';
	document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? BG.dark : BG.light);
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
	media?.addEventListener('change', () => { if (theme.mode === 'system') apply(true); });
	// 其他标签页改了主题
	window.addEventListener('storage', (e) => { if (e.key === KEY) { theme.mode = stored(); apply(true); } });
}
