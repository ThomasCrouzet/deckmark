// Conformance corpus against the production readers and writers (#995).
//
// `docs/testing/format-conformance.md` lists the failure modes. The independent
// reader in `scripts/format-conformance.mjs` has no application code, so a
// difference shows a defect in the parser, the schema or the specification.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
	checkCorpus,
	FormatError,
	readDocument,
	readPresentation,
	schemaErrors
} from '../../scripts/format-conformance.mjs';
import { documentKindForFile } from './document-kind';
import { isPresentation } from './presentation/detect';
import {
	createDeck,
	createElement,
	createSlide,
	parsePresentation,
	PRESENTATION_VERSION,
	PresentationFormatError,
	serializePresentation,
	type PresentationDeck
} from './presentation/model';
import {
	buildProjectZip,
	parseProjectManifest,
	ProjectFormatError,
	projectManifest,
	readProjectFolder,
	readProjectZip,
	type ProjectInput
} from './project-archive';
import { projectLinkReport } from './project-links';
import { installBlobReader } from './test-archive'; // Adds the missing Blob methods of jsdom.

interface Case {
	id: string;
	type: 'note' | 'presentation' | 'project' | 'archive' | 'code';
	path: string;
	version: number | null;
	valid: boolean;
	issues: Array<{ code: string; severity: string }>;
	roundTrip: 'bytes' | 'semantic' | 'refused';
	expected?: string;
	features: string[];
}
interface Format {
	id: string;
	version: number;
	specification: string;
	schema: string;
	decisions: Array<{ date: string; change: string; schemaSha256: string }>;
}

installBlobReader();

const root = join(import.meta.dirname, '../..');
const corpusRoot = join(root, 'e2e/fixtures/conformance');
const corpus = JSON.parse(readFileSync(join(corpusRoot, 'manifest.json'), 'utf8')) as {
	formats: Format[];
	cases: Case[];
};
const SEEDS = process.env.ROUND_TRIP_SEEDS?.split(',').map(Number) ?? [995, 20261224, 1469598103];

function text(path: string): string {
	return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
		readFileSync(join(corpusRoot, path))
	);
}

const PRESENTATION_CODES = {
	INVALID_JSON: 'presentation-json-invalid',
	INVALID_METADATA: 'presentation-metadata-invalid',
	INVALID_SOURCE: 'presentation-source-invalid',
	UNKNOWN_FIELD: 'presentation-field-unknown',
	UNSUPPORTED_VERSION: 'presentation-version-unsupported'
} as const;

/** The deck, or the refusal code of each reader. */
function production(source: string): unknown {
	try {
		return parsePresentation(source);
	} catch (error) {
		if (!(error instanceof PresentationFormatError)) throw error;
		return PRESENTATION_CODES[error.code];
	}
}

function independent(source: string): unknown {
	try {
		return readPresentation(source);
	} catch (error) {
		if (!(error instanceof FormatError)) throw error;
		return error.code;
	}
}

describe('conformance corpus', () => {
	it('passes the independent reader without application code', () => {
		const report = checkCorpus();
		expect(report.cases.filter((entry) => !entry.passed)).toEqual([]);
		expect(report.cases.length).toBe(corpus.cases.length);
	});

	const presentations = corpus.cases.filter((entry) => entry.type === 'presentation');
	it.each(presentations)('reads $id as the corpus states', (entry) => {
		const source = text(entry.path);
		expect(isPresentation(source)).toBe(true);
		if (!entry.valid) {
			expect(production(source)).toBe(entry.issues[0]!.code);
			return;
		}
		const deck = parsePresentation(source);
		expect(deck).toEqual(JSON.parse(text(entry.expected!)));
		const written = serializePresentation(deck);
		if (entry.roundTrip === 'bytes') expect(written).toBe(source);
		else {
			expect(written).not.toBe(source);
			expect(parsePresentation(written)).toEqual(deck);
		}
	});

	it('does not classify a note as a presentation', () => {
		for (const entry of corpus.cases)
			if (entry.type === 'note' && entry.valid)
				expect(isPresentation(text(entry.path)), entry.id).toBe(false);
	});

	it.each(corpus.cases.filter((entry) => entry.type === 'code'))(
		'reads $id as a code text document',
		(entry) => {
			const source = text(entry.path);
			expect(documentKindForFile({ name: entry.path, content: source })).toBe('code');
			const independentDocument = readDocument(
				readFileSync(join(corpusRoot, entry.path)),
				entry.path
			);
			expect(independentDocument.kind).toBe('code');
			expect(independentDocument.issues).toEqual(entry.issues);
		}
	);

	it.each(corpus.cases.filter((entry) => entry.type === 'project'))(
		'reads the manifest of $id as the corpus states',
		(entry) => {
			const directory = join(corpusRoot, entry.path, '.mdsh');
			const files = readdirSync(join(corpusRoot, entry.path));
			if (!files.includes('.mdsh')) return;
			const source = readFileSync(join(directory, 'project.json'), 'utf8');
			const code = entry.issues.find((issue) => issue.severity === 'error')?.code;
			// The archive reader finds these two after it reads the entries.
			if (!code || ['manifest-document-missing', 'manifest-type-mismatch'].includes(code)) {
				expect(parseProjectManifest(source).name).toBe(JSON.parse(source).name);
				return;
			}
			let found: unknown;
			try {
				parseProjectManifest(source);
			} catch (error) {
				found = error;
			}
			expect(found).toBeInstanceOf(ProjectFormatError);
			expect((found as ProjectFormatError).code).toBe(code);
		}
	);
});

/** Reads a corpus project through the folder import. */
function corpusProject(path: string): Promise<ProjectInput> {
	const directory = join(corpusRoot, path);
	const files = readdirSync(directory, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => {
			const file = new File([readFileSync(join(entry.parentPath, entry.name))], entry.name);
			const name = relative(directory, join(entry.parentPath, entry.name));
			Object.defineProperty(file, 'webkitRelativePath', { value: `project/${name}` });
			return file;
		});
	return readProjectFolder(files);
}

/** Documents, data and links, without the order that a ZIP library can change. */
function projectContent(project: ProjectInput) {
	const sort = <T extends { path: string }>(rows: T[]) =>
		rows.sort((left, right) => (left.path < right.path ? -1 : 1));
	return {
		name: project.name,
		documents: sort(
			project.documents.map(({ relativePath, content, kind, mime, data }) => ({
				path: relativePath,
				content,
				kind: kind ?? 'note',
				mime: mime ?? null,
				data: data ?? null
			}))
		),
		assets: sort(project.assets.map(({ path, data }) => ({ path, data: [...data] }))),
		links: projectLinkReport(
			project.documents.map((document, index) => ({ ...document, id: `document-${index}` })),
			project.assets.map((asset) => asset.path)
		)
	};
}

describe('project round trip', () => {
	const projects = corpus.cases.filter((entry) => entry.type === 'project');
	it.each(projects.filter((entry) => entry.valid))(
		'keeps the documents, assets and links of $id',
		async (entry) => {
			const input = await corpusProject(entry.path);
			const blob = await buildProjectZip(input.name, input.documents, input.assets);
			const output = await readProjectZip(new File([blob], 'project.zip'));
			expect(projectContent(output)).toEqual(projectContent(input));
			expect(projectContent(output).links).toEqual([]);
		}
	);

	it.each(projects.filter((entry) => !entry.valid && entry.id !== 'project/damaged-deck'))(
		'refuses the folder of $id',
		async (entry) => {
			const error = await corpusProject(entry.path).catch((cause: unknown) => cause);
			expect((error as ProjectFormatError).code).toBe(entry.issues[0]!.code);
		}
	);

	it('writes the archive of the corpus', async () => {
		const entry = corpus.cases.find((entry) => entry.id === 'archive/typed-documents')!;
		const bytes = readFileSync(join(corpusRoot, entry.path));
		const archive = await readProjectZip(new File([bytes], 'typed-documents.zip'));
		expect(projectContent(archive)).toEqual(projectContent(await corpusProject(entry.expected!)));
	});
});

describe('version decisions', () => {
	const policy = readFileSync(join(root, 'docs/FORMAT-COMPATIBILITY.md'), 'utf8');

	// A change to a schema, or to the version of a writer, must add a decision to the
	// corpus manifest and to the document. Do not edit an earlier decision.
	it.each(corpus.formats)('has a current decision for $id version $version', (format) => {
		const schema = readFileSync(join(root, format.schema));
		const last = format.decisions.at(-1)!;
		expect(createHash('sha256').update(schema).digest('hex')).toBe(last.schemaSha256);
		const [document, anchor] = format.specification.split('#');
		const specification = readFileSync(join(root, document!), 'utf8');
		expect(specification).toContain(anchor ? '## Project manifest' : `version ${format.version}`);
		for (const decision of format.decisions)
			expect(policy).toContain(
				`| ${decision.date} | \`${format.id}\` ${format.version} | ${decision.change} |`
			);
		const cases = corpus.cases.filter(
			(entry) =>
				entry.version === format.version &&
				(format.id === 'presentation') === (entry.type === 'presentation')
		);
		expect(cases.some((entry) => entry.valid)).toBe(true);
	});

	it('writes only registered versions', () => {
		const registered = (id: string) =>
			corpus.formats.filter((format) => format.id === id).map((format) => format.version);
		expect(Math.max(...registered('presentation'))).toBe(PRESENTATION_VERSION);
		const v1 = JSON.parse(projectManifest('Sample', []));
		const v2 = JSON.parse(
			projectManifest('Sample', [{ path: 'photo.png', kind: 'image', mime: 'image/png' }])
		);
		expect([v1.schemaVersion, v2.schemaVersion]).toEqual(registered('project-manifest'));
		for (const manifest of [v1, v2]) {
			const schema = corpus.formats.find(
				(format) => format.id === 'project-manifest' && format.version === manifest.schemaVersion
			)!.schema;
			expect(schemaErrors(JSON.parse(readFileSync(join(root, schema), 'utf8')), manifest)).toEqual(
				[]
			);
		}
	});
});

/** Values near each limit of the metadata, and values with a wrong type. */
const value = fc.oneof(
	fc.constantFrom<unknown>(
		null,
		true,
		'',
		'a',
		'-bad',
		'#fff',
		'#ff',
		'none',
		'light',
		'left',
		'line',
		'image',
		'a\nb',
		[],
		{},
		0,
		-1,
		0.5,
		1,
		2,
		65,
		319,
		320,
		513,
		1280,
		7680,
		7681,
		-3601
	),
	fc.integer({ min: -2000, max: 9000 })
);

const base = (): Record<string, unknown> => ({
	version: 1,
	width: 1280,
	height: 720,
	theme: 'light',
	slides: [
		createSlide({
			id: 's0',
			notes: 'Notes',
			elements: [
				createElement('text', { id: 'a' }),
				createElement('image', { id: 'b' }),
				createElement('ellipse', { id: 'c' }),
				createElement('arrow', { id: 'd', startId: 'a', endId: 'c' })
			]
		}),
		createSlide({ id: 's1' })
	]
});

interface Mutation {
	target: string;
	key: string;
	value: unknown;
	remove: boolean;
}

const mutation: fc.Arbitrary<Mutation> = fc.record({
	target: fc.constantFrom('deck', 'slide', 'a', 'b', 'c', 'd'),
	key: fc.constantFrom(
		...['version', 'width', 'height', 'theme', 'slides', 'id', 'background', 'notes', 'elements'],
		...['type', 'x', 'y', 'rotation', 'fill', 'stroke', 'strokeWidth', 'color', 'fontSize'],
		...['textAlign', 'content', 'groupId', 'startId', 'endId', 'frontmatter', 'extra'],
		'durationMinutes'
	),
	value,
	remove: fc.boolean()
});

function mutated(changes: readonly Mutation[]): string {
	const deck = base();
	const slides = deck.slides as unknown as Array<Record<string, unknown>>;
	const elements = slides[0]!.elements as unknown as Array<Record<string, unknown>>;
	const targets: Record<string, Record<string, unknown>> = {
		deck,
		slide: slides[0]!,
		a: elements[0]!,
		b: elements[1]!,
		c: elements[2]!,
		d: elements[3]!
	};
	for (const { target, key, value, remove } of changes) {
		if (remove) delete targets[target]![key];
		else targets[target]![key] = value;
	}
	const json = JSON.stringify(deck).replace(/[<>]/g, '');
	const framed = (id: string, content: string) =>
		`<!-- mdsh-element:${id} -->\n${content}\n<!-- mdsh-end-element:${id} gap=1 -->\n\n`;
	return `<!-- mdsh-slide:s0 -->\n\n${framed('a', 'Text')}${framed('b', '![Image]()')}---\n\n<!-- mdsh-slide:s1 -->\n\n<!-- mdsh-presentation\n${json}\n-->`;
}

const line = fc.constantFrom(
	...['', ' ', 'text', '---', '***', '```', '~~~~', '$$', '$$ x $$', '-->', '--!>', '\uFEFF'],
	...['<!-- mdsh-literal -->', '<!-- mdsh-presentation', '<!-- mdsh-slide:s0 -->', 'text\r'],
	...['<!-- mdsh-slide:s1 -->', '<!-- mdsh-slide:other -->', '<!-- mdsh-element:s0-e0 -->'],
	...['<!-- mdsh-element:s0-e1 -->', '<!-- mdsh-end-element:s0-e0 gap=0 -->', '![a](b.png)'],
	...['<!-- mdsh-end-element:s0-e1 gap=1 -->', '<!-- mdsh-end-element:s1-e0 gap=1 fence=b3 -->']
);
const content = fc.array(line, { maxLength: 6 }).map((lines) => lines.join('\n'));

const deck: fc.Arbitrary<PresentationDeck> = fc
	.array(fc.array(content, { maxLength: 2 }), { minLength: 1, maxLength: 3 })
	.map((slides) =>
		createDeck({
			slides: slides.map((contents, slide) =>
				createSlide({
					id: `s${slide}`,
					elements: contents.map((content, index) =>
						createElement('text', { id: `s${slide}-e${index}`, content })
					)
				})
			)
		})
	);

/** A deck with lines that a different editor adds, replaces or removes. */
const edited = fc
	.record({
		deck,
		edits: fc.array(
			fc.record({ at: fc.nat({ max: 40 }), remove: fc.nat({ max: 2 }), insert: fc.option(line) }),
			{ maxLength: 3 }
		)
	})
	.map(({ deck, edits }) => {
		const lines = serializePresentation(deck).split('\n');
		for (const { at, remove, insert } of edits)
			lines.splice(at % (lines.length + 1), remove, ...(insert === null ? [] : [insert]));
		return lines.join('\n');
	});

/** The production reader gives a new identifier to an element or slide that it adds. */
function withoutGeneratedIds(result: unknown): unknown {
	return JSON.parse(
		JSON.stringify(result, (key, item: unknown) =>
			key === 'id' && typeof item === 'string' && /^(?:element-|slide-|added-)/.test(item)
				? 'new'
				: item
		)
	);
}

describe('independent reader', () => {
	it('accepts the same metadata as the parser', () => {
		for (const seed of SEEDS)
			fc.assert(
				fc.property(fc.array(mutation, { minLength: 1, maxLength: 2 }), (changes) => {
					const source = mutated(changes);
					const [left, right] = [production(source), independent(source)];
					expect(typeof right, JSON.stringify([left, right])).toBe(typeof left);
					if (changes.length === 1 || typeof left !== 'string') expect(right).toEqual(left);
				}),
				{ seed, numRuns: 1000 }
			);
	});

	it('reads the same deck from an edited source as the parser', () => {
		for (const seed of SEEDS)
			fc.assert(
				fc.property(edited, (source) => {
					if (!isPresentation(source)) return;
					const [left, right] = [production(source), independent(source)];
					expect(withoutGeneratedIds(right)).toEqual(withoutGeneratedIds(left));
				}),
				{ seed, numRuns: 1000 }
			);
	});
});
