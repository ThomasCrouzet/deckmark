// i18n store (singleton runes), modeled on `themeStore`: importable everywhere
// (`import { t } from '#lib/i18n'`). The default is `DEFAULT_LOCALE` (English)
// at module load, which guarantees the first client render matches the server /
// prerender render (no hydration mismatch). The actual locale (persisted /
// detected) is applied on mount via `load()`, like `themeStore.load()`.
//
// Each locale lives in a separate app chunk that the service worker precaches,
// so the boot graph does not carry either dictionary and a locale still works
// offline with no third-party request. `load()` fetches only the active locale
// before the layout mounts; `t()` stays synchronous and falls back to the key
// until that chunk arrives.

import { browser } from '$app/env';
import type { MessageKey } from './messages/en';
import {
	DEFAULT_LOCALE,
	LOCALE_STORAGE_KEY,
	detectLocale,
	interpolate,
	type Locale
} from './locale';

type Dictionary = Record<MessageKey, string>;

const DICTS: Partial<Record<Locale, Dictionary>> = {};
const loaders: Record<Locale, () => Promise<Dictionary>> = {
	en: () => import('./messages/en').then(({ en }) => en),
	fr: () => import('./messages/fr').then(({ fr }) => fr)
};
const pending: Partial<Record<Locale, Promise<void>>> = {};

function loadLocale(locale: Locale): Promise<void> {
	if (DICTS[locale]) return Promise.resolve();
	pending[locale] ??= loaders[locale]()
		.then((dict) => {
			registerDictionary(locale, dict);
		})
		.finally(() => {
			delete pending[locale];
		});
	return pending[locale];
}

class I18nStore {
	locale = $state<Locale>(DEFAULT_LOCALE);
	/**
	 * Bumps when a lazily loaded dictionary arrives, so a component that called
	 * `t()` re-renders with the new values.
	 */
	revision = $state(0);

	/**
	 * Loads only the persisted / detected locale (browser only). The layout
	 * awaits it before mounting the page, so the first paint is in the active
	 * language without putting either dictionary in the boot chunk.
	 */
	load(): Promise<void> {
		if (!browser) return Promise.resolve();
		let saved: string | null = null;
		try {
			saved = localStorage.getItem(LOCALE_STORAGE_KEY);
		} catch {
			// Storage access denied (private mode): fall back to detection.
		}
		const locale = detectLocale(navigator.language, saved);
		this.locale = locale;
		document.documentElement.lang = locale;
		return loadLocale(locale);
	}

	/** Changes the current locale and persists the explicit choice. */
	set(locale: Locale): void {
		this.apply(locale);
		if (browser) {
			try {
				localStorage.setItem(LOCALE_STORAGE_KEY, locale);
			} catch {
				// Best-effort persistence: ignore a storage failure.
			}
			window.dispatchEvent(new CustomEvent('mdsh:locale-change', { detail: { locale } }));
		}
	}

	/**
	 * Applies a locale and starts its dictionary load. The document language
	 * follows the requested locale at once; translations follow when the chunk
	 * arrives. A failed load keeps English rather than blocking the page.
	 */
	private apply(locale: Locale): void {
		this.locale = locale;
		if (browser) document.documentElement.lang = locale;
		if (DICTS[locale]) return;
		void loadLocale(locale).catch(() => {
			// Leave the raw keys visible until a later successful load.
		});
	}

	/**
	 * Translates a key in the current locale. Reads the `locale` and `revision`
	 * `$state` on every call: used in a template, it becomes reactive to
	 * language changes and to the arrival of a lazy dictionary. Falls back to
	 * English then to the raw key if an entry is missing.
	 */
	t = (key: MessageKey, params?: Record<string, string | number>): string => {
		void this.revision;
		const dict = DICTS[this.locale];
		return interpolate(dict?.[key] ?? key, params);
	};
}

export const i18n = new I18nStore();

/**
 * Installs a dictionary for a locale. The lazy loader uses it for French; the
 * test setup uses it to keep synchronous French assertions without a fetch.
 */
export function registerDictionary(locale: Locale, dict: Dictionary): void {
	DICTS[locale] = dict;
	i18n.revision += 1;
}

/** Reactive translation helper, bound to the singleton. */
export const t = i18n.t;
