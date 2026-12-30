const { contextBridge, ipcRenderer } = require('electron');
if (location.pathname === '/capture') {
	contextBridge.exposeInMainWorld('candy', {
		hide: () => ipcRenderer.send('hide'),
		open: (id) => ipcRenderer.send('open', id),
		configure: () => ipcRenderer.send('configure'),
		tray: (label, icon) => ipcRenderer.send('badge', label, icon),
		auto: process.argv.includes('--candy-autostart'),
		startup: (on) => ipcRenderer.send('startup', on),
		onHide: (fn) => {
			const listener = () => fn();
			ipcRenderer.on('hidden', listener);
			return () => ipcRenderer.removeListener('hidden', listener);
		},
		onShow: (fn) => {
			const listener = (_, settings) => fn(settings);
			ipcRenderer.on('show', listener);
			return () => ipcRenderer.removeListener('show', listener);
		}
	});
} else if (location.origin === 'https://candy.invalid') {
	addEventListener('DOMContentLoaded', () => {
		const input = document.querySelector('input');
		input.value = process.argv.find((arg) => arg.startsWith('--candy-origin='))?.slice(15) ?? '';
		document.querySelector('form').onsubmit = async (e) => {
			e.preventDefault();
			const msg = await ipcRenderer.invoke('connect', input.value);
			if (msg) document.querySelector('small').textContent = msg;
		};
	});
}
