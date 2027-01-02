import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';

export const features = ['ai','voice','reminders','time','plans','jar','stats','details'] as const;
export const modules = z.array(z.enum(features)).max(features.length).transform(values => [...new Set(values)]);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const preferences = z.object({
	simple: z.boolean(), home: z.enum(['list','assistant']), onboarded: z.boolean(),
	selected: modules, morning: z.boolean(), morningTime: clock, defaultTime: clock, advance: z.boolean()
}).strict();
export function preset(simple: boolean) {
	return preferences.parse({
		simple, home: simple ? 'assistant' : 'list', onboarded: false,
		selected: simple ? ['ai','voice','reminders'] : [...features],
		morning:false, morningTime:'08:00', defaultTime:'09:00', advance:true
	});
}
type Policy = Omit<z.infer<typeof preferences>,'selected'> & { charge:()=>void; features:string[]; key:string; model:string };
const getters = new WeakMap<DatabaseSync, () => Policy>();
export function bindPolicy(db: DatabaseSync, read: () => Policy) { getters.set(db, read); }
export function policy(db: DatabaseSync): Policy {
	return getters.get(db)?.() ?? { ...preset(false), charge:()=>{}, features:[...features], key:'', model:'' };
}
