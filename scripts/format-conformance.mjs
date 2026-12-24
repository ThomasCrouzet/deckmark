// Independent reader for the portable formats and the conformance corpus.
//
// This file follows docs/presentation-format.md and docs/FORMAT-COMPATIBILITY.md.
// It imports no application code, so it proves that the specification, the schemas
// and the corpus are sufficient for a second implementation. Do not import the
// production parser here.
//
//   node scripts/format-conformance.mjs [--json] [--corpus <directory>]

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { inflateRawSync } from 'node:zlib';

const root = resolve(import.meta.dirname, '..');
const ID = '[A-Za-z0-9][A-Za-z0-9._:-]{0,127}';
const marker = (body) => new RegExp(`^[ \\t]*<!-- ${body} -->[ \\t]*\\r?$`);
const LITERAL = marker('mdsh-literal');
const SLIDE = marker(`mdsh-slide:(${ID})`);
const ELEMENT = marker(`mdsh-element:(${ID})`);
const END = marker(`mdsh-end-element:(${ID}) gap=([01])(?: fence=([bt])([0-9]+))?`);
const METADATA = /^[ \t]*<!-- mdsh-presentation[ \t]*\r?$/;
const TERMINATOR = /^[ \t]*--!?>[ \t]*\r?$/;
const FRONT_MATTER = /^---\s*\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const MARKDOWN_PATH = /\.(?:md|markdown|mdx)$/i;
const TEXT_PATH = /\.(?:md|markdown|mdx|txt)$/i;

const schemas = new Map(
	['presentation-v1', 'project-manifest-v1', 'project-manifest-v2'].map((name) => [
		name,
		JSON.parse(readFileSync(join(root, `docs/schemas/${name}.schema.json`), 'utf8'))
	])
);

export class FormatError extends Error {
	constructor(code, message, path) {
		super(message);
		this.code = code;
		this.path = path;
	}
}

function refuse(code, message, path) {
	throw new FormatError(code, message, path);
}

/** Returns the schema violations. It supports the keywords that the schemas use. */
export function schemaErrors(schema, value, path = '$', document = schema) {
	if (schema === true) return [];
	if (schema === false) return [{ path, keyword: 'false' }];
	if (schema.$ref) {
		const target = schema.$ref
			.slice(2)
			.split('/')
			.reduce((node, key) => node[key], document);
		return schemaErrors(target, value, path, document);
	}
	/** @type {Array<{ path: string, keyword: string }>} */
	const errors = [];
	const report = (keyword, at = path) => errors.push({ path: at, keyword });
	const check = (inner, item, at) => errors.push(...schemaErrors(inner, item, at, document));
	const object = typeof value === 'object' && value !== null && !Array.isArray(value);
	const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
	const integer = schema.type === 'integer' && Number.isInteger(value);
	if (schema.type && !integer && ![schema.type].flat().includes(type)) {
		report('type');
		return errors;
	}
	if ('const' in schema && value !== schema.const) report('const');
	if (schema.enum && !schema.enum.includes(value)) report('enum');
	if (type === 'number') {
		if (value < schema.minimum) report('minimum');
		if (value > schema.maximum) report('maximum');
	}
	if (type === 'string') {
		if (value.length > schema.maxLength) report('maxLength');
		if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) report('pattern');
	}
	if (type === 'array') {
		if (value.length < schema.minItems) report('minItems');
		if (value.length > schema.maxItems) report('maxItems');
		if (schema.items)
			value.forEach((item, index) => check(schema.items, item, `${path}[${index}]`));
	}
	if (object) {
		const properties = schema.properties ?? {};
		for (const key of schema.required ?? [])
			if (!Object.hasOwn(value, key)) report('required', `${path}.${key}`);
		for (const [key, item] of Object.entries(value)) {
			if (Object.hasOwn(properties, key)) check(properties[key], item, `${path}.${key}`);
			else if (schema.additionalProperties === false)
				report('additionalProperties', `${path}.${key}`);
		}
	}
	for (const inner of schema.allOf ?? []) check(inner, value, path);
	if (schema.if) {
		const branch = schemaErrors(schema.if, value, path, document).length ? 'else' : 'then';
		if (schema[branch] !== undefined) check(schema[branch], value, path);
	}
	return errors;
}

/** Splits text at LF. `raw` keeps the line ending and `text` can end with CR. */
function linesOf(text) {
	const lines = [];
	for (let start = 0; start < text.length;) {
		const newline = text.indexOf('\n', start);
		const next = newline < 0 ? text.length : newline + 1;
		lines.push({
			text: text.slice(start, newline < 0 ? next : newline),
			raw: text.slice(start, next)
		});
		start = next;
	}
	return lines;
}

function nextFence(line, fence) {
	if (!fence) return /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? '';
	const close = /^ {0,3}(`+|~+)[ \t]*\r?$/.exec(line)?.[1];
	return close && close[0] === fence[0] && close.length >= fence.length ? '' : fence;
}

/** Marks each line: `plain` is false inside a fence and after a literal prefix. */
function scan(lines) {
	let fence = '';
	let escaped = false;
	return lines.map((line) => {
		const plain = !fence && !escaped;
		const prefix = plain && LITERAL.test(line.text);
		if (!prefix) fence = nextFence(line.text, fence);
		escaped = prefix;
		return { ...line, plain, prefix };
	});
}

/** Finds the end of the element that starts before `from`. */
function elementEnd(lines, from, id) {
	const isEnd = (line) => END.exec(line.text)?.[1] === id;
	const rest = scan(lines.slice(from));
	const plain = rest.findIndex((line) => line.plain && !line.prefix && isEnd(line));
	if (plain >= 0) return from + plain;
	const last = rest.findLastIndex(isEnd);
	return last < 0 ? -1 : from + last;
}

/**
 * Reads the body as tokens. An element is one token, so a separator, a marker and
 * a fence inside its content have no effect on the structure.
 */
function tokens(lines) {
	const result = [];
	let fence = '';
	let math = false;
	let escaped = false;
	for (let index = 0; index < lines.length; index += 1) {
		const { text, raw } = lines[index];
		const plain = !fence && !escaped;
		if (plain && LITERAL.test(text)) {
			result.push({ kind: 'text', raw });
			escaped = true;
			continue;
		}
		const id = plain ? ELEMENT.exec(text)?.[1] : undefined;
		const end = id ? elementEnd(lines, index + 1, id) : -1;
		if (end >= 0) {
			result.push({
				kind: 'element',
				id,
				lines: lines.slice(index + 1, end),
				end: lines[end].text
			});
			index = end;
			math = false;
			continue;
		}
		const isolated = index === 0 || lines[index - 1].text.trim() === '';
		if (plain && !math && isolated && /^-{3,}[ \t]*\r?$/.test(text)) {
			result.push({ kind: 'separator' });
			continue;
		}
		if (plain && METADATA.test(text)) result.push({ kind: 'metadata', index, raw });
		else if (plain && id) result.push({ kind: 'open-element', id, raw });
		else if (plain && SLIDE.test(text))
			result.push({ kind: 'slide', id: SLIDE.exec(text)[1], raw });
		else result.push({ kind: 'text', raw });
		if (!fence && math) math = !text.includes('$$');
		else if (plain && /^ {0,3}\$\$/.test(text)) math = !text.trimStart().slice(2).includes('$$');
		fence = nextFence(text, fence);
		escaped = false;
	}
	return result;
}

function splitFrontMatter(text) {
	const mark = text.startsWith('\uFEFF') ? 1 : 0;
	const length = mark + (FRONT_MATTER.exec(text.slice(mark))?.[0].length ?? 0);
	return { frontMatter: text.slice(0, length), body: text.slice(length) };
}

/** True when the file has a metadata block outside fences, elements and front matter. */
export function isPresentation(text) {
	return tokens(linesOf(splitFrontMatter(text).body)).some((token) => token.kind === 'metadata');
}

const dropBreak = (text) => text.replace(/\r?\n$/, '');

function elementText(token) {
	const [, id, gap, letter, length] = END.exec(token.end);
	let text = token.lines.map((line) => line.raw).join('');
	const source = (message) => refuse('presentation-source-invalid', `Element ${id} ${message}`);
	const takeBreak = () => {
		if (!text.endsWith('\n')) source('has invalid source framing.');
		text = dropBreak(text);
	};
	if (letter) {
		if (Number(length) < 3 || Number(length) > 2 * 1024 * 1024) source('has an invalid fence.');
		const fence = (letter === 'b' ? '`' : '~').repeat(Number(length));
		takeBreak();
		if (!text.endsWith(fence)) source('has an invalid synthetic fence.');
		text = text.slice(0, -fence.length);
	}
	if (gap === '1') takeBreak();
	const lines = scan(linesOf(text));
	if (lines.at(-1)?.prefix) source('ends with an incomplete literal prefix.');
	return lines
		.filter((line) => !line.prefix)
		.map((line) => line.raw)
		.join('');
}

function imageSource(text) {
	const match = /^!\[[^\]\r\n]*\]\(([\s\S]*)\)$/.exec(text);
	const source = match?.[1].replace(/\\([\s\S])/g, '$1');
	if (source === undefined || /[\r\n\0]/.test(source))
		refuse('presentation-source-invalid', 'An image element must contain one Markdown image.');
	return source;
}

/** Refuses a connector to an element that is not on its slide. */
function checkConnectors(slide) {
	const ids = new Set(slide.elements.map((element) => element.id));
	for (const { id, startId, endId } of slide.elements)
		for (const end of [startId, endId])
			if (end !== undefined && (!ids.has(end) || end === id))
				refuse('presentation-metadata-invalid', `Element ${id} has an invalid connector.`);
	return slide;
}

/** Applies the rules that the schema cannot state. */
function checkMetadata(value) {
	if (typeof value !== 'object' || value === null || Array.isArray(value))
		refuse('presentation-metadata-invalid', 'The metadata is not an object.');
	if (value.version !== 1)
		refuse('presentation-version-unsupported', `Version ${value.version} is not supported.`);
	const errors = schemaErrors(schemas.get('presentation-v1'), value);
	if (errors.length) {
		const { keyword, path } = errors[0];
		const unknown = keyword === 'additionalProperties';
		refuse(
			unknown ? 'presentation-field-unknown' : 'presentation-metadata-invalid',
			`${path}: ${keyword}`
		);
	}
	const invalid = (message) => refuse('presentation-metadata-invalid', message);
	const slides = new Set();
	const elements = new Set();
	for (const slide of value.slides) {
		if (slides.has(slide.id)) invalid(`Duplicate slide ${slide.id}.`);
		slides.add(slide.id);
		checkConnectors(slide);
		for (const element of slide.elements) {
			if (elements.has(element.id)) invalid(`Duplicate element ${element.id}.`);
			elements.add(element.id);
			const { x, y, width, height } = element;
			const connector = element.type === 'line' || element.type === 'arrow';
			if (x > value.width || y > value.height) invalid(`Element ${element.id} is outside.`);
			if (x + width > value.width || y + height > value.height || x + width < 0 || y + height < 0)
				invalid(`Element ${element.id} extends outside.`);
			if (connector && (width < -value.width || height < -value.height))
				invalid(`Element ${element.id} is too large.`);
			if (element.type !== 'image' && element.content.length > 2 * 1024 * 1024)
				invalid(`Element ${element.id} is too long.`);
			if (element.type === 'image' && /[\r\n\0]/.test(element.content))
				invalid(`Element ${element.id} has an invalid image source.`);
		}
	}
	return value;
}

/** Values of a text element that the reader adds for unmarked text. */
const ADDED_TEXT = {
	type: 'text',
	x: 80,
	y: 80,
	width: 480,
	height: 180,
	rotation: 0,
	fill: 'transparent',
	stroke: 'none',
	strokeWidth: 0,
	color: '#111827',
	fontSize: 40,
	textAlign: 'left'
};

const rawText = (part) => part.map((token) => token.raw).join('');

/**
 * Reads a slide without end markers. The content of an element continues to the next
 * element marker, less two line breaks. This early framing has no literal prefix.
 */
function earlyBlocks(content) {
	const starts = content.flatMap((token, index) => (token.kind === 'open-element' ? [index] : []));
	const contents = starts.map((start, index) => {
		const text = rawText(content.slice(start + 1, starts[index + 1]));
		return [content[start].id, index < starts.length - 1 ? dropBreak(dropBreak(text)) : text];
	});
	const before = rawText(content.slice(0, starts[0]));
	return { contents, unmarked: starts.length ? dropBreak(dropBreak(before)) : before };
}

/** Joins the body of one slide with its metadata. */
function readSlide(base, content) {
	const source = (message) => refuse('presentation-source-invalid', message);
	const blocks = content.filter((token) => token.kind === 'element');
	const text = content.filter((token) => token.kind !== 'element');
	if (blocks.length && text.some((token) => token.kind === 'open-element'))
		source('An element has no end marker.');
	if (!blocks.length && text.some((token) => END.test(token.raw.replace(/\n$/, ''))))
		source('An element end marker has no start.');
	const { contents: list, unmarked } = blocks.length
		? { contents: blocks.map((block) => [block.id, elementText(block)]), unmarked: rawText(text) }
		: earlyBlocks(content);
	const contents = new Map(list);
	if (contents.size !== list.length) source('An element occurs two times.');
	const hasText = unmarked.trim() !== '';
	const isSource = (element) => element.type === 'text' || element.type === 'image';
	for (const id of contents.keys())
		if (!base.elements.some((element) => element.id === id && isSource(element)))
			source(`Element ${id} is not in the metadata.`);
	const free = base.elements.filter(
		(element) => element.type === 'text' && !contents.has(element.id)
	);
	if (hasText && free.length > 1) source('Unmarked text is ambiguous.');
	const elements = [];
	for (const element of base.elements) {
		if (!isSource(element)) elements.push(element);
		else if (contents.has(element.id)) {
			const value = contents.get(element.id);
			elements.push({ ...element, content: element.type === 'image' ? imageSource(value) : value });
		} else if (hasText && element === free[0]) elements.push({ ...element, content: unmarked });
	}
	if (hasText && !free.length)
		elements.push({ ...ADDED_TEXT, id: `added-text-${base.id}`, content: unmarked });
	// The body can remove an element to which a connector is attached.
	return checkConnectors({ ...base, elements });
}

/** Reads one presentation and returns its deck. Throws FormatError. */
export function readPresentation(text) {
	const { frontMatter, body } = splitFrontMatter(text);
	const lines = linesOf(body);
	const all = tokens(lines);
	const blocks = all.filter((token) => token.kind === 'metadata');
	if (blocks.length !== 1)
		refuse('presentation-source-invalid', `The file has ${blocks.length} metadata blocks.`);
	const start = blocks[0].index;
	const length = lines.slice(start + 1).findIndex((line) => TERMINATOR.test(line.text));
	if (length < 0) refuse('presentation-json-invalid', 'The metadata block is not closed.');
	const raw = (part) => part.map((line) => line.raw).join('');
	if (raw(lines.slice(start + length + 2)).trim())
		refuse('presentation-source-invalid', 'The metadata block is not the last content.');
	let value;
	try {
		value = JSON.parse(raw(lines.slice(start + 1, start + 1 + length)).trim());
	} catch {
		refuse('presentation-json-invalid', 'The metadata is not JSON.');
	}
	const metadata = checkMetadata(value);
	const content = dropBreak(dropBreak(raw(lines.slice(0, start))));
	const parts = [[]];
	for (const token of tokens(linesOf(content))) {
		if (token.kind === 'separator') parts.push([]);
		else parts.at(-1).push(token);
	}
	// The blank line before a separator and the blank line after it are framing.
	parts.forEach((part, index) => {
		const trim = (token, edit) => {
			if (token?.raw !== undefined) token.raw = edit(token.raw);
		};
		if (index < parts.length - 1) {
			for (let count = 2; count > 0 && part.at(-1)?.raw?.endsWith('\n'); count -= 1) {
				trim(part.at(-1), dropBreak);
				if (part.at(-1).raw === '') part.pop();
			}
		}
		if (index > 0) trim(part[0], (value) => value.replace(/^\r?\n/, ''));
	});
	if (content === '' && metadata.slides.length > 1)
		refuse('presentation-source-invalid', 'The body has no slide content.');
	const used = new Set();
	const slides = parts.map((part, index) => {
		const identities = part.filter((token) => token.kind === 'slide');
		const position = part.indexOf(identities[0]);
		const before = part.slice(0, Math.max(0, position));
		if (
			identities.length > 1 ||
			before.some((token) => token.raw === undefined || token.raw.trim())
		)
			refuse('presentation-source-invalid', 'A slide has an invalid identity marker.');
		const id = identities[0]?.id;
		const named = metadata.slides.find((slide) => slide.id === id);
		const sameIndex = metadata.slides[index];
		// A slide that an external editor added has no metadata. It gets default values.
		const base = named ??
			(sameIndex && !used.has(sameIndex.id) ? sameIndex : undefined) ?? {
				id: id ?? `added-slide-${index}`,
				background: '#ffffff',
				notes: '',
				elements: []
			};
		if ((id && base.id !== id) || used.has(base.id))
			refuse('presentation-source-invalid', `Slide ${index + 1} has no matching metadata.`);
		used.add(base.id);
		return readSlide(base, part.slice(position + 1));
	});
	const deck = { ...metadata, slides };
	return frontMatter ? { ...deck, frontmatter: frontMatter } : deck;
}

/** Returns the portable form of a path. Throws FormatError. */
export function portablePath(value) {
	const parts = value.normalize('NFC').split('/');
	const invalid = (part) =>
		!part ||
		/[. ]$/.test(part) ||
		// eslint-disable-next-line no-control-regex
		/[\x00-\x1f\x7f:*?"<>|\\]/.test(part) ||
		/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part);
	if (value.length > 1024 || parts.length > 9 || parts.some(invalid))
		refuse('path-not-portable', `The path ${JSON.stringify(value)} is not portable.`);
	return parts.join('/');
}

const MANIFEST = '.mdsh/project.json';
const IMAGE_TYPES = {
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	webp: 'image/webp',
	gif: 'image/gif',
	avif: 'image/avif',
	bmp: 'image/bmp',
	ico: 'image/x-icon'
};

function readManifest(text, warnings) {
	const at = (code, message) => refuse(code, message, MANIFEST);
	let value;
	try {
		value = JSON.parse(text);
	} catch {
		at('manifest-json-invalid', 'The manifest is not JSON.');
	}
	if (typeof value !== 'object' || value === null || Array.isArray(value))
		at('manifest-invalid', 'The manifest is not an object.');
	if (value.format !== 'mdsh-project') at('manifest-format-unknown', 'The format is unknown.');
	const schema = schemas.get(`project-manifest-v${value.schemaVersion}`);
	if (!schema || typeof value.schemaVersion !== 'number')
		at('manifest-version-unsupported', `Version ${value.schemaVersion} is not supported.`);
	const paths = new Map();
	const known = new Set(Object.keys(schema.properties));
	let unknown = Object.keys(value).some((key) => !known.has(key));
	if (Array.isArray(value.documents))
		for (const document of value.documents) {
			if (typeof document?.path !== 'string') break;
			const path = portablePath(document.path);
			if (path.toLowerCase().startsWith('.mdsh/')) at('path-reserved', `${path} is reserved.`);
			if (paths.has(path.toLowerCase())) at('path-duplicate', `${path} occurs two times.`);
			paths.set(path.toLowerCase(), { ...document, path });
			unknown ||= Object.keys(document).some((key) => !['path', 'kind', 'mime'].includes(key));
		}
	const [error] = schemaErrors(schema, value);
	if (error) at('manifest-invalid', `${error.path}: ${error.keyword}`);
	for (const { path, kind, mime } of paths.values()) {
		const extension = path.split('.').at(-1).toLowerCase();
		const matches =
			kind === 'image'
				? IMAGE_TYPES[extension] === mime
				: kind === 'pdf'
					? extension === 'pdf'
					: kind === 'code' || TEXT_PATH.test(path);
		if (!matches) at('manifest-type-mismatch', `The type of ${path} does not match its name.`);
	}
	if (unknown) warnings.push({ code: 'manifest-field-unknown', severity: 'warning' });
	return paths;
}

function decode(bytes, path) {
	let text;
	try {
		text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
	} catch {
		refuse('encoding-invalid', `${path} is not UTF-8.`, path);
	}
	if (text.includes('\0')) refuse('text-nul', `${path} contains a NUL character.`, path);
	return text;
}

/** Reads one text document. A `.txt` file is code unless a manifest declares a kind. */
export function readDocument(bytes, path = 'document.md', kind) {
	const text = decode(bytes, path);
	if (kind === 'code') return { kind: 'code', text, issues: [] };
	const markdown = MARKDOWN_PATH.test(path);
	const declared = markdown ? undefined : kind;
	if (declared === 'presentation' || (declared === undefined && markdown && isPresentation(text)))
		return { kind: 'presentation', deck: readPresentation(text), issues: [] };
	if (markdown || declared === 'note') {
		const opened = /^\uFEFF?---[ \t]*\r?\n/.test(text);
		const open = opened && splitFrontMatter(text).frontMatter.length <= 1;
		const issues = open ? [{ code: 'frontmatter-unclosed', severity: 'warning' }] : [];
		return { kind: 'note', text, issues };
	}
	return { kind: 'code', text, issues: [] };
}

/** Reads one project from a map of path to bytes. */
export function readProject(files) {
	const issues = [];
	const present = new Map();
	for (const path of files.keys()) {
		const key = portablePath(path).toLowerCase();
		if (present.has(key)) refuse('path-duplicate', `${path} occurs two times.`);
		present.set(key, path);
	}
	const manifest = files.has(MANIFEST)
		? readManifest(decode(files.get(MANIFEST), MANIFEST), issues)
		: new Map();
	for (const [key, { path }] of manifest)
		if (!present.has(key)) refuse('manifest-document-missing', `${path} is missing.`, MANIFEST);
	const documents = [];
	for (const [key, path] of present) {
		if (key.startsWith('.mdsh/')) continue;
		const kind = manifest.get(key)?.kind;
		if (kind === 'image' || kind === 'pdf') documents.push({ path, kind });
		else if (kind || TEXT_PATH.test(path)) {
			const document = readDocument(files.get(path), path, kind);
			issues.push(...document.issues);
			documents.push({ path, ...document });
		}
	}
	return { documents, issues };
}

/** Reads the entries of a ZIP archive that uses the stored or deflate method. */
export function readArchive(bytes) {
	const end = bytes.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
	if (end < 0) refuse('archive-invalid', 'The archive has no central directory.');
	const files = new Map();
	let cursor = bytes.readUInt32LE(end + 16);
	for (let count = bytes.readUInt16LE(end + 10); count > 0; count -= 1) {
		if (bytes.readUInt32LE(cursor) !== 0x02014b50) refuse('archive-invalid', 'Invalid entry.');
		const nameLength = bytes.readUInt16LE(cursor + 28);
		const name = bytes.toString('utf8', cursor + 46, cursor + 46 + nameLength);
		const local = bytes.readUInt32LE(cursor + 42);
		const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
		const data = bytes.subarray(start, start + bytes.readUInt32LE(cursor + 20));
		if (!name.endsWith('/'))
			files.set(name, bytes.readUInt16LE(cursor + 10) === 8 ? inflateRawSync(data) : data);
		cursor += 46 + nameLength + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32);
	}
	return files;
}

function listFiles(directory) {
	return readdirSync(directory, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => relative(directory, join(entry.parentPath, entry.name)).split(sep).join('/'))
		.sort();
}

const directoryFiles = (directory) =>
	new Map(listFiles(directory).map((path) => [path, readFileSync(join(directory, path))]));

function read(corpus, entry) {
	const path = join(corpus, entry.path);
	try {
		if (entry.type === 'project') return readProject(directoryFiles(path));
		if (entry.type === 'archive') return readProject(readArchive(readFileSync(path)));
		return readDocument(readFileSync(path), entry.path);
	} catch (error) {
		if (!(error instanceof FormatError)) throw error;
		return { issues: [{ code: error.code, severity: 'error' }] };
	}
}

/** Checks the corpus. Each case lists its failures and the rules not examined. */
export function checkCorpus(corpus = join(root, 'e2e/fixtures/conformance')) {
	const manifest = JSON.parse(readFileSync(join(corpus, 'manifest.json'), 'utf8'));
	const pinned = new Set(['manifest.json']);
	const cases = manifest.cases.map((entry) => {
		const failures = [];
		const skipped = [];
		for (const file of entry.files) {
			pinned.add(file.path);
			const bytes = readFileSync(join(corpus, file.path));
			const hash = createHash('sha256').update(bytes).digest('hex');
			if (hash !== file.sha256) failures.push(`${file.path} has SHA-256 ${hash}`);
		}
		const result = read(corpus, entry);
		const expected = entry.issues.filter(({ code }) => {
			if (code === 'frontmatter-invalid') skipped.push('YAML syntax');
			return code !== 'frontmatter-invalid';
		});
		if (!isDeepStrictEqual(result.issues, expected))
			failures.push(`expected ${JSON.stringify(expected)}, found ${JSON.stringify(result.issues)}`);
		if (entry.type === 'presentation' && entry.valid) {
			const deck = JSON.parse(readFileSync(join(corpus, entry.expected), 'utf8'));
			if (!isDeepStrictEqual(result.deck, deck)) failures.push('the deck is different');
		}
		if (entry.type === 'archive' && entry.valid) {
			const project = readProject(directoryFiles(join(corpus, entry.expected)));
			const byPath = (list) => [...list].sort((a, b) => (a.path < b.path ? -1 : 1));
			if (!isDeepStrictEqual(byPath(result.documents), byPath(project.documents)))
				failures.push('the documents are different');
		}
		return { id: entry.id, passed: failures.length === 0, failures, skipped };
	});
	const unpinned = listFiles(corpus).filter((path) => !pinned.has(path));
	if (unpinned.length)
		cases.push({
			id: 'corpus',
			passed: false,
			failures: unpinned.map((path) => `${path} is not in the manifest`),
			skipped: []
		});
	return { schema: 'deckmark-conformance/1', passed: cases.every((entry) => entry.passed), cases };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	const corpus = process.argv.indexOf('--corpus');
	const report = checkCorpus(corpus < 0 ? undefined : resolve(process.argv[corpus + 1] ?? ''));
	if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
	else {
		for (const entry of report.cases)
			for (const failure of entry.failures) console.error(`${entry.id}: ${failure}`);
		const passed = report.cases.filter((entry) => entry.passed).length;
		console.log(`${passed} of ${report.cases.length} conformance cases passed.`);
	}
	process.exitCode = report.passed ? 0 : 1;
}
