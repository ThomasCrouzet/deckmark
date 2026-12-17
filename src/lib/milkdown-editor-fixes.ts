import { SerializerReady, serializerCtx, type Editor } from '@milkdown/kit/core';
import type { MilkdownPlugin } from '@milkdown/kit/ctx';
import { linkSchema } from '@milkdown/kit/preset/commonmark';
import { imageBlockSchema } from '@milkdown/kit/component/image-block';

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
