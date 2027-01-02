// 推送服务只收到不透明的事件 ID。通知正文和点击目标始终由当前会话重新查询。
import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { generateVAPIDKeys, sendNotification, type PushSubscription, type VapidKeys } from 'web-push';
import { z } from 'zod';
import { COOKIE } from './auth.ts';
import { TZ_APP } from './config.ts';
import { ApiError, badRequest, notFound, unauthorized } from './lib/errors.ts';
import { policy } from './policy.ts';

type Account = { id: string; db: DatabaseSync };
type Device = { id: string; endpoint: string; keys: string; since: string };
type Event = { kind: 'morning' | 'reminder' | 'advance' | 'test'; task: string; at: string };
type Item = {
	id: string; title: string; tier: number | null; parent_id: string | null;
	due_date: string | null; due_time: string | null; planned_date: string | null; remind_at: string | null;
};

const initialized = new WeakSet<DatabaseSync>();
function init(root: DatabaseSync) {
	if (initialized.has(root)) return;
	root.exec(`
		CREATE TABLE IF NOT EXISTS push_keys (id INTEGER PRIMARY KEY CHECK(id=1), publicKey TEXT, privateKey TEXT);
		CREATE TABLE IF NOT EXISTS push_device (
			id TEXT PRIMARY KEY, uid TEXT NOT NULL, session TEXT UNIQUE NOT NULL REFERENCES session(id_hash) ON DELETE CASCADE,
			endpoint TEXT UNIQUE NOT NULL, keys TEXT NOT NULL, since TEXT NOT NULL
		);
		CREATE INDEX IF NOT EXISTS push_uid ON push_device(uid);
		CREATE TABLE IF NOT EXISTS push_event (
			id TEXT PRIMARY KEY, device TEXT NOT NULL REFERENCES push_device(id) ON DELETE CASCADE,
			kind TEXT NOT NULL, task TEXT NOT NULL, at TEXT NOT NULL, retry INTEGER NOT NULL, attempts INTEGER NOT NULL,
			UNIQUE(device,kind,task,at)
		);
	`);
	if (!root.prepare("SELECT 1 FROM pragma_table_info('push_event') WHERE name='receipt'").get())
		root.exec("ALTER TABLE push_event ADD COLUMN receipt TEXT");
	initialized.add(root);
}

function vapid(root: DatabaseSync): VapidKeys {
	const current = root.prepare('SELECT publicKey, privateKey FROM push_keys').get();
	if (current) return { publicKey: String(current.publicKey), privateKey: String(current.privateKey) };
	const keys = generateVAPIDKeys();
	root.prepare('INSERT INTO push_keys VALUES(1,?,?)').run(keys.publicKey, keys.privateKey);
	return keys;
}

export function revokePush(root: DatabaseSync, uid: string, sessionHash?: string) {
	init(root);
	if (sessionHash) root.prepare('DELETE FROM push_device WHERE uid=? AND session=?').run(uid, sessionHash);
	else root.prepare('DELETE FROM push_device WHERE uid=?').run(uid);
}

// 只允许浏览器推送服务，避免把用户提交的 URL 当作任意 HTTP 请求地址。
function isService(endpoint: string) {
	try {
		const u = new URL(endpoint);
		if (u.protocol !== 'https:' || u.port || u.username || u.password || u.hash || u.pathname === '/') return false;
		return ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'push.apple.com', 'notify.windows.com']
			.some(h => h === u.hostname || (h !== 'fcm.googleapis.com' && u.hostname.endsWith('.' + h)));
	} catch { return false; }
}

const subscription = z.object({
	endpoint: z.string().max(4096).refine(isService),
	keys: z.object({ auth: z.string().regex(/^[\w-]{22}$/), p256dh: z.string().regex(/^B[\w-]{86}$/) })
});

function session(c: Context) {
	const token = getCookie(c, COOKIE);
	if (!token || c.req.header('authorization')) throw unauthorized();
	return createHash('sha256').update(token).digest('hex');
}

const clock = new Intl.DateTimeFormat('sv-SE', {
	timeZone: TZ_APP, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
});
const minute = (now: Date) => clock.format(now).replace(' ', 'T');
// 对业务时区的日历分钟做加减，避免宿主机本地时区参与计算。
const shift = (time: string, by: number) => new Date(Date.parse(time + ':00Z') + by * 60000).toISOString().slice(0, 16);

function active(db: DatabaseSync) {
	// 与清单一致，父项已完成/取消时整棵树不再触发通知。
	return db.prepare(`WITH RECURSIVE visible(id) AS (
		SELECT id FROM task WHERE parent_id IS NULL AND deleted_at IS NULL AND status NOT IN ('done','cancelled')
		UNION ALL SELECT t.id FROM task t JOIN visible v ON t.parent_id=v.id
		WHERE t.deleted_at IS NULL AND t.status NOT IN ('done','cancelled')
	) SELECT id,title,parent_id,tier,due_date,due_time,planned_date,remind_at FROM task JOIN visible USING(id)`).all() as Item[];
}

function reminder(item: Item, advance: boolean): Event | undefined {
	if (item.remind_at) return { kind: 'reminder', task: item.id, at: item.remind_at };
	if (advance && item.due_date && item.due_time) {
		return { kind: 'advance', task: item.id, at: shift(item.due_date + 'T' + item.due_time, -30) };
	}
}

function content(db: DatabaseSync, event: Event) {
	const prefs = policy(db);
	if (!prefs.features.includes('reminders')) return;
	if (event.kind === 'test') return { title: 'Candy · 测试通知', body: '这台设备可以接收提醒了。' };
	const items = active(db);
	if (event.kind === 'morning') {
		const day = event.at.slice(0, 10);
		if (!prefs.morning || prefs.morningTime !== event.at.slice(11) || minute(new Date()).slice(0, 10) !== day) return;
		const today = items.filter(t => (!t.parent_id && t.tier === 1) || (t.due_date && t.due_date <= day)
			|| t.planned_date === day || t.remind_at?.startsWith(day));
		return {
			title: 'Candy · 今天有 ' + today.length + ' 件事',
			body: today.slice(0, 3).map(t => t.title.slice(0, 32)).join('、') || '今天没有需要处理的事项。'
		};
	}
	const task = items.find(t => t.id === event.task);
	if (!task) return;
	const current = reminder(task, prefs.advance);
	if (current?.kind !== event.kind || current.at !== event.at) return;
	return {
		title: event.kind === 'advance' ? 'Candy · ' + task.due_time + ' 截止' : 'Candy · 待办提醒',
		body: task.title.slice(0, 160), task: task.id
	};
}

type Send = (subscription: PushSubscription, id: string, keys: VapidKeys) => Promise<unknown>;
const deliver: Send = (device, id, keys) => sendNotification(device, JSON.stringify({ id }), {
	vapidDetails: { subject: process.env.CANDY_VAPID_SUBJECT || 'https://github.com/lanbinleo/Candy', ...keys },
	topic: id.replaceAll('-', ''), timeout: 10000, TTL: 3600, urgency: 'high'
});

// 同一设备、同一事件先领取再投递。进程崩溃后租约到期可重试，沿用相同通知 tag。
async function sendEvent(root: DatabaseSync, device: Device, event: Event, send: Send) {
	const now = Date.now();
	// 收到晨报后再调整偏好，新的时刻从明天开始生效。
	if (event.kind === 'morning' && root.prepare(`SELECT 1 FROM push_event WHERE device=?
		AND kind='morning' AND substr(at,1,10)=? AND at<>? AND retry=0`)
		.get(device.id, event.at.slice(0, 10), event.at)) return false;
	const claim = root.prepare(`INSERT INTO push_event(id,device,kind,task,at,retry,attempts)
		SELECT ?,?,?,?,?,?,1 WHERE EXISTS (SELECT 1 FROM push_device WHERE id=?)
		ON CONFLICT(device,kind,task,at) DO UPDATE SET retry=excluded.retry, attempts=attempts+1
		WHERE retry>0 AND retry<=? AND attempts<6 RETURNING id, attempts`)
		.get(randomUUID(), device.id, event.kind, event.task, event.at, now + 90000, device.id, now);
	if (!claim) return false;
	const id = String(claim.id);
	try {
		await send({ endpoint: device.endpoint, keys: JSON.parse(device.keys) }, id, vapid(root));
	} catch (error) {
		let retry = 0;
		const code = (error as {statusCode?:number})?.statusCode;
		if (code === 404 || code === 410) root.prepare('DELETE FROM push_device WHERE id=?').run(device.id);
		else if (!code || code === 429 || code === 408 || code >= 500) retry = now + 15000 * 2 ** Number(claim.attempts);
		root.prepare('UPDATE push_event SET retry=? WHERE id=?').run(retry, id);
		return false;
	}
	root.prepare('UPDATE push_event SET retry=0 WHERE id=?').run(id);
	return true;
}

export function pushRoutes(root: DatabaseSync, db: DatabaseSync, uid: string, sender: Send = deliver) {
	init(root);
	const r = new Hono();
	const device = (c: Context) => root.prepare('SELECT * FROM push_device WHERE uid=? AND session=?').get(uid, session(c)) as Device | undefined;
	r.use('*', async (c, next) => {
		session(c);
		if (!policy(db).features.includes('reminders')) throw new ApiError(403, 'DISABLED', '请先开启提醒功能');
		await next();
	});
	r.get('/device', c => c.json({ publicKey: vapid(root).publicKey, endpoint: device(c)?.endpoint ?? null }));
	r.post('/device', async c => {
		const parsed = subscription.safeParse(await c.req.json().catch(() => null));
		if (!parsed.success) throw badRequest('设备订阅无效或推送服务暂不支持');
		const { endpoint, keys } = parsed.data;
		if (device(c)?.endpoint !== endpoint) {
			root.prepare('INSERT OR REPLACE INTO push_device VALUES(?,?,?,?,?,?)')
				.run(randomUUID(), uid, session(c), endpoint, JSON.stringify(keys), minute(new Date()));
		} else root.prepare('UPDATE push_device SET keys=? WHERE uid=? AND session=?').run(JSON.stringify(keys), uid, session(c));
		return c.body(null, 204);
	});
	r.delete('/device', c => {
		revokePush(root, uid, session(c));
		return c.body(null, 204);
	});
	r.post('/test', async c => {
		const d = device(c);
		if (!d) throw badRequest('请先开启本机通知');
		const at = minute(new Date());
		if (root.prepare("SELECT 1 FROM push_event WHERE device=? AND kind='test' AND at=?").get(d.id, at)) {
			throw new ApiError(429, 'LIMIT', '请在下一分钟再测试');
		}
		if (!await sendEvent(root, d, {kind:'test', at, task:''}, sender)) {
			throw new ApiError(502, 'DELIVERY_FAILED', '发送失败，请检查推送服务或重新开启通知');
		}
		const event=root.prepare("SELECT id FROM push_event WHERE device=? AND kind='test' AND at=?").get(d.id,at);
		if (!event) throw notFound('本机订阅已变化');
		return c.json({id:String(event.id)});
	});
	function receipt(c: Context) {
		const row=root.prepare(`SELECT e.id,e.receipt FROM push_event e JOIN push_device d ON d.id=e.device
			WHERE e.id=? AND d.uid=? AND d.session=?`).get(c.req.param('id')!,uid,session(c));
		if (!row) throw notFound('提醒');
		return row;
	}
	r.get('/events/:id/receipt',c=>c.json({status:receipt(c).receipt}));
	r.post('/events/:id/receipt',async c=>{
		const result=z.object({status:z.enum(['shown','fallback','failed'])}).safeParse(await c.req.json().catch(()=>null));
		if (!result.success) throw badRequest('通知回执无效');
		const row=receipt(c);
		root.prepare('UPDATE push_event SET receipt=? WHERE id=?').run(result.data.status,row.id);
		return c.body(null,204);
	});
	r.get('/events/:id', c => {
		const event = root.prepare(`SELECT kind,task,at FROM push_event e JOIN push_device d ON e.device=d.id
			WHERE e.id=? AND d.uid=? AND d.session=?`).get(c.req.param('id'), uid, session(c)) as Event | undefined;
		const data = event && content(db, event);
		if (!data) throw notFound('提醒');
		return c.json(data);
	});
	return r;
}

export async function dispatchPush(root: DatabaseSync, users: () => Account[], send: Send = deliver) {
	init(root);
	const now = new Date();
	const current = minute(now);
	const earliest = shift(current, -60); // 短时停机或网络故障后补发，避免触发很久以前的提醒。
	root.prepare('DELETE FROM push_event WHERE at<?').run(shift(current, -7 * 1440));
	root.prepare('DELETE FROM push_device WHERE session IN (SELECT id_hash FROM session WHERE expires_at<=?)').run(now.toISOString());
	if (!root.prepare('SELECT 1 FROM push_device LIMIT 1').get()) return;
	for (const {id, db} of users()) {
		const devices = root.prepare('SELECT * FROM push_device WHERE uid=?').all(id) as Device[];
		if (!devices.length) continue;
		const prefs = policy(db);
		if (!prefs.features.includes('reminders')) continue;
		const pending: Event[] = [];
		if (prefs.morning) {
			pending.push({ kind:'morning', task:'', at: current.slice(0, 10) + 'T' + prefs.morningTime });
		}
		for (const item of active(db)) {
			const event = reminder(item, prefs.advance);
			if (event) pending.push(event);
		}
		for (const event of pending) {
			if (event.at > current || event.at < earliest) continue;
			await Promise.all(devices.filter(d => d.since <= event.at).map(d => sendEvent(root, d, event, send)));
		}
	}
}

export function startPush(root: DatabaseSync, users: () => Account[]) {
	let running = false;
	const tick = async () => {
		if (running) return;
		running = true;
		try { await dispatchPush(root, users); }
		catch { console.warn('[push] 提醒调度失败，将自动重试'); }
		finally { running = false; }
	};
	void tick();
	const timer = setInterval(tick, 15000);
	timer.unref();
	return () => clearInterval(timer);
}
