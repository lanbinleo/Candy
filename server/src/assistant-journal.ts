import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { badRequest } from './lib/errors.ts';
import { day, entryFields, parse, type Entry } from './time/model.ts';
import { listCategories } from './time/categories.ts';
import { one, tags } from './time/entries.ts';
import { getTask } from './tasks.ts';

const text=z.string().trim().min(1).max(120);
const filters=z.strictObject({
	query:text.optional(), match:z.enum(['exact','contains','similar']).optional(),
	from:day.optional(), to:day.optional(), category:text.optional(), person:text.optional(), location:text.optional(),
	task_id:text.optional(), reviewed:z.boolean().optional(), limit:z.number().int().min(1).max(50).optional(),
	offset:z.number().int().nonnegative().optional()
});
const lookup=z.strictObject({id:text});
function tool(name:string, description:string, schema:z.ZodObject) {
	const {$schema,...parameters}=z.toJSONSchema(schema);
	return {type:'function',function:{name,description,parameters}};
}
export const journalTools=[
	tool('search_journal','跨日期查询日迹。query 可省略，exact 同名、contains 标题或备注包含、similar 近似标题。日期范围含首尾。人物、地点、分类支持 ID 或完整名称。按匹配度和日期倒序返回总数、时长、分页结果。',filters),
	tool('get_time_entry','按搜索结果 ID 读取一条完整日迹、关联任务和标签。',lookup)
];

const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,'');

function directory(db:DatabaseSync) {
	const labels=tags(db);
	const categories=listCategories(db);
	const name=(id:string)=>labels.find(t=>t.id===id)?.name ?? id;
	function resolve(kind:'person'|'place'|'category',value:string) {
		const options=kind==='category'?categories:labels.filter(t=>t.kind===kind);
		const byId=options.find(t=>t.id===value);
		if (byId) return byId.id;
		const matches=options.filter(t=>t.name===value.trim());
		if (matches.length===1) return matches[0].id;
		if (kind==='person' && value==='自己') {
			const self=labels.find(t=>t.self);
			if (self) return self.id;
		}
		throw badRequest(`找不到${({person:'人物',place:'地点',category:'分类'})[kind]}「${value}」，请查询现有标签和分类后重试。`);
	}
	function display(fields:Record<string,any>) {
		const result={...fields};
		if (fields.category_id) result.category_id=categories.find(c=>c.id===fields.category_id)?.name ?? fields.category_id;
		if (fields.people) result.people=fields.people.map(name);
		if (fields.location) result.location=name(fields.location);
		if (fields.task_id) result.task_id=getTask(db,fields.task_id)?.title ?? fields.task_id;
		return result;
	}
	return {display,resolve};
}

export function journalLabels(db:DatabaseSync, fields:Record<string,any>) {
	return directory(db).display(fields);
}

export function resolveJournalFields(db:DatabaseSync, input:Record<string,any>) {
	const fields={...input};
	const {resolve}=directory(db);
	if (fields.category_id) fields.category_id=resolve('category',fields.category_id);
	if (fields.location) fields.location=resolve('place',fields.location);
	if (fields.people) fields.people=fields.people.map((id:string)=>resolve('person',id));
	if (fields.task_id) {
		const task=getTask(db,fields.task_id);
		if (!task || task.deleted_at) throw badRequest('关联任务不存在，请重新查询。');
	}
	return fields;
}

export function journalInput(db:DatabaseSync, fields:Record<string,any>, current?:Entry) {
	const base=current?entryFields.strip().parse(current):{};
	return parse(entryFields,{...base,...resolveJournalFields(db,fields)});
}

export function entryDetails(db:DatabaseSync, raw:unknown) {
	const entry=one(db,parse(lookup,raw).id);
	const {category_id,people,location,task_id}=entry;
	return {...entry,labels:journalLabels(db,{category_id,people,location,task_id})};
}

// 同名优先，其次是包含和近似标题。用相邻字对重合度兼顾中文短标题。
function score(title:string,note:string,query:string,mode:string) {
	if (!query) return 1;
	const t=normalize(title);
	if (t===query) return 4;
	if (mode==='exact') return 0;
	if (t.includes(query)) return 3;
	if (normalize(note).includes(query)) return 2;
	if (mode!=='similar' || query.length<2 || t.length<2) return 0;
	if (t.length===query.length && t.length>=3) {
		let changes=0;
		for (let i=0; i<t.length && changes<2; i++) if (t[i]!==query[i]) changes++;
		if (changes===1) return 1.5;
	}
	const grams=(v:string)=>new Set(Array.from({length:v.length-1},(_,i)=>v.slice(i,i+2)));
	const a=grams(t), b=grams(query);
	const similarity=2*[...a].filter(g=>b.has(g)).length/(a.size+b.size);
	return similarity>=0.4 ? similarity : 0;
}

export function searchJournal(db:DatabaseSync,raw:unknown) {
	const args=parse(filters,raw);
	const {resolve,display}=directory(db);
	const from=args.from??'0001-01-01', to=args.to??'9999-12-31';
	if (from>to) throw badRequest('开始日期不能晚于结束日期');
	const query=normalize(args.query??'');
	if (args.query && !query) throw badRequest('请提供有效关键词');
	const person=args.person && resolve('person',args.person);
	const location=args.location && resolve('place',args.location);
	const category=args.category && resolve('category',args.category);
	const matches:{id:string;score:number}[]=[];
	let minutes=0;
	const rows=db.prepare('SELECT id,data,duration_min,task_id FROM time_entry WHERE date BETWEEN ? AND ? ORDER BY date DESC,start_min DESC,id').iterate(from,to);
	for (const row of rows) {
		if (args.task_id && args.task_id!==row.task_id) continue;
		const e=JSON.parse(String(row.data)) as Entry;
		if ((person && !e.people.includes(person)) || (location && e.location!==location) ||
			(category && e.category_id!==category) || (args.reviewed!==undefined && !!e.reviewed_at!==args.reviewed)) continue;
		const rank=score(e.title,e.note,query,args.match??'contains');
		if (!rank) continue;
		matches.push({id:String(row.id),score:rank});
		minutes+=Number(row.duration_min);
	}
	const offset=args.offset??0, end=offset+(args.limit??20);
	const items=matches.sort((a,b)=>b.score-a.score).slice(offset,end).map(({id})=>{
		const {date,start_min,duration_min,title,category_id,people,location,task_id,note,happiness}=one(db,id);
		return {id,date,start_min,duration_min,title,happiness,note:note.slice(0,180),labels:display({category_id,people,location,task_id})};
	});
	return {total:matches.length,total_minutes:minutes,next_offset:end<matches.length?end:null,items};
}
