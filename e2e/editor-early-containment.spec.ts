import { expect, test, type Page } from '@playwright/test';
import { resetAppState } from './helpers';

// Issue #993: the early gate sets the long-document class from a linear source
// scan before the ProseMirror root connects, so the mount-time layout reads
// stay cheap on a large note. These cases prove the class state at the connect
// itself, with no wall clock: present for a note that needs containment and
// absent for one that does not. The rendered check after the mount stays the
// authority, so the class also keeps or loses its place after the connect.

const noteId = 'early-containment';

/** Many small blocks under the source threshold and over the block budget. */
function manyParagraphs(paragraphs: number): string {
	return `${Array.from(
		{ length: paragraphs },
		(_, index) => `Short paragraph ${index} keeps one measured line of text.`
	).join('\n\n')}\n`;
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
});
