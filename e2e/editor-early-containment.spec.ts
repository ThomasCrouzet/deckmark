import { expect, test, type Page } from '@playwright/test';
import { largeNote } from '../scripts/benchmark-fixtures/corpus.mjs';
import { resetAppState } from './helpers';

// Issue #993: the early gate sets the long-document class from a linear source
// scan before the ProseMirror root connects, so the mount-time layout reads
// stay cheap on a large note. These cases prove the class state at the connect
// itself, with no wall clock: present for a note that needs containment and
// absent for one that does not. The rendered check after the mount stays the
// authority, so the class also keeps or loses its place after the connect.
// Gate scope: Chromium engines only, because the app sets no early class on
// Gecko and Apple WebKit and the firefox and webkit projects of
// playwright.config.ts match explicit spec lists that omit this file.

const noteId = 'early-containment';

/** Many small blocks under the source threshold and over the block budget. */
function manyParagraphs(paragraphs: number): string {
	return `${Array.from(
		{ length: paragraphs },
		(_, index) => `Short paragraph ${index} keeps one measured line of text.`
	).join('\n\n')}\n`;
}

/** One wide table whose rows have no leading pipe, over the element budget. */
function wideTable(rows: number): string {
	const row = (label: string) =>
		Array.from({ length: 6 }, (_, column) => `${label}${column}`).join(' | ');
	const body = Array.from({ length: rows }, (_, index) => row(`r${index}c`));
	return `${[row('Head '), Array(6).fill('---').join(' | '), ...body].join('\n')}\n`;
}

/** Plain prose under every threshold, with a very small rendered tree. */
function longProse(bytes: number): string {
	const sentence =
		'A shared note keeps the same words in every run so a measurement stays comparable. The paragraph is long enough to keep the block count low. ';
	let content = '# Long prose note\n\n';
	let index = 0;
	while (content.length < bytes) {
		content += `${sentence.repeat(3)}\n\n`;
		index += 1;
		if (index % 40 === 0) content += `## Section ${index}\n\n`;
	}
	return content;
}

async function seedNote(page: Page, content: string, id = noteId) {
	await page.evaluate(
		async ({ id: rowId, source }) => {
			await new Promise<void>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const transaction = database.transaction('drafts', 'readwrite');
					transaction.objectStore('drafts').put({
						id: rowId,
						name: `${rowId}.md`,
						content: source,
						createdAt: 1_700_000_000_000,
						updatedAt: 1_700_000_000_000,
						order: 0,
						open: true
					});
					transaction.oncomplete = () => {
						database.close();
						resolve();
					};
					transaction.onerror = () => reject(transaction.error);
				};
			});
			localStorage.setItem('mdsh:activeId', rowId);
			localStorage.setItem('mdsh:mode', 'source');
		},
		{ id, source: content }
	);
}

/**
 * Installs a page observer that records the class state of the editor host at
 * the moment the ProseMirror root connects. The init script runs before the
 * application scripts on every navigation, so the record describes the connect
 * itself and not a later poll.
 */
async function watchConnectClass(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const state = window as unknown as { __connectClass: boolean | null };
		state.__connectClass = null;
		const record = () => {
			if (state.__connectClass !== null) return;
			const root = document.querySelector('.mdsh-editor .ProseMirror');
			if (!root) return;
			const host = root.closest('.mdsh-editor');
			state.__connectClass = host?.classList.contains('mdsh-long-document') ?? null;
		};
		new MutationObserver(record).observe(document, { childList: true, subtree: true });
	});
}

async function connectClass(page: Page): Promise<boolean | null> {
	return page.evaluate(
		() => (window as unknown as { __connectClass: boolean | null }).__connectClass
	);
}

async function openVisualEditor(page: Page) {
	await page.locator('[data-mode=wysiwyg]').click();
	const dialog = page.getByRole('dialog', {
		name: /Render this large document|Afficher ce document volumineux/
	});
	await dialog.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {});
	if (await dialog.isVisible().catch(() => false)) {
		await dialog.getByRole('button', { name: /Render document|Afficher ce document/ }).click();
	}
	await expect(page.locator('.ProseMirror')).toHaveAttribute('contenteditable', 'true', {
		timeout: 180_000
	});
}

/** The stored draft row of the seeded note, read back from IndexedDB. */
interface DraftRow {
	id: string;
	content: string;
	updatedAt: number;
}

async function readDraft(page: Page, id = noteId): Promise<DraftRow | null> {
	return page.evaluate(
		(rowId) =>
			new Promise<DraftRow | null>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const get = database.transaction('drafts', 'readonly').objectStore('drafts').get(rowId);
					get.onsuccess = () => {
						database.close();
						resolve((get.result as DraftRow | undefined) ?? null);
					};
					get.onerror = () => reject(get.error);
				};
			}),
		id
	);
}

/** Waits until the containment pass has written its measured rules. */
async function waitForContainmentSheet(page: Page): Promise<void> {
	await expect
		.poll(
			() =>
				page.evaluate(() => {
					const sheet = document.querySelector('style[data-mdsh-containment]');
					return sheet?.textContent?.length ?? 0;
				}),
			{ timeout: 60_000 }
		)
		.toBeGreaterThan(0);
}

/**
 * Counts the style records that reach the MutationObserver of ProseMirror.
 * The init script wraps the constructor before the application scripts run,
 * so the observer that ProseMirror builds on its root is wrapped too. A
 * record counts when its old value names `content-visibility`, the property
 * that the containment sample writes and removes on the sampled blocks.
 */
async function watchPassRecords(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const state = window as unknown as { __pmStyleRecords: number };
		state.__pmStyleRecords = 0;
		const Original = window.MutationObserver;
		window.MutationObserver = function (callback: MutationCallback) {
			const observer = new Original((records, instance) => {
				const target = (instance as unknown as { __mdshTarget?: unknown }).__mdshTarget;
				if (target instanceof Element && target.classList.contains('ProseMirror')) {
					for (const record of records) {
						if (
							record.type === 'attributes' &&
							record.attributeName === 'style' &&
							typeof record.oldValue === 'string' &&
							record.oldValue.includes('content-visibility')
						) {
							state.__pmStyleRecords += 1;
						}
					}
				}
				callback(records, instance);
			});
			const observe = observer.observe.bind(observer);
			observer.observe = (target: Node, options?: MutationObserverInit) => {
				(observer as unknown as { __mdshTarget?: unknown }).__mdshTarget = target;
				observe(target, options);
			};
			return observer;
		} as unknown as typeof MutationObserver;
		window.MutationObserver.prototype = Original.prototype;
	});
}

async function passRecords(page: Page): Promise<number> {
	return page.evaluate(() => (window as unknown as { __pmStyleRecords: number }).__pmStyleRecords);
}

/**
 * Captures the top-level blocks of the ProseMirror root on the first frame
 * that shows them. The callback re-registers itself every frame, so it was
 * registered before the mount task that schedules the containment pass and
 * runs first in its frame: the capture reads the tree before the pass writes
 * anything.
 */
async function watchBlockIdentity(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const state = window as unknown as { __blocksBefore: Element[] | null };
		state.__blocksBefore = null;
		const capture = () => {
			if (state.__blocksBefore) return;
			const root = document.querySelector('.mdsh-editor .ProseMirror');
			if (!root || root.children.length === 0) {
				requestAnimationFrame(capture);
				return;
			}
			state.__blocksBefore = Array.from(root.children);
		};
		requestAnimationFrame(capture);
	});
}

test.describe('early containment gate', () => {
	test('sets the class before the root connects for a note that needs it', async ({ page }) => {
		test.setTimeout(240_000);
		const fixture = manyParagraphs(900);
		expect(fixture.length).toBeLessThan(256 * 1024);
		await resetAppState(page, { mode: 'source' });
		await watchConnectClass(page);
		await seedNote(page, fixture);
		await page.reload();
		await openVisualEditor(page);
		expect(
			await connectClass(page),
			'the class is on the host when the ProseMirror root connects'
		).toBe(true);
		// The rendered check agrees with the scan and keeps the class.
		await expect(page.locator('.mdsh-editor')).toHaveClass(/mdsh-long-document/);
	});

	test('sets the class before the root connects for a table without leading pipes', async ({
		page
	}) => {
		test.setTimeout(240_000);
		const fixture = wideTable(700);
		expect(fixture.length).toBeLessThan(256 * 1024);
		await resetAppState(page, { mode: 'source' });
		await watchConnectClass(page);
		await seedNote(page, fixture);
		await page.reload();
		await openVisualEditor(page);
		expect(
			await connectClass(page),
			'the class is on the host when the ProseMirror root connects'
		).toBe(true);
		await expect(page.locator('.mdsh-editor')).toHaveClass(/mdsh-long-document/);
	});

	test('keeps the class off at the connect for a note that does not need it', async ({ page }) => {
		test.setTimeout(240_000);
		const fixture = longProse(16 * 1024);
		await resetAppState(page, { mode: 'source' });
		await watchConnectClass(page);
		await seedNote(page, fixture);
		await page.reload();
		await openVisualEditor(page);
		expect(
			await connectClass(page),
			'no class on the host when the ProseMirror root connects'
		).toBe(false);
		await page.waitForTimeout(700);
		await expect(page.locator('.mdsh-editor')).not.toHaveClass(/mdsh-long-document/);
	});

	test('delivers no style record of the sample pass to the ProseMirror observer', async ({
		page
	}) => {
		test.setTimeout(240_000);
		const fixture = manyParagraphs(900);
		await resetAppState(page, { mode: 'source' });
		await watchPassRecords(page);
		await seedNote(page, fixture);
		await page.reload();
		await openVisualEditor(page);
		await waitForContainmentSheet(page);
		// The pass has run and its observer flush has had its microtask. The
		// sample writes and removes `content-visibility` on every sampled
		// block; none of those writes may reach the observer of ProseMirror.
		expect(
			await passRecords(page),
			'the ProseMirror observer sees no style record of the pass'
		).toBe(0);
	});

	test('keeps the same block nodes across the containment pass', async ({ page }) => {
		test.setTimeout(300_000);
		const fixture = largeNote();
		await resetAppState(page, { mode: 'source' });
		await watchBlockIdentity(page);
		await seedNote(page, fixture);
		await page.reload();
		await openVisualEditor(page);
		const captured = await page.evaluate(
			() => (window as unknown as { __blocksBefore: Element[] | null }).__blocksBefore?.length ?? 0
		);
		expect(captured, 'the block capture ran before the pass').toBeGreaterThan(0);
		await waitForContainmentSheet(page);
		const identical = await page.evaluate(() => {
			const before =
				(window as unknown as { __blocksBefore: Element[] | null }).__blocksBefore ?? [];
			const root = document.querySelector('.mdsh-editor .ProseMirror');
			if (!root || root.children.length !== before.length) return false;
			return before.every((node, index) => root.children[index] === node);
		});
		expect(identical, 'every top-level block keeps its DOM node across the containment pass').toBe(
			true
		);
	});

	test('keeps a letter typed right after the mount in the source', async ({ page }) => {
		test.setTimeout(240_000);
		const fixture = manyParagraphs(900);
		await resetAppState(page, { mode: 'source' });
		await seedNote(page, fixture);
		await page.reload();
		await openVisualEditor(page);
		// The mount focuses the editor with the caret at the end of the note.
		await page.keyboard.type('z');
		// The save starts 400 ms after the edit and writes to IndexedDB, so poll
		// the stored row: exactly one letter was added.
		await expect
			.poll(async () => (await readDraft(page))?.content.length ?? 0, { timeout: 30_000 })
			.toBe(fixture.length + 1);
		const stored = await readDraft(page);
		expect(stored?.content.replace('z', ''), 'the letter stands in the source').toBe(fixture);
	});

	test('changes nothing on Ctrl+Z with no edit and leaves the note unmodified', async ({
		page
	}) => {
		test.setTimeout(240_000);
		const fixture = manyParagraphs(900);
		await resetAppState(page, { mode: 'source' });
		await seedNote(page, fixture);
		await page.reload();
		await openVisualEditor(page);
		await waitForContainmentSheet(page);
		// Wait past the 400 ms save delay: the mount and its pass must not
		// mark the note modified or start a save. A poll cannot prove an absence,
		// so this wait bounds the check.
		await page.waitForTimeout(800);
		const before = await readDraft(page);
		expect(before?.content, 'the mount leaves the stored source untouched').toBe(fixture);
		expect(before?.updatedAt, 'the mount starts no save').toBe(1_700_000_000_000);
		await page.keyboard.press('Control+z');
		await page.waitForTimeout(800);
		const after = await readDraft(page);
		expect(after?.content, 'Ctrl+Z with no edit changes nothing').toBe(fixture);
		expect(after?.updatedAt, 'Ctrl+Z with no edit starts no save').toBe(1_700_000_000_000);
	});
});
