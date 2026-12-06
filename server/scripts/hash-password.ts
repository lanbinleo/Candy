// 生成 argon2id 密码哈希：node scripts/hash-password.ts '你的密码'
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { hashPassword } from '../src/auth.ts';

const fromStdin = process.argv[2] === '--stdin';
let pw = fromStdin ? '' : (process.argv[2] ?? process.env.CANDY_PASSWORD ?? '');
if (!pw) {
	const rl = createInterface({ input: stdin, output: stdout });
	pw = await rl.question(fromStdin ? '' : '输入密码：');
	rl.close();
}
if (pw.length < 6 || pw.length > 200) {
	console.error('密码长度须为 6 到 200 个字符');
	process.exit(1);
}
console.log(await hashPassword(pw));
