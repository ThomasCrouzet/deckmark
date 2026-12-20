import { expect, test, type Page } from '@playwright/test';
import { resetAppState } from './helpers';

// A disk-linked project belongs to the DeckMark Desktop edition. The default
// Playwright server builds DeckMark Web, where the native project commands do
// not exist. Serve a desktop build and set NATIVE_PROJECT_DESKTOP=1 to run this
// file. The page mocks the native project commands with an in-memory disk, so
// a pass proves the frontend command sequence, not the Rust file system code.

const rootId = 'native-move-root';
const token = 'native-move-token';

type FakeFile = { kind: 'markdown' | 'asset'; content: string };

async function mockNativeProject(page: Page, files: Record<string, FakeFile>): Promise<void> {
	await page.addInitScript(
		({ files, rootId, token }) => {
			// The disk survives a reload, as a real folder does.
			const stored = localStorage.getItem('__nativeMoveDisk');
			const disk = new Map<string, FakeFile>(
				Object.entries(stored ? (JSON.parse(stored) as Record<string, FakeFile>) : files)
			);
			const persist = () =>
				localStorage.setItem('__nativeMoveDisk', JSON.stringify(Object.fromEntries(disk)));
			// The number of renames that still complete before the next one hangs.
			let renamesBeforeHang = -1;
			// One-based numbers of the rename calls that fail, counted from the request.
			let failingRenames = new Set<number>();
			let renameCalls = 0;
			const calls: Array<{ command: string; args: Record<string, unknown> }> = [];
			const bytes = (text: string) => new TextEncoder().encode(text);
			const revision = async (text: string) => {
				const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(text)));
				return `sha256:${Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
			};
			const entry = async (path: string) => {
				const file = disk.get(path);
				if (!file) throw { code: 'not_found', detail: `missing ${path}` };
				const data = bytes(file.content);
				return {
					kind: file.kind,
					relativePath: path,
					mime: file.kind === 'markdown' ? 'text/markdown' : 'image/png',
					mtimeMs: 1_000,
					size: data.length,
					revision: await revision(file.content),
					first: 1,
					second: path.length,
					content: file.kind === 'markdown' ? file.content : null,
					bytes: file.kind === 'asset' ? Array.from(data) : null
				};
			};
			const snapshot = async () => ({
				rootId,
				token,
				name: 'Disk project',
				entries: await Promise.all([...disk.keys()].sort().map(entry))
			});
			const invoke = async (command: string, args: Record<string, unknown> = {}) => {
				calls.push({ command, args });
				switch (command) {
					case 'project_pick_root':
					case 'project_open_root':
					case 'project_refresh':
						return snapshot();
					case 'project_manifest': {
						const full = await snapshot();
						return {
							rootId,
							token,
							entries: full.entries.map(({ content: _c, bytes: _b, mime: _m, ...rest }) => rest)
						};
					}
					case 'project_read':
						return entry(String(args.relativePath));
					case 'project_write_text': {
						const path = String(args.relativePath);
						const current = disk.get(path);
						const expected = args.expectedRevision ?? null;
						if ((current ? await revision(current.content) : null) !== expected)
							throw { code: 'revision_conflict', detail: `stale ${path}` };
						disk.set(path, { kind: 'markdown', content: String(args.content) });
						persist();
						return entry(path);
					}
					case 'project_rename': {
						const from = String(args.fromPath);
						const to = String(args.toPath);
						renameCalls++;
						if (failingRenames.has(renameCalls))
							throw { code: 'io', detail: `rename ${renameCalls} failed` };
						const current = disk.get(from);
						if (!current || (await revision(current.content)) !== args.expectedRevision)
							throw { code: 'revision_conflict', detail: `stale ${from}` };
						if (disk.has(to)) throw { code: 'already_exists', detail: `exists ${to}` };
						disk.delete(from);
						disk.set(to, current);
						persist();
						// A crash after the disk rename: the app never gets the result.
						if (renamesBeforeHang === 0) return new Promise(() => {});
						if (renamesBeforeHang > 0) renamesBeforeHang--;
						return entry(to);
					}
					case 'project_revoke':
						return null;
					case 'plugin:event|listen':
						return 1;
					case 'plugin:event|unlisten':
						return undefined;
					default:
						return null;
				}
			};
			Object.defineProperty(window, '__TAURI_INTERNALS__', {
				value: { transformCallback: () => 1, invoke },
				configurable: true
			});
			Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
				value: { unregisterListener: () => {} },
				configurable: true
			});
			Object.defineProperty(window, '__nativeMoveDisk', {
				value: {
					paths: () => [...disk.keys()].sort(),
					read: (path: string) => disk.get(path)?.content ?? null,
					calls: () => calls.map((call) => call.command),
					failRenames: (...calls: number[]) => {
						failingRenames = new Set(calls);
						renameCalls = 0;
					},
					hangNextRename: (completeFirst = 0) => {
						renamesBeforeHang = completeFirst;
					}
				},
				configurable: true
			});
		},
		{ files, rootId, token }
	);
}

function diskPaths(page: Page): Promise<string[]> {
	return page.evaluate(() =>
		(window as unknown as { __nativeMoveDisk: { paths(): string[] } }).__nativeMoveDisk.paths()
	);
}

function diskRead(page: Page, path: string): Promise<string | null> {
	return page.evaluate(
		(path) =>
			(
				window as unknown as { __nativeMoveDisk: { read(path: string): string | null } }
			).__nativeMoveDisk.read(path),
		path
	);
}

async function expandFolder(container: ReturnType<Page['locator']>): Promise<void> {
	const details = container.locator('details').first();
	if ((await details.getAttribute('open')) === null)
		await container.locator('summary').first().click();
	await expect(details).toHaveAttribute('open', '');
}

async function openPanel(page: Page) {
	await page.getByTestId('projects-open').click();
	const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
	await expect(panel).toBeVisible();
	return panel;
}

async function closePanel(page: Page) {
	await page.getByRole('button', { name: 'Fermer les projets' }).click();
	await expect(page.getByRole('dialog', { name: 'Projets Markdown' })).toBeHidden();
}

const diskRoot = '[data-project-root-name="Disk project"]';

async function openDiskProject(page: Page): Promise<void> {
	await resetAppState(page);
	const panel = await openPanel(page);
	await panel.getByRole('button', { name: 'Ouvrir un dossier du disque' }).click();
	await expect(panel.locator(diskRoot)).toBeVisible();
	await expect(panel.getByTestId('projects-busy')).toHaveCount(0);
}

test.describe('disk-linked project moves', () => {
	test.skip(
		process.env.NATIVE_PROJECT_DESKTOP !== '1',
		'Requires a DeckMark Desktop build and NATIVE_PROJECT_DESKTOP=1.'
	);

	test('a folder rename moves the files on disk and leaves no stale copy', async ({
		page
	}, info) => {
		await mockNativeProject(page, {
			'README.md': { kind: 'markdown', content: '# Home\n\n[Guide](notes/guide.md)\n' },
			'notes/guide.md': { kind: 'markdown', content: '# Guide\n\n[Home](../README.md)\n' }
		});
		await openDiskProject(page);
		await closePanel(page);
		const root = page.locator(diskRoot);
		await expandFolder(root);
		const notes = root.locator('[data-project-folder="notes"]');
		await expandFolder(notes);
		await notes.locator('[data-project-action="rename-folder"]').click();
		const prompt = page.getByRole('dialog', { name: 'Renommer le dossier' });
		await prompt.getByRole('textbox').fill('docs');
		await prompt.getByRole('button', { name: 'Renommer le dossier' }).click();
		await expect(root.locator('[data-project-folder="docs"]')).toBeVisible();

		// The rename itself must move the file on disk.
		await expect.poll(() => diskPaths(page)).toEqual(['README.md', 'docs/guide.md']);

		// A save writes the rewritten link and never recreates the old path.
		const panel = await openPanel(page);
		await panel.getByRole('button', { name: 'Enregistrer le projet sur disque' }).click();
		await expect.poll(() => diskRead(page, 'README.md')).toBe('# Home\n\n[Guide](docs/guide.md)\n');
		expect(await diskPaths(page)).toEqual(['README.md', 'docs/guide.md']);
		expect(await diskRead(page, 'docs/guide.md')).toBe('# Guide\n\n[Home](../README.md)\n');
		await info.attach('native-folder-rename.json', {
			body: JSON.stringify({ paths: await diskPaths(page) }, null, 2),
			contentType: 'application/json'
		});
	});

	test('a move out of a disk-linked project is refused and keeps the disk unchanged', async ({
		page
	}) => {
		await mockNativeProject(page, {
			'notes/guide.md': { kind: 'markdown', content: '# Guide\n' }
		});
		await openDiskProject(page);
		const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
		await panel.getByRole('button', { name: 'Nouveau projet' }).click();
		const name = page.getByRole('dialog', { name: 'Nom du projet' }).getByRole('textbox');
		await name.fill('Other');
		await page.keyboard.press('Enter');
		await expect(panel.locator('[data-project-root-name="Other"]')).toBeVisible();
		await closePanel(page);
		const root = page.locator(diskRoot);
		await expandFolder(root);
		const notes = root.locator('[data-project-folder="notes"]');
		await expandFolder(notes);
		await notes.locator('[data-project-action="move-folder"]').click();
		const dialog = page.getByRole('dialog', { name: 'Déplacer ou copier' });
		await dialog.getByTestId('project-move-project').selectOption({ label: 'Other' });
		await dialog.getByTestId('project-move-submit').click();
		// The message says why and what to do instead.
		await expect(dialog.getByRole('alert')).toHaveText(
			'Un projet lié à un dossier du disque ne peut pas déplacer de fichiers vers un autre projet ou vers la bibliothèque. Utilisez Copier, puis supprimez les originaux dans ce projet.'
		);
		await expect(root.locator('[data-project-folder="notes"]')).toBeVisible();
		expect(await diskPaths(page)).toEqual(['notes/guide.md']);
	});

	test('a drag out of a disk-linked project explains the refusal', async ({ page }) => {
		// B-6: the drag uses the same refusal as the move dialog.
		await mockNativeProject(page, {
			'notes/guide.md': { kind: 'markdown', content: '# Guide\n' }
		});
		await openDiskProject(page);
		const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
		await panel.getByRole('button', { name: 'Nouveau projet' }).click();
		const name = page.getByRole('dialog', { name: 'Nom du projet' }).getByRole('textbox');
		await name.fill('Other');
		await page.keyboard.press('Enter');
		await expect(panel.locator('[data-project-root-name="Other"]')).toBeVisible();
		await closePanel(page);
		const root = page.locator(diskRoot);
		await expandFolder(root);
		const notes = root.locator('[data-project-folder="notes"]');
		await expandFolder(notes);
		const other = page.locator('[data-project-root-name="Other"]');
		await notes
			.locator('[data-project-document="notes/guide.md"]')
			.dragTo(other.locator('summary').first());
		await expect(
			page.getByText(
				'Un projet lié à un dossier du disque ne peut pas déplacer de fichiers vers un autre projet ou vers la bibliothèque. Utilisez Copier, puis supprimez les originaux dans ce projet.'
			)
		).toBeVisible();
		expect(await diskPaths(page)).toEqual(['notes/guide.md']);
	});
});

test.describe('disk-linked project rename recovery', () => {
	test.skip(
		process.env.NATIVE_PROJECT_DESKTOP !== '1',
		'Requires a DeckMark Desktop build and NATIVE_PROJECT_DESKTOP=1.'
	);

	test('a crash after the disk rename still repairs the inbound links', async ({ page }, info) => {
		await mockNativeProject(page, {
			'README.md': { kind: 'markdown', content: '# Home\n\n[Guide](notes/guide.md)\n' },
			'notes/guide.md': { kind: 'markdown', content: '# Guide\n' }
		});
		await openDiskProject(page);
		await closePanel(page);
		const root = page.locator(diskRoot);
		await expandFolder(root);
		const notes = root.locator('[data-project-folder="notes"]');
		await expandFolder(notes);
		// The tree renames an open document. Open it first.
		await notes.getByRole('button', { name: 'guide (notes/guide.md)' }).click();
		await expect(page.locator('.cm-content')).toContainText('# Guide');
		await page.evaluate(() =>
			(
				window as unknown as { __nativeMoveDisk: { hangNextRename(): void } }
			).__nativeMoveDisk.hangNextRename()
		);
		await notes.locator('[data-project-action="rename-document"]').click();
		const prompt = page.getByRole('dialog', { name: 'Renommer le document' });
		await prompt.getByRole('textbox').fill('manual');
		await prompt.getByRole('button', { name: 'Renommer le document' }).click();
		await expect.poll(() => diskPaths(page)).toEqual(['README.md', 'notes/manual.md']);

		// The app stops before the project rows change, then starts again.
		await page.reload();
		const panel = await openPanel(page);
		await expect(panel.locator(diskRoot)).toBeVisible();
		await expect(panel.getByTestId('projects-busy')).toHaveCount(0);
		await panel.getByRole('button', { name: 'Enregistrer le projet sur disque' }).click();
		await expect
			.poll(() => diskRead(page, 'README.md'))
			.toBe('# Home\n\n[Guide](notes/manual.md)\n');
		expect(await diskPaths(page)).toEqual(['README.md', 'notes/manual.md']);
		await info.attach('native-rename-recovery.json', {
			body: JSON.stringify({ paths: await diskPaths(page) }, null, 2),
			contentType: 'application/json'
		});
	});

	test('a failed move whose undo also fails keeps its journal for the next start', async ({
		page
	}) => {
		// B-8: the first file moves, the second move fails, and the undo of
		// the first move fails too. The disk then holds a partial move.
		await mockNativeProject(page, {
			'README.md': {
				kind: 'markdown',
				content: '# Home\n\n[A](notes/a.md)\n\n[B](notes/b.md)\n'
			},
			'notes/a.md': { kind: 'markdown', content: '# A\n' },
			'notes/b.md': { kind: 'markdown', content: '# B\n' }
		});
		await openDiskProject(page);
		await closePanel(page);
		const root = page.locator(diskRoot);
		await expandFolder(root);
		const notes = root.locator('[data-project-folder="notes"]');
		await expandFolder(notes);
		await page.evaluate(() =>
			(
				window as unknown as { __nativeMoveDisk: { failRenames(...calls: number[]): void } }
			).__nativeMoveDisk.failRenames(2, 3)
		);
		await notes.locator('[data-project-action="rename-folder"]').click();
		const prompt = page.getByRole('dialog', { name: 'Renommer le dossier' });
		await prompt.getByRole('textbox').fill('docs');
		await prompt.getByRole('button', { name: 'Renommer le dossier' }).click();
		await expect.poll(() => diskPaths(page)).toEqual(['README.md', 'docs/a.md', 'notes/b.md']);

		// The next start uses the kept journal to repair the moved note.
		await page.reload();
		const panel = await openPanel(page);
		await expect(panel.locator(diskRoot)).toBeVisible();
		await expect(panel.getByTestId('projects-busy')).toHaveCount(0);
		await panel.getByRole('button', { name: 'Enregistrer le projet sur disque' }).click();
		await expect
			.poll(() => diskRead(page, 'README.md'))
			.toBe('# Home\n\n[A](docs/a.md)\n\n[B](notes/b.md)\n');
		expect(await diskPaths(page)).toEqual(['README.md', 'docs/a.md', 'notes/b.md']);
	});

	test('a crash after a deeper folder move repairs the links inside the moved note', async ({
		page
	}) => {
		// B-5: the move changes the folder depth, so the relative links inside
		// the moved note must change too.
		await mockNativeProject(page, {
			'README.md': { kind: 'markdown', content: '# Home\n\n[Guide](notes/guide.md)\n' },
			'notes/guide.md': { kind: 'markdown', content: '# Guide\n\n[Home](../README.md)\n' }
		});
		await openDiskProject(page);
		await closePanel(page);
		const root = page.locator(diskRoot);
		await expandFolder(root);
		const notes = root.locator('[data-project-folder="notes"]');
		await expandFolder(notes);
		await page.evaluate(() =>
			(
				window as unknown as { __nativeMoveDisk: { hangNextRename(completeFirst?: number): void } }
			).__nativeMoveDisk.hangNextRename(0)
		);
		await notes.locator('[data-project-action="move-folder"]').click();
		const dialog = page.getByRole('dialog', { name: 'Déplacer ou copier' });
		await dialog.getByTestId('project-move-folder').fill('archive');
		await dialog.getByTestId('project-move-submit').click();
		await expect.poll(() => diskPaths(page)).toEqual(['README.md', 'archive/notes/guide.md']);

		await page.reload();
		const panel = await openPanel(page);
		await expect(panel.locator(diskRoot)).toBeVisible();
		await expect(panel.getByTestId('projects-busy')).toHaveCount(0);
		await panel.getByRole('button', { name: 'Enregistrer le projet sur disque' }).click();
		await expect
			.poll(() => diskRead(page, 'README.md'))
			.toBe('# Home\n\n[Guide](archive/notes/guide.md)\n');
		await expect
			.poll(() => diskRead(page, 'archive/notes/guide.md'))
			.toBe('# Guide\n\n[Home](../../README.md)\n');
	});

	test('a crash after a folder move repairs notes with the same text', async ({ page }, info) => {
		// B-1: two moved notes with the same text cannot be paired by content.
		// The journal pairs each old path with its new path.
		await mockNativeProject(page, {
			'README.md': {
				kind: 'markdown',
				content: '# Home\n\n[A](notes/a.md)\n\n[B](notes/b.md)\n'
			},
			'notes/a.md': { kind: 'markdown', content: '# Same\n' },
			'notes/b.md': { kind: 'markdown', content: '# Same\n' }
		});
		await openDiskProject(page);
		await closePanel(page);
		const root = page.locator(diskRoot);
		await expandFolder(root);
		const notes = root.locator('[data-project-folder="notes"]');
		await expandFolder(notes);
		// Both disk renames complete. The app then stops before the rows change.
		await page.evaluate(() =>
			(
				window as unknown as { __nativeMoveDisk: { hangNextRename(completeFirst?: number): void } }
			).__nativeMoveDisk.hangNextRename(1)
		);
		await notes.locator('[data-project-action="rename-folder"]').click();
		const prompt = page.getByRole('dialog', { name: 'Renommer le dossier' });
		await prompt.getByRole('textbox').fill('docs');
		await prompt.getByRole('button', { name: 'Renommer le dossier' }).click();
		await expect.poll(() => diskPaths(page)).toEqual(['README.md', 'docs/a.md', 'docs/b.md']);

		await page.reload();
		const panel = await openPanel(page);
		await expect(panel.locator(diskRoot)).toBeVisible();
		await expect(panel.getByTestId('projects-busy')).toHaveCount(0);
		await panel.getByRole('button', { name: 'Enregistrer le projet sur disque' }).click();
		await expect
			.poll(() => diskRead(page, 'README.md'))
			.toBe('# Home\n\n[A](docs/a.md)\n\n[B](docs/b.md)\n');
		expect(await diskPaths(page)).toEqual(['README.md', 'docs/a.md', 'docs/b.md']);
		// No row stays on an old path as a file deleted on disk.
		const stored = await page.evaluate(
			() =>
				new Promise<string[]>((resolve, reject) => {
					const request = indexedDB.open('mdsh');
					request.onerror = () => reject(request.error);
					request.onsuccess = () => {
						const rows = request.result.transaction('drafts').objectStore('drafts').getAll();
						rows.onsuccess = () => {
							request.result.close();
							resolve(
								(rows.result as Array<{ relativePath?: string }>)
									.map((row) => row.relativePath ?? '')
									.filter(Boolean)
									.sort()
							);
						};
					};
				})
		);
		expect(stored).toEqual(['README.md', 'docs/a.md', 'docs/b.md']);
		await info.attach('native-folder-move-duplicates.json', {
			body: JSON.stringify({ paths: await diskPaths(page), stored }, null, 2),
			contentType: 'application/json'
		});
	});

	test('a crash after a folder move on disk still repairs the rows and links', async ({
		page
	}, info) => {
		await mockNativeProject(page, {
			'README.md': { kind: 'markdown', content: '# Home\n\n[Guide](notes/guide.md)\n' },
			'notes/guide.md': { kind: 'markdown', content: '# Guide\n' }
		});
		await openDiskProject(page);
		await closePanel(page);
		const root = page.locator(diskRoot);
		await expandFolder(root);
		const notes = root.locator('[data-project-folder="notes"]');
		await expandFolder(notes);
		await page.evaluate(() =>
			(
				window as unknown as { __nativeMoveDisk: { hangNextRename(): void } }
			).__nativeMoveDisk.hangNextRename()
		);
		await notes.locator('[data-project-action="rename-folder"]').click();
		const prompt = page.getByRole('dialog', { name: 'Renommer le dossier' });
		await prompt.getByRole('textbox').fill('docs');
		await prompt.getByRole('button', { name: 'Renommer le dossier' }).click();
		await expect.poll(() => diskPaths(page)).toEqual(['README.md', 'docs/guide.md']);

		// The app stops after the disk move and before the project rows change.
		await page.reload();
		const panel = await openPanel(page);
		await expect(panel.locator(diskRoot)).toBeVisible();
		await expect(panel.getByTestId('projects-busy')).toHaveCount(0);
		await expect(panel.locator(`${diskRoot} [data-project-folder="docs"]`)).toBeAttached();
		await panel.getByRole('button', { name: 'Enregistrer le projet sur disque' }).click();
		await expect.poll(() => diskRead(page, 'README.md')).toBe('# Home\n\n[Guide](docs/guide.md)\n');
		expect(await diskPaths(page)).toEqual(['README.md', 'docs/guide.md']);
		await info.attach('native-folder-move-recovery.json', {
			body: JSON.stringify({ paths: await diskPaths(page) }, null, 2),
			contentType: 'application/json'
		});
	});
});
