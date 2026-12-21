// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		interface PageState {
			journalDialog?: { kind: 'capture' | 'gap' | 'review' | 'done'; date: string; start: number; id?: string; saved?: import('./lib/time/client.ts').Entry; key?:string; firstStart?:number };
			taskSheet?: string;
		}
		// interface Platform {}
	}
}

export {};
