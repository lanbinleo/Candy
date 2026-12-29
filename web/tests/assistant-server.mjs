// 测试专用。真实的 Candy 路由、SQLite 和同步链路，只替换外部模型。
process.env.CANDY_DB = ':memory:';
process.env.DEEPSEEK_API_KEY = 'local-test';
process.env.PORT = '0';
process.env.HOST = '127.0.0.1';
process.env.CANDY_INSECURE_COOKIE = '1';
process.env.CANDY_PUBLIC = '../web/build';

globalThis.fetch = async (url, init) => {
	if (url !== 'https://api.deepseek.com/chat/completions') throw Error('unexpected request');
	const { messages } = JSON.parse(init.body);
	const resume = messages.at(-1).role === 'tool';
	if (messages.at(-1).content === '确认一下') {
		return new Response('data: '+JSON.stringify({choices:[{delta:{content:'已确认保存结果。'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
	}
	if (messages.at(-1).content === '先别查了') {
		return new Response('data: '+JSON.stringify({choices:[{delta:{content:'已按新指令停止旧方向工作。'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
	}
	if (messages.at(-1).content==='切页测试\u2028含分隔符') {
		return new Response(new ReadableStream({
			start(stream) {
				const send=content=>stream.enqueue(new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n'));
				send('回复前半段');
				// 测试控制完成时间，保证切页、刷新和追加指令发生在同一步内。
				process.stdin.once('data',()=>{
					send('和后半段。');
					stream.close();
				});
			}
		}));
	}
	if (messages.at(-1).content==='检查进度') {
		return new Response(new ReadableStream({
			async start(stream) {
				const send=delta=>stream.enqueue(new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta}]})+'\n\n'));
				for (const line of ['整理查询条件，逐条核实任务和日迹是否相符。'.repeat(32),'整理查询条件','核对任务层级','查找同名记录','确认日期范围','合并查询结果','核对修改项']) {
					send({reasoning_content:line+'\n'});
					await new Promise(resolve=>setTimeout(resolve,100));
				}
				await new Promise(resolve=>setTimeout(resolve,2000));
				send({content:'[Candy 消息时间：2026/12/18周五 GMT+8 14:15:40] 已经核对。'});
				stream.close();
			}
		}));
	}
	const title = '出行打包清单';
	const call = (index, name, args) => ({
		index, id: 'call-'+index, type: 'function', function: {name, arguments: JSON.stringify(args)}
	});
	const delta = resume
		? {content:'已经把出行打包清单和日迹保存好了。'}
		: {content:'出行前先准备好下面两类物品。\n\n| 类别 | 物品 | 数量 |\n| :--- | --- | ---: |\n| 证件 | 身份证 | 1 |\n| 电子设备 | 充电器 | 1 |',
			tool_calls:[
				call(0,'create_task',{title,subtasks:[{title:'带好身份证',subtasks:['检查有效期']},'收好充电器']}),
				call(1,'create_time_entry',{date:'2026-01-01',start_min:540,duration_min:20,category_id:'maintenance',title:'整理行李'})
			]};
	if (resume) await new Promise(resolve=>setTimeout(resolve,800));
	return new Response('data: '+JSON.stringify({choices:[{delta,finish_reason:resume?'stop':'tool_calls'}]})+'\n\ndata: [DONE]\n\n');
};
await import('../../server/src/index.ts');
