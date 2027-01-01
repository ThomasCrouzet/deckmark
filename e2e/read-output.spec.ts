// Read mode and exports: issues 1040, 1041, 1050, 1052, 1053 and 1054.
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { openPalette, resetAppState, seedFiles, writeSourceContent } from './helpers';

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
