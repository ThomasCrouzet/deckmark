import { SerializerReady, serializerCtx, type Editor } from '@milkdown/kit/core';
import type { MilkdownPlugin } from '@milkdown/kit/ctx';
import {
	Plugin,
	NodeSelection,
	TextSelection,
	type EditorState,
	type Transaction
} from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { linkSchema } from '@milkdown/kit/preset/commonmark';
import { imageBlockSchema } from '@milkdown/kit/component/image-block';
import { $prose as prosePlugin } from '@milkdown/kit/utils';
import { t } from '#lib/i18n/index.js';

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
						const ratio = Number.parseFloat(String(node.attrs.ratio));
						const written = Number.isFinite(ratio) ? ratio.toFixed(2) : '';
						const validRatio = /^\d+\.\d{2}$/.test(written) && Number(written) > 0;
						if (node.attrs.alt === null && (!validRatio || written === '1.00')) {
							run(state, node.type.create({ ...node.attrs, alt: '' }, undefined, undefined));
							return;
						}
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

function decorateBlockHandles(root: ParentNode): void {
	for (const handle of root.querySelectorAll<HTMLElement>('.milkdown-block-handle')) {
		const items = Array.from(handle.querySelectorAll<HTMLElement>('.operation-item'));
		items.forEach((item, index) => {
			item.setAttribute('role', 'button');
			item.setAttribute('tabindex', '0');
			const label = t(index === 0 ? 'editor.blockAdd' : 'editor.blockDrag');
			item.setAttribute('aria-label', label);
			item.title = label;
		});
	}
}

function installBlockHandleAccessibility(): () => void {
	const document = window.document;
	decorateBlockHandles(document);
	let frame = 0;
	const schedule = () => {
		if (frame) return;
		frame = requestAnimationFrame(() => {
			frame = 0;
			decorateBlockHandles(document);
		});
	};
	const observer = new MutationObserver(schedule);
	observer.observe(document.body, { childList: true, subtree: true });
	return () => {
		observer.disconnect();
		if (frame) cancelAnimationFrame(frame);
	};
}

const TOOLBAR_ITEM_SELECTOR = 'button:not([disabled])';

function toolbarItems(toolbar: HTMLElement): HTMLElement[] {
	return Array.from(toolbar.querySelectorAll<HTMLElement>(TOOLBAR_ITEM_SELECTOR));
}

function prepareToolbar(toolbar: HTMLElement): HTMLElement[] {
	toolbar.setAttribute('role', 'toolbar');
	toolbar.setAttribute('aria-label', t('editor.formattingToolbar'));
	toolbar.setAttribute('aria-orientation', 'horizontal');
	const items = toolbarItems(toolbar);
	items.forEach((item, index) => {
		item.setAttribute('tabindex', index === 0 ? '0' : '-1');
	});
	return items;
}

function activateToolbarItem(item: HTMLElement): void {
	// Crepe toolbar items run their command on pointerdown.
	item.dispatchEvent(
		new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'keyboard' })
	);
	item.click();
}

/**
 * Keyboard access for the floating selection toolbar:
 * Alt+F10 enters it, arrows move between items, Escape returns to the text.
 */
export function installToolbarKeyboardFix(editor: Editor): void {
	const handler = (event: KeyboardEvent, view: EditorView) => {
		const document = view.dom.ownerDocument;
		const toolbar = document.querySelector<HTMLElement>('.milkdown-toolbar');
		if (!toolbar) return false;
		const target = event.target;
		if (!(target instanceof HTMLElement)) return false;

		if (event.altKey && event.key === 'F10') {
			if (!view.dom.contains(target)) return false;
			const items = prepareToolbar(toolbar);
			if (items.length === 0) return false;
			event.preventDefault();
			items[0]?.focus();
			return true;
		}

		const blockItem = target.closest<HTMLElement>('.milkdown-block-handle .operation-item');
		if (blockItem && (event.key === 'Enter' || event.key === ' ')) {
			if (Array.from(blockItem.parentElement?.children ?? []).indexOf(blockItem) === 0) {
				event.preventDefault();
				blockItem.dispatchEvent(
					new PointerEvent('pointerdown', { bubbles: true, cancelable: true })
				);
				blockItem.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
				return true;
			}
		}

		if (!toolbar.contains(target)) return false;
		const items = toolbarItems(toolbar);
		if (items.length === 0) return false;
		const current = items.findIndex((item) => item === target || item.contains(target));
		if (current < 0) return false;

		if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
			event.preventDefault();
			items[(current + 1) % items.length]?.focus();
			return true;
		}
		if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
			event.preventDefault();
			items[(current - 1 + items.length) % items.length]?.focus();
			return true;
		}
		if (event.key === 'Home') {
			event.preventDefault();
			items[0]?.focus();
			return true;
		}
		if (event.key === 'End') {
			event.preventDefault();
			items[items.length - 1]?.focus();
			return true;
		}
		if (event.key === 'Escape') {
			event.preventDefault();
			view.focus();
			return true;
		}
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			activateToolbarItem(target.closest<HTMLElement>('button') ?? target);
			return true;
		}
		return false;
	};

	editor.use(
		prosePlugin(
			() =>
				new Plugin({
					view: (view) => {
						const listener = (event: KeyboardEvent) => {
							handler(event, view);
						};
						view.dom.ownerDocument.addEventListener('keydown', listener, true);
						const stopBlockHandles = installBlockHandleAccessibility();
						return {
							destroy: () => {
								view.dom.ownerDocument.removeEventListener('keydown', listener, true);
								stopBlockHandles();
							}
						};
					}
				})
		)
	);
}
