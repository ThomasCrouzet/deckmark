import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createFirstFile, resetAppState, writeSourceContent } from './helpers';

// End-to-end proof of the local-only performance dashboard (issue #945).
// The config locale is fr-FR, so the panel texts are the French catalog.

async function openSettings(page: import('@playwright/test').Page) {
	await page.keyboard.press('ControlOrMeta+,');
	// The dialog title is 'Settings' in English and 'Réglages' in French.
	const settings = page.getByRole('dialog', { name: /^(Settings|Réglages)$/ });
	await expect(settings).toBeVisible();
	return settings;
}

async function openPerformanceSection(page: import('@playwright/test').Page) {
	const settings = await openSettings(page);
	await settings.locator('[data-settings-section="performance"]').click();
	await expect(page.getByTestId('performance-panel')).toBeVisible();
	// The dialog fades in over 150 ms. Wait for the settled opacity so a
	// contrast scan reads the final colors, not the blended animation frames.
	await expect(settings).toHaveCSS('opacity', '1');
	return settings;
}

async function perfDatabases(page: import('@playwright/test').Page): Promise<string[]> {
	return page.evaluate(async () => {
		const list = await indexedDB.databases();
		return list.map((db) => db.name ?? '');
	});
}

// The sampler writes its samples asynchronously. Wait on the stored row, not
// on a fixed delay: a one-shot read races the in-flight IndexedDB write.
async function countSamples(page: import('@playwright/test').Page, kind: string): Promise<number> {
	return page.evaluate(async (wanted) => {
		const list = await indexedDB.databases();
		if (!list.some((db) => db.name === 'mdsh-perf')) return 0;
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const request = indexedDB.open('mdsh-perf');
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		try {
			return await new Promise<number>((resolve, reject) => {
				const request = db.transaction('samples').objectStore('samples').getAll();
				request.onsuccess = () =>
					resolve(
						(request.result as Array<{ kind: string }>).filter((s) => s.kind === wanted).length
					);
				request.onerror = () => reject(request.error);
			});
		} finally {
			db.close();
		}
	}, kind);
}

test('the dashboard is disabled by default and records nothing', async ({ page }) => {
	await resetAppState(page);
	await createFirstFile(page);
	// No sampler database exists before the user opts in.
	expect(await perfDatabases(page)).not.toContain('mdsh-perf');
	const settings = await openPerformanceSection(page);
	await expect(page.getByTestId('performance-toggle')).toHaveAttribute('aria-pressed', 'false');
	await expect(page.getByTestId('performance-empty')).toBeVisible();
	// The panel texts come from the French catalog (config locale fr-FR).
	await expect(page.getByTestId('performance-toggle')).toContainText(
		'Enregistrer les échantillons'
	);
	await page.keyboard.press('Escape');
	await expect(settings).toBeHidden();
	// Still no database: opening the panel alone must not record anything.
	expect(await perfDatabases(page)).not.toContain('mdsh-perf');
});

test('records a mode switch and exports a deckmark-interactions/1 report', async ({
	page
}, info) => {
	const external: string[] = [];
	page.on('request', (request) => {
		const url = request.url();
		if (
			!url.startsWith('http://127.0.0.1:') &&
			!url.startsWith('data:') &&
			!url.startsWith('blob:')
		) {
			external.push(url);
		}
	});
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, '# Note\n\nSome text.\n');

	// Opt in through the panel.
	const settings = await openPerformanceSection(page);
	await page.getByTestId('performance-toggle').click();
	await expect(page.getByTestId('performance-toggle')).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('Escape');
	await expect(settings).toBeHidden();
	// The startup sample is written asynchronously after the opt-in.
	await expect.poll(() => countSamples(page, 'startup'), { timeout: 10_000 }).toBeGreaterThan(0);
	expect(await perfDatabases(page)).toContain('mdsh-perf');

	// Two mode switches with the sampler active.
	await page.locator('button[data-mode="read"]').click();
	await expect(page.locator('.mdsh-preview')).toBeVisible();
	await page.locator('button[data-mode="source"]').click();
	await expect(page.locator('.cm-content').first()).toBeVisible();
	// Wait until the mode switch sample is stored before the panel reads it.
	await expect.poll(() => countSamples(page, 'modeSwitch'), { timeout: 10_000 }).toBeGreaterThan(0);

	// The panel re-reads the samples on each visit.
	await openPerformanceSection(page);
	const row = page.getByTestId('performance-row-modeSwitch');
	await expect(row).toBeVisible();
	await expect(row.locator('td').first()).not.toHaveText('0');

	// Export the JSON report and check the #993 format.
	const downloadPromise = page.waitForEvent('download');
	await page.getByTestId('performance-export-json').click();
	const download = await downloadPromise;
	const path = await download.path();
	expect(path).toBeTruthy();
	const report = JSON.parse(readFileSync(path!, 'utf8'));
	await info.attach('performance-report.json', {
		body: JSON.stringify(report, null, 2),
		contentType: 'application/json'
	});
	expect(report.schema).toBe('deckmark-interactions/1');
	expect(report.corpus.id).toBe('user-library');
	expect(report.corpus.version).toBe(1);
	expect(report.corpus.documents).toBeGreaterThan(0);
	expect(report.machineClass).toBe('unclassified');
	expect(report.budget.status).not.toBe('ok');
	// docs/PERFORMANCE.md report format: samples is keyed by interaction, then
	// one row of raw values per sample. It is not a flat array.
	expect(Array.isArray(report.samples)).toBe(false);
	expect(Array.isArray(report.samples.modeSwitch)).toBe(true);
	expect(report.samples.modeSwitch.length).toBeGreaterThan(0);
	expect(Array.isArray(report.samples.startup)).toBe(true);
	// summary is interaction, then metric, then runs, unit, measured, complete,
	// p50, p95, min, max.
	expect(report.summary.modeSwitch.ms).toBeDefined();
	expect(report.summary.modeSwitch.ms.runs).toBeGreaterThan(0);
	expect(report.summary.modeSwitch.ms.unit).toBe('ms');
	expect(report.summary.modeSwitch.ms.measured).toBe(true);
	expect(typeof report.summary.modeSwitch.ms.complete).toBe('boolean');
	expect(typeof report.summary.modeSwitch.ms.p50).toBe('number');
	expect(typeof report.summary.modeSwitch.ms.p95).toBe('number');
	expect(typeof report.summary.modeSwitch.ms.min).toBe('number');
	expect(typeof report.summary.modeSwitch.ms.max).toBe('number');
	// budget carries one status per interaction next to status and problems.
	expect(report.budget.interactions).toBeDefined();

	// The Markdown export renders the same summary.
	const markdownPromise = page.waitForEvent('download');
	await page.getByTestId('performance-export-markdown').click();
	const markdownPath = await (await markdownPromise).path();
	const markdown = readFileSync(markdownPath!, 'utf8');
	expect(markdown).toContain('# DeckMark local performance report');
	expect(markdown).toContain('deckmark-interactions/1');

	// No request left the local origin during the whole flow.
	expect(external).toEqual([]);
	await page.keyboard.press('Escape');
});

test('imports a report it exported itself and rejects a foreign schema', async ({ page }) => {
	await resetAppState(page);
	await createFirstFile(page);
	await openPerformanceSection(page);
	await page.getByTestId('performance-toggle').click();
	await page.keyboard.press('Escape');
	await page.locator('button[data-mode="read"]').click();
	await expect(page.locator('.mdsh-preview')).toBeVisible();
	await expect.poll(() => countSamples(page, 'startup'), { timeout: 10_000 }).toBeGreaterThan(0);
	await expect.poll(() => countSamples(page, 'modeSwitch'), { timeout: 10_000 }).toBeGreaterThan(0);

	// Export, then import the same file: same corpus, same browser, comparable.
	await openPerformanceSection(page);
	const downloadPromise = page.waitForEvent('download');
	await page.getByTestId('performance-export-json').click();
	const download = await downloadPromise;
	const exported = readFileSync((await download.path())!, 'utf8');
	await page.getByTestId('performance-import-input').setInputFiles({
		name: 'report.json',
		mimeType: 'application/json',
		buffer: Buffer.from(exported)
	});
	await expect(page.getByTestId('performance-import-result')).toContainText(
		'correspondent aux échantillons locaux'
	);

	// A different corpus hash must not compare.
	const foreign = JSON.parse(exported);
	foreign.corpus.sha256 = '0'.repeat(64);
	await page.getByTestId('performance-import-input').setInputFiles({
		name: 'foreign.json',
		mimeType: 'application/json',
		buffer: Buffer.from(JSON.stringify(foreign))
	});
	await expect(page.getByTestId('performance-import-result')).toContainText(
		'Ne comparez pas les valeurs'
	);
	await expect(page.getByTestId('performance-import-detail')).toBeVisible();

	// A summary that does not nest interaction then metric is rejected, not
	// rendered as rows.
	const malformed = JSON.parse(exported);
	malformed.summary = { startup: 42 };
	await page.getByTestId('performance-import-input').setInputFiles({
		name: 'malformed.json',
		mimeType: 'application/json',
		buffer: Buffer.from(JSON.stringify(malformed))
	});
	await expect(page.getByTestId('performance-import-result')).toContainText(
		'n’est pas un rapport deckmark-interactions/1'
	);
	await expect(page.getByTestId('performance-import-detail')).toHaveCount(0);

	// A metric that holds a plain number or string instead of a metric object
	// is also rejected, not rendered as an empty row.
	const scalarMetric = JSON.parse(exported);
	scalarMetric.summary = { startup: { ms: 42 } };
	await page.getByTestId('performance-import-input').setInputFiles({
		name: 'scalar-metric.json',
		mimeType: 'application/json',
		buffer: Buffer.from(JSON.stringify(scalarMetric))
	});
	await expect(page.getByTestId('performance-import-result')).toContainText(
		'n’est pas un rapport deckmark-interactions/1'
	);
	await expect(page.getByTestId('performance-import-detail')).toHaveCount(0);

	const stringMetric = JSON.parse(exported);
	stringMetric.summary = { startup: { ms: 'fast' } };
	await page.getByTestId('performance-import-input').setInputFiles({
		name: 'string-metric.json',
		mimeType: 'application/json',
		buffer: Buffer.from(JSON.stringify(stringMetric))
	});
	await expect(page.getByTestId('performance-import-result')).toContainText(
		'n’est pas un rapport deckmark-interactions/1'
	);
	await expect(page.getByTestId('performance-import-detail')).toHaveCount(0);

	// An unknown schema is rejected.
	await page.getByTestId('performance-import-input').setInputFiles({
		name: 'unknown.json',
		mimeType: 'application/json',
		buffer: Buffer.from(JSON.stringify({ schema: 'other/1' }))
	});
	await expect(page.getByTestId('performance-import-result')).toContainText(
		'n’est pas un rapport deckmark-interactions/1'
	);
	await page.keyboard.press('Escape');
});

test('imports a real benchmark report and shows its corpus version', async ({ page }) => {
	await resetAppState(page);
	await createFirstFile(page);
	// Local samples exist, so the panel shows the local table next to the import.
	await openPerformanceSection(page);
	await page.getByTestId('performance-toggle').click();
	await page.keyboard.press('Escape');
	await page.locator('button[data-mode="read"]').click();
	await expect(page.locator('.mdsh-preview')).toBeVisible();
	await expect.poll(() => countSamples(page, 'modeSwitch'), { timeout: 10_000 }).toBeGreaterThan(0);

	// The fixture is a real report written by scripts/benchmark-interactions.mjs
	// on the library-900 corpus (see the README next to the fixture).
	const report = readFileSync(
		new URL('./fixtures/performance/benchmark-interactions.json', import.meta.url)
	);
	await openPerformanceSection(page);
	await page.getByTestId('performance-import-input').setInputFiles({
		name: 'benchmark-interactions.json',
		mimeType: 'application/json',
		buffer: report
	});
	const detail = page.getByTestId('performance-import-detail');
	await expect(detail).toBeVisible();
	// The corpus id and version of the imported report are shown.
	const corpus = page.getByTestId('performance-import-corpus');
	await expect(corpus).toContainText('library-900');
	await expect(corpus).toContainText('version 1');
	// The machine class and browser of the imported report are shown.
	const environment = page.getByTestId('performance-import-environment');
	await expect(environment).toContainText('unclassified');
	await expect(environment).toContainText('chromium');
	// The library-900 corpus is not the local library: the verdict says not to
	// compare the values, and the reason is recorded on the detail element.
	await expect(detail).toHaveAttribute('data-reason', 'corpus-sha256');
	await expect(page.getByTestId('performance-import-result')).toContainText(
		'Ne comparez pas les valeurs'
	);
	// The imported values are listed in the panel next to the local table.
	const row = page.getByTestId('performance-import-row-documentSwitch-frameMs');
	await expect(row).toBeVisible();
	const cells = row.locator('td');
	await expect(cells.nth(0)).toHaveText('frameMs');
	await expect(cells.nth(1)).not.toHaveText('0');
	await expect(cells.nth(2)).not.toHaveText('');
	await expect(cells.nth(3)).not.toHaveText('');
	// The local samples table is still there for the comparison.
	await expect(page.getByTestId('performance-row-modeSwitch')).toBeVisible();
	await page.keyboard.press('Escape');
});

test('records a long task as its own series, not as a frame gap', async ({ page }) => {
	await resetAppState(page);
	await createFirstFile(page);
	// Engines without the longtask entry type cannot record one.
	const supported = await page.evaluate(
		() =>
			typeof PerformanceObserver === 'function' &&
			PerformanceObserver.supportedEntryTypes.includes('longtask')
	);
	if (!supported) test.skip(true, 'this engine has no longtask entry type');
	await openPerformanceSection(page);
	await page.getByTestId('performance-toggle').click();
	await page.keyboard.press('Escape');
	// A 200 ms busy loop blocks the main thread: one long task. The loop runs
	// in a setTimeout task: a script evaluated through the driver protocol is
	// not reported as a long task by the engine.
	await page.evaluate(() => {
		setTimeout(() => {
			const start = performance.now();
			while (performance.now() - start < 200) {
				// Busy wait: this is the long task under test.
			}
		}, 0);
	});
	await expect.poll(() => countSamples(page, 'longtask'), { timeout: 10_000 }).toBeGreaterThan(0);
	await openPerformanceSection(page);
	await expect(page.getByTestId('performance-row-longtask')).toBeVisible();
	// The export carries the longtask series, and no frame row carries a long
	// task duration: one stall must not count twice or mix two quantities.
	const downloadPromise = page.waitForEvent('download');
	await page.getByTestId('performance-export-json').click();
	const download = await downloadPromise;
	const report = JSON.parse(readFileSync((await download.path())!, 'utf8'));
	expect(report.summary.longtask?.ms?.runs).toBeGreaterThan(0);
	expect(Array.isArray(report.samples.longtask)).toBe(true);
	const frameRows = report.samples.frame ?? [];
	expect(frameRows.every((row: { detail?: string }) => row.detail !== 'longtask')).toBe(true);
	await page.keyboard.press('Escape');
});

test('keeps the samples across a reload and stops when disabled', async ({ page }) => {
	await resetAppState(page);
	await createFirstFile(page);
	await openPerformanceSection(page);
	await page.getByTestId('performance-toggle').click();
	await page.keyboard.press('Escape');
	await page.locator('button[data-mode="read"]').click();
	await expect(page.locator('.mdsh-preview')).toBeVisible();
	// Wait until the samples are stored: a reload must not lose an in-flight write.
	await expect.poll(() => countSamples(page, 'startup'), { timeout: 10_000 }).toBeGreaterThan(0);
	await expect.poll(() => countSamples(page, 'modeSwitch'), { timeout: 10_000 }).toBeGreaterThan(0);

	// Reload: the bootstrap re-installs the sampler and the samples survive.
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ state: 'visible' });
	await openPerformanceSection(page);
	await expect(page.getByTestId('performance-row-modeSwitch')).toBeVisible();
	await expect(page.getByTestId('performance-row-startup')).toBeVisible();

	// Disable: the toggle turns off and no new sample is recorded.
	await page.getByTestId('performance-toggle').click();
	await expect(page.getByTestId('performance-toggle')).toHaveAttribute('aria-pressed', 'false');
	await page.keyboard.press('Escape');
	await page.locator('button[data-mode="source"]').click();
	await expect(page.locator('.cm-content').first()).toBeVisible();
	await openPerformanceSection(page);
	const runs = await page
		.getByTestId('performance-row-modeSwitch')
		.locator('td')
		.first()
		.textContent();
	await page.keyboard.press('Escape');
	await page.locator('button[data-mode="read"]').click();
	await expect(page.locator('.mdsh-preview')).toBeVisible();
	await openPerformanceSection(page);
	await expect(page.getByTestId('performance-row-modeSwitch').locator('td').first()).toHaveText(
		runs ?? ''
	);
	await page.keyboard.press('Escape');

	// Clear deletes every sample.
	await openPerformanceSection(page);
	await page.getByTestId('performance-clear').click();
	await expect(page.getByTestId('performance-empty')).toBeVisible();
	await page.keyboard.press('Escape');
});

// Issue #945 acceptance row: the performance panel passes the axe
// color-contrast and accessibility rules in the light and dark themes, in
// English and French, on Chromium and WebKit. The panel is inside the
// Settings dialog, so the scan targets the dialog.
test('the performance panel passes axe color-contrast in both themes and locales', async ({
	page,
	browserName
}) => {
	test.skip(
		browserName !== 'chromium' && browserName !== 'webkit',
		'only Chromium and WebKit are in the project selection for this spec'
	);
	for (const locale of ['en', 'fr'] as const) {
		for (const theme of ['light', 'dark'] as const) {
			await resetAppState(page);
			await createFirstFile(page);
			// resetAppState forces mdsh:locale to fr in its init script. Set the
			// locale and theme after the reset, then reload so the app reads them.
			await page.evaluate(
				([selectedLocale, selectedTheme]) => {
					localStorage.setItem('mdsh:locale', selectedLocale);
					localStorage.setItem('mdsh:theme', selectedTheme);
				},
				[locale, theme]
			);
			await page.reload();
			// The theme attribute comes from an early inline script, before the
			// shell binds its keyboard shortcuts. Wait for the shell, like
			// resetAppState does, or the settings shortcut is lost.
			await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({
				state: 'visible',
				timeout: 15_000
			});
			await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
			await openPerformanceSection(page);
			await expect(page.getByTestId('performance-panel')).toBeVisible();
			// Record one sample so the table rows render, not only the empty state.
			await page.getByTestId('performance-toggle').click();
			await page.keyboard.press('Escape');
			await page.locator('button[data-mode="read"]').click();
			await expect(page.locator('.mdsh-preview')).toBeVisible();
			await expect
				.poll(() => countSamples(page, 'modeSwitch'), { timeout: 10_000 })
				.toBeGreaterThan(0);
			await openPerformanceSection(page);
			await expect(page.getByTestId('performance-table')).toBeVisible();
			const results = await new AxeBuilder({ page })
				.include('[role="dialog"]')
				.withRules(['color-contrast'])
				.analyze();
			const contrast = results.violations.filter((v) => v.id === 'color-contrast');
			expect(
				contrast,
				`color-contrast violations in ${locale} ${theme}: ${contrast
					.map((v) => v.nodes.map((n) => JSON.stringify(n.target)).join(', '))
					.join('; ')}`
			).toEqual([]);
			const blocking = results.violations.filter(
				(v) => v.impact === 'critical' || v.impact === 'serious'
			);
			expect(
				blocking,
				`blocking violations in ${locale} ${theme}: ${blocking
					.map((v) => `${v.impact}: ${v.id}`)
					.join('; ')}`
			).toEqual([]);
			await page.keyboard.press('Escape');
		}
	}
});
