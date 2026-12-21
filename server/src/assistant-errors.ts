import { z } from 'zod';
import { ApiError } from './lib/errors.ts';

export function toolFailure(tool:string, error:unknown) {
	let code='TOOL_FAILED', message='工具暂时无法完成请求，请稍后重试。';
	let fields:{field:string;issue:string}[]=[];
	if (error instanceof ApiError) {
		code=error.code;
		message=error.message;
	} else if (error instanceof z.ZodError) {
		code='INVALID_ARGUMENTS';
		fields=error.issues.slice(0,8).map(issue=>({field:issue.path.join('.') || '参数',issue:issue.message}));
		message='参数不符合要求，请检查'+fields.map(f=>f.field).join('、');
	} else if (error instanceof SyntaxError) {
		code='INVALID_JSON';
		message='工具参数必须是完整的 JSON 对象。';
	} else if (error instanceof Error && error.message.includes('UNIQUE constraint failed')) {
		code='DUPLICATE';
		message='同名或相同标识的记录已存在，请先查询已有记录。';
	} else if (error instanceof Error && error.name==='TimeoutError') {
		code='TIMEOUT';
		message='查询超时，请缩小范围后重试。';
	}
	const hint = tool.endsWith('_task') || tool==='list_tasks' ? '用 list_tasks 和 get_task 核对 ID、父级和最新值。'
		: /entry|journal|category|tag|time_/.test(tool) ? '用 get_time_context 核对标签和分类，用 search_journal 和 get_day_journal 核对记录及时间冲突。'
		: tool.endsWith('_plan') ? '用 get_plans 核对日期、计划 ID 和可用时段。'
		: '检查参数和可用工具。';
	return {status:'failed',tool,code,message,fields,written:false,hint:hint+'不要原样重试。不能唯一确定时请用户澄清。'};
}
