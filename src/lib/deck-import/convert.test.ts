import { beforeAll, describe, expect, it } from 'vitest';
import { convertDeck } from './convert';
import { prepareSettings } from './front-matter';

describe('convertDeck code fences', () => {
	beforeAll(async () => {
		await prepareSettings();
	});

	it('drops highlight notation from each opening fence and keeps inner examples', () => {
		const source = [
			'---',
			'marp: true',
			'---',
			'',
			'```js',
			'one',
			'```',
			'```js {1-2}',
			'two',
			'```',
			'',
			'~~~ts [3-4]',
			'three',
			'~~~',
			'',
			'````md',
			'```js {5-6}',
			'```',
			'````',
			''
		].join('\n');
		const converted = convertDeck(source, 'marp');
		expect(converted.losses).toContainEqual({
			code: 'code-highlight',
			count: 2,
			details: ['{1-2}', '[3-4]']
		});
		expect(converted.markdown).not.toContain('```js {1-2}');
		expect(converted.markdown).toContain('```js\n');
		expect(converted.markdown).not.toContain('~~~ts [3-4]');
		expect(converted.markdown).toContain('~~~ts\n');
		expect(converted.markdown).toContain('```js {5-6}');
	});
});
