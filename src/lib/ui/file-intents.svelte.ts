// §P3.3 - Module managing file intents at startup and the document title.
//
// Groups together:
//   - handleLaunchQueue: PWA File Handling API integration (launch_handler)
//   - handleShareTarget: PWA Share Target API integration (incoming share)
//   - title $effect: `document.title` derived from the active file
//   - flush $effect: saves drafts when hidden and before closing
//
// Exposes a `createFileIntents()` factory to call top-level in the parent
// component's `<script>` (Svelte 5 constraint: $effect within the init scope).
// The handleLaunchQueue and handleShareTarget functions are exposed to be
// called in onMount (browser only).

import { browser } from '$app/env';
import { registerFileLaunch, type FileLaunchQueue } from '#lib/launch-files.js';
import { t } from '#lib/i18n/index.js';
import { promptStore } from '#lib/prompt.svelte.js';
import { reportError } from '#lib/report.js';
import type { SharedText, ShareStore } from '#lib/share-inbox.js';

interface FilesStoreRef {
	active: { id: string } | null;
	displayTitle: (id: string) => string;
	/** True while an armed timer, an in-flight put or a failed put exists. */
	hasPendingSave: boolean;
	library: ReadonlyArray<{ id: string }>;
	createNew: (
		name?: string,
		content?: string,
		options?: { focusEditor?: boolean }
	) => { id: string };
	flushPending: () => void;
	flushPendingAwait: () => Promise<void>;
	importFiles: (
		files: File[]
	) => Promise<{ createdFrom?: ReadonlyArray<{ file: File; id: string }> }>;
}

export interface FileIntentsOptions {
	getFilesStore: () => FilesStoreRef;
	getHydrated: () => boolean;
	// §2.11 - Non-file PWA shortcuts (`?action=search` / `?action=palette`).
	// The parent opens the matching modal (the modals live in +page).
	onUiAction?: (action: 'search' | 'palette') => void;
}

export function createFileIntents(opts: FileIntentsOptions) {
	// Keeps the descriptive title on the home state after hydration. The SPA
	// fallback document ships the English sentence in `src/app.html`; a bare
	// brand name would replace it as soon as the root layout mounts. The
	// catalog entry follows the locale.
	// §A2.3 - The document title derives from the active file. `$derived.by` is
	// re-evaluated on every keystroke (active.content tracked by the store) but
	// only writes document.title if the final value changes (99 % of keystrokes
	// → DOM untouched). `$derived` here because we are in a .svelte.ts factory,
	// hence within the init scope of the parent component that calls it top-level.
	const titleString = $derived.by(() => {
		if (!browser) return t('brand.name');
		const store = opts.getFilesStore();
		const active = store.active;
		if (!active) return t('app.homeTitle');
		return `${store.displayTitle(active.id)} - ${t('brand.name')}`;
	});

	$effect(() => {
		if (!browser) return;
		if (document.title !== titleString) document.title = titleString;
	});

	// §A2.8 - Flush pending saves when the page becomes hidden and before exit.
	// This reduces the debounce loss window but cannot guarantee survival after
	// an abrupt browser or operating-system kill.
	$effect(() => {
		if (!browser) return;
		const store = opts.getFilesStore();
		const flush = () => store.flushPending();
		const flushWhenHidden = () => {
			if (document.visibilityState === 'hidden') flush();
		};
		// The unload flush is synchronous and cannot prove a durable write. A
		// failed or still-pending save asks the browser for confirmation. A
		// durable state returns without a prompt, so the normal close is quiet.
		const flushBeforeExit = (event: BeforeUnloadEvent) => {
			flush();
			if (!store.hasPendingSave) return;
			event.preventDefault();
			event.returnValue = '';
		};
		document.addEventListener('visibilitychange', flushWhenHidden);
		window.addEventListener('pagehide', flush);
		window.addEventListener('beforeunload', flushBeforeExit);
		return () => {
			document.removeEventListener('visibilitychange', flushWhenHidden);
			window.removeEventListener('pagehide', flush);
			window.removeEventListener('beforeunload', flushBeforeExit);
		};
	});

	function createSharedNote({ title, text, url }: SharedText): string {
		const name = title ? `${title}.md` : t('fileIntents.sharedFilename');
		const body = [title ? `# ${title}` : '', text ?? '', url ? `\n${url}` : '']
			.filter(Boolean)
			.join('\n\n');
		return opts.getFilesStore().createNew(name, body).id;
	}

	function cleanAddress() {
		const cleanUrl = window.location.pathname + window.location.hash;
		window.history.replaceState({}, '', cleanUrl);
	}

	function shareStore(): ShareStore {
		const store = opts.getFilesStore();
		return {
			importFiles: (files) => store.importFiles(files),
			createText: createSharedNote,
			flushPendingAwait: () => store.flushPendingAwait(),
			hasDocument: (documentId) => store.library.some((file) => file.id === documentId),
			isStandalone: () =>
				typeof window.matchMedia === 'function' &&
				window.matchMedia('(display-mode: standalone)').matches,
			confirm: (documentCount) =>
				promptStore.confirm({
					title: t('fileIntents.confirmUntrustedTitle'),
					message: t('fileIntents.confirmUntrustedMessage', { n: documentCount }),
					confirmLabel: t('fileIntents.confirmUntrustedConfirm'),
					cancelLabel: t('fileIntents.confirmUntrustedCancel')
				})
		};
	}

	// Issue 950 - A stored share can stay in Cache Storage after a closed tab or
	// a crash. Scan after the library loads, without a delay to the first view.
	function recoverPendingShares(currentId?: string) {
		void import('#lib/share-inbox.js')
			.then(({ recoverShares }) => recoverShares(shareStore(), currentId))
			.catch((error) =>
				reportError('recover share', error, { notifyUser: t('fileIntents.openReceivedFailed') })
			);
	}

	// Issue 950 - The service worker keeps a POST share and opens `?share=<id>`.
	// The address keeps the id until the documents are durable, so a reload after
	// a failure tries again.
	async function receiveShare(id: string) {
		try {
			if (id === 'error') throw new Error('The service worker could not keep the share.');
			const { importShare } = await import('#lib/share-inbox.js');
			await importShare(id, shareStore());
			cleanAddress();
		} catch (error) {
			if (id === 'error') cleanAddress();
			reportError('receive share', error, { notifyUser: t('fileIntents.openReceivedFailed') });
		}
	}

	// §A - PWA Share Target API integration. An app installed before issue 950
	// keeps the GET parameters until the browser updates its manifest.
	// Called in onMount (browser only) after filesStore.load().
	// Returns true when the launch brought content or a command.
	function handleShareTarget(): boolean {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- one-shot read of URL params (never a $state)
		const params = new URLSearchParams(window.location.search);
		const action = params.get('action');
		const title = params.get('title');
		const text = params.get('text');
		const url = params.get('url');
		const share = params.get('share');
		if (share) {
			// Wait for the received share, so only one question is open at a time.
			void receiveShare(share).then(() => recoverPendingShares(share));
			return true;
		}
		recoverPendingShares();
		if (action === 'new') {
			opts.getFilesStore().createNew(t('files.untitledFilename'), '', { focusEditor: true });
		} else if (action === 'search' || action === 'palette') {
			// §2.11 - App shortcuts: open a modal without creating a file.
			opts.onUiAction?.(action);
		} else if (title || text || url) {
			createSharedNote({ title: title ?? '', text: text ?? '', url: url ?? '' });
		} else {
			return false;
		}
		cleanAddress();
		return true;
	}

	// §A - PWA File Handling API integration (opening .md files from the OS).
	// Called in onMount (browser only) after filesStore.load().
	function handleLaunchQueue() {
		if (!browser) return;
		const queue = (window as Window & { launchQueue?: FileLaunchQueue }).launchQueue;
		registerFileLaunch(queue, (files) => opts.getFilesStore().importFiles(files));
	}

	return {
		handleShareTarget,
		handleLaunchQueue
	};
}
