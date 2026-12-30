// Native proof of the auxiliary-window show timeout path (macOS).
//
// The script runs against the real WebView. It calls the native-smoke command
// `desktop_smoke_show_timeout`, which creates a hidden window, blocks the main
// thread for 12 s (longer than the 10 s wait of `show_auxiliary_window`), and
// calls the show. The show closure stays queued on the event loop, the wait
// times out, and the timeout path queues the destruction of the window behind
// the show closure without waiting. When the main thread answers again, the
// show closure runs first and the destruction removes the window, so no window
// stays hidden or half open. The command reports the timeout error and whether
// the window was destroyed; this script asserts both, that no window handle
// remains, and that the app stays responsive.
//
// Build the test app first:
//   npm run tauri -- build --debug --features native-smoke --no-bundle \
//     --config src-tauri/tauri.smoke.conf.json
// Then run:
//   NATIVE_BINARY=<target>/debug/deckmark node scripts/native-show-timeout.mjs

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { testSource } from './test-source.mjs';

const binary = resolve(
	process.env.NATIVE_BINARY ??
		`src-tauri/target/debug/deckmark${process.platform === 'win32' ? '.exe' : ''}`
);
const port = Number(process.env.TAURI_WEBDRIVER_PORT ?? 4462);
const endpoint = `http://127.0.0.1:${port}`;
const output = resolve(process.env.NATIVE_TEST_OUTPUT ?? 'native-show-timeout');
mkdirSync(output, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'mdsh-show-timeout-'));
// The isolated home holds only the app's file data. The check writes no
// preference domain.
const nativeHome = join(temp, 'home');
mkdirSync(nativeHome, { recursive: true });
const log = openSync(join(output, 'application.log'), 'w');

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

/** Read the current value of the tabbing preference in one domain. */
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
	binarySha256: createHash('sha256').update(readFileSync(binary)).digest('hex'),
	preferenceDomains: WATCHED_DOMAINS
};

/** Prove after the run that no watched domain changed. */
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

/** @param {string} path @param {unknown} [body] @param {string} [method] @param {number} [timeout] */
async function request(path, body, method = 'POST', timeout = 30_000) {
	const response = await fetch(`${endpoint}${path}`, {
		method,
		headers: { 'content-type': 'application/json' },
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
		signal: AbortSignal.timeout(timeout)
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

/**
 * Invoke an application command from the main window. The show-timeout command
 * answers after about 13 s, so this call uses a longer abort.
 * @param {string} command @param {Record<string, unknown>} [args] @param {number} [timeout]
 */
async function invoke(command, args = {}, timeout = 30_000) {
	const result = await request(
		`/session/${session}/execute/async`,
		{
			script: `const done = arguments[arguments.length - 1];
				window.__TAURI__.core.invoke(arguments[0], arguments[1])
					.then((value) => done({ value }), (error) => done({ rejection: String(error) }));`,
			args: [command, args]
		},
		'POST',
		timeout
	);
	assert.equal(result.rejection, undefined, result.rejection);
	return result.value;
}

async function run() {
	assert.equal(process.platform, 'darwin', 'This check runs on macOS only.');
	domainsBefore = readWatchedDomains();

	app = spawn(binary, [], {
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

	const before = await handles();
	evidence.handlesBefore = before;
	assert.ok(!before.includes('smoke-show-timeout'), 'no smoke window before the run');

	// The command blocks the main thread for 12 s and answers after the
	// destruction, so allow 60 s for the round trip.
	const report = await invoke('desktop_smoke_show_timeout', {}, 60_000);
	evidence.report = report;
	assert.match(
		report,
		/^The window did not answer in time\. destroyed=true$/,
		`unexpected report: ${report}`
	);
	passed('the show times out and the timeout path destroys the window');

	const after = await handles();
	evidence.handlesAfter = after;
	assert.deepEqual(after, before, 'no window handle remains after the run');
	passed('no window stays hidden or half open');

	assert.equal(await execute('return 1 + 1;'), 2, 'the app answers again');
	passed('the app stays responsive after the main thread answers');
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
	verifyDomainsUntouched();
	writeFileSync(
		join(output, 'native-show-timeout.json'),
		JSON.stringify(
			{
				recordedAt: new Date().toISOString(),
				command: 'node scripts/native-show-timeout.mjs',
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
