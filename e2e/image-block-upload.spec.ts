import { expect, test, type Page } from '@playwright/test';
import { createFirstFile, resetAppState } from './helpers';

// An image that the image block file picker adds must reach the stored note
// as a complete Markdown image. WebKit stored a data URI that ended inside the
// base64 text, without the closing parenthesis.

async function savedContent(page: Page): Promise<string> {
	return page.evaluate(
		() =>
			new Promise<string>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const rows = database.transaction('drafts').objectStore('drafts').getAll();
					rows.onerror = () => {
						database.close();
						reject(rows.error);
					};
					rows.onsuccess = () => {
						database.close();
						const row = rows.result.find((item) => item.open !== false);
						resolve(typeof row?.content === 'string' ? row.content : '');
					};
				};
			})
	);
}

/** A small JPEG with varied pixels, encoded by the browser. */
async function jpegBase64(page: Page): Promise<string> {
	return page.evaluate(async () => {
		const canvas = document.createElement('canvas');
		canvas.width = 8;
		canvas.height = 8;
		const context = canvas.getContext('2d')!;
		for (let y = 0; y < 8; y += 2)
			for (let x = 0; x < 8; x += 2) {
				context.fillStyle = `hsl(${(x * 37 + y * 53) % 360} 60% 50%)`;
				context.fillRect(x, y, 2, 2);
			}
		const blob = await new Promise<Blob>((resolve) =>
			canvas.toBlob((value) => resolve(value!), 'image/jpeg', 0.92)
		);
		const bytes = new Uint8Array(await blob.arrayBuffer());
		let binary = '';
		for (const byte of bytes) binary += String.fromCharCode(byte);
		return btoa(binary);
	});
}

test('stores the complete data URI of an image block upload', async ({ page }, info) => {
	await resetAppState(page, { mode: 'wysiwyg' });
	await createFirstFile(page);
	await page.locator('[data-mode=wysiwyg]').click();
	const base64 = await jpegBase64(page);
	await page.locator('.ProseMirror').click();
	await page.keyboard.insertText('/');
	await page.locator('.milkdown-slash-menu').getByText('Image', { exact: true }).click();
	const chooser = page.waitForEvent('filechooser');
	await page
		.locator('.milkdown-image-block')
		.getByText('Importer une image', { exact: true })
		.click();
	await (
		await chooser
	).setFiles({
		name: 'picked.jpg',
		mimeType: 'image/jpeg',
		buffer: Buffer.from(base64, 'base64')
	});
	await expect.poll(() => savedContent(page), { timeout: 20_000 }).toContain('data:image/');
	// Let the next publish and save run, then read the settled note.
	await page.waitForTimeout(1_000);
	const content = await savedContent(page);
	await info.attach('image-block-upload.json', {
		body: JSON.stringify({ tail: content.slice(-80), length: content.length }, null, 2),
		contentType: 'application/json'
	});
	const match = /!\[[^\]]*\]\((data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]+)\)/.exec(content);
	expect(match, content.slice(-80)).not.toBeNull();
	const stored = Buffer.from(match![1]!.split(',')[1]!, 'base64');
	expect(stored.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
});
