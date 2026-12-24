<script lang="ts">
	import {
		BookOpen,
		Check,
		ExternalLink,
		FilePlus,
		Library,
		Presentation,
		Upload
	} from '@lucide/svelte';
	import { keyboardStore } from '#lib/ui/keyboard.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import BrandLogo from './BrandLogo.svelte';
	import SiteFooter from './SiteFooter.svelte';

	interface Props {
		onNew: () => void;
		onImport: () => void;
		onDemo: () => void;
		/** Set while a first run holds only the welcome samples. */
		onWelcome?: (() => void) | undefined;
		onLibrary?: () => void;
		onNewPresentation?: (() => void) | undefined;
		documentCount?: number;
		/** True once the saved library has loaded. The view renders no layout before, so no layout is swapped for another. */
		libraryReady?: boolean;
	}

	let {
		onNew,
		onImport,
		onDemo,
		onWelcome,
		onLibrary,
		onNewPresentation,
		documentCount = 0,
		libraryReady = false
	}: Props = $props();

	// First visit: the library has loaded and holds no document, or only the
	// welcome samples of this first run. A returning user
	// never sees the introduction. Until the library state is known, the view
	// renders no layout, so the first layout that shows is the final one and the
	// start actions are never replaced under the pointer.
	const firstVisit = $derived(libraryReady && (documentCount === 0 || !!onWelcome));
	const returningLibrary = $derived(!firstVisit && documentCount > 0 && !!onLibrary);
	const GITHUB_URL = 'https://github.com/ThomasCrouzet/deckmark';
</script>

<!-- Start view (decision O1, op/screens/shell/welcome-first-run.jsx and
     welcome-returning.jsx): one 480 column with the mark, the title, one lead
     sentence, the facts on a first visit, and the start choices. The figure,
     the feature list, the tagline, the privacy line and the shortcut legend
     are gone. Settings, About keeps the desktop and source links. -->
{#snippet choice(
	testid: string | undefined,
	Icon: typeof FilePlus,
	label: string,
	shortcut: string | null | undefined,
	primary: boolean,
	onclick: (event: MouseEvent) => void
)}
	<button
		type="button"
		data-testid={testid}
		class="welcome-action"
		class:welcome-action-primary={primary}
		{onclick}
	>
		<Icon size={20} aria-hidden="true" />
		<span class="welcome-action-label flex-1">{label}</span>
		{#if shortcut}<kbd class="ui-kbd">{shortcut}</kbd>{/if}
	</button>
{/snippet}

<div class="welcome-shell" class:welcome-shell-first={firstVisit}>
	{#if libraryReady}
		<section
			class="welcome-console"
			class:welcome-first-visit={firstVisit}
			aria-labelledby="welcome-title"
		>
			<div class="welcome-intro">
				<h1 id="welcome-title" class="welcome-title">
					<BrandLogo variant="symbol" size={28} label />
					<span class="welcome-title-text">
						{firstVisit ? t('landing.title') : t('welcome.titleText')}
					</span>
				</h1>
				<p class="welcome-lead">{firstVisit ? t('landing.lead') : t('welcome.persistence')}</p>
			</div>
			{#if firstVisit}
				<ul class="welcome-facts" aria-label={t('landing.factsLabel')}>
					<li><Check size={16} aria-hidden="true" />{t('landing.factNoAccount')}</li>
					<li><Check size={16} aria-hidden="true" />{t('landing.factOffline')}</li>
					<li><Check size={16} aria-hidden="true" />{t('landing.factOpenSource')}</li>
				</ul>
			{/if}

			<div class="welcome-actions">
				{#if onWelcome}
					{@render choice(
						'welcome-open',
						BookOpen,
						t('welcome.openSamples'),
						null,
						true,
						onWelcome
					)}
				{/if}
				{#if returningLibrary}
					{@render choice(
						undefined,
						Library,
						t('library.browseCount', { n: documentCount }),
						null,
						true,
						(event) => {
							(event.currentTarget as HTMLElement).focus({ preventScroll: true });
							onLibrary?.();
						}
					)}
				{/if}
				{@render choice(
					'welcome-new',
					FilePlus,
					t('welcome.newFile'),
					keyboardStore.label('new'),
					!returningLibrary && !onWelcome,
					onNew
				)}
				{#if onNewPresentation}
					{@render choice(
						'welcome-new-presentation',
						Presentation,
						t('welcome.newPresentation'),
						null,
						false,
						() => onNewPresentation?.()
					)}
				{/if}
				{@render choice(
					'welcome-import',
					Upload,
					t('welcome.importMd'),
					keyboardStore.label('import'),
					false,
					onImport
				)}
				{#if !onWelcome}
					{@render choice('welcome-demo', BookOpen, t('welcome.openDemo'), null, false, onDemo)}
				{/if}
			</div>

			{#if firstVisit}
				<p class="welcome-hint">
					{#if keyboardStore.label('palette')}<kbd class="ui-kbd">
							{keyboardStore.label('palette')}
						</kbd>{/if}
					<span>{t('actions.allCommands')}</span>
				</p>
				<!-- Phone frame (op/screens/phone/welcome.jsx): the source link row. -->
				<a
					class="welcome-github"
					data-testid="welcome-github-link"
					href={GITHUB_URL}
					target="_blank"
					rel="noopener noreferrer"
				>
					<ExternalLink size={20} aria-hidden="true" />
					<span>{t('landing.githubLink')}</span>
				</a>
			{/if}
		</section>

		<SiteFooter class="welcome-footer" />
	{/if}
</div>

<style>
	/* Start: Page, centred column 480, gap 24. */
	.welcome-shell {
		display: flex;
		flex-direction: column;
		align-items: center;
		height: 100%;
		overflow-y: auto;
		padding: 40px 24px 16px;
		background: var(--color-page);
	}
	.welcome-console {
		display: flex;
		width: 100%;
		max-width: 480px;
		flex-direction: column;
		gap: 24px;
		margin-block: auto;
	}
	.welcome-intro {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.welcome-title {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 12px;
		margin: 0;
		color: var(--color-ink);
		font-size: 28px;
		font-weight: 600;
		line-height: 1.25;
	}
	/* The title wraps inside its column at every width (200 percent zoom on
	   a 320 px screen leaves a 160 px viewport). */
	.welcome-title-text {
		max-width: 100%;
		overflow-wrap: anywhere;
	}
	.welcome-lead {
		margin: 0;
		color: var(--color-muted);
		font-size: 14px;
		line-height: 1.5;
	}
	.welcome-facts {
		display: flex;
		flex-wrap: wrap;
		gap: 16px;
		margin: 0;
		padding: 0;
		color: var(--color-muted);
		font-size: 12px;
		list-style: none;
	}
	.welcome-facts li {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.welcome-facts :global(svg) {
		color: var(--color-success);
	}
	/* Choices: h 44, px 14, r 8, gap 14, icon 20, label 14 medium. The first
	   one is Raised with an Edge stroke and an Accent icon. */
	.welcome-actions {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.welcome-action {
		display: flex;
		width: 100%;
		min-height: 44px;
		align-items: center;
		gap: 14px;
		padding: 0 14px;
		border: 1px solid transparent;
		border-radius: var(--radius-surface);
		background: transparent;
		color: var(--color-ink);
		font-size: 14px;
		font-weight: 500;
		text-align: left;
	}
	.welcome-action :global(svg) {
		flex: none;
		color: var(--color-muted);
	}
	.welcome-action:hover {
		background: var(--color-hover);
	}
	.welcome-action-primary {
		border-color: var(--color-edge);
		background: var(--color-raised);
	}
	.welcome-action-primary :global(svg) {
		color: var(--color-accent);
	}
	.welcome-action-label {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	/* At 200 percent zoom on a 320 px screen the label needs the full row. */
	@media (max-width: 239.98px) {
		.welcome-action {
			gap: 8px;
			padding: 0 8px;
		}
		.welcome-action :global(.ui-kbd) {
			display: none;
		}
	}
	.welcome-hint {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 0;
		color: var(--color-dim);
		font-size: 12px;
	}
	.welcome-github {
		display: none;
	}
	.welcome-shell :global(.welcome-footer) {
		flex: none;
		width: 100%;
		max-width: 480px;
		margin-top: 32px;
	}
	/* A touch screen may have no keyboard: shortcut hints stay hidden. */
	:global(:root[data-touch-capable='true']) .welcome-hint,
	:global(:root[data-touch-capable='true']) .welcome-action :global(.ui-kbd) {
		display: none;
	}

	/* Phone (op/screens/phone/welcome.jsx): px 24, pt 28, title 24, lead 16,
	   facts as rows, full-width touch choices, the source link row. */
	@media (max-width: 599.98px) {
		.welcome-shell {
			align-items: stretch;
			padding: 28px 24px 16px;
		}
		.welcome-console {
			gap: 20px;
			margin-block: 0 auto;
		}
		.welcome-title {
			font-size: 24px;
		}
		.welcome-lead {
			font-size: 16px;
		}
		.welcome-facts {
			flex-direction: column;
			gap: 0;
			font-size: 15px;
		}
		.welcome-facts li {
			min-height: 28px;
		}
		/* Phone choices are touch buttons (op/screens/phone/welcome.jsx Btn):
		   44 high, centred icon and label, Edge stroke on Raised; the first
		   one is the Accent fill with the chamfer of .ui-btn--primary. */
		.welcome-actions {
			gap: 8px;
		}
		.welcome-action {
			position: relative;
			isolation: isolate;
			min-height: 44px;
			justify-content: center;
			gap: 8px;
			padding: 0 16px;
			border-color: var(--color-edge);
			border-radius: var(--radius-control);
			background: var(--color-raised);
			font-size: 15px;
		}
		.welcome-action :global(svg) {
			color: var(--color-ink);
		}
		.welcome-action-label {
			flex: 0 1 auto;
		}
		/* No border, so the fill stays inside the box and adds no scroll width. */
		.welcome-action-primary {
			border-width: 0;
			padding-inline: 17px;
			background: transparent;
			color: var(--color-on-accent);
		}
		.welcome-action-primary::before {
			content: '';
			position: absolute;
			inset: 0;
			z-index: var(--z-behind);
			border-radius: inherit;
			background: var(--color-accent);
			clip-path: polygon(
				0 0,
				calc(100% - var(--chamfer)) 0,
				100% var(--chamfer),
				100% 100%,
				0 100%
			);
		}
		.welcome-action-primary :global(svg) {
			color: var(--color-on-accent);
		}
		.welcome-github span {
			text-decoration: underline;
			text-underline-offset: 3px;
		}
		.welcome-github {
			display: flex;
			min-height: 44px;
			align-items: center;
			gap: 10px;
			color: var(--color-accent);
			font-size: 15px;
			font-weight: 500;
			text-decoration: none;
		}
	}
	/* At 200 percent zoom on a 320 px screen the title needs a narrow gutter
	   and a smaller size to keep whole words on a line. */
	@media (max-width: 239.98px) {
		.welcome-shell {
			padding-inline: 16px;
		}
		.welcome-title {
			font-size: 20px;
		}
	}
</style>
