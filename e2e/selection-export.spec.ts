import { expect, test } from '@playwright/test';
import { resetAppState, seedFiles } from './helpers';

// The selection ZIP export captures the selected ids before it loads deferred
// bodies. A selection change during that load must not change the archive.

test.describe('selection ZIP export', () => {
	test('exports the selection that was active when the export started', async ({ page }, info) => {
		await resetAppState(page);
		await seedFiles(page, [
			{ name: 'Alpha.md', content: '# Alpha' },
			{ name: 'Beta.md', content: '# Beta' },
			{ name: 'Gamma.md', content: '# Gamma' }
		]);
		const rows = page.locator('aside ul[aria-label*="Fichiers ouverts"] button[data-file-id]');
		await expect(rows).toHaveCount(3);
		await rows.filter({ hasText: 'Alpha' }).click({ modifiers: ['ControlOrMeta'] });
		await rows.filter({ hasText: 'Gamma' }).click({ modifiers: ['ControlOrMeta'] });
		const group = page.getByRole('group', { name: 'Actions sur la sélection' });
		const exportButton = group.getByRole('button', { name: 'Exporter la sélection en ZIP' });
		const clearButton = group.getByRole('button', { name: 'Désélectionner tout' });
		await expect(exportButton).toBeEnabled();
		await expect(clearButton).toBeEnabled();

		// Start the export, then clear the selection in the same task, before
		// the asynchronous body load can finish.
		const downloadPromise = page.waitForEvent('download', { timeout: 10_000 });
		await page.evaluate(() => {
			const buttons = [...document.querySelectorAll('aside button')];
			buttons
				.find((button) => button.getAttribute('aria-label') === 'Exporter la sélection en ZIP')!
				.click();
			buttons
				.find((button) => button.getAttribute('aria-label') === 'Désélectionner tout')!
				.click();
		});
		const download = await downloadPromise;
		const path = await download.path();
		const { default: JSZip } = await import('jszip');
		const { readFile } = await import('node:fs/promises');
		const zip = await JSZip.loadAsync(await readFile(path));
		const names = Object.keys(zip.files)
			.filter((name) => name.endsWith('.md'))
			.sort();
		await info.attach('selection-export.json', {
			body: JSON.stringify({ names }, null, 2),
			contentType: 'application/json'
		});
		expect(names).toEqual(['Alpha.md', 'Gamma.md']);
	});
});
