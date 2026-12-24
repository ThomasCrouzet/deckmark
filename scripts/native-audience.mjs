// Native audience window check for DeckMark Desktop on two displays.
//
// The script runs against the real WebView. It opens a deck with private notes,
// starts the presenter console and records the geometry and the document of the
// audience window. It needs a session that reports two displays.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, version as osVersion } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { testSource } from './test-source.mjs';

const binary = resolve(
	process.env.NATIVE_BINARY ??
		`src-tauri/target/debug/deckmark${process.platform === 'win32' ? '.exe' : ''}`
);
const port = Number(process.env.TAURI_WEBDRIVER_PORT ?? 4459);
const endpoint = `http://127.0.0.1:${port}`;
const output = resolve(process.env.NATIVE_TEST_OUTPUT ?? 'native-audience');
mkdirSync(output, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'mdsh-audience-'));
const nativeHome = join(temp, 'home');
mkdirSync(nativeHome, { recursive: true });
const log = openSync(join(output, 'application.log'), 'w');
const SECRET = 'SECRET-SPEECH';

/** @type {import('node:child_process').ChildProcess | undefined} */
let app;
let session = '';
/** @type {string[]} */
const checks = [];
/** @type {Record<string, unknown>} */
const evidence = {
	...testSource(join(output, 'source-runtime')),
	platform: process.platform,
	osVersion: osVersion(),
	binarySha256: createHash('sha256').update(readFileSync(binary)).digest('hex')
};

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

/** @param {string} name */
async function screenshot(name) {
	const bytes = await request(`/session/${session}/screenshot`, undefined, 'GET');
	writeFileSync(join(output, name), Buffer.from(bytes, 'base64'));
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
	await click('slide-present');
	await click('slide-present-console');
	await click('slide-present-exit');
	await delay(1_500);
	assert.ok(
		!(await handles()).includes('audience'),
		'A close during a pending open left the audience window'
	);
	passed('a close during a pending open leaves no audience window');
	await until(
		() => execute(`return document.querySelector('[data-testid="slide-present-exit"]') === null;`),
		'presentation closed after immediate exit'
	);
	await click('slide-present');
	await click('slide-present-console');
	await until(async () => (await handles()).includes('audience'), 'audience window');
	passed('the console opens the audience window on a two-display session');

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

	const command = await request(`/session/${session}/execute/async`, {
		script: `const done = arguments[arguments.length - 1];
			window.__TAURI__.core.invoke('desktop_window_geometry', { label: 'main' })
				.then((value) => done({ value }), (error) => done({ rejection: String(error) }));`,
		args: []
	});
	assert.equal(command.value, undefined, 'The audience window ran an application command');
	assert.match(
		command.rejection ?? '',
		/This window cannot call native commands\./,
		'The audience window did not receive the command rejection'
	);
	passed('the audience window cannot call application commands');

	await switchWindow('main');
	await screenshot('console.png');
	await click('slide-present-next');
	await switchWindow('audience');
	await audienceShows('Closing');
	await execute(
		`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true })); return true;`
	);
	await audienceShows('Opening');
	passed('navigation in each window changes the audience slide');

	await switchWindow('main');
	/** @param {string} label */
	const geometry = async (label) => {
		const result = await request(`/session/${session}/execute/async`, {
			script: `const done = arguments[arguments.length - 1];
				window.__TAURI__.core.invoke('desktop_window_geometry', { label: arguments[0] })
					.then((value) => done({ value }), (error) => done({ rejection: String(error) }));`,
			args: [label]
		});
		assert.equal(result.rejection, undefined, result.rejection);
		return result.value;
	};
	const main = await geometry('main');
	const audience = await geometry('audience');
	evidence.geometry = { main, audience };
	assert.notDeepEqual(
		[audience.workArea.x, audience.workArea.y],
		[main.workArea.x, main.workArea.y],
		'The audience window is on the display of the console'
	);
	passed('the audience window is on the second display');

	const consoleStatus = await execute(
		`return document.querySelector('[data-testid="slide-console"] [role="status"]')?.textContent.trim();`
	);
	evidence.consoleStatus = consoleStatus;
	assert.equal(consoleStatus, 'The audience window is full screen on the second display.');
	passed('the console reports the full-screen audience window');

	await switchWindow('audience');
	const viewport = await execute('return { width: innerWidth, height: innerHeight };');
	evidence.audienceViewport = viewport;
	// The web view must fill the window. A menu bar would take part of the height.
	assert.deepEqual(viewport, {
		width: audience.innerSizeLogical.width,
		height: audience.innerSizeLogical.height
	});
	passed('the slide surface fills the audience display');

	// A script event has no user activation, so count the requests themselves.
	const requests = await execute(`
		let count = 0;
		Element.prototype.requestFullscreen = () => { count += 1; return Promise.resolve(); };
		document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		document.body.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		return count;`);
	assert.equal(requests, 0, 'The full-screen audience window requested DOM full screen');
	assert.equal(await execute('return document.fullscreenElement === null;'), true);
	passed('Enter and a double-click do not add DOM full screen');
	await switchWindow('main');

	const listener = await request(`/session/${session}/execute/async`, {
		script: `const done = arguments[arguments.length - 1];
			window.__probeClosed = [];
			window.__TAURI__.event
				.listen('mdsh://audience-closed', (event) => {
					window.__probeClosed.push(event.payload);
				})
				.then(() => done({ ok: true }), (error) => done({ error: String(error) }));`,
		args: []
	});
	assert.equal(listener.error, undefined, listener.error);
	const probeSessions = [];
	for (let index = 0; index < 3; index += 1) {
		const probeSession = `probe-${index}`;
		const shown = await request(`/session/${session}/execute/async`, {
			script: `const done = arguments[arguments.length - 1];
				(async () => {
					await window.__TAURI__.core.invoke('desktop_audience_hide');
					const placement = await window.__TAURI__.core.invoke('desktop_audience_show', {
						session: arguments[0],
						secondDisplayOnly: false
					});
					done({ placement });
				})().catch((error) => done({ error: String(error) }));`,
			args: [probeSession]
		});
		assert.equal(shown.error, undefined, shown.error);
		assert.equal(shown.placement, 'second-display', 'The probe window did not open');
		await until(async () => (await handles()).includes('audience'), `probe ${probeSession} window`);
		await switchWindow('audience');
		await request(`/session/${session}/window`, undefined, 'DELETE');
		await switchWindow('main');
		await until(
			() => execute(`return window.__probeClosed.includes(arguments[0]);`, [probeSession]),
			`probe ${probeSession} close event`
		);
		probeSessions.push({
			session: probeSession,
			closed: await execute('return window.__probeClosed;')
		});
	}
	evidence.probeSessions = probeSessions;
	assert.deepEqual(
		probeSessions.at(-1)?.closed.slice(-probeSessions.length),
		probeSessions.map((entry) => entry.session),
		'A native close reported the wrong audience session'
	);
	passed('a show that follows a hide gets a new session that reports its native close');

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
	writeFileSync(
		join(output, 'native-audience.json'),
		JSON.stringify(
			{
				recordedAt: new Date().toISOString(),
				command: 'node scripts/native-audience.mjs',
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
