import { expect, test, type Page } from '@playwright/test';
import { openPalette, resetAppState, seedFiles } from './helpers';

// After a reload, only the active tab body is read. The other open tabs stay
// deferred. A close of such a tab must record the closed state and keep the
// exact body in the closed row.

async function openFlags(page: Page): Promise<Record<string, string>> {
	return page.evaluate(
		() =>
			new Promise<Record<string, string>>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const rows = database.transaction('drafts', 'readonly').objectStore('drafts').getAll();
					rows.onsuccess = () => {
						database.close();
						const flags: Record<string, string> = {};
						for (const row of rows.result as { name: string; open?: boolean; content: string }[])
							flags[row.name] = `${row.open === false ? 'closed' : 'open'}: ${row.content}`;
						resolve(flags);
					};
					rows.onerror = () => reject(rows.error);
				};
			})
	);
}

async function reloadApp(page: Page): Promise<void> {
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ timeout: 15_000 });
}

const tabs = (page: Page) => page.locator('#files-panel li');

test('closes a deferred tab after a reload and keeps it closed', async ({ page }, info) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await resetAppState(page);
	await seedFiles(page, [
		{ name: 'Alpha.md', content: '# Alpha body' },
		{ name: 'Beta.md', content: '# Beta body' },
		{ name: 'Gamma.md', content: '# Gamma body' }
	]);
	await expect
		.poll(() => openFlags(page))
		.toEqual({
			'Alpha.md': 'open: # Alpha body',
			'Beta.md': 'open: # Beta body',
			'Gamma.md': 'open: # Gamma body'
		});
	await reloadApp(page);
	await expect(tabs(page)).toHaveCount(3);
	await tabs(page).filter({ hasText: 'Alpha' }).locator('button[aria-label^="Fermer "]').click();
	await expect(tabs(page)).toHaveCount(2);
	await expect
		.poll(() => openFlags(page))
		.toEqual({
			'Alpha.md': 'closed: # Alpha body',
			'Beta.md': 'open: # Beta body',
			'Gamma.md': 'open: # Gamma body'
		});
	await reloadApp(page);
	await expect(tabs(page)).toHaveCount(2);
	await expect(tabs(page).filter({ hasText: 'Alpha' })).toHaveCount(0);
	await info.attach('page-errors.json', {
		body: JSON.stringify(errors, null, 2),
		contentType: 'application/json'
	});
	expect(errors).toEqual([]);
});

// WR1-F7: a workspace switch closes every tab outside the workspace. A
// deferred tab reads its body before its closed row is stored. Reading all
// bodies at once holds every body in memory at the same time, which the
// deferral exists to avoid. The closes read one body at a time, and the
// closed body budget releases the older ones. The case samples the document
// memory probe on every frame and adds the body bytes of the closing notes.
// The total must stay under the budget plus the one body that is read.
test('a workspace switch keeps the deferred bodies under the closed budget', async ({
	page
}, info) => {
	await resetAppState(page);
	// Each body is above the inline body limit, so a reload defers it.
	const body = `# Body\n\n${`Paragraph of a deferred note ${'x'.repeat(150)}\n`.repeat(2000)}`;
	// Import through the app, so every row has its manifest and metadata keys.
	for (let index = 0; index < 8; index += 1) {
		await page.locator('input[type=file][accept*="text/markdown"]').setInputFiles({
			name: `Note ${index}.md`,
			mimeType: 'text/markdown',
			buffer: Buffer.from(`${body}${index}\n`)
		});
		await page.getByRole('button', { name: 'Fermer le bilan d’import', exact: true }).click();
	}
	await page.locator('input[type=file][accept*="text/markdown"]').setInputFiles({
		name: 'Target.md',
		mimeType: 'text/markdown',
		buffer: Buffer.from('# Target\n')
	});
	await page.getByRole('button', { name: 'Fermer le bilan d’import', exact: true }).click();
	await expect(tabs(page)).toHaveCount(9);
	// The workspace holds the target note only. Wait for the stored rows.
	await expect.poll(async () => Object.keys(await openFlags(page)).length).toBe(9);
	await page.evaluate(
		() =>
			new Promise<void>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const transaction = database.transaction(['drafts', 'workspaces'], 'readwrite');
					const rows = transaction.objectStore('drafts').getAll();
					rows.onsuccess = () => {
						const target = (rows.result as { id: string; name: string }[]).find(
							(row) => row.name === 'Target.md'
						)!;
						transaction.objectStore('workspaces').put({
							id: 'only-target',
							name: 'Only target',
							fileIds: [target.id],
							activeId: target.id,
							createdAt: 1,
							updatedAt: 1
						});
					};
					transaction.oncomplete = () => {
						database.close();
						resolve();
					};
					transaction.onerror = () => reject(transaction.error);
				};
			})
	);
	await reloadApp(page);
	await expect(tabs(page)).toHaveCount(9);
	const deferredBefore = await page.evaluate(() => {
		const probe = (
			window as unknown as {
				__MDSH_DOCUMENT_MEMORY__: {
					stats: () => { documents: Array<{ name: string; contentDeferred: boolean }> };
				};
			}
		).__MDSH_DOCUMENT_MEMORY__;
		return probe
			.stats()
			.documents.filter((entry) => entry.name.startsWith('Note ') && entry.contentDeferred).length;
	});
	expect(deferredBefore).toBe(8);
	await openPalette(page);
	await page.keyboard.type('Charger un espace de travail');
	await page.keyboard.press('Enter');
	const dialog = page.getByRole('dialog', { name: 'Espaces de travail' });
	await expect(dialog.getByText('Only target')).toBeVisible();
	// Sample on every frame from now on. The target note is the active tab.
	await page.evaluate(() => {
		const state = { max: 0, budget: 0, samples: 0, hydrated: new Set<string>() };
		(window as unknown as { __bodySamples: typeof state }).__bodySamples = state;
		const probe = (
			window as unknown as {
				__MDSH_DOCUMENT_MEMORY__: {
					stats: () => {
						budgetBytes: number;
						documents: Array<{
							name: string;
							contentDeferred: boolean;
							logicalChars: number;
						}>;
					};
				};
			}
		).__MDSH_DOCUMENT_MEMORY__;
		const sample = () => {
			const stats = probe.stats();
			state.budget = stats.budgetBytes;
			const resident = stats.documents.filter(
				(entry) =>
					entry.name.startsWith('Note ') && !entry.contentDeferred && entry.logicalChars > 0
			);
			for (const entry of resident) state.hydrated.add(entry.name);
			const bytes = resident.reduce((total, entry) => total + entry.logicalChars * 2, 0);
			state.max = Math.max(state.max, bytes);
			state.samples += 1;
			requestAnimationFrame(sample);
		};
		requestAnimationFrame(sample);
	});
	await dialog
		.getByRole('button', { name: 'Charger l’espace de travail Only target', exact: true })
		.click();
	await expect(tabs(page)).toHaveCount(1);
	await expect
		.poll(
			async () =>
				Object.values(await openFlags(page)).filter((flag) => flag.startsWith('closed')).length,
			{ timeout: 30_000 }
		)
		.toBe(8);
	const samples = await page.evaluate(() => {
		const state = (
			window as unknown as {
				__bodySamples: { max: number; budget: number; samples: number; hydrated: Set<string> };
			}
		).__bodySamples;
		return {
			max: state.max,
			budget: state.budget,
			samples: state.samples,
			hydrated: [...state.hydrated].sort()
		};
	});
	await info.attach('workspace-switch-bodies.json', {
		body: JSON.stringify({ deferredBefore, ...samples }, null, 2),
		contentType: 'application/json'
	});
	// Every closing note read its body. The resident bodies stay under the
	// budget plus the one body that is read. Eight bodies at once are about
	// 5.7 MB; the budget is 2 MiB.
	const oneBody = (body.length + 2) * 2;
	expect(samples.hydrated).toHaveLength(8);
	expect(samples.budget).toBeGreaterThan(0);
	expect(samples.max).toBeLessThanOrEqual(samples.budget + oneBody);
});
