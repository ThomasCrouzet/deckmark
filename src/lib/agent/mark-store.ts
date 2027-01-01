// The agent text of each document (issue #1031): the ranges, their life from
// one text to the next, and their local storage. The ranges never enter the
// document, an export or a backup. This module loads on demand with the rest
// of the agent link.

import { db } from '#lib/db.js';
import { reportPersistenceError } from '#lib/storage.js';
import { clearTextOrigin, textOrigin } from './editor-bridge';
import { agentMarkState } from './mark-state.svelte.js';
import {
	agentRanges,
	cleanMarks,
	findMarks,
	lineFeeds,
	mapMarks,
	storeMarks,
	textHash,
	textHunks,
	type AgentMark
} from './marks';

const SAVE_DELAY = 400;
/** Texts of one document that undo and redo can restore with their marks. */
const MAX_STATES = 300;

interface DocumentMarks {
	text: string;
	marks: AgentMark[];
	/** The marks of earlier texts, for undo and redo. */
	states: Map<string, AgentMark[]>;
}

const documents = new Map<string, DocumentMarks>();
const loads = new Map<string, Promise<void>>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** The marks of a document. A reactive reader runs again after a change. */
export function marksOf(documentId: string): readonly AgentMark[] {
	void agentMarkState.version;
	return documents.get(documentId)?.marks ?? [];
}

function save(documentId: string): void {
	clearTimeout(timers.get(documentId));
	timers.delete(documentId);
	const current = documents.get(documentId);
	if (!current) return;
	const write: PromiseLike<unknown> = current.marks.length
		? db.agentMarks.put({
				draftId: documentId,
				hash: textHash(current.text),
				marks: storeMarks(current.marks, current.text),
				updatedAt: Date.now()
			})
		: db.agentMarks.delete(documentId);
	void write.then(undefined, (error: unknown) => reportPersistenceError(error, 'save'));
}

export function saveAllMarks(): void {
	for (const documentId of timers.keys()) save(documentId);
}

function accept(documentId: string, current: DocumentMarks, text: string, marks: AgentMark[]) {
	current.text = text;
	current.marks = marks;
	const hash = textHash(text);
	current.states.delete(hash);
	current.states.set(hash, marks);
	if (current.states.size > MAX_STATES)
		current.states.delete(current.states.keys().next().value as string);
	agentMarkState.version += 1;
	clearTimeout(timers.get(documentId));
	timers.set(
		documentId,
		setTimeout(() => save(documentId), SAVE_DELAY)
	);
}

/** Reads the stored marks of a document one time. */
export function loadMarks(documentId: string, content: () => string | null): Promise<void> {
	const running = loads.get(documentId);
	if (running) return running;
	const load = (async () => {
		try {
			const row = await db.agentMarks.get(documentId);
			const now = content();
			if (!row || now === null || documents.has(documentId)) return;
			const text = lineFeeds(now);
			const marks = row.hash === textHash(text) ? row.marks : findMarks(row.marks, text);
			const current: DocumentMarks = { text, marks: [], states: new Map() };
			documents.set(documentId, current);
			accept(
				documentId,
				current,
				text,
				marks.map(({ from, to }) => ({ from, to }))
			);
		} catch (error) {
			loads.delete(documentId);
			reportPersistenceError(error, 'load');
		}
	})();
	loads.set(documentId, load);
	return load;
}

/** Carries the marks to the present text of the document. */
export function followText(documentId: string, content: string): void {
	const current = documents.get(documentId);
	const text = lineFeeds(content);
	if (!current) return;
	if (text === current.text) return;
	const origin = textOrigin(documentId);
	const known = origin === 'history' ? current.states.get(textHash(text)) : undefined;
	const marks =
		known ??
		(origin
			? cleanMarks(mapMarks(current.marks, textHunks(current.text, text, current.marks)), text)
			: findMarks(storeMarks(current.marks, current.text), text));
	accept(documentId, current, text, marks);
	if (!origin) void adoptOtherWindow(documentId, text);
}

/** Another window can make the agent change. Its stored marks are exact. */
async function adoptOtherWindow(documentId: string, text: string): Promise<void> {
	const row = await db.agentMarks.get(documentId).catch(() => undefined);
	const current = documents.get(documentId);
	if (!row || !current || current.text !== text || row.hash !== textHash(text)) return;
	accept(
		documentId,
		current,
		text,
		row.marks.map(({ from, to }) => ({ from, to }))
	);
}

/** Records one agent edit, from the text before it to the text after it. */
export function recordAgentEdit(documentId: string, before: string, after: string): void {
	const from = lineFeeds(before);
	const to = lineFeeds(after);
	let current = documents.get(documentId);
	if (current) followText(documentId, before);
	else {
		current = { text: from, marks: [], states: new Map([[textHash(from), []]]) };
		documents.set(documentId, current);
	}
	clearTextOrigin(documentId);
	const kept = mapMarks(current.marks, textHunks(from, to, current.marks));
	accept(documentId, current, to, cleanMarks([...kept, ...agentRanges(from, to)], to));
}

/** Removes the rows of documents that no longer exist. */
export async function sweepMarks(): Promise<void> {
	try {
		const ids = await db.agentMarks.toCollection().primaryKeys();
		if (!ids.length) return;
		const [drafts, trashed] = await Promise.all([
			db.drafts.where('id').anyOf(ids).primaryKeys(),
			db.trashed.where('id').anyOf(ids).primaryKeys()
		]);
		const live = new Set([...drafts, ...trashed]);
		await db.agentMarks.bulkDelete(ids.filter((id) => !live.has(id)));
	} catch (error) {
		reportPersistenceError(error, 'load');
	}
}
