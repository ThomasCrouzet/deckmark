import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, type ProjectRow } from './db';
import { i18n } from './i18n/i18n.svelte';
import { en } from './i18n/messages/en';
import type { NativeProjectSnapshot } from './project-tauri';

vi.mock('./project-tauri', () => ({
	manifestNativeProject: vi.fn(),
	openNativeProject: vi.fn(),
	pickNativeProject: vi.fn(),
	readNativeProjectEntry: vi.fn(),
	refreshNativeProject: vi.fn(),
	renameNativeProjectEntry: vi.fn(),
	revokeNativeProject: vi.fn(),
	writeNativeProjectAsset: vi.fn(),
	writeNativeProjectText: vi.fn()
}));

import * as projectTauri from './project-tauri';
import { disconnectNativeProject, reopenNativeProjects } from './projects-native';

let projectSeq = 0;
const project: ProjectRow = {
	id: 'project-1',
	name: 'Project',
	createdAt: 1,
	updatedAt: 1,
	nativeRootId: 'root-1'
};

function snapshot(token = 'token-1'): NativeProjectSnapshot {
	return { rootId: 'root-1', token, name: 'Project', entries: [] };
}

beforeEach(async () => {
	vi.resetAllMocks();
	i18n.set('en');
	await db.projects.clear();
	await db.metadata.clear();
	projectSeq += 1;
	project.id = `project-${projectSeq}`;
	await db.projects.put(project);
	(window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
});

describe('native project command errors', () => {
	it('clears a saved root when revoking an unknown or revoked root', async () => {
		vi.mocked(projectTauri.openNativeProject).mockResolvedValue(snapshot());
		vi.mocked(projectTauri.revokeNativeProject).mockRejectedValue({
			code: 'root_revoked',
			detail: 'unknown or revoked native project root'
		});
		expect(await reopenNativeProjects()).toEqual([]);
		await expect(disconnectNativeProject(project.id)).resolves.toBeUndefined();
		expect((await db.projects.get(project.id))?.nativeRootId).toBeUndefined();
	});

	it('reopens the root when the saved capability token is expired', async () => {
		vi.mocked(projectTauri.openNativeProject)
			.mockResolvedValueOnce(snapshot('expired'))
			.mockResolvedValueOnce(snapshot('fresh'));
		vi.mocked(projectTauri.revokeNativeProject)
			.mockRejectedValueOnce({
				code: 'capability_expired',
				detail: 'invalid or expired native project token'
			})
			.mockResolvedValueOnce(undefined);
		expect(await reopenNativeProjects()).toEqual([]);
		await expect(disconnectNativeProject(project.id)).resolves.toBeUndefined();
		expect(projectTauri.openNativeProject).toHaveBeenCalledTimes(2);
		expect(projectTauri.revokeNativeProject).toHaveBeenLastCalledWith('fresh');
		expect((await db.projects.get(project.id))?.nativeRootId).toBeUndefined();
	});

	it('keeps the link when revoking fails for another reason', async () => {
		vi.mocked(projectTauri.openNativeProject).mockResolvedValue(snapshot());
		vi.mocked(projectTauri.revokeNativeProject).mockRejectedValue({
			code: 'operation_failed',
			detail: 'disk unavailable'
		});
		expect(await reopenNativeProjects()).toEqual([]);
		await expect(disconnectNativeProject(project.id)).rejects.toMatchObject({
			code: 'operation_failed'
		});
		expect((await db.projects.get(project.id))?.nativeRootId).toBe('root-1');
	});

	it('keeps the link when the registry cannot be read', async () => {
		vi.mocked(projectTauri.openNativeProject).mockResolvedValue(snapshot());
		vi.mocked(projectTauri.revokeNativeProject).mockRejectedValue({
			code: 'registry_invalid',
			detail: 'project registry is invalid'
		});
		expect(await reopenNativeProjects()).toEqual([]);
		await expect(disconnectNativeProject(project.id)).rejects.toMatchObject({
			code: 'registry_invalid'
		});
		expect((await db.projects.get(project.id))?.nativeRootId).toBe('root-1');
	});

	it('reports a typed reopen failure as localized text', async () => {
		vi.mocked(projectTauri.openNativeProject).mockRejectedValue({
			code: 'capability_expired',
			detail: 'invalid or expired native project root'
		});
		const failures = await reopenNativeProjects();
		expect(failures).toHaveLength(1);
		expect(failures[0]?.message).toBe(en['nativeError.capabilityExpired']);
		expect(failures[0]?.message).not.toContain('[object Object]');
	});
});
