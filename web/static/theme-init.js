// 首屏和后续主题切换都从 data-theme 同步浏览器外观与主屏幕安装信息。
(function () {
	var m = null;
	try { m = localStorage.getItem('candy-theme'); } catch (e) {}
	var dark = m === 'dark' || (m !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
	var root = document.documentElement;
	root.dataset.theme = dark ? 'dark' : 'light';

	var color = document.querySelector('meta[name="theme-color"]');
	var scheme = document.querySelector('meta[name="color-scheme"]');
	var manifest = document.querySelector('link[rel="manifest"]');
	function sync() {
		var isDark = root.dataset.theme === 'dark';
		if (color) color.content = isDark ? '#121315' : '#eef0f2';
		if (scheme) scheme.content = isDark ? 'dark' : 'light';
		var href = isDark ? '/manifest-dark.webmanifest' : '/manifest.webmanifest';
		if (manifest && manifest.getAttribute('href') !== href) manifest.setAttribute('href', href);
	}
	sync();
	new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
})();
