// 把 Obsidian 的 TODO LIST.md 转成 Candy 的备份 JSON：
//   node scripts/md-to-backup.ts "TODO LIST.md" [完成时间表.json] > backup.json
// 第二个参数可选：{ "<任务路径>": "<ISO 时间>" }，一般由 git 历史还原而来（见 README）。
// 只读输入文件；之后用设置页「选择备份文件」先预览再导入
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const file = process.argv[2];
if (!file) {
	console.error('用法：node scripts/md-to-backup.ts "TODO LIST.md" [完成时间表.json] > backup.json');
	process.exit(1);
}

/** git 历史还原出的完成时间：key 是「父 > 子」路径，重名任务带 #2 后缀 */
const doneAt: Record<string, string> = process.argv[3] ? JSON.parse(readFileSync(process.argv[3], 'utf8')) : {};

const STATUS: Record<string, string> = { ' ': 'todo', '/': 'doing', x: 'done', X: 'done', '-': 'cancelled', '>': 'delayed' };
const now = new Date().toISOString();

interface Out {
	id: string;
	parent_id: string | null;
	pos: number;
	title: string;
	status: string;
	tier: number | null;
	flag: string | null;
	note: null;
	source: string;
	source_ref: string | null;
	created_at: string;
	updated_at: string;
	completed_at: string | null;
	deleted_at: null;
}

const tasks: Out[] = [];
const stack: { depth: number; id: string; raw: string }[] = [];
const posOf = new Map<string, number>();
const pathCount = new Map<string, number>();
let section: 'todo' | 'delayed' | 'archive' | 'skip' = 'skip';
let archiveTier: number | null = null;

for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
	const h1 = /^# (.+)$/.exec(raw);
	if (h1) {
		const name = h1[1].trim().toLowerCase();
		section = name === '待办' ? 'todo' : name === 'delayed' ? 'delayed' : name === 'archived' ? 'archive' : 'skip';
		stack.length = 0;
		continue;
	}
	const h2 = /^## T([1-4])/.exec(raw);
	if (h2 && section === 'archive') {
		archiveTier = Number(h2[1]);
		stack.length = 0;
		continue;
	}
	if (section === 'skip') continue;

	const m = /^(\t*)- \[(.)\] ?(.*)$/.exec(raw);
	if (!m) continue;
	const depth = m[1].length;
	const mark = m[2];
	const titleRaw = m[3].trim();
	if (!titleRaw) continue;
	let title = titleRaw;

	while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
	const parent = stack.length ? stack[stack.length - 1].id : null;

	// 与 git 还原脚本一致的路径键（用未剥掉 Tier 前缀的原始标题，重名带序号）
	const pathKey = [...stack.map((s) => s.raw), titleRaw].join(' > ');
	const n = (pathCount.get(pathKey) ?? 0) + 1;
	pathCount.set(pathKey, n);
	const histKey = n > 1 ? `${pathKey}#${n}` : pathKey;

	let tier: number | null = null;
	if (parent === null) {
		const t = /^[Tt]([1-4])\s+(.+)$/.exec(title);
		if (t) {
			tier = Number(t[1]);
			title = t[2].trim();
		} else if (section === 'archive') tier = archiveTier;
	}

	let status = STATUS[mark] ?? 'todo';
	if (section === 'delayed' && parent === null) status = 'delayed';
	if (section === 'archive' && parent === null && status !== 'cancelled') status = 'done';
	const flag = mark === '!' ? 'important' : mark === '*' ? 'star' : null;

	const key = parent ?? 'root:' + section;
	const pos = (posOf.get(key) ?? 0) + 1;
	posOf.set(key, pos);

	// 完成时间：优先用 git 历史还原的真实时间；没有就退到哨兵日期（只计累计，不计日期）
	const hist = doneAt[histKey];
	const completed_at = status === 'done' ? (hist ?? '1970-01-01T00:00:00.000Z') : null;

	const id = randomUUID();
	tasks.push({
		id,
		parent_id: parent,
		pos,
		title,
		status,
		tier,
		flag,
		note: null,
		source: 'import',
		source_ref: null,
		created_at: now,
		updated_at: now,
		completed_at,
		deleted_at: null
	});
	stack.push({ depth, id, raw: titleRaw });
}

const matched = tasks.filter((t) => t.completed_at && t.completed_at !== '1970-01-01T00:00:00.000Z').length;
const done = tasks.filter((t) => t.status === 'done').length;
console.error(`解析出 ${tasks.length} 条任务（顶层 ${tasks.filter((t) => !t.parent_id).length}，已完成 ${done}，其中 ${matched} 条有真实完成时间）`);
console.log(JSON.stringify({ version: 1, exported_at: now, tasks }, null, 2));
