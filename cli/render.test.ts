import { describe, expect, it, vi } from 'vitest';

// Risk (B-12): the render timeout must bound every synchronous stage of a
// render, not only the Marked parse. A real timeout cannot show which stage
// ran outside the limit without a slow and flaky wall-clock test, so the
// wiki link pass records whether it runs inside the bounded call.
let inside = false;
const outsideStages: string[] = [];

vi.mock('../src/lib/wiki-links', async (importActual) => {
	const actual = await importActual<typeof import('../src/lib/wiki-links')>();
	return {
		...actual,
		preprocessWikiLinks: (source: string) => {
			if (!inside) outsideStages.push('wiki-links');
			return actual.preprocessWikiLinks(source);
		}
	};
});

const { renderMarkdownToHtml } = await import('./render');

function boundedRun<T>(work: () => T): T {
	inside = true;
	try {
		return work();
	} finally {
		inside = false;
	}
}

describe('render timeout', () => {
	it('runs the synchronous stages inside the bounded call', async () => {
		outsideStages.length = 0;
		const rendered = await renderMarkdownToHtml(
			'---\ntitle: T\nauthor: A\n---\n# Body\n\n[[Other]]\n',
			{
				runSync: boundedRun
			}
		);
		expect(rendered.html).toContain('<h1');
		expect(rendered.html).toContain('mdsh-frontmatter');
		expect(outsideStages).toEqual([]);
	});
});

// Risk (B-13): with --lang fr, the remote image placeholder is the only
// generated text in the body. It must follow the document language.
describe('remote image placeholder', () => {
	const note =
		'![pixel](https://tracker.example/pixel.png)\n\n![](https://tracker.example/a.png)\n';

	it('uses French text for a French document', async () => {
		const rendered = await renderMarkdownToHtml(note, { lang: 'fr' });
		expect(rendered.html).toContain('>Image distante non chargée : pixel</span>');
		expect(rendered.html).toContain('>Image distante non chargée</span>');
		const regional = await renderMarkdownToHtml(note, { lang: 'fr-CA' });
		expect(regional.html).toContain('>Image distante non chargée : pixel</span>');
	});

	it('keeps English text by default and for other languages', async () => {
		for (const lang of [undefined, 'en', 'de']) {
			const rendered = await renderMarkdownToHtml(note, lang ? { lang } : {});
			expect(rendered.html).toContain('>Remote image not loaded: pixel</span>');
		}
	});
});
