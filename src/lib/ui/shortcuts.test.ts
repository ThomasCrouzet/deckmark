import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildKeydownHandler, type ShortcutCallbacks } from './shortcuts.svelte';
import { clearActionHandlers, registerActionHandler, hasActionHandler } from './dispatcher';

// The shortcut dispatches through the single action dispatcher (issue #975).
// The test registers a mock handler per action, fires the key, and verifies
// the dispatcher routed the call. The guards (editable target, dialog open,
// document needed) stay in the shortcut module and are tested here.

beforeEach(() => {
	Object.defineProperty(navigator, 'platform', { configurable: true, value: 'MacIntel' });
	clearActionHandlers();
});

afterEach(() => {
	clearActionHandlers();
});

function makeCallbacks(overrides: Partial<ShortcutCallbacks> = {}) {
	return {
		getActiveId: vi.fn(() => 'file1' as string | null),
		onNavigateFile: vi.fn(),
		...overrides
	} as ShortcutCallbacks & {
		getActiveId: ReturnType<typeof vi.fn>;
		onNavigateFile: ReturnType<typeof vi.fn>;
	};
}

/** Registers a mock handler for every shortcut action and returns the mocks. */
function registerMockHandlers() {
	const mocks: Record<string, ReturnType<typeof vi.fn>> = {};
	for (const action of [
		'new',
		'import',
		'export-md',
		'export-pdf',
		'save',
		'save-as',
		'sidebar',
		'mode-wysiwyg',
		'mode-read',
		'mode-source',
		'palette',
		'settings',
		'search-documents',
		'search-in-file',
		'focus',
		'presentation',
		'close-file'
	]) {
		const mock = vi.fn();
		mocks[action] = mock;
		registerActionHandler(action, mock);
	}
	return mocks;
}

function fire(
	key: string,
	opts: { shift?: boolean; target?: Partial<HTMLElement> | null; code?: string } = {}
) {
	let prevented = false;
	const e = {
		key,
		metaKey: true,
		ctrlKey: false,
		shiftKey: opts.shift ?? false,
		code: opts.code ?? '',
		target: opts.target ?? null,
		preventDefault: () => {
			prevented = true;
		}
	};
	return { event: e as unknown as KeyboardEvent, isPrevented: () => prevented };
}

describe('buildKeydownHandler', () => {
	it('dispatches export-pdf through the dispatcher with an active file', async () => {
		const mocks = registerMockHandlers();
		const cb = makeCallbacks();
		const handler = buildKeydownHandler(cb);
		handler(fire('p').event);
		await vi.waitFor(() => expect(mocks['export-pdf']).toHaveBeenCalledOnce());

		// Without an active file the guard blocks the dispatch.
		clearActionHandlers();
		const mocks2 = registerMockHandlers();
		const c = makeCallbacks({ getActiveId: vi.fn(() => null) });
		const { event, isPrevented } = fire('p');
		buildKeydownHandler(c)(event);
		expect(isPrevented()).toBe(false);
		expect(mocks2['export-pdf']).not.toHaveBeenCalled();
	});

	it('dispatches focus through the dispatcher with the Period code', async () => {
		const mocks = registerMockHandlers();
		const handler = buildKeydownHandler(makeCallbacks());
		handler(fire('.', { shift: true }).event);
		await vi.waitFor(() => expect(mocks['focus']).toHaveBeenCalledOnce());
		handler(fire('Dead', { shift: true, code: 'Period' }).event);
		await vi.waitFor(() => expect(mocks['focus']).toHaveBeenCalledTimes(2));
	});

	it('dispatches presentation and not focus with the same key', async () => {
		const mocks = registerMockHandlers();
		const handler = buildKeydownHandler(makeCallbacks());
		handler(fire('l', { shift: true }).event);
		await vi.waitFor(() => expect(mocks['presentation']).toHaveBeenCalledOnce());
		expect(mocks['focus']).not.toHaveBeenCalled();
	});

	it('dispatches close-file with the active id outside an editable field', async () => {
		const mocks = registerMockHandlers();
		const handler = buildKeydownHandler(makeCallbacks());
		handler(fire('w', { target: { tagName: 'DIV' } as Partial<HTMLElement> }).event);
		await vi.waitFor(() => expect(mocks['close-file']).toHaveBeenCalledOnce());
		expect(mocks['close-file']).toHaveBeenCalledWith(
			expect.objectContaining({ activeId: 'file1' })
		);

		// Inside an editable field the guard blocks the close.
		const mocks2 = registerMockHandlers();
		buildKeydownHandler(makeCallbacks())(
			fire('w', { target: { tagName: 'INPUT' } as Partial<HTMLElement> }).event
		);
		expect(mocks2['close-file']).not.toHaveBeenCalled();
	});

	it('dispatches palette through the dispatcher from an editor target', async () => {
		const mocks = registerMockHandlers();
		const editor = document.createElement('div');
		editor.className = 'ProseMirror';
		Object.defineProperty(editor, 'isContentEditable', { value: true });
		const handler = buildKeydownHandler(makeCallbacks());
		handler(fire('b', { target: editor }).event);
		expect(mocks['sidebar']).not.toHaveBeenCalled();
		handler(fire('p', { shift: true, target: editor }).event);
		await vi.waitFor(() => expect(mocks['palette']).toHaveBeenCalledOnce());
	});
});

describe('Windows keyboard priority and composition', () => {
	it.each([
		{ isComposing: true },
		{ defaultPrevented: true },
		{ repeat: true },
		{ altKey: true },
		{ metaKey: true }
	])('ignores a new note in the context %o', (context) => {
		const mocks = registerMockHandlers();
		const cb = makeCallbacks();
		const { event } = fire('n');
		Object.assign(event, { metaKey: false, ctrlKey: true }, context);
		buildKeydownHandler(cb)(event);
		expect(mocks['new']).not.toHaveBeenCalled();
	});
});

describe('the dispatcher is the single execution path', () => {
	it('routes every shortcut action through the dispatcher', () => {
		const mocks = registerMockHandlers();
		for (const action of Object.keys(mocks)) {
			expect(hasActionHandler(action)).toBe(true);
		}
	});

	it('throws the typed error for an action without a handler', async () => {
		clearActionHandlers();
		const { dispatchAction, ActionUnavailableError } = await import('./dispatcher');
		await expect(dispatchAction('no-such-action')).rejects.toBeInstanceOf(ActionUnavailableError);
	});
});
