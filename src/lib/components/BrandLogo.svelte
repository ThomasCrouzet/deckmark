<script lang="ts">
	import { asset } from '$app/paths';
	import { t } from '#lib/i18n/index.js';

	// 'logo': the full word mark. 'symbol': the Relay mark only, at `size`
	// pixels high (op/common.jsx Relay). The product name then follows as text.
	// `label`: the symbol is an image with the product name, not decoration.
	let {
		variant = 'logo',
		size = 16,
		label = false
	}: { variant?: 'logo' | 'symbol'; size?: number; label?: boolean } = $props();
</script>

{#if variant === 'symbol'}
	<span
		class="brand-symbol"
		style:height={`${size}px`}
		role={label ? 'img' : undefined}
		aria-label={label ? t('brand.name') : undefined}
		aria-hidden={label ? undefined : 'true'}
	>
		<img class="brand-logo-dark" src={asset('brand/symbol-dark.svg')} alt="" />
		<img class="brand-logo-light" src={asset('brand/symbol-light.svg')} alt="" />
	</span>
{:else}
	<span class="brand-logo" role="img" aria-label={t('brand.name')}>
		<img class="brand-logo-dark" src={asset('brand/logo-dark.svg')} alt="" aria-hidden="true" />

		<img class="brand-logo-light" src={asset('brand/logo-light.svg')} alt="" aria-hidden="true" />
	</span>
{/if}

<style>
	.brand-logo {
		display: block;
		width: 100%;
		max-width: 100%;
	}

	img {
		display: block;
		width: 100%;
		height: auto;
	}

	.brand-symbol {
		display: inline-flex;
		flex: none;
		aspect-ratio: 96 / 64;
	}
	.brand-symbol img {
		width: auto;
		height: 100%;
	}

	.brand-logo-light {
		display: none;
	}

	/* The app resolves light, dark, and system preferences on the root element. */
	:global(:root[data-theme='light']) .brand-logo-dark {
		display: none;
	}

	:global(:root[data-theme='light']) .brand-logo-light {
		display: block;
	}
</style>
