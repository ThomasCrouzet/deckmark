import { remarkCtx, remarkStringifyOptionsCtx, type Editor } from '@milkdown/kit/core';
import { linkSchema } from '@milkdown/kit/preset/commonmark';
import { InputRule } from '@milkdown/kit/prose/inputrules';
import type { Mark, MarkType, Node as ProseNode } from '@milkdown/kit/prose/model';
import { isHistoryTransaction } from '@milkdown/kit/prose/history';
import { Plugin, type EditorState, type Transaction } from '@milkdown/kit/prose/state';
import { ReplaceStep } from '@milkdown/kit/prose/transform';
import { $inputRule, $prose as prosePlugin, $remark } from '@milkdown/kit/utils';
import type { Nodes } from 'mdast';

/**
 * Links typed in Edit mode (issue #1034).
 *
 * A typed `[text](url)` becomes a link, and a typed bare URL carries the link
 * mark that a reload of the note gives it. Text that the source marks as literal,
 * such as `https\://a.fr`, has no mark, so the serializer keeps its escape.
 */

interface Range {
	from: number;
	to: number;
}

interface BareUrl extends Range {
	href: string;
}

/** Transaction metadata: the label range of a link that the input rule made. */
const typedLinkKey = 'mdsh-typed-link';
/** The placeholder of a leaf node. It keeps text offsets equal to positions. */
const leaf = '\uFFFC';

const webUrl = /(?:(?<![a-z])https?:\/\/|(?<![^\s(*_~[\]])www\.)[^\s<\uFFFC]+/gi;
const email = /(?<![\w+./-])[\w+.-]+@[\w-]+(?:\.[\w-]+)+/g;
const trailingMark = /(?:[!"'*,.:;?_~\]]|&[a-z]+;)$/i;

function count(text: string, character: string): number {
	return text.split(character).length - 1;
}

/** Remove the punctuation that GFM leaves outside a bare URL. */
function trimUrl(url: string): string {
	for (;;) {
		const shorter =
			url.endsWith(')') && count(url, ')') > count(url, '(')
				? url.slice(0, -1)
				: url.replace(trailingMark, '');
		if (shorter === url) return url;
		url = shorter;
	}
}

/** Find the bare URLs that GFM makes into links, with the rules of its parser. */
function findBareUrls(text: string): BareUrl[] {
	const urls: BareUrl[] = [];
	for (const match of text.matchAll(webUrl)) {
		const url = trimUrl(match[0]);
		const www = /^www\./i.test(url);
		const host = /^(?:[^\p{P}\p{S}]|[-._])+/u.exec(url.replace(/^https?:\/\//i, ''))?.[0] ?? '';
		// GFM accepts no underscore in the last two parts of the host.
		const parts = host.split('.').slice(-2);
		if (!/[^._]/.test(www ? host.slice(4) : host) || parts.join('').includes('_')) continue;
		urls.push({
			from: match.index,
			to: match.index + url.length,
			href: www ? `http://${url}` : url
		});
	}
	for (const match of text.matchAll(email)) {
		const to = match.index + match[0].length;
		if (!/[a-z]$/i.test(match[0])) continue;
		if (urls.some((url) => url.from < to && url.to > match.index)) continue;
		urls.push({ from: match.index, to, href: `mailto:${match[0]}` });
	}
	return urls;
}

/** True when a link shows its own address, as a bare URL does. */
function isBareLink(label: string, href: string): boolean {
	const [url] = findBareUrls(label);
	return url?.from === 0 && url.to === label.length && url.href === href;
}

/** True when `url` is a bare link of the same extent between its neighbors. */
export function readsAsBareUrl(before: string, url: string, after: string): boolean {
	return findBareUrls(before + url + after).some(
		({ from, to }) => from === before.length && to === from + url.length
	);
}

/** The text between spaces that contains or touches a range of one block. */
function tokenAt(doc: ProseNode, from: number, to: number): (Range & { text: string }) | null {
	const $from = doc.resolve(from);
	const parent = $from.parent;
	if (!parent.isTextblock || parent.type.spec.code || to > $from.end()) return null;
	const text = parent.textBetween(0, parent.content.size, undefined, leaf);
	const start = $from.start();
	const before = /[^\s\uFFFC]*$/.exec(text.slice(0, from - start))?.[0].length ?? 0;
	const after = /^[^\s\uFFFC]*/.exec(text.slice(to - start))?.[0].length ?? 0;
	return {
		from: from - before,
		to: to + after,
		text: text.slice(from - start - before, to - start + after)
	};
}

function tokensAt(doc: ProseNode, from: number, to: number) {
	const tokens = doc.resolve(from).sameParent(doc.resolve(to))
		? [tokenAt(doc, from, to)]
		: [tokenAt(doc, from, from), tokenAt(doc, to, to)];
	return tokens.filter((token) => token !== null);
}

interface TextPiece extends Range {
	text: string;
	link: Mark | undefined;
	code: boolean;
}

function textPieces(doc: ProseNode, range: Range, type: MarkType): TextPiece[] {
	const pieces: TextPiece[] = [];
	doc.nodesBetween(range.from, range.to, (node, position) => {
		if (!node.isText) return;
		pieces.push({
			from: position,
			to: position + node.nodeSize,
			text: node.text ?? '',
			link: type.isInSet(node.marks),
			code: node.marks.some((mark) => mark.type.spec.code)
		});
	});
	return pieces;
}

const overlaps = (a: Range, b: Range) => a.from < b.to && a.to > b.from;

interface Edit {
	before: ProseNode;
	/** The replaced range in `before`, and its range in the document now. */
	old: Range;
	now: Range;
	/** True when the edit inserted plain text. */
	typed: boolean;
}

/**
 * Give the bare URLs that an edit touched their link mark, and take it from
 * text that is no longer part of one. Labeled links and literal URLs stay.
 */
function markBareUrls(tr: Transaction, edit: Edit, type: MarkType, made: Range | null): void {
	const bare: Mark[] = [];
	for (const token of tokensAt(edit.before, edit.old.from, edit.old.to)) {
		const pieces = textPieces(edit.before, token, type);
		for (const [index, { link }] of pieces.entries()) {
			if (!link || (index > 0 && pieces[index - 1]?.link?.eq(link))) continue;
			let label = '';
			for (const piece of pieces.slice(index)) {
				if (!piece.link?.eq(link)) break;
				label += piece.text;
			}
			if (isBareLink(label, String(link.attrs.href))) bare.push(link);
		}
		// A URL without a link mark is text: the source escapes it, or the user
		// removed its link.
		const literal = findBareUrls(token.text).some((url) => {
			const range = { from: token.from + url.from, to: token.from + url.to };
			return pieces.every((piece) => !overlaps(piece, range) || (!piece.link && !piece.code));
		});
		if (literal) return;
	}
	if (!edit.typed && bare.length === 0) return;
	const isBare = (link: Mark) => bare.some((mark) => mark.eq(link));
	for (const token of tokensAt(tr.doc, edit.now.from, edit.now.to)) {
		if (!tr.doc.resolve(token.from).parent.type.allowsMarkType(type)) continue;
		const pieces = textPieces(tr.doc, token, type);
		const isFixed = (piece: TextPiece) =>
			piece.code ||
			(piece.link !== undefined && !isBare(piece.link)) ||
			(made !== null && overlaps(piece, made));
		const urls = findBareUrls(token.text)
			.map(({ from, to, href }) => ({
				from: token.from + from,
				to: token.from + to,
				link: type.create({ href })
			}))
			.filter((url) => !pieces.some((piece) => overlaps(piece, url) && isFixed(piece)));
		for (const piece of pieces) {
			const { link } = piece;
			if (!link || !isBare(link) || (made && overlaps(piece, made))) continue;
			const keep = urls.find((url) => overlaps(url, piece) && url.link.eq(link));
			if (!keep) tr.removeMark(piece.from, piece.to, link);
			else {
				if (piece.from < keep.from) tr.removeMark(piece.from, keep.from, link);
				if (piece.to > keep.to) tr.removeMark(keep.to, piece.to, link);
			}
		}
		for (const url of urls) tr.addMark(url.from, url.to, url.link);
	}
}

/** True for a slice that holds nothing but text, as typing inserts it. */
function isPlainText(step: ReplaceStep): boolean {
	const { content, openStart, openEnd } = step.slice;
	return !openStart && !openEnd && content.childCount === 1 && !!content.firstChild?.isText;
}

function editsOf(transactions: readonly Transaction[]): Edit[] {
	const edits: Edit[] = [];
	transactions.forEach((transaction, index) => {
		const event: unknown = transaction.getMeta('uiEvent');
		const pasted = event === 'paste' || event === 'drop' || transaction.getMeta('paste');
		transaction.steps.forEach((step, stepIndex) => {
			if (!(step instanceof ReplaceStep)) return;
			const before = transaction.docs[stepIndex];
			if (!before) return;
			let from = step.from;
			let to = step.from + step.slice.size;
			const map = (mapping: { map: (position: number, side?: number) => number }) => {
				from = mapping.map(from, -1);
				to = Math.max(from, mapping.map(to, 1));
			};
			map(transaction.mapping.slice(stepIndex + 1));
			for (const later of transactions.slice(index + 1)) map(later.mapping);
			edits.push({
				before,
				old: { from: step.from, to: step.to },
				now: { from, to },
				typed: !pasted && isPlainText(step)
			});
		});
	});
	return edits;
}

function syncBareUrls(
	transactions: readonly Transaction[],
	state: EditorState
): Transaction | null {
	const type = state.schema.marks.link;
	if (!type || !transactions.some((transaction) => transaction.docChanged)) return null;
	// Undo and redo restore the marks themselves.
	if (transactions.some(isHistoryTransaction)) return null;
	let made: Range | null = null;
	for (const transaction of transactions)
		made = (transaction.getMeta(typedLinkKey) as Range | undefined) ?? made;
	const tr = state.tr;
	for (const edit of editsOf(transactions)) markBareUrls(tr, edit, type, made);
	if (!tr.docChanged) return null;
	return state.storedMarks ? tr.setStoredMarks(state.storedMarks) : tr;
}

/**
 * A mark change inside a composition can stop the composition. Wait for its
 * end, then handle the whole composed text as one edit.
 */
const bareUrlPlugin = prosePlugin(() => {
	let composition: unknown;
	let before: ProseNode | null = null;
	return new Plugin({
		appendTransaction: (transactions, _oldState, newState) => {
			const composed = transactions.find((transaction) => transaction.getMeta('composition'));
			if (!composed) return syncBareUrls(transactions, newState);
			composition = composed.getMeta('composition');
			return null;
		},
		props: {
			handleDOMEvents: {
				compositionstart: (view) => {
					before ??= view.state.doc;
					return false;
				},
				compositionend: (view) => {
					// The editor reads the last composed text after this event.
					setTimeout(() => {
						if (view.isDestroyed || view.composing || !before) return;
						const { doc, schema, tr } = view.state;
						const from = before.content.findDiffStart(doc.content);
						const end = before.content.findDiffEnd(doc.content);
						const start = before;
						before = null;
						const type = schema.marks.link;
						if (from === null || !end || !type) return;
						const old = { from, to: Math.max(from, end.a) };
						const now = { from, to: Math.max(from, end.b) };
						markBareUrls(tr, { before: start, old, now, typed: true }, type, null);
						// The same composition id keeps one undo step for the text and its link.
						if (tr.docChanged) view.dispatch(tr.setMeta('composition', composition));
					});
					return false;
				}
			}
		}
	});
});

const linkPattern =
	/\[((?:[^[\]]|\[[^[\]]*\])+)\]\((?:<[^<>\n\uFFFC]*>|(?:[^\s()<\uFFFC]|\([^\s()<\uFFFC]*\))+)(?:\s+(?:"[^"\uFFFC]*"|'[^'\uFFFC]*'))?\)$/;

/** Make a link from a typed `[text](url)` or `[text](url "title")`. */
const linkInputRule = $inputRule(
	(ctx) =>
		new InputRule(linkPattern, (state, match, start, end) => {
			const source = match[0];
			const label = match[1] ?? '';
			const before = match.input?.slice(0, match.index) ?? '';
			// An escaped bracket, an image, or text in an open code span is not a link.
			if ((/\\*$/.exec(before)?.[0].length ?? 0) % 2 || before.endsWith('!')) return null;
			if (count(before, '`') % 2 || label.includes('](')) return null;
			// The parser of the note decides if the text is one link, and gives its target.
			const tree = ctx.get(remarkCtx).parse(source) as Nodes;
			const block = 'children' in tree ? tree.children[0] : undefined;
			const link = block?.type === 'paragraph' ? block.children[0] : undefined;
			if (block?.type !== 'paragraph' || block.children.length !== 1 || link?.type !== 'link')
				return null;
			const type = linkSchema.type(ctx);
			const labelStart = start + 1;
			const labelEnd = labelStart + label.length;
			const wiki = state.schema.marks.mdshWikiLink;
			if (wiki && state.doc.rangeHasMark(start, end, wiki)) return null;
			const pieces = textPieces(state.doc, { from: start, to: end }, type);
			const delimiters = [
				{ from: start, to: labelStart },
				{ from: labelEnd, to: end }
			];
			if (pieces.some((piece) => piece.code && delimiters.some((part) => overlaps(part, piece))))
				return null;
			// Markdown has no link in a link. A bare URL in the label becomes its text.
			const inner = pieces.filter((piece) => piece.link && piece.from < labelEnd);
			if (inner.some((piece) => !isBareLink(piece.text, String(piece.link?.attrs.href))))
				return null;
			const mark = type.create({ href: link.url, title: link.title ?? null });
			const made = { from: start, to: start + label.length };
			return state.tr
				.delete(labelEnd, end)
				.delete(start, labelStart)
				.addMark(made.from, made.to, mark)
				.removeStoredMark(mark)
				.setMeta(typedLinkKey, made);
		})
);

const urlOrTarget = /(?:(?<![a-z])https?:\/\/|(?<![\w.])www\.|\]\()\S*$/i;

/**
 * Keep an input rule out of a URL. A URL can hold `_x_` or `$1$`, and a rule
 * that formats it drops characters from the address.
 */
export function outsideUrls(rule: InputRule): InputRule {
	type Handler = (state: EditorState, match: RegExpMatchArray, ...rest: unknown[]) => unknown;
	const { handler } = rule as unknown as { handler: Handler };
	const guarded: Handler = (state, match, ...rest) =>
		urlOrTarget.test(match.input?.slice(0, (match.index ?? 0) + 1) ?? '')
			? null
			: handler(state, match, ...rest);
	return Object.create(rule, { handler: { value: guarded } }) as InputRule;
}

/** Copy the metadata that the URL plugin needs from a rule result. */
export function copyTypedLink(from: Transaction, to: Transaction): void {
	const made: unknown = from.getMeta(typedLinkKey);
	if (made) to.setMeta(typedLinkKey, made);
}

// Unicode reserves 32 noncharacters for internal use, and ASCII has 32
// punctuation characters. The stringifier does not escape a noncharacter, so a
// replaced character reaches the output as it was typed. A note can hold these
// characters too. It then uses 32 private use characters that it does not hold.
const punctuation = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~';
const noncharacters = 0xfdd0;
const privateUse = { first: 0xe000, last: 0xf8ff };
/** The first placeholder of the note that is parsed or serialized now. */
let placeholders = noncharacters;

function placeholderPattern(flags = ''): RegExp {
	const last = placeholders + punctuation.length - 1;
	return new RegExp(`[${String.fromCharCode(placeholders)}-${String.fromCharCode(last)}]`, flags);
}

/** Run a step with placeholders that `text` does not hold. */
function withFreePlaceholders<T>(text: string, run: () => T): T {
	const previous = placeholders;
	placeholders = noncharacters;
	try {
		for (
			let first = privateUse.first;
			placeholderPattern().test(text) && first + punctuation.length - 1 <= privateUse.last;
			first += punctuation.length
		)
			placeholders = first;
		return run();
	} finally {
		placeholders = previous;
	}
}

function protect(text: string, characters: RegExp): string {
	return text.replace(characters, (character) =>
		String.fromCharCode(placeholders + punctuation.indexOf(character))
	);
}

function unprotect(text: string): string {
	return text.replace(placeholderPattern('g'), (character) =>
		punctuation.charAt(character.charCodeAt(0) - placeholders)
	);
}

/** True when Markdown reads the parentheses of a target as part of it. */
function isBalanced(target: string): boolean {
	let depth = 0;
	for (const character of target) {
		if (character === '(') depth += 1;
		if (character === ')') depth -= 1;
		if (depth < 0 || depth > 30) return false;
	}
	return depth === 0;
}

/** Protect a target from the escapes that Markdown does not need. */
function protectTarget(href: string): string {
	const target = protect(href, /&(?!#?\w+;)/g);
	return isBalanced(href) ? protect(target, /[()]/g) : target;
}

/**
 * GFM leaves punctuation at the end of a bare URL outside the link. An escape
 * there would put its backslash in the URL, and the character needs none.
 */
export function unescapeUrlEnd(text: string): string {
	return text.replace(/\\(?=[*_~])/g, '');
}

const protectedUrl = () =>
	new RegExp(
		String.raw`\[((?:\\.|[^\\\]])*)\]\((http${protect('://', /[:/]/g)}[^)\s]*)\)` +
			String.raw`((?:\\?[!"'*,.:;?_~)\]])*(?=\s|$))?`,
		'gi'
	);
const unescape = (text: string) => text.replace(/\\(.)/g, '$1');

/** Write a marked `www.` URL bare. It has no angle bracket form. */
function unwrapWwwLinks(markdown: string): string {
	return markdown.replace(protectedUrl(), (source, label: string, target: string, end = '') =>
		unprotect(target) === `http://${unescape(label)}`
			? label.replace(/\\([^|])/g, '$1') + unescapeUrlEnd(end)
			: source
	);
}

/**
 * Serialize a note, put the protected characters back and write `www.` URLs
 * bare. Most notes hold no placeholder, so read the note only after a hit.
 */
export function writeTypedLinks(doc: ProseNode, serialize: (doc: ProseNode) => string): string {
	const markdown = serialize(doc);
	if (!placeholderPattern().test(markdown)) return markdown;
	return withFreePlaceholders(JSON.stringify(doc.toJSON()), () => {
		const source = placeholders === noncharacters ? markdown : serialize(doc);
		return unprotect(unwrapWwwLinks(source));
	});
}

/** Put the protected characters back in the text and the attributes of a tree. */
function unprotectTree(node: Nodes): void {
	const fields = node as unknown as Record<string, unknown>;
	for (const [key, value] of Object.entries(fields))
		if (typeof value === 'string') fields[key] = unprotect(value);
	if ('children' in node) node.children.forEach(unprotectTree);
}

/**
 * The GFM parser looks for bare URLs in text that has no escapes any more, so
 * it also links `https\://a.fr`. Hide an escaped character from that search.
 */
const escapedUrlRemark = $remark(
	'mdshEscapedUrls',
	() =>
		function () {
			const data = this.data();
			const { parser } = this;
			if (parser)
				this.parser = (text, file) => withFreePlaceholders(text, () => parser(text, file));
			let found = false;
			(data.fromMarkdownExtensions ??= []).push({
				exit: {
					characterEscapeValue(token) {
						const source = this.sliceSerialize(token);
						const value = protect(source, /[:/.@]/g);
						found ||= value !== source;
						const node = this.stack.pop();
						if (!node || !('value' in node)) return;
						node.value += value;
						if (node.position) {
							const { line, column, offset } = token.end;
							node.position.end = { line, column, offset };
						}
					}
				},
				transforms: [
					(tree) => {
						if (found) unprotectTree(tree);
						found = false;
					}
				]
			});
		}
);

export function installTypedLinks(editor: Editor): void {
	editor.use(escapedUrlRemark);
	editor.use(linkInputRule);
	editor.use(bareUrlPlugin);
	editor.config((ctx) => {
		ctx.update(linkSchema.key, (getPrevious) => (innerCtx) => {
			const previous = getPrevious(innerCtx);
			return {
				...previous,
				toMarkdown: {
					...previous.toMarkdown,
					runner: (state, mark, node) => {
						const href = String(mark.attrs.href ?? '');
						const label = node.text ?? '';
						const title = (mark.attrs.title as string | null) ?? null;
						let url = href;
						if (!isBareLink(label, href)) url = protectTarget(href);
						else if (/^www\./i.test(label) && !title) url = protect(href, /[!-/:-@[-`{-~]/g);
						state.withMark(mark, 'link', undefined, { title, url });
					}
				}
			};
		});
		// GFM escapes `p:/` and `s:/` in text, but it links `http` and `https` only.
		ctx.update(remarkStringifyOptionsCtx, (current) => {
			const text = current.handlers?.text;
			return {
				...current,
				handlers: {
					...current.handlers,
					text: (node, parent, state, info) =>
						(text
							? text(node, parent, state, info)
							: state.safe(String(node.value ?? ''), info)
						).replace(/(?<=[ps])(?<!(?<![a-z])https?)\\:(?=\/)/gi, ':')
				}
			};
		});
	});
}
