#!/usr/bin/env node
// Builds the index of the published agent skills. The index carries the
// version and the SHA-256 of each SKILL.md, so an install can verify the
// bytes and a silent update fails closed.
//
// Usage:
//   node scripts/build-skill-index.mjs --write   # regenerate the index
//   node scripts/build-skill-index.mjs --check  # fail when the index is stale

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const skillsDir = resolve(root, 'static/.well-known/skills');
const indexPath = resolve(skillsDir, 'index.json');
const check = process.argv.includes('--check');

const SKILLS = [{ name: 'deckmark', file: 'deckmark/SKILL.md' }];
const BASE_URL = 'https://deckmark.dev/.well-known/skills';

function frontmatterVersion(text) {
	const match = text.match(/^---\n([\s\S]*?)\n---/);
	if (!match) return null;
	const version = match[1].match(/^version:\s*(.+)$/m);
	return version ? version[1].trim() : null;
}

const skills = SKILLS.map((skill) => {
	const bytes = readFileSync(resolve(skillsDir, skill.file));
	const text = bytes.toString('utf8');
	return {
		name: skill.name,
		version: frontmatterVersion(text) ?? '0.0.0',
		url: `${BASE_URL}/${skill.file}`,
		sha256: createHash('sha256').update(bytes).digest('hex')
	};
});

const payload = `${JSON.stringify({ skills }, null, 2)}\n`;

if (check) {
	let current = '';
	try {
		current = readFileSync(indexPath, 'utf8');
	} catch {
		console.error('build-skill-index: static/.well-known/skills/index.json is missing');
		process.exit(1);
	}
	if (current !== payload) {
		console.error(
			'build-skill-index: the skill index is stale. Run node scripts/build-skill-index.mjs --write'
		);
		process.exit(1);
	}
	console.log(`build-skill-index: ${skills.length} skills, index is up to date`);
} else {
	writeFileSync(indexPath, payload);
	console.log(`build-skill-index: wrote ${skills.length} skills to ${indexPath}`);
}
