import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { writeSourceContent } from './helpers';
import { waitForPresentation } from './presentation-helpers';

// Review finding PROD-04: the first visit opened an empty editor with no pitch.
// The first-visit view must say what DeckMark is, offer the start actions, make
// no network request, and stay out of the way of a returning user. Decision O1
// (op/screens/shell/welcome-first-run.jsx) removed the figure, the feature
// points and the desktop link: Settings, About keeps the desktop and source
// links.

type Locale = 'en' | 'fr';

async function start(page: Page, locale: Locale, theme: 'dark' | 'light' = 'dark') {
	await page.addInitScript(
		({ value, selected }) => {
			localStorage.setItem('mdsh:locale', value);
			localStorage.setItem('mdsh:mode', 'source');
			localStorage.setItem('mdsh:theme', selected);
		},
		{ value: locale, selected: theme }
	);
	await page.goto('/');
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
}

const copy = {
	en: {
		title: /notes and slides/,
		h1: 'Markdown notes and slides, on your device',
		facts: ['No account', 'Works offline', 'Free and open source'],
		lead: /^Write notes and build slide decks in one library\./,
		demo: 'Open a demo document',
		sidebar: 'Your documents appear here.',
		noFile: 'No file open.'
	},
	fr: {
		title: /présentations Markdown/,
		h1: 'Notes et présentations Markdown, sur votre appareil',
		facts: ['Sans compte', 'Hors ligne', 'Gratuit et open source'],
		lead: /^Rédigez vos notes et créez vos présentations dans une même bibliothèque\./,
		demo: 'Ouvrir un document de démo',
		sidebar: 'Vos documents apparaissent ici.',
		noFile: 'Aucun fichier ouvert.'
	}
};

for (const locale of ['en', 'fr'] as const) {
	test.describe(`first visit in ${locale}`, () => {
		test.use({ locale: locale === 'en' ? 'en-US' : 'fr-FR' });

		test('explains the product, offers every start action and links the source', async ({
			page
		}) => {
			const foreign: string[] = [];
			let appOrigin = '';
			page.on('request', (request) => {
				const url = new URL(request.url());
				if (url.protocol === 'data:' || url.protocol === 'blob:') return;
				if (appOrigin && url.origin !== appOrigin) foreign.push(request.url());
			});
			await start(page, locale);
			appOrigin = new URL(page.url()).origin;
			await page.reload();
			await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();

			const text = copy[locale];
			await expect(page).toHaveTitle(text.title);
			const headings = page.getByRole('heading', { level: 1 });
			await expect(headings).toHaveCount(1);
			await expect(headings).toContainText(text.h1);
			for (const fact of text.facts) {
				await expect(
					page.getByRole('list', { name: /./ }).getByText(fact, { exact: true })
				).toBeVisible();
			}
			await expect(page.locator('.welcome-features')).toHaveCount(0);
			await expect(page.locator('.welcome-visual')).toHaveCount(0);

			// One short supporting sentence follows the title, then the facts.
			const intro = page.locator('.welcome-intro');
			await expect(intro.locator('p')).toHaveCount(1);
			await expect(intro.locator('p')).toHaveText(text.lead);

			// The demo button carries its label only. A side badge reads as a shortcut.
			await expect(page.getByTestId('welcome-demo')).toHaveText(text.demo);

			for (const id of [
				'welcome-new',
				'welcome-new-presentation',
				'welcome-demo',
				'welcome-import'
			]) {
				await expect(page.getByTestId(id)).toBeVisible();
			}

			// The side panel says what it is for. It does not repeat the start actions.
			const panel = page.locator('#files-panel');
			await expect(panel).toContainText(text.sidebar);
			await expect(panel).not.toContainText(text.noFile);
			await expect(page.getByTestId('welcome-desktop-link')).toHaveCount(0);
			await expect(page.getByTestId('welcome-github-link')).toHaveAttribute(
				'href',
				'https://github.com/ThomasCrouzet/deckmark'
			);
			await expect(page.getByRole('link', { name: 'GitHub', exact: true })).toHaveAttribute(
				'href',
				'https://github.com/ThomasCrouzet/deckmark'
			);

			// No request leaves the origin, and the page holds no remote image.
			const remoteImages = await page.evaluate(() =>
				[...document.images]
					.map((image) => image.currentSrc)
					.filter((src) => !src.startsWith(location.origin))
			);
			expect(remoteImages).toEqual([]);
			expect(foreign).toEqual([]);
		});
	});
}

test.describe('first visit actions', () => {
	test.use({ locale: 'en-US' });

	test('New presentation opens the slide editor without a dialog', async ({ page }) => {
		await start(page, 'en');
		await page.getByTestId('welcome-new-presentation').click();
		await waitForPresentation(page);
		await expect(page.getByRole('dialog')).toHaveCount(0);
	});

	test('the demo button opens the demo document', async ({ page }) => {
		await start(page, 'en');
		await page.getByTestId('welcome-demo').click();
		await expect(page.locator('input[aria-label^="File name"]')).toHaveValue(
			'Welcome to the DeckMark demo',
			{ timeout: 10_000 }
		);
	});

	test('a returning user sees no introduction', async ({ page }) => {
		await start(page, 'en');
		await page.getByTestId('welcome-new').click();
		await page.getByTestId('create-note').click();
		await expect(page.locator('input[aria-label^="File name"]')).toBeVisible();
		await page.getByTestId('home-logo').click();
		await expect(page.getByTestId('welcome-new')).toBeVisible();
		await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
		await expect(page.locator('.welcome-pitch')).toHaveCount(0);
		await expect(page.locator('.welcome-visual')).toHaveCount(0);
		await expect(page.getByTestId('welcome-desktop-link')).toHaveCount(0);
		await expect(page.getByRole('button', { name: /Open your library/ })).toBeVisible();
		await expect(page.locator('#files-panel')).not.toContainText(copy.en.sidebar);

		// The new note is written to the drafts store after a short delay. Wait for
		// the write, so the reload does not race with it.
		await expect
			.poll(
				() =>
					page.evaluate(
						() =>
							new Promise<number>((resolve) => {
								const request = indexedDB.open('mdsh');
								request.onerror = () => resolve(0);
								request.onsuccess = () => {
									const database = request.result;
									const count = database.objectStoreNames.contains('drafts')
										? database.transaction('drafts').objectStore('drafts').count()
										: null;
									if (!count) {
										database.close();
										resolve(0);
										return;
									}
									count.onerror = () => resolve(0);
									count.onsuccess = () => {
										database.close();
										resolve(count.result);
									};
								};
							})
					),
				{ timeout: 10_000 }
			)
			.toBeGreaterThan(0);

		// A reload keeps the pitch away, even before the library finishes loading.
		await page.reload();
		await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
		await expect(page.locator('.welcome-pitch')).toHaveCount(0);
	});
});

// The home view must render once, in its final layout. A first render in the
// returning layout that the first-visit layout replaces destroys the buttons that a
// user is about to tap, and it flashes the wrong layout at a new user. The observer
// reads the mutation records, so it sees a node that a later update removes in the
// same task.
interface HomeWatch {
	buttons: Element[];
	consoles: number;
	firstVisitNodes: number;
	buttonInFirstVisit: boolean[];
}

async function watchHome(page: Page) {
	await page.addInitScript(() => {
		const watch: HomeWatch = {
			buttons: [],
			consoles: 0,
			firstVisitNodes: 0,
			buttonInFirstVisit: []
		};
		Object.assign(window, { homeWatch: watch });
		const inspect = (node: Node) => {
			if (!(node instanceof Element)) return;
			const within = (selector: string) => [
				...(node.matches(selector) ? [node] : []),
				...node.querySelectorAll(selector)
			];
			for (const button of within('[data-testid="welcome-new"]')) {
				watch.buttons.push(button);
				watch.buttonInFirstVisit.push(button.closest('.welcome-shell-first') !== null);
			}
			watch.consoles += within('.welcome-console').length;
			watch.firstVisitNodes += within('.welcome-shell-first, .welcome-first-visit').length;
		};
		new MutationObserver((records) => {
			for (const record of records) {
				for (const node of record.addedNodes) inspect(node);
				if (
					record.type === 'attributes' &&
					record.target instanceof Element &&
					record.target.classList.contains('welcome-shell-first')
				) {
					watch.firstVisitNodes += 1;
				}
			}
		}).observe(document, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ['class']
		});
	});
}

const homeWatch = (page: Page) =>
	page.evaluate(() => {
		const watch = (window as unknown as { homeWatch: HomeWatch }).homeWatch;
		return {
			created: watch.buttons.length,
			connected: watch.buttons.map((button) => button.isConnected),
			consoles: watch.consoles,
			firstVisitNodes: watch.firstVisitNodes,
			buttonInFirstVisit: watch.buttonInFirstVisit
		};
	});

test.describe('home view stability', () => {
	test.use({ locale: 'en-US' });

	test('a new user gets the first-visit view once, and the start button is never replaced', async ({
		page
	}) => {
		await watchHome(page);
		await start(page, 'en');
		await expect(page.getByTestId('welcome-new')).toBeVisible();
		const seen = await homeWatch(page);
		// One layout, one start button, and that button is the one on screen.
		expect(seen.created).toBe(1);
		expect(seen.connected).toEqual([true]);
		expect(seen.consoles).toBe(1);
		expect(seen.buttonInFirstVisit).toEqual([true]);
		await expect(page.locator('.welcome-shell-first')).toHaveCount(1);
	});

	test('a returning user never gets the first-visit introduction, even for one frame', async ({
		page
	}) => {
		await start(page, 'en');
		await page.getByTestId('welcome-new').click();
		await page.getByTestId('create-note').click();
		await expect(page.locator('input[aria-label^="File name"]')).toBeVisible();
		// Close the only open document, so the next load lands on the home view and
		// the library still holds the document.
		await page
			.locator('#files-panel')
			.getByRole('button', { name: /^Close / })
			.first()
			.click({ force: true });
		await expect(page.getByTestId('welcome-new')).toBeVisible();
		await expect
			.poll(
				() =>
					page.evaluate(
						() =>
							new Promise<number>((resolve) => {
								const request = indexedDB.open('mdsh');
								request.onerror = () => resolve(0);
								request.onsuccess = () => {
									const database = request.result;
									const rows = database.objectStoreNames.contains('drafts')
										? database.transaction('drafts').objectStore('drafts').getAll()
										: null;
									if (!rows) {
										database.close();
										resolve(0);
										return;
									}
									rows.onerror = () => resolve(0);
									rows.onsuccess = () => {
										database.close();
										resolve(
											(rows.result as Array<{ open?: boolean }>).filter((row) => row.open === false)
												.length
										);
									};
								};
							})
					),
				{ timeout: 10_000 }
			)
			.toBeGreaterThan(0);

		await watchHome(page);
		await page.reload();
		await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
		await expect(page.getByRole('button', { name: /Open your library/ })).toBeVisible();
		const seen = await homeWatch(page);
		expect(seen.firstVisitNodes).toBe(0);
		expect(seen.created).toBe(1);
		expect(seen.connected).toEqual([true]);
		expect(seen.consoles).toBe(1);
		await expect(page.locator('.welcome-pitch')).toHaveCount(0);
	});
});

// Contrast of a text color on its own background, from the computed styles.
// Both colors go through a canvas so any CSS color syntax reduces to RGBA.
async function kbdContrast(page: Page, button: string) {
	return page.evaluate((selector) => {
		const rgba = (value: string) => {
			const canvas = document.createElement('canvas');
			canvas.width = canvas.height = 1;
			const context = canvas.getContext('2d', { willReadFrequently: true })!;
			context.clearRect(0, 0, 1, 1);
			context.fillStyle = value;
			context.fillRect(0, 0, 1, 1);
			const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
			return { r, g, b, a: a / 255 };
		};
		const luminance = ({ r, g, b }: { r: number; g: number; b: number }) => {
			const [lr, lg, lb] = [r, g, b].map((c) => {
				const v = c / 255;
				return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
			});
			return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
		};
		const host = document.querySelector(selector)!;
		const kbd = host.querySelector('kbd')!;
		const bg = rgba(getComputedStyle(host).backgroundColor);
		const fg = rgba(getComputedStyle(kbd).color);
		const blended = {
			r: fg.r * fg.a + bg.r * (1 - fg.a),
			g: fg.g * fg.a + bg.g * (1 - fg.a),
			b: fg.b * fg.a + bg.b * (1 - fg.a)
		};
		const [hi, lo] = [luminance(blended), luminance(bg)].sort((x, y) => y - x);
		return { ratio: (hi + 0.05) / (lo + 0.05), label: kbd.textContent?.trim() ?? '' };
	}, button);
}

for (const theme of ['light', 'dark'] as const) {
	test(`the primary action shortcut hint is readable in ${theme}`, async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await start(page, 'en', theme);
		const { ratio, label } = await kbdContrast(page, '[data-testid="welcome-new"]');
		expect(label).not.toBe('');
		expect(ratio).toBeGreaterThanOrEqual(4.5);
	});
}

test('the first-visit column is centred in the home area on a desktop window', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await start(page, 'en');
	// Decision O1: one 480 column, centred in the home area.
	const offsets = await page.evaluate(() => {
		const shell = document.querySelector('.welcome-shell')!.getBoundingClientRect();
		const column = document.querySelector('.welcome-console')!.getBoundingClientRect();
		const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
		// The column takes the free height above the footer with equal auto
		// margins: measure from the shell top padding to the footer margin.
		const shellStyle = getComputedStyle(document.querySelector('.welcome-shell')!);
		const footerElement = document.querySelector('.welcome-footer');
		const footer = footerElement?.getBoundingClientRect();
		const footerGap = footerElement ? parseFloat(getComputedStyle(footerElement).marginTop) : 0;
		const areaTop = shell.top + parseFloat(shellStyle.paddingTop);
		const areaBottom = footer
			? footer.top - footerGap
			: shell.bottom - parseFloat(shellStyle.paddingBottom);
		return {
			width: column.width,
			left: column.left - shell.left,
			right: shell.right - column.right,
			top: column.top - areaTop,
			bottom: areaBottom - column.bottom,
			title: box('.welcome-title-text').top,
			primary: box('[data-testid="welcome-new"]').top
		};
	});
	// The frame sets the column to 480 px (shell/welcome-first-run.jsx).
	expect(offsets.width).toBe(480);
	expect(Math.abs(offsets.left - offsets.right)).toBeLessThanOrEqual(2);
	expect(offsets.top).toBeGreaterThan(0);
	expect(Math.abs(offsets.top - offsets.bottom)).toBeLessThanOrEqual(2);
	expect(offsets.title).toBeLessThan(offsets.primary);
});

for (const locale of ['en', 'fr'] as const) {
	test(`each start action keeps its label on one line on a desktop window in ${locale}`, async ({
		page
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await start(page, locale);
		const wrapped = await page.locator('.welcome-action-label').evaluateAll((labels) =>
			labels
				.filter((label) => {
					const range = document.createRange();
					range.selectNodeContents(label);
					return new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size > 1;
				})
				.map((label) => label.textContent)
		);
		expect(wrapped).toEqual([]);
		// The page fits the window. No scroll bar shows at this size.
		const extra = await page
			.locator('.welcome-shell')
			.evaluate((shell) => shell.scrollHeight - shell.clientHeight);
		expect(extra).toBeLessThanOrEqual(0);
	});
}

for (const [name, viewport] of [
	['desktop', { width: 1440, height: 900 }],
	['iPad landscape', { width: 1180, height: 820 }],
	['iPhone', { width: 390, height: 844 }]
] as const) {
	test(`the keyboard order follows the visual order on ${name}`, async ({ page }) => {
		await page.setViewportSize(viewport);
		await start(page, 'en');
		// The order of op/screens/shell/welcome-first-run.jsx. The source link row
		// shows on a phone only (op/screens/phone/welcome.jsx).
		const ids = [
			'welcome-new',
			'welcome-new-presentation',
			'welcome-import',
			'welcome-demo',
			...(viewport.width < 600 ? ['welcome-github-link'] : [])
		];
		await page.getByTestId(ids[0]!).focus();
		const focused = [ids[0]];
		for (let step = 1; step < ids.length; step += 1) {
			await page.keyboard.press('Tab');
			focused.push(
				await page.evaluate(() => (document.activeElement as HTMLElement).dataset.testid ?? '')
			);
		}
		expect(focused).toEqual(ids);

		// The choices read top to bottom in one column.
		const boxes = await page.evaluate(
			(list) =>
				list.map((id) => {
					const box = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
					return { top: box.top, bottom: box.bottom };
				}),
			ids
		);
		for (let index = 1; index < boxes.length; index += 1) {
			expect(boxes[index]!.top, ids[index]).toBeGreaterThanOrEqual(boxes[index - 1]!.bottom - 1);
		}
	});
}

// Line boxes of a text, read from the layout. A wrapped text gives one entry per line.
async function textLines(page: Page, selector: string) {
	return page.locator(selector).evaluate((element) => {
		const lines: string[] = [];
		let last: number | null = null;
		const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
		for (
			let node = walker.nextNode() as Text | null;
			node;
			node = walker.nextNode() as Text | null
		) {
			for (let index = 0; index < node.length; index += 1) {
				const range = document.createRange();
				range.setStart(node, index);
				range.setEnd(node, index + 1);
				const box = range.getClientRects()[0];
				if (!box) continue;
				const top = Math.round(box.top);
				if (last === null || Math.abs(top - last) > 4) {
					lines.push('');
					last = top;
				}
				lines[lines.length - 1] += node.data[index];
			}
		}
		return lines.map((line) => line.replace(/\s+/g, ' ').trim());
	});
}

for (const [name, viewport] of [
	['desktop', { width: 1440, height: 900 }],
	['iPad landscape', { width: 1180, height: 820 }],
	['iPhone', { width: 390, height: 844 }],
	['narrow phone', { width: 320, height: 640 }]
] as const) {
	for (const locale of ['en', 'fr'] as const) {
		test(`the title breaks well on ${name} in ${locale}`, async ({ page }) => {
			await page.setViewportSize(viewport);
			await start(page, locale);
			// No line of the title holds one word only before the last line.
			const title = await textLines(page, '.welcome-first-visit .welcome-title-text');
			expect(title.join(' ')).toBe(copy[locale].h1);
			expect(title).not.toContain('Markdown,');
		});
	}
}

// The desktop download link left the start view (decision O1). Settings,
// About keeps it for the Web edition.
test('the start view has no desktop download link in any edition', async ({ page }) => {
	await start(page, 'en');
	await expect(page.getByTestId('welcome-desktop-link')).toHaveCount(0);
	await expect(page.getByTestId('welcome-new')).toBeVisible();
});

for (const [name, viewport] of [
	['large desktop', { width: 1920, height: 1080 }],
	['desktop', { width: 1440, height: 900 }],
	['iPad portrait', { width: 820, height: 1180 }],
	['iPad landscape', { width: 1180, height: 820 }],
	['iPhone', { width: 390, height: 844 }],
	['narrow phone', { width: 320, height: 640 }]
] as const) {
	for (const theme of ['light', 'dark'] as const) {
		test(`first visit fits ${name} in ${theme} without overflow and passes axe`, async ({
			page
		}) => {
			await page.setViewportSize(viewport);
			await start(page, 'en', theme);
			await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
			await expect(page.locator('.welcome-first-visit')).toBeVisible();
			const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
			expect(fits).toBe(true);
			// The primary action stays reachable without scrolling.
			await expect(page.getByTestId('welcome-new')).toBeInViewport();
			// The start actions, the source link and the footer links are touch targets.
			const small = await page
				.locator('.welcome-actions :is(button, a), .welcome-github:visible, .welcome-footer a')
				.evaluateAll((items) =>
					items
						.map((item) => item.getBoundingClientRect())
						.filter((box) => box.height < 44)
						.map((box) => Math.round(box.height))
				);
			expect(small).toEqual([]);
			expect(await page.locator('.welcome-footer a').count()).toBe(4);
			await page.evaluate(async () => {
				await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
			});
			const results = await new AxeBuilder({ page }).analyze();
			const blocking = results.violations.filter(
				(violation) => violation.impact === 'critical' || violation.impact === 'serious'
			);
			expect(blocking.map((violation) => violation.id)).toEqual([]);
			await test.info().attach(`landing-${name}-${theme}.png`, {
				body: await page.screenshot(),
				contentType: 'image/png'
			});
		});
	}
}

// Review A2: the status bar needs a document, so the start view keeps the
// offline state in a live status region. It leaves when a document opens and
// the status bar takes over.
test('the start view announces the offline state until a document opens', async ({ page }) => {
	await start(page, 'en');
	const offline = page.getByTestId('offline-status');
	await expect(offline).toHaveRole('status');
	await expect(offline).toHaveText(/^(Ready offline|Preparing offline access\.\.\.)$/);

	await page.getByTestId('welcome-new').click();
	await page.getByTestId('create-note').click();
	await expect(page.getByTestId('save-state')).toBeVisible();
	await expect(offline).toHaveCount(0);
});

// 4.0.1: a container rule hid the offline state on status bars under 1100 px,
// so a 1280 px window with the sidebar showed it nowhere and did not announce
// it (the post-deploy check of 4.0.0 failed on it). 3.1.0 showed it in every
// window of 1000 px or more. The note has a heading, so the Contents column
// opens too and the bar is 696 px at 1280 and 440 px at 1024. Without the
// backup reminder the text is whole. With the reminder due (a fresh profile)
// the reminder label truncates first, then the offline text, down to 10ch.
for (const due of [false, true]) {
	test(`an open note keeps the offline state visible and announced, reminder ${due ? 'due' : 'not due'}`, async ({
		page
	}) => {
		const backupAt = Date.now() - (due ? 60 : 1) * 24 * 60 * 60 * 1000;
		await page.addInitScript((at) => {
			localStorage.setItem('mdsh:storage:last-external-backup', String(at));
			localStorage.setItem('mdsh:storage:last-backup-reminder', String(at));
		}, backupAt);
		await page.setViewportSize({ width: 1280, height: 720 });
		await start(page, 'en');
		await page.getByTestId('welcome-new').click();
		await page.getByTestId('create-note').click();
		await writeSourceContent(
			page,
			'# Deployment check\n\nThis local draft must remain available offline.\n'
		);
		await expect(page.locator('#app-statusbar')).toContainText('Local drafts: saved', {
			timeout: 15_000
		});
		await expect(page.getByText('Ready offline', { exact: true })).toBeVisible({
			timeout: 20_000
		});
		const indicator = page
			.locator('#app-statusbar')
			.getByRole('status')
			.filter({ hasText: /^(Ready offline|Preparing offline access\.\.\.)$/ });
		const dismiss = page.getByRole('button', {
			name: 'Remind me about backups next week',
			exact: true
		});
		await expect(dismiss).toHaveCount(due ? 1 : 0);
		const layout = () =>
			page.evaluate(() => {
				const bar = document.querySelector('#app-statusbar')!.getBoundingClientRect();
				const node = document.querySelector<HTMLElement>('#app-statusbar .mdsh-local-indicator')!;
				const box = node.getBoundingClientRect();
				const save = document.querySelector('[data-testid="save-state"]')!.getBoundingClientRect();
				// 10ch in the bar font: the floor of the offline text.
				const probe = document.createElement('span');
				probe.style.cssText = 'position:absolute;visibility:hidden;width:10ch;font:inherit';
				node.parentElement!.append(probe);
				const floor = probe.getBoundingClientRect().width;
				probe.remove();
				return {
					bar: Math.round(bar.width),
					width: box.width,
					whole: node.scrollWidth <= node.clientWidth,
					atLeastFloor: box.width >= floor - 0.5,
					inside: box.left >= bar.left && box.right <= bar.right,
					saveInside: save.left >= bar.left && save.right <= bar.right + 0.5
				};
			});

		for (const [width, height, bar] of [
			[1280, 720, 696],
			[1024, 768, 440]
		] as const) {
			const name = `${width}x${height}`;
			await page.setViewportSize({ width, height });
			await expect.poll(async () => (await layout()).bar, name).toBe(bar);
			await expect(indicator, name).toBeVisible();
			await expect(indicator, name).toHaveText('Ready offline');
			await expect(indicator, name).toHaveAttribute('title', 'Ready offline');
			if (due) await expect(dismiss, name).toBeVisible();
			expect(await layout(), name).toMatchObject({
				atLeastFloor: true,
				inside: true,
				saveInside: true,
				...(due ? {} : { whole: true })
			});
		}

		// Below 1000 px the tablet bar keeps its decided layout: the state is out
		// of view but still in the live region, so it is still announced.
		await page.setViewportSize({ width: 900, height: 768 });
		await expect.poll(async () => (await layout()).width).toBeLessThanOrEqual(1);
		await expect(indicator).toHaveText('Ready offline');
		await expect(indicator).toHaveRole('status');
	});
}
