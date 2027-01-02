import assert from 'node:assert/strict';
import test from 'node:test';
import { capture, clockAt } from '../src/lib/capture.ts';

const now = { today: '2026-12-30', time: '18:00' }; // 周三

test('业务时区跨年时按当地日期和分钟取时', () => {
	const instant = new Date('2026-12-31T16:00:59Z');
	assert.deepEqual(clockAt(instant, 'Asia/Shanghai'), { today: '2027-01-01', time: '00:00' });
	assert.deepEqual(clockAt(instant, 'UTC'), { today: '2026-12-31', time: '16:00' });
});

for (const [when, day, time] of [
	['1800', '2026-12-30', '18:00'],
	['17:59', '2026-12-31', '17:59'],
	['今天 17:59', '2026-12-30', '17:59'],
	['明天上午九点半', '2026-12-31', '09:30'],
	['后天', '2027-01-01', null],
	['本周一', '2026-12-28', null],
	['下周日', '2027-01-10', null],
	['fRiDaY', '2027-01-01', null],
	['WEd 17:59', '2027-01-06', '17:59'],
	['1月2日1800', '2027-01-02', '18:00'],
	['下午三点零五分', '2026-12-31', '15:05'],
	['今天下午8:30', '2026-12-30', '20:30'],
	['十五分钟后', '2026-12-30', '18:15'],
	['两小时后', '2026-12-30', '20:00'],
	['30小时后', '2027-01-01', '00:00']
] as const) {
	test(`解析「${when}」并从标题中完整移除`, () => {
		const { title, due_date, due_time } = capture(`${when} 交付`, now);
		assert.deepEqual([title, due_date, due_time], ['交付', day, time]);
	});
}

test('日历速记沿用所选日，显式日期优先，纯日期不补时刻', () => {
	const selected = '2027-02-01';
	const plain = capture('交付', now, selected);
	assert.deepEqual([plain.due_date, plain.due_time], [selected, null]);
	const timed = capture('交付 0800', now, selected);
	assert.deepEqual([timed.due_date, timed.due_time], [selected, '08:00']);
	const dated = capture('明天交付', now, selected);
	assert.deepEqual([dated.title, dated.due_date, dated.due_time], ['交付', '2026-12-31', null]);
});

test('相邻的星期和钟点各自占用独立片段，取消日期保留完整星期', () => {
	const raw = '下周二十点开会';
	const first = capture(raw, now);
	assert.deepEqual(
		first.tags.map((t) => raw.slice(t.start, t.end)),
		['下周二', '十点']
	);
	assert.deepEqual([first.title, first.due_date, first.due_time], ['开会', '2027-01-05', '10:00']);
	const next = capture(raw, now, null, [first.tags[0]!.key]);
	assert.deepEqual([next.title, next.due_date, next.due_time], ['下周二开会', '2026-12-31', '10:00']);
});

test('取消型号识别后编辑其它文字仍保留型号，修改数字后重新识别', () => {
	const first = capture('光轮 2000', now);
	assert.equal(first.due_time, '20:00');
	const ignored = [first.tags[0]!.key];
	const edited = capture('T3 买光轮 2000 明天', now, null, ignored);
	assert.deepEqual(
		[edited.title, edited.tier, edited.due_date, edited.due_time],
		['买光轮 2000', 3, '2026-12-31', null]
	);
	const changed = capture('T3 买光轮 2015 明天', now, null, ignored);
	assert.deepEqual([changed.title, changed.due_time], ['买光轮', '20:15']);
});

for (const [token, expected] of [
	['1800', '18:00'],
	['2000', '20:00']
] as const) {
	test(`取消光轮 2000 的时刻标签后，仍可另加 ${token}`, () => {
		const first = capture('买光轮 2000', now);
		const raw = `买光轮 2000 ${token}`;
		const next = capture(raw, now, null, [first.tags[0]!.key]);
		assert.deepEqual([next.title, next.due_time], ['买光轮 2000', expected]);
		assert.equal(next.tags[0]!.start, raw.lastIndexOf(token));
	});
}

for (const token of [
	'两三小时后',
	'RTX 4090',
	'A1800',
	'1800MHz',
	'v1.1800.2',
	'12:3',
	'24:00',
	'23:60',
	'18:00:05',
	'18:00.5',
	'1800点',
	'3.5点',
	'三点六十分',
	'2026年2月29日',
	'4月31日'
]) {
	test(`型号、残缺或非法日期时刻「${token}」保留原文`, () => {
		const raw = `核对 ${token}`;
		const result = capture(raw, now);
		assert.deepEqual([result.title, result.due_date, result.due_time, result.tags], [raw, null, null, []]);
	});
}

test('不能只取小数点后的数字作为相对小时数', () => {
	const result = capture('3.5小时后 出发', now);
	if (result.due_time === null) {
		assert.equal(result.title, '3.5小时后 出发');
	} else {
		assert.deepEqual([result.title, result.due_date, result.due_time], ['出发', now.today, '21:30']);
	}
});

test('临时在被否决的型号前加入另一时刻，删除后仍尊重原否决', () => {
	const raw = '光轮 2000';
	const key = capture(raw, now).tags[0]!.key;
	const next = capture('1800 ' + raw, now, null, [key]);
	assert.equal(next.due_time, '18:00');
	assert.ok(next.seen.includes(key));
	assert.equal(capture(raw, now, null, [key]).title, raw);
});

test('明确提醒覆盖日历默认截止日，采用用户的缺省时刻',()=>{
	const exact=capture('明天下午三点提醒我取眼镜',now,'2027-01-02');
	assert.deepEqual([exact.title,exact.due_date,exact.due_time,exact.remind_at],['取眼镜',null,null,'2026-12-31T15:00']);
	assert.equal(capture('明天提醒我取眼镜',now,null,[],true,'08:10').remind_at,'2026-12-31T08:10');
	assert.equal(capture('15分钟后提醒我出发',now).remind_at,'2026-12-30T18:15');
	assert.match(capture('每周二提醒我取眼镜',now).warning,/单次/);
	assert.match(capture('周五交电费，周三提醒我',now).warning,/分别/);
});
