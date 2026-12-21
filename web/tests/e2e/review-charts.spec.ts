import { expect, test, type Locator, type Page } from '@playwright/test';

async function login(page: Page) {
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	await expect(page.getByTestId('quick-add')).toBeVisible();
}

const box = async (locator: Locator) => (await locator.boundingBox())!;

test.beforeEach(async ({ page }) => {
	await login(page);
	await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('连续时间块无缝、空档保留、分类条形齐头且合适窄屏', async ({ page, isMobile }) => {
	const date = isMobile ? '2026-06-10' : '2026-06-20';
	if (isMobile) await page.setViewportSize({ width: 320, height: 740 });
	const response = await page.request.post('/api/time/entries', { data: [
		{ date, start_min: 480, duration_min: 90, happiness:8, title:'阅读资料', category_id:'growth' },
		{ date, start_min: 570, duration_min: 30, happiness:8, title:'出门走走', category_id:'body' },
		{ date, start_min: 620, duration_min: 15, happiness:3, title:'短视频', category_id:'stolen' },
		{ date, start_min: 635, duration_min: 20, title:'未评分事项', category_id:'growth' }
	] });
	expect(response.ok()).toBe(true);
	await page.goto('/time?view=review&date=' + date);
	const marks = page.getByRole('group',{ name:'当日快乐轮廓' }).locator('.score-fill');
	await expect(marks).toHaveCount(3);
	const first = await box(marks.nth(0)), second = await box(marks.nth(1)), third = await box(marks.nth(2));
	expect(Math.abs(first.x+first.width-second.x)).toBeLessThan(0.5);
	expect(third.x-(second.x+second.width)).toBeGreaterThan(4);
	expect(await marks.nth(0).getAttribute('fill')).toEqual(await marks.nth(1).getAttribute('fill'));
	expect(await marks.nth(0).getAttribute('fill')).not.toEqual(await marks.nth(2).getAttribute('fill'));

	const bars = page.getByRole('table',{ name:'分类 · 时长 × 快乐' }).locator('.bar');
	await expect(bars).toHaveCount(3);
	const tracks = await Promise.all([box(bars.nth(0)),box(bars.nth(1)),box(bars.nth(2))]);
	expect(new Set(tracks.map(track => track.x)).size).toBe(1);
	expect(new Set(tracks.map(track => track.width)).size).toBe(1);
	expect(tracks[0].width).toBeGreaterThan(35);

	await page.getByRole('button',{name:/待复盘 4 段/}).click();
	await expect(page.getByRole('heading',{name:'逐段复盘'})).toBeFocused();
	await expect(page.getByRole('button',{name:'待复盘 4',exact:true})).toHaveAttribute('aria-pressed','true');
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(await page.evaluate(() => document.documentElement.clientWidth));
});

test('当日浮层随鼠标离开消失，触屏可先预览再打开复盘', async ({page,isMobile}) => {
	const date = isMobile ? '2026-05-03' : '2026-05-13';
	const response = await page.request.post('/api/time/entries', { data: [
		{ date, start_min:480, duration_min:90, title:'第一段', happiness:8, category_id:'growth' },
		{ date, start_min:600, duration_min:60, title:'没评分也能复盘', category_id:'body' }
	] });
	expect(response.ok()).toBe(true);
	await page.goto('/time?view=review&date=' + date);
	const profile = page.getByRole('group',{name:'当日快乐轮廓'});
	const first = profile.getByRole('button',{name:/第一段/});
	const second = profile.getByRole('button',{name:/没评分也能复盘/});
	const dialog = page.getByRole('dialog',{name:'时间块复盘'});
	if (isMobile) {
		await first.tap();
		await expect(page.getByRole('button',{name:/打开复盘/})).toContainText('第一段');
		await expect(dialog).toHaveCount(0);
		const chartBox = await box(profile);
		await page.touchscreen.tap(chartBox.x+chartBox.width-4,chartBox.y+20);
		await expect(page.getByRole('button',{name:/打开复盘/})).toHaveCount(0);
		await second.tap();
		await page.getByRole('button',{name:/没评分也能复盘.*打开复盘/}).tap();
	} else {
		const tip = page.getByRole('tooltip');
		await first.hover();
		await expect(tip).toContainText('08:00 – 09:30');
		const firstBox = await box(first), tipBox = await box(tip);
		expect(tipBox.x).toBeLessThan(firstBox.x+firstBox.width);
		await page.mouse.move(firstBox.x+firstBox.width+5,firstBox.y+20);
		await expect(tip).toHaveCount(0);
		await second.hover();
		await expect(tip).toContainText('未评分');
		await page.getByRole('heading',{name:'快乐轮廓'}).hover();
		await expect(tip).toHaveCount(0);
		await second.click();
	}
	await expect(dialog.getByLabel('事件名')).toHaveValue('没评分也能复盘');
});

test('近七天与热力条共轴，可看时段或日期详情并切回当日', async ({page,isMobile}) => {
	const date = isMobile ? '2026-04-09' : '2026-04-19';
	const prior = isMobile ? '2026-04-08' : '2026-04-18';
	const response = await page.request.post('/api/time/entries', { data:[
		{date:prior,start_min:480,duration_min:120,title:'周内长时段',happiness:8,category_id:'growth'},
		{date,start_min:480,duration_min:60,title:'今日时段',happiness:5,category_id:'body'}
	] });
	expect(response.ok()).toBe(true);
	await page.goto('/time?view=review&span=week&date=' + date);
	const chart = page.getByRole('group',{name:'每小时的时长加权均分'});
	const hour = chart.getByRole('button',{name:/08:00 – 09:00/});
	await expect(hour).toHaveAccessibleName(/2 小时 · 2 天有评分 · 6.5 分/);
	const day = page.getByRole('button',{name:new RegExp(prior+' 当日小结')});
	const strip = day.locator('.track');
	const chartBox = await box(chart), trackBox = await box(strip);
	expect(Math.abs(chartBox.x-trackBox.x)).toBeLessThan(0.5);
	expect(Math.abs(chartBox.width-trackBox.width)).toBeLessThan(0.5);
	const dateLabel = day.locator('time');
	await expect(dateLabel).toHaveCSS('white-space','nowrap');
	expect((await box(dateLabel)).width).toBeLessThan(chartBox.x-(await box(day)).x);
	if (isMobile) {
		await hour.tap();
		await expect(page.getByRole('tooltip')).toContainText('2 天有评分');
		await day.tap();
	} else {
		await hour.hover();
		await expect(page.getByRole('tooltip')).toContainText('6.5 分');
		await hour.click();
		await page.getByRole('heading',{name:'平均的一天'}).hover();
		await expect(page.getByRole('tooltip')).toHaveCount(0);
		await day.locator('.heat-block').hover();
		await expect(page.getByRole('tooltip')).toContainText('周内长时段');
		await page.getByRole('heading',{name:'平均的一天'}).hover();
		await expect(page.getByRole('tooltip')).toHaveCount(0);
		await day.click();
	}
	await expect(page.getByRole('heading',{name:'快乐轮廓'})).toBeFocused();
	await expect(page.getByLabel('记录日期')).toHaveValue(prior);
});

test('同分同意义的时间块只画一组，能展开并打开其中任一条', async ({page,isMobile}) => {
	const date = isMobile ? '2026-03-10' : '2026-03-20';
	const prior = isMobile ? '2026-03-09' : '2026-03-19';
	const response = await page.request.post('/api/time/entries', { data: [
		{ date, start_min:480, duration_min:120, title:'今天同分', meaning:'neutral', happiness:8, category_id:'growth' },
		{ date:prior, start_min:480, duration_min:20, title:'昨天同分', meaning:'neutral', happiness:8, category_id:'body' },
		{ date, start_min:650, duration_min:30, title:'不同意义', meaning:'high', happiness:8, category_id:'body' }
	] });
	expect(response.ok()).toBe(true);
	await page.goto('/time?view=review&span=week&date=' + date);
	const group = page.getByRole('button',{name:'中性 · 8 分 · 2 段 · 2 小时 20 分'});
	await expect(group).toHaveCount(1);
	await group.click();
	const detail = page.getByRole('region',{name:'该组时间块'});
	await expect(detail.getByRole('button',{name:/今天同分/})).toBeVisible();
	await expect(detail.getByRole('button',{name:/昨天同分/})).toBeVisible();
	await detail.getByRole('button',{name:'收起该组时间块'}).click();
	await expect(group).toBeFocused();
	await group.click();
	await detail.getByRole('button',{name:/昨天同分/}).click();
	await expect(page.getByRole('dialog',{name:'时间块复盘'}).getByLabel('事件名')).toHaveValue('昨天同分');
	await expect(page.getByLabel('记录日期')).toHaveValue(prior);
});
