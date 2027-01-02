export const labels = {
	ai:'AI 助理',voice:'语音输入',reminders:'待办提醒',time:'日迹',plans:'AI 计划',
	jar:'糖果罐',stats:'完成统计',details:'AI 技术详情'
};
export type Feature = keyof typeof labels;
export const all = Object.keys(labels) as Feature[];
export const basic:Feature[] = ['ai','voice','reminders'];
export interface Profile {
	id:string; username:string; admin:boolean; simple:boolean; home:'list'|'assistant';
	selected:Feature[]; features:Feature[]; allowed:Feature[]; onboarded:boolean;
	morning:boolean; morningTime:string; defaultTime:string; advance:boolean;
	otherMode?: Pick<Profile,'simple'|'home'|'selected'|'morning'|'morningTime'|'defaultTime'|'advance'> | null;
}

const current='candy:profile';
function read(): Profile | null {
	try { return JSON.parse(localStorage.getItem(current) ?? 'null'); }
	catch { return null; }
}
const cached=read();
// A tab never reassigns an existing store or in-flight request to another account.
// Legacy keys belong only to the owner. Identity changes require a fresh document.
export const identity=cached?.id ?? 'owner';
export const scoped=(key:string)=>identity==='owner'?key:'member:'+identity+':'+key;
export const account:Profile=$state(cached ?? {
	id:identity, username:'', admin:false, simple:false, home:'list', selected:[], features:[],
	allowed:[], onboarded:true, morning:false,morningTime:'08:00',defaultTime:'09:00',advance:true
});
export const enabled=(feature:Feature)=>account.features.includes(feature);
export const known=()=> read()?.id===identity;
export function forget() {
	if (!known()) return;
	localStorage.removeItem(current);
	clearNotifications();
}
function clearNotifications() {
	if ('serviceWorker' in navigator) void navigator.serviceWorker.getRegistration()
		.then(reg=>reg?.getNotifications?.()).then(list=>list?.forEach(n=>n.close())).catch(()=>{});
}
export function applyProfile(next: Profile) {
	if (next.id!==identity) {
		clearNotifications();
		localStorage.setItem(current,JSON.stringify(next));
		location.reload();
		return false;
	}
	Object.assign(account,next);
	localStorage.setItem(current,JSON.stringify(next));
	return true;
}
export function observeProfile(e:StorageEvent) {
	if(e.key!==current) return;
	const value=read();
	if(!value || value.id!==identity) location.reload();
	else Object.assign(account,value);
}
