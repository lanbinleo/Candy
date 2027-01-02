// 入口：打开数据库、启动 HTTP 服务
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { DB_PATH, HOST, PORT } from './config.ts';
import { openDb } from './db.ts';

import { accounts } from './accounts.ts';
import { startPush } from './push.ts';

const db = openDb(DB_PATH);
const directory = accounts(db);
const app = createApp(db,directory);
const stopPush = startPush(db,directory.pushUsers);

if (!process.env.CANDY_PASSWORD_HASH) {
	console.warn('[warn] CANDY_PASSWORD_HASH 未设置，登录会直接失败。用 `pnpm hash-password` 生成。');
}

serve({ fetch: app.fetch, hostname: HOST, port: PORT }, (info) => {
	console.log(`[candy] listening on http://${info.address}:${info.port}  db=${DB_PATH}`);
});

const shutdown = () => {
	try {
		stopPush();
		directory.close();
		db.close();
	} catch {}
	process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
