// 构建后生成 Service Worker 的预缓存清单：把全部路由 chunk 与图标列进去，
// 这样离线时切到任何页面都不需要再联网取 JS。
import { readdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../build', import.meta.url));
const FIXED = new Set([
	'/index.html',
	'/manifest.webmanifest',
	'/icon.svg',
	'/icon-192.png',
	'/icon-180.png',
	'/icon-32.png',
	'/icon-512.png',
	'/robots.txt'
]);

const files = [];
async function walk(dir) {
	for (const e of await readdir(dir, { withFileTypes: true })) {
		const p = join(dir, e.name);
		if (e.isDirectory()) {
			await walk(p);
			continue;
		}
		const rel = '/' + relative(root, p).split('\\').join('/');
		if (rel.startsWith('/_app/immutable/') || FIXED.has(rel)) files.push(rel);
	}
}

await walk(root);
await writeFile(join(root, 'sw-manifest.json'), JSON.stringify({ files }));
console.log(`[sw] 预缓存清单：${files.length} 个文件`);
