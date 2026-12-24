// Receives the files and the text that another application shares with the
// installed app (issue 950). scripts/generate-service-worker.mjs adds this file
// to the end of the generated service worker.
//
// The worker keeps each share in its own cache and opens the app. The app then
// imports it through src/lib/share-inbox.ts with the usual import limits. The
// POST never reaches the network, so a share works offline.

const SHARE_CACHE_PREFIX = 'mdsh-share-';
const SHARE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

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
	// The operating system sends no web referrer. A form on another site does.
	if (/^https?:/.test(request.referrer) && new URL(request.referrer).origin !== scope.origin)
		return open('./');
	const id = `${Date.now()}-${crypto.randomUUID()}`;
	const name = SHARE_CACHE_PREFIX + id;
	try {
		await removeOldShares();
		const form = await request.formData();
		const entries = form
			.getAll('files')
			.filter((value) => typeof value !== 'string' && (value.name || value.size))
			.map((file) => [
				'file',
				new Response(file, {
					headers: {
						'content-type': file.type || 'application/octet-stream',
						'x-file-name': encodeURIComponent(file.name)
					}
				})
			]);
		const text = {};
		for (const key of ['title', 'text', 'url']) {
			const value = form.get(key);
			if (typeof value === 'string' && value) text[key] = value;
		}
		if (Object.keys(text).length > 0) entries.push(['text', Response.json(text)]);
		if (entries.length === 0) return open('./');
		const cache = await caches.open(name);
		for (const [index, [kind, response]] of entries.entries())
			await cache.put(new URL(`share-target/${kind}/${index}`, scope).href, response);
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
