// DeckMark 4 layout classes (decision D19). One source for the width classes
// of the design and the coarse pointer query.
//
//   phone    width < 600
//   tablet   600 <= width < 1200
//   desktop  width >= 1200
//
// Tablet frames are 1194x834 and 834x1194. An iPad Split View frame of 590 px
// is in the phone class. The coarse pointer query is separate from the width
// class: a tablet and a phone are both coarse.
//
// CSS cannot read these constants. Use the same values in media queries and
// cite this module in a comment:
//   phone    @media (max-width: 599.98px)
//   tablet   @media (min-width: 600px) and (max-width: 1199.98px)
//   desktop  @media (min-width: 1200px)
//   coarse   @media (pointer: coarse)
// `src/app.css` also sets `html[data-touch-capable='true']` for
// `(any-pointer: coarse)`, so a hybrid device keeps the touch targets.

export const PHONE_MAX = 600;
export const DESKTOP_MIN = 1200;

export type LayoutClass = 'phone' | 'tablet' | 'desktop';

export const PHONE_QUERY = `(max-width: ${PHONE_MAX - 0.02}px)`;
export const TABLET_QUERY = `(min-width: ${PHONE_MAX}px) and (max-width: ${DESKTOP_MIN - 0.02}px)`;
export const DESKTOP_QUERY = `(min-width: ${DESKTOP_MIN}px)`;
/** Primary pointer is coarse (finger). */
export const COARSE_QUERY = '(pointer: coarse)';
/** Any pointer is coarse. The touch target rules use this query. */
export const ANY_COARSE_QUERY = '(any-pointer: coarse)';

/** Layout class of a viewport width in CSS pixels. */
export function layoutClass(width: number): LayoutClass {
	if (width < PHONE_MAX) return 'phone';
	if (width < DESKTOP_MIN) return 'tablet';
	return 'desktop';
}

/** True when the media query matches. False on the server or without matchMedia. */
export function matches(query: string): boolean {
	return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
		? window.matchMedia(query).matches
		: false;
}

/** Layout class of the current window, or 'desktop' on the server. */
export function currentLayoutClass(): LayoutClass {
	return typeof window === 'undefined' ? 'desktop' : layoutClass(window.innerWidth);
}

/** True for a phone width with a coarse primary pointer: menus open as a bottom sheet. */
export function usesBottomSheet(): boolean {
	return matches(PHONE_QUERY) && matches(COARSE_QUERY);
}
