import { describe, expect, it } from 'vitest';
import { NativeCommandError, nativeErrorDetail, nativeErrorMessage } from './native-error';
import { i18n } from './i18n/index.js';
import { en } from './i18n/messages/en';
import { fr } from './i18n/messages/fr';

describe('nativeErrorMessage', () => {
	it('maps typed codes to localized copy without showing raw Rust details', () => {
		const error = { code: 'git_output_too_large', detail: 'raw OS error 13 from Rust' };
		i18n.set('en');
		expect(nativeErrorMessage(error)).toBe(en['nativeError.gitOutputTooLarge']);
		expect(nativeErrorMessage(error)).not.toContain('raw OS error 13');
		expect(nativeErrorMessage(new NativeCommandError('save_as_same_file', 'save as source'))).toBe(
			en['nativeError.saveAsSameFile']
		);
	});

	it('falls back for unknown or legacy errors and keeps both catalogs aligned', () => {
		i18n.set('en');
		const fallback = nativeErrorMessage(new Error('raw Rust failure'));
		expect(fallback).toBe(en['nativeError.operationFailed']);
		expect(fallback).not.toContain('raw Rust failure');
		expect(nativeErrorMessage({ code: 'unknown_code', detail: 'internal' })).toBe(
			en['nativeError.operationFailed']
		);
		expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
	});
});

describe('nativeErrorMessage for a blocked project write', () => {
	it('names the other invalid file instead of the saved file', () => {
		const error = {
			code: 'project_entry_invalid',
			detail: 'native Markdown entry is not UTF-8',
			path: 'notes/x.md'
		};
		i18n.set('en');
		const english = nativeErrorMessage(error);
		expect(english).not.toBe(en['nativeError.unsupportedContent']);
		expect(english).not.toBe(en['nativeError.operationFailed']);
		expect(english).toContain('notes/x.md');
		i18n.set('fr');
		const french = nativeErrorMessage(error);
		expect(french).toContain('notes/x.md');
		expect(french).not.toBe(fr['nativeError.operationFailed']);
		i18n.set('en');
	});
});

describe('nativeErrorDetail', () => {
	it('keeps the typed code or the internal reason for diagnostics', () => {
		expect(nativeErrorDetail({ code: 'content_conflict', detail: 'raw' })).toBe('content_conflict');
		expect(nativeErrorDetail(new Error('Local asset changed during conflict review'))).toBe(
			'Local asset changed during conflict review'
		);
		expect(nativeErrorDetail('plain')).toBe('plain');
	});
});
