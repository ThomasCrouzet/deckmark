#!/usr/bin/env node
// Report the cost of one CI run, or the flake rate and the duration of the
// newest runs, in the job summary.
//
// The report is information, not a gate. An API error prints a warning and
// exits 0. It reads job metadata of this repository with the GitHub CLI and
// writes only to the job summary.
//
// Usage:
//   node scripts/ci-report.mjs cost --repo <owner/name> --run <run id>
//   node scripts/ci-report.mjs trend --repo <owner/name> --runs <1 to 50>
// The trend reads the E2E-TALLY line that scripts/check-e2e-manifest.mjs prints
// in each shard log.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const USAGE = `Usage:
  node scripts/ci-report.mjs cost --repo <owner/name> --run <run id>
  node scripts/ci-report.mjs trend --repo <owner/name> --runs <1 to 50>`;
// The steps that show what the two Node test suites cost.
const REPORTED_STEPS = ['Isolated failure tests', 'CI contract tests'];

class UsageError extends Error {}

/** @param {string} path */
function api(path) {
	return execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

/** @param {{ started_at?: string | null, completed_at?: string | null }} value */
function minutes(value) {
	const time = Date.parse(value.completed_at ?? '') - Date.parse(value.started_at ?? '');
	return Number.isFinite(time) ? Math.max(0, time) / 60_000 : 0;
}

/** @param {string} repo @param {string} run */
function readJobs(repo, run) {
	const jobs = [];
	for (let page = 1; ; page += 1) {
		const suffix = page === 1 ? '' : `&page=${page}`;
		const value = JSON.parse(
			api(`repos/${repo}/actions/runs/${run}/jobs?filter=latest&per_page=100${suffix}`)
		);
		jobs.push(...value.jobs);
		if (value.jobs.length < 100) return jobs;
	}
}

/** @param {any[]} jobs */
function finished(jobs) {
	return jobs.filter(
		(job) => job.completed_at && job.conclusion !== 'skipped' && job.name !== 'ci-cost'
	);
}

/** @param {any[]} done */
function elapsedMinutes(done) {
	if (done.length === 0) return 0;
	const end = Math.max(...done.map((job) => Date.parse(job.completed_at)));
	return (end - Math.min(...done.map((job) => Date.parse(job.started_at)))) / 60_000;
}

/** @param {any[]} jobs */
function renderCost(jobs) {
	const done = finished(jobs);
	/** @type {Map<string, number[]>} */
	const groups = new Map();
	for (const job of done) {
		const name = job.name.replace(/ \(.*\)$/, '');
		groups.set(name, [...(groups.get(name) ?? []), minutes(job)]);
	}
	const rows = [...groups]
		.map(([name, values]) => ({
			name,
			count: values.length,
			total: values.reduce((sum, value) => sum + value, 0),
			longest: Math.max(...values)
		}))
		.sort((left, right) => right.total - left.total || left.name.localeCompare(right.name));
	const elapsed = elapsedMinutes(done);
	const total = rows.reduce((sum, row) => sum + row.total, 0);
	const steps = done
		.flatMap((job) => job.steps ?? [])
		.filter((step) => REPORTED_STEPS.includes(step.name) && step.conclusion !== 'skipped')
		.map((step) => `- ${step.name}: ${minutes(step).toFixed(1)} min`);
	return [
		'### CI cost',
		'',
		`Elapsed: ${elapsed.toFixed(1)} min. Runner time: ${total.toFixed(1)} job-minutes in ${done.length} jobs.`,
		'',
		'| Job | Runs | Total min | Longest min |',
		'| --- | ---: | ---: | ---: |',
		...rows.map(
			(row) =>
				`| \`${row.name}\` | ${row.count} | ${row.total.toFixed(1)} | ${row.longest.toFixed(1)} |`
		),
		'',
		...steps,
		''
	].join('\n');
}

/** @typedef {{ executed: number, flaky: number, failed: number }} Counts */

/**
 * Read the last tally line of a job log, or null when it is missing or invalid.
 * @param {string} log
 * @returns {{ slice: string, projects: Record<string, Counts>, tests: string[] } | null}
 */
function readTally(log) {
	const line = log
		.split('\n')
		.filter((value) => /^(?:\S+Z )?E2E-TALLY \{/.test(value))
		.at(-1);
	if (!line) return null;
	try {
		const value = JSON.parse(line.slice(line.indexOf('{')));
		const counts = Object.values(value.projects);
		const valid =
			typeof value.slice === 'string' &&
			Array.isArray(value.tests) &&
			counts.every((count) =>
				[count.executed, count.flaky, count.failed].every((n) => Number.isInteger(n) && n >= 0)
			);
		return valid ? value : null;
	} catch {
		return null;
	}
}

/** @param {number[]} values */
function median(values) {
	const sorted = [...values].sort((left, right) => left - right);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** @param {Map<string, Counts>} map @param {string} key @param {Counts} counts */
function add(map, key, counts) {
	const value = map.get(key) ?? { executed: 0, flaky: 0, failed: 0 };
	value.executed += counts.executed;
	value.flaky += counts.flaky;
	value.failed += counts.failed;
	map.set(key, value);
}

const cell = (/** @type {unknown} */ value) =>
	String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');

/** @param {string} label @param {Map<string, Counts>} map */
function rateTable(label, map) {
	const rows = [...map].sort(([left], [right]) =>
		left.localeCompare(right, 'en', { numeric: true })
	);
	return [
		`| ${label} | Executed | Flaky | Failed | Flake rate |`,
		'| --- | ---: | ---: | ---: | ---: |',
		...rows.map(([name, value]) => {
			const rate = value.executed ? (100 * value.flaky) / value.executed : 0;
			return `| ${cell(name)} | ${value.executed} | ${value.flaky} | ${value.failed} | ${rate.toFixed(1)}% |`;
		}),
		''
	];
}

// The workflows of the trend, and the jobs of each one that print a tally.
const TREND_WORKFLOWS = [
	{ file: 'deploy.yml', scope: 'gate', shard: /^e2e-shard \(\d+\)$/ },
	{ file: 'e2e-nightly.yml', scope: 'nightly', shard: /^e2e \(.+\)$/ },
	{ file: 'desktop.yml', scope: '', shard: null }
];

/** @param {string} repo @param {string} count */
function renderTrend(repo, count) {
	const browsers = new Map();
	const shards = new Map();
	/** @type {Map<string, number>} */
	const tests = new Map();
	const durations = [];
	let missing = 0;
	for (const { file, scope, shard } of TREND_WORKFLOWS) {
		const runs = JSON.parse(
			api(`repos/${repo}/actions/workflows/${file}/runs?status=completed&per_page=${count}`)
		).workflow_runs;
		const elapsed = [];
		const total = [];
		for (const run of runs) {
			const done = finished(readJobs(repo, String(run.id)));
			if (done.length === 0) continue;
			elapsed.push(elapsedMinutes(done));
			total.push(done.reduce((sum, job) => sum + minutes(job), 0));
			for (const job of shard ? done : []) {
				if (!shard?.test(job.name) || !['success', 'failure'].includes(job.conclusion)) continue;
				let tally = null;
				try {
					tally = readTally(api(`repos/${repo}/actions/jobs/${job.id}/logs`));
				} catch {
					// An expired or missing log counts as a missing tally.
				}
				if (!tally) {
					missing += 1;
					continue;
				}
				for (const [project, counts] of Object.entries(tally.projects)) {
					add(browsers, project, counts);
					add(shards, `${scope} ${tally.slice}`, counts);
				}
				for (const name of tally.tests) tests.set(name, (tests.get(name) ?? 0) + 1);
			}
		}
		if (elapsed.length) {
			durations.push(
				`| \`${file}\` | ${elapsed.length} | ${median(elapsed).toFixed(1)} | ${median(total).toFixed(1)} |`
			);
		}
	}
	const flaky = [...tests].sort((left, right) => right[1] - left[1]).slice(0, 20);
	return [
		`### E2E flake rate, newest ${count} completed runs per workflow`,
		'',
		'A flaky test failed first and passed on its retry. A cancelled shard is not counted.',
		`${missing} shard log${missing === 1 ? '' : 's'} had no usable tally.`,
		'',
		...rateTable('Browser', browsers),
		...rateTable('Shard', shards),
		...(flaky.length
			? [
					'| Times flaky | Test |',
					'| ---: | --- |',
					...flaky.map(([name, times]) => `| ${times} | ${cell(name)} |`),
					''
				]
			: []),
		'### CI duration',
		'',
		'| Workflow | Runs | Median elapsed min | Median job-minutes |',
		'| --- | ---: | ---: | ---: |',
		...durations,
		''
	].join('\n');
}

/** @param {string} text */
function publish(text) {
	console.log(text);
	if (process.env.GITHUB_STEP_SUMMARY) {
		appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
	}
}

/** @param {string[]} argv @param {Record<string, RegExp>} expected */
function parseOptions(argv, expected) {
	/** @type {Record<string, string>} */
	const options = {};
	for (let index = 0; index < argv.length; index += 2) {
		const name = argv[index]?.replace(/^--/, '');
		if (!Object.hasOwn(expected, name) || !expected[name].test(argv[index + 1] ?? '')) {
			throw new UsageError(USAGE);
		}
		options[name] = argv[index + 1];
	}
	if (Object.keys(expected).some((name) => options[name] === undefined)) {
		throw new UsageError(USAGE);
	}
	return options;
}

const REPO = /^[\w.-]+\/[\w.-]+$/;

try {
	const [mode, ...rest] = process.argv.slice(2);
	if (mode === 'cost') {
		const options = parseOptions(rest, { repo: REPO, run: /^\d+$/ });
		publish(renderCost(readJobs(options.repo, options.run)));
	} else if (mode === 'trend') {
		const options = parseOptions(rest, { repo: REPO, runs: /^(?:[1-9]|[1-4]\d|50)$/ });
		publish(renderTrend(options.repo, options.runs));
	} else {
		throw new UsageError(USAGE);
	}
} catch (error) {
	const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
	if (error instanceof UsageError) {
		console.error(error.message);
		process.exitCode = 2;
	} else {
		console.log(`::warning::ci-report: ${message}`);
	}
}
