// Keyboard guards for dialogs and panels.
//
// An active input method owns Escape and Enter while the user composes text.
// Key code 229 also covers engines that report the end of a composition with
// `isComposing` false.

/** True when the key event belongs to an active IME composition. */
export function isComposingKey(event: KeyboardEvent): boolean {
	return event.isComposing || event.keyCode === 229;
}

/** True for an Escape keydown that is not part of an IME composition. */
export function isClosingEscape(event: KeyboardEvent): boolean {
	return event.key === 'Escape' && !isComposingKey(event);
}
