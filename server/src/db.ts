// 数据库：建表与同步游标（见 docs/01-prd.md）
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { migrateTime } from './time/model.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS task (
  id TEXT PRIMARY KEY,
  parent_id TEXT,
  pos REAL NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done','cancelled','delayed')),
  tier INTEGER CHECK (tier IS NULL OR tier BETWEEN 1 AND 4),
  flag TEXT CHECK (flag IS NULL OR flag IN ('important','star')),
  note TEXT,
  source TEXT,
  source_ref TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  due_date TEXT,
  due_time TEXT,
  deleted_at TEXT,
  fa TEXT NOT NULL DEFAULT '{}',
  rev INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS merged_task (
  source TEXT PRIMARY KEY REFERENCES task(id) ON DELETE CASCADE,
  target TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_task_rev ON task(rev);
CREATE INDEX IF NOT EXISTS idx_task_parent ON task(parent_id);
CREATE INDEX IF NOT EXISTS idx_task_completed ON task(completed_at);
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS session (
  id_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT
);
CREATE TABLE IF NOT EXISTS assistant_message (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('user','assistant','system','tool')),
  content TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'message',
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assistant_message_created ON assistant_message(created_at,id);
CREATE TABLE IF NOT EXISTS assistant_memory (
  id INTEGER PRIMARY KEY CHECK (id=1),
  content TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS assistant_approval (
  id TEXT PRIMARY KEY,
  actions TEXT NOT NULL CHECK(json_valid(actions)),
  status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')),
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE TABLE IF NOT EXISTS assistant_plan (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  start_min INTEGER NOT NULL CHECK(start_min BETWEEN 0 AND 1439),
  duration_min INTEGER NOT NULL CHECK(duration_min BETWEEN 1 AND 1440),
  title TEXT NOT NULL,
  task_id TEXT,
  status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','done','cancelled')),
  created_at TEXT NOT NULL,
  CHECK(start_min + duration_min <= 1440)
);
CREATE INDEX IF NOT EXISTS idx_assistant_plan_date ON assistant_plan(date,start_min);
CREATE TABLE IF NOT EXISTS assistant_settings (
  id INTEGER PRIMARY KEY CHECK(id=1),
  show_tool_details INTEGER NOT NULL DEFAULT 0,
  auto_execute INTEGER NOT NULL DEFAULT 0,
  web_enabled INTEGER NOT NULL DEFAULT 1,
  proactive_daily INTEGER NOT NULL DEFAULT 0,
  proactive_review INTEGER NOT NULL DEFAULT 0,
  proactive_weekly INTEGER NOT NULL DEFAULT 0,
  proactive_daily_key TEXT,
  proactive_review_key TEXT,
  proactive_weekly_key TEXT,
  summary TEXT NOT NULL DEFAULT '',
  summary_updated_at TEXT,
  last_activity_at TEXT,
  last_memory_review_activity_at TEXT,
  last_compacted_activity_at TEXT,
  compact_due INTEGER NOT NULL DEFAULT 0
);
`;

export function openDb(path: string): DatabaseSync {
	if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
	const db = new DatabaseSync(path);
	try {
		db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
		// Snapshot the original single-account file before the first migration, including its WAL.
		if (path !== ':memory:' && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='task'").get()
			&& !db.prepare("SELECT 1 FROM pragma_table_info('session') WHERE name='account_id'").get()) {
			db.prepare('VACUUM INTO ?').run(path + '.pre-accounts-' + Date.now());
		}
		tx(db, () => {
			db.exec(SCHEMA);
			for (const column of ['planned_date','remind_at']) {
				if (!db.prepare("SELECT 1 FROM pragma_table_info('task') WHERE name=?").get(column))
					db.exec('ALTER TABLE task ADD COLUMN ' + column + ' TEXT');
			}
			if (!db.prepare("SELECT 1 FROM pragma_table_info('session') WHERE name='account_id'").get())
				db.exec("ALTER TABLE session ADD COLUMN account_id TEXT NOT NULL DEFAULT 'owner'");
			if (!db.prepare("SELECT 1 FROM pragma_table_info('assistant_settings') WHERE name='auto_execute'").get()) {
				db.exec('ALTER TABLE assistant_settings ADD COLUMN auto_execute INTEGER NOT NULL DEFAULT 0');
			}
			if (!db.prepare("SELECT 1 FROM pragma_table_info('task') WHERE name='due_date'").get()) {
				db.exec('ALTER TABLE task ADD COLUMN due_date TEXT');
			}
			if (!db.prepare("SELECT 1 FROM pragma_table_info('task') WHERE name='due_time'").get()) {
				db.exec('ALTER TABLE task ADD COLUMN due_time TEXT');
			}
			db.exec('CREATE INDEX IF NOT EXISTS idx_task_due_date ON task(due_date)');
			db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('rev', 0)").run();
			db.prepare("INSERT OR IGNORE INTO assistant_memory (id,content,version,updated_at) VALUES (1,'',0,?)").run(new Date().toISOString());
			db.prepare('INSERT OR IGNORE INTO assistant_settings (id) VALUES (1)').run();
			migrateTime(db);
		});
	} catch (error) {
		db.close();
		throw error;
	}
	return db;
}

/** 单调递增的同步游标：每次写任务时取一个新值，客户端用 since=<rev> 拉增量 */
export function nextRev(db: DatabaseSync): number {
	db.prepare("UPDATE meta SET value = value + 1 WHERE key = 'rev'").run();
	return (db.prepare("SELECT value FROM meta WHERE key = 'rev'").get() as { value: number }).value;
}

export function currentRev(db: DatabaseSync): number {
	return (db.prepare("SELECT value FROM meta WHERE key = 'rev'").get() as { value: number }).value;
}

export function tx<T>(db: DatabaseSync, fn: () => T): T {
	db.exec('BEGIN');
	try {
		const r = fn();
		db.exec('COMMIT');
		return r;
	} catch (e) {
		db.exec('ROLLBACK');
		throw e;
	}
}
