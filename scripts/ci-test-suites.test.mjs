import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

// The failure risks are in docs/TESTING.md, "Contract test scope".
const ROOT = resolve(import.meta.dirname, '..');
const SCRIPT = join(ROOT, 'scripts', 'ci-test-suites.mjs');
const { load } = await import('js-yaml');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const workflow = (name) => load(read(`.github/workflows/${name}`));
const { PRODUCT_TESTS, META_TESTS, OWN_WORKFLOW_TESTS } = await import('./ci-test-suites.mjs');

function invoke(args, paths = []) {
	return spawnSync(process.execPath, [SCRIPT, ...args], {
		cwd: ROOT,
		input: paths.map((path) => `${path}\0`).join(''),
		encoding: 'utf8'
	});
}

function scope(paths, eventName = 'pull_request') {
	const result = invoke(['scope', '--event-name', eventName], paths);
	assert.equal(result.status, 0, result.stderr);
	return Object.fromEntries(
		result.stdout
			.trim()
			.split('\n')
			.map((line) => line.split('='))
	);
}

test('every Node test file is in exactly one suite or in its own workflow', () => {
	const files = ['scripts', '.github/scripts']
		.flatMap((directory) =>
			readdirSync(join(ROOT, directory)).map((name) => `${directory}/${name}`)
		)
		.filter((path) => path.endsWith('.test.mjs'))
		.sort();
	const listed = [...PRODUCT_TESTS, ...META_TESTS, ...Object.keys(OWN_WORKFLOW_TESTS)].sort();
	assert.deepEqual(listed, files);
	for (const [path, name] of Object.entries(OWN_WORKFLOW_TESTS)) {
		assert.match(read(`.github/workflows/${name}`), new RegExp(path.split('/').at(-1)), path);
	}
});

test('a change to a release, build, CI or package file runs the contract tests', () => {
	for (const path of [
		'scripts/desktop-release-policy.mjs',
		'scripts/ci-release-coordinator.mjs',
		'scripts/build-edition.mjs',
		'scripts/benchmark-budgets.json',
		'.github/workflows/desktop.yml',
		'.github/homebrew/deckmark.rb.template',
		'package.json',
		'package-lock.json',
		'.node-version',
		'src-tauri/tauri.conf.json',
		'src-tauri/Cargo.lock',
		'e2e/flaky-quarantine.json',
		'playwright.config.ts',
		'commitlint.config.mjs',
		'lefthook.yml',
		'README.md',
		'docs/EDITIONS.md',
		'docs/USER_GUIDE.md',
		'unknown-root/file.txt',
		'src/../scripts/ci-tier.mjs',
		'docs\\guide.md'
	]) {
		assert.equal(scope(['src/lib/editor-state.ts', path]).meta, 'run', path);
	}
	assert.equal(scope([]).meta, 'run', 'an empty change set');
});

test('only a pull request without a contract input skips the contract tests', () => {
	const paths = [
		'src/lib/editor-state.ts',
		'static/og.png',
		'e2e/editor-state.spec.ts',
		'docs/DEVELOPMENT.md',
		'CONTRIBUTING.md'
	];
	assert.equal(scope(paths).meta, 'skip');
	for (const event of ['push', 'schedule', 'workflow_dispatch', 'release', 'merge_group']) {
		assert.equal(scope(paths, event).meta, 'run', event);
	}
	for (const args of [['scope'], ['scope', '--event-name', ''], ['scope', '--event-name', 'A B']]) {
		const result = invoke(args, paths);
		assert.equal(result.status, 2, args.join(' '));
		assert.equal(result.stdout, '');
	}
});

test('no contract test reads a repository file that selects the skip', () => {
	for (const path of META_TESTS) {
		const source = read(path);
		const inputs = [
			...[...source.matchAll(/\bread\('([^']+)'\)/g)].map((match) => match[1]),
			...[...source.matchAll(/new URL\('\.\.\/([^'$]+)'/g)].map((match) => match[1])
		];
		for (const input of inputs) assert.equal(scope([input]).meta, 'run', `${path}: ${input}`);
	}
});

test('the runner starts the files of one suite and fails with them', () => {
	const directory = mkdtempSync(join(tmpdir(), 'deckmark-suites-'));
	try {
		for (const [suite, files] of [
			['product', PRODUCT_TESTS],
			['meta', META_TESTS],
			['all', [...PRODUCT_TESTS, ...META_TESTS]]
		]) {
			const listed = invoke(['list', suite]);
			assert.equal(listed.status, 0, listed.stderr);
			assert.deepEqual(listed.stdout.trim().split('\n'), files, suite);
		}
		const failing = join(directory, 'failing.test.mjs');
		writeFileSync(failing, "import test from 'node:test'; test('x', () => { throw 1; });\n");
		const { runFiles } = spawnRunner();
		assert.notEqual(runFiles([failing]), 0, 'a failed file fails the command');
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
	for (const args of [[], ['run'], ['run', 'other'], ['other']]) {
		assert.equal(invoke(args).status, 2, args.join(' '));
	}
});

function spawnRunner() {
	return {
		runFiles: (files) =>
			spawnSync(
				process.execPath,
				[
					'--input-type=module',
					'-e',
					`import(${JSON.stringify(new URL('./ci-test-suites.mjs', import.meta.url).href)}).then((m) => { process.exitCode = m.runFiles(${JSON.stringify(files)}); })`
				],
				{ env: { ...process.env, NODE_TEST_CONTEXT: undefined }, encoding: 'utf8' }
			).status
	};
}

test('the Web workflow runs the contract tests unless the policy job proved the skip', () => {
	const { jobs } = workflow('deploy.yml');
	const tier = jobs['ci-tier'];
	assert.equal(tier.outputs.meta_tests, '${{ steps.meta.outputs.meta }}');
	const select = tier.steps.find((step) => step.id === 'meta');
	assert.match(select.run, /git diff --no-renames --name-only -z "\$BASE_SHA\.\.\.\$HEAD_SHA"/);
	assert.match(select.run, /scripts\/ci-test-suites\.mjs scope/);
	assert.equal(select['continue-on-error'], undefined);

	const product = jobs.unit.steps.find((step) => step.run === 'npm run test:gate');
	assert.ok(product, 'the product tests always run');
	assert.equal(product.if, undefined);
	const meta = jobs.unit.steps.find((step) => step.run === 'npm run test:ci:meta');
	// A missing output differs from skip, so the tests run.
	assert.equal(meta.if, "needs.ci-tier.outputs.meta_tests != 'skip'");
	assert.deepEqual(jobs.unit.needs, ['ci-tier']);
});

test('the scheduled workflow runs every contract test each night and by hand', () => {
	const nightly = workflow('ci-meta-nightly.yml');
	assert.equal(nightly.on.schedule.length, 1);
	assert.match(nightly.on.schedule[0].cron, /^\d+ \d+ \* \* \*$/);
	assert.ok('workflow_dispatch' in nightly.on);
	const steps = nightly.jobs['meta-tests'].steps;
	assert.ok(steps.some((step) => step.run === 'npm run test:ci'));
	assert.ok(steps.every((step) => step['continue-on-error'] === undefined));
});

test('the Desktop release gate still starts with the coordinator tests on every event', () => {
	const step = workflow('desktop.yml').jobs.changes.steps.find(
		(value) => value.name === 'Check the release coordinator policy'
	);
	assert.equal(step.if, undefined);
	for (const name of [
		'desktop-release-orchestration',
		'ci-release-coordinator',
		'native-smoke-process'
	]) {
		assert.match(step.run, new RegExp(`scripts/${name}\\.test\\.mjs`));
	}
});
