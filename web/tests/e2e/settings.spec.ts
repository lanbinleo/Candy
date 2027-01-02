import { expect, test, type Page } from '@playwright/test';

async function login(page: Page) {
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	await expect(page.getByTestId('quick-add')).toBeVisible();
}
const settingsLink = (page: Page) => page.locator('aside').getByRole('link', { name: '设置', exact: true });

async function expectTheme(page: Page, mode: 'light' | 'dark') {
	const color = mode === 'dark' ? '#121315' : '#eef0f2';
	const manifest = mode === 'dark' ? '/manifest-dark.webmanifest' : '/manifest.webmanifest';
	await expect(page.locator('html')).toHaveAttribute('data-theme', mode);
	await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', mode);
	await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', color);
	await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', manifest);
	const response = await page.request.get(manifest);
	expect(await response.json()).toMatchObject({ id: '/', start_url: '/', display: 'standalone', theme_color: color, background_color: color });
}

test('日夜间：设置里切换立即生效，刷新后保持，跟随系统', async ({ page }) => {
	await page.emulateMedia({ colorScheme: 'light' });
	await login(page);
	await expectTheme(page, 'light');
	await settingsLink(page).click();
	const group = page.getByRole('group', { name: '主题' });
	await expect(page.getByLabel('每份时长')).toBeVisible();
	await expect(page.getByRole('button', { name: '新增分类' })).toBeEnabled();
	await group.getByRole('button', { name: '深色' }).click();
	await expectTheme(page, 'dark');
	await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(18, 19, 21)');
	await page.reload();
	await expectTheme(page, 'dark');
	await expect(group.getByRole('button', { name: '深色' })).toHaveAttribute('aria-pressed', 'true');
	await group.getByRole('button', { name: '跟随系统' }).click();
	await expectTheme(page, 'light');
	await page.emulateMedia({ colorScheme: 'dark' });
	await expectTheme(page, 'dark');
	await page.emulateMedia({ colorScheme:'light' });
	await expectTheme(page,'light');
	await page.emulateMedia({ colorScheme:'dark' });
	await expectTheme(page,'dark');
	await group.getByRole('button', { name: '浅色' }).click();
	await expectTheme(page, 'light');
	await page.emulateMedia({ colorScheme: 'light' });
});

test('恢复可见时补上错过的深浅色变化，手动选择优先', async ({page})=>{
	await page.addInitScript(()=>{
		const original=window.matchMedia.bind(window);
		window.matchMedia=query=>{
			const m=original(query);
			if(query==='(prefers-color-scheme: dark)') m.addEventListener=()=>{};
			return m;
		};
	});
	await page.emulateMedia({colorScheme:'dark'});
	await login(page);
	await expectTheme(page,'dark');
	await page.emulateMedia({colorScheme:'light'});
	await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
	await expectTheme(page,'light');
	await settingsLink(page).click();
	await page.getByRole('group',{name:'主题'}).getByRole('button',{name:'深色'}).click();
	await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
	await expectTheme(page,'dark');
});

test('分类编辑：改名、新增、停用都反映到快录', async ({ page }, info) => {
	await login(page);
	const tag = info.project.name;
	await settingsLink(page).click();
	const card = page.getByRole('region', { name: '日迹分类' });

	// 新增
	await card.getByRole('button', { name: '新增分类' }).click();
	const sheet = page.getByRole('dialog', { name: '新增分类' });
	await sheet.getByLabel('名称').fill('练琴' + tag);
	await sheet.getByRole('group', { name: '默认时间用途' }).getByRole('button', { name: '必要事务' }).click();
	await sheet.getByLabel('新增常用事件').fill('音阶');
	await sheet.getByLabel('新增常用事件').press('Enter');
	await sheet.getByRole('button', { name: '保存' }).click();
	await expect(sheet).toHaveCount(0);
	const row = card.getByRole('button', { name: new RegExp('练琴' + tag) });
	await expect(row).toContainText('必要事务');

	// 快录里能选到，并带出常用事件
	await page.goto('/time?date=' + (tag === 'mobile' ? '2026-08-01' : '2026-08-02'));
	await page.getByRole('button', { name: '记一段', exact: true }).click();
	const capture = page.getByRole('dialog', { name: '记一段' });
	await capture.getByRole('button', { name: '30 分钟', exact: true }).click();
	await capture.getByRole('button', { name: new RegExp('练琴' + tag) }).click();
	await expect(capture.getByRole('button', { name: '音阶', exact: true })).toBeVisible();
	await capture.getByRole('button', { name: '关闭' }).click();

	// 停用后快录里不再出现
	await settingsLink(page).click();
	await row.click();
	const edit = page.getByRole('dialog', { name: '编辑分类' });
	await edit.getByLabel(/停用/).check();
	await edit.getByRole('button', { name: '保存' }).click();
	await expect(row).toContainText('已停用');
	await page.goto('/time?date=' + (tag === 'mobile' ? '2026-08-01' : '2026-08-02'));
	await page.getByRole('button', { name: '记一段', exact: true }).click();
	await capture.getByRole('button', { name: '30 分钟', exact: true }).click();
	await expect(capture.getByRole('button', { name: /思维/ })).toBeVisible();
	await expect(capture.getByRole('button', { name: new RegExp('练琴' + tag) })).toHaveCount(0);
	await capture.getByRole('button', { name: '关闭' }).click();

	// 没用过的自建分类可以删除；有未保存修改时点遮罩不会丢
	await settingsLink(page).click();
	await row.click();
	await edit.getByLabel('名称').fill('改了没存');
	await page.keyboard.press('Escape');
	await expect(edit.getByText('有未保存的修改')).toBeVisible();
	await edit.getByRole('button', { name: '删除' }).click();
	await edit.getByRole('button', { name: '确认删除' }).click();
	await expect(edit).toHaveCount(0);
	await expect(row).toHaveCount(0);
});

test('历史使用次数优先，低频地点可搜索、归档和恢复', async ({ page }, info) => {
	await login(page);
	const date = info.project.name === 'mobile' ? '2026-08-03' : '2026-08-04';
	const frequentName = 'Z 常去图书馆 ' + info.project.name;
	async function addPlace(name: string, description = '') {
		const res = await page.request.post('/api/time/tags', { data: { kind: 'place', name, description } });
		expect(res.ok()).toBe(true);
		return await res.json() as { id: string; name: string };
	}
	const frequent = await addPlace(frequentName);
	const rare = await addPlace('Z 临时地点 ' + info.project.name, '偏远车站 ' + info.project.name);
	for (let i = 0; i < 10; i++) await addPlace('A 候选地点 ' + info.project.name + ' ' + i);
	const entries = await page.request.post('/api/time/entries', { data: Array.from({ length: 4 }, (_, i) => ({
		date, start_min: 60 + i * 30, duration_min: 20, title: i === 3 ? '待复盘记录' : '图书馆记录',
		category_id: 'growth', location: i === 3 ? null : frequent.id
	})) });
	expect(entries.ok()).toBe(true);
	await page.goto('/time?date=' + date);
	await page.getByRole('button', { name: /待复盘记录/ }).click();
	const review = page.getByRole('dialog', { name: '时间块复盘' });
	const places = review.getByRole('group', { name: '地点', exact: true });
	await expect(places.getByRole('button').first()).toHaveText(frequentName);
	await expect(places.getByRole('button', { name: rare.name, exact: true })).toHaveCount(0);
	await places.getByRole('searchbox').fill('A 候选地点 ' + info.project.name);
	await expect(places.locator('[aria-pressed]')).toHaveCount(8);
	await places.getByRole('button', { name: '下一页地点' }).click();
	await expect(places.locator('[aria-pressed]')).toHaveCount(2);
	await places.getByRole('searchbox').fill(rare.name);
	await places.getByRole('button', { name: rare.name, exact: true }).click();
	await review.getByRole('button', { name: '保存复盘' }).click();
	await expect(review).toHaveCount(0);
	await settingsLink(page).click();
	const manager = page.getByRole('region', { name: '管理人物与地点' });
	await manager.getByRole('button', { name: '地点', exact: true }).click();
	await manager.getByRole('searchbox', { name: '搜索地点' }).fill('偏远车站 ' + info.project.name);
	const chip = manager.getByRole('button', { name: new RegExp(rare.name) });
	await chip.click();
	const editor = page.getByRole('dialog', { name: '编辑地点' });
	await expect(editor.getByText('1 次使用', { exact: true })).toBeVisible();
	await editor.getByRole('button', { name: '归档', exact: true }).click();
	await expect(chip).toHaveCount(0);
	await manager.getByRole('button', { name: '已归档' }).click();
	await chip.click();
	await editor.getByRole('button', { name: '恢复', exact: true }).click();
	await manager.getByRole('button', { name: '已归档' }).click();
	await expect(chip).toBeVisible();
});

test('人物满额时仍可搜索、取消并替换已有选择', async ({page}, info) => {
	await login(page);
	const date = info.project.name === 'mobile' ? '2026-08-08' : '2026-08-09';
	const prefix = '名册-' + info.project.name + '-';
	const ids: string[] = [];
	for (let i = 0; i < 51; i++) {
		const response = await page.request.post('/api/time/tags', {data:{kind:'person', name:prefix+i, description:''}});
		expect(response.ok()).toBe(true);
		ids.push((await response.json()).id);
	}
	const result = await page.request.post('/api/time/entries', {data:{
		date, start_min:0, duration_min:30, category_id:'connection', title:'合唱排练', people:ids.slice(0,50)
	}});
	expect(result.ok()).toBe(true);
	await page.goto('/time?date='+date);
	await page.getByRole('button', {name:/合唱排练/}).click();
	const review = page.getByRole('dialog',{name:'时间块复盘'});
	const people = review.getByRole('group',{name:'人物',exact:true});
	await expect(people.locator('.tags').last().locator('[aria-pressed]')).toHaveCount(8);
	const search = people.getByRole('searchbox');
	await search.fill(prefix+'50');
	await expect(people.getByRole('button',{name:prefix+'50',exact:true})).toBeDisabled();
	await expect(people.getByRole('button',{name:'添加人物'})).toBeDisabled();
	await search.fill(prefix+'49');
	await people.getByRole('button',{name:prefix+'49',exact:true}).click();
	await search.fill(prefix+'50');
	await people.getByRole('button',{name:prefix+'50',exact:true}).click();
	await review.getByRole('button',{name:'保存复盘'}).click();
	await expect(review).toHaveCount(0);
	const [entry] = await (await page.request.get('/api/time/entries?date='+date)).json();
	expect(entry.people).toEqual([...ids.slice(0,49),ids[50]]);
});
