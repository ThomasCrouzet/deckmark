import { type Editor } from '@milkdown/kit/core';
import { Plugin } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose as prosePlugin } from '@milkdown/kit/utils';

// prosemirror-view 1.44.1 drops a keydown Enter on WebKit for 200 ms after a
// composition ends. It drops the event in its input dispatcher, before any
// keydown handler runs (node_modules/prosemirror-view/dist/index.js, the
// `compositionEndedAt` test in `initInput`). Safari sends the Enter that
// confirms an IME composition after `compositionend`, so that first Enter must
// stay dropped. Safari sends the Enter that the user types next in the same
// window, and that Enter must reach the editor. Version 1.42.9 dropped one
// Enter only, in its keydown handler and after the custom handlers.
const compositionEnterWindow = 200;

interface ViewInput {
	compositionEndedAt?: number;
}

/**
 * Gives the Enter that follows the IME-confirming Enter back to the editor.
 *
 * The listener runs on the capture phase of the document, before the keydown
 * listeners of the editor view, because the dispatcher of prosemirror-view
 * stops an event before the editor can read it.
 */
function releaseEnterAfterComposition(view: EditorView): () => void {
	const doc = view.dom.ownerDocument;
	let compositionEnd = 0;
	const onCompositionEnd = () => {
		compositionEnd = Date.now();
	};
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key !== 'Enter' || event.isComposing || !view.editable) return;
		// The listener is on the document: leave the Enter of another editor alone.
		if (!(event.target instanceof Node) || !view.dom.contains(event.target)) return;
		const input = (view as unknown as { input?: ViewInput }).input;
		const endedAt = input?.compositionEndedAt;
		if (typeof endedAt !== 'number' || endedAt <= Date.now() - compositionEnterWindow) return;
		// A window that no composition end opened holds no confirming Enter.
		if (endedAt - compositionEnd < compositionEnterWindow) {
			compositionEnd = 0;
			return;
		}
		// Close the window, so the dispatcher keeps this event. A version that
		// does not set the field keeps its own behavior.
		if (input) input.compositionEndedAt = 0;
	};
	doc.addEventListener('compositionend', onCompositionEnd, true);
	doc.addEventListener('keydown', onKeyDown, true);
	return () => {
		doc.removeEventListener('compositionend', onCompositionEnd, true);
		doc.removeEventListener('keydown', onKeyDown, true);
	};
}

export function installCompositionEnter(editor: Editor): void {
	editor.use(
		prosePlugin(
			() =>
				new Plugin({
					view: (view) => ({ destroy: releaseEnterAfterComposition(view) })
				})
		)
	);
}
