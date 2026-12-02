import { expect, test, type Page } from '@playwright/test';
import { resetAppState } from './helpers';

const overlayText = 'Déposez vos fichiers .md ici';

async function importProject(page: Page): Promise<void> {
	const zip = new (await import('jszip')).default();
	zip.file('notes/kept.md', '# Kept\n\nImported before the drop.\n');
	await page.getByTestId('projects-open').click();
	const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
	await panel.locator('input[type=file][accept=".zip"]').setInputFiles({
		name: 'drop-target.zip',
		mimeType: 'application/zip',
		buffer: await zip.generateAsync({ type: 'nodebuffer' })
	});
	await panel.getByRole('button', { name: 'Fermer les projets' }).click();
	await expect(page.locator('[data-project-root]').first()).toBeVisible();
}

/** A DataTransfer that carries one Markdown file, kept for the next event. */
async function holdMarkdownDrag(page: Page): Promise<void> {
	await page.evaluate(() => {
		const transfer = new DataTransfer();
		transfer.items.add(
			new File(['# Dropped\n\nArrived by drop.\n'], 'dropped.md', { type: 'text/markdown' })
		);
		(window as unknown as { __dropTransfer: DataTransfer }).__dropTransfer = transfer;
		window.dispatchEvent(
			new DragEvent('dragenter', { dataTransfer: transfer, bubbles: true, cancelable: true })
		);
		window.dispatchEvent(
			new DragEvent('dragover', { dataTransfer: transfer, bubbles: true, cancelable: true })
		);
	});
}

test('a drop on a project row clears the editor drop overlay', async ({ page }) => {
	await resetAppState(page);
	await importProject(page);
	await holdMarkdownDrag(page);
	const overlay = page.getByText(overlayText);
	await expect(overlay).toBeVisible();

	// The project row stops the drop event, so the window handler never runs.
	await page.evaluate(() => {
		const row = document.querySelector('[data-project-root]');
		if (!row) throw new Error('The project row is missing.');
		const transfer = (window as unknown as { __dropTransfer: DataTransfer }).__dropTransfer;
		for (const type of ['dragenter', 'dragover', 'drop']) {
			row.dispatchEvent(
				new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true })
			);
		}
	});

	await expect(overlay).toHaveCount(0, { timeout: 10_000 });
	// The drop was accepted: the file joined the project it landed on.
	await expect(page.locator('[data-project-root]').first()).toContainText('dropped');
});
