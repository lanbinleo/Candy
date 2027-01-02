// 应用组装：中间件、鉴权、API 路由、静态托管（SPA）
import { Hono } from 'hono';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { serveStatic } from '@hono/node-server/serve-static';
import { bodyLimit } from 'hono/body-limit';
import type { AuthEnv } from './auth.ts';
import { accounts } from './accounts.ts';
import { pushRoutes } from './push.ts';
import { DEEPSEEK_API_KEY, PUBLIC_DIR, TZ_APP } from './config.ts';
import { MAX_AUDIO_BYTES, voiceRoutes } from './voice.ts';
import { errorResponse } from './lib/errors.ts';

import { routes } from './routes.ts';
import { timeRoutes } from './time/routes.ts';
import { assistantRoutes } from './assistant.ts';

const CSP = [
	"default-src 'self'",
	"script-src 'self'",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data: blob:",
	"font-src 'self'",
	"connect-src 'self'",
	"base-uri 'none'",
	"form-action 'self'",
	"frame-ancestors 'none'"
].join('; ');

export function createApp(db: DatabaseSync, directory = accounts(db)) {
	const app = new Hono<AuthEnv>();

	app.onError((err, c) => errorResponse(c, err));

	app.use('*', async (c, next) => {
		await next();
		c.header('X-Content-Type-Options', 'nosniff');
		c.header('Referrer-Policy', 'same-origin');
		c.header('X-Frame-Options', 'DENY');
		if ((c.req.header('x-forwarded-proto') ?? new URL(c.req.url).protocol.replace(':', '')) === 'https') {
			c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
		}
		// 页面（HTML）的 CSP 由 SvelteKit 生成的 meta 标签负责（含内联脚本 hash）；
		// 这里只给 API 响应补一份，避免两套策略取交集
		if (c.req.path.startsWith('/api/')) {
			c.header('Content-Security-Policy', CSP);
			c.header('Cache-Control', 'no-store');
		}
	});

	// 完整备份和录音各自限制大小。
	const tooLarge = (c: any) => c.json({ error: { code: 'TOO_LARGE', message: '请求体过大' } }, 413);
	const apiLimit = bodyLimit({ maxSize: 1024 * 1024, onError: tooLarge });
	const backupLimit = bodyLimit({ maxSize: 64 * 1024 * 1024, onError: tooLarge });
	const audioLimit = bodyLimit({ maxSize: MAX_AUDIO_BYTES, onError: tooLarge });
	app.use('/api/*', (c, next) => {
		if (c.req.path === '/api/import') return backupLimit(c, next);
		if (c.req.path === '/api/voice' || c.req.path === '/api/voice/transcribe') return audioLimit(c, next);
		return apiLimit(c, next);
	});
	app.use('/api/auth/login', bodyLimit({ maxSize: 10 * 1024, onError: tooLarge }));

	// CSRF：同源检查（有 Origin 时必须与请求 Host 一致）
	app.use('/api/*', async (c, next) => {
		if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method)) {
			const origin = c.req.header('origin');
			if (origin) {
				const host = c.req.header('host');
				const proto = c.req.header('x-forwarded-proto') ?? new URL(c.req.url).protocol.replace(':', '');
				let ok = false;
				try {
					const u = new URL(origin);
					ok = u.host === host && u.protocol === `${proto}:`;
				} catch {
					ok = false;
				}
				if (!ok) return c.json({ error: { code: 'CSRF', message: '跨站请求被拒绝' } }, 403);
			}
		}
		await next();
	});

	app.get('/api/health', (c) => c.json({ ok: true, time: new Date().toISOString(), time_zone: TZ_APP }));

	// 子应用的运行中对话、撤销记录等都与一个账号的数据库绑定。
	app.route('/api', directory.api);
	const apps = new Map<string,Hono>();
	app.all('/api/*',c=>{
		const id=c.var.accountId;
		let tenant=apps.get(id);
		if (!tenant) {
			const own=directory.database(id);
			tenant=new Hono();
			tenant.onError((err,ctx)=>errorResponse(ctx,err));
			tenant.route('/api',routes(own));
			tenant.route('/api/voice',voiceRoutes(DEEPSEEK_API_KEY,own));
			tenant.route('/api/time',timeRoutes(own));
			tenant.route('/api/assistant',assistantRoutes(own));
			tenant.route('/api/push',pushRoutes(db,own,id));
			tenant.notFound(ctx=>ctx.json({error:{code:'NOT_FOUND',message:'接口不存在'}},404));
			apps.set(id,tenant);
		}
		return tenant.fetch(c.req.raw);
	});

	// —— 静态资源（前端构建产物），未命中的路径回落 index.html
	const root = resolve(PUBLIC_DIR);
	if (existsSync(join(root, 'index.html'))) {
		app.use('*', async (c, next) => {
			await next();
			if (c.res.status === 200 && c.req.path.startsWith('/_app/immutable/')) c.header('Cache-Control', 'public, max-age=31536000, immutable');
			else if (c.req.path === '/sw.js' || c.req.path === '/sw-manifest.json') c.header('Cache-Control', 'no-store');
			else if (c.res.headers.get('content-type')?.includes('text/html')) c.header('Cache-Control', 'no-cache');
		});
		app.use('*', serveStatic({ root }));
		app.get('/_app/*', (c) => c.notFound());
		app.get('*', serveStatic({ root, path: 'index.html' }));
	} else {
		app.get('/', (c) => c.text('前端未构建：请先 pnpm --dir web build，或设置 CANDY_PUBLIC 指向构建目录。'));
	}

	return app;
}
