// 首屏前设置 data-theme，避免先白后黑的闪烁；逻辑与 src/lib/theme.svelte.ts 一致
(function () {
	var m = null;
	try { m = localStorage.getItem('candy-theme'); } catch (e) {}
	var dark = m === 'dark' || (m !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
	document.documentElement.dataset.theme = dark ? 'dark' : 'light';
	var meta = document.querySelector('meta[name="theme-color"]');
	if (meta && dark) meta.setAttribute('content', '#121315');
})();
