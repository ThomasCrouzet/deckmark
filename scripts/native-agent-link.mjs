// Native agent link check for DeckMark Desktop on macOS.
//
// The script runs against the real WebView with the native-smoke build, the
// smoke identity and an isolated data directory. It proves the complete agent
// path from a real `--mcp` client process through the local socket to the web
// view and back. Each check names the document section that holds the rule it proves.
//
// Build the test app first:
//   npm run tauri -- build --debug --features "native-smoke,agent-collaborate-test" \
//     --no-bundle --config src-tauri/tauri.smoke.conf.json
// Then run:
//   NATIVE_BINARY=<target>/debug/deckmark node scripts/native-agent-link.mjs
//
// Optional: RELEASE_BINARY=<target>/release/deckmark adds the proof that a
// release build refuses the Collaborate level: the test gate is a cargo
// feature no release build enables, so the level stays blocked there.
// PLAIN_BINARY=<target>/debug/deckmark adds the same proof for a default
// debug build, which also does not enable the feature.
//
// The script writes native-agent-link.json with the checks and the evidence.
// It exits non-zero when a check fails. Every process it starts gets the
// isolated home and the isolated agent data directory, so the real data
// directory is never touched; the script snapshots that directory before and
// after the run and fails when it changed.

import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { homedir, tmpdir, userInfo, version as osVersion } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { testSource } from './test-source.mjs';

const binary = resolve(
	process.env.NATIVE_BINARY ??
		`src-tauri/target/debug/deckmark${process.platform === 'win32' ? '.exe' : ''}`
);
const releaseBinary = process.env.RELEASE_BINARY ? resolve(process.env.RELEASE_BINARY) : null;
const plainBinary = process.env.PLAIN_BINARY ? resolve(process.env.PLAIN_BINARY) : null;
const port = Number(process.env.TAURI_WEBDRIVER_PORT ?? 4463);
const endpoint = `http://127.0.0.1:${port}`;
const output = resolve(process.env.NATIVE_TEST_OUTPUT ?? 'native-agent-link');
mkdirSync(output, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'mdsh-agent-link-'));
const nativeHome = join(temp, 'home');
mkdirSync(join(nativeHome, 'Library', 'Preferences'), { recursive: true });
const agentDataDir = join(temp, 'agent-data');
mkdirSync(agentDataDir, { recursive: true });
const socketPath = join(temp, 'agent.sock');
const log = openSync(join(output, 'application.log'), 'w');

// The real agent data directory of this user. The run must never change it.
// os.userInfo() reads the password entry, not the HOME variable, so the
// snapshot targets the real home even when the caller set HOME.
const realHome = userInfo().homedir ?? homedir();
const realAgentDir = join(
	realHome,
	'Library',
	'Application Support',
	'io.github.thomascrouzet.deckmark'
);

/** Snapshots one directory: name, size, mtime and hash of each file. */
function snapshotDir(dir) {
	if (!existsSync(dir)) return null;
	const entries = {};
	for (const name of readdirSync(dir).sort()) {
		const path = join(dir, name);
		const stat = statSync(path);
		if (!stat.isFile()) {
			entries[name] = { kind: 'other' };
			continue;
		}
		entries[name] = {
			size: stat.size,
			mtimeMs: stat.mtimeMs,
			sha256: createHash('sha256').update(readFileSync(path)).digest('hex')
		};
	}
	return entries;
}

const realDirBefore = snapshotDir(realAgentDir);

const binaryBytes = readFileSync(binary);
assert.ok(
	binaryBytes.includes(Buffer.from('io.github.thomascrouzet.deckmark.smoke')),
	'Use tauri.smoke.conf.json to isolate native test data'
);
const binarySha256 = createHash('sha256').update(binaryBytes).digest('hex');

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
	binarySha256,
	realAgentDirSnapshotBefore: realDirBefore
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

/** @param {string} testId @param {number} [timeout] */
async function waitForTestId(testId, timeout = 15_000) {
	await until(
		() =>
			execute(`return !!document.querySelector('[data-testid="' + arguments[0] + '"]');`, [testId]),
		`testid ${testId}`,
		timeout
	);
}

/** @param {string} testId @param {number} [timeout] */
async function waitForGone(testId, timeout = 15_000) {
	await until(
		() =>
			execute(`return !document.querySelector('[data-testid="' + arguments[0] + '"]');`, [testId]),
		`gone ${testId}`,
		timeout
	);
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

/**
 * Sends one trusted shortcut through the WebDriver actions endpoint. The
 * modifier stays down while the key is pressed. The Meta code is the
 * Command key on macOS.
 * @param {string} modifier @param {string} key
 */
async function pressShortcut(modifier, key) {
	await request(`/session/${session}/actions`, {
		actions: [
			{
				type: 'key',
				id: 'keyboard',
				actions: [
					{ type: 'keyDown', value: modifier },
					{ type: 'keyDown', value: key },
					{ type: 'keyUp', value: key },
					{ type: 'keyUp', value: modifier }
				]
			}
		]
	});
}

/** Focuses the editor surface, whichever mode the note opened in. */
async function focusEditor() {
	await until(
		() =>
			execute(`const el = document.querySelector('.cm-content') ||
				document.querySelector('[contenteditable="true"]');
			if (!el) return false;
			el.focus();
			return true;`),
		'editor focus'
	);
}

/** Returns true when the selector matches a visible element. */
async function visible(selector) {
	return execute(
		`const node = document.querySelector(arguments[0]);
		return !!node && !!(node.offsetWidth || node.offsetHeight || node.getClientRects().length);`,
		[selector]
	);
}

/** Reads one localStorage value. */
async function stored(key) {
	return execute(`return localStorage.getItem(arguments[0]);`, [key]);
}

/**
 * Places the caret at the given offset inside the first match of the needle.
 * The match runs over the concatenated text of the editor surface, so a
 * rendered link split across several text nodes still matches.
 */
async function placeCaret(needle, offset) {
	const placed = await execute(
		`const root = document.querySelector('.cm-content, [contenteditable="true"]') ?? document.body;
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		const nodes = [];
		let full = '';
		let node;
		while ((node = walker.nextNode())) {
			nodes.push(node);
			full += node.textContent;
		}
		const index = full.indexOf(arguments[0]);
		if (index < 0) return false;
		const target = index + arguments[1];
		let acc = 0;
		for (const item of nodes) {
			const length = item.textContent.length;
			if (target <= acc + length) {
				const range = document.createRange();
				range.setStart(item, target - acc);
				range.collapse(true);
				const sel = window.getSelection();
				sel.removeAllRanges();
				sel.addRange(range);
				return true;
			}
			acc += length;
		}
		return false;`,
		[needle, offset]
	);
	assert.ok(placed, `caret target not found: ${needle}`);
	await delay(300);
}

/** Selects exactly the first match of the needle on the editor surface. */
async function selectSpan(needle) {
	const selected = await execute(
		`const root = document.querySelector('.cm-content, [contenteditable="true"]') ?? document.body;
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		const nodes = [];
		let full = '';
		let node;
		while ((node = walker.nextNode())) {
			nodes.push(node);
			full += node.textContent;
		}
		const index = full.indexOf(arguments[0]);
		if (index < 0) return false;
		const start = index;
		const end = index + arguments[0].length;
		let acc = 0;
		let startNode = null;
		let startOffset = 0;
		let endNode = null;
		let endOffset = 0;
		for (const item of nodes) {
			const length = item.textContent.length;
			if (startNode === null && start <= acc + length) {
				startNode = item;
				startOffset = start - acc;
			}
			if (end <= acc + length) {
				endNode = item;
				endOffset = end - acc;
				break;
			}
			acc += length;
		}
		if (!startNode || !endNode) return false;
		const range = document.createRange();
		range.setStart(startNode, startOffset);
		range.setEnd(endNode, endOffset);
		const sel = window.getSelection();
		sel.removeAllRanges();
		sel.addRange(range);
		return true;`,
		[needle]
	);
	assert.ok(selected, `selection target not found: ${needle}`);
	await delay(300);
}

// ---------------------------------------------------------------------------
// The MCP client: one `--mcp` child process, newline-delimited JSON-RPC.
// ---------------------------------------------------------------------------

/** Every client this run started, so the finally block can close them all. */
const openClients = [];

class McpClient {
	/**
	 * @param {string} clientName
	 * @param {Record<string, string>} [extraEnv] extra variables, applied last
	 * @param {{ isolated?: boolean, bin?: string, token?: string }} [opts] isolated: false starts
	 * the client without the agent data directory and socket overrides (release
	 * proof); bin overrides the binary under test; token passes --client-token
	 */
	constructor(clientName, extraEnv = {}, opts = {}) {
		this.clientName = clientName;
		this.nextId = 1;
		/** @type {Map<number, {resolve: (v: unknown) => void, reject: (e: Error) => void}>} */
		this.pending = new Map();
		this.buffer = '';
		const isolated = opts.isolated ?? true;
		const env = {
			...process.env,
			HOME: nativeHome,
			CFFIXED_USER_HOME: nativeHome,
			...(isolated ? { MDSH_AGENT_DATA_DIR: agentDataDir, MDSH_AGENT_SOCKET: socketPath } : {}),
			...extraEnv
		};
		if (!isolated) {
			// The release proof must not inherit the overrides from the caller.
			delete env.MDSH_AGENT_DATA_DIR;
			delete env.MDSH_AGENT_SOCKET;
		}
		const args = ['--mcp', '--client', clientName];
		if (opts.token) args.push('--client-token', opts.token);
		this.process = spawn(opts.bin ?? binary, args, {
			stdio: ['pipe', 'pipe', 'pipe'],
			env
		});
		this.process.stdout.on('data', (chunk) => this.onData(chunk));
		this.process.stderr.on('data', () => {});
		openClients.push(this);
	}

	/** @param {Buffer} chunk */
	onData(chunk) {
		this.buffer += chunk.toString('utf8');
		let newline;
		while ((newline = this.buffer.indexOf('\n')) >= 0) {
			const line = this.buffer.slice(0, newline);
			this.buffer = this.buffer.slice(newline + 1);
			if (!line.trim()) continue;
			let message;
			try {
				message = JSON.parse(line);
			} catch {
				continue;
			}
			const id = message.id;
			if (typeof id === 'number' && this.pending.has(id)) {
				const { resolve: res, reject: rej } = this.pending.get(id);
				this.pending.delete(id);
				if (message.error) rej(new Error(JSON.stringify(message.error)));
				else res(message.result);
			}
		}
	}

	/**
	 * Sends one JSON-RPC request. Returns a promise for the result. The caller
	 * can drive the app UI while the promise is pending.
	 * @param {string} method @param {unknown} [params]
	 */
	call(method, params) {
		const id = this.nextId++;
		const promise = new Promise((res, rej) => {
			this.pending.set(id, { resolve: res, reject: rej });
		});
		this.process.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
		return promise;
	}

	/** @param {string} tool @param {Record<string, unknown>} [args] */
	callTool(tool, args = {}) {
		return this.call('tools/call', { name: tool, arguments: args });
	}

	initialize() {
		return this.call('initialize', {
			protocolVersion: '2024-11-05',
			capabilities: {},
			clientInfo: { name: this.clientName, version: '1.0.0' }
		});
	}

	listTools() {
		return this.call('tools/list');
	}

	async close() {
		if (this.process.exitCode === null) {
			this.process.stdin.end();
			await Promise.race([once(this.process, 'exit'), delay(3_000)]);
			if (this.process.exitCode === null) this.process.kill('SIGTERM');
		}
	}
}

/**
 * A direct live-link client: speaks the socket protocol with the per-run
 * secret (docs/AGENT-THREAT-MODEL.md, mechanisms table, per-run secret row),
 * the same path the MCP server uses for the exposed
 * tools. The audit rows use it for the registry-exposed actions that are not
 * MCP tools, which the server refuses with unknown-tool.
 */
class LinkClient {
	/**
	 * @param {string} secret
	 * @param {string} path
	 * @param {string} [clientName] the client name of the requests
	 */
	constructor(secret, path, clientName = 'audit-client') {
		this.secret = secret;
		this.path = path;
		this.clientName = clientName;
		this.nextId = 1;
		/** @type {Map<number, {resolve: (v: unknown) => void, reject: (e: Error) => void}>} */
		this.pending = new Map();
		this.buffer = '';
		/** @type {import('node:net').Socket | null} */
		this.socket = null;
	}

	async ensureSocket() {
		if (this.socket) return;
		const { connect } = await import('node:net');
		this.socket = connect(this.path);
		await new Promise((resolvePromise, rejectPromise) => {
			this.socket.once('connect', resolvePromise);
			this.socket.once('error', rejectPromise);
		});
		this.socket.on('data', (chunk) => this.onData(chunk));
	}

	/** @param {Buffer} chunk */
	onData(chunk) {
		this.buffer += chunk.toString('utf8');
		let newline;
		while ((newline = this.buffer.indexOf('\n')) >= 0) {
			const line = this.buffer.slice(0, newline);
			this.buffer = this.buffer.slice(newline + 1);
			if (!line.trim()) continue;
			let message;
			try {
				message = JSON.parse(line);
			} catch {
				continue;
			}
			const id = message.id;
			if (typeof id === 'number' && this.pending.has(id)) {
				const { resolve: res, reject: rej } = this.pending.get(id);
				this.pending.delete(id);
				if (message.error) rej(new Error(String(message.error)));
				else res(message.result);
			}
		}
	}

	/** @param {string} method @param {Record<string, unknown>} params */
	async call(method, params) {
		await this.ensureSocket();
		const id = this.nextId++;
		const promise = new Promise((res, rej) => this.pending.set(id, { resolve: res, reject: rej }));
		this.socket.write(JSON.stringify({ id, method, params, secret: this.secret }) + '\n');
		return promise;
	}

	/**
	 * @param {string} action
	 * @param {Record<string, unknown>} [params]
	 * @param {string} [level]
	 * @param {string} [token] the session token of the client
	 */
	action(action, params = {}, level = 'suggest', token) {
		return this.call('action', {
			action,
			params,
			client: this.clientName,
			level,
			...(token ? { token } : {})
		});
	}

	close() {
		if (this.socket) this.socket.destroy();
		this.socket = null;
	}
}

/** Extracts the text content of a tools/call result. */
function toolText(result) {
	if (result?.content?.[0]?.text) return result.content[0].text;
	return JSON.stringify(result);
}

/** Returns true when a tools/call result is a typed error with the given code. */
function isToolError(result, code) {
	return result?.isError === true && toolText(result).includes(code);
}

// ---------------------------------------------------------------------------
// The app lifecycle.
// ---------------------------------------------------------------------------

/**
 * Starts the app with the isolated home and data directory.
 * @param {Record<string, string>} [extraEnv]
 * @param {{ webdriver?: boolean }} [opts] webdriver: false starts the app
 * without the WebDriver port, for the network listener check
 */
async function startApp(extraEnv = {}, opts = {}) {
	const webdriver = opts.webdriver ?? true;
	// The log accumulates over every start; the readiness check reads only
	// what this start appends.
	const logPath = join(output, 'application.log');
	const logStart = existsSync(logPath) ? statSync(logPath).size : 0;
	const env = {
		...process.env,
		HOME: nativeHome,
		CFFIXED_USER_HOME: nativeHome,
		XDG_CONFIG_HOME: join(nativeHome, '.config'),
		XDG_DATA_HOME: join(nativeHome, '.local', 'share'),
		XDG_CACHE_HOME: join(nativeHome, '.cache'),
		APPDATA: join(nativeHome, 'AppData', 'Roaming'),
		LOCALAPPDATA: join(nativeHome, 'AppData', 'Local'),
		MDSH_AGENT_DATA_DIR: agentDataDir,
		MDSH_AGENT_SOCKET: socketPath,
		...(webdriver ? { TAURI_WEBDRIVER_PORT: String(port) } : {}),
		...extraEnv
	};
	if (!webdriver) {
		// The listener check must not inherit a WebDriver port from the
		// caller's environment: the harness itself would be the listener.
		delete env.TAURI_WEBDRIVER_PORT;
	}
	app = spawn(binary, [], {
		stdio: ['ignore', log, log],
		env
	});
	if (!webdriver) {
		// No WebDriver: the live-link socket file and the startup log are the
		// readiness signals.
		await until(() => existsSync(socketPath), 'live-link socket binds', 60_000);
		await until(
			() => readFileSync(logPath, 'utf8').slice(logStart).includes('page-load:Finished'),
			'page load finished',
			60_000
		);
		await assertFreshApp();
		return;
	}
	await until(
		async () => (await request('/status', undefined, 'GET')).ready === true,
		'WebDriver ready',
		60_000
	);
	await assertFreshApp();
	const created = await request('/session', {
		capabilities: { alwaysMatch: { 'wdio:tauriServiceOptions': { windowLabel: 'main' } } }
	});
	session = created.sessionId;
	await until(
		() =>
			execute(
				`return document.querySelector('.mdsh-shell')?.getAttribute('aria-busy') === 'false';`
			),
		'application ready',
		60_000
	);
}

/**
 * Refuses to run against a stale app. A previous run that died without its
 * cleanup holds the single-instance socket and the WebDriver port: the new
 * process hands off and exits, and the readiness answers above come from
 * the stale app.
 */
async function assertFreshApp() {
	await delay(1_000);
	assert.equal(
		app.exitCode,
		null,
		'the app process exited after start: a stale app of the same identity holds the port or socket'
	);
}

async function stopApp() {
	if (app && app.exitCode === null) {
		app.kill('SIGTERM');
		await Promise.race([once(app, 'exit'), delay(5_000)]);
		if (app.exitCode === null) app.kill('SIGKILL');
	}
	app = undefined;
	session = '';
	// Remove the socket file so the next start binds cleanly.
	rmSync(socketPath, { force: true });
}

/**
 * Opens a note for the checks. A fresh start shows the welcome screen; a
 * restart can reopen the previous note, in which case nothing is created.
 * The editor of a reopened note loads after the page is ready, so for a
 * moment neither the editor nor the welcome screen is there: wait for one of
 * the two. The editor wins when both answers are possible.
 */
async function ensureNote() {
	let state;
	await until(async () => {
		state = await execute(
			`if (document.querySelector('[contenteditable="true"], .cm-content')) return 'editor';
			const button = document.querySelector('[data-testid="welcome-new"]');
			if (!button || button.disabled) return null;
			button.click();
			return 'welcome';`
		);
		return state === 'editor' || state === 'welcome';
	}, 'editor or welcome screen');
	if (state === 'editor') return;
	await waitForTestId('create-note');
	await click('create-note');
	await until(
		() => execute(`return !!document.querySelector('[contenteditable="true"], .cm-content');`),
		'editor appears'
	);
	await delay(500);
}

// ---------------------------------------------------------------------------
// The checks.
// ---------------------------------------------------------------------------

async function run() {
	assert.equal(process.platform, 'darwin', 'This check runs on macOS only.');

	// --- 1. Agents off by default (docs/MCP.md, Levels and consent) -----------
	const consentPath = join(agentDataDir, 'agent-consent.json');
	assert.equal(existsSync(consentPath), false, 'the consent file exists before any action');
	evidence.agentsOffByDefault = true;
	passed('agents are off by default (no consent file)');

	// --- Start the app and create a note -----------------------------------
	await startApp();
	await ensureNote();
	passed('the app starts with the smoke identity and an isolated data directory');

	// --- 2. First connection of a real --mcp client process -----------------
	const client = new McpClient('native-link-test');
	await client.initialize();
	const tools = await client.listTools();
	assert.ok(tools.tools.length > 0, 'tools/list returns tools');
	evidence.toolsCount = tools.tools.length;
	passed('a real --mcp client process connects and lists tools');

	// --- 3. Consent dialog on first call (docs/MCP.md, Levels and consent) ----
	const consentCallPromise = client.callTool('current_document');
	await waitForTestId('agent-consent-dialog', 15_000);
	evidence.consentDialogAppeared = true;
	passed('the consent dialog appears on the first connection');

	const consentResult = await consentCallPromise;
	assert.ok(
		isToolError(consentResult, 'consent-required'),
		`expected consent-required, got: ${JSON.stringify(consentResult)}`
	);
	evidence.firstCallRefused = toolText(consentResult);
	passed('the first call is refused with the typed consent-required error');

	// --- 4. Allow at Suggest (docs/MCP.md, Levels and consent) ---------------
	const levelValue = await execute(
		`return document.querySelector('[data-testid="agent-consent-level"]')?.value;`
	);
	assert.equal(levelValue, 'suggest', 'the consent dialog presets Suggest');
	await click('agent-consent-allow');
	await waitForGone('agent-consent-dialog');
	evidence.consentAllowedAt = 'suggest';
	passed('Allow at Suggest grants consent (Suggest preselected)');

	// --- 5. current_document returns the open document ----------------------
	const docResult = await client.callTool('current_document');
	const docText = toolText(docResult);
	assert.ok(
		docText.includes('available') && docText.includes('Untitled'),
		`current_document did not return the open document: ${docText}`
	);
	evidence.currentDocument = docText;
	passed('current_document returns the open document');

	// --- 6. Suggestion flow with Accept and one undo (docs/CONNECT-YOUR-AGENT.md, section 4) ---
	// At Suggest a write returns a proposal record; nothing is applied yet.
	const editResult = await client.callTool('edit-text', {
		before: '',
		after: 'AGENT EDITED CONTENT',
		baseHash: ''
	});
	const editText = toolText(editResult);
	assert.ok(editText.includes('"suggested"'), `expected a suggested status: ${editText}`);
	evidence.suggestionResult = editText;
	await waitForTestId('agent-suggestion-bar', 10_000);
	evidence.suggestionBarAppeared = true;
	passed('a write at Suggest returns a proposal and shows the suggestion bar');

	// Accept the suggestion: the change applies as one editor transaction.
	// The observation reads the document model, which follows the editor
	// through the app save pipeline, so the check polls until it lands.
	await click('agent-suggestion-accept');
	await waitForGone('agent-suggestion-bar');
	await until(
		async () => {
			const result = await client.callTool('current_document');
			return toolText(result).includes('AGENT EDITED CONTENT');
		},
		'the model shows the accepted change',
		10_000
	);
	const docAfterAccept = await client.callTool('current_document');
	const afterAcceptText = toolText(docAfterAccept);
	evidence.documentAfterAccept = afterAcceptText;
	passed('Accept applies the suggestion to the document');

	// One undo removes the agent change and nothing else.
	await focusEditor();
	await pressShortcut('\uE03D', 'z');
	await until(
		async () => {
			const result = await client.callTool('current_document');
			return !toolText(result).includes('AGENT EDITED CONTENT');
		},
		'one undo removes the agent change',
		10_000
	);
	const docAfterUndo = await client.callTool('current_document');
	evidence.documentAfterUndo = toolText(docAfterUndo);
	passed('one undo removes the accepted suggestion');

	// --- 7. Reject (docs/CONNECT-YOUR-AGENT.md, section 4) -------------------
	const rejectEditResult = await client.callTool('edit-text', {
		before: '',
		after: 'REJECTED CONTENT',
		baseHash: ''
	});
	assert.ok(toolText(rejectEditResult).includes('"suggested"'), 'expected a suggestion');
	await waitForTestId('agent-suggestion-bar', 10_000);
	await click('agent-suggestion-reject');
	await waitForGone('agent-suggestion-bar');
	// The model settles through the save pipeline; give it a moment, then
	// read once: the rejected text must never appear.
	await delay(1_000);
	const docAfterReject = await client.callTool('current_document');
	const afterRejectText = toolText(docAfterReject);
	assert.ok(
		!afterRejectText.includes('REJECTED CONTENT'),
		`the rejected content was applied: ${afterRejectText}`
	);
	evidence.documentAfterReject = afterRejectText;
	passed('Reject leaves the document unchanged');

	// --- 8. A stale suggestion is refused (docs/CONNECT-YOUR-AGENT.md, section 4) ---
	const staleResult = await client.callTool('edit-text', {
		before: '',
		after: 'STALE CONTENT',
		baseHash: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef'
	});
	const staleText = toolText(staleResult);
	assert.ok(staleText.includes('"stale"'), `expected a stale status: ${staleText}`);
	evidence.staleResult = staleText;
	passed('a stale base hash is refused with the typed stale status');

	// --- 9. Always-confirm: refusal and approval (docs/MCP.md, Levels and consent) ---
	// git-commit is an always-confirm tool. The server runs the confirmation
	// round trip first; the app shows the dialog; the answer maps to a typed
	// result. With no active project the approved action answers its own
	// no-active-project result, which proves the dispatch passed the gate.
	const confirmPromise = client.callTool('git-commit', { message: 'native link check' });
	await waitForTestId('agent-confirm-dialog', 15_000);
	evidence.confirmDialogAppeared = true;
	passed('an always-confirm action shows the confirmation dialog');

	// Refuse: the typed error is confirmation-refused.
	await click('agent-confirm-refuse');
	await waitForGone('agent-confirm-dialog');
	const refuseResult = await confirmPromise;
	assert.ok(
		isToolError(refuseResult, 'confirmation-refused'),
		`expected confirmation-refused: ${JSON.stringify(refuseResult)}`
	);
	evidence.confirmRefused = toolText(refuseResult);
	passed('refusal returns the typed confirmation-refused error');

	// Approve: the action runs after the approval.
	const approvePromise = client.callTool('git-commit', { message: 'native link check' });
	await waitForTestId('agent-confirm-dialog', 15_000);
	await click('agent-confirm-allow');
	await waitForGone('agent-confirm-dialog');
	const approveResult = await approvePromise;
	const approveText = toolText(approveResult);
	assert.ok(
		!approveText.includes('confirmation-refused') && !approveText.includes('confirmation-timeout'),
		`the approved action did not run: ${approveText}`
	);
	assert.ok(
		approveText.includes('no-active-project'),
		`expected the action own answer, got: ${approveText}`
	);
	evidence.confirmApproved = approveText;
	passed('approval lets the action run (the action own answer returns)');

	// --- 10. Stop rejects a queued call (docs/AGENT-THREAT-MODEL.md, Stop row) ---
	// A git-commit call waits for the in-app answer: it is the queued call.
	// Stop answers it without the user, and every new call answers stopped.
	const queuedPromise = client.callTool('git-commit', { message: 'native link check' });
	await waitForTestId('agent-confirm-dialog', 15_000);
	await invoke('agent_stop');
	const queuedResult = await queuedPromise;
	assert.ok(
		isToolError(queuedResult, 'confirmation-refused'),
		`expected the queued call to be rejected: ${JSON.stringify(queuedResult)}`
	);
	evidence.stoppedQueuedCall = toolText(queuedResult);
	passed('Stop rejects the queued call');

	const stoppedResult = await client.callTool('current_document');
	assert.ok(
		isToolError(stoppedResult, 'stopped'),
		`expected stopped: ${JSON.stringify(stoppedResult)}`
	);
	evidence.stoppedResult = toolText(stoppedResult);
	passed('Stop refuses the next call with the typed stopped error');

	await invoke('agent_resume');
	const resumedResult = await client.callTool('current_document');
	assert.ok(
		!resumedResult?.isError && toolText(resumedResult).includes('available'),
		`expected the link to work after resume: ${JSON.stringify(resumedResult)}`
	);
	// Clear the dialog the drained call left in the web view state.
	if (await execute(`return !!document.querySelector('[data-testid="agent-confirm-dialog"]');`)) {
		await click('agent-confirm-refuse');
		await waitForGone('agent-confirm-dialog');
	}
	passed('resume clears the stop state');

	// --- 11. App closed returns the typed error (docs/MCP.md, Tools) ---------
	// The consent of the client is still valid here, so the refusal comes from
	// the closed app, not from the consent check.
	await stopApp();
	const closedResult = await client.callTool('current_document');
	assert.ok(
		isToolError(closedResult, 'app-closed'),
		`expected app-closed: ${JSON.stringify(closedResult)}`
	);
	evidence.appClosedResult = toolText(closedResult);
	passed('app closed returns the typed app-closed error');

	// --- 12. The link works again after a restart ---------------------------
	// The consent file persists in the isolated data directory and the server
	// reads the new per-run secret from the file on every connection.
	await startApp();
	const restartedResult = await client.callTool('current_document');
	assert.ok(
		!restartedResult?.isError && toolText(restartedResult).includes('available'),
		`expected the link after restart: ${JSON.stringify(restartedResult)}`
	);
	evidence.restartedResult = toolText(restartedResult);
	passed('the same client process works again after an app restart');

	// --- 13. Revoke during the session (docs/MCP.md, Levels and consent) -----
	// The same client process keeps running; the revocation takes effect on
	// its next call because the server re-reads the consent file per call.
	await invoke('agent_revoke', { client: 'native-link-test' });
	const revokedResult = await client.callTool('current_document');
	assert.ok(
		isToolError(revokedResult, 'consent-revoked'),
		`expected consent-revoked: ${JSON.stringify(revokedResult)}`
	);
	evidence.revokedResult = toolText(revokedResult);
	passed('revoke during the session blocks the next call of the same process');

	await client.close();
	await stopApp();

	// --- 14. No TCP or UDP listener (#976 acceptance row) --------------------
	// A dedicated run without the WebDriver port: the test harness itself
	// opens no listener, so any LISTEN or UDP line would come from the app.
	await startApp({}, { webdriver: false });
	await delay(2_000);
	let lsofOutput;
	try {
		lsofOutput = execFileSync('lsof', ['-nP', '-i', '-a', '-p', String(app.pid)], {
			encoding: 'utf8',
			timeout: 10_000
		});
	} catch {
		lsofOutput = '';
	}
	const listeners = lsofOutput
		.split('\n')
		.filter((line) => line.includes('LISTEN') || line.includes('UDP'));
	assert.equal(listeners.length, 0, `the app has a network listener: ${listeners.join('; ')}`);
	evidence.networkListeners = listeners;
	evidence.networkCheckPid = app.pid;
	passed('no TCP or UDP listener on any interface');
	await stopApp();

	// --- 15. Collaborate with the test-only build feature -------------------
	// The gate opens only in builds that enable the agent-collaborate-test
	// cargo feature; this smoke binary carries it, so the panel can grant the
	// level and the server accepts the call. A write applies directly, with no
	// suggestion. No environment variable is involved.
	await startApp();
	await ensureNote();
	await invoke('agent_set_allow', { allow: true });
	await invoke('agent_set_level', { client: 'collab-test', level: 'collaborate' });

	const collabClient = new McpClient('collab-test');
	await collabClient.initialize();
	const collabResult = await collabClient.callTool('edit-text', {
		before: '',
		after: 'COLLABORATE EDIT',
		baseHash: ''
	});
	const collabText = toolText(collabResult);
	assert.ok(
		collabText.includes('"applied"') && !collabText.includes('"suggested"'),
		`Collaborate should apply directly, got: ${collabText}`
	);
	const collabDoc = await (async () => {
		await until(
			async () => {
				const result = await collabClient.callTool('current_document');
				return toolText(result).includes('COLLABORATE EDIT');
			},
			'the model shows the Collaborate edit',
			10_000
		);
		return collabClient.callTool('current_document');
	})();
	assert.ok(
		toolText(collabDoc).includes('COLLABORATE EDIT'),
		`the Collaborate edit did not reach the document: ${toolText(collabDoc)}`
	);
	evidence.collaborateResult = collabText;
	evidence.collaborateDocument = toolText(collabDoc);
	await collabClient.close();
	passed('Collaborate applies directly with the test-only build feature');
	await stopApp();

	// --- 16. The audit rows the browser audit could not observe -------------
	await runAuditRows();

	// --- 17. The project, git and backup rows --------------------------------
	await runProjectGitBackup();

	// --- 18. Builds without the test feature refuse the level ---------------
	// The gate is a cargo feature, not a runtime variable: a build either
	// carries it or it does not. The smoke binary carries it (section 15); a
	// release build and a default debug build do not, and both must refuse the
	// Collaborate level even with a consent record that claims it.
	for (const [label, bin] of [
		['release', releaseBinary],
		['default-debug', plainBinary]
	]) {
		if (!bin) {
			evidence[`${label}BinarySkipped`] = 'the binary variable is not set';
			console.log(`SKIP the ${label} closed-gate proof (binary variable is not set)`);
			continue;
		}
		await proveClosedGate(bin, label);
	}

	// --- 19. The app checks the session token itself -----------------------
	// A client record with a session demands the token on every live-link
	// request. The direct link client bypasses the MCP server, so these rows
	// prove the app-side check: no token, a wrong token, and the token of
	// another client are refused; the right token opens the record of the
	// claimed client only. The last row goes through the real MCP client with
	// --client-token and proves the server forwards the token to the app.
	await startApp();
	await ensureNote();
	await invoke('agent_set_allow', { allow: true });
	await invoke('agent_set_level', { client: 'token-probe', level: 'suggest' });
	await invoke('agent_set_level', { client: 'other-probe', level: 'suggest' });
	const tokenSession = await invoke('agent_start_session', {
		client: 'token-probe',
		ttlSeconds: 3600
	});
	const otherSession = await invoke('agent_start_session', {
		client: 'other-probe',
		ttlSeconds: 3600
	});
	const tokenSecret = readFileSync(join(agentDataDir, 'agent-app.secret'), 'utf8').trim();
	const tokenLink = new LinkClient(tokenSecret, socketPath, 'token-probe');
	const readDocument = (token) =>
		tokenLink.call('observation', {
			tool: 'current_document',
			client: 'token-probe',
			level: 'suggest',
			...(token ? { token } : {})
		});
	await assert.rejects(readDocument(), /session-expired/);
	await assert.rejects(readDocument('wrong-token'), /session-expired/);
	await assert.rejects(readDocument(otherSession.token), /session-expired/);
	const opened = await readDocument(tokenSession.token);
	assert.ok(
		JSON.stringify(opened).includes('"name"'),
		`the right token opens the record of the claimed client: ${JSON.stringify(opened)}`
	);
	evidence.tokenProbeAccepted = JSON.stringify(opened).slice(0, 200);
	passed('the app side refuses a missing, wrong, or foreign session token');

	const tokenClient = new McpClient('token-probe', {}, { token: tokenSession.token });
	await tokenClient.initialize();
	const tokenResult = toolText(await tokenClient.callTool('current_document'));
	assert.ok(
		/"name"\s*:/.test(tokenResult),
		`the token client reads the document through both checks: ${tokenResult}`
	);
	await tokenClient.close();
	passed('the server forwards the session token to the app on every call');
	await stopApp();

	// --- Tripwire: the real data directory did not change -------------------
	const realDirAfter = snapshotDir(realAgentDir);
	evidence.realAgentDirSnapshotAfter = realDirAfter;
	const untouched = JSON.stringify(realDirBefore) === JSON.stringify(realDirAfter);
	evidence.realAgentDirUntouched = untouched;
	assert.ok(untouched, 'the real agent data directory changed during the run');
	passed('the real agent data directory did not change');
}

/**
 * Proves that a build without the test feature refuses the Collaborate
 * level, fully isolated through HOME: the build ignores the agent data
 * directory override, so its data directory is the one of the isolated home.
 * A consent record at the Collaborate level sits there, and the call must
 * still answer level-blocked.
 * @param {string} bin @param {string} label
 */
async function proveClosedGate(bin, label) {
	const slug = label.replace(/[^a-z0-9]+/g, '-');
	const home = join(temp, `${slug}-home`);
	const dataDir = join(home, 'Library', 'Application Support', 'io.github.thomascrouzet.deckmark');
	mkdirSync(dataDir, { recursive: true });
	const clientName = `${slug}-probe`;
	writeFileSync(
		join(dataDir, 'agent-consent.json'),
		JSON.stringify({
			version: 1,
			allowAgents: true,
			clients: {
				[clientName]: {
					level: 'collaborate',
					consentedAt: Math.floor(Date.now() / 1000),
					revoked: false,
					scopes: [],
					session: null
				}
			},
			folders: []
		})
	);
	const client = new McpClient(
		clientName,
		{ HOME: home, CFFIXED_USER_HOME: home },
		{ isolated: false, bin }
	);
	await client.initialize();
	const result = await client.callTool('edit-text', {
		before: '',
		after: 'SHOULD NOT APPLY',
		baseHash: ''
	});
	assert.ok(
		isToolError(result, 'level-blocked'),
		`expected the ${label} build to refuse the level: ${JSON.stringify(result)}`
	);
	evidence[`${slug}BuildRefusal`] = toolText(result);
	await client.close();
	passed(`a ${label} build without the test feature refuses the Collaborate level`);
}

/** Sends one trusted key press through the WebDriver actions endpoint. */
async function pressKey(key) {
	await request(`/session/${session}/actions`, {
		actions: [
			{
				type: 'key',
				id: 'keyboard',
				actions: [
					{ type: 'keyDown', value: key },
					{ type: 'keyUp', value: key }
				]
			}
		]
	});
}

// ---------------------------------------------------------------------------
// The audit rows: the exposed UI actions show their real effects.
// ---------------------------------------------------------------------------

/**
 * Proves the thirteen audit rows the browser audit could not observe. These
 * actions are registry-exposed but not MCP tools (the server answers
 * unknown-tool for them), so the phase delivers them over the real live link
 * with the per-run secret: socket, app-side consent re-check, agent-query
 * event, web view handler, the same path the server uses for the exposed
 * tools. The phase first proves the level gate at Suggest: an action with no
 * suggestion form answers the typed level error and changes no state, while an
 * action with a suggestion form still suggests. The effect rows then run at
 * Collaborate, where document content applies directly, never from simulated
 * typing.
 */
async function runAuditRows() {
	await startApp();
	await ensureNote();
	await invoke('agent_set_allow', { allow: true });
	await invoke('agent_set_level', { client: 'audit-client', level: 'suggest' });
	const secret = readFileSync(join(agentDataDir, 'agent-app.secret'), 'utf8').trim();
	const link = new LinkClient(secret, socketPath);
	const mcp = new McpClient('audit-client');
	await mcp.initialize();
	const ESCAPE = '\uE00C';

	// Capture webview errors for the diagnostics of a failed row.
	await execute(
		`window.__errs = [];
		const original = console.error.bind(console);
		console.error = (...args) => {
			window.__errs.push(args.map(String).join(' ').slice(0, 300));
			original(...args);
		};
		window.addEventListener('unhandledrejection', (event) =>
			window.__errs.push('rejection: ' + String(event.reason).slice(0, 300))
		);
		return true;`
	);

	/** Delivers one action at Collaborate and refuses an error answer. */
	const act = async (name) => {
		const result = await link.action(name, {}, 'collaborate');
		assert.ok(
			!(result && typeof result === 'object' && 'error' in result),
			`the action ${name} answered an error: ${JSON.stringify(result)}`
		);
		return result;
	};

	/** The name of the active document, from the observation tool. */
	const activeName = async () => {
		const text = toolText(await mcp.callTool('current_document'));
		const match = text.match(/"name"\s*:\s*"([^"]*)"/);
		return match ? match[1] : '';
	};

	/** Appends text to the active document at Collaborate: the edit applies
	 * directly, with no suggestion bar. */
	const appendToDocument = async (text, needle = text) => {
		const result = await mcp.callTool('edit-text', { before: '', after: text, baseHash: '' });
		assert.ok(
			/"status"\s*:\s*"applied"/.test(toolText(result)),
			`expected a direct apply at Collaborate: ${toolText(result)}`
		);
		try {
			await until(
				async () => toolText(await mcp.callTool('current_document')).includes(needle),
				`the model shows the appended text: ${needle}`,
				10_000
			);
		} catch (error) {
			const log = await invoke('agent_log').catch(() => 'unreadable');
			throw new Error(`${error.message}; agent log: ${JSON.stringify(log)}`, {
				cause: error
			});
		}
	};

	// The level gate rows at Suggest: the dispatcher refuses every action
	// above Read that has no suggestion form, in the one place that sees all
	// of them, and the refused action changes no state.
	const widthBefore = await stored('mdsh:editor-width');
	const refusedWidth = await link.action('width-prose', {}, 'suggest');
	assert.ok(
		refusedWidth && typeof refusedWidth === 'object' && refusedWidth.error === 'level-denied',
		`width-prose at Suggest answers the typed level error: ${JSON.stringify(refusedWidth)}`
	);
	assert.equal(
		await stored('mdsh:editor-width'),
		widthBefore,
		'the refused width action stored nothing'
	);
	passed('the level gate refuses width-prose at Suggest without a state change');

	const refusedSettings = toolText(
		await mcp.callTool('settings-set', { key: 'mdsh:audit-probe', value: '1' })
	);
	assert.ok(
		/"level-denied"/.test(refusedSettings),
		`settings-set at Suggest answers the typed level error: ${refusedSettings}`
	);
	assert.equal(
		await stored('mdsh:audit-probe'),
		null,
		'the refused settings action stored nothing'
	);
	passed('the level gate refuses settings-set at Suggest through the MCP path');

	// An action with a suggestion form still suggests at Suggest; the row
	// rejects the bar so the document stays clean for the effect rows.
	const suggested = toolText(
		await mcp.callTool('edit-text', { before: '', after: '\n\nGate Probe\n', baseHash: '' })
	);
	assert.ok(
		/"status"\s*:\s*"suggested"/.test(suggested),
		`edit-text at Suggest still answers a suggestion: ${suggested}`
	);
	await waitForTestId('agent-suggestion-bar', 10_000);
	await click('agent-suggestion-reject');
	await waitForGone('agent-suggestion-bar');
	passed('an action with a suggestion form still suggests at Suggest');

	// The effect rows run at Collaborate, which this smoke binary accepts
	// through its test-only build feature.
	await invoke('agent_set_level', { client: 'audit-client', level: 'collaborate' });

	// width-prose: from the wide preset, the width changes to prose.
	await act('width-wide');
	await until(async () => (await stored('mdsh:editor-width')) === '1100', 'the wide width');
	await act('width-prose');
	await until(async () => (await stored('mdsh:editor-width')) === '720', 'the prose width');
	evidence.auditWidthProse = await stored('mdsh:editor-width');
	passed('audit row: width-prose sets the prose width from the wide preset');

	// sidebar: the panel hides and shows again.
	assert.ok(await visible('.mdsh-sidebar'), 'the sidebar starts visible');
	await act('sidebar');
	await until(async () => !(await visible('.mdsh-sidebar')), 'the sidebar hides');
	await act('sidebar');
	await until(async () => await visible('.mdsh-sidebar'), 'the sidebar shows again');
	passed('audit row: sidebar hides and shows');

	// search-in-file: the CodeMirror search panel opens in source mode.
	await act('mode-source');
	await until(async () => await visible('.cm-content'), 'source mode');
	await act('search-in-file');
	await until(async () => await visible('.cm-search'), 'the search panel opens');
	await execute(
		`const input = document.querySelector('.cm-search input');
		if (input) input.focus();
		return true;`
	);
	await pressKey(ESCAPE);
	await until(async () => !(await visible('.cm-search')), 'the search panel closes');
	passed('audit row: search-in-file opens the CodeMirror search panel');

	// outline: the document navigator opens.
	await act('outline');
	await until(async () => await visible('.doc-nav'), 'the outline panel opens');
	await execute(
		`const button = document.querySelector('.doc-nav .ui-icon-btn');
		if (button) button.click();
		return true;`
	);
	await until(async () => !(await visible('.doc-nav')), 'the outline panel closes');
	passed('audit row: outline opens the document navigator');

	// toc: the contents column hides and shows again. The column stays
	// hidden while the document has no heading, so the row appends one
	// first (a direct apply at Collaborate).
	await appendToDocument('\n\n# Audit Heading\n', '# Audit Heading');
	await until(
		async () => await visible('aside.mdsh-toc-col'),
		'the toc column appears with the heading',
		10_000
	);
	assert.ok(await visible('aside.mdsh-toc-col'), 'the toc column starts visible');
	await act('toc');
	await until(async () => !(await visible('aside.mdsh-toc-col')), 'the toc hides');
	await act('toc');
	await until(async () => await visible('aside.mdsh-toc-col'), 'the toc shows again');
	passed('audit row: toc hides and shows the contents column');

	// typewriter: the body class and the preference toggle.
	await act('typewriter');
	await until(async () => (await stored('mdsh:typewriter')) === '1', 'typewriter on');
	assert.ok(
		await execute(`return document.body.classList.contains('typewriter-mode');`),
		'the body carries the typewriter class'
	);
	await act('typewriter');
	await until(async () => (await stored('mdsh:typewriter')) === '0', 'typewriter off');
	assert.ok(
		!(await execute(`return document.body.classList.contains('typewriter-mode');`)),
		'the body class is removed'
	);
	passed('audit row: typewriter toggles the mode class and the preference');

	// focus: in read mode with a note, the focus mode and its exit button.
	await act('mode-read');
	await until(async () => (await stored('mdsh:mode')) === 'read', 'read mode');
	await act('focus');
	await until(async () => await visible('.mdsh-focus-exit'), 'focus mode on');
	assert.equal(await stored('mdsh:focus'), '1');
	await act('focus');
	await until(async () => !(await visible('.mdsh-focus-exit')), 'focus mode off');
	passed('audit row: focus toggles the focus mode in read mode');

	// report-problem: with Settings open, the diagnostics section shows. The
	// row runs while a note is active, before the presentation rows.
	await act('settings');
	try {
		await until(async () => await visible('.set-panel'), 'Settings opens');
	} catch (error) {
		const dump = await execute(
			`return JSON.stringify({
				dialogs: [...document.querySelectorAll('[role="dialog"]')].map((d) =>
					d.className.toString().slice(0, 60)
				),
				setPanel: !!document.querySelector('.set-panel'),
				errs: (window.__errs ?? []).slice(-6)
			});`
		);
		throw new Error(`${error.message}; dom: ${dump}`, { cause: error });
	}
	// The Agents panel shows the version of the skill that the app verifies
	// downloads against (issue #994), read through the real command of the
	// running app. The hash is a developer detail (issue #1048): only
	// `mcp doctor` shows it.
	await execute(
		`const tab = document.querySelector('[data-settings-section="agents"]');
		if (!tab) return false;
		tab.click();
		return true;`
	);
	await waitForTestId('agent-skill-info', 15_000);
	const skillLine = await execute(
		`return document.querySelector('[data-testid="agent-skill-info"]')?.textContent ?? '';`
	);
	const skillIndex = JSON.parse(
		readFileSync(resolve(import.meta.dirname, '../static/.well-known/skills/index.json'), 'utf8')
	);
	const skillEntry = skillIndex.skills[0];
	assert.ok(
		skillLine.includes(skillEntry.version),
		`the panel names the skill version ${skillEntry.version}: ${skillLine}`
	);
	assert.ok(!skillLine.includes(skillEntry.sha256), `the panel hides the skill hash: ${skillLine}`);
	passed('the Agents panel shows the skill version of the embedded index and no hash');
	await act('report-problem');
	await until(
		async () => await visible('[data-testid="diagnostics-section"]'),
		'the diagnostics section'
	);
	await pressKey(ESCAPE);
	await until(async () => !(await visible('.set-panel')), 'Settings closes');
	passed('audit row: report-problem shows the diagnostics section');

	// snippet-save-selection: the dialog captures the selection, not the file.
	await act('mode-wysiwyg');
	await until(async () => await visible('.ProseMirror'), 'edit mode');
	await appendToDocument('\n\nAAA Selection Marker', 'AAA Selection Marker');
	await appendToDocument('\n\nBBB Unselected Marker', 'BBB Unselected Marker');
	await focusEditor();
	await selectSpan('AAA Selection Marker');
	await act('snippet-save-selection');
	await until(
		async () => await visible('[data-testid="snippets-dialog"]'),
		'the snippet dialog opens'
	);
	await delay(300);
	const capturedSelection = await execute(
		`return document.querySelector('[data-testid="snippet-code"]')?.textContent ?? '';`
	);
	assert.ok(
		capturedSelection.includes('AAA Selection Marker'),
		`the snippet captures the selection: ${capturedSelection.slice(0, 120)}`
	);
	assert.ok(
		!capturedSelection.includes('BBB Unselected Marker'),
		'the snippet holds the selection only, not the whole file'
	);
	await click('snippet-cancel');
	await pressKey(ESCAPE);
	await until(
		async () => !(await visible('[data-testid="snippets-dialog"]')),
		'the snippet dialog closes'
	);
	passed('audit row: snippet-save-selection captures the selection');

	// snippet-save-file: the dialog captures the whole file.
	await act('snippet-save-file');
	await until(
		async () => await visible('[data-testid="snippets-dialog"]'),
		'the snippet dialog opens for the file'
	);
	await delay(300);
	const capturedFile = await execute(
		`return document.querySelector('[data-testid="snippet-code"]')?.textContent ?? '';`
	);
	assert.ok(
		capturedFile.includes('BBB Unselected Marker'),
		`the snippet captures the file: ${capturedFile.slice(0, 120)}`
	);
	await click('snippet-cancel');
	await pressKey(ESCAPE);
	await until(
		async () => !(await visible('[data-testid="snippets-dialog"]')),
		'the snippet dialog closes'
	);
	passed('audit row: snippet-save-file captures the file');

	// open-wiki-link: the link at the caret opens its target document.
	await appendToDocument('\n\n[[Audit Target]]', '[[Audit Target]]');
	const nameBefore = await activeName();
	assert.ok(!nameBefore.includes('Audit Target'), `the active document before: ${nameBefore}`);
	await focusEditor();
	await placeCaret('[[Audit Target]]', 3);
	await act('open-wiki-link');
	await until(
		async () => (await activeName()).includes('Audit Target'),
		'the wiki link target opens',
		10_000
	);
	evidence.auditWikiLinkTarget = await activeName();
	passed('audit row: open-wiki-link opens the link target document');

	// presentation: Present mode starts on a presentation document.
	await act('new-presentation');
	await until(
		async () => await visible('[data-testid="presentation-editor"]'),
		'the presentation editor'
	);
	await act('presentation');
	await until(
		async () => await visible('[data-testid="slide-present-console"]'),
		'Present mode starts'
	);
	await click('slide-present-exit');
	await until(
		async () => !(await visible('[data-testid="slide-present-console"]')),
		'Present mode exits'
	);
	passed('audit row: presentation starts Present mode');

	// advanced-source: the slide source panel opens.
	await act('advanced-source');
	await until(
		async () => await visible('[data-testid="slide-source-editor"]'),
		'the slide source panel'
	);
	await click('slide-source-cancel');
	await until(
		async () => !(await visible('[data-testid="slide-source-editor"]')),
		'the slide source panel closes'
	);
	passed('audit row: advanced-source opens the slide source panel');

	link.close();
	await mcp.close();
	await stopApp();
}
// ---------------------------------------------------------------------------
// The project, git and backup rows: a native project round trip in a temporary
// repository and the typed backup answers.
// ---------------------------------------------------------------------------

/**
 * Proves the project and git rows with a real temporary repository and the
 * backup rows with their typed answers. The app starts with
 * MDSH_NATIVE_PROJECT_ROOT pointing at the fixture, so the native folder
 * picker returns it without a dialog. The calls go through the real MCP
 * client: the server runs the always-confirm round trip for git-commit and
 * backup-restore before the action reaches the web view. A gate row first
 * proves that git-stage at Suggest answers the typed level error and stages
 * nothing; the effect rows then run at Collaborate.
 */
async function runProjectGitBackup() {
	const fixtureRoot = join(temp, 'project-fixture');
	mkdirSync(fixtureRoot, { recursive: true });
	writeFileSync(join(fixtureRoot, 'note.md'), '# Project Note\n');
	const gitHome = join(temp, 'git-home');
	mkdirSync(gitHome, { recursive: true });
	const gitIdentity = {
		GIT_CONFIG_NOSYSTEM: '1',
		GIT_AUTHOR_NAME: 'Agent Test',
		GIT_AUTHOR_EMAIL: 'agent@example.invalid',
		GIT_COMMITTER_NAME: 'Agent Test',
		GIT_COMMITTER_EMAIL: 'agent@example.invalid'
	};
	const gitEnv = { ...process.env, HOME: gitHome, ...gitIdentity };
	const git = (args) =>
		execFileSync('git', args, { cwd: fixtureRoot, env: gitEnv, encoding: 'utf8' });
	git(['init', '-q']);
	git(['add', '--', 'note.md']);
	git(['commit', '-q', '-m', 'initial']);

	await startApp({ MDSH_NATIVE_PROJECT_ROOT: fixtureRoot, ...gitIdentity });
	await invoke('agent_set_allow', { allow: true });
	await invoke('agent_set_level', { client: 'audit-client', level: 'suggest' });
	const mcp = new McpClient('audit-client');
	await mcp.initialize();
	const ESCAPE = '\uE00C';

	// Import the configured disk folder through the Projects panel, then open
	// its note. The button label is matched in both interface locales.
	await until(
		() =>
			execute(
				`const button = document.querySelector('[data-testid="projects-open"]');
				if (!button || button.disabled || !button.getClientRects().length) return false;
				button.click(); return true;`
			),
		'open the Projects panel',
		45_000
	);
	await until(
		() => execute('return !!document.getElementById("projects-title")'),
		'the Projects panel',
		45_000
	);
	await until(
		() =>
			execute(
				`const button = [...document.querySelectorAll('[role="dialog"] button')].find((node) => {
					const label = node.textContent.trim();
					return label === 'Open a disk folder' || label === 'Ouvrir un dossier du disque';
				});
				if (!button || button.disabled || !button.getClientRects().length) return false;
				button.click(); return true;`
			),
		'the disk folder button',
		45_000
	);
	await until(
		() =>
			execute(
				`return [...document.querySelectorAll('[role="dialog"] [data-project-document]')].some(
					(node) => node.getAttribute('data-project-document') === 'note.md');`
			),
		'the project document row',
		45_000
	);
	await until(
		() =>
			execute(
				`const row = [...document.querySelectorAll('[role="dialog"] [data-project-document]')].find(
					(node) => node.getAttribute('data-project-document') === 'note.md');
				const button = row?.querySelector('button');
				if (!button || button.disabled || !button.getClientRects().length) return false;
				button.click(); return true;`
			),
		'open the project document',
		45_000
	);
	await pressKey(ESCAPE);
	await until(
		() => execute('return !document.getElementById("projects-title")'),
		'the Projects panel closes',
		45_000
	);
	// The active document now belongs to the imported project.
	await until(
		async () => {
			const text = toolText(await mcp.callTool('current_document'));
			const match = text.match(/"projectId"\s*:\s*"([^"]+)"/);
			return Boolean(match && match[1]);
		},
		'the active document carries a projectId',
		45_000
	);
	evidence.projectDocument = toolText(await mcp.callTool('current_document')).slice(0, 200);
	passed('the project round trip opens a document of the imported disk folder');

	// project-status answers the real git state of the project root.
	const statusClean = toolText(await mcp.callTool('project-status'));
	assert.ok(
		/"available"\s*:\s*true/.test(statusClean) && /"clean"\s*:\s*true/.test(statusClean),
		`project-status of the clean root: ${statusClean}`
	);
	passed('project-status answers the clean state of the project root');

	// A disk change shows in the status first.
	writeFileSync(join(fixtureRoot, 'note.md'), '# Project Note\n\nChanged on disk.\n');
	await until(
		async () => {
			const text = toolText(await mcp.callTool('project-status'));
			return /"dirty"\s*:\s*true/.test(text) && text.includes('note.md');
		},
		'the status shows the changed note',
		20_000
	);

	// The level gate refuses git-stage at Suggest before any git call runs:
	// the typed error answers, and the index does not move. The project root
	// is its own repository, so the status always reports the index tree; the
	// proof is that the tree hash and the index column are unchanged.
	const statusBeforeStage = toolText(await mcp.callTool('project-status'));
	const treeBefore = /"stagedTree"\s*:\s*"([0-9a-f]{40})"/.exec(statusBeforeStage)?.[1] ?? null;
	assert.ok(treeBefore, `the status reports the index tree before the call: ${statusBeforeStage}`);
	const refusedStage = toolText(await mcp.callTool('git-stage', { path: 'note.md' }));
	assert.ok(
		/"level-denied"/.test(refusedStage),
		`git-stage at Suggest answers the typed level error: ${refusedStage}`
	);
	const statusRefused = toolText(await mcp.callTool('project-status'));
	const treeAfter = /"stagedTree"\s*:\s*"([0-9a-f]{40})"/.exec(statusRefused)?.[1] ?? null;
	assert.equal(treeAfter, treeBefore, `the refused stage moved the index tree: ${statusRefused}`);
	assert.ok(
		/"index"\s*:\s*"\."[^}]*"path"\s*:\s*"note\.md"/.test(statusRefused),
		`the refused stage put note.md in the index: ${statusRefused}`
	);
	passed('the level gate refuses git-stage at Suggest before any git call');

	// The effect rows run at Collaborate, which this smoke binary accepts
	// through its test-only build feature.
	await invoke('agent_set_level', { client: 'audit-client', level: 'collaborate' });

	// git-stage stages the note.
	const staged = toolText(await mcp.callTool('git-stage', { path: 'note.md' }));
	assert.ok(/"staged"\s*:\s*true/.test(staged), `git-stage of the changed note: ${staged}`);
	const statusStaged = toolText(await mcp.callTool('project-status'));
	const treeStaged = /"stagedTree"\s*:\s*"([0-9a-f]{40})"/.exec(statusStaged)?.[1] ?? null;
	assert.ok(
		treeStaged && treeStaged !== treeBefore,
		`the status shows a new index tree after the stage: ${statusStaged}`
	);
	passed('git-stage stages the changed note and the status shows the staged tree');

	// git-commit runs the always-confirm round trip, then commits.
	const commitPromise = mcp.callTool('git-commit', { message: 'agent round trip' });
	await waitForTestId('agent-confirm-dialog', 15_000);
	await click('agent-confirm-allow');
	await waitForGone('agent-confirm-dialog');
	const committed = toolText(await commitPromise);
	const hash = (committed.match(/"hash"\s*:\s*"([0-9a-f]{40})"/) || [])[1];
	assert.ok(
		/"committed"\s*:\s*true/.test(committed) && hash,
		`git-commit after the approval: ${committed}`
	);
	evidence.gitCommitHash = hash;
	passed('git-commit confirms in the dialog and commits the staged note');

	// project-log reads the commit back, and the disk repository agrees.
	const log = toolText(await mcp.callTool('project-log'));
	assert.ok(log.includes('agent round trip'), `project-log: ${log}`);
	const diskLog = git(['log', '--format=%h %s', '-3']);
	assert.ok(
		diskLog.includes('agent round trip') && diskLog.includes(hash.slice(0, 7)),
		`the disk log shows the same commit: ${diskLog}`
	);
	evidence.gitDiskLog = diskLog.trim();
	passed('project-log and the disk repository show the agent commit');

	// backup-list answers the app-local record.
	const backupList = toolText(await mcp.callTool('backup-list'));
	assert.ok(/"available"\s*:\s*true/.test(backupList), `backup-list: ${backupList}`);
	passed('backup-list answers the app-local backup record');

	// backup-create answers the typed action-unavailable by design: the native
	// backup root is chosen by the user only.
	const backupCreate = toolText(await mcp.callTool('backup-create'));
	assert.ok(backupCreate.includes('action-unavailable'), `backup-create: ${backupCreate}`);
	passed('backup-create answers the typed action-unavailable');

	// backup-restore shows the always-confirm dialog first, then answers the
	// same typed error after the approval.
	const restorePromise = mcp.callTool('backup-restore', { id: 'missing-backup' });
	await waitForTestId('agent-confirm-dialog', 15_000);
	await click('agent-confirm-allow');
	await waitForGone('agent-confirm-dialog');
	const restored = toolText(await restorePromise);
	assert.ok(
		restored.includes('action-unavailable'),
		`backup-restore after the approval: ${restored}`
	);
	passed('backup-restore confirms in the dialog, then answers the typed action-unavailable');

	await mcp.close();
	await stopApp();
}

// A crash inside an event callback bypasses the try block below: stop the
// app before the process dies, so no stale app holds the port or the socket
// and breaks the next run.
for (const event of ['uncaughtException', 'unhandledRejection']) {
	process.on(event, (error) => {
		console.error(error);
		stopApp().finally(() => process.exit(1));
	});
}

try {
	await run();
} catch (error) {
	evidence.error = String(error);
	process.exitCode = 1;
	console.error(error);
} finally {
	await stopApp();
	// Close every client process so the event loop can end.
	for (const client of openClients) {
		await client.close().catch(() => {});
	}
	writeFileSync(
		join(output, 'native-agent-link.json'),
		JSON.stringify(
			{
				recordedAt: new Date().toISOString(),
				command: 'node scripts/native-agent-link.mjs',
				checks,
				...evidence
			},
			null,
			2
		)
	);
	for (let attempt = 0; attempt < 20; attempt += 1) {
		try {
			rmSync(temp, { recursive: true, force: true });
			break;
		} catch {
			await delay(250);
		}
	}
}
