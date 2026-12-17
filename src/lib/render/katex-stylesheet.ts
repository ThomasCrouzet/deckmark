import { asset } from '$app/paths';
import { browser } from '$app/env';

export const KATEX_CSS_SELECTOR = 'link[data-mdsh-katex]';

/** Adds the single static KaTeX stylesheet when it is not mounted yet. */
export function ensureKatexCss(): void {
	if (!browser || document.querySelector(KATEX_CSS_SELECTOR)) return;
	const link = document.createElement('link');
	link.rel = 'stylesheet';
	link.href = asset('/katex/katex.min.css' as Parameters<typeof asset>[0]);
	link.dataset.mdshKatex = '';
	document.head.appendChild(link);
}
