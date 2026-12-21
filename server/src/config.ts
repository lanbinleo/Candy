// 运行时配置（全部来自环境变量）
const env = (k: string, d?: string) => (process.env[k] ?? d) as string;

export const PORT = Number(env('PORT', '3000'));
export const HOST = env('HOST', '0.0.0.0');
/** 业务时区：今天 / 本周 / 连续天数按这个时区取本地日期 */
export const TZ_APP = env('TZ_APP', 'Asia/Shanghai');
export const DB_PATH = env('CANDY_DB', '/data/candy.db');
export const INSECURE_COOKIE = env('CANDY_INSECURE_COOKIE', '0') === '1';
export const PASSWORD_HASH = env('CANDY_PASSWORD_HASH', '');
/** Agent 专用静态 Token（Authorization: Bearer xxx）；留空则禁用 */
export const AGENT_TOKEN = env('CANDY_AGENT_TOKEN', '');
export const DEEPSEEK_API_KEY = env('DEEPSEEK_API_KEY', '').trim();
export const PUBLIC_DIR = env('CANDY_PUBLIC', './public');
export const SESSION_DAYS = 30;
export const SESSION_SLIDE_DAYS = 15;
export const TRUST_PROXY = env('CANDY_TRUST_PROXY', '0') === '1';
