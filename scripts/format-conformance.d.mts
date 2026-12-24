export interface ConformanceIssue {
	code: string;
	severity: 'error' | 'warning';
}

export interface ConformanceReport {
	schema: 'deckmark-conformance/1';
	passed: boolean;
	cases: Array<{ id: string; passed: boolean; failures: string[]; skipped: string[] }>;
}

export class FormatError extends Error {
	readonly code: string;
	readonly path?: string;
}

export function schemaErrors(
	schema: unknown,
	value: unknown
): Array<{ path: string; keyword: string }>;
export function isPresentation(text: string): boolean;
export function readPresentation(text: string): unknown;
export function portablePath(value: string): string;
export function readDocument(
	bytes: Uint8Array,
	path?: string
): { kind: string; text?: string; deck?: unknown; issues: ConformanceIssue[] };
export function readProject(files: ReadonlyMap<string, Uint8Array>): {
	documents: Array<{ path: string; kind: string }>;
	issues: ConformanceIssue[];
};
export function readArchive(bytes: Uint8Array): Map<string, Uint8Array>;
export function checkCorpus(corpus?: string): ConformanceReport;
