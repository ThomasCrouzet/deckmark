import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { corpusDigest, loadDocuments, loadQueries } from '../scripts/search-evaluation/corpus.mjs';
import { createEngines, loadModules } from '../scripts/search-evaluation/engines.mjs';
import { openPalette, resetAppState } from './helpers';
import { databaseState, importBackup } from './storage-evidence';

// Risks (issue #996):
// - The evaluation command ranks the corpus in another order than the panel,
//   so its report does not describe the product.
// - The index is built, or a query leaves the page, without a user action.
// - A French or English query with other accents or another case does not find
//   the same documents.

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

const MODELS = ['feature-hash-v1', 'cooccurrence-v1'] as const;

interface CorpusDocument {
	path: string;
	content: string;
}
interface CorpusQuery {
	id: string;
	language: 'en' | 'fr';
	category: string;
	query: string;
	relevant: string[];
}

const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
// A library document has a name and no folder, so the browser corpus uses the
// base names. IndexedDB returns rows in id order. The ids follow this order.
const corpus: CorpusDocument[] = loadDocuments();
const queries: CorpusQuery[] = loadQueries(corpus);
const library = corpus.map(({ path, content }) => ({ path: baseName(path), content }));
const idOf = (index: number) => `corpus-${String(index).padStart(3, '0')}`;

async function evidence(info: TestInfo, name: string, value: unknown): Promise<void> {
	await info.attach(name, {
		body: JSON.stringify(
			{
				command: 'npx playwright test e2e/search-quality.spec.ts --project=chromium --retries=0',
				...info.config.metadata,
				project: info.project.name,
				corpus: corpusDigest(corpus, queries),
				value
			},
			null,
			2
		),
		contentType: 'application/json'
	});
}

/** Restores the corpus into the library through the backup dialog. */
async function openCorpus(page: Page): Promise<void> {
	await resetAppState(page);
	const now = 1_700_000_000_000;
	await importBackup(page, {
		format: 'mdsh-backup',
		schemaVersion: 1,
		exportedAt: now,
		drafts: library.map(({ path, content }, index) => ({
			id: idOf(index),
			name: path,
			content,
			createdAt: now + index,
			updatedAt: now + index,
			order: index,
			open: false
		})),
		workspaces: [],
		templates: []
	});
	await expect.poll(async () => (await databaseState(page)).drafts.length).toBe(library.length);
	await page.keyboard.press('Escape');
	await page.reload();
	await page
		.locator('.mdsh-shell[aria-busy="false"]:not([inert])')
		.waitFor({ state: 'visible', timeout: 15_000 });
}

async function openLocalIndex(page: Page): Promise<void> {
	await openPalette(page);
	await page
		.getByRole('dialog', { name: 'Palette de commandes' })
		.getByRole('option', { name: /index de recherche local/i })
		.click();
	await expect(page.getByTestId('semantic-panel')).toBeVisible();
}

async function buildIndex(page: Page, model: (typeof MODELS)[number]): Promise<void> {
	await page.getByTestId('semantic-model').selectOption(model);
	await page.getByTestId('semantic-index').click();
	await expect(page.getByTestId('semantic-index')).toBeEnabled();
	await expect.poll(() => indexedModels(page)).toEqual([model]);
	// The rebuild note disappears only after a search with the new rows.
	await expect(page.getByTestId('semantic-index-error')).toHaveCount(0);
}

function indexedModels(page: Page): Promise<string[]> {
	return page.evaluate(
		() =>
			new Promise<string[]>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const rows = database.transaction('semanticIndex').objectStore('semanticIndex').getAll();
					rows.onerror = () => reject(rows.error);
					rows.onsuccess = () => {
						database.close();
						resolve([...new Set(rows.result.map((row: { modelId: string }) => row.modelId))]);
					};
				};
			})
	);
}

const hitPaths = (page: Page) =>
	page
		.getByTestId('semantic-hit')
		.locator('strong')
		.evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ''));

async function expectRanking(
	page: Page,
	query: string,
	expected: string[],
	message: string
): Promise<void> {
	const field = page.getByTestId('semantic-query');
	await field.fill('');
	await expect(page.getByTestId('semantic-hit')).toHaveCount(0);
	await field.fill(query);
	// An empty list has no completion signal. Give a wrong result time to appear.
	if (expected.length === 0) await page.waitForTimeout(150);
	await expect.poll(() => hitPaths(page), { message }).toEqual(expected);
}

// One test for each model and query language. The complete corpus in one test
// needs most of the default time limit.
for (const model of MODELS) {
	for (const language of ['en', 'fr'] as const) {
		test(`ranks the bilingual corpus as the evaluation command does, offline: ${model}, ${language}`, async ({
			page,
			context
		}, info) => {
			await openCorpus(page);
			await openLocalIndex(page);

			// The index exists only after the explicit build action.
			await expect(page.getByTestId('semantic-enabled')).not.toBeChecked();
			expect(await indexedModels(page)).toEqual([]);
			await page.getByTestId('semantic-enabled').check();
			expect(await indexedModels(page)).toEqual([]);

			// The service worker setup can read its own file list at any time. WebKit also
			// reports the check for a new worker. These two addresses carry no data.
			const setup = ['/offline-extras.json', '/sw.js'].map(
				(path) => new URL(path, page.url()).href
			);
			const requests: string[] = [];
			page.on('request', (request) => {
				if (!setup.includes(request.url()) || request.postData()) requests.push(request.url());
			});
			await context.setOffline(true);

			const engines = await createEngines(await loadModules(null), library);
			const selected = queries.filter((query) => query.language === language);
			expect(selected.length).toBeGreaterThan(0);
			await buildIndex(page, model);
			const lists: Record<string, string[]> = {};
			for (const query of selected) {
				const expected = engines[model]!.run(query.query);
				await expectRanking(page, query.query, expected, `${model} ${query.id}`);
				lists[query.id] = expected.slice(0, 10);
			}

			// No query text, content or figure leaves the page or stays in preferences.
			expect(requests).toEqual([]);
			const preferences = await page.evaluate(() => JSON.stringify(localStorage));
			for (const query of selected.filter((entry) => entry.query.length > 8))
				expect(preferences).not.toContain(query.query);
			await evidence(info, 'search-quality-ranking.json', { requests, model, language, lists });
		});
	}
}

/** Queries that must give one ranking in every accent and case form. */
const SPELLINGS = [
	{
		language: 'en',
		expected: 'interview-guide.md',
		forms: ['résumé', 'resume', 'RÉSUMÉ', 'Resume']
	},
	{
		language: 'en',
		expected: 'custard-dessert.md',
		forms: ['crème brûlée', 'creme brulee', 'CREME BRULEE']
	},
	{
		language: 'fr',
		expected: 'gateau-chataignes.md',
		forms: ['châtaignes', 'chataignes', 'CHÂTAIGNES']
	},
	{
		language: 'fr',
		expected: 'compte-rendu-budget.md',
		forms: ['réunion', 'reunion', 'RÉUNION', 'Reunion']
	}
];

test('the local index ignores accents and case in French and English', async ({ page }, info) => {
	await openCorpus(page);
	await openLocalIndex(page);
	await page.getByTestId('semantic-enabled').check();
	const report: Record<string, string[]> = {};
	for (const model of MODELS) {
		await buildIndex(page, model);
		for (const { expected, forms } of SPELLINGS) {
			let reference: string[] | undefined;
			for (const form of forms) {
				await page.getByTestId('semantic-query').fill('');
				await expect(page.getByTestId('semantic-hit')).toHaveCount(0);
				await page.getByTestId('semantic-query').fill(form);
				await expect(page.getByTestId('semantic-hit').first()).toBeVisible();
				const shown = await hitPaths(page);
				expect(shown, `${model} ${form}`).toContain(expected);
				reference ??= shown;
				expect(shown, `${model} ${form}`).toEqual(reference);
			}
			report[`${model} ${forms[0]}`] = reference!;
		}
	}
	await evidence(info, 'search-quality-spelling.json', report);
});

test('a plain query finds a short accented name in the local index', async ({ page }, info) => {
	await openCorpus(page);
	await openLocalIndex(page);
	await page.getByTestId('semantic-enabled').check();
	await buildIndex(page, 'feature-hash-v1');
	const report: Record<string, string[]> = {};
	for (const { query, expected } of [
		{ query: 'Zoe', expected: ['budget-minutes.md', 'novel-review.md'] },
		{ query: 'Come', expected: ['compte-rendu-budget.md', 'notes-de-frais.md'] }
	]) {
		await page.getByTestId('semantic-query').fill('');
		await expect(page.getByTestId('semantic-hit')).toHaveCount(0);
		await page.getByTestId('semantic-query').fill(query);
		await expect(page.getByTestId('semantic-hit').first()).toBeVisible();
		report[query] = (await hitPaths(page)).slice(0, 5);
		expect.soft(report[query], query).toEqual(expect.arrayContaining(expected));
	}
	await evidence(info, 'search-quality-accented-name.json', report);
});

test('the local index finds slide text and opens the deck', async ({ page }, info) => {
	await openCorpus(page);
	await openLocalIndex(page);
	await page.getByTestId('semantic-enabled').check();
	const report: Record<string, string[]> = {};
	for (const model of MODELS) {
		await buildIndex(page, model);
		for (const { query, expected } of [
			{ query: 'solar panels', expected: 'solar-panels.md' },
			{ query: 'hameconnage', expected: 'hameconnage.md' }
		]) {
			await page.getByTestId('semantic-query').fill('');
			await expect(page.getByTestId('semantic-hit')).toHaveCount(0);
			await page.getByTestId('semantic-query').fill(query);
			await expect(page.getByTestId('semantic-hit').first()).toBeVisible();
			const shown = await hitPaths(page);
			report[`${model} ${query}`] = shown.slice(0, 5);
			expect.soft(shown[0], `${model} ${query}`).toBe(expected);
		}
	}
	// The layout metadata of a deck is not text that a user wrote.
	const hit = page.getByTestId('semantic-hit').filter({ hasText: 'hameconnage.md' });
	await expect(hit).not.toContainText('mdsh-presentation', { timeout: 1_000 });
	await hit.click();
	await expect(page.getByTestId('semantic-panel')).toHaveCount(0);
	await expect(page.locator('main')).toContainText('Les escrocs copient le logo');
	await evidence(info, 'search-quality-slides.json', report);
});

test('a rare query word decides the order before common words', async ({ page }, info) => {
	await openCorpus(page);
	await openLocalIndex(page);
	await page.getByTestId('semantic-enabled').check();
	const report: Record<string, string[]> = {};
	for (const model of MODELS) {
		await buildIndex(page, model);
		for (const { query, expected } of [
			{ query: 'status: accepted', expected: ['password-rules.md', 'storage-decision.md'] },
			{ query: 'la date de l’inspection des pneus', expected: ['freins-voiture.md'] }
		]) {
			await page.getByTestId('semantic-query').fill('');
			await expect(page.getByTestId('semantic-hit')).toHaveCount(0);
			await page.getByTestId('semantic-query').fill(query);
			await expect(page.getByTestId('semantic-hit').first()).toBeVisible();
			const shown = (await hitPaths(page)).slice(0, expected.length).sort();
			report[`${model} ${query}`] = shown;
			expect.soft(shown, `${model} ${query}`).toEqual(expected);
		}
	}
	await evidence(info, 'search-quality-rare-words.json', report);
});

test('exact search ignores case and keeps accents significant', async ({ page }, info) => {
	await openCorpus(page);
	await page.keyboard.press('ControlOrMeta+Shift+f');
	const panel = page.getByRole('dialog').filter({ has: page.getByRole('combobox') });
	const field = panel.getByRole('combobox');
	const names = panel.locator('.search-file-name');
	const cases = [
		{ query: 'CRÈME BRÛLÉE', expected: ['custard-dessert'] },
		{ query: 'crème brûlée', expected: ['custard-dessert'] },
		{ query: 'SOURDOUGH', expected: ['sourdough-bread'] },
		{ query: 'CHÂTAIGNES', expected: ['gateau-chataignes'] },
		{ query: 'inès', expected: ['panne-reseau', 'plan-sauvegarde'] },
		// Replacement uses the same literal rule, so a plain letter must not
		// match an accented letter here. The local index covers that need.
		{ query: 'creme brulee', expected: [] },
		{ query: 'chataignes', expected: [] }
	];
	const report: Record<string, string[]> = {};
	for (const { query, expected } of cases) {
		await field.fill(query);
		await expect(panel.locator('.search-empty')).toHaveCount(expected.length ? 0 : 1);
		for (const name of expected)
			await expect(names.filter({ hasText: name }).first()).toBeVisible();
		if (expected.length === 0) await expect(names).toHaveCount(0);
		report[query] = (await names.allTextContents()).map((name) => name.trim());
	}
	await evidence(info, 'search-quality-exact.json', report);
});
