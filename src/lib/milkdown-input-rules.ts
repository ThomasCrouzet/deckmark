import { editorStateOptionsCtx, inputRulesCtx, type Editor } from '@milkdown/kit/core';
import { customInputRules, customInputRulesKey } from '@milkdown/kit/prose';
import {
	EditorState,
	Plugin,
	Selection,
	TextSelection,
	type Transaction
} from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { copyTypedLink, outsideUrls } from './milkdown-typed-links';

type TextInputHandler = NonNullable<Plugin['props']['handleTextInput']>;

/**
 * Insert `text` and run the input rules on its last character, as if the other
 * characters were already in the document. Return null when no rule applies.
 */
function insertWithRules(
	plugin: Plugin,
	runRules: TextInputHandler,
	view: EditorView,
	from: number,
	to: number,
	text: string
): Transaction | null {
	const tr = view.state.tr.insertText(text.slice(0, -1), from, to);
	const caret = tr.mapping.map(to);
	// A state without plugins has no side effects. The rules read the document,
	// the selection and the stored marks only.
	const state = EditorState.create({
		doc: tr.doc,
		selection: TextSelection.create(tr.doc, caret),
		storedMarks: view.state.storedMarks
	});
	const results: Transaction[] = [];
	const probe = {
		state,
		composing: false,
		dispatch: (result: Transaction) => results.push(result)
	} as unknown as EditorView;
	runRules.call(plugin, probe, caret, caret, text.slice(-1), () => state.tr);
	const [applied] = results;
	if (!applied) return null;
	// One transaction holds the text and the rule, so one undo removes both.
	for (const step of applied.steps) tr.step(step);
	tr.setSelection(Selection.fromJSON(tr.doc, applied.selection.toJSON()));
	tr.setStoredMarks(applied.storedMarks);
	copyTypedLink(applied, tr);
	// Backspace after a rule gives the literal text back. It reads this record.
	if (applied.getMeta(plugin)) tr.setMeta(plugin, { transform: tr, from, to, text });
	return tr.scrollIntoView();
}

/**
 * The input rules of Milkdown look for a match in the text before the caret
 * plus the new text, but they edit a document that does not hold the new text
 * yet. That is correct for one character. Dictation and text expansion insert
 * many characters in one event, and a rule then dropped them (issue #1032).
 */
function keepInsertedText(rules: Plugin): Plugin {
	const runRules = rules.props.handleTextInput;
	if (!runRules) return rules;
	const plugin: Plugin = new Plugin({
		...rules.spec,
		props: {
			...rules.props,
			handleTextInput(view, from, to, text, insert) {
				if (view.composing || text.length < 2)
					return runRules.call(plugin, view, from, to, text, insert);
				view.dispatch(insertWithRules(plugin, runRules, view, from, to, text) ?? insert());
				return true;
			}
		}
	});
	return plugin;
}

export function installInputRules(editor: Editor): void {
	editor.config((ctx) => {
		ctx.update(editorStateOptionsCtx, (previous) => (options) => {
			const next = previous(options);
			const rules = customInputRules({ rules: ctx.get(inputRulesCtx).map(outsideUrls) });
			return {
				...next,
				plugins: (next.plugins ?? []).map((plugin) =>
					plugin.spec.key === customInputRulesKey ? keepInsertedText(rules) : plugin
				)
			};
		});
	});
}
