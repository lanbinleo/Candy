import type { DatabaseSync } from 'node:sqlite';
import { enabled } from './assistant-access.ts';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { badRequest, notFound } from './lib/errors.ts';
import { applyChange, fieldsSchema, getTask, idSchema, nextPos, parseTitle, STATUS, toTask, type TaskRow } from './tasks.ts';

// 工具定义和实际校验共用同一组字段。服务器维护的来源、同步游标和时间戳不开放给模型。
const title = z.string().trim().min(1).max(500);
const editable = fieldsSchema.pick({parent_id:true,pos:true,title:true,tier:true,flag:true,note:true,status:true,due_date:true,due_time:true,planned_date:true,remind_at:true});
const child = z.union([title,z.strictObject({title,subtasks:z.array(title).max(60).optional()})]);
const create = editable.omit({status:true}).extend({title,subtasks:z.array(child).max(60).optional()});
const update = editable.extend({id:idSchema});
const lookup = z.strictObject({id:idSchema});
const list = z.strictObject({
	search:z.string().max(500).optional(), parent_id:idSchema.nullable().optional(),
	status:z.enum(STATUS).optional(), include_done:z.boolean().optional(),
	tier:editable.shape.tier, flag:editable.shape.flag, offset:z.number().int().min(0).optional()
});

function tool(name:string,description:string,schema:z.ZodObject) {
	const { $schema, ...parameters } = z.toJSONSchema(schema);
	return {type:'function',function:{name,description,parameters}};
}

export const taskTools = [
	tool('list_tasks','查询任务，每页最多 300 项。offset 翻页。parent_id 指定直接父项，null 表示顶层。搜索标题或备注。指定状态时也可查已完成或已取消项。',list),
	tool('get_task','按 ID 查看任务、完整父级路径和直接子项，包含已完成项。可逐层查询任意深度。',lookup),
	tool('create_task','新增任务，可选 due_date 截止日、due_time 截止时刻和 planned_date 安排日期。parent_id 可为任意已有任务或子任务的 ID。subtasks 中每项是标题或含 title、subtasks（孙项标题数组）的对象。',create),
	tool('update_task','按 ID 仅修改指定字段。due_date 截止日、due_time 截止时刻和 planned_date 安排日期可设为 null 清除。parent_id 改父项，null 提到顶层。pos 为同级排序值，flag 为 important 或 star。可将备注、标记、优先级设为 null 清除。',update),
	tool('delete_task','软删除指定任务及其整棵子树。',lookup)
];

function active(db: DatabaseSync, id:string) {
	const row=getTask(db,id);
	if (!row || row.deleted_at) throw notFound('任务');
	return row;
}

export function taskPath(db: DatabaseSync, id:string) {
	const path:{id:string;title:string}[]=[];
	const seen=new Set<string>();
	let current:string|null=id;
	while (current) {
		if (seen.has(current)) throw badRequest('任务层级存在循环');
		seen.add(current);
		const row=active(db,current);
		path.push({id:row.id,title:row.title});
		current=row.parent_id;
	}
	return path.reverse();
}

function visibleTask(row:TaskRow,reminders:boolean) {
	const task = toTask(row);
	if (!reminders) return {...task,remind_at:null};
	return task;
}

export function taskRows(db: DatabaseSync, raw:unknown) {
	const args=list.parse(raw);
	const where=['deleted_at IS NULL'];
	const params:(string|number|null)[]=[];
	if (!args.include_done && !args.status) where.push("status NOT IN ('done','cancelled')");
	for (const key of ['status','parent_id','tier','flag'] as const) {
		const value=args[key];
		if (value!==undefined) { where.push(key+' IS ?'); params.push(value); }
	}
	if (args.search) {
		where.push("instr(lower(title || char(10) || coalesce(note,'')),lower(?))>0");
		params.push(args.search);
	}
	const rows=db.prepare(`SELECT * FROM task WHERE ${where.join(' AND ')}
		ORDER BY COALESCE(tier,9),pos,id LIMIT 300 OFFSET ?`).all(...params,args.offset??0);
	const reminders=enabled(db,'reminders');
	return (rows as unknown as TaskRow[]).map(row=>visibleTask(row,reminders));
}

export function taskDetails(db: DatabaseSync, args:unknown) {
	const {id}=lookup.parse(args);
	return {task:visibleTask(active(db,id),enabled(db,'reminders')),path:taskPath(db,id),children:taskRows(db,{parent_id:id,include_done:true})};
}

export function validateTask(db: DatabaseSync, name:string, args:unknown) {
	if (name==='create_task') {
		const data=create.parse(args);
		if (data.due_time && !data.due_date) throw badRequest('指定截止时刻时需要截止日期');
		if (data.parent_id) active(db,data.parent_id);
		const count=(data.subtasks??[]).reduce((n,t)=>n+1+(typeof t==='string'?0:t.subtasks?.length??0),0);
		if (count>60) throw badRequest('一次最多新增 60 个子孙任务，请拆分操作');
		if (!data.parent_id && data.tier===undefined) Object.assign(data,parseTitle(data.title));
		return data;
	}
	const data=name==='update_task'?update.parse(args):lookup.parse(args);
	const row=active(db,data.id);
	if (name==='update_task') {
		if ('due_time' in data && data.due_time && !('due_date' in data ? data.due_date : row.due_date)) throw badRequest('指定截止时刻时需要截止日期');
		if (Object.keys(data).length===1) throw badRequest('请指定要修改的任务字段');
		if ('parent_id' in data && typeof data.parent_id==='string' && taskPath(db,data.parent_id).some(t=>t.id===data.id))
			throw badRequest('不能移到自己或后代任务下');
	}
	return {...data,expected_rev:row.rev};
}

export function createTaskTree(db: DatabaseSync, args:unknown, now:string) {
	const {subtasks=[],parent_id=null,...fields}=create.parse(args);
	if (parent_id) active(db,parent_id);
	const created:{id:string;title:string;parent_id:string|null}[]=[];
	function insert(title:string,parent:string|null,extra:Partial<z.infer<typeof editable>>={}) {
		const id=randomUUID();
		applyChange(db,{id,updated_at:now,fields:{title,parent_id:parent,pos:nextPos(db,parent),status:'todo',created_at:now,source:'ai-assistant',...extra}});
		created.push({id,title,parent_id:parent});
		return id;
	}
	const root=insert(fields.title,parent_id,fields);
	for (const child of subtasks) {
		if (typeof child==='string') insert(child,root);
		else {
			const id=insert(child.title,root);
			for (const grandchild of child.subtasks??[]) insert(grandchild,id);
		}
	}
	return {created:root,items:created};
}

export function updateTask(db: DatabaseSync, args:Record<string,any>) {
	const {expected_rev,...input}=args;
	const {id,...fields}=update.parse(input);
	const row=active(db,id);
	if (fields.parent_id!==undefined && fields.parent_id!==row.parent_id) {
		if (fields.parent_id) active(db,fields.parent_id);
		fields.pos??=nextPos(db,fields.parent_id);
	}
	const updated_at=new Date(Math.max(Date.now(),Date.parse(row.updated_at)+1)).toISOString();
	applyChange(db,{id,updated_at,fields:{
		...fields,...(fields.status!==undefined && fields.status!==row.status ? {completed_at:fields.status==='done'?updated_at:null} : {})
	}});
	return {updated:id,task:visibleTask(active(db,id),enabled(db,'reminders'))};
}
