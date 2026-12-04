import { describe, expect, it } from 'vitest';
import { remark } from 'remark';
import remarkGfm from 'remark-gfm';
import { Editor, editorViewCtx, serializerCtx } from '@milkdown/kit/core';
import { commonmark } from '@milkdown/kit/preset/commonmark';
import { gfm } from '@milkdown/kit/preset/gfm';
import { replaceAll } from '@milkdown/kit/utils';
import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import type { EditorView } from '@milkdown/kit/prose/view';
import { configureByteFaithfulTextWhitespace } from './milkdown-text-whitespace';
import { SourceFidelity } from './source-fidelity';

const processor = remark().use(remarkGfm);
const parse = (value: string) => structuredClone(processor.parse(value));
const normalize = (value: string) => String(processor.processSync(value));

/**
 * Mount the real editor, so the test uses the serializer handlers of the
 * application. The text leaf of a paragraph cannot carry a leading or a
 * trailing space from a Markdown source, because the parser strips it. The
 * cases below insert those bytes inside the editor.
 */
async function withEditor(
	markdown: string,
	run: (serialize: (doc: ProseNode) => string, view: EditorView) => void
): Promise<void> {
	const editor = await Editor.make()
		.config(configureByteFaithfulTextWhitespace)
		.use(commonmark)
		.use(gfm)
		.create();
	try {
		await editor.action(replaceAll(markdown));
		editor.action((ctx) => {
			run((doc) => ctx.get(serializerCtx)(doc), ctx.get(editorViewCtx));
		});
	} finally {
		await editor.destroy();
	}
}

describe('text whitespace at a line end', () => {
	it('writes a space before a soft line break as one space', async () => {
		await withEditor('The bright bird sings clearly.\nKeep this sentence.\n', (serialize, view) => {
			// The caret sits at the end of the first line, before the soft break.
			view.dispatch(view.state.tr.insertText(' ', 31));
			expect(serialize(view.state.doc)).toBe(
				'The bright bird sings clearly. \nKeep this sentence.\n'
			);
		});
	});

	it('writes a space at the start of a paragraph as one space', async () => {
		await withEditor('Keep this sentence.\nKeep this soft wrap.\n', (serialize, view) => {
			// A deleted sentence leaves its separator space at the paragraph start.
			view.dispatch(view.state.tr.insertText(' ', 1));
			expect(serialize(view.state.doc)).toBe(' Keep this sentence.\nKeep this soft wrap.\n');
		});
	});

	it('keeps the source bytes when a publish lands between a delete and a retype', async () => {
		const source =
			'The __small__ bird sings. Keep this sentence.\nKeep this soft wrap.\n\nKeep the final paragraph.\n';
		await withEditor(source, (serialize, view) => {
			const fidelity = new SourceFidelity(source, source, parse, normalize);
			const text = view.state.doc.child(0).textContent;
			const from = 1 + text.indexOf('The small bird sings.');
			view.dispatch(view.state.tr.delete(from, from + 'The small bird sings.'.length));
			// The half-edited paragraph starts with a space. Only the entity would
			// survive a reload, and only the literal space keeps the source honest.
			expect(fidelity.restore(serialize(view.state.doc))).not.toContain('&');
			view.dispatch(view.state.tr.insertText('The bright bird sings clearly.', 1));
			expect(fidelity.restore(serialize(view.state.doc))).toBe(
				source.replace('The __small__ bird sings.', 'The bright bird sings clearly.')
			);
		});
	});
	it('keeps the escape when literal bytes would change the document', async () => {
		await withEditor('First line.\nSecond line.\n\nThird paragraph.\n', (serialize, view) => {
			// Two spaces before the soft break would read back as a hard break.
			view.dispatch(view.state.tr.insertText('  ', 12));
			// Four spaces at the paragraph start would read back as a code block.
			const third = view.state.doc.child(0).nodeSize + 1;
			view.dispatch(view.state.tr.insertText('    ', third));
			const saved = serialize(view.state.doc);
			const reparsed = parse(saved);
			expect(reparsed.children.map((node) => node.type)).toEqual(['paragraph', 'paragraph']);
			expect(JSON.stringify(reparsed)).not.toContain('"break"');
		});
	});
});
