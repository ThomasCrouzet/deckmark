import assert from 'node:assert/strict';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test, { afterEach } from 'node:test';

// Run the real "Build the disk image" step of the sign-macos job with fake
// macOS commands. The job runs no repository script, so the retry lives in the
// workflow and this file is its only test. The failure risks are in
// docs/TESTING.md, "Disk image retry".
const { load } = await import('js-yaml');
const workflow = load(
	readFileSync(new URL('../.github/workflows/desktop.yml', import.meta.url), 'utf8')
);
const steps = workflow.jobs['sign-macos'].steps;
const step = steps.find((value) => value.name === 'Build the disk image');
const BUSY = 'hdiutil: create failed - Resource busy';
const roots = [];
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// Each line of the plan is the result of one `hdiutil create` call: "ok",
// "silent" (exit 0 without an image), or "<exit code> <message>".
const HDIUTIL = `#!/usr/bin/env bash
echo "$*" >> "$STUB/hdiutil.calls"
[ "$1" = create ] || exit 64
image="\${!#}"
[ ! -e "$image" ] || echo "$image" >> "$STUB/leftover"
count=$(wc -l < "$STUB/hdiutil.calls")
line=$(sed -n "\${count}p" "$STUB/plan")
case "$line" in
  ok) echo image > "$image"; echo "created: $image" ;;
  silent) ;;
  *) echo partial > "$image"; echo "\${line#* }" >&2; exit "\${line%% *}" ;;
esac
`;

function buildImage(plan) {
	const root = mkdtempSync(join(tmpdir(), 'deckmark-dmg-'));
	roots.push(root);
	const bin = join(root, 'bin');
	mkdirSync(bin);
	for (const [name, body] of [
		['hdiutil', HDIUTIL],
		['ditto', '#!/usr/bin/env bash\necho "$*" >> "$STUB/ditto.calls"\ncp -R "$1" "$2"\n'],
		['sleep', '#!/usr/bin/env bash\necho "$1" >> "$STUB/sleep.calls"\n']
	]) {
		writeFileSync(join(bin, name), body);
		chmodSync(join(bin, name), 0o755);
	}
	mkdirSync(join(root, 'signed', 'DeckMark.app'), { recursive: true });
	mkdirSync(join(root, 'unsigned'));
	mkdirSync(join(root, 'runner-temp'));
	writeFileSync(join(root, 'unsigned', 'desktop-source.json'), '{"version":"4.0.1"}');
	writeFileSync(join(root, 'plan'), `${plan.join('\n')}\n`);
	const result = spawnSync('bash', ['--noprofile', '--norc', '-e', '-c', step.run], {
		cwd: root,
		encoding: 'utf8',
		env: {
			...process.env,
			PATH: `${bin}:${process.env.PATH}`,
			STUB: root,
			RUNNER_TEMP: join(root, 'runner-temp')
		},
		timeout: 20_000
	});
	const lines = (name) =>
		existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8').trim().split('\n') : [];
	return {
		status: result.status,
		output: `${result.stdout}${result.stderr}`,
		creates: lines('hdiutil.calls'),
		sleeps: lines('sleep.calls').map(Number),
		copies: lines('ditto.calls').length,
		leftover: lines('leftover'),
		published: existsSync(join(root, 'out', 'DeckMark_4.0.1_aarch64.dmg')),
		log: lines('runner-temp/hdiutil.log').join('\n')
	};
}

test('a first success builds the image once, with the reviewed command', () => {
	const result = buildImage(['ok']);
	assert.equal(result.status, 0, result.output);
	assert.equal(result.creates.length, 1);
	assert.match(
		result.creates[0],
		/^create -volname DeckMark -srcfolder \S+\/dmg-stage -fs HFS\+ -format UDZO -ov DeckMark_4\.0\.1_aarch64\.dmg$/
	);
	assert.deepEqual(result.sleeps, []);
	assert.equal(result.published, true);
	assert.doesNotMatch(result.output, /::warning::/);
});

test('a busy resource is retried, logged and starts from a clean image path', () => {
	const result = buildImage([`1 ${BUSY}`, `1 ${BUSY}`, 'ok']);
	assert.equal(result.status, 0, result.output);
	assert.equal(result.creates.length, 3);
	assert.equal(new Set(result.creates).size, 1, 'every attempt uses the same command');
	assert.equal(result.copies, 1, 'only hdiutil create runs again');
	assert.deepEqual(result.leftover, [], 'a partial image is removed before a retry');
	assert.equal(result.sleeps.length, 2);
	assert.ok(result.sleeps.every((seconds) => seconds > 0));
	assert.match(result.output, /::warning::.*attempt 1 of 5.*Resource busy/);
	assert.match(result.output, /::warning::.*attempt 2 of 5.*Resource busy/);
	assert.equal(result.log.match(/Resource busy/g).length, 2, 'the log keeps every attempt');
	assert.equal(result.published, true);
});

test('a resource that stays busy fails after five attempts', () => {
	const result = buildImage(Array.from({ length: 9 }, () => `1 ${BUSY}`));
	assert.equal(result.status, 1, result.output);
	assert.equal(result.creates.length, 5);
	assert.equal(result.sleeps.length, 4, 'no wait after the last attempt');
	assert.ok(result.sleeps.reduce((sum, value) => sum + value, 0) <= 120);
	assert.match(result.output, /::error::.*5 attempts/);
	assert.equal(result.published, false);
});

test('any other hdiutil error fails at once with its own exit code', () => {
	for (const [line, status] of [
		['1 hdiutil: create failed - No space left on device', 1],
		['16 hdiutil: create failed - Operation not permitted', 16],
		['1 hdiutil: attach failed - Resource busy', 1],
		['1 hdiutil: create failed - Resource busy elsewhere', 1],
		['3 ', 3]
	]) {
		const result = buildImage([line, 'ok']);
		assert.equal(result.status, status, `${line}\n${result.output}`);
		assert.equal(result.creates.length, 1, line);
		assert.deepEqual(result.sleeps, [], line);
		assert.equal(result.published, false, line);
	}
	// The second attempt has another error. The retry stops there.
	const second = buildImage([`1 ${BUSY}`, '7 hdiutil: create failed - Input/output error', 'ok']);
	assert.equal(second.status, 7);
	assert.equal(second.creates.length, 2);
	// A success without an image is not a success.
	assert.notEqual(buildImage(['silent']).status, 0);
});

test('only the image creation is retried and its log is kept without a secret', () => {
	const others = steps.filter((value) => value !== step && value.run).map((value) => value.run);
	assert.doesNotMatch(others.join('\n'), /Resource busy|hdiutil create/);
	assert.equal(step.env, undefined, 'the step reads no secret');
	const upload = steps.find((value) => value.name === 'Upload the disk image log');
	assert.equal(upload.if, 'failure()');
	assert.equal(upload.with.path, '${{ runner.temp }}/hdiutil.log');
	assert.equal(upload.with['retention-days'], 3);
});
