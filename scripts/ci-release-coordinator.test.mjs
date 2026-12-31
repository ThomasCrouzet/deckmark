// Release coordination for the Desktop workflow.
//
// The Desktop workflow no longer calls a second workflow that polls for its own
// push validation. One run owns validation, release creation, packaging and
// publication, and each downstream job reads the exact source identity from the
// previous job. These tests execute the coordinator command line. A routing or
// gate regression fails here before it reaches a release.

import assert from 'node:assert/strict';
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
	existsSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import test from 'node:test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'scripts', 'ci-release-coordinator.mjs');
const DESKTOP_WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'desktop.yml'), 'utf8');
const RELEASE_WORKFLOW = readFileSync(
	join(ROOT, '.github', 'workflows', 'release-please.yml'),
	'utf8'
);
const SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);

function run(args, options = {}) {
	return spawnSync(process.execPath, [CLI, ...args], {
		encoding: 'utf8',
		...options
	});
}

/** @param {string} directory */
function directory() {
	return mkdtempSync(join(tmpdir(), 'release-coordinator-'));
}

/**
 * Write the key=value lines that a workflow step appends to GITHUB_OUTPUT.
 * @param {string} text
 */
function parseOutputs(text) {
	/** @type {Record<string, string>} */
	const values = {};
	for (const line of text.split('\n')) {
		if (line.trim() === '') continue;
		const index = line.indexOf('=');
		assert.notEqual(index, -1, `unexpected output line: ${line}`);
		values[line.slice(0, index)] = line.slice(index + 1);
	}
	return values;
}

/** @param {string[]} args */
function planOutputs(args) {
	const result = run(['plan', ...args]);
	assert.equal(result.status, 0, result.stderr);
	return parseOutputs(result.stdout);
}

const PLAN_BASE = [
	'--event-name',
	'push',
	'--ref',
	'refs/heads/main',
	'--release-created',
	'true',
	'--tag-name',
	'v2.6.0',
	'--input-tag',
	'',
	'--packaging-only',
	'false',
	'--release-please-result',
	'success',
	'--validation-result',
	'success',
	'--resolve-result',
	'success',
	'--changes-result',
	'success',
	'--sha',
	SHA,
	'--run-sha',
	SHA,
	'--tag-sha',
	SHA,
	'--version',
	'2.6.0'
];

/**
 * Replace one flag value and keep the remaining arguments.
 * @param {string[]} args
 * @param {string} flag
 * @param {string} value
 */
function replaceFlag(args, flag, value) {
	const copy = [...args];
	const index = copy.indexOf(flag);
	assert.notEqual(index, -1, `missing flag ${flag}`);
	copy[index + 1] = value;
	return copy;
}

test('a release push builds and publishes the exact source commit', () => {
	const outputs = planOutputs(PLAN_BASE);
	assert.deepEqual(outputs, {
		build: 'true',
		publish: 'true',
		packaging: 'false',
		tag: 'v2.6.0',
		sha: SHA,
		reason: 'push:release'
	});
});

test('a push without a release and a schedule event build nothing', () => {
	const quiet = planOutputs(
		replaceFlag(replaceFlag(PLAN_BASE, '--release-created', ''), '--tag-name', '')
	);
	assert.equal(quiet.build, 'false');
	assert.equal(quiet.publish, 'false');
	assert.equal(quiet.reason, 'push:no-release');
});

test('the plan refuses a release that does not match the source', () => {
	for (const [args, pattern] of [
		[replaceFlag(PLAN_BASE, '--tag-name', 'v2.7.0'), /does not match the package version/],
		[replaceFlag(PLAN_BASE, '--tag-name', 'release-2.6.0'), /Invalid release tag/],
		[replaceFlag(PLAN_BASE, '--tag-sha', OTHER_SHA), /tag identifies a different commit/],
		[replaceFlag(PLAN_BASE, '--run-sha', OTHER_SHA), /run started from a different commit/],
		[replaceFlag(PLAN_BASE, '--validation-result', 'cancelled'), /validation is not successful/],
		[replaceFlag(PLAN_BASE, '--validation-result', ''), /validation is not successful/],
		[
			replaceFlag(PLAN_BASE, '--release-please-result', 'failure'),
			/release-please is not successful/
		],
		[replaceFlag(PLAN_BASE, '--changes-result', 'failure'), /change detection is not successful/],
		[replaceFlag(PLAN_BASE, '--resolve-result', 'skipped'), /source resolution was skipped/],
		[replaceFlag(PLAN_BASE, '--resolve-result', ''), /source resolution is not successful/],
		[
			replaceFlag(replaceFlag(PLAN_BASE, '--tag-name', ''), '--release-created', 'true'),
			/without a tag name/
		],
		[replaceFlag(PLAN_BASE, '--release-created', 'yes'), /release_created/],
		[replaceFlag(PLAN_BASE, '--event-name', 'pull_request'), /not a release event/],
		[replaceFlag(PLAN_BASE, '--ref', 'refs/heads/topic'), /outside main/],
		[replaceFlag(PLAN_BASE, '--sha', 'abc'), /Invalid source commit/]
	]) {
		const result = run(['plan', ...args]);
		assert.notEqual(result.status, 0, `accepted ${args.join(' ')}`);
		assert.match(result.stderr, /** @type {RegExp} */ (pattern));
	}
});

test('a manual dispatch keeps the release and packaging paths separate', () => {
	const dispatch = replaceFlag(
		replaceFlag(PLAN_BASE, '--event-name', 'workflow_dispatch'),
		'--release-created',
		''
	);

	const release = planOutputs(replaceFlag(dispatch, '--input-tag', 'v2.6.0'));
	assert.equal(release.build, 'true');
	assert.equal(release.publish, 'true');
	assert.equal(release.packaging, 'false');

	const packaging = planOutputs(replaceFlag(dispatch, '--packaging-only', 'true'));
	assert.equal(packaging.build, 'true');
	assert.equal(packaging.publish, 'false');
	assert.equal(packaging.packaging, 'true');
	assert.equal(packaging.tag, 'v2.6.0');

	const validation = planOutputs(replaceFlag(dispatch, '--validation-result', 'success'));
	assert.equal(validation.build, 'false');
	assert.equal(validation.reason, 'dispatch:validate');

	const contradiction = run([
		'plan',
		...replaceFlag(replaceFlag(dispatch, '--packaging-only', 'true'), '--input-tag', 'v2.6.0')
	]);
	assert.notEqual(contradiction.status, 0);
	assert.match(contradiction.stderr, /packaging-only run cannot publish/);

	const mismatch = run(['plan', ...replaceFlag(dispatch, '--input-tag', 'v2.5.0')]);
	assert.notEqual(mismatch.status, 0);
	assert.match(mismatch.stderr, /does not match the package version/);
});

test('the plan refuses an unsupported argument or a missing value', () => {
	const unknown = run(['plan', ...PLAN_BASE, '--publish', 'true']);
	assert.notEqual(unknown.status, 0);
	assert.match(unknown.stderr, /unknown argument/);

	const empty = run(['plan', ...replaceFlag(PLAN_BASE, '--version', '')]);
	assert.notEqual(empty.status, 0);
	assert.match(empty.stderr, /Invalid package version/);

	const missing = run(['plan', ...PLAN_BASE.slice(0, -1)]);
	assert.notEqual(missing.status, 0);
	assert.match(missing.stderr, /missing value for --version/);
});

/**
 * Run the validation gate with one environment.
 * @param {Record<string, string>} overrides
 */
function gate(overrides) {
	const env = {
		PATH: process.env.PATH,
		CHANGES_RESULT: 'success',
		VALIDATION_REQUIRED: 'true',
		FULL: 'true',
		TIER: 'full',
		RESOLVE_RESULT: 'success',
		VALIDATE_RESULT: 'success',
		NATIVE_SMOKE_RESULT: 'success',
		NATIVE_BENCHMARK_RESULT: 'success',
		WEB_BUILD_RESULT: 'success',
		WEB_BENCHMARK_RESULT: 'success',
		BODY_VALID: 'true',
		BODY_REASON: 'valid',
		...overrides
	};
	return run(['gate'], { env });
}

test('the validation gate accepts one full successful matrix', () => {
	const result = gate({});
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /Every required job succeeded/);
});

test('the validation gate accepts a path decision only when it is explicit', () => {
	const notRequired = gate({ VALIDATION_REQUIRED: 'false' });
	assert.equal(notRequired.status, 0, notRequired.stderr);
	assert.match(notRequired.stdout, /not required/);

	// A missing classifier output is not a path decision.
	const missing = gate({ VALIDATION_REQUIRED: '' });
	assert.notEqual(missing.status, 0);
	assert.match(missing.stderr, /VALIDATION_REQUIRED/);

	const failedClassifier = gate({ CHANGES_RESULT: 'failure' });
	assert.notEqual(failedClassifier.status, 0);
	assert.match(failedClassifier.stderr, /change detection failed/);

	const malformed = gate({ VALIDATION_REQUIRED: 'yes' });
	assert.notEqual(malformed.status, 0);
	assert.match(malformed.stderr, /VALIDATION_REQUIRED/);
});

test('the validation gate rejects a deferred, cancelled or incomplete matrix', () => {
	const draft = gate({ FULL: 'false', TIER: 'draft' });
	assert.notEqual(draft.status, 0);
	assert.match(draft.stderr, /not a pass/);

	const tier = gate({ TIER: '' });
	assert.notEqual(tier.status, 0);
	assert.match(tier.stderr, /not a pass/);

	for (const name of [
		'RESOLVE_RESULT',
		'VALIDATE_RESULT',
		'NATIVE_SMOKE_RESULT',
		'NATIVE_BENCHMARK_RESULT',
		'WEB_BUILD_RESULT',
		'WEB_BENCHMARK_RESULT'
	]) {
		for (const value of ['failure', 'cancelled', 'skipped', '']) {
			const result = gate({ [name]: value });
			assert.notEqual(result.status, 0, `${name}=${value} passed`);
			assert.match(result.stderr, new RegExp(name), `${name}=${value}`);
		}
	}
});

test('the validation gate accepts a proven main tree only with every job skipped', () => {
	const skipped = {
		VALIDATE_RESULT: 'skipped',
		NATIVE_SMOKE_RESULT: 'skipped',
		NATIVE_BENCHMARK_RESULT: 'skipped',
		WEB_BUILD_RESULT: 'skipped',
		WEB_BENCHMARK_RESULT: 'skipped'
	};
	const proof = { REUSE: 'true', PROOF_RUN: '45956635296', REPOSITORY: 'owner/repo' };
	const proven = gate({ ...proof, ...skipped });
	assert.equal(proven.status, 0, proven.stderr);
	assert.match(
		proven.stdout,
		/identical pull request tree: https:\/\/github\.com\/owner\/repo\/actions\/runs\/45956635296/
	);

	for (const value of ['', 'abc']) {
		const result = gate({ ...proof, ...skipped, PROOF_RUN: value });
		assert.notEqual(result.status, 0, `PROOF_RUN=${value}`);
		assert.match(result.stderr, /numeric PROOF_RUN/);
	}
	for (const name of Object.keys(skipped)) {
		for (const value of ['success', 'failure', 'cancelled', '']) {
			const result = gate({ ...proof, ...skipped, [name]: value });
			assert.notEqual(result.status, 0, `${name}=${value}`);
			assert.match(result.stderr, new RegExp(name));
		}
	}
	const unresolved = gate({ ...proof, ...skipped, RESOLVE_RESULT: 'skipped' });
	assert.notEqual(unresolved.status, 0);
	assert.match(unresolved.stderr, /RESOLVE_RESULT=skipped/);
	assert.notEqual(gate({ ...proof, ...skipped, CHANGES_RESULT: 'failure' }).status, 0);
	assert.notEqual(gate({ ...proof, ...skipped, TIER: 'draft', FULL: 'false' }).status, 0);
	assert.notEqual(gate({ ...proof, ...skipped, REUSE: 'yes' }).status, 0);
	// Without the proof the skipped matrix is incomplete.
	assert.notEqual(gate({ ...skipped }).status, 0);
});

test('the Desktop workflow skips validation only on a proven tree and still releases', () => {
	for (const job of [
		'validate-desktop',
		'web-build',
		'web-benchmark',
		'native-smoke',
		'native-benchmark'
	]) {
		assert.match(jobBlock(DESKTOP_WORKFLOW, job), /needs\.changes\.outputs\.reuse != 'true'/, job);
	}
	const changes = jobBlock(DESKTOP_WORKFLOW, 'changes');
	assert.match(changes, /scripts\/ci-tree-proof\.mjs .*--workflow desktop\.yml/);
	assert.match(changes, /pull-requests: read/);
	assert.doesNotMatch(changes, /: write/);
	const gateJob = jobBlock(DESKTOP_WORKFLOW, 'desktop-validation');
	assert.match(gateJob, /REUSE: \$\{\{ needs\.changes\.outputs\.reuse \}\}/);
	assert.match(gateJob, /PROOF_RUN: \$\{\{ needs\.changes\.outputs\.proof_run \}\}/);
	// The release chain reads the gate result, not the reuse flag, so a
	// proven release merge still builds the installers.
	for (const job of [
		'release-please',
		'plan-release',
		'build-desktop',
		'build-macos',
		'publish-desktop'
	]) {
		assert.doesNotMatch(jobBlock(DESKTOP_WORKFLOW, job), /outputs\.reuse/, job);
	}
});

/** Build a ustar entry for the test archive. */
function tarHeader(name, size) {
	const header = Buffer.alloc(512, 0);
	header.write(name, 0, 100, 'utf8');
	header.write('0000644\0', 100, 8);
	header.write('0000000\0', 108, 8);
	header.write('0000000\0', 116, 8);
	header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 12);
	header.write(`${Math.floor(0).toString(8).padStart(11, '0')}\0`, 136, 12);
	header.write('        ', 148, 8);
	header.write('0', 156, 1);
	header.write('ustar\0', 257, 6);
	header.write('00', 263, 2);
	let sum = 0;
	for (const byte of header) sum += byte;
	header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8);
	return header;
}

/**
 * Build a gzip tar archive from in-memory entries.
 * @param {{ name: string, data: string }[]} entries
 */
function tarGz(entries) {
	const blocks = [];
	for (const { name, data } of entries) {
		const payload = Buffer.from(data, 'utf8');
		blocks.push(tarHeader(name, payload.length), payload);
		const padding = (512 - (payload.length % 512)) % 512;
		if (padding) blocks.push(Buffer.alloc(padding, 0));
	}
	blocks.push(Buffer.alloc(1024, 0));
	return gzipSync(Buffer.concat(blocks));
}

/**
 * Build a stored zip archive from in-memory entries.
 * @param {{ name: string, data: string }[]} entries
 */
function storedZip(entries) {
	const local = [];
	const central = [];
	let offset = 0;
	for (const { name, data } of entries) {
		const payload = Buffer.from(data, 'utf8');
		const nameBuffer = Buffer.from(name, 'utf8');
		const header = Buffer.alloc(30);
		header.writeUInt32LE(0x04034b50, 0);
		header.writeUInt16LE(20, 4);
		header.writeUInt32LE(payload.length, 18);
		header.writeUInt32LE(payload.length, 22);
		header.writeUInt16LE(nameBuffer.length, 26);
		local.push(header, nameBuffer, payload);
		const entry = Buffer.alloc(46);
		entry.writeUInt32LE(0x02014b50, 0);
		entry.writeUInt16LE(20, 4);
		entry.writeUInt16LE(20, 6);
		entry.writeUInt32LE(payload.length, 20);
		entry.writeUInt32LE(payload.length, 24);
		entry.writeUInt16LE(nameBuffer.length, 28);
		entry.writeUInt32LE(offset, 42);
		central.push(Buffer.concat([entry, nameBuffer]));
		offset += header.length + nameBuffer.length + payload.length;
	}
	const centralBuffer = Buffer.concat(central);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(centralBuffer.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...local, centralBuffer, end]);
}

const VERSION = '2.6.0';

/** @param {string} platform @param {string} arch @param {string} [sha] */
function manifest(platform, arch, sha = SHA) {
	return JSON.stringify(
		{
			schema: 'deckmark-cli-install/1',
			version: VERSION,
			source: { gitSha: sha, dirty: false },
			runtime: { nodeVersion: '22.23.4', platform, arch },
			target: { platform, arch },
			files: {}
		},
		null,
		2
	);
}

const TARGETS = [
	{
		artifact: `deckmark-cli-${SHA}-linux-x64`,
		archive: `deckmark-cli-${VERSION}-linux-x64.tar.gz`,
		platform: 'linux',
		arch: 'x64'
	},
	{
		artifact: `deckmark-cli-${SHA}-win32-x64`,
		archive: `deckmark-cli-${VERSION}-windows-x64.zip`,
		platform: 'win32',
		arch: 'x64'
	},
	{
		artifact: `deckmark-cli-${SHA}-darwin-arm64`,
		archive: `deckmark-cli-${VERSION}-darwin-arm64.tar.gz`,
		platform: 'darwin',
		arch: 'arm64'
	}
];

const ARCHIVE_ROOT = `deckmark-cli-${VERSION}`;

/** @param {{ platform: string, arch: string }} target @param {string} os @param {{ gitSha?: string, dirty?: boolean, version?: string, target?: any }} [overrides] */
function buildTargetDirectory(root, target, os, overrides = {}) {
	const name = `${ARCHIVE_ROOT}-${os}-${target.arch}`;
	const build = JSON.parse(manifest(target.platform, target.arch, overrides.gitSha ?? SHA));
	if (overrides.dirty) build.source.dirty = true;
	if (overrides.version) build.version = overrides.version;
	if (overrides.target) build.target = overrides.target;
	const entries = [
		{ name: `${name}/deckmark-build.json`, data: `${JSON.stringify(build, null, 2)}\n` },
		{ name: `${name}/SHA256SUMS`, data: `${'f'.repeat(64)}  lib/deckmark.mjs\n` }
	];
	const targetDirectory = join(root, target.artifact);
	mkdirSync(targetDirectory, { recursive: true });
	const archiveName = target.archive;
	writeFileSync(
		join(targetDirectory, archiveName),
		target.platform === 'win32' ? storedZip(entries) : tarGz(entries)
	);
	return targetDirectory;
}

/** Build the three downloaded artifact directories. */
function cliFixture() {
	const root = directory();
	TARGETS.forEach((target, index) => {
		buildTargetDirectory(root, target, ['linux', 'windows', 'darwin'][index]);
	});
	return root;
}

let reportCounter = 0;

/** @param {string} root */
function verifyCli(root, extra = []) {
	reportCounter += 1;
	return run(
		[
			'verify-cli',
			'--dir',
			root,
			'--sha',
			SHA,
			'--version',
			VERSION,
			'--report',
			join(dirname(root), `cli-report-${reportCounter}.json`),
			...extra
		],
		{ env: { PATH: process.env.PATH } }
	);
}

test('the CLI deliverables must be the three exact-source archives', () => {
	const root = cliFixture();
	const result = verifyCli(root);
	assert.equal(result.status, 0, result.stderr);
	const report = JSON.parse(
		readFileSync(join(dirname(root), `cli-report-${reportCounter}.json`), 'utf8')
	);
	assert.equal(report.sha, SHA);
	assert.equal(report.version, VERSION);
	assert.equal(report.archives.length, 3);
	for (const archive of report.archives) {
		assert.match(archive.name, /^deckmark-cli-2\.6\.0-/);
		assert.match(archive.sha256, /^[a-f0-9]{64}$/);
	}
});

test('the CLI verifier refuses a missing, extra or foreign artifact', () => {
	const missingRoot = cliFixture();
	const removed = join(missingRoot, TARGETS[0].artifact);
	rmSync(removed, { recursive: true, force: true });
	const missing = verifyCli(missingRoot);
	assert.notEqual(missing.status, 0);
	assert.match(missing.stderr, /Missing CLI artifact/);

	const extraRoot = cliFixture();
	mkdirSync(join(extraRoot, `deckmark-cli-${SHA}-linux-arm64`));
	writeFileSync(
		join(
			extraRoot,
			`deckmark-cli-${SHA}-linux-arm64`,
			`deckmark-cli-${VERSION}-linux-arm64.tar.gz`
		),
		tarGz([{ name: 'placeholder', data: 'x' }])
	);
	const extra = verifyCli(extraRoot);
	assert.notEqual(extra.status, 0);
	assert.match(extra.stderr, /Unexpected CLI artifact/);

	const foreignRoot = cliFixture();
	const foreign = verifyCli(foreignRoot, ['--sha', OTHER_SHA]);
	assert.notEqual(foreign.status, 0);
	assert.match(foreign.stderr, /Missing CLI artifact/);
});

test('the CLI verifier refuses a wrong archive name or a foreign manifest', () => {
	const renamedRoot = cliFixture();
	const renamed = join(renamedRoot, TARGETS[1].artifact);
	renameSync(
		join(renamed, TARGETS[1].archive),
		join(renamed, `deckmark-cli-${VERSION}-windows-arm64.zip`)
	);
	const wrongName = verifyCli(renamedRoot);
	assert.notEqual(wrongName.status, 0);
	assert.match(wrongName.stderr, /Unexpected CLI archive/);

	const sourceRoot = cliFixture();
	buildTargetDirectory(sourceRoot, TARGETS[0], 'linux', { gitSha: OTHER_SHA });
	const wrongSource = verifyCli(sourceRoot);
	assert.notEqual(wrongSource.status, 0);
	assert.match(wrongSource.stderr, /different source commit/);

	const dirtyRoot = cliFixture();
	buildTargetDirectory(dirtyRoot, TARGETS[2], 'darwin', { dirty: true });
	const dirty = verifyCli(dirtyRoot);
	assert.notEqual(dirty.status, 0);
	assert.match(dirty.stderr, /dirty source tree/);

	const versionRoot = cliFixture();
	buildTargetDirectory(versionRoot, TARGETS[0], 'linux', { version: '2.5.0' });
	const wrongVersion = verifyCli(versionRoot);
	assert.notEqual(wrongVersion.status, 0);
	assert.match(wrongVersion.stderr, /different package version/);

	const targetRoot = cliFixture();
	buildTargetDirectory(targetRoot, TARGETS[0], 'linux', {
		target: { platform: 'linux', arch: 'arm64' }
	});
	const wrongTarget = verifyCli(targetRoot);
	assert.notEqual(wrongTarget.status, 0);
	assert.match(wrongTarget.stderr, /different target/);
});

test('the CLI verifier refuses an archive without its build manifest', () => {
	const root = cliFixture();
	const target = TARGETS[0];
	const targetDirectory = join(root, target.artifact);
	writeFileSync(
		join(targetDirectory, target.archive),
		tarGz([{ name: `${ARCHIVE_ROOT}-linux-x64/SHA256SUMS`, data: 'x\n' }])
	);
	const result = verifyCli(root);
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /no deckmark-build\.json/);
});

test('attach-cli adds the verified archives to release checksums', () => {
	const root = cliFixture();
	const release = mkdtempSync(join(tmpdir(), 'release-assets-'));
	mkdirSync(release, { recursive: true });
	const existing = `${'1'.repeat(64)}  deckmark_2.6.0_amd64.deb`;
	writeFileSync(join(release, 'SHA256SUMS'), `${existing}\n`);
	const result = run([
		'attach-cli',
		'--dir',
		root,
		'--sha',
		SHA,
		'--version',
		VERSION,
		'--release-dir',
		release
	]);
	assert.equal(result.status, 0, result.stderr);
	const lines = readFileSync(join(release, 'SHA256SUMS'), 'utf8').trim().split('\n');
	assert.equal(lines.length, 4);
	assert.equal(lines[0], existing);
	for (const target of TARGETS) {
		assert.ok(
			lines.some((line) => line.endsWith(`  ${target.archive}`)),
			target.archive
		);
		assert.ok(existsSync(join(release, target.archive)), target.archive);
	}
});

test('attach-cli refuses a bad checksum file, a listed archive or a second run', () => {
	const root = cliFixture();
	const release = mkdtempSync(join(tmpdir(), 'release-assets-'));
	mkdirSync(release, { recursive: true });
	const args = [
		'attach-cli',
		'--dir',
		root,
		'--sha',
		SHA,
		'--version',
		VERSION,
		'--release-dir',
		release
	];
	writeFileSync(join(release, 'SHA256SUMS'), 'not a checksum\n');
	const invalid = run(args);
	assert.notEqual(invalid.status, 0);
	assert.match(invalid.stderr, /Invalid checksum line/);

	writeFileSync(join(release, 'SHA256SUMS'), `${'1'.repeat(64)}  ${TARGETS[0].archive}\n`);
	const listed = run(args);
	assert.notEqual(listed.status, 0);
	assert.match(listed.stderr, /already lists/);

	writeFileSync(join(release, 'SHA256SUMS'), `${'1'.repeat(64)}  desktop.deb\n`);
	const first = run(args);
	assert.equal(first.status, 0, first.stderr);
	const second = run(args);
	assert.notEqual(second.status, 0);
	assert.match(second.stderr, /already lists/);
});

test('the coordinator refuses an unknown command and a missing directory', () => {
	const unknown = run(['publish']);
	assert.notEqual(unknown.status, 0);
	assert.match(unknown.stderr, /unknown command: publish/);

	const absent = verifyCli(join(directory(), 'absent'));
	assert.notEqual(absent.status, 0);
	assert.match(absent.stderr, /CLI artifact directory does not exist/);
});

/**
 * Collect the job block of one workflow.
 * @param {string} workflow
 * @param {string} job
 */
function jobBlock(workflow, job) {
	const lines = workflow.split('\n');
	const start = lines.findIndex((line) => line === `  ${job}:`);
	assert.notEqual(start, -1, `missing job ${job}`);
	let end = lines.length;
	for (let index = start + 1; index < lines.length; index += 1) {
		if (/^ {2}[a-zA-Z0-9_-]+:$/.test(lines[index])) {
			end = index;
			break;
		}
	}
	return lines.slice(start, end).join('\n');
}

/**
 * The six jobs after plan-release, in workflow order. These tests check the
 * explicit `!cancelled()` and `needs.*` conjunctions in their real conditions.
 * They do not model the GitHub scheduler or implicit status inheritance.
 */
const RELEASE_JOBS = [
	'build-desktop',
	'build-macos',
	'sign-macos',
	'verify-packaging',
	'publish-desktop',
	'update-homebrew-tap',
	'cli-package',
	'cli-verify'
];

/** Read the single-line `if:` expression of one job. */
function jobCondition(workflow, job) {
	const match = /^ {4}if: (.+)$/m.exec(jobBlock(workflow, job));
	assert.ok(match, `job ${job} has no condition`);
	return match[1].replace(/^\$\{\{|\}\}$/g, '').trim();
}

/** One accepted clause: a cancellation check or one needs comparison. */
const CONDITION_CLAUSE =
	/^needs\.([a-zA-Z0-9_-]+)\.(result|outputs\.([a-zA-Z0-9_-]+)) == '([^']*)'$/;

/**
 * Evaluate only the explicit `!cancelled()` and `needs.*` conjunctions in one
 * release condition. Any other predicate throws, so a rewrite cannot pass unread.
 * @param {string} expression
 * @param {{ cancelled: boolean, results: Record<string, string>, outputs: Record<string, Record<string, string>> }} state
 */
function conditionHolds(expression, { cancelled, results, outputs }) {
	const clauses = expression.split('&&').map((clause) => clause.trim());
	assert.ok(clauses.length > 0 && clauses.every(Boolean), `empty condition: ${expression}`);
	return clauses.every((clause) => {
		if (clause === '!cancelled()') return !cancelled;
		const match = CONDITION_CLAUSE.exec(clause);
		assert.ok(match, `unsupported condition clause: ${clause}`);
		const [, job, field, key, expected] = match;
		const actual = field === 'result' ? (results[job] ?? '') : (outputs[job]?.[key] ?? '');
		return actual === expected;
	});
}

/**
 * A successful push release. Callers override plan outputs or job results; an
 * `undefined` value removes it to model a missing output or result.
 */
function releaseState({ plan = {}, results = {} } = {}) {
	const outputs = {
		'plan-release': { build: 'true', publish: 'true', packaging: 'false', ...plan }
	};
	for (const [key, value] of Object.entries(plan)) {
		if (value === undefined) delete outputs['plan-release'][key];
	}
	const jobResults = Object.fromEntries(
		[
			'plan-release',
			'build-desktop',
			'build-macos',
			'sign-macos',
			'publish-desktop',
			'cli-package',
			'cli-verify'
		].map((job) => [job, 'success'])
	);
	for (const [job, value] of Object.entries(results)) {
		if (value === undefined) delete jobResults[job];
		else jobResults[job] = value;
	}
	return { cancelled: false, results: jobResults, outputs };
}

/** @param {string} job @param {ReturnType<typeof releaseState>} state */
function releaseJobRuns(job, state) {
	return conditionHolds(jobCondition(DESKTOP_WORKFLOW, job), state);
}

test('every release condition keeps its explicit cancellation and plan guard', () => {
	for (const job of RELEASE_JOBS) {
		const condition = jobCondition(DESKTOP_WORKFLOW, job);
		assert.match(condition, /^!cancelled\(\) &&/, `${job} lacks a cancellation guard`);
		assert.match(condition, /needs\.plan-release\.result == 'success'/);
	}
});

test('a missing or unsuccessful plan starts no downstream release job', () => {
	const cases = [
		{ results: { 'plan-release': undefined } },
		{ results: { 'plan-release': 'failure' } },
		{ results: { 'plan-release': 'skipped' } },
		{ results: { 'plan-release': 'cancelled' } },
		{ plan: { build: 'false' } },
		{ plan: { build: undefined } }
	];
	for (const input of cases) {
		assert.equal(releaseJobRuns('build-desktop', releaseState(input)), false);
	}
});

test('cancellation keeps every release job unstarted even with stored true outputs', () => {
	const state = releaseState();
	state.cancelled = true;
	for (const job of RELEASE_JOBS) assert.equal(releaseJobRuns(job, state), false, job);
});

test('a failed or missing build stops verification and publication', () => {
	for (const value of ['failure', undefined]) {
		const state = releaseState({ results: { 'build-desktop': value } });
		state.outputs['plan-release'].packaging = 'true';
		assert.equal(releaseJobRuns('verify-packaging', state), false, `build ${value}`);
		assert.equal(releaseJobRuns('publish-desktop', state), false, `build ${value}`);
	}
});

test('a failed or missing CLI package stops CLI verification', () => {
	for (const value of ['failure', undefined]) {
		const state = releaseState({ results: { 'cli-package': value } });
		assert.equal(releaseJobRuns('cli-verify', state), false, `cli-package ${value}`);
		assert.equal(releaseJobRuns('publish-desktop', state), false, `cli-package ${value}`);
	}
});

test('a failed or missing CLI verification stops publication', () => {
	for (const value of ['failure', 'skipped', 'cancelled', undefined]) {
		const state = releaseState({ results: { 'cli-verify': value } });
		assert.equal(releaseJobRuns('publish-desktop', state), false, `cli-verify ${value}`);
	}
});

test('a failed, missing or skipped signing job stops verification and publication', () => {
	for (const value of ['failure', 'skipped', 'cancelled', undefined]) {
		const state = releaseState({ results: { 'sign-macos': value } });
		state.outputs['plan-release'].packaging = 'true';
		assert.equal(releaseJobRuns('verify-packaging', state), false, `sign ${value}`);
		assert.equal(releaseJobRuns('publish-desktop', state), false, `sign ${value}`);
	}
});

test('the tap update runs only after a successful publication', () => {
	assert.equal(releaseJobRuns('update-homebrew-tap', releaseState()), true);
	for (const value of ['failure', 'skipped', 'cancelled', undefined]) {
		assert.equal(
			releaseJobRuns(
				'update-homebrew-tap',
				releaseState({ results: { 'publish-desktop': value } })
			),
			false,
			`publish ${value}`
		);
	}
	const packaging = releaseState({ plan: { publish: 'false', packaging: 'true' } });
	assert.equal(releaseJobRuns('update-homebrew-tap', packaging), false);
	// A pull request run has no plan, so neither new job can start there.
	const cancelled = releaseState();
	cancelled.cancelled = true;
	assert.equal(releaseJobRuns('sign-macos', cancelled), false);
	assert.equal(releaseJobRuns('update-homebrew-tap', cancelled), false);
});

test('a valid packaging run builds and verifies without publishing', () => {
	const state = releaseState({ plan: { publish: 'false', packaging: 'true' } });
	assert.equal(releaseJobRuns('build-desktop', state), true);
	assert.equal(releaseJobRuns('verify-packaging', state), true);
	assert.equal(releaseJobRuns('publish-desktop', state), false);
	assert.equal(releaseJobRuns('cli-package', state), false);
	assert.equal(releaseJobRuns('cli-verify', state), false);
});

test('a valid publish runs the build, publication and CLI chain', () => {
	const state = releaseState();
	assert.equal(releaseJobRuns('build-desktop', state), true);
	assert.equal(releaseJobRuns('verify-packaging', state), false);
	assert.equal(releaseJobRuns('publish-desktop', state), true);
	assert.equal(releaseJobRuns('cli-package', state), true);
	assert.equal(releaseJobRuns('cli-verify', state), true);
});

test('the Desktop workflow owns validation, release creation and publication', () => {
	for (const job of [
		'changes',
		'validate-desktop',
		'web-build',
		'web-benchmark',
		'native-smoke',
		'native-benchmark',
		'desktop-validation',
		'release-please',
		'plan-release',
		'build-desktop',
		'build-macos',
		'sign-macos',
		'verify-packaging',
		'publish-desktop',
		'update-homebrew-tap',
		'cli-package',
		'cli-verify'
	]) {
		assert.ok(jobBlock(DESKTOP_WORKFLOW, job), `missing job ${job}`);
	}

	// The polling job is gone and no workflow subscribes to another run.
	for (const workflow of [DESKTOP_WORKFLOW, RELEASE_WORKFLOW]) {
		assert.doesNotMatch(workflow, /gh run watch|await-desktop-validation|validation_run_id/);
		assert.doesNotMatch(workflow, /^\s*workflow_run:/m);
	}

	// The policy tests run in this workflow, so a broken route fails before
	// packaging.
	const changes = jobBlock(DESKTOP_WORKFLOW, 'changes');
	assert.match(
		changes,
		/node --test scripts\/desktop-release-orchestration\.test\.mjs scripts\/ci-release-coordinator\.test\.mjs/
	);

	const releaseJob = jobBlock(DESKTOP_WORKFLOW, 'release-please');
	assert.match(releaseJob, /googleapis\/release-please-action@[0-9a-f]{40}/);
	assert.match(releaseJob, /needs: desktop-validation/);
	// The same-tree proof skips the validation jobs on main. A skipped job in the
	// needs chain makes the implicit success() false, so the condition must start
	// with !cancelled() and test the gate result itself.
	assert.match(
		releaseJob,
		/if: \$\{\{ !cancelled\(\) && github\.event_name == 'push' && github\.ref == 'refs\/heads\/main' && needs\.desktop-validation\.result == 'success' \}\}/
	);
	assert.match(releaseJob, /contents: write/);
	assert.match(releaseJob, /pull-requests: write/);
	assert.match(releaseJob, /release_created: \$\{\{ steps\.release\.outputs\.release_created \}\}/);
	assert.match(releaseJob, /tag_name: \$\{\{ steps\.release\.outputs\.tag_name \}\}/);
	assert.match(releaseJob, /concurrency:\n\s+group: release-please/);

	const planJob = jobBlock(DESKTOP_WORKFLOW, 'plan-release');
	assert.match(planJob, /needs: \[changes, release-please, desktop-validation\]/);
	assert.match(planJob, /RESOLVE_RESULT: \$\{\{ needs\.changes\.outputs\.resolve \}\}/);
	assert.doesNotMatch(DESKTOP_WORKFLOW, /resolve-source/, 'the source identity lives in changes');
	assert.match(planJob, /node scripts\/ci-release-coordinator\.mjs plan/);
	assert.match(planJob, /build: \$\{\{ steps\.plan\.outputs\.build \}\}/);
	assert.match(planJob, /publish: \$\{\{ steps\.plan\.outputs\.publish \}\}/);
	assert.match(planJob, /packaging: \$\{\{ steps\.plan\.outputs\.packaging \}\}/);
	assert.match(planJob, /tag: \$\{\{ steps\.plan\.outputs\.tag \}\}/);
	assert.match(planJob, /sha: \$\{\{ steps\.plan\.outputs\.sha \}\}/);

	const gate = jobBlock(DESKTOP_WORKFLOW, 'desktop-validation');
	assert.match(gate, /name: desktop-validation/);
	assert.match(gate, /run: node scripts\/ci-release-coordinator\.mjs gate/);
	assert.doesNotMatch(gate, /VALIDATED_SHA/);

	for (const name of ['build-desktop', 'build-macos']) {
		const build = jobBlock(DESKTOP_WORKFLOW, name);
		assert.match(build, /needs: \[plan-release\]/);
		assert.match(build, /needs\.plan-release\.outputs\.build == 'true'/);
		assert.match(build, /ref: \$\{\{ needs\.plan-release\.outputs\.sha \}\}/);
		assert.match(build, /SOURCE_TAG: \$\{\{ needs\.plan-release\.outputs\.tag \}\}/);
	}

	const verify = jobBlock(DESKTOP_WORKFLOW, 'verify-packaging');
	assert.match(verify, /needs: \[plan-release, build-desktop, build-macos, sign-macos\]/);
	assert.match(verify, /needs\.build-macos\.result == 'success'/);
	assert.match(verify, /needs\.plan-release\.outputs\.packaging == 'true'/);

	const publish = jobBlock(DESKTOP_WORKFLOW, 'publish-desktop');
	assert.match(publish, /^ {4}name: publish-desktop$/m);
	assert.match(
		publish,
		/needs: \[plan-release, build-desktop, build-macos, sign-macos, cli-package, cli-verify\]/
	);
	assert.match(publish, /needs\.plan-release\.outputs\.publish == 'true'/);
	assert.match(publish, /needs\.cli-verify\.result == 'success'/);
	assert.match(publish, /node scripts\/ci-release-coordinator\.mjs attach-cli/);
	assert.match(publish, /pattern: deckmark-cli-\$\{\{ needs\.plan-release\.outputs\.sha \}\}-\*/);
	assert.match(publish, /--release-dir release-assets/);
	assert.match(publish, /SOURCE_TAG: \$\{\{ needs\.plan-release\.outputs\.tag \}\}/);
	assert.match(publish, /SOURCE_SHA: \$\{\{ needs\.plan-release\.outputs\.sha \}\}/);
	// Immutable old assets stay refused.
	assert.match(publish, /plan-upload/);
	assert.match(publish, /\*\.msi\|\*\.rpm/);
	// One release per version: the installers join the source release and the
	// workflow creates no second release and no prerelease.
	assert.doesNotMatch(publish, /gh release create/);
	assert.doesNotMatch(publish, /--prerelease/);
	assert.doesNotMatch(publish, /desktop-\$/, 'no desktop tag is derived');
	assert.match(publish, /verify-source/);
	assert.match(publish, /releases\/latest/);
	// The checksum file carries a keyless Sigstore signature, published beside
	// it and verified in this same job before any upload.
	assert.match(publish, /id-token: write/);
	assert.match(publish, /uses: sigstore\/cosign-installer@[0-9a-f]{40}/);
	assert.match(publish, /cosign-release: 'v[0-9.]+'/);
	assert.match(publish, /cosign sign-blob --yes --bundle SHA256SUMS\.sigstore\.json SHA256SUMS/);
	assert.match(publish, /cosign verify-blob/);
	assert.match(
		publish,
		/--certificate-oidc-issuer https:\/\/token\.actions\.githubusercontent\.com/
	);
	assert.match(publish, /--signature release-assets\/SHA256SUMS\.sigstore\.json/);
	// The signature comes first, then the provenance attestation covers every
	// published file, the bundle included.
	const signStep = publish.indexOf('Sign the checksum file');
	const attestStep = publish.indexOf('subject-path: release-assets/*');
	assert.ok(signStep !== -1 && attestStep !== -1 && signStep < attestStep);

	const cli = jobBlock(DESKTOP_WORKFLOW, 'cli-package');
	assert.match(cli, /uses: \.\/\.github\/workflows\/cli-package\.yml/);
	assert.match(cli, /needs\.plan-release\.outputs\.publish == 'true'/);

	const cliVerify = jobBlock(DESKTOP_WORKFLOW, 'cli-verify');
	assert.match(cliVerify, /needs: \[plan-release, cli-package\]/);
	assert.match(cliVerify, /run-id: \$\{\{ github\.run_id \}\}/);
	assert.match(cliVerify, /node scripts\/ci-release-coordinator\.mjs verify-cli/);
});

test('the plan resolves the tag commit from the release result and the input', () => {
	// A push run has no release_tag input. The tag that must be verified comes
	// from release-please, so a plan that reads only the input would fail every
	// real release.
	const planJob = jobBlock(DESKTOP_WORKFLOW, 'plan-release');
	assert.match(planJob, /tag_name="\$\{RELEASE_TAG_NAME:-\$RELEASE_TAG\}"/);
	assert.match(planJob, /git rev-parse "refs\/tags\/\$tag_name\^\{commit\}"/);
	assert.match(planJob, /--tag-sha "\$tag_sha"/);
});

test('the source command validates the tag and the run commit', () => {
	const base = ['source', '--sha', SHA, '--run-sha', SHA, '--version', '2.6.0'];
	const plain = run([...base, '--tag', '']);
	assert.equal(plain.status, 0, plain.stderr);
	assert.match(plain.stdout, /has no release tag/);

	const tagged = run([...base, '--tag', 'v2.6.0', '--tag-sha', SHA]);
	assert.equal(tagged.status, 0, tagged.stderr);
	assert.match(tagged.stdout, /matches v2\.6\.0/);

	const missingTagSha = run([...base, '--tag', 'v2.6.0']);
	assert.notEqual(missingTagSha.status, 0);
	assert.match(missingTagSha.stderr, /--tag-sha is required/);

	const wrongTag = run([...base, '--tag', 'v2.5.0', '--tag-sha', SHA]);
	assert.notEqual(wrongTag.status, 0);
	assert.match(wrongTag.stderr, /does not match the package version/);

	const wrongCommit = run([...base, '--tag', 'v2.6.0', '--tag-sha', OTHER_SHA]);
	assert.notEqual(wrongCommit.status, 0);
	assert.match(wrongCommit.stderr, /tag identifies a different commit/);

	const foreignRun = run([
		'source',
		'--tag',
		'',
		'--sha',
		SHA,
		'--run-sha',
		OTHER_SHA,
		'--version',
		'2.6.0'
	]);
	assert.notEqual(foreignRun.status, 0);
	assert.match(foreignRun.stderr, /run started from a different commit/);
});

test('the validation matrix keeps its existing job names and inputs', () => {
	const validate = jobBlock(DESKTOP_WORKFLOW, 'validate-desktop');
	assert.match(validate, /platform: \[ubuntu-24\.04, windows-2022, macos-15\]/);
	for (const job of ['native-smoke', 'native-benchmark']) {
		assert.match(
			jobBlock(DESKTOP_WORKFLOW, job),
			/platform: \[ubuntu-24\.04, windows-2022, macos-15\]/,
			job
		);
	}
	// The cached Rust dependency audit stays in the Rust matrix.
	assert.match(validate, /cargo-audit/);
	assert.match(validate, /--deny unsound/);
	// The required aggregate still requires every matrix result.
	const gate = jobBlock(DESKTOP_WORKFLOW, 'desktop-validation');
	assert.match(gate, /VALIDATE_RESULT/);
	assert.match(gate, /NATIVE_SMOKE_RESULT/);
	assert.match(gate, /NATIVE_BENCHMARK_RESULT/);
	assert.match(gate, /WEB_BENCHMARK_RESULT/);
});

test('the release caller explicitly requests CLI archives', () => {
	const cli = jobBlock(DESKTOP_WORKFLOW, 'cli-package');
	assert.match(cli, /with:\n\s+upload_build_artifacts: true/);
});

test('publication reads asset digests from REST and cannot overwrite existing bytes', () => {
	const publish = jobBlock(DESKTOP_WORKFLOW, 'publish-desktop');
	assert.doesNotMatch(publish, /--clobber/);
	assert.match(publish, /gh api "repos\/\$GH_REPO\/releases\/tags\/\$SOURCE_TAG"/);
	assert.match(publish, /assets: \.assets/);
	// Uploads address the source release that release-please created.
	assert.match(publish, /gh release upload "\$SOURCE_TAG"/);
	assert.doesNotMatch(publish, /gh release upload "\$DESKTOP_TAG"/);
});

test('the standalone release workflow keeps only manual release management', () => {
	assert.equal(
		(RELEASE_WORKFLOW.match(/group: release-please/g) ?? []).length,
		1,
		'a workflow and its job must not acquire the same concurrency group'
	);
	assert.doesNotMatch(RELEASE_WORKFLOW, /^\s*push:/m);
	assert.match(RELEASE_WORKFLOW, /^on:\n {2}workflow_dispatch:/m);
	assert.doesNotMatch(RELEASE_WORKFLOW, /uses: \.\/\.github\/workflows\/desktop\.yml/);
	assert.match(RELEASE_WORKFLOW, /concurrency:\n {2}group: release-please/);
	assert.match(RELEASE_WORKFLOW, /googleapis\/release-please-action@[0-9a-f]{40}/);
});
