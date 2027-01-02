<script lang="ts">
	import { scoped } from '#lib/account.svelte.ts';
	// 糖果罐物理：matter-js 刚体，糖果逐颗掉入、堆叠、静止后停掉渲染循环
	// 性能：静止后缓存摆位（再次进入直接复用，不重跑模拟）；画布离开视口或页面隐藏时暂停
	import Matter from 'matter-js';
	import { onMount } from 'svelte';
	import type { Candy } from './api.ts';

	let { candies, onclick }: { candies: Candy[]; onclick?: (id: string) => void } = $props();

	const W = 240;
	const H = 300;
	const LAYOUT_KEY = scoped('candy-jar-layout');
	const MAX = 80;

	const COLORS: Record<string, string> = { '1': '#ffb3d9', '2': '#ffcfa0', '3': '#b6e8ae', '4': '#b3d9ff', other: '#d6c2f7' };
	const isPink = (c?: Candy) => c?.tier === 1;

	// 只取初始快照：数据刷新时不重建物理世界，避免糖果每次重掉一遍
	// svelte-ignore state_referenced_locally
	const alive = $state(candies.slice(0, MAX));

	let canvas: HTMLCanvasElement;
	let hovered = $state<string | null>(null);
	const bodies = new Map<number, Candy>();

	// 罐子几何（世界坐标）：瓶身 42~198、54~282，瓶颈 78~162、18~54
	const geo = { body: { x: 42, y: 54, w: 156, h: 228, r: 18 }, neck: { x: 78, y: 18, w: 84, h: 36 }, lid: { x: 70, y: 6, w: 100, h: 15 } };
	const radius = (subs: number) => 8.5 + Math.min(subs, 5) * 1.7;

	/** 缓存键：糖果集合变了就不复用旧摆位 */
	const keyOf = () => alive.map((c) => c.id + ':' + Math.round(radius(c.subs))).join(',');

	// 罐子的玻璃、描边、悬停色跟随日夜间主题（取自 app.css 的 CSS 变量）
	const ink = { glass: '#f7f8f9', line: '#e8eaed', lid: '#ffb3d9', hover: '#1d1f22' };
	function readInk() {
		const css = getComputedStyle(document.documentElement);
		const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
		ink.glass = v('--jar-glass', ink.glass);
		ink.line = v('--jar-line', ink.line);
		ink.lid = v('--pink', ink.lid);
		ink.hover = v('--ink', ink.hover);
	}

	function drawJar(ctx: CanvasRenderingContext2D) {
		const { body, neck, lid } = geo;
		ctx.beginPath();
		ctx.roundRect(body.x, body.y, body.w, body.h, [4, 4, body.r, body.r]);
		ctx.fillStyle = ink.glass;
		ctx.fill();
		ctx.strokeStyle = ink.line;
		ctx.lineWidth = 3;
		ctx.stroke();
		ctx.beginPath();
		ctx.roundRect(neck.x, neck.y, neck.w, neck.h, 3);
		ctx.fillStyle = ink.glass;
		ctx.fill();
		ctx.stroke();
		ctx.beginPath();
		ctx.roundRect(lid.x, lid.y, lid.w, lid.h, 7);
		ctx.fillStyle = ink.lid;
		ctx.fill();
	}

	onMount(() => {
		const ctx = canvas.getContext('2d', { alpha: true })!;
		readInk();
		const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		let cssW = 280;

		const fit = () => {
			cssW = canvas.clientWidth || 280;
			const cssH = (cssW * H) / W;
			canvas.width = Math.round(cssW * dpr);
			canvas.height = Math.round(cssH * dpr);
			canvas.style.height = cssH + 'px';
			ctx.setTransform((cssW * dpr) / W, 0, 0, (cssW * dpr) / W, 0, 0);
		};
		fit();

		const engine = Matter.Engine.create({ gravity: { x: 0, y: 1, scale: 0.001 }, enableSleeping: true });
		const { body, neck } = geo;

		Matter.Composite.add(engine.world, [
			Matter.Bodies.rectangle(W / 2, body.y + body.h - 4, body.w - 4, 10, { isStatic: true }),
			Matter.Bodies.rectangle(body.x + 3, body.y + body.h / 2, 8, body.h, { isStatic: true }),
			Matter.Bodies.rectangle(body.x + body.w - 3, body.y + body.h / 2, 8, body.h, { isStatic: true }),
			Matter.Bodies.rectangle((neck.x + body.x) / 2, (neck.y + neck.h + body.y) / 2, 52, 8, { isStatic: true, angle: Math.atan2(body.y - (neck.y + neck.h), body.x - neck.x) + Math.PI }),
			Matter.Bodies.rectangle((neck.x + neck.w + body.x + body.w) / 2, (neck.y + neck.h + body.y) / 2, 52, 8, { isStatic: true, angle: Math.atan2(body.y - (neck.y + neck.h), body.x + body.w - (neck.x + neck.w)) })
		]);

		let added = 0;
		let raf = 0;
		let quiet = 0;
		let lastSig = 0;
		let stopped = false;
		let visible = true;

		const paint = () => {
			ctx.clearRect(0, 0, W, H);
			drawJar(ctx);
			ctx.save();
			ctx.beginPath();
			ctx.rect(body.x + 6, body.y + 2, body.w - 12, body.h - 4);
			ctx.clip();
			for (const b of Matter.Composite.allBodies(engine.world)) {
				if (b.isStatic) continue;
				const c = bodies.get(b.id);
				ctx.beginPath();
				ctx.arc(b.position.x, b.position.y, (b as Matter.Body & { circleRadius: number }).circleRadius, 0, Math.PI * 2);
				ctx.fillStyle = hovered && c?.id === hovered ? ink.hover : (COLORS[c?.tier ? String(c.tier) : 'other'] ?? COLORS.other);
				ctx.fill();
			}
			ctx.restore();
			ctx.beginPath();
			ctx.roundRect(body.x, body.y, body.w, body.h, [4, 4, body.r, body.r]);
			ctx.strokeStyle = ink.line;
			ctx.lineWidth = 3;
			ctx.stroke();
		};

		const startedAt = performance.now();
		const spawn = (x?: number, y?: number) => {
			const c = alive[added];
			if (!c) return false;
			const b = Matter.Bodies.circle(x ?? 88 + Math.random() * 64, y ?? 26, radius(c.subs), {
				restitution: 0.05, // 少弹跳，堆得快
				friction: 0.14, // 圆球在罐里容易一直滚，摩擦给足
				frictionAir: 0.02,
				density: 0.0018,
				sleepThreshold: 30
			} as Matter.IChamferableBodyDefinition);
			bodies.set(b.id, c);
			Matter.Composite.add(engine.world, b);
			added++;
			return true;
		};

		const saveLayout = () => {
			try {
				const pos = Matter.Composite.allBodies(engine.world)
					.filter((b) => !b.isStatic)
					.map((b) => [Math.round(b.position.x * 10) / 10, Math.round(b.position.y * 10) / 10]);
				localStorage.setItem(LAYOUT_KEY, JSON.stringify({ key: keyOf(), pos }));
			} catch {
				// 存不下就算了，下次重跑一次物理而已
			}
		};

		// 有缓存且糖果没变：直接摆好，不跑模拟
		let restored = false;
		try {
			const raw = localStorage.getItem(LAYOUT_KEY);
			if (raw) {
				const { key, pos } = JSON.parse(raw) as { key: string; pos: [number, number][] };
				if (key === keyOf() && pos.length === alive.length) {
					for (const [x, y] of pos) spawn(x, y);
					restored = true;
				}
			}
		} catch {
			restored = false;
		}

		const step = () => {
			if (stopped) return;
			if (!visible) {
				raf = requestAnimationFrame(step);
				return;
			}
			// 每帧最多 2 颗，糖果多时也能较快落完（约 1 秒内全部入场）
			for (let k = 0; k < 2 && added < alive.length; k++) if (Math.random() < 0.75) spawn();
			Matter.Engine.update(engine, 1000 / 60);
			paint();
			// 用「整体位移不再变化」判断静止：单看 speed 时堆底微抖会永远不满足，
			// 会导致循环不停、摆位也存不下来
			const bodies2 = Matter.Composite.allBodies(engine.world);
			let sig = 0;
			for (const b of bodies2) if (!b.isStatic) sig += b.position.x + b.position.y;
			const moved = Math.abs(sig - lastSig);
			lastSig = sig;
			const allSpawned = added >= alive.length;
			quiet = allSpawned && moved < 0.6 ? quiet + 1 : 0;
			// 兜底：最多模拟 6 秒（首次进入），之后无论如何停掉并缓存
			const overtime = performance.now() - startedAt > 4_000;
			if (quiet > 20 || overtime) {
				stopped = true;
				saveLayout();
				return;
			}
			raf = requestAnimationFrame(step);
		};

		if (restored) {
			paint();
		} else if (reduce) {
			while (added < alive.length) spawn();
			for (let i = 0; i < 400; i++) Matter.Engine.update(engine, 1000 / 60);
			paint();
			saveLayout();
		} else {
			raf = requestAnimationFrame(step);
		}

		const onMove = (e: PointerEvent) => {
			const rect = canvas.getBoundingClientRect();
			const x = ((e.clientX - rect.left) / rect.width) * W;
			const y = ((e.clientY - rect.top) / rect.height) * H;
			let hit: string | null = null;
			for (const b of Matter.Composite.allBodies(engine.world)) {
				if (b.isStatic) continue;
				const r = (b as Matter.Body & { circleRadius: number }).circleRadius;
				if ((x - b.position.x) ** 2 + (y - b.position.y) ** 2 <= r * r) hit = bodies.get(b.id)?.id ?? null;
			}
			hovered = hit;
			canvas.style.cursor = hit ? 'pointer' : 'default';
		};
		const onLeave = () => (hovered = null);
		const onClick = () => hovered && onclick?.(hovered);

		canvas.addEventListener('pointermove', onMove);
		canvas.addEventListener('pointerleave', onLeave);
		canvas.addEventListener('click', onClick);

		// 画布不可见时不再耗电（切到别的页面/切到后台标签）
		const io = new IntersectionObserver(([e]) => (visible = e?.isIntersecting ?? true), { threshold: 0 });
		io.observe(canvas);
		const onVis = () => (visible = document.visibilityState === 'visible');
		document.addEventListener('visibilitychange', onVis);

		const ro = new ResizeObserver(() => {
			fit();
			paint();
		});
		ro.observe(canvas);
		// 切换主题后重画一次（模拟已停时也要更新颜色）
		const themeWatch = new MutationObserver(() => { readInk(); paint(); });
		themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

		return () => {
			stopped = true;
			cancelAnimationFrame(raf);
			io.disconnect();
			ro.disconnect();
			themeWatch.disconnect();
			document.removeEventListener('visibilitychange', onVis);
			canvas.removeEventListener('pointermove', onMove);
			canvas.removeEventListener('pointerleave', onLeave);
			canvas.removeEventListener('click', onClick);
			Matter.Engine.clear(engine);
		};
	});
</script>

<figure class="jarwrap" role="img" aria-label="糖果罐：里面装着 {alive.length} 颗已完成的糖果">
	<canvas bind:this={canvas} class="jar"></canvas>
</figure>

<style>
	.jarwrap { margin: 0; width: 100%; max-width: 320px; }
	.jar { width: 100%; display: block; touch-action: manipulation; }
</style>
