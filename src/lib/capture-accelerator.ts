// Accelerators of the global quick-capture shortcut. The accelerator names the
// physical key (`KeyboardEvent.code`), which is what the native registration
// uses. The label keeps the character of the keyboard layout, so an AZERTY user
// reads A for the key that a US keyboard names Q.

export interface RecordedAccelerator {
	accelerator: string;
	/** Character or name of the key, as the keyboard layout shows it. */
	key: string;
}

/** Codes that the native accelerator parser accepts. */
const KEY_CODES =
	/^(Key[A-Z]|Digit\d|Numpad(\d|Add|Decimal|Divide|Enter|Equal|Multiply|Subtract)|F([1-9]|1\d|2[0-4])|Arrow(Up|Down|Left|Right)|Space|Enter|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Backquote|Backslash|BracketLeft|BracketRight|Comma|Equal|Minus|Period|Quote|Semicolon|Slash)$/;

/** US characters and key caps for the codes that have one. */
const CODE_LABELS: Record<string, string> = {
	Backquote: '`',
	Backslash: '\\',
	BracketLeft: '[',
	BracketRight: ']',
	Comma: ',',
	Equal: '=',
	Minus: '-',
	Period: '.',
	Quote: "'",
	Semicolon: ';',
	Slash: '/',
	ArrowUp: '↑',
	ArrowDown: '↓',
	ArrowLeft: '←',
	ArrowRight: '→'
};

function codeLabel(code: string): string {
	return CODE_LABELS[code] ?? code.replace(/^(Key|Digit)(?=.$)/, '');
}

function layoutLabel(event: KeyboardEvent): string {
	const { code, key, keyCode, altKey } = event;
	if (code.startsWith('Key')) {
		if (/^[a-z]$/i.test(key)) return key.toUpperCase();
		// Option changes the character. The legacy key code keeps the layout.
		if (keyCode >= 65 && keyCode <= 90) return String.fromCharCode(keyCode);
		return codeLabel(code);
	}
	// The AZERTY digit row gives punctuation without Shift.
	if (code in CODE_LABELS && !altKey && /^[!-~]$/.test(key)) return key;
	return codeLabel(code);
}

/**
 * Accelerator of a key event. `invalid` has no Command, Control or Alt.
 * `unsupported` is a key that the native parser does not know.
 */
export function acceleratorFromEvent(
	event: KeyboardEvent,
	mac: boolean
): RecordedAccelerator | 'invalid' | 'unsupported' {
	const { code } = event;
	const functionKey = /^F\d+$/.test(code);
	if (!functionKey && !event.ctrlKey && !event.metaKey && !event.altKey) return 'invalid';
	if (!KEY_CODES.test(code)) return 'unsupported';
	const primary = mac ? event.metaKey : event.ctrlKey;
	const secondary = mac ? event.ctrlKey : event.metaKey;
	const parts = [
		primary && 'CommandOrControl',
		secondary && (mac ? 'Control' : 'Super'),
		event.altKey && 'Alt',
		event.shiftKey && 'Shift',
		code
	];
	return { accelerator: parts.filter(Boolean).join('+'), key: layoutLabel(event) };
}

/** Readable form of an accelerator in the platform notation. */
export function formatAccelerator(accelerator: string, key: string | null, mac: boolean): string {
	const tokens = accelerator.split('+').map((token) => token.trim());
	const code = tokens.pop() ?? '';
	const held = new Set(
		tokens.map((token) => {
			const name = token.toLowerCase();
			if (/^(commandorcontrol|commandorctrl|cmdorctrl|cmdorcontrol)$/.test(name))
				return mac ? 'meta' : 'control';
			if (/^(command|cmd|super)$/.test(name)) return 'meta';
			if (name === 'ctrl') return 'control';
			return name === 'option' ? 'alt' : name;
		})
	);
	// The order of the macOS menus.
	const names = [
		['control', '⌃', 'Ctrl'],
		['alt', '⌥', 'Alt'],
		['shift', '⇧', 'Shift'],
		['meta', '⌘', 'Super']
	] as const;
	const modifiers = names
		.filter(([id]) => held.has(id))
		.map(([, symbol, name]) => (mac ? symbol : `${name}+`));
	return `${modifiers.join('')}${key ?? codeLabel(code)}`;
}
