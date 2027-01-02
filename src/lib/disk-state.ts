import { db } from './db';
import { isDesktop } from './desktop';
import { getFsaLink, getPathLinkWithEpoch, revisionForText } from './fsa';
import { pathKey } from './project-paths';
import { reportError } from './report';
import type { FileItem } from './types';

/**
 * Compares documents with the last known content of their file on disk.
 *
 * An edit marks a document at once. This comparison is the authority after it:
 * an edit that restores the text of the disk clears the mark, and a change
 * from an earlier session gets its mark back. It reads no disk file. An
 * external change stays the business of the conflict check in each save.
 */

export interface DiskStateDeps {
	/** The live document, or undefined after a removal or a reload. */
	getFile: (id: string) => FileItem | undefined;
	/** True when the folder on disk of its project owns the document. */
	inFolder: (file: FileItem) => boolean;
}

interface Checked {
	file: FileItem;
	updatedAt: number;
	/** Null for a deferred body, which no editor can change. */
	text: string | null;
	/** Accepted revisions. Null when the document was never edited here. */
	revisions: string[] | null;
}

async function checkText(file: FileItem, inFolder: boolean): Promise<Checked | null> {
	const base = { file, updatedAt: file.updatedAt };
	// An import sets both times to one value and each edit moves the second.
	// This spares the body read of the documents that nobody changed. A document
	// of a folder that has an origin did not come from the file at its path.
	if (!file.dirty && file.updatedAt === file.createdAt && !(inFolder && file.origin))
		return { ...base, text: null, revisions: null };
	const deferred = !!file.contentDeferred;
	const text = deferred ? (await db.drafts.get(file.id))?.content : file.content;
	if (text === undefined) return null;
	const revisions = [await revisionForText(text)];
	// The browser picker drops a byte order mark that the file still has.
	if (!isDesktop()) revisions.push(await revisionForText(`\uFEFF${text}`));
	return { ...base, text: deferred ? null : text, revisions };
}

/** A null revision means that no disk file is known to hold the document. */
function publish(checked: Checked, revision: string | null, deps: DiskStateDeps): void {
	const { file, updatedAt, text, revisions } = checked;
	const live = deps.getFile(file.id);
	if (live !== file || live.updatedAt !== updatedAt || (text !== null && live.content !== text))
		return;
	live.dirty = revision === null || (revisions !== null && !revisions.includes(revision));
}

export async function refreshDiskState(
	files: readonly FileItem[],
	deps: DiskStateDeps
): Promise<void> {
	const folders = new Map<string, Checked[]>();
	for (const file of files) {
		try {
			// The text comes first and the revision last: a save that ends in
			// between stores its revision before this read.
			const inFolder = deps.inFolder(file);
			const checked = await checkText(file, inFolder);
			if (!checked) continue;
			if (inFolder) {
				const group = folders.get(file.projectId!) ?? [];
				group.push(checked);
				folders.set(file.projectId!, group);
				continue;
			}
			const link = (await getPathLinkWithEpoch(file.id)) ?? (await getFsaLink(file.id));
			if (!link) continue;
			// A link from an old version has no revision. Only a document without
			// an edit is then known to match its file.
			if (link.revision) publish(checked, link.revision, deps);
			else if (checked.revisions) publish(checked, null, deps);
		} catch (error) {
			reportError('disk state', error);
		}
	}
	for (const [projectId, group] of folders) {
		const { readNativeProjectRevisions } = await import('./projects-native');
		const { baseline, missing } = await readNativeProjectRevisions(projectId);
		for (const checked of group) {
			const path = checked.file.relativePath;
			if (!path) continue;
			publish(checked, missing.has(pathKey(path)) ? null : (baseline[path] ?? null), deps);
		}
	}
}
