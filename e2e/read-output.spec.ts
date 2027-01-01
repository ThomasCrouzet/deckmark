// Read mode and exports: issues 1040, 1041, 1050, 1052, 1053 and 1054.
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { openPalette, resetAppState, seedFiles, writeSourceContent } from './helpers';
import { selectText } from './source-fidelity-harness';

test.use({ serviceWorkers: 'block' });

const png = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
	'base64'
);
const DEAD = 'https://images-test.invalid/dead.png';

const footnotes = [
	'# Notes',
	'',
	'Alpha[^1] beta[^note] gamma[^1]. Literal [^absent] and `[^1]`.',
	'',
	'Filler paragraph.\n\n'.repeat(40) + 'End.',
	'',
	'[^1]: First **note**.',
	'[^note]: Second note with <span onmouseover="window.__xss=1">inline</span> markup.',
	'',
	'    A second paragraph of the second note.',
	''
].join('\n');

const alerts = [
	'# Alerts',
	'',
	'> [!NOTE]',
	'> Note body.',
	'',
	'> [!TIP]',
	'> Tip body.',
	'',
	'> [!IMPORTANT]',
	'> Important body.',
	'',
	'> [!WARNING]',
	'> Warning body.',
	'',
	'> [!CAUTION]',
	'> - Caution item.',
	'',
	'> [!NOTE] same line stays a quote.',
	''
].join('\n');

async function read(page: Page, content: string) {
	await writeSourceContent(page, content);
	await page.locator('button[data-mode="read"]').click();
	await expect(page.locator('.mdsh-preview')).toBeVisible();
}

async function note(page: Page, content: string) {
	await seedFiles(page, [{ name: 'output', content }]);
}

async function runCommand(page: Page, name: string) {
	await openPalette(page);
	await page.keyboard.insertText(name);
	await page.keyboard.press('Enter');
}

async function capturePrint(page: Page) {
	await page.evaluate(() => {
		new MutationObserver((records) => {
			for (const record of records)
				for (const node of record.addedNodes)
					if (node instanceof HTMLIFrameElement && node.contentWindow)
						node.contentWindow.print = () => {
							(window as unknown as { printed: string }).printed =
								node.contentDocument?.documentElement.outerHTML ?? '';
						};
		}).observe(document.body, { childList: true, subtree: true });
	});
}

const printed = (page: Page) =>
	page.evaluate(() => (window as unknown as { printed?: string }).printed ?? '');

async function exportHtml(page: Page): Promise<string> {
	const downloading = page.waitForEvent('download');
	await runCommand(page, 'Exporter en HTML');
	const download = await downloading;
	return readFile(await download.path(), 'utf8');
}

test.beforeEach(async ({ page }) => {
	await page.route('https://images-test.invalid/**', (route) => route.abort());
	await resetAppState(page);
});

test('1041: a footnote definition is not a link, a reference definition is', async ({ page }) => {
	const zip = new (await import('jszip')).default();
	zip.file(
		'note.md',
		'Text[^1] and [ref][id].\n\n[^1]: Texte de la note.\n[^2]: see [gone](footnote-gone.md)\n\n[id]: target-gone.md\n'
	);
	await page.getByTestId('projects-open').click();
	const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
	await panel.locator('input[type=file][accept=".zip"]').setInputFiles({
		name: 'footnotes.zip',
		mimeType: 'application/zip',
		buffer: await zip.generateAsync({ type: 'nodebuffer' })
	});
	await panel.getByRole('button', { name: 'Vérifier les liens' }).click();
	await expect(panel.getByText('target-gone.md')).toBeVisible();
	await expect(panel.getByText('footnote-gone.md')).toBeVisible();
	await expect(panel.getByText(/Texte/)).toHaveCount(0);
});

test('1052: footnotes link both ways in Read and split, and stay inert', async ({ page }) => {
	await note(page, footnotes);
	await page.locator('button[data-mode="read"]').click();
	const preview = page.locator('.mdsh-preview');
	const refs = preview.locator('sup.footnote-ref a');
	await expect(refs).toHaveText(['1', '2', '1']);
	const items = preview.locator('section.footnotes li');
	await expect(items).toHaveCount(2);
	await expect(items.nth(0)).toContainText('First note.');
	await expect(items.nth(1)).toContainText('A second paragraph of the second note.');
	await expect(preview).toContainText('Literal [^absent] and [^1].');
	await expect(preview.locator('[onerror], [onmouseover]')).toHaveCount(0);
	expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeFalsy();
	// One back link for each reference, and each link reaches its target.
	await expect(items.nth(0).locator('a.footnote-backref')).toHaveCount(2);
	await refs.nth(0).click();
	await expect(items.nth(0)).toBeInViewport();
	await items.nth(0).locator('a.footnote-backref').nth(0).click();
	await expect(refs.nth(0)).toBeInViewport();
	const ids = await preview.locator('[id]').evaluateAll((nodes) => nodes.map((node) => node.id));
	expect(new Set(ids).size).toBe(ids.length);

	await page.locator('button[data-mode="source"]').click();
	await page.getByRole('button', { name: 'Afficher l’aperçu' }).click();
	await expect(preview.locator('sup.footnote-ref a')).toHaveText(['1', '2', '1']);
	await expect(preview.locator('section.footnotes li')).toHaveCount(2);

	// An edit renders again and numbers the notes in the new reference order.
	await page.locator('.cm-content').click();
	await page.keyboard.press('ControlOrMeta+Home');
	await page.keyboard.insertText('Start[^note].\n\n');
	await expect(preview.locator('sup.footnote-ref a')).toHaveText(['1', '2', '1', '2']);
	await expect(preview.locator('section.footnotes li').first()).toContainText('Second note');
});

test('1052: the documentation site keeps footnotes and alerts', async ({ page }) => {
	const zip = new (await import('jszip')).default();
	zip.file('README.md', `${footnotes}\n${alerts}`);
	await page.getByTestId('projects-open').click();
	const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
	await panel.locator('input[type=file][accept=".zip"]').setInputFiles({
		name: 'site.zip',
		mimeType: 'application/zip',
		buffer: await zip.generateAsync({ type: 'nodebuffer' })
	});
	await panel.getByRole('button', { name: 'Exporter le site de documentation' }).click();
	const downloading = page.waitForEvent('download');
	await page.getByTestId('docs-site-run').click();
	const site = await (
		await import('jszip')
	).default.loadAsync(await readFile(await (await downloading).path()));
	// A footnote link is not a missing anchor.
	await expect(page.getByTestId('docs-site-summary')).toContainText('0 avertissement');
	const html = await site.files['index.html']!.async('string');
	expect(html).toContain('href="#mdsh-fn-1"');
	expect(html).toContain('id="mdsh-fn-1"');
	expect(html.match(/class="mdsh-alert-title"/g)).toHaveLength(5);
});

test('1052: five alerts have a title, and the source does not change', async ({ page }) => {
	await note(page, alerts);
	await page.locator('button[data-mode="read"]').click();
	const preview = page.locator('.mdsh-preview');
	await expect(preview.locator('.mdsh-alert-title')).toHaveText([
		'Note',
		'Astuce',
		'Important',
		'Avertissement',
		'Attention'
	]);
	await expect(preview.locator('.mdsh-alert').first()).toHaveText(/^\s*Note\s*Note body\.\s*$/);
	await expect(preview.locator('.mdsh-alert li')).toHaveText('Caution item.');
	await expect(preview.locator('blockquote')).toHaveText('[!NOTE] same line stays a quote.');

	await page.locator('button[data-mode="wysiwyg"]').click();
	const editor = page.locator('.ProseMirror');
	await expect(editor.locator('.mdsh-alert-title')).toHaveText([
		'Note',
		'Astuce',
		'Important',
		'Avertissement',
		'Attention'
	]);
	await expect(editor.getByText('[!TIP]')).toBeHidden();
	await page.locator('button[data-mode="source"]').click();
	await expect
		.poll(() => page.locator('.cm-content').evaluate((node) => (node as HTMLElement).innerText))
		.toContain('> [!NOTE]\n> Note body.');

	// An edit of an alert body keeps the marker in the file.
	await page.locator('button[data-mode="wysiwyg"]').click();
	await editor.getByText('Tip body.').click();
	await page.keyboard.press('End');
	await page.keyboard.insertText(' Edited.');
	// The neighbor alerts keep their titles after the edit.
	await expect(editor.locator('.mdsh-alert-title')).toHaveCount(5);
	await expect(editor.getByText('[!NOTE]').first()).toBeHidden();
	// The marker shows at the start of the text, so the keyboard can reach it.
	await page.keyboard.press('Home');
	await expect(editor.getByText('[!TIP]')).toBeVisible();
	await page.locator('button[data-mode="source"]').click();
	await expect(page.locator('.cm-content')).toContainText('Tip body. Edited.');
	await expect(page.locator('.cm-content')).toContainText('> [!TIP]');
	await expect(page.locator('.cm-content')).not.toContainText('\\[');
});

for (const [name, key] of [
	['a line break', 'Shift+Enter'],
	['a new paragraph', 'Enter']
] as const) {
	test(`1052: an alert typed in Edit mode with ${name} is saved as an alert`, async ({ page }) => {
		await note(page, 'Start.\n');
		await page.locator('button[data-mode="wysiwyg"]').click();
		const editor = page.locator('.ProseMirror');
		await editor.getByText('Start.').click();
		await page.keyboard.press('End');
		await page.keyboard.press('Enter');
		await page.keyboard.type('> [!NOTE]');
		await page.keyboard.press(key);
		await page.keyboard.type('Typed body.');
		await expect(editor.locator('.mdsh-alert-title')).toHaveText('Note');
		await page.locator('button[data-mode="source"]').click();
		await expect
			.poll(() => page.locator('.cm-content').evaluate((node) => (node as HTMLElement).innerText))
			.toMatch(/> \[!NOTE\]\n(>\n)?> Typed body\./);
		await page.locator('button[data-mode="read"]').click();
		await expect(page.locator('.mdsh-preview .mdsh-alert-title')).toHaveText('Note');
	});
}

for (const [name, source] of [
	['an escaped marker', '> \\[!NOTE]\n> Body word.'],
	['an escaped end of the marker', '> [!NOTE\\]\n> Body word.'],
	['a marker with a backslash', '> [!NOTE]\\\n> Body word.'],
	['a marker with two spaces', '> [!NOTE]  \n> Body word.']
] as const) {
	test(`1052: an edit below ${name} keeps the marker line`, async ({ page }) => {
		await note(page, `Top.\n\n${source}\n\nEnd.`);
		const stored = () =>
			page.evaluate(
				() =>
					new Promise<string>((resolve, reject) => {
						const request = indexedDB.open('mdsh');
						request.onerror = () => reject(request.error);
						request.onsuccess = () => {
							const rows = request.result.transaction('drafts').objectStore('drafts').getAll();
							rows.onsuccess = () => {
								request.result.close();
								resolve(rows.result[0].content);
							};
						};
					})
			);
		await page.locator('button[data-mode="read"]').click();
		await expect(page.locator('.mdsh-preview')).toContainText('Body word.');
		const titles = await page.locator('.mdsh-preview .mdsh-alert-title').count();
		await page.locator('button[data-mode="wysiwyg"]').click();
		const editor = page.locator('.ProseMirror');
		await expect(editor).toContainText('Body word.');
		if (name.includes('escaped')) await expect(editor.locator('.mdsh-alert-title')).toHaveCount(0);
		await selectText(page, editor, 'word');
		await page.keyboard.press('ControlOrMeta+b');
		await expect.poll(stored).toContain('**word**');
		const marker = source.split('\n')[0]!;
		// An escape can move to the first bracket. The text has the same meaning.
		const kept = marker.replace('[!NOTE\\]', '\\[!NOTE]');
		expect((await stored()).split('\n')[2]).toBe(kept);
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(stored).toBe(`Top.\n\n${source}\n\nEnd.`);
		await page.locator('button[data-mode="read"]').click();
		await expect(page.locator('.mdsh-preview')).toContainText('Body word.');
		await expect(page.locator('.mdsh-preview .mdsh-alert-title')).toHaveCount(titles);
	});
}

test('1052: an escaped marker stays text in each mode after a new type', async ({ page }) => {
	await note(page, '> \\[!NOTE]\n> Body.');
	await page.locator('button[data-mode="wysiwyg"]').click();
	const editor = page.locator('.ProseMirror');
	await selectText(page, editor, '[!NOTE]');
	await page.keyboard.type('[!TIP]');
	await expect(editor).toContainText('[!TIP]');
	await expect(page.locator('.mdsh-alert-title')).toHaveCount(0);
	await page.locator('button[data-mode="source"]').click();
	await expect(page.locator('.cm-content')).toContainText('> \\[!TIP]');
	await page.locator('button[data-mode="read"]').click();
	await expect(page.locator('.mdsh-preview')).toContainText('[!TIP]');
	await expect(page.locator('.mdsh-alert-title')).toHaveCount(0);
});

test('1052: HTML and PDF exports keep footnotes and alerts', async ({ page, browser }) => {
	await note(page, `${footnotes}\n${alerts}`);
	const html = await exportHtml(page);
	await capturePrint(page);
	await runCommand(page, 'Exporter en PDF');
	await expect.poll(() => printed(page)).toContain('footnotes');
	for (const output of [html, await printed(page)]) {
		const exported = await browser.newPage();
		await exported.setContent(output);
		await expect(exported.locator('sup.footnote-ref a')).toHaveCount(3);
		await expect(exported.locator('.mdsh-alert-title')).toHaveCount(5);
		const targets = await exported
			.locator('sup.footnote-ref a, a.footnote-backref')
			.evaluateAll((links) =>
				links.map((link) => !!document.getElementById(link.getAttribute('href')!.slice(1)))
			);
		expect(targets).toHaveLength(6);
		expect(targets.every(Boolean)).toBe(true);
		await exported.close();
	}
});

test('1052: a footnote mark in an image description stays text', async ({ page }) => {
	await note(
		page,
		`![Chart[^1]](data:image/png;base64,${png.toString('base64')})\n\n[^1]: Source.\n`
	);
	const exported = await page.context().newPage();
	await exported.setContent(await exportHtml(page));
	await expect(exported.locator('img')).toHaveAttribute('alt', 'Chart[^1]');
	await expect(exported.locator('.footnotes')).toHaveCount(0);
	await exported.close();
});

test('1053: a broken wiki link is marked until its target exists', async ({ page }) => {
	await seedFiles(page, [
		{ name: 'present', content: '# Present\n' },
		{ name: 'source', content: 'Go [[present]] and [[absent]].\n' }
	]);
	await page.locator('button[data-mode="read"]').click();
	const broken = page.locator('.mdsh-preview a[data-mdsh-wiki="absent"]');
	const valid = page.locator('.mdsh-preview a[data-mdsh-wiki="present"]');
	await expect(broken).toHaveClass(/wiki-link-missing/);
	await expect(broken).toHaveAccessibleDescription('Aucun document pour ce lien');
	await expect(broken).toHaveCSS('text-decoration-style', 'wavy');
	await expect(valid).not.toHaveClass(/wiki-link-missing/);
	await expect(valid).toHaveAccessibleDescription('');
	// Following the link creates the target. The source note then shows no mark.
	await broken.click();
	await expect(page.locator('input[aria-label^="Nom du fichier"]')).toHaveValue('absent');
	await page
		.locator('aside')
		.getByRole('button', { name: /^source/ })
		.first()
		.click();
	await page.locator('button[data-mode="read"]').click();
	await expect(broken).toBeVisible();
	await expect(broken).not.toHaveClass(/wiki-link-missing/);
});

test('1054: blocked, missing and failed images have their own messages', async ({ page }) => {
	let loads = 0;
	await page.route('https://images-test.invalid/ok.png', (route) => {
		loads++;
		return route.fulfill({
			body: png,
			contentType: 'image/png',
			headers: { 'Access-Control-Allow-Origin': '*' }
		});
	});
	await note(page, '');
	await read(
		page,
		[
			'![Remote chart](https://images-test.invalid/ok.png)',
			'![Local chart](images/absent.png)',
			'![Broken chart](data:image/png;base64,AAAA)',
			`![Dead chart](${DEAD})`
		].join('\n\n')
	);
	const states = page.locator('.mdsh-preview .mdsh-image-state');
	await expect(states).toHaveCount(4);
	const state = (alt: string) => states.filter({ hasText: alt });
	await expect(state('Remote chart')).toContainText('Image distante bloquée');
	await expect(state('Local chart')).toContainText('Image introuvable');
	await expect(state('Broken chart')).toContainText('Échec du chargement');
	expect(loads).toBe(0);
	for (const box of await states.evaluateAll((nodes) =>
		nodes.map((node) => node.getBoundingClientRect().toJSON() as DOMRect)
	)) {
		expect(box.width).toBeGreaterThanOrEqual(200);
		expect(box.height).toBeGreaterThanOrEqual(72);
	}
	await state('Dead chart').getByRole('button', { name: 'Télécharger cette image' }).click();
	await expect(state('Dead chart')).toContainText('Échec du chargement');
	expect(loads).toBe(0);
	await state('Remote chart').getByRole('button', { name: 'Télécharger cette image' }).click();
	await expect(page.locator('.mdsh-preview img[alt="Remote chart"]')).toHaveJSProperty(
		'naturalWidth',
		1
	);
	expect(loads).toBe(1);
	await expect(states).toHaveCount(3);
});

for (const format of ['HTML', 'PDF'] as const) {
	test(`1040: a failed image can be left out of the ${format} export`, async ({
		page
	}, testInfo) => {
		await note(page, `# Report\n\nBefore.\n\n![Dead diagram](${DEAD})\n\nAfter.\n`);
		if (format === 'PDF') await capturePrint(page);
		const downloads: string[] = [];
		page.on('download', (download) => downloads.push(download.suggestedFilename()));
		const start = async () => {
			await runCommand(page, `Exporter en ${format}`);
			await page
				.getByRole('dialog', { name: 'Incorporer les images externes ?' })
				.getByRole('button', { name: 'Autoriser et exporter' })
				.click();
			return page.getByRole('dialog', { name: 'Images non préparées' });
		};
		const first = await start();
		await expect(first).toContainText(DEAD);
		await first.getByRole('button', { name: 'Annuler' }).click();
		await expect(first).toBeHidden();
		expect(downloads).toEqual([]);
		expect(await printed(page)).toBe('');

		const second = await start();
		const downloading = format === 'HTML' ? page.waitForEvent('download') : null;
		await second.getByRole('button', { name: 'Continuer sans ces images' }).click();
		let output: string;
		if (downloading) output = await readFile(await (await downloading).path(), 'utf8');
		else {
			await expect.poll(() => printed(page)).toContain('After.');
			output = await printed(page);
		}
		expect(output).toContain('Dead diagram');
		expect(output).not.toContain('images-test.invalid');
		expect(output).toMatch(/Before\.[\s\S]*class="mdsh-image-omitted">Dead diagram<[\s\S]*After\./);
		await testInfo.attach(`export-${format}`, { body: output, contentType: 'text/html' });
	});
}

for (const width of [1470, 390]) {
	test(`1050: table words stay whole at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await note(page, '');
		const long = `https://example.com/${'segment-'.repeat(30)}end`;
		await read(
			page,
			[
				'| Colonne une | Colonne deux | Colonne trois | Colonne quatre | Colonne cinq | Adresse |',
				'| - | - | - | - | - | - |',
				`| a | b | c | d | e | ${long} |`,
				'',
				`| ${Array.from({ length: 14 }, (_, i) => `Internationalisation${i}`).join(' | ')} |`,
				`| ${Array.from({ length: 14 }, () => '-').join(' | ')} |`,
				''
			].join('\n')
		);
		const preview = page.locator('.mdsh-preview');
		await expect(preview.locator('table')).toHaveCount(2);
		// A word is whole when its text occupies one line.
		const broken = () =>
			preview.locator('th').evaluateAll((cells) =>
				cells.flatMap((cell) => {
					const text = cell.firstChild!;
					return [...(text.textContent ?? '').matchAll(/\S+/g)]
						.filter((word) => {
							const range = document.createRange();
							range.setStart(text, word.index);
							range.setEnd(text, word.index + word[0].length);
							return range.getClientRects().length > 1;
						})
						.map((word) => word[0]);
				})
			);
		await expect.poll(broken).toEqual([]);
		// The page does not scroll sideways. A wide table scrolls on its own.
		await expect
			.poll(() =>
				page.locator('.mdsh-read').evaluate((node) => node.scrollWidth - node.clientWidth)
			)
			.toBeLessThanOrEqual(0);
		const wide = preview.locator('table').nth(1);
		await expect
			.poll(() => wide.evaluate((table) => table.scrollWidth > table.clientWidth))
			.toBe(true);
	});
}

for (const format of ['HTML', 'PDF'] as const) {
	test(`1050: table words stay whole in the ${format} export`, async ({ page }, testInfo) => {
		const long = `https://example.com/${'segment-'.repeat(30)}end`;
		await note(
			page,
			[
				'| Colonne une | Colonne deux | Colonne trois | Colonne quatre | Colonne cinq | Adresse |',
				'| - | - | - | - | - | - |',
				`| a | b | c | d | e | ${long} |`,
				'',
				`| ${Array.from({ length: 14 }, (_, i) => `Internationalisation${i}`).join(' | ')} |`,
				`| ${Array.from({ length: 14 }, () => '-').join(' | ')} |`,
				''
			].join('\n')
		);
		let output: string;
		if (format === 'HTML') output = await exportHtml(page);
		else {
			await capturePrint(page);
			await runCommand(page, 'Exporter en PDF');
			await expect.poll(() => printed(page)).toContain('Adresse');
			output = await printed(page);
		}
		const exported = await page.context().newPage();
		await exported.goto('/manifest.webmanifest');
		await exported.setContent(output);
		if (format === 'PDF') await exported.emulateMedia({ media: 'print' });
		// The text width of a printed A4 page, a desktop window and a phone.
		for (const width of format === 'PDF' ? [673] : [1280, 800, 390]) {
			await exported.setViewportSize({ width, height: 900 });
			// The cell padding of 14 columns alone is wider than a phone.
			if (width < 600)
				await exported
					.locator('table')
					.nth(1)
					.evaluate((table) => table.remove());
			const result = await exported.evaluate(() => ({
				overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
				broken: [...document.querySelector('table')!.querySelectorAll('th')].flatMap((cell) => {
					const text = cell.firstChild!;
					return [...(text.textContent ?? '').matchAll(/\S+/g)]
						.filter((word) => {
							const range = document.createRange();
							range.setStart(text, word.index);
							range.setEnd(text, word.index + word[0].length);
							return range.getClientRects().length > 1;
						})
						.map((word) => word[0]);
				})
			}));
			expect(result.overflow, `page width at ${width}`).toBeLessThanOrEqual(0);
			// A phone is too narrow for six whole headers, and the page cannot scroll.
			if (width > 600) expect(result.broken, `words at ${width}`).toEqual([]);
			await testInfo.attach(`table-${format}-${width}`, {
				body: await exported.screenshot({ fullPage: true }),
				contentType: 'image/png'
			});
		}
		await exported.close();
	});
}

test('1052: alert titles follow a language change in Read mode', async ({ page }) => {
	await note(page, '> [!WARNING]\n> Body.\n');
	await page.locator('button[data-mode="read"]').click();
	const title = page.locator('.mdsh-preview .mdsh-alert-title');
	await expect(title).toHaveText('Avertissement');
	await page.keyboard.press('Control+,');
	const settings = page.getByRole('dialog', { name: 'Réglages', exact: true });
	await settings.getByRole('button', { name: 'English', exact: true }).click();
	await expect(title).toHaveText('Warning');
});
