import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IMPORT_LIMITS } from './config';

describe('service worker share limits', () => {
	it('uses the same file count and total bytes as the import limits', () => {
		const source = readFileSync(resolve(process.cwd(), 'scripts/share-target-worker.js'), 'utf8');
		const files = /SHARE_MAX_FILES\s*=\s*([^;]+);/.exec(source)?.[1];
		const bytes = /SHARE_MAX_BYTES\s*=\s*([^;]+);/.exec(source)?.[1];
		expect(files, 'SHARE_MAX_FILES is missing').toBeDefined();
		expect(bytes, 'SHARE_MAX_BYTES is missing').toBeDefined();
		const evaluate = (value: string) => Function(`"use strict"; return (${value});`)() as number;
		expect(evaluate(files!)).toBe(IMPORT_LIMITS.maxFiles);
		expect(evaluate(bytes!)).toBe(IMPORT_LIMITS.maxBatchBytes);
	});
});
