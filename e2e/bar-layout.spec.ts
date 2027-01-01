import { expect, test, type Page } from '@playwright/test';
import { barCases, barDefects, setBarCase } from './layout-helpers';
import { createFirstFile, resetAppState, writeSourceContent } from './helpers';

// Issues #1045 and #1046: the top bar and the status bar show whole words, no
// two items on the same place, and buttons of at least 24 x 24 px. The save
// state is readable at each width. The same file runs against a Desktop build.

const BARS = ['#app-toolbar', '#app-statusbar'];
const DAY = 24 * 60 * 60 * 1000;
const NOTE = `# Plan\n\n## Étape\n\n${'un deux trois\n\n'.repeat(700)}`;

const TEXT = {
	fr: {
		draft: 'Brouillon local : enregistré',
		error: 'Non enregistré localement',
		disk: 'Disque : non enregistré',
		backup: 'Sauvegarder vos documents',
		retry: 'Réessayer l’enregistrement'
	},
	en: {
		draft: 'Local drafts: saved',
		error: 'Not saved locally',
		disk: 'Disk: not saved',
		backup: 'Back up your documents',
		retry: 'Retry saving'
	}
} as const;
type Locale = keyof typeof TEXT;

async function ready(page: Page) {
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
}

/** The write of a draft with this text fails, as with a full disk. */
const FAULT = 'WRITE-FAULT';

async function prepare(page: Page) {
	await page.addInitScript((fault) => {
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
			if (this.name === 'drafts' && (args[0] as { content?: string }).content?.includes(fault))
				throw new DOMException('Test fault', 'QuotaExceededError');
			return put.apply(this, args);
		};
	}, FAULT);
	await page.clock.install();
	await resetAppState(page);
}

/** The reminder is due and the interface uses the locale. */
async function restart(page: Page, locale: Locale) {
	await page.evaluate(
		({ locale, at }) => {
			localStorage.setItem('mdsh:locale', locale);
			localStorage.setItem('mdsh:storage:last-external-backup', String(at));
			localStorage.removeItem('mdsh:storage:last-backup-reminder');
		},
		{ locale, at: Date.now() - 60 * DAY }
	);
	await page.reload();
	await ready(page);
}

async function type(page: Page, text: string) {
	await page.locator('.cm-content').first().click();
	await page.keyboard.insertText(text);
}

const STATES = {
	async draft(page: Page, locale: Locale) {
		await createFirstFile(page);
		await writeSourceContent(page, NOTE);
		await restart(page, locale);
		// The save age is the longest text of the bar.
		await type(page, 'x');
		await expect(page.getByTestId('save-state')).toContainText(TEXT[locale].draft);
		await page.clock.fastForward('12:30');
		await expect(page.getByTestId('save-state')).toContainText(/1[23]/);
		return TEXT[locale].draft;
	},
	async project(page: Page, locale: Locale) {
		const zip = new (await import('jszip')).default();
		zip.file('guide/installation/Mise en route.md', NOTE);
		await page.getByTestId('projects-open').click();
		const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
		await panel.locator('input[type=file][accept=".zip"]').setInputFiles({
			name: 'Documentation produit.zip',
			mimeType: 'application/zip',
			buffer: await zip.generateAsync({ type: 'nodebuffer' })
		});
		await expect(panel.getByTestId('projects-busy')).toHaveCount(0);
		await page.getByRole('button', { name: 'Fermer les projets' }).click();
		for (const name of ['Documentation produit', 'guide', 'installation'])
			await page.locator('#files-panel summary').filter({ hasText: name }).click();
		await page.locator('#files-panel [data-project-document] [data-file-id]').click();
		await expect(page.locator('#app-toolbar input')).toHaveValue('Mise en route');
		await restart(page, locale);
		return TEXT[locale].draft;
	},
	async disk(page: Page, locale: Locale) {
		await createFirstFile(page);
		await writeSourceContent(page, NOTE);
		await restart(page, locale);
		await page.evaluate(async () => {
			const root = await navigator.storage.getDirectory();
			const handle = await root.getFileHandle('status.md', { create: true });
			Object.defineProperty(window, 'showSaveFilePicker', {
				configurable: true,
				value: async () => handle
			});
		});
		await page.locator('#app-toolbar .export-action').click();
		await page.locator('#export-menu [data-menu-item="save-disk"]').click();
		await expect(page.getByTestId('save-state')).toContainText(/Disque|Disk/);
		await type(page, 'x');
		await expect(page.getByTestId('save-state')).toHaveText(TEXT[locale].disk);
		return TEXT[locale].disk;
	},
	async error(page: Page, locale: Locale) {
		await createFirstFile(page);
		await writeSourceContent(page, NOTE);
		await restart(page, locale);
		await type(page, FAULT);
		await expect(page.locator('#app-statusbar')).toContainText(TEXT[locale].error);
		return TEXT[locale].error;
	},
	async 'other error'(page: Page, locale: Locale) {
		const other = await STATES.error(page, locale);
		await page.locator('aside button[aria-label^="N"][aria-label*="fi"]').first().click();
		await page.getByTestId('create-note').click();
		await writeSourceContent(page, NOTE);
		await expect(page.locator('#app-statusbar')).toContainText(/(localement|locally) ?: \S/);
		return other;
	}
};

for (const locale of ['fr', 'en'] as const)
	for (const [state, arrange] of Object.entries(STATES))
		test(`the bars show whole items: ${state}, ${locale}`, async ({ page }, info) => {
			test.slow();
			test.skip(
				(state === 'disk' || state === 'project') && !!process.env.LAYOUT_DESKTOP,
				'The browser disk access and the ZIP project are Web paths here.'
			);
			await prepare(page);
			const save = await arrange(page, locale);
			const results: Record<string, string[]> = {};
			for (const mode of state === 'draft' ? ['source', 'read'] : ['source']) {
				await page.setViewportSize({ width: 1280, height: 800 });
				await page.locator(`button[data-mode="${mode}"]`).click();
				for (const item of barCases()) {
					if (!(await setBarCase(page, item))) continue;
					const name = `${mode} ${item.width}${item.sidebar ? ' sidebar' : ''}${item.outline ? ' outline' : ''}`;
					const defects = await barDefects(page, BARS);
					const layout = await page.evaluate((save) => {
						const bar = document.querySelector<HTMLElement>('#app-statusbar')!;
						const visible = [...bar.querySelectorAll('*')].filter((node) => {
							const box = node.getBoundingClientRect();
							const limit = bar.getBoundingClientRect();
							return (
								node.checkVisibility() && box.top < limit.bottom && box.left >= limit.left - 0.5
							);
						});
						return {
							save: visible.some((node) => node.textContent!.trim().startsWith(save)),
							backup: !!bar.querySelector('.mdsh-backup-open')?.checkVisibility(),
							toolbar: document.querySelector('#app-toolbar')!.getBoundingClientRect().height,
							status: bar.getBoundingClientRect().height,
							summary: bar.title
						};
					}, save);
					if (!layout.save) defects.push('the save state is not readable');
					if (!layout.backup) defects.push('the backup reminder is absent');
					if (layout.toolbar > 57) defects.push(`top bar of ${layout.toolbar} px`);
					if (layout.status > 29) defects.push(`status bar of ${layout.status} px`);
					// The items that the bar hides stay in its description.
					if (!/\d/.test(layout.summary)) defects.push('the hidden items are out of reach');
					results[name] = defects;
					// Set BAR_SHOTS to keep a picture of each case.
					for (const theme of process.env.BAR_SHOTS ? ['light', 'dark'] : []) {
						await page.evaluate((value) => {
							document.documentElement.setAttribute('data-theme', value);
						}, theme);
						await page.screenshot({
							path: `${process.env.BAR_SHOTS}/${state}-${locale}-${theme}-${name}.png`.replaceAll(
								' ',
								'-'
							)
						});
					}
				}
			}
			await info.attach('bars.json', {
				body: JSON.stringify(results, null, 2),
				contentType: 'application/json'
			});
			expect(Object.fromEntries(Object.entries(results).filter(([, list]) => list.length))).toEqual(
				{}
			);
		});
