<script lang="ts">
	import { resolve } from '$app/paths';
	import { t } from '#lib/i18n/index.js';
</script>

<section class="error-page" aria-labelledby="error-title">
	<h1 id="error-title">{t('error.title')}</h1>
	<p class="error-message">{t('error.message')}</p>
	<a class="error-back" href={resolve('/')}>{t('error.backHome')}</a>
</section>

<style>
	.error-page {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.75rem;
		max-width: 32rem;
		margin: 0 auto;
		padding: 4rem 1.5rem;
		color: inherit;
	}

	.error-page h1 {
		margin: 0;
		font-size: 1.75rem;
		line-height: 1.2;
	}

	.error-message {
		margin: 0;
		opacity: 0.85;
	}

	.error-back {
		margin-top: 0.75rem;
		min-height: 44px;
		display: inline-flex;
		align-items: center;
		padding: 0 1rem;
		border-radius: 0.5rem;
		border: 1px solid currentColor;
		color: inherit;
		text-decoration: none;
	}

	.error-back:focus-visible {
		outline: 2px solid currentColor;
		outline-offset: 2px;
	}
</style>
