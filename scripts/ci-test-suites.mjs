#!/usr/bin/env node
// Node test suites of the CI gate, and the rule that selects them.
//
// PRODUCT_TESTS check the shipped manifest and the build evidence. They run on
// every pull request. META_TESTS check the CI, benchmark and release scripts.
// They run when an input of those scripts can have changed, on every event that
// is not a pull request, and each night. See docs/CI.md, "Contract test scope".
//
// Usage:
//   node scripts/ci-test-suites.mjs run <product|meta|all>
//   node scripts/ci-test-suites.mjs list <product|meta|all>
//   git diff --name-only -z ... | node scripts/ci-test-suites.mjs scope --event-name <event>
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const USAGE = `Usage:
  node scripts/ci-test-suites.mjs run|list <product|meta|all>
  node scripts/ci-test-suites.mjs scope --event-name <event> < <NUL-separated paths>`;

export const PRODUCT_TESTS = ['scripts/build-provenance.test.mjs', 'scripts/manifest-id.test.mjs'];

export const META_TESTS = [
	'scripts/benchmark-shared.test.mjs',
	'scripts/benchmark-modes.test.mjs',
	'scripts/benchmark-stress.test.mjs',
	'scripts/representative-audit.test.mjs',
	'scripts/check-e2e-manifest.test.mjs',
	'scripts/e2e-shards.test.mjs',
	'scripts/e2e-shard-weights.test.mjs',
	'scripts/ci-test-suites.test.mjs',
	'scripts/ci-report.test.mjs',
	'scripts/ci-tier.test.mjs',
	'scripts/ci-web-workflow.test.mjs',
	'scripts/ci-fail-fast.test.mjs',
	'scripts/ci-tree-proof.test.mjs',
	'scripts/ci-pr-override.test.mjs',
	'scripts/ci-pr-body-gate.test.mjs',
	'scripts/ci-commit-message.test.mjs',
	'.github/scripts/configure-ubuntu-apt.test.mjs',
	'scripts/ci-playwright-image.test.mjs',
	'scripts/ci-changes.test.mjs',
	'scripts/desktop-changes.test.mjs',
	'scripts/ci-security-scope.test.mjs',
	'scripts/ci-security-gitleaks.test.mjs',
	'scripts/ci-security-cargo-audit.test.mjs',
	'scripts/ci-security-workflow.test.mjs',
	'scripts/ci-cli-contract.test.mjs',
	'scripts/desktop-release-policy.test.mjs',
	'scripts/collect-desktop-assets.test.mjs',
	'scripts/desktop-disk-image.test.mjs',
	'scripts/desktop-release-orchestration.test.mjs',
	'scripts/ci-release-coordinator.test.mjs',
	'scripts/native-smoke-process.test.mjs'
];

// Tests that another workflow runs under its own path filter.
export const OWN_WORKFLOW_TESTS = { 'scripts/pack-cli.test.mjs': 'cli-package.yml' };

const SUITES = {
	product: PRODUCT_TESTS,
	meta: META_TESTS,
	all: [...PRODUCT_TESTS, ...META_TESTS]
};

// Paths that no contract test and no script under test reads. Every other path
// runs the contract tests, so a new directory cannot skip them.
const UNRELATED =
	/^(?:src\/|static\/|e2e\/|e2e-production\/|docs\/|(?:AGENTS|ARCHITECTURE|CHANGELOG|CODE_OF_CONDUCT|CONTRIBUTING|GOVERNANCE|SECURITY|SUPPORT)\.md$)/;
// Files under those paths that a contract test reads.
const CONTRACT_INPUTS = new Set([
	'docs/EDITIONS.md',
	'docs/USER_GUIDE.md',
	'e2e/flaky-quarantine.json'
]);

/** @param {string} path */
function isUnrelated(path) {
	// eslint-disable-next-line no-control-regex
	if (/[\\\u0000-\u001f\u007f]/.test(path)) return false;
	if (path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
		return false;
	}
	return UNRELATED.test(path) && !CONTRACT_INPUTS.has(path);
}

/** @param {string} eventName @param {string[]} paths */
export function contractScope(eventName, paths) {
	if (eventName !== 'pull_request') return { meta: 'run', reason: `event:${eventName}` };
	if (paths.length === 0) return { meta: 'run', reason: 'no-paths' };
	const inputs = paths.filter((path) => !isUnrelated(path));
	if (inputs.length > 0) return { meta: 'run', reason: `contract-inputs:${inputs.length}` };
	return { meta: 'skip', reason: `unrelated:${paths.length}` };
}

/**
 * Run the files one after the other. Several files start child processes and
 * workflow shell fragments, so they do not run in parallel.
 * @param {string[]} files
 */
export function runFiles(files) {
	const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...files], {
		stdio: 'inherit'
	});
	return result.status ?? 1;
}

function usage() {
	console.error(USAGE);
	return 2;
}

async function main(argv) {
	const [mode, value, extra] = argv;
	if (mode === 'scope') {
		if (value !== '--event-name' || !/^[a-z][a-z0-9_]*$/.test(extra ?? '') || argv.length !== 3) {
			return usage();
		}
		const chunks = [];
		if (extra === 'pull_request') for await (const chunk of process.stdin) chunks.push(chunk);
		const paths = Buffer.concat(chunks).toString('utf8').split('\0').filter(Boolean);
		const { meta, reason } = contractScope(extra, paths);
		process.stdout.write(`meta=${meta}\nreason=${reason}\n`);
		return 0;
	}
	if (!Object.hasOwn(SUITES, value ?? '') || argv.length !== 2) return usage();
	if (mode === 'list') {
		process.stdout.write(`${SUITES[value].join('\n')}\n`);
		return 0;
	}
	return mode === 'run' ? runFiles(SUITES[value]) : usage();
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
	process.exitCode = await main(process.argv.slice(2));
}
