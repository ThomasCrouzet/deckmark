import { projectExplorer } from './project-explorer.svelte';
import type { FileItem } from './types';

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** The place of a document: project and path, linked file, or file name. */
function documentPath(file: FileItem): string {
	if (!file.projectId || !file.relativePath) return file.diskPath ?? file.name;
	const project = projectExplorer.projects.find((entry) => entry.id === file.projectId);
	return project ? `${project.name}/${file.relativePath}` : file.relativePath;
}

/**
 * Returns a path for each document that another document can be mistaken for.
 * Two documents are alike when their file names are equal, or the titles that
 * the surface shows. A linked file compares its name on disk, because the
 * library can give it a number.
 */
export function sameNamePaths(
	files: readonly FileItem[],
	titleOf?: (file: FileItem) => string
): ReadonlyMap<string, string> {
	const groups = new Map<string, FileItem[]>();
	for (const file of files) {
		const name = baseName(file.relativePath ?? file.diskPath ?? file.name);
		const keys = new Set([name.replace(/\.[a-z0-9]{1,10}$/i, '').toLowerCase()]);
		if (titleOf) keys.add(titleOf(file).toLowerCase());
		for (const key of keys) {
			const group = groups.get(key);
			if (group) group.push(file);
			else groups.set(key, [file]);
		}
	}
	const paths = new Map<string, string>();
	for (const group of groups.values()) {
		if (group.length > 1) for (const file of group) paths.set(file.id, documentPath(file));
	}
	return paths;
}
