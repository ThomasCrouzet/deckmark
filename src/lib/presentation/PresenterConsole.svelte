<script lang="ts">
	import { t } from '#lib/i18n/index.js';
	import { ExternalLink, Play, RotateCcw, X } from '@lucide/svelte';
	import type { AudienceWindow } from './audience.svelte';
	import type { PresentationEditor } from './editor.svelte';
	import type { PresentationClock } from './session.svelte';
	import PresentIcon from './PresentIcon.svelte';
	import PresentTimer from './PresentTimer.svelte';
	import SlideThumbnail from './SlideThumbnail.svelte';

	let {
		editor,
		clock,
		audience,
		fileId,
		onToggleAudience
	}: {
		editor: PresentationEditor;
		clock: PresentationClock;
		audience: AudienceWindow;
		fileId: string;
		onToggleAudience: () => void;
	} = $props();
	let notes = $state<HTMLElement | null>(null);
	const next = $derived(editor.deck.slides[editor.index + 1]);
	const audienceMessage = $derived.by(() => {
		if (audience.status === 'opening') return t('slides.audienceOpening');
		if (audience.status === 'open' && audience.fullscreen) return t('slides.audienceFullscreen');
		if (audience.status === 'open')
			return t(audience.placed ? 'slides.audiencePlaced' : 'slides.audienceMove');
		if (audience.status === 'blocked') return t('slides.audienceBlocked');
		if (audience.status === 'unavailable') return t('slides.audienceUnavailable');
		if (audience.status === 'failed') return t('slides.audienceFailed');
		return t('slides.audienceClosed');
	});
	$effect(() => {
		void editor.index;
		if (notes) notes.scrollTop = 0;
	});
	const SCROLL_STEP_PX = 56;
	/**
	 * Scrolls long notes with the vertical keys. The horizontal keys and the page
	 * keys of a remote control always change the slide. The native smooth scroll
	 * can continue after a slide change, so this scroll is immediate.
	 */
	function scrollNotes(event: KeyboardEvent) {
		const region = event.currentTarget as HTMLElement;
		if (region.scrollHeight <= region.clientHeight) return;
		const distance: Record<string, number> = {
			ArrowDown: SCROLL_STEP_PX,
			ArrowUp: -SCROLL_STEP_PX,
			' ': region.clientHeight - SCROLL_STEP_PX,
			Home: -region.scrollHeight,
			End: region.scrollHeight
		};
		const top = distance[event.key];
		if (top === undefined) return;
		event.preventDefault();
		region.scrollBy({ top, behavior: 'instant' });
	}
</script>

<aside class="console" aria-label={t('slides.console')} data-testid="slide-console">
	<div class="timers">
		<div class="reading">
			<span aria-hidden="true">{t('slides.elapsed')}</span>
			<PresentTimer elapsed={clock.elapsed} />
		</div>
		{#if editor.deck.durationMinutes !== undefined}<div class="reading">
				<span aria-hidden="true">{t('slides.remaining')}</span>
				<PresentTimer elapsed={clock.elapsed} durationMinutes={editor.deck.durationMinutes} />
			</div>{/if}
		<div class="timer-actions">
			<button
				type="button"
				class="icon"
				aria-label={t(clock.running ? 'slides.pauseTimer' : 'slides.resumeTimer')}
				title={t(clock.running ? 'slides.pauseTimer' : 'slides.resumeTimer')}
				onclick={() => (clock.running ? clock.stop() : clock.resume())}
			>
				{#if clock.running}<PresentIcon name="pause" />{:else}<Play size={16} />{/if}
			</button>
			<button
				type="button"
				class="icon"
				aria-label={t('slides.resetTimer')}
				title={t('slides.resetTimer')}
				onclick={() => clock.reset()}
			>
				<RotateCcw size={16} />
			</button>
		</div>
	</div>
	<progress
		aria-label={t('slides.progress')}
		value={editor.index + 1}
		max={editor.deck.slides.length}
	></progress>
	<div class="next" data-testid="slide-console-next">
		<h2>{t('slides.next')}</h2>
		{#if next}<div class="preview">
				<SlideThumbnail deck={editor.deck} slide={next} {fileId} pinned />
			</div>
		{:else}<p>{t('slides.lastSlide')}</p>{/if}
	</div>
	<!-- The region takes focus, so the keyboard can scroll long notes. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<section
		bind:this={notes}
		class="speech"
		aria-label={t('slides.notes')}
		tabindex="0"
		onkeydown={scrollNotes}
	>
		{#if editor.slide.notes}{editor.slide.notes}{:else}<span class="muted">
				{t('slides.noNotes')}
			</span>{/if}
	</section>
	<div class="audience">
		<button type="button" data-testid="slide-console-audience" onclick={onToggleAudience}>
			{#if audience.active}<X size={16} />{t('slides.closeAudience')}
			{:else}<ExternalLink size={16} />{t('slides.openAudience')}{/if}
		</button>
		<p class="muted" role="status">{audienceMessage}</p>
	</div>
</aside>

<style>
	.console {
		flex: none;
		display: flex;
		flex-direction: column;
		gap: 12px;
		width: clamp(300px, 36%, 560px);
		min-height: 0;
		padding: 16px;
		overflow: auto;
		border-left: 1px solid var(--color-line);
		background: var(--color-page);
	}
	.timers {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 8px 24px;
	}
	.reading {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		color: var(--color-muted);
		font-size: 12px;
	}
	.reading :global(.present-timer) {
		font-size: 28px;
	}
	.timer-actions {
		display: flex;
		gap: 8px;
		margin-left: auto;
	}
	button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-width: 32px;
		min-height: 32px;
		padding: 0 12px;
		border: 1px solid var(--color-edge);
		border-radius: var(--radius-control, 4px);
		background: var(--color-raised);
		color: var(--color-ink);
		cursor: pointer;
	}
	button:hover {
		background: var(--color-hover);
	}
	button.icon {
		padding: 0;
	}
	:global(:root[data-touch-capable='true']) button {
		min-width: 44px;
		min-height: 44px;
	}
	progress {
		flex: none;
		width: 100%;
		height: 6px;
		overflow: hidden;
		appearance: none;
		border: 0;
		border-radius: 3px;
		background: var(--color-line);
	}
	progress::-webkit-progress-bar {
		background: var(--color-line);
	}
	progress::-webkit-progress-value {
		background: var(--color-ink);
	}
	progress::-moz-progress-bar {
		background: var(--color-ink);
	}
	h2 {
		margin: 0 0 4px;
		color: var(--color-muted);
		font-size: 12px;
		font-weight: 500;
	}
	p {
		margin: 0;
	}
	.next {
		flex: none;
	}
	.preview {
		width: min(100%, 280px);
		overflow: hidden;
		border: 1px solid var(--color-line);
		border-radius: 4px;
	}
	.speech {
		flex: 1 0 120px;
		padding: 8px 0;
		overflow: auto;
		border-block: 1px solid var(--color-line);
		font-size: 18px;
		line-height: 1.6;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.speech:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	.muted {
		color: var(--color-muted);
		font-size: 12px;
	}
	.audience {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 4px;
		flex: none;
	}
	/* Portrait phones and narrow windows: the console goes under the slide. */
	@media (max-width: 719px) and (orientation: portrait) {
		.console {
			flex: 1;
			width: auto;
			border-top: 1px solid var(--color-line);
			border-left: 0;
		}
		.preview {
			width: 160px;
		}
	}
	@media (max-height: 520px) {
		.console {
			gap: 8px;
			padding: 8px;
		}
		.preview {
			width: 160px;
		}
	}
</style>
