// Alerts, footnotes, broken links and image messages in the two real themes.
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { resetAppState, seedFiles } from './helpers';

test.use({ serviceWorkers: 'block' });

const content = [
	'# Compte rendu',
	'',
	'![Remote chart](https://images-test.invalid/chart.png)',
	'',
	'Un lien vers [[absent]] et une note[^1].',
	'',
	...['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'].flatMap((type) => [
		`> [!${type}]`,
		`> Texte de ${type}.`,
		''
	]),
	'![Local chart](images/absent.png)',
	'',
	'![Broken chart](data:image/png;base64,AAAA)',
	'',
	'[^1]: Texte de la note.',
	''
].join('\n');

for (const theme of ['light', 'dark'] as const) {
	for (const width of [360, 390, 768, 1280]) {
		test(`Read and Edit are readable: ${theme}, ${width} px`, async ({ page }, info) => {
			await page.setViewportSize({ width, height: 900 });
			await page.route('https://images-test.invalid/**', (route) => route.abort());
			await resetAppState(page);
			await seedFiles(page, [{ name: 'output', content }]);
			await page.evaluate((value) => localStorage.setItem('mdsh:theme', value), theme);
			await page.reload();

			await page.locator('button[data-mode="read"]').click();
			const preview = page.locator('.mdsh-preview');
			await expect(preview.locator('.mdsh-alert-title')).toHaveCount(5);
			await expect(preview.locator('.wiki-link-missing')).toHaveCount(1);
			await expect(preview.locator('.mdsh-image-state')).toHaveCount(3);
			await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
			const notice = page.locator('.mdsh-remote-images-notice');
			await expect(notice).toBeVisible();

			// The Annotate button covers no text and no button of the notice.
			const covered = await page.evaluate(() => {
				const bar = document.querySelector('.annotation-bar')!.getBoundingClientRect();
				return [...document.querySelectorAll('.mdsh-remote-images-notice > *')]
					.filter((node) => {
						const range = document.createRange();
						range.selectNodeContents(node);
						return [node.getBoundingClientRect(), ...range.getClientRects()].some(
							(box) =>
								box.left < bar.right &&
								box.right > bar.left &&
								box.top < bar.bottom &&
								box.bottom > bar.top
						);
					})
					.map((node) => node.textContent!.trim());
			});
			const read = await new AxeBuilder({ page })
				.include('.mdsh-read')
				.withRules(['color-contrast'])
				.analyze();
			await page.screenshot({ path: info.outputPath(`read-${theme}-${width}.png`) });
			await preview.locator('.mdsh-alert').last().scrollIntoViewIfNeeded();
			await page.screenshot({ path: info.outputPath(`read-end-${theme}-${width}.png`) });

			await page.locator('button[data-mode="wysiwyg"]').click();
			const editor = page.locator('.milkdown .ProseMirror');
			await expect(editor.locator('.mdsh-alert')).toHaveCount(5, { timeout: 20_000 });
			await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
			const edit = await new AxeBuilder({ page })
				.include('.milkdown .ProseMirror')
				.withRules(['color-contrast'])
				.analyze();
			await page.screenshot({ path: info.outputPath(`edit-${theme}-${width}.png`) });
			await editor.locator('.mdsh-alert').last().scrollIntoViewIfNeeded();
			await page.screenshot({ path: info.outputPath(`edit-end-${theme}-${width}.png`) });

			const checked = (results: typeof read) => ({
				violations: results.violations.flatMap((rule) =>
					rule.nodes.map((node) => `${node.target.join(' ')}: ${node.failureSummary}`)
				),
				passes: results.passes.flatMap((rule) => rule.nodes.map((node) => node.html.slice(0, 90)))
			});
			const report = { theme, width, covered, read: checked(read), edit: checked(edit) };
			await info.attach('read-contrast.json', {
				body: JSON.stringify(report, null, 2),
				contentType: 'application/json'
			});
			// Axe did measure the alert titles and the broken link.
			expect(report.read.passes.filter((html) => html.includes('mdsh-alert-title'))).toHaveLength(
				5
			);
			expect(report.read.passes.some((html) => html.includes('wiki-link-missing'))).toBe(true);
			expect.soft(report.read.violations).toEqual([]);
			expect.soft(report.edit.violations).toEqual([]);
			expect.soft(report.covered).toEqual([]);
		});
	}
}
