// Run the actual binary in a separate profile through its embedded test WebDriver.
// Packaged installers contain no test server or additional permissions.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
	existsSync,
	mkdtempSync,
	mkdirSync,
	openSync,
	readFileSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { release as osRelease, tmpdir, version as osVersion } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { testSource } from './test-source.mjs';
import { nativeDiskRaces } from './native-disk-races.mjs';
import { nativeExportCancellation } from './native-export-cancellation.mjs';
import { nativePresentationPdf } from './native-presentation.mjs';
import { checkDesktopTools } from './native-desktop-tools.mjs';
import { nativeProjects } from './native-projects.mjs';
import { nativeGit } from './native-git.mjs';
import { nativeCapture } from './native-capture.mjs';
import { processTreeMemory } from './native-process-memory.mjs';
import { stopChild } from './native-smoke-process.mjs';

const binary = resolve(
	process.env.NATIVE_BINARY ??
		`src-tauri/target/debug/deckmark${process.platform === 'win32' ? '.exe' : ''}`
);
const binarySha256 = (() => {
	const bytes = readFileSync(binary);
	assert.ok(
		bytes.includes(Buffer.from('[mdsh-native-startup]')),
		'Build with --features native-smoke before running this workflow'
	);
	assert.ok(
		bytes.includes(Buffer.from('io.github.thomascrouzet.deckmark.smoke')),
		'Use tauri.smoke.conf.json to isolate native test data'
	);
	return createHash('sha256').update(bytes).digest('hex');
})();
const port = Number(process.env.TAURI_WEBDRIVER_PORT ?? 4457);
const endpoint = `http://127.0.0.1:${port}`;
const output = resolve(process.env.NATIVE_TEST_OUTPUT ?? 'native-test-results');
mkdirSync(output, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'mdsh-native-'));
const nativeHome = join(temp, 'home');
mkdirSync(nativeHome, { recursive: true });
const nativeProjectRoot = join(temp, 'native-project');
const nativeProjectRegistry = join(temp, 'project-roots.json');
const nativePdfPath = join(temp, 'native.pdf');
const nativeDataStoreId = randomBytes(16).toString('hex');
const diskGate = join(temp, 'disk-gate');
const panelMarker = join(temp, 'print-panel');
const title = `Native ${Date.now()}`;
let fixture = join(temp, `${title} été.md`);
const image = `data:image/png;base64,${readFileSync(resolve('static/pwa-192x192.png')).toString('base64')}`;
const tallImage = Buffer.from(
	'<svg xmlns="http://www.w3.org/2000/svg" width="600" height="5000"><path fill="#00aa00" d="M0 0h600v5000H0z"/><path fill="#ff0000" d="M0 0h600v200H0z"/><path fill="#0000ff" d="M0 4800h600v200H0z"/></svg>'
).toString('base64');
const pdfTail =
	process.platform === 'darwin'
		? `\n\n![Tall image](data:image/svg+xml;base64,${tallImage})\n\n${Array.from({ length: 45 }, (_, index) => `Native PDF paragraph ${index + 1}.`).join('\n\n')}\n\nNATIVE_PDF_END\n`
		: '';
writeFileSync(
	fixture,
	`# ${title}\n\nTexte Unicode été.\n\n![Image](${image})\n\n$e^{i\\pi}+1=0$\n\n\`\`\`mermaid\ngraph LR\nA --> B\n\`\`\`\n${pdfTail}`
);
const log = openSync(join(output, 'application.log'), 'w');
const runStartedAt = performance.now();
/** @type {import('node:child_process').ChildProcess | undefined} */
let app;
/** @type {import('node:child_process').ChildProcess | undefined} */
let secondary;
let session = '';
/** @type {{ pid?: number, startedAt: string, exitCode: number | null, signal: string | null, exitedAt?: string, error?: string } | undefined} */
let currentProcess;
/** @type {NonNullable<typeof currentProcess>[]} */
const processes = [];
/** @type {{ label: string, atMs: number, bytes: number, mb: number, processes: number | null }[]} */
const memorySamples = [];
/** @type {Record<string, number | number[]>} */
const timings = {};
const features = {
	ai: {
		present: false,
		reason:
			'The product has no AI feature or AI setting. The suite does not claim AI-disabled coverage.'
	},
	annotations: {
		present: false,
		reason: 'The product has no annotation workflow. The suite does not claim annotation coverage.'
	},
	snippets: {
		present: false,
		reason:
			'The product has no reusable snippet feature. The suite checks built-in templates instead.'
	},
	templates: {
		present: true,
		reason: 'Built-in templates create a new note from the New File dialog.'
	}
};
/** @type {Record<string, unknown>} */
const results = {
	...testSource(join(output, 'source-runtime')),
	platform: process.platform,
	arch: process.arch,
	runtimeIdentity: {
		platform: process.platform,
		release: osRelease(),
		version: osVersion(),
		arch: process.arch,
		node: process.version
	},
	binary,
	nativeProfile: nativeHome,
	nativeDataStoreId,
	pdfDestination: nativePdfPath,
	binarySha256,
	source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
	checks: [],
	features,
	timings,
	memory: memorySamples,
	fixture: { title, markdown: readFileSync(fixture, 'utf8') },
	processes
};
/** @param {string} name */
const passed = (name) => {
	/** @type {string[]} */ (results.checks).push(name);
	console.log(`OK ${name}`);
};
/** @param {string} label */
function sampleMemory(label) {
	if (!app?.pid) return null;
	try {
		const sample = {
			label,
			atMs: Number((performance.now() - runStartedAt).toFixed(1)),
			...processTreeMemory(app.pid)
		};
		memorySamples.push(sample);
		return sample;
	} catch (error) {
		results.memoryError = String(error);
		return null;
	}
}

function smokeEnvironment() {
	return {
		...process.env,
		HOME: nativeHome,
		CFFIXED_USER_HOME: nativeHome,
		XDG_CONFIG_HOME: join(nativeHome, '.config'),
		XDG_DATA_HOME: join(nativeHome, '.local', 'share'),
		XDG_CACHE_HOME: join(nativeHome, '.cache'),
		APPDATA: join(nativeHome, 'AppData', 'Roaming'),
		LOCALAPPDATA: join(nativeHome, 'AppData', 'Local'),
		MDSH_SMOKE_DATA_STORE_ID: nativeDataStoreId,
		TAURI_WEBDRIVER_PORT: String(port)
	};
}
/** @param {string} path @param {unknown} [body] @param {string} [method] */
async function request(path, body, method = 'POST') {
	const response = await fetch(`${endpoint}${path}`, {
		method,
		headers: { 'content-type': 'application/json' },
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
		signal: AbortSignal.timeout(30_000)
	}).catch((error) => {
		results.lastDriverResponse = {
			path,
			method,
			at: new Date().toISOString(),
			error: String(error),
			cause: String(error.cause ?? '')
		};
		throw error;
	});
	const data = await response.json();
	results.lastDriverResponse = {
		path,
		method,
		at: new Date().toISOString(),
		status: response.status,
		...(data.value?.error ? { error: data.value.error, message: data.value.message } : {}),
		...(path === '/status' ? { value: data.value } : {})
	};
	if (!response.ok || data.value?.error) {
		throw Object.assign(new Error(JSON.stringify(data)), { webdriverError: data.value?.error });
	}
	return data.value;
}
/** @param {string} script @param {unknown[]} [args] */
const execute = (script, args = []) =>
	request(`/session/${session}/execute/sync`, { script, args });
/** @param {string} script @param {unknown[]} [args] */
const executeAsync = (script, args = []) =>
	request(`/session/${session}/execute/async`, { script, args });

/** @param {string} key @param {boolean} [shift] */
async function nativeShortcut(key, shift = false) {
	// A restored document can appear before the native menu is installed.
	const deadline = Date.now() + 30_000;
	do {
		const handled = await executeAsync(
			`const done = arguments[arguments.length - 1]; window.__TAURI__.core.invoke('desktop_smoke_key', { key: arguments[0], shift: arguments[1] }).then(done, error => done({ error: String(error) }));`,
			[key, shift]
		);
		// Retry only a missing binding. An uncertain IPC result must not run twice.
		assert.equal(typeof handled, 'boolean', JSON.stringify(handled));
		if (handled) return;
		await delay(150);
	} while (Date.now() < deadline);
	throw new Error(`Native shortcut is unavailable: ${shift ? 'Shift+' : ''}${key}`);
}
/** @param {boolean} printing */
const diagramIsReadable = (printing) =>
	execute(
		`const root = arguments[0] ? document.getElementById('mdsh-native-print')?.shadowRoot : document.querySelector('.mdsh-preview');
		const nodes = Array.from(root?.querySelectorAll('svg .node') ?? []);
		return nodes.map(node => node.textContent.trim()).sort().join('|') === 'A|B' && nodes.every(node => {
			const label = node.querySelector('text');
			const rect = node.querySelector('rect');
			if (!label || !rect || label.getBBox().width <= 0) return false;
			const fill = getComputedStyle(rect).fill;
			return fill !== 'rgb(0, 0, 0)' && fill !== 'none' && getComputedStyle(label).fill !== 'none';
		});`,
		[printing]
	);
/** @param {() => Promise<unknown>} check @param {string} label @param {number} [timeout] */
async function until(check, label, timeout = 30_000) {
	const deadline = Date.now() + timeout;
	let last;
	while (Date.now() < deadline) {
		// A process exit is fatal. Do not treat it as temporary driver unavailability.
		if (currentProcess?.error || currentProcess?.exitedAt) {
			throw new Error(
				`Native process unavailable during ${label}: ${JSON.stringify(currentProcess)}`
			);
		}
		try {
			const value = await check();
			if (value) return value;
			last = undefined;
		} catch (error) {
			last = error;
		}
		await delay(150);
	}
	throw new Error(
		`Timeout ${label}: ${last ? String(last) : JSON.stringify(results.lastDriverResponse ?? 'condition false')}`
	);
}
/** @param {string} selector */
async function click(selector) {
	await until(
		() =>
			execute(
				'const element = document.querySelector(arguments[0]); if (!element || !element.getClientRects().length) return false; element.click(); return true;',
				[selector]
			),
		`click ${selector}`,
		45_000
	);
}

/** @param {boolean} [openFile] */
function launch(openFile = true) {
	app = spawn(binary, openFile ? [fixture] : [], {
		stdio: ['ignore', log, log],
		env: {
			...smokeEnvironment(),
			MDSH_SMOKE_PDF: nativePdfPath,
			MDSH_SMOKE_DISK_GATE: diskGate,
			MDSH_NATIVE_PROJECT_ROOT: nativeProjectRoot,
			MDSH_NATIVE_PROJECT_REGISTRY: nativeProjectRegistry,
			MDSH_NATIVE_BACKUP_ROOT: join(output, 'desktop-tools'),
			MDSH_SMOKE_PRINT_PANEL: panelMarker
		}
	});
	const state = { startedAt: new Date().toISOString(), exitCode: null, signal: null };
	currentProcess = state;
	processes.push(currentProcess);
	const launched = currentProcess;
	app.once('spawn', () => {
		if (app?.pid !== undefined) launched.pid = app.pid;
	});
	app.once('error', (error) => {
		launched.error = String(error);
	});
	app.once('exit', (code, signal) => {
		launched.exitCode = code;
		launched.signal = signal;
		launched.exitedAt = new Date().toISOString();
	});
}

async function deliverFixture() {
	const second = spawn(binary, [fixture], {
		stdio: ['ignore', log, log],
		env: smokeEnvironment()
	});
	secondary = second;
	const [exitCode, exitSignal] = await Promise.race([
		once(second, 'exit'),
		delay(10_000).then(() => {
			throw new Error('Second instance did not exit');
		})
	]);
	secondary = undefined;
	assert.equal(exitCode, 0, 'Second instance must exit successfully');
	assert.equal(exitSignal, null, 'Second instance must not be terminated by a signal');
}

function collectWindowsDiagnostics() {
	if (process.platform !== 'win32' || !app?.pid) return;
	results.windowsDiagnostics = {
		pid: app.pid,
		port,
		cwd: process.cwd(),
		fixture
	};
	try {
		execFileSync(
			'powershell.exe',
			[
				'-NoLogo',
				'-NoProfile',
				'-NonInteractive',
				'-File',
				resolve('scripts/native-windows-diagnostics.ps1'),
				'-OutputDirectory',
				output,
				'-ApplicationPid',
				String(app.pid),
				'-DriverPort',
				String(port)
			],
			{ encoding: 'utf8', timeout: 10000, maxBuffer: 1024 * 1024, windowsHide: true }
		);
	} catch (error) {
		// Diagnostics must not replace the original failure or restart the application.
		results.windowsDiagnosticsError = String(error);
		try {
			writeFileSync(join(output, 'windows-diagnostics-error.log'), String(error));
		} catch {
			/**
			 * The main JSON also retains the collection error.
			 */
		}
	}
}

/** @param {boolean} [expectDocument] */
async function connect(expectDocument = true) {
	await until(
		async () => (await request('/status', undefined, 'GET')).ready === true,
		'WebDriver window ready',
		process.platform === 'win32' ? 120_000 : 30_000
	);
	const created = await request('/session', {
		capabilities: { alwaysMatch: { 'wdio:tauriServiceOptions': { windowLabel: 'main' } } }
	});
	session = created.sessionId;
	results.runtime = created.capabilities;
	results.runtimeIdentity = {
		...results.runtimeIdentity,
		webview: {
			browserName: created.capabilities?.browserName ?? null,
			browserVersion: created.capabilities?.browserVersion ?? null,
			platformName: created.capabilities?.platformName ?? null
		}
	};
	try {
		await until(
			() =>
				execute(
					'return document.querySelector(".mdsh-shell")?.getAttribute("aria-busy") === "false" && !document.querySelector(".mdsh-shell")?.hasAttribute("inert");'
				),
			'native application ready',
			45_000
		);
	} catch (error) {
		const state = await execute(`return {
			title: document.title,
			shell: document.querySelector('.mdsh-shell')?.outerHTML.slice(0, 500),
			body: document.body?.innerText.slice(0, 500)
		};`);
		throw new Error(`${String(error)}; state=${JSON.stringify(state)}`, { cause: error });
	}
	await waitForNativeOpenDelivery();
	if (!expectDocument) return;
	await until(
		() =>
			execute(
				'return [...document.querySelectorAll("input")].some(node => node.value.includes(arguments[0]))',
				[title]
			),
		'cold association acknowledged',
		45_000
	);
	await until(
		() => execute('return !!document.querySelector("button[data-mode=source]")'),
		'document opened'
	);
}
async function reload() {
	await execute('window.__mdshBeforeReload = true;');
	const timeouts = await request(`/session/${session}/timeouts`, undefined, 'GET');
	// Navigation can clear the intermediate result of a driver command.
	// Short probes can resume in the new document.
	await request(`/session/${session}/timeouts`, { script: 2_000 });
	try {
		await request(`/session/${session}/refresh`, {}).catch((error) => {
			if (!['script timeout', 'javascript error'].includes(error.webdriverError)) throw error;
		});
		await until(
			() =>
				execute(
					'return window.__mdshBeforeReload !== true && document.querySelector(".mdsh-shell")?.getAttribute("aria-busy") === "false" && !document.querySelector(".mdsh-shell")?.hasAttribute("inert") && !!document.querySelector("button[data-mode=source]") && [...document.querySelectorAll("input")].some(node => node.value.includes(arguments[0]));',
					[title]
				),
			'reload into a ready document'
		);
	} finally {
		await request(`/session/${session}/timeouts`, { script: timeouts.script });
	}
	await waitForNativeOpenDelivery();
	passed('native reload restores the durable document');
}

async function waitForNativeOpenDelivery() {
	// Restored drafts can render before argv ingestion. Only the product acknowledges the queue.
	await until(
		async () => {
			const pending = await executeAsync(
				`const done = arguments[arguments.length - 1];
				window.__TAURI__.core.invoke('take_pending_open_paths', { excludePaths: [] }).then(
					pending => done({ grants: pending.grants.length, rejected: pending.rejected.length, remaining: pending.remaining }),
					error => done({ error: String(error) })
				);`
			);
			assert.equal(pending.error, undefined, `Native delivery failed: ${JSON.stringify(pending)}`);
			return pending.grants === 0 && pending.rejected === 0 && pending.remaining === 0;
		},
		'native open delivery acknowledged',
		45_000
	);
}

async function drafts() {
	return executeAsync(
		`const done = arguments[arguments.length - 1]; const req = indexedDB.open('mdsh'); req.onerror = () => done([]); req.onsuccess = () => { const db = req.result; const q = db.transaction('drafts').objectStore('drafts').getAll(); q.onsuccess = () => { db.close(); done(q.result); }; };`
	);
}
/** @param {string} label */
async function saveLinkedFile(label) {
	await until(
		() =>
			execute(`return document.querySelector('.mdsh-shell')?.getAttribute('aria-busy') === 'false'
			&& !document.querySelector('.mdsh-shell')?.hasAttribute('inert')
			&& (document.querySelector('button[data-mode="wysiwyg"]')?.getAttribute('aria-checked') !== 'true'
				|| !!document.querySelector('.milkdown .ProseMirror'));`),
		`${label}: import complete and editor ready`
	);
	const before = statSync(fixture, { bigint: true }).mtimeNs;
	const draft = (await drafts()).find(
		(/** @type {{name: string}} */ item) => item.name === basename(fixture)
	);
	assert.ok(draft, `${label}: linked draft exists`);
	const saveStartedAt = performance.now();
	// Save is Cmd/Ctrl+S (in place). Cmd/Ctrl+Shift+S is Save As, which opens a
	// dialog that this smoke run never answers.
	if (process.platform === 'darwin') await nativeShortcut('s');
	else
		await execute(`
		window.dispatchEvent(new KeyboardEvent('keydown', {
			key: 's', code: 'KeyS', metaKey: false,
			ctrlKey: true, shiftKey: false, bubbles: true, cancelable: true
		}));
	`);
	// No dialog is answered. Only a direct native write can complete this check.
	await until(async () => statSync(fixture, { bigint: true }).mtimeNs !== before, label);
	const saveSamples = Array.isArray(timings.saveToDiskMs) ? timings.saveToDiskMs : [];
	saveSamples.push(Number((performance.now() - saveStartedAt).toFixed(1)));
	timings.saveToDiskMs = saveSamples;
	const savedContent = readFileSync(fixture, 'utf8');
	assert.ok(savedContent.includes(title));
	// WYSIWYG serialization can update the draft before its debounce completes.
	await until(
		async () =>
			(await drafts()).some(
				(/** @type {{id: string, content: string}} */ item) =>
					item.id === draft.id && item.content === savedContent
			),
		`${label}: saved content matches the durable draft`
	);
	passed(label);
}

// The Settings close button has the "Fermer" aria-label on the phone and tablet layouts.
// On the desktop layout it is the labeled back button at the top of the navigation.
const settingsClose =
	'[role="dialog"][aria-labelledby="settings-title"] :is(button[aria-label="Fermer"], .set-nav-back button)';

// The More menu holds the actions that left the top bar in the redesign.
async function openMoreMenu() {
	await click('#app-toolbar [data-actions-trigger]');
	await until(
		() =>
			execute(
				'const menu = document.querySelector(\'[data-testid="more-menu"]\'); return !!menu && menu.getClientRects().length > 0;'
			),
		'native more menu open'
	);
}

/** @param {string} selector @param {string} text @param {boolean} [prefix] */
async function clickText(selector, text, prefix = false) {
	await until(
		() =>
			execute(
				`const element = [...document.querySelectorAll(arguments[0])].find(node => {
					const text = node.textContent.trim();
					return arguments[2] ? text.startsWith(arguments[1]) : text === arguments[1];
				});
				if (!element || element.disabled || element.closest('[inert]') || !element.getClientRects().length) return false;
				element.click(); return true;`,
				[selector, text, prefix]
			),
		`click ${text}`
	);
}

async function nativeGrantPaths() {
	const paths = await executeAsync(
		`const done = arguments[arguments.length - 1];
		window.__TAURI__.core.invoke('disk_restore_grants').then(
			grants => done(grants.map(grant => grant.path).sort()), error => done({ error: String(error) })
		);`
	);
	assert.ok(Array.isArray(paths), `Native grants could not load: ${JSON.stringify(paths)}`);
	return paths;
}

async function purgeState() {
	const state = await executeAsync(
		`const done = arguments[arguments.length - 1];
		async function rows(name, table, keys = false) {
			return new Promise((resolve, reject) => {
				const request = indexedDB.open(name);
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const db = request.result;
					const tx = db.transaction(table);
					const store = tx.objectStore(table);
					const query = keys ? store.getAllKeys() : store.getAll();
					tx.oncomplete = () => { db.close(); resolve(query.result); };
					tx.onabort = () => { db.close(); reject(tx.error); };
				};
			});
		}
		Promise.all([
			rows('mdsh', 'drafts'), rows('mdsh', 'trashed', true),
			rows('mdsh-fs', 'handles', true), rows('mdsh-fs', 'handles')
		]).then(([drafts, trashIds, linkIds, links]) => done({
			draftIds: drafts.map(row => row.id),
			documents: drafts.map(({ id, name, open }) => ({ id, name, open })),
			trashIds, linkIds, links
		}),
			error => done({ error: String(error) }));`
	);
	assert.equal(state.error, undefined, `Purge state could not load: ${JSON.stringify(state)}`);
	return state;
}

/** @param {string[]} ids */
async function trashLinkedDocuments(ids) {
	const library = '[role="dialog"][aria-label="Bibliothèque de documents"]';
	await clickText('aside button', 'Bibliothèque de documents (', true);
	for (const id of ids) {
		await click(`${library} [data-document-id=${JSON.stringify(id)}] input[type="checkbox"]`);
	}
	await clickText(`${library} button`, 'Supprimer la sélection');
	await clickText('[aria-labelledby="prompt-modal-title"] button', 'Supprimer la sélection');
	await until(
		() =>
			execute(
				'return document.querySelector(arguments[0] + " [role=status]")?.textContent.trim() === "0 document(s) sélectionné(s)";',
				[library]
			),
		'linked documents moved to trash'
	);
	const state = await purgeState();
	for (const id of ids) {
		assert.equal(state.draftIds.includes(id), false);
		assert.ok(state.trashIds.includes(id));
		assert.ok(state.linkIds.includes(id));
	}
	await click(`${library} header button`);
	await clickText('aside summary', 'Corbeille (', true);
	await clickText('aside details[open] button', 'Vider la corbeille');
	await clickText('[aria-labelledby="prompt-modal-title"] button', 'Vider la corbeille');
	await until(
		() =>
			execute(
				'return ![...document.querySelectorAll("aside summary")].some(node => node.textContent.trim().startsWith("Corbeille ("));'
			),
		'native trash purge complete'
	);
}

try {
	launch();
	await connect();
	assert.equal(await execute('return !!window.__TAURI_INTERNALS__'), true);
	const identifier = await executeAsync(
		`const done = arguments[arguments.length - 1]; window.__TAURI__.app.getIdentifier().then(done);`
	);
	assert.equal(identifier, 'io.github.thomascrouzet.deckmark.smoke');
	timings.startupToShellMs = Number((performance.now() - runStartedAt).toFixed(1));
	sampleMemory('startup');
	passed('isolated native profile and cold file association');
	if (process.platform === 'linux') {
		assert.ok(process.env.DBUS_SESSION_BUS_ADDRESS, 'Shared D-Bus session is required');
		const reply = execFileSync(
			'dbus-send',
			[
				'--session',
				'--print-reply',
				'--dest=org.freedesktop.DBus',
				'/org/freedesktop/DBus',
				'org.freedesktop.DBus.NameHasOwner',
				`string:${identifier}.SingleInstance`
			],
			{ encoding: 'utf8', timeout: 5_000 }
		);
		assert.match(reply, /boolean true/);
		passed('single instance owns the shared D-Bus service');
	}
	await until(
		async () =>
			(await drafts()).some((/** @type {{content: string}} */ item) =>
				item.content.includes(title)
			),
		'opened file durably stored'
	);
	await click('button[data-mode="wysiwyg"]');
	await saveLinkedFile('native opened file saves without a path dialog');
	await execute(
		`
		const transfer = new DataTransfer();
		transfer.items.add(new File([arguments[0]], arguments[1], { type: 'text/markdown' }));
		window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
	`,
		[readFileSync(fixture, 'utf8'), basename(fixture)]
	);
	await delay(700);
	assert.equal(
		(await drafts()).filter((/** @type {{content: string}} */ item) => item.content.includes(title))
			.length,
		1
	);
	passed('dropping the same linked document does not create a duplicate');
	await execute("localStorage.setItem('mdsh:locale', 'fr');");
	const reloadStartedAt = performance.now();
	await reload();
	timings.reloadMs = Number((performance.now() - reloadStartedAt).toFixed(1));
	await click('button[data-mode="source"]');
	await until(
		() =>
			execute('return document.querySelector(".cm-content")?.textContent?.includes(arguments[0])', [
				title
			]),
		'source text'
	);
	passed('native source editor');
	const themeBefore = await execute('return document.documentElement.dataset.theme ?? "";');
	// The theme toggle is an item of the More menu (decision D4). The timer starts
	// at the item click, as it started at the former top bar button.
	await openMoreMenu();
	const themeStartedAt = performance.now();
	await click('[data-testid="more-menu"] [data-menu-item="theme-toggle"]');
	await until(
		() =>
			execute('return (document.documentElement.dataset.theme ?? "") !== arguments[0];', [
				themeBefore
			]),
		'native theme toggle'
	);
	timings.themeToggleMs = Number((performance.now() - themeStartedAt).toFixed(1));
	const themeAfter = await execute('return document.documentElement.dataset.theme ?? "";');
	await openMoreMenu();
	await click('[data-testid="more-menu"] [data-menu-item="theme-toggle"]');
	await until(
		() =>
			execute('return (document.documentElement.dataset.theme ?? "") !== arguments[0];', [
				themeAfter
			]),
		'native theme restored'
	);
	passed(`native theme toggle changes the theme (${themeBefore || 'default'} to ${themeAfter})`);

	const focusStartedAt = performance.now();
	// Focus mode is offered only while Read is selected.
	await click('button[data-mode="read"]');
	await until(
		() => execute('return !!document.querySelector(".mdsh-preview");'),
		'native read mode before focus'
	);
	await click('[data-testid="focus-toggle"]');
	await until(
		() => execute('return document.body.classList.contains("focus-mode");'),
		'native focus mode on'
	);
	timings.focusToggleMs = Number((performance.now() - focusStartedAt).toFixed(1));
	// Focus mode adds a fixed exit control outside the inert header.
	await clickText('button', 'Quitter le mode focus');
	await until(
		() => execute('return !document.body.classList.contains("focus-mode");'),
		'native focus mode off'
	);
	await click('button[data-mode="source"]');
	await until(
		() => execute('return !!document.querySelector(".cm-content");'),
		'native source mode after focus'
	);
	passed('native focus mode toggles without a restart');

	const templateStartedAt = performance.now();
	// The sidebar New file button shows an icon only; its accessible name starts with the label.
	await click('aside button[aria-label^="Nouveau fichier"]');
	await until(
		() =>
			execute('return !!document.querySelector(`[data-testid="create-template-builtin:todo"]`)'),
		'native template choice'
	);
	await click('[data-testid="create-template-builtin:todo"]');
	await until(
		() => execute('return document.querySelector("header input")?.value === "To-do list";'),
		'native template note created'
	);
	timings.templateCreateMs = Number((performance.now() - templateStartedAt).toFixed(1));
	await sampleMemory('template');
	const linkedId = (await drafts()).find(
		(/** @type {{name: string}} */ item) => item.name === basename(fixture)
	)?.id;
	assert.ok(linkedId, 'The linked fixture draft is available after template creation');
	const switchStartedAt = performance.now();
	await click(`button[data-file-id=${JSON.stringify(linkedId)}]`);
	await until(
		() =>
			execute('return document.querySelector("header input")?.value === arguments[0];', [
				basename(fixture).replace(/\.md$/i, '')
			]),
		'native linked document restored after template creation'
	);
	timings.documentSwitchMs = Number((performance.now() - switchStartedAt).toFixed(1));
	passed('native built-in template creates a note and the linked note reopens');
	// A new note opens in Edit mode, and the linked note keeps that mode. Without
	// this click, the first CodeMirror of the page is the code of its diagram.
	// The editor can open at its last line and it renders only the visible lines,
	// so the title is not a valid sign here. The step above proves the document.
	await click('button[data-mode="source"]');
	await until(
		() =>
			execute(
				'return !document.querySelector(".ProseMirror") && !!document.querySelector(".cm-content");'
			),
		'native source editor after document switch'
	);
	sampleMemory('source-editor');
	if (process.platform === 'darwin') {
		await execute(
			`window.__historyEvents = []; document.addEventListener('beforeinput', event => { if (event.inputType.startsWith('history')) window.__historyEvents.push({ type: event.inputType, target: event.target.className, prevented: event.defaultPrevented }); });`
		);
		await execute(
			`document.querySelector('.cm-content').focus(); document.execCommand('insertText', false, 'NATIVE_UNDO_PROBE');`
		);
		await until(
			() =>
				execute(
					`return document.querySelector('.cm-content').textContent.includes('NATIVE_UNDO_PROBE')`
				),
			'typed native text'
		);
		await nativeShortcut('z');
		await until(
			() =>
				execute(
					`return !document.querySelector('.cm-content').textContent.includes('NATIVE_UNDO_PROBE')`
				),
			'native menu undo'
		);
		await nativeShortcut('z', true);
		await until(
			() =>
				execute(
					`return document.querySelector('.cm-content').textContent.includes('NATIVE_UNDO_PROBE')`
				),
			'native menu redo'
		);
		await nativeShortcut('z');
		await nativeShortcut(',');
		await until(
			() => execute(`return !!document.querySelector('[role="dialog"]')`),
			'native settings shortcut'
		);
		await click(settingsClose);
		await nativeShortcut('n');
		await click('[data-testid="create-note"]');
		await until(
			() =>
				execute(`return document.querySelector('header input')?.value.startsWith('Sans titre')`),
			'native new document'
		);
		await nativeShortcut('w');
		await until(
			() =>
				execute(`return document.querySelector('header input')?.value.includes(arguments[0])`, [
					title
				]),
			'native close returns to the previous document'
		);
		passed('macOS menu accelerators reach source undo redo and settings');
		passed('macOS New and Close shortcuts run once and keep the window open');
	}
	const before = await drafts();
	assert.equal(
		before.filter((/** @type {{ content: string }} */ d) => d.content.includes(title)).length,
		1
	);
	await deliverFixture();
	await delay(500);
	assert.equal(
		(await drafts()).filter((/** @type {{ content: string }} */ d) => d.content.includes(title))
			.length,
		1
	);
	passed('single instance and file delivery without duplicates');
	await saveLinkedFile('native reopened file saves without a path dialog');
	const oldPath = fixture;
	const renamedName = `${title} renamed été.md`;
	const renamedPath = join(temp, renamedName);
	await execute(
		`
		const input = document.querySelector('header input');
		input.focus(); input.value = arguments[0];
		input.dispatchEvent(new Event('input', { bubbles: true }));
	`,
		[renamedName]
	);
	assert.ok(existsSync(oldPath));
	assert.equal(existsSync(renamedPath), false);
	await execute("document.querySelector('header input').blur();");
	await until(async () => existsSync(renamedPath) && !existsSync(oldPath), 'native disk rename');
	fixture = renamedPath;
	await until(
		async () =>
			(await drafts()).some((/** @type {{name: string}} */ item) => item.name === renamedName),
		'durable renamed draft'
	);
	await saveLinkedFile('renamed file saves to its new disk path');
	passed('native rename commits on blur and preserves the disk link');
	const beforeRestart = once(
		/** @type {import('node:child_process').ChildProcess} */ (app),
		'exit'
	);
	const diskCloseStartedAt = performance.now();
	await executeAsync(
		`const done = arguments[arguments.length - 1]; window.__TAURI__.core.invoke('desktop_smoke_request_close').then(() => done(true), error => done({ error: String(error) }));`
	).catch(() => {});
	await Promise.race([
		beforeRestart,
		delay(15_000).then(() => {
			throw new Error('Native close before disk test blocked');
		})
	]);
	const closeSamples = Array.isArray(timings.closeMs) ? timings.closeMs : [];
	closeSamples.push(Number((performance.now() - diskCloseStartedAt).toFixed(1)));
	timings.closeMs = closeSamples;
	app = undefined;
	session = '';
	launch(false);
	await connect();
	await saveLinkedFile(
		'restored file saves after process restart without reimport or a path dialog'
	);
	await click('button[data-mode="wysiwyg"]');
	await until(
		() => execute('return !!document.querySelector(".milkdown .ProseMirror")'),
		'visual editor',
		45_000
	);
	passed('native WYSIWYG loads');
	sampleMemory('wysiwyg');
	if (process.platform === 'darwin') {
		await click('.milkdown .ProseMirror');
		await execute(
			`const editor = document.querySelector('.ProseMirror'); const range = document.createRange(); range.selectNodeContents(editor); range.collapse(false); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); document.execCommand('insertText', false, 'NATIVE_VISUAL_HISTORY');`
		);
		await until(
			() =>
				execute(
					`return document.querySelector('.ProseMirror').textContent.includes('NATIVE_VISUAL_HISTORY')`
				),
			'native visual edit'
		);
		await nativeShortcut('z');
		await until(
			() =>
				execute(
					`return !document.querySelector('.ProseMirror').textContent.includes('NATIVE_VISUAL_HISTORY')`
				),
			'native visual undo'
		);
		await nativeShortcut('z', true);
		await until(
			() =>
				execute(
					`return document.querySelector('.ProseMirror').textContent.includes('NATIVE_VISUAL_HISTORY')`
				),
			'native visual redo'
		);
		await nativeShortcut('z');
		assert.equal(
			await execute(
				`const event = new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true, cancelable: true }); return document.querySelector('.ProseMirror').dispatchEvent(event);`
			),
			true
		);
		passed('native visual Undo Redo and Control-only text navigation');
	}
	await click('button[data-mode="read"]');
	await until(
		() =>
			execute(
				'return document.querySelector(".mdsh-preview img")?.naturalWidth > 0 && !!document.querySelector(".mdsh-preview .katex") && !!document.querySelector(".mdsh-preview .mermaid-block svg")'
			),
		'images math diagram',
		45_000
	);
	passed('native read images math diagram');
	sampleMemory('read-mode');
	await until(() => diagramIsReadable(false), 'readable Mermaid labels and colours', 45_000);
	passed('native Mermaid labels and node colours');
	const screenshot = await request(`/session/${session}/screenshot`, undefined, 'GET');
	writeFileSync(join(output, 'read.png'), Buffer.from(screenshot, 'base64'));
	if (process.platform === 'darwin') {
		results.exportCancellation = await nativeExportCancellation({
			execute,
			executeAsync,
			click,
			drafts,
			until,
			panelMarker
		});
		passed('native export panels cancel without clearing edits');
	}
	if (process.platform === 'darwin') {
		await execute(
			`window.__printDiagnostics = []; const report = console.error; console.error = (...args) => { window.__printDiagnostics.push(args.map(String)); report(...args); }; const invoke = window.__TAURI_INTERNALS__.invoke; window.__TAURI_INTERNALS__.invoke = (command, ...args) => { const result = invoke(command, ...args); if (command === 'desktop_print') { window.__printDiagnostics.push({ command, args }); result.then(value => window.__printDiagnostics.push({ value }), error => window.__printDiagnostics.push({ error: String(error) })); } return result; };`
		);
		await execute(
			`const messages = new Set(); new MutationObserver(() => { for (const alert of document.querySelectorAll('[role="alert"]')) { const message = alert.textContent.trim(); if (!messages.has(message)) { messages.add(message); window.__printDiagnostics.push({ alert: message }); } } }).observe(document.body, { childList: true, subtree: true });`
		);
		await execute(
			`window.addEventListener('beforeprint', () => { const host = document.getElementById('mdsh-native-print'); const root = host?.shadowRoot ?? host; window.__printDiagnostics.push({ beforeprint: true, images: [...root.querySelectorAll('img')].map(image => ({ width: image.getBoundingClientRect().width, height: image.getBoundingClientRect().height, maxHeight: getComputedStyle(image).maxHeight, parentDisplay: getComputedStyle(image.parentElement).display, breakInside: getComputedStyle(image.parentElement).breakInside })) }); });`
		);
		await click('button[aria-label="Palette de commandes"]');
		await click('#cmd-palette-opt-export-pdf');
		await until(
			() => existsSync(nativePdfPath) && statSync(nativePdfPath).size > 10_000,
			'product native PDF export',
			45_000
		);
		await until(
			() => execute('return !document.getElementById("mdsh-native-print")'),
			'native print operation completed',
			45_000
		);
		const bytes = readFileSync(nativePdfPath);
		writeFileSync(join(output, 'native.pdf'), bytes);
		assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
		assert.ok(bytes.length > 10_000);
		assert.ok((bytes.toString('latin1').match(/\/Subtype\s*\/Image\b/g) ?? []).length >= 1);
		results.pdfSha256 = createHash('sha256').update(bytes).digest('hex');
		const inspector = join(temp, 'pdf-inspector');
		execFileSync('swiftc', ['-O', resolve('scripts/inspect-native-pdf.swift'), '-o', inspector], {
			stdio: 'inherit',
			timeout: 180_000
		});
		const inspect = (directory) => {
			mkdirSync(directory, { recursive: true });
			writeFileSync(join(directory, 'native.pdf'), readFileSync(nativePdfPath));
			execFileSync(inspector, [nativePdfPath, directory], { stdio: 'inherit', timeout: 30_000 });
			return JSON.parse(readFileSync(join(directory, 'native-pdf-inspection.json'), 'utf8'));
		};
		results.pdfInspections = [inspect(output)];
		passed('product macOS print operation exports a PDF with the embedded image');
		const firstExportTime = statSync(nativePdfPath).mtimeMs;
		await nativeShortcut('p');
		await until(
			() => statSync(nativePdfPath).mtimeMs !== firstExportTime,
			'repeated native PDF shortcut',
			45_000
		);
		await until(
			() => execute('return !document.getElementById("mdsh-native-print")'),
			'repeated native PDF cleanup',
			45_000
		);
		results.pdfInspections.push(inspect(join(output, 'repeated-pdf')));
		passed('native PDF shortcut can export again after completion');
	} else {
		// Keep the actual preparation steps. Replace only the final OS dialog call
		// to let the driver produce the PDF automatically.
		await execute(
			'window.__nativePrintCalled = false; window.__nativeOriginalPrint = window.print; window.print = () => { window.__nativePrintCalled = true; };'
		);
		await click('button[aria-label="Palette de commandes"]');
		await click('#cmd-palette-opt-export-pdf');
		await until(
			() => execute('return window.__nativePrintCalled === true'),
			'native print preparation',
			45_000
		);
		assert.equal(
			await execute(
				'return document.getElementById("mdsh-native-print")?.shadowRoot?.querySelector("img")?.naturalWidth'
			),
			192
		);
		passed('native print uses top window with decoded image');
		await until(() => diagramIsReadable(true), 'printable Mermaid labels and colours', 45_000);
		passed('native print preserves Mermaid labels and colours');
		// WKPDFConfiguration captures screen media, not print media.
		// Enable the print stylesheet for this capture. Keep the product content.
		await execute(
			`const style = document.createElement('style'); style.id = 'native-smoke-capture-style'; style.textContent = 'body > :not(#mdsh-native-print){display:none!important} #mdsh-native-print{position:static!important;width:auto!important} html,body{height:auto!important;overflow:visible!important}'; document.head.append(style);`
		);
		const pdf = await request(`/session/${session}/print`, { background: true });
		const bytes = Buffer.from(pdf, 'base64');
		assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
		assert.ok(bytes.length > 10_000);
		const pdfStructure = bytes.toString('latin1');
		assert.equal((pdfStructure.match(/\/Type\s*\/Page\b/g) ?? []).length, 1);
		assert.ok((pdfStructure.match(/\/Subtype\s*\/Image\b/g) ?? []).length >= 1);
		writeFileSync(join(output, 'native.pdf'), bytes);
		passed('native WebView render capture contains the image');
		// The replacement dialog does not emit afterprint. Complete its cycle,
		// remove only the capture stylesheet, and return control to the editor.
		await execute(
			`document.getElementById('native-smoke-capture-style')?.remove(); window.print = window.__nativeOriginalPrint; delete window.__nativeOriginalPrint; window.dispatchEvent(new Event('afterprint'));`
		);
	}
	results.presentationPdf = await nativePresentationPdf({
		execute,
		click,
		nativeShortcut,
		until,
		nativePdfPath,
		output,
		temp,
		expectedTitle: title,
		capturePdf: () =>
			request(`/session/${session}/print`, {
				background: true,
				pageWidth: (1280 * 2.54) / 96,
				pageHeight: (720 * 2.54) / 96,
				marginTop: 0,
				marginRight: 0,
				marginBottom: 0,
				marginLeft: 0,
				shrinkToFit: false
			})
	});
	passed('native presentation workflow retains and inspects menu and shortcut PDFs');
	sampleMemory('presentation');
	await until(
		() =>
			execute(
				'return !document.getElementById("mdsh-native-print") && !Array.from(document.head.querySelectorAll("style")).some(style => style.textContent.includes("#mdsh-native-print")) && !!document.querySelector("button[data-mode=source]")?.getClientRects().length'
			),
		'editor restored after print'
	);
	passed('native print cleanup restores the editor');
	await click('button[data-mode="wysiwyg"]');
	await until(
		() => execute('return !!document.querySelector(".milkdown .ProseMirror")'),
		'WYSIWYG before close',
		45_000
	);
	await click('.milkdown .ProseMirror');
	await execute(
		`const node = document.querySelector('.milkdown .ProseMirror'); const range = document.createRange(); range.selectNodeContents(node); range.collapse(false); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);`
	);
	const editable = await request(`/session/${session}/element`, {
		using: 'css selector',
		value: '.milkdown .ProseMirror'
	});
	await request(
		`/session/${session}/element/${editable['element-6066-11e4-a52e-4f735466cecf']}/value`,
		{ text: '\nPersisted before native close.' }
	);

	const closed = once(/** @type {import('node:child_process').ChildProcess} */ (app), 'exit');
	const durableCloseStartedAt = performance.now();
	// Close immediately, without waiting for the debounce. The product must wait for the save.
	await executeAsync(
		`const done = arguments[arguments.length - 1]; window.__TAURI__.core.invoke('desktop_smoke_request_close').then(() => done(true), error => done({ error: String(error) }));`
	).catch(() => {});
	await Promise.race([
		closed,
		delay(15_000).then(() => {
			throw new Error('Native close blocked');
		})
	]);
	const durableCloseSamples = Array.isArray(timings.closeMs) ? timings.closeMs : [];
	durableCloseSamples.push(Number((performance.now() - durableCloseStartedAt).toFixed(1)));
	timings.closeMs = durableCloseSamples;
	app = undefined;
	session = '';
	launch();
	await connect();
	await until(
		async () =>
			(await drafts()).some(
				(/** @type {{ content: string }} */ d) =>
					d.content.includes(title) && d.content.includes('Persisted before native close.')
			),
		'durable content on relaunch'
	);
	passed('immediate native WYSIWYG close waits for durable save and relaunch');
	assert.ok(readFileSync(fixture, 'utf8').includes(title));

	results.diskRaces = await nativeDiskRaces({
		execute,
		executeAsync,
		until,
		fixture,
		gate: diskGate,
		output,
		deliverFixture
	});
	await waitForNativeOpenDelivery();
	passed('native replacement rename substitution and revocation races reject stale writes');
	results.nativeProjects = await nativeProjects({
		execute,
		executeAsync,
		until,
		fixtureRoot: nativeProjectRoot,
		projectRegistry: nativeProjectRegistry,
		gate: diskGate,
		output,
		restart: async () => {
			await stopChild(/** @type {import('node:child_process').ChildProcess} */ (app), {
				label: 'native restart for project grants',
				graceMs: 10_000,
				killMs: 5_000
			});
			app = undefined;
			session = '';
			launch(false);
			await connect(false);
		}
	});
	passed('native project roots remain confined across refresh restart and revocation');
	const treeStartedAt = performance.now();
	await click('[data-testid="projects-open"]');
	await until(
		() => execute('return !!document.getElementById("projects-title")'),
		'native project tree panel',
		45_000
	);
	const treeRows = await until(
		() => execute('return document.querySelectorAll("[data-project-document]").length'),
		'native project tree rows',
		45_000
	);
	timings.projectTreeMs = Number((performance.now() - treeStartedAt).toFixed(1));
	results.projectTree = {
		rows: treeRows,
		openedInMs: timings.projectTreeMs,
		checkedAt: new Date().toISOString()
	};
	const treeScreenshot = await request(`/session/${session}/screenshot`, undefined, 'GET');
	writeFileSync(join(output, 'project-tree.png'), Buffer.from(treeScreenshot, 'base64'));
	await click(
		'[role="dialog"][aria-labelledby="projects-title"] header button[aria-label="Fermer les projets"]'
	);
	await until(
		() => execute('return !document.getElementById("projects-title")'),
		'native project tree closed'
	);
	sampleMemory('project-tree');
	passed(`native project tree shows ${treeRows} project documents`);

	results.nativeCapture = await nativeCapture({
		session,
		request,
		executeAsync,
		until,
		output
	});
	passed(
		'native quick capture saves library notes, project notes and snippets, and cancel creates none'
	);

	const diskBeforePurge = readFileSync(fixture);
	const linkedDraft = (await drafts()).find(
		(/** @type {{name: string}} */ item) => item.name === basename(fixture)
	);
	assert.ok(linkedDraft, 'Native purge fixture has a durable draft');
	const initialState = await purgeState();
	const link = initialState.links[initialState.linkIds.indexOf(linkedDraft.id)];
	assert.equal(link?.kind, 'path');
	const grantsBeforePurge = await nativeGrantPaths();
	assert.ok(grantsBeforePurge.includes(link.path), 'Native grant exists before purge');
	// Give two closed documents the same real native link. The UI performs all deletions.
	const sharedOwners = [1, 2].map((index) => ({
		...linkedDraft,
		id: `${linkedDraft.id}-shared-${index}`,
		name: `${title} shared ${index}.md`,
		open: false,
		order: linkedDraft.order + index
	}));
	const seeded = await executeAsync(
		`const [owners, link] = arguments; const done = arguments[arguments.length - 1];
		function put(name, table, values, keyed) {
			return new Promise((resolve, reject) => {
				const request = indexedDB.open(name);
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const db = request.result; const tx = db.transaction(table, 'readwrite');
					for (const owner of values) {
						if (keyed) tx.objectStore(table).put(link, owner.id);
						else {
							owner.manifest = JSON.stringify([1, owner.id, owner.name, owner.projectId ?? '', owner.relativePath ?? '', owner.createdAt, owner.updatedAt, owner.order, owner.kind ?? '', owner.mime ?? '', owner.origin ?? '', owner.sourceFileId ?? '', owner.open === false ? 0 : 1, owner.content.length, owner.data ? 1 : 0]);
							tx.objectStore(table).put(owner);
						}
					}
					tx.oncomplete = () => { db.close(); resolve(); };
					tx.onabort = () => { db.close(); reject(tx.error); };
				};
			});
		}
		Promise.all([put('mdsh', 'drafts', owners, false), put('mdsh-fs', 'handles', owners, true)])
			.then(() => done(true), error => done({ error: String(error) }));`,
		[sharedOwners, link]
	);
	assert.equal(seeded, true);
	await execute(`localStorage.setItem('mdsh:activeId', arguments[0]);`, [linkedDraft.id]);
	await reload();
	await trashLinkedDocuments([linkedDraft.id]);
	const sharedState = await purgeState();
	assert.equal(sharedState.draftIds.includes(linkedDraft.id), false);
	assert.equal(sharedState.trashIds.includes(linkedDraft.id), false);
	assert.equal(sharedState.linkIds.includes(linkedDraft.id), false);
	for (const owner of sharedOwners) {
		assert.ok(sharedState.draftIds.includes(owner.id));
		assert.ok(sharedState.linkIds.includes(owner.id));
	}
	assert.ok((await nativeGrantPaths()).includes(link.path));
	assert.deepEqual(readFileSync(fixture), diskBeforePurge);
	results.trashPurge = { path: link.path, originalId: linkedDraft.id, sharedState };
	passed('native trash purge keeps a path owned by closed documents');

	// Native open uses the surviving path owner and restores the disk filename.
	await deliverFixture();
	await until(
		async () =>
			(await drafts()).some(
				(/** @type {{id: string, name: string, open: boolean}} */ row) =>
					row.id === sharedOwners[0].id && row.name === basename(fixture) && row.open === true
			),
		'native reopen updates the retained owner name'
	);
	await waitForNativeOpenDelivery();
	const reopenedState = await purgeState();
	results.trashPurge = { ...results.trashPurge, reopenedState };
	assert.deepEqual(reopenedState.draftIds, sharedState.draftIds);
	assert.deepEqual(reopenedState.linkIds, sharedState.linkIds);
	assert.equal(reopenedState.draftIds.includes(linkedDraft.id), false);
	assert.deepEqual(readFileSync(fixture), diskBeforePurge);
	passed('native reopen preserves the shared owner ID and restores the disk filename');

	await trashLinkedDocuments(sharedOwners.map((owner) => owner.id));
	const purgedState = await purgeState();
	const purgedIds = [linkedDraft.id, ...sharedOwners.map((owner) => owner.id)];
	for (const id of purgedIds) {
		assert.equal(purgedState.draftIds.includes(id), false);
		assert.equal(purgedState.trashIds.includes(id), false);
		assert.equal(purgedState.linkIds.includes(id), false);
	}
	assert.deepEqual(
		purgedState.draftIds,
		initialState.draftIds.filter((/** @type {string} */ id) => id !== linkedDraft.id)
	);
	assert.deepEqual(
		purgedState.linkIds,
		initialState.linkIds.filter((/** @type {string} */ id) => id !== linkedDraft.id)
	);
	const grantsAfterPurge = await nativeGrantPaths();
	results.trashPurge = {
		path: link.path,
		purgedIds,
		grantsBeforePurge,
		grantsAfterPurge,
		sharedState,
		reopenedState,
		purgedState,
		diskSha256: createHash('sha256').update(diskBeforePurge).digest('hex')
	};
	assert.deepEqual(readFileSync(fixture), diskBeforePurge);
	assert.equal(
		grantsAfterPurge.includes(link.path),
		false,
		'Empty trash must revoke native access'
	);
	passed('native Empty trash revokes the last shared path without changing the disk file');

	const purgeClose = once(/** @type {import('node:child_process').ChildProcess} */ (app), 'exit');
	const purgeCloseStartedAt = performance.now();
	await executeAsync(
		`const done = arguments[arguments.length - 1]; window.__TAURI__.core.invoke('desktop_smoke_request_close').then(() => done(true), error => done({ error: String(error) }));`
	).catch(() => {});
	await Promise.race([
		purgeClose,
		delay(15_000).then(() => {
			throw new Error('Native close after trash purge blocked');
		})
	]);
	const purgeCloseSamples = Array.isArray(timings.closeMs) ? timings.closeMs : [];
	purgeCloseSamples.push(Number((performance.now() - purgeCloseStartedAt).toFixed(1)));
	timings.closeMs = purgeCloseSamples;
	app = undefined;
	session = '';
	launch(false);
	await connect(false);
	const grantsAfterRestart = await nativeGrantPaths();
	const restartedState = await purgeState();
	const captureSaved = results.nativeCapture.find(
		(entry) => entry.scenario === 'saved library note'
	)?.result;
	assert.ok(captureSaved, 'The capture evidence has the saved note');
	assert.ok(
		restartedState.draftIds.includes(captureSaved.id),
		'The captured note must survive the application restart'
	);
	results.nativeCaptureRestart = { id: captureSaved.id, survives: true };
	const captureProject = results.nativeCapture.find(
		(entry) => entry.scenario === 'saved project note'
	)?.result;
	if (captureProject && !captureProject.skipped) {
		assert.ok(
			restartedState.draftIds.includes(captureProject.id),
			'The captured project note must survive the application restart'
		);
		results.nativeCaptureRestart.projectId = captureProject.id;
	}
	results.trashPurge = { ...results.trashPurge, grantsAfterRestart, restartedState };
	assert.equal(
		grantsAfterRestart.includes(link.path),
		false,
		'Purged native access must stay revoked'
	);
	assert.deepEqual(restartedState, purgedState);
	assert.deepEqual(readFileSync(fixture), diskBeforePurge);
	const purgedScreenshot = await request(`/session/${session}/screenshot`, undefined, 'GET');
	writeFileSync(join(output, 'trash-purged.png'), Buffer.from(purgedScreenshot, 'base64'));
	passed('native purge stays revoked after restart without opening the fixture');
	// Update delivery is on standby. The settings dialog must not mount it.
	await execute(`
		window.dispatchEvent(new KeyboardEvent('keydown', {
			key: ',', code: 'Comma', metaKey: ${process.platform === 'darwin'},
			ctrlKey: ${process.platform !== 'darwin'}, bubbles: true, cancelable: true
		}));
	`);
	await until(
		() => execute('return !!document.getElementById("settings-title")'),
		'native settings for the update standby check'
	);
	assert.equal(
		await execute('return !!document.querySelector(`[data-testid="update-panel"]`)'),
		false,
		'Update delivery must stay on standby'
	);
	await click(settingsClose);
	await until(
		() => execute('return !document.getElementById("settings-title")'),
		'native settings closed after the standby check'
	);
	passed('native settings keeps update delivery on standby');

	results.desktopTools = await checkDesktopTools({ executeAsync, passed, output });
	passed('native desktop backup and update boundaries');
	results.nativeGit = await nativeGit({
		execute,
		executeAsync,
		until,
		request,
		session,
		fixtureRoot: nativeProjectRoot,
		output
	});
	passed('native Git diff review reaches the final section and returns');
	sampleMemory('final');
	results.passed = true;
} catch (error) {
	results.error = String(error);
	collectWindowsDiagnostics();
	if (session) {
		try {
			results.page = await execute(
				'return { printDiagnostics: window.__printDiagnostics, printHost: !!document.getElementById("mdsh-native-print"), historyEvents: window.__historyEvents, text: document.body.innerText, editors: [...document.querySelectorAll(".cm-content")].map(node => node.textContent), inputs: [...document.querySelectorAll("input")].map(node => ({name:node.getAttribute("aria-label"),value:node.value})) };'
			);
		} catch {
			/**
			 * The window can already be closed.
			 */
		}
		try {
			const failureShot = await request(`/session/${session}/screenshot`, undefined, 'GET');
			writeFileSync(join(output, 'failure.png'), Buffer.from(failureShot, 'base64'));
		} catch {
			/**
			 * The window can already be closed.
			 */
		}
	}
	sampleMemory('failure');
	throw error;
} finally {
	// The benchmark in this job attaches to the same fixed WebDriver port.
	// Wait for the real close signal and escalate a child that ignores it.
	// A surviving process is a failure, never a silent benchmark flake.
	const cleanups = [];
	const cleanupErrors = [];
	for (const [label, child] of /** @type {const} */ ([
		['secondary instance', secondary],
		['native application', app]
	])) {
		if (!child?.pid) continue;
		try {
			cleanups.push(await stopChild(child, { label, graceMs: 10_000, killMs: 5_000 }));
		} catch (error) {
			cleanupErrors.push({ label, error: String(error) });
			console.error(`Native smoke cleanup failed for ${label}: ${String(error)}`);
		}
	}
	if (cleanups.length) results.cleanups = cleanups;
	if (cleanupErrors.length) {
		results.cleanupErrors = cleanupErrors;
		results.passed = false;
		process.exitCode = 1;
	}
	writeFileSync(join(output, 'results.json'), JSON.stringify(results, null, 2));
}
