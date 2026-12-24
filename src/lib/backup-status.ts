// Local record of the last export and of the last successful backup check.
//
// The record stays in `localStorage` on this device. No value leaves the
// application, and no value contains document data.

import { isDesktop } from './desktop';
import { readPreference, writePreference } from './preferences';
import type { VerifyEnvironment } from './services/backup-verify';

const EXPORTED_KEY = 'mdsh:storage:last-backup-snapshot';
const CHECKED_KEY = 'mdsh:storage:last-backup-check';
const DAY_MS = 24 * 60 * 60 * 1000;
/** The guide asks for a new export at the same age as the backup reminder. */
const MAX_AGE_DAYS = 30;

export interface BackupChecks {
	/** Snapshot date of the last exported file. */
	exportedAt: number | null;
	check: {
		at: number;
		/** Snapshot date of the file that passed. */
		exportedAt: number;
	} | null;
}

const isTime = (value: unknown): value is number =>
	typeof value === 'number' && Number.isFinite(value) && value > 0;

export function readBackupChecks(): BackupChecks {
	const exportedAt = Number(readPreference(EXPORTED_KEY));
	let check: BackupChecks['check'] = null;
	try {
		const stored = JSON.parse(readPreference(CHECKED_KEY) ?? 'null') as BackupChecks['check'];
		if (stored && isTime(stored.at) && isTime(stored.exportedAt))
			check = { at: stored.at, exportedAt: stored.exportedAt };
	} catch {
		// A damaged record counts as no check.
	}
	return { exportedAt: isTime(exportedAt) ? exportedAt : null, check };
}

export function recordBackupExport(exportedAt: number): void {
	writePreference(EXPORTED_KEY, String(exportedAt));
}

export function recordBackupCheck(exportedAt: number, at = Date.now()): void {
	writePreference(CHECKED_KEY, JSON.stringify({ at, exportedAt }));
}

export function backupAgeDays(lastBackupAt: number, now = Date.now()): number {
	return Math.max(0, Math.floor((now - lastBackupAt) / DAY_MS));
}

export type BackupStep = 'export' | 'check' | 'done';

/**
 * Next step of the guide. A check counts only for the file of the last export.
 * An export from an older version has no snapshot date, so its check date counts.
 */
export function backupStep(lastBackupAt: number | null, checks: BackupChecks): BackupStep {
	if (lastBackupAt === null || backupAgeDays(lastBackupAt) >= MAX_AGE_DAYS) return 'export';
	const { check, exportedAt } = checks;
	const checked =
		check !== null &&
		(exportedAt === null ? check.at >= lastBackupAt : check.exportedAt === exportedAt);
	return checked ? 'done' : 'check';
}

export function verificationEnvironment(version: string): VerifyEnvironment {
	const agent = navigator as Navigator & { userAgentData?: { platform?: string } };
	return {
		application: { name: 'DeckMark', version, surface: isDesktop() ? 'desktop' : 'web' },
		platform: {
			os: agent.userAgentData?.platform || agent.platform || 'unknown',
			runtime: agent.userAgent || 'unknown'
		}
	};
}
