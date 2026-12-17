// Native checks for the desktop backup snapshots and the inactive update gate.
// Called from native-smoke.mjs after the main window is ready.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * @param {{
 *   executeAsync: (script: string, args?: unknown[]) => Promise<any>,
 *   passed: (label: string) => void,
 *   output: string
 * }} context
 */
export async function checkDesktopTools({ executeAsync, passed, output }) {
	const directory = join(output, 'desktop-tools');
	rmSync(directory, { recursive: true, force: true });
	mkdirSync(directory, { recursive: true });

	// The WebDriver bridge rejects the script when a Tauri command returns an
	// error, so rethrow it as a result object for the negative checks.
	const attempt = async (script, args) => {
		try {
			return await executeAsync(script, args);
		} catch (error) {
			return { error: String(error) };
		}
	};

	// Update delivery is on standby. The default build and the release builds
	// omit the updater feature, so the four commands must not be registered.
	const updateCommands = [
		'update_status',
		'update_check',
		'update_verify_manifest',
		'update_install'
	];
	for (const command of updateCommands) {
		const result = await attempt(
			`const done = arguments[arguments.length - 1];
			window.__TAURI__.core.invoke(arguments[0]).then(done, error => done({ error: String(error) }));`,
			[command]
		);
		assert.match(
			String(result.error),
			new RegExp(`Command ${command} not found`),
			`${command} must stay unregistered without the updater feature`
		);
	}
	passed('native update commands stay unregistered without the updater feature');

	// Backup snapshots: write two, keep the newest, preserve unrelated files.
	writeFileSync(join(directory, 'notes.txt'), 'keep me');
	for (const command of ['desktop_backup_list', 'desktop_backup_write', 'desktop_backup_read']) {
		const denied = await attempt(
			`const done = arguments[arguments.length - 1];
			window.__TAURI__.core.invoke(arguments[0], {
				root: arguments[1], rootId: arguments[1], payload: 'unapproved', keep: 1,
				fileName: 'deckmark-backup-20260101T000000Z.json'
			}).then(done, error => done({ error: String(error) }));`,
			[command, directory]
		);
		assert.ok(denied.error, `${command} must reject a renderer path as a grant`);
	}
	const grant = await executeAsync(
		`const done = arguments[arguments.length - 1];
		window.__TAURI__.core.invoke('desktop_backup_pick_root', { title: 'Backup smoke folder' })
			.then(done, error => done({ error: String(error) }));`
	);
	assert.ok(grant.rootId, 'native picker must return an opaque root ID');
	assert.notEqual(grant.rootId, directory);
	const write = (payload, keep) =>
		executeAsync(
			`const done = arguments[arguments.length - 1];
			window.__TAURI__.core.invoke('desktop_backup_write', {
				rootId: arguments[0], payload: arguments[1], keep: arguments[2]
			}).then(done, error => done({ error: String(error) }));`,
			[grant.rootId, payload, keep]
		);
	const first = await write('{"format":"mdsh-backup","schemaVersion":2,"marker":"first"}', 1);
	assert.equal(first.error, undefined, 'first backup write must succeed');
	assert.ok(first.path && existsSync(first.path), 'first snapshot must exist');
	const second = await write('{"format":"mdsh-backup","schemaVersion":2,"marker":"second"}', 1);
	assert.equal(second.error, undefined, 'second backup write must succeed');
	assert.notEqual(second.path, first.path, 'snapshots must not overwrite each other');
	assert.equal(existsSync(first.path), false, 'retention must remove the older snapshot');

	const listed = await executeAsync(
		`const done = arguments[arguments.length - 1];
		window.__TAURI__.core.invoke('desktop_backup_list', { rootId: arguments[0] })
			.then(done, error => done({ error: String(error) }));`,
		[grant.rootId]
	);
	assert.equal(listed.error, undefined);
	assert.equal(listed.length, 1, 'retention keeps exactly one snapshot');
	assert.ok(
		readdirSync(directory).includes('notes.txt'),
		'retention must preserve unrelated files'
	);
	assert.equal(readFileSync(join(directory, 'notes.txt'), 'utf8'), 'keep me');

	const read = await executeAsync(
		`const done = arguments[arguments.length - 1];
		window.__TAURI__.core.invoke('desktop_backup_read', { rootId: arguments[0], fileName: arguments[1] })
			.then(done, error => done({ error: String(error) }));`,
		[grant.rootId, second.fileName]
	);
	assert.match(String(read), /"marker":"second"/);
	passed('native backup snapshots write atomically, keep the newest and preserve user files');

	const escaped = await attempt(
		`const done = arguments[arguments.length - 1];
		window.__TAURI__.core.invoke('desktop_backup_read', { rootId: arguments[0], fileName: arguments[1] })
			.then(done, error => done({ error: String(error) }));`,
		[grant.rootId, join(directory, '..', 'outside.json')]
	);
	assert.ok(escaped.error, 'reads outside a registered root must fail');
	passed('native backup reads stay confined to the approved folder');

	return {
		update: { exposed: false },
		backup: { path: second.path, retained: listed.length }
	};
}
