import { expect, test, type Page, type TestInfo } from '@playwright/test';

// Issue 950. Retained failure risks:
// - The installed app does not declare the file share, or the declared URL and
//   the service worker disagree.
// - The POST reaches the network, so an offline share fails.
// - A share skips an import limit, changes bytes, or is imported twice.
// - A failed hand-over looks like a success.
// - Another site posts a form to the share URL.
// The cases submit a real multipart form to the share URL. The service worker
// must answer it, because no server handles that POST.
//
// Firefox and WebKit have no Web Share Target support. The no-support case
// must degrade gracefully: the app starts, shows no error and no share prompt,
// and the normal import still works. The POST share cases below run on
// Chromium only, the browser that implements the share target hand-over.

test.use({ locale: 'en-US' });

const FORM_PATH = '/api/__share_form__';

interface Row {
	name: string;
	content: string;
	kind?: string;
	origin?: string;
}
interface SharedFile {
	name: string;
	mimeType: string;
	buffer: Buffer;
}

async function ready(page: Page): Promise<void> {
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
}

/** Installs the service worker and waits until it controls the page. */
async function install(page: Page): Promise<void> {
	await page.addInitScript(() => {
		if (localStorage.getItem('mdsh:mode') === null) localStorage.setItem('mdsh:mode', 'source');
	});
	await page.goto('/');
	await ready(page);
	await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
	await expect(async () => {
		await page.reload();
		expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
	}).toPass({ timeout: 30_000 });
	await ready(page);
}

async function shareAction(page: Page): Promise<string> {
	const manifest = await page.evaluate(async () => {
		const link = document.querySelector<HTMLLinkElement>('head link[rel="manifest"]')!;
		const value = (await (await fetch(link.href)).json()) as { share_target: { action: string } };
		return new URL(value.share_target.action, link.href).href;
	});
	return manifest;
}

/** The app CSP refuses a form, as it must. A neutral page plays the share sheet. */
async function share(
	page: Page,
	action: string,
	files: SharedFile[],
	text: Record<string, string> = {},
	{
		offline = false,
		formUrl = FORM_PATH,
		referrerPolicy
	}: { offline?: boolean; formUrl?: string; referrerPolicy?: string } = {}
): Promise<void> {
	await page.route('**' + FORM_PATH, (route) =>
		route.fulfill({
			contentType: 'text/html',
			body: `<!doctype html><meta charset="utf-8"><meta name="referrer" content="${referrerPolicy ?? 'strict-origin-when-cross-origin'}"><form method="post" enctype="multipart/form-data" action="${action}"${referrerPolicy ? ` referrerpolicy="${referrerPolicy}"` : ''}>
				<input type="file" name="files" multiple>
				${Object.keys(text)
					.map((name) => `<textarea name="${name}"></textarea>`)
					.join('')}
				<button>Share</button></form>`
		})
	);
	await page.goto(formUrl);
	if (files.length > 0) await page.locator('input').setInputFiles(files);
	else await page.locator('input').evaluate((input) => input.remove());
	for (const [name, value] of Object.entries(text))
		await page.locator(`textarea[name="${name}"]`).fill(value);
	// An active Playwright route on the form page makes Firefox skip the
	// service worker for an offline POST navigation. Remove it before submit.
	await page.unroute('**' + FORM_PATH);
	if (offline) await page.context().setOffline(true);
	await page.getByRole('button', { name: 'Share' }).click();
}

async function drafts(page: Page): Promise<Row[]> {
	return page.evaluate(
		() =>
			new Promise<Row[]>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const all = request.result.transaction('drafts').objectStore('drafts').getAll();
					all.onerror = () => reject(all.error);
					all.onsuccess = () => {
						request.result.close();
						resolve(all.result as Row[]);
					};
				};
			})
	);
}

const inboxes = (page: Page) =>
	page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith('mdsh-share-')));

const markdown = (name: string, content: string, mimeType = 'text/markdown'): SharedFile => ({
	name,
	mimeType,
	buffer: Buffer.from(content)
});

async function attach(info: TestInfo, name: string, value: unknown): Promise<void> {
	await info.attach(name, {
		body: JSON.stringify(value, null, 2),
		contentType: 'application/json'
	});
}

// Issue #950 acceptance row: on a browser with no Web Share Target support
// (Firefox, WebKit), the application starts, shows no error and no share
// prompt, and the normal import still works. The share target cases below
// need the Chromium hand-over and skip on other engines.
test('a browser with no share target support starts clean and imports normally', async ({
	page,
	browserName
}) => {
	test.skip(
		browserName === 'chromium',
		'Chromium supports the share target; this case covers the no-support engines'
	);
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	page.on('console', (message) => {
		if (message.type() === 'error') errors.push(message.text());
	});
	await page.goto('/');
	await ready(page);
	// No error banner, no share prompt, no unexpected dialog.
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expect(page.getByRole('dialog')).toHaveCount(0);
	// The manifest still declares the share target: the declaration is static
	// and harmless on an engine that ignores it.
	const manifest = await page.evaluate(async () => (await fetch('manifest.webmanifest')).json());
	expect(manifest.share_target).toBeDefined();
	// The normal import path still works: create a note through the UI.
	await page.locator('main [data-testid="welcome-new"]').click();
	await page.getByTestId('create-note').click();
	await expect(page.locator('input[aria-label^="File name"]')).toBeVisible({ timeout: 10_000 });
	expect(errors).toEqual([]);
});

test('the manifest declares a Markdown file share', async ({ page }, info) => {
	await page.goto('/');
	const manifest = await page.evaluate(async () => (await fetch('manifest.webmanifest')).json());
	expect(manifest.share_target).toEqual({
		action: './share-target',
		method: 'POST',
		enctype: 'multipart/form-data',
		params: {
			title: 'title',
			text: 'text',
			url: 'url',
			files: [{ name: 'files', accept: ['text/markdown', '.md', '.markdown', '.mdx'] }]
		}
	});
	await attach(info, 'share-target.json', manifest.share_target);
});

test('a launch with a POST share target does not keep the old window focused', async ({ page }) => {
	await page.goto('/');
	const manifest = await page.evaluate(async () => (await fetch('manifest.webmanifest')).json());
	expect(manifest.share_target.method).toBe('POST');
	expect(manifest.launch_handler?.client_mode).not.toBe('focus-existing');
	expect(manifest.launch_handler?.client_mode).toBe('navigate-existing');
});

test('an offline share imports exact Markdown files once', async ({ page, browserName }, info) => {
	test.skip(browserName !== 'chromium', 'the share target POST hand-over is Chromium-only');
	await install(page);
	const action = await shareAction(page);
	const content =
		'\uFEFF---\r\ntitle: Café\r\n---\r\n\r\n# Shared é\r\n\r\nLast line without newline';
	await share(
		page,
		action,
		[
			markdown('Résumé 1.md', content),
			markdown('second.markdown', '# Second\n', 'application/octet-stream'),
			// A sender can give a content URI without a file name extension.
			markdown('document', '# Without extension\n')
		],
		{},
		{ offline: true }
	);
	await ready(page);
	await expect
		.poll(async () => (await drafts(page)).map((row) => row.name).sort())
		.toEqual(['Résumé 1.md', 'document.md', 'second.markdown'].sort());
	const stored = await drafts(page);
	expect(stored.find((row) => row.name === 'Résumé 1.md')?.content).toBe(content);
	expect(stored.every((row) => row.origin === 'imported')).toBe(true);
	await expect(page.locator('input[aria-label^="File name"]')).toBeVisible();
	await expect.poll(() => new URL(page.url()).search).toBe('');
	await expect.poll(() => inboxes(page)).toEqual([]);

	// A reload must not import the share again.
	await page.reload();
	await ready(page);
	await page.waitForTimeout(700);
	expect(await drafts(page)).toHaveLength(3);
	await attach(info, 'offline-share.json', stored);
	await page.context().setOffline(false);
});

test('a share uses the import limits and reports each refused file', async ({
	page,
	browserName
}, info) => {
	test.skip(browserName !== 'chromium', 'the share target POST hand-over is Chromium-only');
	await install(page);
	await share(page, await shareAction(page), [
		markdown('good.md', '# Good\n'),
		{ name: 'large.md', mimeType: 'text/markdown', buffer: Buffer.alloc(16 * 1024 * 1024 + 1, 97) },
		{ name: 'binary.md', mimeType: 'text/markdown', buffer: Buffer.from('# A\u0000B') },
		{ name: 'latin1.md', mimeType: 'text/markdown', buffer: Buffer.from([0x23, 0x20, 0xe9]) },
		{ name: 'archive.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('PK') }
	]);
	await ready(page);
	const report = page.getByRole('region', { name: 'Import report' });
	await expect(report).toContainText('Import complete');
	await report.getByText('Details by file').click();
	await expect(report).toContainText('large.md');
	await expect(report).toContainText('File size limit exceeded');
	await expect(report).toContainText('binary.md');
	await expect(report).toContainText('latin1.md');
	await expect.poll(async () => (await drafts(page)).map((row) => row.name)).toEqual(['good.md']);
	await expect.poll(() => inboxes(page)).toEqual([]);
	await attach(info, 'refused-share.json', { report: await report.innerText() });
});

test('a share of text creates one note', async ({ page, browserName }) => {
	test.skip(browserName !== 'chromium', 'the share target POST hand-over is Chromium-only');
	await install(page);
	await share(page, await shareAction(page), [], {
		title: 'Idea',
		text: 'Body & more',
		url: 'https://example.com/a?b=c'
	});
	await ready(page);
	await expect.poll(async () => (await drafts(page)).map((row) => row.name)).toEqual(['Idea.md']);
	const [note] = await drafts(page);
	expect(note!.content).toContain('# Idea');
	expect(note!.content).toContain('Body & more');
	expect(note!.content).toContain('https://example.com/a?b=c');
	// The shared text must not stay in the address or in the history.
	await expect.poll(() => new URL(page.url()).search).toBe('');
});

test('a share that the browser cannot store shows an error', async ({ page, browserName }) => {
	test.skip(
		browserName !== 'chromium',
		'Playwright can evaluate in a service worker only on Chromium to inject the store failure.'
	);
	await install(page);
	const action = await shareAction(page);
	const worker = page.context().serviceWorkers()[0]!;
	await worker.evaluate(() => {
		Cache.prototype.put = () => Promise.reject(new DOMException('Full', 'QuotaExceededError'));
	});
	await share(page, action, [markdown('lost.md', '# Lost\n')]);
	await ready(page);
	await expect(page.getByRole('alert')).toContainText(
		'Cannot open a file received from the system.'
	);
	expect(await drafts(page)).toEqual([]);
	await expect.poll(() => inboxes(page)).toEqual([]);
	await expect.poll(() => new URL(page.url()).search).toBe('');
});

test('a form of another site cannot add documents', async ({ page, baseURL, browserName }) => {
	test.skip(browserName !== 'chromium', 'the share target POST hand-over is Chromium-only');
	await install(page);
	const action = await shareAction(page);
	// `localhost` and `127.0.0.1` are different sites on the same server.
	const foreign = new URL(FORM_PATH, baseURL!.replace('127.0.0.1', 'localhost')).href;
	await share(page, action, [markdown('foreign.md', '# Foreign\n')], {}, { formUrl: foreign });
	await ready(page);
	await page.waitForTimeout(700);
	expect(await drafts(page)).toEqual([]);
	expect(await inboxes(page)).toEqual([]);
});

test('a no-referrer form of another site asks before import', async ({
	page,
	baseURL,
	browserName
}, info) => {
	test.skip(browserName !== 'chromium', 'the share target POST hand-over is Chromium-only');
	await install(page);
	const action = await shareAction(page);
	// `localhost` and `127.0.0.1` are different sites on the same server.
	const foreign = new URL(FORM_PATH, baseURL!.replace('127.0.0.1', 'localhost')).href;
	const dialog = page.getByRole('dialog', { name: 'Add the shared documents?' });
	const events: string[] = [];

	await share(
		page,
		action,
		[markdown('refused.md', '# Refused\n')],
		{},
		{
			formUrl: foreign,
			referrerPolicy: 'no-referrer'
		}
	);
	await expect(dialog).toBeVisible();
	await expect(dialog).toContainText('sent 1 document(s)');
	events.push('question');
	await dialog.getByRole('button', { name: 'Refuse' }).click();
	await expect(dialog).toBeHidden();
	await expect.poll(() => inboxes(page)).toEqual([]);
	expect(await drafts(page)).toEqual([]);
	await expect.poll(() => new URL(page.url()).search).toBe('');

	await share(
		page,
		action,
		[markdown('closed.md', '# Closed\n')],
		{},
		{
			formUrl: foreign,
			referrerPolicy: 'no-referrer'
		}
	);
	await expect(dialog).toBeVisible();
	await dialog.getByRole('button', { name: 'Close' }).click();
	await expect(dialog).toBeHidden();
	await expect.poll(() => inboxes(page)).toEqual([]);
	expect(await drafts(page)).toEqual([]);

	await share(
		page,
		action,
		[markdown('outside.md', '# Outside\n')],
		{},
		{
			formUrl: foreign,
			referrerPolicy: 'no-referrer'
		}
	);
	await expect(dialog).toBeVisible();
	await dialog.getByRole('button', { name: 'Add' }).click();
	await expect(dialog).toBeHidden();
	await expect
		.poll(async () => (await drafts(page)).map((row) => row.name))
		.toEqual(['outside.md']);
	await expect.poll(() => inboxes(page)).toEqual([]);
	await expect.poll(() => new URL(page.url()).search).toBe('');
	events.push('imported');

	await page.reload();
	await ready(page);
	await page.waitForTimeout(700);
	expect(await drafts(page)).toHaveLength(1);
	await attach(info, 'untrusted-share.json', { events, drafts: await drafts(page) });
});

test('the installed app asks about a share that a closed tab left behind', async ({
	page,
	baseURL,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'the share target POST hand-over is Chromium-only');
	// The second start plays the installed app.
	await page.addInitScript(() => {
		if (localStorage.getItem('test:standalone') === null) return;
		const original = window.matchMedia.bind(window);
		window.matchMedia = (query) => original(query === '(display-mode: standalone)' ? 'all' : query);
	});
	await install(page);
	const action = await shareAction(page);
	const foreign = new URL(FORM_PATH, baseURL!.replace('127.0.0.1', 'localhost')).href;
	const dialog = page.getByRole('dialog', { name: 'Add the shared documents?' });
	await share(
		page,
		action,
		[],
		{ title: 'Planted', text: 'Not mine' },
		{ formUrl: foreign, referrerPolicy: 'no-referrer' }
	);
	await expect(dialog).toContainText('sent 1 document(s)');
	expect(await inboxes(page)).toHaveLength(1);

	await page.evaluate(() => localStorage.setItem('test:standalone', '1'));
	await page.goto('/');
	// The open question makes the shell inert, so `ready` cannot wait for it.
	await expect(dialog).toBeVisible({ timeout: 30_000 });
	expect(await page.evaluate(() => matchMedia('(display-mode: standalone)').matches)).toBe(true);
	expect(await drafts(page)).toEqual([]);
	await dialog.getByRole('button', { name: 'Refuse' }).click();
	await expect.poll(() => inboxes(page)).toEqual([]);
	expect(await drafts(page)).toEqual([]);
});

test('a stored share is imported at startup', async ({ page, browserName }, info) => {
	test.skip(browserName !== 'chromium', 'the share target POST hand-over is Chromium-only');
	await install(page);
	await page.evaluate(async () => {
		const cache = await caches.open('mdsh-share-1700000000000-stored');
		const base = new URL('share-target/', location.href).href;
		await cache.put(
			new URL('file/0', base).href,
			new Response('# Recovered\n', {
				headers: {
					'content-type': 'text/markdown',
					'x-file-name': encodeURIComponent('recovered.md')
				}
			})
		);
		await cache.put(new URL('meta/0', base).href, Response.json({ trusted: true }));
	});
	await page.reload();
	await ready(page);
	await expect
		.poll(async () => (await drafts(page)).map((row) => row.name))
		.toEqual(['recovered.md']);
	await expect.poll(() => inboxes(page)).toEqual([]);
	await attach(info, 'recovered-share.json', { drafts: await drafts(page) });
});

test('the earlier GET share of an installed app still works', async ({ page, browserName }) => {
	test.skip(browserName !== 'chromium', 'the share target hand-over is Chromium-only');
	await install(page);
	await page.goto('/?title=Old&text=Body');
	await ready(page);
	await expect.poll(async () => (await drafts(page)).map((row) => row.name)).toEqual(['Old.md']);
});
