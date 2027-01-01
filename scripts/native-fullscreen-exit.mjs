// Native stress of the presentation full-screen exit (#1028).
//
// WebKit on macOS loses the window of the WebView when a full-screen request comes
// near the end of an exit. The application is then blank, and the next native
// call on the WebView panics with exit code 101. This script repeats full-screen
// cycles, checks that the WebView stays in a window, and keeps the panic text. It
// does two kinds of cycle:
//
//   present  uses the Present and Exit buttons. It must pass.
//   direct   requests full screen in the event that reports the exit, without the
//            order that the editor keeps. It shows the WebKit defect, so it fails
//            on macOS as long as WebKit has the defect.
//
//   npm run tauri -- build --debug --features native-smoke --no-bundle \
//     --config src-tauri/tauri.smoke.conf.json
//   NATIVE_BINARY=<target>/debug/deckmark FULLSCREEN_MODE=direct \
//     node scripts/native-fullscreen-exit.mjs

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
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
const mode = process.env.FULLSCREEN_MODE ?? 'present';
assert.ok(['present', 'direct'].includes(mode), 'FULLSCREEN_MODE must be present or direct');
const cycles = Number(process.env.FULLSCREEN_CYCLES ?? 60);
const port = Number(process.env.TAURI_WEBDRIVER_PORT ?? 4464);
const output = resolve(process.env.NATIVE_TEST_OUTPUT ?? `native-fullscreen-exit-${mode}`);
mkdirSync(output, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'mdsh-fullscreen-exit-'));
const home = join(temp, 'home');
mkdirSync(home, { recursive: true });
const logPath = join(output, 'application.log');
const log = openSync(logPath, 'w');

/** @type {Record<string, unknown>} */
const evidence = {
	...testSource(join(output, 'source-runtime')),
	platform: process.platform,
	osVersion: osVersion(),
	binarySha256: createHash('sha256').update(readFileSync(binary)).digest('hex'),
	mode,
	cycles
};
/** @type {import('node:child_process').ChildProcess | undefined} */
let app;
let session = '';

/** @param {string} path @param {unknown} [body] @param {string} [method] */
async function request(path, body, method = 'POST') {
	const response = await fetch(`http://127.0.0.1:${port}${path}`, {
		method,
		headers: { 'content-type': 'application/json' },
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
		signal: AbortSignal.timeout(30_000)
	});
	const data = await response.json();
	if (!response.ok || data.value?.error) throw new Error(JSON.stringify(data));
	return data.value;
}

/** @param {string} script @param {unknown[]} [args] */
const execute = (script, args = []) =>
	request(`/session/${session}/execute/sync`, { script, args });

/** @param {() => Promise<unknown>} check @param {string} label @param {number} [timeout] */
async function until(check, label, timeout = 20_000) {
	const deadline = Date.now() + timeout;
	let last;
	while (Date.now() < deadline) {
		// A stopped app never answers again. Report the exit, not a timeout.
		if (app && (app.exitCode !== null || app.signalCode !== null)) {
			throw new Error(`The app stopped during: ${label}`);
		}
		try {
			if (await check()) return;
			last = undefined;
		} catch (error) {
			last = error;
		}
		await delay(20);
	}
	throw new Error(`Timeout ${label}: ${last ? String(last) : 'condition false'}`);
}

/** @param {string} testId */
const click = (testId) =>
	until(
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

async function launch() {
	app = spawn(binary, [], {
		stdio: ['ignore', log, log],
		env: {
			...process.env,
			RUST_BACKTRACE: '1',
			HOME: home,
			CFFIXED_USER_HOME: home,
			XDG_CONFIG_HOME: join(home, '.config'),
			XDG_DATA_HOME: join(home, '.local', 'share'),
			XDG_CACHE_HOME: join(home, '.cache'),
			APPDATA: join(home, 'AppData', 'Roaming'),
			LOCALAPPDATA: join(home, 'AppData', 'Local'),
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
}

/** A WebView without a window reports a hidden document. */
const attached = () =>
	until(
		() => execute(`return document.visibilityState === 'visible';`),
		'the WebView is in a window',
		5_000
	);

async function presentCycles() {
	await execute(
		`window.__entries = 0;
		document.addEventListener('fullscreenchange', () => {
			if (document.fullscreenElement) window.__entries += 1;
		});
		return true;`
	);
	for (let cycle = 0; cycle < cycles; cycle += 1) {
		evidence.cycle = cycle;
		await click('slide-present');
		// Vary the exit from "before the entry ends" to "after the entry ends".
		await delay((cycle % 8) * 150);
		await click('slide-present-exit');
		// Vary the next request from "at the exit" to "after the end of the exit",
		// which is up to 1.2 s later.
		await delay((cycle % 9) * 150);
		await attached();
		evidence.fullscreenEntries = await execute('return window.__entries;');
	}
}

async function directCycles() {
	await execute(
		`window.__cycles = { entries: 0, exits: 0, rejected: 0, left: arguments[0] };
		const state = window.__cycles;
		const enter = () => document.documentElement.requestFullscreen()
			.catch(() => { state.rejected += 1; });
		document.addEventListener('fullscreenchange', () => {
			if (document.fullscreenElement) {
				state.entries += 1;
				document.exitFullscreen().catch(() => {});
				return;
			}
			state.exits += 1;
			state.left -= 1;
			if (state.left > 0) enter();
		});
		window.__enterFullscreen = enter;
		return true;`,
		[cycles]
	);
	let previous = -1;
	while (previous < cycles) {
		await until(
			async () => {
				// WebKit rejects a request while an exit is pending. Ask again at each poll.
				const state = await execute(
					`if (!document.fullscreenElement && window.__cycles.left > 0) window.__enterFullscreen();
					return window.__cycles;`
				);
				evidence.direct = state;
				if (state.exits === previous) return false;
				previous = state.exits;
				return true;
			},
			'next full-screen exit',
			10_000
		);
	}
}

/** @returns {Promise<void>} */
async function run() {
	await launch();
	await click('welcome-new');
	await click('create-presentation');
	await until(
		() => execute(`return !!document.querySelector('[data-testid="slide-present"]');`),
		'presentation editor'
	);
	if (mode === 'present') await presentCycles();
	else await directCycles();
	// The late end of an exit also needs a live app.
	await delay(3_000);
	await until(
		() => execute(`return document.fullscreenElement === null && innerWidth > 0;`),
		'the app answers after the last exit'
	);
	await attached();
}

try {
	await run();
	evidence.passed = true;
	console.log(`OK the app stayed alive for ${cycles} ${mode} cycles`);
} catch (error) {
	evidence.passed = false;
	evidence.error = String(error);
	process.exitCode = 1;
	console.error(error);
} finally {
	if (app && app.exitCode === null && app.signalCode === null) {
		// A process that just lost its connection can still be on its way out.
		if (!evidence.passed) await Promise.race([once(app, 'exit'), delay(3_000)]);
		evidence.exitedAlone = app.exitCode !== null || app.signalCode !== null;
		if (!evidence.exitedAlone) {
			app.kill('SIGTERM');
			await Promise.race([once(app, 'exit'), delay(5_000)]);
		}
	} else evidence.exitedAlone = true;
	evidence.exitCode = app?.exitCode ?? null;
	evidence.signalCode = app?.signalCode ?? null;
	const text = readFileSync(logPath, 'utf8');
	const panic = text.indexOf('panicked at');
	evidence.panic = panic < 0 ? null : text.slice(Math.max(0, panic - 80), panic + 6_000);
	if (evidence.panic) console.error(evidence.panic);
	writeFileSync(
		join(output, 'native-fullscreen-exit.json'),
		JSON.stringify({ recordedAt: new Date().toISOString(), ...evidence }, null, 2)
	);
	rmSync(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
