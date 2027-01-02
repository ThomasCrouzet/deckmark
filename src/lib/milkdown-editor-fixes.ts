import { SerializerReady, commandsCtx, serializerCtx, type Editor } from '@milkdown/kit/core';
import type { MilkdownPlugin } from '@milkdown/kit/ctx';
import {
	Plugin,
	NodeSelection,
	TextSelection,
	type EditorState,
	type Transaction
} from '@milkdown/kit/prose/state';
import { ReplaceStep } from '@milkdown/kit/prose/transform';
import type { EditorView } from '@milkdown/kit/prose/view';
import { linkSchema } from '@milkdown/kit/preset/commonmark';
import { imageBlockSchema } from '@milkdown/kit/component/image-block';
import { toggleLinkCommand } from '@milkdown/kit/component/link-tooltip';
import { redo } from '@milkdown/kit/prose/history';
import { keymap } from '@milkdown/kit/prose/keymap';
import { $prose as prosePlugin } from '@milkdown/kit/utils';
import { t } from '#lib/i18n/index.js';
import { isMac } from '#lib/platform.js';
import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
import { LINK_SHORTCUT } from '#lib/editor-labels.js';
import { installInputRules } from './milkdown-input-rules';
import {
	installTypedLinks,
	readsAsBareUrl,
	unescapeUrlEnd,
	writeTypedLinks
} from './milkdown-typed-links';

/**
 * Schema overrides that keep generated Markdown faithful to the source text.
 */

const autolink =
	/<((?:https?:\/\/|mailto:|www\.)[^<>\s]+|[\w+.-]+@[\w-]+(?:\.[\w-]+)+)>((?:\\?[!"'*,.:;?_~)\]])*(?=\s|$))?/gi;

/**
 * remark-stringify writes a link whose label equals its URL as `<url>`.
 * A bare URL typed in the editor must stay bare, so strip those angle
 * brackets outside code spans and fences. An address keeps them when its bare
 * form reads as another address, as in `Tom<tom@b.fr>`.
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
					: segment.replace(
							autolink,
							(source, url: string, end: string | undefined, offset: number) => {
								const tail = unescapeUrlEnd(end ?? '');
								const before = segment.slice(Math.max(0, offset - 1), offset);
								const after = /^\S*/.exec(segment.slice(offset + source.length))![0];
								return /^mailto:/i.test(url) || readsAsBareUrl(before, url, tail + after)
									? url + tail
									: source;
							}
						)
			)
			.join('');
	});
	return lines.join('\n');
}

/**
 * A bare URL parsed as a literal autolink must not absorb the next typed
 * character. Other links keep the inclusive link mark, so replacing a whole
 * link label keeps the link.
 */
function endBareAutolinks(
	transactions: readonly Transaction[],
	oldState: EditorState,
	newState: EditorState
): Transaction | null {
	const linkType = newState.schema.marks.link;
	if (!linkType || transactions.length !== 1) return null;
	const [transaction] = transactions;
	if (!transaction?.docChanged || transaction.steps.length !== 1) return null;
	const step = transaction.steps[0];
	if (!(step instanceof ReplaceStep) || step.from !== step.to) return null;
	const inserted = step.slice.content;
	if (step.slice.openStart || step.slice.openEnd || inserted.childCount !== 1) return null;
	const textNode = inserted.firstChild;
	if (!textNode?.isText) return null;
	const link = linkType.isInSet(textNode.marks);
	if (!link) return null;
	const $before = oldState.doc.resolve(step.from);
	const before = $before.nodeBefore;
	if (!before?.isText || !link.isInSet(before.marks)) return null;
	if (link.isInSet($before.nodeAfter?.marks ?? [])) return null;
	const label = before.text ?? '';
	const href = String(link.attrs.href ?? '');
	const bare = [label, `mailto:${label}`, `http://${label}`, `https://${label}`];
	if (!bare.includes(href)) return null;
	return newState.tr.removeMark(step.from, step.from + textNode.nodeSize, linkType);
}

export function installEditorSchemaFixes(editor: Editor): void {
	installInputRules(editor);
	installTypedLinks(editor);
	const fixSerializer: MilkdownPlugin = (ctx) => async () => {
		await ctx.wait(SerializerReady);
		const previous = ctx.get(serializerCtx);
		ctx.set(serializerCtx, (doc) =>
			writeTypedLinks(doc, (node) => unwrapAutolinks(previous(node)))
		);
	};
	editor.use(fixSerializer);
	editor.use(
		prosePlugin(
			() =>
				new Plugin({
					appendTransaction: endBareAutolinks
				})
		)
	);
	editor.config((ctx) => {
		// Milkdown 7.24 made links non-inclusive. Typing over a whole link label
		// then drops the link, so keep the mark inclusive and let
		// typeAfterBareAutolink end bare URLs.
		ctx.update(linkSchema.key, (getPrevious) => (innerCtx) => ({
			...getPrevious(innerCtx),
			inclusive: true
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

/**
 * Mod+Shift+Z and Mod+Y redo, or do nothing. With Caps Lock on, the browser
 * reports `z` for Shift+Z. The key map of the text then tries the key without
 * Shift when it finds nothing to redo, and the key map of a code block tries
 * that first, so both ran undo. The listener takes the event before them.
 */
const redoKeys = prosePlugin(
	() =>
		new Plugin({
			view: (view) => {
				const listener = (event: KeyboardEvent) => {
					const mod = isMac() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
					const key = event.key.toLowerCase();
					if (!mod || event.altKey || !(event.shiftKey ? key === 'z' : key === 'y')) return;
					if (!view.editable || event.isComposing) return;
					const target = event.target as HTMLElement;
					// A field in the editor, such as an image caption, has its own history.
					if (target.closest('input, textarea')) return;
					event.preventDefault();
					redo(view.state, view.dispatch);
				};
				view.dom.addEventListener('keydown', listener, true);
				return { destroy: () => view.dom.removeEventListener('keydown', listener, true) };
			}
		})
);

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
		const shown = handle.getAttribute('data-show') !== 'false';
		const items = Array.from(handle.querySelectorAll<HTMLElement>('.operation-item'));
		items.forEach((item, index) => {
			if (index > 0) {
				item.removeAttribute('role');
				item.removeAttribute('tabindex');
				item.removeAttribute('aria-label');
				item.removeAttribute('title');
				item.setAttribute('aria-hidden', 'true');
				return;
			}
			item.removeAttribute('aria-hidden');
			item.setAttribute('role', 'button');
			item.setAttribute('tabindex', shown ? '0' : '-1');
			const label = t('editor.blockAdd');
			item.setAttribute('aria-label', label);
			item.title = label;
		});
	}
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
	const active = toolbar.ownerDocument.activeElement;
	const current = items.find((item) => item === active || item.contains(active));
	const stop = current ?? items[0];
	items.forEach((item) => {
		item.setAttribute('tabindex', item === stop ? '0' : '-1');
	});
	return items;
}

function decorateSelectionToolbars(root: ParentNode): void {
	for (const toolbar of root.querySelectorAll<HTMLElement>('.milkdown-toolbar')) {
		prepareToolbar(toolbar);
	}
}

function installEditorAccessibility(): () => void {
	const document = window.document;
	const decorate = () => {
		decorateBlockHandles(document);
		decorateSelectionToolbars(document);
	};
	decorate();
	let frame = 0;
	const schedule = () => {
		if (frame) return;
		frame = requestAnimationFrame(() => {
			frame = 0;
			decorate();
		});
	};
	const observer = new MutationObserver(schedule);
	observer.observe(document.body, {
		childList: true,
		subtree: true,
		attributes: true,
		attributeFilter: ['data-show', 'disabled', 'aria-disabled', 'hidden']
	});
	return () => {
		observer.disconnect();
		if (frame) cancelAnimationFrame(frame);
	};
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
		const target = event.target;
		if (!(target instanceof HTMLElement)) return false;

		const tableControl = target.closest<HTMLElement>(
			'.milkdown-table-block button, .milkdown-table-block [role="button"]'
		);
		if (
			tableControl &&
			(event.key === 'Enter' || event.key === ' ') &&
			tableControl.getClientRects().length > 0 &&
			getComputedStyle(tableControl).visibility !== 'hidden' &&
			!tableControl.closest('[data-show="false"]') &&
			!tableControl.hasAttribute('disabled')
		) {
			event.preventDefault();
			event.stopPropagation();
			if (tableControl.tagName === 'BUTTON') {
				tableControl.click();
			} else {
				tableControl.dispatchEvent(
					new PointerEvent('pointerdown', { bubbles: true, cancelable: true })
				);
				tableControl.dispatchEvent(
					new PointerEvent('pointerup', { bubbles: true, cancelable: true })
				);
				tableControl.click();
			}
			return true;
		}

		if (tableControl && event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
			const candidates = Array.from(
				document.querySelectorAll<HTMLElement>(
					'a[href], button, input, select, textarea, [tabindex]'
				)
			).filter(
				(element) =>
					element !== tableControl &&
					!element.closest('.milkdown-table-block') &&
					element.tabIndex >= 0 &&
					element.getClientRects().length > 0 &&
					getComputedStyle(element).visibility !== 'hidden' &&
					!element.closest('[inert]') &&
					!('disabled' in element && (element as HTMLButtonElement).disabled)
			);
			const previous = candidates.filter(
				(element) =>
					(element.compareDocumentPosition(tableControl) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
			);
			const next = event.shiftKey
				? previous.at(-1)
				: candidates.find(
						(element) =>
							(tableControl.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !==
							0
					);
			event.preventDefault();
			event.stopPropagation();
			if (next) next.focus();
			else tableControl.blur();
			return true;
		}

		const editableTarget = target === view.dom || target.isContentEditable;
		if (
			!tableControl &&
			editableTarget &&
			event.key === 'Tab' &&
			!event.altKey &&
			!event.ctrlKey &&
			!event.metaKey
		) {
			const selection = document.getSelection();
			const anchor = selection?.anchorNode;
			const anchorElement = anchor instanceof Element ? anchor : anchor?.parentElement;
			const cell = anchorElement?.closest<HTMLElement>(
				'.milkdown-table-block th, .milkdown-table-block td'
			);
			const table = cell?.closest<HTMLElement>('.milkdown-table-block');
			if (cell && table) {
				const cells = Array.from(table.querySelectorAll<HTMLElement>('th, td'));
				const edge = event.shiftKey ? cells[0] : cells.at(-1);
				if (cell === edge) {
					const isVisible = (element: HTMLElement) =>
						element.getClientRects().length > 0 &&
						getComputedStyle(element).visibility !== 'hidden' &&
						!element.closest('[data-show="false"]') &&
						!element.hasAttribute('disabled');
					const controls = Array.from(
						table.querySelectorAll<HTMLElement>('button, [role="button"], [tabindex]')
					)
						.filter(isVisible)
						.sort((a, b) => Number(b.tagName === 'BUTTON') - Number(a.tagName === 'BUTTON'));
					const control = event.shiftKey ? controls.at(-1) : controls[0];
					if (control) {
						event.preventDefault();
						event.stopPropagation();
						control.tabIndex = 0;
						control.focus();
						return true;
					}
				}
			}
		}

		const blockItem = target.closest<HTMLElement>('.milkdown-block-handle .operation-item');
		if (blockItem && (event.key === 'Enter' || event.key === ' ')) {
			if (Array.from(blockItem.parentElement?.children ?? []).indexOf(blockItem) === 0) {
				event.preventDefault();
				event.stopPropagation();
				blockItem.dispatchEvent(
					new PointerEvent('pointerdown', { bubbles: true, cancelable: true })
				);
				blockItem.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
				return true;
			}
		}

		if (!toolbar) return false;

		if (event.altKey && event.key === 'F10') {
			if (!view.dom.contains(target)) return false;
			const items = prepareToolbar(toolbar);
			if (items.length === 0) return false;
			event.preventDefault();
			items[0]?.focus();
			return true;
		}

		if (!toolbar.contains(target)) return false;
		const items = toolbarItems(toolbar);
		if (items.length === 0) return false;
		const current = items.findIndex((item) => item === target || item.contains(target));
		if (current < 0) return false;
		const focusItem = (item: HTMLElement | undefined) => {
			if (!item) return;
			for (const entry of items) entry.setAttribute('tabindex', entry === item ? '0' : '-1');
			item.focus();
		};

		if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
			event.preventDefault();
			focusItem(items[(current + 1) % items.length]);
			return true;
		}
		if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
			event.preventDefault();
			focusItem(items[(current - 1 + items.length) % items.length]);
			return true;
		}
		if (event.key === 'Home') {
			event.preventDefault();
			focusItem(items[0]);
			return true;
		}
		if (event.key === 'End') {
			event.preventDefault();
			focusItem(items[items.length - 1]);
			return true;
		}
		if (isClosingEscape(event)) {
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

	editor.use(redoKeys);
	// Mod+Shift+K runs the link insertion of the toolbar Link item. The key
	// map belongs to the ProseMirror view only: a code block keeps the
	// CodeMirror `Shift-Mod-k` binding (delete line).
	editor.use(
		prosePlugin((ctx) =>
			keymap({
				[LINK_SHORTCUT.key]: (state) => {
					if (state.selection.empty) return true;
					return ctx.get(commandsCtx).call(toggleLinkCommand.key);
				}
			})
		)
	);

	editor.use(
		prosePlugin(
			() =>
				new Plugin({
					view: (view) => {
						const listener = (event: KeyboardEvent) => {
							handler(event, view);
						};
						view.dom.ownerDocument.addEventListener('keydown', listener, true);
						const stopAccessibility = installEditorAccessibility();
						return {
							destroy: () => {
								view.dom.ownerDocument.removeEventListener('keydown', listener, true);
								stopAccessibility();
							}
						};
					}
				})
		)
	);
}
