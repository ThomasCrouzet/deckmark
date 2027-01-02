// GitHub alerts in the visual editor. The display uses decorations only, so
// the Markdown keeps the `[!NOTE]` marker. The serializer must not escape it.

import type { Ctx } from '@milkdown/kit/ctx';
import { remarkStringifyOptionsCtx } from '@milkdown/kit/core';
import { blockquoteSchema } from '@milkdown/kit/preset/commonmark';
import { isHistoryTransaction } from '@milkdown/kit/prose/history';
import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose, $remark } from '@milkdown/kit/utils';
import type { Blockquote, Nodes } from 'mdast';
import { t, type MessageKey } from '#lib/i18n/index.js';
import { ALERT_MARKER, type AlertType } from './render/markdown-notes';

const TITLES: Record<AlertType, MessageKey> = {
	note: 'read.alertNote',
	tip: 'read.alertTip',
	important: 'read.alertImportant',
	warning: 'read.alertWarning',
	caution: 'read.alertCaution'
};

type StringifyOptions = (typeof remarkStringifyOptionsCtx)['_defaultValue'];
type TextHandler = NonNullable<NonNullable<StringifyOptions['handlers']>['text']>;

/** A quote whose source escapes its marker, so the marker is plain text. */
type LiteralQuote = Blockquote & { literalMarker?: boolean };

/** Finds the markers that the source escapes, such as `> \[!NOTE]`. */
const literalMarkers = $remark('mdshLiteralAlerts', () => () => (tree, file) => {
	const source = String(file);
	const visit = (node: Nodes) => {
		if (!('children' in node)) return;
		if (node.type === 'blockquote') {
			const [paragraph] = node.children;
			const lead = paragraph?.type === 'paragraph' ? paragraph.children[0] : undefined;
			const marker = lead?.type === 'text' && ALERT_MARKER.exec(lead.value)?.[0].trimEnd();
			const start = paragraph?.position?.start.offset;
			if (marker && start !== undefined && !source.startsWith(marker, start))
				(node as LiteralQuote).literalMarker = true;
		}
		node.children.forEach(visit);
	};
	visit(tree as Nodes);
});

/**
 * Writes a typed marker as `[!NOTE]`, not as the escaped `\[!NOTE]`. A marker
 * that the source escapes keeps its escape.
 */
export function configureAlertMarker(ctx: Ctx): void {
	ctx.update(blockquoteSchema.key, (getPrevious) => (innerCtx) => {
		const previous = getPrevious(innerCtx);
		return {
			...previous,
			attrs: { ...previous.attrs, literalMarker: { default: false } },
			parseDOM: [
				{
					tag: 'blockquote',
					getAttrs: (dom) => ({ literalMarker: dom.hasAttribute('data-literal-marker') })
				}
			],
			toDOM: (node) => [
				'blockquote',
				node.attrs.literalMarker ? { 'data-literal-marker': '' } : {},
				0
			],
			parseMarkdown: {
				...previous.parseMarkdown,
				runner: (state, node, type) => {
					const literalMarker = Boolean(node.literalMarker);
					state.openNode(type, { literalMarker }).next(node.children).closeNode();
				}
			},
			toMarkdown: {
				...previous.toMarkdown,
				runner: (state, node) => {
					const { literalMarker } = node.attrs;
					state.openNode('blockquote', undefined, { literalMarker }).next(node.content).closeNode();
				}
			}
		};
	});
	/** The first paragraph of each literal quote, for the text handler. */
	const literals = new WeakSet<object>();
	ctx.update(remarkStringifyOptionsCtx, (current: StringifyOptions) => {
		const upstream = current.handlers?.text;
		const text: TextHandler = (node, parent, state, info) => {
			const write = (value: string, before: string) =>
				upstream
					? upstream({ ...node, value }, parent, state, { ...info, before })
					: state.safe(value, { ...info, before });
			const marker = ALERT_MARKER.exec(node.value)?.[0].trimEnd();
			// The first text of the first paragraph of a quote.
			const opensQuote =
				state.stack.at(-3) === 'blockquote' &&
				state.stack.at(-2) === 'paragraph' &&
				state.indexStack.at(-2) === 0 &&
				state.indexStack.at(-1) === 0;
			if (!marker || !opensQuote || (parent && literals.has(parent)))
				return write(node.value, info.before);
			const rest = node.value.slice(marker.length);
			return marker + (rest ? write(rest, ']') : '');
		};
		// The handler of the package, which also records a literal quote.
		const blockquote = (
			node: LiteralQuote,
			_parent: unknown,
			state: Parameters<TextHandler>[2],
			info: Parameters<TextHandler>[3]
		) => {
			if (node.literalMarker && node.children[0]) literals.add(node.children[0]);
			const exit = state.enter('blockquote');
			const tracker = state.createTracker(info);
			tracker.move('> ');
			tracker.shift(2);
			const value = state.indentLines(
				state.containerFlow(node, tracker.current()),
				(line, _index, blank) => `>${blank ? '' : ' '}${line}`
			);
			exit();
			return value;
		};
		return { ...current, handlers: { ...current.handlers, text, blockquote } };
	});
}

/**
 * A hard break after the marker would write `[!NOTE]\`, which is not an alert.
 * Only a break that this change inserts becomes soft. A note that already holds
 * one keeps its bytes.
 */
function softenMarkerBreak(before: EditorState, state: EditorState): Transaction | null {
	const { $head } = state.selection;
	if ($head.depth < 2 || $head.node(-1).type.name !== 'blockquote' || $head.index(-1) !== 0)
		return null;
	const lead = $head.parent.firstChild;
	const next = $head.parent.childCount > 1 ? $head.parent.child(1) : null;
	if (!lead?.isText || next?.type.name !== 'hardbreak' || next.attrs.isInline) return null;
	if (ALERT_MARKER.exec(lead.text!)?.[0] !== lead.text) return null;
	if ($head.node(-1).attrs.literalMarker) return null;
	const position = $head.start() + lead.nodeSize;
	const start = before.doc.content.findDiffStart(state.doc.content);
	const end = before.doc.content.findDiffEnd(state.doc.content);
	if (start === null || !end || start > position || end.b <= position) return null;
	return state.tr.setNodeMarkup(position, undefined, {
		...next.attrs,
		isInline: true
	});
}

function alertDecorations(node: ProseNode, position: number): Decoration[] {
	const paragraph = node.firstChild;
	const lead = paragraph?.firstChild;
	if (paragraph?.type.name !== 'paragraph' || !lead?.isText) return [];
	const marker = ALERT_MARKER.exec(lead.text!);
	if (!marker || node.attrs.literalMarker) return [];
	const next = paragraph.childCount > 1 ? paragraph.child(1) : null;
	const ownLine = marker[0].endsWith('\n') || !next || next.type.name === 'hardbreak';
	if (!ownLine) return [];
	const type = marker[1]!.toLowerCase() as AlertType;
	const from = position + 2;
	// The line break after the marker hides with it.
	const hidden = from + marker[0].length + (next?.type.name === 'hardbreak' ? 1 : 0);
	return [
		Decoration.node(position, position + node.nodeSize, {
			class: `mdsh-alert mdsh-alert-${type}`
		}),
		Decoration.widget(
			position + 1,
			() => {
				const title = document.createElement('p');
				title.className = 'mdsh-alert-title';
				title.contentEditable = 'false';
				title.textContent = t(TITLES[type]);
				return title;
			},
			{ side: -1, key: `alert-${type}` }
		),
		Decoration.inline(
			from,
			hidden,
			{ class: 'mdsh-alert-marker' },
			{ markerFrom: from, markerTo: hidden }
		)
	];
}

function scan(doc: ProseNode, from: number, to: number): Decoration[] {
	const found: Decoration[] = [];
	doc.nodesBetween(from, to, (node, position) => {
		if (node.type.name === 'blockquote') found.push(...alertDecorations(node, position));
		return !node.isTextblock;
	});
	return found;
}

const alertPlugin = $prose(() => {
	const key = new PluginKey<DecorationSet>('mdsh-alerts');
	return new Plugin<DecorationSet>({
		key,
		appendTransaction: (transactions, before, state) =>
			transactions.some((tr) => tr.docChanged) && !transactions.some(isHistoryTransaction)
				? softenMarkerBreak(before, state)
				: null,
		state: {
			init: (_config, state) =>
				DecorationSet.create(state.doc, scan(state.doc, 0, state.doc.content.size)),
			apply(tr, set, before, after) {
				if (!tr.docChanged) return set;
				const start = before.doc.content.findDiffStart(after.doc.content);
				const end = before.doc.content.findDiffEnd(after.doc.content);
				if (start === null || !end) return set;
				// Read the changed top-level blocks again. The rest of the document
				// keeps its decorations, so a long note stays fast.
				const size = after.doc.content.size;
				const $from = after.doc.resolve(Math.min(start, size));
				const $to = after.doc.resolve(Math.min(Math.max(start, end.b), size));
				const from = $from.depth ? $from.before(1) : $from.pos;
				const to = $to.depth ? $to.after(1) : $to.pos;
				const mapped = set.map(tr.mapping, tr.doc);
				// `find` also returns a neighbor that only touches the range.
				const stale = mapped.find(from, to).filter((item) => item.from >= from && item.to <= to);
				return mapped.remove(stale).add(after.doc, scan(after.doc, from, to));
			}
		},
		props: {
			// The marker shows while the caret is in it or at the start of the
			// text, because the caret cannot enter hidden characters.
			decorations(state: EditorState) {
				const set = key.getState(state)!;
				const head = state.selection.head;
				const open = set.find(
					head,
					head,
					(spec) => head > spec.markerFrom && head <= spec.markerTo
				);
				if (!open.length) return set;
				const $head = state.doc.resolve(head);
				return set.add(state.doc, [
					Decoration.node($head.before(), $head.after(), { class: 'mdsh-alert-editing' })
				]);
			}
		}
	});
});

export const alertDisplay = [...literalMarkers, alertPlugin];
