import { describe, expect, it } from 'vitest';
import {
	buildDocsSite,
	DocsSiteExportError,
	planDocsSite,
	resolveSiteDestination,
	serializeDocsSiteReport,
	type DocsSiteExportInput
} from './docs-site-export';

const PNG_BYTES = Uint8Array.from(
	atob(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
	),
	(character) => character.charCodeAt(0)
);

function source(overrides: Partial<DocsSiteExportInput> = {}): DocsSiteExportInput {
	return {
		name: 'Project handbook',
		documents: [
			{ id: 'home', relativePath: 'README.md', content: '# Home\n\nWelcome.\n' },
			{
				id: 'guide',
				relativePath: 'notes/guide.md',
				content: '# Guide\n\n## Install\n\n[Home](../README.md#home)\n'
			}
		],
		assets: [{ path: 'assets/logo.png', mime: 'image/png', data: PNG_BYTES }],
		locale: 'en',
		...overrides
	};
}

function text(result: Awaited<ReturnType<typeof buildDocsSite>>, path: string): string {
	const file = result.files.find((entry) => entry.path === path);
	if (!file) throw new Error(`Missing file ${path}`);
	return new TextDecoder().decode(file.data);
}

describe('documentation site plan', () => {
	it('maps nested documents to predictable page paths with stable ordering', () => {
		const plan = planDocsSite(
			source({
				documents: [
					{ id: 'b', relativePath: 'notes/guide.md', content: '# Guide\n' },
					{ id: 'a', relativePath: 'README.md', content: '# Home\n' },
					{ id: 'c', relativePath: 'notes/index.md', content: '# Notes\n' }
				]
			})
		);

		expect(plan.pages.map((page) => [page.sourcePath, page.outputPath])).toEqual([
			['README.md', 'index.html'],
			['notes/guide.md', 'notes/guide.html'],
			['notes/index.md', 'notes/index.html']
		]);
		expect(
			plan.assets.map(({ sourcePath, outputPath, mime }) => ({ sourcePath, outputPath, mime }))
		).toEqual([
			{ sourcePath: 'assets/logo.png', outputPath: 'assets/logo.png', mime: 'image/png' }
		]);
	});

	it('rewrites nested links, anchors, and local assets from the page location', () => {
		const plan = planDocsSite(
			source({
				documents: [
					{ id: 'home', relativePath: 'README.md', content: '# Home\n\n## Install\n' },
					{
						id: 'guide',
						relativePath: 'notes/guide.md',
						content:
							'# Guide\n\n[Home](../README.md#install)\n\n[Details](details.md#api)\n\n![Logo](../assets/logo.png)\n'
					},
					{ id: 'details', relativePath: 'notes/details.md', content: '# Details\n\n## API\n' }
				]
			})
		);

		expect(resolveSiteDestination(plan, 'notes/guide.md', '../README.md#install')).toMatchObject({
			kind: 'page',
			outputPath: 'index.html',
			href: '../index.html#install'
		});
		expect(resolveSiteDestination(plan, 'notes/guide.md', 'details.md#api')).toMatchObject({
			kind: 'page',
			outputPath: 'notes/details.html',
			href: 'details.html#api'
		});
		expect(resolveSiteDestination(plan, 'notes/guide.md', '../assets/logo.png')).toMatchObject({
			kind: 'asset',
			outputPath: 'assets/logo.png',
			href: '../assets/logo.png'
		});
		expect(resolveSiteDestination(plan, 'notes/guide.md', '#local')).toMatchObject({
			kind: 'fragment',
			href: '#local'
		});
	});

	it('reports missing assets, external assets, and missing anchors before writing', () => {
		const plan = planDocsSite(
			source({
				documents: [
					{
						id: 'home',
						relativePath: 'README.md',
						content: [
							'# Home',
							'',
							'![Missing](assets/missing.png)',
							'',
							'![Remote](https://example.org/figure.png)',
							'',
							'[Missing anchor](#absent)',
							''
						].join('\n')
					}
				]
			})
		);

		expect(plan.issues).toMatchObject([
			{
				code: 'image-missing',
				severity: 'error',
				path: 'README.md',
				target: 'assets/missing.png'
			},
			{
				code: 'anchor-missing',
				severity: 'warning',
				path: 'README.md',
				target: '#absent'
			},
			{
				code: 'image-external',
				severity: 'warning',
				path: 'README.md',
				target: 'https://example.org/figure.png'
			}
		]);
	});

	it('resolves wiki links and reports an ambiguous target', () => {
		const plan = planDocsSite(
			source({
				documents: [
					{ id: 'home', relativePath: 'README.md', content: '# Home\n\n[[Guide]]\n' },
					{ id: 'one', relativePath: 'notes/guide.md', content: '# Guide\n' },
					{ id: 'two', relativePath: 'archive/guide.md', content: '# Guide two\n' }
				]
			})
		);

		expect(plan.issues).toMatchObject([
			{
				code: 'link-ambiguous',
				severity: 'error',
				path: 'README.md',
				target: 'Guide'
			}
		]);
	});
});

describe('documentation site output', () => {
	it('escapes metadata and page content and produces deterministic entries', async () => {
		const input = source({
			name: '<img src=x onerror=alert(1)>',
			documents: [
				{
					id: 'home',
					relativePath: 'README.md',
					content: '---\ntitle: <script>alert(1)</script>\n---\n# Safe & sound\n'
				}
			],
			assets: []
		});
		const before = JSON.stringify(input);
		const first = await buildDocsSite(input);
		const second = await buildDocsSite(input);

		expect(first.files.map((file) => file.path)).toEqual([
			'.nojekyll',
			'_mdsh/search-index.js',
			'_mdsh/site.css',
			'_mdsh/site.js',
			'index.html'
		]);
		expect(first.files.map((file) => [file.path, Array.from(file.data)])).toEqual(
			second.files.map((file) => [file.path, Array.from(file.data)])
		);
		expect(new Uint8Array(await new Response(first.blob).arrayBuffer())).toEqual(
			new Uint8Array(await new Response(second.blob).arrayBuffer())
		);
		expect(serializeDocsSiteReport(first.report)).toBe(serializeDocsSiteReport(second.report));
		expect(JSON.stringify(input)).toBe(before);

		const index = text(first, 'index.html');
		expect(index).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
		expect(index).not.toContain('<script>alert(1)</script>');
		expect(index).toContain('&lt;img src=x onerror=alert(1)&gt;');
		expect(index).toContain('Safe &amp; sound');
		// The page loads external search and theme files, so the CSP permits
		// scripts from the site origin only and keeps no inline script escape.
		const csp = index.match(/Content-Security-Policy" content="([^"]+)"/)?.[1] ?? '';
		expect(csp).toContain("script-src 'self'");
		expect(csp.match(/script-src[^;]*/)?.[0]).not.toContain('unsafe-inline');
		expect(index).toContain('<script src="_mdsh/search-index.js" defer></script>');
		expect(index).toContain('<script src="_mdsh/site.js" defer></script>');
		expect(index).toContain('data-site-theme');
	});

	it('blocks remote image sources but keeps the page usable', async () => {
		const result = await buildDocsSite(
			source({
				documents: [
					{
						id: 'home',
						relativePath: 'README.md',
						content: '# Home\n\n![Remote](https://example.org/figure.png)\n'
					}
				]
			})
		);

		const index = text(result, 'index.html');
		expect(index).not.toMatch(/\ssrc="https:\/\/example\.org\/figure\.png"/);
		expect(index).toContain('data-mdsh-remote-src="https://example.org/figure.png"');
		expect(index).toContain('alt="Remote"');
		expect(result.report.issues).toMatchObject([
			{ code: 'image-external', severity: 'warning', target: 'https://example.org/figure.png' }
		]);
	});

	it('reports a missing image that an inline SVG references', async () => {
		await expect(
			buildDocsSite(
				source({
					documents: [
						{
							id: 'home',
							relativePath: 'README.md',
							content:
								'# Home\n\n<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><image href="assets/missing.png" width="8" height="8"/></svg>\n'
						}
					]
				})
			)
		).rejects.toMatchObject({
			name: 'DocsSiteExportError',
			report: {
				summary: { errors: 1 },
				issues: [{ code: 'image-missing', severity: 'error', target: 'assets/missing.png' }]
			}
		});
	});

	it('reports an inline SVG image once when href and xlink:href repeat the source', async () => {
		const failure = await buildDocsSite(
			source({
				documents: [
					{
						id: 'home',
						relativePath: 'README.md',
						content:
							'# Home\n\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="8" height="8"><image href="assets/missing.png" xlink:href="assets/missing.png" width="8" height="8"/></svg>\n'
					}
				]
			})
		).catch((error: unknown) => error);
		expect(failure).toBeInstanceOf(DocsSiteExportError);
		expect((failure as DocsSiteExportError).report.issues).toEqual([
			expect.objectContaining({ code: 'image-missing', target: 'assets/missing.png' })
		]);
	});

	it('words an inline SVG image outside the project as the plan does', async () => {
		const failure = await buildDocsSite(
			source({
				documents: [
					{
						id: 'home',
						relativePath: 'README.md',
						content:
							'# Home\n\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="8" height="8"><image href="assets/%E0.png" width="8" height="8"/></svg>\n'
					}
				]
			})
		).catch((error: unknown) => error);
		expect(failure).toBeInstanceOf(DocsSiteExportError);
		expect((failure as DocsSiteExportError).report.issues).toEqual([
			expect.objectContaining({
				code: 'image-missing',
				target: 'assets/%E0.png',
				message: '"assets/%E0.png" is outside the project.'
			})
		]);
	});

	it('removes an inline SVG image with another scheme without blocking the export', async () => {
		const result = await buildDocsSite(
			source({
				documents: [
					{
						id: 'home',
						relativePath: 'README.md',
						content:
							'# Home\n\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="8" height="8"><image href="file:///etc/logo.png" width="8" height="8"/></svg>\n'
					}
				]
			})
		);
		const page = new TextDecoder().decode(
			result.files.find((file) => file.path === 'index.html')!.data
		);
		expect(page).not.toContain('file:///etc/logo.png');
		expect(result.report.summary.errors).toBe(0);
	});

	it('keeps a resolved inline SVG image', async () => {
		const result = await buildDocsSite(
			source({
				documents: [
					{
						id: 'home',
						relativePath: 'README.md',
						content:
							'# Home\n\n<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><image href="assets/logo.png" width="8" height="8"/></svg>\n'
					}
				]
			})
		);
		expect(text(result, 'index.html')).toMatch(/<image[^>]+href="assets\/logo\.png"/);
		expect(result.report.issues).toEqual([]);
	});

	it('stops before ZIP creation when a local resource is missing', async () => {
		await expect(
			buildDocsSite(
				source({
					documents: [
						{
							id: 'home',
							relativePath: 'README.md',
							content: '# Home\n\n![Missing](assets/missing.png)\n'
						}
					]
				})
			)
		).rejects.toMatchObject({
			name: 'DocsSiteExportError',
			report: {
				schema: 'mdsh-docs-site/1',
				summary: { errors: 1, warnings: 0 }
			}
		});

		try {
			await buildDocsSite(
				source({
					documents: [
						{
							id: 'home',
							relativePath: 'README.md',
							content: '# Home\n\n![Missing](assets/missing.png)\n'
						}
					]
				})
			);
		} catch (error) {
			expect(error).toBeInstanceOf(DocsSiteExportError);
		}
	});

	it('sanitizes published SVG assets without changing the private bytes', async () => {
		const raw = new TextEncoder().encode(
			'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><rect width="4" height="4"/></svg>'
		);
		const result = await buildDocsSite(
			source({ assets: [{ path: 'assets/logo.svg', mime: 'image/svg+xml', data: raw }] })
		);
		const published = text(result, 'assets/logo.svg');
		expect(published).not.toContain('onload');
		expect(published).not.toContain('<script');
		expect(published).toContain('<rect');
		expect(new TextDecoder().decode(raw)).toContain('onload');
	});

	it('sanitizes a code document published at an SVG path', async () => {
		const raw =
			'<svg xmlns="http://www.w3.org/2000/svg" onload="window.__svgTestMarker=1"><script>window.__svgTestMarker=2</script><rect width="4" height="4"/></svg>';
		const result = await buildDocsSite(
			source({
				documents: [
					{
						id: 'home',
						relativePath: 'README.md',
						content: '# Home\n\n[Vector](assets/vector.svg)\n'
					},
					{
						id: 'vector',
						relativePath: 'assets/vector.svg',
						kind: 'code',
						mime: 'text/plain',
						content: raw
					}
				]
			})
		);
		const published = text(result, 'assets/vector.svg');
		expect(published).not.toContain('onload');
		expect(published).not.toContain('<script');
		expect(published).toContain('<rect');
		expect(result.report.assets).toContainEqual({
			source: 'assets/vector.svg',
			path: 'assets/vector.svg'
		});
	});

	it('rejects a code document at an SVG path that is not a safe standalone SVG', async () => {
		await expect(
			buildDocsSite(
				source({
					documents: [
						{ id: 'home', relativePath: 'README.md', content: '# Home\n' },
						{
							id: 'vector',
							relativePath: 'assets/vector.svg',
							kind: 'code',
							content: 'not an SVG document'
						}
					]
				})
			)
		).rejects.toMatchObject({
			name: 'DocsSiteExportError',
			report: {
				issues: expect.arrayContaining([
					expect.objectContaining({
						code: 'asset-unsafe',
						severity: 'error',
						path: 'assets/vector.svg'
					})
				])
			}
		});
	});

	it('avoids an internal directory that is an existing user asset directory', () => {
		const plan = planDocsSite(
			source({
				assets: [{ path: '_mdsh/data.png', mime: 'image/png', data: PNG_BYTES }]
			})
		);

		expect(plan.assets.map((asset) => asset.outputPath)).toEqual(['_mdsh/data.png']);
		expect(plan.internal.directory).not.toBe('_mdsh');
		expect(plan.internal.stylesheet.startsWith('_mdsh/')).toBe(false);
	});

	it('publishes a file without an inert extension under a .txt name', () => {
		const plan = planDocsSite(
			source({
				assets: [{ path: '_mdsh', mime: 'application/octet-stream', data: Uint8Array.of(1, 2, 3) }]
			})
		);

		expect(plan.assets.map((asset) => asset.outputPath)).toEqual(['_mdsh.txt']);
		expect(plan.assets[0]?.mime).toBe('text/plain;charset=utf-8');
	});

	it('allocates a deterministic suffix around case-folded files and descendants', () => {
		const plan = planDocsSite(
			source({
				assets: [
					{ path: '_MDSH/first.png', mime: 'image/png', data: PNG_BYTES },
					{
						path: '_mdsh-2/nested.png',
						mime: 'image/png',
						data: PNG_BYTES
					}
				]
			})
		);

		expect(plan.internal.directory).toBe('_mdsh-3');
		expect(plan.assets.map((asset) => asset.outputPath)).toEqual([
			'_MDSH/first.png',
			'_mdsh-2/nested.png'
		]);
	});

	it('rejects files and directories that share one output path', () => {
		expect(() =>
			planDocsSite(
				source({
					assets: [
						{ path: 'assets.png', mime: 'image/png', data: PNG_BYTES },
						{ path: 'assets.png/logo.png', mime: 'image/png', data: PNG_BYTES }
					]
				})
			)
		).toThrow(/output path collision/i);
	});

	it('decodes percent-escaped fragments once before comparing anchors', () => {
		const plan = planDocsSite(
			source({
				documents: [
					{
						id: 'home',
						relativePath: 'README.md',
						content: [
							'# Home',
							'',
							'## Install Guide',
							'',
							'[Same](#install%2Dguide)',
							'',
							'[Cross](guide.md#install%2Dguide)',
							'',
							'[Absent](guide.md#missing%2Danchor)',
							'',
							'[Twice](guide.md#install%252Dguide)',
							'',
							'[Malformed](#install%ZZguide)',
							''
						].join('\n')
					},
					{
						id: 'guide',
						relativePath: 'guide.md',
						content: '# Guide\n\n## Install Guide\n'
					}
				]
			})
		);

		const anchors = plan.issues
			.filter((entry) => entry.code === 'anchor-missing')
			.map((entry) => [entry.target, entry.message]);
		expect(anchors).toEqual([
			['#install%ZZguide', 'Missing anchor "install%ZZguide".'],
			['guide.md#install%252Dguide', 'Missing anchor "install%2Dguide".'],
			['guide.md#missing%2Danchor', 'Missing anchor "missing-anchor".']
		]);
	});

	it('resolves an encoded fragment to a duplicated heading slug', () => {
		const plan = planDocsSite(
			source({
				documents: [
					{
						id: 'home',
						relativePath: 'README.md',
						content: '# Home\n\n## Install\n\n## Install\n\n[Jump](#install%2D2)\n'
					}
				]
			})
		);

		expect(plan.issues).toEqual([]);
	});

	it('reports one warning for a cross-page encoded anchor and keeps the authored href', async () => {
		const result = await buildDocsSite(
			source({
				documents: [
					{
						id: 'home',
						relativePath: 'README.md',
						content: [
							'# Home',
							'',
							'## Install Guide',
							'',
							'[Same](#install%2Dguide)',
							'',
							'[Cross](notes/guide.md#install%2Dguide)',
							'',
							'[Absent](notes/guide.md#missing%2Danchor)',
							''
						].join('\n')
					},
					{
						id: 'guide',
						relativePath: 'notes/guide.md',
						content: '# Guide\n\n## Install Guide\n'
					}
				]
			})
		);

		const anchors = result.report.issues.filter((entry) => entry.code === 'anchor-missing');
		expect(anchors).toHaveLength(1);
		expect(anchors[0]?.target).toBe('notes/guide.md#missing%2Danchor');
		expect(anchors[0]?.message).toBe('Missing anchor "missing-anchor".');
		const home = text(result, 'index.html');
		expect(home).toContain('href="#install%2Dguide"');
		expect(home).toContain('href="notes/guide.html#install%2Dguide"');
	});

	it('stops before ZIP creation when the signal is cancelled', async () => {
		const controller = new AbortController();
		controller.abort();
		await expect(buildDocsSite(source(), { signal: controller.signal })).rejects.toMatchObject({
			name: 'AbortError'
		});
	});

	it('omits the search index when the option is off', async () => {
		const result = await buildDocsSite(source({ includeSearchIndex: false }));
		expect(result.files.map((file) => file.path)).toEqual([
			'.nojekyll',
			'_mdsh/site.css',
			'_mdsh/site.js',
			'assets/logo.png',
			'index.html',
			'notes/guide.html'
		]);
		expect(text(result, 'index.html')).not.toContain('data-site-search');
		expect(result.report.summary.searchIndex).toBe(false);
	});
});

describe('documentation site footnote links', () => {
	// The browser report shows a count only, so it cannot name an unchecked link.
	it('checks a link that only has the class of a footnote link', async () => {
		const codes = async (backref: string, ref: string) => {
			const content = [
				'# Home',
				'',
				`Text[^1] <a class="${backref}" href="missing.md">gone</a>`,
				`<sup class="${ref}"><a href="../../outside.md">out</a></sup>`,
				'',
				'[^1]: Note.',
				''
			].join('\n');
			const error = await buildDocsSite(
				source({ documents: [{ id: 'home', relativePath: 'README.md', content }] })
			).catch((failure: unknown) => failure);
			expect(error).toBeInstanceOf(DocsSiteExportError);
			return (error as DocsSiteExportError).report.issues.map((issue) => issue.code);
		};
		const plain = await codes('plain', 'plain');
		expect(plain).toHaveLength(2);
		expect(await codes('footnote-backref', 'footnote-ref')).toEqual(plain);
	});
});
