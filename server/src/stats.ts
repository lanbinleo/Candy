// 糖果罐统计：今日/本周完成数、连续天数、热力图、完成时间线、Tier 累计
import type { DatabaseSync } from 'node:sqlite';
import { TZ_APP } from './config.ts';

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ_APP, year: 'numeric', month: '2-digit', day: '2-digit' });
/** ISO 时间戳 → 业务时区的 YYYY-MM-DD */
export const dayOf = (iso: string) => dayFmt.format(new Date(iso));

function addDays(day: string, n: number): string {
	const d = new Date(day + 'T00:00:00Z');
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
}

/** 周一为一周起点 */
function weekStart(day: string): string {
	const dow = (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7;
	return addDays(day, -dow);
}

interface Done {
	id: string;
	title: string;
	tier: number | null;
	parent_id: string | null;
	completed_at: string;
	subs: number;
}

export function computeStats(db: DatabaseSync, now = new Date()) {
	const rows = db
		.prepare(
			`SELECT t.id, t.title, t.tier, t.parent_id, t.completed_at,
			 (SELECT COUNT(*) FROM task c WHERE c.parent_id = t.id AND c.deleted_at IS NULL) AS subs
			 FROM task t WHERE t.status = 'done' AND t.completed_at IS NOT NULL AND t.deleted_at IS NULL
			 ORDER BY t.completed_at DESC`
		)
		.all() as unknown as Done[];

	const today = dayOf(now.toISOString());
	const ws = weekStart(today);
	const top = rows.filter((r) => r.parent_id == null);
	// 导入的历史任务没有真实完成时间（哨兵 1970）：只计累计，不进今日/本周/热力图/连续天数/时间线
	const dated = rows.filter((r) => r.completed_at >= '2000-01-01');

	// 热力图：所有已完成任务（含子项）按天计数
	const heat: Record<string, number> = {};
	for (const r of dated) {
		const d = dayOf(r.completed_at);
		heat[d] = (heat[d] ?? 0) + 1;
	}

	// 连续天数：从今天往回数（今天还没完成则从昨天算起，不打断连续）
	let streak = 0;
	let cur = heat[today] ? today : addDays(today, -1);
	while (heat[cur]) {
		streak++;
		cur = addDays(cur, -1);
	}

	const byTier: Record<string, number> = { '1': 0, '2': 0, '3': 0, '4': 0, other: 0 };
	for (const r of top) byTier[r.tier ? String(r.tier) : 'other']++;

	return {
		today,
		total: top.length,
		today_done: dated.filter((r) => dayOf(r.completed_at) === today).length,
		week_done: dated.filter((r) => dayOf(r.completed_at) >= ws).length,
		streak,
		by_tier: byTier,
		heat,
		// 糖果罐：顶层完成的任务，颜色按 Tier、大小按子项数
		candies: top.slice(0, 300).map((r) => ({ id: r.id, title: r.title, tier: r.tier, subs: r.subs, completed_at: r.completed_at })),
		// 时间线：最近 200 条，含子项
		timeline: dated.slice(0, 200).map((r) => ({ id: r.id, title: r.title, tier: r.tier, parent_id: r.parent_id, completed_at: r.completed_at }))
	};
}
