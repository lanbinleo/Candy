import { expect, test, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const task = { title: '准备明天的项目汇报', tier: 1, subtasks: ['整理上月数据', '约小王审核'], question: '' };

async function capture(page: Page, respond: (audio: Buffer) => { task: typeof task; transcript?: string } | null) {
	// 用合成音代替物理麦克风，走浏览器真实的 MediaRecorder、解码、WAV 转换。
	await page.addInitScript(() => {
		navigator.mediaDevices.getUserMedia = async () => {
			const context = new AudioContext();
			const tone = context.createOscillator();
			const output = context.createMediaStreamDestination();
			tone.connect(output);
			tone.start();
			return output.stream;
		};
	});
	await page.route('**/api/voice', async route => {
		const request = route.request();
		if (request.method() === 'GET') return route.fulfill({ json: { enabled: true } });
		const json = respond(request.postDataBuffer()!);
		if (json) return route.fulfill({ json });
		return route.fulfill({ status: 502, json: { error: { message: '语音处理失败，请重试' } } });
	});
	await page.goto('/login');
	await page.getByTestId('password').fill('e2e-pass');
	await page.getByTestId('login-submit').click();
	const mic = page.locator('.mic');
	await expect(mic).toBeVisible();
	return mic;
}

async function saved(page: Page) {
	const { tasks } = await (await page.request.get('/api/tasks')).json();
	return tasks.filter((item: { source: string }) => item.source === 'voice');
}

test('点击录音，再次点击创建并同步完整任务树，支持查看、撤销', async ({ page }, info) => {
	const recordings: Buffer[] = [];
	const mic = await capture(page, audio => {
		recordings.push(audio);
		return { task };
	});
	await page.getByTestId('quick-add').fill('保留打字内容');
	const activate = () => info.project.name === 'mobile' ? mic.tap() : mic.click();
	await activate();
	await expect(page.getByText('00:01', { exact: true })).toBeVisible();
	await activate();
	await expect(page.getByTestId('toast')).toContainText('已创建 1 项待办和 2 个子任务');
	expect(recordings).toHaveLength(1);
	expect(recordings[0].toString('ascii', 0, 4)).toBe('RIFF');
	expect(recordings[0].readUInt32LE(24)).toBe(16000);
	expect(recordings[0].readUInt32LE(40)).toBe(recordings[0].length - 44);
	await expect.poll(() => saved(page)).toHaveLength(3);
	const [root, ...kids] = await saved(page);
	expect(root).toMatchObject({ title: task.title, tier: 1, parent_id: null });
	expect(kids).toMatchObject(task.subtasks.map(title => ({ title, parent_id: root.id, tier: null })));
	await page.getByTestId('toast').getByText('查看').click();
	await expect(page.getByLabel('任务标题')).toHaveValue(task.title);
	await page.getByTestId('toast-undo').click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect.poll(() => saved(page)).toHaveLength(0);
	await expect(page.getByTestId('quick-add')).toHaveValue('保留打字内容');
});

test('手机长按上滑取消，松手提交，重试只建一次，歧义需要确认', async ({ page, context }, info) => {
	test.skip(info.project.name !== 'mobile');
	await page.setViewportSize({ width: 320, height: 568 });
	const recordings: Buffer[] = [];
	const mic = await capture(page, audio => {
		recordings.push(audio);
		if (recordings.length === 1) return null;
		return { task: { ...task, question: '周二还是周三？' }, transcript: '周二还是周三汇报？' };
	});
	await page.getByRole('button', { name: '月历', exact: true }).click();
	const selected = await page.locator('[data-calendar-day][aria-pressed="true"]').getAttribute('data-calendar-day');
	const cdp = await context.newCDPSession(page);
	const box = (await mic.boundingBox())!;
	const x = box.x + 22, y = box.y + 22;
	const press = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
	const release = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await press();
	await expect(page.getByText('松开创建 · 上滑取消')).toBeVisible();
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 60 }] });
	await expect(page.getByText('松开取消')).toBeVisible();
	await release();
	await expect(page.locator('.voice')).toHaveCount(0);
	expect(recordings).toHaveLength(0);
	await press();
	await expect(page.getByText('00:01', { exact: true })).toBeVisible();
	await release();
	await page.getByRole('button', { name: '重试' }).click();
	const sheet = page.getByRole('dialog', { name: '确认待办' });
	await expect(sheet).toBeVisible();
	expect(recordings).toHaveLength(2);
	expect(recordings[0].equals(recordings[1])).toBe(true);
	expect(await saved(page)).toHaveLength(0);
	await sheet.getByLabel('待办', { exact: true }).fill('准备周三的项目汇报');
	await expect(sheet.getByLabel('截止日期')).toHaveValue(selected!);
	await sheet.getByLabel('截止日期').fill('');
	await sheet.getByText('T2').click();
	await sheet.getByLabel('子任务 2').fill('');
	await sheet.getByText('确认创建').click();
	await expect.poll(() => saved(page)).toHaveLength(2);
	expect((await saved(page))[0]).toMatchObject({ title: '准备周三的项目汇报', tier: 2, due_date: null });
	await page.getByTestId('toast-undo').click();
	await expect.poll(() => saved(page)).toHaveLength(0);
});
