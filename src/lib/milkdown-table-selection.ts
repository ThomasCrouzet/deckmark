import { TableNodeView, tableBlockView } from '@milkdown/kit/component/table-block';
import type { Editor } from '@milkdown/kit/core';
import { tableSchema } from '@milkdown/kit/preset/gfm';
import { $view } from '@milkdown/kit/utils';
import { t, type MessageKey } from './i18n';

type ControlLabels = { selector: string; keys: MessageKey[] };

// The table node view renders icon-only controls without accessible names.
// The hidden variants also stay in the tab order, so Tab after the last cell
// can land on an invisible button. Label visible controls and remove hidden
// ones from the tab order.
const controlLabels: ControlLabels[] = [
	{
		selector: '[data-role="col-drag-handle"] button',
		keys: [
			'editor.tableAlignLeft',
			'editor.tableAlignCenter',
			'editor.tableAlignRight',
			'editor.tableDeleteColumn'
		]
	},
	{ selector: '[data-role="row-drag-handle"] button', keys: ['editor.tableDeleteRow'] },
	{ selector: '[data-role="x-line-drag-handle"] button', keys: ['editor.tableAddRow'] },
	{ selector: '[data-role="y-line-drag-handle"] button', keys: ['editor.tableAddColumn'] }
];

class TableTextNodeView extends TableNodeView {
	private readonly observer = new MutationObserver(() => this.refreshControls());

	constructor(...args: ConstructorParameters<typeof TableNodeView>) {
		super(...args);
		this.dom.addEventListener('focusin', this.handleFocusIn);
		this.dom.addEventListener('keydown', this.handleKeyDown);
		window.addEventListener('mdsh:locale-change', this.refreshControls);
		this.observer.observe(this.dom, {
			subtree: true,
			attributes: true,
			attributeFilter: ['data-show', 'data-display-type']
		});
		this.refreshControls();
	}

	private readonly handleFocusIn = (event: FocusEvent) => {
		this.refreshControls();
		const target = event.target;
		if (!(target instanceof Element)) return;
		const cell = target.closest('th, td');
		if (!cell || !this.contentDOM.contains(cell)) return;
		// Keyboard focus does not move the pointer. Synthesize the pointer move the
		// table view uses to reveal and position its handles for this cell.
		const rect = cell.getBoundingClientRect();
		if (rect.width > 0 && rect.height > 0) {
			cell.dispatchEvent(
				new PointerEvent('pointermove', {
					bubbles: true,
					clientX: rect.left + 1,
					clientY: rect.top + rect.height / 2,
					pointerType: 'mouse'
				})
			);
			requestAnimationFrame(() => this.refreshControls());
		}
	};

	private readonly handleKeyDown = (event: KeyboardEvent) => {
		if (event.key !== 'Enter' && event.key !== ' ') return;
		const target = event.target;
		if (!(target instanceof HTMLElement)) return;
		const button = target.closest<HTMLElement>('button');
		if (button && this.dom.contains(button)) {
			if (button.closest('.button-group')) {
				// Alignment and delete controls listen to pointerdown only.
				event.preventDefault();
				event.stopPropagation();
				button.dispatchEvent(
					new PointerEvent('pointerdown', {
						bubbles: true,
						cancelable: true,
						pointerType: 'keyboard'
					})
				);
			}
			return;
		}
		const handle = target.closest<HTMLElement>(
			'[data-role="row-drag-handle"], [data-role="col-drag-handle"]'
		);
		if (!handle || !this.dom.contains(handle)) return;
		event.preventDefault();
		event.stopPropagation();
		handle.click();
	};

	private readonly refreshControls = () => {
		for (const { selector, keys } of controlLabels)
			this.dom.querySelectorAll<HTMLElement>(selector).forEach((control, index) => {
				const key = keys[index];
				if (key) {
					control.setAttribute('aria-label', t(key));
					control.title = t(key);
				}
				control.tabIndex = this.isShown(control) ? 0 : -1;
			});
		const handles: [string, MessageKey][] = [
			['[data-role="row-drag-handle"]', 'editor.tableSelectRow'],
			['[data-role="col-drag-handle"]', 'editor.tableSelectColumn']
		];
		for (const [selector, key] of handles)
			this.dom.querySelectorAll<HTMLElement>(selector).forEach((handle) => {
				handle.setAttribute('role', 'button');
				handle.setAttribute('aria-label', t(key));
				handle.title = t(key);
				handle.tabIndex = this.isShown(handle) ? 0 : -1;
			});
	};

	private isShown(element: Element): boolean {
		for (
			let current: Element | null = element;
			current && current !== this.dom;
			current = current.parentElement
		) {
			if (current.getAttribute('data-show') === 'false') return false;
			if (current.getAttribute('data-display-type') === 'indicator') return false;
			if (getComputedStyle(current).opacity === '0') return false;
		}
		return true;
	}

	override update(node: Parameters<TableNodeView['update']>[0]): boolean {
		const changed = super.update(node);
		if (changed) this.refreshControls();
		return changed;
	}

	override destroy(): void {
		this.observer.disconnect();
		this.dom.removeEventListener('focusin', this.handleFocusIn);
		this.dom.removeEventListener('keydown', this.handleKeyDown);
		window.removeEventListener('mdsh:locale-change', this.refreshControls);
		// Selecting a row or a column with a drag handle redraws the table, so this
		// view and its focused handle leave the page. The browser then drops focus
		// to the page body, and copy and paste shortcuts no longer reach the editor.
		// Return focus to the editor. The cell selection stays in the editor state.
		const active = document.activeElement;
		const handleHadFocus =
			active instanceof Element &&
			this.dom.contains(active) &&
			active.closest('[data-role="row-drag-handle"], [data-role="col-drag-handle"]') !== null;
		super.destroy();
		if (!handleHadFocus) return;
		const view = this.view;
		requestAnimationFrame(() => {
			const current = document.activeElement;
			if (view.isDestroyed || (current && current !== document.body)) return;
			view.focus();
		});
	}

	override stopEvent(event: Event): boolean {
		if (
			(event.type === 'mousedown' || event.type === 'pointerdown') &&
			event.target instanceof Node &&
			this.contentDOM.contains(event.target)
		)
			return false;
		return super.stopEvent(event);
	}
}

const tableTextView = $view(tableSchema.node, (ctx) => (node, view, getPos) => {
	return new TableTextNodeView(ctx, node, view, getPos);
});

export async function configureTableTextSelection(editor: Editor): Promise<void> {
	await editor.remove(tableBlockView);
	editor.use(tableTextView);
}
