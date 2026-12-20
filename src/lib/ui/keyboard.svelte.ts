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
 * Physical keys for the punctuation bindings. Some layouts produce these
 * characters with Shift (AZERTY needs Shift for '/'), so the character alone
 * cannot identify the chord.
 */
const PUNCTUATION_CODES: Record<string, string> = {
	'/': 'Slash',
	',': 'Comma',
	'.': 'Period',
	';': 'Semicolon'
};

/**
 * `exact` also requires the Shift state of the binding. Without it, a
 * punctuation chord without Shift accepts Shift, because another layout can
 * need Shift for the character (AZERTY needs Shift for '/').
 */
function matchesBinding(binding: ShortcutBinding, event: KeyboardEvent, exact: boolean): boolean {
	const code = PUNCTUATION_CODES[binding.key];
	if (code) {
		// The physical key is the identity.
		if (event.code !== code && event.key.toLowerCase() !== binding.key) return false;
		// A chord with Shift needs Shift: Ctrl+. must not run Ctrl+Shift+. .
		if (binding.shift) return event.shiftKey;
		return !exact || !event.shiftKey;
	}
	return binding.shift === event.shiftKey && binding.key === event.key.toLowerCase();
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
		const find = (exact: boolean) =>
			coreCommands.find((command) => {
				const binding = this.binding(command.id);
				return binding !== null && matchesBinding(binding, event, exact);
			});
		return find(true) ?? find(false);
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
