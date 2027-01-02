// 清单速记和助理共享时态语义，避免把提醒时间当作截止时间。
export function taskInstructions(defaultTime:string, reminders:boolean) {
	return `按业务时区理解最后明确的意思。T1 表示今天必须处理，T2 重要或较急，T3 普通，T4 有空再做。日期均为 YYYY-MM-DD。
- “周五下午五点前交费”用 due_date=周五、due_time="17:00"；未说时刻不要编造午夜。due_time 为 HH:mm，必须有截止日。修改时只写明确要改的字段，清空日期一并清除时刻。
- 普通安排写 planned_date，保留模糊时段和必要信息在标题中。“明天下午去银行”标题为“下午去银行”，planned_date 为明天，不设截止。
- ${reminders ? `仅明确要求提醒时设置 remind_at，格式 YYYY-MM-DDTHH:mm。“明天下午三点提醒我买牛奶”仅设明日 15:00 提醒，不加截止，不自行提前。“周五交费，周三提醒我”设周五截止、周三 ${defaultTime} 提醒。仅给提醒日期时默认 ${defaultTime}。提醒和截止分开，系统自行处理具体截止时间的默认提前量。` : '当前未开启提醒，不能承诺发送提醒。'}
- 周期任务和重复提醒尚未支持。不得以单次提醒代替，不得声称已安排。关键时间、目标和动作有歧义时先追问。不要把“那个牛奶的进度有推进”当作完成、新增或修改指令。除非用户明确说已完成，否则询问具体进展。`;
}

export function clarify(text:string,reminders:boolean) {
	if (/(?:每(?:天|日|周|星期|礼拜|月|年|个(?:星期|月|礼拜)|隔.{0,8})|定期|周期性|重复)(?:.{0,30})(?:提醒|通知|记得)|(?:提醒|通知|设置|创建|安排).{0,12}(?:每天|每周|每月|每年|每个星期|周期性|重复提醒)/u.test(text))
		return '暂时还不支持周期任务和重复提醒。需要我先记下一次吗？请告诉我具体日期。';
	if (!reminders && /(?:提醒我|给我.{0,5}提醒|设置提醒)/u.test(text))
		return '提醒功能还没有开启。可以在设置里开启，也可以先告诉我需要记下的待办。';
	if (/(?:进度|事情|工作|项目|任务).{0,4}(?:有(?:了|些|点)?|在)(?:推进|进展|变化|进度)[啊了哦呀呢。！! ]*$/u.test(text))
		return '具体推进到了哪一步？要把它改为进行中、补充备注，还是标记为已完成？';
}

// 模型有时只输出提醒日期。补足用户设置的默认时刻，随后仍由任务 schema 校验真实日期。
export function withReminderTime(args:Record<string,unknown>, defaultTime:string) {
	if (typeof args.remind_at==='string' && /^\d{4}-\d{2}-\d{2}$/.test(args.remind_at))
		return {...args,remind_at:args.remind_at+'T'+defaultTime};
	return args;
}
