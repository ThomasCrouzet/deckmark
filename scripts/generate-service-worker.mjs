import { createHash } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { generateSW } from 'workbox-build';

const projectRoot = resolve(import.meta.dirname, '..');
const buildDirectory = resolve(projectRoot, 'build');
const basePath = process.env.BASE_PATH ?? '';

if (basePath && !/^\/(?:[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*)$/.test(basePath)) {
	throw new Error('BASE_PATH must be empty or a leading-slash path without a final slash.');
}

async function isMermaidElkChunk(url) {
	if (!url.includes('/chunks/') || !url.endsWith('.js')) return false;
	const path = resolve(buildDirectory, url);
	try {
		if ((await stat(path)).size < 1_000_000) return false;
		return (await readFile(path, 'utf8')).includes('org.eclipse.elk');
	} catch (error) {
		if (error?.code === 'ENOENT') return false;
		throw error;
	}
}

function chunkClosure(manifest, roots, followDynamic, skip) {
	const seen = new Set();
	const queue = [...roots];
	while (queue.length > 0) {
		const key = queue.pop();
		if (seen.has(key)) continue;
		seen.add(key);
		const entry = manifest[key];
		if (!entry) continue;
		const nextKeys = [
			...(entry.imports ?? []),
			...(followDynamic ? (entry.dynamicImports ?? []) : [])
		];
		for (const next of nextKeys) {
			if (skip?.(next)) continue;
			queue.push(next);
		}
	}
	return seen;
}

async function findMermaidExtras() {
	const manifest = JSON.parse(
		await readFile(resolve(projectRoot, '.svelte-kit/output/client/.vite/manifest.json'), 'utf8')
	);
	const entries = Object.entries(manifest);
	const isMermaid = (key) =>
		key.includes('node_modules/mermaid/') || key.includes('node_modules/@mermaid-js/');
	const shellRoots = entries
		.filter(
			([key, entry]) =>
				!isMermaid(key) &&
				!isMermaid(entry.file ?? '') &&
				(!key.startsWith('_') || entry.isEntry || key.includes('worker'))
		)
		.map(([key]) => key);
	const shellFiles = new Set(
		[...chunkClosure(manifest, shellRoots, true, isMermaid)]
			.map((key) => manifest[key]?.file)
			.filter(Boolean)
	);
	const mermaidRoots = entries.filter(([key]) => isMermaid(key)).map(([key]) => key);
	return [
		...new Set(
			[...chunkClosure(manifest, mermaidRoots, true)]
				.map((key) => manifest[key]?.file)
				.filter((file) => file && !shellFiles.has(file))
		)
	].sort();
}

// The page imports these modules on each start, after its static graph runs.
// Without a hint, the browser finds each one a network round trip later.
const STARTUP_MODULES = [
	'src/lib/i18n/messages/en.ts',
	'src/lib/draft-access.ts',
	'src/lib/snippet-hooks.ts',
	'src/lib/trash-summary-hooks.ts',
	'src/lib/trash-summary-read.ts'
];

async function injectRoutePreloads() {
	const indexPath = resolve(buildDirectory, 'index.html');
	const manifestPath = resolve(projectRoot, '.svelte-kit/output/client/.vite/manifest.json');
	const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
	const html = await readFile(indexPath, 'utf8');
	const roots = Object.entries(manifest)
		.filter(([key, entry]) => /\/nodes\/[12]\.js$/.test(key) && entry.isEntry)
		.map(([key]) => key);
	const missing = STARTUP_MODULES.filter((key) => !manifest[key]);
	if (missing.length > 0) throw new Error(`Startup modules have no chunk: ${missing.join(', ')}`);
	const entries = [...chunkClosure(manifest, [...roots, ...STARTUP_MODULES], false)].map(
		(key) => manifest[key]
	);
	const scripts = new Set(entries.map((entry) => entry?.file).filter(Boolean));
	const styles = new Set(entries.flatMap((entry) => entry?.css ?? []));
	const hint = (files, attributes) =>
		[...files]
			.map((file) => `${basePath}/${file}`)
			.filter((href) => !html.includes(`href="${href}"`))
			.map((href) => `<link href="${href}" ${attributes}>`);
	// The bundler loads each style sheet with anonymous CORS. A hint without the
	// same mode is not used, and the browser gets the file twice.
	const links = [
		...hint(styles, 'rel="preload" as="style" crossorigin'),
		...hint(scripts, 'rel="modulepreload"')
	];
	if (links.length > 0) {
		const headEnd = html.indexOf('</head>');
		if (headEnd === -1) throw new Error('build/index.html has no closing head tag.');
		await writeFile(indexPath, html.slice(0, headEnd) + links.join('') + html.slice(headEnd));
	}
}

const mermaidExtras = await findMermaidExtras();
const mermaidExtraSet = new Set(mermaidExtras);
const extraUrls = mermaidExtras.map((file) => `${basePath}/${file}`);
const clientManifest = JSON.parse(
	await readFile(resolve(projectRoot, '.svelte-kit/output/client/.vite/manifest.json'), 'utf8')
);
const buildHash = createHash('sha256')
	.update(
		JSON.stringify(
			Object.keys(clientManifest)
				.sort()
				.map((key) => clientManifest[key].file ?? '')
		)
	)
	.digest('hex')
	.slice(0, 12);
const extraCacheName = `mdsh-offline-extras-${buildHash}`;
await writeFile(
	resolve(buildDirectory, 'offline-extras.json'),
	JSON.stringify({ cacheName: extraCacheName, urls: extraUrls }) + '\n'
);

function escapeRegExp(value) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function transformManifest(entries) {
	const manifest = [];
	for (const entry of entries) {
		if (entry.url === 'manifest.webmanifest') continue;
		if (await isMermaidElkChunk(entry.url)) continue;
		if (mermaidExtraSet.has(entry.url)) continue;
		manifest.push(entry.url === 'index.html' ? { ...entry, url: `${basePath}/` } : entry);
	}
	return { manifest };
}

await stat(resolve(buildDirectory, 'index.html'));
await injectRoutePreloads();

const result = await generateSW({
	globDirectory: buildDirectory,
	globPatterns: [
		'_app/immutable/entry/*.js',
		'_app/immutable/nodes/*.js',
		'_app/immutable/chunks/*.js',
		'_app/immutable/workers/*.js',
		'_app/immutable/assets/*.{css,woff2}',
		'print/*.css',
		'katex/**/*.css',
		'katex/**/*.woff2',
		'index.html',
		'favicon.{ico,svg}',
		'brand/logo-{dark,light}.svg',
		'apple-touch-icon-180x180.png',
		'maskable-icon-512x512.png',
		'pwa-{64x64,192x192,512x512}.png',
		'manifest.webmanifest'
	],
	// The production host must not publish the service worker source maps.
	sourcemap: false,
	maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
	manifestTransforms: [transformManifest],
	runtimeCaching:
		mermaidExtras.length > 0
			? [
					{
						urlPattern: new RegExp(`/(?:${mermaidExtras.map(escapeRegExp).join('|')})$`),
						handler: 'CacheFirst',
						options: {
							cacheName: extraCacheName,
							cacheableResponse: { statuses: [0, 200] }
						}
					}
				]
			: [],
	navigateFallback: `${basePath}/`,
	// The public pages are separate documents. The app must not replace them.
	navigateFallbackDenylist: [
		/^\/api/,
		new RegExp(
			`^${escapeRegExp(basePath)}/(?:(?:roadmap|gallery)(?:-fr)?(?:\\.html)?(?:\\?|$)|gallery-files/)`
		)
	],
	cleanupOutdatedCaches: true,
	clientsClaim: false,
	skipWaiting: false,
	swDest: resolve(buildDirectory, 'sw.js')
});

for (const warning of result.warnings) console.warn(warning);
if (result.count === 0) throw new Error('The service worker precache manifest is empty.');
const serviceWorkerPath = resolve(buildDirectory, 'sw.js');
await stat(serviceWorkerPath);
const cleanup = `self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(
        names
          .filter((name) => name.startsWith('mdsh-offline-extras-') && name !== ${JSON.stringify(extraCacheName)})
          .map((name) => caches.delete(name))
      )
    )
  );
});
`;
// Desktop Complete has no web manifest, so only the web edition receives shares.
const shareTarget =
	process.env.VITE_EDITION === 'desktop'
		? ''
		: `(() => {\n${await readFile(resolve(projectRoot, 'scripts/share-target-worker.js'), 'utf8')}})();\n`;
await writeFile(
	serviceWorkerPath,
	(await readFile(serviceWorkerPath, 'utf8')) + cleanup + shareTarget
);
console.log(
	`service worker: ${result.count} files / ${result.size} bytes; ${mermaidExtras.length} offline extras cached after idle in ${extraCacheName}`
);
