import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resetAppState } from './helpers';

// Git belongs to the DeckMark Desktop edition. The default Playwright server
// builds DeckMark Web, where the panel cannot mount. Set GIT_REVIEW_DESKTOP=1 and
// serve a desktop build to run this workflow. The retained failure risks are in
// docs/TESTING.md. A browser result does not replace native WebView evidence.

const projectId = 'native-git-review-project';
const rootId = 'native-git-review-root';
const longPath = 'long.md';
const hugePath = 'huge.md';
const errorPath = 'error.md';
const longDiff = Array.from({ length: 2600 }, (_, index) => {
	const line = `line ${String(index + 1).padStart(4, '0')}`;
	return index === 2599 ? `${line} END` : line;
}).join('\n');
const diffFixture = `${longDiff}\n`;
const stagedDiff = Array.from({ length: 2600 }, (_, index) => {
	const line = `staged line ${String(index + 1).padStart(4, '0')}`;
	return index === 2599 ? `${line} STAGED-END` : line;
}).join('\n');
const stagedDiffFixture = `${stagedDiff}\n`;

const status = {
	repository: 'self',
	repositoryName: null,
	branch: 'main',
	head: 'a'.repeat(40),
	detached: false,
	initial: false,
	stagedTree: 'b'.repeat(40),
	clean: false,
	dirty: true,
	conflicts: [],
	nestedRepositories: [],
	nestedScanTruncated: false,
	outsideChanges: 0,
	files: [
		{
			path: longPath,
			originalPath: null,
			index: '.',
			worktree: 'M',
			untracked: false,
			conflicted: false
		},
		{
			path: hugePath,
			originalPath: null,
			index: '.',
			worktree: 'M',
			untracked: false,
			conflicted: false
		},
		{
			path: errorPath,
			originalPath: null,
			index: '.',
			worktree: 'M',
			untracked: false,
			conflicted: false
		}
	]
};

type DiffPair = { worktree: string; staged: string };

// Mock the native commands that the Git panel and the Projects panel call.
// `diffs['*']` answers any path without its own entry.
async function mockNativeGit(
	page: Page,
	{
		status,
		diffs,
		errors = {},
		log = []
	}: {
		status: unknown;
		diffs: Record<string, DiffPair>;
		errors?: Record<string, { code: string; detail: string }>;
		log?: unknown[];
	}
) {
	await page.addInitScript(
		({ diffs, errors, status, log, rootId }) => {
			const invoke = async (command: string, args: Record<string, unknown> = {}) => {
				switch (command) {
					case 'git_status':
						return status;
					case 'git_log':
						return log;
					case 'git_diff': {
						const path = String(args.path);
						if (errors[path]) throw errors[path];
						const pair = diffs[path] ?? diffs['*'];
						return args.staged === true ? pair.staged : pair.worktree;
					}
					case 'project_open_root':
						return {
							rootId,
							token: 'native-git-review-token',
							name: 'Native Git review',
							entries: []
						};
					case 'project_refresh':
						return {
							rootId,
							token: 'native-git-review-token',
							name: 'Native Git review',
							entries: []
						};
					case 'project_manifest':
						return { rootId, token: 'native-git-review-token', entries: [] };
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
		},
		{ diffs, errors, status, log, rootId }
	);
}

// Seed one project linked to the mocked native root, then open its Git panel.
async function openGitPanel(page: Page) {
	await resetAppState(page);
	await page.evaluate(
		({ projectId, rootId }) =>
			new Promise<void>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const transaction = database.transaction('projects', 'readwrite');
					transaction.objectStore('projects').put({
						id: projectId,
						name: 'Native Git review',
						createdAt: Date.now(),
						updatedAt: Date.now(),
						nativeRootId: rootId
					});
					transaction.oncomplete = () => {
						database.close();
						resolve();
					};
					transaction.onerror = () => {
						database.close();
						reject(transaction.error);
					};
				};
			}),
		{ projectId, rootId }
	);

	await page.getByTestId('projects-open').click();
	const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
	await expect(panel).toBeVisible();
	await panel.locator('select').first().selectOption(projectId);
	const gitButton = panel.getByTestId('project-git');
	await expect(gitButton).toBeVisible();
	await gitButton.click();
}

test('reviews the final hunk of a 2600-line diff and reports the native size limit', async ({
	page,
	context
}, info: TestInfo) => {
	test.skip(
		process.env.GIT_REVIEW_DESKTOP !== '1',
		'Requires a DeckMark Desktop build and GIT_REVIEW_DESKTOP=1.'
	);
	// Two 2600-line fixtures and two paging round trips need more than the default.
	test.setTimeout(90_000);
	await mockNativeGit(page, {
		status,
		diffs: { '*': { worktree: diffFixture, staged: stagedDiffFixture } },
		errors: {
			// The native commands reject with a typed error (src-tauri/src/native_error.rs).
			[hugePath]: { code: 'git_output_too_large', detail: 'Git output exceeds the 1 MiB limit' },
			[errorPath]: { code: 'git_command_failed', detail: 'Git permission denied' }
		}
	});

	await openGitPanel(page);

	const gitPanel = page.getByTestId('git-panel');
	await expect(gitPanel).toBeVisible({ timeout: 15_000 });
	await gitPanel.getByRole('button', { name: new RegExp(longPath.replace('.', '\\.')) }).click();

	const diffList = gitPanel.getByRole('list', { name: new RegExp(longPath.replace('.', '\\.')) });
	await expect(diffList).toBeVisible();
	await expect(diffList.locator('li')).toHaveCount(2000);
	await expect(gitPanel.getByText('line 2600 END', { exact: true })).toHaveCount(0);
	await expect(gitPanel.getByTestId('git-diff-range')).toHaveAttribute(
		'data-review-state',
		'partial'
	);

	const lineInListViewport = (marker: string) =>
		diffList.evaluate((list, text) => {
			const line = [...list.querySelectorAll('li')].find((node) =>
				node.textContent?.includes(text)
			);
			if (!line) return false;
			const listRect = list.getBoundingClientRect();
			const lineRect = line.getBoundingClientRect();
			return lineRect.top >= listRect.top - 1 && lineRect.bottom <= listRect.bottom + 1;
		}, marker);

	// A user can scroll the first page to its end before choosing another section.
	await diffList.evaluate((list) => {
		list.scrollTop = list.scrollHeight;
	});
	await gitPanel.getByTestId('git-diff-last').click();
	await expect(gitPanel.getByTestId('git-diff-range')).toHaveAttribute(
		'data-review-state',
		'complete'
	);
	await expect(diffList.locator('li')).toHaveCount(600);
	await expect.poll(() => lineInListViewport('line 2600 END')).toBe(true);
	await expect(
		gitPanel.getByRole('heading', { name: new RegExp(longPath.replace('.', '\\.')) })
	).toBeVisible();
	await expect(gitPanel.getByRole('button', { name: 'Espace de travail' })).toBeVisible();

	const next = gitPanel.getByTestId('git-diff-next');
	await expect(next).toHaveAttribute('aria-disabled', 'true');
	await diffList.evaluate((list) => {
		list.scrollTop = 200;
	});
	await next.focus();
	await next.evaluate((element) => (element as HTMLButtonElement).click());
	await expect.poll(() => diffList.evaluate((list) => list.scrollTop)).toBe(200);
	await expect(next).toBeFocused();

	const first = gitPanel.getByTestId('git-diff-first');
	await first.focus();
	await page.keyboard.press('Enter');
	await expect(gitPanel.getByTestId('git-diff-range')).toHaveAttribute(
		'data-review-state',
		'partial'
	);
	await expect(first).toBeFocused();
	await expect.poll(() => diffList.evaluate((list) => list.scrollTop)).toBe(0);
	expect(await lineInListViewport('line 0001')).toBe(true);
	await expect(gitPanel.getByText('line 2600 END', { exact: true })).toHaveCount(0);

	await expect(first).toHaveAttribute('aria-disabled', 'true');
	await diffList.evaluate((list) => {
		list.scrollTop = 500;
	});
	await first.evaluate((element) => (element as HTMLButtonElement).click());
	await expect.poll(() => diffList.evaluate((list) => list.scrollTop)).toBe(500);
	await expect(first).toBeFocused();

	// Real Tab traversal, not programmatic focus. From First, each Tab must reach
	// the next section control in DOM order, and Enter must change the section
	// while focus stays on the activated control.
	const previous = gitPanel.getByTestId('git-diff-previous');
	const last = gitPanel.getByTestId('git-diff-last');
	await first.focus();
	await page.keyboard.press('Tab');
	await expect(previous).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(next).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(last).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(gitPanel.getByTestId('git-diff-range')).toHaveAttribute(
		'data-review-state',
		'complete'
	);
	await expect(diffList.locator('li')).toHaveCount(600);
	await expect.poll(() => lineInListViewport('line 2600 END')).toBe(true);
	await expect(last).toBeFocused();
	await page.keyboard.press('Shift+Tab');
	await expect(next).toBeFocused();
	await page.keyboard.press('Shift+Tab');
	await expect(previous).toBeFocused();
	await page.keyboard.press('Shift+Tab');
	await expect(first).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(gitPanel.getByTestId('git-diff-range')).toHaveAttribute(
		'data-review-state',
		'partial'
	);
	await expect(diffList.locator('li')).toHaveCount(2000);
	await expect(first).toBeFocused();
	await expect.poll(() => diffList.evaluate((list) => list.scrollTop)).toBe(0);
	expect(await lineInListViewport('line 0001')).toBe(true);

	// The staged view is a distinct 2600-line diff. A mode change returns to the
	// first section and never shows a line from the other view.
	const stagedButton = gitPanel.getByRole('button', { name: 'Index' });
	await stagedButton.click();
	await expect(gitPanel.getByTestId('git-diff-range')).toHaveAttribute(
		'data-review-state',
		'partial'
	);
	await expect(diffList.locator('li')).toHaveCount(2000);
	await expect(gitPanel.getByText('staged line 0001')).toBeVisible();
	await expect(gitPanel.getByText('line 2600 END', { exact: true })).toHaveCount(0);
	await gitPanel.getByTestId('git-diff-last').click();
	await expect(gitPanel.getByTestId('git-diff-range')).toHaveAttribute(
		'data-review-state',
		'complete'
	);
	await expect(diffList.locator('li')).toHaveCount(600);
	await expect.poll(() => lineInListViewport('staged line 2600 STAGED-END')).toBe(true);
	await expect(gitPanel.getByText('line 2600 END', { exact: true })).toHaveCount(0);
	await first.focus();
	await page.keyboard.press('Enter');
	await expect(gitPanel.getByTestId('git-diff-range')).toHaveAttribute(
		'data-review-state',
		'partial'
	);
	expect(await lineInListViewport('staged line 0001')).toBe(true);
	await expect(gitPanel.getByText('line 0001', { exact: true })).toHaveCount(0);

	await gitPanel.getByRole('button', { name: 'Espace de travail' }).click();
	await expect(gitPanel.getByTestId('git-diff-range')).toHaveAttribute(
		'data-review-state',
		'partial'
	);
	await expect(diffList.locator('li')).toHaveCount(2000);
	await expect(gitPanel.getByText('line 0001', { exact: true })).toBeVisible();
	await expect(gitPanel.getByText('staged line 0001')).toHaveCount(0);
	await expect(
		gitPanel.getByRole('heading', { name: new RegExp(longPath.replace('.', '\\.')) })
	).toBeVisible();

	await gitPanel.getByRole('button', { name: new RegExp(hugePath.replace('.', '\\.')) }).click();
	const tooLarge = gitPanel.getByTestId('git-diff-too-large');
	await expect(tooLarge).toBeVisible();
	await expect(tooLarge).toContainText(/1 MiB|1 Mio/);
	await expect(gitPanel.getByTestId('git-operation-error')).toHaveCount(0);
	await expect(diffList).toHaveCount(0);

	await gitPanel.getByRole('button', { name: new RegExp(errorPath.replace('.', '\\.')) }).click();
	const genericError = gitPanel.getByTestId('git-operation-error');
	await expect(genericError).toBeVisible();
	// The panel shows the message for the typed code, not the native detail.
	await expect(genericError).toContainText("Git n'a pas pu terminer l'opération.");
	await expect(genericError).not.toContainText('Git permission denied');
	await expect(gitPanel.getByTestId('git-diff-too-large')).toHaveCount(0);

	await gitPanel.getByRole('button', { name: new RegExp(longPath.replace('.', '\\.')) }).click();
	await expect(gitPanel.getByTestId('git-diff-range')).toHaveAttribute(
		'data-review-state',
		'partial'
	);
	await expect(gitPanel.getByText('line 0001', { exact: true })).toBeVisible();
	await expect(genericError).toHaveCount(0);

	await info.attach('git-diff-review-evidence.json', {
		body: JSON.stringify(
			{
				command:
					process.env.GIT_REVIEW_COMMAND ??
					'GIT_REVIEW_DESKTOP=1 npx playwright test e2e/git-diff.spec.ts --project=chromium --workers=1 --retries=0',
				revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
				diff: execFileSync('git', ['diff', '--', 'src/lib/components/GitPanel.svelte'], {
					encoding: 'utf8'
				}),
				environment: {
					node: process.version,
					platform: process.platform,
					browser: context.browser()?.version(),
					baseURL: info.project.use.baseURL,
					edition: 'desktop',
					nativeBridge: 'Git and project command fixture'
				},
				fixture: {
					path: longPath,
					lines: 2600,
					first: 'line 0001',
					last: 'line 2600 END',
					sha256: createHash('sha256').update(diffFixture).digest('hex'),
					staged: {
						path: longPath,
						lines: 2600,
						first: 'staged line 0001',
						last: 'staged line 2600 STAGED-END',
						sha256: createHash('sha256').update(stagedDiffFixture).digest('hex')
					}
				},
				observations: {
					initialRows: 2000,
					lastPageRows: 600,
					firstPageState: 'partial',
					lastPageState: 'complete',
					tabTraversalToSectionControls: true,
					keyboardLastAndFirstByTab: true,
					stagedAndWorktreeSeparated: true,
					modeSwitchResetsSection: true,
					sizeLimitHasNoRows: true,
					staleDiffErrorCleared: true,
					selectedPathRetained: true,
					worktreeModeRetained: true,
					lastSectionByPointer: true,
					firstSectionByKeyboard: true,
					finalHunkInListViewport: true,
					firstLineInListViewport: true,
					lastSectionScrollAtEnd: true,
					firstSectionScrollTop: 0,
					lastBoundaryScrollRetained: true,
					firstBoundaryScrollRetained: true,
					boundaryFocusRetained: true,
					keyboardFocusRetained: true,
					nativeSizeLimitState: true,
					genericGitErrorState: true
				},
				test: info.title,
				status: info.status
			},
			null,
			2
		),
		contentType: 'application/json'
	});
	await info.attach('git-diff-review.png', {
		body: await page.screenshot(),
		contentType: 'image/png'
	});
});

// A real git diff starts with header lines, so the first change sits below
// them. native-git.mjs failed on Windows (run 50569440509): in a 992x593 window
// the list showed nine 24 px rows and the first staged change was row ten.
const headedDiff = (path: string, title: string[], kind: string) =>
	[
		`diff --git a/${path} b/${path}`,
		'index 1111111..2222222 100644',
		`--- a/${path}`,
		`+++ b/${path}`,
		'@@ -1,3 +1,2602 @@',
		...title,
		' ',
		'-Base body.',
		...Array.from(
			{ length: 2600 },
			(_, index) => `+${kind} line ${String(index + 1).padStart(4, '0')}`
		)
	].join('\n') + '\n';

test('a newly selected file opens at its first row after another diff was scrolled', async ({
	page
}) => {
	test.skip(
		process.env.GIT_REVIEW_DESKTOP !== '1',
		'Requires a DeckMark Desktop build and GIT_REVIEW_DESKTOP=1.'
	);
	test.setTimeout(90_000);
	// The client area of the 1280x800 window on the Windows runner screen.
	await page.setViewportSize({ width: 992, height: 593 });
	const file = (path: string, index: string, worktree: string) => ({
		path,
		originalPath: null,
		index,
		worktree,
		untracked: false,
		conflicted: false
	});
	await mockNativeGit(page, {
		status: {
			...status,
			files: [file('staged.md', 'M', '.'), file('worktree.md', '.', 'M')]
		},
		diffs: {
			'worktree.md': {
				worktree: headedDiff('worktree.md', [' # Native Git review'], 'worktree'),
				staged: ''
			},
			'staged.md': {
				worktree: '',
				staged: headedDiff(
					'staged.md',
					['-# Native Git review', '+# Native Git staged review'],
					'staged'
				)
			}
		},
		log: [
			{ hash: 'c'.repeat(40), subject: 'fixture base', author: 'smoke', timestamp: 1_700_000_000 }
		]
	});
	await openGitPanel(page);

	const gitPanel = page.getByTestId('git-panel');
	await expect(gitPanel).toBeVisible({ timeout: 15_000 });
	const list = gitPanel.locator('section[aria-labelledby="git-diff-title"] ol');
	const view = (marker: string) =>
		list.evaluate((ol, text) => {
			const rows = [...ol.querySelectorAll('li')];
			const line = rows.find((node) => node.textContent?.includes(text));
			const box = ol.getBoundingClientRect();
			const inside = (node: Element | undefined) => {
				if (!node) return false;
				const rect = node.getBoundingClientRect();
				return rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
			};
			return { scrollTop: ol.scrollTop, firstRow: inside(rows[0]), firstChange: inside(line) };
		}, marker);

	await gitPanel.getByRole('button', { name: /worktree\.md/ }).click();
	await expect(list.locator('li')).toHaveCount(2000);
	expect(await view('+worktree line 0001')).toEqual({
		scrollTop: 0,
		firstRow: true,
		firstChange: true
	});
	// Scroll the first file away from its start: Last, First, then a manual scroll.
	await gitPanel.getByTestId('git-diff-last').click();
	await expect(gitPanel.getByTestId('git-diff-range')).toHaveAttribute(
		'data-review-state',
		'complete'
	);
	await gitPanel.getByTestId('git-diff-first').click();
	await expect(gitPanel.getByTestId('git-diff-range')).toHaveAttribute(
		'data-review-state',
		'partial'
	);
	await list.evaluate((ol) => {
		ol.scrollTop = 1200;
	});
	await expect.poll(() => list.evaluate((ol) => ol.scrollTop)).toBeGreaterThan(0);

	await gitPanel.getByRole('button', { name: /staged\.md/ }).click();
	await expect(list.locator('li').first()).toHaveText('diff --git a/staged.md b/staged.md');
	await expect(list.locator('li')).toHaveCount(2000);
	expect(await view('+staged line 0001')).toEqual({
		scrollTop: 0,
		firstRow: true,
		firstChange: true
	});
});

// Issue #1043: the Git panel loads after the Projects dialog becomes inert.
// Issue #1047: the Desktop dialog shows the Desktop limits.
test('Escape returns the focus to Git changes and closes both levels', async ({ page }, info) => {
	test.skip(
		process.env.GIT_REVIEW_DESKTOP !== '1',
		'Requires a DeckMark Desktop build and GIT_REVIEW_DESKTOP=1.'
	);
	await mockNativeGit(page, { status, diffs: { '*': { worktree: '', staged: '' } } });
	await openGitPanel(page);
	const projects = page.getByRole('dialog', { name: 'Projets Markdown' });
	const gitPanel = page.getByTestId('git-panel');
	await expect(gitPanel.getByRole('button', { name: 'Fermer le panneau Git' })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(gitPanel).toHaveCount(0);
	await expect(projects.getByTestId('project-git')).toBeFocused();
	await expect(projects.getByText(/3\s000 documents, 256 Mo/)).toBeVisible();
	await info.attach('projects-desktop.png', {
		body: await page.screenshot(),
		contentType: 'image/png'
	});
	await page.keyboard.press('Escape');
	await expect(projects).toHaveCount(0);
});
