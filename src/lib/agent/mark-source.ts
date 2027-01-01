// The agent text in CodeMirror (issue #1031): Source mode, and the code
// blocks of Edit mode. The marks are decorations. They never enter the text.

import { Prec, StateEffect, StateField, type EditorState, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import type { AgentPreview } from './editor-bridge';
import { agentText, newTextElement } from './mark-labels';
import { mapMarks, type AgentMark, type TextHunk } from './marks';

interface Shown {
	marks: readonly AgentMark[];
	preview: AgentPreview | null;
	markLabel: string;
	removedLabel: string;
}

class NewText extends WidgetType {
	constructor(
		readonly text: string,
		readonly block: boolean
	) {
		super();
	}
	eq(other: NewText): boolean {
		return other.text === this.text && other.block === this.block;
	}
	toDOM(): HTMLElement {
		return newTextElement(this.text, this.block);
	}
}

const show = StateEffect.define<Shown>();

function decorate(state: EditorState, shown: Shown): DecorationSet {
	const ranges: Range<Decoration>[] = [];
	const size = state.doc.length;
	// One decoration for each line, so that only the first line has the label.
	const add = (range: AgentMark, name: string, label: string) => {
		const end = Math.min(range.to, size);
		for (let from = range.from; from < end;) {
			const line = state.doc.lineAt(from);
			const to = Math.min(end, line.to);
			if (to > from)
				ranges.push(
					Decoration.mark({
						class: name,
						...(from === range.from ? { attributes: { 'data-agent-label': label } } : {})
					}).range(from, to)
				);
			from = line.to + 1;
		}
	};
	for (const mark of shown.marks) add(mark, 'mdsh-agent-mark', shown.markLabel);
	const preview = shown.preview;
	if (preview && preview.from <= size) {
		add(preview, 'mdsh-agent-del', shown.removedLabel);
		if (preview.after) {
			const block = preview.after.includes('\n');
			const at = Math.min(preview.to, size);
			ranges.push(
				Decoration.widget({
					widget: new NewText(preview.after, block),
					side: 1,
					block
				}).range(block ? state.doc.lineAt(at).to : at)
			);
		}
	}
	return Decoration.set(ranges, true);
}

const field = StateField.define<{ shown: Shown; decorations: DecorationSet }>({
	create: () => ({
		shown: { marks: [], preview: null, markLabel: '', removedLabel: '' },
		decorations: Decoration.none
	}),
	update(value, transaction) {
		for (const effect of transaction.effects)
			if (effect.is(show))
				return { shown: effect.value, decorations: decorate(transaction.state, effect.value) };
		const { marks, preview } = value.shown;
		if (!transaction.docChanged || (!marks.length && !preview)) return value;
		const hunks: TextHunk[] = [];
		transaction.changes.iterChanges((from, to, newFrom, newTo) => {
			hunks.push({ from, to, insert: newTo - newFrom });
		});
		const from = preview ? transaction.changes.mapPos(preview.from, 1) : 0;
		const shown: Shown = {
			...value.shown,
			marks: mapMarks(marks, hunks),
			preview: preview && {
				...preview,
				from,
				to: Math.max(from, transaction.changes.mapPos(preview.to, -1))
			}
		};
		return { shown, decorations: decorate(transaction.state, shown) };
	},
	provide: (source) => EditorView.decorations.from(source, (value) => value.decorations)
});

export function showInCodeMirror(
	view: EditorView,
	marks: readonly AgentMark[],
	preview: AgentPreview | null
): void {
	const shown: Shown = {
		marks: marks.map(({ from, to }) => ({ from, to })),
		preview: preview && { from: preview.from, to: preview.to, after: preview.after },
		markLabel: agentText('agent.markLabel'),
		removedLabel: agentText('agent.currentText')
	};
	const current = view.state.field(field, false);
	if (current) {
		// A dispatch without a difference can disturb a text composition.
		if (JSON.stringify(current.shown) !== JSON.stringify(shown))
			view.dispatch({ effects: show.of(shown) });
	} else if (marks.length || preview)
		view.dispatch({
			effects: StateEffect.appendConfig.of(
				// The outer position keeps one element for each line of a mark.
				Prec.highest(field.init((state) => ({ shown, decorations: decorate(state, shown) })))
			)
		});
}
