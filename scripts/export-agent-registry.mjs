#!/usr/bin/env node
// Exports the agent action registry to the JSON file that the Rust MCP layer
// embeds. The TypeScript registry in src/lib/agent/registry.ts stays the single
// source. This script transpiles it with the TypeScript compiler API, imports
// the result, and writes the data file.
//
// Usage:
//   node scripts/export-agent-registry.mjs --write   # regenerate the JSON
//   node scripts/export-agent-registry.mjs --check  # fail when the JSON is stale

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const root = resolve(import.meta.dirname, '..');
const source = resolve(root, 'src/lib/agent/registry.ts');
const target = resolve(root, 'src-tauri/src/mcp/registry.json');
const shortcutsTarget = resolve(root, 'src/lib/agent/shortcuts.generated.ts');
const check = process.argv.includes('--check');

const code = readFileSync(source, 'utf8');
const transpiled = ts.transpileModule(code, {
	compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
}).outputText;

// The registry module imports only types, which the transpile erases. Write the
// runnable module next to the source tree in a temporary file and import it.
// A clean `npm ci` creates no cache directory, so create it first.
const temporary = resolve(root, 'node_modules/.cache/agent-registry-export.mjs');
mkdirSync(dirname(temporary), { recursive: true });
writeFileSync(temporary, transpiled);
const module = await import(pathToFileURL(temporary).href);

const registry = module.actionRegistry;
if (!Array.isArray(registry) || registry.length === 0) {
	console.error('export-agent-registry: the registry module exported no actions');
	process.exit(1);
}

const payload = `${JSON.stringify(registry, null, 2)}\n`;

// The boot-sized projection: the shortcut metadata only. commands.ts reads
// this file, so the full registry stays out of the startup bundle. The parity
// test asserts the projection matches the registry.
const shortcutEntries = registry
	.filter((action) => action.shortcut)
	.map((action) => {
		const surfaceIds = Object.entries(module.surfaceActionIds.shortcut)
			.filter(([, name]) => name === action.name)
			.map(([id]) => id);
		const ids = surfaceIds.length > 0 ? surfaceIds : [action.name];
		return ids.map((id) => ({ id, action: action.name, shortcut: action.shortcut }));
	})
	.flat();

const shortcutsPayload = `// Generated from src/lib/agent/registry.ts by scripts/export-agent-registry.mjs.
// Edit the registry, then run node scripts/export-agent-registry.mjs --write.
// The boot graph reads this projection so the full registry stays lazy.

import type { MessageKey } from '#lib/i18n/index.js';

export interface GeneratedShortcut {
	id: string;
	action: string;
	label: MessageKey;
	key: string;
	shift: boolean;
	shortcut: string;
	document: boolean;
}

export const generatedShortcuts: GeneratedShortcut[] = [
${shortcutEntries
	.map((entry) => {
		const shortcut = entry.shortcut;
		return `\t{\n\t\tid: '${entry.id}',\n\t\taction: '${entry.action}',\n\t\tlabel: '${shortcut.label}',\n\t\tkey: '${shortcut.key}',\n\t\tshift: ${shortcut.shift},\n\t\tshortcut: '${shortcut.shortcut}',\n\t\tdocument: ${shortcut.document}\n\t}`;
	})
	.join(',\n')}
];
`;

if (check) {
	let current = '';
	try {
		current = readFileSync(target, 'utf8');
	} catch {
		console.error('export-agent-registry: src-tauri/src/mcp/registry.json is missing');
		process.exit(1);
	}
	if (current !== payload) {
		console.error(
			'export-agent-registry: src-tauri/src/mcp/registry.json is stale. Run node scripts/export-agent-registry.mjs --write'
		);
		process.exit(1);
	}
	let currentShortcuts = '';
	try {
		currentShortcuts = readFileSync(shortcutsTarget, 'utf8');
	} catch {
		console.error('export-agent-registry: src/lib/agent/shortcuts.generated.ts is missing');
		process.exit(1);
	}
	if (currentShortcuts !== shortcutsPayload) {
		console.error(
			'export-agent-registry: src/lib/agent/shortcuts.generated.ts is stale. Run node scripts/export-agent-registry.mjs --write'
		);
		process.exit(1);
	}
	console.log(
		`export-agent-registry: ${registry.length} actions, JSON and shortcuts are up to date`
	);
} else {
	writeFileSync(target, payload);
	writeFileSync(shortcutsTarget, shortcutsPayload);
	console.log(`export-agent-registry: wrote ${registry.length} actions to ${target}`);
	console.log(
		`export-agent-registry: wrote ${shortcutEntries.length} shortcuts to ${shortcutsTarget}`
	);
}
