import { req } from '#lib/api.ts';
import { invalidateJournal } from './storage.ts';

export type Bucket = 'necessary' | 'discretionary' | 'sleep' | 'stolen';
export type Meaning = 'high' | 'neutral' | 'negative';
export interface Category {
	id: string; name: string; color: string; weights: number[]; bucket: Bucket; titles: string[];
	/** 内置分类：不能删除、不能改三原色；system = 「略过」，不在编辑器和快录里出现 */
	builtin: boolean; system: boolean; archived: boolean;
}
export type CategoryInput = Pick<Category, 'name' | 'color' | 'bucket' | 'titles'> & { weights?: number[]; archived?: boolean };
export const BUCKETS: Record<Bucket, string> = { discretionary: '可支配', necessary: '必要事务', sleep: '睡眠', stolen: '被偷走' };
export interface Prefs { unit_min: number; sleep_start: number; sleep_end: number }
export interface Tag { id: string; kind: 'person' | 'place'; name: string; description: string; archived?: boolean; self?: boolean }
export type TagUsage = Record<string, number>;
export interface Config { today: string; time_zone?: string; settings: Prefs; categories: Category[]; tags: Tag[]; tag_usage?: TagUsage }
export const TAG_LABELS = { person: '人物', place: '地点' } as const;
const byName = new Intl.Collator('zh-CN', { numeric: true });
export const compareTagNames = (a: Tag, b: Tag) => byName.compare(a.name, b.name);
export const matchesTag = (tag: Tag, query: string) => [tag.name, tag.description].some(text => text.toLowerCase().includes(query));
export interface Entry {
	id: string; date: string; start_min: number; duration_min: number; category_id: string; title: string;
	bucket: Bucket | null; task_id: string | null; happiness: number | null; custom_weights: number[] | null;
	meaning: Meaning | null; elements: string[]; people: string[]; location: string | null; note: string; reviewed_at: string | null;
	created_at: string; updated_at: string;
	source_ref?: string | null;
}
export type NewEntry = Pick<Entry, 'date' | 'start_min' | 'duration_min' | 'title' | 'category_id'> & Partial<Pick<Entry, 'bucket' | 'task_id' | 'happiness'>>;
type Point = Pick<Entry,'id'|'title'|'date'|'meaning'|'duration_min'> & { happiness:number };
export interface DailyHappiness { date: string; entries: number; rated: number; total: number; logged_min:number; rated_min:number; score_min:number }
export type ScoreBlock = Pick<Entry,'id'|'title'|'date'|'start_min'|'duration_min'|'category_id'|'happiness'> & {stolen:boolean};
export interface RatedTime { count:number; rated_min:number; score_min:number }
export interface ReviewSuggestion { label:string; people:string[]; location:string }
export interface Summary {
	blocks?:ScoreBlock[]; histogram?:number[]; categories?:{id:string;minutes:number;rated_min:number;score_min:number}[];
	company?:{alone:RatedTime;together:RatedTime}|null;
	/** 旧版离线小结缺少逐日评分。 */
	daily?: DailyHappiness[];
	buckets: Record<Bucket,number>; spectrum: number[]; total_min: number; days:number; target_days:number;
	highest:Point|null; lowest:Point|null; high:Point[]; low:Point[]; points:Point[]; tags:(Tag & RatedTime & { average:number })[];
}
function changedDates<T>(value: T, dates: string[], tagUsage = false): T {
	if (dates.length) invalidateJournal({type:'dates',dates:[...new Set(dates)],tagUsage});
	return value;
}
const hasTags = (e: Entry) => e.people.length > 0 || e.location !== null;
function changedEntries(entries: Entry[]) {
	return changedDates(entries,entries.map((e) => e.date),entries.some(hasTags));
}
function changedConfig<T>(value: T): T {
	invalidateJournal({ type: 'config' });
	return value;
}

// 分类的默认时间用途、三原色会改变统计口径：连同已缓存的小结一起作废
function changedStats<T>(value: T): T {
	invalidateJournal({ type: 'config', summaries: true });
	return value;
}

export const time = {
	config: () => req<Config>('GET','/time/config'),
	entries: (date:string) => req<Entry[]>('GET','/time/entries?date='+date),
	stats: (from:string,to:string) => req<Summary>('GET','/time/stats?from='+from+'&to='+to),
	reviewSuggestions: (id:string) => req<ReviewSuggestion[]>('GET','/time/entries/'+id+'/review-suggestions'),
	suggestions: (id:string) => req<string[]>('GET','/time/suggestions?category_id='+encodeURIComponent(id)),
	patch: (e:Entry, data:Partial<Entry>) => req<Entry>('PATCH','/time/entries/'+e.id,data,e.updated_at)
		.then((updated) => changedDates(updated,[e.date,updated.date],updated.location !== e.location ||
			updated.people.length !== e.people.length || updated.people.some(id => !e.people.includes(id)))),
	split: (e:Entry, at:number) => req<Entry[]>('POST','/time/entries/'+e.id+'/split',{split_at_min:at},e.updated_at).then(changedEntries),
	remove: (e:Entry) => req<void>('DELETE','/time/entries/'+e.id,undefined,e.updated_at).then(() => changedDates(undefined,[e.date],hasTags(e))),
	sleep: (date:string) => req<Entry[]>('POST','/time/sleep/apply?date='+date).then(changedEntries),
	prefs: (p:Prefs) => req<Prefs>('PUT','/time/settings',p).then(changedConfig),
	tag: (kind:Tag['kind'], name:string) => req<Tag>('POST','/time/tags',{ kind,name,description:'' }).then(changedConfig),
	createTag: (kind: Tag['kind'], name: string, description: string, self?:boolean) =>
		req<Tag>('POST','/time/tags',{ kind,name,description,self,create_only:true }).then(changedStats),
	addCategory: (c:CategoryInput) => req<Category>('POST','/time/categories',c).then(changedStats),
	saveCategory: (id:string,c:CategoryInput) => req<Category>('PUT','/time/categories/'+id,c).then(changedStats),
	removeCategory: (id:string) => req<{category:Category|null}>('DELETE','/time/categories/'+id).then(changedStats),
	editTag: (tag:Tag,name:string,description:string,archived:boolean,self?:boolean) => req<void>('PATCH','/time/tags/'+tag.id,{name,description,archived,self})
		.then(() => invalidateJournal({type:'config',summaries:true}))
};
export const clock = (m:number) => [Math.floor(m/60),m%60].map((v) => String(v).padStart(2,'0')).join(':');
export function minute(value:string) {
	if (!/^\d\d:\d\d$/.test(value)) return NaN;
	const [h,m] = value.split(':').map(Number);
	return h*60+m;
}
export const duration = (m:number) => {
	const h = Math.floor(m/60), rest = Math.round(m%60);
	return h ? h+' 小时'+(rest ? ' '+rest+' 分' : '') : rest+' 分钟';
};
export const shiftDay = (date:string,n:number) => new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
/** 略过：占住时间线但不进统计（服务端 model.ts 同名分类） */
export const SKIPPED = 'skipped';
export const skipped = (e?: Entry) => e?.category_id === SKIPPED;
export interface Slot { start:number; end:number; entry?:Entry }
export function timeline(entries:Entry[]): Slot[] {
	const slots:Slot[] = [];
	let cursor = 0;
	for (const entry of entries) {
		if (cursor < entry.start_min) slots.push({start:cursor,end:entry.start_min});
		cursor = entry.start_min+entry.duration_min;
		slots.push({start:entry.start_min,end:cursor,entry});
	}
	if (cursor < 1440) slots.push({start:cursor,end:1440});
	return slots;
}
export function nextGap(slots:Slot[]) {
	const gaps = slots.filter((s) => !s.entry);
	const latest = slots.filter((s) => s.entry && s.entry.bucket !== 'sleep')
		.sort((a,b) => b.entry!.created_at.localeCompare(a.entry!.created_at))[0];
	return (latest && gaps.find((s) => s.start >= latest.end)) ?? gaps[0];
}
// Interpolate through the six pigment presets so blue + yellow lands on sage.
export function entryColor(entry:Entry,categories:Category[]) {
	const base = categories.find((c) => c.id === entry.category_id);
	if (!base) return '#9CA3AF';
	if (!entry.custom_weights) return base.color;
	const sorted = entry.custom_weights.map((value,index) => ({value,index})).sort((a,b) => b.value-a.value);
	const [a,b,c] = sorted;
	const mixed = categories.find((cat) => cat.weights[a.index] === .5 && cat.weights[b.index] === .5)!;
	const colors = [categories[a.index].color, mixed.color, '#AAA29B'];
	const factors = [a.value-b.value, 2*(b.value-c.value), 3*c.value];
	const channels = [1,3,5].map((offset) => Math.round(colors.reduce((sum,color,i) => sum+parseInt(color.slice(offset,offset+2),16)*factors[i],0)));
	return 'rgb('+channels.join(',')+')';
}
