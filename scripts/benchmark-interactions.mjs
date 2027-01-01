// Measure the user-centered interactions of issue 993 in a desktop browser, or in
// the native WebView of DeckMark Desktop with `--native`. The
// command reads local fixtures, writes one local JSON report, and sends no
// telemetry. The report records the host load average at the start and at the
// end of the run. docs/PERFORMANCE.md defines the budgets and the report format.
//
//   BASE_PATH='' npm run build
//   node scripts/benchmark-interactions.mjs --output /tmp/interactions.json
//
// A native run needs the Desktop build in `build/`, a binary of it with the
// `native-smoke` feature, and the identity of the device. It has no budget.
//
//   node scripts/benchmark-interactions.mjs --native PATH/release/deckmark \
//     --device-model "MacBook Air M4" --webview-version "WKWebView 27.3" \
//     --output /tmp/native-interactions.json
//
// `--profile FILE` also writes one Chromium CPU profile over all samples and
// prints the named functions. Use it with `vite build --minify false` and one
// interaction. The profiler adds cost, so do not use its times as results.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { loadavg, platform, release, version as osVersion } from 'node:os';
import { chromium, firefox, webkit } from '@playwright/test';
import { attributeProfile, environmentIdentity, round, summarize } from './benchmark-shared.mjs';
import { interactionCorpus } from './benchmark-fixtures/interactions.mjs';
import { openNativePage } from './native-page.mjs';

const projectRoot = resolve(import.meta.dirname, '..');
const browserTypes = { chromium, firefox, webkit };
const contentTypes = {
	'.css': 'text/css; charset=utf-8',
	'.html': 'text/html; charset=utf-8',
	'.js': 'application/javascript; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.webmanifest': 'application/manifest+json',
	'.woff2': 'font/woff2'
};
const names = [
	'documentSwitch',
	'documentFirstOpen',
	'largeDocumentOpen',
	'search',
	'modeSwitchRead',
	'modeSwitchEdit',
	'modeSwitchReadLarge',
	'modeSwitchEditLarge'
];

function parseArguments(args) {
	const options = {
		browser: 'chromium',
		runs: 20,
		corpus: 'library-900',
		build: join(projectRoot, 'build'),
		budgets: join(projectRoot, 'scripts/interaction-budgets.json'),
		machineClass: 'unclassified',
		interactions: names,
		output: null,
		profile: null,
		enforce: false,
		native: null,
		deviceModel: null,
		webviewVersion: null
	};
	for (let index = 0; index < args.length; index += 1) {
		const arg = args[index];
		if (arg === '--enforce-budgets') {
			options.enforce = true;
			continue;
		}
		const value = args[++index];
		if (value === undefined) throw new Error(`Missing value for ${arg}`);
		if (arg === '--browser') options.browser = value;
		else if (arg === '--runs') options.runs = Number(value);
		else if (arg === '--corpus') options.corpus = value;
		else if (arg === '--build') options.build = resolve(value);
		else if (arg === '--budgets') options.budgets = resolve(value);
		else if (arg === '--machine-class') options.machineClass = value;
		else if (arg === '--interactions') options.interactions = value.split(',');
		else if (arg === '--output') options.output = value;
		else if (arg === '--profile') options.profile = resolve(value);
		else if (arg === '--native') options.native = resolve(value);
		else if (arg === '--device-model') options.deviceModel = value;
		else if (arg === '--webview-version') options.webviewVersion = value;
		else throw new Error(`Unknown argument: ${arg}`);
	}
	if (!browserTypes[options.browser]) throw new Error('--browser is not supported.');
	if (!Number.isInteger(options.runs) || options.runs < 1 || options.runs > 100)
		throw new Error('--runs must be an integer from 1 through 100.');
	const unknown = options.interactions.filter((name) => !names.includes(name));
	if (unknown.length) throw new Error(`Unknown interaction: ${unknown.join(', ')}`);
	if (options.output && !isAbsolute(options.output))
		throw new Error('--output must be an absolute path.');
	if (options.native && !(options.deviceModel && options.webviewVersion))
		throw new Error('--native needs --device-model and --webview-version.');
	if (options.native && (options.profile || options.enforce))
		throw new Error('--native has no profile and no budget.');
	return options;
}

async function buildIdentity(root) {
	const files = (await readdir(root, { recursive: true, withFileTypes: true }))
		.filter((entry) => entry.isFile())
		.map((entry) => join(entry.parentPath, entry.name))
		.sort();
	const hash = createHash('sha256');
	for (const file of files)
		hash
			.update(`${relative(root, file)}\0`)
			.update(await readFile(file))
			.update('\0');
	const edition = JSON.parse(await readFile(join(root, 'edition.json'), 'utf8'));
	return {
		mode: 'production-static',
		edition: edition.edition,
		version: edition.version,
		source: edition.sourceSha,
		files: files.length,
		sha256: hash.digest('hex')
	};
}

/** The identity that a native or physical result must have. */
async function nativeDevice(options, build) {
	// A debug binary is not a valid result, so the report names the profile.
	const profile = /[\\/](release|debug)[\\/]/.exec(options.native)?.[1] ?? 'unknown profile';
	const sha256 = createHash('sha256')
		.update(await readFile(options.native))
		.digest('hex');
	return {
		model: options.deviceModel,
		os: `${platform()} ${osVersion()} ${release()}`,
		webview: options.webviewVersion,
		build: `${build.version} ${build.source} ${profile} ${sha256}`
	};
}

async function startServer(root) {
	const index = join(root, 'index.html');
	const server = createServer(async (request, response) => {
		const { pathname } = new URL(request.url ?? '/', 'http://127.0.0.1');
		let path = resolve(root, `.${decodeURIComponent(pathname)}`);
		const inside = path.startsWith(root + sep);
		if (!inside || !(await stat(path).catch(() => null))?.isFile()) path = index;
		response.writeHead(200, {
			'Cache-Control': 'no-store',
			'Content-Type': contentTypes[extname(path)] ?? 'application/octet-stream'
		});
		response.end(await readFile(path));
	});
	await new Promise((done) => server.listen(0, '127.0.0.1', done));
	return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

async function ready(page) {
	await page
		.locator('.mdsh-shell[aria-busy="false"]:not([inert])')
		.waitFor({ state: 'visible', timeout: 30_000 });
}

async function seed(page, corpus) {
	// The native WebDriver refuses a large request, so write the rows in batches.
	for (let offset = 0; offset < corpus.documents.length; offset += 20)
		await seedRows(page, {
			documents: corpus.documents.slice(offset, offset + 20),
			project: offset === 0 ? corpus.project : null,
			clear: offset === 0
		});
}

async function seedRows(page, rows) {
	await page.evaluate(async ({ documents, project, clear }) => {
		const database = await new Promise((done, fail) => {
			const request = indexedDB.open('mdsh');
			request.onsuccess = () => done(request.result);
			request.onerror = () => fail(request.error);
		});
		await new Promise((done, fail) => {
			const transaction = database.transaction(['drafts', 'projects'], 'readwrite');
			const drafts = transaction.objectStore('drafts');
			if (clear) drafts.clear();
			for (const row of documents) drafts.put(row);
			if (project) transaction.objectStore('projects').put(project);
			transaction.oncomplete = () => done(undefined);
			transaction.onerror = () => fail(transaction.error);
		});
		database.close();
		localStorage.setItem('mdsh:activeId', 'bench-000');
		localStorage.setItem('mdsh:mode', 'source');
		localStorage.setItem('mdsh:locale', 'en');
	}, rows);
}

/**
 * One clock for every interaction, in the page. It starts immediately before
 * the event. `contentMs` ends at the first animation frame that has the target
 * content. `frameMs` ends one frame later, after a paint opportunity.
 */
async function installClock(page) {
	await page.evaluate(() => {
		window.__interactionErrors = [];
		window.addEventListener('error', (event) => window.__interactionErrors.push(event.message));
		const visible = (selector) => {
			const element = document.querySelector(selector);
			return element && element.getClientRects().length > 0 ? element : null;
		};
		const checks = {
			document: ({ id, text }) =>
				document.querySelector('header input')?.value === id &&
				!!visible('.mdsh-source-mode .cm-content')?.textContent?.includes(text),
			// The restored scroll position decides which lines exist in the DOM.
			source: () => !!visible('.mdsh-source-mode .cm-content')?.textContent,
			search: ({ text }) =>
				[...document.querySelectorAll('.search-hit mark')].some(
					(mark) => mark.textContent.trim() === text
				),
			read: ({ text }) => {
				const preview = visible('.mdsh-read .mdsh-preview');
				return preview?.getAttribute('aria-busy') === 'false' && preview.textContent.includes(text);
			},
			edit: ({ text }) => !!visible('.milkdown .ProseMirror')?.textContent?.includes(text)
		};
		window.__interaction = ({ selector, value, check, expected }) =>
			new Promise((done, fail) => {
				const target = document.querySelector(selector);
				if (!target) return fail(new Error(`Missing target: ${selector}`));
				if (checks[check](expected)) return fail(new Error('The target content already exists.'));
				const startedAt = performance.now();
				if (value === undefined) target.click();
				else {
					target.value = value;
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

async function idle(page) {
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

const file = (index) => `bench-${String(index).padStart(3, '0')}`;
const title = (index) => `Benchmark note ${String(index).padStart(3, '0')}`;
const openFile = (id, text) => ({
	selector: `button[data-file-id="${id}"]`,
	check: 'document',
	expected: { id, text }
});
const openMode = (mode, check, text) => ({
	selector: `button[data-mode="${mode}"]`,
	check,
	expected: { text }
});

async function measure(page, session, names, runs) {
	const samples = {};
	const step = async (action) => {
		await page.evaluate((input) => window.__interaction(input), action);
		await idle(page);
	};
	const taskMs = async () => {
		if (!session) return null;
		const { metrics } = await session.send('Performance.getMetrics');
		return metrics.find((metric) => metric.name === 'TaskDuration').value * 1000;
	};
	const sample = async (name, action) => {
		await idle(page);
		const before = await taskMs();
		const result = await page.evaluate((input) => window.__interaction(input), action);
		await idle(page);
		// Main-thread time also includes the work after the visible frame.
		const after = await taskMs();
		(samples[name] ??= []).push({
			syncMs: round(result.syncMs),
			contentMs: round(result.contentMs),
			frameMs: round(result.frameMs),
			mainThreadMs: before === null ? null : round(after - before)
		});
	};
	if (names.includes('documentSwitch')) {
		// One unmeasured pass reads the bodies and compiles the switch path.
		for (let index = 1; index <= 6; index += 1) await step(openFile(file(index), title(index)));
		for (let run = 0; run < runs; run += 1) {
			const index = (run % 6) + 1;
			await sample('documentSwitch', openFile(file(index), title(index)));
		}
	}
	if (names.includes('documentFirstOpen'))
		for (let run = 0; run < Math.min(runs, 20); run += 1)
			await sample('documentFirstOpen', openFile(file(run + 7), title(run + 7)));
	const large = openFile('bench-large', title(999));
	const home = openFile(file(0), title(0));
	if (names.includes('largeDocumentOpen')) {
		await step(large);
		for (let run = 0; run < runs; run += 1) {
			await step(home);
			await sample('largeDocumentOpen', large);
		}
	}
	if (names.includes('search')) {
		await page.locator('.mdsh-sidebar-search-field').click();
		await page.locator('.search-input').waitFor({ state: 'visible' });
		for (let run = -1; run < runs; run += 1) {
			const text = title(run + 101);
			const action = {
				selector: '.search-input',
				value: text,
				check: 'search',
				expected: { text }
			};
			if (run < 0) await step(action);
			else await sample('search', action);
		}
		await page.locator('.search-close').click();
	}
	const tail = 'Inline math';
	for (const [suffix, id, text] of [
		['', file(30), title(30)],
		['Large', 'bench-large', title(999)]
	]) {
		const wanted = ['Read', 'Edit'].filter((mode) => names.includes(`modeSwitch${mode}${suffix}`));
		if (!wanted.length) continue;
		await page.evaluate(
			(input) => {
				// The previous group can end on this document.
				if (document.querySelector('header input')?.value !== input.expected.id)
					return window.__interaction(input);
			},
			openFile(id, text)
		);
		for (const mode of wanted) {
			const action =
				mode === 'Read' ? openMode('read', 'read', tail) : openMode('wysiwyg', 'edit', tail);
			for (let run = -1; run < runs; run += 1) {
				if (run < 0) await step(action);
				else await sample(`modeSwitch${mode}${suffix}`, action);
				await step(openMode('source', 'source', ''));
			}
		}
	}
	return samples;
}

/**
 * Fail closed: a missing class, a different corpus version, a missing
 * interaction or too few samples never gives the status `ok`.
 */
function evaluate(report, budgets, checked) {
	const machine = budgets.machineClasses[report.machineClass];
	const problems = [];
	if (budgets.schema !== 'deckmark-interaction-budgets/1') problems.push('budget-schema');
	if (!machine) problems.push('machine-class-without-budget');
	else {
		if (machine.environmentClass !== report.environmentClass) problems.push('environment-class');
		if (machine.browser !== report.browser.name) problems.push('browser');
		if (report.environment.cpu.logicalProcessors < machine.minimumLogicalProcessors)
			problems.push('logical-processors');
		if (report.environment.totalMemoryBytes < machine.minimumMemoryGb * 1024 ** 3)
			problems.push('memory');
	}
	if (report.corpus.id !== budgets.corpus.id || report.corpus.version !== budgets.corpus.version)
		problems.push('corpus');
	const interactions = {};
	for (const [name, limit] of Object.entries(budgets.budgets)) {
		const measured = report.summary[name]?.[budgets.metric];
		const value = measured?.[budgets.statistic] ?? null;
		let status = 'ok';
		if (!measured?.measured) status = checked.includes(name) ? 'missing' : 'not-selected';
		else if (!measured.complete || measured.runs < budgets.minimumRuns)
			status = 'insufficient-samples';
		else if (value > limit) status = 'over-budget';
		interactions[name] = { limit, value, status };
	}
	const statuses = Object.values(interactions).map((entry) => entry.status);
	const status = problems.length
		? 'invalid'
		: statuses.includes('over-budget')
			? 'over-budget'
			: statuses.every((entry) => entry === 'ok')
				? 'ok'
				: 'incomplete';
	return { status, problems, metric: budgets.metric, statistic: budgets.statistic, interactions };
}

const options = parseArguments(process.argv.slice(2));
const corpus = await interactionCorpus(options.corpus);
const build = await buildIdentity(options.build);
const native = options.native
	? await openNativePage(options.native, Number(process.env.TAURI_WEBDRIVER_PORT ?? 4465))
	: null;
const { server, url } = native ? {} : await startServer(options.build);
const browser = native ? null : await browserTypes[options.browser].launch();
try {
	const errors = [];
	let page = native;
	if (browser) {
		const context = await browser.newContext({
			locale: 'en-US',
			serviceWorkers: 'block',
			viewport: { width: 1440, height: 1200 }
		});
		page = await context.newPage();
		page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
		await page.goto(url);
	}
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
	const session =
		browser && options.browser === 'chromium' ? await page.context().newCDPSession(page) : null;
	await session?.send('Performance.enable');
	if (options.profile) {
		if (!session) throw new Error('--profile needs Chromium.');
		await session.send('Profiler.enable');
		await session.send('Profiler.setSamplingInterval', { interval: 200 });
		await session.send('Profiler.start');
	}
	const loadAtStart = loadavg();
	const samples = await measure(page, session, options.interactions, options.runs);
	if (options.profile) {
		const { profile } = await session.send('Profiler.stop');
		await writeFile(options.profile, JSON.stringify(profile), 'utf8');
		const rows = attributeProfile(profile);
		for (const metric of ['selfMs', 'totalMs'])
			console.table(rows.sort((a, b) => b[metric] - a[metric]).slice(0, 45));
	}
	// Only a native page needs this list. The browser reports its errors above.
	if (native) errors.push(...(await page.evaluate(() => window.__interactionErrors)));
	if (errors.length) throw new Error(`Page errors: ${errors.join('\n')}`);
	const summary = Object.fromEntries(
		Object.entries(samples).map(([name, rows]) => [
			name,
			Object.fromEntries(
				['syncMs', 'contentMs', 'frameMs', 'mainThreadMs'].map((metric) => [
					metric,
					summarize(rows.map((row) => row[metric]))
				])
			)
		])
	);
	const report = {
		schema: 'deckmark-interactions/1',
		environmentClass: native ? 'native-webview' : 'desktop-browser',
		machineClass: options.machineClass,
		device: native ? await nativeDevice(options, build) : null,
		command: ['node', 'scripts/benchmark-interactions.mjs', ...process.argv.slice(2)],
		corpus: corpus.descriptor,
		build,
		browser: native
			? { name: native.name, version: options.webviewVersion, headless: false }
			: { name: options.browser, version: browser.version(), headless: true },
		viewport: await page.evaluate(() => ({ width: innerWidth, height: innerHeight })),
		environment: environmentIdentity({
			loadAverage: { atStart: loadAtStart, atEnd: loadavg() }
		}),
		summary,
		samples
	};
	const budgets = JSON.parse(await readFile(options.budgets, 'utf8'));
	report.budget = evaluate(report, budgets, options.interactions);
	console.table(
		Object.fromEntries(
			Object.entries(summary).map(([name, value]) => [
				name,
				{
					runs: value.frameMs.runs,
					'frame p50': value.frameMs.p50,
					'frame p95': value.frameMs.p95,
					'budget p95': report.budget.interactions[name]?.limit ?? null,
					status: report.budget.interactions[name]?.status ?? null,
					'sync p50': value.syncMs.p50,
					'main thread p50': value.mainThreadMs.p50 ?? null,
					'main thread p95': value.mainThreadMs.p95 ?? null
				}
			])
		)
	);
	console.log(`Budget status: ${report.budget.status} ${report.budget.problems.join(', ')}`);
	if (options.enforce && report.budget.status !== 'ok') process.exitCode = 1;
	if (options.output)
		await writeFile(options.output, `${JSON.stringify(report, null, '\t')}\n`, 'utf8');
} finally {
	await native?.close();
	await browser?.close();
	server?.closeAllConnections();
	server?.close();
}
