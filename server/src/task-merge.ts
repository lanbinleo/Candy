import { policy } from './policy.ts';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { tx } from './db.ts';
import { badRequest, conflict } from './lib/errors.ts';
import { applyChange, getTask, nextPos, type Change, type TaskRow } from './tasks.ts';

const changed = () => conflict('CHANGED', '任务或关联信息已改变，请刷新后重试');
const tables = ['time_entry', 'assistant_plan'] as const;
function accessible(db:DatabaseSync, table:typeof tables[number]) {
	return policy(db).features.includes(table === 'time_entry' ? 'time' : 'plans');
}
type Links = { table: (typeof tables)[number]; id: string }[];

// 只有服务端能同时看到日迹、计划和折叠的子树。先预览，确认后重新核对版本。
export function taskMerge(db: DatabaseSync) {
	const undos = new Map<string, () => void>();
	function moveLinks(links: Links, from: string, to: string) {
		for (const { table, id } of links) {
			if (!accessible(db, table)) throw changed();
			const change =
				table === 'time_entry'
					? db
							.prepare(
								"UPDATE time_entry SET task_id=?, data=json_set(data,'$.updated_at',max(?,strftime('%Y-%m-%dT%H:%M:%fZ',json_extract(data,'$.updated_at'),'+0.001 seconds'))) WHERE id=? AND task_id=?"
							)
							.run(to, new Date().toISOString(), id, from)
					: db.prepare('UPDATE assistant_plan SET task_id=? WHERE id=? AND task_id=?').run(to, id, from);
			if (!change.changes) throw changed();
		}
	}
	function update(row: TaskRow, fields: Change['fields']) {
		const updated_at = new Date(Math.max(Date.now(), Date.parse(row.updated_at) + 1)).toISOString();
		const patch = Object.fromEntries(Object.entries(fields).filter(([k, v]) => row[k as keyof TaskRow] !== v));
		applyChange(db, { id: row.id, fields: patch, updated_at });
		return getTask(db, row.id)!;
	}
	return (body: Record<string, unknown>) =>
		tx(db, () => {
			if (typeof body.undo === 'string') {
				const restore = undos.get(body.undo);
				if (!restore) throw conflict('EXPIRED', '撤销已过期');
				restore();
				undos.delete(body.undo);
				return { restored: true };
			}
			if (typeof body.target !== 'string' || typeof body.source !== 'string') throw badRequest('缺少任务');
			const a = getTask(db, body.target),
				b = getTask(db, body.source);
			if (
				!a ||
				!b ||
				a.deleted_at ||
				b.deleted_at ||
				a.id === b.id ||
				a.parent_id !== b.parent_id ||
				a.tier !== b.tier ||
				a.rev !== body.targetRev ||
				b.rev !== body.sourceRev ||
				a.status !== b.status ||
				!['todo', 'doing', 'delayed'].includes(a.status)
			)
				throw changed();
			if ((a.remind_at || b.remind_at) && !policy(db).features.includes('reminders'))
				throw badRequest('请先启用提醒再合并带提醒的任务');
			const previous = db
				.prepare(
					`SELECT id FROM task WHERE parent_id IS ? AND tier IS ? AND deleted_at IS NULL
			AND (parent_id IS NOT NULL OR (status NOT IN ('done','cancelled') AND (status='delayed')=?))
			AND (pos<? OR (pos=? AND id<?)) ORDER BY pos DESC,id DESC LIMIT 1`
				)
				.get(b.parent_id, b.tier, Number(b.status === 'delayed'), b.pos, b.pos, b.id);
			if (previous?.id !== a.id) throw changed();
			const kids = db
				.prepare('SELECT * FROM task WHERE parent_id=? AND deleted_at IS NULL ORDER BY pos,id')
				.all(b.id) as unknown as TaskRow[];
			// Preserve links to source tasks without reading or exposing disabled modules' content.
			for (const table of tables) {
				if (!accessible(db,table) && db.prepare('SELECT 1 FROM '+table+' WHERE task_id=? LIMIT 1').get(b.id))
					throw badRequest('存在暂时无法迁移的关联记录，请先启用相关功能或保留两项');
			}
			const links: Links = tables.filter(table => accessible(db,table)).flatMap((table) =>
				db
					.prepare(`SELECT id FROM ${table} WHERE task_id=? ORDER BY id`)
					.all(b.id)
					.map((r) => ({ table, id: String(r.id) }))
			);
			const title = a.title + b.title;
			const note = [a.note, b.note].filter(Boolean).join('\n\n') || null;
			if (title.length > 500 || (note?.length ?? 0) > 5000) throw badRequest('合并后标题或备注超长，请先精简');
			if (
				b.source_ref ||
				(a.remind_at && b.remind_at && a.remind_at !== b.remind_at) ||
				(a.planned_date && b.planned_date && a.planned_date !== b.planned_date) ||
				(a.flag && b.flag && a.flag !== b.flag) ||
				(a.due_date && b.due_date && (a.due_date !== b.due_date || a.due_time !== b.due_time))
			) {
				throw badRequest('外部来源、截止时间或标记冲突，请先处理，原任务已保留');
			}
			const details = [
				b.remind_at && '提醒 ' + b.remind_at, b.planned_date && '安排 ' + b.planned_date,
				b.tier && 'T' + b.tier,
				b.flag === 'star' ? '星标' : b.flag && '重要',
				b.due_date && [b.due_date, b.due_time].filter(Boolean).join(' '),
				b.note && '追加备注',
				kids.length && `迁移 ${kids.length} 个子任务`,
				...tables.map((table) => {
					const count = links.filter((l) => l.table === table).length;
					return count && `迁移 ${count} 条${table === 'time_entry' ? '日迹' : '计划'}`;
				}),
				b.source && b.source !== 'manual' && '原来源保留在历史记录中',
				b.status !== 'todo' && '保留当前状态'
			].filter(Boolean);
			const version = JSON.stringify([kids.map((k) => k.rev), links]);
			if (body.confirm !== undefined && body.confirm !== version) throw changed();
			if (details.length && body.confirm !== version) return { preview: details.join(' · '), version };
			const originals = [a, b, ...kids];
			const pos = nextPos(db, a.id);
			const result = [
				update(a, {
					title,
					note,
					flag: a.flag ?? b.flag,
					due_date: a.due_date ?? b.due_date,
					due_time: a.due_time ?? b.due_time,
					remind_at: a.remind_at ?? b.remind_at, planned_date: a.planned_date ?? b.planned_date
				}),
				update(b, { deleted_at: new Date().toISOString() }),
				...kids.map((k, i) => update(k, { parent_id: a.id, pos: pos + i }))
			];
			db.prepare('INSERT INTO merged_task(source,target) VALUES (?,?)').run(b.id, a.id);
			moveLinks(links, b.id, a.id);
			const undo = randomUUID();
			undos.set(undo, () => {
				result.forEach((r, i) => {
					if (getTask(db, r.id)?.rev !== r.rev) throw changed();
					const { title, note, flag, due_date, due_time, planned_date, remind_at, deleted_at, parent_id, pos } = originals[i];
					update(r, { title, note, flag, due_date, due_time, planned_date, remind_at, deleted_at, parent_id, pos });
				});
				db.prepare('DELETE FROM merged_task WHERE source=?').run(b.id);
				moveLinks(links, a.id, b.id);
			});
			setTimeout(() => undos.delete(undo), 60_000).unref();
			const dates = links
				.filter((l) => l.table === 'time_entry')
				.map((l) => String(db.prepare('SELECT date FROM time_entry WHERE id=?').get(l.id)!.date));
			return { undo, dates };
		});
}
