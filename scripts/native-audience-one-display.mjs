// Native audience window check for DeckMark Desktop on one display (macOS).
//
// The script runs against the real WebView. It starts the app with the launch
// argument `-AppleWindowTabbingMode always`, starts a presentation in full
// screen, opens the capture window and the audience window from that full
// screen, and checks that the app stays responsive, that both windows refuse
// automatic tabs, and that the audience document has no notes or controls.
//
// The launch argument lands in the argument domain, which tops the preference
// search list that `NSWindow.userTabbingPreference` reads, so the app reports
// the user preference `always` without any preference domain being written.
// cfprefsd serves the persistent domains from the user's real home and does
// not honor an isolated HOME, so writing a plist in a fake home never reaches
// the app; a launch argument needs no domain at all. The script reads the
// application domains and the global domain before and after the run and
// proves in the evidence file that none of them changed: the Mac keeps its own
// settings. The isolated home only holds the app's file data.
//
// tauri-runtime-wry already disables app-wide automatic tabbing when it creates
// a window without a tabbing identifier, so the class property reads false.
// This change adds the per-window tabbing mode on top of that framework default.
//
// Build the test app first:
//   npm run tauri -- build --debug --features native-smoke --no-bundle \
//     --config src-tauri/tauri.smoke.conf.json
// Then run:
//   NATIVE_BINARY=<target>/debug/deckmark node scripts/native-audience-one-display.mjs

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, version as osVersion } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { testSource } from './test-source.mjs';

const binary = resolve(
	process.env.NATIVE_BINARY ??
		`src-tauri/target/debug/deckmark${process.platform === 'win32' ? '.exe' : ''}`
);
const port = Number(process.env.TAURI_WEBDRIVER_PORT ?? 4461);
const endpoint = `http://127.0.0.1:${port}`;
const output = resolve(process.env.NATIVE_TEST_OUTPUT ?? 'native-audience-one-display');
mkdirSync(output, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'mdsh-audience-one-'));
// The isolated home holds only the app's file data. The preference arrives
// through the launch argument, so no preference domain is written.
const nativeHome = join(temp, 'home');
mkdirSync(nativeHome, { recursive: true });
const log = openSync(join(output, 'application.log'), 'w');
const SECRET = 'SECRET-SPEECH';

// The preference domains the test app could read, plus the global domain. The
// script never writes them; it reads them before and after the run and proves
// in the evidence file that none of them changed.
const WATCHED_DOMAINS = [
	'io.github.thomascrouzet.deckmark.smoke',
	'io.github.thomascrouzet.deckmark',
	'deckmark',
	'NSGlobalDomain'
];
const PREFERENCE_KEY = 'AppleWindowTabbingMode';

/**
 * Read the current value of the tabbing preference in one domain. Returns
 * null when the domain has no key. Read-only: the check never writes a domain.
 * @param {string} domain
 */
function readPreference(domain) {
	try {
		return execFileSync('defaults', ['read', domain, PREFERENCE_KEY], {
			stdio: ['ignore', 'pipe', 'ignore']
		})
			.toString()
			.trim();
	} catch {
		return null;
	}
}

/** @returns {Record<string, string | null>} */
function readWatchedDomains() {
	return Object.fromEntries(WATCHED_DOMAINS.map((domain) => [domain, readPreference(domain)]));
}

/** @type {import('node:child_process').ChildProcess | undefined} */
let app;
let session = '';
/** @type {string[]} */
const checks = [];
/** @type {Record<string, string | null>} */
let domainsBefore = {};
/** @type {Record<string, unknown>} */
const evidence = {
	...testSource(join(output, 'source-runtime')),
	platform: process.platform,
	osVersion: osVersion(),
	binarySha256: createHash('sha256').update(readFileSync(binary)).digest('hex'),
	preferenceDomains: WATCHED_DOMAINS
};

/**
 * Prove after the run that no watched domain changed. The check passes the
 * preference as a launch argument, so no domain may hold the key afterwards;
 * a changed domain fails the run.
 */
function verifyDomainsUntouched() {
	const after = readWatchedDomains();
	evidence.preferenceDomainsBefore = domainsBefore;
	evidence.preferenceDomainsAfter = after;
	const untouched = WATCHED_DOMAINS.every(
		(domain) => (after[domain] ?? null) === (domainsBefore[domain] ?? null)
	);
	evidence.preferenceDomainsUntouched = untouched;
	if (!untouched) {
		process.exitCode = 1;
		console.error(
			`A watched preference domain changed: before ${JSON.stringify(domainsBefore)}, after ${JSON.stringify(after)}`
		);
	}
}

/** @param {string} name */
function passed(name) {
	checks.push(name);
	console.log(`OK ${name}`);
}

/** @param {string} path @param {unknown} [body] @param {string} [method] */
async function request(path, body, method = 'POST') {
	const response = await fetch(`${endpoint}${path}`, {
		method,
		headers: { 'content-type': 'application/json' },
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
		signal: AbortSignal.timeout(30_000)
	});
	const data = await response.json();
	if (!response.ok || data.value?.error) throw new Error(JSON.stringify(data));
	return data.value;
}

/** @param {() => Promise<unknown>} check @param {string} label @param {number} [timeout] */
async function until(check, label, timeout = 20_000) {
	const deadline = Date.now() + timeout;
	let last;
	while (Date.now() < deadline) {
		try {
			if (await check()) return;
			last = undefined;
		} catch (error) {
			last = error;
		}
		await delay(150);
	}
	throw new Error(`Timeout ${label}: ${last ? String(last) : 'condition false'}`);
}

/** @param {string} script @param {unknown[]} [args] */
const execute = (script, args = []) =>
	request(`/session/${session}/execute/sync`, { script, args });
const handles = () => request(`/session/${session}/window/handles`, undefined, 'GET');
/** @param {string} handle */
const switchWindow = (handle) => request(`/session/${session}/window`, { handle });

/** @param {string} testId */
async function click(testId) {
	await until(
		() =>
			execute(
				`const node = document.querySelector('[data-testid="' + arguments[0] + '"]');
				if (!node || node.disabled) return false;
				node.click();
				return true;`,
				[testId]
			),
		`click ${testId}`
	);
}

/**
 * A trusted click through the WebDriver actions. Full screen needs a real user
 * gesture, which a synthetic click does not give.
 * @param {string} testId
 */
async function trustedClick(testId) {
	/** @type {{ x: number, y: number } | undefined} */
	let point;
	await until(async () => {
		const rect = await execute(
			`const node = document.querySelector('[data-testid="' + arguments[0] + '"]');
			if (!node) return null;
			const box = node.getBoundingClientRect();
			if (box.width === 0 || box.height === 0) return null;
			return { x: box.x + box.width / 2, y: box.y + box.height / 2 };`,
			[testId]
		);
		if (!rect) return false;
		point = rect;
		return true;
	}, `trusted click ${testId}`);
	assert.ok(point, `No clickable point for ${testId}`);
	await request(`/session/${session}/actions`, {
		actions: [
			{
				type: 'pointer',
				id: 'mouse',
				actions: [
					{ type: 'pointerMove', x: Math.round(point.x), y: Math.round(point.y), duration: 0 },
					{ type: 'pointerDown', button: 0 },
					{ type: 'pointerUp', button: 0 }
				]
			}
		]
	});
}

/** @param {string} name */
async function screenshot(name) {
	const bytes = await request(`/session/${session}/screenshot`, undefined, 'GET');
	writeFileSync(join(output, name), Buffer.from(bytes, 'base64'));
}

/** @param {string} label */
async function tabbing(label) {
	const result = await request(`/session/${session}/execute/async`, {
		script: `const done = arguments[arguments.length - 1];
			window.__TAURI__.core.invoke('desktop_smoke_window_tabbing', { label: arguments[0] })
				.then((value) => done({ value }), (error) => done({ rejection: String(error) }));`,
		args: [label]
	});
	assert.equal(result.rejection, undefined, result.rejection);
	return result.value;
}

/** @param {string} command @param {Record<string, unknown>} [args] */
async function invoke(command, args = {}) {
	const result = await request(`/session/${session}/execute/async`, {
		script: `const done = arguments[arguments.length - 1];
			window.__TAURI__.core.invoke(arguments[0], arguments[1])
				.then((value) => done({ value }), (error) => done({ rejection: String(error) }));`,
		args: [command, args]
	});
	assert.equal(result.rejection, undefined, result.rejection);
	return result.value;
}

function deck() {
	const names = ['Opening', 'Closing'];
	const slides = names.map((_, index) => ({
		id: `slide-${index + 1}`,
		background: '#ffffff',
		notes: `${SECRET} ${index + 1}`,
		elements: [
			{
				...{ id: `text-${index + 1}`, type: 'text', x: 80, y: 80, width: 1120, height: 560 },
				...{ rotation: 0, fill: 'transparent', stroke: 'none', strokeWidth: 0 },
				...{ color: '#111827', fontSize: 30, textAlign: 'left', content: '' }
			}
		]
	}));
	const body = names
		.map(
			(name, index) =>
				`<!-- mdsh-slide:slide-${index + 1} -->\n\n<!-- mdsh-element:text-${index + 1} -->\n# ${name}\n`
		)
		.join('\n---\n\n');
	const metadata = { version: 1, width: 1280, height: 720, theme: 'light', slides };
	return `${body}\n\n<!-- mdsh-presentation\n${JSON.stringify(metadata)}\n-->\n`;
}

/** @param {string} text */
const audienceShows = (text) =>
	until(
		() =>
			execute(
				`return document.querySelector('.mdsh-slide')?.textContent.trim() === arguments[0];`,
				[text]
			),
		`audience shows ${text}`
	);

async function run() {
	assert.equal(process.platform, 'darwin', 'This check runs on macOS only.');
	// Record the watched domains, then start the app with the preference as a
	// launch argument. No preference domain is written.
	domainsBefore = readWatchedDomains();

	app = spawn(binary, ['-AppleWindowTabbingMode', 'always'], {
		stdio: ['ignore', log, log],
		env: {
			...process.env,
			HOME: nativeHome,
			CFFIXED_USER_HOME: nativeHome,
			XDG_CONFIG_HOME: join(nativeHome, '.config'),
			XDG_DATA_HOME: join(nativeHome, '.local', 'share'),
			XDG_CACHE_HOME: join(nativeHome, '.cache'),
			APPDATA: join(nativeHome, 'AppData', 'Roaming'),
			LOCALAPPDATA: join(nativeHome, 'AppData', 'Local'),
			TAURI_WEBDRIVER_PORT: String(port)
		}
	});
	await until(
		async () => (await request('/status', undefined, 'GET')).ready === true,
		'WebDriver ready',
		60_000
	);
	const created = await request('/session', {
		capabilities: { alwaysMatch: { 'wdio:tauriServiceOptions': { windowLabel: 'main' } } }
	});
	session = created.sessionId;
	evidence.runtime = created.capabilities;
	await until(
		() =>
			execute(
				`return document.querySelector('.mdsh-shell')?.getAttribute('aria-busy') === 'false';`
			),
		'application ready',
		60_000
	);

	const mainTabbing = await tabbing('main');
	evidence.mainTabbing = mainTabbing;
	assert.equal(
		mainTabbing.userPreference,
		'always',
		'The launch argument did not reach the app as the tabbing preference'
	);
	assert.equal(mainTabbing.tabbingMode, 'automatic', 'The main window keeps its tabbing mode');
	// tauri-runtime-wry disables app-wide automatic tabbing when it creates a
	// window without a tabbing identifier. The per-window mode adds to that.
	assert.equal(
		mainTabbing.allowsAutomatic,
		false,
		'The framework default for app-wide automatic tabbing changed'
	);
	passed('the launch argument sets the tabbing preference and the main window is unchanged');

	await click('welcome-new');
	await click('create-presentation');
	await click('slide-source');
	await until(
		() =>
			execute(
				`const field = document.querySelector('[data-testid="slide-source-editor"]');
				if (!field) return false;
				field.value = arguments[0];
				field.dispatchEvent(new Event('input', { bubbles: true }));
				return true;`,
				[deck()]
			),
		'source editor'
	);
	await click('slide-source-apply');

	// Full screen needs a trusted gesture, so the click goes through actions.
	await trustedClick('slide-present');
	await until(() => execute('return document.fullscreenElement !== null;'), 'editor full screen');
	passed('the editor is in full screen on one display');

	// The capture window is the other command that creates a window.
	await invoke('desktop_capture_show');
	await until(async () => (await handles()).includes('capture'), 'capture window');
	const captureTabbing = await tabbing('capture');
	evidence.captureTabbing = captureTabbing;
	assert.equal(captureTabbing.tabbingMode, 'disallowed', 'The capture window refuses tabs');
	assert.equal(
		await execute('return document.fullscreenElement !== null;'),
		true,
		'The capture window ended the full screen'
	);
	passed('the capture window opens from full screen without a deadlock and refuses tabs');
	await invoke('desktop_capture_hide');

	await click('slide-present-console');
	await until(
		() => execute(`return !!document.querySelector('[data-testid="slide-console"]');`),
		'presenter console'
	);
	// The automatic request opens nothing on one display.
	await delay(1_500);
	assert.equal(
		(await handles()).includes('audience'),
		false,
		'The automatic request opened a window on one display'
	);
	assert.equal(
		await execute('return document.fullscreenElement !== null;'),
		true,
		'The automatic request ended the full screen'
	);
	passed('the automatic request opens no window on one display and keeps full screen');

	// The explicit request leaves full screen first, then creates the window.
	await click('slide-console-audience');
	await until(async () => (await handles()).includes('audience'), 'audience window', 30_000);
	assert.equal(
		await execute('return 1 + 1;'),
		2,
		'The app does not answer after the audience window opened'
	);
	// The full-screen exit transition completes after the window exists.
	await until(
		() => execute('return document.fullscreenElement === null;'),
		'editor leaves full screen',
		10_000
	);
	assert.equal(
		await execute(`return !!document.querySelector('[data-testid="slide-present-exit"]');`),
		true,
		'The presentation ended with the full screen'
	);
	passed('the audience window opens from full screen on one display without a deadlock');

	const audienceTabbing = await tabbing('audience');
	evidence.audienceTabbing = audienceTabbing;
	assert.equal(audienceTabbing.tabbingMode, 'disallowed', 'The audience window refuses tabs');
	passed('the audience window refuses automatic tabs');

	await switchWindow('audience');
	await audienceShows('Opening');
	const html = await execute('return document.documentElement.outerHTML;');
	assert.ok(!html.includes(SECRET), 'The audience document contains presenter notes');
	const controls = await execute(
		`return document.querySelectorAll('button, input, textarea, [role="timer"]').length;`
	);
	assert.equal(controls, 0, 'The audience document contains presenter controls');
	await screenshot('audience.png');
	passed('the audience window shows the slide without notes or controls');

	await switchWindow('main');
	await screenshot('console.png');
	await click('slide-present-next');
	await switchWindow('audience');
	await audienceShows('Closing');
	passed('navigation in the console changes the audience slide');

	await switchWindow('main');
	await click('slide-present-exit');
	await until(async () => !(await handles()).includes('audience'), 'audience window closed');
	passed('exit closes the audience window');
}

try {
	await run();
} catch (error) {
	evidence.error = String(error);
	process.exitCode = 1;
	console.error(error);
} finally {
	if (app && app.exitCode === null) {
		app.kill('SIGTERM');
		await Promise.race([once(app, 'exit'), delay(5_000)]);
	}
	// Prove that no watched preference domain changed during the run.
	verifyDomainsUntouched();
	writeFileSync(
		join(output, 'native-audience-one-display.json'),
		JSON.stringify(
			{
				recordedAt: new Date().toISOString(),
				command: 'node scripts/native-audience-one-display.mjs',
				checks,
				...evidence
			},
			null,
			2
		)
	);
	// The WebView processes can write to their cache after the main process ends.
	for (let attempt = 0; attempt < 20; attempt += 1) {
		try {
			rmSync(temp, { recursive: true, force: true });
			break;
		} catch {
			await delay(250);
		}
	}
}
