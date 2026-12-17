// i18n store (singleton runes), modeled on `themeStore`: importable everywhere
// (`import { t } from '#lib/i18n'`). The default is `DEFAULT_LOCALE` (English)
// at module load, which guarantees the first client render matches the server /
// prerender render (no hydration mismatch). The actual locale (persisted /
// detected) is applied on mount via `load()`, like `themeStore.load()`.
//
// English is the static fallback dictionary, so the UI never shows a raw key.
// French lives in a separate precached chunk: a locale switch commits only after
// its dictionary arrives, and a failed chunk load keeps the active locale.

import { browser } from '$app/env';
import { en, type MessageKey } from './messages/en';
import {
	DEFAULT_LOCALE,
	LOCALE_STORAGE_KEY,
	detectLocale,
	interpolate,
	type Locale
} from './locale';

type Dictionary = Record<MessageKey, string>;

const DICTS: Partial<Record<Locale, Dictionary>> = { en };
const loaders: Partial<Record<Locale, () => Promise<Dictionary>>> = {
	fr: () => import('./messages/fr').then(({ fr }) => fr)
};
const pending: Partial<Record<Locale, Promise<void>>> = {};

function loadLocale(locale: Locale): Promise<void> {
	if (DICTS[locale]) return Promise.resolve();
	const loader = loaders[locale];
	if (!loader) return Promise.reject(new Error(`No dictionary loader for ${locale}.`));
	pending[locale] ??= loader()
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
	async load(): Promise<void> {
		if (!browser) return;
		let saved: string | null = null;
		try {
			saved = localStorage.getItem(LOCALE_STORAGE_KEY);
		} catch {
			// Storage access denied (private mode): fall back to detection.
		}
		const locale = detectLocale(navigator.language, saved);
		try {
			await loadLocale(locale);
		} catch {
			this.commit(this.locale);
			return;
		}
		this.commit(locale);
	}

	/** Changes the current locale and persists the explicit choice. */
	set(locale: Locale): void {
		if (DICTS[locale]) {
			this.commit(locale);
			this.persist(locale);
			return;
		}
		void loadLocale(locale)
			.then(() => {
				this.commit(locale);
				this.persist(locale);
			})
			.catch(() => {
				// A failed chunk keeps the current locale and dictionary active.
			});
	}

	/** Commits a locale only after its dictionary is available. */
	private commit(locale: Locale): void {
		this.locale = locale;
		if (browser) document.documentElement.lang = locale;
	}

	private persist(locale: Locale): void {
		if (!browser) return;
		try {
			localStorage.setItem(LOCALE_STORAGE_KEY, locale);
		} catch {
			// Best-effort persistence: ignore a storage failure.
		}
		window.dispatchEvent(new CustomEvent('mdsh:locale-change', { detail: { locale } }));
	}

	/**
	 * Translates a key in the current locale. Reads the `locale` and `revision`
	 * `$state` on every call: used in a template, it becomes reactive to
	 * language changes and to the arrival of a lazy dictionary. Falls back to
	 * English then to the raw key if an entry is missing.
	 */
	t = (key: MessageKey, params?: Record<string, string | number>): string => {
		void this.revision;
		const dict = DICTS[this.locale] ?? en;
		return interpolate(dict[key] ?? en[key], params);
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
