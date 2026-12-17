<script lang="ts">
	import { onMount } from 'svelte';
	import '../app.css';
	import { t } from '#lib/i18n/index.js';
	import { pwaInstall } from '#lib/pwa-install.svelte.js';

	let { children } = $props();

	// Publish the available-touch capability once for the whole document.
	// `any-pointer` keeps touch sizing on a hybrid device whose primary
	// pointer is a trackpad or mouse. The attribute lets the shared CSS and
	// the component styles agree on one policy.
	onMount(() => {
		// §714 - Remove the static home state that `app.html` serves once the app
		// mounts, so the page never shows two headings or two link lists. The
		// shell remains when JavaScript is off.
		document.getElementById('seo-shell')?.remove();
		const cleanups: Array<() => void> = [];
		if (typeof window.matchMedia === 'function') {
			const query = window.matchMedia('(any-pointer: coarse)');
			const update = () => {
				if (query.matches) document.documentElement.dataset.touchCapable = 'true';
				else delete document.documentElement.dataset.touchCapable;
			};
			update();
			query.addEventListener('change', update);
			cleanups.push(() => query.removeEventListener('change', update));
		}
		cleanups.push(pwaInstall.init());
		// Publish the keyboard inset of the visual viewport so focus controls and
		// editor carets stay above the software keyboard.
		const viewport = window.visualViewport;
		if (viewport) {
			const updateInset = () => {
				const inset = Math.max(
					0,
					Math.round(window.innerHeight - viewport.height - viewport.offsetTop)
				);
				document.documentElement.style.setProperty('--mdsh-keyboard-inset', `${inset}px`);
			};
			updateInset();
			viewport.addEventListener('resize', updateInset);
			viewport.addEventListener('scroll', updateInset);
			window.addEventListener('resize', updateInset);
			cleanups.push(() => {
				viewport.removeEventListener('resize', updateInset);
				viewport.removeEventListener('scroll', updateInset);
				window.removeEventListener('resize', updateInset);
				document.documentElement.style.removeProperty('--mdsh-keyboard-inset');
			});
		}
		return () => {
			for (const cleanup of cleanups) cleanup();
		};
	});
</script>

<!-- Reactive skip link (i18n): replaces the hardcoded one in app.html so it
     follows the locale. Remains the first focusable element on the page. -->
<a href="#main" class="skip-link">{t('common.skipToContent')}</a>
{@render children()}
