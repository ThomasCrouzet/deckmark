import { expect, test } from '@playwright/test';

// PERF-02: the three draft projection hooks are independent modules. Boot must
// request them together instead of one after another, while their installers
// keep the documented order.
test.use({ serviceWorkers: 'block', locale: 'en-US' });

const HOOK_MARKERS = ['installSnippetHooks', 'installTrashSummaryHooks'] as const;

test('loads the draft hook modules in parallel at boot', async ({ page }) => {
	const starts = new Map<string, number>();
	await page.route('**/_app/immutable/**/*.js', async (route) => {
		const startedAt = Date.now();
		const response = await route.fetch();
		const body = await response.text();
		// Match the leaf module exports, not the draft-load wrapper or shared
		// chunks that also mention the installer names.
		const marker = HOOK_MARKERS.find((name) => body.includes(`as ${name}`));
		if (marker && !starts.has(marker)) starts.set(marker, startedAt);
		if (marker) await new Promise((resolve) => setTimeout(resolve, 350));
		await route.fulfill({ response, body });
	});

	await page.goto('/');
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
	await expect.poll(() => starts.size, { timeout: 15_000 }).toBe(HOOK_MARKERS.length);

	const times = [...starts.values()];
	expect(Math.max(...times) - Math.min(...times)).toBeLessThan(250);
});
