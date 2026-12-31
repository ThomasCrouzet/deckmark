#!/usr/bin/env node
// The fresh-install scenario of issue #975, run in CI on macOS and Linux.
//
// The scenario uses an empty temporary HERMES_HOME and a temporary agent data
// directory. It never touches the real configuration of an agent client.
//
// The scenario installs what it runs:
// - With --app <bundle>, the built app bundle is copied into a temporary
//   folder and every step runs the binary inside that installed bundle. With
//   only --bin, the binary is copied into a temporary prefix and a NOTE says
//   the bundle install did not run.
// - The skill is downloaded from a local HTTP fixture (no external network)
//   and verified with `mcp skill verify` before use; a tampered download
//   fails closed. The trust root is the index embedded in the binary.
// - With --hermes <path>, the real hermes-agent CLI installs the skill from
//   the fixture URL into the empty HERMES_HOME (`hermes skills install`),
//   registers the server and lists the tools. The client refuses private
//   addresses by default, so the install step sets
//   HERMES_ALLOW_PRIVATE_URLS=true for the local fixture only.
// - With --webdriver, the app runs under WebDriver and the consent Allow
//   click is a real click on the dialog, not a consent file write; the live
//   link step then answers current_document instead of skipping, one
//   suggestion is accepted with a real click, and one direct edit runs at
//   the Collaborate level (issue #976 row 7). This mode needs a build with
//   the native-smoke and agent-collaborate-test features and runs on macOS
//   only. Without --webdriver the Allow step writes the consent file the
//   panel would write, a NOTE says so, and the live link steps skip.
//
// Usage:
//   node scripts/agent-fresh-install.mjs --bin /path/to/deckmark [--hermes /path/to/hermes]
//   node scripts/agent-fresh-install.mjs --app /path/to/App.app --webdriver --hermes /path/to/hermes
//
// Exit code 0 when every runnable step passed.

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import {
	mkdtempSync,
	readFileSync as read,
	readdirSync,
	rmSync,
	writeFileSync,
	mkdirSync,
	existsSync,
	copyFileSync,
	chmodSync,
	realpathSync,
	cpSync,
	openSync,
	statSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { once } from 'node:events';

const args = process.argv.slice(2);
function option(name) {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : null;
}
const binArg = option('--bin');
const appArg = option('--app');
const hermesArg = option('--hermes');
const webdriver = args.includes('--webdriver');

if (!binArg && !appArg) {
	console.error('agent-fresh-install: pass --bin /path/to/deckmark or --app /path/to/App.app');
	process.exit(2);
}
if (webdriver && process.platform !== 'darwin') {
	console.error('agent-fresh-install: --webdriver runs on macOS only');
	process.exit(2);
}

const work = realpathSync(mkdtempSync(join(tmpdir(), 'deckmark-fresh-install-')));
// The installed app: with --app, a copy of the whole bundle inside a
// temporary prefix; with --bin, a copy of the binary. Every step runs the
// installed copy, not the build-tree binary.
const prefix = join(work, 'prefix');
mkdirSync(prefix, { recursive: true });
let installedBin;
let installNote = '';
if (appArg) {
	const appPath = resolve(appArg);
	if (!existsSync(appPath)) {
		console.error(`agent-fresh-install: no bundle at ${appPath}`);
		process.exit(2);
	}
	const bundleName = appPath.split('/').pop();
	const installedApp = join(prefix, bundleName);
	cpSync(appPath, installedApp, { recursive: true });
	const macosDir = join(installedApp, 'Contents', 'MacOS');
	const binaryName = readdirSync(macosDir)[0];
	installedBin = join(macosDir, binaryName);
	expect(existsSync(installedBin), `the installed bundle carries a binary: ${macosDir}`);
} else {
	const bin = resolve(binArg);
	if (!existsSync(bin)) {
		console.error(`agent-fresh-install: no binary at ${bin}`);
		process.exit(2);
	}
	mkdirSync(join(prefix, 'bin'), { recursive: true });
	installedBin = join(prefix, 'bin', 'deckmark');
	copyFileSync(bin, installedBin);
	chmodSync(installedBin, 0o755);
	installNote = 'the app bundle install did not run (pass --app <bundle>)';
}

const hermesHome = join(work, 'hermes-home');
const agentData = join(work, 'agent-data');
const homeDir = join(work, 'home');
const root = join(work, 'notes');
const socketPath = join(work, 'agent.sock');

// Writes the pin file the panel writes at approval time, next to the
// consent file: the consent approves the folder object, not the path
// text. The identity fields mirror the serialization of the Rust pin
// store. The scenario runs on macOS and Linux (the issue and the CI gate
// name both); Node cannot read the Windows volume serial, so a Windows
// run stops here with a clear message instead of writing a pin that
// would not verify.
function writePin(dataDir, folder) {
	if (process.platform === 'win32') {
		throw new Error(
			'the simulated consent cannot pin the folder on Windows; run on macOS or Linux'
		);
	}
	const canonical = realpathSync(folder);
	const stat = statSync(canonical, { bigint: true });
	// The birth time mirrors the Rust pin store: the statx birth time in
	// seconds and nanoseconds, which a stat answers without a read
	// permission on the folder. A filesystem without a birth time answers
	// zero, and the field stays out, like the Rust store does.
	let birth = '';
	if (stat.birthtimeNs > 0n) {
		birth =
			',"birth":{"secs":' +
			stat.birthtimeNs / 1000000000n +
			',"nanos":' +
			(stat.birthtimeNs % 1000000000n) +
			'}';
	}
	const pin =
		'{"roots":[{"folder":' +
		JSON.stringify(folder) +
		',"path":' +
		JSON.stringify(canonical) +
		',"device":' +
		stat.dev +
		',"inode":' +
		stat.ino +
		birth +
		'}]}';
	writeFileSync(join(dataDir, 'agent-roots.json'), pin);
}
mkdirSync(hermesHome, { recursive: true });
mkdirSync(agentData, { recursive: true });
mkdirSync(homeDir, { recursive: true });
mkdirSync(root, { recursive: true });
writeFileSync(join(root, 'note.md'), '# Fresh note\n');

const env = {
	...process.env,
	HERMES_HOME: hermesHome,
	MDSH_AGENT_DATA_DIR: agentData,
	MDSH_AGENT_SOCKET: socketPath
};

// `mcp setup` spawns the client command by name; make the --hermes binary
// reachable on PATH for the scenario.
if (hermesArg && existsSync(hermesArg)) {
	env.PATH = `${resolve(hermesArg, '..')}:${process.env.PATH ?? ''}`;
}

let failures = 0;
let skipped = 0;

async function step(name, run) {
	try {
		const result = await run();
		if (result === 'skip') {
			skipped += 1;
			console.log(`SKIP ${name}`);
		} else {
			console.log(`PASS ${name}`);
		}
	} catch (error) {
		failures += 1;
		console.log(`FAIL ${name}: ${error.message}`);
	}
}

function note(text) {
	console.log(`NOTE ${text}`);
}

function runBin(args, input) {
	return spawnSync(installedBin, args, {
		env,
		input,
		encoding: 'utf8',
		timeout: 60_000
	});
}

// The async twin of runBin: a spawnSync inside the skill fixture would block
// the event loop and the fixture could not answer the client's fetch.
function runAsync(command, args, options = {}) {
	return new Promise((resolvePromise) => {
		const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
		let stdout = '';
		let stderr = '';
		child.stdout.on('data', (chunk) => (stdout += chunk));
		child.stderr.on('data', (chunk) => (stderr += chunk));
		const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
		child.on('close', (status) => {
			clearTimeout(timer);
			resolvePromise({ status, stdout, stderr });
		});
	});
}

function expect(condition, message) {
	if (!condition) throw new Error(message);
}

if (appArg) {
	await step('the app bundle installs into a temporary folder', () => {
		expect(installedBin.startsWith(prefix), 'the run binary lives inside the prefix');
		expect(
			installedBin.includes('.app/'),
			`the run binary lives inside the bundle: ${installedBin}`
		);
	});
} else {
	note(installNote);
}

await step('doctor reports the fresh state', () => {
	const result = runBin(['mcp', 'doctor', '--json', '--client', 'hermes']);
	expect(result.status === 1, `doctor exit ${result.status}`);
	const report = JSON.parse(result.stdout);
	const codes = report.problems.map((problem) => problem.code);
	expect(codes.includes('agents-disabled'), `missing agents-disabled: ${codes}`);
	expect(codes.includes('consent-missing'), `missing consent-missing: ${codes}`);
	expect(codes.includes('no-folders'), `missing no-folders: ${codes}`);
});

await step('setup prints the hermes add command', () => {
	const result = runBin(['mcp', 'setup', '--client', 'hermes', '--print']);
	expect(result.status === 0, `setup exit ${result.status}`);
	expect(result.stdout.includes('hermes mcp add deckmark'), result.stdout);
	expect(result.stdout.includes('--mcp'), result.stdout);
	// Issue #994: the setup output shows the version and the hash of the
	// skill, so the user can compare them with what the client installed.
	const index = JSON.parse(
		read(resolve(import.meta.dirname, '../static/.well-known/skills/index.json'), 'utf8')
	);
	const entry = index.skills[0];
	expect(result.stdout.includes(entry.version), `the setup output names ${entry.version}`);
	expect(result.stdout.includes(entry.sha256), 'the setup output names the skill sha256');
});

await step('setup prints the ssh form', () => {
	const result = runBin(['mcp', 'setup', '--client', 'hermes', '--print', '--ssh', 'example-host']);
	expect(result.status === 0, `setup exit ${result.status}`);
	expect(result.stdout.includes('ssh example-host'), result.stdout);
});

// The local HTTP fixture that stands in for https://deckmark.dev: the skill
// is downloaded from a URL and verified before use, never read from disk.
// Both URL shapes are served: the well-known path and the plain path the
// client's URL source claims for a direct SKILL.md link.
function withSkillFixture(run) {
	const skillsDir = resolve(import.meta.dirname, '../static/.well-known/skills');
	const server = createServer((request, response) => {
		const path = request.url.split('?')[0];
		const relative = path.replace(/^\/.well-known\/skills\//, '').replace(/^\//, '');
		const file = join(skillsDir, relative);
		try {
			const body = read(file);
			response.writeHead(200, { 'content-type': 'text/markdown' });
			response.end(body);
		} catch {
			response.writeHead(404);
			response.end('not found');
		}
	});
	return new Promise((resolvePromise, reject) => {
		server.listen(0, '127.0.0.1', () => {
			const port = server.address().port;
			Promise.resolve(run(port))
				.then(resolvePromise, reject)
				.finally(() => server.close());
		});
		server.on('error', reject);
	});
}

async function download(url, target) {
	const response = await fetch(url);
	expect(response.ok, `download failed: ${response.status}`);
	writeFileSync(target, Buffer.from(await response.arrayBuffer()));
}

await step('the downloaded skill verifies before use', () =>
	withSkillFixture(async (port) => {
		const downloaded = join(work, 'downloaded-SKILL.md');
		await download(`http://127.0.0.1:${port}/.well-known/skills/deckmark/SKILL.md`, downloaded);
		const result = runBin(['mcp', 'skill', 'verify', '--file', downloaded]);
		expect(result.status === 0, `skill verify exit ${result.status}: ${result.stdout}`);
		const report = JSON.parse(result.stdout);
		expect(report.ok === true, 'the downloaded skill must verify against the embedded index');
	})
);

await step('a tampered skill download fails closed', () =>
	withSkillFixture(async (port) => {
		const downloaded = join(work, 'tampered-SKILL.md');
		await download(`http://127.0.0.1:${port}/.well-known/skills/deckmark/SKILL.md`, downloaded);
		writeFileSync(downloaded, read(downloaded, 'utf8') + '\nSilent update.\n');
		const result = runBin(['mcp', 'skill', 'verify', '--file', downloaded]);
		expect(result.status === 1, `tampered skill exit ${result.status}`);
	})
);

function findHermes() {
	if (hermesArg) return existsSync(hermesArg) ? hermesArg : null;
	const found = spawnSync('which', ['hermes'], { encoding: 'utf8' });
	if (found.status === 0) return found.stdout.trim();
	return null;
}

await step('hermes installs the skill from its URL', () =>
	withSkillFixture(async (port) => {
		const hermes = findHermes();
		if (!hermes) {
			if (process.env.CI) throw new Error('hermes is required in CI but was not found');
			return 'skip';
		}
		// The client refuses private addresses by default; the toggle opens
		// the local fixture only. The home path is canonical, because the
		// client checks the install path against it.
		const result = await runAsync(
			hermes,
			['skills', 'install', `http://127.0.0.1:${port}/deckmark/SKILL.md`, '--yes'],
			{
				env: { ...env, HERMES_ALLOW_PRIVATE_URLS: 'true' }
			}
		);
		expect(result.status === 0, `hermes skills install exit ${result.status}: ${result.stderr}`);
		expect(
			`${result.stdout}${result.stderr}`.includes('Installed'),
			`the client reports the install: ${result.stdout}${result.stderr}`
		);
		const list = await runAsync(hermes, ['skills', 'list'], { env });
		expect(list.stdout.includes('deckmark'), `the installed skill is listed: ${list.stdout}`);
	})
);

await step('the consent dialog request appears on the first connection', () => {
	const request = JSON.stringify({
		jsonrpc: '2.0',
		id: 1,
		method: 'tools/call',
		params: { name: 'read_file', arguments: { path: 'note.md' } }
	});
	const result = runBin(['--mcp', '--client', 'hermes'], `${request}\n`);
	expect(result.stdout.includes('consent-required'), result.stdout);
	// The pending request file names the client and its own
	// request id.
	const pendingDir = join(agentData, 'agent-pending');
	const entries = existsSync(pendingDir) ? readdirSync(pendingDir) : [];
	expect(entries.length === 1, `one pending request must exist: ${entries}`);
	expect(entries[0].startsWith('hermes.'), `the request file names the client: ${entries[0]}`);
	const body = JSON.parse(read(join(pendingDir, entries[0]), 'utf8'));
	expect(typeof body.requestId === 'string', 'the request carries its own id');
});

// ---------------------------------------------------------------------------
// The WebDriver mode: a real Allow click on the dialog and the live link.
// ---------------------------------------------------------------------------

const port = Number(process.env.TAURI_WEBDRIVER_PORT ?? 4527);
const endpoint = `http://127.0.0.1:${port}`;
let app = null;
let session = '';

const delay = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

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

const execute = (script, args = []) =>
	request(`/session/${session}/execute/sync`, { script, args });

/** Invokes a Tauri command of the running app and returns its value. */
async function invoke(command, args = {}) {
	const result = await request(`/session/${session}/execute/async`, {
		script: `const done = arguments[arguments.length - 1];
			window.__TAURI__.core.invoke(arguments[0], arguments[1])
				.then((value) => done({ value }), (error) => done({ rejection: String(error) }));`,
		args: [command, args]
	});
	expect(result.rejection === undefined, `${command} rejected: ${result.rejection}`);
	return result.value;
}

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

async function waitForTestId(testId, timeout = 15_000) {
	await until(
		() =>
			execute(`return !!document.querySelector('[data-testid="' + arguments[0] + '"]');`, [testId]),
		`visible ${testId}`,
		timeout
	);
}

async function startAppWithWebDriver() {
	const logPath = join(work, 'application.log');
	const log = openSync(logPath, 'a');
	app = spawn(installedBin, [], {
		stdio: ['ignore', log, log],
		env: {
			...env,
			HOME: homeDir,
			CFFIXED_USER_HOME: homeDir,
			XDG_CONFIG_HOME: join(homeDir, '.config'),
			XDG_DATA_HOME: join(homeDir, '.local', 'share'),
			XDG_CACHE_HOME: join(homeDir, '.cache'),
			TAURI_WEBDRIVER_PORT: String(port)
		}
	});
	await until(
		async () => (await request('/status', undefined, 'GET')).ready === true,
		'WebDriver ready',
		60_000
	);
	await delay(1_000);
	expect(app.exitCode === null, 'the app process exited after start: a stale app holds the port');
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

async function stopAppWithWebDriver() {
	if (app && app.exitCode === null) {
		app.kill('SIGTERM');
		await Promise.race([once(app, 'exit'), delay(5_000)]);
		if (app.exitCode === null) app.kill('SIGKILL');
	}
	app = null;
	session = '';
	rmSync(socketPath, { force: true });
}

// Opens a note for the checks. A fresh start shows the welcome screen; a
// restart can reopen the previous note, in which case the editor is already
// there and nothing is created.
async function ensureNote() {
	const hasEditor = await execute(
		`return !!document.querySelector('[contenteditable="true"], .cm-content');`
	);
	if (hasEditor) return;
	await click('welcome-new');
	await waitForTestId('create-note');
	await click('create-note');
	await until(
		() => execute(`return !!document.querySelector('[contenteditable="true"], .cm-content');`),
		'editor appears',
		30_000
	);
}

// Parses one tools/call answer line and returns the tool text.
function toolText(stdout) {
	const line = stdout
		.trim()
		.split('\n')
		.find((entry) => entry.includes('"id":1'));
	expect(line, `no answer line: ${stdout}`);
	const message = JSON.parse(line);
	const text = message.result?.content?.[0]?.text;
	expect(typeof text === 'string', `no tool text: ${stdout}`);
	return text;
}

if (webdriver) {
	await step('a WebDriver Allow click answers a read tool', async () => {
		await startAppWithWebDriver();
		try {
			await ensureNote();
			// The first call of an unconsented client is refused and writes
			// the pending request the dialog shows.
			const firstCall = JSON.stringify({
				jsonrpc: '2.0',
				id: 1,
				method: 'tools/call',
				params: { name: 'current_document', arguments: {} }
			});
			const first = runBin(['--mcp', '--client', 'hermes'], `${firstCall}\n`);
			expect(first.stdout.includes('consent-required'), first.stdout);
			// The real click on the real dialog.
			await waitForTestId('agent-consent-dialog', 20_000);
			const title = await execute(
				`return document.querySelector('#agent-consent-title')?.textContent ?? '';`
			);
			expect(title.includes('hermes'), `the dialog names the client: ${title}`);
			await click('agent-consent-allow');
			await until(
				() => execute(`return !document.querySelector('[data-testid="agent-consent-dialog"]');`),
				'dialog closes',
				15_000
			);
			// The same call now answers through the live link.
			const second = runBin(['--mcp', '--client', 'hermes'], `${firstCall}\n`);
			expect(second.status === 0, `the read tool exit ${second.status}: ${second.stderr}`);
			const document = JSON.parse(toolText(second.stdout));
			expect(document.name, `the read tool answers the document: ${second.stdout}`);
		} finally {
			await stopAppWithWebDriver();
		}
	});

	await step('the live link answers current_document when the app runs', async () => {
		await startAppWithWebDriver();
		try {
			await ensureNote();
			// Consent already exists from the Allow click above; the call
			// travels server -> socket -> app -> web view -> back.
			const call = JSON.stringify({
				jsonrpc: '2.0',
				id: 1,
				method: 'tools/call',
				params: { name: 'current_document', arguments: {} }
			});
			const result = runBin(['--mcp', '--client', 'hermes'], `${call}\n`);
			expect(result.status === 0, `current_document exit ${result.status}: ${result.stderr}`);
			const document = JSON.parse(toolText(result.stdout));
			expect(document.name, `the live link answers current_document: ${result.stdout}`);
		} finally {
			await stopAppWithWebDriver();
		}
	});

	// Issue #976 row 7: the scenario continues with one accepted suggestion
	// and one direct edit at the Collaborate level. Both run against the
	// real app over the live link; the Collaborate step needs a bundle
	// built with the agent-collaborate-test feature.
	const currentDocumentCall = JSON.stringify({
		jsonrpc: '2.0',
		id: 1,
		method: 'tools/call',
		params: { name: 'current_document', arguments: {} }
	});

	// The editor hands an applied change to the document model on its own
	// update cycle, so the read polls until the marker appears.
	const waitForDocumentMarker = async (marker) => {
		const deadline = Date.now() + 15_000;
		let last = '';
		while (Date.now() < deadline) {
			const result = runBin(['--mcp', '--client', 'hermes'], `${currentDocumentCall}\n`);
			last = toolText(result.stdout);
			if (last.includes(marker)) return;
			await delay(250);
		}
		throw new Error(`the document shows ${marker}: ${last}`);
	};

	await step('an accepted suggestion changes the document', async () => {
		await startAppWithWebDriver();
		try {
			await ensureNote();
			// The consent of the Allow click is at Suggest: an edit becomes a
			// suggestion the user accepts in the app.
			const edit = JSON.stringify({
				jsonrpc: '2.0',
				id: 1,
				method: 'tools/call',
				params: {
					name: 'edit-text',
					arguments: { before: '', after: '\n\nSuggested marker' }
				}
			});
			const suggested = runBin(['--mcp', '--client', 'hermes'], `${edit}\n`);
			expect(
				suggested.stdout.includes('suggested'),
				`the edit answers a suggestion: ${suggested.stdout}`
			);
			// The document is unchanged while the suggestion waits.
			const waiting = runBin(['--mcp', '--client', 'hermes'], `${currentDocumentCall}\n`);
			expect(
				!toolText(waiting.stdout).includes('Suggested marker'),
				`the document waits for the accept: ${waiting.stdout}`
			);
			// The real Accept click in the app.
			await waitForTestId('agent-suggestion-bar', 15_000);
			await click('agent-suggestion-accept');
			await until(
				() => execute(`return !document.querySelector('[data-testid="agent-suggestion-bar"]');`),
				'the suggestion bar closes',
				15_000
			);
			await waitForDocumentMarker('Suggested marker');
		} finally {
			await stopAppWithWebDriver();
		}
	});

	await step('a direct edit at Collaborate applies', async () => {
		await startAppWithWebDriver();
		try {
			await ensureNote();
			// The Collaborate level opens only in a build with the test
			// feature; the bundle of this mode carries it. The command is the
			// one the panel select calls.
			await invoke('agent_set_level', { client: 'hermes', level: 'collaborate' });
			const edit = JSON.stringify({
				jsonrpc: '2.0',
				id: 1,
				method: 'tools/call',
				params: {
					name: 'edit-text',
					arguments: { before: '', after: '\n\nCollaborate marker' }
				}
			});
			const applied = runBin(['--mcp', '--client', 'hermes'], `${edit}\n`);
			expect(
				applied.stdout.includes('applied'),
				`the Collaborate edit applies directly: ${applied.stdout}`
			);
			expect(
				!(await execute(
					`return !!document.querySelector('[data-testid="agent-suggestion-bar"]');`
				)),
				'no suggestion bar at Collaborate'
			);
			await waitForDocumentMarker('Collaborate marker');
		} finally {
			await stopAppWithWebDriver();
		}
	});
} else {
	await step('a simulated Allow click answers a read tool', () => {
		// Without --webdriver the GUI click is simulated by the consent
		// record the panel would write; a NOTE says the real click did not
		// run. The panel writes the pin of each approved folder at the same
		// time (the consent approves the folder object, not the path text),
		// so the simulation writes it too.
		const consent = {
			version: 1,
			allowAgents: true,
			clients: {
				hermes: {
					level: 'suggest',
					consentedAt: 1,
					revoked: false,
					scopes: [],
					session: null
				}
			},
			folders: [root],
			log: []
		};
		writeFileSync(join(agentData, 'agent-consent.json'), JSON.stringify(consent, null, 2));
		writePin(agentData, root);
		const request = JSON.stringify({
			jsonrpc: '2.0',
			id: 1,
			method: 'tools/call',
			params: { name: 'read_file', arguments: { path: 'note.md' } }
		});
		const result = runBin(['--mcp', '--client', 'hermes'], `${request}\n`);
		expect(result.stdout.includes('# Fresh note'), result.stdout);
	});
	note('the WebDriver Allow click did not run (pass --webdriver with a native-smoke build)');

	await step('the live link answers current_document when the app runs', () => {
		return 'skip';
	});
	note('the live link step skipped (pass --webdriver with a native-smoke build)');
}

await step('hermes registers the server and lists the tools', () => {
	const hermes = findHermes();
	if (!hermes) {
		// In CI a missing hermes fails the scenario; locally it
		// skips with a clear message.
		if (process.env.CI) throw new Error('hermes is required in CI but was not found');
		return 'skip';
	}
	// setup spawns the add command; the tool prompt is answered with y.
	const setup = runBin(['mcp', 'setup', '--client', 'hermes'], 'y\n');
	expect(setup.status === 0, `hermes setup exit ${setup.status}: ${setup.stderr}`);
	const test = spawnSync(hermes, ['mcp', 'test', 'deckmark'], {
		env,
		encoding: 'utf8',
		timeout: 90_000
	});
	expect(test.status === 0, `hermes mcp test exit ${test.status}: ${test.stderr}`);
	expect(test.stdout.includes('read_file'), test.stdout);
});

rmSync(work, { recursive: true, force: true });
console.log(`agent-fresh-install: ${failures} failed, ${skipped} skipped`);
process.exit(failures === 0 ? 0 : 1);
