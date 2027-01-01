// GitHub alerts in the visual editor. The display uses decorations only, so
// the Markdown keeps the `[!NOTE]` marker. The serializer must not escape it.

import type { Ctx } from '@milkdown/kit/ctx';
import { remarkStringifyOptionsCtx } from '@milkdown/kit/core';
import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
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

/** Writes a typed marker as `[!NOTE]`, not as the escaped `\[!NOTE]`. */
export function configureAlertMarker(ctx: Ctx): void {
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
			if (!marker || !opensQuote) return write(node.value, info.before);
			const rest = node.value.slice(marker.length);
			return marker + (rest ? write(rest, ']') : '');
		};
		return { ...current, handlers: { ...current.handlers, text } };
	});
}

/** A hard break after the marker would write `[!NOTE]\`, which is not an alert. */
function softenMarkerBreak(state: EditorState): Transaction | null {
	const { $head } = state.selection;
	if ($head.depth < 2 || $head.node(-1).type.name !== 'blockquote' || $head.index(-1) !== 0)
		return null;
	const lead = $head.parent.firstChild;
	const next = $head.parent.childCount > 1 ? $head.parent.child(1) : null;
	if (!lead?.isText || next?.type.name !== 'hardbreak' || next.attrs.isInline) return null;
	if (ALERT_MARKER.exec(lead.text!)?.[0] !== lead.text) return null;
	return state.tr.setNodeMarkup($head.start() + lead.nodeSize, undefined, {
		...next.attrs,
		isInline: true
	});
}

function alertDecorations(node: ProseNode, position: number): Decoration[] {
	const paragraph = node.firstChild;
	const lead = paragraph?.firstChild;
	if (paragraph?.type.name !== 'paragraph' || !lead?.isText) return [];
	const marker = ALERT_MARKER.exec(lead.text!);
	if (!marker) return [];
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

export const alertDisplay = $prose(() => {
	const key = new PluginKey<DecorationSet>('mdsh-alerts');
	return new Plugin<DecorationSet>({
		key,
		appendTransaction: (transactions, _before, state) =>
			transactions.some((tr) => tr.docChanged) ? softenMarkerBreak(state) : null,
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
