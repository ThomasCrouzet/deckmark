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

export interface ShareImportResult {
	createdFrom?: ReadonlyArray<{ file: File; id: string }>;
}

export interface ShareStore {
	importFiles: (files: File[]) => Promise<ShareImportResult | void>;
	createText: (shared: SharedText) => string | void;
	flushPendingAwait: () => Promise<void>;
	/** True when the document id is in the library loaded from storage. */
	hasDocument: (id: string) => boolean;
	/** True when the app runs as the installed application. */
	isStandalone: () => boolean;
	/** Asks the user before DeckMark imports a share from another site. */
	confirm: (fileCount: number) => Promise<boolean>;
}

interface ShareMeta {
	trusted?: boolean;
	documents?: Record<string, string>;
}

interface ShareFile {
	index: number;
	file: File;
}

function sharedFile(blob: Blob, response: Response): File {
	const type = response.headers.get('content-type') ?? '';
	const name = decodeURIComponent(response.headers.get('x-file-name') ?? '') || 'document';
	// The importer reads the type from the name. A sender can omit the extension.
	const markdown = /^text\/(?:x-)?markdown\b/.test(type);
	return new File([blob], markdown && !isMarkdownExtension(name) ? `${name}.md` : name, { type });
}

async function writeMeta(cache: Cache, baseUrl: string, meta: ShareMeta): Promise<void> {
	const url = new URL('../meta/0', baseUrl).href;
	await cache.put(url, Response.json(meta));
}

/**
 * Runs one share import under a Web Lock shared by all tabs. The entry is
 * checked again inside the lock, so a second tab does not import it again.
 */
async function withShareLock<T>(name: string, run: () => Promise<T>): Promise<T> {
	const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
	if (locks && typeof locks.request === 'function') return locks.request(name, () => run());
	return run();
}

/**
 * Reads the share, imports it, and removes it after the documents are durable.
 * A failure keeps the share, so a reload can try again. A share that a page
 * already imported does nothing.
 */
export async function importShare(id: string, store: ShareStore): Promise<void> {
	const name = SHARE_CACHE_PREFIX + id;
	await withShareLock(name, () => importShareInLock(name, store));
}

async function importShareInLock(name: string, store: ShareStore): Promise<void> {
	if (typeof caches === 'undefined' || !(await caches.has(name))) return;
	const cache = await caches.open(name);
	const requests = await cache.keys();
	const files: ShareFile[] = [];
	let shared: SharedText | null = null;
	let meta: ShareMeta = {};
	for (const request of requests) {
		const response = await cache.match(request);
		if (!response) continue;
		const pathname = new URL(request.url).pathname;
		if (pathname.includes('/share-target/meta/')) meta = (await response.json()) as ShareMeta;
		else if (pathname.includes('/share-target/text/'))
			shared = (await response.json()) as SharedText;
		else if (pathname.includes('/share-target/file/')) {
			const index = Number.parseInt(pathname.slice(pathname.lastIndexOf('/') + 1), 10);
			files.push({
				index: Number.isFinite(index) ? index : files.length,
				file: sharedFile(await response.blob(), response)
			});
		}
	}
	files.sort((left, right) => left.index - right.index);
	if (meta.trusted !== true && !store.isStandalone()) {
		const accepted = await store.confirm(files.length);
		if (!accepted) {
			await caches.delete(name);
			return;
		}
	}
	const documents = meta.documents ?? {};
	const pending = files.filter((entry) => {
		const documentId = documents[String(entry.index)];
		return !(documentId && store.hasDocument(documentId));
	});
	// Senders often repeat the file name as the title. A title alone makes a note
	// only when the share holds no file.
	const wantsText = Boolean(shared && (files.length === 0 || shared.text || shared.url));
	const textId = documents.text;
	const pendingText = Boolean(shared && wantsText && !(textId && store.hasDocument(textId)));
	if (pending.length === 0 && !pendingText) {
		await caches.delete(name);
		return;
	}
	const firstUrl = requests[0]!.url;
	if (shared && pendingText) {
		const documentId = store.createText(shared);
		if (typeof documentId === 'string' && documentId) {
			documents.text = documentId;
			await writeMeta(cache, firstUrl, { ...meta, documents });
		}
	}
	if (pending.length > 0) {
		const result = await store.importFiles(pending.map((entry) => entry.file));
		const createdFrom = result?.createdFrom ?? [];
		for (const created of createdFrom) {
			const entry = pending.find((candidate) => candidate.file === created.file);
			if (entry) documents[String(entry.index)] = created.id;
		}
		if (createdFrom.length > 0) await writeMeta(cache, firstUrl, { ...meta, documents });
	}
	await store.flushPendingAwait();
	await caches.delete(name);
}

/**
 * Imports every stored share at startup. This recovers a share when the tab
 * closed before the first import, or when a launch reloaded the page.
 */
export async function recoverShares(store: ShareStore): Promise<void> {
	if (typeof caches === 'undefined') return;
	const names = (await caches.keys()).filter((name) => name.startsWith(SHARE_CACHE_PREFIX));
	let firstError: unknown;
	for (const name of names) {
		const id = name.slice(SHARE_CACHE_PREFIX.length);
		if (!id) continue;
		try {
			await importShare(id, store);
		} catch (error) {
			if (!firstError) firstError = error;
		}
	}
	if (firstError) throw firstError;
}
