import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { entries, settings, tags, writeEntry } from './entries.ts';
import { prefsSchema, storedSchema, tagSchema } from './model.ts';
import { categoryBackup, exportCategories, restoreCategories } from './categories.ts';

export const timeBackup = z.strictObject({
	settings: prefsSchema, tags: z.array(tagSchema).refine(tags => tags.filter(t => t.self).length <= 1 && tags.every(t => !t.self || t.kind === 'person'), '只能指定一个人物为自己'), entries: z.array(storedSchema),
	// 旧备份没有这一项：恢复时保留现有分类
	categories: z.array(categoryBackup).max(100).optional()
});
export function exportTime(db: DatabaseSync) {
	return { settings: settings(db), categories: exportCategories(db), tags: tags(db), entries: entries(db,'0000-01-01','9999-12-31') };
}
export function restoreTime(db: DatabaseSync, time: z.infer<typeof timeBackup>) {
	db.exec('DELETE FROM time_entry; DELETE FROM time_tag');
	if (time.categories) restoreCategories(db, time.categories);
	const insert = db.prepare('INSERT INTO time_tag(id,kind,name,description,archived,self) VALUES(?,?,?,?,?,?)');
	for (const t of time.tags) insert.run(t.id,t.kind,t.name,t.description,Number(t.archived),Number(t.self));
	for (const e of time.entries) writeEntry(db,e);
	const { unit_min,sleep_start,sleep_end } = time.settings;
	db.prepare('UPDATE time_settings SET unit_min=?,sleep_start=?,sleep_end=? WHERE id=1').run(unit_min,sleep_start,sleep_end);
}
