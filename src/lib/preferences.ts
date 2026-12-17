import { browser } from '$app/env';

/** Preferences must not prevent access to durable documents. */
export function readPreference(key: string): string | null {
	if (!browser) return null;
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

export function writePreference(key: string, value: string | null): boolean {
	if (!browser) return false;
	try {
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, value);
		return true;
	} catch {
		return false;
	}
}

/**
 * Watches one preference key across open tabs. A same-tab write does not emit
 * a storage event, so the caller keeps its own in-memory update. `null` is a
 * removed key or a cleared storage area; callers apply their default.
 */
export function subscribePreference(
	key: string,
	listener: (value: string | null) => void
): () => void {
	if (!browser || typeof window === 'undefined') return () => {};
	const onStorage = (event: StorageEvent) => {
		if (event.key === key) listener(event.newValue);
		else if (event.key === null) listener(readPreference(key));
	};
	window.addEventListener('storage', onStorage);
	return () => window.removeEventListener('storage', onStorage);
}
