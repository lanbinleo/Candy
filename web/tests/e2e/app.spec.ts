import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';

/** 登录并等到清单可用 */
async function login(page: Page) {
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	await expect(page.getByTestId('quick-add')).toBeVisible();
}

const uniq = (s: string) => `${s}-${Date.now().toString(36)}`;

/** 本地缓存里的任务表（前端本地优先，写完立刻落 localStorage） */
async function tasks(page: Page): Promise<Record<string, any>> {
	return page.evaluate(() => JSON.parse(localStorage.getItem('candy-tasks') ?? '{}'));
}

async function findTask(page: Page, title: string) {
	const all = await tasks(page);
	return Object.values(all).find((t: any) => t.title === title && !t.deleted_at);
}

/** 清单里所有任务行的标题 */
async function titles(page: Page): Promise<string[]> {
	return page.locator('input[data-testid="title"]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
}

/** 按标题定位任务行 */
async function rowOf(page: Page, title: string) {
	const t = await findTask(page, title);
	expect(t, `任务「${title}」应已存在`).toBeTruthy();
	return page.locator(`div.row[data-id="${t!.id}"]`);
}

async function quickAdd(page: Page, title: string, expectText = title) {
	const input = page.getByTestId('quick-add');
	await input.fill(title);
	await input.press('Enter');
	await expect.poll(() => titles(page), { timeout: 5000 }).toContain(expectText);
}


/** 加子任务：桌面用行内「+」，手机在详情页里加（行内加号在小屏隐藏以节省空间） */
async function addSub(page: Page, parent: string, child: string) {
	const row = await rowOf(page, parent);
	const mobile = (page.viewportSize()?.width ?? 1280) < 900;
	if (mobile) {
		await row.getByTestId('open-detail').click();
		const sheet = page.getByRole('dialog', { name: '任务详情' });
		const input = sheet.getByPlaceholder('添加子任务…');
		await input.fill(child);
		await input.press('Enter');
		await expect(sheet.getByRole('button', { name: child })).toBeVisible();
		await sheet.getByRole('button', { name: '关闭' }).click();
		await expect(sheet).toHaveCount(0);
	} else {
		await row.getByTestId('add-sub').click();
		const draft = page.getByTestId('draft');
		await draft.fill(child);
		await draft.press('Enter');
	}
	await expect.poll(() => titles(page), { timeout: 5000 }).toContain(child);
}

async function dragAfter(page: Page, context: BrowserContext, grip: Locator, row: Locator, allowed = true) {
	await row.scrollIntoViewIfNeeded();
	await grip.scrollIntoViewIfNeeded();
	const start = (await grip.boundingBox())!;
	const end = (await row.boundingBox())!;
	const x = Math.round(start.x + start.width / 2);
	const y = Math.round(start.y + start.height / 2);
	const endY = Math.round(end.y + end.height - 5);
	const mobile = (page.viewportSize()?.width ?? 1280) < 900;
	const cdp = mobile ? await context.newCDPSession(page) : null;
	if (cdp) {
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: endY }] });
	} else {
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x, endY, { steps: 8 });
	}
	await expect(page.locator('.task-drag-preview')).toHaveCSS('animation-name', 'task-preview-lift');
	const target = row.locator('..');
	if (allowed) {
		await expect(target).toHaveAttribute('data-drop', 'after');
		expect(await target.evaluate((el) => getComputedStyle(el, '::after').height)).toBe('3px');
		await target.evaluate((el) => {
			const animate = el.animate.bind(el);
			el.animate = (...args) => {
				const animation = animate(...args);
				el.setAttribute('data-observed-easing', animation.effect?.getTiming().easing ?? '');
				return animation;
			};
		});
	} else {
		await expect(page.locator('[data-drop]')).toHaveCount(0);
	}
	if (cdp) {
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await cdp.detach();
	} else {
		await page.mouse.up();
	}
	if (allowed) await expect(target).toHaveAttribute('data-observed-easing', /^cubic-bezier/);
}

test.beforeEach(async ({ page }) => {
	await login(page);
});

test('新建任务后立刻出现在清单', async ({ page }) => {
	const t = uniq('写端到端测试');
	await quickAdd(page, t);
	expect(await titles(page)).toContain(t);
});

test('月历选日可创建截止任务，详情可清除日期并在清单显示到期提示', async ({ page }) => {
	const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
	const due = today.slice(0, 8) + '15';
	const title = uniq('月历截止任务');
	await page.getByRole('button', { name: '月历', exact: true }).click();
	await page.locator(`[data-calendar-day="${due}"]`).click();
	await page.getByTestId('quick-add').fill(title);
	await page.getByTestId('quick-add').press('Enter');
	await expect.poll(async () => (await findTask(page, title))?.due_date).toBe(due);
	const calendarRow = page.locator('[data-due-task]').filter({ hasText: title });
	await expect(calendarRow).toBeVisible();
	await calendarRow.getByRole('button', { name: title, exact: true }).click();
	const detail = page.getByRole('dialog', { name: '任务详情' });
	await expect(detail.getByLabel('截止日期')).toHaveValue(due);
	await detail.getByRole('button', { name: '清除' }).click();
	await expect.poll(async () => (await findTask(page, title))?.due_date).toBeNull();
	await expect(page.locator('[data-due-task]').filter({ hasText: title })).toHaveCount(0);
	const pastDay = new Date(today + 'T12:00:00Z'); pastDay.setUTCDate(pastDay.getUTCDate() - 1);
	await detail.getByLabel('截止日期').fill(pastDay.toISOString().slice(0, 10));
	await expect.poll(async () => (await findTask(page, title))?.due_date).toBe(pastDay.toISOString().slice(0, 10));
	await detail.getByRole('button', { name: '关闭' }).click();
	await page.getByRole('button', { name: '清单', exact: true }).click();
	await expect(page.locator('.due-reminder')).toContainText('已过期');
	await expect(page.locator('.due.overdue').first()).toHaveAttribute('title', '已过期');
	await page.getByRole('link', { name: '日迹', exact: true }).click();
	await expect(page.locator('.reminder')).toContainText('已过期');
	await page.locator('.reminder').getByRole('button', { name: '查看待办' }).click();
	await expect(page).toHaveURL('/');
	await expect(page.getByRole('button', { name: '月历', exact: true })).toBeVisible();
});

test('月历拖动只改被拖任务的截止日', async ({ page }) => {
	const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
	const firstDate = today.slice(0, 8) + '10', targetDate = today.slice(0, 8) + '12';
	const first = uniq('拖动截止任务'), other = uniq('保留原日期任务');
	await page.getByRole('button', { name: '月历', exact: true }).click();
	await page.locator(`[data-calendar-day="${firstDate}"]`).click();
	await page.getByTestId('quick-add').fill(first);
	await page.getByTestId('quick-add').press('Enter');
	await expect.poll(async () => (await findTask(page, first))?.due_date).toBe(firstDate);
	await page.locator(`[data-calendar-day="${targetDate}"]`).click();
	await page.getByTestId('quick-add').fill(other);
	await page.getByTestId('quick-add').press('Enter');
	await expect.poll(async () => (await findTask(page, other))?.due_date).toBe(targetDate);
	await page.locator(`[data-calendar-day="${firstDate}"]`).click();
	const row = page.locator('[data-due-task]').filter({ hasText: first });
	const handle = row.getByRole('button', { name: '拖动以更改截止日期' });
	const start = (await handle.boundingBox())!, target = (await page.locator(`[data-calendar-day="${targetDate}"]`).boundingBox())!;
	const mobile = (page.viewportSize()?.width ?? 1280) < 900;
	const cdp = mobile ? await page.context().newCDPSession(page) : null;
	if(cdp) {
		await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:start.x+start.width/2,y:start.y+start.height/2}]});
		await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:target.x+target.width/2,y:target.y+target.height/2}]});
	} else {
		await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
		await page.mouse.down();
		await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
	}
	await expect(page.locator(`[data-calendar-day="${targetDate}"]`)).toHaveAttribute('data-drop', '');
	if(cdp) { await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cdp.detach(); }
	else await page.mouse.up();
	await expect.poll(async () => (await findTask(page, first))?.due_date).toBe(targetDate);
	expect((await findTask(page, other))?.due_date).toBe(targetDate);
	await expect(page.locator(`[data-calendar-day="${targetDate}"]`)).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('[data-due-task]').filter({ hasText: first })).toBeVisible();
});

test('跨年切换周历、双周历和月历保留选中日，翻页同步更新截止日期', async ({ page }) => {
	await page.clock.setFixedTime(new Date('2026-12-29T04:00:00Z'));
	await page.reload();
	const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
	const days = page.locator('[data-calendar-day]');
	const selected = page.locator('[data-calendar-day][aria-pressed=true]');
	await click('周历');
	await expect(days).toHaveCount(7);
	await expect(days.first()).toHaveAttribute('data-calendar-day', '2026-12-28');
	await click('下周');
	await expect(selected).toHaveAttribute('data-calendar-day', '2027-01-05');
	await click('上周');
	await click('双周历');
	await expect(days).toHaveCount(14);
	const target = page.locator('[data-calendar-day="2027-01-05"]');
	await target.click();
	await expect(days.first()).toHaveAttribute('data-calendar-day', '2026-12-28');
	await expect(page.getByTestId('quick-add')).toHaveAttribute('placeholder', '添加1月5日截止的待办…');
	await expect(page.locator('.agenda h2')).toHaveText('2027年1月5日');
	await click('下两周');
	await expect(selected).toHaveAttribute('data-calendar-day', '2027-01-19');
	await click('上两周');
	await expect(target).toHaveAttribute('aria-pressed', 'true');
	const title = uniq('跨年复习');
	const before = await target.locator('.load i').count();
	await page.getByTestId('quick-add').fill(title);
	await page.getByTestId('quick-add').press('Enter');
	await expect.poll(async () => (await findTask(page, title))?.due_date).toBe('2027-01-05');
	await expect(target.locator('.load i')).toHaveCount(Math.min(before + 1, 5));
	await expect(target).toHaveText('5');
	await click('月历');
	await expect(target).toHaveAttribute('aria-pressed', 'true');
	await page.locator('[data-calendar-day="2027-01-31"]').click();
	await click('下个月');
	await expect(selected).toHaveAttribute('data-calendar-day', '2027-02-28');
	await expect(days).toHaveCount(28);
	await click('今天');
	await expect(selected).toHaveAttribute('data-calendar-day', '2026-12-29');
	await expect(days).toHaveCount(35);
});

test('任务行用英文日期区分截止日，收起或展开均显示直属子项完成进度', async ({ page }) => {
	const parent = uniq('期末考试复习'), first = uniq('整理笔记'), second = uniq('做题');
	await quickAdd(page, parent);
	const row = await rowOf(page, parent);
	await row.getByTestId('open-detail').click();
	const sheet = page.getByRole('dialog');
	await sheet.getByLabel('截止日期').fill('2027-01-05');
	await sheet.getByRole('button', { name: '关闭' }).click();
	await expect(row.locator('time')).toHaveText('Jan. 5');
	await addSub(page, parent, first);
	await addSub(page, parent, second);
	const progress = row.locator('.count');
	await expect(progress).toHaveText('0/2');
	const child = await rowOf(page, first);
	await child.getByTestId('check').click();
	await expect(progress).toHaveText('1/2');
	await row.getByTestId('fold').click();
	await expect(progress).toHaveText('1/2');
	await row.getByTestId('fold').click();
	await (await rowOf(page, second)).getByTestId('open-detail').click();
	await sheet.getByRole('button', { name: '已取消', exact: true }).click();
	await sheet.getByRole('button', { name: '关闭' }).click();
	await expect(progress).toHaveText('1/1');
	await expect(await rowOf(page, second)).toContainText('已取消');
	await child.getByTestId('check').click();
	await expect(progress).toHaveText('0/1');
});

test('T2 开头会被识别成 Tier，并从标题里剥掉', async ({ page }) => {
	const t = uniq('复习化学');
	await quickAdd(page, `T2 ${t}`, t);
	const task = await findTask(page, t);
	expect(task?.tier).toBe(2);
	expect(task?.title).toBe(t);
	const row = await rowOf(page, t);
	await expect(row).toHaveCSS('background-color', 'rgb(255, 240, 220)');
	await expect(row).toHaveCSS('border-top-left-radius', '999px');
});

test('点行上的 + 可以建子任务', async ({ page }) => {
	const parent = uniq('父任务');
	const child = uniq('子任务');
	await quickAdd(page, parent);

	await addSub(page, parent, child);

	const p = await findTask(page, parent);
	const c = await findTask(page, child);
	expect(c?.parent_id).toBe(p?.id);
});

test('在任务行按 Tab 把它缩进成上一项的子任务，Shift+Tab 再退回来', async ({ page }) => {
	const first = uniq('上一项');
	const second = uniq('下一项');
	await quickAdd(page, first);
	await quickAdd(page, second);

	const row = await rowOf(page, second);
	const input = row.getByTestId('title');
	await input.click();
	await input.press('Tab');

	const a = await findTask(page, first);
	await expect.poll(async () => (await findTask(page, second))?.parent_id).toBe(a?.id);

	await input.press('Shift+Tab');
	await expect.poll(async () => (await findTask(page, second))?.parent_id).toBeNull();
});

test('勾选顶层任务：离开清单，底部弹出带撤销的提示', async ({ page }) => {
	const t = uniq('要完成的任务');
	await quickAdd(page, t);
	await (await rowOf(page, t)).getByTestId('check').click();

	await expect(page.getByTestId('toast')).toBeVisible();
	await expect(page.getByTestId('toast')).toContainText('糖果罐');
	await expect.poll(() => titles(page)).not.toContain(t);
});

test('点撤销后任务回到清单，完成时间被清掉', async ({ page }) => {
	const t = uniq('点错的完成');
	await quickAdd(page, t);
	await (await rowOf(page, t)).getByTestId('check').click();
	await expect(page.getByTestId('toast')).toBeVisible();
	await page.getByTestId('toast-undo').click();

	await expect.poll(() => titles(page)).toContain(t);
	const task = await findTask(page, t);
	expect(task?.status).toBe('todo');
	expect(task?.completed_at).toBeNull();
});

test('已完成页按日期分组展示完成任务', async ({ page }) => {
	const t = uniq('归档进已完成');
	await quickAdd(page, t);
	await (await rowOf(page, t)).getByTestId('check').click();
	await expect(page.getByTestId('toast')).toBeVisible();

	await page.getByRole('link', { name: '糖果罐' }).click();
	await page.getByRole('button', { name: '已完成', exact: true }).click();
	await expect(page).toHaveURL(/\/jar\?tab=done$/);
	await expect(page.getByText(t)).toBeVisible();
	// 日期分组标题（如 12 / 03）与数量徽标
	await expect(page.locator('.date').first()).toBeVisible();
});

test('详情页展示时间戳，并能改 Tier 与状态', async ({ page }) => {
	const t = uniq('详情页任务');
	await quickAdd(page, t);
	await (await rowOf(page, t)).getByTestId('open-detail').click();

	// 应用内打开是弹层，不离开清单；返回键先关弹层
	const sheet = page.getByRole('dialog', { name: '任务详情' });
	await expect(sheet.getByLabel('任务标题')).toHaveValue(t);
	await expect(page).not.toHaveURL(/\/task\//);
	await expect(sheet.getByText(/^创建 /)).toBeVisible();

	await sheet.getByRole('button', { name: 'T3', exact: true }).click();
	await expect.poll(async () => (await findTask(page, t))?.tier).toBe(3);

	await sheet.getByRole('button', { name: '进行中', exact: true }).click();
	await expect.poll(async () => (await findTask(page, t))?.status).toBe('doing');

	await page.goBack();
	await expect(sheet).toHaveCount(0);
	await expect(page.getByTestId('quick-add')).toBeVisible();

	// 直接打开链接仍是独立页面
	const id = (await findTask(page, t))!.id;
	await page.goto('/task/' + id);
	await expect(page.getByLabel('任务标题')).toHaveValue(t);
});

test('离线时也能新建，恢复网络后同步到服务器', async ({ page, context }) => {
	const t = uniq('离线记的一条');
	await context.setOffline(true);
	await quickAdd(page, t);

	await context.setOffline(false);
	// 回到前台触发同步，再从服务器读回来确认真落库
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await expect
		.poll(
			async () => {
				const res = await page.request.get('/api/tasks?status=todo&parent_id=null');
				const body = await res.json();
				return body.tasks.some((x: any) => x.title === t);
			},
			{ timeout: 15_000 }
		)
		.toBe(true);
});

test('糖果罐用物理引擎渲染出糖果（canvas 有内容）', async ({ page }) => {
	const t = uniq('罐子里的一颗糖');
	await quickAdd(page, t);
	await (await rowOf(page, t)).getByTestId('check').click();
	await expect(page.getByTestId('toast')).toBeVisible();

	await page.getByRole('link', { name: '糖果罐' }).click();
	await expect(page).toHaveURL(/\/jar$/);
	const canvas = page.locator('canvas');
	await expect(canvas).toBeVisible();

	// 等物理落定后采样画布，确认画了糖果（非全透明）
	const painted = await expect
		.poll(
			async () =>
				canvas.evaluate((el: HTMLCanvasElement) => {
					const ctx = el.getContext('2d');
					if (!ctx || !el.width) return 0;
					const d = ctx.getImageData(0, 0, el.width, el.height).data;
					let n = 0;
					for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++;
					return n;
				}),
			{ timeout: 15_000 }
		)
		.toBeGreaterThan(500);
});

test('一键收起 / 展开所有子项', async ({ page }) => {
	const parent = uniq('带子项的任务');
	const child = uniq('被收起的子项');
	await quickAdd(page, parent);
	await addSub(page, parent, child);

	await page.getByTestId('toggle-kids').click();
	await expect.poll(() => titles(page)).not.toContain(child);
	await expect.poll(() => titles(page)).toContain(parent);

	await page.getByTestId('toggle-kids').click();
	await expect.poll(() => titles(page)).toContain(child);
});

test('糖果罐时间线可以切换是否显示子项', async ({ page }) => {
	const parent = uniq('罐子里的主任务');
	const child = uniq('罐子里的子项');
	await quickAdd(page, parent);
	await addSub(page, parent, child);

	// 完成顶层：整块进罐子
	await (await rowOf(page, parent)).getByTestId('check').click();
	await expect(page.getByTestId('toast')).toBeVisible();

	await page.getByRole('link', { name: '糖果罐' }).click();
	await expect(page.getByText(parent, { exact: true })).toBeVisible();
	// 默认只看主任务
	await expect(page.getByText(child, { exact: true })).toHaveCount(0);
	await page.getByTestId('toggle-subs').click();
	await expect(page.getByText(child, { exact: true })).toBeVisible();
});

test('离线时切换页面仍能看到本地数据', async ({ page, context }) => {
	const t = uniq('离线也要看得见');
	await quickAdd(page, t);

	// 等 Service Worker 接管并完成预缓存，再断网（真实用户首次访问后也是这个状态）
	await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 15_000 });
	await context.setOffline(true);
	// 在页面之间来回切，全部应来自本地缓存，不依赖网络
	await page.getByRole('link', { name: '糖果罐' }).click();
	await expect(page.getByText('累计', { exact: true })).toBeVisible();
	await page.getByRole('link', { name: '糖果罐' }).click();
	await page.getByRole('button', { name: '已完成', exact: true }).click();
	await expect(page.getByRole('heading', { name: '已完成' })).toBeVisible();
	await page.getByRole('link', { name: '清单' }).click();
	await expect.poll(() => titles(page)).toContain(t);
	await expect(page.locator('.sync.top')).toContainText('离线');

	await context.setOffline(false);
});

test('多层折叠：只收起自己那一支；展开后各自状态保留；同层标题对齐', async ({ page }) => {
	const parent = uniq('折叠父任务');
	const c1 = uniq('折叠子任务1');
	const c2 = uniq('折叠子任务2');
	const g1 = uniq('折叠孙任务');

	await quickAdd(page, parent);
	await addSub(page, parent, c1);
	await addSub(page, parent, c2);
	await addSub(page, c1, g1); // 子任务1 下面再挂一层

	const row = async (t: string) => rowOf(page, t);
	await expect.poll(() => titles(page), { timeout: 5000 }).toContain(g1);

	const parentRow = await row(parent);
	const capsule = (await parentRow.boundingBox())!;
	const arrow = (await parentRow.getByTestId('fold').locator('svg').boundingBox())!;
	const ring = (await parentRow.getByTestId('check').locator('.ring').boundingBox())!;
	expect(arrow.x - capsule.x).toBeGreaterThanOrEqual(11);
	expect(Math.abs(arrow.y + arrow.height / 2 - ring.y - ring.height / 2)).toBeLessThanOrEqual(1);

	// 收子任务1：只该消失孙任务
	await (await row(c1)).getByTestId('fold').click();
	let list = await titles(page);
	expect(list).toContain(c1);
	expect(list).toContain(c2);
	expect(list).not.toContain(g1);

	// 收父任务：整支收起，只剩父任务
	await (await row(parent)).getByTestId('fold').click();
	list = await titles(page);
	expect(list).toContain(parent);
	expect(list).not.toContain(c1);
	expect(list).not.toContain(c2);

	// 展开父任务：子任务1 仍是收起状态（孙任务不出现），子任务2 回来
	await (await row(parent)).getByTestId('fold').click();
	list = await titles(page);
	expect(list).toContain(c1);
	expect(list).toContain(c2);
	expect(list).not.toContain(g1);

	// 展开子任务1：孙任务回来
	await (await row(c1)).getByTestId('fold').click();
	await expect.poll(() => titles(page)).toContain(g1);

	// 标题左边界：层级越深越靠右，同层一致
	const xs = await page.evaluate(() =>
		[...document.querySelectorAll('[data-testid="todo-card"] div.row[data-id]')].map((r) => ({
			d: parseInt(getComputedStyle(r).paddingLeft),
			x: Math.round(r.querySelector('input')!.getBoundingClientRect().left)
		}))
	);
	const byDepth = new Map<number, number>();
	for (const { d, x } of xs) {
		if (byDepth.has(d)) expect(Math.abs(byDepth.get(d)! - x)).toBeLessThanOrEqual(1);
		else byDepth.set(d, x);
	}
	const depths = [...byDepth.keys()].sort((a, b) => a - b);
	for (let i = 1; i < depths.length; i++) expect(byDepth.get(depths[i])!).toBeGreaterThan(byDepth.get(depths[i - 1])!);
});

test('标题、整体打勾提示、草稿输入框左边界一致', async ({ page }) => {
	const parent = uniq('提示对齐父任务');
	const c1 = uniq('对齐子项甲');
	const c2 = uniq('对齐子项乙');
	await quickAdd(page, parent);
	await addSub(page, parent, c1);
	await addSub(page, parent, c2);

	// 两个子项都勾完（子项勾选不连带父任务）
	for (const t of [c1, c2]) {
		await expect.poll(() => titles(page), { timeout: 5000 }).toContain(t);
		await (await rowOf(page, t)).getByTestId('check').click();
	}
	const pid = (await findTask(page, parent))!.id;
	await expect(page.locator(`[data-hint-for="${pid}"]`)).toBeVisible();

	const left = (sel: string) => page.evaluate((s) => {
		const el = document.querySelector(s);
		return el ? Math.round(el.getBoundingClientRect().left) : null;
	}, sel);

	const titleX = await left(`div.row[data-id="${pid}"] input`);
	const hintX = await left(`[data-hint-for="${pid}"]`);
	expect(titleX).not.toBeNull();
	expect(hintX).toBe(titleX);

	// 从主任务打开子任务草稿，输入框与同层子任务标题对齐
	const childId = (await findTask(page, c1))!.id;
	const childX = await left(`div.row[data-id="${childId}"] input`);
	await page.locator(`div.row[data-id="${pid}"] input`).click();
	await page.locator(`div.row[data-id="${pid}"] input`).press('End');
	await page.locator(`div.row[data-id="${pid}"] input`).press('Enter');
	await expect(page.getByTestId('draft')).toBeVisible();
	const draftX = await left('[data-testid="draft"]');
	expect(draftX).toBe(childX);
	await page.keyboard.press('Escape');
});

test('主任务回车展开已折叠的子项，在下一行插入并可连续输入', async ({ page }) => {
	const parent = uniq('插入父任务');
	const existing = uniq('原有子任务');
	const first = uniq('第一行子任务');
	const second = uniq('第二行子任务');
	await quickAdd(page, parent);
	await addSub(page, parent, existing);
	await page.getByTestId('toggle-kids').click();
	const row = await rowOf(page, parent);
	await row.getByTestId('title').press('End');
	await row.getByTestId('title').press('Enter');
	const draft = page.getByTestId('draft');
	await expect(draft).toBeFocused();
	await expect(row.locator('xpath=following-sibling::*[1]').getByTestId('draft')).toBeVisible();
	await draft.fill(first);
	await draft.press('Enter');
	await expect(draft).toBeFocused();
	await draft.fill(second);
	await draft.press('Enter');
	await expect.poll(async () => (await titles(page)).filter((t) => [parent, first, second, existing].includes(t)))
		.toEqual([parent, first, second, existing]);
	expect((await findTask(page, second))?.parent_id).toBe((await findTask(page, parent))?.id);
	await draft.press('Escape');
});

test('主任务按 Tier 排列，可以在同 Tier 内拖动并同步顺序', async ({ page, context }) => {
	const first = uniq('拖拽父任务');
	const child = uniq('跟着移动的子任务');
	const second = uniq('拖拽目标');
	const lower = uniq('不同 Tier 任务');
	const noTier = uniq('未分级任务');
	const relevant = [first, second, child, lower, noTier];
	const order = async () => (await titles(page)).filter((t) => relevant.includes(t));
	await quickAdd(page, noTier);
	await quickAdd(page, `T4 ${lower}`, lower);
	await quickAdd(page, `T1 ${first}`, first);
	await quickAdd(page, `T1 ${second}`, second);
	await addSub(page, first, child);
	const firstRow = await rowOf(page, first);
	const secondRow = await rowOf(page, second);
	await page.getByTestId('quick-add').focus();
	const grip = firstRow.getByRole('button', { name: `排序 ${first}` });
	await expect.poll(order).toEqual([first, child, second, lower, noTier]);
	await dragAfter(page, context, grip, await rowOf(page, lower), false);
	await expect.poll(order).toEqual([first, child, second, lower, noTier]);
	await dragAfter(page, context, grip, secondRow);
	await expect.poll(order).toEqual([second, first, child, lower, noTier]);
	await expect.poll(async () => {
		const res = await page.request.get('/api/tasks?parent_id=null');
		const { tasks } = await res.json();
		return tasks.find((t: any) => t.title === first)?.pos > tasks.find((t: any) => t.title === second)?.pos;
	}).toBe(true);
	await page.reload();
	await expect.poll(order).toEqual([second, first, child, lower, noTier]);
});

test('桌面与触屏可以排序子任务，子任务的下级跟随并同步顺序', async ({ page, context }) => {
	const parent = uniq('子项排序父任务');
	const first = uniq('被拖动的子任务');
	const second = uniq('同父级目标');
	const grandchild = uniq('跟随子任务移动的孙任务');
	const relevant = [parent, first, second, grandchild];
	const order = async () => (await titles(page)).filter((t) => relevant.includes(t));
	await quickAdd(page, parent);
	await addSub(page, parent, first);
	await addSub(page, first, grandchild);
	await addSub(page, parent, second);
	await page.getByTestId('quick-add').focus();
	const firstRow = await rowOf(page, first);
	const grip = firstRow.getByRole('button', { name: `排序 ${first}` });
	await expect.poll(order).toEqual([parent, first, grandchild, second]);
	await dragAfter(page, context, grip, await rowOf(page, second));
	await expect.poll(order).toEqual([parent, second, first, grandchild]);
	const parentId = (await findTask(page, parent))!.id;
	await expect.poll(async () => {
		const res = await page.request.get(`/api/tasks?parent_id=${parentId}`);
		const { tasks } = await res.json();
		return tasks.map((t: { title: string }) => t.title);
	}).toEqual([second, first]);
	await page.reload();
	await expect.poll(order).toEqual([parent, second, first, grandchild]);
});

test('今日完成默认展开，已完成任务的子项默认收起，勾选后即时更新', async ({ page }) => {
	const parent = uniq('今日完成父任务');
	const child = uniq('今日完成子任务');
	const old = uniq('昨日完成任务');
	const oldId = crypto.randomUUID();
	const yesterday = new Date(Date.now() - 86_400_000).toISOString();
	const seeded = await page.request.post('/api/sync', { data: { since: 0, changes: [{
		id: oldId, updated_at: yesterday, fields: { title: old, status: 'done', completed_at: yesterday }
	}] } });
	expect(seeded.ok()).toBe(true);
	await quickAdd(page, parent);
	await addSub(page, parent, child);
	const section = page.getByTestId('today-done');
	const fold = section.getByRole('button', { name: /今日完成/ });
	await expect(fold).toHaveAttribute('aria-expanded', 'true');
	const count = section.locator('.section-count');
	const before = Number(await count.textContent());
	await (await rowOf(page, child)).getByTestId('check').click();
	await expect(count).toHaveText(String(before + 1));
	await expect(section.getByText(child, { exact: true })).toBeVisible();
	await expect(section.getByText(parent, { exact: true })).toHaveCount(0);
	await expect(section.getByText(old, { exact: true })).toHaveCount(0);
	await (await rowOf(page, parent)).getByTestId('check').click();
	await expect(count).toHaveText(String(before + 2));
	await expect(section.getByText(parent, { exact: true })).toBeVisible();
	await expect(section.getByText(child, { exact: true })).toHaveCount(0);
	const parentRow = section.getByText(parent, { exact: true }).locator('../..');
	const childFold = parentRow.getByRole('button', { name: '展开子项' });
	await expect(childFold).toHaveAttribute('aria-expanded', 'false');
	await childFold.click();
	await expect(section.getByText(child, { exact: true })).toHaveCount(1);
	const childRow = section.getByText(child, { exact: true }).locator('../..');
	await expect(childRow.getByRole('img', { name: '已完成' })).toBeVisible();
	await expect.poll(() => titles(page)).not.toContain(parent);
	await page.getByTestId('toast-undo').click();
	await expect(count).toHaveText(String(before + 1));
	await expect(section.getByText(child, { exact: true })).toBeVisible();
	await fold.click();
	await expect(section.getByText(child, { exact: true })).toHaveCount(0);
});
