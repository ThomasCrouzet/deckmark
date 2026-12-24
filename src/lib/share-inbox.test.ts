import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IMPORT_LIMITS } from './config';
import { importShare, recoverShares, type ShareStore } from './share-inbox';

const ORIGIN = 'http://localhost:5173/';

class FakeCache {
	readonly entries = new Map<string, Response>();

	async keys(): Promise<Request[]> {
		return [...this.entries.keys()].map((url) => ({ url }) as Request);
	}

	async match(request: Request | string): Promise<Response | undefined> {
		const url = typeof request === 'string' ? new URL(request, ORIGIN).href : request.url;
		return this.entries.get(url)?.clone();
	}

	async put(request: Request | string, response: Response): Promise<void> {
		const url = typeof request === 'string' ? new URL(request, ORIGIN).href : request.url;
		this.entries.set(url, response.clone());
	}
}

class FakeCaches {
	readonly caches = new Map<string, FakeCache>();

	async has(name: string): Promise<boolean> {
		return this.caches.has(name);
	}

	async open(name: string): Promise<FakeCache> {
		let cache = this.caches.get(name);
		if (!cache) {
			cache = new FakeCache();
			this.caches.set(name, cache);
		}
		return cache;
	}

	async keys(): Promise<string[]> {
		return [...this.caches.keys()];
	}

	async delete(name: string): Promise<boolean> {
		return this.caches.delete(name);
	}
}

async function seedShare(
	caches: FakeCaches,
	name: string,
	files: Array<{ name: string; content: string }>,
	trusted = true
): Promise<void> {
	const cache = await caches.open(name);
	for (const [index, file] of files.entries()) {
		await cache.put(
			new URL(`share-target/file/${index}`, ORIGIN).href,
			new Response(file.content, {
				headers: {
					'content-type': 'text/markdown',
					'x-file-name': encodeURIComponent(file.name)
				}
			})
		);
	}
	await cache.put(new URL('share-target/meta/0', ORIGIN).href, Response.json({ trusted }));
}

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

describe('share import retry', () => {
	let fakeCaches: FakeCaches;

	beforeEach(() => {
		fakeCaches = new FakeCaches();
		vi.stubGlobal('caches', fakeCaches);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('skips a durable document on retry and imports a memory-only document again', async () => {
		const name = 'mdsh-share-1000-retry';
		await seedShare(fakeCaches, name, [
			{ name: 'durable.md', content: '# Durable\n' },
			{ name: 'memory.md', content: '# Memory\n' }
		]);
		const durable = new Set<string>();
		let imported: string[] = [];
		let flushes = 0;
		const store: ShareStore = {
			importFiles: async (files) => {
				imported.push(...files.map((file) => file.name));
				return { createdFrom: files.map((file) => ({ file, id: `id-${file.name}` })) };
			},
			createText: () => {},
			flushPendingAwait: async () => {
				flushes += 1;
				if (flushes === 1) throw new Error('Storage busy');
			},
			hasDocument: (id) => durable.has(id),
			isStandalone: () => true,
			confirm: async () => {
				throw new Error('The trusted share must not ask.');
			}
		};

		await expect(importShare('1000-retry', store)).rejects.toThrow('Storage busy');
		expect(imported).toEqual(['durable.md', 'memory.md']);
		expect(await fakeCaches.has(name)).toBe(true);
		const cache = await fakeCaches.open(name);
		const meta = (await (
			await cache.match(new URL('share-target/meta/0', ORIGIN).href)
		)?.json()) as { documents?: Record<string, string> };
		expect(meta.documents).toEqual({
			'0': 'id-durable.md',
			'1': 'id-memory.md'
		});

		// A reload loads only the document that became durable.
		durable.add('id-durable.md');
		imported = [];
		await importShare('1000-retry', store);
		expect(imported).toEqual(['memory.md']);
		expect(flushes).toBe(2);
		expect(await fakeCaches.has(name)).toBe(false);
	});

	it('recovers each stored share and ignores caches of other names', async () => {
		await seedShare(fakeCaches, 'mdsh-share-1000-first', [
			{ name: 'first.md', content: '# First\n' }
		]);
		await seedShare(fakeCaches, 'mdsh-share-2000-second', [
			{ name: 'second.md', content: '# Second\n' }
		]);
		const other = await fakeCaches.open('mdsh-precache-test');
		await other.put('http://localhost:5173/', new Response('cached'));
		const imported: string[] = [];
		const store: ShareStore = {
			importFiles: async (files) => {
				imported.push(...files.map((file) => file.name));
				return { createdFrom: files.map((file) => ({ file, id: `id-${file.name}` })) };
			},
			createText: () => {},
			flushPendingAwait: async () => {},
			hasDocument: () => false,
			isStandalone: () => true,
			confirm: async () => true
		};

		await recoverShares(store);
		expect(imported.sort()).toEqual(['first.md', 'second.md']);
		expect(await fakeCaches.has('mdsh-share-1000-first')).toBe(false);
		expect(await fakeCaches.has('mdsh-share-2000-second')).toBe(false);
		expect(await fakeCaches.has('mdsh-precache-test')).toBe(true);
	});

	describe('consent', () => {
		const NAME = 'mdsh-share-1000-outside';
		let standalone: boolean;
		let answer: boolean;
		let questions: number[];
		let imported: string[];
		let store: ShareStore;

		beforeEach(() => {
			standalone = false;
			answer = true;
			questions = [];
			imported = [];
			store = {
				importFiles: async (files) => {
					imported.push(...files.map((file) => file.name));
					return { createdFrom: files.map((file) => ({ file, id: `id-${file.name}` })) };
				},
				createText: (shared) => {
					imported.push(shared.title ?? 'text');
					return 'id-text';
				},
				flushPendingAwait: async () => {},
				hasDocument: () => false,
				isStandalone: () => standalone,
				confirm: async (count) => {
					questions.push(count);
					return answer;
				}
			};
		});

		it('imports a share that the installed app received without a question', async () => {
			await seedShare(fakeCaches, NAME, [{ name: 'system.md', content: 'a' }], false);
			standalone = true;
			await importShare('1000-outside', store);
			expect(questions).toEqual([]);
			expect(imported).toEqual(['system.md']);
		});

		it('asks in the installed app for a share that a browser tab left behind', async () => {
			await seedShare(fakeCaches, NAME, [{ name: 'tab.md', content: 'a' }], false);
			standalone = true;
			answer = false;
			await recoverShares(store);
			expect(questions).toEqual([1]);
			expect(imported).toEqual([]);
			expect(await fakeCaches.has(NAME)).toBe(false);
		});

		it('asks again when the tab with an open question moves to the installed app', async () => {
			await seedShare(fakeCaches, NAME, [{ name: 'moved.md', content: 'a' }], false);
			const closedTab = { ...store, confirm: () => Promise.reject(new Error('Tab closed')) };
			await expect(importShare('1000-outside', closedTab)).rejects.toThrow('Tab closed');
			standalone = true;
			answer = false;
			await importShare('1000-outside', store);
			expect(questions).toEqual([1]);
			expect(imported).toEqual([]);
		});

		it('does not ask again after a failed save of an accepted share', async () => {
			await seedShare(fakeCaches, NAME, [{ name: 'accepted.md', content: 'a' }], false);
			const busy = { ...store, flushPendingAwait: () => Promise.reject(new Error('Storage busy')) };
			await expect(importShare('1000-outside', busy)).rejects.toThrow('Storage busy');
			await recoverShares(store);
			expect(questions).toEqual([1]);
			expect(await fakeCaches.has(NAME)).toBe(false);
		});

		it('counts the shared text as a document', async () => {
			await seedShare(fakeCaches, NAME, [], false);
			const cache = await fakeCaches.open(NAME);
			await cache.put(
				new URL('share-target/text/0', ORIGIN).href,
				Response.json({ title: 'Idea', text: 'Body' })
			);
			await importShare('1000-outside', store);
			expect(questions).toEqual([1]);
			expect(imported).toEqual(['Idea']);
		});

		it('leaves a share that the worker still writes, and the share of the page', async () => {
			await seedShare(fakeCaches, NAME, [{ name: 'part.md', content: 'a' }], true);
			(await fakeCaches.open(NAME)).entries.delete(new URL('share-target/meta/0', ORIGIN).href);
			await seedShare(fakeCaches, 'mdsh-share-2000-current', [{ name: 'own.md', content: 'a' }]);
			await recoverShares(store, '2000-current');
			expect(imported).toEqual([]);
			expect(await fakeCaches.has(NAME)).toBe(true);
			expect(await fakeCaches.has('mdsh-share-2000-current')).toBe(true);
		});
	});

	it('serializes two concurrent imports of one share with a Web Lock', async () => {
		const name = 'mdsh-share-1000-lock';
		await seedShare(fakeCaches, name, [{ name: 'locked.md', content: '# Locked\n' }]);
		const tails = new Map<string, Promise<unknown>>();
		const locks = {
			request: (lockName: string, run: () => Promise<unknown>) => {
				const previous = tails.get(lockName) ?? Promise.resolve();
				const next = previous.catch(() => undefined).then(run);
				tails.set(lockName, next);
				return next;
			}
		};
		vi.stubGlobal('navigator', { locks });
		let imports = 0;
		const imported: string[] = [];
		const store: ShareStore = {
			importFiles: async (files) => {
				imports += 1;
				imported.push(...files.map((file) => file.name));
				await new Promise((resolve) => setTimeout(resolve, 20));
				return { createdFrom: files.map((file) => ({ file, id: `id-${file.name}` })) };
			},
			createText: () => {},
			flushPendingAwait: async () => {},
			hasDocument: () => false,
			isStandalone: () => true,
			confirm: async () => true
		};

		await Promise.all([importShare('1000-lock', store), importShare('1000-lock', store)]);
		expect(imports).toBe(1);
		expect(imported).toEqual(['locked.md']);
		expect(await fakeCaches.has(name)).toBe(false);
	});
});
