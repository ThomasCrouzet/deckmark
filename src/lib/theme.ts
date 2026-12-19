// §2.1 - Pure theme logic (no rune, testable in isolation).
//
// Three user preferences: `system` (follows the OS), `light`, `dark`.
// The preference is persisted as-is; the EFFECTIVE theme applied to the DOM
// (`data-theme`) is resolved on the store side via `resolveTheme` - which lets
// the CSS carry only a single set of overrides (`[data-theme='light']`), dark
// remaining the `@theme` default.

export type ThemePref = 'system' | 'light' | 'dark';
export type EffectiveTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'mdsh:theme';

/** System bar color (PWA / mobile) per effective theme. */
export const THEME_COLORS: Record<EffectiveTheme, string> = {
	light: '#f4f0e8',
	dark: '#0b0c0d'
};

/** Type guard: validates a value read from localStorage. */
export function isThemePref(v: unknown): v is ThemePref {
	return v === 'system' || v === 'light' || v === 'dark';
}

/** Resolves the preference into an effective theme, per the current system state. */
export function resolveTheme(pref: ThemePref, systemPrefersLight: boolean): EffectiveTheme {
	if (pref === 'light') return 'light';
	if (pref === 'dark') return 'dark';
	return systemPrefersLight ? 'light' : 'dark';
}

/** Cycle system → light → dark → system (for a single toggle). */
export function nextThemePref(pref: ThemePref): ThemePref {
	return pref === 'system' ? 'light' : pref === 'light' ? 'dark' : 'system';
}

/**
 * Mermaid palette name for the markdown renderer.
 * `default` is Mermaid's light theme; `dark` is its dark theme.
 * Driven from the app's effective `data-theme` on `<html>` (not the stored
 * preference, which may still be `system`).
 */
export type MermaidThemeName = 'default' | 'dark';

/**
 * Maps the live UI theme (`data-theme` attribute) to a Mermaid theme.
 * Light UI → light diagrams; anything else (dark or unset) → dark diagrams.
 */
export function mermaidThemeFromDataTheme(dataTheme: string | null | undefined): MermaidThemeName {
	return dataTheme === 'light' ? 'default' : 'dark';
}

/** Mermaid diagram tokens of one app theme (Paper or Graphite in `op/common.jsx`). */
type DiagramTokens = {
	page: string;
	chrome: string;
	raised: string;
	line: string;
	edge: string;
	ink: string;
	muted: string;
	accent: string;
	accentTint: string;
};

const DIAGRAM_TOKENS: Record<MermaidThemeName, DiagramTokens> = {
	// Paper
	default: {
		page: '#FFFCF6',
		chrome: '#F4F0E8',
		raised: '#FFFCF6',
		line: '#D2C9BA',
		edge: '#786D5F',
		ink: '#241F1B',
		muted: '#514B42',
		accent: '#8A5F22',
		accentTint: '#EFE3CB'
	},
	// Graphite
	dark: {
		page: '#131619',
		chrome: '#0B0C0D',
		raised: '#1A1D20',
		line: '#363A3D',
		edge: '#8A8275',
		ink: '#EEE8DD',
		muted: '#CBC2B5',
		accent: '#C79A55',
		accentTint: '#2E2617'
	}
};

/**
 * Mermaid `initialize` theme options for a diagram theme name. The two app
 * themes use the Mermaid `base` theme with the app tokens: Raised node fill,
 * Edge stroke and lines, Ink text, AccentTint fill with an Accent stroke for
 * the secondary (highlighted) class. Other Mermaid theme names pass through.
 */
export function mermaidThemeOptions<T extends string>(
	theme: T
): {
	theme: T | 'base';
	themeVariables?: Record<string, string | boolean>;
} {
	if (theme !== 'default' && theme !== 'dark') return { theme };
	const c = DIAGRAM_TOKENS[theme as MermaidThemeName];
	return {
		theme: 'base',
		themeVariables: {
			darkMode: theme === 'dark',
			background: c.page,
			primaryColor: c.raised,
			primaryBorderColor: c.edge,
			primaryTextColor: c.ink,
			secondaryColor: c.accentTint,
			secondaryBorderColor: c.accent,
			secondaryTextColor: c.ink,
			tertiaryColor: c.chrome,
			tertiaryBorderColor: c.line,
			tertiaryTextColor: c.ink,
			mainBkg: c.raised,
			nodeBorder: c.edge,
			nodeTextColor: c.ink,
			textColor: c.ink,
			titleColor: c.ink,
			lineColor: c.edge,
			defaultLinkColor: c.edge,
			arrowheadColor: c.edge,
			edgeLabelBackground: c.page,
			clusterBkg: c.chrome,
			clusterBorder: c.line,
			noteBkgColor: c.accentTint,
			noteBorderColor: c.accent,
			noteTextColor: c.ink,
			labelTextColor: c.ink,
			signalColor: c.edge,
			signalTextColor: c.ink,
			actorBkg: c.raised,
			actorBorder: c.edge,
			actorTextColor: c.ink,
			actorLineColor: c.edge,
			activationBkgColor: c.accentTint,
			activationBorderColor: c.accent,
			sequenceNumberColor: c.page,
			labelBoxBkgColor: c.raised,
			labelBoxBorderColor: c.edge,
			loopTextColor: c.muted
		}
	};
}
