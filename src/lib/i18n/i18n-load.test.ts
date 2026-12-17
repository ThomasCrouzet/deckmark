import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bootEn } from './messages/boot-en';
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
		await i18n.load();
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
		await i18n.load();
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

	it('keeps the last requested locale when an earlier switch resolves later', async () => {
		vi.doMock('./messages/en', () => ({ en }));
		let releaseFrench!: () => void;
		const frenchReady = new Promise<void>((resolve) => {
			releaseFrench = resolve;
		});
		let finishFrench!: () => void;
		const frenchFinished = new Promise<void>((resolve) => {
			finishFrench = resolve;
		});
		vi.doMock('./messages/fr', async () => {
			await frenchReady;
			try {
				return { fr };
			} finally {
				finishFrench();
			}
		});
		const { i18n } = await import('./i18n.svelte');
		i18n.set('fr');
		expect(i18n.locale).toBe('en');
		i18n.set('en');
		await vi.waitFor(() => expect(localStorage.getItem('mdsh:locale')).toBe('en'));
		expect(i18n.locale).toBe('en');
		releaseFrench();
		await frenchFinished;
		for (let index = 0; index < 4; index += 1) await Promise.resolve();
		expect(i18n.locale).toBe('en');
		expect(i18n.t('capture.cancel')).toBe(en['capture.cancel']);
		expect(document.documentElement.lang).toBe('en');
	});

	it('keeps the boot dictionary in sync with both catalogs', () => {
		for (const [key, value] of Object.entries(bootEn)) {
			const messageKey = key as keyof typeof en;
			expect(en[messageKey]).toBe(value);
			expect(fr[messageKey]).toBeTypeOf('string');
			expect(fr[messageKey]).not.toBe('');
		}
	});

	it('shows English first-screen text before a full dictionary arrives', async () => {
		vi.doMock('./messages/en', () => new Promise(() => {}));
		vi.doMock('./messages/fr', () => new Promise(() => {}));
		const { i18n } = await import('./i18n.svelte');
		expect(i18n.locale).toBe('en');
		expect(i18n.t('welcome.newFile')).toBe(en['welcome.newFile']);
	});
});
