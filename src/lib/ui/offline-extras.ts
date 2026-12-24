import { asset } from '$app/paths';
import { startOutsideActivation } from './worker-activation';

const OFFLINE_EXTRAS_CACHE_PREFIX = 'mdsh-offline-extras-';

type ConnectionInfo = {
	saveData?: boolean;
	effectiveType?: string;
	type?: string;
};

/**
 * The optional diagram code is not part of the install precache when the
 * browser reports Save-Data or a cellular connection. It is cached on first
 * Mermaid use, or after first idle on faster connections.
 */
export function shouldWarmOfflineExtras(connection?: ConnectionInfo): boolean {
	if (!connection) return true;
	if (connection.saveData) return false;
	if (connection.type === 'cellular') return false;
	return !['slow-2g', '2g', '3g'].includes(connection.effectiveType ?? '');
}

/** Fetches the optional Mermaid chunks into their own cache. */
export async function warmOfflineExtras(): Promise<number> {
	if (typeof caches === 'undefined' || typeof fetch !== 'function') return 0;
	try {
		const response = await startOutsideActivation(() =>
			fetch(asset('/offline-extras.json' as Parameters<typeof asset>[0]), { cache: 'no-store' })
		);
		if (!response.ok) return 0;
		const manifest: unknown = await response.json();
		if (!manifest || typeof manifest !== 'object') return 0;
		const { cacheName, urls } = manifest as { cacheName?: unknown; urls?: unknown };
		if (
			typeof cacheName !== 'string' ||
			!cacheName.startsWith(OFFLINE_EXTRAS_CACHE_PREFIX) ||
			!Array.isArray(urls)
		)
			return 0;
		const cache = await caches.open(cacheName);
		const missing: string[] = [];
		for (const url of urls) {
			if (typeof url !== 'string') continue;
			if (!(await cache.match(url))) missing.push(url);
		}
		let stored = 0;
		for (let index = 0; index < missing.length; index += 6) {
			const batch = missing.slice(index, index + 6);
			await startOutsideActivation(() =>
				Promise.all(
					batch.map(async (url) => {
						try {
							// The query keeps the request out of the service worker route.
							// A browser does not activate the next worker while the active
							// one has an open request, so a slow file here blocked an
							// accepted update. The new response drops the query address.
							const result = await fetch(`${url}?warm`);
							if (!result.ok) return;
							await cache.put(url, new Response(result.body, result));
							stored += 1;
						} catch {
							// Keep the shell usable when one optional chunk fails.
						}
					})
				)
			);
		}
		return stored;
	} catch {
		return 0;
	}
}
