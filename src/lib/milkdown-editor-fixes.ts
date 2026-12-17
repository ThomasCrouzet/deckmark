import { SerializerReady, serializerCtx, type Editor } from '@milkdown/kit/core';
import type { MilkdownPlugin } from '@milkdown/kit/ctx';
import {
	Plugin,
	NodeSelection,
	TextSelection,
	type EditorState,
	type Transaction
} from '@milkdown/kit/prose/state';
import { linkSchema } from '@milkdown/kit/preset/commonmark';
import { imageBlockSchema } from '@milkdown/kit/component/image-block';
import { $prose as prosePlugin } from '@milkdown/kit/utils';

/**
 * Schema overrides that keep generated Markdown faithful to the source text.
 */

/**
 * remark-stringify writes a link whose label equals its URL as `<url>`.
 * A bare URL typed in the editor must stay bare, so strip those angle
 * brackets outside code spans and fences.
 */
function unwrapAutolinks(markdown: string): string {
	let fence: string | null = null;
	const lines = markdown.split('\n').map((line) => {
		const marker = /^\s{0,3}(```+|~~~+)/.exec(line);
		if (fence) {
			if (marker && line.trim().startsWith(fence)) fence = null;
			return line;
		}
		if (marker) {
			fence = marker[1]!;
			return line;
		}
		// Protect inline code before unwrapping angle autolinks.
		const segments = line.split(/(`+[^`]*`+)/g);
		return segments
			.map((segment, index) =>
				index % 2 === 1
					? segment
					: segment.replace(/<((?:https?:\/\/|mailto:|www\.)[^<>\s]+)>/gi, '$1')
			)
			.join('');
	});
	return lines.join('\n');
}

export function installEditorSchemaFixes(editor: Editor): void {
	const fixSerializer: MilkdownPlugin = (ctx) => async () => {
		await ctx.wait(SerializerReady);
		const previous = ctx.get(serializerCtx);
		ctx.set(serializerCtx, (doc) => unwrapAutolinks(previous(doc)));
	};
	editor.use(fixSerializer);
	editor.config((ctx) => {
		// A bare URL parsed as a literal autolink must not absorb the next typed
		// character. A non-inclusive mark ends before the following text.
		ctx.update(linkSchema.key, (getPrevious) => (innerCtx) => ({
			...getPrevious(innerCtx),
			inclusive: false
		}));
		ctx.update(imageBlockSchema.key, (getPrevious) => (innerCtx) => {
			const previous = getPrevious(innerCtx);
			const run = previous.toMarkdown.runner;
			return {
				...previous,
				toMarkdown: {
					...previous.toMarkdown,
					runner: (state: Parameters<typeof run>[0], node: Parameters<typeof run>[1]) => {
						const src = node.attrs.src;
						if (typeof src !== 'string' || src.trim() === '') return;
						run(state, node);
					}
				}
			};
		});
	});
}

function selectionAfterDivider(state: EditorState): Transaction | null {
	const selection = state.selection;
	if (!(selection instanceof NodeSelection)) return null;
	if (selection.node.type.name !== 'hr') return null;
	const after = selection.to;
	const tr = state.tr;
	const paragraph = state.schema.nodes.paragraph;
	if (!paragraph) return null;
	const $after = tr.doc.resolve(after);
	if (!$after.nodeAfter || !$after.nodeAfter.isTextblock) {
		tr.insert(after, paragraph.create());
	}
	tr.setSelection(TextSelection.near(tr.doc.resolve(after), 1));
	return tr;
}

/** After the slash menu inserts a divider, put the caret in the next block. */
export function installDividerSelectionFix(editor: Editor): void {
	editor.use(
		prosePlugin(
			() =>
				new Plugin({
					appendTransaction: (transactions, _oldState, newState) => {
						if (!transactions.some((transaction) => transaction.docChanged)) return null;
						return selectionAfterDivider(newState);
					}
				})
		)
	);
}
