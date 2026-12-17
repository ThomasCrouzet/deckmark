import { describe, expect, it } from 'vitest';
import { deriveMetadata, hasMalformedFrontmatter } from './metadata-derive';

function derive(frontmatter: string) {
	return deriveMetadata({
		name: 'note.md',
		content: `---\n${frontmatter}\n---\n\n# Body\n`,
		isNote: true
	});
}

describe('YAML quote syntax in front matter', () => {
	it.each([
		["title: L'été", "L'été"],
		['title: 5" screen', '5" screen'],
		["title: 'L''été'", "L'été"],
		['title: "5\\" screen"', '5" screen']
	])('accepts %s', (frontmatter, title) => {
		expect(hasMalformedFrontmatter(`---\n${frontmatter}\n---\n`)).toBe(false);
		const metadata = derive(frontmatter);
		expect(metadata.title).toBe(title);
		expect(metadata.documentTitle).toBe(title);
	});

	it('accepts plain and quoted flow values with quotes', () => {
		const frontmatter = `tags: [L'été, 5" screen, 'L''hiver', "5\\" écran"]`;
		expect(hasMalformedFrontmatter(`---\n${frontmatter}\n---\n`)).toBe(false);
		expect(derive(frontmatter).tags).toEqual(["L'été", '5" screen', "L'hiver", '5" écran']);
	});

	it('closes a double-quoted value after an escaped backslash', () => {
		const frontmatter = 'title: "5\\\\"\ntags: ["6\\\\"]';
		expect(hasMalformedFrontmatter(`---\n${frontmatter}\n---\n`)).toBe(false);
		expect(derive(frontmatter).title).toBe('5\\');
		expect(derive(frontmatter).tags).toEqual(['6\\']);
	});

	it.each([['"a: b": value'], ["'k': v"], ['"title": "Titre: un"']])(
		'accepts a quoted mapping key %s',
		(frontmatter) => {
			expect(hasMalformedFrontmatter(`---\n${frontmatter}\n---\n`)).toBe(false);
			expect(hasMalformedFrontmatter(`---\ntitle: [unclosed\n${frontmatter}\n---\n`)).toBe(true);
		}
	);

	it('keeps malformed front matter invalid', () => {
		expect(hasMalformedFrontmatter('---\ntitle: [unclosed\ntags: : :\n---\n')).toBe(true);
		expect(derive('title: [unclosed\ntags: : :').title).toBe('note');
		expect(hasMalformedFrontmatter("---\ntitle: 'unterminated\n---\n")).toBe(true);
	});
});
