import { browser } from '$app/env';
import { i18n } from '#lib/i18n/index.js';

export const ssr = false;
export const prerender = true;
export const trailingSlash = 'always';

/** Loads the active locale chunk before the page mounts. */
export async function load() {
	if (browser) await i18n.load();
}
