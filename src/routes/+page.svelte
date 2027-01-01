<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { page } from '$app/state';
	import { readPreference, writePreference } from '#lib/preferences.js';
	import { browser } from '$app/env';
	import { t } from '#lib/i18n/index.js';
	import { IS_DESKTOP_EDITION } from '#lib/edition.js';
	import { captureSettings } from '#lib/capture-settings.svelte.js';
	import { loadQuickCapture } from '#lib/capture-surface.js';
	import SourceEditor from '#lib/components/SourceEditor.svelte';
	import { keyboardStore } from '#lib/ui/keyboard.svelte.js';
	import { actionNameForId, dispatchAction } from '#lib/ui/dispatcher.js';
	import { registerAppActionHandlers } from '#lib/ui/app-action-handlers.js';
	import { agentViewState } from '#lib/agent/view-state.svelte.js';
	import ImportProgress from '#lib/components/ImportProgress.svelte';
	import Sidebar from '#lib/components/Sidebar.svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import StatusBar from '#lib/components/StatusBar.svelte';
	import AgentStopButton from '#lib/components/AgentStopButton.svelte';
	import Toast from '#lib/components/Toast.svelte';
	import SpinnerToast from '#lib/components/SpinnerToast.svelte';
	import Toasts from '#lib/components/Toasts.svelte';
	import PromptModal from '#lib/components/PromptModal.svelte';
	import Modals from '#lib/components/Modals.svelte';
	import type { Component } from 'svelte';
	import EditorPane from '#lib/components/EditorPane.svelte';
	import PhoneNav from '#lib/components/PhoneNav.svelte';
	import PhoneDocumentBar from '#lib/components/PhoneDocumentBar.svelte';
	import type { ShellCommands } from '#lib/components/MoreMenu.svelte';
	import { FileExclamationPoint as FileWarning } from '@lucide/svelte';
	import { ANY_COARSE_QUERY, layoutClass } from '#lib/ui/breakpoints.js';
	import { promptStore } from '#lib/prompt.svelte.js';
	import { notify } from '#lib/notify.svelte.js';
	import { reportError, reportWarning } from '#lib/report.js';
	import { createModals } from '#lib/ui/modals.svelte.js';
	import { filesStore, isWelcomeSample, WELCOME_NOTE_ID } from '#lib/files.svelte.js';
	import { db } from '#lib/db.js';
	import { aiStore } from '#lib/ai/store.svelte.js';
	import { requestPersistentStorage, checkStoragePressure } from '#lib/storage.js';
	import { scheduleBackupCapacityCheck } from '#lib/backup-capacity.js';
	import { isDiskLinkingAvailable } from '#lib/disk-linking.js';
	import { isDesktop } from '#lib/desktop.js';
	import { shouldFallThroughToFileInput } from '#lib/import-intent.js';
	import type { EditMode } from '#lib/types.js';
	import { createEditorWidth } from '#lib/ui/editor-width.svelte.js';
	import { buildKeydownHandler } from '#lib/ui/shortcuts.svelte.js';
	import { createUiPrefs } from '#lib/ui/prefs.svelte.js';
	import { themeStore } from '#lib/ui/theme.svelte.js';
	import { requestEditorFocus, requestModeEditorFocus } from '#lib/ui/editor-focus.js';
	import { registerPwaUpdates } from '#lib/ui/pwa-update.js';
	import { isPerfEnabled } from '#lib/perf/setting.js';
	import { pwaInstall } from '#lib/pwa-install.svelte.js';
	import { buildDropHandlers } from '#lib/ui/image-drop.svelte.js';
	import { schedulePrefetch } from '#lib/ui/prefetch.svelte.js';
	import { createFileIntents } from '#lib/ui/file-intents.svelte.js';
	import { initDesktopShell, type DesktopMenuAction } from '#lib/desktop-shell.js';
	import { diskConflictStore } from '#lib/disk-conflict.svelte.js';
	import { documentKind, documentKindForFile, type DocumentKind } from '#lib/document-kind.js';
	import type { SnippetCapture } from '#lib/snippets.js';
	import { projectFolderImport } from '#lib/project-folder-import.svelte.js';
	const kind = $derived(
		filesStore.active ? documentKindForFile(filesStore.active) : ('note' as DocumentKind)
	);
	// §234 - the native capture window loads this page with `?capture=1`.
	// The Web Light build never exposes the capture component.
	const captureRequested = IS_DESKTOP_EDITION && page.url.searchParams.get('capture') === '1';

	// The presenter console opens this page with `?audience=<session>`. That
	// window shows slides only and does not start the workspace.
	const audienceSession = page.url.searchParams.get('audience');
	const separateSurface = captureRequested || audienceSession !== null;

	let mode = $state<EditMode>('wysiwyg');
	let projectsOpen = $state(false);
	// A folder chosen from the command palette is imported in the Projects panel.
	$effect(() => {
		if (projectFolderImport.pending) projectsOpen = true;
	});
	let documentTool = $state<'find' | 'outline' | null>(null);
	function openDocumentTool(kind: 'find' | 'outline') {
		if (!filesStore.active || documentKindForFile(filesStore.active) !== 'note') return;
		documentTool = kind;
		void tick().then(() =>
			document
				.querySelector<HTMLElement>(
					'[data-document-navigation] input, [data-document-navigation] button'
				)
				?.focus()
		);
	}
	function snippetCapture(source: 'selection' | 'file'): SnippetCapture | null {
		const active = filesStore.active;
		if (!active) {
			notify.info(t('snippets.fileMissing'));
			return null;
		}
		let code = active.content;
		if (source === 'selection') {
			const selected =
				codeEditorRef?.getSelectionText?.() ||
				sourceEditorRef?.getSelectionText?.() ||
				window.getSelection()?.toString() ||
				'';
			if (selected.trim()) code = selected;
			else notify.info(t('snippets.selectionMissing'));
		}
		return {
			code,
			title: '',
			fileName: active.name,
			...(active.projectId ? { projectId: active.projectId } : {}),
			source
		};
	}

	function openSnippetPanel(capture: SnippetCapture | null = null) {
		const active = filesStore.active;
		modals.openSnippets({
			capture,
			context: {
				...(active?.projectId ? { projectId: active.projectId } : {}),
				...(active
					? { fileName: active.name, documentTitle: filesStore.documentTitle(active.id) }
					: {})
			}
		});
	}

	function openOutline() {
		openDocumentTool('outline');
	}
	// Read has no caret. The reading scroller mounts through a lazy import, so
	// the request waits for the mode and the element, then gives keyboard
	// scrolling a target.
	function focusReadSurface(attempt = 0): void {
		if (mode === 'read') {
			const surface = document.querySelector<HTMLElement>('#main .mdsh-read');
			if (surface) {
				surface.focus({ preventScroll: true });
				return;
			}
		}
		if (attempt < 30) requestAnimationFrame(() => focusReadSurface(attempt + 1));
	}
	async function requestMode(nextMode: EditMode): Promise<void> {
		if (kind !== 'note' && kind !== 'code') return;
		if (kind === 'code') {
			mode = 'source';
			return;
		}
		documentTool = null;
		const activeId = filesStore.activeId;
		if (nextMode !== 'source' && activeId && filesStore.requiresRenderConfirmation(activeId)) {
			const accepted = await promptStore.confirm({
				title: t('page.largeDocumentTitle'),
				message: t('page.largeDocumentMessage'),
				confirmLabel: t('page.renderDocument')
			});
			if (!accepted || filesStore.activeId !== activeId) return;
			filesStore.allowDocumentRendering(activeId);
		}
		filesStore.flushDocumentEdits();
		// The editor remounts in the next mode. Carry the caret request across
		// that asynchronous mount instead of leaving focus on the toolbar.
		if (nextMode !== mode && activeId) {
			if (nextMode === 'read') focusReadSurface();
			else requestModeEditorFocus(activeId, nextMode);
		}
		mode = nextMode;
	}
	// §734 - A mode forced by the render constraint must not replace the saved
	// preference. Only an explicit user choice reaches `mdsh:mode`. This marker
	// is not reactive: it names the one transition the persistence effect skips.
	let forcedMode: EditMode | null = null;
	$effect(() => {
		const activeId = filesStore.activeId;
		if (kind === 'note' && activeId && filesStore.requiresRenderConfirmation(activeId)) {
			if (untrack(() => mode) !== 'source') forcedMode = 'source';
			mode = 'source';
		}
	});
	// §B1.10 / B2.2 - Text announced to SRs on each mode switch + one-off
	// contextual announcement (e.g. "⌘F switched to source mode for search").
	// `contextAnnounce` is cleared after 2 s to free the live region (otherwise a
	// focus return would read it again).
	const modeAnnounce = $derived(
		kind === 'presentation'
			? t('documents.presentation')
			: mode === 'wysiwyg'
				? t('page.modeWysiwyg')
				: mode === 'source'
					? t('page.modeSourceMarkdown')
					: t('page.modeReading')
	);
	let contextAnnounce = $state('');
	let contextTimer: ReturnType<typeof setTimeout> | null = null;
	function announceContext(msg: string) {
		contextAnnounce = msg;
		if (contextTimer) clearTimeout(contextTimer);
		contextTimer = setTimeout(() => {
			contextAnnounce = '';
			contextTimer = null;
		}, 2000);
	}
	// Decision D11 (op/screens/slides/deck-new.jsx): a new presentation shows
	// "Presentation created." as a visible toast. The toast is a polite status,
	// so it replaces the context announcement. Other kinds keep the announcement.
	function announceCreated(kind: DocumentKind) {
		const type =
			kind === 'code'
				? 'documents.code'
				: kind === 'presentation'
					? 'documents.presentation'
					: 'documents.note';
		const message = t('documents.created', { type: t(type) });
		if (kind === 'presentation') notify.success(message);
		else announceContext(message);
	}
	let sidebarOpen = $state(false);
	let viewportWidth = $state(1280);
	let viewportHeight = $state(800);
	// Decision D19: the layout classes of src/lib/ui/breakpoints.ts. The
	// sidebar is an overlay drawer on a phone and on a touch tablet in
	// portrait (op/screens/tablet/workspace-portrait.jsx). Elsewhere it is a
	// docked column.
	let touchCapable = $state(false);
	const layout = $derived(layoutClass(viewportWidth));
	function isDrawerLayout(width: number, height: number, touch: boolean): boolean {
		const layoutOfWidth = layoutClass(width);
		// Below 768 px the docked sidebar leaves too little room for the editor,
		// so a narrow window keeps the drawer as before (RESPONSIVE.md).
		if (layoutOfWidth === 'phone' || width < 768) return true;
		return layoutOfWidth === 'tablet' && touch && height > width;
	}
	const drawer = $derived(isDrawerLayout(viewportWidth, viewportHeight, touchCapable));
	/** Drawer layout of the current window, read at call time. */
	function drawerNow(): boolean {
		return isDrawerLayout(
			window.innerWidth,
			window.innerHeight,
			typeof window.matchMedia === 'function' && window.matchMedia(ANY_COARSE_QUERY).matches
		);
	}
	let previousDrawer = false;
	let restoreSidebarOnWide = false;
	$effect(() => {
		const mobile = drawer;
		if (mobile && !previousDrawer) {
			restoreSidebarOnWide = sidebarOpen;
			sidebarOpen = false;
		} else if (!mobile && previousDrawer) {
			if (restoreSidebarOnWide) sidebarOpen = true;
			restoreSidebarOnWide = false;
		}
		previousDrawer = mobile;
	});
	let inspectorSlot = $state<HTMLElement | null>(null);
	let dragOver = $state(false);
	let fileInput: HTMLInputElement | null = $state(null);
	let hydrated = $state(false);
	const canInteract = $derived(hydrated && !filesStore.loadError);
	// §P2.3 - UI preferences (focus mode, typewriter, TOC) delegated to the ui/prefs module.
	// The factory is called top-level (Svelte 5 constraint: $effect in the init scope).
	// tocEmpty stays local: it is a value pushed by Toc via onEmpty, not a pref.
	let tocEmpty = $state(true);
	const prefs = createUiPrefs({
		getNoteActive: () => kind === 'note',
		getHydrated: () => hydrated,
		getMode: () => mode,
		getTocVisible: () => prefs.tocVisible,
		getTocEmpty: () => tocEmpty,
		getActiveId: () => filesStore.activeId,
		getSourceEditorRef: () => sourceEditorRef
	});

	// §P2.1 - Editor width management delegated to the ui/editor-width module.
	// The factory is called top-level (Svelte 5 constraint: $effect in the init scope).
	const editorWidth = createEditorWidth({
		getHydrated: () => hydrated,
		getResizing: () => editorWidth.resizing
	});

	// Reference to the `<article>` rendered by ReadView (passed by EditorPane via onArticleRef).
	// Needed for the TOC scrollspy, handled in EditorPane.
	let articleRef = $state<HTMLElement | null>(null);

	// Reference to the SourceEditor component to drive its search panel
	// (`openSearch()` method) and its typewriter mode (`setTypewriter()`),
	// both exposed via `bind:this`.
	let sourceEditorRef = $state<SourceEditor | null>(null);
	let codeEditorRef = $state<{ getSelectionText?: () => string } | null>(null);
	// Search panel open-request flag: set when `⌘F` is pressed while in WYSIWYG /
	// reading mode. We switch to `source` then the `$effect` below opens the
	// panel as soon as the component is mounted.
	let pendingOpenSearch = $state(false);
	// Request to navigate to a line in SourceEditor from a search hit.
	let pendingGoToHit = $state<{ line: number; query: string } | null>(null);

	// §P3.1 - Lazy-loaded modals delegated to the ui/modals module.
	// The factory is called top-level (Svelte 5 constraint: no $effect in this
	// module for now, but consistency with the other modules requires it). The
	// memoized loaders and the open state live here.
	const modals = createModals({
		getMode: () => mode,
		setMode: (m) => void requestMode(m),
		getFilesStoreActive: () => filesStore.active,
		getFilesStoreSetActive: () => filesStore.openDocument.bind(filesStore),
		getSourceEditorRef: () => sourceEditorRef,
		announceContext,
		setPendingGoToHit: (v) => (pendingGoToHit = v),
		setPendingOpenSearch: (v) => (pendingOpenSearch = v)
	});

	let hadDialog = false;
	let dialogTrigger: HTMLElement | null = null;
	let dialogSearchControl: { editor: Element; selector: string } | null = null;
	$effect.pre(() => {
		if (!browser) return;
		const open = modals.anyOpen || promptStore.open || projectsOpen || !!diskConflictStore.pending;
		if (open && !hadDialog) {
			dialogTrigger = document.activeElement as HTMLElement | null;
			const editor = dialogTrigger?.closest('.cm-search')?.closest('.cm-editor');
			const name = dialogTrigger?.getAttribute('name');
			const tagName = dialogTrigger?.localName;
			const type = dialogTrigger?.getAttribute('type') ?? null;
			dialogSearchControl =
				editor && name && tagName
					? {
							editor,
							selector: `.cm-search ${CSS.escape(tagName)}[name="${CSS.escape(name)}"]${
								type === null ? ':not([type])' : `[type="${CSS.escape(type)}"]`
							}`
						}
					: null;
		}
		if (!open && hadDialog) {
			void tick().then(() => {
				const focused = document.activeElement;
				if (
					focused &&
					focused !== document.body &&
					focused !== document.documentElement &&
					!focused.closest('[inert]')
				)
					return;
				// Locale changes replace CodeMirror search controls. Restore the same control.
				const trigger = dialogTrigger?.isConnected
					? dialogTrigger
					: dialogSearchControl?.editor.querySelector<HTMLElement>(dialogSearchControl.selector);
				if (trigger?.isConnected && !trigger.closest('[inert]') && trigger.getClientRects().length)
					trigger.focus({ preventScroll: true });
				else document.querySelector<HTMLElement>('[data-actions-trigger]')?.focus();
			});
		}
		hadDialog = open;
	});

	// §P3.3 - File intents (launchQueue, shareTarget, title, flush) delegated to
	// the ui/file-intents module. Top-level factory: the $effects (document title
	// + pagehide flush) register in the init scope.
	const fileIntents = createFileIntents({
		getFilesStore: () => filesStore,
		getHydrated: () => hydrated,
		// §2.11 - PWA shortcuts `?action=search` / `?action=palette`.
		onUiAction: (action) => (action === 'search' ? modals.openSearch() : modals.openPalette())
	});

	// The agent consent dialog loads on demand on the desktop shell only.
	let AgentConsentDialog = $state<Component | null>(null);
	// The agent confirmation dialog of the always-confirmed actions loads on
	// demand on the desktop shell only.
	let AgentConfirmDialog = $state<Component | null>(null);
	// The suggestions and the marks of agent text load the same way.
	let AgentSuggestionBar = $state<Component | null>(null);

	onMount(() => {
		keyboardStore.load();
		if (!browser) return;
		// The live collaboration link and the consent dialog load on demand,
		// on the desktop edition only. The gate uses the inline build-time
		// expression, like the desktop backup scheduler below: Rollup folds
		// it before it plots the chunks, so the web build never emits them
		// (scripts/check-edition-boundaries.mjs fails the web artifacts when
		// a native bridge string is present). The imported IS_DESKTOP_EDITION
		// constant is folded too late, after the chunks are plotted. The capture
		// and audience windows have no agent role, so they load none of it.
		if (import.meta.env.VITE_EDITION === 'desktop' && !separateSurface) {
			void import('#lib/agent/live.js').then((module) => module.startAgentBridge());
			void import('#lib/components/AgentConsentDialog.svelte').then((module) => {
				AgentConsentDialog = module.default;
			});
			void import('#lib/components/AgentConfirmDialog.svelte').then((module) => {
				AgentConfirmDialog = module.default;
			});
			void import('#lib/components/AgentSuggestionBar.svelte').then((module) => {
				AgentSuggestionBar = module.default;
			});
		}
		// The agent bridge routes the component-scoped actions through a window
		// event (src/lib/agent/handlers.ts); this listener runs the same code
		// path as the palette command of the same id (issue #975).
		const onAgentAction = (event: Event) => {
			const detail = (event as CustomEvent<Record<string, unknown>>).detail;
			if (detail && typeof detail.action === 'string') {
				void runAgentComponentAction(detail.action, detail);
			}
		};
		window.addEventListener('mdsh:agent-action', onAgentAction);
		const stopAgentAction = () => window.removeEventListener('mdsh:agent-action', onAgentAction);
		let stopTouchWatch: (() => void) | undefined;
		if (typeof window.matchMedia === 'function') {
			const coarse = window.matchMedia(ANY_COARSE_QUERY);
			const syncTouch = () => (touchCapable = coarse.matches);
			syncTouch();
			coarse.addEventListener('change', syncTouch);
			stopTouchWatch = () => coarse.removeEventListener('change', syncTouch);
		}
		// The capture and audience windows have their own light surface and must
		// not boot the workspace, the editor, or the desktop shell.
		if (separateSurface) {
			return () => {
				stopTouchWatch?.();
				stopAgentAction();
			};
		}
		let disposeDesktop: (() => void) | undefined;
		let disposed = false;

		void (async () => {
			// §J1 - Request the persistent bucket AS EARLY AS POSSIBLE (before any IDB
			// write), to reduce the window during which the browser may evict
			// storage. Best-effort, fire-and-forget.
			void requestPersistentStorage();

			// §2.1 - Theme applied early (before loading files) to limit the flash
			// on light/system preferences.
			themeStore.load();
			aiStore.load();
			const saved = readPreference('mdsh:sidebar');
			sidebarOpen = !drawerNow() && saved !== 'closed';
			const savedMode = readPreference('mdsh:mode') as EditMode | null;
			if (savedMode === 'wysiwyg' || savedMode === 'source' || savedMode === 'read') {
				mode = savedMode;
			}
			editorWidth.loadPersistedWidth();
			prefs.loadPersistedPrefs();
			await filesStore.load();
			fileIntents.handleLaunchQueue();
			const received = fileIntents.handleShareTarget();
			// Issue 951 - A first run has a new database, no stored editor mode
			// (each earlier session wrote one) and no received content.
			if (db.createdHere && savedMode === null && !received) welcomeSeed = addWelcome();
			hydrated = true;

			// Issue 945 - opt-in local performance sampling. The setting is off by
			// default; only then is the sampler chunk imported, so the startup
			// graph does not grow for the default configuration.
			if (isPerfEnabled()) {
				void import('#lib/perf/samples.js').then((module) => module.startSampling());
			}

			// Desktop Complete: restore the saved local backup schedule.
			if (import.meta.env.VITE_EDITION === 'desktop') {
				void import('#lib/desktop-backup.js').then((module) =>
					module.startDesktopBackupScheduler()
				);
			}

			// §J1 - Preemptive warning if the quota is nearly reached (reading
			// `estimate`, after the load to reflect real usage). The persistent
			// bucket has already been requested at the top of onMount. Best-effort.
			void checkStoragePressure();
			// The library may already be near a backup limit.
			scheduleBackupCapacityCheck();

			// §P2.5 - Adaptive prefetch delegated to the ui/prefetch module.
			schedulePrefetch({
				getMode: () => mode,
				getFiles: () => filesStore.files
			});

			// §1.2 - Registers the SW + wires the "Reload" toast to updates.
			registerPwaUpdates();

			// §234 - the global capture shortcut stays unregistered unless the
			// user enabled it in Settings. The Web Light build has no capture code.
			if (IS_DESKTOP_EDITION) void captureSettings.applyStartup();

			// Desktop shell: native menu + argv / file-association open.
			const dispose = await initDesktopShell({
				onMenuAction: handleDesktopMenuAction,
				onOpenPaths: async (paths) => {
					try {
						return await filesStore.openPathsFromDesktop(paths);
					} catch (err) {
						reportError('open from desktop shell', err, {
							notifyUser: t('page.openFromDiskError')
						});
						throw err;
					}
				},
				onBeforeClose: () => filesStore.flushPendingAwait(),
				getLabels: () => ({
					file: t('desktopMenu.file'),
					edit: t('desktopMenu.edit'),
					newFile: t('desktopMenu.new'),
					open: t('desktopMenu.open'),
					save: t('desktopMenu.save'),
					saveAs: t('desktopMenu.saveAs'),
					saveToDisk: t('desktopMenu.saveToDisk'),
					exportMarkdown: t('desktopMenu.exportMarkdown'),
					exportPdf: t('desktopMenu.exportPdf'),
					exportHtml: t('desktopMenu.exportHtml'),
					exportZip: t('desktopMenu.exportZip'),
					settings: t('desktopMenu.settings')
				})
			});
			if (disposed) dispose();
			else disposeDesktop = dispose;
		})();

		return () => {
			disposed = true;
			disposeDesktop?.();
			stopTouchWatch?.();
			stopAgentAction();
		};
	});

	// Publish the view state the agent observation tools report (issue #976).
	$effect(() => {
		agentViewState.mode = mode;
		agentViewState.kind = kind;
		agentViewState.presenting = modals.presenting;
	});

	$effect(() => {
		if (!hydrated) return;
		// §734 - The render constraint may force Source for a large document. A
		// forced transition is not a preference and must not survive a reload.
		if (forcedMode === mode) {
			forcedMode = null;
			return;
		}
		forcedMode = null;
		writePreference('mdsh:mode', mode);
	});

	function toggleSidebar() {
		sidebarOpen = !sidebarOpen;
		// Only an explicit toggle in the wide layout is a preference. A drawer
		// or a layout change closes the sidebar for its own reasons.
		if (!drawerNow()) writePreference('mdsh:sidebar', sidebarOpen ? 'open' : 'closed');
	}

	function handleNew() {
		if (!canInteract) return;
		modals.openNewDocument();
	}
	// First-visit shortcut: create a presentation without the type dialog.
	function handleNewPresentation() {
		if (!canInteract) return;
		void handleCreate('presentation');
	}
	async function handleCreate(
		kind: DocumentKind,
		options?: { language?: import('#lib/code/languages.js').CodeLanguageId; name?: string }
	) {
		try {
			await filesStore.createDocument(kind, options);
			modals.newDocumentOpen = false;
			if (drawerNow()) sidebarOpen = false;
			announceCreated(kind);
		} catch (error) {
			reportError('create document', error, { notifyUser: t('page.saveToDiskError') });
		}
	}

	// A user-created note opens in Edit with a ready caret, whatever the prior
	// mode. Existing notes keep the selected mode. The request is keyed by file
	// id because the visual editor mounts only after its lazy import.
	$effect(() => {
		const id = filesStore.newDocumentFocusId;
		if (!id) return;
		filesStore.newDocumentFocusId = null;
		if (!filesStore.files.some((file) => file.id === id)) return;
		if (kind === 'code') {
			mode = 'source';
			requestEditorFocus(id);
			return;
		}
		if (kind !== 'note') return;
		documentTool = null;
		mode = 'wysiwyg';
		requestEditorFocus(id);
	});

	async function handleCreateFromTemplate(templateId: string): Promise<void> {
		const { templatesStore } = await import('#lib/templates.svelte.js');
		const document = await templatesStore.resolve(templateId);
		if (!document) return;
		// Keep the last keystroke of the outgoing document before the new one
		// replaces the active tab.
		filesStore.flushPending();
		filesStore.createNew(document.name, document.content, {
			focusEditor: document.kind === 'note',
			origin: 'template'
		});
		modals.newDocumentOpen = false;
		if (drawerNow()) sidebarOpen = false;
		announceCreated(document.kind === 'presentation' ? 'presentation' : 'note');
	}

	// Issue 951 - The start view shows the action at once. The samples arrive in
	// the background, so they do not delay or move the first layout.
	let welcomeSeed = $state.raw<Promise<void> | null>(null);
	let welcomePending = $state(false);
	const welcomeOffered = $derived(
		welcomeSeed !== null &&
			filesStore.library.every(isWelcomeSample) &&
			(welcomePending || filesStore.library.some((file) => file.id === WELCOME_NOTE_ID))
	);
	async function addWelcome(): Promise<void> {
		welcomePending = true;
		await filesStore.loadWelcome();
		welcomePending = false;
	}
	async function handleWelcome(): Promise<void> {
		if (!canInteract) return;
		await welcomeSeed;
		if (filesStore.library.some((file) => file.id === WELCOME_NOTE_ID))
			await filesStore.openDocument(WELCOME_NOTE_ID);
	}

	function handleDemo() {
		if (!canInteract) return;
		void filesStore.loadDemo();
		sidebarOpen = true;
	}

	function presentationAction(action: string) {
		if (kind === 'presentation')
			window.dispatchEvent(new CustomEvent('mdsh:presentation-action', { detail: action }));
	}

	async function handleImport() {
		if (!canInteract) return;
		const diskLinkingAvailable = isDiskLinkingAvailable();
		const desktop = isDesktop();
		let createdCount = 0;
		let openThrew = false;
		if (diskLinkingAvailable) {
			try {
				const created = await filesStore.openFromDisk();
				createdCount = created.length;
				if (createdCount > 0 && drawerNow()) sidebarOpen = false;
			} catch (err) {
				// User cancellation (AbortError) is already absorbed in fsa/disk-tauri;
				// here it is a real failure (permission, security, read).
				openThrew = true;
				reportError('open from disk', err, {
					notifyUser: t('page.openFromDiskError')
				});
			}
		}
		// Desktop (incl. Chromium WebView on Windows): never fall through to
		// <input type="file"> - that path skips path-based disk links.
		// Cancellation ends the action; only an unavailable API uses the HTML picker.
		if (
			!shouldFallThroughToFileInput({
				diskLinkingAvailable,
				isDesktop: desktop,
				createdCount,
				openThrew
			})
		) {
			return;
		}
		fileInput?.click();
	}

	async function handleDesktopMenuAction(action: DesktopMenuAction) {
		// The window controls work at any time, also while a dialog is open.
		if (action === 'quit' || action === 'close-window') {
			try {
				await dispatchAction(actionNameForId(action));
			} catch {
				// A native menu action without a registered handler is a defect
				// the parity test catches; keep the menu silent rather than crash.
			}
			return;
		}
		if (
			!canInteract ||
			modals.anyOpen ||
			promptStore.open ||
			projectsOpen ||
			!!diskConflictStore.pending
		)
			return;
		if (
			kind === 'presentation' &&
			['export-md', 'export-html', 'export-pdf', 'save', 'save-as', 'save-disk'].includes(action)
		) {
			window.dispatchEvent(new CustomEvent('mdsh:presentation-action', { detail: action }));
			return;
		}
		// The single execution path (issue #975): the native menu dispatches
		// through the same dispatcher as the shortcuts, the palette, the
		// menus and the agent bridge.
		try {
			await dispatchAction(actionNameForId(action), { activeId: filesStore.activeId });
		} catch {
			// A native menu action without a registered handler is a defect the
			// parity test catches; keep the menu silent rather than crash.
		}
	}

	// The component-scoped agent actions (src/lib/agent/handlers.ts dispatches
	// them as window events). Each case runs the same code path as the palette
	// command of the same id (issue #975).
	async function runAgentComponentAction(action: string, detail: Record<string, unknown>) {
		switch (action) {
			case 'delete-welcome':
				filesStore.deleteWelcome();
				return;
			case 'import-dir':
				if (isDesktop()) await filesStore.importDirectory();
				else await projectFolderImport.choose();
				return;
			case 'export-open':
				await filesStore.exportOpen();
				return;
			case 'docs-check':
				modals.openDocsCheck(filesStore.active?.projectId ?? null);
				return;
			case 'docs-site':
				modals.openDocsSite(filesStore.active?.projectId ?? null);
				return;
			case 'advanced-source':
				presentationAction('source');
				return;
			case 'semantic-search':
				modals.openSemantic();
				return;
			case 'linked-blocks':
				modals.openLinkedBlocks();
				return;
			case 'export-profiles':
				modals.openExportProfiles();
				return;
			case 'collection':
				modals.openCollection();
				return;
			case 'comments':
				modals.openComments();
				return;
			case 'properties':
				modals.openProperties();
				return;
			case 'typewriter':
				prefs.toggleTypewriterMode();
				return;
			case 'workspaces-save': {
				const { runPaletteSaveWorkspace } = await import('#lib/palette-ops.js');
				const { workspaceStore } = await import('#lib/workspaces.svelte.js');
				await runPaletteSaveWorkspace({
					promptName: () =>
						promptStore.prompt({
							title: t('palette.workspaceNamePrompt'),
							placeholder: t('palette.workspaceNamePlaceholder')
						}),
					save: (name) => workspaceStore.save(name),
					notifySuccess: (message) => notify.success(message),
					t
				});
				return;
			}
			case 'template-save': {
				const { runPaletteSaveTemplate } = await import('#lib/palette-ops.js');
				const { templatesStore } = await import('#lib/templates.svelte.js');
				const active = filesStore.active;
				if (!active) return;
				await runPaletteSaveTemplate({
					getActive: () => filesStore.active,
					promptName: (defaultValue) =>
						promptStore.prompt({
							title: t('palette.templateNamePrompt'),
							confirmLabel: t('templates.save'),
							defaultValue,
							placeholder: t('palette.templateNamePlaceholder')
						}),
					save: (name, content) => templatesStore.save(name, content, kind),
					notifySuccess: (message) => notify.success(message),
					stripExt: (name) => name.replace(/\.[a-z0-9]{1,10}$/i, ''),
					t
				});
				return;
			}
			default:
				// An agent action without a case is a defect the audit table
				// records; keep the app silent rather than crash.
				reportWarning(`agent action "${String(detail.action)}"`, new Error('no component path'));
		}
	}

	async function handleFileInput(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		if (!canInteract) {
			input.value = '';
			return;
		}
		if (!input.files || input.files.length === 0) return;
		const { created, skipped, failed } = await filesStore.importFiles(input.files);
		if (created.length > 0 && drawerNow()) sidebarOpen = false;
		// §#6 - User feedback on the import result: an unreadable file (read
		// rejected) is reported as an error, and the total absence of recognized
		// markdown (only .pdf/.docx/binaries) is notified so it does not look like
		// a bug. We distinguish the two cases.
		if (failed > 0) {
			notify.error(t('page.importFailed', { n: failed }));
		}
		if (created.length === 0 && failed === 0 && skipped > 0) {
			notify.info(t('page.importNoneRecognized'));
		}
		input.value = '';
	}

	function handleEditorChange(
		id: string,
		text: string,
		edit?: import('#lib/source-edit.js').SourceEdit
	) {
		const file = filesStore.library.find((entry) => entry.id === id);
		if (!file) return;
		const fileKind = documentKindForFile(file);
		if (fileKind === 'note' && documentKind(text) !== 'note') {
			notify.error(t('documents.noConversion'));
			return;
		}
		if (fileKind === 'note' || fileKind === 'code') filesStore.queueEditorContent(id, text, edit);
	}

	// §C1 - WYSIWYG flush: explicitly writes to the file `id` provided by the
	// outgoing editor (!= current active file). Avoids losing the last keystroke
	// when switching tabs right after typing (Milkdown's markdownUpdated is
	// asynchronous). `updateContent` ignores identical content.
	function handleEditorFlush(id: string, markdown: string) {
		const file = filesStore.library.find((entry) => entry.id === id);
		if (!file) return;
		const fileKind = documentKindForFile(file);
		if (fileKind !== 'note' && fileKind !== 'code') return;
		if (fileKind === 'note' && documentKind(markdown) !== 'note') return;
		filesStore.updateContent(id, markdown);
	}

	function editorRevision(id: string) {
		return filesStore.documentRevision(id);
	}

	let rejectNextNative = false;

	function editorApplyChange(change: import('#lib/document-revisions.js').DocumentChange) {
		if (rejectNextNative) {
			rejectNextNative = false;
			return null;
		}
		return filesStore.applyDocumentChange(change);
	}

	function editorSnapshot(id: string) {
		return filesStore.documentSnapshot(id);
	}

	// Test-build-only seam for the deterministic native conflict E2E. The
	// compile-time flag removes this block from production.
	if (import.meta.env.VITE_SOURCE_FIDELITY_METRICS === '1' && typeof window !== 'undefined') {
		(window as unknown as { __mdshTest?: unknown }).__mdshTest = {
			// Opens the assistant drawer while AI is off. The product has no
			// path to it in that state; the assistant-off frame capture uses it.
			openAssistant() {
				modals.openAi();
				return true;
			},
			// Mounts the anchored menu harness (e2e/menu.spec.ts). The menu has
			// no product consumer yet; later lots mount it in the shell.
			async mountMenu(position: { x?: number; y?: number } = {}) {
				const [{ mount }, { default: MenuTestHarness }] = await Promise.all([
					import('svelte'),
					import('#lib/components/MenuTestHarness.svelte')
				]);
				const target = document.createElement('div');
				document.body.append(target);
				mount(MenuTestHarness, { target, props: position });
				return true;
			},
			forceNativeConflict(external: string, fileId?: string) {
				const id = fileId ?? filesStore.active?.id;
				if (!id) return false;
				const base = filesStore.documentRevision(id);
				if (!base) return false;
				const applied = filesStore.applyDocumentChange({
					base,
					edits: { kind: 'text' },
					readText: () => external
				});
				if (!applied) return false;
				rejectNextNative = true;
				return true;
			}
		};
	}

	function handleExport() {
		filesStore.exportActive();
	}

	// §#6 - Double-submission guards: a 2nd click (or shortcut) while an export /
	// disk save is in progress is ignored. Avoids two stacked print dialogs or
	// two ZIPs generated in parallel.
	let busyExport = $state(false);
	let busyDisk = $state(false);

	async function handleExportHTML() {
		if (busyExport) return;
		busyExport = true;
		try {
			await filesStore.exportActiveHTML();
		} finally {
			busyExport = false;
		}
	}

	async function handleExportPDF() {
		if (busyExport) return;
		busyExport = true;
		try {
			await filesStore.exportActivePDF();
		} finally {
			busyExport = false;
		}
	}

	async function handleExportAll() {
		if (busyExport) return;
		busyExport = true;
		try {
			await filesStore.exportAll();
		} finally {
			busyExport = false;
		}
	}

	async function handleSaveToDisk() {
		if (busyDisk) return;
		busyDisk = true;
		try {
			await filesStore.saveActiveToDisk();
		} catch (err) {
			reportError('save to disk', err, {
				notifyUser: t('page.saveToDiskError')
			});
		} finally {
			busyDisk = false;
		}
	}

	function openDocsCheckIssue(fileId: string, line: number): void {
		modals.docsCheckOpen = false;
		modals.handleOpenHit(fileId, line, '');
	}

	async function handleSave() {
		if (busyDisk) return;
		busyDisk = true;
		try {
			await filesStore.saveActive();
		} catch (err) {
			reportError('save document', err, { notifyUser: t('page.saveToDiskError') });
		} finally {
			busyDisk = false;
		}
	}

	async function handleSaveAs() {
		if (busyDisk) return;
		busyDisk = true;
		try {
			await filesStore.saveActiveAs();
		} catch (err) {
			reportError('save document as', err, { notifyUser: t('page.saveToDiskError') });
		} finally {
			busyDisk = false;
		}
	}

	function handleEditCopy(id?: string) {
		const target = id ?? filesStore.active?.id;
		if (target) filesStore.editCopy(target);
	}

	async function handleEditOriginal(id?: string) {
		const target = id ?? filesStore.active?.id;
		if (!target) return;
		try {
			await filesStore.editOriginal(target);
		} catch (err) {
			reportError('edit original', err, { notifyUser: t('page.openFromDiskError') });
		}
	}

	// The row menu of the sidebar dispatches these through the single
	// dispatcher (issue #975). The rename without a name asks for one, like
	// the row menu did before it moved onto the dispatcher.
	function handleRenameFile(id: string, name?: string) {
		if (name !== undefined) {
			void filesStore.rename(id, name);
			return;
		}
		const file = filesStore.files.find((entry) => entry.id === id);
		if (!file) return;
		const defaultValue = file.name.replace(/\.[a-z0-9]{1,10}$/i, '');
		void promptStore
			.prompt({ title: t('palette.renameFilePrompt'), defaultValue })
			.then(async (rename) => {
				if (rename !== null) await filesStore.rename(id, rename);
			});
	}

	async function handleDeleteFile(id: string, opts?: { confirmed?: boolean }) {
		// The agent path already asked through the agent confirmation dialog;
		// the user path keeps the sidebar confirmation prompt.
		if (
			opts?.confirmed ||
			(await promptStore.confirm({
				title: t('sidebar.deleteConfirm'),
				message: t('sidebar.deleteMessage'),
				danger: true
			}))
		)
			filesStore.delete(id);
	}

	function handleMoveFile(id: string, target: string) {
		filesStore.reorder(id, target);
	}

	// Honors the pendingGoToHit as soon as SourceEditor is mounted in source mode.
	$effect(() => {
		if (mode !== 'source' || !pendingGoToHit) return;
		const ref = sourceEditorRef;
		if (!ref) return;
		if (ref.getFileId() !== filesStore.activeId) return;
		const { line, query } = pendingGoToHit;
		pendingGoToHit = null;
		ref.goToLine?.(line, query);
	});

	/** Keep visual find in the current mode. Source uses CodeMirror search and replace. */
	function openInFileSearch() {
		if (!filesStore.active || kind !== 'note') return;
		if (mode === 'source') {
			sourceEditorRef?.openSearch();
		} else {
			openDocumentTool('find');
		}
	}

	// Once in source mode AND with the component mounted, honors the intent to
	// open the search panel. If the component is still lazy-loading CodeMirror,
	// its own `openSearch()` method memorizes the request and runs it after mount.
	$effect(() => {
		if (mode !== 'source' || !pendingOpenSearch) return;
		const ref = sourceEditorRef;
		if (!ref) return;
		pendingOpenSearch = false;
		ref.openSearch();
	});

	// §P2.2 - Keyboard handler delegated to the ui/shortcuts module.
	// buildKeydownHandler is a pure function: no $effect, called top-level.
	const handleKeydown = buildKeydownHandler({
		onNavigateFile: (direction) => filesStore.navigateFile(direction),
		getActiveId: () => filesStore.activeId
	});

	// §P2.4 - Drag & drop handlers delegated to the ui/image-drop module.
	// dragOver stays local: reactive template state (visual overlay).
	const { handleDrop, handleDragOver, handleDragLeave } = buildDropHandlers({
		store: filesStore,
		setDragOver: (v) => (dragOver = v)
	});

	// Handlers of the More and Export menus (decision O2). They are the
	// handlers that the page passes to the command palette.
	const shellCommands: ShellCommands = $derived({
		kind,
		mode,
		focusMode: prefs.focusMode,
		tocVisible: prefs.tocVisible,
		isActiveWidth: editorWidth.isActiveWidth,
		onSetEditorWidth: editorWidth.setEditorWidth,
		onNew: handleNew,
		onImport: () => void handleImport(),
		onEditOriginal: () => void handleEditOriginal(),
		onEditCopy: handleEditCopy,
		onOpenLibrary: modals.openLibrary,
		onOpenSnippets: () => openSnippetPanel(),
		onSaveSnippetSelection: () => {
			const capture = snippetCapture('selection');
			if (capture) openSnippetPanel(capture);
		},
		onSaveSnippetFile: () => {
			const capture = snippetCapture('file');
			if (capture) openSnippetPanel(capture);
		},
		onOpenSearch: modals.openSearch,
		onOpenInFileSearch: openInFileSearch,
		onOpenOutline: openOutline,
		onOpenHistory: modals.openHistory,
		onSave: () => void handleSave(),
		onSaveAs: () => void handleSaveAs(),
		onSaveToDisk: () => void handleSaveToDisk(),
		onExport: handleExport,
		onExportPDF: () => void handleExportPDF(),
		onExportHTML: () => void handleExportHTML(),
		onExportAll: () => void handleExportAll(),
		onOpenSettings: modals.openSettings,
		onOpenWorkspaces: modals.openWorkspaces,
		onOpenGraph: modals.openGraph,
		onToggleFocus: prefs.toggleFocusMode,
		onToggleToc: prefs.toggleToc,
		onOpenPalette: modals.openPalette
	});

	// The single execution path (issue #975). Every surface dispatches through
	// the dispatcher: the shortcuts, the palette, the menus, the native menu
	// and the agent bridge. One handler per registry action name, registered
	// here at component init. The parity test calls the same registration
	// function with mock handlers and fails when an exposed registry action
	// has no registered handler.
	registerAppActionHandlers({
		handleNew,
		handleNewPresentation,
		handleCreate,
		handleImport,
		handleSave,
		handleSaveAs,
		handleSaveToDisk,
		handleExport,
		handleExportPDF,
		handleExportHTML,
		handleExportAll,
		handleEditOriginal,
		handleEditCopy,
		handleRenameFile,
		handleDeleteFile,
		handleMoveFile,
		toggleSidebar,
		requestMode,
		presentationAction,
		openInFileSearch,
		openOutline,
		openSnippetPanel,
		snippetCapture,
		modals: {
			openPalette: modals.openPalette,
			openSettings: modals.openSettings,
			openSearch: modals.openSearch,
			openLibrary: modals.openLibrary,
			openHistory: modals.openHistory,
			openGraph: modals.openGraph,
			openWorkspaces: modals.openWorkspaces
		},
		prefs: {
			toggleFocusMode: prefs.toggleFocusMode,
			toggleToc: prefs.toggleToc
		},
		filesStore: {
			get activeId() {
				return filesStore.activeId;
			},
			close: (id: string) => filesStore.close(id)
		},
		editorWidth: {
			setEditorWidth: editorWidth.setEditorWidth,
			resetEditorWidth: editorWidth.resetEditorWidth,
			isActiveWidth: editorWidth.isActiveWidth
		},
		getKind: () => kind,
		getMode: () => mode
	});

	// Phone bottom bar (decision O5): below 600 px, with no open document.
	const phoneNav = $derived(layout === 'phone' && !filesStore.active);
	// The phone Settings frames (op/screens/phone/settings*.jsx) keep the
	// bottom bar under Settings, with Settings as the current destination.
	const phoneSettingsNav = $derived(layout === 'phone' && modals.settingsOpen);
	// Settings ends at the top of the bar. A French label can wrap, so the
	// bar height comes from the bar itself.
	let phoneNavHeight = $state(0);
	$effect(() => {
		const root = document.documentElement;
		if (phoneSettingsNav && phoneNavHeight > 0)
			root.style.setProperty('--mdsh-phone-nav-h', `${phoneNavHeight}px`);
		else root.style.removeProperty('--mdsh-phone-nav-h');
	});
	// A destination of the bar closes Settings first.
	const fromSettings = (action: () => void) => () => {
		if (modals.settingsOpen) modals.settingsOpen = false;
		action();
	};
	// Phone document bar: the mode switch, find and outline of a note.
	const phoneDocumentBar = $derived(layout === 'phone' && !!filesStore.active && kind === 'note');

	function handleWindowKeydown(event: KeyboardEvent) {
		if (separateSurface) return;
		if (modals.anyOpen || promptStore.open || projectsOpen || diskConflictStore.pending) return;
		if (!canInteract) {
			if (
				!event.isComposing &&
				!event.altKey &&
				event.metaKey !== event.ctrlKey &&
				keyboardStore.match(event)
			) {
				event.preventDefault();
			}
			return;
		}
		handleKeydown(event);
	}

	// The Source mode command must win over the CodeMirror view of a Milkdown
	// code block. That view binds Mod-/ to toggleComment (defaultKeymap and
	// basicSetup) and cannot drop the binding. Its read-only state is set when
	// the view starts and refreshed only on a node update, so toggleComment
	// sometimes runs: it comments the line and prevents the event, and the
	// bubble handler then skips the mode switch. In the capture phase the app
	// runs first. Its preventDefault stops the CodeMirror handlers, which skip
	// a prevented event, and the bubble handler skips it too.
	function handleWindowKeydownCapture(event: KeyboardEvent) {
		const target = event.target instanceof Element ? event.target : null;
		if (!target?.closest('.milkdown-code-block')) return;
		if (keyboardStore.match(event)?.id !== 'mode-source') return;
		handleWindowKeydown(event);
	}

	function handleWindowDrag(event: DragEvent, handler: (event: DragEvent) => void | Promise<void>) {
		if (separateSurface || event.defaultPrevented) return;
		if (
			!canInteract ||
			modals.anyOpen ||
			promptStore.open ||
			projectsOpen ||
			diskConflictStore.pending
		) {
			// Keep file drops outside startup and modal workflows.
			event.preventDefault();
			dragOver = false;
			return;
		}
		void handler(event);
	}
</script>

<svelte:window
	bind:innerWidth={viewportWidth}
	bind:innerHeight={viewportHeight}
	onkeydown={handleWindowKeydown}
	onkeydowncapture={handleWindowKeydownCapture}
	ondropcapture={() => {
		// A project row stops the drop event before it reaches the window, and
		// its import consumes the files. Clear the overlay in the capture phase
		// so no accepted drop can leave it on screen.
		dragOver = false;
	}}
	ondrop={(event) => {
		// A child drop handler may call preventDefault before the event reaches the
		// window. Clear the overlay anyway so it never stays after a drop.
		dragOver = false;
		handleWindowDrag(event, handleDrop);
	}}
	ondragover={(event) => handleWindowDrag(event, handleDragOver)}
	ondragleave={(event) => {
		if (event.relatedTarget === null) dragOver = false;
		handleWindowDrag(event, handleDragLeave);
	}}
/>

{#if captureRequested}
	{#await loadQuickCapture() then module}
		{#if module}
			<module.default />
		{/if}
	{:catch _error}
		<div role="alert" class="fixed inset-0 z-[var(--z-alert)] bg-bg p-6 text-fg">
			{t('capture.loadFailed')}
		</div>
	{/await}
{:else if audienceSession !== null}
	{#await import('#lib/presentation/entry.js') then module}
		<module.AudienceView session={audienceSession} />
	{:catch _error}
		<div role="alert" class="fixed inset-0 z-[var(--z-alert)] bg-bg p-6 text-fg">
			{t('slides.renderFailed')}
		</div>
	{/await}
{:else}
	<!-- §J1 - Blocking banner if IndexedDB is inaccessible at startup (private mode,
	 storage disabled). Without it, the app would show a misleading "no file"
	 screen, suggesting data loss. -->
	{#if filesStore.loadError}
		<!-- Load error (op/screens/shell/load-error.jsx): one centred message on the
		     Page surface. The shell under it stays inert and hidden. -->
		<div class="mdsh-load-error">
			<div class="mdsh-load-error-message" role="alert">
				<FileWarning size={20} aria-hidden="true" class="text-danger" />
				<p>{filesStore.loadError}</p>
				<div>
					<button
						type="button"
						class="ui-btn ui-btn--primary mdsh-load-error-retry"
						data-testid="retry-storage"
						onclick={() => filesStore.retryLoad()}
					>
						{t('files.retryLoad')}
					</button>
				</div>
			</div>
		</div>
	{/if}

	<div
		inert={!canInteract ||
			(modals.anyOpen && !modals.presenting) ||
			promptStore.open ||
			projectsOpen ||
			!!diskConflictStore.pending}
		aria-busy={!hydrated}
		class="mdsh-shell flex h-[100dvh] w-full overflow-hidden bg-bg text-fg"
		class:mdsh-shell--error={!!filesStore.loadError}
		data-layout={layout}
		class:mdsh-shell--drawer={drawer}
		class:mdsh-shell--phone-nav={phoneNav}
	>
		<div class="contents" inert={modals.presenting}>
			<Sidebar
				open={sidebarOpen}
				{drawer}
				{layout}
				pageMode={phoneNav}
				focusMode={prefs.focusMode && kind === 'note'}
				onClose={() => (sidebarOpen = false)}
				onNew={handleNew}
				onImport={handleImport}
				onOpenLibrary={modals.openLibrary}
				onOpenProjects={() => (projectsOpen = true)}
				onOpenSearch={modals.openSearch}
				onOpenSettings={modals.openSettings}
				onHome={() => filesStore.showHome()}
			/>
		</div>

		<div inert={sidebarOpen && drawer} class="mdsh-workspace flex min-w-0 flex-1 flex-col">
			<div class="contents" inert={modals.presenting}>
				<Toolbar
					{kind}
					{mode}
					{sidebarOpen}
					{layout}
					{drawer}
					touch={touchCapable || layout !== 'desktop'}
					onToggleSidebar={() => void dispatchAction('sidebar').catch(() => {})}
					onSetMode={(m) => void dispatchAction(`mode-${m}`).catch(() => {})}
					onOpenPalette={() => void dispatchAction('palette').catch(() => {})}
					commands={shellCommands}
					focusMode={prefs.focusMode}
					onToggleFocus={() => void dispatchAction('focus').catch(() => {})}
					tocVisible={prefs.tocVisible}
					onToggleToc={() => void dispatchAction('toc').catch(() => {})}
				/>
			</div>

			<!-- §P3.2 - The editing pane (3 modes + resize + drag + TOC) is delegated
		     to EditorPane.svelte to reduce the markup of +page.svelte. -->
			<main
				id="main"
				class="relative flex min-h-0 flex-1 flex-row"
				style:--editor-max-width="{editorWidth.editorMaxWidth}px"
				tabindex="-1"
			>
				<EditorPane
					{kind}
					libraryCount={filesStore.library.length}
					libraryReady={filesStore.loaded}
					{documentTool}
					onCloseTool={() => {
						documentTool = null;
					}}
					activeFile={filesStore.active}
					{mode}
					{editorWidth}
					{modals}
					{dragOver}
					{tocEmpty}
					tocVisible={prefs.tocVisible}
					focusMode={prefs.focusMode}
					inspectorTarget={inspectorSlot}
					{articleRef}
					onSourceEditorRef={(ref) => (sourceEditorRef = ref)}
					onCodeEditorRef={(ref) => (codeEditorRef = ref)}
					onArticleRef={(el) => (articleRef = el)}
					onTocEmpty={(empty) => (tocEmpty = empty)}
					onEditorChange={handleEditorChange}
					onEditorFlush={handleEditorFlush}
					getRevision={editorRevision}
					applyChange={editorApplyChange}
					resyncSnapshot={editorSnapshot}
					onNew={handleNew}
					onImport={handleImport}
					onDemo={handleDemo}
					onWelcome={welcomeOffered ? handleWelcome : undefined}
					onNewPresentation={handleNewPresentation}
				/>
			</main>

			<div class="contents" inert={modals.presenting}>
				{#if pwaInstall.iosHint}
					<div
						class="mdsh-install-hint flex flex-shrink-0 items-center gap-2 border-t border-border bg-bg-1 px-3 py-2 text-xs text-fg-muted"
						role="status"
						data-testid="ios-install-hint"
					>
						<span class="min-w-0 flex-1">{t('install.iosHint')}</span>
						<button
							type="button"
							class="shrink-0 rounded px-2 underline"
							data-testid="ios-install-dismiss"
							onclick={() => pwaInstall.dismissHint()}
						>
							{t('install.dismiss')}
						</button>
					</div>
				{/if}
				<StatusBar {kind} onOpenSettings={modals.openSettings} />
				{#if isDesktop()}
					<div class="agent-live-bar" data-testid="agent-live-bar">
						<AgentStopButton />
						{#if AgentSuggestionBar}<AgentSuggestionBar />{/if}
					</div>
				{/if}
				{#if phoneDocumentBar}
					<PhoneDocumentBar
						{mode}
						onSetMode={(m) => void dispatchAction(`mode-${m}`).catch(() => {})}
						onFind={() => void dispatchAction('search-in-file').catch(() => {})}
						onOutline={() => void dispatchAction('outline').catch(() => {})}
					/>
				{/if}
			</div>
		</div>
		<!-- Inspector column at the window edge (decision D8). EditorPane moves its
		     Contents column into this slot, so it spans from the top bar to the
		     status bar. -->
		<div
			class="mdsh-inspector-slot contents"
			inert={modals.presenting}
			bind:this={inspectorSlot}
		></div>
	</div>
	{#if phoneNav || phoneSettingsNav}
		<div
			class="mdsh-phone-nav-slot"
			class:mdsh-phone-nav-slot--settings={phoneSettingsNav}
			bind:offsetHeight={phoneNavHeight}
			inert={!canInteract ||
				(modals.anyOpen && !modals.presenting && !phoneSettingsNav) ||
				promptStore.open ||
				projectsOpen ||
				!!diskConflictStore.pending}
		>
			<PhoneNav
				filesOpen={sidebarOpen && !phoneSettingsNav}
				settingsOpen={phoneSettingsNav}
				onFiles={() => {
					if (!modals.settingsOpen) return toggleSidebar();
					modals.settingsOpen = false;
					sidebarOpen = true;
				}}
				onSearch={fromSettings(modals.openSearch)}
				onNew={fromSettings(handleNew)}
				onSettings={() => {
					if (!modals.settingsOpen) modals.openSettings();
				}}
			/>
		</div>
	{/if}

	{#if prefs.focusMode && kind === 'note'}
		<button
			inert={modals.anyOpen || promptStore.open || projectsOpen || !!diskConflictStore.pending}
			type="button"
			class="ui-btn mdsh-focus-exit mdsh-safe-fixed-top mdsh-safe-fixed-right fixed z-[var(--z-focus)]"
			style:--mdsh-safe-gap-top="0.5rem"
			style:--mdsh-safe-gap-right="0.5rem"
			onclick={prefs.toggleFocusMode}
		>
			{t('page.exitFocusMode')}
		</button>
	{/if}

	<ImportProgress
		blocked={modals.anyOpen || promptStore.open || projectsOpen || !!diskConflictStore.pending}
	/>

	{#if diskConflictStore.pending}
		{#await import('#lib/components/DiskConflictPanel.svelte') then module}
			<module.default />
		{:catch _error}
			<div role="alert" class="fixed inset-0 z-[var(--z-alert)] bg-bg p-6 text-fg">
				{t('projects.operationFailed')}<button onclick={() => diskConflictStore.choose('cancel')}>
					{t('diskConflict.cancel')}
				</button>
			</div>
		{/await}
	{/if}

	{#if projectsOpen}
		{#await import('#lib/components/ProjectsPanel.svelte') then module}
			<module.default
				onClose={() => {
					projectsOpen = false;
					void tick().then(() =>
						document.querySelector<HTMLButtonElement>('[data-testid="projects-open"]')?.focus()
					);
				}}
				onOpenDocsCheck={(projectId) => modals.openDocsCheck(projectId)}
				onOpenDocsSite={(projectId) => modals.openDocsSite(projectId)}
			/>
		{:catch _error}
			<div role="alert" class="fixed inset-0 z-[var(--z-dialog)] bg-bg p-6 text-fg">
				{t('projects.operationFailed')}
				<button
					onclick={() => {
						// The panel did not load, so it did not take the folder
						// selection. Drop it, so the next open does not import it.
						projectFolderImport.take();
						projectsOpen = false;
					}}
				>
					{t('projects.close')}
				</button>
			</div>
		{/await}
	{/if}

	<!-- Live regions to announce mode switches to screen readers
	 (WCAG 4.1.3 Status Messages). A distinct region per mode so announcements
	 do not merge during a close switch. The text changes only when the
	 corresponding state toggles. -->
	<div class="sr-only" role="status" aria-live="polite">
		{#if hydrated}{prefs.focusMode ? t('page.focusModeOn') : t('page.focusModeOff')}{/if}
	</div>
	<div class="sr-only" role="status" aria-live="polite">
		{#if hydrated}{prefs.typewriterMode
				? t('page.typewriterModeOn')
				: t('page.typewriterModeOff')}{/if}
	</div>
	<!-- §B1.10 - 3rd region: announces the current editing mode (WYSIWYG / source /
	 reading). The text updates only when `mode` toggles. -->
	<div class="sr-only" role="status" aria-live="polite">
		{#if hydrated}{modeAnnounce}{/if}
	</div>
	<!-- §B2.2 - One-off contextual announcement (auto WYSIWYG->source switch via ⌘F,
	 etc.). Cleared 2s later so the announcement is not re-triggered on focus return. -->
	<div class="sr-only" role="status" aria-live="polite">{contextAnnounce}</div>

	<Toast />
	<SpinnerToast />
	{#if !modals.presenting && !modals.libraryOpen}<Toasts />{/if}

	<!-- §B1.3 - Singleton prompt/confirm modal, driven by `promptStore`.
     Replaces the native `window.prompt` / `window.confirm` (CommandPalette +
     WorkspacesPanel). Always mounted because it is lightweight; the component
     handles its own internal `{#if open}`. -->
	{#if promptStore.config}
		<PromptModal
			showNotices={modals.libraryOpen}
			open={promptStore.open}
			mode={promptStore.config.mode}
			title={promptStore.config.title}
			message={promptStore.config.message}
			defaultValue={promptStore.config.defaultValue}
			placeholder={promptStore.config.placeholder}
			confirmLabel={promptStore.config.confirmLabel}
			cancelLabel={promptStore.config.cancelLabel}
			alternateLabel={promptStore.config.alternateLabel}
			inputType={promptStore.config.inputType}
			danger={promptStore.config.danger}
			onResolve={(v) => promptStore.resolve(v)}
		/>
	{/if}

	<!-- §P3.1 - Mounting of lazy-loaded modals delegated to Modals.svelte.
     The open state and memoized loaders live in `modals` (createModals).
     Lazy-load is preserved: no modal bytes are pulled before the 1st opening. -->
	<Modals
		{kind}
		{mode}
		onCreate={handleCreate}
		onCreateFromTemplate={handleCreateFromTemplate}
		onOpenProperties={modals.openProperties}
		onOpenComments={modals.openComments}
		onOpenExportProfiles={modals.openExportProfiles}
		onOpenLinkedBlocks={modals.openLinkedBlocks}
		onOpenSemantic={modals.openSemantic}
		onOpenCollection={modals.openCollection}
		onOpenOutline={openOutline}
		{modals}
		{editorWidth}
		{prefs}
		onNew={handleNew}
		onImport={handleImport}
		onExport={handleExport}
		onExportHTML={handleExportHTML}
		onExportPDF={handleExportPDF}
		onExportAll={handleExportAll}
		onSave={handleSave}
		onSaveAs={handleSaveAs}
		onEditCopy={handleEditCopy}
		onEditOriginal={handleEditOriginal}
		onSaveToDisk={handleSaveToDisk}
		onToggleSidebar={toggleSidebar}
		onSetMode={(m) => void requestMode(m)}
		onOpenInFileSearch={openInFileSearch}
		onOpenDocsCheck={() => modals.openDocsCheck(filesStore.active?.projectId ?? null)}
		onOpenDocsSite={() => modals.openDocsSite(filesStore.active?.projectId ?? null)}
		onOpenDocsCheckIssue={openDocsCheckIssue}
		onOpenSnippets={() => openSnippetPanel()}
		onSaveSnippetSelection={() => {
			const capture = snippetCapture('selection');
			if (capture) openSnippetPanel(capture);
		}}
		onSaveSnippetFile={() => {
			const capture = snippetCapture('file');
			if (capture) openSnippetPanel(capture);
		}}
		onPresent={() => presentationAction('present')}
		onAdvancedSource={() => presentationAction('source')}
	/>

	<input
		bind:this={fileInput}
		type="file"
		accept=".md,.markdown,.mdx,.txt,text/markdown,text/plain"
		multiple
		class="hidden"
		onchange={handleFileInput}
	/>

	<!-- The agent consent dialog polls the pending requests of the MCP server.
     It loads on demand on the desktop shell only. -->
	{#if AgentConsentDialog}
		<AgentConsentDialog />
	{/if}
	{#if AgentConfirmDialog}
		<AgentConfirmDialog />
	{/if}
{/if}
