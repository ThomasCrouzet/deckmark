import { basename, dirname, extname, join, resolve } from 'node:path';
import {
	documentKindForFile,
	isMarkdownExtension,
	type DocumentKind
} from '../src/lib/document-kind';
import { parseFrontmatter, stripFrontmatter } from '../src/lib/frontmatter';
import { ImportReadError } from '../src/lib/import-limits';
import {
	parsePresentation,
	PresentationFormatError,
	type PresentationFormatErrorCode
} from '../src/lib/presentation/model';
import {
	archiveDocumentRole,
	parseProjectManifest,
	PROJECT_MANIFEST_PATH,
	ProjectFormatError,
	type ProjectFormatErrorCode,
	readProjectZip
} from '../src/lib/project-archive';
import { pathKey, projectPath } from '../src/lib/project-paths';
import { CliError, EXIT } from './exit';
import {
	compareCodePoints,
	Deadline,
	displayPath,
	mapPool,
	readBytes,
	requireDirectory,
	requireFile,
	walkFiles
} from './paths';

const TEXT_EXTENSION = /\.(?:md|markdown|mdx|txt)$/i;
const PROJECT_ARCHIVE_BYTES = 64 * 1024 * 1024;
const FORMAT_FILES = new Set([PROJECT_MANIFEST_PATH, '.mdsh/link-report.json']);

/**
 * Stable error codes. docs/FORMAT-COMPATIBILITY.md describes them. Do not rename or
 * reuse a code. A new code is a compatible change.
 */
type ValidationCode =
	| ProjectFormatErrorCode
	| 'archive-invalid'
	| 'encoding-invalid'
	| 'frontmatter-invalid'
	| 'frontmatter-unclosed'
	| 'manifest-field-unknown'
	| 'presentation-field-unknown'
	| 'presentation-json-invalid'
	| 'presentation-metadata-invalid'
	| 'presentation-source-invalid'
	| 'presentation-version-unsupported'
	| 'text-nul';

const PRESENTATION_CODES: Record<PresentationFormatErrorCode, ValidationCode> = {
	INVALID_JSON: 'presentation-json-invalid',
	INVALID_METADATA: 'presentation-metadata-invalid',
	INVALID_SOURCE: 'presentation-source-invalid',
	UNKNOWN_FIELD: 'presentation-field-unknown',
	UNSUPPORTED_VERSION: 'presentation-version-unsupported'
};

interface ValidationIssue {
	code: ValidationCode;
	severity: 'error' | 'warning';
	path: string;
	message: string;
}
interface ValidatedDocument {
	path: string;
	kind: DocumentKind;
	/** Presentation format version. Null for a document without a format version. */
	version: number | null;
}
interface ValidateReport {
	schema: 'deckmark-validate/1';
	input: string;
	type: 'document' | 'manifest' | 'project' | 'archive';
	valid: boolean;
	summary: { errors: number; warnings: number };
	manifest: { path: string; version: number | null } | null;
	documents: ValidatedDocument[];
	issues: ValidationIssue[];
}
type Findings = Pick<ValidateReport, 'type' | 'manifest' | 'documents' | 'issues'>;

export interface ValidateInput {
	input: string;
	concurrency: number;
	timeoutMs: number;
	json: boolean;
	strict: boolean;
}

function error(code: ValidationCode, path: string, message: string): ValidationIssue {
	return { code, severity: 'error', path, message };
}

function warning(code: ValidationCode, path: string, message: string): ValidationIssue {
	return { code, severity: 'warning', path, message };
}

/** Decodes text with the rules of the import, and adds an issue for a refused file. */
function decodeText(bytes: Uint8Array, path: string, issues: ValidationIssue[]): string | null {
	let text: string;
	try {
		text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
	} catch {
		issues.push(error('encoding-invalid', path, 'The file is not UTF-8 text.'));
		return null;
	}
	if (!text.includes('\u0000')) return text;
	issues.push(error('text-nul', path, 'The file contains a NUL character.'));
	return null;
}

/** Validates a text document. Its name and content select the kind. */
async function validateMarkdown(
	text: string,
	path: string,
	deadline: Deadline,
	issues: ValidationIssue[],
	declaredKind?: DocumentKind
): Promise<ValidatedDocument> {
	const kind = documentKindForFile({
		name: path,
		content: text,
		...(declaredKind && !isMarkdownExtension(path) ? { kind: declaredKind } : {})
	});
	const document: ValidatedDocument = { path, kind, version: null };
	if (kind === 'code') return document;
	if (kind === 'presentation') {
		try {
			document.version = deadline.runSync(() => parsePresentation(text)).version;
		} catch (cause) {
			if (!(cause instanceof PresentationFormatError)) throw cause;
			issues.push(error(PRESENTATION_CODES[cause.code], path, cause.message));
		}
		return document;
	}
	if (/^\uFEFF?---[ \t]*\r?\n/.test(text)) {
		const { raw } = stripFrontmatter(text);
		if (!raw.replace(/^\uFEFF/, ''))
			issues.push(
				warning('frontmatter-unclosed', path, 'The front matter is not closed. It is body text.')
			);
		else if ((await parseFrontmatter(text)).error)
			issues.push(
				warning('frontmatter-invalid', path, 'The front matter is not valid YAML. It is body text.')
			);
	}
	return document;
}

const MANIFEST_FIELDS = new Set(['format', 'schemaVersion', 'name', 'documents']);
const DOCUMENT_FIELDS = new Set(['path', 'kind', 'mime']);

interface ParsedManifest {
	version: number | null;
	roles: ReturnType<typeof parseProjectManifest>['documents'];
	/** Path of each document, by the key that the roles use. */
	paths: Map<string, string>;
}

/** Parses the manifest and reports the fields that the application ignores. */
function validateManifest(
	bytes: Uint8Array,
	path: string,
	issues: ValidationIssue[]
): ParsedManifest {
	const empty = { version: null, roles: new Map(), paths: new Map() };
	const text = decodeText(bytes, path, issues);
	if (text === null) return empty;
	try {
		const { documents } = parseProjectManifest(text);
		const value = JSON.parse(text) as Record<string, unknown> & { schemaVersion: number };
		const unknown = Object.keys(value).filter(
			(key) => !MANIFEST_FIELDS.has(key) || (key === 'documents' && value.schemaVersion === 1)
		);
		if (documents.size)
			for (const entry of value.documents as object[])
				unknown.push(...Object.keys(entry).filter((key) => !DOCUMENT_FIELDS.has(key)));
		if (unknown.length)
			issues.push(
				warning(
					'manifest-field-unknown',
					path,
					`These fields are ignored: ${[...new Set(unknown)].join(', ')}.`
				)
			);
		for (const [key, role] of documents) {
			if (!archiveDocumentRole(key, role.kind, role.mime))
				issues.push(
					error(
						'manifest-type-mismatch',
						path,
						`The type of the document does not match its path: ${key}`
					)
				);
		}
		const paths = documents.size
			? new Map(
					(value.documents as Array<{ path: string }>).map(({ path }) => [
						pathKey(path),
						projectPath(path)
					])
				)
			: new Map<string, string>();
		return { version: value.schemaVersion, roles: documents, paths };
	} catch (cause) {
		if (!(cause instanceof ProjectFormatError)) throw cause;
		issues.push(error(cause.code, path, cause.message));
		return empty;
	}
}

async function validateDirectory(root: string, input: ValidateInput): Promise<Findings> {
	const deadline = new Deadline(input.timeoutMs);
	const issues: ValidationIssue[] = [];
	const paths = await walkFiles(root, { deadline });
	const metadata = await formatFiles(root, deadline);
	for (const path of metadata)
		if (!FORMAT_FILES.has(path))
			issues.push(error('path-reserved', path, 'The .mdsh folder is reserved for format data.'));
	const byKey = new Map<string, string>();
	for (const path of paths) {
		try {
			const key = pathKey(projectPath(path));
			if (key.startsWith('.mdsh/'))
				issues.push(error('path-reserved', path, 'The .mdsh folder is reserved for format data.'));
			else if (byKey.has(key))
				issues.push(
					error('path-duplicate', path, `The path differs only by form from ${byKey.get(key)}.`)
				);
			else byKey.set(key, path);
		} catch {
			issues.push(error('path-not-portable', path, 'The path is not portable.'));
		}
	}
	let manifest: Findings['manifest'] = null;
	let roles: ParsedManifest['roles'] = new Map();
	let listed: ParsedManifest['paths'] = new Map();
	if (metadata.includes(PROJECT_MANIFEST_PATH)) {
		const bytes = await readBytes(root, PROJECT_MANIFEST_PATH, {
			deadline,
			maxBytes: 1024 * 1024
		});
		const parsed = validateManifest(bytes, PROJECT_MANIFEST_PATH, issues);
		manifest = { path: PROJECT_MANIFEST_PATH, version: parsed.version };
		roles = parsed.roles;
		listed = parsed.paths;
	}
	for (const [key, path] of listed) {
		if (byKey.has(key)) continue;
		// The scan ignores folders such as build. The manifest can still name them.
		const found = await readBytes(root, path, { deadline }).then(
			() => true,
			(cause: unknown) => {
				if (cause instanceof CliError && cause.code === 'input-not-found') return false;
				throw cause;
			}
		);
		if (found) byKey.set(key, path);
		else
			issues.push(
				error(
					'manifest-document-missing',
					PROJECT_MANIFEST_PATH,
					`The document is missing: ${path}`
				)
			);
	}
	const candidates = [...byKey].filter(
		([key, path]) => roles.has(key) || TEXT_EXTENSION.test(path)
	);
	if (!candidates.length && !issues.length)
		throw new CliError(EXIT.INPUT, 'no-documents', 'The input contains no documents');
	const documents = await mapPool(
		candidates,
		input.concurrency,
		deadline,
		async ([key, path]): Promise<ValidatedDocument> => {
			const kind = roles.get(key)?.kind;
			if (kind === 'image' || kind === 'pdf') return { path, kind, version: null };
			const text = decodeText(await readBytes(root, path, { deadline }), path, issues);
			if (kind === 'code' || text === null)
				return { path, kind: kind ?? documentKindForFile({ name: path }), version: null };
			return validateMarkdown(text, path, deadline, issues, kind);
		}
	);
	return { type: 'project', manifest, documents, issues };
}

/** Lists the `.mdsh` folder, which the project scan ignores. */
async function formatFiles(root: string, deadline: Deadline): Promise<string[]> {
	const folder = join(root, '.mdsh');
	const exists = await requireDirectory(folder).then(
		() => true,
		() => false
	);
	return exists ? (await walkFiles(folder, { deadline })).map((path) => `.mdsh/${path}`) : [];
}

/** Validates a project archive with the reader of the application. */
async function validateArchive(
	root: string,
	name: string,
	input: ValidateInput
): Promise<Findings> {
	const deadline = new Deadline(input.timeoutMs);
	const issues: ValidationIssue[] = [];
	const bytes = await readBytes(root, name, { deadline, maxBytes: PROJECT_ARCHIVE_BYTES });
	const documents: ValidatedDocument[] = [];
	let manifest: Findings['manifest'] = null;
	try {
		const file = new File([bytes as BlobPart], name);
		const project = await readProjectZip(file);
		deadline.check();
		if (project.manifest) {
			const { default: JSZip } = await import('jszip');
			const entry = (await JSZip.loadAsync(bytes)).file(PROJECT_MANIFEST_PATH)!;
			const parsed = validateManifest(
				await entry.async('uint8array'),
				PROJECT_MANIFEST_PATH,
				issues
			);
			manifest = { path: PROJECT_MANIFEST_PATH, version: parsed.version };
		}
		for (const document of project.documents) {
			const { relativePath: path, kind, content } = document;
			if (kind === 'image' || kind === 'pdf' || kind === 'code')
				documents.push({ path, kind, version: null });
			else documents.push(await validateMarkdown(content, path, deadline, issues, kind));
		}
	} catch (cause) {
		if (cause instanceof CliError) throw cause;
		if (cause instanceof ProjectFormatError) issues.push(error(cause.code, name, cause.message));
		else if (cause instanceof ImportReadError)
			issues.push(error('text-nul', cause.path ?? name, 'The file contains a NUL character.'));
		else if (cause instanceof TypeError)
			issues.push(error('encoding-invalid', name, 'The archive contains text that is not UTF-8.'));
		else
			issues.push(
				error('archive-invalid', name, cause instanceof Error ? cause.message : String(cause))
			);
	}
	return { type: 'archive', manifest, documents, issues };
}

async function validateFile(file: string, input: ValidateInput): Promise<Findings> {
	const root = dirname(file);
	const name = basename(file);
	const extension = extname(name).toLowerCase();
	if (extension === '.zip') return validateArchive(root, name, input);
	const deadline = new Deadline(input.timeoutMs);
	const path = displayPath(file);
	const issues: ValidationIssue[] = [];
	if (extension === '.json') {
		const { version } = validateManifest(await readBytes(root, name, { deadline }), path, issues);
		return { type: 'manifest', manifest: { path, version }, documents: [], issues };
	}
	if (!TEXT_EXTENSION.test(name))
		throw new CliError(
			EXIT.USAGE,
			'unsupported-format',
			`validate supports a Markdown or text file, a project manifest, a project archive, or a directory: ${input.input}`
		);
	const text = decodeText(await readBytes(root, name, { deadline }), path, issues);
	const documents: ValidatedDocument[] =
		text === null
			? [{ path, kind: documentKindForFile({ name }), version: null }]
			: [await validateMarkdown(text, path, deadline, issues)];
	return { type: 'document', manifest: null, documents, issues };
}

async function validate(input: ValidateInput): Promise<Findings> {
	const absolute = resolve(input.input);
	const file = await requireFile(absolute).catch(() => null);
	if (file) return validateFile(file, input);
	return validateDirectory(await requireDirectory(absolute), input);
}

function plural(count: number, noun: string): string {
	return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

export async function runValidate(input: ValidateInput): Promise<number> {
	const findings = await validate(input);
	const byPath = (a: { path: string }, b: { path: string }) => compareCodePoints(a.path, b.path);
	const issues = findings.issues.sort(
		(a, b) =>
			byPath(a, b) || compareCodePoints(a.code, b.code) || compareCodePoints(a.message, b.message)
	);
	const errors = issues.filter((issue) => issue.severity === 'error').length;
	const warnings = issues.length - errors;
	const report: ValidateReport = {
		schema: 'deckmark-validate/1',
		input: displayPath(resolve(input.input)),
		type: findings.type,
		valid: errors === 0,
		summary: { errors, warnings },
		manifest: findings.manifest,
		documents: findings.documents.sort(byPath),
		issues
	};
	if (input.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
	else {
		for (const issue of issues)
			process.stdout.write(`${issue.path}: ${issue.severity} ${issue.code}: ${issue.message}\n`);
		process.stdout.write(
			`Validated ${plural(report.documents.length, 'document')}: ${plural(errors, 'error')}, ${plural(warnings, 'warning')}.\n`
		);
	}
	return errors > 0 || (input.strict && warnings > 0) ? EXIT.CHECK_FAILED : EXIT.OK;
}
