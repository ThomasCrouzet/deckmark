import { expect, test, type Page } from '@playwright/test';
import { resetAppState } from './helpers';

// Issues #1043 and #1047. The Git panel part of #1043 and the Desktop limits of
// #1047 are in git-diff.spec.ts, which needs a DeckMark Desktop build.

async function openProjects(page: Page, name = 'Projets Markdown') {
	await page.getByTestId('projects-open').click();
	const dialog = page.getByRole('dialog', { name });
	await expect(dialog).toBeVisible();
	await expect(dialog.getByTestId('projects-busy')).toHaveCount(0);
	return dialog;
}

test('each panel opened from Projects returns the focus and Escape closes both levels', async ({
	page
}, info) => {
	await resetAppState(page);
	const dialog = await openProjects(page);
	const results: string[] = [];

	const create = dialog.getByRole('button', { name: 'Nouveau projet', exact: true });
	await create.click();
	await expect(page.getByRole('dialog', { name: 'Nom du projet' })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(create).toBeFocused();
	results.push('new-project');

	await create.click();
	await page.getByRole('dialog', { name: 'Nom du projet' }).getByRole('textbox').fill('Alpha');
	await page.keyboard.press('Enter');
	await expect(dialog.getByRole('combobox', { name: 'Nom du projet' })).toBeVisible();
	const newDocument = dialog.getByRole('button', { name: 'Nouveau document du projet' });
	await newDocument.click();
	await expect(page.getByRole('textbox', { name: /Chemin du document/ })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(newDocument).toBeFocused();
	results.push('new-document');

	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);

	// The documentation panels replace the Projects dialog. One Escape closes
	// the panel and the focus returns to a visible control.
	for (const [button, panel] of [
		['Vérifier la documentation', 'Vérifier la documentation'],
		['Exporter le site de documentation', /site de documentation/i]
	] as const) {
		const projects = await openProjects(page);
		await projects.getByRole('button', { name: button }).click();
		const opened = page.getByRole('dialog', { name: panel });
		await expect(opened).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(opened).toHaveCount(0);
		await expect(page.getByTestId('projects-open')).toBeFocused();
		results.push(String(button));
	}
	await info.attach('projects-focus.json', {
		body: JSON.stringify(results),
		contentType: 'application/json'
	});
});

// The Desktop build has its own limits. The same variable selects that build.
const desktop = process.env.GIT_REVIEW_DESKTOP === '1';

for (const [locale, title, close, limits] of [
	[
		'fr',
		'Projets Markdown',
		'Fermer les projets',
		desktop ? /3\s?000 documents, 256 Mo/ : /300 documents, 64 Mo/
	],
	[
		'en',
		'Markdown projects',
		'Close projects',
		desktop ? /3,?000 documents, 256 MB/ : /300 documents, 64 MB/
	]
] as const) {
	test(`the Projects header keeps Close in the top right corner (${locale})`, async ({
		page
	}, info) => {
		await resetAppState(page);
		await page.evaluate((value) => localStorage.setItem('mdsh:locale', value), locale);
		await page.reload();
		for (const width of [1470, 900, 390]) {
			await page.setViewportSize({ width: 1470, height: 900 });
			const dialog = await openProjects(page, title);
			await page.setViewportSize({ width, height: 900 });
			const box = (await dialog.boundingBox())!;
			const button = (await dialog.getByRole('button', { name: close }).boundingBox())!;
			const heading = (await dialog.getByRole('heading', { name: title }).boundingBox())!;
			expect(box.x + box.width - (button.x + button.width), `right gap at ${width}`).toBeLessThan(
				28
			);
			expect(button.y - box.y, `top gap at ${width}`).toBeLessThan(28);
			expect(button.y).toBeLessThan(heading.y + heading.height);
			await expect(dialog.getByText(limits)).toBeVisible();
			await info.attach(`projects-${locale}-${width}.png`, {
				body: await page.screenshot(),
				contentType: 'image/png'
			});
			await page.keyboard.press('Escape');
			await expect(dialog).toHaveCount(0);
		}
	});
}
