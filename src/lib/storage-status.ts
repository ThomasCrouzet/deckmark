// Save state of one document. This is the only derivation: the top bar, the
// status bar, the sidebar, the project tree and the disk icon all read it.
//
// A browser draft is not a disk file. `origin` names the place that holds the
// document. `sync` tells if that place contains the last change, so the UI
// never labels an autosaved draft as safely written to disk.

import type { MessageKey } from './i18n/index.js';

export type StorageOrigin = 'draft' | 'temporary' | 'disk' | 'folder' | 'broken';
export type StorageSync = 'saved' | 'saving' | 'pending' | 'error' | 'conflict' | 'broken';

export interface StorageStatusInput {
	origin?: 'created' | 'imported' | 'template' | undefined;
	linkedToDisk?: boolean | undefined;
	/** The document belongs to a project that is a folder on disk. */
	inFolder?: boolean | undefined;
	brokenLink?: boolean | undefined;
	/** For a disk file: the file does not contain the last change. */
	dirty?: boolean | undefined;
	/** The local write of this document waits or runs. */
	saving?: boolean | undefined;
	saveError?: boolean | undefined;
	conflict?: boolean | undefined;
}

export interface StorageStatus {
	origin: StorageOrigin;
	sync: StorageSync;
}

export function resolveStorageStatus(input: StorageStatusInput): StorageStatus {
	const origin: StorageOrigin = input.inFolder
		? 'folder'
		: input.brokenLink
			? 'broken'
			: input.linkedToDisk
				? 'disk'
				: input.origin === 'imported'
					? 'temporary'
					: 'draft';
	const onDisk = origin === 'disk' || origin === 'folder';
	const sync: StorageSync = input.conflict
		? 'conflict'
		: input.saveError
			? 'error'
			: origin === 'broken'
				? 'broken'
				: onDisk
					? input.dirty
						? 'pending'
						: 'saved'
					: input.saving
						? 'saving'
						: 'saved';
	return { origin, sync };
}

/** True when the place that holds the document is a file on disk. */
export function isDiskOrigin(status: StorageStatus): boolean {
	return status.origin === 'disk' || status.origin === 'folder';
}

const ORIGIN_KEYS: Record<StorageOrigin, MessageKey> = {
	draft: 'storage.originDraft',
	temporary: 'storage.originTemporary',
	disk: 'storage.originDisk',
	folder: 'storage.originFolder',
	broken: 'storage.originBroken'
};

export function storageOriginKey(status: StorageStatus): MessageKey {
	return ORIGIN_KEYS[status.origin];
}

/** The state in words, for example after the origin in the top bar. */
export function storageSyncKey(status: StorageStatus): MessageKey {
	switch (status.sync) {
		case 'conflict':
			return 'storage.syncConflict';
		case 'error':
			return 'storage.syncError';
		case 'broken':
			return 'storage.syncBroken';
		case 'saving':
			return 'storage.syncSaving';
		case 'pending':
			return 'storage.syncPending';
		case 'saved':
			return isDiskOrigin(status) ? 'storage.syncDiskSaved' : 'storage.syncSaved';
	}
}

/** The full sentence for the status bar. */
export function storageSentenceKey(status: StorageStatus): MessageKey {
	if (status.sync === 'conflict') return 'storage.syncConflict';
	if (status.sync === 'error') return 'statusBar.saveFailed';
	if (status.sync === 'broken') return 'storage.originBroken';
	if (isDiskOrigin(status))
		return status.sync === 'saved' ? 'statusBar.diskSaved' : 'statusBar.diskPending';
	return status.sync === 'saving' ? 'statusBar.saving' : 'statusBar.local';
}
