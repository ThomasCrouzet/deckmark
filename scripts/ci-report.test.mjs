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
