<script lang="ts">
	// §P3.2 - Main editing pane: 3-mode switch + resize handle + drag overlay + TOC.
	//
	// Receives as props the active file's data, the current mode, the editorWidth
	// and modals instances (for the lazy-load TOC), and the callbacks to surface
	// the refs (sourceEditorRef, articleRef) and events up to the page.
	//
	// The resize handle is managed here: `bind:this={resizeHandleEl}` + a local
	// `$effect` that syncs to editorWidth.setResizeHandle. This avoids leaving in
	// +page.svelte an `$effect` whose only purpose is a bind:this of an element
	// belonging to this component.
	//
	// Load optional editor views when the selected mode needs them.
	import SourceEditor from '#lib/components/SourceEditor.svelte';
	import Welcome from '#lib/components/Welcome.svelte';
	import ScrollNav from '#lib/components/ScrollNav.svelte';
	import { Columns2, Upload } from '@lucide/svelte';
	import { onMount } from 'svelte';
	import type { EditMode, FileItem } from '#lib/types.js';
	import type { createEditorWidth } from '#lib/ui/editor-width.svelte.js';
	import type { createModals } from '#lib/ui/modals.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { readPreference, writePreference } from '#lib/preferences.js';
	import type { DocumentKind } from '#lib/document-kind.js';
	import type {
		DocumentChange,
		DocumentRevision,
		DocumentSnapshot
	} from '#lib/document-revisions.js';
	import type { SourceEdit } from '#lib/source-edit.js';
	import { sourceHeadingIndex } from '#lib/document-navigation.js';

	interface Props {
		kind: DocumentKind;
		libraryCount?: number;
		/** True once the saved library has loaded. The first-visit view waits for it. */
		libraryReady?: boolean;
		documentTool?: 'find' | 'outline' | null;
		onCloseTool?: () => void;
		activeFile: FileItem | null;
		mode: EditMode;
		editorWidth: ReturnType<typeof createEditorWidth>;
		modals: ReturnType<typeof createModals>;
		dragOver: boolean;
		tocEmpty: boolean;
		tocVisible: boolean;
		focusMode: boolean;
		/** Shell slot at the window edge for the Contents column (decision D8). */
		inspectorTarget?: HTMLElement | null;
		/** Reference to the `<article>` rendered by ReadView, for the TOC scrollspy. */
		articleRef: HTMLElement | null;
		// Callbacks to surface the refs up to +page.svelte
		onSourceEditorRef: (ref: SourceEditor | null) => void;
		onCodeEditorRef?: (ref: { getSelectionText?: () => string } | null) => void;
		onArticleRef: (el: HTMLElement | null) => void;
		onTocEmpty: (empty: boolean) => void;
		// Action callbacks
		onEditorChange: (fileId: string, markdown: string, edit?: SourceEdit) => void;
		// §C1 - Flush of the last WYSIWYG keystroke to a specific file
		// (the old tab) before the editor remounts.
		onEditorFlush: (fileId: string, markdown: string) => void;
		getRevision?: (fileId: string) => DocumentRevision | null;
		applyChange?: (change: DocumentChange) => DocumentRevision | null;
		resyncSnapshot?: (fileId: string) => DocumentSnapshot | null;
		onNew: () => void;
		onImport: () => void;
		onDemo: () => void;
		onWelcome?: (() => void) | undefined;
		onNewPresentation?: () => void;
	}

	let {
		kind,
		libraryCount = 0,
		libraryReady = false,
		documentTool = null,
		onCloseTool = () => {},
		activeFile,
		mode,
		editorWidth,
		modals,
		dragOver,
		tocEmpty,
		tocVisible,
		focusMode,
		inspectorTarget = null,
		onSourceEditorRef,
		onCodeEditorRef = () => {},
		onArticleRef,
		onTocEmpty,
		onEditorChange,
		onEditorFlush,
		getRevision,
		applyChange,
		resyncSnapshot,
		onNew,
		onImport,
		onDemo,
		onWelcome,
		onNewPresentation
	}: Props = $props();

	function editorChangeFor(id: string): (text: string) => void {
		return (text) => onEditorChange(id, text);
	}

	// Local reference to the resize handle. bind:this only accepts
	// identifiers - we go through a local variable + $effect.
	let resizeHandleEl = $state<HTMLDivElement | null>(null);
	$effect(() => {
		editorWidth.setResizeHandle(resizeHandleEl);
	});

	// Local reference to the SourceEditor. bind:this does not accept a lambda
	// (error "bind_invalid_expression") - local variable + $effect to
	// surface the ref up to +page.svelte via onSourceEditorRef.
	let sourceEditorEl = $state<SourceEditor | null>(null);
	let codeEditorEl = $state<{ getSelectionText?: () => string } | null>(null);
	let contentRoot = $state<HTMLDivElement | null>(null);
	let sourceLine = $state(1);
	let splitView = $state(false);
	const SPLIT_VIEW_KEY = 'mdsh:split-view';
	const documentHasH1 = $derived(
		activeFile && kind === 'note'
			? sourceHeadingIndex(activeFile.content).headings.some((heading) => heading.level === 1)
			: false
	);
	const shellTitleVisible = $derived(
		!!activeFile && (!documentHasH1 || (kind === 'note' && mode === 'source' && !splitView))
	);

	function toggleSplitView(): void {
		splitView = !splitView;
		writePreference(SPLIT_VIEW_KEY, splitView ? '1' : '0');
	}

	onMount(() => {
		splitView = readPreference(SPLIT_VIEW_KEY) === '1';
	});
	function closeTool() {
		onCloseTool();
		requestAnimationFrame(() =>
			contentRoot
				?.querySelector<HTMLElement>('.cm-content, .ProseMirror, .mdsh-preview')
				?.focus({ preventScroll: true })
		);
	}
	$effect(() => {
		onSourceEditorRef(sourceEditorEl);
	});
	// The Show or Hide preview toggle goes into the top bar slot, after the
	// mode switch (op/shell.jsx TopBar `split`, op/screens/editor/split.jsx).
	// The button stays a child of this component for its state. With no slot,
	// it stays in place.
	function toolbarSlot(node: HTMLElement) {
		const slot = document.getElementById('app-toolbar-slot');
		if (slot) slot.appendChild(node);
		return {
			destroy() {
				node.remove();
			}
		};
	}
	// Move the Contents column into the shell slot at the window edge. The
	// column stays a child of this component for its state and its props.
	function inspector(node: HTMLElement, target: HTMLElement | null) {
		const home = node.parentElement;
		const anchor = node.nextSibling;
		const place = (next: HTMLElement | null) => {
			if (next) next.appendChild(node);
			// The anchor can leave the home element while the column is away.
			else if (home && anchor?.parentNode === home) home.insertBefore(node, anchor);
			else home?.appendChild(node);
		};
		place(target);
		return {
			update: place,
			destroy() {
				node.remove();
			}
		};
	}
	$effect(() => {
		onCodeEditorRef(codeEditorEl);
	});
</script>

<div class="mdsh-content-col relative flex min-h-0 min-w-0 flex-1 flex-col">
	{#if activeFile && kind === 'note' && documentTool}
		{#await import('./DocumentNavigator.svelte') then module}
			<module.default
				kind={documentTool}
				content={activeFile.content}
				{mode}
				container={contentRoot}
				onLine={(line) => sourceEditorEl?.goToLine(line)}
				onClose={closeTool}
			/>
		{:catch}<p class="p-2 text-sm text-danger">
				{t('source.loadErrorTitle')}
				<button class="underline" onclick={onCloseTool}>{t('settings.close')}</button>
			</p>{/await}
	{/if}
	<!-- The Source search panel opens here, in the place of the find bar. -->
	<div class="source-search-host" data-source-search-host></div>
	<div bind:this={contentRoot} class="relative min-h-0 flex-1">
		{#if shellTitleVisible && activeFile}
			<h1 class="sr-only">{filesStore.displayTitle(activeFile.id)}</h1>
		{/if}
		{#if activeFile}
			{#if kind === 'presentation'}
				{#key activeFile.id}
					{#await import('#lib/presentation/entry.js')}
						<div class="h-full p-4" role="status">{t('slides.loading')}</div>
					{:then module}
						<module.default onPresentingChange={(value) => (modals.presenting = value)} />
					{:catch}<p role="alert" class="p-4 text-danger">{t('slides.renderFailed')}</p>{/await}
				{/key}
			{:else if kind === 'image' || kind === 'pdf'}
				{#key activeFile.id}
					{#await import('./BinaryDocument.svelte') then module}
						<module.default file={activeFile} {kind} />
					{:catch}<p role="alert" class="p-4 text-danger">
							{t(kind === 'pdf' ? 'documents.pdfUnavailable' : 'documents.imageUnavailable')}
						</p>{/await}
				{/key}
			{:else if kind === 'code'}
				{#key activeFile.id}
					{#await import('./CodeEditor.svelte') then module}
						<module.default
							bind:this={codeEditorEl}
							fileId={activeFile.id}
							name={activeFile.name}
							content={activeFile.content}
							onChange={editorChangeFor(activeFile.id)}
							onFlush={onEditorFlush}
							{getRevision}
							{applyChange}
							{resyncSnapshot}
							onCursorLine={(line) => (sourceLine = line)}
						/>
					{:catch}<p role="alert" class="p-4 text-danger">{t('source.loadErrorTitle')}</p>{/await}
				{/key}
			{:else if mode === 'source'}
				{#key activeFile.id}
					<div class="mdsh-source-mode">
						<button
							type="button"
							class="mdsh-split-toggle ui-btn"
							class:ui-btn--ghost={!splitView}
							use:toolbarSlot
							aria-pressed={splitView}
							aria-controls={splitView ? 'mdsh-split-editor' : undefined}
							aria-label={t(splitView ? 'splitView.hide' : 'splitView.show')}
							title={t(splitView ? 'splitView.hide' : 'splitView.show')}
							data-testid="split-view-toggle"
							onclick={toggleSplitView}
						>
							<Columns2 aria-hidden="true" />
							<span>{t(splitView ? 'splitView.hide' : 'splitView.show')}</span>
						</button>
						<div id="mdsh-split-editor" class="mdsh-source-workspace">
							{#if splitView}
								{#await import('./SplitEditor.svelte') then module}
									<module.default
										fileId={activeFile.id}
										content={activeFile.content}
										onChange={editorChangeFor(activeFile.id)}
										onFlush={onEditorFlush}
										{getRevision}
										{applyChange}
										{resyncSnapshot}
										onCursorLine={(line) => (sourceLine = line)}
										onSourceEditorRef={(ref) => (sourceEditorEl = ref)}
										{onArticleRef}
									/>
								{:catch}<p role="alert" class="p-4 text-danger">
										{t('source.loadErrorTitle')}
									</p>{/await}
							{:else}
								<SourceEditor
									bind:this={sourceEditorEl}
									fileId={activeFile.id}
									content={activeFile.content}
									onChange={editorChangeFor(activeFile.id)}
									onFlush={onEditorFlush}
									{getRevision}
									{applyChange}
									{resyncSnapshot}
									onCursorLine={(line) => (sourceLine = line)}
								/>
							{/if}
						</div>
					</div>
				{/key}
			{:else if mode === 'read'}
				{#await import('./ReadView.svelte') then module}
					<module.default fileId={activeFile.id} content={activeFile.content} {onArticleRef} />
				{:catch}<p role="alert" class="p-4 text-danger">{t('source.loadErrorTitle')}</p>{/await}
			{:else}
				{#await import('./Editor.svelte') then module}
					<module.default
						fileId={activeFile.id}
						content={activeFile.content}
						onChange={(markdown, id, edit) => onEditorChange(id, markdown, edit)}
						onFlush={onEditorFlush}
					/>
				{:catch}<p role="alert" class="p-4 text-danger">{t('editor.loadErrorTitle')}</p>{/await}
			{/if}

			<!-- Resize handle (desktop only); role presentation because
		     mouse dragging is a convenience, keyboard presets go through the palette (⌘⇧P). -->
			{#if kind === 'note' && (mode !== 'source' || !splitView)}
				<div
					bind:this={resizeHandleEl}
					class="resize-handle"
					class:resizing={editorWidth.resizing}
					onpointerdown={editorWidth.startResize}
					onpointermove={editorWidth.onResize}
					onpointerup={editorWidth.stopResize}
					onpointercancel={editorWidth.stopResize}
					onlostpointercapture={editorWidth.stopResize}
					ondblclick={editorWidth.resetEditorWidth}
					role="presentation"
					aria-hidden="true"
					title={t('editorPane.resizeHandle', { width: editorWidth.editorMaxWidth })}
				></div>
			{/if}
		{:else}
			<Welcome
				{onNew}
				{onImport}
				{onDemo}
				{onWelcome}
				onLibrary={modals.openLibrary}
				{onNewPresentation}
				documentCount={libraryCount}
				{libraryReady}
			/>
		{/if}

		{#if activeFile && kind === 'note'}
			<ScrollNav {contentRoot} {mode} activeId={activeFile.id} />
		{/if}

		{#if dragOver}
			<div
				class="pointer-events-none absolute inset-3 z-[var(--z-menu)] flex items-center justify-center
			       rounded-lg border-2 border-dashed border-accent bg-bg/80"
			>
				<div class="flex flex-col items-center gap-2 text-accent">
					<Upload size={32} />
					<p class="text-sm font-medium">{t('editorPane.dropFiles')}</p>
				</div>
			</div>
		{/if}
	</div>
</div>

<!-- Keep one lazy TOC instance while headings appear or disappear. -->
{#if kind === 'note' && tocVisible && activeFile && !focusMode}
	<aside class="mdsh-toc-col" class:toc-empty={tocEmpty} use:inspector={inspectorTarget}>
		{#await modals.loadToc() then Toc}
			<Toc
				container={contentRoot}
				content={activeFile.content}
				{mode}
				{sourceLine}
				onLine={(line) => sourceEditorEl?.goToLine(line)}
				onEmpty={onTocEmpty}
			/>
		{/await}
	</aside>
{/if}

<style>
	/* CodeMirror gives this container its editor theme classes. Their height
	   must not apply here. */
	.source-search-host {
		flex: none;
		height: auto;
	}
	.mdsh-source-mode {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
	}
	/* Top bar button (op/common.jsx Btn): ghost when the preview is hidden,
	   pressed (Selected, Edge) when it shows. The frame draws the label only;
	   a narrow top bar keeps the icon (op/shell.jsx IconBtn columns-2). */
	.mdsh-split-toggle > :global(svg) {
		display: none;
	}
	/* Touch and phone top bars use 44 px controls (Toolbar.svelte). */
	:global(#app-toolbar:is(.is-touch, .is-phone)) .mdsh-split-toggle {
		min-width: 44px;
		min-height: 44px;
	}
	@container (max-width: 1039px) {
		.mdsh-split-toggle {
			width: var(--control-h);
			padding: 0;
		}
		:global(#app-toolbar:is(.is-touch, .is-phone)) .mdsh-split-toggle {
			width: 44px;
		}
		.mdsh-split-toggle > :global(svg) {
			display: block;
		}
		.mdsh-split-toggle > span {
			display: none;
		}
	}
	.mdsh-source-workspace {
		min-width: 0;
		min-height: 0;
		flex: 1;
	}

	/* Keep a 24px clear strip inside both the preset edge and the pane edge.
	   Source scrolls at the preset edge. Edit and Read scroll at the pane edge.
	   Overlay scrollbars need this space even when their layout width is zero. */
	.resize-handle {
		--scrollbar-clearance: 24px;
		position: absolute;
		top: 0;
		bottom: 0;
		width: 14px;
		left: min(
			calc(50% + var(--editor-max-width, 820px) / 2 - 14px - var(--scrollbar-clearance)),
			calc(100% - 14px - var(--scrollbar-clearance))
		);
		cursor: col-resize;
		touch-action: none;
		z-index: var(--z-control);
		background: transparent;
		transition: background 0.15s ease;
	}
	.resize-handle::after {
		content: '';
		position: absolute;
		top: 50%;
		left: 50%;
		width: 3px;
		height: 56px;
		background: var(--color-border-strong);
		transform: translate(-50%, -50%);
		opacity: 0.55;
		transition:
			opacity 0.18s ease,
			background 0.18s ease,
			width 0.15s ease,
			height 0.15s ease;
		border-radius: 2px;
	}
	.resize-handle:hover::after {
		opacity: 1;
		background: var(--color-accent);
		height: 72px;
	}
	.resize-handle.resizing::after,
	.resize-handle:active::after {
		opacity: 1;
		background: var(--color-accent);
		width: 4px;
		height: 88px;
	}
	/* Hide on mobile: no fine pointer, not really useful */
	@media (max-width: 767px), (pointer: coarse) {
		.resize-handle {
			display: none;
		}
	}

	/* ============================================================================
	   Table of contents - fixed right column in all modes (desktop >= 1024 px).
	   On mobile, collapse the column and give all available width to the text.
	   ============================================================================ */
	/* Inspector (op/shell.jsx Inspector): 320, Chrome, hairline left. */
	.mdsh-toc-col {
		display: flex;
		flex: 0 0 var(--inspector-w, 320px);
		flex-direction: column;
		width: var(--inspector-w, 320px);
		min-width: 0;
		min-height: 0;
		overflow: hidden;
		border-left: 1px solid var(--color-line);
		background: var(--color-chrome);
	}
	.mdsh-toc-col.toc-empty {
		display: none;
	}
	@media (max-width: 1023px) {
		.mdsh-toc-col {
			display: none;
		}
	}
</style>
