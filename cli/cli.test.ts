import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = join(repoRoot, 'bin/deckmark.mjs');
const fixtureRoot = join(repoRoot, 'cli/test/fixtures/project');
const goldenRoot = join(repoRoot, 'cli/test/golden');

let temporaryRoot: string;
let project: string;

interface CommandResult {
	status: number;
	stdout: string;
	stderr: string;
}

function run(cwd: string, args: readonly string[], timeout = 30_000): CommandResult {
	const result = spawnSync(process.execPath, [cliPath, ...args], {
		cwd,
		encoding: 'utf8',
		timeout
	});
	return {
		status: result.status ?? -1,
		stdout: result.stdout,
		stderr: result.stderr
	};
}

async function golden(name: string): Promise<string> {
	return readFile(join(goldenRoot, name), 'utf8');
}

beforeAll(async () => {
	execFileSync(process.execPath, [join(repoRoot, 'scripts/build-cli.mjs')], {
		cwd: repoRoot,
		stdio: 'pipe'
	});
	temporaryRoot = await mkdtemp(join(tmpdir(), 'deckmark-cli-'));
	project = join(temporaryRoot, 'project');
	await cp(fixtureRoot, project, { recursive: true });
}, 120_000);

afterAll(async () => {
	await rm(temporaryRoot, { recursive: true, force: true });
});

describe('deckmark CLI', () => {
	it('documents its commands and exit codes', () => {
		const help = run(project, ['--help']);
		expect(help.status).toBe(0);
		expect(help.stdout).toContain('check [path]');
		expect(help.stdout).toContain('5 check failed');
		const version = run(project, ['--version']);
		expect(version.status).toBe(0);
		expect(version.stdout).toMatch(/^deckmark \d+\.\d+\.\d+\n$/);
	});

	it('writes the golden documentation check report and exits 5', async () => {
		const result = run(project, ['check', '.', '--json']);
		expect(result.status).toBe(5);
		expect(JSON.parse(result.stdout)).toEqual(JSON.parse(await golden('check.json')));
	});

	it('filters check issues to one document with an explicit root', () => {
		const result = run(project, ['check', 'notes/valid.md', '--root', '.', '--strict', '--json']);
		expect(result.status).toBe(0);
		expect(JSON.parse(result.stdout).summary).toEqual({ errors: 0, warnings: 0 });
	});

	it('writes deterministic search matches', async () => {
		const first = run(project, ['search', 'needle', '.', '--json']);
		const second = run(project, ['search', 'needle', '.', '--json']);
		expect(first.status).toBe(0);
		expect(first.stdout).toEqual(second.stdout);
		expect(JSON.parse(first.stdout)).toEqual(JSON.parse(await golden('search.json')));
		const empty = run(project, ['search', 'absent-term', '.', '--json']);
		expect(empty.status).toBe(0);
		expect(JSON.parse(empty.stdout).total).toBe(0);
	});

	it('caps search results to the lexicographically first matches under concurrency', async () => {
		const directory = join(project, 'ordered');
		await mkdir(directory);
		await writeFile(join(directory, 'a.md'), `${'x'.repeat(200)}\n`.repeat(40_000) + 'needle\n');
		await writeFile(join(directory, 'b.md'), 'needle\n');
		await writeFile(join(directory, 'c.md'), 'needle\n');
		try {
			for (let attempt = 0; attempt < 3; attempt++) {
				const first = run(project, [
					'search',
					'needle',
					'ordered',
					'--json',
					'--max-results',
					'1',
					'--concurrency',
					'4'
				]);
				expect(first.status).toBe(0);
				expect(
					JSON.parse(first.stdout).matches.map((match: { path: string }) => match.path)
				).toEqual(['a.md']);
			}
			const second = run(project, [
				'search',
				'needle',
				'ordered',
				'--json',
				'--max-results',
				'2',
				'--concurrency',
				'4'
			]);
			expect(second.status).toBe(0);
			expect(
				JSON.parse(second.stdout).matches.map((match: { path: string }) => match.path)
			).toEqual(['a.md', 'b.md']);
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});

	it('reports the inspection of a note and a presentation', async () => {
		const note = run(project, ['inspect', 'notes/valid.md', '--json']);
		expect(note.status).toBe(0);
		expect(JSON.parse(note.stdout)).toEqual(JSON.parse(await golden('inspect.json')));
		const presentation = run(project, ['inspect', 'notes/slides.md', '--json']);
		expect(presentation.status).toBe(0);
		expect(JSON.parse(presentation.stdout).kind).toBe('presentation');
	});

	it('allocates duplicate heading IDs in linear time and stable order', async () => {
		const file = join(project, 'many-headings.md');
		await writeFile(file, `${'# Same\n\n'.repeat(3000)}`);
		const result = run(project, ['render', 'many-headings.md']);
		expect(result.status).toBe(0);
		expect(result.stdout).toContain('id="same"');
		expect(result.stdout).toContain('id="same-3000"');
		expect((result.stdout.match(/id="same-\d+"/g) ?? []).length).toBe(2999);
		await rm(file, { force: true });
	});

	it('rejects a directory tree deeper than the walk limit', async () => {
		let current = join(project, 'deep-tree');
		await mkdir(current);
		for (let depth = 0; depth < 70; depth++) {
			current = join(current, `d${depth}`);
			await mkdir(current);
		}
		await writeFile(join(current, 'note.md'), '# Deep');
		const result = run(project, ['check', 'deep-tree', '--json']);
		await rm(join(project, 'deep-tree'), { recursive: true, force: true });
		expect(result.status).toBe(3);
		expect(result.stderr).toContain('depth-limit');
	});

	it('renders golden standalone HTML', async () => {
		const result = run(project, ['render', 'README.md']);
		expect(result.status).toBe(0);
		expect(result.stdout).toEqual(await golden('render.html'));
		expect(result.stdout).toContain('<meta name="generator" content="DeckMark CLI">');
		expect(result.stdout).toContain('id="links"');
	});

	it('does not load a remote image when the rendered file opens', async () => {
		const folder = join(temporaryRoot, 'remote-image');
		await mkdir(folder, { recursive: true });
		await writeFile(
			join(folder, 'note.md'),
			'# Remote\n\n![pixel](https://tracker.example/pixel.png)\n\n![wide](//cdn.example/a.png)\n\n![logo](assets/logo.svg)\n'
		);
		const result = run(folder, ['render', 'note.md']);
		expect(result.status).toBe(0);
		expect(result.stdout).not.toMatch(/<img[^>]* src="(?:https?:)?\/\//);
		expect(result.stdout).toContain('data-mdsh-remote-src="https://tracker.example/pixel.png"');
		expect(result.stdout).toContain('data-mdsh-remote-src="//cdn.example/a.png"');
		expect(result.stdout).toContain('<img src="assets/logo.svg" alt="logo">');
		// A reader must see where an image was left out, with its alt text.
		expect(result.stdout).toMatch(
			/<span class="mdsh-remote-image" data-mdsh-remote-src="https:\/\/tracker\.example\/pixel\.png"[^>]*>Remote image not loaded: pixel<\/span>/
		);
		expect(result.stdout).toContain('>Remote image not loaded: wide</span>');
		const french = run(folder, ['render', 'note.md', '--lang', 'fr']);
		expect(french.stdout).toContain('>Image distante non chargée : pixel</span>');
		expect(result.stdout).toContain('.mdsh-remote-image {');
		// The policy must also refuse a remote image if a later change emits a
		// live address. A relative local image needs 'self'.
		const imageSources = /img-src ([^;"]*)/.exec(result.stdout)?.[1]?.trim().split(/\s+/);
		expect(imageSources).toEqual(['data:', 'blob:', "'self'"]);
	});

	it('warns when the front matter does not parse', async () => {
		const folder = join(temporaryRoot, 'invalid-frontmatter');
		await mkdir(folder, { recursive: true });
		await writeFile(join(folder, 'note.md'), '---\ntitle: Hello\ntags: [a, b\n---\n# Body\n');
		const text = run(folder, ['render', 'note.md', '--out', 'note.html']);
		expect(text.status).toBe(0);
		expect(text.stderr).toContain('deckmark: warning: note.md: invalid front matter');
		const json = run(folder, ['render', 'note.md', '--json']);
		expect(json.status).toBe(0);
		expect(JSON.parse(json.stdout).warnings).toEqual([
			{ code: 'frontmatter-invalid', message: expect.stringContaining('note.md') }
		]);
		const exported = run(folder, [
			'export',
			'note.md',
			'--format',
			'html',
			'--out',
			'out.html',
			'--json'
		]);
		expect(exported.status).toBe(0);
		expect(JSON.parse(exported.stdout).warnings[0].code).toBe('frontmatter-invalid');
		const valid = run(project, ['render', 'README.md', '--json']);
		expect(JSON.parse(valid.stdout).warnings).toEqual([]);
	});

	it('accepts the common options for render and applies its timeout', async () => {
		const concurrency = run(project, ['render', 'README.md', '--concurrency', '8']);
		expect(concurrency.status).toBe(0);
		const folder = join(temporaryRoot, 'render-timeout');
		await mkdir(folder, { recursive: true });
		const paragraph = 'Some **bold** text with `code` and [a link](https://example.com).\n\n';
		await writeFile(join(folder, 'large.md'), `# Large\n\n${paragraph.repeat(40_000)}`);
		const timedOut = run(folder, ['render', 'large.md', '--out', 'large.html', '--timeout', '1']);
		expect(timedOut.status).toBe(7);
		expect(timedOut.stderr).toContain('timed out');
	});

	it('stops a long render when its timeout expires', async () => {
		// Risk: a CI job uses --timeout to cap the duration. This note takes
		// about 5 s to render on the reference host, and the stopped render
		// takes about 0.4 s with the node start. The bound is generous: it
		// allows for a loaded runner and the node start, but a render that
		// does not stop takes longer.
		const folder = join(temporaryRoot, 'render-wall-time');
		await mkdir(folder, { recursive: true });
		const paragraph = 'Some **bold** text with `code` and [a link](https://example.com).\n\n';
		await writeFile(join(folder, 'large.md'), `# Large\n\n${paragraph.repeat(200_000)}`);
		const started = Date.now();
		const timedOut = run(folder, ['render', 'large.md', '--out', 'large.html', '--timeout', '300']);
		const elapsed = Date.now() - started;
		expect(timedOut.status).toBe(7);
		expect(timedOut.stderr).toContain('timed out');
		expect(elapsed).toBeLessThan(3_000);
		await expect(stat(join(folder, 'large.html'))).rejects.toThrow();
	}, 30_000);

	it('orders project paths by code point', async () => {
		const folder = join(temporaryRoot, 'code-point-order');
		await mkdir(folder, { recursive: true });
		// UTF-16 code units put the emoji (D83D DE00) before U+E000. Code points
		// put U+E000 first.
		for (const name of ['\u{1F600}.md', '\uE000.md', 'z.md'])
			await writeFile(join(folder, name), '# needle\n');
		const result = run(folder, ['search', 'needle', '.', '--json']);
		expect(result.status).toBe(0);
		const paths = (JSON.parse(result.stdout) as { matches: Array<{ path: string }> }).matches.map(
			(match) => match.path
		);
		expect(paths).toEqual(['z.md', '\uE000.md', '\u{1F600}.md']);
	});

	it('exports HTML and Markdown without the GUI', async () => {
		const htmlTarget = join(temporaryRoot, 'valid.html');
		const html = run(project, [
			'export',
			'notes/valid.md',
			'--format',
			'html',
			'--out',
			htmlTarget
		]);
		expect(html.status).toBe(0);
		expect(await readFile(htmlTarget, 'utf8')).toContain('<h1 id="valid-note">');

		const markdownTarget = join(temporaryRoot, 'readme.md');
		const markdown = run(project, [
			'export',
			'README.md',
			'--format',
			'md',
			'--out',
			markdownTarget
		]);
		expect(markdown.status).toBe(0);
		expect(await readFile(markdownTarget, 'utf8')).toEqual(
			await readFile(join(project, 'README.md'), 'utf8')
		);
	});

	it('builds a reproducible project archive', async () => {
		const first = join(temporaryRoot, 'first.zip');
		const second = join(temporaryRoot, 'second.zip');
		const args = ['export', '.', '--format', 'zip', '--out', first, '--name', 'fixture-project'];
		const one = run(project, args);
		expect(one.status).toBe(0);
		const two = run(project, [
			'export',
			'.',
			'--format',
			'zip',
			'--out',
			second,
			'--name',
			'fixture-project'
		]);
		expect(two.status).toBe(0);
		const firstBytes = await readFile(first);
		const secondBytes = await readFile(second);
		const digest = createHash('sha256').update(firstBytes).digest('hex');
		expect(digest).toBe((await golden('project.sha256')).trim());
		expect(createHash('sha256').update(secondBytes).digest('hex')).toBe(digest);
		const zip = await JSZip.loadAsync(firstBytes);
		expect(Object.keys(zip.files)).toContain('README.md');
		expect(Object.keys(zip.files)).toContain('.mdsh/link-report.json');
	});

	it('does not embed its own archive when the output is inside the project', async () => {
		const folder = join(temporaryRoot, 'zip-inside');
		await cp(fixtureRoot, folder, { recursive: true });
		const args = ['export', '.', '--format', 'zip', '--out', 'project.zip', '--name', 'my-project'];
		const first = run(folder, args);
		expect(first.status).toBe(0);
		const firstBytes = await readFile(join(folder, 'project.zip'));
		const second = run(folder, args);
		expect(second.status).toBe(0);
		const secondBytes = await readFile(join(folder, 'project.zip'));
		const zip = await JSZip.loadAsync(secondBytes);
		expect(Object.keys(zip.files)).not.toContain('project.zip');
		expect(createHash('sha256').update(secondBytes).digest('hex')).toBe(
			createHash('sha256').update(firstBytes).digest('hex')
		);
	});

	it.skipIf(process.platform === 'win32')(
		'keeps the mode of an output file that it replaces',
		async () => {
			const folder = join(temporaryRoot, 'private-output');
			await mkdir(folder, { recursive: true });
			await writeFile(join(folder, 'note.md'), '# Note\n');
			await writeFile(join(folder, 'secret.md'), 'old\n', { mode: 0o600 });
			await chmod(join(folder, 'secret.md'), 0o600);
			const result = run(folder, ['export', 'note.md', '--format', 'md', '--out', 'secret.md']);
			expect(result.status).toBe(0);
			expect(await readFile(join(folder, 'secret.md'), 'utf8')).toBe('# Note\n');
			expect((await stat(join(folder, 'secret.md'))).mode & 0o777).toBe(0o600);
		}
	);

	it('rejects path traversal and unsupported targets', () => {
		const traversal = run(project, ['render', 'README.md', '--out', '../escape.html', '--json']);
		expect(traversal.status).toBe(4);
		expect(JSON.parse(traversal.stderr).code).toBe('unsafe-output');

		const format = run(project, ['export', '.', '--format', 'rar', '--out', 'out/a.rar']);
		expect(format.status).toBe(2);

		const extension = run(project, ['render', 'README.md', '--out', 'out/readme.txt']);
		expect(extension.status).toBe(2);
	});

	it('uses documented exit codes for input and option failures', () => {
		expect(run(project, ['check', 'missing-directory']).status).toBe(3);
		expect(run(project, ['inspect', 'missing.md']).status).toBe(3);
		expect(run(project, ['check', '.', '--concurrency', '0']).status).toBe(2);
		expect(run(project, ['search', 'a', '.']).status).toBe(2);
		expect(run(project, ['unknown-command']).status).toBe(2);
	});
});
