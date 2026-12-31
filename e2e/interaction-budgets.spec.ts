import { readFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { expect, test, type Page } from '@playwright/test';
import { interactionCorpus } from '../scripts/benchmark-fixtures/interactions.mjs';
import { percentile, round } from '../scripts/benchmark-shared.mjs';
import { testSource } from '../scripts/test-source.mjs';

// Hold the user-centered interaction budgets of issue 993 that an end-to-end
// test can hold. docs/PERFORMANCE.md defines the budgets, the corpus and the
// method. scripts/interaction-budgets.json holds the limits. This spec repeats
// the method of scripts/benchmark-interactions.mjs against the production build
// that the Playwright web server serves: the same in-page clock, the same
// library-900 corpus version 1, the same nearest-rank p95 of frameMs over 20
// measured samples after unmeasured warmup passes, and no tolerance.
//
// A test can hold a budget only on a host that can claim the machine class of
// scripts/interaction-budgets.json: desktop-browser-4core means a host with no
// other load. A shared host inflates the tail of every wall-clock sample, so
// this spec measures first, attaches its evidence, and then enforces the
// budgets only when the load at the start is at most 6 and leaves at least
// half of the logical processors to this run. On a host that cannot claim the
// class it skips with the measured load in the reason, and the benchmark
// runner keeps the gate.
// modeSwitchReadLarge (p95 800 ms of its 1000 ms limit in the published series
// of this host class) and modeSwitchEditLarge (over its 1000 ms limit) stay
// with the benchmark runner in every case. This spec does not replace that
// gate. It guards the six budgets below against a regression on a
// class-claiming host, and it fails closed when the budget file or the corpus
// changes shape.

test.use({
	locale: 'en-US',
	trace: 'off',
	serviceWorkers: 'block',
	viewport: { width: 1440, height: 1200 }
});

type BudgetFile = {
	schema: string;
	metric: string;
	statistic: string;
	minimumRuns: number;
	corpus: { id: string; version: number };
	budgets: Record<string, number>;
};

type Corpus = {
	documents: Array<Record<string, unknown>>;
	project: Record<string, unknown> | null;
	descriptor: {
		id: string;
		version: number;
		documents: number;
		openDocuments: number;
		bytes: number;
		sha256: string;
		features: string[];
	};
};

type Action = {
	selector: string;
	value?: string;
	check: 'document' | 'source' | 'search' | 'read' | 'edit';
	expected: { id?: string; text: string };
};

type Sample = { syncMs: number; contentMs: number; frameMs: number };

const budgetFile = JSON.parse(
	readFileSync(new URL('../scripts/interaction-budgets.json', import.meta.url), 'utf8')
) as BudgetFile;

// The sha256 of library-900 version 1 that docs/PERFORMANCE.md records. A
// generator change must bump the corpus version and update this value.
const CORPUS_SHA256 = 'f3ddc93ee83c83134eb3869b616319821e224a1b6fc870cc42b5a4d5e3e14580';

const HELD = [
	'documentSwitch',
	'documentFirstOpen',
	'largeDocumentOpen',
	'search',
	'modeSwitchRead',
	'modeSwitchEdit'
] as const;

const RUNS = budgetFile.minimumRuns;
const file = (index: number) => `bench-${String(index).padStart(3, '0')}`;
const title = (index: number) => `Benchmark note ${String(index).padStart(3, '0')}`;
const openFile = (id: string, text: string): Action => ({
	selector: `button[data-file-id="${id}"]`,
	check: 'document',
	expected: { id, text }
});
const openMode = (mode: string, check: Action['check'], text: string): Action => ({
	selector: `button[data-mode="${mode}"]`,
	check,
	expected: { text }
});

async function ready(page: Page) {
	await page
		.locator('.mdsh-shell[aria-busy="false"]:not([inert])')
		.waitFor({ state: 'visible', timeout: 30_000 });
}

async function seed(page: Page, corpus: Corpus) {
	await page.evaluate(async ({ documents, project }) => {
		const database = await new Promise<IDBDatabase>((done, fail) => {
			const request = indexedDB.open('mdsh');
			request.onsuccess = () => done(request.result);
			request.onerror = () => fail(request.error);
		});
		await new Promise<void>((done, fail) => {
			const transaction = database.transaction(['drafts', 'projects'], 'readwrite');
			const drafts = transaction.objectStore('drafts');
			drafts.clear();
			for (const row of documents) drafts.put(row);
			if (project) transaction.objectStore('projects').put(project);
			transaction.oncomplete = () => done();
			transaction.onerror = () => fail(transaction.error);
		});
		database.close();
		localStorage.setItem('mdsh:activeId', 'bench-000');
		localStorage.setItem('mdsh:mode', 'source');
		localStorage.setItem('mdsh:locale', 'en');
	}, corpus);
}

// One clock for every interaction, in the page. It starts immediately before
// the event. contentMs ends at the first animation frame that has the target
// content. frameMs ends one frame later, after a paint opportunity. The budget
// metric is frameMs. This is the clock of scripts/benchmark-interactions.mjs.
async function installClock(page: Page) {
	await page.evaluate(() => {
		const visible = (selector: string) => {
			const element = document.querySelector(selector);
			return element && element.getClientRects().length > 0 ? element : null;
		};
		const checks = {
			document: ({ id, text }: { id?: string; text: string }) =>
				document.querySelector('header input')?.value === id &&
				!!visible('.mdsh-source-mode .cm-content')?.textContent?.includes(text),
			// The restored scroll position decides which lines exist in the DOM.
			source: () => !!visible('.mdsh-source-mode .cm-content')?.textContent,
			search: ({ text }: { text: string }) =>
				[...document.querySelectorAll('.search-hit mark')].some(
					(mark) => mark.textContent?.trim() === text
				),
			read: ({ text }: { text: string }) => {
				const preview = visible('.mdsh-read .mdsh-preview');
				return (
					preview?.getAttribute('aria-busy') === 'false' &&
					(preview.textContent?.includes(text) ?? false)
				);
			},
			edit: ({ text }: { text: string }) =>
				!!visible('.milkdown .ProseMirror')?.textContent?.includes(text)
		};
		(window as unknown as { __interaction: (input: unknown) => Promise<Sample> }).__interaction = ({
			selector,
			value,
			check,
			expected
		}: Action) =>
			new Promise<Sample>((done, fail) => {
				const target = document.querySelector(selector) as
					HTMLButtonElement | HTMLInputElement | null;
				if (!target) return fail(new Error(`Missing target: ${selector}`));
				if (checks[check](expected)) return fail(new Error('The target content already exists.'));
				const startedAt = performance.now();
				if (value === undefined) target.click();
				else {
					(target as HTMLInputElement).value = value;
					target.dispatchEvent(new InputEvent('input', { bubbles: true, data: value }));
				}
				const syncMs = performance.now() - startedAt;
				const poll = () => {
					if (!checks[check](expected)) {
						if (performance.now() - startedAt > 30_000) fail(new Error(`Timeout: ${check}`));
						else requestAnimationFrame(poll);
						return;
					}
					const contentMs = performance.now() - startedAt;
					requestAnimationFrame(() =>
						done({ syncMs, contentMs, frameMs: performance.now() - startedAt })
					);
				};
				requestAnimationFrame(poll);
			});
	});
}

async function idle(page: Page) {
	await page.evaluate(
		() =>
			new Promise((done) => {
				const settle = () => setTimeout(done, 200);
				if (typeof requestIdleCallback === 'function')
					requestIdleCallback(settle, { timeout: 5_000 });
				else setTimeout(done, 700);
			})
	);
}

test('the held interaction budgets stay inside their p95 limits', async ({ page }) => {
	test.setTimeout(540_000);
	expect(budgetFile.schema).toBe('deckmark-interaction-budgets/1');
	expect(budgetFile.metric).toBe('frameMs');
	expect(budgetFile.statistic).toBe('p95');

	const corpus = (await interactionCorpus('library-900')) as Corpus;
	expect(corpus.descriptor.id).toBe(budgetFile.corpus.id);
	expect(corpus.descriptor.version).toBe(budgetFile.corpus.version);
	expect(corpus.descriptor.sha256).toBe(CORPUS_SHA256);

	const loadAtStart = loadavg();
	await page.goto('/');
	await ready(page);
	await seed(page, corpus);
	// The first load fills the metadata projection. The second load reads it.
	for (let load = 0; load < 2; load += 1) {
		await page.reload();
		await ready(page);
		await page.locator('.cm-content').first().waitFor({ state: 'visible' });
		await page.waitForTimeout(2_000);
	}
	await installClock(page);

	const samples: Record<string, Sample[]> = {};
	const run = (input: Action) =>
		page.evaluate((action) => {
			const clock = (window as unknown as { __interaction: (a: Action) => Promise<Sample> })
				.__interaction;
			return clock(action);
		}, input);
	const step = async (action: Action) => {
		await run(action);
		await idle(page);
	};
	const sample = async (name: string, action: Action) => {
		await idle(page);
		const result = await run(action);
		await idle(page);
		(samples[name] ??= []).push({
			syncMs: round(result.syncMs),
			contentMs: round(result.contentMs),
			frameMs: round(result.frameMs)
		});
	};

	// The order and the warmup passes repeat scripts/benchmark-interactions.mjs.
	for (let index = 1; index <= 6; index += 1) await step(openFile(file(index), title(index)));
	for (let index = 0; index < RUNS; index += 1) {
		await sample('documentSwitch', openFile(file((index % 6) + 1), title((index % 6) + 1)));
	}
	for (let index = 0; index < RUNS; index += 1) {
		await sample('documentFirstOpen', openFile(file(index + 7), title(index + 7)));
	}
	const large = openFile('bench-large', title(999));
	const home = openFile(file(0), title(0));
	await step(large);
	for (let index = 0; index < RUNS; index += 1) {
		await step(home);
		await sample('largeDocumentOpen', large);
	}
	await page.locator('.mdsh-sidebar-search-field').click();
	await page.locator('.search-input').waitFor({ state: 'visible' });
	for (let index = -1; index < RUNS; index += 1) {
		const text = title(index + 101);
		const action: Action = {
			selector: '.search-input',
			value: text,
			check: 'search',
			expected: { text }
		};
		if (index < 0) await step(action);
		else await sample('search', action);
	}
	await page.locator('.search-close').click();

	const tail = 'Inline math';
	await page.evaluate(
		(input: Action) => {
			if (document.querySelector('header input')?.value !== input.expected.id) {
				const clock = (window as unknown as { __interaction: (a: Action) => Promise<Sample> })
					.__interaction;
				return clock(input);
			}
		},
		openFile(file(30), title(30))
	);
	for (const mode of ['Read', 'Edit'] as const) {
		const action =
			mode === 'Read' ? openMode('read', 'read', tail) : openMode('wysiwyg', 'edit', tail);
		for (let index = -1; index < RUNS; index += 1) {
			if (index < 0) await step(action);
			else await sample(`modeSwitch${mode}`, action);
			await step(openMode('source', 'source', ''));
		}
	}

	const loadAtEnd = loadavg();
	const logicalProcessors = cpus().length;
	const load1AtStart = loadAtStart[0] ?? 0;
	// desktop-browser-4core is a host with no other load. The published series
	// of this host class claimed it at load1 6.7 and passed every held budget,
	// while a clean benchmark series at load1 8.9 already failed search and
	// modeSwitchRead on the load alone. The test therefore claims the class
	// only at load1 at most 6 and at most half of the logical processors.
	const classClaimed = load1AtStart <= Math.min(logicalProcessors / 2, 6);
	const rows = HELD.map((name) => {
		const values = (samples[name] ?? []).map((row) => row.frameMs);
		const limit = budgetFile.budgets[name];
		return {
			name,
			runs: values.length,
			p50: round(percentile(values, 0.5)),
			p95: round(percentile(values, 0.95)),
			limit,
			status: values.length >= RUNS && percentile(values, 0.95) <= limit ? 'ok' : 'over-budget'
		};
	});
	let source: unknown;
	try {
		source = testSource();
	} catch (error) {
		source = String(error);
	}
	await test.info().attach('interaction-budgets', {
		body: JSON.stringify(
			{
				schema: 'deckmark-interaction-budgets-e2e/1',
				command:
					'npx playwright test e2e/interaction-budgets.spec.ts --project=chromium --workers=1 --retries=0',
				source,
				corpus: corpus.descriptor,
				budgets: {
					file: 'scripts/interaction-budgets.json',
					schema: budgetFile.schema,
					metric: budgetFile.metric,
					statistic: budgetFile.statistic,
					minimumRuns: budgetFile.minimumRuns
				},
				browser: {
					name: 'chromium',
					version: page.context().browser()?.version() ?? null,
					headless: true
				},
				environment: {
					node: process.version,
					loadAverage: { atStart: loadAtStart, atEnd: loadAtEnd },
					logicalProcessors,
					machineClass: {
						claimed: classClaimed,
						rule: 'load1 at start at most 6 and at most half of the logical processors',
						load1AtStart
					}
				},
				rows,
				samples
			},
			null,
			'\t'
		),
		contentType: 'application/json'
	});

	if (!classClaimed)
		test.skip(
			true,
			`load1 ${load1AtStart} on ${logicalProcessors} logical processors cannot claim the` +
				' desktop-browser-4core machine class (a host with no other load: load1 at' +
				' start at most 6 and at most half of the logical processors). The' +
				' measurements are attached; the benchmark runner holds these budgets on a' +
				' class-claiming host.'
		);

	for (const row of rows) {
		expect(row.runs, `${row.name} must keep ${RUNS} measured samples`).toBe(RUNS);
		expect(
			row.p95,
			`${row.name} frame p95 ${row.p95} ms exceeds its ${row.limit} ms budget`
		).toBeLessThanOrEqual(row.limit);
	}
});
