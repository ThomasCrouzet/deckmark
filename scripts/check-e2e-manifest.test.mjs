// Fail-closed fixtures for the E2E manifest gate. A list report is not
// execution proof, a missing or duplicated test must fail, and an intentional
// skip must carry an explicit reason.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, test } from 'node:test';
import { e2eTestKey } from './e2e-test-key.mjs';

const script = resolve(import.meta.dirname, 'check-e2e-manifest.mjs');
const roots = [];

const passed = (retry = 0) => ({ status: 'passed', retry });
const skipped = () => ({ status: 'skipped', retry: 0 });
const interrupted = () => ({ status: 'interrupted', retry: 0 });

function entry(projectName, overrides = {}) {
	return {
		projectName,
		expectedStatus: 'passed',
		annotations: [],
		results: [passed()],
		status: 'expected',
		...overrides
	};
}

function spec(title, line, tests, id = `${title}:${line}`) {
	return { id, title, line, tests };
}

function config(shard = null) {
	return {
		version: '1.64.1',
		rootDir: '/repo',
		grep: null,
		grepInvert: 'Snapshots visuels',
		shard,
		workers: 1,
		projects: [{ name: 'chromium' }, { name: 'firefox' }, { name: 'webkit' }],
		metadata: {
			source: 'abc123',
			sourceTree: 'def456',
			workingDiffSha256: '0'.repeat(64),
			untracked: [],
			environment: { platform: 'linux', arch: 'x64' },
			nodeVersion: 'v22',
			prebuilt: true,
			repeatCommand: 'npx playwright test'
		}
	};
}

function report(...specs) {
	return { config: config(), suites: [{ file: 'example.spec.ts', line: 1, specs }] };
}

function listReport(...specs) {
	return report(
		...specs.map((item) => ({
			...item,
			tests: item.tests.map((testEntry) => ({ ...testEntry, results: [] }))
		}))
	);
}

function withShard(reportValue, current, total) {
	return { ...reportValue, config: { ...reportValue.config, shard: { current, total } } };
}

function withSource(reportValue, source) {
	return {
		...reportValue,
		config: {
			...reportValue.config,
			metadata: { ...reportValue.config.metadata, source }
		}
	};
}

function withPartition(reportValue, partition) {
	return {
		...reportValue,
		config: {
			...reportValue.config,
			metadata: { ...reportValue.config.metadata, partition }
		}
	};
}

function keysOf(reportValue) {
	const keys = [];
	function walk(suites, path) {
		for (const suite of suites ?? []) {
			const suitePath = [...path, suite.title ?? ''];
			for (const spec of suite.specs ?? []) {
				for (const test of spec.tests ?? []) {
					keys.push(e2eTestKey(spec, test, suitePath));
				}
			}
			walk(suite.suites, suitePath);
		}
	}
	walk(reportValue.suites, []);
	return keys.sort();
}

function sha256(value) {
	return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function planFor(expected, shardGroups, shardCount = shardGroups.length) {
	const fullListSha256 = sha256(keysOf(expected));
	const shards = shardGroups.map((specs, index) => ({
		shard: index + 1,
		seconds: 10,
		groups: specs.flatMap((item) => item.tests.map((test) => `${test.projectName}::${item.file}`)),
		tests: specs.flatMap((item) => item.tests.map((test) => e2eTestKey(item, test, [''])))
	}));
	const plan = {
		version: 1,
		shardCount,
		fullListSha256,
		weightsSha256: 'e'.repeat(64),
		unknownGroups: [],
		shards
	};
	plan.partitionSha256 = sha256({
		version: plan.version,
		shardCount: plan.shardCount,
		fullListSha256: plan.fullListSha256,
		weightsSha256: plan.weightsSha256,
		shards: plan.shards.map((shard) => ({ shard: shard.shard, groups: shard.groups }))
	});
	return plan;
}

function boundPartition(plan, index, declaredShards, overrides = {}) {
	return {
		shard: index + 1,
		count: declaredShards,
		partitionSha256: plan.partitionSha256,
		fullListSha256: plan.fullListSha256,
		testsSha256: sha256([...(plan.shards[index].tests ?? [])].sort()),
		...overrides
	};
}

function runPlan(
	expected,
	plan,
	shards,
	declaredShards = shards.length,
	partitionFor = boundPartition
) {
	const root = mkdtempSync(join(tmpdir(), 'deckmark-plan-'));
	roots.push(root);
	const expectedPath = join(root, 'expected.json');
	const planPath = join(root, 'plan.json');
	writeFileSync(expectedPath, JSON.stringify(expected));
	writeFileSync(planPath, JSON.stringify(plan));
	const actualPaths = shards.map((shard, index) => {
		const path = join(root, `shard-${index + 1}.json`);
		writeFileSync(
			path,
			JSON.stringify(
				withPartition(
					withShard(shard, index + 1, declaredShards),
					partitionFor(plan, index, declaredShards)
				)
			)
		);
		return path;
	});
	try {
		return {
			status: 0,
			output: execFileSync(
				process.execPath,
				[script, 'plan', String(declaredShards), expectedPath, planPath, ...actualPaths],
				{ encoding: 'utf8' }
			)
		};
	} catch (error) {
		return { status: error.status ?? 1, output: `${error.stdout ?? ''}${error.stderr ?? ''}` };
	}
}

function writeReports(expected, actuals, prefix = 'actual') {
	const root = mkdtempSync(join(tmpdir(), 'deckmark-manifest-'));
	roots.push(root);
	const expectedPath = join(root, 'expected.json');
	writeFileSync(expectedPath, JSON.stringify(expected));
	const actualPaths = actuals.map((actual, index) => {
		const path = join(root, `${prefix}-${index}.json`);
		writeFileSync(path, JSON.stringify(actual));
		return path;
	});
	return { root, expectedPath, actualPaths };
}

function run(mode, expected, actuals, declaredShards) {
	const { expectedPath, actualPaths } = writeReports(expected, actuals);
	const args =
		mode === 'partition'
			? [script, mode, String(declaredShards), expectedPath, ...actualPaths]
			: [script, mode, expectedPath, ...actualPaths];
	try {
		return {
			status: 0,
			output: execFileSync(process.execPath, args, { encoding: 'utf8' })
		};
	} catch (error) {
		return { status: error.status ?? 1, output: `${error.stdout ?? ''}${error.stderr ?? ''}` };
	}
}

function runExecution(expected, actual) {
	return run('execution', expected, [actual]);
}

function runPartition(expected, shards, declaredShards = shards.length) {
	return run(
		'partition',
		expected,
		shards.map((shard, index) => withShard(shard, index + 1, declaredShards)),
		declaredShards
	);
}

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

test('accepts a complete execution report', () => {
	const expected = listReport(
		spec('first', 3, [entry('chromium')]),
		spec('second', 9, [entry('firefox')])
	);
	const actual = report(
		spec('first', 3, [entry('chromium')]),
		spec('second', 9, [entry('firefox')])
	);
	const result = runExecution(expected, actual);
	assert.equal(result.status, 0, result.output);
	assert.match(result.output, /Executed: 2/);
});

test('rejects a missing test', () => {
	const expected = listReport(
		spec('first', 3, [entry('chromium')]),
		spec('second', 9, [entry('firefox')])
	);
	const actual = report(spec('first', 3, [entry('chromium')]));
	const result = runExecution(expected, actual);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /Missing tests/);
});

test('rejects a duplicated test', () => {
	const expected = listReport(spec('first', 3, [entry('chromium')]));
	const actual = report(
		spec('first', 3, [entry('chromium')]),
		spec('first', 3, [entry('chromium')])
	);
	const result = runExecution(expected, actual);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /Duplicate tests/);
});

test('rejects an unexpected extra test', () => {
	const expected = listReport(spec('first', 3, [entry('chromium')]));
	const actual = report(
		spec('first', 3, [entry('chromium')]),
		spec('extra', 20, [entry('chromium')])
	);
	const result = runExecution(expected, actual);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /Unexpected tests/);
});

test('rejects an assigned test with no result', () => {
	const expected = listReport(spec('first', 3, [entry('chromium')]));
	const actual = report(spec('first', 3, [entry('chromium', { results: [] })]));
	const result = runExecution(expected, actual);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /Not executed/);
});

test('rejects an unexpected skip', () => {
	const expected = listReport(spec('first', 3, [entry('chromium')]));
	const actual = report(
		spec('first', 3, [
			entry('chromium', {
				results: [skipped()]
			})
		])
	);
	const result = runExecution(expected, actual);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /Unexpected skip/);
});

test('accepts a justified skip with a reason', () => {
	const expected = listReport(
		spec('first', 3, [entry('chromium')]),
		spec('second', 9, [entry('firefox')])
	);
	const actual = report(
		spec('first', 3, [entry('chromium')]),
		spec('second', 9, [
			entry('firefox', {
				expectedStatus: 'skipped',
				annotations: [{ type: 'skip', description: 'Firefox only' }],
				results: [skipped()]
			})
		])
	);
	const result = runExecution(expected, actual);
	assert.equal(result.status, 0, result.output);
	assert.match(result.output, /Executed: 1/);
	assert.match(result.output, /Justified skips: 1/);
});

test('rejects an interrupted test', () => {
	const expected = listReport(spec('first', 3, [entry('chromium')]));
	const actual = report(spec('first', 3, [entry('chromium', { results: [interrupted()] })]));
	const result = runExecution(expected, actual);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /Interrupted/);
});

test('rejects a shard where every test is not executed', () => {
	const expected = listReport(
		spec('first', 3, [entry('chromium')]),
		spec('second', 9, [entry('firefox')])
	);
	const actual = report(
		spec('first', 3, [entry('chromium', { results: [] })]),
		spec('second', 9, [entry('firefox', { results: [] })])
	);
	const result = runExecution(expected, actual);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /No test executed/);
});

test('rejects a list report as execution proof', () => {
	const expected = listReport(spec('first', 3, [entry('chromium')]));
	const actual = listReport(spec('first', 3, [entry('chromium')]));
	const result = runExecution(expected, actual);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /Not executed/);
});

test('rejects a missing report with one diagnostic line', () => {
	const expected = listReport(spec('first', 3, [entry('chromium')]));
	const { root, expectedPath } = writeReports(expected, []);
	const missing = join(root, 'does-not-exist.json');
	try {
		execFileSync(process.execPath, [script, 'execution', expectedPath, missing], {
			encoding: 'utf8'
		});
		assert.fail('the command must fail');
	} catch (error) {
		const output = `${error.stdout ?? ''}${error.stderr ?? ''}`;
		assert.notEqual(error.status, 0);
		assert.match(output, /Missing report/);
		assert.equal(output.trim().split('\n').length, 1);
	}
});

test('accepts a complete partition across multiple shard lists', () => {
	const expected = listReport(
		spec('first', 3, [entry('chromium')]),
		spec('second', 9, [entry('firefox')])
	);
	const result = runPartition(expected, [
		listReport(spec('first', 3, [entry('chromium')])),
		listReport(spec('second', 9, [entry('firefox')]))
	]);
	assert.equal(result.status, 0, result.output);
	assert.match(result.output, /2 tests/);
});

test('rejects a test present in two shard lists', () => {
	const expected = listReport(
		spec('first', 3, [entry('chromium')]),
		spec('second', 9, [entry('firefox')])
	);
	const result = runPartition(expected, [
		listReport(spec('first', 3, [entry('chromium')])),
		listReport(spec('first', 3, [entry('chromium')]), spec('second', 9, [entry('firefox')]))
	]);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /Duplicate tests/);
});

test('rejects a partition with an execution report', () => {
	const expected = listReport(spec('first', 3, [entry('chromium')]));
	const result = runPartition(expected, [report(spec('first', 3, [entry('chromium')]))]);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /list report/);
});

test('rejects a shard count mismatch', () => {
	const expected = listReport(
		spec('first', 3, [entry('chromium')]),
		spec('second', 9, [entry('firefox')])
	);
	const result = runPartition(expected, [listReport(spec('first', 3, [entry('chromium')]))], 2);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /Shard count/);
});

test('rejects expected and actual reports with different sources', () => {
	const expected = listReport(spec('first', 3, [entry('chromium')]));
	const actual = withSource(report(spec('first', 3, [entry('chromium')])), 'other');
	const result = runExecution(expected, actual);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /different effective inputs/);
});

test('rejects a shard list with a different source', () => {
	const expected = listReport(
		spec('first', 3, [entry('chromium')]),
		spec('second', 9, [entry('firefox')])
	);
	const result = runPartition(expected, [
		listReport(spec('first', 3, [entry('chromium')])),
		withSource(listReport(spec('second', 9, [entry('firefox')])), 'other')
	]);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /different effective inputs/);
});

test('accepts the same title and line under different describes', () => {
	const list = (specValue) => ({
		...specValue,
		tests: specValue.tests.map((testValue) => ({ ...testValue, results: [] }))
	});
	const first = spec('first', 3, [entry('chromium')]);
	const second = spec('first', 3, [entry('chromium')]);
	const expected = {
		...report(),
		suites: [
			{ title: 'alpha', file: 'example.spec.ts', line: 1, specs: [list(first)] },
			{ title: 'beta', file: 'example.spec.ts', line: 1, specs: [list(second)] }
		]
	};
	const actual = {
		...report(),
		suites: [
			{ title: 'alpha', file: 'example.spec.ts', line: 1, specs: [first] },
			{ title: 'beta', file: 'example.spec.ts', line: 1, specs: [second] }
		]
	};
	const result = runExecution(expected, actual);
	assert.equal(result.status, 0, result.output);
	assert.match(result.output, /Executed: 2/);
});

test('accepts a plan partition with matching shard lists and identity', () => {
	const first = spec('first', 3, [entry('chromium')]);
	const second = spec('second', 9, [entry('firefox')]);
	const expected = listReport(first, second);
	const plan = planFor(expected, [[first], [second]]);
	const result = runPlan(expected, plan, [listReport(first), listReport(second)]);
	assert.equal(result.status, 0, result.output);
	assert.match(result.output, /Plan partition covers every expected test exactly once \(2 tests\)/);
});

test('rejects a plan shard list with a different test', () => {
	const first = spec('first', 3, [entry('chromium')]);
	const second = spec('second', 9, [entry('firefox')]);
	const expected = listReport(first, second);
	const plan = planFor(expected, [[first], [second]]);
	const result = runPlan(expected, plan, [listReport(second), listReport(second)]);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /Missing|Unexpected/);
});

test('rejects a plan with a different full list hash', () => {
	const first = spec('first', 3, [entry('chromium')]);
	const second = spec('second', 9, [entry('firefox')]);
	const expected = listReport(first, second);
	const plan = planFor(expected, [[first], [second]]);
	plan.fullListSha256 = 'a'.repeat(64);
	const result = runPlan(expected, plan, [listReport(first), listReport(second)]);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /full test list/i);
});

test('rejects a plan with a tampered partition hash', () => {
	const first = spec('first', 3, [entry('chromium')]);
	const second = spec('second', 9, [entry('firefox')]);
	const expected = listReport(first, second);
	const plan = planFor(expected, [[first], [second]]);
	plan.partitionSha256 = 'a'.repeat(64);
	const result = runPlan(expected, plan, [listReport(first), listReport(second)]);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /partition hash/i);
});

test('rejects a shard list with a different partition identity', () => {
	const first = spec('first', 3, [entry('chromium')]);
	const second = spec('second', 9, [entry('firefox')]);
	const expected = listReport(first, second);
	const plan = planFor(expected, [[first], [second]]);
	const result = runPlan(
		expected,
		plan,
		[listReport(first), listReport(second)],
		2,
		(planValue, index, declaredShards) =>
			boundPartition(planValue, index, declaredShards, { partitionSha256: 'b'.repeat(64) })
	);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /partition/i);
});

test('rejects a plan with a missing test', () => {
	const first = spec('first', 3, [entry('chromium')]);
	const second = spec('second', 9, [entry('firefox')]);
	const expected = listReport(first, second);
	const plan = planFor(expected, [[first], [second]]);
	plan.shards[1].tests = [];
	const result = runPlan(expected, plan, [listReport(first), listReport(second)]);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /Missing/);
});

test('rejects an execution report in plan mode', () => {
	const first = spec('first', 3, [entry('chromium')]);
	const second = spec('second', 9, [entry('firefox')]);
	const expected = listReport(first, second);
	const plan = planFor(expected, [[first], [second]]);
	const result = runPlan(expected, plan, [report(first), report(second)]);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /list report/);
});

test('accepts a bound shard execution that matches the planned test digest', () => {
	const first = spec('first', 3, [entry('chromium')]);
	const second = spec('second', 9, [entry('firefox')]);
	const expected = listReport(first, second);
	const plan = planFor(expected, [[first], [second]]);
	const bound = boundPartition(plan, 0, 2);
	const result = runExecution(
		withPartition(listReport(first), bound),
		withPartition(report(first), bound)
	);
	assert.equal(result.status, 0, result.output);
	assert.match(result.output, /Executed: 1/);
});

test('rejects a substituted shard list with unchanged bound metadata', () => {
	const first = spec('first', 3, [entry('chromium')]);
	const second = spec('second', 9, [entry('firefox')]);
	const full = listReport(first, second);
	const plan = planFor(full, [[first], [second]]);
	// The bound metadata describes shard 1. A wrong --test-list selects shard 2
	// for both the expected list and the execution, so only the digest can fail.
	const bound = boundPartition(plan, 0, 2);
	const result = runExecution(
		withPartition(listReport(second), bound),
		withPartition(report(second), bound)
	);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /shard test digest/i);
});

test('rejects bound metadata without the shard test digest', () => {
	const first = spec('first', 3, [entry('chromium')]);
	const second = spec('second', 9, [entry('firefox')]);
	const expected = listReport(first, second);
	const plan = planFor(expected, [[first], [second]]);
	const { testsSha256: _testsSha256, ...unbound } = boundPartition(plan, 0, 2);
	const result = runExecution(
		withPartition(listReport(first), unbound),
		withPartition(report(first), unbound)
	);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /malformed/i);
	assert.match(result.output, /testsSha256/);
});

test('rejects bound metadata with a non-digest full list hash', () => {
	const first = spec('first', 3, [entry('chromium')]);
	const second = spec('second', 9, [entry('firefox')]);
	const expected = listReport(first, second);
	const plan = planFor(expected, [[first], [second]]);
	const bound = boundPartition(plan, 0, 2, { fullListSha256: 'not-a-digest' });
	const result = runExecution(
		withPartition(listReport(first), bound),
		withPartition(report(first), bound)
	);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /malformed/i);
});

test('rejects a plan shard list whose bound test digest differs from the plan', () => {
	const first = spec('first', 3, [entry('chromium')]);
	const second = spec('second', 9, [entry('firefox')]);
	const expected = listReport(first, second);
	const plan = planFor(expected, [[first], [second]]);
	const result = runPlan(
		expected,
		plan,
		[listReport(first), listReport(second)],
		2,
		(planValue, index, declaredShards) =>
			boundPartition(planValue, index, declaredShards, { testsSha256: 'a'.repeat(64) })
	);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /shard test digest/i);
});

// Flaky gate. A test that passed only on its retry has status `flaky` in the
// Playwright JSON report. It fails the shard unless the quarantine lists it.
const SIGNATURE = 'expect(locator).toHaveAttribute(expected) failed';
const failedAttempt = (message = `Error: \u001b[31m${SIGNATURE}\u001b[39m\n  at a.spec.ts:3`) => ({
	status: 'failed',
	retry: 0,
	duration: 3000,
	error: { message },
	errors: [{ message }]
});
const flakyEntry = (projectName) =>
	entry(projectName, { status: 'flaky', results: [failedAttempt(), passed(1)] });

function runFlaky(quarantine, actualSpecs, { today = '2026-11-27', summary = true } = {}) {
	const expected = listReport(...actualSpecs);
	const actual = report(...actualSpecs);
	const { root, expectedPath, actualPaths } = writeReports(expected, [actual]);
	const quarantinePath = join(root, 'quarantine.json');
	writeFileSync(
		quarantinePath,
		typeof quarantine === 'string' ? quarantine : JSON.stringify(quarantine)
	);
	const summaryPath = join(root, 'summary.md');
	const outputPath = join(root, 'github-output');
	const env = {
		...process.env,
		E2E_FLAKY_QUARANTINE: quarantinePath,
		E2E_QUARANTINE_TODAY: today,
		GITHUB_OUTPUT: outputPath,
		GITHUB_REPOSITORY: 'owner/repo'
	};
	if (summary) env.GITHUB_STEP_SUMMARY = summaryPath;
	else delete env.GITHUB_STEP_SUMMARY;
	try {
		const output = execFileSync(
			process.execPath,
			[script, 'execution', expectedPath, ...actualPaths],
			{
				encoding: 'utf8',
				env
			}
		);
		return { status: 0, output, summaryPath, outputPath };
	} catch (error) {
		return {
			status: error.status ?? 1,
			output: `${error.stdout ?? ''}${error.stderr ?? ''}`,
			summaryPath,
			outputPath
		};
	}
}

const quarantined = {
	project: 'chromium',
	file: 'example.spec.ts',
	line: 3,
	title: 'first',
	issue: 801,
	owner: 'ThomasCrouzet',
	platform: 'linux',
	shard: '3/16',
	signature: SIGNATURE,
	added: '2026-11-20',
	expires: '2026-12-04'
};

test('the committed flaky quarantine holds valid and bounded entries', () => {
	const value = JSON.parse(
		readFileSync(new URL('../e2e/flaky-quarantine.json', import.meta.url), 'utf8')
	);
	assert.ok(Array.isArray(value), 'the flaky quarantine must be a JSON array');
	assert.ok(
		value.length <= 10,
		`the flaky quarantine holds at most 10 entries, not ${value.length}`
	);
	for (const entry of value) {
		const where = `${entry.file}:${entry.line}`;
		assert.deepEqual(
			Object.keys(entry).sort(),
			[
				'added',
				'expires',
				'file',
				'issue',
				'line',
				'owner',
				'platform',
				'project',
				'shard',
				'signature',
				'title'
			],
			`${where} must hold exactly the quarantine fields`
		);
		assert.ok(
			['chromium', 'mobile-chromium', 'firefox', 'webkit', 'mobile-webkit'].includes(entry.project),
			`${where} names an unknown project ${entry.project}`
		);
		assert.ok(Number.isInteger(entry.line) && entry.line > 0, `${where} needs a positive line`);
		assert.match(entry.title, /\S/, `${where} needs a test title`);
		assert.ok(Number.isInteger(entry.issue) && entry.issue > 0, `${where} must name an open issue`);
		assert.match(entry.added, /^\d{4}-\d{2}-\d{2}$/, `${where} needs a YYYY-MM-DD added date`);
		assert.match(entry.expires, /^\d{4}-\d{2}-\d{2}$/, `${where} needs a YYYY-MM-DD expiry`);
		const days = (Date.parse(entry.expires) - Date.parse(entry.added)) / 86_400_000;
		assert.ok(days >= 0 && days <= 14, `${where} must expire at most 14 days after it was added`);
		// An entry that points past the end of its spec can never match a test.
		const lines = readFileSync(new URL(`../e2e/${entry.file}`, import.meta.url), 'utf8').split(
			'\n'
		);
		assert.ok(entry.line <= lines.length, `${where} is past the end of ${entry.file}`);
		assert.match(lines[entry.line - 1], /^\s*test\b/, `${where} must point at a test declaration`);
	}
});

test('a flaky test that is not quarantined fails the shard and is named', () => {
	const result = runFlaky([], [spec('first', 3, [flakyEntry('chromium')])]);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /FLAKY chromium example\.spec\.ts:3 first/);
	assert.match(result.output, /is not in e2e\/flaky-quarantine\.json/);
	assert.match(
		readFileSync(result.summaryPath, 'utf8'),
		/\| chromium \| example\.spec\.ts:3 \| first \| expect\(locator\)\.toHaveAttribute\(expected\) failed \| not quarantined \|/
	);
});

test('a quarantined flaky test passes, is printed and is listed in the summary', () => {
	const result = runFlaky([quarantined], [spec('first', 3, [flakyEntry('chromium')])]);
	assert.equal(result.status, 0, result.output);
	assert.match(result.output, /FLAKY chromium example\.spec\.ts:3 first/);
	assert.match(result.output, /Quarantined flaky tests: 1/);
	assert.match(
		readFileSync(result.summaryPath, 'utf8'),
		/\[#801\]\(https:\/\/github\.com\/owner\/repo\/issues\/801\), ThomasCrouzet, expires 2026-12-04 \|/
	);
});

test('a retry is labelled as diagnostic and its evidence is kept on a green shard', () => {
	const flaky = runFlaky([quarantined], [spec('first', 3, [flakyEntry('chromium')])]);
	assert.equal(flaky.status, 0, flaky.output);
	assert.match(flaky.output, /DIAGNOSTIC RETRY .*not a pass/);
	assert.match(readFileSync(flaky.summaryPath, 'utf8'), /retry is diagnostic, not a pass/);
	// The workflow reads this output to upload the first failure.
	assert.match(readFileSync(flaky.outputPath, 'utf8'), /^flaky=true$/m);
	const clean = runFlaky([], [spec('first', 3, [entry('chromium')])]);
	assert.match(readFileSync(clean.outputPath, 'utf8'), /^flaky=false$/m);
	assert.doesNotMatch(clean.output, /DIAGNOSTIC RETRY/);
});

test('a quarantine does not cover another failure or another platform', () => {
	const other = entry('chromium', {
		status: 'flaky',
		results: [failedAttempt('Error: page crashed'), passed(1)]
	});
	const result = runFlaky([quarantined], [spec('first', 3, [other])]);
	assert.notEqual(result.status, 0);
	assert.match(result.output, /failed with another signature: Error: page crashed/);
	const noError = entry('chromium', {
		status: 'flaky',
		results: [{ status: 'timedOut', retry: 0 }, passed(1)]
	});
	assert.notEqual(runFlaky([quarantined], [spec('first', 3, [noError])]).status, 0);
	const platform = runFlaky(
		[{ ...quarantined, platform: 'darwin' }],
		[spec('first', 3, [flakyEntry('chromium')])]
	);
	assert.notEqual(platform.status, 0);
	assert.match(platform.output, /is not in e2e\/flaky-quarantine\.json/);
});

test('the shard summary and the log line count executed, flaky and failed tests per browser', () => {
	const result = runFlaky(
		[quarantined],
		[
			spec('first', 3, [flakyEntry('chromium')]),
			spec('second', 9, [entry('chromium'), entry('webkit')]),
			spec('third', 12, [
				entry('webkit', { status: 'unexpected', results: [failedAttempt(), failedAttempt()] })
			])
		]
	);
	const summary = readFileSync(result.summaryPath, 'utf8');
	assert.match(summary, /\| chromium \| 2 \| 1 \| 0 \| 50\.0% \|/);
	assert.match(summary, /\| webkit \| 2 \| 0 \| 1 \| 0\.0% \|/);
	const line = result.output.split('\n').find((value) => value.startsWith('E2E-TALLY '));
	assert.deepEqual(JSON.parse(line.slice('E2E-TALLY '.length)), {
		slice: 'local',
		projects: {
			chromium: { executed: 2, flaky: 1, failed: 0 },
			webkit: { executed: 2, flaky: 0, failed: 1 }
		},
		tests: ['chromium example.spec.ts:3 first']
	});
});

// Run a mode that takes no expected list.
function runMode(args, { quarantine = [], today = '2026-11-27', specs = {} } = {}) {
	const root = mkdtempSync(join(tmpdir(), 'deckmark-quarantine-'));
	roots.push(root);
	const quarantinePath = join(root, 'flaky-quarantine.json');
	writeFileSync(quarantinePath, JSON.stringify(quarantine));
	for (const [name, text] of Object.entries(specs)) writeFileSync(join(root, name), text);
	const result = spawnSync(process.execPath, [script, ...args(root)], {
		encoding: 'utf8',
		env: {
			...process.env,
			E2E_FLAKY_QUARANTINE: quarantinePath,
			E2E_QUARANTINE_TODAY: today,
			E2E_SLICE: 'webkit-2',
			GITHUB_STEP_SUMMARY: join(root, 'summary.md'),
			GITHUB_OUTPUT: join(root, 'output')
		}
	});
	return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

test('the quarantine check fails on an expired, stale or malformed entry without a test run', () => {
	const args = () => ['quarantine'];
	const specs = { 'example.spec.ts': "import x;\n\ntest('first', () => {});\n" };
	const valid = runMode(args, { quarantine: [quarantined], specs });
	assert.equal(valid.status, 0, valid.output);
	assert.equal(runMode(args).status, 0, 'an empty quarantine is valid');
	for (const [options, pattern] of [
		[{ quarantine: [quarantined], specs, today: '2026-12-05' }, /expired on 2026-12-04/],
		[{ quarantine: [{ ...quarantined, line: 2 }], specs }, /does not point at a test/],
		[{ quarantine: [{ ...quarantined, line: 90 }], specs }, /does not point at a test/],
		[{ quarantine: [quarantined] }, /does not point at a test/],
		[{ quarantine: [{ ...quarantined, owner: '' }], specs }, /owner/]
	]) {
		const result = runMode(args, options);
		assert.equal(result.status, 1, String(pattern));
		assert.match(result.output, pattern);
	}
});

test('a nightly slice fails on a flaky test and records its slice', () => {
	const flaky = report(spec('first', 3, [flakyEntry('webkit')]));
	const args = (value) => (root) => {
		const path = join(root, 'results.json');
		if (value) writeFileSync(path, JSON.stringify(value));
		return ['flaky', path];
	};
	const result = runMode(args(flaky));
	assert.equal(result.status, 1);
	assert.match(result.output, /is not in e2e\/flaky-quarantine\.json/);
	assert.match(result.output, /E2E-TALLY \{"slice":"webkit-2"/);
	assert.equal(runMode(args(report(spec('first', 3, [entry('webkit')])))).status, 0);
	// A missing report or a run without a result is not a clean slice.
	assert.equal(runMode(args(null)).status, 1);
	assert.equal(runMode(args(listReport(spec('first', 3, [entry('webkit')])))).status, 1);
});

test('a quarantine entry matches only the same project, file, line and title', () => {
	for (const change of [
		{ project: 'webkit' },
		{ line: 4 },
		{ title: 'other' },
		{ file: 'a.spec.ts' }
	]) {
		const result = runFlaky(
			[{ ...quarantined, ...change }],
			[spec('first', 3, [flakyEntry('chromium')])]
		);
		assert.notEqual(result.status, 0, JSON.stringify(change));
	}
});

test('an expired quarantine entry fails even without a flaky result', () => {
	const result = runFlaky([quarantined], [spec('first', 3, [entry('chromium')])], {
		today: '2026-12-05'
	});
	assert.notEqual(result.status, 0);
	assert.match(result.output, /expired on 2026-12-04 \(issue #801\)/);
	assert.equal(
		runFlaky([quarantined], [spec('first', 3, [entry('chromium')])], { today: '2026-12-04' })
			.status,
		0
	);
});

test('a malformed quarantine fails closed', () => {
	const tooMany = Array.from({ length: 11 }, (_, index) => ({ ...quarantined, line: index + 1 }));
	for (const [value, pattern] of [
		['not json', /Cannot read the flaky quarantine/],
		['{}', /must be a JSON array/],
		[tooMany, /limit is 10/],
		[[{ ...quarantined, issue: undefined }], /open issue/],
		[[{ ...quarantined, expires: '2026-12-31' }], /at most 14 days/],
		[[{ ...quarantined, expires: '2026-02-30' }], /YYYY-MM-DD/],
		[[{ ...quarantined, reason: 'x' }], /unknown fields: reason/],
		[[{ ...quarantined, line: 0 }], /positive integer line/],
		[[{ ...quarantined, owner: undefined }], /owner/],
		[[{ ...quarantined, owner: 'two names' }], /owner/],
		[[{ ...quarantined, platform: 'any' }], /platform/],
		[[{ ...quarantined, shard: undefined }], /shard/],
		[[{ ...quarantined, shard: '17/16' }], /shard/],
		[[{ ...quarantined, signature: 'Error' }], /signature/]
	]) {
		const result = runFlaky(value, [spec('first', 3, [entry('chromium')])], { summary: false });
		assert.notEqual(result.status, 0, String(pattern));
		assert.match(result.output, pattern);
	}
});

test('a shard stopped at maxFailures names the stop before the tests that did not run', () => {
	const expected = listReport(
		spec('first', 3, [entry('chromium')]),
		spec('second', 9, [entry('chromium')])
	);
	const actual = {
		...report(
			spec('first', 3, [
				entry('chromium', {
					status: 'unexpected',
					results: [failedAttempt(), { status: 'failed', retry: 1 }]
				})
			]),
			spec('second', 9, [entry('chromium', { status: 'skipped', results: [] })])
		),
		errors: [
			{ message: '\u001b[31mTesting stopped early after 1 maximum allowed failures.\u001b[39m' }
		]
	};
	const result = runExecution(expected, actual);
	assert.notEqual(result.status, 0);
	assert.match(
		result.output,
		/stopped after the first failure \(maxFailures\); 1 tests did not run/
	);
	assert.match(result.output, /Not executed \(1\)/);
});
