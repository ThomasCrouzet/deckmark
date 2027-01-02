<script lang="ts">
	import { filesStore } from '#lib/files.svelte.js';
	import {
		Menu as MenuIcon,
		ChevronRight,
		Download,
		Keyboard,
		Ellipsis,
		Focus,
		PanelLeft,
		PanelRight,
		Search
	} from '@lucide/svelte';
	import type { EditMode } from '#lib/types.js';
	import type { DocumentKind } from '#lib/document-kind.js';
	import type { LayoutClass } from '#lib/ui/breakpoints.js';
	import { keyboardStore } from '#lib/ui/keyboard.svelte.js';
	import { dispatchAction } from '#lib/ui/dispatcher.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { t } from '#lib/i18n/index.js';
	import { withShortcut } from '#lib/shortcut-title.js';
	import { projectExplorer } from '#lib/project-explorer.svelte.js';
	import FileStatusBadge from './FileStatusBadge.svelte';
	import { isDiskOrigin, storageSyncKey } from '#lib/storage-status.js';
	import ModeSwitch from './PhoneDocumentBar.svelte';
	import MoreMenu, { type ShellCommands } from './MoreMenu.svelte';
	import ExportMenu from './ExportMenu.svelte';
	import { menuTriggerKey } from './Menu.svelte';

	interface Props {
		kind?: DocumentKind;
		mode: EditMode;
		sidebarOpen: boolean;
		/** Layout class of the window (src/lib/ui/breakpoints.ts). */
		layout?: LayoutClass;
		/** The sidebar is an overlay drawer, not a docked column. */
		drawer?: boolean;
		/** Touch sizes (any coarse pointer). */
		touch?: boolean;
		onToggleSidebar: () => void;
		onSetMode: (mode: EditMode) => void;
		onOpenPalette: () => void;
		commands: ShellCommands;
		focusMode?: boolean;
		onToggleFocus?: () => void;
		tocVisible?: boolean;
		onToggleToc?: () => void;
	}

	let {
		kind = 'note',
		mode,
		sidebarOpen,
		layout = 'desktop',
		drawer = false,
		touch = false,
		onToggleSidebar,
		onSetMode,
		onOpenPalette,
		commands,
		focusMode = false,
		onToggleFocus,
		tocVisible = true,
		onToggleToc
	}: Props = $props();

	const phone = $derived(layout === 'phone');
	let barWidth = $state(0);
	// The tablet portrait frame has a compact top bar: no Export button. A bar
	// next to the docked sidebar has the same width, so the same rule.
	const compact = $derived(layout === 'tablet' && (drawer || barWidth < 560));

	// The control that holds the export commands, so Actions does not repeat them.
	const exportControl = $derived(
		kind === 'presentation' ? 'slides' : phone || compact ? 'none' : 'button'
	);

	let moreOpen = $state(false);
	let exportOpen = $state(false);
	// ArrowDown or ArrowUp on a trigger opens its menu on the first or the
	// last item (ARIA menu button pattern, as RowMenu does).
	let moreFocus = $state<'first' | 'last'>('first');
	let exportFocus = $state<'first' | 'last'>('first');
	let moreButton = $state<HTMLButtonElement | null>(null);
	let exportButton = $state<HTMLButtonElement | null>(null);

	const editModeKey = $derived(
		filesStore.active && filesStore.hasDiskFile(filesStore.active)
			? 'editing.original'
			: filesStore.active?.origin === 'imported'
				? 'editing.copy'
				: 'editing.draft'
	);
	const editModeValue = $derived(
		filesStore.active && filesStore.hasDiskFile(filesStore.active)
			? 'in-place'
			: filesStore.active?.origin === 'imported'
				? 'copy'
				: 'draft'
	);
	// Breadcrumb: the project of the document, then its folder.
	const crumb = $derived.by(() => {
		const active = filesStore.active;
		if (!active?.projectId) return '';
		const folder = active.relativePath?.split('/').slice(0, -1).at(-1);
		if (folder) return folder;
		return projectExplorer.projects.find((project) => project.id === active.projectId)?.name ?? '';
	});

	// §B1.7 / B1.8 / B3.5 - Rename input:
	//   - `renameDraft` allows canceling with Esc by reverting to the pre-edit state.
	//   - `renameSuccess` flashes 800 ms after blur to confirm acknowledgment
	//     (silent UX otherwise: no feedback that the name was actually saved).
	let renameSnapshot: { id: string; name: string } | null = null;
	let renameBusy = $state(false);
	let renameSuccess = $state(false);
	let renameSuccessTimer: ReturnType<typeof setTimeout> | null = null;

	function handleRenameFocus() {
		// Snapshot of the current name to allow canceling via Esc.
		const active = filesStore.active;
		renameSnapshot = active ? { id: active.id, name: stripExt(active.name) } : null;
	}

	async function handleRenameBlur(event: FocusEvent) {
		const input = event.currentTarget as HTMLInputElement;
		const snapshot = renameSnapshot;
		renameSnapshot = null;
		if (!snapshot || input.value === snapshot.name) return;
		renameBusy = true;
		const renamed = await filesStore.rename(snapshot.id, input.value);
		renameBusy = false;
		if (filesStore.active?.id !== snapshot.id) return;
		input.value = stripExt(filesStore.active.name);
		if (renamed) {
			renameSuccess = true;
			if (renameSuccessTimer) clearTimeout(renameSuccessTimer);
			renameSuccessTimer = setTimeout(() => {
				renameSuccess = false;
				renameSuccessTimer = null;
			}, 800);
		}
	}

	function stripExt(name: string) {
		return name.replace(/\.[a-z0-9]{1,10}$/i, '');
	}

	function handleNameKey(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			(e.currentTarget as HTMLInputElement).blur();
		} else if (isClosingEscape(e)) {
			// §B1.8 - Esc cancels the current edit: restores the pre-focus name
			// then blurs. Without it, the user had to retype the old name.
			e.preventDefault();
			const input = e.currentTarget as HTMLInputElement;
			if (renameSnapshot !== null) {
				input.value = renameSnapshot.name;
			}
			renameSnapshot = null; // avoids the success flash on blur
			input.blur();
		}
	}

	const saveText = $derived.by(() => {
		if (!filesStore.active) return '';
		const status = filesStore.storageStatus(filesStore.active);
		if (isDiskOrigin(status)) return t(storageSyncKey(status));
		if (status.sync === 'error') return t('statusBar.saveFailed');
		if (status.sync === 'saving') return t('statusBar.saving');
		return status.sync === 'saved' ? t('stats.saved') : t(storageSyncKey(status));
	});
</script>

<header
	id="app-toolbar"
	class="mdsh-toolbar flex-shrink-0"
	class:is-touch={touch}
	class:is-phone={phone}
	data-kind={kind}
	data-layout={layout}
	aria-label={t('toolbar.toolbarLabel')}
	bind:clientWidth={barWidth}
>
	<div class="toolbar-layout">
		{#if phone || drawer}
			<button
				class="mdsh-icon-button ui-icon-btn"
				onclick={onToggleSidebar}
				aria-label={t('toolbar.menu')}
				aria-expanded={sidebarOpen}
				aria-controls="files-panel"
			>
				{#if phone}<MenuIcon size={20} />{:else}<PanelLeft size={20} />{/if}
			</button>
		{:else}
			<button
				class="mdsh-icon-button ui-icon-btn"
				onclick={onToggleSidebar}
				aria-label={t('toolbar.togglePanel')}
				aria-keyshortcuts={keyboardStore.aria('sidebar')}
				aria-expanded={sidebarOpen}
				aria-controls="files-panel"
				title={withShortcut(t('toolbar.panel'), keyboardStore.label('sidebar'))}
			>
				<PanelLeft size={touch ? 20 : 16} />
			</button>
		{/if}

		<!-- File name -->
		<div class="document-title">
			{#if filesStore.active}
				{#if crumb && !touch && !phone}
					<span class="document-crumb" aria-hidden="true">{crumb}</span>
					<ChevronRight size={16} class="document-crumb-chevron" aria-hidden="true" />
				{/if}
				<div class="document-identity">
					<!-- §B1.7 - Visible focus border to signal that the input is editable.
					     §B3.5 - Accent success flash 800 ms after blur if rename was effective. -->
					<input
						type="text"
						value={stripExt(filesStore.active.name)}
						disabled={renameBusy}
						onfocus={handleRenameFocus}
						onblur={handleRenameBlur}
						onkeydown={handleNameKey}
						class:renamed={renameSuccess}
						placeholder={t('toolbar.untitled')}
						title={stripExt(filesStore.active.name)}
						spellcheck="false"
						aria-label={t('toolbar.fileNameLabel')}
					/>
					<div class="document-meta">
						<span data-testid="document-kind" class="type-badge">
							{t(
								kind === 'note'
									? 'documents.note'
									: kind === 'presentation'
										? 'documents.presentation'
										: kind === 'code'
											? 'documents.code'
											: kind === 'image'
												? 'documents.image'
												: 'documents.pdf'
							)}
						</span>
						<!-- §754 - Decorative save text. StatusBar owns the save
						     announcement; a second live region duplicated it. -->
						<span class="title-save">{saveText}</span>
						<span
							class="edit-mode-label"
							data-testid="disk-edit-mode"
							data-mode={editModeValue}
							title={t(editModeKey)}
							aria-label={`${t('editing.status')}: ${t(editModeKey)}`}
						>
							{t(editModeKey)}
						</span>
						<FileStatusBadge file={filesStore.active} showLabel />
					</div>
				</div>
			{:else if phone}
				<span class="document-brand">{t('brand.name')}</span>
			{/if}
		</div>

		<!-- The switch also sets the mode of the next document on the start view. -->
		{#if kind === 'note' && !phone}
			<ModeSwitch {mode} {onSetMode} variant="toolbar" />
		{/if}

		{#if !phone && !touch && filesStore.active}
			<span class="toolbar-divider" aria-hidden="true"></span>
		{/if}

		<!-- Decision D11: the presentation editor puts its header controls
		     (Advanced, Export, Presenter notes, Present) in this slot. -->
		<div id="app-toolbar-slot" class="toolbar-slot"></div>

		{#if touch && !phone && kind === 'note' && filesStore.active}
			<button
				class="mdsh-icon-button ui-icon-btn find-action"
				onclick={() => void dispatchAction('search-in-file').catch(() => {})}
				aria-label={t('navigation.find')}
				title={t('navigation.find')}
				aria-keyshortcuts={keyboardStore.aria('search-in-file')}
			>
				<Search size={20} />
			</button>
		{/if}

		<!-- Focus is a reading action: the control exists only while Read is active. -->
		{#if kind === 'note' && mode === 'read' && onToggleFocus && !phone}
			<button
				class="focus-action toolbar-btn toolbar-btn--ghost"
				onclick={onToggleFocus}
				title={focusMode ? t('palette.disableFocusMode') : t('palette.enableFocusMode')}
				aria-label={focusMode ? t('palette.disableFocusMode') : t('palette.enableFocusMode')}
				aria-pressed={focusMode}
				data-testid="focus-toggle"
			>
				<Focus size={touch ? 20 : 16} /><span>{t('toolbar.focus')}</span>
			</button>
		{/if}

		{#if kind !== 'presentation' && !phone && !compact && filesStore.active}
			<button
				bind:this={exportButton}
				class="export-action toolbar-btn"
				onclick={() => {
					exportFocus = 'first';
					exportOpen = !exportOpen;
				}}
				onkeydown={(event) => {
					const where = menuTriggerKey(event);
					if (!where) return;
					event.preventDefault();
					exportFocus = where;
					exportOpen = true;
				}}
				disabled={!filesStore.active}
				aria-haspopup="menu"
				aria-expanded={exportOpen}
				aria-controls={exportOpen ? 'export-menu' : undefined}
				title={t('toolbar.export')}
			>
				<Download size={touch ? 20 : 16} /><span>{t('toolbar.export')}</span>
			</button>
			<ExportMenu
				bind:open={exportOpen}
				anchor={exportButton}
				{commands}
				initialFocus={exportFocus}
			/>
		{/if}

		<button
			bind:this={moreButton}
			class="actions-trigger mdsh-icon-button ui-icon-btn"
			onclick={(event) => {
				event.currentTarget.focus({ preventScroll: true });
				moreFocus = 'first';
				moreOpen = !moreOpen;
			}}
			onkeydown={(event) => {
				const where = menuTriggerKey(event);
				if (!where) return;
				event.preventDefault();
				moreFocus = where;
				moreOpen = true;
			}}
			data-actions-trigger
			aria-haspopup="menu"
			aria-expanded={moreOpen}
			aria-controls={moreOpen ? 'more-menu' : undefined}
			title={t('actions.title')}
			aria-label={t('actions.title')}
		>
			<Ellipsis size={touch ? 20 : 16} />
		</button>
		<MoreMenu
			bind:open={moreOpen}
			anchor={moreButton}
			{commands}
			{exportControl}
			initialFocus={moreFocus}
		/>
		<!-- Decision D4: the command palette keeps one visible control. -->
		<button
			class="palette-trigger mdsh-icon-button ui-icon-btn"
			onclick={(event) => {
				event.currentTarget.focus({ preventScroll: true });
				onOpenPalette();
			}}
			title={withShortcut(t('toolbar.commandPalette'), keyboardStore.label('palette'))}
			aria-label={t('toolbar.commandPalette')}
			aria-keyshortcuts={keyboardStore.aria('palette')}
		>
			<Keyboard size={touch ? 20 : 16} />
		</button>
		{#if kind === 'note' && filesStore.active && !phone && onToggleToc}
			<!-- Decision D6: the inspector toggle shows or hides the Contents column. -->
			<button
				class="inspector-toggle mdsh-icon-button ui-icon-btn"
				onclick={onToggleToc}
				aria-pressed={tocVisible}
				aria-label={tocVisible ? t('palette.hideToc') : t('palette.showToc')}
				title={tocVisible ? t('palette.hideToc') : t('palette.showToc')}
			>
				<PanelRight size={touch ? 20 : 16} />
			</button>
		{/if}
	</div>
</header>

<style>
	/* Top bar (op/shell.jsx TopBar): 48 high, Page, hairline bottom, pl 8 pr 8,
	   gap 8. Touch (op/screens/tablet/_lib.jsx TTop, phone PTop): 52 high,
	   px 4, gap 2, 44 px controls. */
	#app-toolbar {
		container-type: inline-size;
		background: var(--color-page);
		border-bottom: 1px solid var(--color-line);
	}
	/* The shell clips, so a control past the end of the row is out of reach.
	   When the controls do not fit (a narrow window, CSS zoom), the row wraps.
	   The title starts from its minimum width, so the row wraps only when the
	   minimum widths do not fit. One row keeps the 48 px (touch 52 px) height. */
	.toolbar-layout {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		min-height: var(--topbar-h, 48px);
		padding: 4px 8px;
	}
	.is-touch .toolbar-layout,
	.is-phone .toolbar-layout {
		min-height: 52px;
		gap: 2px;
		padding: 0 4px;
	}
	.document-title {
		display: flex;
		flex: 1 1 0;
		min-width: 72px;
		align-items: center;
		gap: 6px;
		padding-left: 4px;
	}
	/* The crumb is the first item that a narrow bar hides. */
	.document-crumb {
		flex: none;
		max-width: 8rem;
		overflow: hidden;
		color: var(--color-dim);
		font-size: 13px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.document-title :global(.document-crumb-chevron) {
		flex: none;
		color: var(--color-dim);
	}
	.document-brand {
		padding-left: 8px;
		font-size: 16px;
		font-weight: 600;
		color: var(--color-ink);
	}
	.document-identity {
		display: flex;
		flex: 1;
		min-width: 0;
		align-items: center;
		gap: 6px;
	}
	.document-title input {
		display: block;
		field-sizing: content;
		min-width: min(10rem, 100%);
		max-width: 28rem;
		height: 28px;
		padding: 0 4px;
		margin-left: -4px;
		border: 1px solid transparent;
		border-radius: var(--radius-control);
		background: transparent;
		color: var(--color-ink);
		font-size: 13px;
		font-weight: 500;
		line-height: 26px;
		text-overflow: ellipsis;
		outline: none;
	}
	.document-title input:hover {
		border-color: var(--color-line);
	}
	.document-title input:focus {
		border-color: var(--color-focus);
		box-shadow: inset 0 0 0 1px var(--color-focus);
		background: var(--color-raised);
		text-overflow: clip;
	}
	.document-title input.renamed {
		border-color: var(--color-accent);
	}
	/* The title keeps its width. The storage badge shows the words that fit in
	   the rest (FileStatusBadge.svelte), and at least its icon and dot. */
	.document-meta {
		display: flex;
		flex: 1 1 0;
		align-items: center;
		min-width: 35px;
		padding-left: 8px;
		white-space: nowrap;
	}
	.type-badge,
	.title-save,
	.edit-mode-label {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.type-badge,
	.title-save {
		font-size: 12px;
	}
	/* Touch title (TTop, PTop): title 16 semibold, then the save state 12 Dim. */
	.is-touch .document-identity,
	.is-phone .document-identity {
		flex-direction: column;
		align-items: stretch;
		gap: 0;
		width: 100%;
		max-width: 220px;
		padding-left: 6px;
	}
	.is-phone .document-identity {
		max-width: none;
		padding-left: 0;
	}
	.is-touch .document-title input,
	.is-phone .document-title input {
		width: 100%;
		max-width: none;
		height: 24px;
		font-size: 16px;
		font-weight: 600;
		line-height: 22px;
	}
	/* The save state hides whole when it does not fit: it wraps to a hidden
	   line after an item with no width. The status bar has the same state. */
	.is-touch .document-meta,
	.is-phone .document-meta {
		flex: none;
		flex-wrap: wrap;
		align-items: flex-start;
		height: 17px;
		padding-left: 0;
		overflow: clip;
	}
	.is-touch .document-meta::before,
	.is-phone .document-meta::before {
		content: '';
		height: 17px;
	}
	/* The save line sits inside the lower part of the 44 px title target.
	   It is decorative, so a tap there reaches the title. */
	.is-touch .document-meta,
	.is-phone .document-meta {
		pointer-events: none;
	}
	.is-touch .title-save,
	.is-phone .title-save {
		position: static;
		width: auto;
		height: auto;
		clip-path: none;
		color: var(--color-dim);
	}
	.is-touch .document-meta :global(.file-status),
	.is-phone .document-meta :global(.file-status) {
		display: none;
	}
	.toolbar-divider {
		flex: none;
		width: 1px;
		height: 20px;
		margin: 0 4px;
		background: var(--color-line);
	}
	.toolbar-slot {
		display: contents;
	}
	#app-toolbar .ui-icon-btn {
		flex: none;
	}
	/* Phone and tablet frames use touch sizes for every pointer
	   (op/screens/tablet/pointer.jsx). */
	.is-touch .ui-icon-btn,
	.is-phone .ui-icon-btn {
		width: 44px;
		height: 44px;
	}
	/* The touch title keeps its 44 px target. The save state below it moves
	   up into the free space of that target (op/screens/phone/_lib.jsx PTop). */
	.is-touch .document-title input,
	.is-phone .document-title input {
		min-height: 44px;
		margin-bottom: -12px;
	}
	/* Default button (op/common.jsx Btn): 32 high, px 12, r 4, Raised, Edge,
	   13 medium. Ghost: no fill and no border. Touch: 44 high, px 16, 15. */
	.toolbar-btn {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		gap: 8px;
		height: var(--control-h, 32px);
		padding: 0 12px;
		border: 1px solid var(--color-edge);
		border-radius: var(--radius-control);
		background: var(--color-raised);
		color: var(--color-ink);
		font-size: 13px;
		font-weight: 500;
		white-space: nowrap;
	}
	.toolbar-btn:hover:not(:disabled) {
		background: var(--color-hover);
	}
	.toolbar-btn[aria-expanded='true'],
	.toolbar-btn[aria-pressed='true'] {
		background: var(--color-selected);
	}
	.toolbar-btn--ghost {
		border-color: transparent;
		background: transparent;
	}
	.is-touch .toolbar-btn {
		height: 44px;
		padding: 0 16px;
		font-size: 15px;
	}
	/* The Contents column shows from 1024 px only, so its toggle does too. */
	@media (max-width: 1023.98px) {
		.inspector-toggle {
			display: none;
		}
	}
	/* A narrow top bar gives the title the width of the fixed 246 switch. */
	@container (max-width: 699px) {
		#app-toolbar.is-touch .toolbar-layout :global(.mdsh-mode-switch) {
			width: auto;
			margin-inline: 0;
		}
		/* Each segment has the width of its label, so no label is cut. */
		#app-toolbar.is-touch .toolbar-layout :global(.mdsh-mode-switch button) {
			flex: auto;
			min-width: 44px;
		}
	}
	@container (max-width: 999px) {
		.document-crumb,
		.document-title :global(.document-crumb-chevron) {
			display: none;
		}
	}
	/* A very narrow window (320 px at 200 percent zoom gives 160 CSS px): the
	   menu, More and palette controls need 146 px. The title gives up its
	   minimum width and the brand name hides. The row wraps as at every
	   width. */
	@container (max-width: 239px) {
		.document-title {
			min-width: 0;
		}
		/* An open document keeps a usable 64 px title; the More and palette
		   controls then wrap to a second row. */
		.document-title:has(.document-identity) {
			min-width: 68px;
		}
		/* 14 px is left for the title: the brand name does not fit. */
		.document-brand {
			display: none;
		}
	}
	/* Find stays in Actions (search in this document) and on Ctrl+F. */
	@container (max-width: 559px) {
		.find-action {
			display: none;
		}
		#app-toolbar.is-touch .toolbar-layout :global(.mdsh-mode-switch button) {
			padding-inline: 4px;
		}
	}
	@container (max-width: 799px) {
		.focus-action span,
		.export-action span {
			display: none;
		}
		#app-toolbar .toolbar-btn {
			padding: 0;
			width: var(--control-h, 32px);
		}
		#app-toolbar.is-touch .toolbar-btn {
			width: 44px;
		}
	}
	/* The controls of agent changes (AgentChanges.svelte) use the space of
	   commands that are also in Actions, so the top bar keeps one row. */
	@container (max-width: 959px) {
		.toolbar-layout:has(:global(.agent-changes)) > .toolbar-btn span {
			display: none;
		}
	}
	@container (max-width: 759px) {
		.toolbar-layout:has(:global(.agent-changes)) {
			gap: 2px;
		}
		.toolbar-layout:has(:global(.agent-changes))
			> :is(.find-action, .focus-action, .palette-trigger, .toolbar-divider) {
			display: none;
		}
	}
	@container (max-width: 559px) {
		.toolbar-layout:has(:global(.agent-changes)) {
			gap: 0;
		}
		.toolbar-layout:has(:global(.agent-changes)) :is(.document-title, .document-identity) {
			padding-left: 2px;
		}
	}
</style>
