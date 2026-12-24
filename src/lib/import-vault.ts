import type { ProjectInput } from './project-archive';
import { rewriteProjectDestinations } from './project-links';
import {
	isExternalDestination,
	projectPath,
	pathKey,
	createProjectWikiIndex,
	projectWikiCandidates,
	relativeDestination,
	resolveProjectPath
} from './project-paths';
import { rewriteWikiLinkTargets } from './wiki-links';

export type VaultKind = 'obsidian' | 'notion' | 'generic';

export type MigrationLinkReason = 'unresolved' | 'ambiguous';

export interface MigrationLinkIssue {
	document: string;
	destination: string;
	reason: MigrationLinkReason;
}

export interface MigrationReport {
	kind: VaultKind;
	documents: number;
	assets: number;
	renamed: Array<{ from: string; to: string }>;
	skipped: string[];
	unsupported: string[];
	/** Link destinations that could not be mapped to a renamed target. */
	links: MigrationLinkIssue[];
}

export interface MigrationResult {
	input: ProjectInput;
	report: MigrationReport;
}

const OBSIDIAN_INTERNAL = /(^|\/)\.(obsidian|trash|git)(\/|$)/i;
// The title comes before the identifier. A name that is only a hash is not a
// Notion name, and it must not lose its complete stem.
const NOTION_ID = /([^/ \t])[ \t]+[0-9a-f]{32}(?=\.[^.]+$)/i;

function commonRoot(paths: readonly string[]): string | null {
	if (paths.length === 0) return null;
	const first = paths[0]!.split('/')[0];
	if (!paths.every((path) => path.split('/')[0] === first)) return null;
	return paths.every((path) => path.split('/').length > 1) ? first! : null;
}

function stripRoot(path: string, root: string | null): string {
	if (!root || !path.startsWith(`${root}/`)) return path;
	return path.slice(root.length + 1);
}

function notionName(path: string): string {
	const parts = path.split('/');
	const name = parts.pop()!;
	const cleaned = name.replace(NOTION_ID, '$1');
	parts.push(cleaned);
	return parts.join('/');
}

export function detectVaultKind(paths: readonly string[]): VaultKind {
	if (paths.some((path) => /(^|\/)\.obsidian(\/|$)/i.test(path))) return 'obsidian';
	if (paths.some((path) => NOTION_ID.test(path))) return 'notion';
	return 'generic';
}

const MARKDOWN_LINK = /\.(?:md|markdown|mdx|txt)$/i;

interface WikiDocument {
	id: string;
	projectId: string;
	relativePath: string;
}

/** One document set with its link index. */
interface WikiScope {
	documents: readonly WikiDocument[];
	index: ReturnType<typeof createProjectWikiIndex<WikiDocument>>;
}

function wikiScope(paths: readonly string[]): WikiScope {
	const documents = paths.map((path) => ({ id: path, projectId: 'import', relativePath: path }));
	return { documents, index: createProjectWikiIndex(documents) };
}

function wikiTargets(scope: WikiScope, from: string, target: string): string[] {
	return projectWikiCandidates(
		{ projectId: 'import', relativePath: from },
		target,
		scope.documents,
		scope.index
	).map((document) => document.relativePath);
}

function parentFolder(path: string): string {
	return path.slice(0, path.lastIndexOf('/') + 1);
}

function wikiDestination(from: string, to: string, target: string): string {
	const next = relativeDestination(from, to);
	if (!next) return target.split('#', 1)[0]!;
	const suffix = target.slice(target.split('#', 1)[0]!.length);
	// A path without an extension resolves only to a `.md` document. Another
	// extension must stay in the link.
	return (
		(MARKDOWN_LINK.test(target.split('#', 1)[0]!) ? next : next.replace(/\.md$/i, '')) + suffix
	);
}

function reportLink(
	links: MigrationLinkIssue[],
	document: string,
	destination: string,
	reason: MigrationLinkReason
): void {
	links.push({ document, destination, reason });
}

interface ImportedPath {
	/** Path after the removal of the shared top folder. */
	from: string;
	/** Reserved project path. */
	to: string;
	/** True when the project path is not the archive path. */
	moved: boolean;
}

/**
 * Rewrites supported Markdown and wiki destinations from the original paths to
 * the reserved project paths. Unresolved destinations keep their exact source
 * bytes and appear in the migration report. A Markdown link between two files
 * that did not move keeps its exact source bytes. `keepUnmoved` gives a wiki
 * link the same guarantee, for an archive that DeckMark wrote.
 */
function rewriteImportedContent(
	content: string,
	{ from, to, moved }: ImportedPath,
	renamed: ReadonlyMap<string, ImportedPath>,
	before: WikiScope,
	after: WikiScope,
	links: MigrationLinkIssue[],
	keepUnmoved: boolean
): string {
	const markdown = rewriteProjectDestinations(content, ({ source }) => {
		if (!source || source.startsWith('#') || isExternalDestination(source)) return null;
		const target = resolveProjectPath(from, source);
		if (!target) {
			reportLink(links, to, source, 'unresolved');
			return null;
		}
		const mapped = renamed.get(pathKey(target));
		if (!mapped) {
			reportLink(links, to, source, 'unresolved');
			return null;
		}
		if (!moved && !mapped.moved) return null;
		const suffix = source.match(/[?#].*$/)?.[0] ?? '';
		const newRelative = relativeDestination(to, mapped.to);
		// Keep the authored bytes when the destination still resolves to the
		// same relative target after both documents moved.
		if (newRelative === relativeDestination(from, target)) return null;
		return (newRelative || encodeURIComponent(mapped.to.split('/').pop()!)) + suffix;
	});
	return rewriteWikiLinkTargets(markdown, (target) => {
		const value = target.split('#', 1)[0]!;
		if (!value) return target;
		const candidates = wikiTargets(before, from, target);
		if (candidates.length > 1) {
			reportLink(links, to, target, 'ambiguous');
			return target;
		}
		const candidate = candidates[0];
		const mapped = candidate ? renamed.get(pathKey(candidate)) : undefined;
		if (!mapped) {
			reportLink(links, to, target, 'unresolved');
			return target;
		}
		if (keepUnmoved && !moved && !mapped.moved) return target;
		// Keep a target that names the same file by its path after the move. A
		// basename that points to another folder becomes an explicit path.
		const targets = wikiTargets(after, to, target);
		const folder = parentFolder(mapped.to);
		if (
			targets.length === 1 &&
			targets[0] === mapped.to &&
			(value.includes('/') || folder === '' || folder === parentFolder(to))
		)
			return target;
		return wikiDestination(to, mapped.to, target);
	});
}

/**
 * Converts an Obsidian vault or Notion export into a DeckMark project. The
 * source archive is never modified. Unsupported entries stay as assets.
 */
export function normalizeImportedProject(input: ProjectInput): MigrationResult {
	const allPaths = [
		...input.documents.map((entry) => entry.relativePath),
		...input.assets.map((entry) => entry.path)
	];
	// A DeckMark archive has final names. A Notion identifier in it is a name
	// that the user kept.
	const detected = detectVaultKind(allPaths);
	const kind = input.manifest && detected === 'notion' ? 'generic' : detected;
	const root =
		kind === 'generic' || input.manifest
			? null
			: commonRoot(allPaths.filter((path) => !OBSIDIAN_INTERNAL.test(path)));
	const report: MigrationReport = {
		kind,
		documents: 0,
		assets: 0,
		renamed: [],
		skipped: [...(input.skipped ?? [])],
		unsupported: [],
		links: []
	};
	const used = new Set<string>();
	const rename = (original: string): string | null => {
		// Internal vault metadata is skipped before portable path validation, so
		// a deep or non-portable internal entry cannot fail the import.
		if (kind === 'obsidian' && OBSIDIAN_INTERNAL.test(original)) {
			report.skipped.push(original);
			return null;
		}
		let path = projectPath(stripRoot(original, root));
		if (kind === 'notion') path = projectPath(notionName(path));
		if (path.startsWith('.mdsh/') || path.split('/').includes('..')) {
			report.skipped.push(original);
			return null;
		}
		let candidate = path;
		let index = 2;
		while (used.has(pathKey(candidate))) {
			const slash = path.lastIndexOf('/');
			const dot = path.lastIndexOf('.');
			const stem = dot > slash ? path.slice(0, dot) : path;
			const extension = dot > slash ? path.slice(dot) : '';
			candidate = `${stem} (${index})${extension}`;
			index++;
		}
		used.add(pathKey(candidate));
		if (candidate !== original) report.renamed.push({ from: original, to: candidate });
		return candidate;
	};

	// Reserve every destination before rewriting any body. All documents and
	// assets share one canonical map, so a link can target a renamed asset.
	const renamed = new Map<string, ImportedPath>();
	const documentEntries: Array<{
		path: ImportedPath;
		document: ProjectInput['documents'][number];
	}> = [];
	const assetEntries: Array<{ path: string; asset: ProjectInput['assets'][number] }> = [];
	const reserve = (original: string, to: string): ImportedPath => {
		const path = { from: stripRoot(original, root), to, moved: to !== original };
		renamed.set(pathKey(path.from), path);
		return path;
	};
	for (const document of input.documents) {
		const path = rename(document.relativePath);
		if (!path) continue;
		report.documents++;
		documentEntries.push({ path: reserve(document.relativePath, path), document });
	}
	for (const asset of input.assets) {
		const path = rename(asset.path);
		if (!path) continue;
		if (!/\.(?:png|jpe?g|gif|webp|avif|svg|pdf|zip|canvas|base|excalidraw|csv)$/i.test(path)) {
			report.unsupported.push(path);
		}
		report.assets++;
		reserve(asset.path, path);
		assetEntries.push({ path, asset });
	}
	const before = wikiScope(documentEntries.map((entry) => entry.path.from));
	const after = wikiScope(documentEntries.map((entry) => entry.path.to));
	const documents = documentEntries.map((entry) => ({
		...entry.document,
		relativePath: entry.path.to,
		content: rewriteImportedContent(
			entry.document.content,
			entry.path,
			renamed,
			before,
			after,
			report.links,
			input.manifest === true
		)
	}));
	const assets = assetEntries.map((entry) => ({ ...entry.asset, path: entry.path }));
	const hashes = assets.filter((asset) => /\.(?:canvas|excalidraw|base)$/i.test(asset.path));
	for (const asset of hashes) report.unsupported.push(asset.path);

	return {
		input: {
			name: input.name,
			documents,
			assets
		},
		report
	};
}
