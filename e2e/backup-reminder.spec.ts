import { test, expect, type Download, type Page, type TestInfo } from '@playwright/test';
import { createFirstFile, renameActiveFile, resetAppState, writeSourceContent } from './helpers';

// Issue #620 - the StatusBar keeps its own backup-reminder state. These cases
// check the reminder before and after a manual external backup, a failed
// export, a dismissal and the two reminder windows. They use the real Settings
// export path and the real localStorage timestamps.

const DAY = 24 * 60 * 60 * 1000;
const BACKUP_KEY = 'mdsh:storage:last-external-backup';
const REMINDER_KEY = 'mdsh:storage:last-backup-reminder';
const ERROR_KEY = 'mdsh:storage:last-backup-error';
const NOTE = '# Backup note\n\nLocal content that needs a backup.\n';

interface Timestamps {
	backup: string | null;
	reminder: string | null;
	error: string | null;
}

async function ready(page: Page): Promise<void> {
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({
		state: 'visible',
		timeout: 15_000
	});
}

async function seedTimestamps(
	page: Page,
	backup: number | null,
	reminder: number | null
): Promise<void> {
	await page.evaluate(
		({ backupKey, reminderKey, backupAt, reminderAt }) => {
			for (const [key, value] of [
				[backupKey, backupAt],
				[reminderKey, reminderAt]
			] as const) {
				if (value === null) localStorage.removeItem(key);
				else localStorage.setItem(key, String(value));
			}
		},
		{ backupKey: BACKUP_KEY, reminderKey: REMINDER_KEY, backupAt: backup, reminderAt: reminder }
	);
}

async function timestamps(page: Page): Promise<Timestamps> {
	return page.evaluate(
		({ backupKey, reminderKey, errorKey }) => ({
			backup: localStorage.getItem(backupKey),
			reminder: localStorage.getItem(reminderKey),
			error: localStorage.getItem(errorKey)
		}),
		{ backupKey: BACKUP_KEY, reminderKey: REMINDER_KEY, errorKey: ERROR_KEY }
	);
}

function reminder(page: Page) {
	return page.locator('#app-statusbar').getByRole('button', { name: 'Sauvegarder vos documents' });
}

async function openSettings(page: Page): Promise<void> {
	await ready(page);
	await page.keyboard.press('ControlOrMeta+,');
	await expect(page.getByRole('dialog', { name: 'Réglages' })).toBeVisible();
}

// The reminder shows only when the library holds content. writeSourceContent
// waits a fixed 600 ms, which a cold browser can exceed before the draft write
// ends. A reload before that write ends restores an empty note, so the reminder
// never shows. The save state returns only when no save is queued or running.
async function writeSavedNote(page: Page): Promise<void> {
	await writeSourceContent(page, NOTE);
	await expect(page.locator('#app-statusbar [data-testid="save-state"]')).toBeVisible({
		timeout: 15_000
	});
}

async function overdueLibrary(page: Page, now = Date.now()): Promise<void> {
	await resetAppState(page);
	await createFirstFile(page);
	await writeSavedNote(page);
	await seedTimestamps(page, now - 60 * DAY, null);
	await page.reload();
	await ready(page);
}

async function downloadBytes(download: Download): Promise<Buffer> {
	const stream = await download.createReadStream();
	const chunks: Buffer[] = [];
	for await (const chunk of stream!) chunks.push(chunk);
	return Buffer.concat(chunks);
}

async function attach(info: TestInfo, name: string, value: unknown): Promise<void> {
	await info.attach(name, {
		body: JSON.stringify(value, null, 2),
		contentType: 'application/json'
	});
}

test('a successful Settings export clears the overdue reminder in the same tab', async ({
	page
}, info) => {
	await overdueLibrary(page);
	await expect(reminder(page)).toBeVisible();
	const before = await timestamps(page);
	expect(before.backup).not.toBeNull();
	expect(before.reminder).toBeNull();

	await openSettings(page);
	const pending = page.waitForEvent('download', { timeout: 15_000 });
	await page.locator('[data-settings-section="data"]').click();
	await page.getByRole('button', { name: 'Exporter une sauvegarde', exact: true }).click();
	const download = await pending;
	const bytes = await downloadBytes(download);
	const backup = JSON.parse(bytes.toString()) as { format?: string; drafts?: unknown[] };
	expect(backup.format).toBe('mdsh-backup');
	expect(backup.drafts).toHaveLength(1);
	await expect(
		page.getByRole('status').filter({ hasText: 'Sauvegarde exportée.' }).last()
	).toBeVisible();

	// The mounted StatusBar is behind the dialog. A same-tab success removes its
	// reminder before Settings closes.
	await expect(reminder(page)).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog', { name: 'Réglages' })).toBeHidden();
	await expect(reminder(page)).toHaveCount(0);

	const after = await timestamps(page);
	expect(Number(after.backup)).toBeGreaterThan(Number(before.backup));
	expect(after.reminder).toBe(after.backup);

	await page.reload();
	await ready(page);
	await expect(reminder(page)).toHaveCount(0);
	await attach(info, 'backup-reminder-success.json', {
		before,
		after,
		downloadName: download.suggestedFilename(),
		backupBytes: bytes.length,
		backupDrafts: backup.drafts?.length,
		reminderAfterReload: await reminder(page).count()
	});
});

test('a failed export preserves the overdue reminder across close and reload', async ({
	page
}, info) => {
	await overdueLibrary(page);
	await expect(reminder(page)).toBeVisible();
	const before = await timestamps(page);
	expect(before.reminder).toBeNull();

	// Opening Settings through the toolbar is a read. It must not acknowledge
	// the reminder or move the controlled overdue state.
	await openSettings(page);
	const afterOpen = await timestamps(page);
	expect(afterOpen).toEqual(before);

	await page.evaluate(() => {
		const original = URL.createObjectURL;
		(window as unknown as { __restoreObjectUrl: () => void }).__restoreObjectUrl = () => {
			URL.createObjectURL = original;
		};
		URL.createObjectURL = () => {
			throw new DOMException('Export blocked', 'NotAllowedError');
		};
	});
	let downloaded = false;
	try {
		const unexpected = page
			.waitForEvent('download', { timeout: 3000 })
			.then(() => {
				downloaded = true;
			})
			.catch(() => {});
		await page.locator('[data-settings-section="data"]').click();
		await page.getByRole('button', { name: 'Exporter une sauvegarde', exact: true }).click();
		await expect(
			page
				.getByRole('alert')
				.filter({ hasText: /export de la sauvegarde a échoué/i })
				.last()
		).toBeVisible();
		await unexpected;
	} finally {
		await page.evaluate(() => {
			(window as unknown as { __restoreObjectUrl?: () => void }).__restoreObjectUrl?.();
		});
	}
	// The actual failure must leave the controlled overdue state untouched.
	const afterFailure = await timestamps(page);
	expect(afterFailure.backup).toBe(before.backup);
	expect(afterFailure.reminder).toBe(before.reminder);
	expect(afterFailure.error).not.toBeNull();
	expect(downloaded).toBe(false);

	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog', { name: 'Réglages' })).toBeHidden();
	await expect(reminder(page)).toBeVisible();
	const afterClose = await timestamps(page);
	expect(afterClose.backup).toBe(before.backup);
	expect(afterClose.reminder).toBeNull();

	await page.reload();
	await ready(page);
	await expect(reminder(page)).toBeVisible();
	const reloaded = await timestamps(page);
	expect(reloaded.backup).toBe(before.backup);
	expect(reloaded.reminder).toBeNull();
	expect(Date.now() - Number(reloaded.backup)).toBeGreaterThan(30 * DAY);
	await attach(info, 'backup-reminder-failure.json', {
		before,
		afterOpen,
		afterFailure,
		afterClose,
		reloaded,
		downloaded,
		reminderVisibleAfterReload: await reminder(page).isVisible()
	});
});

test('a cancelled Settings export preserves the overdue reminder', async ({ page }, info) => {
	test.setTimeout(90_000);
	await resetAppState(page);
	// One note stays below the serialized chunk bound. Six notes force several
	// bounded chunks, so the export keeps the spinner and its cancel action in
	// the DOM after the 200 ms display delay.
	await page.evaluate(
		async ({ backupKey, reminderKey }) => {
			await new Promise<void>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const transaction = database.transaction('drafts', 'readwrite');
					const paragraph = 'Backup paragraph text for the export pipeline.\n'.repeat(10_000);
					for (let index = 0; index < 6; index += 1)
						transaction.objectStore('drafts').put({
							id: `cancel-${index}`,
							name: `Cancel large ${index}`,
							content: `# Cancel note ${index}\n\n${paragraph}`,
							createdAt: 1_700_000_000_000,
							updatedAt: 1_700_000_000_000,
							order: index,
							open: true,
							kind: 'note'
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
			});
			localStorage.setItem('mdsh:activeId', 'cancel-0');
			localStorage.setItem(backupKey, String(Date.now() - 60 * 24 * 60 * 60 * 1000));
			localStorage.removeItem(reminderKey);
		},
		{ backupKey: BACKUP_KEY, reminderKey: REMINDER_KEY }
	);
	await page.reload();
	await ready(page);
	await expect(reminder(page)).toBeVisible();
	const before = await timestamps(page);
	expect(before.backup).not.toBeNull();
	expect(before.reminder).toBeNull();

	await openSettings(page);
	await page.evaluate(() => {
		// Slow each existing pipeline yield. This is a delay only; the export
		// still reads and serializes the real drafts.
		(
			window as unknown as { __MDSH_EXPORT_PIPELINE_DELAY_MS__: number }
		).__MDSH_EXPORT_PIPELINE_DELAY_MS__ = 500;
	});
	let downloaded = false;
	page.on('download', () => {
		downloaded = true;
	});
	const pending = page.waitForEvent('download', { timeout: 3000 }).catch(() => null);
	await page.locator('[data-settings-section="data"]').click();
	await page.getByRole('button', { name: 'Exporter une sauvegarde', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Annuler l’export' })).toBeVisible({
		timeout: 5000
	});
	await page.getByRole('button', { name: 'Annuler l’export' }).click();
	expect(await pending, 'a cancelled export writes no file').toBeNull();
	await expect(page.locator('.spinner')).toHaveCount(0, { timeout: 10_000 });
	// A cancel is not a success and not a failure record.
	await expect(page.getByRole('status').filter({ hasText: 'Sauvegarde exportée.' })).toHaveCount(0);
	const afterCancel = await timestamps(page);
	expect(afterCancel.backup).toBe(before.backup);
	expect(afterCancel.reminder).toBe(before.reminder);
	expect(afterCancel.error).toBeNull();
	expect(downloaded).toBe(false);

	// The cancel action leaves the dialog. Use its close control, because the
	// removed toast button does not keep focus inside the Escape handler.
	await page.getByRole('button', { name: 'Fermer', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Réglages' })).toBeHidden();
	await expect(reminder(page)).toBeVisible();
	await page.reload();
	await ready(page);
	await expect(reminder(page)).toBeVisible();
	const reloaded = await timestamps(page);
	expect(reloaded.backup).toBe(before.backup);
	expect(reloaded.reminder).toBe(before.reminder);
	expect(reloaded.error).toBeNull();
	await attach(info, 'backup-reminder-cancel.json', {
		before,
		afterCancel,
		reloaded,
		downloaded,
		reminderVisibleAfterReload: await reminder(page).isVisible()
	});
});

test('opening, closing Settings and changing documents keep the reminder due', async ({
	page
}, info) => {
	await overdueLibrary(page);
	await renameActiveFile(page, 'Reminder note');
	await expect(reminder(page)).toBeVisible();
	const before = await timestamps(page);
	expect(before.reminder).toBeNull();

	await openSettings(page);
	expect(await timestamps(page)).toEqual(before);
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog', { name: 'Réglages' })).toBeHidden();
	expect(await timestamps(page)).toEqual(before);
	await expect(reminder(page)).toBeVisible();

	// Create a second note, then return to the first. A document change is not
	// a reminder action.
	await page
		.getByRole('button', { name: /^Nouveau fichier/ })
		.first()
		.click();
	await page.getByTestId('create-note').click();
	await expect(page.locator('input[aria-label^="Nom du fichier"]')).toBeVisible();
	expect(await timestamps(page)).toEqual(before);
	await page
		.locator('aside')
		.getByRole('button', { name: /^Reminder note/ })
		.first()
		.click();
	expect(await timestamps(page)).toEqual(before);
	await expect(reminder(page)).toBeVisible();

	await page.reload();
	await ready(page);
	await expect(reminder(page)).toBeVisible();
	const reloaded = await timestamps(page);
	expect(reloaded).toEqual(before);
	await attach(info, 'backup-reminder-open-close.json', {
		before,
		reloaded,
		reminderVisibleAfterReload: await reminder(page).isVisible()
	});
});

test('unavailable reminder timestamps do not crash export or clear the reminder', async ({
	page
}, info) => {
	await overdueLibrary(page);
	await expect(reminder(page)).toBeVisible();
	const before = await timestamps(page);
	const pageErrors: string[] = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));

	// Block only the reminder timestamp keys after app setup. The app already
	// loaded its other preferences, so this stays inside the status bar path.
	await page.evaluate(() => {
		const proto = Storage.prototype;
		const get = proto.getItem;
		const set = proto.setItem;
		const remove = proto.removeItem;
		const blocked = (key: unknown) => typeof key === 'string' && key.startsWith('mdsh:storage:');
		proto.getItem = function (key) {
			if (blocked(key)) throw new DOMException('blocked', 'SecurityError');
			return get.call(this, key);
		};
		proto.setItem = function (key, value) {
			if (blocked(key)) throw new DOMException('blocked', 'SecurityError');
			return set.call(this, key, value);
		};
		proto.removeItem = function (key) {
			if (blocked(key)) throw new DOMException('blocked', 'SecurityError');
			return remove.call(this, key);
		};
		(window as unknown as { __restoreTimestampStorage: () => void }).__restoreTimestampStorage =
			() => {
				proto.getItem = get;
				proto.setItem = set;
				proto.removeItem = remove;
			};
	});
	try {
		await openSettings(page);
		const pending = page.waitForEvent('download', { timeout: 15_000 });
		await page.locator('[data-settings-section="data"]').click();
		await page.getByRole('button', { name: 'Exporter une sauvegarde', exact: true }).click();
		const download = await pending;
		const bytes = await downloadBytes(download);
		expect((JSON.parse(bytes.toString()) as { format?: string }).format).toBe('mdsh-backup');
		await expect(
			page.getByRole('status').filter({ hasText: 'Sauvegarde exportée.' }).last()
		).toBeVisible();
		// The success signal recomputes from unreadable timestamps. It must keep
		// the reminder due instead of publishing a false cleared state.
		await expect(reminder(page)).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog', { name: 'Réglages' })).toBeHidden();
		await expect(reminder(page)).toBeVisible();
	} finally {
		await page.evaluate(() => {
			(
				window as unknown as { __restoreTimestampStorage?: () => void }
			).__restoreTimestampStorage?.();
		});
	}
	expect(pageErrors).toEqual([]);
	const after = await timestamps(page);
	expect(after.backup).toBe(before.backup);
	expect(after.reminder).toBe(before.reminder);
	expect(after.error).toBeNull();
	await page.reload();
	await ready(page);
	await expect(reminder(page)).toBeVisible();
	await attach(info, 'backup-reminder-unavailable.json', {
		before,
		after,
		pageErrors,
		reminderVisibleAfterReload: await reminder(page).isVisible()
	});
});

test('dismissing the reminder stays dismissed after reload', async ({ page }, info) => {
	await overdueLibrary(page);
	await expect(reminder(page)).toBeVisible();
	const before = await timestamps(page);
	await page
		.locator('#app-statusbar')
		.getByRole('button', { name: 'Me rappeler la sauvegarde la semaine prochaine' })
		.click();
	await expect(reminder(page)).toHaveCount(0);
	const after = await timestamps(page);
	expect(Number(after.reminder)).toBeGreaterThan(Number(before.backup));
	await page.reload();
	await ready(page);
	await expect(reminder(page)).toHaveCount(0);
	await attach(info, 'backup-reminder-dismiss.json', {
		before,
		after,
		reminderAfterReload: await reminder(page).count()
	});
});

test('the backup age and reminder windows still decide the reminder', async ({ page }, info) => {
	await resetAppState(page);
	await createFirstFile(page);
	await writeSavedNote(page);
	const now = Date.now();
	const cases = [
		{
			name: 'old backup, recent reminder',
			backup: now - 60 * DAY,
			reminder: now - DAY,
			due: false
		},
		{
			name: 'old backup, reminder window open',
			backup: now - 60 * DAY,
			reminder: now - 8 * DAY,
			due: true
		},
		{ name: 'recent backup', backup: now - DAY, reminder: now - 8 * DAY, due: false }
	];
	const results: Array<{ name: string; due: boolean; visible: number }> = [];
	for (const item of cases) {
		await seedTimestamps(page, item.backup, item.reminder);
		await page.reload();
		await ready(page);
		const visible = await reminder(page).count();
		results.push({ name: item.name, due: item.due, visible });
		expect(visible, item.name).toBe(item.due ? 1 : 0);
	}
	await attach(info, 'backup-reminder-windows.json', { now, results });
});

// Re-review R4: on a 500 or 510 px bar (the window less the 264 px sidebar
// and the 320 px Contents column) with the reminder due and four digit counts,
// the save state must stay whole inside the bar. Before the fix a 510 px bar
// clipped the end group by 11 px.
test('a 500 to 510 px status bar keeps the save state whole with the reminder due', async ({
	page
}) => {
	await page.setViewportSize({ width: 1094, height: 800 });
	await resetAppState(page);
	// Four digit counts need about 1200 lines. Import the note as a file.
	// A locator fill sends the text through the native contenteditable
	// insertion, which takes about 30 s for 1200 lines on WebKit under load.
	await page.locator('input[type=file][accept*="text/markdown"]').setInputFiles({
		name: 'Long note.md',
		mimeType: 'text/markdown',
		buffer: Buffer.from(`# Long note\n\n${'one two\n'.repeat(1200)}`)
	});
	await page.getByRole('button', { name: 'Fermer le bilan d’import', exact: true }).click();
	await expect(page.locator('#app-statusbar')).toContainText(/1\s?20\d lignes/);
	// The reload reads the stored draft. Wait for its write, not for a delay.
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					new Promise<number>((resolve, reject) => {
						const request = indexedDB.open('mdsh');
						request.onerror = () => reject(request.error);
						request.onsuccess = () => {
							const rows = request.result.transaction('drafts').objectStore('drafts').getAll();
							rows.onerror = () => reject(rows.error);
							rows.onsuccess = () => {
								request.result.close();
								const row = (rows.result as { content: string }[])[0];
								resolve(row ? row.content.split('\n').length : 0);
							};
						};
					})
			)
		)
		.toBe(1203);
	await seedTimestamps(page, Date.now() - 60 * DAY, null);
	await page.reload();
	await ready(page);
	await expect(reminder(page)).toBeVisible();
	const saveState = page.locator('#app-statusbar [data-testid="save-state"]');
	await expect(saveState).toBeVisible();

	for (const [window, width] of [
		[1084, 500],
		[1094, 510]
	] as const) {
		await page.setViewportSize({ width: window, height: 800 });
		await expect
			.poll(() =>
				page.evaluate(() =>
					Math.round(document.querySelector('#app-statusbar')!.getBoundingClientRect().width)
				)
			)
			.toBe(width);
		const layout = await page.evaluate(() => {
			const bar = document.querySelector('#app-statusbar')!;
			const end = bar.querySelector('.mdsh-status-end')!;
			const save = bar.querySelector('[data-testid="save-state"]')!;
			const label = bar.querySelector('.mdsh-backup-open')!;
			const barBox = bar.getBoundingClientRect();
			return {
				endClipped: end.scrollWidth - end.clientWidth,
				saveClipped: save.scrollWidth - save.clientWidth,
				saveRight: save.getBoundingClientRect().right - barBox.right,
				labelCut: label.scrollWidth > label.clientWidth,
				labelShown: (label as HTMLElement).innerText.trim(),
				labelTitle: label.getAttribute('title')
			};
		});
		expect(layout.endClipped).toBeLessThanOrEqual(1);
		expect(layout.saveClipped).toBeLessThanOrEqual(1);
		expect(layout.saveRight).toBeLessThanOrEqual(0.5);
		// The label hides whole. It is never cut, and the title keeps its text.
		expect(layout.labelCut).toBe(false);
		expect(layout.labelShown).toBe('');
		expect(layout.labelTitle).toBeTruthy();
	}
});
