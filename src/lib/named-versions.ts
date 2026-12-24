// Named entries of the local version history (#949).
//
// The boot bundle needs only checkpoints and pruning, so this module stays with
// the lazy history panel and the lazy backup module.

import { db } from './db';
import {
	VERSION_LIMITS,
	namedVersionIds,
	pruneVersions,
	versionRange,
	versionRow,
	type SnapshotInput
} from './version-history';

/** Max length of a version name, in UTF-16 units. */
export const MAX_VERSION_LABEL = 80;

export type NameVersionResult =
	{ status: 'saved'; id: string } | { status: 'limit' } | { status: 'missing' };

/** Returns the stored form of a name, or `null` when the name is not valid. */
export function normalizeVersionLabel(value: string): string | null {
	const label = value
		.replace(/[\s\p{Cc}]+/gu, ' ')
		.trim()
		.normalize('NFC');
	return label.length > 0 && label.length <= MAX_VERSION_LABEL ? label : null;
}

/**
 * Names the current state of a document. When the newest version already holds
 * this state without a name, that row takes the name and no body is duplicated.
 */
export async function nameCurrentVersion(
	draft: SnapshotInput,
	label: string,
	now = Date.now()
): Promise<NameVersionResult> {
	return db.transaction('rw', db.versions, async () => {
		if ((await namedVersionIds(draft.id)).length >= VERSION_LIMITS.maxNamedPerDraft)
			return { status: 'limit' };
		const last = await versionRange(draft.id).last();
		const reuse =
			last !== undefined &&
			last.label === undefined &&
			last.content === draft.content &&
			last.name === draft.name;
		const row = { ...(reuse ? last : versionRow(draft, now)), label };
		await db.versions.put(row);
		await pruneVersions(draft.id, now);
		return { status: 'saved', id: row.id };
	});
}

/** Sets, changes or removes (`null`) the name of one stored version. */
export async function setVersionLabel(
	draftId: string,
	id: string,
	label: string | null
): Promise<NameVersionResult> {
	return db.transaction('rw', db.versions, async () => {
		const row = await db.versions.get(id);
		if (row?.draftId !== draftId) return { status: 'missing' };
		if (
			label !== null &&
			row.label === undefined &&
			(await namedVersionIds(draftId)).length >= VERSION_LIMITS.maxNamedPerDraft
		)
			return { status: 'limit' };
		const next = { ...row };
		if (label === null) delete next.label;
		else next.label = label;
		await db.versions.put(next);
		return { status: 'saved', id };
	});
}
