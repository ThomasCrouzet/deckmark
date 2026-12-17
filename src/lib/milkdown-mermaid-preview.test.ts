import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/environment', () => ({ browser: true }));

const renderMermaidSvg = vi.fn();
vi.mock('./render/sanitize-html', () => ({
	renderMermaidSvg: (...args: unknown[]) => renderMermaidSvg(...args),
	sanitizeMermaidPreviewHtml: async (html: string) => html
}));

import { renderMermaidPreview } from './milkdown-mermaid-preview';

type Apply = (value: null | string | HTMLElement) => void;
const collect =
	(target: string[]): Apply =>
	(value) => {
		if (typeof value === 'string') target.push(value);
	};

describe('WYSIWYG Mermaid preview', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('debounces typing and drops superseded previews', async () => {
		const signals: AbortSignal[] = [];
		renderMermaidSvg.mockReset();
		renderMermaidSvg.mockImplementation(
			(_id: string, code: string, _theme: string, signal: AbortSignal) => {
				signals.push(signal);
				return new Promise<string>((resolve, reject) => {
					const timer = setTimeout(() => resolve(`<svg><text>${code}</text></svg>`), 30);
					signal.addEventListener(
						'abort',
						() => {
							clearTimeout(timer);
							reject(new DOMException('Operation cancelled', 'AbortError'));
						},
						{ once: true }
					);
				});
			}
		);
		const previews: string[] = [];
		const apply = collect(previews);
		renderMermaidPreview('mermaid', 'graph LR\nA-->B', apply);
		renderMermaidPreview('mermaid', 'graph LR\nA-->C', apply);
		await vi.advanceTimersByTimeAsync(430);
		expect(signals).toHaveLength(1);
		expect(signals[0]!.aborted).toBe(false);
		expect(previews.some((value) => value.includes('A--&gt;C'))).toBe(true);
		expect(previews.some((value) => value.includes('A--&gt;B'))).toBe(false);
	});

	it('debounces typing and reuses the shared diagram cache', async () => {
		renderMermaidSvg.mockReset();
		renderMermaidSvg.mockImplementation((_id: string, code: string) =>
			Promise.resolve(`<svg><text>${code}</text></svg>`)
		);
		const first: string[] = [];
		const second: string[] = [];
		const applyFirst = collect(first);
		renderMermaidPreview('mermaid', 'graph LR\nC-->D', applyFirst);
		renderMermaidPreview('mermaid', 'graph LR\nC-->E', applyFirst);
		renderMermaidPreview('mermaid', 'graph LR\nC-->D', applyFirst);
		await vi.advanceTimersByTimeAsync(430);
		expect(renderMermaidSvg).toHaveBeenCalledTimes(1);
		expect(renderMermaidSvg.mock.calls[0]?.[1]).toBe('graph LR\nC-->D');
		expect(first.some((value) => value.includes('C--&gt;E'))).toBe(false);
		renderMermaidPreview('mermaid', 'graph LR\nC-->D', collect(second));
		await vi.advanceTimersByTimeAsync(430);
		expect(renderMermaidSvg).toHaveBeenCalledTimes(1);
		expect(second.some((value) => value.includes('C--&gt;D'))).toBe(true);
	});

	it('shares one render between concurrent callers', async () => {
		renderMermaidSvg.mockReset();
		renderMermaidSvg.mockImplementation(
			(_id: string, code: string) =>
				new Promise<string>((resolve) =>
					setTimeout(() => resolve(`<svg><text>${code}</text></svg>`), 20)
				)
		);
		const first: string[] = [];
		const second: string[] = [];
		renderMermaidPreview('mermaid', 'graph LR\nF-->G', collect(first));
		renderMermaidPreview('mermaid', 'graph LR\nF-->G', collect(second));
		await vi.advanceTimersByTimeAsync(430);
		expect(renderMermaidSvg).toHaveBeenCalledTimes(1);
		expect(first.some((value) => value.includes('F--&gt;G'))).toBe(true);
		expect(second.some((value) => value.includes('F--&gt;G'))).toBe(true);
	});
});
