// Receives the files and the text that another application shares with the
// installed app (issue 950). scripts/generate-service-worker.mjs adds this file
// to the end of the generated service worker.
//
// The worker keeps each share in its own cache and opens the app. The app then
// imports it through src/lib/share-inbox.ts with the usual import limits. The
// POST never reaches the network, so a share works offline.

const SHARE_CACHE_PREFIX = 'mdsh-share-';
const SHARE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
// The worker cannot import src/lib/config.ts. The unit test compares these
// values with IMPORT_LIMITS.
const SHARE_MAX_FILES = 300;
const SHARE_MAX_BYTES = 64 * 1024 * 1024;

/** Returns the http(s) origin named by a header value, or null. */
function httpOrigin(value) {
	if (!value) return null;
	try {
		const url = new URL(value);
		return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
	} catch {
		return null;
	}
}

/** Removes a share that no app page read, for example after a crash. */
async function removeOldShares() {
	for (const name of await caches.keys()) {
		if (!name.startsWith(SHARE_CACHE_PREFIX)) continue;
		const time = Number.parseInt(name.slice(SHARE_CACHE_PREFIX.length), 10);
		if (!(Date.now() - time < SHARE_MAX_AGE_MS)) await caches.delete(name);
	}
}

async function receiveShare(request, scope) {
	const open = (path) => Response.redirect(new URL(path, scope).href, 303);
	// The operating system sends no web referrer and can send `origin: null`.
	// Reject only a request that names another http(s) origin, and store
	// whether the request came from the app origin.
	const origin = httpOrigin(request.headers.get('origin'));
	const referrer = httpOrigin(request.referrer);
	if ((origin && origin !== scope.origin) || (referrer && referrer !== scope.origin))
		return open('./');
	const trusted = origin === scope.origin || referrer === scope.origin;
	const id = `${Date.now()}-${crypto.randomUUID()}`;
	const name = SHARE_CACHE_PREFIX + id;
	try {
		await removeOldShares();
		const form = await request.formData();
		const files = form
			.getAll('files')
			.filter((value) => typeof value !== 'string' && (value.name || value.size));
		if (files.length > SHARE_MAX_FILES) return open('./?share=error');
		let bytes = 0;
		for (const file of files) bytes += file.size;
		if (bytes > SHARE_MAX_BYTES) return open('./?share=error');
		const text = {};
		for (const key of ['title', 'text', 'url']) {
			const value = form.get(key);
			if (typeof value === 'string' && value) text[key] = value;
		}
		const hasText = Object.keys(text).length > 0;
		if (files.length === 0 && !hasText) return open('./');
		const cache = await caches.open(name);
		for (const [index, file] of files.entries()) {
			const response = new Response(file, {
				headers: {
					'content-type': file.type || 'application/octet-stream',
					'x-file-name': encodeURIComponent(file.name)
				}
			});
			await cache.put(new URL(`share-target/file/${index}`, scope).href, response);
		}
		if (hasText) await cache.put(new URL('share-target/text/0', scope).href, Response.json(text));
		await cache.put(new URL('share-target/meta/0', scope).href, Response.json({ trusted }));
		return open(`./?share=${id}`);
	} catch {
		await caches.delete(name).catch(() => false);
		return open('./?share=error');
	}
}

self.addEventListener('fetch', (event) => {
	if (event.request.method !== 'POST') return;
	const scope = new URL(self.registration.scope);
	const url = new URL(event.request.url);
	if (url.origin !== scope.origin || url.pathname !== `${scope.pathname}share-target`) return;
	event.respondWith(receiveShare(event.request, scope));
});
