import { editorViewCtx } from '@milkdown/kit/core';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import type { Editor } from '@milkdown/kit/core';

// The Milkdown code block view reads `view.editable` into its CodeMirror
// read-only state when it starts, and again only in `update()`. The editor
// mounts read-only and becomes editable after `create()`, so a code block that
// existed at mount kept a read-only CodeMirror and typed text was lost.
//
// ProseMirror calls `update()` when the outer decorations of a node change.
// After each read-only change, this plugin gives every code block a node
// decoration with a new generation number. The document does not change, so
// nothing is saved and the undo history is not touched.

interface EditableSyncState {
	generation: number;
	decorations: DecorationSet;
}

const editableSyncKey = new PluginKey<EditableSyncState>('mdsh-code-block-editable');

function decorate(doc: ProseNode, generation: number): DecorationSet {
	const decorations: Decoration[] = [];
	doc.descendants((node, position) => {
		if (node.type.name !== 'code_block') return true;
		decorations.push(
			Decoration.node(position, position + node.nodeSize, {
				'data-mdsh-editable-sync': String(generation)
			})
		);
		return false;
	});
	return DecorationSet.create(doc, decorations);
}

export const codeBlockEditableSync = $prose(
	() =>
		new Plugin<EditableSyncState>({
			key: editableSyncKey,
			state: {
				init: () => ({ generation: 0, decorations: DecorationSet.empty }),
				apply(tr, value) {
					if (tr.getMeta(editableSyncKey)) {
						const generation = value.generation + 1;
						return { generation, decorations: decorate(tr.doc, generation) };
					}
					if (!tr.docChanged) return value;
					return { ...value, decorations: value.decorations.map(tr.mapping, tr.doc) };
				}
			},
			props: {
				decorations: (state) => editableSyncKey.getState(state)?.decorations
			}
		})
);

/** Sets the editor read-only state and makes the code block views follow it. */
export function setEditorReadonly(
	crepe: { setReadonly: (value: boolean) => unknown; editor: Editor },
	readonly: boolean
): void {
	crepe.setReadonly(readonly);
	crepe.editor.action((ctx) => {
		const view = ctx.get(editorViewCtx);
		view.dispatch(view.state.tr.setMeta(editableSyncKey, true).setMeta('addToHistory', false));
	});
}
