import { describe, expect, test } from 'vitest';
import { defaultKeymap } from '@codemirror/commands';
import { presentationSourceBindings } from './source-keymap';

describe('presentation source keymap', () => {
	test('removes Mod-/ from the default keymap and keeps the other bindings', () => {
		const filtered = presentationSourceBindings(defaultKeymap);
		expect(defaultKeymap.some((binding) => binding.key === 'Mod-/')).toBe(true);
		expect(filtered.some((binding) => binding.key === 'Mod-/')).toBe(false);
		expect(filtered).toHaveLength(defaultKeymap.length - 1);
	});
});
