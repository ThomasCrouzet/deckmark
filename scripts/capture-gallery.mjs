#!/usr/bin/env node
/**
 * Capture the gallery screenshots from the real app.
 * Run `npm run build` first, then `node scripts/capture-gallery.mjs`, then build
 * again. Install the capture fonts and `cwebp` first; see docs/BRANDING.md.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import {
	ROOT,
	ensureMode,
	fileEvidence,
	newCapturePage,
	probeMedia,
	runTool,
	saveScreenshot,
	withCapture
} from './capture-helpers.mjs';

const { examples } = JSON.parse(
	await readFile(join(ROOT, 'site', 'gallery', 'gallery.json'), 'utf8')
);

async function captureExample(session, example) {
	const archive = join(session.evidenceDir, `${example.slug}.zip`);
	runTool(process.execPath, [
		join(ROOT, 'bin', 'deckmark.mjs'),
		'export',
		join(ROOT, 'site', 'gallery', 'projects', example.slug),
		'--format',
		'zip',
		'--name',
		example.en.title,
		'--out',
		archive
	]);
	const page = await newCapturePage(session, 'dark', { interfaceFonts: true });
	await page.getByTestId('projects-open').click();
	const panel = page.getByRole('dialog', { name: 'Markdown projects', exact: true });
	await panel.locator('input[type=file][accept=".zip"]').setInputFiles(archive);

	const { document, mode } = example.screenshot;
	const open = panel.getByRole('button', { name: `Open ${document}`, exact: true });
	await expect(panel.getByRole('button', { name: 'Open README.md', exact: true })).toBeVisible();
	for (const folder of await panel.locator('details:not([open]) > summary').all())
		if (!(await open.isVisible())) await folder.click();
	await open.click();
	await expect(panel).toHaveCount(0);

	if (mode === 'slides') {
		await expect(page.getByTestId('presentation-editor')).toBeVisible();
		const slides = page.getByTestId('slide-thumbnail');
		await expect(slides).toHaveCount(example.presentations[document]);
		await slides.nth(example.screenshot.slide - 1).click();
	} else {
		await ensureMode(page, mode);
		const preview = page.locator('.mdsh-preview');
		await expect(preview.locator('h1').first()).toBeVisible();
		if (
			(
				await readFile(join(ROOT, 'site/gallery/projects', example.slug, document), 'utf8')
			).includes('```mermaid')
		)
			await expect(preview.locator('svg[aria-roledescription]').first()).toBeVisible();
	}
	await expect(page.locator('#app-statusbar')).toContainText('Local drafts: saved');

	const png = join(session.evidenceDir, `${example.slug}.png`);
	await saveScreenshot(page, png);
	const webp = join(ROOT, 'site', 'gallery', 'screenshots', `${example.slug}.webp`);
	const args = ['-quiet', '-q', '88', '-m', '6', '-metadata', 'none', '-resize', '1600', '0'];
	runTool('cwebp', [...args, png, '-o', webp]);
	const media = probeMedia(webp);
	expect(media.streams[0].width).toBe(1600);
	await page.context().close();
	console.log(`[capture] ${example.slug}.webp`);
	return { name: `${example.slug}.webp`, ...(await fileEvidence(webp)), media, args };
}

await withCapture('gallery', 4175, async (session) => {
	session.metadata.command = 'node scripts/capture-gallery.mjs';
	const shots = [];
	for (const example of examples) shots.push(await captureExample(session, example));
	return { shots };
});
