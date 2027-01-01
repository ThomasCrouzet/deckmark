// Reading-view marks on the mounted article: broken wiki links, images that do
// not show, and tables that are wider than the column. Each function is safe to
// call again on the same article. The exported HTML does not get these marks.

import { t, type MessageKey } from '#lib/i18n/index.js';
import { decodeWikiTarget } from '../wiki-links';

export function markWikiLinks(
	article: HTMLElement,
	isMissing: (target: string) => boolean,
	descriptionId: string
): void {
	for (const link of article.querySelectorAll<HTMLAnchorElement>('a.wiki-link[data-mdsh-wiki]')) {
		const missing = isMissing(decodeWikiTarget(link.dataset.mdshWiki!));
		link.classList.toggle('wiki-link-missing', missing);
		if (missing) {
			link.setAttribute('aria-describedby', descriptionId);
			link.title = t('read.wikiLinkMissing');
		} else if (link.getAttribute('aria-describedby') === descriptionId) {
			link.removeAttribute('aria-describedby');
			link.removeAttribute('title');
		}
	}
}
