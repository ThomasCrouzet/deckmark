// The agent text in Edit mode (issue #1031). The marks are decorations, so
// they never enter the document. The agent module sends the ranges in a
// transaction; this plugin carries them through each change.

import { Plugin, PluginKey, type EditorState } from '@milkdown/kit/prose/state';
import { isHistoryTransaction } from '@milkdown/kit/prose/history';
import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { noteTextOrigin } from './agent/editor-bridge';
import { mapMarks, type AgentMark, type TextHunk } from './agent/marks';

export interface AgentRanges {
	marks: readonly AgentMark[];
	removed: readonly AgentMark[];
	/** The new text of the waiting change, and its place. */
	added: { at: number; text: string; element: () => HTMLElement } | null;
	markLabel: string;
	removedLabel: string;
}

interface AgentMarksState {
	ranges: AgentRanges | null;
	decorations: DecorationSet;
}

/** True when the editor already shows these ranges. */
export function showsRanges(state: EditorState, ranges: AgentRanges): boolean {
	const current = agentMarksKey.getState(state)?.ranges;
	return JSON.stringify(current ?? null) === JSON.stringify(ranges);
}

export const agentMarksKey = new PluginKey<AgentMarksState>('mdsh-agent-marks');

function decorate(doc: ProseNode, ranges: AgentRanges): DecorationSet {
	const decorations: Decoration[] = [];
	const add = (range: AgentMark, name: string, label: string) => {
		decorations.push(Decoration.inline(range.from, range.to, { class: name }));
		// Only the first piece of a range has the label.
		const start = doc.resolve(range.from);
		const end =
			range.from - start.textOffset + (start.parent.maybeChild(start.index())?.nodeSize ?? 0);
		if (end > range.from)
			decorations.push(
				Decoration.inline(range.from, Math.min(end, range.to), { 'data-agent-label': label })
			);
	};
	for (const mark of ranges.marks) add(mark, 'mdsh-agent-mark', ranges.markLabel);
	for (const range of ranges.removed) add(range, 'mdsh-agent-del', ranges.removedLabel);
	if (ranges.added)
		decorations.push(Decoration.widget(ranges.added.at, ranges.added.element, { side: 1 }));
	return DecorationSet.create(doc, decorations);
}

export const agentMarksPlugin = (documentId: string) =>
	$prose(
		() =>
			new Plugin<AgentMarksState>({
				key: agentMarksKey,
				state: {
					init: () => ({ ranges: null, decorations: DecorationSet.empty }),
					apply(transaction, value) {
						const sent = transaction.getMeta(agentMarksKey) as AgentRanges | undefined;
						if (sent) return { ranges: sent, decorations: decorate(transaction.doc, sent) };
						if (!transaction.docChanged) return value;
						let marks = value.ranges?.marks ?? [];
						let removed = value.ranges?.removed ?? [];
						let changed = false;
						for (const [index, map] of transaction.mapping.maps.entries()) {
							const hunks: TextHunk[] = [];
							const size = transaction.docs[index]?.content.size;
							map.forEach((from, to, newFrom, newTo) => {
								hunks.push({ from, to, insert: newTo - newFrom });
								// A replacement of the full document comes from outside.
								if (from > 0 || to !== size) changed = true;
							});
							marks = mapMarks(marks, hunks);
							removed = mapMarks(removed, hunks);
						}
						if (changed)
							noteTextOrigin(documentId, isHistoryTransaction(transaction) ? 'history' : 'typed');
						if (!value.ranges) return value;
						const added = value.ranges.added && {
							...value.ranges.added,
							at: transaction.mapping.map(value.ranges.added.at)
						};
						const ranges = { ...value.ranges, marks, removed, added };
						return { ranges, decorations: decorate(transaction.doc, ranges) };
					}
				},
				props: { decorations: (state) => agentMarksKey.getState(state)?.decorations }
			})
	);
