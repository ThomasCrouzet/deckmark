import { StateEffect, type Transaction } from '@codemirror/state';
import { invertedEffects } from '@codemirror/commands';

/** The full text before and after a line ending conversion. */
export interface LineEndingChange {
	before: string;
	after: string;
}

/**
 * A line ending conversion keeps the CodeMirror lines, so the history has no
 * change to record. This effect carries both texts. The code editor applies
 * `after` when it sees the effect.
 */
export const lineEndingEffect = StateEffect.define<LineEndingChange>();

/** Gives undo the reverse conversion. Redo then applies the conversion again. */
export function invertLineEnding(transaction: Transaction): readonly StateEffect<unknown>[] {
	return transaction.effects.flatMap((effect) =>
		effect.is(lineEndingEffect)
			? [lineEndingEffect.of({ before: effect.value.after, after: effect.value.before })]
			: []
	);
}

export const lineEndingHistory = invertedEffects.of(invertLineEnding);
