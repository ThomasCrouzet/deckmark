import { browser } from '$app/env';
import { coreCommands } from './commands';
import { formatKbd, isMac } from '#lib/platform.js';
import { isDesktop } from '#lib/desktop.js';

export interface ShortcutBinding {
	key: string;
	shift: boolean;
}
type Overrides = Record<string, ShortcutBinding | null>;
export type ShortcutError = 'invalid' | 'reserved' | 'duplicate' | 'storage';

/** Id of the command whose default binding uses this chord, if any. */
export function defaultCommandFor(binding: ShortcutBinding): string | undefined {
	return coreCommands.find(
		(command) => command.key === binding.key && command.shift === binding.shift
	)?.id;
}

/** Mod+Shift+K inserts a link in Edit mode (LINK_SHORTCUT in editor-labels.ts). */
function isLinkChord(binding: ShortcutBinding): boolean {
	return binding.key === 'k' && binding.shift;
}

export function isReservedShortcut(binding: ShortcutBinding, desktop: boolean): boolean {
	// Keep editing shortcuts in the active component.
	if (['a', 'c', 'v', 'x', 'z', 'y', 'b', 'i', 'u', 'q', 'h', 'm'].includes(binding.key))
		return true;
	if (isLinkChord(binding)) return true;
	if (desktop) return false;
	// The web shell intercepts the default chords of its own commands, so a
	// command, not the browser, owns them.
	if (defaultCommandFor(binding)) return false;
	return ['n', 'o', 'p', 'r', 't', 'w', 'l', 'e', 'h', 'j', 'd', 's', 'g', 'k', 'm'].includes(
		binding.key
	);
}

function isBinding(value: unknown): value is ShortcutBinding {
	if (!value || typeof value !== 'object') return false;
	const binding = value as Partial<ShortcutBinding>;

	return (
		typeof binding.key === 'string' &&
		/^[a-z0-9/,.;]$/.test(binding.key) &&
		typeof binding.shift === 'boolean'
	);
}

/**
 * US keys of the punctuation bindings, with the character that Shift gives on
 * that keyboard.
 */
const PUNCTUATION_CODES: Record<string, { char: string; shifted: string }> = {
	Slash: { char: '/', shifted: '?' },
	Comma: { char: ',', shifted: '<' },
	Period: { char: '.', shifted: '>' },
	Semicolon: { char: ';', shifted: ':' }
};

/**
 * Binding keys that a key event can mean, the most probable one first.
 *
 * The character that the layout reports identifies the chord. With Command,
 * macOS can report the character of the key without Shift, so a few French
 * (AZERTY) and German (QWERTZ) keys need their physical code too. The physical
 * US key is the fallback only for its US Shift character and for a layout that
 * gives no Latin character. A different Latin character, such as the AZERTY = or
 * § on the Slash key, is not that binding.
 */
function eventKeys(event: KeyboardEvent): string[] {
	const key = event.key.toLowerCase();
	const { code, shiftKey: shift } = event;
	if (shift && isMac()) {
		// AZERTY: / is Shift with the : key, and . is Shift with the ; key.
		// German and Swiss keyboards give : with Shift on the . key. The event is
		// the same, so the language of the system decides.
		if (code === 'Period' && key === ':') return [/^de|-CH$/i.test(navigator.language) ? '.' : '/'];
		if (code === 'Comma' && key === ';') return ['.', ';'];
		// QWERTZ: / is Shift with 7.
		if (code === 'Digit7' && key === '7') return ['7', '/'];
	}
	// Issue #719: a layout that gives : with Shift on the US / key.
	if (shift && code === 'Slash' && key === ':') return ['/'];
	if (/^[a-z0-9/,.;]$/.test(key)) return [key];
	const physical = PUNCTUATION_CODES[code];
	if (shift && code === 'Period' && key === ':') return ['.'];
	if (physical && (key === physical.shifted || !/^[ -~\u00a1-\u00ff]$/.test(key)))
		return [physical.char];
	return [key];
}

/**
 * Bindings that a recorded key event can mean. The first one is stored. Shift
 * is not part of a chord when the layout needs it only to type /, so the stored
 * chord is the same as the one of a US keyboard.
 */
export function eventBindings(event: KeyboardEvent): ShortcutBinding[] {
	return eventKeys(event).map((key) => ({
		key,
		shift: event.shiftKey && !(key === '/' && ['Period', 'Digit7'].includes(event.code))
	}));
}

/**
 * `exact` also requires the Shift state of the binding. Without it, a
 * punctuation chord without Shift accepts Shift, because another layout can
 * need Shift for the character.
 */
function matchesBinding(
	binding: ShortcutBinding,
	key: string,
	shift: boolean,
	exact: boolean
): boolean {
	if (binding.key !== key) return false;
	if (binding.shift === shift) return true;
	// A chord with Shift needs Shift: Ctrl+. must not run Ctrl+Shift+. .
	return !exact && !binding.shift && !/^[a-z0-9]$/.test(key);
}

class KeyboardStore {
	overrides = $state<Overrides>({});
	get storageKey() {
		return `mdsh:shortcuts:${isDesktop() ? 'desktop' : 'web'}`;
	}
	binding(id: string): ShortcutBinding | null {
		if (Object.hasOwn(this.overrides, id)) return this.overrides[id] ?? null;
		const entry = coreCommands.find((command) => command.id === id);
		return entry ? { key: entry.key, shift: entry.shift } : null;
	}
	label(id: string): string | undefined {
		const binding = this.binding(id);
		return binding
			? formatKbd(`⌘${binding.shift ? '⇧' : ''}${binding.key.toUpperCase()}`)
			: undefined;
	}
	aria(id: string): string | undefined {
		const binding = this.binding(id);
		return binding
			? `${isMac() ? 'Meta' : 'Control'}+${binding.shift ? 'Shift+' : ''}${binding.key.toUpperCase()}`
			: undefined;
	}
	match(event: KeyboardEvent) {
		// A command uses Command on macOS and Control elsewhere. Do not treat
		// the alternate modifier as an app modifier.
		const primary = isMac() ? event.metaKey : event.ctrlKey;
		if (!primary || (event.metaKey && event.ctrlKey)) return undefined;
		// An exact chord wins, so a binding that differs from another one
		// only by Shift stays reachable.
		const keys = eventKeys(event);
		for (const exact of [true, false]) {
			for (const key of keys) {
				const found = coreCommands.find((command) => {
					const binding = this.binding(command.id);
					return binding !== null && matchesBinding(binding, key, event.shiftKey, exact);
				});
				if (found) return found;
			}
		}
		return undefined;
	}
	/** Command that already uses this chord, when it is not the edited command. */
	conflictOwner(id: string, binding: ShortcutBinding): string | undefined {
		return coreCommands.find((entry) => {
			if (entry.id === id) return false;
			const other = this.binding(entry.id);
			return other?.key === binding.key && other.shift === binding.shift;
		})?.id;
	}
	validate(id: string, binding: ShortcutBinding | null): ShortcutError | null {
		if (!coreCommands.some((entry) => entry.id === id)) return 'invalid';
		if (binding === null) return null;
		if (!isBinding(binding)) return 'invalid';
		if (this.conflictOwner(id, binding)) return 'duplicate';
		// A command keeps its own default chord: the shell intercepts it before
		// the browser or the editor, so restoring that default is not a conflict.
		const own = coreCommands.find((entry) => entry.id === id);
		if (own?.key === binding.key && own.shift === binding.shift) return null;
		if (isReservedShortcut(binding, isDesktop())) return 'reserved';
		return null;
	}
	load(): void {
		if (!browser) return;
		this.overrides = {};
		try {
			const parsed: unknown = JSON.parse(localStorage.getItem(this.storageKey) ?? '{}');
			if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
			for (const [id, value] of Object.entries(parsed)) {
				if (value !== null && !isBinding(value)) continue;
				const error = this.validate(id, value);
				// The link chord reservation is newer than some stored bindings.
				// It applies when a user sets a binding, so load keeps a stored
				// Mod+Shift+K binding that the older rules accepted.
				const keptLinkChord =
					error === 'reserved' &&
					value !== null &&
					isLinkChord(value) &&
					(isDesktop() || defaultCommandFor(value) !== undefined);
				if (error === null || keptLinkChord) this.overrides = { ...this.overrides, [id]: value };
			}
		} catch {
			/* Keep default shortcuts when stored preferences are invalid. */
		}
	}
	private persist(overrides: Overrides): ShortcutError | null {
		if (!browser) return 'storage';
		try {
			localStorage.setItem(this.storageKey, JSON.stringify(overrides));
		} catch {
			return 'storage';
		}
		this.overrides = overrides;
		window.dispatchEvent(new CustomEvent('mdsh:shortcuts-change'));
		return null;
	}
	set(id: string, binding: ShortcutBinding | null): ShortcutError | null {
		const error = this.validate(id, binding);
		return error ?? this.persist({ ...this.overrides, [id]: binding });
	}
	reset(): ShortcutError | null {
		return this.persist({});
	}
}

export const keyboardStore = new KeyboardStore();
