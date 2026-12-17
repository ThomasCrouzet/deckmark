import { browser } from '$app/env';
import { i18n } from '#lib/i18n/index.js';

export const ssr = false;
export const prerender = true;
export const trailingSlash = 'always';

/** Starts loading the active locale without blocking the first render. */
export function load(): void {
	if (browser) void i18n.load();
}
