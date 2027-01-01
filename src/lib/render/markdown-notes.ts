// Footnotes (`[^id]`) and GitHub alerts (`> [!NOTE]`) for marked.
// One instance serves one parse, because footnotes are numbered per document.

import type { Marked, Parser, Token, Tokens } from 'marked';
import { escapeHTML } from '../html-escape';

export const ALERT_TYPES = ['note', 'tip', 'important', 'warning', 'caution'] as const;
export type AlertType = (typeof ALERT_TYPES)[number];

/** The marker of a GitHub alert. It must be alone on the first quote line. */
export const ALERT_MARKER = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i;

export interface NoteOptions {
	/** Keeps element ids unique when several documents share one page. */
	idPrefix?: string | undefined;
	alertLabels?: Record<AlertType, string> | undefined;
	footnotesLabel?: string | undefined;
	/** Accessible name of a back link. `{n}` is the footnote number. */
	footnoteBackLabel?: string | undefined;
}

const DEFINITION = /^ {0,3}\[\^([^\]\s]{1,200})\]:[ \t]*/;
/** A line that starts another block cannot continue a footnote without an indent. */
const BLOCK_START =
	/^ {0,3}(?:\[\^[^\]\s]{1,200}\]:|#{1,6}(?:\s|$)|>|```|~~~|\$\$|<|\||[-+*](?:\s|$)|\d{1,9}[.)]\s|(?:[-*_][ \t]*){3,}$)/;

/** A blank line, a footnote definition, or a line that interrupts a paragraph. */
const PARAGRAPH_END =
	/\n(?:[ \t]*(?:\n|$)| {0,3}(?:\[\^[^\]\s]{1,200}\]:|#{1,6}(?:\s|$)|>|`{3,}[^`\n]*\n|~{3,}|(?:[-+*]|1[.)])[ \t]+\S))/;

type DefinitionToken = Tokens.Generic & { key: string; tokens: Token[] };

/** Reads the definition line and its indented or lazy continuation lines. */
function readDefinition(src: string, start: number): { raw: string; body: string } {
	const body: string[] = [];
	let offset = 0;
	let end = 0;
	let blank = 0;
	while (offset < src.length) {
		const newline = src.indexOf('\n', offset);
		const next = newline < 0 ? src.length : newline + 1;
		const line = src.slice(offset, newline < 0 ? src.length : newline);
		if (offset === 0) body.push(line.slice(start));
		else if (!line.trim()) blank++;
		else {
			const indent = /^(?: {4}|\t)/.exec(line)?.[0].length;
			if (indent === undefined && (blank > 0 || BLOCK_START.test(line))) break;
			body.push(...Array<string>(blank).fill(''), line.slice(indent ?? 0));
			blank = 0;
		}
		offset = next;
		// Trailing blank lines belong to the next block.
		if (line.trim() || end === 0) end = next;
	}
	return { raw: src.slice(0, end), body: body.join('\n') };
}

/** Removes the first `length` source characters from inline tokens. */
function dropInline(tokens: Token[], length: number): void {
	let remaining = length;
	while (remaining > 0 && tokens.length > 0) {
		const token = tokens[0] as Tokens.Text;
		if (token.raw.length <= remaining) {
			remaining -= token.raw.length;
			tokens.shift();
			continue;
		}
		tokens[0] = { ...token, raw: token.raw.slice(remaining), text: token.text.slice(remaining) };
		remaining = 0;
	}
}

/** Gives each footnote mark its source text, for content that has no links. */
function plainMarks(tokens: Token[]): Token[] {
	return tokens.map((token) => {
		if (token.type === 'footnoteReference')
			return { type: 'text', raw: token.raw, text: token.raw } as Tokens.Text;
		const children = (token as Tokens.Generic).tokens;
		return children ? ({ ...token, tokens: plainMarks(children) } as Token) : token;
	});
}

/** Adds the rules to `marked`. Call the result after the parse for the notes. */
export function useNotes(marked: Marked, source: string, options: NoteOptions): () => string {
	const prefix = options.idPrefix ?? '';
	const definitions = new Map<string, Token[]>();
	const used = new Map<string, { number: number; count: number }>();
	let parser: Parser | undefined;

	marked.use({
		renderer: {
			blockquote({ tokens }) {
				const first = tokens[0];
				if (first?.type !== 'paragraph') return false;
				const paragraph = first as Tokens.Paragraph;
				const marker = ALERT_MARKER.exec(paragraph.text);
				if (!marker) return false;
				const type = marker[1]!.toLowerCase() as AlertType;
				const inline = [...paragraph.tokens];
				dropInline(inline, marker[0].length);
				const body =
					(inline.length ? `<p>${this.parser.parseInline(inline)}</p>\n` : '') +
					this.parser.parse(tokens.slice(1));
				const label = options.alertLabels?.[type] ?? type;
				return `<div class="mdsh-alert mdsh-alert-${type}" role="note">\n<p class="mdsh-alert-title">${escapeHTML(label)}</p>\n${body}</div>\n`;
			}
		}
	});

	// Without a footnote opener, the footnote rules have no work.
	if (!source.includes('[^')) return () => '';

	marked.use({
		renderer: {
			// The alternative text is an attribute, so it cannot hold a link.
			image(token) {
				if (token.tokens) token.tokens = plainMarks(token.tokens);
				return false;
			}
		},
		extensions: [
			{
				name: 'footnoteDefinition',
				level: 'block',
				// A definition ends the paragraph before it. The search stops where the
				// paragraph ends, so it does not read the rest of a long note.
				start(src: string) {
					const end = PARAGRAPH_END.exec(src);
					return end?.[0].endsWith(']:') ? end.index : undefined;
				},
				tokenizer(src: string) {
					const head = DEFINITION.exec(src);
					if (!head) return undefined;
					const { raw, body } = readDefinition(src, head[0].length);
					const key = head[1]!.toLowerCase();
					const tokens: Token[] = [];
					this.lexer.blockTokens(body, tokens);
					// The first definition of a label wins.
					if (!definitions.has(key)) definitions.set(key, tokens);
					return { type: 'footnoteDefinition', raw, key, tokens } as DefinitionToken;
				},
				renderer: () => ''
			},
			{
				name: 'footnoteReference',
				level: 'inline',
				start(src: string) {
					const index = src.indexOf('[^');
					return index < 0 ? undefined : index;
				},
				// marked reads inline text after all blocks, so the set is complete.
				tokenizer(src: string) {
					const match = /^\[\^([^\]\s]{1,200})\]/.exec(src);
					const key = match?.[1]!.toLowerCase();
					if (!match || !definitions.has(key!)) return undefined;
					return { type: 'footnoteReference', raw: match[0], key };
				},
				renderer(token) {
					parser = this.parser;
					const key = (token as Tokens.Generic).key as string;
					let note = used.get(key);
					if (!note) used.set(key, (note = { number: used.size + 1, count: 0 }));
					note.count++;
					const again = note.count > 1 ? `-${note.count}` : '';
					return `<sup class="footnote-ref"><a href="#${prefix}mdsh-fn-${note.number}" id="${prefix}mdsh-fnref-${note.number}${again}">${note.number}</a></sup>`;
				}
			}
		]
	});

	return () => {
		if (!parser) return '';
		// A note can refer to a later note. The map iteration also visits it.
		const bodies: string[] = [];
		for (const key of used.keys()) bodies.push(parser.parse(definitions.get(key)!));
		const items = [...used.values()].map((note, index) => {
			const label = escapeHTML(
				(options.footnoteBackLabel ?? '{n}').replace('{n}', String(note.number))
			);
			const links = Array.from({ length: note.count }, (_, at) => {
				const again = at ? `-${at + 1}` : '';
				return ` <a href="#${prefix}mdsh-fnref-${note.number}${again}" class="footnote-backref" aria-label="${label}">↩${at ? `<sup>${at + 1}</sup>` : ''}</a>`;
			}).join('');
			const body = bodies[index]!;
			const withLinks = body.endsWith('</p>\n')
				? `${body.slice(0, -5)}${links}</p>\n`
				: body + links;
			return `<li id="${prefix}mdsh-fn-${note.number}">${withLinks}</li>\n`;
		});
		return `<section class="footnotes" aria-label="${escapeHTML(options.footnotesLabel ?? '')}">\n<ol>\n${items.join('')}</ol>\n</section>\n`;
	};
}
