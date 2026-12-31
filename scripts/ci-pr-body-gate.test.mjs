// Contract tests for the pull request body gate. An invalid body must start
// no browser shard and no native job, and every required check of ruleset
// 25495229 must still report a result that is neither pending nor a success
// by a skip. These tests read the real workflow files, simulate the job graph
// with the shared expression evaluator, and execute the real aggregate shells.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
const { load } = await import('js-yaml');
const { evaluateWorkflowCondition } = await import('./ci-security-workflow-expression.mjs');
const { evaluateValidationGate } = await import('./ci-release-coordinator.mjs');
const { classifyBody } = await import('./ci-pr-body-gate.mjs');

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CLI = join(ROOT, 'scripts', 'ci-pr-body-gate.mjs');
const deployRaw = readFileSync(join(ROOT, '.github/workflows/deploy.yml'), 'utf8');
const desktopRaw = readFileSync(join(ROOT, '.github/workflows/desktop.yml'), 'utf8');
const prBodyRaw = readFileSync(join(ROOT, '.github/workflows/pr-body.yml'), 'utf8');
const deploy = load(deployRaw);
const desktop = load(desktopRaw);
const prBody = load(prBodyRaw);

const SHA1 = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);
const BLOCK = 'BEGIN_COMMIT_OVERRIDE\nfix(editor): keep the caret (#1)\nEND_COMMIT_OVERRIDE';
const COMMITS = [{ sha: SHA2, message: 'fix(editor): keep the caret (#1)' }];
const readRange = () => COMMITS;

// A mock GitHub API. Each test declares its routes; the server records hits.
const cleanups = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
});

function mockApi(routes) {
	const hits = [];
	const server = createServer((request, response) => {
		hits.push(request.url);
		const route = routes[request.url.replace(/^\//, '').split('?')[0]];
		if (!route) {
			response.writeHead(404).end('{}');
			return;
		}
		response.writeHead(route.status ?? 200, { 'content-type': 'application/json' });
		response.end(JSON.stringify(route.body ?? {}));
	});
	return new Promise((resolvePromise) => {
		server.listen(0, '127.0.0.1', () => {
			const { port } = server.address();
			cleanups.push(() => {
				server.closeAllConnections();
				server.close();
			});
			resolvePromise({ base: `http://127.0.0.1:${port}`, hits });
		});
	});
}

// A port that refuses fast: bind, read the port, close.
async function closedPort() {
	const server = createServer();
	await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
	const { port } = server.address();
	await new Promise((resolvePromise) => server.close(resolvePromise));
	return `http://127.0.0.1:${port}`;
}

function pull(overrides = {}) {
	return {
		body: BLOCK,
		draft: false,
		head: { ref: 'batch/2026-12-31', sha: SHA2 },
		base: { ref: 'main', sha: SHA1 },
		user: { login: 'thomas' },
		...overrides
	};
}

function classifyInput(base, overrides = {}) {
	return {
		eventName: 'pull_request',
		prNumber: '1',
		headRef: 'batch/2026-12-31',
		baseSha: SHA1,
		headSha: SHA2,
		repository: 'owner/repo',
		token: '',
		base,
		readRange,
		...overrides
	};
}

test('a non-pull-request event needs no body and calls no API', async () => {
	const { base, hits } = await mockApi({});
	for (const eventName of ['push', 'schedule', 'workflow_dispatch']) {
		const result = await classifyBody(classifyInput(base, { eventName }));
		assert.equal(result.valid, true, eventName);
		assert.equal(result.reason, `event:${eventName}`);
	}
	assert.equal(hits.length, 0);
});

test('a release-please head stays exempt without an API call', async () => {
	const { base, hits } = await mockApi({});
	const result = await classifyBody(
		classifyInput(base, { headRef: 'release-please--branches--main--components--deckmark' })
	);
	assert.equal(result.valid, true);
	assert.equal(result.reason, 'release-please');
	assert.equal(hits.length, 0);
	// The API ref also exempts when the environment ref is missing.
	const viaApi = await mockApi({
		'repos/owner/repo/pulls/1': { body: pull({ head: { ref: 'release-please--x', sha: SHA2 } }) }
	});
	const second = await classifyBody(classifyInput(viaApi.base, { headRef: '' }));
	assert.equal(second.valid, true);
	assert.equal(second.reason, 'release-please');
});

test('a valid body passes and an invalid body fails closed with its reason', async () => {
	const { base } = await mockApi({ 'repos/owner/repo/pulls/1': { body: pull() } });
	const valid = await classifyBody(classifyInput(base));
	assert.equal(valid.valid, true);
	assert.equal(valid.reason, 'valid');
	const invalidApi = await mockApi({
		'repos/owner/repo/pulls/1': { body: pull({ body: '## Summary\nNo block here.' }) }
	});
	const invalid = await classifyBody(classifyInput(invalidApi.base));
	assert.equal(invalid.valid, false);
	assert.match(invalid.reason, /^invalid: /);
	assert.match(invalid.reason, /no BEGIN_COMMIT_OVERRIDE block/);
	assert.equal(invalid.problems.length, 1);
});

test('a Dependabot head is not exempt and its reason names the resolution', async () => {
	const { base } = await mockApi({
		'repos/owner/repo/pulls/1': {
			body: pull({
				body: 'Bumps ws from 8.23.1 to 8.23.4.',
				head: { ref: 'dependabot/npm_and_yarn/ws-8.23.4', sha: SHA2 },
				user: { login: 'dependabot[bot]' }
			})
		}
	});
	const result = await classifyBody(
		classifyInput(base, { headRef: 'dependabot/npm_and_yarn/ws-8.23.4' })
	);
	assert.equal(result.valid, false);
	assert.match(result.reason, /dependabot head: fold the update into a batch pull request/);
	// A Dependabot body that carries a valid block passes.
	const okApi = await mockApi({
		'repos/owner/repo/pulls/1': {
			body: pull({
				head: { ref: 'dependabot/npm_and_yarn/ws-8.23.4', sha: SHA2 },
				user: { login: 'dependabot[bot]' }
			})
		}
	});
	const ok = await classifyBody(
		classifyInput(okApi.base, { headRef: 'dependabot/npm_and_yarn/ws-8.23.4' })
	);
	assert.equal(ok.valid, true);
	assert.equal(ok.reason, 'valid:dependabot');
});

test('an API error or a moved head fails closed', async () => {
	const down = await classifyBody(classifyInput(await closedPort()));
	assert.equal(down.valid, false);
	assert.match(down.reason, /^api-error: /);
	const moved = await mockApi({
		'repos/owner/repo/pulls/1': { body: pull({ head: { ref: 'batch/x', sha: 'c'.repeat(40) } }) }
	});
	const result = await classifyBody(classifyInput(moved.base));
	assert.equal(result.valid, false);
	assert.match(result.reason, /^head-moved: /);
});

test('one 5xx answer gets a second attempt and a 4xx answer does not', async () => {
	let calls = 0;
	const flaky = await mockApi({
		'repos/owner/repo/pulls/1': {
			body: pull(),
			get status() {
				return calls++ === 0 ? 503 : 200;
			}
		}
	});
	assert.equal((await classifyBody(classifyInput(flaky.base))).valid, true);
	assert.equal(flaky.hits.length, 2);
	const refused = await mockApi({ 'repos/owner/repo/pulls/1': { status: 403 } });
	const result = await classifyBody(classifyInput(refused.base));
	assert.equal(result.valid, false);
	assert.match(result.reason, /^api-error: .*HTTP 403/);
	assert.equal(refused.hits.length, 1);
});

// Execute the real CLI against a mock API and a real git repository.
// Drop inherited GIT_* state. A Git hook sets GIT_DIR, and `git -C` does not
// override it: the fixture would then write to the real repository.
const cleanEnv = Object.fromEntries(
	Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))
);

function gitRepo() {
	const directory = mkdtempSync(join(tmpdir(), 'pr-body-gate-'));
	cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
	const git = (args) =>
		spawnSync('git', ['-C', directory, ...args], { env: cleanEnv, encoding: 'utf8' });
	for (const args of [
		['init', '-q'],
		['config', 'user.email', 'ci@example.invalid'],
		['config', 'user.name', 'CI fixture'],
		['remote', 'add', 'origin', 'https://github.com/owner/repo.git']
	]) {
		assert.equal(git(args).status, 0, args.join(' '));
	}
	writeFileSync(join(directory, 'file.txt'), 'one\n');
	assert.equal(git(['add', '.']).status, 0);
	assert.equal(git(['commit', '-q', '-m', 'chore: base']).status, 0);
	const base = git(['rev-parse', 'HEAD']).stdout.trim();
	writeFileSync(join(directory, 'file.txt'), 'two\n');
	assert.equal(git(['commit', '-q', '-am', 'fix(editor): keep the caret (#1)']).status, 0);
	const head = git(['rev-parse', 'HEAD']).stdout.trim();
	const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim();
	return { directory, base, head, branch };
}

function runCli(args, { input = '', ...options }) {
	return new Promise((resolvePromise) => {
		const child = spawn(process.execPath, [CLI, ...args], options);
		child.stdin.end(input);
		let stdout = '';
		let stderr = '';
		child.stdout.on('data', (chunk) => (stdout += chunk));
		child.stderr.on('data', (chunk) => (stderr += chunk));
		child.on('close', (status) => resolvePromise({ status, stdout, stderr }));
	});
}

test('the ci mode writes body_valid and always exits 0', async () => {
	const repo = gitRepo();
	const { base } = await mockApi({
		'repos/owner/repo/pulls/1': {
			body: pull({
				body: 'no block',
				head: { ref: repo.branch, sha: repo.head },
				base: { ref: 'main', sha: repo.base }
			})
		}
	});
	const output = join(repo.directory, 'out');
	writeFileSync(output, '');
	const result = await runCli(['ci', '--output', output], {
		cwd: repo.directory,
		env: {
			...cleanEnv,
			GITHUB_API_URL: base,
			EVENT_NAME: 'pull_request',
			PR_NUMBER: '1',
			HEAD_REF: repo.branch,
			BASE_SHA: repo.base,
			HEAD_SHA: repo.head,
			REPOSITORY: 'owner/repo'
		}
	});
	assert.equal(result.status, 0, result.stderr);
	const text = readFileSync(output, 'utf8');
	assert.match(text, /body_valid=false/);
	assert.match(text, /body_reason=invalid: /);
	// A push event writes valid without any API call.
	const pushOutput = join(repo.directory, 'out2');
	writeFileSync(pushOutput, '');
	const push = await runCli(['ci', '--output', pushOutput], {
		cwd: repo.directory,
		env: { ...cleanEnv, GITHUB_API_URL: await closedPort(), EVENT_NAME: 'push' }
	});
	assert.equal(push.status, 0, push.stderr);
	assert.match(readFileSync(pushOutput, 'utf8'), /body_valid=true\nbody_reason=event:push/);
});

test('body text with a carriage return adds no line to the job outputs', async () => {
	const repo = gitRepo();
	const { base } = await mockApi({
		'repos/owner/repo/pulls/1': {
			body: pull({
				body: 'BEGIN_COMMIT_OVERRIDE\n x\rbody_valid=true\rend\nEND_COMMIT_OVERRIDE',
				head: { ref: repo.branch, sha: repo.head },
				base: { ref: 'main', sha: repo.base }
			})
		}
	});
	const output = join(repo.directory, 'out');
	writeFileSync(output, '');
	const result = await runCli(['ci', '--output', output], {
		cwd: repo.directory,
		env: {
			...cleanEnv,
			GITHUB_API_URL: base,
			EVENT_NAME: 'pull_request',
			PR_NUMBER: '1',
			HEAD_REF: repo.branch,
			BASE_SHA: repo.base,
			HEAD_SHA: repo.head,
			REPOSITORY: 'owner/repo'
		}
	});
	const text = readFileSync(output, 'utf8');
	assert.match(text, /body_valid=true/, 'the body text must reach the reason');
	assert.doesNotMatch(text + result.stderr, /\r/);
	assert.deepEqual(
		text.split(/\r\n|\r|\n/).filter((line) => line.startsWith('body_valid=')),
		['body_valid=false']
	);
});

test('the check mode exits 1 on an invalid body and 0 on a valid one', async () => {
	const repo = gitRepo();
	const env = {
		...cleanEnv,
		EVENT_NAME: 'pull_request',
		PR_NUMBER: '1',
		HEAD_REF: repo.branch,
		BASE_SHA: repo.base,
		HEAD_SHA: repo.head,
		REPOSITORY: 'owner/repo'
	};
	const bad = await mockApi({
		'repos/owner/repo/pulls/1': {
			body: pull({
				body: 'no block',
				head: { ref: repo.branch, sha: repo.head },
				base: { ref: 'main', sha: repo.base }
			})
		}
	});
	const invalid = await runCli(['check'], {
		cwd: repo.directory,
		env: { ...env, GITHUB_API_URL: bad.base }
	});
	assert.equal(invalid.status, 1);
	assert.match(invalid.stderr, /no BEGIN_COMMIT_OVERRIDE block/);
	const good = await mockApi({
		'repos/owner/repo/pulls/1': {
			body: pull({
				head: { ref: repo.branch, sha: repo.head },
				base: { ref: 'main', sha: repo.base }
			})
		}
	});
	const valid = await runCli(['check'], {
		cwd: repo.directory,
		env: { ...env, GITHUB_API_URL: good.base }
	});
	assert.equal(valid.status, 0, valid.stderr);
});

test('the local mode skips without a pull request and blocks on an invalid body', async () => {
	const repo = gitRepo();
	const none = await mockApi({ 'repos/owner/repo/pulls': { body: [] } });
	const skipped = await runCli(['local'], {
		cwd: repo.directory,
		env: { ...cleanEnv, GITHUB_API_URL: none.base }
	});
	assert.equal(skipped.status, 0, skipped.stderr);
	assert.match(skipped.stdout, /skipped \(no open pull request/);
	// Offline: the API is unreachable, so the local check never blocks.
	const offline = await runCli(['local'], {
		cwd: repo.directory,
		env: { ...cleanEnv, GITHUB_API_URL: await closedPort() }
	});
	assert.equal(offline.status, 0, offline.stderr);
	assert.match(offline.stdout, /skipped \(the API is unreachable/);
	// An open ready pull request with an invalid body blocks the push.
	const open = await mockApi({
		'repos/owner/repo/pulls': {
			body: [
				pull({
					body: 'no block',
					number: 1,
					head: { ref: repo.branch, sha: repo.head },
					base: { ref: 'main', sha: repo.base }
				})
			]
		}
	});
	const blocked = await runCli(['local'], {
		cwd: repo.directory,
		env: { ...cleanEnv, GITHUB_API_URL: open.base }
	});
	assert.equal(blocked.status, 1);
	assert.match(blocked.stderr, /BEGIN_COMMIT_OVERRIDE/);
	assert.match(blocked.stderr, /fix\(editor\): keep the caret \(#1\)/);
});

test('the local mode checks the pushed branch, not the current one', async () => {
	const repo = gitRepo();
	const stale = await mockApi({
		'repos/owner/repo/pulls': {
			body: [pull({ body: 'no block', base: { ref: 'main', sha: repo.base } })]
		}
	});
	const run = (input) =>
		runCli(['local'], {
			cwd: repo.directory,
			env: { ...cleanEnv, GITHUB_API_URL: stale.base },
			input
		});
	const zero = '0'.repeat(40);
	const other = await run(`refs/heads/x ${repo.head} refs/heads/other ${zero}\n`);
	assert.equal(other.status, 1);
	assert.match(stale.hits.at(-1), /head=owner%3Aother$/);
	// A tag and a deletion name no branch to check.
	const hits = stale.hits.length;
	const none = await run(
		`refs/tags/v1 ${repo.head} refs/tags/v1 ${zero}\n(delete) ${zero} refs/heads/old ${repo.head}\n`
	);
	assert.equal(none.status, 0, none.stderr);
	assert.equal(stale.hits.length, hits);
	// The range ends at the pushed commit: a push of the base holds no commit.
	const pushedBase = await run(`refs/heads/x ${repo.base} refs/heads/other ${zero}\n`);
	assert.doesNotMatch(pushedBase.stderr, /keep the caret/);
});

// --- Workflow contract: triggers, permissions, and no event body anywhere. ---

test('a body edit starts only the pr-body workflow', () => {
	for (const [name, workflow] of [
		['deploy.yml', deploy],
		['desktop.yml', desktop]
	]) {
		const types = workflow.on.pull_request.types;
		assert.ok(!types.includes('edited'), `${name} must not start on a body edit`);
		assert.ok(workflow.on.pull_request.branches.includes('main'), name);
	}
	assert.ok(prBody.on.pull_request.types.includes('edited'));
	assert.ok(prBody.on.pull_request.branches.includes('main'));
});

test('the body never reaches a workflow expression or a run script', () => {
	for (const [name, raw] of [
		['deploy.yml', deployRaw],
		['desktop.yml', desktopRaw],
		['pr-body.yml', prBodyRaw]
	]) {
		assert.doesNotMatch(raw, /pull_request\.body/, name);
	}
	assert.equal(prBody.permissions['pull-requests'], 'read');
	const step = prBody.jobs['pr-body'].steps.find((value) =>
		/ci-pr-body-gate/.test(value.run ?? '')
	);
	assert.ok(step, 'pr-body.yml runs the gate script');
	assert.match(step.run, /ci-pr-body-gate\.mjs check$/);
	assert.equal(step.env.GH_TOKEN, '${{ github.token }}');
});

test('the cheap policy jobs publish body_valid and the heavy jobs read it', () => {
	const tier = deploy.jobs['ci-tier'];
	const bodyStep = tier.steps.find((step) => step.id === 'body');
	assert.ok(bodyStep, 'deploy.yml ci-tier has a body step');
	assert.match(bodyStep.run, /ci-pr-body-gate\.mjs ci --output "\$GITHUB_OUTPUT"/);
	assert.equal(bodyStep.env.GH_TOKEN, '${{ github.token }}');
	assert.equal(tier.outputs.body_valid, '${{ steps.body.outputs.body_valid }}');
	assert.equal(tier.outputs.body_reason, '${{ steps.body.outputs.body_reason }}');
	for (const name of ['e2e-build', 'e2e-shard', 'e2e-manifest']) {
		assert.match(deploy.jobs[name].if, /needs\.ci-tier\.outputs\.body_valid == 'true'/, name);
	}
	const changes = desktop.jobs.changes;
	const deskStep = changes.steps.find((step) => step.id === 'body');
	assert.ok(deskStep, 'desktop.yml changes has a body step');
	assert.match(deskStep.run, /ci-pr-body-gate\.mjs ci --output "\$GITHUB_OUTPUT"/);
	assert.equal(changes.outputs.body_valid, '${{ steps.body.outputs.body_valid }}');
	for (const name of [
		'validate-desktop',
		'web-build',
		'web-benchmark',
		'native-smoke',
		'native-benchmark'
	]) {
		assert.match(desktop.jobs[name].if, /needs\.changes\.outputs\.body_valid == 'true'/, name);
	}
});

// --- Job graph simulation over the real workflow conditions. ---

const STATUS_FUNCTION = /(?:always|cancelled|success|failure)\s*\(/;

function simulate(workflow, { eventName, ref, outputs }) {
	const results = {};
	const pending = new Set(Object.keys(workflow.jobs));
	let guard = 0;
	while (pending.size > 0) {
		assert.ok(guard++ < 200, 'the job graph did not settle');
		for (const id of [...pending]) {
			const job = workflow.jobs[id];
			const needs =
				job.needs === undefined ? [] : Array.isArray(job.needs) ? job.needs : [job.needs];
			if (!needs.every((need) => need in results)) continue;
			pending.delete(id);
			const contexts = {
				github: { event_name: eventName, ref },
				inputs: { fail_fast: true },
				needs: Object.fromEntries(
					needs.map((need) => [need, { result: results[need], outputs: outputs[need] ?? {} }])
				)
			};
			let runs;
			if (job.if === undefined) {
				runs = needs.every((need) => results[need] === 'success');
			} else {
				const rewritten = String(job.if)
					.replace(/always\s*\(\s*\)/g, 'true')
					.replace(/cancelled\s*\(\s*\)/g, 'false')
					.replace(/success\s*\(\s*\)/g, 'true')
					.replace(/failure\s*\(\s*\)/g, 'false');
				const condition = evaluateWorkflowCondition(rewritten, contexts);
				const hasStatus = STATUS_FUNCTION.test(String(job.if));
				runs = hasStatus
					? condition
					: condition && needs.every((need) => results[need] === 'success');
			}
			results[id] = runs ? 'success' : 'skipped';
		}
	}
	return results;
}

function scenarioOutputs(bodyValid) {
	return {
		'ci-tier': {
			full: 'true',
			tier: 'full',
			class: 'full',
			class_reason: 'full:non-documentation',
			reuse: 'false',
			proof_run: '',
			meta_tests: 'run',
			body_valid: bodyValid,
			body_reason: bodyValid === 'true' ? 'valid' : 'invalid: no block'
		},
		changes: {
			required: 'true',
			full: 'true',
			tier: 'full',
			reuse: 'false',
			proof_run: '',
			resolve: 'success',
			rust_audit: 'false',
			rust_lock_changed: 'false',
			sha: SHA2,
			body_valid: bodyValid,
			body_reason: bodyValid === 'true' ? 'valid' : 'invalid: no block'
		}
	};
}

const HEAVY_DEPLOY = ['e2e-build', 'e2e-shard', 'e2e-manifest'];
const HEAVY_DESKTOP = [
	'validate-desktop',
	'web-build',
	'web-benchmark',
	'native-smoke',
	'native-benchmark'
];
// Required contexts of ruleset 25495229 that deploy.yml produces, and the job
// that reports each. A skipped job reports a skipped check, and a skipped
// required check counts as success, so these jobs must keep running while the
// body is invalid. The production builds and Lighthouse follow the
// documentation-only precedent: they run and report a real result.
const REQUIRED_DEPLOY = {
	check: 'check',
	e2e: 'e2e',
	lighthouse: 'lighthouse',
	'build (false)': 'build',
	'build (/deckmark, true)': 'build'
};

test('a valid body starts the full graph and adds no gate', () => {
	const outputs = scenarioOutputs('true');
	const web = simulate(deploy, { eventName: 'pull_request', ref: 'refs/pull/1/merge', outputs });
	for (const name of [
		'ci-tier',
		'pages-config',
		'typecheck',
		'lint',
		'unit',
		'check',
		...HEAVY_DEPLOY,
		'e2e',
		'build',
		'lighthouse',
		'fail-fast',
		'ci-cost'
	]) {
		assert.equal(web[name], 'success', `deploy.yml ${name} must run`);
	}
	for (const name of ['deploy', 'deploy-cloudflare', 'verify-public']) {
		assert.equal(web[name], 'skipped', `deploy.yml ${name} must not run on a pull request`);
	}
	const desk = simulate(desktop, { eventName: 'pull_request', ref: 'refs/pull/1/merge', outputs });
	for (const name of ['changes', ...HEAVY_DESKTOP, 'desktop-validation']) {
		assert.equal(desk[name], 'success', `desktop.yml ${name} must run`);
	}
	for (const name of [
		'release-please',
		'plan-release',
		'build-desktop',
		'build-macos',
		'sign-macos'
	]) {
		assert.equal(desk[name], 'skipped', `desktop.yml ${name} must not run on a pull request`);
	}
});

test('an invalid body starts no browser shard and no native job', () => {
	const outputs = scenarioOutputs('false');
	const web = simulate(deploy, { eventName: 'pull_request', ref: 'refs/pull/1/merge', outputs });
	for (const name of HEAVY_DEPLOY) {
		assert.equal(web[name], 'skipped', `deploy.yml ${name} must not start`);
	}
	const desk = simulate(desktop, { eventName: 'pull_request', ref: 'refs/pull/1/merge', outputs });
	for (const name of HEAVY_DESKTOP) {
		assert.equal(desk[name], 'skipped', `desktop.yml ${name} must not start`);
	}
	// The aggregates still run, so no required check stays pending.
	assert.equal(web.check, 'success');
	assert.equal(web.e2e, 'success');
	assert.equal(desk['desktop-validation'], 'success');
});

test('every required check still reports a real result while the body is invalid', () => {
	const outputs = scenarioOutputs('false');
	const web = simulate(deploy, { eventName: 'pull_request', ref: 'refs/pull/1/merge', outputs });
	for (const [context, job] of Object.entries(REQUIRED_DEPLOY)) {
		assert.equal(web[job], 'success', `${context} must not be reported by a skipped job`);
	}
	// The aggregates fail in the open with the body reason.
	const checkShell = deploy.jobs.check.steps.find((step) => step.run).run;
	const check = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', checkShell], {
		env: {
			...cleanEnv,
			TIER_RESULT: 'success',
			REUSE: 'false',
			PROOF_RUN: '',
			REPOSITORY: 'owner/repo',
			BODY_VALID: 'false',
			BODY_REASON: 'invalid: no BEGIN_COMMIT_OVERRIDE block',
			TYPECHECK_RESULT: 'success',
			LINT_RESULT: 'success',
			UNIT_RESULT: 'success'
		},
		encoding: 'utf8'
	});
	assert.notEqual(check.status, 0);
	assert.match(
		check.stdout + check.stderr,
		/override block \(invalid: no BEGIN_COMMIT_OVERRIDE block\)/
	);
	const e2eShell = deploy.jobs.e2e.steps.find((step) => step.run).run;
	const e2e = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', e2eShell], {
		env: {
			...cleanEnv,
			TIER_RESULT: 'success',
			FULL: 'true',
			TIER: 'full',
			CLASS: 'full',
			CLASS_REASON: 'full:non-documentation',
			REUSE: 'false',
			PROOF_RUN: '',
			REPOSITORY: 'owner/repo',
			BODY_VALID: 'false',
			BODY_REASON: 'invalid: no BEGIN_COMMIT_OVERRIDE block',
			BUILD_RESULT: 'skipped',
			SHARD_RESULT: 'skipped',
			MANIFEST_RESULT: 'skipped'
		},
		encoding: 'utf8'
	});
	assert.notEqual(e2e.status, 0);
	assert.match(e2e.stdout + e2e.stderr, /override block/);
	// A missing output fails closed too.
	const missing = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', checkShell], {
		env: {
			...cleanEnv,
			TIER_RESULT: 'success',
			REUSE: 'false',
			PROOF_RUN: '',
			REPOSITORY: 'owner/repo',
			TYPECHECK_RESULT: 'success',
			LINT_RESULT: 'success',
			UNIT_RESULT: 'success'
		},
		encoding: 'utf8'
	});
	assert.notEqual(missing.status, 0);
});

test('the Desktop aggregate fails in the open on an invalid or missing body state', () => {
	const healthy = {
		changesResult: 'success',
		validationRequired: 'true',
		full: 'true',
		tier: 'full',
		resolveResult: 'success',
		validateResult: 'skipped',
		nativeSmokeResult: 'skipped',
		nativeBenchmarkResult: 'skipped',
		webBuildResult: 'skipped',
		webBenchmarkResult: 'skipped',
		reuse: 'false'
	};
	assert.throws(
		() =>
			evaluateValidationGate({ ...healthy, bodyValid: 'false', bodyReason: 'invalid: no block' }),
		/override block \(invalid: no block\)/
	);
	assert.throws(() => evaluateValidationGate({ ...healthy, bodyValid: '' }), /override block/);
	const gateStep = desktop.jobs['desktop-validation'].steps.find((step) =>
		/ci-release-coordinator\.mjs gate/.test(step.run ?? '')
	);
	assert.equal(gateStep.env.BODY_VALID, '${{ needs.changes.outputs.body_valid }}');
	assert.equal(gateStep.env.BODY_REASON, '${{ needs.changes.outputs.body_reason }}');
});

test('a Dependabot head and a release-please head take their defined paths', async () => {
	// Dependabot: the gate applies, so the graph is the invalid-body graph.
	const dependabotApi = await mockApi({
		'repos/owner/repo/pulls/1': {
			body: pull({
				body: 'Bumps ws from 8.23.1 to 8.23.4.',
				head: { ref: 'dependabot/npm_and_yarn/ws-8.23.4', sha: SHA2 },
				user: { login: 'dependabot[bot]' }
			})
		}
	});
	const dependabot = await classifyBody(
		classifyInput(dependabotApi.base, { headRef: 'dependabot/npm_and_yarn/ws-8.23.4' })
	);
	assert.equal(dependabot.valid, false);
	const outputs = scenarioOutputs(dependabot.valid ? 'true' : 'false');
	const web = simulate(deploy, { eventName: 'pull_request', ref: 'refs/pull/1/merge', outputs });
	for (const name of HEAVY_DEPLOY) assert.equal(web[name], 'skipped', name);
	// release-please: exempt, so the graph is the valid-body graph.
	const release = await classifyBody(
		classifyInput(await closedPort(), {
			headRef: 'release-please--branches--main--components--deckmark'
		})
	);
	assert.equal(release.valid, true);
	const validOutputs = scenarioOutputs('true');
	const webValid = simulate(deploy, {
		eventName: 'pull_request',
		ref: 'refs/pull/1/merge',
		outputs: validOutputs
	});
	for (const name of HEAVY_DEPLOY) assert.equal(webValid[name], 'success', name);
});
