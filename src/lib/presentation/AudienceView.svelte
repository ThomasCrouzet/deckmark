<script lang="ts">
	import { onMount } from 'svelte';
	import { t } from '#lib/i18n/index.js';
	import { isClosingEscape, isComposingKey } from '#lib/ui/keyboard-escape.js';
	import {
		audienceChannel,
		slideForKey,
		type AudienceFrame,
		type AudienceMessage,
		type PresenterMessage
	} from './audience.svelte';
	import { exitFullscreen, requestFullscreenWhenSettled } from './fullscreen';
	import SlideContent from './SlideContent.svelte';
	import { createScreenWakeLock } from './wake-lock';

	let { session }: { session: string } = $props();
	let frame = $state.raw<AudienceFrame | null>(null);
	let ended = $state(false);
	let width = $state(0);
	let height = $state(0);
	const scale = $derived(
		frame ? Math.min(width / frame.deck.width, height / frame.deck.height) : 1
	);
	// A copied or restored address has no presenter window.
	const CONNECT_TIMEOUT_MS = 5000;
	let send: (message: PresenterMessage) => void = () => {};

	function measure() {
		width = window.innerWidth;
		height = window.innerHeight;
	}
	onMount(() => {
		measure();
		const channel = audienceChannel(session);
		const wakeLock = createScreenWakeLock();
		const finish = () => {
			frame = null;
			ended = true;
			wakeLock.release();
			window.close();
		};
		if (!channel) {
			ended = true;
			return;
		}
		const timeout = setTimeout(() => (ended = true), CONNECT_TIMEOUT_MS);
		send = (message) => channel.postMessage(message);
		channel.onmessage = (event: MessageEvent<AudienceMessage>) => {
			if (event.data.type === 'end') finish();
			else {
				clearTimeout(timeout);
				ended = false;
				frame = event.data.frame;
			}
		};
		const onPageHide = () => send({ type: 'bye' });
		const onVisibility = () => {
			if (document.visibilityState === 'hidden') wakeLock.release();
			else void wakeLock.acquire();
		};
		window.addEventListener('pagehide', onPageHide);
		document.addEventListener('visibilitychange', onVisibility);
		void wakeLock.acquire();
		send({ type: 'ready' });
		return () => {
			clearTimeout(timeout);
			window.removeEventListener('pagehide', onPageHide);
			document.removeEventListener('visibilitychange', onVisibility);
			wakeLock.release();
			channel.close();
		};
	});

	$effect(() => {
		document.title = t('slides.audienceTitle');
	});

	function toggleFullscreen() {
		if (document.fullscreenElement) exitFullscreen();
		// The native window is full screen already. A second full-screen state in the
		// page changes nothing on the display and would use the first Escape.
		else if (frame?.fullscreen) return;
		else
			requestFullscreenWhenSettled(
				() => void document.documentElement.requestFullscreen?.().catch(() => {})
			);
	}

	function handleKey(event: KeyboardEvent) {
		if (isComposingKey(event) || event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key === 'Enter') {
			// A focused link in the slide keeps its own activation.
			if ((event.target as HTMLElement).closest('a, button')) return;
			event.preventDefault();
			toggleFullscreen();
		} else if (isClosingEscape(event)) {
			// The browser uses Escape to leave full screen first.
			if (!document.fullscreenElement) send({ type: 'exit' });
		} else if (slideForKey(event.key, 0, 1) !== null) {
			event.preventDefault();
			send({ type: 'key', key: event.key });
		}
	}
</script>

<svelte:window onresize={measure} onkeydown={handleKey} ondblclick={toggleFullscreen} />

<main
	id="main"
	class="audience"
	tabindex="-1"
	aria-label={frame ? t('slides.slide', { n: frame.index + 1 }) : t('slides.audienceTitle')}
>
	{#if frame}
		<div
			class="frame"
			style:width={`${frame.deck.width * scale}px`}
			style:height={`${frame.deck.height * scale}px`}
		>
			<div class="content" style:transform={`scale(${scale})`}>
				<SlideContent
					slide={{ ...frame.slide, notes: '' }}
					deck={{ ...frame.deck, slides: [] }}
					fileId={frame.fileId}
					priority="active"
					suppressPlaceholder
				/>
			</div>
		</div>
	{:else if ended}
		<p>{t('slides.audienceEnded')}</p>
	{/if}
</main>

<style>
	.audience {
		position: fixed;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		overflow: hidden;
		background: #000;
		color: #fff;
		outline: none;
	}
	.frame {
		position: relative;
		flex: none;
		overflow: hidden;
	}
	.content {
		position: absolute;
		top: 0;
		left: 0;
		transform-origin: top left;
	}
	p {
		max-width: 40ch;
		padding: 24px;
		text-align: center;
	}
</style>
