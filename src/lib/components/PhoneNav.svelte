<script lang="ts">
	// Phone bottom bar (decision O5, op/screens/phone/_lib.jsx PNav): below
	// 600 px and with no open document. Four destinations open existing
	// surfaces: the Files panel, the cross-file search dialog, the New file
	// dialog and Settings.
	import { FilePlus, Menu as MenuIcon, Search, Settings } from '@lucide/svelte';
	import { t } from '#lib/i18n/index.js';

	interface Props {
		filesOpen: boolean;
		/** Settings is open over the shell: Settings is the current destination. */
		settingsOpen?: boolean;
		onFiles: () => void;
		onSearch: () => void;
		onNew: () => void;
		onSettings: () => void;
	}

	let { filesOpen, settingsOpen = false, onFiles, onSearch, onNew, onSettings }: Props = $props();
</script>

<nav
	class="mdsh-phone-nav"
	aria-label={t('toolbar.toolbarLabel')}
	data-testid="phone-nav"
	data-bottom-bar
>
	<button
		type="button"
		class="dest"
		class:is-current={!settingsOpen}
		onclick={onFiles}
		aria-expanded={filesOpen}
		aria-controls="files-panel"
	>
		<span class="pill"><MenuIcon size={20} aria-hidden="true" /></span>
		<span class="label">{t('documents.files')}</span>
	</button>
	<button type="button" class="dest" onclick={onSearch}>
		<span class="pill"><Search size={20} aria-hidden="true" /></span>
		<span class="label">{t('modals.labelSearch')}</span>
	</button>
	<button type="button" class="dest" onclick={onNew}>
		<span class="pill"><FilePlus size={20} aria-hidden="true" /></span>
		<span class="label">{t('sidebar.newFile')}</span>
	</button>
	<button
		type="button"
		class="dest"
		class:is-current={settingsOpen}
		aria-current={settingsOpen ? 'page' : undefined}
		onclick={onSettings}
	>
		<span class="pill"><Settings size={20} aria-hidden="true" /></span>
		<span class="label">{t('settings.title')}</span>
	</button>
</nav>

<style>
	/* PNav: 56 high plus the bottom safe area, Chrome, hairline top. Each
	   destination: icon 20 in a 56 x 28 pill (Selected when current), label 12
	   (semibold Ink when current, Muted otherwise). */
	.mdsh-phone-nav {
		position: relative;
		z-index: var(--z-drawer);
		display: flex;
		flex: none;
		min-height: var(--bottombar-h, 56px);
		border-top: 1px solid var(--color-line);
		background: var(--color-chrome);
	}
	.dest {
		display: flex;
		flex: 1 1 0;
		min-width: 0;
		min-height: 56px;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 2px;
		padding: 4px 2px;
		border: 0;
		background: transparent;
		color: var(--color-muted);
		font-size: 12px;
		line-height: 1.25;
	}
	.pill {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 56px;
		height: 28px;
		border-radius: var(--radius-control);
	}
	.label {
		max-width: 100%;
		text-align: center;
		text-wrap: balance;
	}
	.dest.is-current {
		color: var(--color-ink);
		font-weight: 600;
	}
	.dest.is-current .pill {
		background: var(--color-selected);
	}
	.dest:hover .pill {
		background: var(--color-hover);
	}
	.dest.is-current:hover .pill {
		background: var(--color-selected);
	}
	.dest:focus-visible {
		outline-offset: -2px;
	}
	/* Below 240 px (a 320 px phone at 200 percent zoom) a label does not fit
	   its quarter. The icons stay; the label stays the accessible name. */
	@media (max-width: 239.98px) {
		.label {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
	}
</style>
