<script lang="ts">
	import { t } from '#lib/i18n/index.js';
	import { formatClock } from './session.svelte';

	let { elapsed, durationMinutes }: { elapsed: number; durationMinutes?: number | undefined } =
		$props();
	const seconds = $derived(
		durationMinutes === undefined ? elapsed : durationMinutes * 60 - elapsed
	);
	const label = $derived(
		durationMinutes === undefined
			? t('slides.elapsed')
			: seconds < 0
				? t('slides.overtime')
				: t('slides.remaining')
	);
</script>

<span
	class="present-timer"
	class:overtime={seconds < 0}
	role="timer"
	aria-label={label}
	title={label}
>
	{formatClock(seconds)}
</span>

<style>
	.present-timer {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-family: var(--font-mono);
		font-size: 13px;
		font-variant-numeric: tabular-nums;
		color: var(--color-ink);
		white-space: nowrap;
	}
	.overtime {
		color: var(--color-danger);
		font-weight: 600;
	}
</style>
