// GitHub alerts in the visual editor. Decorations only: the document and the
// Markdown keep the `[!NOTE]` marker.

import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey, type EditorState } from '@milkdown/kit/prose/state';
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
