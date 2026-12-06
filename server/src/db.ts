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
  deleted_at TEXT,
  fa TEXT NOT NULL DEFAULT '{}',
  rev INTEGER NOT NULL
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
`;

export function openDb(path: string): DatabaseSync {
	if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
	const db = new DatabaseSync(path);
	db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
	db.exec(SCHEMA);
	db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('rev', 0)").run();
	tx(db, () => migrateTime(db));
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
