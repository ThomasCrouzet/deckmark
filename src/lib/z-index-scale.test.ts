import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Values in use before the named scale replaced the component literals.
// Each token keeps its original level so the paint order stays the same.
const EXPECTED_Z_TOKENS = {
	'--z-behind': '-1',
	'--z-base': '0',
	'--z-raised': '1',
	'--z-float': '5',
	'--z-control': '10',
	'--z-sticky': '15',
	'--z-menu': '20',
	'--z-overlay': '30',
	'--z-drawer': '40',
	'--z-dialog': '50',
	'--z-presenting': '55',
	'--z-dialog-raised': '60',
	'--z-dialog-top': '70',
	'--z-focus': '75',
	'--z-alert': '80',
	'--z-prompt': '90',
	'--z-toast': '100',
	'--z-slide-error': '1000',
	'--z-skip-link': '9999'
} as const;

const SOURCE_EXTENSIONS = /\.(svelte|css|ts)$/;
const STANDALONE_STYLESHEETS = [
	'src/lib/presentation/export.ts',
	'src/lib/services/docs-site-render.ts'
];

function sourceFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return sourceFiles(path);
		return SOURCE_EXTENSIONS.test(entry.name) && !/\.(test|spec)\.ts$/.test(entry.name)
			? [path]
			: [];
	});
}

const files = sourceFiles('src');
const appCss = readFileSync('src/app.css', 'utf8');
const appRoot = [...appCss.matchAll(/:root\s*\{([\s\S]*?)\}/g)].map((match) => match[1]).join('\n');
const appTokens = Object.fromEntries(
	[...appRoot.matchAll(/(--z-[a-z-]+)\s*:\s*(-?\d+)\s*;/g)].map((match) => [match[1], match[2]])
);

describe('z-index scale', () => {
	it('keeps the baseline layer order as named custom properties', () => {
		expect(appTokens).toEqual(EXPECTED_Z_TOKENS);
		const levels = Object.values(EXPECTED_Z_TOKENS).map(Number);
		expect(levels).toEqual([...levels].sort((a, b) => a - b));
		expect(new Set(levels).size).toBe(levels.length);
	});

	it('replaces z-index literals and numeric Tailwind z utilities with tokens', () => {
		const failures: string[] = [];
		for (const file of files) {
			const text = readFileSync(file, 'utf8');
			for (const match of text.matchAll(/z-index\s*:\s*([^;}'"`]+)/g)) {
				const value = match[1]!.trim();
				if (!/^var\(--z-[a-z-]+\)$/.test(value)) {
					failures.push(`${file}: z-index: ${value}`);
				}
			}
			for (const match of text.matchAll(
				/\bz-(?:0|10|20|30|40|50|60|70|80|90|100)\b|\bz-\[\d+\]/g
			)) {
				failures.push(`${file}: ${match[0]}`);
			}
			for (const match of text.matchAll(/z-\[var\((--z-[a-z-]+)\)\]/g)) {
				if (!(match[1]! in EXPECTED_Z_TOKENS)) {
					failures.push(`${file}: unknown ${match[1]}`);
				}
			}
		}
		expect(failures).toEqual([]);
	});

	it('defines tokens in standalone stylesheets that do not load app.css', () => {
		for (const file of STANDALONE_STYLESHEETS) {
			const text = readFileSync(file, 'utf8');
			for (const match of text.matchAll(/var\((--z-[a-z-]+)\)/g)) {
				expect(text, `${file} defines ${match[1]}`).toMatch(
					new RegExp(`${match[1]}\\s*:\\s*-?\\d+\\s*;`)
				);
			}
		}
	});
});
