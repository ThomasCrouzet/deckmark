import { beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from './messages/en';
import { fr } from './messages/fr';

beforeEach(() => {
	vi.resetModules();
	localStorage.clear();
	vi.doUnmock('./messages/en');
	vi.doUnmock('./messages/fr');
});

describe('lazy locale loading', () => {
	it('keeps English when the active dictionary fails during load', async () => {
		localStorage.setItem('mdsh:locale', 'fr');
		vi.doMock('./messages/en', () => ({ en }));
		vi.doMock('./messages/fr', () => {
			throw new Error('chunk load failed');
		});
		const { i18n } = await import('./i18n.svelte');
		await expect(i18n.load()).resolves.toBeUndefined();
		expect(i18n.locale).toBe('en');
		expect(i18n.t('capture.cancel')).toBe(en['capture.cancel']);
		expect(document.documentElement.lang).toBe('en');
	});

	it('does not commit a new locale before its dictionary arrives', async () => {
		vi.doMock('./messages/en', () => ({ en }));
		vi.doMock('./messages/fr', () => ({ fr }));
		const { i18n } = await import('./i18n.svelte');
		expect(i18n.t('capture.cancel')).toBe(en['capture.cancel']);
		i18n.set('fr');
		expect(i18n.locale).toBe('en');
		expect(i18n.t('capture.cancel')).toBe(en['capture.cancel']);
		await vi.waitFor(() => expect(i18n.locale).toBe('fr'));
		expect(i18n.t('capture.cancel')).toBe(fr['capture.cancel']);
		expect(document.documentElement.lang).toBe('fr');
	});

	it('keeps the current locale when a switch dictionary fails', async () => {
		vi.doMock('./messages/en', () => ({ en }));
		vi.doMock('./messages/fr', () => {
			throw new Error('chunk load failed');
		});
		const { i18n } = await import('./i18n.svelte');
		const listener = vi.fn();
		window.addEventListener('mdsh:locale-change', listener);
		try {
			i18n.set('fr');
			expect(i18n.locale).toBe('en');
			expect(i18n.t('capture.cancel')).toBe(en['capture.cancel']);
			expect(localStorage.getItem('mdsh:locale')).toBeNull();
			expect(listener).not.toHaveBeenCalled();
		} finally {
			window.removeEventListener('mdsh:locale-change', listener);
		}
	});
});
