// Process-level checks of `deckmark validate` with the conformance corpus (#995).

import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bundle } from '../scripts/build-cli.mjs';
import { schemaErrors } from '../scripts/format-conformance.mjs';

const repoRoot = resolve(import.meta.dirname, '..');
const corpusRoot = join(repoRoot, 'e2e/fixtures/conformance');
const reportSchema = JSON.parse(
	readFileSync(join(repoRoot, 'docs/schemas/validate-report-v1.schema.json'), 'utf8')
);

interface Issue {
	code: string;
	severity: string;
	path: string;
	message: string;
}
interface Case {
	id: string;
	type: string;
	path: string;
	version: number | null;
	valid: boolean;
	issues: Array<Pick<Issue, 'code' | 'severity'>>;
	expected?: string;
	outline?: {
		headings: Array<[number, string]>;
		elements: Record<string, number>;
		wikiLinks: number;
		title?: string;
	};
}
const { cases } = JSON.parse(readFileSync(join(corpusRoot, 'manifest.json'), 'utf8')) as {
	cases: Case[];
};

let temporary: string;

beforeAll(async () => {
	temporary = mkdtempSync(join(tmpdir(), 'deckmark-validate-'));
	// The other command tests replace `.cli` while this suite runs.
	await bundle(join(temporary, 'bundle'));
}, 120_000);
afterAll(() => rmSync(temporary, { recursive: true, force: true }));

function run(cwd: string, ...args: string[]) {
	const { status, stdout, stderr } = spawnSync(
		process.execPath,
		[join(temporary, 'bundle/deckmark.mjs'), ...args],
		{ cwd, encoding: 'utf8', timeout: 30_000 }
	);
	return { status, stdout, stderr };
}

function report(cwd: string, ...args: string[]) {
	const result = run(cwd, 'validate', ...args, '--json');
	expect(result.stderr).toBe('');
	const body = JSON.parse(result.stdout) as {
		type: string;
		valid: boolean;
		manifest: { path: string; version: number | null } | null;
		documents: Array<{ path: string; kind: string; version: number | null }>;
		issues: Issue[];
	};
	expect(schemaErrors(reportSchema, body)).toEqual([]);
	return { status: result.status, ...body };
}

describe('deckmark validate', () => {
	it.each(cases)('reports $id as the corpus states', (entry) => {
		const result = report(corpusRoot, entry.path);
		expect(result.issues.map(({ code, severity }) => ({ code, severity }))).toEqual(entry.issues);
		expect(result.valid).toBe(entry.valid);
		expect(result.status).toBe(entry.valid ? 0 : 5);
		if (entry.type === 'presentation' && entry.valid)
			expect(result.documents).toEqual([{ path: entry.path, kind: 'presentation', version: 1 }]);
		if (entry.type === 'code' && entry.valid)
			expect(result.documents).toEqual([{ path: entry.path, kind: 'code', version: null }]);
		if ((entry.type === 'project' || entry.type === 'archive') && entry.valid)
			expect(result.manifest?.version ?? null).toBe(entry.version);
	});

	it('lists each document type of a project and of its archive', () => {
		const project = report(corpusRoot, 'projects/typed-documents');
		expect(project.type).toBe('project');
		expect(project.documents).toEqual([
			{ path: 'images/photo.png', kind: 'image', version: null },
			{ path: 'index.md', kind: 'note', version: null },
			{ path: 'notes/A guide.md', kind: 'note', version: null },
			{ path: 'src/example.py', kind: 'code', version: null },
			{ path: 'talks/deck.md', kind: 'presentation', version: 1 }
		]);
		const archive = report(corpusRoot, 'archives/typed-documents.zip');
		expect(archive.type).toBe('archive');
		expect(archive.documents).toEqual(project.documents);
	});

	it('names the file and each problem of a project', () => {
		const project = join(temporary, 'project');
		cpSync(join(corpusRoot, 'projects/typed-documents'), project, { recursive: true });
		writeFileSync(join(project, 'notes/latin.md'), Buffer.from([0x63, 0xe9]));
		writeFileSync(
			join(project, 'talks/deck.md'),
			readFileSync(join(corpusRoot, 'presentations/unknown-element-field.md'))
		);
		writeFileSync(join(project, 'zero.md'), 'A\u0000');
		writeFileSync(join(project, 'open.md'), '---\ntitle: Open\n');
		writeFileSync(join(project, '.mdsh/other.json'), '{}');
		const result = report(temporary, 'project');
		expect(result.status).toBe(5);
		expect(result.issues.map(({ path, code }) => `${path} ${code}`)).toEqual([
			'.mdsh/other.json path-reserved',
			'notes/latin.md encoding-invalid',

			'open.md frontmatter-unclosed',
			'talks/deck.md presentation-field-unknown',
			'zero.md text-nul'
		]);
		const human = run(temporary, 'validate', 'project');
		expect(human.status).toBe(5);
		expect(human.stdout).toContain('notes/latin.md: error encoding-invalid: ');
		expect(human.stdout).toContain('Validated 8 documents: 4 errors, 1 warning.');
	});

	it('finds a listed document in a folder that the scan ignores', () => {
		const project = join(temporary, 'ignored');
		mkdirSync(join(project, 'build'), { recursive: true });
		mkdirSync(join(project, '.mdsh'));
		const manifest = {
			format: 'mdsh-project',
			schemaVersion: 2,
			name: 'Ignored',
			documents: [{ path: 'build/Read Me.md', kind: 'note' }]
		};
		writeFileSync(join(project, '.mdsh/project.json'), JSON.stringify(manifest));
		writeFileSync(join(project, 'build/Read Me.md'), '# Build\n');
		expect(report(temporary, 'ignored')).toMatchObject({
			valid: true,
			documents: [{ path: 'build/Read Me.md', kind: 'note' }]
		});
	});

	it('validates a manifest file and refuses other input types', () => {
		const manifest = 'projects/typed-documents/.mdsh/project.json';
		expect(report(corpusRoot, manifest)).toMatchObject({
			type: 'manifest',
			valid: true,
			status: 0,
			manifest: { version: 2 }
		});
		writeFileSync(join(temporary, 'backup.json'), '{"format":"mdsh-backup","schemaVersion":2}');
		expect(report(temporary, 'backup.json').issues[0]!.code).toBe('manifest-format-unknown');
		writeFileSync(join(temporary, 'photo.png'), 'x');
		const image = run(temporary, 'validate', 'photo.png', '--json');
		expect(image.status).toBe(2);
		expect(JSON.parse(image.stderr).code).toBe('unsupported-format');
		const missing = run(temporary, 'validate', 'absent.md', '--json');
		expect(missing.status).toBe(3);
		expect(JSON.parse(missing.stderr).code).toBe('input-not-found');
		mkdirSync(join(temporary, 'empty'));
		const empty = run(temporary, 'validate', 'empty', '--json');
		expect(empty.status).toBe(3);
		expect(JSON.parse(empty.stderr).code).toBe('no-documents');
	});

	it('validates a .txt file as code without presentation or front matter checks', () => {
		const slides = join(temporary, 'broken-slides.txt');
		cpSync(join(corpusRoot, 'presentations/broken-json.md'), slides);
		writeFileSync(join(temporary, 'open.txt'), '---\ntitle: Open\n');
		for (const name of ['broken-slides.txt', 'open.txt']) {
			const result = report(temporary, name);
			expect(result.status).toBe(0);
			expect(result.valid).toBe(true);
			expect(result.issues).toEqual([]);
			expect(result.documents).toEqual([{ path: name, kind: 'code', version: null }]);
		}
	});

	it('fails on a warning only with --strict and does not change a file', () => {
		const path = 'notes/front-matter-unclosed.md';
		const before = readFileSync(join(corpusRoot, path));
		expect(run(corpusRoot, 'validate', path).status).toBe(0);
		expect(run(corpusRoot, 'validate', path, '--strict').status).toBe(5);
		expect(readFileSync(join(corpusRoot, path))).toEqual(before);
		expect(run(corpusRoot, 'validate', '--help').stdout).toContain('deckmark-validate/1');
	});

	it.each(cases.filter((entry) => entry.outline))(
		'renders the Markdown structure of $id',
		(entry) => {
			const outline = entry.outline!;
			const inspected = JSON.parse(run(corpusRoot, 'inspect', entry.path, '--json').stdout);
			expect(
				inspected.headings.map((heading: { level: number; text: string }) => [
					heading.level,
					heading.text
				])
			).toEqual(outline.headings);
			expect(inspected.links.wiki).toBe(outline.wikiLinks);
			if (outline.title) expect(inspected.title).toBe(outline.title);
			const html = run(corpusRoot, 'render', entry.path, '--no-frontmatter').stdout;
			const main = html.slice(html.indexOf('<body'));
			for (const [name, count] of Object.entries(outline.elements))
				expect(main.match(new RegExp(`<${name}[ >/]`, 'g'))?.length ?? 0, name).toBe(count);
		}
	);
});
