// Imports one share that the service worker kept (issue 950). The worker side
// is scripts/share-target-worker.js. Both use the same cache prefix, entry paths
// and file name header.

import { isMarkdownExtension } from './document-kind';

const SHARE_CACHE_PREFIX = 'mdsh-share-';

export interface SharedText {
	title?: string;
	text?: string;
	url?: string;
}

export interface ShareStore {
	importFiles: (files: File[]) => Promise<unknown>;
	createText: (shared: SharedText) => void;
	flushPendingAwait: () => Promise<void>;
	/** True when the app runs as the installed application. */
	isStandalone: () => boolean;
	/** Asks the user before DeckMark imports a share from another site. */
	confirm: (fileCount: number) => Promise<boolean>;
}

interface ShareMeta {
	trusted?: boolean;
}

function sharedFile(blob: Blob, response: Response): File {
	const type = response.headers.get('content-type') ?? '';
	const name = decodeURIComponent(response.headers.get('x-file-name') ?? '') || 'document';
	// The importer reads the type from the name. A sender can omit the extension.
	const markdown = /^text\/(?:x-)?markdown\b/.test(type);
	return new File([blob], markdown && !isMarkdownExtension(name) ? `${name}.md` : name, { type });
}

/**
 * Reads the share, imports it, and removes it after the documents are durable.
 * A failure keeps the share, so a reload can try again. A share that a page
 * already imported does nothing.
 */
export async function importShare(id: string, store: ShareStore): Promise<void> {
	const name = SHARE_CACHE_PREFIX + id;
	if (typeof caches === 'undefined' || !(await caches.has(name))) return;
	const cache = await caches.open(name);
	const files: File[] = [];
	let shared: SharedText | null = null;
	let meta: ShareMeta = {};
	for (const request of await cache.keys()) {
		const response = await cache.match(request);
		if (!response) continue;
		const pathname = new URL(request.url).pathname;
		if (pathname.includes('/share-target/meta/')) meta = (await response.json()) as ShareMeta;
		else if (pathname.includes('/share-target/text/'))
			shared = (await response.json()) as SharedText;
		else if (pathname.includes('/share-target/file/'))
			files.push(sharedFile(await response.blob(), response));
	}
	if (meta.trusted !== true && !store.isStandalone()) {
		const accepted = await store.confirm(files.length);
		if (!accepted) {
			await caches.delete(name);
			return;
		}
	}
	// Senders often repeat the file name as the title. A title alone makes a note
	// only when the share holds no file.
	if (shared && (files.length === 0 || shared.text || shared.url)) store.createText(shared);
	if (files.length > 0) await store.importFiles(files);
	await store.flushPendingAwait();
	await caches.delete(name);
}
