// The editor adapters of the live collaboration link (issue #976,
// agent-protocol.md section 5).
//
// Each adapter applies one agent edit as ONE editor transaction with its own
// undo step, attributed to the agent: the applied range stays selected (the
// highlight and the caret mark the change) and the editor surface flashes
// the agent class for a few seconds. The Source adapter (CodeMirror) works
// on exact string offsets and isolates the history event with the
// isolateHistory annotation. The Edit adapter (ProseMirror through Milkdown)
// replaces the document from the merged markdown in one transaction, after
// closeHistory forced a new undo group.
//
// Both adapters replace the first occurrence of `before` in the LIVE
// content, computed at apply time, so a keystroke the user typed while the
// agent worked survives when the before text is still present.

import type { EditorView } from '@codemirror/view';
import { Transaction } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import type { AgentEditorAdapter } from './editor-bridge';

/** The attribution flash class and its duration. */
export const AGENT_FLASH_CLASS = 'mdsh-agent-flash';
const FLASH_MS = 3000;
const flashTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** Marks the editor surface as carrying an agent change for a few seconds. */
export function flashAgentAttribution(dom: HTMLElement): void {
	dom.classList.add(AGENT_FLASH_CLASS);
	const existing = flashTimers.get(dom);
	if (existing) clearTimeout(existing);
	flashTimers.set(
		dom,
		setTimeout(() => {
			dom.classList.remove(AGENT_FLASH_CLASS);
			flashTimers.delete(dom);
		}, FLASH_MS)
	);
}

/** The Source mode adapter: one CodeMirror transaction, isolated history. */
export function createSourceAdapter(view: EditorView, documentId: string): AgentEditorAdapter {
	return {
		documentId,
		mode: 'source',
		liveContent: () => view.state.doc.toString(),
		applyAgentTransaction(before, after) {
			const content = view.state.doc.toString();
			const from = before ? content.indexOf(before) : content.length;
			if (from === -1) return { ok: false, reason: 'before-not-found' };
			const to = from + before.length;
			// One transaction: the change, the attribution selection (the
			// applied range stays highlighted) and the history isolation that
			// keeps the agent change its own undo step.
			view.dispatch({
				changes: { from, to, insert: after },
				selection: { anchor: from, head: from + after.length },
				annotations: [isolateHistory.of('full'), Transaction.userEvent.of('input.agent')]
			});
			flashAgentAttribution(view.dom);
			return { ok: true, content: view.state.doc.toString() };
		}
	};
}

/** The shape of the Milkdown editor action context the Edit adapter needs. */
export interface WysiwygCtx {
	get<T>(key: unknown): T;
}

/**
 * The Edit mode adapter. `action` runs one Milkdown editor action (the crepe
 * instance method); the ctx keys come from milkdown-editor-plugins.ts.
 */
export function createWysiwygAdapter(
	documentId: string,
	action: <T>(run: (ctx: WysiwygCtx) => T) => T,
	keys: {
		editorViewCtx: unknown;
		serializerCtx: unknown;
		/** prosemirror-history closeHistory: marks a transaction as the end of the current undo event. */
		closeHistory: (tr: unknown) => unknown;
		replaceAll: (markdown: string) => (ctx: WysiwygCtx) => void;
		TextSelection: { create: (doc: unknown, from: number, to?: number) => unknown };
	}
): AgentEditorAdapter {
	interface PMView {
		state: {
			doc: {
				content: { size: number };
				descendants: (fn: (node: PMNode, pos: number) => boolean | void) => void;
				textBetween: (from: number, to: number, blockSeparator?: string) => string;
			};
			tr: { setSelection: (selection: unknown) => unknown };
		};
		dispatch: (tr: unknown) => void;
		dom: HTMLElement;
	}
	interface PMNode {
		isText: boolean;
		text?: string;
		nodeSize: number;
	}

	/** First text node range containing the first line of the applied text. */
	function appliedRange(
		doc: PMView['state']['doc'],
		after: string
	): { from: number; to: number } | null {
		const needle = after.split('\n')[0]?.trim().slice(0, 40) ?? '';
		if (!needle) return null;
		let found: { from: number; to: number } | null = null;
		doc.descendants((node: PMNode, pos: number) => {
			if (found) return false;
			if (node.isText && node.text?.includes(needle)) {
				found = { from: pos, to: pos + node.nodeSize };
				return false;
			}
			return true;
		});
		return found;
	}

	return {
		documentId,
		mode: 'wysiwyg',
		liveContent: () =>
			action((ctx) => {
				const view = ctx.get<PMView>(keys.editorViewCtx);
				const serializer = ctx.get<(doc: unknown) => string>(keys.serializerCtx);
				return serializer(view.state.doc);
			}),
		applyAgentTransaction(before, after) {
			return action((ctx) => {
				const view = ctx.get<PMView>(keys.editorViewCtx);
				const serializer = ctx.get<(doc: unknown) => string>(keys.serializerCtx);
				const live = serializer(view.state.doc);
				const index = before ? live.indexOf(before) : live.length;
				if (index === -1) return { ok: false, reason: 'before-not-found' };
				const next = live.slice(0, index) + after + live.slice(index + before.length);
				// One separate undo step: close the current history event with an
				// empty transaction, then replace the document in one transaction.
				view.dispatch(keys.closeHistory(view.state.tr));
				keys.replaceAll(next)(ctx);
				// Attribution: the applied range stays selected and the surface
				// flashes the agent class.
				const range = appliedRange(view.state.doc, after);
				if (range) {
					view.dispatch(
						view.state.tr.setSelection(
							keys.TextSelection.create(view.state.doc, range.from, range.to)
						)
					);
				}
				flashAgentAttribution(view.dom);
				return { ok: true, content: serializer(view.state.doc) };
			});
		}
	};
}
