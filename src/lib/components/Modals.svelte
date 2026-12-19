<script lang="ts">
	// §P3.1 - Mounting component for the lazy-loaded modals.
	//
	// Receives the `modals` instance (createModals) and the callbacks needed
	// for each modal's props. The lazy-load is preserved: each modal
	// is fetched from the network only on first opening via `{#if open}{#await}`.
	//
	// BUNDLE CONSTRAINT: no static import of a modal here. All
	// components are mounted via `{#await modals.loadXxx() then Cmp}`.

	import type { EditMode } from '#lib/types.js';
	import type { DocumentKind } from '#lib/document-kind.js';
	import { t } from '#lib/i18n/index.js';
	import { visualViewportPanel } from '#lib/a11y/focusTrap.js';
	import { Search } from '@lucide/svelte';
	import { isComposingKey, isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import type { createModals } from '#lib/ui/modals.svelte.js';
	import type { createEditorWidth } from '#lib/ui/editor-width.svelte.js';
	import type { createUiPrefs } from '#lib/ui/prefs.svelte.js';

	interface Props {
		kind: DocumentKind;
		mode: EditMode;
		onCreate: (kind: DocumentKind) => Promise<void>;
		onCreateFromTemplate: (templateId: string) => Promise<void>;
		onOpenOutline: () => void;
		modals: ReturnType<typeof createModals>;
		editorWidth: ReturnType<typeof createEditorWidth>;
		prefs: ReturnType<typeof createUiPrefs>;
		// File callbacks
		onNew: () => void;
		onImport: () => void;
		onExport: () => void;
		onExportHTML: () => void;
		onExportPDF: () => void;
		onExportAll: () => void;
		onSave: () => void;
		onSaveAs: () => void;
		onEditCopy: () => void;
		onEditOriginal: () => void;
		onSaveToDisk: () => void;
		onToggleSidebar: () => void;
		onSetMode: (m: EditMode) => void;
		onOpenInFileSearch: () => void;
		onPresent: () => void;
		onAdvancedSource: () => void;
		onOpenProperties: () => void;
		onOpenComments: () => void;
		onOpenExportProfiles: () => void;
		onOpenLinkedBlocks: () => void;
		onOpenSemantic: () => void;
		onOpenCollection: () => void;
		onOpenDocsCheck: () => void;
		onOpenDocsSite: () => void;
		onOpenDocsCheckIssue: (fileId: string, line: number) => void;
		onOpenSnippets: () => void;
		onSaveSnippetSelection: () => void;
		onSaveSnippetFile: () => void;
	}

	let {
		kind,
		mode,
		onCreate,
		onCreateFromTemplate,
		onOpenOutline,
		modals,
		editorWidth,
		prefs,
		onNew,
		onImport,
		onExport,
		onExportHTML,
		onExportPDF,
		onExportAll,
		onSave,
		onSaveAs,
		onEditCopy,
		onEditOriginal,
		onSaveToDisk,
		onToggleSidebar,
		onSetMode,
		onOpenInFileSearch,
		onPresent,
		onAdvancedSource,
		onOpenProperties,
		onOpenComments,
		onOpenExportProfiles,
		onOpenLinkedBlocks,
		onOpenSemantic,
		onOpenCollection,
		onOpenDocsCheck,
		onOpenDocsCheckIssue,
		onOpenSnippets,
		onSaveSnippetSelection,
		onSaveSnippetFile,
		onOpenDocsSite
	}: Props = $props();

	// §A1.1 - Keys typed while the palette module loads go into the pending
	// field, not into the editor that held the focus. The loaded palette
	// starts from this text. An Enter pressed during the load runs the
	// selected command once the palette arrives, so a fast type-and-Enter in a
	// fresh window is not lost.
	let pendingQuery = $state('');
	let pendingSubmit = $state(false);
	$effect(() => {
		if (modals.paletteOpen) {
			pendingQuery = '';
			pendingSubmit = false;
		}
	});

	/** Moves the focus into the pending dialog as soon as it mounts. */
	function focusOnMount(node: HTMLElement) {
		node.focus();
	}

	function handlePendingKey(event: KeyboardEvent) {
		if (isClosingEscape(event)) {
			event.preventDefault();
			modals.paletteOpen = false;
		} else if (event.key === 'Enter') {
			event.preventDefault();
			if (!isComposingKey(event)) pendingSubmit = true;
		}
	}
</script>

<!-- §A1.1 - The modals load only on first opening. The pattern
     `{#if open}{#await loader() then Cmp}` guarantees that no byte is fetched
     until the user presses ⌘⇧P / ⌘⇧F / opens the disk or workspaces panel.
     The browser caches the ESM module -> instant 2nd opening.
     The component handles its own internal `{#if open}` for transitions. -->

{#if modals.paletteOpen}
	{#await modals.loadCommandPalette()}
		<!-- §A1.1 - The module and its stylesheet load over the network, and a
		     slow load must not hide the dialog after a click. Show the named
		     dialog at once and fill it when the module arrives. -->
		<div
			class="palette-pending-overlay fixed inset-0 z-[var(--z-dialog)] flex items-start justify-center bg-scrim px-4 pb-4
			       pt-[max(env(safe-area-inset-top),min(96px,12vh))]"
			style:padding-left="max(env(safe-area-inset-left), 1rem)"
			style:padding-right="max(env(safe-area-inset-right), 1rem)"
			role="dialog"
			aria-modal="true"
			aria-labelledby="palette-pending-title"
			tabindex="-1"
			data-palette-pending
			use:visualViewportPanel
		>
			<div
				class="mdsh-dialog-panel palette-pending-panel flex w-full max-w-[640px] flex-col bg-raised"
			>
				<h2 id="palette-pending-title" class="sr-only">
					{t(modals.paletteView === 'actions' ? 'actions.title' : 'palette.dialogLabel')}
				</h2>
				{#if modals.paletteView === 'actions'}
					<p class="palette-pending-status" role="status" tabindex="-1" use:focusOnMount>
						{t('palette.loading')}
					</p>
				{:else}
					<div class="palette-pending-row">
						<span class="palette-pending-field">
							<Search class="palette-pending-icon" aria-hidden="true" />
							<input
								bind:value={pendingQuery}
								use:focusOnMount
								onkeydown={handlePendingKey}
								type="text"
								placeholder={t('palette.inputPlaceholder')}
								class="palette-pending-input"
								spellcheck="false"
								autocapitalize="off"
								autocomplete="off"
								aria-label={t('palette.inputLabel')}
							/>
						</span>
					</div>
					<p class="palette-pending-status" role="status">{t('palette.loading')}</p>
				{/if}
			</div>
		</div>
	{:then CommandPalette}
		<CommandPalette
			{kind}
			{mode}
			{onCreate}
			{onOpenOutline}
			initialView={modals.paletteView}
			initialQuery={pendingQuery}
			initialSubmit={pendingSubmit}
			onOpenLibrary={modals.openLibrary}
			open={modals.paletteOpen}
			onClose={() => (modals.paletteOpen = false)}
			{onNew}
			{onImport}
			onExportMd={onExport}
			onExportHtml={onExportHTML}
			onExportPdf={onExportPDF}
			{onExportAll}
			{onSave}
			{onSaveAs}
			{onEditCopy}
			{onEditOriginal}
			{onSaveToDisk}
			{onToggleSidebar}
			{onSetMode}
			onOpenSearch={modals.openSearch}
			{onOpenInFileSearch}
			onSetEditorWidth={editorWidth.setEditorWidth}
			onResetEditorWidth={editorWidth.resetEditorWidth}
			focusMode={prefs.focusMode}
			onToggleFocus={prefs.toggleFocusMode}
			typewriterMode={prefs.typewriterMode}
			onToggleTypewriter={prefs.toggleTypewriterMode}
			tocVisible={prefs.tocVisible}
			onToggleToc={prefs.toggleToc}
			onOpenDiskLinks={modals.openDiskLinks}
			onOpenWorkspaces={modals.openWorkspaces}
			onOpenSettings={modals.openSettings}
			onOpenHistory={modals.openHistory}
			onOpenGraph={modals.openGraph}
			onOpenAi={modals.openAi}
			{onOpenProperties}
			{onOpenComments}
			{onOpenExportProfiles}
			{onOpenLinkedBlocks}
			{onOpenSemantic}
			{onOpenCollection}
			{onOpenDocsCheck}
			{onOpenSnippets}
			{onSaveSnippetSelection}
			{onSaveSnippetFile}
			{onOpenDocsSite}
			{onPresent}
			{onAdvancedSource}
		/>
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.libraryOpen}
	{#await modals.loadLibrary() then Library}
		<Library onClose={() => (modals.libraryOpen = false)} />
	{/await}
{/if}

{#if modals.searchOpen}
	{#await modals.loadSearchPanel() then SearchPanel}
		<SearchPanel
			open={modals.searchOpen}
			onClose={() => (modals.searchOpen = false)}
			onOpenHit={modals.handleOpenHit}
		/>
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.diskLinksOpen}
	{#await modals.loadDiskLinksPanel() then DiskLinksPanel}
		<DiskLinksPanel open={modals.diskLinksOpen} onClose={() => (modals.diskLinksOpen = false)} />
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.workspacesOpen}
	{#await modals.loadWorkspacesPanel() then WorkspacesPanel}
		<WorkspacesPanel open={modals.workspacesOpen} onClose={() => (modals.workspacesOpen = false)} />
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.settingsOpen}
	{#await modals.loadSettingsPanel() then SettingsPanel}
		<SettingsPanel
			open={modals.settingsOpen}
			onClose={() => (modals.settingsOpen = false)}
			{editorWidth}
			{prefs}
		/>
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.historyOpen}
	{#await modals.loadHistoryPanel() then VersionHistoryPanel}
		<VersionHistoryPanel open={modals.historyOpen} onClose={() => (modals.historyOpen = false)} />
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.graphOpen}
	{#await modals.loadGraphPanel() then GraphPanel}
		<GraphPanel open={modals.graphOpen} onClose={() => (modals.graphOpen = false)} />
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.aiOpen}
	{#await modals.loadAiPanel() then AiPanel}
		<AiPanel open={modals.aiOpen} onClose={() => (modals.aiOpen = false)} />
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.propertiesOpen}
	{#await modals.loadPropertiesPanel() then PropertiesPanel}
		<PropertiesPanel open={modals.propertiesOpen} onClose={() => (modals.propertiesOpen = false)} />
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.commentsOpen}
	{#await modals.loadCommentsPanel() then CommentsPanel}
		<CommentsPanel open={modals.commentsOpen} onClose={() => (modals.commentsOpen = false)} />
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.exportProfilesOpen}
	{#await modals.loadExportProfilesPanel() then ExportProfilesPanel}
		<ExportProfilesPanel
			open={modals.exportProfilesOpen}
			onClose={() => (modals.exportProfilesOpen = false)}
		/>
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.linkedBlocksOpen}
	{#await modals.loadLinkedBlocksPanel() then LinkedBlocksPanel}
		<LinkedBlocksPanel
			open={modals.linkedBlocksOpen}
			onClose={() => (modals.linkedBlocksOpen = false)}
		/>
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.semanticOpen}
	{#await modals.loadSemanticPanel() then SemanticPanel}
		<SemanticPanel
			open={modals.semanticOpen}
			onClose={() => (modals.semanticOpen = false)}
			onOpenHit={(draftId, line) => modals.handleOpenHit(draftId, line, '')}
		/>
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.collectionOpen}
	{#await modals.loadCollectionPanel() then CollectionPanel}
		<CollectionPanel open={modals.collectionOpen} onClose={() => (modals.collectionOpen = false)} />
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.docsCheckOpen}
	{#await modals.loadDocsCheckPanel() then DocsCheckPanel}
		<DocsCheckPanel
			initialProjectId={modals.docsCheckProjectId}
			onClose={() => (modals.docsCheckOpen = false)}
			onOpenIssue={onOpenDocsCheckIssue}
		/>
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.snippetsOpen}
	{#await modals.loadSnippetsPanel() then SnippetsPanel}
		<SnippetsPanel
			open={modals.snippetsOpen}
			capture={modals.snippetsOptions.capture ?? null}
			context={modals.snippetsOptions.context ?? {}}
			onClose={() => (modals.snippetsOpen = false)}
		/>
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.docsSiteOpen}
	{#await modals.loadDocsSitePanel() then DocsSitePanel}
		<DocsSitePanel
			initialProjectId={modals.docsSiteProjectId}
			onClose={() => (modals.docsSiteOpen = false)}
		/>
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

{#if modals.newDocumentOpen}
	{#await modals.loadNewDocument() then NewDocumentDialog}
		<NewDocumentDialog
			{onCreate}
			{onCreateFromTemplate}
			onClose={() => (modals.newDocumentOpen = false)}
		/>
	{:catch _error}
		<!-- Load failure handled by the loader (toast + close). -->
	{/await}
{/if}

<style>
	/* The pending palette shell has the look of the palette input row, so the
	   swap to the loaded palette does not move the field. */
	.palette-pending-row {
		display: flex;
		align-items: center;
		min-height: 52px;
		padding: 0 10px 0 16px;
		border-bottom: 1px solid var(--color-line);
	}
	.palette-pending-field {
		display: flex;
		flex: 1;
		align-items: center;
		gap: 12px;
		min-width: 0;
	}
	.palette-pending-field :global(.palette-pending-icon) {
		flex: none;
		width: 16px;
		height: 16px;
		color: var(--color-dim);
	}
	.palette-pending-input {
		flex: 1;
		min-width: 0;
		border: 0;
		background: transparent;
		color: var(--color-ink);
		caret-color: var(--color-accent);
		font-size: 16px;
		line-height: 1.4;
		outline: none;
	}
	.palette-pending-input::placeholder {
		color: var(--color-dim);
		opacity: 1;
	}
	.palette-pending-status {
		display: flex;
		align-items: center;
		min-height: 44px;
		margin: 0;
		padding: 0 18px;
		color: var(--color-muted);
		font-size: var(--text-ui);
	}
	:global(:root[data-touch-capable='true']) .palette-pending-row {
		min-height: 56px;
		padding-right: 6px;
	}
	:global(:root[data-touch-capable='true']) .palette-pending-input {
		font-size: 17px;
	}
	@media (max-width: 599.98px) {
		:global(:root[data-touch-capable='true']) .palette-pending-overlay {
			padding: var(--mdsh-safe-top) var(--mdsh-safe-right) 0 var(--mdsh-safe-left) !important;
		}
		:global(:root[data-touch-capable='true']) .palette-pending-panel {
			max-width: none;
			height: 100%;
			border-bottom-right-radius: 0 !important;
			border-bottom-left-radius: 0 !important;
		}
		:global(:root[data-touch-capable='true']) .palette-pending-row {
			min-height: 0;
			padding: 12px 52px 8px 12px;
		}
		:global(:root[data-touch-capable='true']) .palette-pending-field {
			gap: 8px;
			min-height: 44px;
			padding: 0 10px;
			border: 1px solid var(--color-focus);
			border-radius: var(--radius-control);
			box-shadow: inset 0 0 0 1px var(--color-focus);
		}
		:global(:root[data-touch-capable='true']) .palette-pending-input {
			font-size: 16px;
		}
	}
</style>
