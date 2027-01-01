// Issue #1058. The global shortcut is a native path: a browser run cannot read
// the accelerator that the operating system receives.
import { describe, expect, it } from 'vitest';
import { acceleratorFromEvent, formatAccelerator } from './capture-accelerator';

const event = (init: KeyboardEventInit & { keyCode?: number }) => {
	const value = new KeyboardEvent('keydown', init);
	Object.defineProperty(value, 'keyCode', { value: init.keyCode ?? 0 });
	return value;
};

describe('acceleratorFromEvent', () => {
	it('names the physical key and keeps the AZERTY character for the label', () => {
		// AZERTY: A is on the US Q key.
		expect(
			acceleratorFromEvent(event({ code: 'KeyQ', key: 'a', metaKey: true, shiftKey: true }), true)
		).toEqual({ accelerator: 'CommandOrControl+Shift+KeyQ', key: 'A' });
		// Option changes the character. The layout still gives the key code.
		expect(
			acceleratorFromEvent(
				event({ code: 'KeyQ', key: 'æ', keyCode: 65, metaKey: true, altKey: true }),
				true
			)
		).toEqual({ accelerator: 'CommandOrControl+Alt+KeyQ', key: 'A' });
		// AZERTY: the / chord is the physical Period key.
		expect(
			acceleratorFromEvent(event({ code: 'Period', key: '/', metaKey: true, shiftKey: true }), true)
		).toEqual({ accelerator: 'CommandOrControl+Shift+Period', key: '/' });
		// AZERTY: the digit row gives & without Shift.
		expect(acceleratorFromEvent(event({ code: 'Digit1', key: '&', metaKey: true }), true)).toEqual({
			accelerator: 'CommandOrControl+Digit1',
			key: '1'
		});
	});

	it('uses the platform primary modifier', () => {
		const both = { code: 'Space', key: ' ', ctrlKey: true, metaKey: true };
		expect(acceleratorFromEvent(event(both), true)).toMatchObject({
			accelerator: 'CommandOrControl+Control+Space'
		});
		expect(acceleratorFromEvent(event(both), false)).toMatchObject({
			accelerator: 'CommandOrControl+Super+Space'
		});
	});

	it('needs a modifier, except for a function key', () => {
		expect(acceleratorFromEvent(event({ code: 'KeyK', key: 'k' }), true)).toBe('invalid');
		expect(acceleratorFromEvent(event({ code: 'KeyK', key: 'K', shiftKey: true }), true)).toBe(
			'invalid'
		);
		expect(acceleratorFromEvent(event({ code: 'F8', key: 'F8' }), true)).toEqual({
			accelerator: 'F8',
			key: 'F8'
		});
	});

	it('refuses a key that the native parser does not know', () => {
		expect(
			acceleratorFromEvent(event({ code: 'IntlBackslash', key: '<', metaKey: true }), true)
		).toBe('unsupported');
	});
});

describe('formatAccelerator', () => {
	it('shows the platform symbols and the recorded character', () => {
		expect(formatAccelerator('CommandOrControl+Shift+KeyQ', 'A', true)).toBe('⇧⌘A');
		expect(formatAccelerator('CommandOrControl+Shift+KeyQ', 'A', false)).toBe('Ctrl+Shift+A');
		expect(formatAccelerator('CommandOrControl+Control+Alt+Digit1', null, true)).toBe('⌃⌥⌘1');
		// An older typed preference stays readable.
		expect(formatAccelerator('Cmd+Alt+K', null, true)).toBe('⌥⌘K');
	});
});
