// §P2.2 - Module managing the global keyboard shortcuts.
//
// Pure logic with no $effect - no factory needed.
// The parent component attaches the listener via
// `<svelte:window onkeydown={handleKeydown}>` and registers every action
// handler in the dispatcher (src/lib/ui/dispatcher.ts). The shortcut
// dispatches through the same single execution path as the palette, the
// menus, the native menu and the agent bridge (issue #975).

import { keyboardStore } from './keyboard.svelte';
import { actionNameForId, dispatchAction } from './dispatcher';

export interface ShortcutCallbacks {
	// State accessors. These are not actions; the guards read them.
	getActiveId: () => string | null;
	// Non-registry interaction: Ctrl+Tab moves between open files.
	onNavigateFile: (direction: 1 | -1) => void;
}

/**
 * Builds the global `keydown` handler from the injected callbacks.
 * Covers all the application's ⌘ shortcuts.
 *
 * Usage: call this function in the parent component's `<script>`, then
 * wire the result onto `<svelte:window onkeydown={handleKeydown}>`.
 */
export function buildKeydownHandler(cb: ShortcutCallbacks) {
	return function handleKeydown(e: KeyboardEvent) {
		if (e.defaultPrevented || e.isComposing || e.repeat || e.altKey) return;
		const target = e.target as HTMLElement | null;
		const mod = (e.metaKey || e.ctrlKey) && !(e.metaKey && e.ctrlKey);
		if (!mod) return;
		const editable =
			target?.tagName === 'INPUT' ||
			target?.tagName === 'TEXTAREA' ||
			target?.tagName === 'SELECT' ||
			target?.isContentEditable;
		if (
			editable &&
			!target?.closest?.('.cm-editor, .cm-search, .milkdown, .ProseMirror, .presentation-editor')
		)
			return;
		// App commands use the platform primary modifier. On macOS this is
		// Command. Control-only keys keep their native text navigation in the
		// browser and in the native WebView, whether the edition is web or
		// desktop. On Windows and Linux the primary modifier is Control.
		// The key is read before the dialog guard: the guard scans the whole
		// document, and a key without a command must not pay that scan. A long
		// note pays it inside the input task that the paste budget measures.
		const fileMove = e.ctrlKey && !e.metaKey && e.key === 'Tab' && Boolean(cb.getActiveId());
		const command = fileMove ? undefined : keyboardStore.match(e);
		if (!fileMove && !command) return;
		if (
			typeof document !== 'undefined' &&
			document.querySelector('[role="dialog"][aria-modal="true"]')
		) {
			return;
		}
		if (fileMove) {
			e.preventDefault();
			cb.onNavigateFile(e.shiftKey ? -1 : 1);
			return;
		}
		if (!command) return;
		const activeId = cb.getActiveId();
		if (command.document && !activeId) return;
		if (command.id === 'close-file' && editable) return;
		e.preventDefault();
		// The single execution path: every shortcut dispatches through the
		// same dispatcher as the palette, the menus, the native menu and the
		// agent bridge. The page registers one handler per registry action.
		void dispatchAction(actionNameForId(command.id), { activeId }).catch(() => {});
	};
}
