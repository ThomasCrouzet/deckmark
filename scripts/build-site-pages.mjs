#!/usr/bin/env node
// Write the public pages into the Web build: the roadmap (site/roadmap.json) and
// the example gallery (site/gallery). The script reads repository files only. It
// makes no network request, and the pages contain no script.
// Usage: node scripts/build-site-pages.mjs [output-directory]
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const site = join(root, 'site');
const out = resolve(process.argv[2] ?? join(root, 'build'));
const ORIGIN = 'https://www.deckmark.dev';
const REPOSITORY = 'https://github.com/ThomasCrouzet/deckmark';
// A host can serve `gallery.html` at `/gallery`. The files need another name.
const FILES = 'gallery-files';
const COLUMNS = [
	{ key: 'now', priority: 'P1' },
	{ key: 'next', priority: 'P2' },
	{ key: 'later', priority: null }
];

const readJson = (path) => JSON.parse(readFileSync(join(site, path), 'utf8'));
const messages = { en: readJson('messages/en.json'), fr: readJson('messages/fr.json') };
const css = readFileSync(join(site, 'site.css'), 'utf8');
const styleHash = createHash('sha256').update(css).digest('base64');

function escapeHtml(value) {
	return String(value).replace(
		/[&<>"]/g,
		(character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]
	);
}

function requireText(value, name) {
	if (typeof value !== 'string' || value.trim() === '') throw new Error(`Missing text: ${name}`);
	return value;
}

/** Links use the file name, so they work below a base path and on both hosts. */
const fileFor = (page, lang) => `${page}${lang === 'fr' ? '-fr' : ''}.html`;
const canonical = (page, lang) => `${ORIGIN}/${fileFor(page, lang).replace(/\.html$/, '')}`;

function renderPage(page, lang, body) {
	const m = messages[lang];
	const title = escapeHtml(m[`${page}Title`]);
	const description = escapeHtml(m[`${page}Description`]);
	const navLink = (target) =>
		`<a href="${fileFor(target, lang)}"${target === page ? ' aria-current="page"' : ''}>${escapeHtml(m[target])}</a>`;
	return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${styleHash}'; img-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<meta name="referrer" content="no-referrer">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${canonical(page, lang)}">
<link rel="alternate" hreflang="en" href="${canonical(page, 'en')}">
<link rel="alternate" hreflang="fr" href="${canonical(page, 'fr')}">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${canonical(page, lang)}">
<meta property="og:image" content="${ORIGIN}/og-image.png">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<style>${css}</style>
</head>
<body>
<header>
<a class="skip" href="#main">${escapeHtml(m.skip)}</a>
<nav aria-label="${escapeHtml(m.navLabel)}">
<a class="brand" href="./">DeckMark</a>
${navLink('roadmap')}
${navLink('gallery')}
<a href="${REPOSITORY}">${escapeHtml(m.source)}</a>
<a href="${fileFor(page, m.otherLang)}" lang="${m.otherLang}" hreflang="${m.otherLang}">${escapeHtml(m.otherName)}</a>
</nav>
</header>
<main id="main">
<h1>${title}</h1>
${body}
</main>
<footer>
<a href="./">${escapeHtml(m.openApp)}</a>
<span>${escapeHtml(m.privacy)}</span>
</footer>
</body>
</html>
`;
}

function loadRoadmap() {
	const data = readJson('roadmap.json');
	if (!/^\d{4}-\d{2}-\d{2}$/.test(data.checkedOn)) throw new Error('Invalid roadmap check date.');
	const seen = new Set();
	for (const item of data.items) {
		if (!Number.isInteger(item.issue) || seen.has(item.issue))
			throw new Error(`Invalid or duplicate roadmap issue: ${item.issue}`);
		seen.add(item.issue);
		if (!COLUMNS.some((column) => column.priority === item.priority))
			throw new Error(`Unknown priority for #${item.issue}: ${item.priority}`);
		requireText(item.en, `#${item.issue} en`);
		requireText(item.fr, `#${item.issue} fr`);
	}
	for (const column of COLUMNS)
		if (!data.items.some((item) => item.priority === column.priority))
			throw new Error(`The roadmap column is empty: ${column.key}`);
	return data;
}

function roadmapBody(data, lang) {
	const m = messages[lang];
	const date = new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: 'UTC' }).format(
		new Date(`${data.checkedOn}T00:00:00Z`)
	);
	const columns = COLUMNS.map(({ key, priority }) => {
		const items = data.items
			.filter((item) => item.priority === priority)
			.map(
				(item) =>
					`<li>${escapeHtml(item[lang])} <a href="${REPOSITORY}/issues/${item.issue}">#${item.issue}</a></li>`
			);
		return `<section data-column="${key}" aria-labelledby="${key}">
<h2 id="${key}">${escapeHtml(m[key])}</h2>
<ul>
${items.join('\n')}
</ul>
</section>`;
	});
	return `<p class="lead">${escapeHtml(m.roadmapLead)}</p>
<p class="muted">${escapeHtml(m.roadmapRule)}</p>
<div class="columns">
${columns.join('\n')}
</div>
<p class="muted">${escapeHtml(m.roadmapChecked)} <time datetime="${data.checkedOn}">${date}</time>.</p>
<p><a href="${REPOSITORY}/issues">${escapeHtml(m.allIssues)}</a></p>`;
}

function runCli(args, accepted = [0]) {
	const result = spawnSync(process.execPath, [join(root, 'bin/deckmark.mjs'), ...args, '--json'], {
		cwd: root,
		encoding: 'utf8'
	});
	if (!accepted.includes(result.status))
		throw new Error(`deckmark ${args[0]} failed:\n${result.stdout}${result.stderr}`);
	return JSON.parse(result.stdout);
}

/**
 * The documentation check does not know presentations as link targets and
 * reports each link to one as `link-missing`. The link report inside the archive
 * covers the links of every document, so it decides about missing targets.
 */
function checkProject(source, slug) {
	const CHECK_FAILED = 5; // cli/exit.ts
	const report = runCli(['check', source, '--strict'], [0, CHECK_FAILED]);
	const issues = report.issues.filter((issue) => issue.code !== 'link-missing');
	if (issues.length) throw new Error(`${slug}: ${JSON.stringify(issues, null, 2)}`);
}

async function checkArchive(path, slug) {
	const { default: JSZip } = await import('jszip');
	const zip = await JSZip.loadAsync(readFileSync(path));
	const report = JSON.parse(await zip.file('.mdsh/link-report.json').async('string'));
	if (report.issues.length) throw new Error(`${slug}: ${JSON.stringify(report.issues, null, 2)}`);
}

/** Read the size of a lossy or extended WebP, so the page reserves its space. */
function webpSize(bytes, name) {
	const type = bytes.toString('latin1', 12, 16);
	if (type === 'VP8 ') return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
	if (type === 'VP8X') return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
	throw new Error(`Unsupported screenshot format: ${name}`);
}

/**
 * The application CLI checks each project and writes its archive. A broken link,
 * a warning or an invalid presentation stops the build.
 */
async function buildExamples() {
	const { examples } = readJson('gallery/gallery.json');
	const directories = readdirSync(join(site, 'gallery/projects')).sort();
	const slugs = examples.map((example) => example.slug);
	if (JSON.stringify([...slugs].sort()) !== JSON.stringify(directories))
		throw new Error('gallery.json and site/gallery/projects do not list the same examples.');
	mkdirSync(join(out, FILES), { recursive: true });
	const built = [];
	for (const example of examples) {
		const source = join(site, 'gallery/projects', example.slug);
		for (const lang of ['en', 'fr'])
			for (const field of ['title', 'description', 'alt'])
				requireText(example[lang]?.[field], `${example.slug} ${lang}.${field}`);
		checkProject(source, example.slug);
		const archivePath = join(out, FILES, `${example.slug}.zip`);
		const archive = runCli([
			'export',
			source,
			'--format',
			'zip',
			'--name',
			example.en.title,
			'--out',
			archivePath
		]);
		await checkArchive(archivePath, example.slug);
		if (example.markdown)
			copyFileSync(join(source, example.markdown), join(out, FILES, `${example.slug}.md`));
		const screenshot = `${example.slug}.webp`;
		const bytes = readFileSync(join(site, 'gallery/screenshots', screenshot));
		writeFileSync(join(out, FILES, screenshot), bytes);
		built.push({ ...example, archive, size: webpSize(bytes, screenshot) });
	}
	return built;
}

function count(value, noun) {
	return `${value} ${noun}${value > 1 && !noun.endsWith('s') ? 's' : ''}`;
}

function galleryBody(examples, lang) {
	const m = messages[lang];
	const cards = examples.map((example, index) => {
		const text = example[lang];
		const kibibytes = Math.max(1, Math.round(example.archive.bytes / 1024));
		const unit = lang === 'fr' ? 'Kio' : 'KiB';
		const slides = Object.keys(example.presentations).length;
		const contents = [
			count(example.archive.documents - slides, m.notes),
			...(slides ? [count(slides, m.presentation)] : []),
			...(example.archive.assets ? [count(example.archive.assets, m.images)] : [])
		].join(', ');
		const markdown = example.markdown
			? `\n<a class="action" href="${FILES}/${example.slug}.md" download>${escapeHtml(m.downloadMarkdown)}</a>`
			: '';
		return `<article class="example" id="${example.slug}" aria-labelledby="${example.slug}-title">
<img src="${FILES}/${example.slug}.webp" width="${example.size[0]}" height="${example.size[1]}" alt="${escapeHtml(text.alt)}"${index ? ' loading="lazy"' : ''}>
<div>
<h2 id="${example.slug}-title">${escapeHtml(text.title)}</h2>
<p>${escapeHtml(text.description)}</p>
<dl>
<dt>${escapeHtml(m.contents)}</dt><dd>${escapeHtml(contents)}</dd>
<dt>${escapeHtml(m.requires)}</dt><dd>${escapeHtml(example.requiredVersion)} ${escapeHtml(m.orLater)}</dd>
<dt>${escapeHtml(m.license)}</dt><dd>${escapeHtml(example.license)}. ${escapeHtml(m.provenance)}</dd>
</dl>
<div class="actions">
<a class="action primary" href="${FILES}/${example.slug}.zip" download>${escapeHtml(m.downloadZip)} (${kibibytes} ${unit})</a>${markdown}
</div>
</div>
</article>`;
	});
	return `<p class="lead">${escapeHtml(m.galleryLead)}</p>
<p class="muted">${escapeHtml(m.galleryLanguage)}</p>
<h2>${escapeHtml(m.howTitle)}</h2>
<ol>
${m.howSteps.map((step) => `<li>${escapeHtml(step)}</li>`).join('\n')}
</ol>
${cards.join('\n')}`;
}

if (Object.keys(messages.en).join() !== Object.keys(messages.fr).join())
	throw new Error('The English and French site messages do not have the same keys.');
const roadmap = loadRoadmap();
const examples = await buildExamples();
for (const lang of ['en', 'fr']) {
	writeFileSync(
		join(out, fileFor('roadmap', lang)),
		renderPage('roadmap', lang, roadmapBody(roadmap, lang))
	);
	writeFileSync(
		join(out, fileFor('gallery', lang)),
		renderPage('gallery', lang, galleryBody(examples, lang))
	);
}
console.log(
	`site pages: ${roadmap.items.length} roadmap items, ${examples.length} gallery examples`
);
