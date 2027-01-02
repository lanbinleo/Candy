// Runs at document start only on Candy's bundled pages.
(() => {
	if (location.protocol !== 'candy:') return;
	const send = (kind, data = {}) => window.webkit.messageHandlers.candy.postMessage(JSON.stringify({kind,...data}));
	let seq = 0;
	const requests = new Map();
	const call = (kind,data) => new Promise((resolve,reject) => {
		const id = ++seq;
		requests.set(id,{resolve,reject});
		send(kind,{...data,id});
	});
	window.__candyReply = (id,status,body) => {
		const pending = requests.get(id);
		if (!pending) return;
		requests.delete(id);
		if (!status) pending.reject(new TypeError('Network unavailable'));
		else pending.resolve(new Response(status===204?null:body,{status,headers:{'Content-Type':'application/json'}}));
	};
	if (location.pathname==='/setup') {
		addEventListener('DOMContentLoaded',()=>{
			const input=document.querySelector('input');
			input.value=window.__candyOrigin||'';
			document.querySelector('form').onsubmit=e=>{
				e.preventDefault();
				send('connect',{address:input.value});
			};
		});
		addEventListener('keydown',e=>{
			if (e.key==='Escape'&&!e.isComposing) send('hide');
		});
		return;
	}
	const subscribe = (event, fn) => {
		const cb = e=>fn(e.detail);
		addEventListener(event,cb);
		return ()=>removeEventListener(event,cb);
	};
	window.candy = Object.freeze({
		server:window.__candyOrigin,
		auto:window.__candyAuto,
		hide:()=>send('hide'),
		configure:()=>send('configure'),
		open:id=>send('open',{task:id}),
		tray:(label,icon)=>send('tray',{label,icon}),
		startup:enabled=>send('startup',{enabled}),
		onShow:fn=>subscribe('candy-show',fn),
		onHide:fn=>subscribe('candy-hide',fn),
		request:(path,init)=>call('request',{path,method:init.method,body:init.body,user:init.headers?.['X-Candy-User']})
	});
})();
