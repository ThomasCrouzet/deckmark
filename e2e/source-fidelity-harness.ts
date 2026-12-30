import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { exportFromToolbar, openPalette } from './helpers';
import type { SourceFidelityCounts } from '../src/lib/source-fidelity-diagnostics';

const counterKey = 'deckmark:source-fidelity-paths';
const previousCounts = new WeakMap<Page, SourceFidelityCounts>();

export async function installFidelityCounters(page: Page) {
	await page.addInitScript((key) => {
		window.addEventListener('deckmark:source-fidelity', (event) => {
			const path = (event as CustomEvent<string>).detail;
			if (!['fastPath', 'blockFallback', 'fullSerializer'].includes(path))
				throw new Error(`Unknown source fidelity path: ${path}`);
			const counts = JSON.parse(
				sessionStorage.getItem(key) ?? '{"fastPath":0,"blockFallback":0,"fullSerializer":0}'
			);
			counts[path]++;
			sessionStorage.setItem(key, JSON.stringify(counts));
		});
	}, counterKey);
}

export async function readFidelityCounters(page: Page): Promise<SourceFidelityCounts> {
	return page.evaluate(
		(key) =>
			JSON.parse(
				sessionStorage.getItem(key) ?? '{"fastPath":0,"blockFallback":0,"fullSerializer":0}'
			),
		counterKey
	);
}

export async function selectText(page: Page, editor: Locator, before: string) {
	await expect(editor).toBeVisible({ timeout: 30_000 });
	// Focus first and wait for the editor to finish its focus update. On
	// focus, CodeMirror schedules an update 10 ms later that writes its own
	// selection to the DOM, and ProseMirror does the same. A range set before
	// that update can be replaced by the stored caret (#973). The update
	// starts only on a focus event. When the editor already holds the focus,
	// focus() sends no event and the editor can have removed its focus class
	// on a later update, so there is nothing to wait for.
	const focusMoves = await editor.evaluate((root) => !root.contains(document.activeElement));
	if (focusMoves) {
		await editor.evaluate((root) => (root as HTMLElement).focus());
		await expect
			.poll(() =>
				editor.evaluate((root) =>
					root.classList.contains('ProseMirror')
						? root.classList.contains('ProseMirror-focused')
						: Boolean(root.closest('.cm-editor')?.classList.contains('cm-focused'))
				)
			)
			.toBe(true);
	}
	await editor.evaluate((root, text) => {
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		const nodes: { node: Node; from: number; to: number }[] = [];
		let content = '';
		let node: Node | null;
		while ((node = walker.nextNode())) {
			const from = content.length;
			content += node.textContent;
			nodes.push({ node, from, to: content.length });
		}
		const index = content.indexOf(text);
		if (index < 0) throw new Error(`Sentence not found: ${text}`);
		const first = nodes.find(({ from, to }) => from <= index && to > index)!;
		const last = nodes.find(
			({ from, to }) => from < index + text.length && to >= index + text.length
		)!;
		const range = document.createRange();
		range.setStart(first.node, index - first.from);
		range.setEnd(last.node, index + text.length - last.from);
		(root as HTMLElement).focus();
		const selection = window.getSelection()!;
		selection.removeAllRanges();
		selection.addRange(range);
	}, before);
	// Let the browser deliver selectionchange before the first key event.
	await page.evaluate(
		() =>
			new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
			)
	);
	await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(before);
}

export async function editSentence(page: Page, before: string, after: string, paste = false) {
	const editor = page.locator('.ProseMirror');
	await selectText(page, editor, before);
	if (!after) await page.keyboard.press('Backspace');
	else if (paste) await page.keyboard.insertText(after);
	else await page.keyboard.type(after);
	await expect(editor).toContainText(after);
}

/**
 * Put the caret exactly before the first character of `text` so a key press
 * splits the block at that point. A range selection collapses to its start.
 */
export async function placeCaretBefore(page: Page, text: string) {
	const editor = page.locator('.ProseMirror');
	await selectText(page, editor, text);
	await page.keyboard.press('ArrowLeft');
	await expect
		.poll(() => page.evaluate(() => window.getSelection()?.isCollapsed ?? false))
		.toBe(true);
}

export async function exportSource(
	page: Page,
	name?: string,
	paletteTimeout = 5_000
): Promise<string> {
	await openPalette(page, paletteTimeout);
	await page.getByRole('dialog').getByRole('combobox').fill('Exporter tous les fichiers (ZIP)');
	const download = page.waitForEvent('download');
	await page.keyboard.press('Enter');
	const chunks: Buffer[] = [];
	for await (const chunk of (await (await download).createReadStream())!) chunks.push(chunk);
	const zip = await (await import('jszip')).default.loadAsync(Buffer.concat(chunks));
	const file = name
		? zip.file(name)!
		: Object.values(zip.files).find((file) => file.name.endsWith('.md'))!;
	return file.async('string');
}

/**
 * Download the active document from the toolbar and return its exact text. The
 * download name must equal `name`, so the export cannot silently switch to
 * another document. This path skips the all-files ZIP of exportSource, which a
 * test that checks one document does not need (#977).
 */
export async function exportActiveSource(page: Page, name: string): Promise<string> {
	const downloadPromise = page.waitForEvent('download');
	await exportFromToolbar(page);
	const download = await downloadPromise;
	expect(download.suggestedFilename(), 'The toolbar export must download the active document').toBe(
		name
	);
	const chunks: Buffer[] = [];
	for await (const chunk of (await download.createReadStream())!) chunks.push(chunk);
	return Buffer.concat(chunks).toString('utf8');
}

export async function recordFidelity(
	info: TestInfo,
	page: Page,
	id: string,
	source: string,
	expected: string,
	actual: string
) {
	const current = await readFidelityCounters(page);
	const previous = previousCounts.get(page) ?? { fastPath: 0, blockFallback: 0, fullSerializer: 0 };
	const pathCounts: SourceFidelityCounts = {
		fastPath: current.fastPath - previous.fastPath,
		blockFallback: current.blockFallback - previous.blockFallback,
		fullSerializer: current.fullSerializer - previous.fullSerializer
	};
	previousCounts.set(page, current);
	const directory = await mkdtemp(join(tmpdir(), 'deckmark-fidelity-'));
	let diff: string;
	let extraDiff: string;
	try {
		for (const [name, value] of Object.entries({ source, expected, actual })) {
			await writeFile(join(directory, `${name}.md`), value);
			await info.attach(`${id}-${name}.md`, { body: value, contentType: 'text/markdown' });
		}
		const compare = (before: string, after: string) => {
			try {
				return execFileSync('git', ['diff', '--no-index', '--no-ext-diff', '--', before, after], {
					cwd: directory,
					encoding: 'utf8'
				});
			} catch (error) {
				if ((error as { status: number }).status !== 1) throw error;
				return (error as { stdout: string }).stdout;
			}
		};
		diff = compare('source.md', 'actual.md');
		extraDiff = compare('expected.md', 'actual.md');
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
	const count = (diff: string, marker: string) => {
		let inHunk = false;
		let count = 0;
		for (const line of diff.split('\n')) {
			if (line.startsWith('@@ ')) inHunk = true;
			else if (inHunk && line.startsWith(marker)) count++;
		}
		return count;
	};
	await info.attach(`${id}-git.diff`, { body: diff, contentType: 'text/plain' });
	await info.attach(`${id}-unexpected.diff`, { body: extraDiff, contentType: 'text/plain' });
	await info.attach(`${id}-metrics.json`, {
		body: JSON.stringify(
			{
				...info.config.metadata,
				repeatCommand: `E2E_PORT=4287 npm run test:e2e -- source-fidelity.spec.ts --project=${info.project.name} --workers=1`,
				browser: info.project.name,
				browserVersion: page.context().browser()?.version(),
				fixture: id,
				pathCounts,
				sha256: Object.fromEntries(
					Object.entries({ source, expected, actual }).map(([name, value]) => [
						name,
						createHash('sha256').update(value).digest('hex')
					])
				),
				changedLines: { added: count(diff, '+'), removed: count(diff, '-') },
				unexpectedLines: { added: count(extraDiff, '+'), removed: count(extraDiff, '-') },
				exact: actual === expected
			},
			null,
			2
		),
		contentType: 'application/json'
	});
	expect(actual, `Unexpected source changes in ${id}; see the attached Git diff`).toBe(expected);
}

export async function importSource(page: Page, source: string, name = 'fidelity') {
	await importSources(page, [{ name, content: source }]);
}

/**
 * Import several Markdown files in one file-input change, then close the single
 * import report. One report cycle costs one wait and one click, so a test that
 * needs two documents pays it once instead of twice (#977). The last imported
 * file stays active.
 */
export async function importSources(page: Page, files: { name: string; content: string }[]) {
	await page.locator('input[type=file][accept*="text/markdown"]').setInputFiles(
		files.map(({ name, content }) => ({
			name: `${name}.md`,
			mimeType: 'text/markdown',
			buffer: Buffer.from(content)
		}))
	);
	const closeReport = page.getByRole('button', { name: 'Fermer le bilan d’import', exact: true });
	await expect(closeReport).toBeVisible();
	// The report dismisses itself after six seconds. Activate the visible button
	// directly so a busy CI worker cannot lose Playwright's stability check to
	// that timer.
	await closeReport.evaluate((button) => (button as HTMLButtonElement).click());
}

export async function editCodeLine(
	page: Page,
	before: string,
	after: string,
	selector = '.cm-content'
) {
	const editor = page.locator(selector).filter({ hasText: before }).first();
	await selectText(page, editor, before);
	await page.keyboard.type(after);
}
