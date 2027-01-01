import { describe, it, expect } from 'vitest';
import { detectLocale, interpolate } from './locale';
import { en } from './messages/en';
import { fr } from './messages/fr';
import { slidesEn } from './messages/slides-en';
import { slidesFr } from './messages/slides-fr';
import { agentEn } from './messages/agent-en';
import { agentFr } from './messages/agent-fr';
import { i18n } from './i18n.svelte';

describe('locale - pure logic', () => {
	it('uses a valid stored locale before the browser language', () => {
		expect(detectLocale('fr-FR', 'en')).toBe('en');
		expect(detectLocale('en-US', 'fr')).toBe('fr');
	});

	it('uses English for an unsupported or missing browser language', () => {
		expect(detectLocale('de-DE', null)).toBe('en');
		expect(detectLocale(undefined, null)).toBe('en');
	});

	it('ignores an invalid stored locale', () => {
		expect(detectLocale('fr-FR', 'klingon')).toBe('fr');
		expect(detectLocale('en-US', 123)).toBe('en');
	});

	it('fills known placeholders and keeps unknown placeholders', () => {
		expect(interpolate('{missing} kept', {})).toBe('{missing} kept');
		expect(interpolate('{a} {b} {a}', { a: 'x', b: 'y' })).toBe('x y x');
	});
});

describe('message dictionaries', () => {
	it('has no empty value in either locale', () => {
		for (const dict of [en, fr]) {
			for (const [key, value] of Object.entries(dict)) {
				expect(value, `Empty message: ${key}`).toBeTruthy();
			}
		}
	});

	it('defines the same slide key set in both locales', () => {
		expect(Object.keys(slidesFr).sort()).toEqual(Object.keys(slidesEn).sort());
	});

	it('defines the same agent key set in both locales', () => {
		expect(Object.keys(agentFr).sort()).toEqual(Object.keys(agentEn).sort());
	});

	it('carries the connect preview session hint in both locales', () => {
		// The panel rendered a hint sentence built in
		// Rust, so the French interface showed English. The text lives in
		// the catalogs, in both locales.
		expect(agentEn['agent.sessionTokenMissingHint']).toBeTruthy();
		expect(agentFr['agent.sessionTokenMissingHint']).toBeTruthy();
	});

	it('carries the unreadable copy repair in both locales', () => {
		// A copy that is not a readable regular file stays refused after
		// every new consent, so the panel text names the repair that works
		// and not a new consent.
		expect(agentEn['agent.skillCopyUnreadable']).toContain('regular file');
		expect(agentEn['agent.skillCopyUnreadable']).not.toContain('allow the client again');
		expect(agentFr['agent.skillCopyUnreadable']).toContain('fichier');
		expect(agentFr['agent.skillCopyUnreadable']).not.toContain('autorisez à nouveau');
	});
});

it('reports a language change to the native menu', () => {
	let detail: unknown;
	const listener = (event: Event) => {
		detail = (event as CustomEvent).detail;
	};
	window.addEventListener('mdsh:locale-change', listener);
	try {
		i18n.set('fr');
		expect(detail).toEqual({ locale: 'fr' });
	} finally {
		window.removeEventListener('mdsh:locale-change', listener);
	}
});

it('has no "(s)" plural in any catalog', () => {
	const catalogs = import.meta.glob<Record<string, Record<string, string>>>('./messages/*.ts', {
		eager: true
	});
	const found = Object.entries(catalogs).flatMap(([file, module]) =>
		Object.values(module).flatMap((catalog) =>
			Object.entries(catalog)
				.filter(([, value]) => value.includes('(s)'))
				.map(([key]) => `${file} ${key}`)
		)
	);
	expect(found).toEqual([]);
});
