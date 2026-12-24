import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import test from 'node:test';

// Run the real commitlint CLI with the committed configuration. The failure
// risks are in docs/TESTING.md, "Commit message hook tests".
const ROOT = resolve(import.meta.dirname, '..');
const CLI = join(ROOT, 'node_modules', '@commitlint', 'cli', 'cli.js');
// LEFTHOOK=0 in the shell of a contributor disables the hook under test.
const CHILD_ENV = Object.fromEntries(
	Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_') && name !== 'LEFTHOOK')
);

/** @param {string} message @returns {Promise<{ status: number | null, output: string }>} */
function lint(message) {
	return new Promise((done, fail) => {
		const child = spawn(process.execPath, [CLI], { cwd: ROOT, env: CHILD_ENV });
		let output = '';
		child.stdout.on('data', (chunk) => (output += chunk));
		child.stderr.on('data', (chunk) => (output += chunk));
		child.on('error', fail);
		child.on('close', (status) => done({ status, output }));
		child.stdin.end(message);
	});
}

/** @param {string[]} messages */
const lintAll = (messages) =>
	Promise.all(messages.map(async (message) => ({ message, ...(await lint(message)) })));

test('a message in another language is rejected with a clear reason', async () => {
	const results = await lintAll([
		'feat: ajoute les notes de version',
		'fix(editor): corrige le bug de sauvegarde dans la note',
		'feat: export PDF des présentations',
		'docs: mise à jour du guide utilisateur',
		'fix: corrige export',
		'fix(deps): mettre à jour vite',
		'fix: elimina los archivos temporales del proyecto',
		'feat: neue Ansicht für die Projekte und Notizen',
		'fix: 修复编辑器',
		'fix(editor): keep the caret\n\nLe curseur reste dans la note après la sauvegarde.'
	]);
	for (const { message, status, output } of results) {
		assert.notEqual(status, 0, message);
		assert.match(output, /english-only/, message);
		assert.match(output, /Write commit messages in English/, message);
	}
});

test('an English message that names French text or a loan word is accepted', async () => {
	const results = await lintAll([
		'fix(editor): keep the caret after a save (#948)',
		'feat(ui)!: redesign the interface for DeckMark 4 (#957)\n\nBREAKING CHANGE: the theme keys changed.',
		'fix(i18n): correct the French label `Brouillon local : enregistré dans la note`',
		'fix(i18n): replace "les notes de la semaine" in the French catalog',
		'docs: explain the café and naïve fixtures',
		'fix(cli): stop del on a DOS path and keep la.md',
		'chore: record lane result',
		'fix(editor): keep the caret\n\nThe status bar kept\n`Brouillon local : enregistré dans la note` after a write.'
	]);
	for (const { message, status, output } of results) {
		assert.equal(status, 0, `${message}\n${output}`);
	}
});

test('the comment lines and the diff that Git adds to the editor are not checked', async () => {
	const { status, output } = await lint(
		[
			'fix(editor): keep the caret',
			'',
			'# Veuillez saisir le message de validation pour les modifications.',
			'# ------------------------ >8 ------------------------',
			'diff --git a/a.md b/a.md',
			'+Les notes de la semaine sont dans le projet.'
		].join('\n')
	);
	assert.equal(status, 0, output);
});

test('the conventional format is enforced and generated Git messages pass', async () => {
	const rejected = ['keep the caret', 'deps: update vite', 'fix:', 'feature: add a button'];
	for (const { message, status } of await lintAll(rejected)) {
		assert.notEqual(status, 0, message);
	}
	const generated = await lintAll([
		"Merge branch 'main' into batch/2026-12-24",
		'Revert "fix(editor): keep the caret"\n\nThis reverts commit 95e1acd.',
		'fixup! fix(editor): keep the caret'
	]);
	for (const { message, status, output } of generated) {
		assert.equal(status, 0, `${message}\n${output}`);
	}
});

test('the commit-msg hook stops a real commit and lets an English one pass', () => {
	const repository = mkdtempSync(join(tmpdir(), 'deckmark-commit-msg-'));
	try {
		const env = {
			...CHILD_ENV,
			GIT_CONFIG_NOSYSTEM: '1',
			GIT_CONFIG_GLOBAL: '/dev/null',
			GIT_AUTHOR_NAME: 'CI fixture',
			GIT_AUTHOR_EMAIL: 'ci@example.invalid',
			GIT_COMMITTER_NAME: 'CI fixture',
			GIT_COMMITTER_EMAIL: 'ci@example.invalid',
			PATH: `${join(ROOT, 'node_modules', '.bin')}:${process.env.PATH}`
		};
		const run = (command, args) =>
			spawnSync(command, args, { cwd: repository, env, encoding: 'utf8' });
		assert.equal(run('git', ['init', '-q']).status, 0);
		symlinkSync(join(ROOT, 'node_modules'), join(repository, 'node_modules'));
		for (const file of ['commitlint.config.mjs', 'package.json']) {
			writeFileSync(join(repository, file), readFileSync(join(ROOT, file)));
		}
		symlinkSync(join(ROOT, 'scripts'), join(repository, 'scripts'));
		// Install only the commit-msg hook. The other hooks have their own checks.
		writeFileSync(join(repository, 'lefthook.yml'), readFileSync(join(ROOT, 'lefthook.yml')));
		const install = run('lefthook', ['install', 'commit-msg']);
		assert.equal(install.status, 0, install.stderr);

		const commit = (message) => run('git', ['commit', '--allow-empty', '-m', message]);
		const rejected = commit('feat: ajoute les notes de version');
		assert.notEqual(rejected.status, 0);
		assert.match(`${rejected.stdout}${rejected.stderr}`, /Write commit messages in English/);
		const accepted = commit('feat: add the release notes');
		assert.equal(accepted.status, 0, `${accepted.stdout}${accepted.stderr}`);
	} finally {
		rmSync(repository, { recursive: true, force: true });
	}
});
