import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recoverPendingProjectRenames } from './project-rename-recovery';
import { listProjectRenameJournals, removeProjectRenameJournal } from './project-rename-journal';
import { i18n } from './i18n/i18n.svelte';
import { en } from './i18n/messages/en';
import { clearDiagnostics, diagnosticEvents } from './report';

vi.mock('./project-rename-journal', () => ({
	listProjectRenameJournals: vi.fn(),
	removeProjectRenameJournal: vi.fn()
}));

const journal = {
	id: 'journal-1',
	projectId: 'project-1',
	oldPath: 'old.md',
	newPath: 'new.md',
	stage: 'disk-renamed' as const,
	updatedAt: 1
};

beforeEach(() => {
	vi.mocked(listProjectRenameJournals).mockReset();
	vi.mocked(removeProjectRenameJournal).mockReset();
	i18n.set('en');
});

describe('project rename recovery failures', () => {
	it('reports a typed refresh failure without an object placeholder', async () => {
		vi.mocked(listProjectRenameJournals).mockResolvedValue([journal]);
		const refresh = vi.fn().mockRejectedValue({
			code: 'content_conflict',
			detail: 'native project conflict: entry changed since refresh'
		});
		const failures = await recoverPendingProjectRenames(refresh);
		expect(failures).toHaveLength(1);
		expect(failures[0]?.message).toContain(en['nativeError.diskConflict']);
		expect(failures[0]?.message).not.toContain('[object Object]');
		expect(failures[0]?.message).not.toContain('native project conflict:');
	});

	it('logs a kept journal with its path and age', async () => {
		clearDiagnostics();
		vi.mocked(listProjectRenameJournals).mockResolvedValue([journal]);
		const refresh = vi
			.fn()
			.mockRejectedValue(new Error('The document changed during rename recovery'));
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		await recoverPendingProjectRenames(refresh);
		expect(removeProjectRenameJournal).not.toHaveBeenCalled();
		const event = diagnosticEvents().find((entry) => entry.scope === 'project_rename_recovery');
		expect(event?.level).toBe('warning');
		const detail = String(warn.mock.calls.at(-1)?.[1]);
		expect(detail).toContain('old.md -> new.md');
		expect(detail).toContain('kept for the next start');
		warn.mockRestore();
	});

	it('reports a typed journal read failure without an object placeholder', async () => {
		vi.mocked(listProjectRenameJournals).mockRejectedValue({
			code: 'registry_invalid',
			detail: 'project registry is invalid'
		});
		const failures = await recoverPendingProjectRenames(vi.fn());
		expect(failures).toHaveLength(1);
		expect(failures[0]?.message).toContain(en['nativeError.registryInvalid']);
		expect(failures[0]?.message).not.toContain('[object Object]');
	});
});
