#!/usr/bin/env node
// Gate the heavy CI jobs on the release-please override block of the pull
// request body. An invalid body starts no browser shard and no native job.
//
// The body is read from the GitHub API at run time, never from the event
// payload: a re-run keeps the old event, so only the API reports the current
// body after a correction. The body never reaches a shell script; this script
// reads it over HTTPS and passes it to checkOverride in memory.
//
// Classification, fail closed:
// - An event that is not pull_request (push, schedule, workflow_dispatch)
//   needs no body: valid, reason `event:<name>`. These runs do not change.
// - A release-please head branch (`release-please--*`) carries its own
//   generated body: valid, reason `release-please`. It stays exempt.
// - An API error, an unreadable body or a head that moved since the event:
//   invalid. A missing output can never select the cheap route.
// - A Dependabot head is not exempt. Its machine body has no block, so the
//   heavy jobs stay stopped and the reason names the resolution: fold the
//   update into a batch pull request, or add the generated block to the body.
//   Nothing writes to the pull request.
//
// Modes:
//   ci --output <file>  Append body_valid and body_reason to <file> (GITHUB_OUTPUT)
//                       and exit 0 always. Used by the cheap policy jobs.
//   check               Print the problems and exit 1 when the body is invalid.
//                       Used by the pr-body workflow.
//   local               Pre-push convenience check. Read the pushed refs from
//                       stdin, find the open pull request of each pushed branch
//                       and check its body against the pushed commits. Without
//                       stdin, check the current branch. Skip (exit 0) when there is no pull
//                       request, when it is a draft, when its base is not main,
//                       or when the API is unreachable: the local check never
//                       blocks on uncertainty. Exit 1 when the body is invalid
//                       and print the block to paste.
//
// Environment (ci, check): EVENT_NAME, PR_NUMBER, HEAD_REF, BASE_SHA, HEAD_SHA,
// REPOSITORY, GH_TOKEN (optional), GITHUB_API_URL (optional).
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { checkOverride, readCommits, renderOverride } from './ci-pr-override.mjs';

const RELEASE_PLEASE = /^release-please--/;
const DEPENDABOT_REF = /^dependabot\//;
const DEPENDABOT_LOGIN = /^dependabot\[bot\]$/;

/** @param {string} text @param {number} [limit] @returns {string} one line */
function oneLine(text, limit = 200) {
	return String(text ?? '')
		.replace(/\s*[\r\n]+\s*/g, ' | ')
		.slice(0, limit);
}

/**
 * Read one API path. Throws on a transport or HTTP error. A 4xx answer is
 * final; a transport error or a 5xx answer gets `retries` more attempts.
 * @param {string} base @param {string} token @param {string} path
 * @param {number} [retries]
 */
async function apiGet(base, token, path, retries = 0) {
	const response = await fetch(`${base}/${path}`, {
		headers: {
			accept: 'application/vnd.github+json',
			'x-github-api-version': '2022-11-28',
			...(token ? { authorization: `Bearer ${token}` } : {})
		},
		signal: AbortSignal.timeout(15000)
	}).catch((error) => {
		if (retries > 0) return null;
		throw error;
	});
	if (retries > 0 && (response === null || response.status >= 500)) {
		await sleep(2000);
		return apiGet(base, token, path, retries - 1);
	}
	if (!response.ok) throw new Error(`GET ${path}: HTTP ${response.status}`);
	return response.json();
}

/**
 * Classify the current body of one pull request.
 * @param {{
 *   eventName: string, prNumber: string, headRef: string, baseSha: string,
 *   headSha: string, repository: string, token: string, base: string,
 *   readRange?: (base: string, head: string) => { sha: string, message: string }[]
 * }} input
 * @returns {Promise<{ valid: boolean, reason: string, problems: string[] }>}
 */
export async function classifyBody(input) {
	const { eventName, headRef } = input;
	if (eventName !== 'pull_request') {
		return { valid: true, reason: `event:${eventName || 'unknown'}`, problems: [] };
	}
	if (RELEASE_PLEASE.test(headRef)) {
		return { valid: true, reason: 'release-please', problems: [] };
	}
	let pull;
	try {
		pull = await apiGet(
			input.base,
			input.token,
			`repos/${input.repository}/pulls/${input.prNumber}`,
			1
		);
	} catch (error) {
		return {
			valid: false,
			reason: `api-error: ${oneLine(error instanceof Error ? error.message : String(error))}`,
			problems: []
		};
	}
	const apiRef = pull?.head?.ref ?? '';
	if (RELEASE_PLEASE.test(apiRef)) {
		return { valid: true, reason: 'release-please', problems: [] };
	}
	const dependabot = DEPENDABOT_REF.test(apiRef) || DEPENDABOT_LOGIN.test(pull?.user?.login ?? '');
	if (input.headSha && pull?.head?.sha && pull.head.sha !== input.headSha) {
		return {
			valid: false,
			reason: 'head-moved: the pull request has a newer head; its own run judges that head',
			problems: []
		};
	}
	const body = typeof pull?.body === 'string' ? pull.body : '';
	let problems;
	try {
		const readRange = input.readRange ?? ((base, head) => readCommits(base, head));
		problems = checkOverride(body, readRange(input.baseSha, input.headSha));
	} catch (error) {
		return {
			valid: false,
			reason: `git-error: ${oneLine(error instanceof Error ? error.message : String(error))}`,
			problems: []
		};
	}
	if (problems.length === 0) {
		return { valid: true, reason: dependabot ? 'valid:dependabot' : 'valid', problems: [] };
	}
	const hint = dependabot
		? 'dependabot head: fold the update into a batch pull request, or add the generated block to the body; '
		: '';
	return {
		valid: false,
		reason: `invalid: ${hint}${oneLine(problems[0])}`,
		problems
	};
}

/** @param {string} file @param {string} valid @param {string} reason */
function writeOutputs(file, valid, reason) {
	appendFileSync(file, `body_valid=${valid}\nbody_reason=${oneLine(reason)}\n`);
}

function env(name) {
	return process.env[name] ?? '';
}

async function main(argv) {
	const [mode, ...rest] = argv;
	const base = (env('GITHUB_API_URL') || 'https://api.github.com').replace(/\/$/, '');
	const common = {
		eventName: env('EVENT_NAME'),
		prNumber: env('PR_NUMBER'),
		headRef: env('HEAD_REF'),
		baseSha: env('BASE_SHA'),
		headSha: env('HEAD_SHA'),
		repository: env('REPOSITORY'),
		token: env('GH_TOKEN'),
		base
	};
	if (mode === 'ci') {
		const output = rest[0] === '--output' ? rest[1] : '';
		if (!output) throw new Error('Usage: ci-pr-body-gate.mjs ci --output <file>');
		const result = await classifyBody(common);
		writeOutputs(output, result.valid ? 'true' : 'false', result.reason);
		for (const problem of result.problems) console.error(`::error::${oneLine(problem, 1000)}`);
		console.log(`pr-body gate: body_valid=${result.valid} (${result.reason})`);
		return 0;
	}
	if (mode === 'check') {
		const result = await classifyBody(common);
		for (const problem of result.problems) console.error(`::error::${oneLine(problem, 1000)}`);
		if (!result.valid) {
			console.error(`::error::${result.reason}`);
			return 1;
		}
		console.log(`The override block is valid (${result.reason}).`);
		return 0;
	}
	if (mode === 'local') return localMode(base);
	throw new Error('Usage: ci-pr-body-gate.mjs ci --output <file> | check | local');
}

/**
 * The pre-push convenience check. Never blocks on uncertainty: no pull
 * request, a draft, a base other than main, or an unreachable API all skip
 * with exit 0. The CI gate stays the enforcement.
 * @param {string} base
 */
async function localMode(base) {
	let targets = pushedBranches();
	if (targets === null) {
		try {
			const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
				encoding: 'utf8'
			}).trim();
			targets = branch === 'HEAD' ? [] : [{ branch, head: 'HEAD' }];
		} catch {
			targets = [];
		}
	}
	if (targets.length === 0) console.log('pr-body gate: skipped (no branch to check).');
	let status = 0;
	for (const target of targets) status = Math.max(status, await localCheck(base, target));
	return status;
}

/**
 * Read the pre-push lines "<local ref> <local sha> <remote ref> <remote sha>".
 * A deletion and a tag need no body.
 * @returns {{ branch: string, head: string }[] | null} null without any line
 */
function pushedBranches() {
	if (process.stdin.isTTY) return null;
	let text;
	try {
		text = readFileSync(0, 'utf8');
	} catch {
		return null;
	}
	const lines = text.split('\n').filter((line) => line.trim() !== '');
	if (lines.length === 0) return null;
	return lines.flatMap((line) => {
		const [, head = '', remoteRef = ''] = line.trim().split(/\s+/);
		if (!remoteRef.startsWith('refs/heads/') || !/^[0-9a-f]{40}$/.test(head)) return [];
		return /^0+$/.test(head) ? [] : [{ branch: remoteRef.slice('refs/heads/'.length), head }];
	});
}

/** @param {string} base @param {{ branch: string, head: string }} target */
async function localCheck(base, { branch, head }) {
	const skip = (reason) => {
		console.log(`pr-body gate: skipped (${reason}).`);
		return 0;
	};
	let remote;
	try {
		remote = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
	} catch {
		return skip('not a git work tree with an origin remote');
	}
	const match = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/.exec(remote);
	if (!match) return skip('origin is not a GitHub remote');
	const repository = match[1];
	const token = env('GH_TOKEN');
	let pulls;
	try {
		pulls = await apiGet(
			base,
			token,
			`repos/${repository}/pulls?state=open&head=${encodeURIComponent(`${repository.split('/')[0]}:${branch}`)}`
		);
	} catch (error) {
		return skip(
			`the API is unreachable: ${oneLine(error instanceof Error ? error.message : String(error))}`
		);
	}
	const pull = Array.isArray(pulls) ? pulls[0] : undefined;
	if (!pull) return skip('no open pull request for this branch');
	if (pull.draft) return skip('the pull request is a draft');
	if (pull.base?.ref !== 'main') return skip(`the pull request targets ${pull.base?.ref}`);
	let range = 'origin/main';
	try {
		execFileSync('git', ['cat-file', '-e', `${pull.base.sha}^{commit}`], { stdio: 'ignore' });
		range = pull.base.sha;
	} catch {
		try {
			execFileSync('git', ['cat-file', '-e', 'origin/main^{commit}'], { stdio: 'ignore' });
		} catch {
			return skip('neither the pull request base nor origin/main is available locally');
		}
	}
	let commits;
	try {
		commits = readCommits(range, head);
	} catch {
		return skip('the local commit range is unreadable');
	}
	const problems = checkOverride(typeof pull.body === 'string' ? pull.body : '', commits);
	if (problems.length === 0) {
		console.log('pr-body gate: the pull request body is valid for the pushed commits.');
		return 0;
	}
	console.error(
		'pr-body gate: the pull request body is invalid for the commits you are about to push:'
	);
	for (const problem of problems) console.error(`  - ${problem}`);
	console.error('\nPaste this block into the pull request body, then push again:');
	console.error(renderOverride(commits));
	console.error('To push anyway, use git push --no-verify. The CI gate still applies.');
	return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
	try {
		process.exitCode = await main(process.argv.slice(2));
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 2;
	}
}
