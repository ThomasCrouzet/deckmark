#!/usr/bin/env node
// Compare tests defined by the current configuration with tests that ran, or
// prove that the shard lists partition the full list. A missing, duplicated or
// extra test fails both modes. A list report is never accepted as execution
// proof. When a shard report carries partition metadata, its planned test
// digest binds the --test-list selection, so a wrong list cannot pass.
// Execution mode also runs the flaky gate. Every test that passed only on a
// retry is printed and listed in the job summary. A flaky test that is not in
// e2e/flaky-quarantine.json, an expired entry and a malformed quarantine file
// fail the shard. A quarantine entry covers one failure signature on one
// platform, so another failure of the same test is not hidden. The gate prints
// one E2E-TALLY line that scripts/ci-report.mjs reads, and writes flaky=true to
// the step outputs so the workflow keeps the first failure of a green shard.
// The flaky mode runs only this gate, for the nightly slices. The quarantine
// mode checks the quarantine file and needs no test run. When Playwright stopped at maxFailures, the check names that
// cause before it lists the tests that did not run.
// Usage:
//   node scripts/check-e2e-manifest.mjs partition <shard-count> <full-list.json> <shard-list.json>...
//   node scripts/check-e2e-manifest.mjs plan <shard-count> <full-list.json> <plan.json> <shard-list.json>...
//   node scripts/check-e2e-manifest.mjs execution <expected-list.json> <actual-report.json>
//   node scripts/check-e2e-manifest.mjs flaky <actual-report.json>
//   node scripts/check-e2e-manifest.mjs quarantine
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { e2eTestKey } from './e2e-test-key.mjs';

const USAGE = `Usage:
  node scripts/check-e2e-manifest.mjs partition <shard-count> <full-list.json> <shard-list.json>...
  node scripts/check-e2e-manifest.mjs plan <shard-count> <full-list.json> <plan.json> <shard-list.json>...
  node scripts/check-e2e-manifest.mjs execution <expected-list.json> <actual-report.json>
  node scripts/check-e2e-manifest.mjs flaky <actual-report.json>
  node scripts/check-e2e-manifest.mjs quarantine`;

function readReport(path) {
	try {
		return JSON.parse(readFileSync(path, 'utf8'));
	} catch (error) {
		if (error?.code === 'ENOENT') {
			console.error(`Missing report ${path}`);
		} else {
			console.error(`Unreadable report ${path}: ${error.message}`);
		}
		process.exit(1);
	}
}

function collect(report) {
	const entries = [];
	let retried = 0;
	function walk(suites, path, parentFile) {
		for (const suite of suites ?? []) {
			const suitePath = [...path, suite.title ?? ''];
			const file = suite.file ?? parentFile;
			if (suite.specs) {
				for (const spec of suite.specs) {
					for (const test of spec.tests ?? []) {
						entries.push({
							key: e2eTestKey(spec, test, suitePath),
							test,
							location: {
								project: test.projectName ?? '',
								file: spec.file ?? file ?? '',
								line: spec.line ?? 0,
								title: spec.title ?? ''
							}
						});
						for (const result of test.results ?? []) {
							if ((result.retry ?? 0) > 0) retried += 1;
						}
					}
				}
			}
			walk(suite.suites, suitePath, file);
		}
	}
	walk(report.suites, [], undefined);
	return { entries, retried };
}

const QUARANTINE_LIMIT = 10;
const QUARANTINE_DAYS = 14;
const QUARANTINE_KEYS = [
	'project',
	'file',
	'line',
	'title',
	'issue',
	'owner',
	'platform',
	'shard',
	'signature',
	'added',
	'expires'
];
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
// The process.platform values of the runners.
const PLATFORMS = ['linux', 'darwin', 'win32'];
// A short signature such as "Error" matches every failure.
const SIGNATURE_LENGTH = 10;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

function parseDate(value) {
	if (typeof value !== 'string' || !DATE.test(value)) return null;
	const time = Date.parse(`${value}T00:00:00Z`);
	return Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value ? null : time;
}

// Accept a gate shard ("3/16") or a nightly slice ("webkit-2").
function isShard(value) {
	if (typeof value !== 'string') return false;
	const match = /^(\d+)\/(\d+)$/.exec(value);
	if (match) return Number(match[1]) >= 1 && Number(match[1]) <= Number(match[2]);
	return /^[a-z]+(?:-\d+)?$/.test(value);
}

// Read and validate the quarantine list. Any problem fails closed: a broken
// file must not hide a flaky test.
function readQuarantine(path) {
	let value;
	try {
		value = JSON.parse(readFileSync(path, 'utf8'));
	} catch (error) {
		return {
			entries: [],
			problems: [`Cannot read the flaky quarantine ${path}: ${error.message}`]
		};
	}
	if (!Array.isArray(value)) {
		return { entries: [], problems: [`The flaky quarantine ${path} must be a JSON array.`] };
	}
	const problems = [];
	if (value.length > QUARANTINE_LIMIT) {
		problems.push(
			`The flaky quarantine has ${value.length} entries; the limit is ${QUARANTINE_LIMIT}.`
		);
	}
	value.forEach((entry, index) => {
		const label = `Quarantine entry ${index + 1}`;
		if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
			problems.push(`${label} is not an object.`);
			return;
		}
		const unknown = Object.keys(entry).filter((key) => !QUARANTINE_KEYS.includes(key));
		if (unknown.length) problems.push(`${label} has unknown fields: ${unknown.join(', ')}.`);
		for (const key of ['project', 'file', 'title']) {
			if (typeof entry[key] !== 'string' || entry[key].trim() === '') {
				problems.push(`${label} needs a non-empty ${key}.`);
			}
		}
		if (!Number.isInteger(entry.line) || entry.line < 1) {
			problems.push(`${label} needs a positive integer line.`);
		}
		if (!Number.isInteger(entry.issue) || entry.issue < 1) {
			problems.push(`${label} needs the number of its open issue.`);
		}
		if (typeof entry.owner !== 'string' || !OWNER.test(entry.owner)) {
			problems.push(`${label} needs the GitHub login of its owner.`);
		}
		if (!PLATFORMS.includes(entry.platform)) {
			problems.push(`${label} needs a platform: ${PLATFORMS.join(', ')}.`);
		}
		if (!isShard(entry.shard)) {
			problems.push(`${label} needs the shard of the failure, such as 3/16 or webkit-2.`);
		}
		if (typeof entry.signature !== 'string' || entry.signature.trim().length < SIGNATURE_LENGTH) {
			problems.push(
				`${label} needs a failure signature of at least ${SIGNATURE_LENGTH} characters.`
			);
		}
		const added = parseDate(entry.added);
		const expires = parseDate(entry.expires);
		if (added === null || expires === null) {
			problems.push(`${label} needs added and expires dates as YYYY-MM-DD.`);
		} else if (expires < added || expires - added > QUARANTINE_DAYS * DAY_MS) {
			problems.push(`${label} must expire at most ${QUARANTINE_DAYS} days after it was added.`);
		}
	});
	return { entries: problems.length ? [] : value, problems };
}

function today() {
	const value = process.env.E2E_QUARANTINE_TODAY;
	if (value !== undefined) {
		const time = parseDate(value);
		if (time === null) {
			console.error(`E2E_QUARANTINE_TODAY must be YYYY-MM-DD, not ${value}.`);
			process.exit(2);
		}
		return time;
	}
	return parseDate(new Date().toISOString().slice(0, 10));
}

function quarantinePath() {
	return (
		process.env.E2E_FLAKY_QUARANTINE ??
		fileURLToPath(new URL('../e2e/flaky-quarantine.json', import.meta.url))
	);
}

/** Return the problem of each expired entry. */
function expiredProblems(entries) {
	const now = today();
	return entries
		.filter((entry) => parseDate(entry.expires) < now)
		.map(
			(entry) =>
				`Quarantine entry ${entry.project} ${entry.file}:${entry.line} expired on ${entry.expires} (issue #${entry.issue}). Fix the test or remove the entry.`
		);
}

function sameTest(entry, location, platform) {
	return (
		entry.project === location.project &&
		entry.file === location.file &&
		entry.line === location.line &&
		entry.title === location.title &&
		entry.platform === platform
	);
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;

// Return the complete error text of the first failed attempt.
function firstFailure(test) {
	const failed = (test.results ?? []).find(
		(result) => !['passed', 'skipped'].includes(result.status)
	);
	const messages = (failed?.errors ?? []).map((error) => error?.message);
	return [failed?.error?.message, ...messages]
		.filter((message) => typeof message === 'string')
		.join('\n')
		.replace(ANSI, '');
}

function markdownCell(value) {
	return String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function sliceName(report) {
	const partition = report.config?.metadata?.partition;
	return partition ? `${partition.shard}/${partition.count}` : process.env.E2E_SLICE || 'local';
}

// Count the tests that ran per browser project. A flaky test counts once.
function tallyOf(entries) {
	const projects = {};
	for (const { test, location } of entries) {
		const results = test.results ?? [];
		if (results.length === 0 || results.every((result) => result.status === 'skipped')) continue;
		const value = (projects[location.project] ??= { executed: 0, flaky: 0, failed: 0 });
		value.executed += 1;
		if (test.status === 'flaky') value.flaky += 1;
		if (test.status === 'unexpected') value.failed += 1;
	}
	return projects;
}

// Print every flaky test and fail on one that is not quarantined. Return the
// number of problems.
function flakyGate(report, entries) {
	const quarantine = readQuarantine(quarantinePath());
	const problems = [...quarantine.problems, ...expiredProblems(quarantine.entries)];
	const platform = report.config?.metadata?.environment?.platform ?? process.platform;
	const repository = process.env.GITHUB_REPOSITORY || 'ThomasCrouzet/deckmark';
	const rows = [];
	const names = [];
	for (const { test, location } of entries) {
		if (test.status !== 'flaky') continue;
		const where = `${location.file}:${location.line}`;
		const error = firstFailure(test);
		const reason =
			error
				.split('\n')[0]
				.replace(/^Error: /, '')
				.trim() || 'no error text';
		const listed = quarantine.entries.find((candidate) => sameTest(candidate, location, platform));
		const entry = listed && error.includes(listed.signature) ? listed : undefined;
		names.push(`${location.project} ${where} ${location.title}`);
		console.log(`FLAKY ${location.project} ${where} ${location.title}`);
		console.log(
			`DIAGNOSTIC RETRY ${location.project} ${where}: the first attempt failed (${reason}). The retry is evidence of a flake, not a pass.`
		);
		rows.push([
			location.project,
			where,
			location.title,
			reason,
			entry
				? `[#${entry.issue}](https://github.com/${repository}/issues/${entry.issue}), ${entry.owner}, expires ${entry.expires}`
				: 'not quarantined'
		]);
		if (listed && !entry) {
			problems.push(
				`Flaky test ${location.project} ${where} ${location.title} failed with another signature: ${error.split('\n')[0] || 'no error text'}. The quarantine entry of issue #${listed.issue} does not cover it.`
			);
		} else if (!entry) {
			problems.push(
				`Flaky test ${location.project} ${where} ${location.title} passed only on a retry and is not in e2e/flaky-quarantine.json.`
			);
		}
	}

	const slice = sliceName(report);
	const projects = tallyOf(entries);
	console.log(`E2E-TALLY ${JSON.stringify({ slice, projects, tests: names })}`);
	if (process.env.GITHUB_OUTPUT) {
		appendFileSync(process.env.GITHUB_OUTPUT, `flaky=${rows.length > 0}\n`);
	}
	if (process.env.GITHUB_STEP_SUMMARY) {
		const lines = [
			`### E2E reliability, shard ${slice}`,
			'',
			'| Browser | Executed | Flaky | Failed | Flake rate |',
			'| --- | ---: | ---: | ---: | ---: |',
			...Object.entries(projects).map(
				([name, value]) =>
					`| ${markdownCell(name)} | ${value.executed} | ${value.flaky} | ${value.failed} | ${((100 * value.flaky) / value.executed).toFixed(1)}% |`
			),
			''
		];
		if (rows.length) {
			lines.push(
				'#### Flaky tests (the retry is diagnostic, not a pass)',
				'',
				'| Project | Location | Title | First failure | Quarantine |',
				'| --- | --- | --- | --- | --- |',
				...rows.map((row) => `| ${row.map(markdownCell).join(' | ')} |`),
				''
			);
		}
		appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
	}
	for (const problem of problems) console.error(problem);
	return problems.length;
}

// Check the quarantine file alone. An entry must point at a test declaration of
// its spec, because a moved test makes the entry match nothing.
function checkQuarantine() {
	const path = quarantinePath();
	const { entries, problems } = readQuarantine(path);
	problems.push(...expiredProblems(entries));
	for (const entry of entries) {
		let line = '';
		try {
			line =
				readFileSync(join(dirname(path), entry.file), 'utf8').split('\n')[entry.line - 1] ?? '';
		} catch {
			// The message below covers a missing spec.
		}
		if (!/^\s*test\b/.test(line)) {
			problems.push(
				`Quarantine entry ${entry.project} ${entry.file}:${entry.line} does not point at a test declaration (issue #${entry.issue}).`
			);
		}
	}
	for (const problem of problems) console.error(problem);
	if (problems.length === 0) {
		console.log(`The flaky quarantine is valid. Active entries: ${entries.length}.`);
	}
	return problems.length === 0 ? 0 : 1;
}

function stoppedAtMaxFailures(report) {
	return (report.errors ?? []).some((error) =>
		/Testing stopped early after \d+ maximum allowed failures/.test(
			String(error?.message ?? '').replace(ANSI, '')
		)
	);
}

function countsFrom(entries) {
	const counts = new Map();
	for (const { key } of entries) counts.set(key, (counts.get(key) ?? 0) + 1);
	return counts;
}

function isListReport(entries) {
	return entries.every(({ test }) => (test.results ?? []).length === 0);
}

const DIGEST = /^[0-9a-f]{64}$/;

function testsDigest(keys) {
	return createHash('sha256')
		.update(JSON.stringify([...keys].sort()))
		.digest('hex');
}

// Return the partition identity of a report, or null when the run is local and
// unpartitioned. A present identity must be complete and well formed.
function partitionMetadata(report, label) {
	const partition = report.config?.metadata?.partition ?? null;
	if (partition === null) return null;
	if (typeof partition !== 'object' || Array.isArray(partition)) {
		console.error(`The partition metadata is malformed: ${label}.`);
		process.exit(1);
	}
	const problems = [];
	if (!Number.isInteger(partition.shard) || partition.shard < 1) {
		problems.push('shard must be a positive integer');
	}
	if (!Number.isInteger(partition.count) || partition.count < 1) {
		problems.push('count must be a positive integer');
	} else if (Number.isInteger(partition.shard) && partition.shard > partition.count) {
		problems.push('shard must not exceed count');
	}
	for (const field of ['partitionSha256', 'fullListSha256', 'testsSha256']) {
		if (typeof partition[field] !== 'string' || !DIGEST.test(partition[field])) {
			problems.push(`${field} must be a 64-character lowercase hex digest`);
		}
	}
	if (problems.length > 0) {
		console.error(`The partition metadata is malformed (${label}): ${problems.join('; ')}.`);
		process.exit(1);
	}
	return partition;
}

function effectiveInputs(report, { includeShard = true, includePartition = true } = {}) {
	const config = report.config ?? {};
	const metadata = config.metadata ?? {};
	return {
		version: config.version ?? null,
		rootDir: config.rootDir ?? null,
		grep: config.grep ?? null,
		grepInvert: config.grepInvert ?? null,
		...(includeShard ? { shard: config.shard ?? null } : {}),
		...(includePartition ? { partition: metadata.partition ?? null } : {}),
		workers: config.workers ?? null,
		projects: (config.projects ?? []).map((project) => ({
			name: project.name ?? null,
			testDir: project.testDir ?? null,
			testMatch: project.testMatch ?? null,
			testIgnore: project.testIgnore ?? null,
			use: project.use ?? null
		})),
		source: metadata.source ?? null,
		sourceTree: metadata.sourceTree ?? null,
		workingDiffSha256: metadata.workingDiffSha256 ?? null,
		untracked: metadata.untracked ?? [],
		environment: metadata.environment ?? null,
		nodeVersion: metadata.nodeVersion ?? null,
		prebuilt: metadata.prebuilt ?? null,
		repeatCommand: metadata.repeatCommand ?? null
	};
}

function requireSameInputs(expectedReport, actualReport, label) {
	const expected = effectiveInputs(expectedReport);
	const actual = effectiveInputs(actualReport);
	if (JSON.stringify(expected) === JSON.stringify(actual)) return;
	console.error(`Expected and actual reports used different effective inputs: ${label}.`);
	process.exit(1);
}

function reportDifferences(expected, actual) {
	const missing = [...expected.keys()].filter((key) => !actual.has(key));
	const extra = [...actual.keys()].filter((key) => !expected.has(key));
	const duplicated = [...actual.entries()].filter(([, count]) => count > 1);
	if (!missing.length && !extra.length && !duplicated.length) return;
	if (missing.length) console.error(`Missing tests (${missing.length}):\n${missing.join('\n')}`);
	if (extra.length) console.error(`Unexpected tests (${extra.length}):\n${extra.join('\n')}`);
	if (duplicated.length) {
		console.error(
			`Duplicate tests (${duplicated.length}):\n${duplicated.map(([key, count]) => `${count} x ${key}`).join('\n')}`
		);
	}
	process.exit(1);
}

const [mode, ...args] = process.argv.slice(2);

if (mode === 'partition') {
	const [declaredShards, expectedPath, ...actualPaths] = args;
	const shardCount = Number(declaredShards);
	if (
		!expectedPath ||
		actualPaths.length === 0 ||
		!Number.isInteger(shardCount) ||
		shardCount < 1
	) {
		console.error(USAGE);
		process.exit(2);
	}
	const fullReport = readReport(expectedPath);
	const expectedReport = collect(fullReport);
	if (!isListReport(expectedReport.entries)) {
		console.error('Partition requires a --list expected report, not an execution report.');
		process.exit(1);
	}
	if (fullReport.config?.shard) {
		console.error('The full expected list must not declare a shard.');
		process.exit(1);
	}
	const actualEntries = [];
	for (const actualPath of actualPaths) {
		const shardReport = readReport(actualPath);
		const report = collect(shardReport);
		if (!isListReport(report.entries)) {
			console.error(
				`Partition requires a list report for each shard, not an execution report: ${actualPath}`
			);
			process.exit(1);
		}
		const shard = shardReport.config?.shard;
		if (
			!shard ||
			shard.total !== shardCount ||
			!Number.isInteger(shard.current) ||
			shard.current < 1 ||
			shard.current > shardCount
		) {
			console.error(`Shard list ${actualPath} does not declare a shard in 1..${shardCount}.`);
			process.exit(1);
		}
		if (
			JSON.stringify(effectiveInputs(fullReport, { includeShard: false })) !==
			JSON.stringify(effectiveInputs(shardReport, { includeShard: false }))
		) {
			console.error(`Expected and actual reports used different effective inputs: ${actualPath}.`);
			process.exit(1);
		}
		actualEntries.push(...report.entries);
	}
	if (actualPaths.length !== shardCount) {
		console.error(
			`Shard count: expected ${shardCount} shard lists, received ${actualPaths.length}.`
		);
		process.exit(1);
	}
	if (expectedReport.entries.length === 0) {
		console.error('Expected test list is empty.');
		process.exit(1);
	}
	const expected = countsFrom(expectedReport.entries);
	const actual = countsFrom(actualEntries);
	reportDifferences(expected, actual);
	console.log(
		`Partition covers every expected test exactly once (${expected.size} tests) across ${shardCount} shard lists. No execution is claimed.`
	);
	process.exit(0);
}

if (mode === 'plan') {
	const [declaredShards, expectedPath, planPath, ...actualPaths] = args;
	const shardCount = Number(declaredShards);
	if (
		!expectedPath ||
		!planPath ||
		actualPaths.length === 0 ||
		!Number.isInteger(shardCount) ||
		shardCount < 1
	) {
		console.error(USAGE);
		process.exit(2);
	}
	const fullReport = readReport(expectedPath);
	const expectedReport = collect(fullReport);
	if (!isListReport(expectedReport.entries)) {
		console.error('Plan mode requires a --list full report.');
		process.exit(1);
	}
	if (fullReport.config?.shard) {
		console.error('The full expected list must not declare a shard.');
		process.exit(1);
	}
	const expectedKeys = [...countsFrom(expectedReport.entries).keys()].sort();
	const fullListSha256 = createHash('sha256').update(JSON.stringify(expectedKeys)).digest('hex');
	const plan = readReport(planPath);
	if (plan?.version !== 1 || plan.shardCount !== shardCount || !Array.isArray(plan.shards)) {
		console.error(`The plan does not declare ${shardCount} shards.`);
		process.exit(1);
	}
	if (plan.fullListSha256 !== fullListSha256) {
		console.error('The plan does not match the full test list hash.');
		process.exit(1);
	}
	if (plan.shards.length !== shardCount) {
		console.error(`The plan has ${plan.shards.length} shard entries, expected ${shardCount}.`);
		process.exit(1);
	}
	if (plan.shards.some((shard, index) => shard.shard !== index + 1)) {
		console.error('The plan shard entries are not ordered from 1 to the shard count.');
		process.exit(1);
	}
	const planHash = createHash('sha256')
		.update(
			JSON.stringify({
				version: plan.version,
				shardCount: plan.shardCount,
				fullListSha256: plan.fullListSha256,
				weightsSha256: plan.weightsSha256,
				shards: plan.shards.map((shard) => ({ shard: shard.shard, groups: shard.groups }))
			})
		)
		.digest('hex');
	if (plan.partitionSha256 !== planHash) {
		console.error('The plan partition hash does not match its shard groups.');
		process.exit(1);
	}
	const planKeys = plan.shards.flatMap((shard) => shard.tests ?? []);
	const planCounts = new Map();
	for (const key of planKeys) planCounts.set(key, (planCounts.get(key) ?? 0) + 1);
	reportDifferences(new Map(expectedKeys.map((key) => [key, 1])), planCounts);
	if (planKeys.length !== expectedKeys.length) {
		console.error('The plan does not cover the full test list exactly once.');
		process.exit(1);
	}
	if (actualPaths.length !== shardCount) {
		console.error(
			`Shard count: expected ${shardCount} shard lists, received ${actualPaths.length}.`
		);
		process.exit(1);
	}
	for (let index = 0; index < actualPaths.length; index += 1) {
		const actualPath = actualPaths[index];
		const shardReport = readReport(actualPath);
		const report = collect(shardReport);
		if (!isListReport(report.entries)) {
			console.error(`Plan mode requires a list report for each shard: ${actualPath}`);
			process.exit(1);
		}
		if (
			JSON.stringify(
				effectiveInputs(fullReport, { includeShard: false, includePartition: false })
			) !==
			JSON.stringify(effectiveInputs(shardReport, { includeShard: false, includePartition: false }))
		) {
			console.error(`Expected and actual reports used different effective inputs: ${actualPath}.`);
			process.exit(1);
		}
		const partition = partitionMetadata(shardReport, actualPath);
		const expectedShard = plan.shards[index];
		if (!partition) {
			console.error(`Shard list ${actualPath} has no partition metadata; the plan requires it.`);
			process.exit(1);
		}
		if (
			partition.shard !== expectedShard.shard ||
			partition.count !== shardCount ||
			partition.partitionSha256 !== plan.partitionSha256 ||
			partition.fullListSha256 !== plan.fullListSha256
		) {
			console.error(`Shard list ${actualPath} does not match the plan partition identity.`);
			process.exit(1);
		}
		if (partition.testsSha256 !== testsDigest(expectedShard.tests ?? [])) {
			console.error(`Shard list ${actualPath} does not match the planned shard test digest.`);
			process.exit(1);
		}
		const actualCounts = countsFrom(report.entries);
		const planned = new Map((expectedShard.tests ?? []).map((key) => [key, 1]));
		reportDifferences(planned, actualCounts);
	}
	console.log(
		`Plan partition covers every expected test exactly once (${expectedKeys.length} tests) across ${shardCount} shard lists. No execution is claimed.`
	);
	process.exit(0);
}

if (mode === 'execution') {
	const [expectedPath, actualPath] = args;
	if (!expectedPath || !actualPath || args.length !== 2) {
		console.error(USAGE);
		process.exit(2);
	}
	const expectedRaw = readReport(expectedPath);
	const expectedReport = collect(expectedRaw);
	if (!isListReport(expectedReport.entries)) {
		console.error('Execution requires a --list expected report.');
		process.exit(1);
	}
	const actualRaw = readReport(actualPath);
	const actualReport = collect(actualRaw);
	if (expectedReport.entries.length === 0) {
		console.error('Expected test list is empty.');
		process.exit(1);
	}
	const expectedBinding = partitionMetadata(expectedRaw, expectedPath);
	const actualBinding = partitionMetadata(actualRaw, actualPath);
	requireSameInputs(expectedRaw, actualRaw, actualPath);
	const expected = countsFrom(expectedReport.entries);
	const actual = countsFrom(actualReport.entries);
	if (expectedBinding && expectedBinding.testsSha256 !== testsDigest(expected.keys())) {
		console.error(
			'The expected list does not match the bound shard test digest. The --test-list selection differs from the planned shard.'
		);
		process.exit(1);
	}
	const flakyProblems = flakyGate(actualRaw, actualReport.entries);
	if (stoppedAtMaxFailures(actualRaw)) {
		const notRun = actualReport.entries.filter(({ test }) => (test.results ?? []).length === 0);
		console.error(
			`Playwright stopped after the first failure (maxFailures); ${notRun.length} tests did not run. Find the failed test above. The missing results below follow from that stop.`
		);
	}
	reportDifferences(expected, actual);
	if (actualBinding && actualBinding.testsSha256 !== testsDigest(actual.keys())) {
		console.error(
			'The actual results do not match the bound shard test digest. The executed selection differs from the planned shard.'
		);
		process.exit(1);
	}

	const notExecuted = [];
	const unexpectedSkips = [];
	const interrupted = [];
	let executed = 0;
	let justifiedSkips = 0;
	for (const { key, test } of actualReport.entries) {
		const results = test.results ?? [];
		if (results.length === 0) {
			notExecuted.push(key);
			continue;
		}
		if (results.some((result) => result.status === 'interrupted')) {
			interrupted.push(key);
			continue;
		}
		if (results.every((result) => result.status === 'skipped')) {
			const hasReason = (test.annotations ?? []).some(
				(annotation) =>
					annotation.type === 'skip' &&
					typeof annotation.description === 'string' &&
					annotation.description.trim().length > 0
			);
			if (test.expectedStatus === 'skipped' && hasReason) justifiedSkips += 1;
			else unexpectedSkips.push(key);
			continue;
		}
		executed += 1;
	}

	if (notExecuted.length) {
		console.error(`Not executed (${notExecuted.length}):\n${notExecuted.join('\n')}`);
	}
	if (unexpectedSkips.length) {
		console.error(`Unexpected skip (${unexpectedSkips.length}):\n${unexpectedSkips.join('\n')}`);
	}
	if (interrupted.length) {
		console.error(`Interrupted (${interrupted.length}):\n${interrupted.join('\n')}`);
	}
	if (executed === 0) {
		console.error('No test executed in this report; a --list report is not execution proof.');
	}
	if (
		notExecuted.length ||
		unexpectedSkips.length ||
		interrupted.length ||
		executed === 0 ||
		flakyProblems > 0
	) {
		process.exit(1);
	}
	const flaky = actualReport.entries.filter(({ test }) => test.status === 'flaky').length;
	console.log(
		`Execution report covers every expected test exactly once (${expected.size} tests). Executed: ${executed}. Justified skips: ${justifiedSkips}. Retried results: ${actualReport.retried}. Quarantined flaky tests: ${flaky}.`
	);
	process.exit(0);
}

if (mode === 'flaky') {
	if (args.length !== 1) {
		console.error(USAGE);
		process.exit(2);
	}
	const raw = readReport(args[0]);
	const { entries } = collect(raw);
	const problems = flakyGate(raw, entries);
	if (isListReport(entries)) {
		console.error('No test executed in this report.');
		process.exit(1);
	}
	process.exit(problems > 0 ? 1 : 0);
}

if (mode === 'quarantine') {
	if (args.length !== 0) {
		console.error(USAGE);
		process.exit(2);
	}
	process.exit(checkQuarantine());
}

console.error(USAGE);
process.exit(2);
