import type { Entry, Tag } from './model.ts';
import { SKIPPED, type Category } from './categories.ts';

const accumulator = () => ({ count: 0, rated_min: 0, score_min: 0 });
function addRated(row: ReturnType<typeof accumulator>, minutes: number, score: number) {
	row.count++;
	row.rated_min += minutes;
	row.score_min += minutes * score;
}

export function summarize(all: Entry[], tags: Tag[], from: string, days: number, categories: Category[]) {
	const byId = new Map(categories.map((c) => [c.id, c]));
	const entries = all.filter((e) => e.category_id !== SKIPPED);
	const spectrum = [0,0,0];
	const buckets = { necessary: 0, discretionary: 0, stolen: 0, sleep: 0 };
	const freeByDay = new Map<string, number>();
	const daily = Array.from({ length: days }, (_, i) => ({
		date: new Date(Date.parse(from) + i * 86400000).toISOString().slice(0, 10),
		entries: 0, rated: 0, total: 0, logged_min: 0, rated_min: 0, score_min: 0
	}));
	const byDate = new Map(daily.map(row => [row.date, row]));
	const scores = new Map<string, ReturnType<typeof accumulator>>();
	const self = tags.find(t => t.self)?.id;
	const company = self ? { alone: accumulator(), together: accumulator() } : null;
	const histogram: number[] = Array(10).fill(0);
	const blocks: (Pick<Entry,'id'|'title'|'date'|'start_min'|'duration_min'|'happiness'|'category_id'> & {stolen:boolean})[] = [];
	const categoryStats = new Map<string,{id:string;minutes:number;rated_min:number;score_min:number}>();
	for (const e of entries) {
		const cat = byId.get(e.category_id);
		if (!cat) continue;
		const group = e.bucket ?? cat.bucket;
		buckets[group] += e.duration_min;
		if (group === 'discretionary') freeByDay.set(e.date, (freeByDay.get(e.date) ?? 0) + e.duration_min);
		if (group !== 'stolen') {
			(e.custom_weights ?? cat.weights).forEach((w,i) => spectrum[i] += w * e.duration_min);
		}
		const row = byDate.get(e.date)!;
		row.entries++;
		if (group === 'sleep' && e.happiness === null) continue;
		const {id,title,date,start_min,duration_min,happiness,category_id} = e;
		blocks.push({id,title,date,start_min,duration_min,happiness,category_id,stolen:group === 'stolen'});
		row.logged_min += duration_min;
		const category = categoryStats.get(category_id) ?? { id:category_id, minutes:0, rated_min:0, score_min:0 };
		categoryStats.set(category_id,category);
		category.minutes += duration_min;
		if (happiness !== null) {
			row.rated++;
			row.total += happiness;
			row.rated_min += duration_min;
			row.score_min += duration_min * happiness;
			category.rated_min += duration_min;
			category.score_min += duration_min * happiness;
			histogram[happiness-1] += duration_min;
			if (company && e.people.length) addRated(e.people.every(id => id === self) ? company.alone : company.together,duration_min,happiness);
			for (const id of [...e.people, ...(e.location ? [e.location] : [])]) {
				if (id === self) continue;
				const score = scores.get(id) ?? accumulator();
				addRated(score,duration_min,happiness);
				scores.set(id,score);
			}
		}
	}
	const rated = entries.filter((e) => e.happiness !== null).sort((a,b) => b.happiness! - a.happiness!);
	const point = (e: Entry) => ({ id: e.id, date: e.date, title: e.title, happiness: e.happiness!, meaning: e.meaning, duration_min:e.duration_min });
	return {
		daily, blocks, histogram, company, categories:[...categoryStats.values()].sort((a,b) => b.minutes-a.minutes), buckets, spectrum, total_min: Object.values(buckets).reduce((a,b) => a+b,0),
		days, target_days: [...freeByDay.values()].filter((n) => n >= 120 && n <= 500).length,
		highest: rated.length ? point(rated[0]) : null, lowest: rated.length ? point(rated[rated.length-1]) : null,
		high: rated.filter((e) => e.happiness! >= 8).slice(0,10).map(point),
		low: rated.filter((e) => e.happiness! <= 5).reverse().slice(0,10).map(point),
		points: rated.filter((e) => e.meaning).map(point),
		tags: tags.filter((t) => scores.has(t.id)).map((t) => {
			const s = scores.get(t.id)!;
			return { ...t, ...s, average: s.score_min/s.rated_min };
		}).sort((a,b) => b.average-a.average || b.count-a.count || a.name.localeCompare(b.name, 'zh-CN'))
	};
}
