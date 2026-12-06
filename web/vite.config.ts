import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				// 项目内强制 runes 模式，node_modules 里的库不受影响
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// 纯 SPA：静态构建，由后端同容器托管，未知路径回落到 index.html
			adapter: adapter({ fallback: 'index.html' }),
			// CSP 交给 SvelteKit 生成（hash 模式给内联引导脚本算 sha256），后端不再重复下发 script-src
			csp: {
				mode: 'hash',
				directives: {
					'default-src': ['self'],
					'script-src': ['self'],
					'style-src': ['self', 'unsafe-inline'],
					'img-src': ['self', 'data:', 'blob:'],
					'font-src': ['self'],
					'connect-src': ['self'],
					'base-uri': ['self'],
					'form-action': ['self']
				}
			}
		})
	],
	// 开发时把 /api 转给后端
	server: {
		proxy: { '/api': { target: 'http://127.0.0.1:3000', changeOrigin: false } }
	}
});
