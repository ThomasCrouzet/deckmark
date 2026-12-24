#!/usr/bin/env node
// Report the cost of a CI run in the job summary.
//
// The report is information, not a gate. An API error prints a warning and
// exits 0. It reads job metadata of this repository with the GitHub CLI and
// writes only to the job summary.
//
// Usage:
//   node scripts/ci-report.mjs cost --repo <owner/name> --run <run id>
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const USAGE = 'Usage: node scripts/ci-report.mjs cost --repo <owner/name> --run <run id>';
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

/** @param {any[]} jobs */
export function renderCost(jobs) {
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
	const elapsed = done.length
		? (Math.max(...done.map((job) => Date.parse(job.completed_at))) -
				Math.min(...done.map((job) => Date.parse(job.started_at)))) /
			60_000
		: 0;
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
	if (mode !== 'cost') throw new UsageError(USAGE);
	const options = parseOptions(rest, { repo: REPO, run: /^\d+$/ });
	publish(renderCost(readJobs(options.repo, options.run)));
} catch (error) {
	const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
	if (error instanceof UsageError) {
		console.error(message);
		process.exitCode = 2;
	} else {
		console.log(`::warning::ci-report: ${message}`);
	}
}
