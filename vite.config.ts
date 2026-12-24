import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv } from 'vite';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { bundleGraphPlugin } from './scripts/bundle-graph.mjs';

const dev = process.env.NODE_ENV !== 'production';
const repoBase = (process.env.BASE_PATH ?? '') as '' | `/${string}`;
const edition =
	process.env.VITE_EDITION === 'desktop' || (dev && !process.env.VITE_EDITION) ? 'desktop' : 'web';
const nativeStub = fileURLToPath(
	new URL('./src/lib/edition/web/tauri-api-stub.ts', import.meta.url)
);
const mermaidElkStub = fileURLToPath(
	new URL('./src/lib/render/mermaid-elk-stub.ts', import.meta.url)
);

export default defineConfig(({ mode }) => {
	// Vite does not load `.env.local` into `process.env` for this configuration.
	// Application code receives it through `import.meta.env`. Use `loadEnv` here.
	const env = loadEnv(mode, process.cwd(), 'VITE_');
	// Contributors can add short MagicDNS hostnames outside `.ts.net`.
	// Keep machine-specific names in `.env.local`: VITE_DEV_ALLOWED_HOSTS=my-machine.
	const extraAllowedHosts = (env.VITE_DEV_ALLOWED_HOSTS ?? '')
		.split(',')
		.map((h) => h.trim())
		.filter(Boolean);

	return {
		server: {
			// The development server binds to the Tailscale IP (see `make dev`).
			// Allow MagicDNS Host headers without triggering DNS rebinding protection.
			// `.ts.net` covers `<machine>.tail-XXXX.ts.net`.
			// Use `VITE_DEV_ALLOWED_HOSTS` for additional short hostnames.
			// Vite reads `server.*` only in development and preview, not production.
			allowedHosts: ['.ts.net', ...extraAllowedHosts]
		},
		resolve: {
			alias: [
				...(edition === 'web'
					? [
							{ find: '@tauri-apps/api/core', replacement: nativeStub },
							{ find: '@tauri-apps/api/event', replacement: nativeStub },
							{ find: '@tauri-apps/api/menu', replacement: nativeStub },
							{
								find: '#lib/ai/native.js',
								replacement: fileURLToPath(
									new URL('./src/lib/edition/web/ai-native-stub.ts', import.meta.url)
								)
							},
							{
								find: '#lib/desktop-shell.js',
								replacement: fileURLToPath(
									new URL('./src/lib/desktop-shell.web.ts', import.meta.url)
								)
							},
							{
								find: '#lib/git-panel.js',
								replacement: fileURLToPath(
									new URL('./src/lib/edition/web/git-panel.ts', import.meta.url)
								)
							},
							{
								find: '#lib/capture-surface.js',
								replacement: fileURLToPath(
									new URL('./src/lib/capture-surface.web.ts', import.meta.url)
								)
							},
							{
								find: '#lib/presentation/audience-native.js',
								replacement: fileURLToPath(
									new URL('./src/lib/presentation/audience-native.web.ts', import.meta.url)
								)
							},
							{
								find: '#lib/capture-native.js',
								replacement: fileURLToPath(
									new URL('./src/lib/capture-native.web.ts', import.meta.url)
								)
							}
						]
					: [])
			]
		},
		define: {
			'import.meta.env.VITE_EDITION': JSON.stringify(edition),
			// Mermaid includes Vue (esm-bundler), which needs these tree-shaking flags.
			// These flags prevent console warnings and improve dead-code removal.
			__VUE_OPTIONS_API__: 'false',
			__VUE_PROD_DEVTOOLS__: 'false',
			__VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false'
		},
		plugins: [
			{
				// The editor theme imports KaTeX CSS. Drop that import so Vite does not
				// emit hashed duplicate fonts. The editor mounts the static stylesheet.
				name: 'drop-bundled-katex-stylesheet',
				enforce: 'pre',
				load(id: string) {
					const filePath = id.split('?')[0] ?? '';
					if (!filePath.endsWith('/@milkdown/crepe/lib/theme/common/style.css')) return null;
					const dir = filePath.slice(0, filePath.lastIndexOf('/'));
					const latex = readFileSync(`${dir}/latex.css`, 'utf8').replace(
						"@import 'katex/dist/katex.min.css';",
						''
					);
					return readFileSync(filePath, 'utf8').replace("@import './latex.css';", latex);
				}
			},
			{
				// Mermaid keeps each layout engine behind a dynamic import. ELK adds
				// about 1.5 MB of code, and the dagre layout stays pinned in
				// `src/lib/render/sanitize-html.ts`, so the ELK engine is unreachable.
				// Resolve its module to a small stub and keep the bytes out of the build.
				name: 'mermaid-elk-stub',
				enforce: 'pre',
				resolveId(source: string, importer: string | undefined) {
					if (!importer?.includes('/node_modules/mermaid/')) return null;
					return /^\.\/elk-[A-Za-z0-9_-]+\.mjs$/.test(source) ? mermaidElkStub : null;
				}
			},
			tailwindcss(),
			sveltekit({
				compilerOptions: {
					runes: ({ filename }) =>
						filename.split(/[/\\]/).includes('node_modules') ? undefined : true
				},
				adapter: adapter({ fallback: 'index.html', precompress: false, strict: true }),
				paths: { base: dev ? '' : repoBase },
				prerender: {
					// With ssr = false, static HTML contains only the hydration shell.
					// Internal anchors, including the #main skip link, resolve after hydration.
					handleMissingId: 'ignore'
				},
				csp: {
					mode: 'hash',
					directives: {
						'default-src': ['self'],
						// No runtime dependency creates WebAssembly instances (checked with mermaid 11.16, katex, and highlight.js).
						// Do not add wasm-unsafe-eval.
						// Mermaid/KaTeX e2e tests use the built app with this CSP.
						// They check whether a future dependency needs WebAssembly.
						'script-src': ['self'],
						'style-src': ['self', 'unsafe-inline'],
						'font-src': ['self', 'data:'],
						'img-src': ['self', 'data:', 'blob:'],
						'media-src': ['self', 'blob:'],
						// HTTPS has two consumers, both after a user action: the remote
						// image fetch that the document consent allows
						// (src/lib/render/image-media.ts) and the AI endpoint that the user sets
						// (src/lib/ai/openai-compatible.ts). Keep it until both change.
						'connect-src': ['self', 'https:'],
						'worker-src': ['self', 'blob:'],
						'base-uri': ['self'],
						'form-action': ['none'],
						// Permit local PDF previews. Keep network frames blocked.
						'frame-src': ['blob:'],
						// Prevent third-party sites from embedding mdsh (clickjacking).
						'frame-ancestors': ['none'],
						// Block `<object>`, `<embed>`, and `<applet>`. The app does not need them.
						'object-src': ['none']
					}
				}
			}),
			bundleGraphPlugin()
		],
		build: {
			rolldownOptions: {
				output: {
					// Merge tiny generated chunks without removing offline features from the precache.
					// Group only lazy-loaded libraries large enough to need a separate chunk.
					// In commit 3f5b5ad, grouping Mermaid moved `__vitePreload` into its chunk.
					// The app entry then imported Mermaid statically and loaded 2.5 MiB before first paint.
					// Only render/markdown.ts uses DOMPurify; that module belongs to render-core.
					// After the build, check that the entry does not import these chunks statically.
					// See the production build troubleshooting instructions.
					//
					// §1.4 - Do not force Mermaid into a manual chunk.
					// The June 2026 build confirmed a separate bundler chunk (about 115 KB gzip).
					// Both render/markdown.ts and milkdown-mermaid-preview.ts use dynamic imports.
					// The renderer also checks `mermaidCodes.length > 0`.
					// Mermaid stays outside the static entry/node graph. Documents without diagrams do not load it.
					// This meets the roadmap isolation requirement.
					codeSplitting: {
						minSize: 3000,
						groups: [
							{
								name(id: string): string | null {
									// Startup state, notices, editor counters and small editor helpers
									// use one offline resource. The counter core stays in the lazy
									// statistics chunk.
									// The image and PDF viewers share the binary view helpers. Keep
									// them in this existing resource to avoid one extra precache entry.
									if (
										id.endsWith('/src/lib/files.svelte.ts') ||
										id.endsWith('/src/lib/components/Toasts.svelte') ||
										id.endsWith('/src/lib/editor-perf.ts') ||
										id.endsWith('/src/lib/code/native-adapter.ts') ||
										id.endsWith('/src/lib/services/binary-view-plan.ts') ||
										id.endsWith('/src/lib/services/binary-view-render.ts') ||
										id.endsWith('/src/lib/edition/web/tauri-api-stub.ts')
									)
										return 'workspace-state';
									// Two 22-byte SvelteKit facades for app state and paths would
									// each hold one precache entry for a re-export only. Merge them
									// into the startup state resource.
									if (
										id.includes('/node_modules/@sveltejs/kit/src/runtime/app/state/') ||
										id.includes('/node_modules/@sveltejs/kit/src/runtime/app/paths/')
									)
										return 'workspace-state';
									// The lazy wiki index stays in one offline resource.
									if (id.endsWith('/src/lib/wiki-link-index.ts')) return 'workspace-state';
									// These dependency-free helpers share one small offline resource.
									if (id.endsWith('/src/lib/config.ts') || id.endsWith('/src/lib/abort.ts'))
										return 'operation-utils';
									// The desktop bridge stays lazy and uses one offline resource.
									if (id.includes('node_modules/@tauri-apps/api/')) return 'desktop-api';
									// Share icon components across panels to limit precache requests.
									if (id.includes('node_modules/@lucide/svelte/')) return 'icons';
									// The lazy image Markdown helper and render identity helpers share
									// the existing render-core resource. No boot entry imports them.
									if (
										id.endsWith('/src/lib/render/image-markdown.ts') ||
										id.endsWith('/src/lib/render/render-identity.ts') ||
										id.endsWith('/src/lib/render/render-stages.ts')
									)
										return 'render-core';
									if (id.includes('node_modules/marked/')) return 'render-core';
									// The lazy diagram vendor stays in one offline resource for Mermaid.
									if (id.includes('node_modules/d3-shape/')) return 'render-diagram';
									if (id.includes('node_modules/highlight.js/')) return 'render-highlight';
									if (id.includes('node_modules/katex/')) return 'render-math';
									if (id.includes('node_modules/jszip/')) return 'export-zip';
									if (id.includes('node_modules/js-yaml/')) return 'frontmatter';
									return null;
								}
							}
						]
					}
				}
			}
		}
	};
});
