import { readFileSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';
import { testSource } from './scripts/test-source.mjs';

const e2ePort = process.env.E2E_PORT ?? '4173';
// A project-site run selects the GitHub Pages base path. The build, preview
// server and Playwright base URL must use the same value so a manifest identity
// test cannot pass against the wrong artifact.
const basePath = process.env.BASE_PATH ?? '';
const e2eBaseUrl = `http://127.0.0.1:${e2ePort}${basePath}/`;
// A prebuilt run reuses one verified instrumented build across shards.
// The provenance check fails before the preview server starts when the
// artifact, its inputs or its source do not match this checkout.
const prebuilt = process.env.E2E_PREBUILT === '1';
// Vite preview resolves `manifest.webmanifest` from `static/`, not from the
// emitted `build/` file. A built-artifact case must serve `build/` directly.
const staticPreview = process.env.E2E_STATIC_PREVIEW === '1';
// A balanced shard records the partition identity in its reports. The
// manifest check compares this identity with the planned shard list, so a
// stale selection cannot pass as the current partition.
const shardMetaPath = process.env.E2E_SHARD_META;
const partition = shardMetaPath ? JSON.parse(readFileSync(shardMetaPath, 'utf8')) : null;

/**
 * Playwright end-to-end tests for user workflows.
 * Chromium: full suite (FSA, golden-path, and mobile).
 * WebKit: selected workflows. FSA requires Chromium.
 */
// The PR and release gate runs the full suite on Chromium and the mobile
// projects, and a core set of workflows on Firefox and WebKit. The nightly
// run (E2E_NIGHTLY=1, .github/workflows/e2e-nightly.yml) adds the full
// Firefox and WebKit selections and the benchmark specs. It does not block a
// merge or a release.
const nightly = process.env.E2E_NIGHTLY === '1';

// Benchmark and report specs measure wall-clock time and heap on a shared
// runner. They are not pass or fail checks for a change. The desktop
// web-benchmark job enforces the performance budgets.
const benchmarkSpecs = nightly
	? []
	: [
			'**/representative-editor-report.spec.ts',
			'**/document-memory-plateau.spec.ts',
			'**/image-input-latency.spec.ts',
			'**/editor-publish-stall.spec.ts',
			'**/editor-input-latency.spec.ts',
			'**/presentation-performance.spec.ts'
		];

const firefoxCore = [
	'**/golden-path.spec.ts',
	'**/editor-state.spec.ts',
	'**/keyboard-platform.spec.ts',
	'**/source-fidelity.spec.ts',
	'**/markdown-blank-lines.spec.ts',
	'**/table-editing.spec.ts',
	'**/image-layout.spec.ts',
	'**/image-block-upload.spec.ts',
	'**/import-folder-project.spec.ts',
	'**/image-optimize.spec.ts',
	'**/rich-text-publication.spec.ts',
	'**/editor-tab.spec.ts',
	'**/code-editor.spec.ts',
	'**/search-replace.spec.ts',
	'**/backup-reminder.spec.ts',
	'**/offline-review.spec.ts',
	'**/presentation-export.spec.ts',
	'**/presentation-files.spec.ts',
	'**/docs-site-export-html.spec.ts',
	'**/ime-dialogs.spec.ts',
	'**/prompt-keyboard.spec.ts',
	'**/export-profiles.spec.ts',
	'**/shell-scroll-lock.spec.ts',
	'**/read-data-uri-image.spec.ts',
	'**/share-target.spec.ts'
];

const firefoxFull = [
	'**/backup-drill.spec.ts',
	'**/backup-reminder.spec.ts',
	'**/navigation-stats-scroll.spec.ts',
	'**/json-tools.spec.ts',
	'**/code-editor.spec.ts',
	'**/editor-state.spec.ts',
	'**/toast-overlap.spec.ts',
	'**/golden-path.spec.ts',
	'**/search-replace.spec.ts',
	'**/editor-width.spec.ts',
	'**/image-layout.spec.ts',
	'**/image-resize-budget.spec.ts',
	'**/image-nodeview-proxy.spec.ts',
	'**/image-fetch-policy.spec.ts',
	'**/keyboard-platform.spec.ts',
	'**/editor-tab.spec.ts',
	'**/table-editing.spec.ts',
	'**/wiki-links.spec.ts',
	'**/source-fidelity.spec.ts',
	'**/rich-text-publication.spec.ts',
	'**/container-source-publication.spec.ts',
	'**/markdown-blank-lines.spec.ts',
	'**/save-contention.spec.ts',
	'**/representative-editor-report.spec.ts',
	'**/presentation-editor.spec.ts',
	'**/presentation-export.spec.ts',
	'**/presentation-offline.spec.ts',
	'**/offline-review.spec.ts',
	'**/presentation-files.spec.ts',
	'**/presentation-review.spec.ts',
	'**/presentation-timer.spec.ts',
	'**/presentation-console.spec.ts',
	'**/note-type-guard.spec.ts',
	'**/read-preview-isolation.spec.ts',
	'**/read-annotations.spec.ts',
	'**/read-lifecycle.spec.ts',
	'**/modal-isolation-review.spec.ts',
	'**/modal-initial-focus.spec.ts',
	'**/palette-load-review.spec.ts',
	'**/palette-pagination.spec.ts',
	'**/toolbar-density.spec.ts',
	'**/presentation-toolbar-density.spec.ts',
	'**/presentation-format.spec.ts',
	'**/docs-site-export-svg.spec.ts',
	'**/docs-site-export-html.spec.ts',
	'**/docs-site-search-paths.spec.ts',
	'**/export-download-lifetime.spec.ts',
	'**/dialog-visual-viewport.spec.ts',
	'**/prompt-keyboard.spec.ts',
	'**/code-creation.spec.ts',
	'**/code-block-language.spec.ts',
	'**/ime-dialogs.spec.ts',
	'**/snippets-keyboard.spec.ts',
	'**/frontmatter-properties.spec.ts',
	'**/export-profiles.spec.ts',
	'**/import-decks.spec.ts'
];

const webkitCore = [
	'**/landing.spec.ts',
	'**/golden-path.spec.ts',
	'**/editor-state.spec.ts',
	'**/keyboard-platform.spec.ts',
	'**/source-fidelity.spec.ts',
	'**/markdown-blank-lines.spec.ts',
	'**/table-editing.spec.ts',
	'**/image-layout.spec.ts',
	'**/image-block-upload.spec.ts',
	'**/import-folder-project.spec.ts',
	'**/image-optimize.spec.ts',
	'**/rich-text-publication.spec.ts',
	'**/editor-tab.spec.ts',
	'**/code-editor.spec.ts',
	'**/search-replace.spec.ts',
	'**/backup-reminder.spec.ts',
	'**/offline-review.spec.ts',
	'**/presentation-export.spec.ts',
	'**/presentation-files.spec.ts',
	'**/docs-site-export-html.spec.ts',
	'**/ime-dialogs.spec.ts',
	'**/prompt-keyboard.spec.ts',
	'**/export-profiles.spec.ts',
	'**/shell-scroll-lock.spec.ts',
	'**/read-data-uri-image.spec.ts',
	'**/table-dividers.spec.ts',
	'**/typed-markdown.spec.ts',
	'**/performance-dashboard.spec.ts',
	'**/share-target.spec.ts'
];

const webkitFull = [
	'**/landing.spec.ts',
	'**/backup-drill.spec.ts',
	'**/backup-reminder.spec.ts',
	'**/json-tools.spec.ts',
	'**/code-editor.spec.ts',
	'**/split-view.spec.ts',
	'**/toc-modes.spec.ts',
	'**/navigation-stats-scroll.spec.ts',
	'**/editor-state.spec.ts',
	'**/toast-overlap.spec.ts',
	'**/golden-path.spec.ts',
	'**/search-replace.spec.ts',
	'**/editor-width.spec.ts',
	'**/image-layout.spec.ts',
	'**/image-input-latency.spec.ts',
	'**/image-preview-budget.spec.ts',
	'**/project-media-cache.spec.ts',
	'**/image-resize-budget.spec.ts',
	'**/image-nodeview-proxy.spec.ts',
	'**/image-fetch-policy.spec.ts',
	'**/keyboard-platform.spec.ts',
	'**/editor-tab.spec.ts',
	'**/table-editing.spec.ts',
	'**/wiki-links.spec.ts',
	'**/source-fidelity.spec.ts',
	'**/rich-text-publication.spec.ts',
	'**/container-source-publication.spec.ts',
	'**/markdown-blank-lines.spec.ts',
	'**/save-contention.spec.ts',
	'**/editor-large-note-visibility.spec.ts',
	'**/editor-selection-sync.spec.ts',
	'**/representative-editor-report.spec.ts',
	'**/presentation-editor.spec.ts',
	'**/presentation-export.spec.ts',
	'**/presentation-files.spec.ts',
	'**/offline-review.spec.ts',
	'**/presentation-review.spec.ts',
	'**/presentation-timer.spec.ts',
	'**/presentation-console.spec.ts',
	'**/note-type-guard.spec.ts',
	'**/read-preview-isolation.spec.ts',
	'**/read-annotations.spec.ts',
	'**/read-lifecycle.spec.ts',
	'**/modal-isolation-review.spec.ts',
	'**/modal-initial-focus.spec.ts',
	'**/palette-load-review.spec.ts',
	'**/palette-open-readiness.spec.ts',
	'**/palette-pagination.spec.ts',
	'**/toolbar-density.spec.ts',
	'**/presentation-toolbar-density.spec.ts',
	'**/presentation-format.spec.ts',
	'**/docs-site-export-svg.spec.ts',
	'**/docs-site-export-html.spec.ts',
	'**/docs-site-search-paths.spec.ts',
	'**/image-source-incremental.spec.ts',
	'**/docs-site-fragments.spec.ts',
	'**/export-download-lifetime.spec.ts',
	'**/dialog-visual-viewport.spec.ts',
	'**/prompt-keyboard.spec.ts',
	'**/code-creation.spec.ts',
	'**/code-block-language.spec.ts',
	'**/ime-dialogs.spec.ts',
	'**/snippets-keyboard.spec.ts',
	'**/frontmatter-properties.spec.ts',
	'**/export-profiles.spec.ts',
	'**/backup-control-characters.spec.ts',
	'**/docs-site-export-active-content.spec.ts',
	'**/import-decks.spec.ts'
];

const firefoxSpecs = nightly ? [...new Set([...firefoxCore, ...firefoxFull])] : firefoxCore;
const webkitSpecs = nightly ? [...new Set([...webkitCore, ...webkitFull])] : webkitCore;

export default defineConfig({
	testDir: './e2e',
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	// Retry once in CI for a temporary CPU or network failure. A test that
	// passes only on its retry is reported as flaky, and the shard check fails
	// it unless e2e/flaky-quarantine.json lists it.
	// Seed data in source mode through helpers.writeSourceContent.
	// Do not depend on asynchronous restoration of `mdsh:mode`.
	retries: process.env.CI ? 1 : 0,
	// Stop a CI shard at its first hard failure. Playwright counts a test as
	// failed only after its last retry, so a flaky pass does not stop the
	// shard. Set E2E_MAX_FAILURES=0 to run every test of a diagnostic run.
	maxFailures: process.env.CI && process.env.E2E_MAX_FAILURES !== '0' ? 1 : 0,
	...(process.env.CI ? { workers: 1 } : {}),
	captureGitInfo: { commit: true, diff: true },
	metadata: {
		...testSource(),
		nodeVersion: process.version,
		prebuilt,
		staticPreview,
		basePath,
		partition,
		repeatCommand: 'npx playwright test --ignore-snapshots --grep-invert "Snapshots visuels"'
	},
	reporter: [
		...(process.env.CI ? ([['github']] as const) : []),
		['list'],
		['html', { outputFolder: 'playwright-report', open: 'never' }],
		['json', { outputFile: 'test-results/results.json' }],
		['./scripts/source-fidelity-reporter.mjs']
	],
	use: {
		baseURL: e2eBaseUrl,
		// With one retry, the failed first attempt of a flaky test is the useful
		// trace. `on-first-retry` keeps only the second attempt, which often
		// passes. Specs that set `trace: 'off'` keep it off.
		trace: process.env.CI ? 'retain-on-first-failure' : 'retain-on-failure',
		screenshot: 'only-on-failure',
		// The UI defaults to English and detects navigator.language.
		// These tests check French strings, so use fr-FR.
		// locale-en.spec.ts checks English. TypeScript checks catalog key parity.
		locale: 'fr-FR',
		// A stored editor mode is the mark of an earlier session. It keeps the
		// first-run samples out of every spec that expects an empty library.
		// first-run-welcome.spec.ts clears it.
		storageState: {
			cookies: [],
			origins: [
				{
					origin: new URL(e2eBaseUrl).origin,
					localStorage: [{ name: 'mdsh:mode', value: 'wysiwyg' }]
				}
			]
		}
	},
	projects: [
		{
			name: 'chromium',
			use: { ...devices['Desktop Chrome'] },
			// Mobile tests expect the Sidebar drawer. Exclude them from the desktop suite.
			testIgnore: [
				'**/mobile.spec.ts',
				'**/presentation-mobile.spec.ts',
				'**/frontmatter-number-touch.spec.ts',
				...benchmarkSpecs
			]
		},
		{
			// Test the Sidebar drawer and presentation touch paths in mobile specs only.
			// The desktop project covers the other paths.
			// Pixel 5 uses `defaultBrowserType: chromium`; iPhone 13 does not.
			// CI installs Chromium with `npx playwright install --with-deps chromium`.
			name: 'mobile-chromium',
			use: { ...devices['Pixel 5'] },
			testMatch: [
				'**/mobile.spec.ts',
				'**/presentation-mobile.spec.ts',
				'**/presentation-responsive-tasks.spec.ts',
				'**/presentation-visual-viewport.spec.ts',
				'**/safe-area.spec.ts',
				'**/frontmatter-number-touch.spec.ts',
				'**/image-optimize.spec.ts'
			]
		},
		{
			name: 'firefox',
			use: { ...devices['Desktop Firefox'] },
			testMatch: firefoxSpecs
		},
		{
			// WebKit covers persistence, content editing, layout, and source preservation.
			// FSA-dependent tests remain intentionally limited to Chromium.
			name: 'webkit',
			use: { ...devices['Desktop Safari'] },
			testMatch: webkitSpecs
		},
		{
			name: 'mobile-webkit',
			use: { ...devices['iPhone 13'] },
			testMatch: [
				'**/mobile.spec.ts',
				'**/presentation-mobile.spec.ts',
				'**/frontmatter-number-touch.spec.ts',
				'**/image-optimize.spec.ts'
			]
		}
	],
	webServer: {
		env: { VITE_SOURCE_FIDELITY_METRICS: '1' },
		command: prebuilt
			? `node scripts/build-provenance.mjs verify --kind e2e --instrumentation source-fidelity && node scripts/preview-build.mjs --host 127.0.0.1 --port ${e2ePort} --base-path ${basePath}`
			: staticPreview
				? `npm run build && node scripts/preview-build.mjs --host 127.0.0.1 --port ${e2ePort} --base-path ${basePath}`
				: `npm run build && npm run preview -- --host 127.0.0.1 --port ${e2ePort} --strictPort`,
		// The SvelteKit preview server answers HEAD with 404 for the HTML route but
		// with 200 for a static file. Use the emitted manifest as the readiness URL.
		url: `${e2eBaseUrl}manifest.webmanifest`,
		// Do not reuse an unknown server.
		// Another project on this port would make the tests check the wrong application.
		reuseExistingServer: false,
		timeout: 120_000,
		stdout: 'ignore',
		stderr: 'pipe'
	}
});
