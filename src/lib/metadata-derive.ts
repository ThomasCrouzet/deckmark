import { stripMdExtension } from './file-names';
import { extractWikiLinkTargets } from './wiki-links';
import { getTitle as getFmTitle, stripFrontmatter } from './frontmatter-fields';

export interface MetadataSource {
	name: string;
	content: string;
	isNote: boolean;
}

export interface MetadataValues {
	title: string;
	documentTitle: string;
	tags: string[];
	targets: string[];
}

export interface MetadataSnapshot extends MetadataSource, MetadataValues {
	frontmatterEnd: number;
}

function frontmatterLines(raw: string): string[] {
	const lines = raw
		.replace(/^\uFEFF/, '')
		.replace(/\r\n?/g, '\n')
		.split('\n');
	if (lines[0]?.trim() === '---') lines.shift();
	while (lines.length > 0 && lines.at(-1)!.trim() === '---') lines.pop();
	return lines;
}

function opensYamlQuote(value: string, index: number): boolean {
	let cursor = index - 1;
	while (cursor >= 0 && /\s/.test(value[cursor]!)) cursor--;
	return cursor < 0 || '[,{:-'.includes(value[cursor]!);
}

function isEscaped(value: string, index: number): boolean {
	let backslashes = 0;
	for (let cursor = index - 1; cursor >= 0 && value[cursor] === '\\'; cursor--) backslashes++;
	return backslashes % 2 === 1;
}

/** Removes a YAML comment that is outside quoted text. */
function stripYamlComment(value: string): string {
	let single = false;
	let double = false;
	for (let index = 0; index < value.length; index++) {
		const character = value[index];
		if (character === "'" && !double) {
			if (single) {
				if (value[index + 1] === "'") index++;
				else single = false;
			} else if (opensYamlQuote(value, index)) single = true;
		} else if (character === '"' && !single) {
			if (double) {
				if (!isEscaped(value, index)) double = false;
			} else if (opensYamlQuote(value, index)) double = true;
		} else if (character === '#' && !single && !double) {
			if (index === 0 || /\s/.test(value[index - 1]!)) return value.slice(0, index);
		}
	}
	return value;
}

function splitYamlList(value: string): string[] {
	const items: string[] = [];
	let current = '';
	let single = false;
	let double = false;
	for (let index = 0; index < value.length; index++) {
		const character = value[index]!;
		if (character === "'" && !double) {
			if (single) {
				if (value[index + 1] === "'") {
					current += "''";
					index++;
					continue;
				}
				single = false;
			} else if (opensYamlQuote(value, index)) single = true;
			current += character;
		} else if (character === '"' && !single) {
			if (double) {
				if (!isEscaped(value, index)) double = false;
			} else if (opensYamlQuote(value, index)) double = true;
			current += character;
		} else if (character === ',' && !single && !double) {
			items.push(current);
			current = '';
		} else current += character;
	}
	items.push(current);
	return items.map(unquoteYamlScalar).filter(Boolean);
}

function unquoteYamlScalar(value: string): string {
	const trimmed = stripYamlComment(value.trim()).trim();
	if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
		return trimmed.slice(1, -1).replaceAll("''", "'").trim();
	}
	if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
		return trimmed
			.slice(1, -1)
			.replace(/\\(["\\/bfnrt])/g, (_match, code: string) => {
				const escapes: Record<string, string> = {
					'"': '"',
					'\\': '\\',
					'/': '/',
					b: '\b',
					f: '\f',
					n: '\n',
					r: '\r',
					t: '\t'
				};
				return escapes[code] ?? code;
			})
			.trim();
	}
	return trimmed;
}

function blockScalar(
	lines: string[],
	start: number,
	indicator: string
): { value: string; end: number } {
	const folded = indicator.startsWith('>');
	const chomp = indicator.includes('-') ? 'strip' : indicator.includes('+') ? 'keep' : 'clip';
	const collected: string[] = [];
	let index = start;
	let indentation: number | null = null;
	for (; index < lines.length; index++) {
		const line = lines[index]!;
		if (line.trim() === '') {
			collected.push('');
			continue;
		}
		const indent = /^[ \t]*/.exec(line)![0].length;
		if (indent === 0) break;
		indentation ??= indent;
		collected.push(line.slice(Math.min(indent, indentation)));
	}
	while (collected.length > 0 && collected.at(-1) === '') collected.pop();
	let value: string;
	if (folded) {
		value = '';
		for (let position = 0; position < collected.length; position++) {
			const line = collected[position]!;
			if (line === '') {
				value = value.replace(/ $/, '') + '\n';
				continue;
			}
			const previous = collected[position - 1];
			value +=
				value === '' || value.endsWith('\n') || previous === undefined || previous === ''
					? line
					: ` ${line}`;
		}
	} else value = collected.join('\n');
	if (chomp === 'strip') value = value.replace(/\n+$/, '');
	else if (chomp === 'clip') value = value.replace(/\n+$/, '') + (value ? '\n' : '');
	return { value, end: index };
}

/** Reads the top-level `title` and `tags` keys from a bounded YAML prefix. */
export function fastFrontmatter(raw: string): { title?: string; tags?: string[] } {
	const lines = frontmatterLines(raw);
	const result: { title?: string; tags?: string[] } = {};
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index]!;
		if (/^[ \t]/.test(line)) continue;
		const match = /^(title|tags):(?:[ \t]*(.*))?$/.exec(line);
		if (!match) continue;
		const key = match[1] as 'title' | 'tags';
		const value = (match[2] ?? '').trim();
		if (key === 'title') {
			if (value === '' || /^[|>][+-]?\d*$/.test(value)) {
				if (value === '') continue;
				const block = blockScalar(lines, index + 1, value);
				result.title = block.value;
				index = block.end - 1;
			} else {
				result.title = unquoteYamlScalar(value);
			}
			continue;
		}
		const tagValue = stripYamlComment(value).trim();
		if (tagValue === '') {
			const tags: string[] = [];
			let cursor = index + 1;
			for (; cursor < lines.length; cursor++) {
				const item = lines[cursor]!;
				if (item.trim() === '') continue;
				if (!/^[ \t]+-/.test(item)) break;
				const tag = unquoteYamlScalar(item.replace(/^[ \t]+-[ \t]*/, ''));
				if (tag) tags.push(tag);
			}
			result.tags = tags;
			index = cursor - 1;
		} else if (tagValue.startsWith('[')) {
			// A flow sequence can continue on indented or blank lines.
			let flow = tagValue;
			let cursor = index + 1;
			for (; !flow.endsWith(']') && cursor < lines.length; cursor++) {
				const next = lines[cursor]!;
				if (next.trim() !== '' && !/^[ \t]/.test(next)) break;
				const part = stripYamlComment(next.trim()).trim();
				if (part) flow += ` ${part}`;
			}
			if (flow.endsWith(']')) {
				result.tags = splitYamlList(flow.slice(1, -1));
				index = cursor - 1;
			} else result.tags = splitYamlList(tagValue);
		} else {
			result.tags = splitYamlList(tagValue);
		}
	}
	if (result.tags) result.tags = [...new Set(result.tags)];
	return result;
}

function frontmatterBlockLines(raw: string): string[] {
	const lines = raw
		.replace(/^\uFEFF/, '')
		.replace(/\r\n?/g, '\n')
		.split('\n');
	if (lines[0]?.trim() === '---') lines.shift();
	while (lines.length > 0 && lines.at(-1)!.trim() === '') lines.pop();
	if (lines.at(-1)?.trim() === '---') lines.pop();
	return lines;
}

const BLOCK_SCALAR = /^[|>][+-]?[1-9]?$/;

/**
 * Rejects the common malformed YAML forms without loading js-yaml on the
 * metadata fast path: unbalanced quotes or flow brackets, a second mapping
 * colon in a plain scalar, a value that starts with a colon, and tab
 * indentation. Valid block scalars, nested keys and multi-line flow lists stay
 * accepted. The async frontmatter parser remains the full validator.
 */
function leadingWhitespaceLength(line: string): number {
	let index = 0;
	while (index < line.length && (line[index] === ' ' || line[index] === '\t')) index++;
	return index;
}

function validFrontmatterSyntax(raw: string): boolean {
	const lines = frontmatterBlockLines(raw);
	let quote: "'" | '"' | null = null;
	const flow: Array<'[' | '{'> = [];
	let blockParentIndent = -1;
	for (const line of lines) {
		const leading = leadingWhitespaceLength(line);
		const indentation = line.slice(0, leading);
		if (blockParentIndent >= 0) {
			if (line.trim() === '') continue;
			if (indentation.includes('\t')) return false;
			if (leading > blockParentIndent) continue;
			blockParentIndent = -1;
		}
		if (quote === null && indentation.includes('\t')) return false;
		let colonSeen = false;
		let valueStart = -1;
		let scalarStart = -1;
		for (let index = 0; index < line.length; index++) {
			const character = line[index]!;
			const next = line[index + 1];
			if (quote !== null) {
				if (quote === '"' && character === '\\') {
					index++;
					continue;
				}
				if (character === quote) {
					if (quote === "'" && line[index + 1] === "'") {
						index++;
						continue;
					}
					quote = null;
				}
				continue;
			}
			if (character === "'" || character === '"') {
				if (index === leading || (scalarStart >= 0 && !line.slice(scalarStart, index).trim())) {
					quote = character;
					scalarStart = -1;
					continue;
				}
			} else if (scalarStart >= 0 && !/\s/.test(character)) {
				scalarStart = -1;
			}
			if (character === '#' && (index === 0 || /\s/.test(line[index - 1]!))) break;
			if (index === leading && character === '-' && (next === undefined || /\s/.test(next))) {
				scalarStart = index + 1;
				continue;
			}
			if (character === '[' || character === '{') {
				flow.push(character);
				scalarStart = index + 1;
				continue;
			}
			if (character === ']' || character === '}') {
				const expected = character === ']' ? '[' : '{';
				if (flow.pop() !== expected) return false;
				scalarStart = -1;
				continue;
			}
			if (flow.length > 0) {
				if (character === ',') scalarStart = index + 1;
				else if (character === ':' && (next === undefined || /\s/.test(next))) {
					scalarStart = index + 1;
				}
				continue;
			}
			if (character !== ':') continue;
			if (next !== undefined && !/\s/.test(next)) continue;
			if (!colonSeen) {
				colonSeen = true;
				if (!line.slice(leading, index).trim()) return false;
				valueStart = index + 1;
				scalarStart = index + 1;
				continue;
			}
			return false;
		}
		if (quote === null && flow.length === 0 && colonSeen) {
			const value = stripYamlComment(line.slice(valueStart)).trim();
			if (value.startsWith(':')) return false;
			if (value.startsWith('@') || value.startsWith('`')) return false;
			if (BLOCK_SCALAR.test(value)) blockParentIndent = leading;
		}
	}
	return quote === null && flow.length === 0;
}

export function hasMalformedFrontmatter(content: string): boolean {
	const { raw } = stripFrontmatter(content);
	return raw !== '' && !validFrontmatterSyntax(raw);
}

export function deriveMetadata(source: MetadataSource): MetadataSnapshot {
	const fallback = stripMdExtension(source.name);
	const { content, raw } = stripFrontmatter(source.content);
	const valid = raw === '' || validFrontmatterSyntax(raw);
	const fast = raw && valid ? fastFrontmatter(raw) : {};
	let title = fallback;
	if (raw && valid) {
		title = fast.title?.trim() || getFmTitle({}, content, fallback);
	}
	let tags: string[] = [];
	if (raw && valid && source.isNote) {
		tags = fast.tags ?? [];
	}
	return {
		...source,
		frontmatterEnd: raw.length,
		title,
		documentTitle: raw ? (valid ? title : fallback) : getFmTitle({}, content, fallback),
		tags,
		targets: source.isNote ? extractWikiLinkTargets(source.content) : []
	};
}
