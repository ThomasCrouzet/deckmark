// Release orchestration for the desktop installers of one stable release.
//
// One release per version carries the source and the installers. The publish
// job must prove three things before it uploads a byte: the source release
// identifies the validated commit, the release is not a draft and not a
// prerelease, and an existing asset is never replaced with different bytes.
// The notes carry the download table, the verification commands and the exact
// source link. The functions are pure so the local tests can cover each
// refusal.

import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { basename, resolve } from 'node:path';
import {
	DESKTOP_RELEASE_FORMATS,
	RELEASE_FORMATS,
	formatForFile
} from './desktop-release-policy.mjs';

/** The published checksum file. It never lists its own digest. */
export const CHECKSUM_ASSET = 'SHA256SUMS';

/** The Sigstore bundle of the keyless signature of the checksum file. */
export const SIGNATURE_ASSET = `${CHECKSUM_ASSET}.sigstore.json`;

/** A stable release tag. A `desktop-v` tag is not one. */
const RELEASE_TAG_PATTERN = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;

/** The workflow identity that keyless signing records in the certificate. */
const IDENTITY_PATTERN =
	/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/\.github\/workflows\/[\w.-]+\.ya?ml@refs\/\S+$/;

/**
 * @typedef {{ name: string, digest?: string }} ReleaseAsset
 * @typedef {{ name: string, sha256: string }} Checksum
 */

/**
 * Refuse a tag that is not a stable release tag. The installers belong to the
 * release-please release, never to a separate `desktop-v` tag.
 * @param {string} tag
 */
export function assertReleaseTag(tag) {
	if (!RELEASE_TAG_PATTERN.test(tag)) {
		throw new Error(`The installers belong to a stable release tag: ${tag}`);
	}
	return tag;
}

/**
 * Verify that the source release identifies the validated commit and that it
 * stays a stable release.
 * @param {{ release: any, tag: string, sha: string, tagSha: string }} input
 */
export function verifyReleaseSource({ release, tag, sha, tagSha }) {
	assertReleaseTag(tag);
	if (!release) throw new Error('The source release does not exist');
	if (!Number.isInteger(release.id)) throw new Error('The source release id is missing');
	// The workflow writes the GitHub field and its camel-case copy; accept both.
	const releaseTag = release.tag_name ?? release.tagName;
	if (releaseTag !== tag) {
		throw new Error(`The source release tag does not match the packaging tag: ${releaseTag}`);
	}
	if (release.draft === true) throw new Error('The source release is a draft release');
	if (release.prerelease === true) {
		throw new Error('The source release is a prerelease');
	}
	if (tagSha !== sha) {
		throw new Error('The source release tag and the validated commit differ');
	}
	return true;
}

/** @param {string} path @returns {Checksum[]} */
export function readChecksums(path) {
	const lines = readFileSync(path, 'utf8')
		.split('\n')
		.map((line) => line.trim())
		.filter(Boolean);
	if (lines.length === 0) throw new Error('The checksum file is empty');
	return lines.map((line) => {
		const match = /^([a-f0-9]{64}) {2}(\S+)$/.exec(line);
		if (!match) throw new Error(`Invalid checksum line: ${line}`);
		if (match[2] === CHECKSUM_ASSET) {
			throw new Error(`The checksum file must not list itself: ${CHECKSUM_ASSET}`);
		}
		return { sha256: match[1], name: match[2] };
	});
}

/**
 * Hash one published file. The digest is attached to the asset plan; it is
 * never written back into SHA256SUMS.
 * @param {string} path @param {string} expectedName
 * @returns {{ name: string, sha256: string }}
 */
function digestFile(path, expectedName) {
	const name = basename(path);
	if (name !== expectedName) {
		throw new Error(`The published file must be named ${expectedName}: ${name}`);
	}
	return {
		name,
		sha256: createHash('sha256').update(readFileSync(path)).digest('hex')
	};
}

/**
 * Hash the checksum file as published.
 * @param {string} path
 * @returns {{ name: string, sha256: string }}
 */
export function checksumFileAsset(path) {
	return digestFile(path, CHECKSUM_ASSET);
}

/**
 * Hash the Sigstore bundle as published.
 * @param {string} path
 * @returns {{ name: string, sha256: string }}
 */
export function signatureFileAsset(path) {
	return digestFile(path, SIGNATURE_ASSET);
}

/**
 * Attach the policy platform and format to each released file.
 * @param {Checksum[]} checksums
 */
export function describeReleaseAssets(checksums) {
	return checksums.map(({ name }) => {
		const format = formatForFile(name);
		if (!format) throw new Error(`Unsupported release format: ${name}`);
		return { name, platform: format.platform, format: format.bundle, label: format.label };
	});
}

/**
 * @param {{ format: string, platform: string }[]} assets
 * @param {readonly { id: string, platform: string, bundle: string }[]} [formats]
 */
export function assertCompleteReleaseAssets(assets, formats = RELEASE_FORMATS) {
	for (const format of formats) {
		if (
			!assets.some((asset) => asset.format === format.bundle && asset.platform === format.platform)
		) {
			const kind = DESKTOP_RELEASE_FORMATS.includes(format)
				? 'Missing installer format'
				: 'Missing CLI archive format';
			throw new Error(`${kind}: ${format.id}`);
		}
	}
}

/**
 * Decide which files to upload. An asset with the same name and the same
 * digest is skipped, a different digest is refused, and an asset outside the
 * policy is refused. This keeps the release of one version from changing
 * silently. The published checksum file and its signature bundle are two more
 * expected assets. A release that already carries one of them is verified by
 * the actual GitHub digest.
 * @param {{
 *   existingAssets?: ReleaseAsset[],
 *   checksums: Checksum[],
 *   checksumFile?: { name: string, sha256: string },
 *   signatureFile?: { name: string, sha256: string }
 * }} input
 */
export function planAssetUpload({ existingAssets = [], checksums, checksumFile, signatureFile }) {
	const expected = new Map(checksums.map(({ name, sha256 }) => [name, sha256]));
	for (const [file, expectedName] of [
		[checksumFile, CHECKSUM_ASSET],
		[signatureFile, SIGNATURE_ASSET]
	]) {
		if (!file) continue;
		if (file.name !== expectedName) {
			throw new Error(`The published file must be named ${expectedName}`);
		}
		if (!/^[a-f0-9]{64}$/.test(file.sha256)) {
			throw new Error(`Invalid digest for the published file: ${file.sha256}`);
		}
		expected.set(file.name, file.sha256);
	}
	const present = new Set();
	const skip = [];
	for (const asset of existingAssets) {
		if (!expected.has(asset.name)) {
			throw new Error(`Unexpected asset in the existing release: ${asset.name}`);
		}
		if (typeof asset.digest !== 'string' || !asset.digest.startsWith('sha256:')) {
			throw new Error(`Cannot verify the existing digest of ${asset.name}`);
		}
		if (asset.digest.slice('sha256:'.length) !== expected.get(asset.name)) {
			throw new Error(`Refusing to replace ${asset.name}: the release holds different bytes`);
		}
		present.add(asset.name);
		skip.push(asset.name);
	}
	const names = checksums.map(({ name }) => name);
	if (checksumFile) names.push(checksumFile.name);
	if (signatureFile) names.push(signatureFile.name);
	const upload = names.filter((name) => !present.has(name));
	return { upload, skip };
}

/**
 * Render the download table of one stable release.
 * @param {{
 *   tag: string,
 *   version: string,
 *   sha: string,
 *   repository: string,
 *   identity: string,
 *   assets: { name: string, platform: string, format: string, label?: string }[],
 *   withoutCliArchives?: boolean
 * }} input
 */
export function renderReleaseNotes({
	tag,
	version,
	sha,
	repository,
	identity,
	assets,
	withoutCliArchives = false
}) {
	assertReleaseTag(tag);
	if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Invalid source commit');
	if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('Invalid repository');
	if (!IDENTITY_PATTERN.test(identity)) throw new Error(`Invalid signing identity: ${identity}`);
	// A packaging-only run never builds the CLI and MCP archives, so its
	// table covers the four installers only. The publication notes keep the
	// strict check over every release format.
	assertCompleteReleaseAssets(
		assets,
		withoutCliArchives ? DESKTOP_RELEASE_FORMATS : RELEASE_FORMATS
	);
	const order = RELEASE_FORMATS.map((format) => format.id);
	const formatOf = (asset) =>
		RELEASE_FORMATS.find((f) => f.bundle === asset.format && f.platform === asset.platform);
	const sorted = [...assets].sort((a, b) => {
		const left = order.indexOf(formatOf(a)?.id ?? '');
		const right = order.indexOf(formatOf(b)?.id ?? '');
		return left - right;
	});
	const desktopFormats = new Set(DESKTOP_RELEASE_FORMATS.map((format) => format.id));
	const desktopRows = sorted
		.filter((asset) => desktopFormats.has(formatOf(asset)?.id ?? ''))
		.map((asset) => {
			const format = formatOf(asset);
			return `| \`${asset.name}\` | ${format?.label ?? asset.label ?? asset.format} |`;
		});
	const cliRows = sorted
		.filter((asset) => !desktopFormats.has(formatOf(asset)?.id ?? ''))
		.map((asset) => {
			const format = formatOf(asset);
			return `| \`${asset.name}\` | ${format?.label ?? asset.label ?? asset.format} |`;
		});
	const lines = [
		'<!-- deckmark-desktop-installers -->',
		`## DeckMark ${version} desktop installers`,
		'',
		`DeckMark ${version} for macOS, Windows and Linux, built from source ${sha.slice(0, 7)}.`,
		'',
		'| File | Build |',
		'| --- | --- |',
		...desktopRows
	];
	if (!withoutCliArchives) {
		lines.push(
			'',
			`## DeckMark ${version} CLI and MCP archives`,
			'',
			'Standalone archives with a bundled Node runtime. They need no Node install and no source checkout.',
			'',
			'| File | Platform |',
			'| --- | --- |',
			...cliRows,
			'',
			'Install steps for the CLI and MCP archives are in',
			`[CLI and MCP installation](https://github.com/${repository}/blob/${sha}/docs/CLI-MCP-INSTALLATION.md).`
		);
	}
	lines.push(
		'',
		'Verify each file against `SHA256SUMS` before you install:',
		'',
		'```sh',
		'sha256sum --check SHA256SUMS',
		'```',
		'Check the Sigstore signature of `SHA256SUMS` with the workflow identity that signed it:',
		'',
		'```sh',
		'cosign verify-blob --bundle SHA256SUMS.sigstore.json \\',
		`  --certificate-identity ${identity} \\`,
		'  --certificate-oidc-issuer https://token.actions.githubusercontent.com \\',
		'  SHA256SUMS',
		'```',
		'Check the GitHub build provenance attestation of one downloaded file:',
		'',
		'```sh',
		`gh attestation verify DeckMark_${version}_macOS_Apple-Silicon.dmg --repo ${repository}`,
		'```',
		'The macOS disk image is signed with a Developer ID certificate and notarized by Apple. Windows SmartScreen can show a warning for the unsigned Windows installer.',
		'',
		`[Source at ${sha.slice(0, 7)}](https://github.com/${repository}/tree/${sha})`,
		`[Release page](https://github.com/${repository}/releases/tag/${tag})`,
		''
	);
	return lines.join('\n');
}

/** @param {string[]} argv @param {string} name */
function argument(argv, name) {
	const index = argv.indexOf(`--${name}`);
	if (index === -1 || index === argv.length - 1) throw new Error(`--${name} is required`);
	return argv[index + 1];
}

function runNotes(argv) {
	const tag = argument(argv, 'tag');
	const sha = argument(argv, 'sha');
	const repository = argument(argv, 'repository');
	const identity = argument(argv, 'identity');
	const checksums = readChecksums(argument(argv, 'sums'));
	const output = argument(argv, 'output');
	// The packaging check renders the four installers without the CLI and MCP
	// archives, which a packaging-only run never builds. The publication notes
	// do not pass the option, so a missing archive still fails there.
	const withoutCliArchives = argv.includes('--without-cli-archives');
	const version = assertReleaseTag(tag).replace(/^v/, '');
	const assets = describeReleaseAssets(checksums);
	writeFileSync(
		output,
		renderReleaseNotes({ tag, version, sha, repository, identity, assets, withoutCliArchives })
	);
	process.stdout.write(`Release notes for ${tag} list ${assets.length} installers.\n`);
}

function runPlanUpload(argv) {
	const tag = assertReleaseTag(argument(argv, 'tag'));
	const sums = argument(argv, 'sums');
	const checksums = readChecksums(sums);
	const checksumFile = checksumFileAsset(sums);
	const signatureFile = signatureFileAsset(argument(argv, 'signature'));
	const output = argument(argv, 'output');
	/** @type {ReleaseAsset[]} */
	let existingAssets = [];
	const releaseIndex = argv.indexOf('--release');
	if (releaseIndex !== -1) {
		const release = JSON.parse(readFileSync(argument(argv, 'release'), 'utf8'));
		if (release.tagName !== tag) {
			throw new Error(`The existing release does not match the expected tag: ${release.tagName}`);
		}
		if (release.draft === true) throw new Error('The existing release is a draft');
		if (release.prerelease === true) throw new Error('The existing release is a prerelease');
		existingAssets = release.assets ?? [];
	}
	const plan = planAssetUpload({ existingAssets, checksums, checksumFile, signatureFile });
	writeFileSync(output, plan.upload.map((name) => `${name}\n`).join(''));
	process.stdout.write(
		`Upload plan for ${tag}: ${plan.upload.length} upload, ${plan.skip.length} unchanged.\n`
	);
}

function runVerifySource(argv) {
	const release = JSON.parse(readFileSync(argument(argv, 'release'), 'utf8'));
	verifyReleaseSource({
		release,
		tag: argument(argv, 'tag'),
		sha: argument(argv, 'sha'),
		tagSha: argument(argv, 'tag-sha')
	});
	process.stdout.write(
		`The source release ${release.tag_name ?? release.tagName} identifies the validated commits.\n`
	);
}

function main(argv) {
	const [command] = argv;
	if (command === 'notes') return runNotes(argv);
	if (command === 'plan-upload') return runPlanUpload(argv);
	if (command === 'verify-source') return runVerifySource(argv);
	throw new Error(`Unknown command: ${command ?? '(none)'}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	try {
		main(process.argv.slice(2));
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	}
}
