import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * The retired Node server of bin/deckmark-mcp.mjs still ships in the package
 * for one release (issue #975: deprecated for one release, then removed).
 * While package.json lists the deckmark-mcp bin, this small test covers that
 * entry point: it starts, answers initialize and tools/list, and writes
 * JSON-RPC only on stdout. The full contract of cli/mcp.test.ts runs only
 * against the Rust binary of DeckMark --mcp and skips without
 * DECKMARK_MCP_BIN; it never falls back to this server.
 */
const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as {
	bin?: Record<string, string>;
};
const entry = pkg.bin?.['deckmark-mcp'];
const shipped = typeof entry === 'string' && entry.length > 0;

let root = '';

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'deckmark-mcp-node-'));
	mkdirSync(join(root, 'notes'));
	writeFileSync(join(root, 'notes', 'guide.md'), '# Guide\n');
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

describe.skipIf(!shipped)(
	'retired Node server entry point bin/deckmark-mcp.mjs (skipped when the package no longer ships the deckmark-mcp bin)',
	() => {
		it('starts and answers initialize and tools/list with JSON-RPC only on stdout', () => {
			const server = resolve('bin/deckmark-mcp.mjs');
			expect(existsSync(server), 'the package lists the bin, so the file exists').toBe(true);
			const lines = [
				JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
				JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
			];
			const result = spawnSync(process.execPath, [server, '--root', root], {
				input: `${lines.join('\n')}\n`,
				encoding: 'utf8',
				timeout: 5000
			});
			expect(result.error).toBeUndefined();
			expect(result.stderr).toBe('');
			expect(result.status).toBe(0);
			const responses = result.stdout
				.trim()
				.split('\n')
				.filter((line) => line.length > 0)
				.map((line) => JSON.parse(line) as Record<string, unknown>);
			expect(responses).toHaveLength(2);
			expect(responses[0]).toMatchObject({
				id: 1,
				result: { protocolVersion: '2024-11-05', serverInfo: { name: 'deckmark-mcp' } }
			});
			const tools = (responses[1]!.result as { tools: Array<{ name: string }> }).tools.map(
				(tool) => tool.name
			);
			expect(tools).toContain('read_file');
			expect(tools).not.toContain('write_file');
		});
	}
);
