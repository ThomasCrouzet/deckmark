import { expect, type Page } from '@playwright/test';

/**
 * One in-memory disk for the native file and the native project commands.
 *
 * The Desktop edition reaches the disk through two Rust modules. A file that
 * is opened alone and the same file inside a project folder must be one file
 * here too, so both command groups share this map of absolute paths. The mock
 * proves the frontend command sequence, not the Rust file system code.
 */
export const DISK_ROOT = '/work/Disk project';
const STORE_KEY = '__nativeDisk';

interface NativeDiskProbe {
	read(path: string): string | null;
	write(path: string, content: string): void;
	remove(path: string): void;
	paths(): string[];
	calls(): string[];
	clearCalls(): void;
	openNext(...paths: string[]): void;
}

type ProbeWindow = { __nativeDisk: NativeDiskProbe };

export async function mockNativeDisk(page: Page, files: Record<string, string>): Promise<void> {
	await page.addInitScript(
		({ files, root, storeKey }) => {
			interface Entry {
				content: string;
				version: number;
				inode: number;
			}
			// The disk survives a reload, as a real folder does.
			const stored = localStorage.getItem(storeKey);
			let inode = 1;
			const disk = new Map<string, Entry>(
				stored
					? (JSON.parse(stored) as Array<[string, Entry]>)
					: Object.entries(files).map(([path, content]) => [
							path,
							{ content, version: 1, inode: inode++ }
						])
			);
			inode = Math.max(0, ...[...disk.values()].map((entry) => entry.inode)) + 1;
			const persist = () => localStorage.setItem(storeKey, JSON.stringify([...disk]));
			persist();
			const rootId = 'native-disk-root';
			const token = 'native-disk-token';
			const calls: string[] = [];
			let nextOpen: string[] = [];
			const bytes = (text: string) => new TextEncoder().encode(text);
			const revision = async (text: string) => {
				const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(text)));
				return `sha256:${Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
			};
			const revisionAt = async (path: string) => {
				const entry = disk.get(path);
				return entry ? revision(entry.content) : null;
			};
			const put = (path: string, content: string) => {
				const known = disk.get(path);
				disk.set(path, {
					content,
					version: (known?.version ?? 0) + 1,
					inode: known?.inode ?? inode++
				});
				persist();
			};
			const move = (from: string, to: string) => {
				const entry = disk.get(from)!;
				disk.delete(from);
				disk.set(to, entry);
				persist();
			};
			const stat = async (path: string) => {
				const entry = disk.get(path);
				if (!entry) return null;
				return {
					mtimeMs: 1_000 + entry.version,
					size: bytes(entry.content).length,
					revision: await revision(entry.content)
				};
			};
			// A file capability is its path behind a fixed prefix in this mock.
			const grant = async (path: string) => ({
				token: `file:${path}`,
				path,
				stat: await stat(path)
			});
			const pathOf = (value: unknown) => String(value).slice('file:'.length);
			const relative = (path: string) =>
				path.startsWith(`${root}/`) ? path.slice(root.length + 1) : null;
			const projectEntry = async (relativePath: string) => {
				const path = `${root}/${relativePath}`;
				const entry = disk.get(path);
				if (!entry) throw { code: 'not_found', detail: `missing ${relativePath}` };
				return {
					kind: 'markdown',
					relativePath,
					mime: 'text/markdown',
					...(await stat(path))!,
					first: 1,
					second: entry.inode,
					content: entry.content,
					bytes: null
				};
			};
			const snapshot = async () => ({
				rootId,
				token,
				name: 'Disk project',
				entries: await Promise.all(
					[...disk.keys()]
						.map(relative)
						.filter((path): path is string => path !== null)
						.sort()
						.map(projectEntry)
				)
			});
			const invoke = async (command: string, args: Record<string, unknown> = {}) => {
				calls.push(command);
				switch (command) {
					case 'disk_open_dialog': {
						const paths = nextOpen;
						nextOpen = [];
						return Promise.all(paths.map(grant));
					}
					case 'disk_restore_grants':
						return Promise.all([...disk.keys()].map(grant));
					case 'disk_read': {
						const path = pathOf(args.token);
						return { content: disk.get(path)!.content, stat: await stat(path) };
					}
					case 'disk_stat':
						return stat(pathOf(args.token));
					case 'disk_write': {
						const path = pathOf(args.token);
						if ((await revisionAt(path)) !== (args.expectedRevision ?? null))
							throw { code: 'content_conflict', detail: `stale ${path}` };
						put(path, String(args.content));
						return stat(path);
					}
					case 'disk_rename': {
						const path = pathOf(args.token);
						const target = `${path.slice(0, path.lastIndexOf('/'))}/${String(args.name)}`;
						move(path, target);
						return grant(target);
					}
					case 'project_pick_root':
					case 'project_open_root':
					case 'project_refresh':
						return snapshot();
					case 'project_manifest':
						return {
							rootId,
							token,
							entries: (await snapshot()).entries.map(
								({ content: _content, bytes: _bytes, mime: _mime, revision: _revision, ...rest }) =>
									rest
							)
						};
					case 'project_locate':
						return (args.paths as string[]).map((path) => {
							const relativePath = relative(path);
							return relativePath === null ? null : { rootId, relativePath };
						});
					case 'project_read':
						return projectEntry(String(args.relativePath));
					case 'project_write_text': {
						const path = `${root}/${String(args.relativePath)}`;
						// The Rust command accepts the Markdown extensions only.
						if (!/\.(md|markdown|mdx|txt)$/i.test(path))
							throw { code: 'native_error', detail: `extension is not supported: ${path}` };
						if ((await revisionAt(path)) !== (args.expectedRevision ?? null))
							throw { code: 'content_conflict', detail: `stale ${path}` };
						put(path, String(args.content));
						return projectEntry(String(args.relativePath));
					}
					case 'project_rename': {
						const from = `${root}/${String(args.fromPath)}`;
						const to = `${root}/${String(args.toPath)}`;
						if ((await revisionAt(from)) !== args.expectedRevision)
							throw { code: 'content_conflict', detail: `stale ${from}` };
						if (disk.has(to)) throw { code: 'already_exists', detail: `exists ${to}` };
						move(from, to);
						return projectEntry(String(args.toPath));
					}
					case 'plugin:event|listen':
						return 1;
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
			Object.defineProperty(window, '__nativeDisk', {
				value: {
					read: (path: string) => disk.get(path)?.content ?? null,
					write: put,
					remove: (path: string) => {
						disk.delete(path);
						persist();
					},
					paths: () => [...disk.keys()].sort(),
					calls: () => [...calls],
					clearCalls: () => calls.splice(0),
					openNext: (...paths: string[]) => (nextOpen = paths)
				},
				configurable: true
			});
		},
		{ files, root: DISK_ROOT, storeKey: STORE_KEY }
	);
}

export const diskRead = (page: Page, path: string) =>
	page.evaluate((path) => (window as unknown as ProbeWindow).__nativeDisk.read(path), path);

/** Changes a file outside the app. */
export const diskWrite = (page: Page, path: string, content: string) =>
	page.evaluate(
		([path, content]) => (window as unknown as ProbeWindow).__nativeDisk.write(path!, content!),
		[path, content]
	);

/** Deletes a file outside the app. */
export const diskDelete = (page: Page, path: string) =>
	page.evaluate((path) => (window as unknown as ProbeWindow).__nativeDisk.remove(path), path);

export const diskCalls = (page: Page) =>
	page.evaluate(() => (window as unknown as ProbeWindow).__nativeDisk.calls());

export const clearDiskCalls = (page: Page) =>
	page.evaluate(() => (window as unknown as ProbeWindow).__nativeDisk.clearCalls());

/** Opens one file alone through the native dialog. */
export async function openFileAlone(page: Page, path: string): Promise<void> {
	await page.evaluate(
		(path) => (window as unknown as ProbeWindow).__nativeDisk.openNext(path),
		path
	);
	await page.locator('[data-actions-trigger]').click();
	await page
		.getByRole('menu', { name: 'Actions', exact: true })
		.locator('[data-menu-item="import"]')
		.click();
	const name = path.split('/').pop()!.replace(/\.md$/, '');
	// The library numbers a second document with the same name.
	await expect(page.locator('#app-toolbar input[type="text"]')).toHaveValue(
		new RegExp(`^${name}( \\(\\d+\\))?$`)
	);
}
