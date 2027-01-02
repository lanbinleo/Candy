import { addDays, weekStart } from './stats.ts';

export function clockAt(now: Date, timeZone: string) {
	const parts = new Intl.DateTimeFormat('en-CA', {
		timeZone,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23'
	}).formatToParts(now);
	const values = Object.fromEntries(parts.map((p) => [p.type, p.value]));
	return { today: [values.year, values.month, values.day].join('-'), time: values.hour + ':' + values.minute };
}

const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const digits = '零一二三四五六七八九';
function number(s: string) {
	if (/^\d+$/.test(s)) return Number(s);
	if (s === '两') return 2;
	if (!/^(?:零?[一二三四五六七八九]|[一二三四五六七八九]?十[一二三四五六七八九]?|零)$/.test(s)) return NaN;
	const [a, b] = s.replace(/^零(?=.)/, '').split('十');
	return b === undefined ? digits.indexOf(a!) : (a ? digits.indexOf(a) : 1) * 10 + (b ? digits.indexOf(b) : 0);
}
const pad = (n: number) => String(n).padStart(2, '0');

function calendarDay(token: string, today: string, past: boolean) {
	if (['今天', '明天', '后天'].includes(token)) return addDays(today, ['今天', '明天', '后天'].indexOf(token));
	const md = /^(?:(\d{4})[-年])?(\d{1,2})[-月](\d{1,2})日?$/.exec(token);
	if (md) {
		let date = (md[1] || today.slice(0, 4)) + '-' + pad(+md[2]!) + '-' + pad(+md[3]!);
		if (!md[1] && date < today) date = String(+today.slice(0, 4) + 1) + date.slice(4);
		if (Number.isNaN(Date.parse(date)) || addDays(date, 0) !== date) return null;
		return date;
	}
	const index = /^[a-z]/i.test(token)
		? weekdays.indexOf(token.slice(0, 3).toLowerCase())
		: '一二三四五六日'.indexOf(token.replace('天', '日').slice(-1));
	const day = addDays(weekStart(today), index);
	if (token.startsWith('本')) return day;
	return token.startsWith('下') || day < today || (day === today && past) ? addDays(day, 7) : day;
}

export function capture(
	raw: string,
	clock: { today: string; time: string },
	selected: string | null = null,
	ignored: string[] = [],
	smart = true,
	defaultReminder:string|null = '09:00'
) {
	const tags: { key: string; label: string; start: number; end: number }[] = [];
	const seen: string[] = [];
	function take(m: RegExpExecArray, label: string, kind: string) {
		const key = kind + ':' + m[0] + ':' + raw.slice(0, m.index).split(m[0]).length;
		seen.push(key);
		if (ignored.includes(key) || tags.some((t) => t.key.startsWith(kind + ':'))) return false;
		tags.push({ key, label, start: m.index, end: m.index + m[0].length });
		return true;
	}
	const priority = /^\s*t([1-4])(?=\s)/i.exec(raw);
	const tier = priority && take(priority, 'T' + priority[1], 'tier') ? Number(priority[1]) : null;
	let due_date = selected,
		due_time: string | null = null;
	const { today, time } = clock;
	if (smart) {
		const offset = /(?<![\d.])(\d{1,4}|[一二两三四五六七八九十]{1,3})\s*(分钟|小时)后/.exec(raw);
		const date =
			/今天|明天|后天|[本下]?(?:周|星期)[一二三四五六日天]|\b(?:mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b|(?<!\d)(?:(?:\d{4}年)?\d{1,2}月\d{1,2}日|\d{4}-\d{2}-\d{2}(?!\d))/i.exec(
				raw
			);
		if (offset && !date && number(offset[1]!) > 0) {
			const mins =
				Number(time.slice(0, 2)) * 60 +
				Number(time.slice(-2)) +
				number(offset[1]!) * (offset[2] === '小时' ? 60 : 1);
			const d = addDays(today, Math.floor(mins / 1440));
			const t = pad(Math.floor(mins / 60) % 24) + ':' + pad(mins % 60);
			if (take(offset, d + ' ' + t, 'offset')) {
				due_date = d;
				due_time = t;
			}
		} else {
			let t: string | null = null;
			// 先遮住日期，避免“周二十点”中的“二”被重复消费。
			const rest = date
				? raw.slice(0, date.index) + ' '.repeat(date[0].length) + raw.slice(date.index + date[0].length)
				: raw;
			const hours =
				/(?<![\da-z:：.-])(早上|上午|中午|下午|晚上|凌晨)?(?:([01]?\d|2[0-3])[:：]([0-5]\d)(?![\da-z:：.])|([01]\d|2[0-3])([0-5]\d)(?![\da-z:：年点.-])|([01]?\d|2[0-3]|[零一二两三四五六七八九十]{1,3})点(半|[0-5]?\d分?|[零一二三四五六七八九十]{1,3}分)?(?!\d))/gi;
			for (const hour of rest.matchAll(hours)) {
				let h = number(hour[2] || hour[4] || hour[6]!);
				const min = hour[7] === '半' ? 30 : number((hour[3] || hour[5] || hour[7] || '0').replace('分', ''));
				if (['下午', '晚上'].includes(hour[1]!) && h < 12) h += 12;
				if (hour[1] === '中午' && h < 6) h += 12;
				if (hour[1] === '凌晨' && h === 12) h = 0;
				const label = pad(h) + ':' + pad(min);
				if (h >= 0 && h < 24 && min >= 0 && min < 60 && take(hour, label, 'time')) {
					t = label;
				}
			}
			const accepted = !!t;
			const past = !!(accepted && t && t < time);
			const d = date && calendarDay(date[0], today, past);
			if (date && d && take(date, d, 'date')) due_date = d;
			if (accepted) {
				due_time = t;
				if (!due_date) {
					due_date = addDays(today, past ? 1 : 0);
					const tag = tags.find((tag) => tag.key.startsWith('time:'))!;
					tag.label = (past ? '明天 ' : '今天 ') + t;
				}
			}
		}
	}
	// An explicit reminder must never become a deadline with an earlier notification.
	let remind_at:string|null=null;
	let warning='';
	const marker=smart && /提醒我/.exec(raw);
	if (smart && /每(?:个)?(?:天|周|日|星期|月|年)|定期提醒/.test(raw) && /提醒/.test(raw)) {
		warning='暂时只支持单次提醒，请写一个具体日期。';
	} else if (marker) {
		if (!defaultReminder) warning='请先在设置里开启待办提醒。';
		else if (!due_date || (!tags.some(t=>/^(date|offset|time):/.test(t.key)) && !selected))
			warning='请写明提醒日期或时间。';
		else if (/(?:截止|最晚|之前|[，,。].*(?:周|明天|今天|后天|星期))/.test(raw))
			warning='请分别填写截止和提醒时间，也可以让助理帮忙。';
		else if (take(marker, '提醒 ' + (due_time ?? defaultReminder), 'reminder')) {
			remind_at=due_date+'T'+(due_time??defaultReminder);
			due_date=null;
			due_time=null;
		} else warning='取消提醒后，请删去“提醒我”再保存。';
	}
	let title = raw;
	for (const tag of [...tags].sort((a, b) => b.start - a.start)) {
		const left = title.slice(0, tag.start),
			right = title.slice(tag.end);
		title = left + (/\s$/.test(left) ? right.trimStart() : right);
	}
	return { title: title.trim(), tier, due_date, due_time, remind_at, warning, tags: tags.sort((a, b) => a.start - b.start), seen };
}
