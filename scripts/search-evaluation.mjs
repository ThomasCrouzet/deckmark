#!/usr/bin/env node
// Measures local search relevance and latency on the versioned bilingual
// corpus. It runs on this machine, downloads nothing and sends nothing.
// Usage:
//   node scripts/search-evaluation.mjs [--json report.json] [--sizes 62,500,2000] [--rounds 5]
//   node scripts/search-evaluation.mjs --against <git-revision> [--json report.json]
// With --against, both revisions use the same corpus, queries and process. The
// latency rounds alternate between them. Exit 1 means that the working tree
// fails the change rule in docs/SEARCH-EVALUATION.md.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform } from 'node:os';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
	CATEGORIES,
	LANGUAGES,
	corpusDigest,
	loadDocuments,
	loadQueries
} from './search-evaluation/corpus.mjs';
import { createEngines, loadModules, resolveRevision } from './search-evaluation/engines.mjs';
import { fillerDocuments } from './search-evaluation/filler.mjs';
import { ceiling, mean, percentile, round, scoreQuery } from './search-evaluation/metrics.mjs';

/** The local index engines carry the ranking rule. The others are references. */
const RANKED = ['feature-hash-v1', 'cooccurrence-v1'];
/** Timer and scheduler noise that the latency rule accepts. */
const LATENCY_TOLERANCE = 1.1;
const LATENCY_FLOOR_MS = 0.2;

const { values } = parseArgs({
	options: {
		json: { type: 'string' },
		against: { type: 'string' },
		sizes: { type: 'string' },
		rounds: { type: 'string', default: '5' }
	}
});
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const print = (line = '') => process.stdout.write(`${line}\n`);

const documents = loadDocuments();
const queries = loadQueries(documents);
const sizes = (values.sizes ?? `${documents.length},500,2000`).split(',').map(Number);
const rounds = Number(values.rounds);
if (!sizes.every((size) => Number.isInteger(size) && size >= documents.length))
	throw new Error(`Each size must be an integer of at least ${documents.length}`);
if (!Number.isInteger(rounds) || rounds < 1) throw new Error('Rounds must be a positive integer');

function sourceIdentity(commit) {
	if (commit) return { commit, dirty: false };
	return {
		commit: git('rev-parse', 'HEAD'),
		dirty: git('status', '--porcelain', '--', 'src/lib') !== ''
	};
}

const answers = (engine, query) => !engine.categories || engine.categories.includes(query.category);
const inputOf = (engine, query) => engine.text?.(query) ?? query.query;

function relevance(engine) {
	const scored = queries
		.filter((query) => answers(engine, query))
		.map((query) => {
			const ranked = engine.run(inputOf(engine, query));
			return { query, ranked, score: scoreQuery(ranked, query.relevant) };
		});
	const group = (keep) => mean(scored.filter(keep).map((entry) => entry.score));
	const split = (name) =>
		Object.fromEntries(
			LANGUAGES.map((language) => [
				language,
				group((entry) => entry.query.language === language && entry.query.split === name)
			])
		);
	return {
		languages: Object.fromEntries(
			LANGUAGES.map((language) => [language, group((entry) => entry.query.language === language)])
		),
		tune: split('tune'),
		holdout: split('holdout'),
		categories: Object.fromEntries(
			LANGUAGES.map((language) => [
				language,
				Object.fromEntries(
					CATEGORIES.filter((category) =>
						scored.some((entry) => entry.query.category === category)
					).map((category) => [
						category,
						group((entry) => entry.query.language === language && entry.query.category === category)
					])
				)
			])
		),
		// Rank of each expected document, or null when the list does not hold it.
		ranks: Object.fromEntries(
			scored.map(({ query, ranked }) => [
				query.id,
				query.relevant.map((path) => ranked.indexOf(path) + 1 || null)
			])
		)
	};
}

/** Times each variant in turn, so a slow period on the machine affects both. */
function latency(variants, name) {
	const samples = variants.map(() => []);
	const cold = variants.map((engines) => {
		const engine = engines[name];
		const query = queries.find((entry) => answers(engine, entry));
		const started = performance.now();
		engine.run(inputOf(engine, query));
		return performance.now() - started;
	});
	for (let index = -2; index < rounds; index++) {
		const order = variants.map((_, position) => position);
		if (index % 2 !== 0) order.reverse();
		for (const position of order) {
			const engine = variants[position][name];
			for (const query of queries) {
				if (!answers(engine, query)) continue;
				const text = inputOf(engine, query);
				const started = performance.now();
				engine.run(text);
				const elapsed = performance.now() - started;
				// The first two rounds warm the compiler and are not counted.
				if (index >= 0) samples[position].push(elapsed);
			}
		}
	}
	return variants.map((engines, position) => ({
		samples: samples[position].length,
		p50: round(percentile(samples[position], 0.5)),
		p95: round(percentile(samples[position], 0.95)),
		firstQuery: round(cold[position]),
		...(engines[name].buildMs === undefined ? {} : { indexBuild: round(engines[name].buildMs, 1) })
	}));
}

const against = resolveRevision(values.against);
const commits = against ? [against, null] : [null];
const reports = commits.map((commit) => ({ source: sourceIdentity(commit), sizes: {} }));
const modules = [];
for (const commit of commits) modules.push(await loadModules(commit));

for (const size of sizes) {
	const all = [...documents, ...fillerDocuments(size - documents.length)];
	const variants = [];
	for (const module of modules) variants.push(await createEngines(module, all));
	reports.forEach((report) => (report.sizes[size] = {}));
	for (const name of Object.keys(variants[0])) {
		const timing = latency(variants, name);
		variants.forEach((engines, position) => {
			reports[position].sizes[size][name] = {
				...relevance(engines[name]),
				latencyMs: timing[position]
			};
		});
	}
}

/** Lists each figure that breaks the change rule. */
function violations(before, after) {
	const failures = [];
	const gains = Object.fromEntries(LANGUAGES.map((language) => [language, false]));
	for (const size of sizes)
		for (const name of Object.keys(after.sizes[size])) {
			const old = before.sizes[size][name];
			const next = after.sizes[size][name];
			for (const scope of ['languages', 'tune', 'holdout'])
				for (const language of LANGUAGES)
					for (const key of ['p1', 'p3', 'recall10', 'mrr10']) {
						const change = next[scope][language][key] - old[scope][language][key];
						if (change < 0)
							failures.push(`${size} ${name} ${scope} ${language} ${key}: ${round(change)}`);
						if (change > 0 && scope === 'languages' && RANKED.includes(name))
							gains[language] = true;
					}
			const limit = Math.max(
				old.latencyMs.p95 * LATENCY_TOLERANCE,
				old.latencyMs.p95 + LATENCY_FLOOR_MS
			);
			if (next.latencyMs.p95 > limit)
				failures.push(
					`${size} ${name} p95 latency: ${old.latencyMs.p95} ms to ${next.latencyMs.p95} ms`
				);
		}
	for (const language of LANGUAGES)
		if (!gains[language]) failures.push(`no relevance gain in ${language}`);
	return failures;
}

const output = {
	version: 1,
	command: `node scripts/search-evaluation.mjs ${process.argv.slice(2).join(' ')}`.trim(),
	corpus: {
		digest: corpusDigest(documents, queries),
		documents: documents.length,
		queries: queries.length
	},
	environment: {
		node: process.version,
		v8: process.versions.v8,
		platform: `${platform()} ${arch()}`,
		cpu: cpus()[0]?.model ?? 'unknown',
		cores: cpus().length
	},
	rounds,
	ceiling: Object.fromEntries(
		LANGUAGES.map((language) => [
			language,
			ceiling(queries.filter((query) => query.language === language))
		])
	),
	...(against ? { before: reports[0], after: reports[1] } : { result: reports[0] })
};

const cell = (read) =>
	reports.length === 1 ? read(reports[0]) : `${read(reports[0])} > ${read(reports[1])}`;
const row = (values) => print(`| ${values.join(' | ')} |`);

print(
	`Corpus ${output.corpus.digest.slice(0, 12)}: ${documents.length} documents, ${queries.length} queries. Node ${process.version}, ${output.environment.cpu}.`
);
for (const report of reports)
	print(`Source: ${report.source.commit}${report.source.dirty ? ' with local changes' : ''}`);
for (const size of sizes) {
	print(`\n### ${size} documents\n`);
	row(['Engine', 'Language', 'P@1', 'P@3', 'Recall@10', 'MRR@10', 'p50 ms', 'p95 ms']);
	row(['---', '---', '---', '---', '---', '---', '---', '---']);
	for (const name of Object.keys(reports[0].sizes[size]))
		for (const language of LANGUAGES)
			row([
				name,
				language,
				...['p1', 'p3', 'recall10', 'mrr10'].map((key) =>
					cell((report) => report.sizes[size][name].languages[language][key])
				),
				...['p50', 'p95'].map((key) => cell((report) => report.sizes[size][name].latencyMs[key]))
			]);
}
const largest = sizes.at(-1);
print(`\n### Recall@10 / MRR@10 by category, ${largest} documents\n`);
const engines = Object.keys(reports[0].sizes[largest]);
row(['Category', 'Language', ...engines]);
row(['---', '---', ...engines.map(() => '---')]);
for (const category of CATEGORIES)
	for (const language of LANGUAGES)
		row([
			category,
			language,
			...engines.map((name) =>
				cell((report) => {
					const value = report.sizes[largest][name].categories[language][category];
					return value ? `${value.recall10} / ${value.mrr10}` : 'n/a';
				})
			)
		]);

if (against) {
	output.violations = violations(reports[0], reports[1]);
	print(output.violations.length ? '\nThe change rule fails:' : '\nThe change rule passes.');
	for (const failure of output.violations) print(`- ${failure}`);
	if (output.violations.length) process.exitCode = 1;
}
if (values.json) {
	const path = resolve(values.json);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `${JSON.stringify(output, null, '\t')}\n`);
	print(`\nReport: ${values.json}`);
}
