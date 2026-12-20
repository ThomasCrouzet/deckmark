import { nativeErrorMessage } from './native-error';
import { reportWarning } from './report';
import {
	listProjectRenameJournals,
	removeProjectRenameJournal,
	type ProjectRenameJournal
} from './project-rename-journal';

export interface RenameRecoveryFailure {
	path: string;
	operation: 'open';
	message: string;
}

/**
 * Reconciles disk and IndexedDB after a crash between the native rename and
 * baseline commit. A successful refresh re-reads the disk path, stores the new
 * baseline and repairs the links to the renamed path. A failed refresh keeps
 * the journal for the next start.
 */
export async function recoverPendingProjectRenames(
	refreshProject: (projectId: string, journal: ProjectRenameJournal) => Promise<unknown>
): Promise<RenameRecoveryFailure[]> {
	const failures: RenameRecoveryFailure[] = [];
	let journals;
	try {
		journals = await listProjectRenameJournals();
	} catch (error) {
		failures.push({
			path: 'project rename recovery',
			operation: 'open',
			message: `Rename recovery unavailable: ${nativeErrorMessage(error)}`
		});
		return failures;
	}
	if (journals.length === 0) return failures;
	for (const journal of journals) {
		try {
			await refreshProject(journal.projectId, journal);
			await removeProjectRenameJournal(journal.id);
		} catch (error) {
			// The journal stays, so the same warning can come back on each start
			// until the document settles. The log line shows which one and since when.
			const age = Math.max(0, Math.round((Date.now() - journal.updatedAt) / 60_000));
			reportWarning(
				'project rename recovery',
				`${journal.oldPath} -> ${journal.newPath}, kept for the next start (${age} min old): ${nativeErrorMessage(error)}`
			);
			failures.push({
				path: journal.newPath,
				operation: 'open',
				message: `Rename recovery pending: ${nativeErrorMessage(error)}`
			});
		}
	}
	return failures;
}
