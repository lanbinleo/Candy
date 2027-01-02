import type { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { z } from 'zod';
import { openDb, tx } from './db.ts';
import { DEEPSEEK_API_KEY } from './config.ts';
import { ApiError, badRequest, conflict, notFound, unauthorized } from './lib/errors.ts';
import { today } from './lib/time.ts';
import { features, modules, bindPolicy, preferences, preset } from './policy.ts';
import { assertNotLocked, authMiddleware, clientIp, COOKIE, createSession, destroySession, hashPassword,
	noteFail, noteSuccess, sessionCookie, verifyPassword, type AuthEnv } from './auth.ts';
import { revokePush } from './push.ts';

const digest = (value:string) => createHash('sha256').update(value).digest('hex');
const denied = () => new ApiError(403,'FORBIDDEN','没有启用此功能或无权操作');
const invalid = () => badRequest('邀请已使用、已撤销或已过期，请联系管理员');
const username = z.string().trim().min(1).max(40).regex(/^[\p{L}\p{N}_.-]+$/u);
const password = z.string().min(8).max(200);
const invite = z.object({simple:z.boolean(),allowed:modules.default([...features])}).strict();
const accountUpdate = z.object({disabled:z.boolean(), allowed:modules, password, revoke:z.boolean(),
	quota:z.number().int().min(0).max(1000000).nullable()}).partial().strict();
type Member = {id:string; username:string; hash:string|null; allowed:string; prefs:string; disabled:number; quota:number|null};
async function body<T extends z.ZodType>(c:Context, schema:T):Promise<z.output<T>> {
	const data=schema.safeParse(await c.req.json().catch(()=>null));
	if (!data.success) throw badRequest('请检查输入内容，用户名只支持文字、数字、点、下划线和短横线，新密码至少 8 位');
	return data.data;
}

export function accounts(root:DatabaseSync) {
	root.exec(`
		CREATE TABLE IF NOT EXISTS account (
			id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE, hash TEXT,
			allowed TEXT NOT NULL, prefs TEXT NOT NULL, disabled INTEGER NOT NULL DEFAULT 0, quota INTEGER
		);
		CREATE TABLE IF NOT EXISTS other_mode (
			uid TEXT PRIMARY KEY REFERENCES account(id) ON DELETE CASCADE, prefs TEXT NOT NULL
		);
		CREATE TABLE IF NOT EXISTS invitation (
			id TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, expires TEXT NOT NULL, options TEXT NOT NULL
		);
		CREATE TABLE IF NOT EXISTS ai_usage (
			uid TEXT, date TEXT, calls INTEGER NOT NULL, PRIMARY KEY(uid,date)
		);
		CREATE TABLE IF NOT EXISTS provider (id INTEGER PRIMARY KEY CHECK(id=1), key TEXT NOT NULL,model TEXT NOT NULL);
		INSERT OR IGNORE INTO provider VALUES(1,'','');
	`);
	root.prepare("INSERT OR IGNORE INTO account(id,username,allowed,prefs) VALUES('owner','admin',?,?)")
		.run(JSON.stringify(features),JSON.stringify({...preset(false),onboarded:true}));
	const filename = String(root.prepare('PRAGMA database_list').get()!.file);
	const dbs = new Map<string,DatabaseSync>();
	const byId = (id:string) => root.prepare('SELECT * FROM account WHERE id=?').get(id) as Member|undefined;
	const provider = () => root.prepare('SELECT key,model FROM provider').get() as {key:string;model:string};
	function profile(row:Member) {
		const prefs = preferences.parse(JSON.parse(row.prefs));
		const allowed = modules.parse(JSON.parse(row.allowed));
		const features = prefs.selected.filter(f=>allowed.includes(f));
		const home = features.includes('ai') ? prefs.home : 'list';
		return {id:row.id,username:row.username,admin:row.id==='owner',...prefs,home,features,allowed};
	}
	function database(id:string, creating=false) {
		const existing = dbs.get(id);
		if (existing) return existing;
		const path = filename ? filename+'.users/'+id+'.sqlite' : ':memory:';
		if (id!=='owner' && filename && !creating && !existsSync(path))
			throw new ApiError(503,'MISSING_DATABASE','用户数据库缺失，请联系管理员恢复备份');
		const db = id==='owner' ? root : openDb(path);
		bindPolicy(db,()=>{
			const row=byId(id)!;
			const charge=()=>{
				if (row.disabled) throw denied();
				if (row.quota!==null && usage(id)>=row.quota)
					throw new ApiError(429,'AI_LIMIT','今天的 AI 次数已用完，仍可手动管理清单');
				root.prepare('INSERT INTO ai_usage VALUES(?,?,1) ON CONFLICT(uid,date) DO UPDATE SET calls=calls+1').run(id,today());
			};
			return {...profile(row), charge, ...provider(), ...(row.disabled ? {features:[]} : {})};
		});
		dbs.set(id,db);
		return db;
	}
	database('owner');
	function usage(id:string) {
		return Number(root.prepare('SELECT calls FROM ai_usage WHERE uid=? AND date=?').get(id,today())?.calls ?? 0);
	}
	function checkInvite(token:string) {
		const row = root.prepare('SELECT * FROM invitation WHERE digest=? AND expires>?').get(digest(token),new Date().toISOString());
		if (!row) throw invalid();
		return invite.parse(JSON.parse(String(row.options)));
	}
	function endSession(c:Context) {
		const token=getCookie(c,COOKIE);
		if (token) destroySession(root,token);
	}
	function login(c:Context,id:string) {
		endSession(c);
		const session = createSession(root,c.req.header('user-agent')??null,id);
		const cookie = sessionCookie(session.token);
		setCookie(c,cookie.name,cookie.value,cookie.opts);
		noteSuccess(clientIp(c));
		return c.body(null,204);
	}
	const api=new Hono<AuthEnv>();
	api.post('/auth/login',async c=>{
		const ip=clientIp(c);
		assertNotLocked(ip);
		const input=await body(c,z.object({username:username.default('admin'),password:z.string().min(1).max(200)}));
		const row=root.prepare('SELECT * FROM account WHERE username=?').get(input.username) as Member|undefined;
		if (!row || row.disabled || !await verifyPassword(input.password,row.hash??undefined) || byId(row.id)?.hash!==row.hash || byId(row.id)?.disabled) {
			noteFail(ip);
			throw unauthorized('用户名或密码错误，或账号已停用');
		}
		return login(c,row.id);
	});
	api.post('/auth/register',async c=>{
		const ip=clientIp(c);
		assertNotLocked(ip);
		const input=await body(c,z.object({username,password,token:z.string().max(128)}).strict());
		const options=checkInvite(input.token);
		const hash=await hashPassword(input.password);
		const id=randomUUID();
		tx(root,()=>{
			checkInvite(input.token);
			if (root.prepare('SELECT 1 FROM account WHERE username=?').get(input.username)) throw conflict('NAME_TAKEN','用户名已使用');
			root.prepare('DELETE FROM invitation WHERE digest=?').run(digest(input.token));
			root.prepare('INSERT INTO account(id,username,hash,allowed,prefs) VALUES(?,?,?,?,?)')
				.run(id,input.username,hash,JSON.stringify(options.allowed),JSON.stringify(preset(options.simple)));
			database(id,true);
		});
		return login(c,id);
	});
	api.post('/auth/logout',c=>{ endSession(c);deleteCookie(c,COOKIE,{path:'/'});return c.body(null,204); });
	api.use('*',authMiddleware(root));
	api.use('*',async (c,next)=>{
		const row=byId(c.var.accountId);
		if (!row || row.disabled) throw unauthorized();
		const path=c.req.path.slice('/api'.length);
		const expected=c.req.header('X-Candy-User');
		if (expected && expected!==row.id && path!=='/auth/me') throw unauthorized('登录账号已变更，请刷新页面');
		// Older clients have unscoped offline queues. Only the original owner may sync them.
		if (!expected && row.id!=='owner' && path!=='/auth/me' && !path.startsWith('/push/events/')) throw unauthorized('请升级 Candy 客户端');
		if (c.var.agent && !/^\/(tasks(?:\/|$)|sync$|stats$|export$|import$|time(?:\/|$))/.test(path)) throw denied();
		const {features:f}=profile(row);
		const module=path.split('/')[1];
		if (module==='admin' && row.id!=='owner') throw denied();
		if (module==='time' && !f.includes('time') || module==='assistant' && !f.includes('ai')
			|| module==='stats' && !f.includes('stats') || module==='push' && !f.includes('reminders')) throw denied();
		if (module==='voice' && !f.includes('voice')) {
			if (c.req.method==='GET') return c.json({enabled:false});
			throw denied();
		}
		await next();
	});
	// Preserve one complete preference snapshot for the other mode. Permissions
	// are always recalculated from the current administrator grants.
	function clientProfile(row:Member) {
		const saved=root.prepare('SELECT prefs FROM other_mode WHERE uid=?').get(row.id);
		const otherMode=saved ? preferences.parse(JSON.parse(String(saved.prefs))) : null;
		return {...profile(row),otherMode};
	}
	api.get('/auth/me',c=>c.json(clientProfile(byId(c.var.accountId)!)));
	api.patch('/profile',async c=>{
		const patch=await body(c,preferences.partial());
		const next=tx(root,()=>{
			const row=byId(c.var.accountId)!;
			const current=preferences.parse(JSON.parse(row.prefs));
			const switching=patch.simple!==undefined && patch.simple!==current.simple;
			let base=current;
			if (switching) {
				const saved=clientProfile(row).otherMode;
				base=saved ?? {...current,simple:!current.simple,home:current.simple?'list':'assistant',
					selected:preset(!current.simple).selected.filter(f=>f!=='reminders'||current.selected.includes('reminders'))};
				if (current.onboarded) root.prepare('INSERT OR REPLACE INTO other_mode(uid,prefs) VALUES(?,?)').run(row.id,row.prefs);
			}
			const prefs=preferences.parse({...base,...patch});
			root.prepare('UPDATE account SET prefs=? WHERE id=?').run(JSON.stringify(prefs),row.id);
			const result=clientProfile(byId(row.id)!);
			// Switching modes can pause reminders without losing device subscriptions.
			if (!switching && current.selected.includes('reminders') && !prefs.selected.includes('reminders'))
				revokePush(root,row.id);
			return result;
		});
		return c.json(next);
	});
	api.get('/admin',c=>{
		const members=(root.prepare('SELECT * FROM account ORDER BY rowid').all() as Member[]).map(row=>({
			id:row.id,username:row.username,disabled:!!row.disabled,allowed:JSON.parse(row.allowed),
			quota:row.quota,used:usage(row.id),sessions:root.prepare('SELECT COUNT(*) AS n FROM session WHERE account_id=? AND expires_at>?').get(row.id,new Date().toISOString())!.n
		}));
		const {key,model}=provider();
		return c.json({members,invites:root.prepare('SELECT id,expires FROM invitation WHERE expires>? ORDER BY expires').all(new Date().toISOString()),
			model,configured:!!(key||DEEPSEEK_API_KEY), customKey:!!key, status:'online'});
	});
	api.post('/admin/invites',async c=>{
		const options=await body(c,invite);
		const token=randomBytes(32).toString('base64url');
		const expires=new Date(Date.now()+7*86400000).toISOString();
		const id=randomUUID();
		root.prepare('INSERT INTO invitation VALUES(?,?,?,?)').run(id,digest(token),expires,JSON.stringify(options));
		return c.json({id,token,expires},201);
	});
	api.delete('/admin/invites/:id',c=>{
		root.prepare('DELETE FROM invitation WHERE id=?').run(c.req.param('id'));
		return c.body(null,204);
	});
	api.patch('/admin/users/:id',async c=>{
		const input=await body(c,accountUpdate);
		const id=c.req.param('id');
		if (id==='owner' && (input.disabled || input.password || input.allowed)) throw denied();
		const hash=input.password ? await hashPassword(input.password) : null;
		const row=byId(id);
		if (!row) throw notFound('用户');
		const invalidate = input.disabled || input.revoke || !!hash;
		tx(root,()=>{
			root.prepare('UPDATE account SET disabled=?,hash=?,allowed=?,quota=? WHERE id=?')
				.run(Number(input.disabled??row.disabled),hash??row.hash,input.allowed?JSON.stringify(input.allowed):row.allowed,
					input.quota===undefined?row.quota:input.quota,id);
			if (invalidate) root.prepare('DELETE FROM session WHERE account_id=?').run(id);
		});
		if (invalidate || input.allowed && !input.allowed.includes('reminders')) revokePush(root,id);
		return c.body(null,204);
	});
	api.patch('/admin/provider',async c=>{
		const patch=await body(c,z.object({key:z.string().trim().max(512).optional(),model:z.string().trim().max(100)}).strict());
		root.prepare('UPDATE provider SET key=?,model=? WHERE id=1').run(patch.key??provider().key,patch.model);
		return c.body(null,204);
	});
	return {
		api,database,
		pushUsers:()=> {
			const subscribed = root.prepare('SELECT DISTINCT a.* FROM account a JOIN push_device d ON d.uid=a.id WHERE a.disabled=0').all() as Member[];
			return subscribed.flatMap(row=>{
				try {
					return profile(row).features.includes('reminders') ? [{id:row.id,db:database(row.id)}] : [];
				} catch { console.warn('[push] 无法打开账号数据库，已跳过',row.id); return []; }
			});
		},
		close:()=>{for(const db of dbs.values()) if(db!==root) db.close();}
	};
}
