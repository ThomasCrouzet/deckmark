import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config.ts';

// The specs of the Desktop edition: agents (issue #976), files on disk (issues
// #1035 to #1038, #1042, #1056), the capture shortcut and the Desktop texts
// (issue #1048). The native-smoke job
// builds the Desktop edition into build/ before this config serves those
// exact bytes, so the specs exercise the same tree as the native checks.
// Local run: npm run build:desktop, then
// AGENT_DESKTOP=1 npx playwright test --config=playwright.agent.config.ts
const { webServer: _webServer, projects: _projects, ...rest } = base;

// One switch runs each spec group of this config. The workers inherit it.
if (process.env.AGENT_DESKTOP === '1') {
	process.env.NATIVE_PROJECT_DESKTOP = '1';
	process.env.CAPTURE_REVIEW_DESKTOP = '1';
	process.env.E2E_EDITION = 'desktop';
}

const port = Number(process.env.AGENT_E2E_PORT ?? 4431);

export default defineConfig({
	...rest,
	// The macOS runner has three cores. One worker needs about 20 minutes here.
	...(process.env.CI ? { workers: 2 } : {}),
	testMatch: [
		'**/agent-*.spec.ts',
		'**/native-disk-state.spec.ts',
		'**/capture-shortcut-desktop.spec.ts',
		'**/desktop-texts.spec.ts'
	],
	webServer: {
		command: `node scripts/preview-build.mjs --host 127.0.0.1 --port ${port}`,
		url: `http://127.0.0.1:${port}/manifest.webmanifest`,
		reuseExistingServer: false,
		timeout: 120_000,
		stdout: 'ignore',
		stderr: 'pipe'
	},
	use: {
		...rest.use,
		baseURL: `http://127.0.0.1:${port}/`,
		// The base storage state names the default port origin; the agent
		// specs reset the app state themselves.
		storageState: undefined
	},
	projects: [
		{ name: 'chromium', use: { ...devices['Desktop Chrome'] } },
		{ name: 'webkit', use: { ...devices['Desktop Safari'] } }
	]
});
