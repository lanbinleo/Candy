import type { DatabaseSync } from 'node:sqlite';
import { tx } from './db.ts';
import { policy } from './policy.ts';
import { ApiError } from './lib/errors.ts';
import { DEEPSEEK_API_KEY } from './config.ts';

export const keyFor = (db:DatabaseSync) => policy(db).key || DEEPSEEK_API_KEY;
export const modelFor = (db:DatabaseSync) => policy(db).model || 'deepseek-flash';
export const enabled = (db:DatabaseSync,feature:string) => policy(db).features.includes(feature);
export const forbidden = () => new ApiError(403,'MODULE_DISABLED','功能权限已变化，请重新打开助理。');

// 将任务、日迹、计划的访问范围和模型配置固定于一轮请求内。重新检查时也覆盖异步模型等待期。
export function guard(db:DatabaseSync) {
	const signature = () => {
		const p = policy(db);
		if (!p.features.includes('ai')) throw forbidden();
		const scope = db.prepare("SELECT value FROM meta WHERE key='assistant_scope'").get()?.value;
		return JSON.stringify([scope,p.simple,p.key,p.model,p.features]);
	};
	const initial = signature();
	return () => {
		if (signature()!==initial) throw forbidden();
	};
}

export function canUse(features:string[],name:string,args?:Record<string,unknown>) {
	if (!features.includes('ai')) return false;
	switch (name) {
		case 'get_free_time':
			if (args) return args.source==='journal' ? features.includes('time') : args.source==='plans' && features.includes('plans');
			return features.includes('time') || features.includes('plans');
		case 'get_task_stats': return features.includes('stats');
		case 'create_plan': case 'update_plan': case 'get_plans': return features.includes('plans');
		case 'create_task': case 'update_task': return !args || !('remind_at' in args) || features.includes('reminders');
		case 'get_task': case 'list_tasks': case 'delete_task':
		case 'update_memory': case 'search_web': case 'fetch_webpage': return true;
		case 'search_journal': case 'get_time_entry': case 'get_review_suggestions':
		case 'get_day_journal': case 'get_time_context': case 'get_time_summary':
		case 'create_time_entry': case 'update_time_entry': case 'delete_time_entry':
		case 'create_tag': case 'update_tag': case 'create_category': case 'update_category': case 'update_time_settings':
			return features.includes('time');
		default: return false;
	}
}

// 旧上下文可能嵌有日迹、计划、统计或提醒内容。依工具权限隔离历史、审批、摘要与记忆。
// 范围 3 对应升级前的完整能力。消息无需复制，单例记忆及摘要只在切换时交换。
export const scopeSQL = "(SELECT value FROM meta WHERE key='assistant_scope')";
export const inScope = 'scope='+scopeSQL;
export function initScopes(db:DatabaseSync) {
	tx(db,()=>{
		for (const table of ['assistant_message','assistant_approval']) {
			if (!db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name='scope'").get(table)) {
				db.exec('ALTER TABLE '+table+' ADD COLUMN scope INTEGER NOT NULL DEFAULT 3');
			}
		}
		db.exec(`INSERT OR IGNORE INTO meta(key,value) VALUES('assistant_scope',3);
			CREATE TABLE IF NOT EXISTS assistant_context (
				scope INTEGER PRIMARY KEY, memory TEXT, version INTEGER, updated_at TEXT,
				summary TEXT, summary_updated_at TEXT, last_activity_at TEXT, last_memory_review_activity_at TEXT,
				last_compacted_activity_at TEXT, compact_due INTEGER
			)`);
	});
}

export function activateScope(db:DatabaseSync) {
	const {features}=policy(db);
	// 保留低位的原有意义。新增位表示关闭，确保完整模式仍可读取升级前范围 3 的数据。
	const next = (features.includes('time') ? 1 : 0) | (features.includes('plans') ? 2 : 0)
		| (features.includes('reminders') ? 0 : 4) | (features.includes('stats') ? 0 : 8);
	if (db.prepare("SELECT value FROM meta WHERE key='assistant_scope'").get()?.value===next) return;
	tx(db,()=>{
		db.exec(`INSERT OR REPLACE INTO assistant_context
			SELECT ${scopeSQL},m.content,m.version,m.updated_at,s.summary,s.summary_updated_at,s.last_activity_at,
				s.last_memory_review_activity_at,s.last_compacted_activity_at,s.compact_due
			FROM assistant_memory m CROSS JOIN assistant_settings s WHERE m.id=1 AND s.id=1`);
		db.prepare("UPDATE meta SET value=? WHERE key='assistant_scope'").run(next);
		db.prepare(`INSERT OR IGNORE INTO assistant_context(scope,memory,version,updated_at,summary,compact_due)
			VALUES (?,'',0,?,'',0)`).run(next,new Date().toISOString());
		db.exec(`UPDATE assistant_memory SET (content,version,updated_at)=
			(SELECT memory,version,updated_at FROM assistant_context WHERE ${inScope});
			UPDATE assistant_settings SET (summary,summary_updated_at,last_activity_at,last_memory_review_activity_at,last_compacted_activity_at,compact_due)=
			(SELECT summary,summary_updated_at,last_activity_at,last_memory_review_activity_at,last_compacted_activity_at,compact_due
			 FROM assistant_context WHERE ${inScope});
			DELETE FROM assistant_context WHERE ${inScope}`);
	});
}
