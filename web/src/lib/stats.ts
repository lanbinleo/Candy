// 本地统计：直接从前端任务表算糖果罐数据，不走网络（离线可用、勾完立刻更新）
import type { Stats, Task } from './api.ts';

/** ISO 时间戳 → 业务时区的 YYYY-MM-DD */
export function dayFormatter(timeZone: string) {
	const fmt = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
	return (iso: string) => fmt.format(new Date(iso));
}
export const dayOf = dayFormatter('Asia/Shanghai');

export const addDays = (day: string, n: number) => {
	const d = new Date(day + 'T00:00:00Z');
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
};

/** 周一为一周起点 */
export const weekStart = (day: string) => addDays(day, -(((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7)));

export function statsFrom(all: Task[], now: Date | string = new Date(), formatDay = dayOf): Stats {
	const rows = all
		.filter((t) => !t.deleted_at && t.status === 'done' && t.completed_at)
		.sort((a, b) => (b.completed_at! > a.completed_at! ? 1 : -1));

	const today = typeof now === 'string' ? now : formatDay(now.toISOString());
	const ws = weekStart(today);
	const top = rows.filter((t) => t.parent_id == null);
	// 导入的历史任务没有真实完成时间（哨兵 1970）：只计累计，不进今日/本周/热力图/连续天数/时间线
	const dated = rows.filter((t) => t.completed_at! >= '2000-01-01');

	const kids = new Map<string, number>();
	for (const t of all) if (t.parent_id && !t.deleted_at) kids.set(t.parent_id, (kids.get(t.parent_id) ?? 0) + 1);

	const heat: Record<string, number> = {};
	for (const t of dated) {
		const d = formatDay(t.completed_at!);
		heat[d] = (heat[d] ?? 0) + 1;
	}

	// 连续天数：今天还没完成就从昨天算起，不打断连续
	let streak = 0;
	let cur = heat[today] ? today : addDays(today, -1);
	while (heat[cur]) {
		streak++;
		cur = addDays(cur, -1);
	}

	const by_tier: Record<string, number> = { '1': 0, '2': 0, '3': 0, '4': 0, other: 0 };
	for (const t of top) by_tier[t.tier ? String(t.tier) : 'other']++;

	return {
		today,
		total: top.length,
		today_done: heat[today] ?? 0,
		week_done: dated.filter((t) => formatDay(t.completed_at!) >= ws).length,
		streak,
		by_tier,
		heat,
		candies: top.slice(0, 300).map((t) => ({ id: t.id, title: t.title, tier: t.tier, subs: kids.get(t.id) ?? 0, completed_at: t.completed_at! })),
		timeline: dated.slice(0, 200).map((t) => ({ id: t.id, title: t.title, tier: t.tier, parent_id: t.parent_id, completed_at: t.completed_at! }))
	};
}
