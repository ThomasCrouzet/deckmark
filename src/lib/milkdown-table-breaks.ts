import { type Editor, editorViewOptionsCtx, remarkPluginsCtx } from '@milkdown/kit/core';
import { tableCellSchema, tableHeaderSchema } from '@milkdown/kit/preset/gfm';
import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import type { MarkdownNode, RemarkPlugin, SerializerState } from '@milkdown/kit/transformer';
import type { Nodes, PhrasingContent } from 'mdast';

function parseCellContent(children: PhrasingContent[]): PhrasingContent[] {
	return children.map((node) => {
		if (node.type === 'html' && /^<br[ \t\r\n\f]*\/?>$/i.test(node.value)) {
			return { type: 'break' };
		}
		if ('children' in node) node.children = parseCellContent(node.children);
		return node;
	});
}

function parseCellBreaks(node: Nodes): void {
	if (node.type === 'tableCell') {
		node.children = parseCellContent(node.children);
	} else if ('children' in node) {
		node.children.forEach(parseCellBreaks);
	}
}

/**
 * GFM table columns come from the header row. A body row with extra cells
 * must keep the header shape, not widen the table and shift the header.
 * Do not drop the excess content: fold it into the last retained cell with
 * a literal pipe between the cells, so a whole-document serialization still
 * keeps every character of user text. A pipe inside an inline code span
 * splits a cell in GFM, so this case is reachable from ordinary source text.
 */
function foldExcessCells(node: Nodes): void {
	if (node.type === 'table') {
		const header = node.children[0];
		const columns = header?.type === 'tableRow' ? header.children.length : 0;
		if (columns > 0) {
			for (const row of node.children.slice(1)) {
				if (row.type !== 'tableRow' || row.children.length <= columns) continue;
				const retained = row.children.slice(0, columns);
				const last = retained[retained.length - 1];
				if (!last || last.type !== 'tableCell') continue;
				for (const excess of row.children.slice(columns)) {
					if (excess.type !== 'tableCell') continue;
					last.children = [...last.children, { type: 'text', value: '|' }, ...excess.children];
				}
				row.children = retained;
			}
		}
	}
	if ('children' in node) node.children.forEach(foldExcessCells);
}

const tableBreakRemark: RemarkPlugin = {
	plugin: () => (tree: Nodes) => {
		parseCellBreaks(tree);
		foldExcessCells(tree);
	},
	options: {}
};

function encodeCellBreaks(nodes: MarkdownNode[]): void {
	nodes.forEach((node, index) => {
		if (node.type === 'break') {
			nodes[index] = { type: 'html', value: '<br>' };
		} else if (node.children) {
			encodeCellBreaks(node.children);
		}
	});
}

function serializeCell(state: SerializerState, node: ProseNode): void {
	state.openNode('tableCell');
	const cell = state.top();
	// The cell schema requires one paragraph. Keep its full inline content.
	state.next(node.child(0).content);
	if (cell) {
		cell.children ??= [];
		encodeCellBreaks(cell.children);
	}
	state.closeNode();
}

function handleTableEnter(view: EditorView, event: KeyboardEvent): boolean {
	if (
		event.key !== 'Enter' ||
		event.altKey ||
		event.ctrlKey ||
		event.metaKey ||
		event.isComposing ||
		view.composing ||
		!view.editable
	)
		return false;

	const { selection } = view.state;
	if (!(selection instanceof TextSelection)) return false;
	const { $from, $to } = selection;
	if ($from.parent.type.name !== 'paragraph' || !$from.sameParent($to) || $from.depth < 2)
		return false;
	const cell = $from.node(-1);
	if (cell.type.name !== 'table_cell' && cell.type.name !== 'table_header') return false;

	// The upstream filter rejects table transactions with hardbreak metadata.
	view.dispatch(
		view.state.tr.replaceSelectionWith(view.state.schema.node('hardbreak'), false).scrollIntoView()
	);
	return true;
}

export function installTableBreaks(editor: Editor): void {
	editor.config((ctx) => {
		for (const schema of [tableCellSchema, tableHeaderSchema]) {
			ctx.update(schema.key, (previous) => (ctx) => {
				const spec = previous(ctx);
				return {
					...spec,
					toMarkdown: { ...spec.toMarkdown, runner: serializeCell }
				};
			});
		}
		ctx.update(remarkPluginsCtx, (plugins) => [tableBreakRemark, ...plugins]);
		ctx.update(editorViewOptionsCtx, (previous) => ({
			...previous,
			handleKeyDown: (view, event) =>
				handleTableEnter(view, event) || previous.handleKeyDown?.(view, event) || false
		}));
	});
}
