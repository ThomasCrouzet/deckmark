import { expect, test, type Page } from '@playwright/test';
import { createFirstFile, resetAppState, writeSourceContent } from './helpers';

/**
 * Shell scroll lock (DeckMark 4.0.0 macOS report).
 *
 * The owner saw the whole window content move up under the macOS title bar:
 * the top bar went partly or fully out of view and an empty band stayed below
 * the status bar. The shell and the root had `overflow: hidden`. That value
 * stops user scrolling but keeps a scroll container, so scrollIntoView,
 * focus() without preventScroll and the WebKit caret reveal can move it when
 * some content is taller than the window.
 *
 * The macOS trigger does not occur in Linux WebKit or Chromium. The first test
 * makes the failure class: it adds content that is taller than the window,
 * then runs the script scrolls that the app uses. The second test runs the
 * reported workflow: a long note with a long line in split view, outline
 * jumps, a search jump and typing at the end of the long line. The third test
 * runs the first report: Edit mode on a temporary copy. The second and third
 * tests also require that no content in the shell or the root is taller than
 * the window, because the shell now cuts such content at the bottom.
 *
 * Run with E2E_EDITION=desktop against a desktop edition build to check the
 * desktop edition. The native bridge gets empty answers, as in
 * keyboard-settings.spec.ts.
 */
const desktopEdition =
	(globalThis as { process?: { env?: Record<string, string> } }).process?.env?.E2E_EDITION ===
	'desktop';

const SIZES = [
	{ width: 1288, height: 760 },
	{ width: 1440, height: 900 }
];

async function installDesktopBridge(page: Page) {
	await page.addInitScript(() => {
		Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
			value: { unregisterListener: () => {} }
		});
		let nextCallback = 0;
		Object.defineProperty(window, '__TAURI_INTERNALS__', {
			value: {
				transformCallback: () => ++nextCallback,
				invoke: async (command: string) => {
					if (command === 'desktop_capture_status') return { registered: false, shortcut: null };
					if (command === 'take_pending_open_paths')
						return { grants: [], rejected: [], remaining: 0 };
					if (command === 'vault_status') return false;
					return null;
				}
			}
		});
	});
}

interface ShellOffsets {
	root: number;
	body: number;
	shell: number;
	ancestors: number;
	toolbarTop: number;
}

function readOffsets(page: Page): Promise<ShellOffsets> {
	return page.evaluate(() => {
		const toolbar = document.getElementById('app-toolbar');
		const shell = document.querySelector<HTMLElement>('.mdsh-shell');
		let ancestors = 0;
		for (let node = toolbar?.parentElement; node; node = node.parentElement) {
			ancestors += Math.abs(node.scrollTop) + Math.abs(node.scrollLeft);
		}
		return {
			root: document.scrollingElement?.scrollTop ?? -1,
			body: document.body.scrollTop,
			shell: shell?.scrollTop ?? -1,
			ancestors,
			toolbarTop: toolbar ? Math.round(toolbar.getBoundingClientRect().top) : -1
		};
	});
}

const AT_ORIGIN: ShellOffsets = { root: 0, body: 0, shell: 0, ancestors: 0, toolbarTop: 0 };

async function expectShellAtOrigin(page: Page, step: string) {
	// The root reset runs on the scroll event, so poll for one frame or two.
	// On a failure, compare once more to show the measured offsets.
	try {
		await expect.poll(() => readOffsets(page), { timeout: 2_000 }).toEqual(AT_ORIGIN);
	} catch {
		expect(await readOffsets(page), step).toEqual(AT_ORIGIN);
	}
}

test.beforeEach(async ({ page }) => {
	if (desktopEdition) await installDesktopBridge(page);
});

for (const size of SIZES) {
	test(`content taller than the window does not move the shell (${size.width}x${size.height})`, async ({
		page
	}) => {
		await page.setViewportSize(size);
		await resetAppState(page);
		await createFirstFile(page);
		await writeSourceContent(page, '# Note\n\nText.\n');
		await expectShellAtOrigin(page, 'after load');

		// Content in the shell that is taller than the window, with a control
		// at its end. A layout defect or a measured size that differs on one
		// engine gives the same tree.
		await page.evaluate(() => {
			const block = document.createElement('div');
			block.dataset.testid = 'overflow-probe';
			block.style.cssText = 'flex: none; height: 900px; display: flex; align-items: flex-end;';
			const button = document.createElement('button');
			button.type = 'button';
			button.textContent = 'probe';
			block.appendChild(button);
			document.querySelector('.mdsh-workspace')?.appendChild(block);
		});
		const probe = page.getByTestId('overflow-probe');

		await probe.evaluate((node) => node.scrollIntoView({ block: 'end' }));
		await expectShellAtOrigin(page, 'after scrollIntoView on overflow content');

		await probe.locator('button').evaluate((node) => (node as HTMLElement).focus());
		await expectShellAtOrigin(page, 'after focus() without preventScroll');

		await page.evaluate(() => {
			const shell = document.querySelector<HTMLElement>('.mdsh-shell');
			if (shell) shell.scrollTop = 48;
		});
		await expectShellAtOrigin(page, 'after a direct shell offset');

		// Content outside the shell that is taller than the window makes the
		// root scrollable. The root must come back to the origin.
		await page.evaluate(() => {
			const block = document.createElement('div');
			block.dataset.testid = 'root-overflow-probe';
			block.style.cssText = 'position: absolute; top: 0; left: 0; width: 1px; height: 2000px;';
			document.body.appendChild(block);
		});
		await page.getByTestId('root-overflow-probe').evaluate((node) => {
			node.scrollIntoView({ block: 'end' });
		});
		await expectShellAtOrigin(page, 'after scrollIntoView on root overflow');
		await page.evaluate(() => {
			if (document.scrollingElement) document.scrollingElement.scrollTop = 48;
		});
		await expectShellAtOrigin(page, 'after a direct root offset');
	});
}

function longNote(): string {
	const lines: string[] = ['# Long note', ''];
	for (let section = 1; section <= 30; section++) {
		lines.push(`## ${section}. Section ${section}`, '');
		for (let paragraph = 0; paragraph < 6; paragraph++) {
			lines.push(`Paragraph ${section}.${paragraph} ` + 'text '.repeat(30), '');
		}
		lines.push(`### ${section}.1 Detail`, '', '* item a', '* item b', '');
	}
	// One physical line above the guard limit shows the long-line state. The
	// note has the size of the reported one: 621 lines, about 280000 characters.
	lines.splice(6, 0, 'LONG ' + 'x'.repeat(250_000), '');
	while (lines.length < 621) lines.push(`Line ${lines.length}`);
	return lines.join('\n');
}

/**
 * The owner window: 1464 x 825 CSS px of web content (the 2x screenshot shows
 * 2928 x 1650 px under the title bar).
 */
const OWNER_WINDOW = { width: 1464, height: 825 };

/**
 * No content in the shell or the root is taller than the window. The shell
 * clips, so an overflow is cut at the bottom and does not move the top bar.
 * `scrollHeight` still reports the clipped content.
 */
async function expectShellFits(page: Page, step: string) {
	const sizes = await page.evaluate(() => {
		const shell = document.querySelector<HTMLElement>('.mdsh-shell');
		const root = document.scrollingElement;
		return {
			shell: shell ? shell.scrollHeight - shell.clientHeight : -1,
			root: root ? root.scrollHeight - root.clientHeight : -1
		};
	});
	expect(sizes, `${step}: shell and root overflow`).toEqual({ shell: 0, root: 0 });
}

async function expectShellSteady(page: Page, step: string) {
	await expectShellAtOrigin(page, step);
	await expectShellFits(page, step);
}

test('a long note in split view keeps the top bar in view', async ({ page }) => {
	test.setTimeout(120_000);
	await page.emulateMedia({ colorScheme: 'dark' });
	await page.setViewportSize(OWNER_WINDOW);
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, longNote());
	await expectShellSteady(page, 'after the long note');
	await expect(page.getByTestId('source-highlight-status')).toBeVisible();

	await page.getByRole('button', { name: 'Afficher l’aperçu' }).click();
	await expect(page.getByTestId('split-view')).toBeVisible();
	await expectShellSteady(page, 'after split view');

	const outline = page.locator('.mdsh-toc-col button, .mdsh-toc-col a');
	await expect(outline.first()).toBeVisible();
	const count = await outline.count();
	for (const index of [Math.min(10, count - 1), count - 1, 0]) {
		await outline.nth(index).click();
		await expectShellSteady(page, `after outline entry ${index}`);
	}

	// The long line is wider than the pane, so click near its start.
	const firstLine = page.locator('.mdsh-split-pane .cm-line').first();
	await firstLine.click({ position: { x: 20, y: 5 } });
	await page.keyboard.press('ControlOrMeta+End');
	await expectShellSteady(page, 'after the document end');
	await page.keyboard.press('ControlOrMeta+Home');
	for (let step = 0; step < 6; step++) await page.keyboard.press('ArrowDown');
	await page.keyboard.press('End');
	await page.keyboard.type('end');
	await expectShellSteady(page, 'after typing at the end of the long line');

	await page.keyboard.press('ControlOrMeta+f');
	await page.keyboard.type('Detail');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	await expectShellSteady(page, 'after a search jump');
	await page.keyboard.press('Escape');

	// A note of this size asks before it opens in Read or Edit.
	const confirmLarge = page.getByRole('button', { name: 'Afficher le document' });
	await page.locator('button[data-mode="read"]').click();
	await confirmLarge.click();
	await expect(page.locator('.mdsh-read').first()).toBeVisible();
	await outline.last().click();
	await expectShellSteady(page, 'after an outline jump in Read');

	// The app asks once per document, so Edit can open without the prompt.
	await page.locator('button[data-mode="wysiwyg"]').click();
	const richEditor = page.locator('.ProseMirror').first();
	await expect(richEditor.or(confirmLarge)).toBeVisible({ timeout: 30_000 });
	if (await confirmLarge.isVisible()) await confirmLarge.click();
	await expect(richEditor).toBeVisible({ timeout: 30_000 });
	await page.locator('.ProseMirror p').last().click();
	await page.keyboard.type(' end');
	await expectShellSteady(page, 'after typing in Edit');

	await page.getByRole('button', { name: 'Afficher/masquer le panneau' }).click();
	await expectShellSteady(page, 'after the sidebar closes');
	await page.getByRole('button', { name: 'Afficher/masquer le panneau' }).click();
	await expectShellSteady(page, 'after the sidebar opens');
});

test('Edit mode on a temporary copy keeps the top bar in view', async ({ page }) => {
	// First report: a disk file open as a temporary copy, Edit mode, sidebar
	// open, a nearly empty note, a 1288 px wide window.
	await page.emulateMedia({ colorScheme: 'dark' });
	await page.setViewportSize({ width: 1288, height: 760 });
	await resetAppState(page, { mode: 'wysiwyg' });
	await page.locator('input[type="file"][accept*=".md"]').setInputFiles({
		name: '_sidebar.md',
		mimeType: 'text/markdown',
		buffer: Buffer.from('# Home\n\n* [Link](a.md)\n')
	});
	await expect(page.locator('#app-toolbar').getByText('Copie temporaire')).toBeVisible();
	const editor = page.locator('.ProseMirror').first();
	await expect(editor).toBeVisible({ timeout: 15_000 });
	await expectShellSteady(page, 'after the import');
	await editor.locator('li').last().click();
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	await page.keyboard.type('New line');
	await expectShellSteady(page, 'after typing');
	await page.getByRole('button', { name: 'Afficher/masquer le panneau' }).click();
	await expectShellSteady(page, 'after the sidebar closes');
	await page.getByRole('button', { name: 'Afficher/masquer le panneau' }).click();
	await expectShellSteady(page, 'after the sidebar opens');
});
