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

type ImageState = 'blocked' | 'missing' | 'failed';

const IMAGE_TITLES: Record<ImageState, MessageKey> = {
	blocked: 'read.imageBlocked',
	missing: 'read.imageMissing',
	failed: 'read.imageFailed'
};

export interface ImageStateOptions {
	/** Sources that a load action could not read. */
	failed: ReadonlySet<string>;
	busy: boolean;
	load: (source: string) => void;
}

const REMOTE_SOURCE = /^(?:https?:)?\/\//i;

function addState(image: HTMLImageElement, state: ImageState, options: ImageStateOptions): void {
	const anchor = image.closest('a, picture') ?? image;
	const source = image.getAttribute('data-mdsh-remote-src');
	const box = document.createElement('span');
	box.className = 'mdsh-image-state';
	box.dataset.state = state;
	const title = document.createElement('strong');
	title.textContent = t(IMAGE_TITLES[state]);
	box.append(title);
	const detail = image.alt || source;
	if (detail) {
		const text = document.createElement('span');
		text.textContent = detail;
		box.append(text);
	}
	if (source && REMOTE_SOURCE.test(source)) {
		const button = document.createElement('button');
		button.type = 'button';
		button.disabled = options.busy;
		button.textContent = t('read.imageLoad');
		button.onclick = (event) => {
			event.preventDefault();
			options.load(source);
		};
		box.append(button);
	}
	image.classList.add('mdsh-image-replaced');
	anchor.after(box);
}

function imageState(
	image: HTMLImageElement,
	failed: ReadonlySet<string>
): ImageState | 'load' | null {
	const remote = image.getAttribute('data-mdsh-remote-src');
	if (remote !== null) {
		if (failed.has(remote)) return 'failed';
		// A path that stays after the project lookup names no available file.
		return REMOTE_SOURCE.test(remote) ? 'blocked' : 'missing';
	}
	if (image.hasAttribute('data-mdsh-media-src')) return 'failed';
	if (!image.getAttribute('src')) {
		return image.hasAttribute('data-mdsh-remote-srcset') ? 'blocked' : 'missing';
	}
	return image.complete && image.naturalWidth === 0 ? 'load' : null;
}

export function markImages(article: HTMLElement, options: ImageStateOptions): void {
	for (const box of article.querySelectorAll('.mdsh-image-state')) box.remove();
	for (const image of article.querySelectorAll('img')) {
		image.classList.remove('mdsh-image-replaced');
		const state = imageState(image, options.failed);
		if (state === null) continue;
		if (state !== 'load') {
			addState(image, state, options);
			continue;
		}
		// An image with no intrinsic size is complete too. Only a decode error counts.
		void image.decode().catch(() => markBrokenImage(image, options));
	}
}

/** Call for an image that reports a load error. */
export function markBrokenImage(image: HTMLImageElement, options: ImageStateOptions): void {
	if (!image.isConnected || image.classList.contains('mdsh-image-replaced')) return;
	if (image.getAttribute('src')) addState(image, 'failed', options);
}

/** A string this long, such as a URL or a hash, can break inside a cell. */
const LONG_STRING = /\S{25,}/;

/** A table that keeps its words whole but exceeds the column scrolls on its own. */
export function fitTables(article: HTMLElement): void {
	for (const table of article.querySelectorAll('table')) {
		for (const node of table.querySelectorAll('a, code')) {
			if (LONG_STRING.test(node.textContent ?? '')) node.classList.add('mdsh-breakable');
		}
		table.classList.remove('mdsh-table-wide');
		table.removeAttribute('tabindex');
		const parent = table.parentElement!;
		const style = getComputedStyle(parent);
		const room =
			parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
		if (table.offsetWidth > room + 1) {
			table.classList.add('mdsh-table-wide');
			table.tabIndex = 0;
		}
	}
}
