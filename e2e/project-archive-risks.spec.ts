import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createHash } from 'node:crypto';
import { resetAppState, writeSourceContent } from './helpers';

async function openProjects(page: Page) {
	await page.getByTestId('projects-open').click();
	return page.getByRole('dialog', { name: 'Projets Markdown' });
}

async function importArchive(page: Page, data: Buffer, name: string, info: TestInfo) {
	await info.attach(name, { body: data, contentType: 'application/zip' });
	const panel = await openProjects(page);
	const input = panel.locator('input[type=file][accept=".zip"]');
	await input.setInputFiles({ name, mimeType: 'application/zip', buffer: data });
	// The app clears the input when the import ends.
	await expect(input).toHaveValue('');
	return panel;
}

interface FolderEntry {
	path: string;
	text?: string;
	/** Creates this many space bytes instead of sending the payload. */
	spaceBytes?: number;
}

async function importFolder(page: Page, entries: FolderEntry[]): Promise<void> {
	const panel = await openProjects(page);
	await panel.locator('input[webkitdirectory]').evaluate((input, files) => {
		const transfer = new DataTransfer();
		for (const entry of files) {
			const body = entry.spaceBytes
				? new Uint8Array(entry.spaceBytes).fill(0x20)
				: (entry.text ?? '');
			const file = new File([body], entry.path.split('/').pop()!);
			Object.defineProperty(file, 'webkitRelativePath', { value: entry.path });
			transfer.items.add(file);
		}
		(input as HTMLInputElement).files = transfer.files;
		input.dispatchEvent(new Event('change', { bubbles: true }));
	}, entries);
}

test('refuses an oversized folder manifest before creating a project', async ({ page }) => {
	await importFolder(page, [
		{ path: 'workspace/README.md', text: '# Doc' },
		{ path: 'workspace/.mdsh/project.json', spaceBytes: 1024 * 1024 + 1 }
	]);
	const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
	await expect(panel.getByRole('alert')).toBeVisible();
	await expect(panel.locator('[data-project-document]')).toHaveCount(0);
	expect(await readProjectDocuments(page)).toEqual([]);
});

test('imports a folder with ignored trees before path and entry checks', async ({ page }) => {
	const entries: FolderEntry[] = [
		{ path: 'workspace/README.md', text: '# Kept document' },
		{
			path: 'workspace/node_modules/a/b/c/d/e/f/g/h/i/j/k/l/index.js',
			text: 'ignored'
		},
		{ path: 'workspace/.git/objects/bad:name', text: 'ignored' },
		{
			path: 'workspace/.obsidian/a/b/c/d/e/f/g/h/i/j/k/l/workspace.json',
			text: '{}'
		}
	];
	for (let index = 0; index < 1301; index++)
		entries.push({ path: `workspace/node_modules/pkg-${index}/index.js`, text: 'x' });
	await importFolder(page, entries);
	const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
	await expect(panel.getByRole('alert')).toHaveCount(0);
	await expect(panel.getByRole('button', { name: 'Ouvrir README.md', exact: true })).toBeVisible();
	await expect(panel.locator('[data-project-document]')).toHaveCount(1);
	await expect(panel.getByTestId('migration-report')).toContainText(
		'.obsidian/a/b/c/d/e/f/g/h/i/j/k/l/workspace.json'
	);
	expect((await readProjectDocuments(page)).map((row) => row.relativePath)).toEqual(['README.md']);
});

test('imports a folder and names an unsafe file name in the report', async ({ page }) => {
	// B-2: one file name that a project cannot hold must not stop the import.
	await importFolder(page, [
		{ path: 'workspace/README.md', text: '# Doc' },
		{ path: 'workspace/Meeting: Q1.md', text: '# Unsafe' },
		{ path: 'workspace/Icon\r', text: '' }
	]);
	const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
	await expect(panel.getByRole('alert')).toHaveCount(0);
	const report = panel.getByTestId('migration-report');
	await expect(report).toContainText('Meeting: Q1.md');
	await expect(report).toContainText('Icon');
	expect((await readProjectDocuments(page)).map((row) => row.relativePath)).toEqual(['README.md']);
});

async function downloadBuffer(page: Page, action: () => Promise<void>): Promise<Buffer> {
	const download = page.waitForEvent('download');
	await action();
	const stream = await (await download).createReadStream();
	const parts: Buffer[] = [];
	for await (const part of stream!) parts.push(part);
	return Buffer.concat(parts);
}

async function readProjectDocuments(page: Page) {
	return page.evaluate(
		() =>
			new Promise<
				Array<{ id: string; content: string; relativePath?: string; kind?: string; mime?: string }>
			>((resolve, reject) => {
				const opening = indexedDB.open('mdsh');
				opening.onerror = () => reject(opening.error);
				opening.onsuccess = () => {
					const request = opening.result.transaction('drafts').objectStore('drafts').getAll();
					request.onerror = () => reject(request.error);
					request.onsuccess = () =>
						resolve(
							(
								request.result as Array<{
									id: string;
									content: string;
									relativePath?: string;
									kind?: string;
									mime?: string;
								}>
							).filter((row) => row.relativePath)
						);
				};
			})
	);
}

test.beforeEach(async ({ page }) => resetAppState(page));

test('rejects case variants of the reserved metadata directory', async ({ page }, info) => {
	const zip = new (await import('jszip')).default();
	zip.file('README.md', '# Safe document');
	zip.file('.MDSH/project.json', '{"name":"replacement"}');
	const panel = await importArchive(
		page,
		await zip.generateAsync({ type: 'nodebuffer' }),
		'reserved-case.zip',
		info
	);
	await expect(panel.getByRole('alert')).toBeVisible();
	await expect(panel.locator('[data-project-document]')).toHaveCount(0);
	expect(await readProjectDocuments(page)).toEqual([]);
});

test('rename encodes parentheses and preserves protected Markdown examples', async ({
	page
}, info) => {
	const source = [
		'# Links',
		'',
		'[Live](target.md)',
		'',
		'> ```md',
		'> [Quoted](target.md)',
		'> ```',
		'',
		'- ```md',
		'  [Listed](target.md)',
		'  ```',
		'',
		'<pre>',
		'[Raw](target.md)',
		'</pre>'
	].join('\n');
	const zip = new (await import('jszip')).default();
	zip.file('README.md', source);
	zip.file('target.md', '# Target');
	let panel = await importArchive(
		page,
		await zip.generateAsync({ type: 'nodebuffer' }),
		'protected-links.zip',
		info
	);
	await panel.getByRole('button', { name: 'Ouvrir target.md', exact: true }).click();
	await expect(page.locator('.cm-content')).toBeFocused();
	panel = await openProjects(page);
	const target = panel.getByRole('button', { name: 'Ouvrir target.md', exact: true });
	await target.focus();
	await page.keyboard.press('Enter');
	const name = page.locator('#app-toolbar input');
	await name.fill('target)');
	await name.press('Enter');
	await expect(name).toHaveValue('target)');
	await expect
		.poll(async () => {
			const documents = await readProjectDocuments(page);
			return {
				renamed: documents.some((row) => row.relativePath === 'target).md'),
				readme: documents.find((row) => row.relativePath === 'README.md')
			};
		})
		.toMatchObject({
			renamed: true,
			readme: {
				content: source.replace('[Live](target.md)', '[Live](target%29.md)')
			}
		});
});

test.describe('slow editor load', () => {
	// A controlled page reads the chunks from the service worker cache, where a
	// page route cannot hold them.
	test.use({ serviceWorkers: 'block' });

	test('a delayed body read does not steal the focus from another control', async ({
		page
	}, info) => {
		await page.addInitScript(() => {
			const originalGet = IDBObjectStore.prototype.get;
			IDBObjectStore.prototype.get = function (this: IDBObjectStore, ...args: unknown[]) {
				const request = originalGet.apply(this, args as [IDBValidKey]);
				if (
					this.name !== 'drafts' ||
					!(window as Window & { __delayDraftReads?: boolean }).__delayDraftReads
				)
					return request;
				let handler: ((event: Event) => void) | null = null;
				Object.defineProperty(request, 'onsuccess', {
					configurable: true,
					get: () => handler,
					set: (fn: (event: Event) => void) => {
						handler = fn;
						request.addEventListener(
							'success',
							() => {
								setTimeout(
									() => handler?.call(request, { target: request } as unknown as Event),
									600
								);
							},
							{ once: true }
						);
					}
				});
				return request;
			};
		});
		const body = `# Big\n\n${'Paragraph of a deferred project document.\n'.repeat(8000)}`;
		const zip = new (await import('jszip')).default();
		zip.file('big.md', body);
		const importedPanel = await importArchive(
			page,
			await zip.generateAsync({ type: 'nodebuffer' }),
			'deferred-open-focus.zip',
			info
		);
		await expect(
			importedPanel.getByRole('button', { name: 'Ouvrir big.md', exact: true })
		).toBeVisible();
		await page.reload();
		await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({
			state: 'visible',
			timeout: 15_000
		});
		const panel = await openProjects(page);
		await page.evaluate(() => {
			(window as Window & { __delayDraftReads?: boolean }).__delayDraftReads = true;
		});
		await panel.getByRole('button', { name: 'Ouvrir big.md', exact: true }).click();
		const search = page.getByRole('button', { name: /Rechercher dans tous les fichiers/ });
		await search.focus();
		await expect(page.locator('.cm-content')).toBeVisible({ timeout: 15_000 });
		await expect(search).toBeFocused();
		await info.attach('delayed-body-focus-kept.json', {
			body: JSON.stringify(
				{
					editor: await page.locator('.cm-content').count(),
					focus: await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
				},
				null,
				2
			),
			contentType: 'application/json'
		});
	});

	test('a project document takes the caret after a delayed body read', async ({ page }, info) => {
		await page.addInitScript(() => {
			const originalGet = IDBObjectStore.prototype.get;
			IDBObjectStore.prototype.get = function (this: IDBObjectStore, ...args: unknown[]) {
				const request = originalGet.apply(this, args as [IDBValidKey]);
				if (
					this.name !== 'drafts' ||
					!(window as Window & { __delayDraftReads?: boolean }).__delayDraftReads
				)
					return request;
				let handler: ((event: Event) => void) | null = null;
				Object.defineProperty(request, 'onsuccess', {
					configurable: true,
					get: () => handler,
					set: (fn: (event: Event) => void) => {
						handler = fn;
						request.addEventListener(
							'success',
							() => {
								setTimeout(
									() => handler?.call(request, { target: request } as unknown as Event),
									600
								);
							},
							{ once: true }
						);
					}
				});
				return request;
			};
		});
		const body = `# Big\n\n${'Paragraph of a deferred project document.\n'.repeat(8000)}`;
		expect(body.length).toBeGreaterThan(256 * 1024);
		const zip = new (await import('jszip')).default();
		zip.file('README.md', '# Home');
		zip.file('big.md', body);
		const importedPanel = await importArchive(
			page,
			await zip.generateAsync({ type: 'nodebuffer' }),
			'deferred-open.zip',
			info
		);
		await expect(
			importedPanel.getByRole('button', { name: 'Ouvrir big.md', exact: true })
		).toBeVisible();
		await page.reload();
		await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({
			state: 'visible',
			timeout: 15_000
		});
		const panel = await openProjects(page);
		await page.evaluate(() => {
			(window as Window & { __delayDraftReads?: boolean }).__delayDraftReads = true;
		});
		await panel.getByRole('button', { name: 'Ouvrir big.md', exact: true }).click();
		await expect(page.locator('.cm-content')).toBeVisible({ timeout: 15_000 });
		await expect(page.locator('.cm-content')).toBeFocused();
		await info.attach('delayed-body-focus.json', {
			body: JSON.stringify(
				{
					active: await page.locator('.cm-content').isVisible(),
					focus: await page.evaluate(() => document.activeElement?.className)
				},
				null,
				2
			),
			contentType: 'application/json'
		});
	});

	test('a project document takes the caret when its editor loads late', async ({ page }, info) => {
		let release = () => {};
		const released = new Promise<void>((resolve) => (release = resolve));
		let held = 0;
		// Hold only the modules that contain the CodeMirror view.
		await page.route('**/_app/immutable/chunks/*.js', async (route) => {
			const response = await route.fetch();
			if ((await response.text()).includes('cm-lineWrapping')) {
				held++;
				await released;
			}
			await route.fulfill({ response });
		});
		await page.reload();
		const zip = new (await import('jszip')).default();
		zip.file('target.md', '# Target');
		const panel = await importArchive(
			page,
			await zip.generateAsync({ type: 'nodebuffer' }),
			'late-editor.zip',
			info
		);
		await panel.getByRole('button', { name: 'Ouvrir target.md', exact: true }).click();
		await expect(panel).toHaveCount(0);
		// Let 30 frames pass without an editor, then let the modules load.
		const frames = await page.evaluate(async () => {
			let count = 0;
			while (count < 30) {
				await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
				count++;
			}
			return { count, editors: document.querySelectorAll('.cm-content').length };
		});
		expect(held).toBeGreaterThan(0);
		expect(frames).toEqual({ count: 30, editors: 0 });
		release();
		const editor = page.locator('.cm-content');
		await expect(editor).toBeFocused();
		await page.keyboard.insertText('Typed ');
		await expect
			.poll(async () => (await readProjectDocuments(page))[0]?.content)
			.toBe('Typed # Target');
		await info.attach('late-editor-focus.json', {
			body: JSON.stringify({ held, frames, documents: await readProjectDocuments(page) }, null, 2),
			contentType: 'application/json'
		});
	});
});

test('reports a reference-style remote image without a network request', async ({ page }, info) => {
	const zip = new (await import('jszip')).default();
	zip.file(
		'notes/start.md',
		'# Start\n\n![Remote][hero]\n\n[hero]: https://example.invalid/pixel.png'
	);
	const requests: string[] = [];
	page.on('request', (request) => {
		if (request.url().includes('example.invalid')) requests.push(request.url());
	});
	const panel = await importArchive(
		page,
		await zip.generateAsync({ type: 'nodebuffer' }),
		'reference-image.zip',
		info
	);
	await panel.getByRole('button', { name: 'Vérifier les liens', exact: true }).click();
	await expect(panel.locator('[data-project-link-report]')).toContainText(
		'https://example.invalid/pixel.png'
	);
	expect(requests).toEqual([]);
});

test('reports a basename-only wiki link with multiple project targets as ambiguous', async ({
	page
}, info) => {
	const zip = new (await import('jszip')).default();
	zip.file('index.md', '# Home\n\n[[topic]]');
	zip.file('a/topic.md', '# Topic A');
	zip.file('b/topic.md', '# Topic B');
	const panel = await importArchive(
		page,
		await zip.generateAsync({ type: 'nodebuffer' }),
		'ambiguous-wiki.zip',
		info
	);
	await panel.getByRole('button', { name: 'Vérifier les liens', exact: true }).click();
	const report = panel.locator('[data-project-link-report]');
	await expect(report).toContainText('index.md: topic');
	await expect(report).toContainText('Lien wiki ambigu');
	await expect(report).not.toContainText('Tous les liens locaux sont résolus.');
	await panel.getByRole('button', { name: 'Ouvrir index.md', exact: true }).click();
	await page.locator('[data-mode=read]').click();
	await page.locator('.mdsh-preview a.wiki-link').click();
	await expect(page.locator('.mdsh-preview h1')).toHaveText('Home');
});

test('export keeps a generated image asset after a case-folded path collision', async ({
	page
}, info) => {
	const data = Buffer.from('portable generated image');
	const hash = createHash('sha256').update(data).digest('hex');
	const dataUri = `data:image/png;base64,${data.toString('base64')}`;
	const zip = new (await import('jszip')).default();
	zip.file('README.md', `# Images\n\n![Generated](${dataUri})`);
	zip.file(`ASSETS/image-${hash}.png`, Buffer.from('existing asset'));
	const panel = await importArchive(
		page,
		await zip.generateAsync({ type: 'nodebuffer' }),
		'asset-collision.zip',
		info
	);
	const output = await downloadBuffer(page, () =>
		panel.getByRole('button', { name: 'Exporter le projet', exact: true }).click()
	);
	await info.attach('asset-collision-output.zip', {
		body: output,
		contentType: 'application/zip'
	});
	const exported = await (await import('jszip')).default.loadAsync(output);
	const paths = Object.values(exported.files)
		.filter((entry) => !entry.dir)
		.map((entry) => entry.name);
	expect(new Set(paths.map((path) => path.toLowerCase())).size).toBe(paths.length);
	expect(await exported.file(`ASSETS/image-${hash}.png`)!.async('string')).toBe('existing asset');
	const markdown = await exported.file('README.md')!.async('string');
	const generatedPath = /\]\(([^)]*\/image-[^)]+\.png)\)/i.exec(markdown)?.[1];
	expect(generatedPath).toBeTruthy();
	expect(await exported.file(generatedPath!)!.async('nodebuffer')).toEqual(data);
});

test('export rejects a ZIP whose generated directory entries exceed the import limit', async ({
	page
}, info) => {
	test.setTimeout(60_000);
	const zip = new (await import('jszip')).default();
	zip.file('README.md', '# Entry limit');
	for (let index = 0; index < 1299; index++) {
		zip.file(`assets-${index}/item.bin`, 'x', { createFolders: false });
	}
	const panel = await importArchive(
		page,
		await zip.generateAsync({ type: 'nodebuffer' }),
		'entry-limit.zip',
		info
	);
	await panel.getByRole('button', { name: 'Exporter le projet', exact: true }).click();
	await expect(panel.getByRole('alert')).toBeVisible();
});

test('exports internal wiki IDs as portable relative paths without changing source', async ({
	page
}, info) => {
	const zip = new (await import('jszip')).default();
	zip.file('README.md', '# Home');
	zip.file('notes/guide.md', '# Guide\n\n## Details');
	let panel = await importArchive(
		page,
		await zip.generateAsync({ type: 'nodebuffer' }),
		'wiki-id.zip',
		info
	);
	await expect(
		panel.getByRole('button', { name: 'Ouvrir notes/guide.md', exact: true })
	).toBeVisible();
	const guide = (await readProjectDocuments(page)).find(
		(document) => document.relativePath === 'notes/guide.md'
	)!;
	await panel.getByRole('button', { name: 'Ouvrir README.md', exact: true }).click();
	const source = `# Home\n\n[[${guide.id}#details|Guide by ID]]`;
	await writeSourceContent(page, source);
	panel = await openProjects(page);
	await panel.getByRole('button', { name: 'Vérifier les liens', exact: true }).click();
	await expect(panel.locator('[data-project-link-report]')).toHaveText(
		'Tous les liens locaux sont résolus.'
	);
	const output = await downloadBuffer(page, () =>
		panel.getByRole('button', { name: 'Exporter le projet', exact: true }).click()
	);
	const exported = await (await import('jszip')).default.loadAsync(output);
	expect(await exported.file('README.md')!.async('string')).toContain(
		'[[notes/guide.md#details|Guide by ID]]'
	);
	expect(
		(await readProjectDocuments(page)).find((document) => document.relativePath === 'README.md')
			?.content
	).toBe(source);
});

test('keeps reserved wiki characters encoded through rename and reimport', async ({
	page
}, info) => {
	const zip = new (await import('jszip')).default();
	zip.file('README.md', '# Home\n\n[[target|Special target]]');
	zip.file('target.md', '# Special target');
	let panel = await importArchive(
		page,
		await zip.generateAsync({ type: 'nodebuffer' }),
		'wiki-special.zip',
		info
	);
	await panel.getByRole('button', { name: 'Ouvrir target.md', exact: true }).click();
	const name = page.locator('#app-toolbar input');
	await name.fill('target[]#');
	await name.press('Enter');
	await expect
		.poll(async () =>
			(await readProjectDocuments(page)).find((document) => document.relativePath === 'README.md')
		)
		.toMatchObject({ content: '# Home\n\n[[target%5B%5D%23|Special target]]' });
	panel = await openProjects(page);
	await panel.getByRole('button', { name: 'Ouvrir README.md', exact: true }).click();
	await page.locator('[data-mode=read]').click();
	await page.locator('.mdsh-preview a').filter({ hasText: 'Special target' }).click();
	await expect(page.locator('.mdsh-preview h1')).toHaveText('Special target');
	panel = await openProjects(page);
	const output = await downloadBuffer(page, () =>
		panel.getByRole('button', { name: 'Exporter le projet', exact: true }).click()
	);
	const exported = await (await import('jszip')).default.loadAsync(output);
	expect(await exported.file('README.md')!.async('string')).toContain(
		'[[target%5B%5D%23|Special target]]'
	);
	expect(exported.file('target[]#.md')).not.toBeNull();
	await resetAppState(page);
	panel = await importArchive(page, output, 'wiki-special-reimport.zip', info);
	await panel.getByRole('button', { name: 'Ouvrir README.md', exact: true }).click();
	await page.locator('[data-mode=read]').click();
	await page.locator('.mdsh-preview a').filter({ hasText: 'Special target' }).click();
	await expect(page.locator('.mdsh-preview h1')).toHaveText('Special target');
});

test('keeps an explicit code MIME through project export and reimport', async ({ page }, info) => {
	const zip = new (await import('jszip')).default();
	zip.file('README.md', '# Home');
	zip.file('scripts/build.py', 'print("ok")\n');
	zip.file(
		'.mdsh/project.json',
		JSON.stringify({
			format: 'mdsh-project',
			schemaVersion: 2,
			name: 'MIME project',
			documents: [{ path: 'scripts/build.py', kind: 'code', mime: 'text/x-python' }]
		})
	);
	let panel = await importArchive(
		page,
		await zip.generateAsync({ type: 'nodebuffer' }),
		'mime-project.zip',
		info
	);
	await expect(
		panel.getByRole('button', { name: 'Ouvrir scripts/build.py', exact: true })
	).toBeVisible();
	const output = await downloadBuffer(page, () =>
		panel.getByRole('button', { name: 'Exporter le projet', exact: true }).click()
	);
	await info.attach('mime-project-output.zip', {
		body: output,
		contentType: 'application/zip'
	});
	const exported = await (await import('jszip')).default.loadAsync(output);
	const manifest = JSON.parse(await exported.file('.mdsh/project.json')!.async('string'));
	expect(manifest.documents).toContainEqual({
		path: 'scripts/build.py',
		kind: 'code',
		mime: 'text/x-python'
	});
	expect(await exported.file('scripts/build.py')!.async('string')).toBe('print("ok")\n');
	await resetAppState(page);
	panel = await importArchive(page, output, 'mime-project-reimport.zip', info);
	await expect(
		panel.getByRole('button', { name: 'Ouvrir scripts/build.py', exact: true })
	).toBeVisible();
	expect(
		(await readProjectDocuments(page)).find(
			(document) => document.relativePath === 'scripts/build.py'
		)
	).toMatchObject({ kind: 'code', mime: 'text/x-python', content: 'print("ok")\n' });
});
