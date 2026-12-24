import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test, { afterEach } from 'node:test';

// The failure risks are in docs/TESTING.md, "CI cost and reliability report".
const ROOT = resolve(import.meta.dirname, '..');
const SCRIPT = join(ROOT, 'scripts', 'ci-report.mjs');
const { load } = await import('js-yaml');
const roots = [];
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// A fake `gh`: `gh api <path>` prints the fixture for the path, or fails.
const STUB = `#!/usr/bin/env node
const { readFileSync } = require('node:fs');
const fixtures = JSON.parse(readFileSync(process.env.GH_FIXTURES, 'utf8'));
const value = fixtures[process.argv[3]];
if (process.argv[2] !== 'api' || value === undefined) {
	console.error('gh: Not Found ' + process.argv[3]);
	process.exit(1);
}
process.stdout.write(typeof value === 'string' ? value : JSON.stringify(value));
`;

function report(args, fixtures) {
	const root = mkdtempSync(join(tmpdir(), 'deckmark-report-'));
	roots.push(root);
	const bin = join(root, 'bin');
	mkdirSync(bin);
	writeFileSync(join(bin, 'gh'), STUB);
	chmodSync(join(bin, 'gh'), 0o755);
	writeFileSync(join(root, 'fixtures.json'), JSON.stringify(fixtures));
	const summary = join(root, 'summary.md');
	writeFileSync(summary, '');
	const result = spawnSync(process.execPath, [SCRIPT, ...args], {
		encoding: 'utf8',
		env: {
			...process.env,
			PATH: `${bin}:${process.env.PATH}`,
			GH_FIXTURES: join(root, 'fixtures.json'),
			GITHUB_STEP_SUMMARY: summary
		}
	});
	return { ...result, summary: readFileSync(summary, 'utf8') };
}

const at = (minutes) => new Date(Date.UTC(2026, 11, 24, 0, minutes)).toISOString();
const job = (name, start, end, extra = {}) => ({
	id: name.length,
	name,
	conclusion: 'success',
	started_at: at(start),
	completed_at: end === null ? null : at(end),
	steps: [],
	...extra
});

test('the cost summary groups the matrix jobs and names the slow jobs first', () => {
	const jobs = [
		job('e2e-shard (1)', 2, 12),
		job('e2e-shard (2)', 2, 8),
		job('unit', 1, 5, {
			steps: [
				{ name: 'Isolated failure tests', started_at: at(2), completed_at: at(4) },
				{ name: 'CI contract tests', started_at: at(4), completed_at: at(5) }
			]
		}),
		job('lint', 1, 2),
		job('deploy', 0, 0, { conclusion: 'skipped' }),
		job('ci-cost', 12, null, { conclusion: null })
	];
	const result = report(['cost', '--repo', 'o/r', '--run', '7'], {
		'repos/o/r/actions/runs/7/jobs?filter=latest&per_page=100': { total_count: 6, jobs }
	});
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.summary, /Elapsed: 11\.0 min\. Runner time: 21\.0 job-minutes in 4 jobs\./);
	const rows = result.summary.split('\n').filter((line) => line.startsWith('| `'));
	assert.deepEqual(rows, [
		'| `e2e-shard` | 2 | 16.0 | 10.0 |',
		'| `unit` | 1 | 4.0 | 4.0 |',
		'| `lint` | 1 | 1.0 | 1.0 |'
	]);
	assert.match(result.summary, /Isolated failure tests: 2\.0 min/);
	assert.match(result.summary, /CI contract tests: 1\.0 min/);
});

test('the cost report never fails a run, and an API error is visible', () => {
	const result = report(['cost', '--repo', 'o/r', '--run', '7'], {});
	assert.equal(result.status, 0);
	assert.match(result.stdout, /::warning::ci-report: /);
	assert.equal(report(['cost', '--repo', 'o/r', '--run', 'x'], {}).status, 2);
	assert.equal(report(['other'], {}).status, 2);
});

test('the Web workflow publishes the cost and no job depends on it', () => {
	const { jobs } = load(readFileSync(join(ROOT, '.github/workflows/deploy.yml'), 'utf8'));
	const cost = jobs['ci-cost'];
	assert.deepEqual(cost.needs, ['check', 'build', 'e2e', 'lighthouse']);
	assert.equal(cost.if, '!cancelled()');
	assert.deepEqual(cost.permissions, { actions: 'read', contents: 'read' });
	assert.match(cost.steps.at(-1).run, /scripts\/ci-report\.mjs cost/);
	for (const [name, value] of Object.entries(jobs)) {
		assert.ok(![value.needs ?? []].flat().includes('ci-cost'), name);
	}
});

const tally = (slice, projects, tests = []) =>
	`2026-12-24T00:00:00.0000000Z E2E-TALLY ${JSON.stringify({ slice, projects, tests })}\n`;
const API = 'repos/o/r/actions';

test('the trend adds the runs per browser and per shard and skips unusable logs', () => {
	const runs = (ids) => ({ workflow_runs: ids.map((id) => ({ id })) });
	const shard = (id, name, conclusion = 'success') => job(name, 0, 10, { id, conclusion });
	const result = report(['trend', '--repo', 'o/r', '--runs', '2'], {
		[`${API}/workflows/deploy.yml/runs?status=completed&per_page=2`]: runs([1, 2]),
		[`${API}/workflows/desktop.yml/runs?status=completed&per_page=2`]: runs([3]),
		[`${API}/workflows/e2e-nightly.yml/runs?status=completed&per_page=2`]: runs([4]),
		[`${API}/runs/1/jobs?filter=latest&per_page=100`]: {
			jobs: [shard(11, 'e2e-shard (1)'), shard(12, 'e2e-shard (2)'), job('unit', 0, 4)]
		},
		[`${API}/runs/2/jobs?filter=latest&per_page=100`]: {
			jobs: [
				shard(21, 'e2e-shard (1)', 'failure'),
				shard(22, 'e2e-shard (2)', 'cancelled'),
				shard(23, 'e2e-shard (3)')
			]
		},
		[`${API}/runs/3/jobs?filter=latest&per_page=100`]: { jobs: [job('native-smoke (x)', 0, 20)] },
		[`${API}/runs/4/jobs?filter=latest&per_page=100`]: { jobs: [shard(41, 'e2e (webkit-1)')] },
		[`${API}/jobs/11/logs`]: tally('1/16', { chromium: { executed: 100, flaky: 1, failed: 0 } }, [
			'chromium a.spec.ts:3 first'
		]),
		[`${API}/jobs/12/logs`]: tally('2/16', { webkit: { executed: 50, flaky: 0, failed: 0 } }),
		[`${API}/jobs/21/logs`]: tally('1/16', { chromium: { executed: 100, flaky: 1, failed: 1 } }, [
			'chromium a.spec.ts:3 first'
		]),
		// Job 23 has a malformed line. Job 22 is cancelled, so its log is not read.
		[`${API}/jobs/23/logs`]: 'E2E-TALLY {"slice":"3/16","projects":{"chromium":{"executed":"x"}}}',
		[`${API}/jobs/41/logs`]: tally('webkit-1', { webkit: { executed: 150, flaky: 3, failed: 0 } })
	});
	assert.equal(result.status, 0, result.stderr);
	const { summary } = result;
	assert.match(summary, /\| chromium \| 200 \| 2 \| 1 \| 1\.0% \|/);
	assert.match(summary, /\| webkit \| 200 \| 3 \| 0 \| 1\.5% \|/);
	assert.match(summary, /\| gate 1\/16 \| 200 \| 2 \| 1 \| 1\.0% \|/);
	assert.match(summary, /\| nightly webkit-1 \| 150 \| 3 \| 0 \| 2\.0% \|/);
	assert.match(summary, /\| 2 \| chromium a\.spec\.ts:3 first \|/);
	assert.match(summary, /1 shard log had no usable tally/);
	assert.match(summary, /\| `desktop\.yml` \| 1 \| 20\.0 \| 20\.0 \|/);
	assert.match(summary, /\| `deploy\.yml` \| 2 \| 10\.0 \|/);
});

test('the scheduled workflow publishes the trend with a read-only token', () => {
	const nightly = load(readFileSync(join(ROOT, '.github/workflows/ci-meta-nightly.yml'), 'utf8'));
	const job = nightly.jobs.reliability;
	assert.deepEqual(job.permissions, { actions: 'read', contents: 'read' });
	assert.equal(job.needs, undefined, 'a red contract test does not hide the trend');
	assert.match(job.steps.at(-1).run, /scripts\/ci-report\.mjs trend/);
	assert.ok(
		nightly.jobs['meta-tests'].steps.some((step) =>
			/check-e2e-manifest\.mjs quarantine/.test(step.run ?? '')
		),
		'an entry that expires without a pull request still turns a run red'
	);
});
