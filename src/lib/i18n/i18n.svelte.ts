// i18n store (singleton runes), modeled on `themeStore`: importable everywhere
// (`import { t } from '#lib/i18n'`). The default is `DEFAULT_LOCALE` (English)
// at module load, which guarantees the first client render matches the server /
// prerender render (no hydration mismatch). The actual locale (persisted /
// detected) is applied after its dictionary loads, like `themeStore.load()`.
//
// The boot chunk holds only `bootEn`, a small English subset for the first
// screen. Full English and French dictionaries are separate lazy chunks. A
// missing entry falls back to English, then to an empty string, never a raw key.

import { browser } from '$app/env';
import { bootEn } from './messages/boot-en';
import type { MessageKey } from './messages/en';
import {
	DEFAULT_LOCALE,
	LOCALE_STORAGE_KEY,
	detectLocale,
	interpolate,
	type Locale
} from './locale';

type Dictionary = Record<MessageKey, string>;

const DESKTOP = import.meta.env.VITE_EDITION === 'desktop';
// The first-screen text that names the browser (see `desktop-en.ts`).
const boot: typeof bootEn = DESKTOP
	? {
			...bootEn,
			'welcome.persistence':
				'Drafts are saved locally on this computer. Export a backup to protect against storage loss.'
		}
	: bootEn;

const DICTS: Partial<Record<Locale, Dictionary>> = {};
const loaders: Partial<Record<Locale, () => Promise<Dictionary>>> = {
	en: async () => {
		const { en } = await import('./messages/en');
		return DESKTOP ? { ...en, ...(await import('./messages/desktop-en')).desktopEn } : en;
	},
	fr: async () => {
		const { fr } = await import('./messages/fr');
		return DESKTOP ? { ...fr, ...(await import('./messages/desktop-fr')).desktopFr } : fr;
	}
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
	 * Counts locale requests. An older dictionary load must not commit over a
	 * newer switch request.
	 */
	private generation = 0;

	/**
	 * Starts loading the persisted / detected locale and the English fallback
	 * (browser only). The layout does not await it: the boot dictionary renders
	 * the first screen, and the UI switches when the active chunk arrives.
	 */
	async load(): Promise<void> {
		if (!browser) return;
		const generation = ++this.generation;
		let saved: string | null = null;
		try {
			saved = localStorage.getItem(LOCALE_STORAGE_KEY);
		} catch {
			// Storage access denied (private mode): fall back to detection.
		}
		const locale = detectLocale(navigator.language, saved);
		const request = loadLocale(locale);
		const fallback = locale === 'en' ? request : loadLocale('en');
		void fallback.catch(() => {
			// The active locale can still work when the fallback fails.
		});
		try {
			await request;
		} catch {
			// Keep the current locale when the active dictionary fails.
			if (generation === this.generation) this.commit(this.locale);
			return;
		}
		if (generation === this.generation) this.commit(locale);
	}

	/** Changes the current locale and persists the explicit choice. */
	set(locale: Locale): void {
		const generation = ++this.generation;
		if (DICTS[locale]) {
			this.commit(locale);
			this.persist(locale);
			return;
		}
		void loadLocale(locale)
			.then(() => {
				if (generation !== this.generation) return;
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
	 * the boot subset, then English, then an empty string; a raw key never
	 * reaches the UI.
	 */
	t = (key: MessageKey, params?: Record<string, string | number>): string => {
		void this.revision;
		const value = DICTS[this.locale]?.[key] ?? boot[key] ?? DICTS.en?.[key] ?? '';
		return interpolate(value, params, this.locale);
	};
}

export const i18n = new I18nStore();

/**
 * Installs a dictionary for a locale. The lazy loader uses it for both
 * dictionaries; the test setup uses it to keep synchronous French assertions
 * without a fetch.
 */
export function registerDictionary(locale: Locale, dict: Dictionary): void {
	DICTS[locale] = dict;
	i18n.revision += 1;
}

/** Reactive translation helper, bound to the singleton. */
export const t = i18n.t;
