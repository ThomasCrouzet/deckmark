import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const moduleUrl = new URL('./desktop-release-orchestration.mjs', import.meta.url);
const {
	verifyReleaseSource,
	planAssetUpload,
	renderReleaseNotes,
	readChecksums,
	checksumFileAsset,
	signatureFileAsset,
	CHECKSUM_ASSET,
	SIGNATURE_ASSET
} = await import(moduleUrl.href);

const INSTALLERS = [
	'deckmark_2.5.3_aarch64.dmg',
	'deckmark_2.5.3_amd64.deb',
	'deckmark_2.5.3_amd64.AppImage',
	'deckmark_2.5.3_x64-setup.exe'
];

const CLI_ARCHIVES = [
	'deckmark-cli-2.5.3-linux-x64.tar.gz',
	'deckmark-cli-2.5.3-windows-x64.zip',
	'deckmark-cli-2.5.3-darwin-arm64.tar.gz'
];

const CLI_ASSETS = [
	{ name: 'deckmark-cli-2.5.3-linux-x64.tar.gz', platform: 'linux-x64', format: 'cli' },
	{ name: 'deckmark-cli-2.5.3-windows-x64.zip', platform: 'windows-x64', format: 'cli' },
	{ name: 'deckmark-cli-2.5.3-darwin-arm64.tar.gz', platform: 'darwin-arm64', format: 'cli' }
];

const IDENTITY =
	'https://github.com/ThomasCrouzet/deckmark/.github/workflows/desktop.yml@refs/heads/main';

/** @param {string} line @param {string} name */
const sumLine = (line, name) => `${line.repeat(64)}  ${name}`;

/** @param {string} path */
function digestOf(path) {
	return createHash('sha256').update(readFileSync(path)).digest('hex');
}

const sha = 'c'.repeat(40);

test('the source release must identify the validated commit', () => {
	const release = {
		id: 42,
		tag_name: 'v2.5.3',
		draft: false,
		prerelease: false,
		target_commitish: 'main',
		assets: []
	};
	assert.doesNotThrow(() => verifyReleaseSource({ release, tag: 'v2.5.3', sha, tagSha: sha }));
	for (const [overrides, pattern] of [
		[{ tag_name: 'v2.5.4' }, /release tag does not match/],
		[{ draft: true }, /draft release/],
		[{ prerelease: true }, /prerelease/],
		[{ id: undefined }, /release id is missing/]
	]) {
		assert.throws(
			() =>
				verifyReleaseSource({
					release: { ...release, ...overrides },
					tag: 'v2.5.3',
					sha,
					tagSha: sha
				}),
			/** @type {RegExp} */ (pattern)
		);
	}
	assert.throws(
		() => verifyReleaseSource({ release, tag: 'v2.5.3', sha, tagSha: 'd'.repeat(40) }),
		/release tag and the validated commit differ/
	);
	assert.throws(
		() => verifyReleaseSource({ release: null, tag: 'v2.5.3', sha, tagSha: sha }),
		/The source release does not exist/
	);
});

test('a separate desktop tag is not a release target', () => {
	const release = {
		id: 42,
		tag_name: 'desktop-v2.5.3',
		draft: false,
		prerelease: false,
		assets: []
	};
	assert.throws(
		() => verifyReleaseSource({ release, tag: 'desktop-v2.5.3', sha, tagSha: sha }),
		/installers belong to a stable release tag: desktop-v2\.5\.3/
	);
	// The version suffix of a release candidate keeps its tag valid.
	assert.doesNotThrow(() =>
		verifyReleaseSource({
			release: { ...release, tag_name: 'v2.5.3-rc.1' },
			tag: 'v2.5.3-rc.1',
			sha,
			tagSha: sha
		})
	);
});

test('an unchanged asset is skipped and a changed asset is refused', () => {
	const checksums = [
		{ name: 'deckmark_2.5.3_amd64.deb', sha256: '1'.repeat(64) },
		{ name: 'deckmark_2.5.3_x64-setup.exe', sha256: '2'.repeat(64) }
	];
	const plan = planAssetUpload({
		existingAssets: [{ name: 'deckmark_2.5.3_amd64.deb', digest: `sha256:${'1'.repeat(64)}` }],
		checksums
	});
	assert.deepEqual(plan.upload, ['deckmark_2.5.3_x64-setup.exe']);
	assert.deepEqual(plan.skip, ['deckmark_2.5.3_amd64.deb']);

	assert.throws(
		() =>
			planAssetUpload({
				existingAssets: [{ name: 'deckmark_2.5.3_amd64.deb', digest: `sha256:${'9'.repeat(64)}` }],
				checksums
			}),
		/Refusing to replace deckmark_2\.5\.3_amd64\.deb/
	);
	assert.throws(
		() => planAssetUpload({ existingAssets: [{ name: 'deckmark_2.5.3_amd64.deb' }], checksums }),
		/Cannot verify the existing digest of deckmark_2\.5\.3_amd64\.deb/
	);
	assert.throws(
		() =>
			planAssetUpload({
				existingAssets: [{ name: 'deckmark_2.5.2_amd64.deb', digest: `sha256:${'1'.repeat(64)}` }],
				checksums
			}),
		/Unexpected asset in the existing release: deckmark_2\.5\.2_amd64\.deb/
	);
});

test('the checksum file is parsed strictly', () => {
	const directory = mkdtempSync(join(tmpdir(), 'desktop-checksums-'));
	const path = join(directory, 'SHA256SUMS');
	writeFileSync(path, `${'a'.repeat(64)}  deckmark_2.5.3_amd64.deb\n${'b'.repeat(64)}  b.exe\n`);
	assert.deepEqual(readChecksums(path), [
		{ name: 'deckmark_2.5.3_amd64.deb', sha256: 'a'.repeat(64) },
		{ name: 'b.exe', sha256: 'b'.repeat(64) }
	]);
	writeFileSync(path, 'not a checksum\n');
	assert.throws(() => readChecksums(path), /Invalid checksum line: not a checksum/);
	writeFileSync(path, '\n');
	assert.throws(() => readChecksums(path), /The checksum file is empty/);
});

test('the notes list every accepted download and the exact source', () => {
	const notes = renderReleaseNotes({
		tag: 'v2.5.3',
		version: '2.5.3',
		sha,
		repository: 'ThomasCrouzet/deckmark',
		identity: IDENTITY,
		assets: [
			{ name: 'deckmark_2.5.3_aarch64.dmg', platform: 'macos-15', format: 'dmg' },
			{ name: 'deckmark_2.5.3_amd64.AppImage', platform: 'ubuntu-24.04', format: 'appimage' },
			{ name: 'deckmark_2.5.3_amd64.deb', platform: 'ubuntu-24.04', format: 'deb' },
			{ name: 'deckmark_2.5.3_x64-setup.exe', platform: 'windows-2022', format: 'nsis' },
			...CLI_ASSETS
		]
	});
	assert.match(
		notes,
		/\[Source at c{7}\]\(https:\/\/github\.com\/ThomasCrouzet\/deckmark\/tree\/c{40}\)/
	);
	for (const name of [
		'deckmark_2.5.3_aarch64.dmg',
		'deckmark_2.5.3_amd64.AppImage',
		'deckmark_2.5.3_amd64.deb',
		'deckmark_2.5.3_x64-setup.exe',
		...CLI_ARCHIVES
	]) {
		assert.ok(notes.includes(name), name);
	}
	assert.match(notes, /^## DeckMark 2\.5\.3 CLI and MCP archives$/m);
	assert.match(
		notes,
		/\| `deckmark-cli-2\.5\.3-linux-x64\.tar\.gz` \| Linux x64 CLI and MCP archive \|/
	);
	assert.match(notes, /Standalone archives with a bundled Node runtime/);
	assert.match(notes, /docs\/CLI-MCP-INSTALLATION\.md/);
	assert.match(notes, /signed with a Developer ID certificate and notarized/);
	assert.match(notes, /unsigned Windows installer/);
	assert.match(notes, /^## DeckMark 2\.5\.3 desktop installers$/m);
	assert.match(notes, /^<!-- deckmark-desktop-installers -->$/m);
	assert.match(notes, /sha256sum --check SHA256SUMS/);
	assert.match(notes, /cosign verify-blob --bundle SHA256SUMS\.sigstore\.json/);
	assert.ok(notes.includes(`--certificate-identity ${IDENTITY}`));
	assert.match(notes, /--certificate-oidc-issuer https:\/\/token\.actions\.githubusercontent\.com/);
	assert.match(
		notes,
		/gh attestation verify DeckMark_2\.5\.3_macOS_Apple-Silicon\.dmg --repo ThomasCrouzet\/deckmark/
	);
	// The installers are the stable release, not a prerelease channel.
	assert.doesNotMatch(notes, /prerelease|Beta|desktop-v/);
	assert.doesNotMatch(notes, /[\u2013\u2014]/);
	assert.doesNotMatch(notes, /\.msi|\.rpm/);
});

test('the notes refuse a desktop tag and an identity outside the workflow', () => {
	const assets = [
		{ name: 'deckmark_2.5.3_aarch64.dmg', platform: 'macos-15', format: 'dmg' },
		{ name: 'deckmark_2.5.3_amd64.deb', platform: 'ubuntu-24.04', format: 'deb' },
		{ name: 'deckmark_2.5.3_amd64.AppImage', platform: 'ubuntu-24.04', format: 'appimage' },
		{ name: 'deckmark_2.5.3_x64-setup.exe', platform: 'windows-2022', format: 'nsis' },
		...CLI_ASSETS
	];
	const base = { version: '2.5.3', sha, repository: 'ThomasCrouzet/deckmark', identity: IDENTITY };
	assert.throws(
		() => renderReleaseNotes({ ...base, tag: 'desktop-v2.5.3', assets }),
		/installers belong to a stable release tag/
	);
	for (const identity of [
		'https://example.com/deckmark/.github/workflows/desktop.yml@refs/heads/main',
		'https://github.com/ThomasCrouzet/deckmark/.github/workflows/desktop.yml',
		''
	]) {
		assert.throws(() => renderReleaseNotes({ ...base, tag: 'v2.5.3', identity, assets }), identity);
	}
});

test('the notes command refuses a removed format and an incomplete table', () => {
	const directory = mkdtempSync(join(tmpdir(), 'desktop-notes-'));
	const sums = join(directory, 'SHA256SUMS');
	const output = join(directory, 'notes.md');
	writeFileSync(
		sums,
		[
			`${'a'.repeat(64)}  deckmark_2.5.3_macOS_Apple-Silicon.dmg`,
			`${'b'.repeat(64)}  deckmark_2.5.3_amd64.deb`,
			`${'c'.repeat(64)}  deckmark_2.5.3_amd64.AppImage`,
			`${'d'.repeat(64)}  deckmark_2.5.3_x64-setup.exe`,
			...CLI_ARCHIVES.map((name, index) => `${'ef0'[index].repeat(64)}  ${name}`)
		].join('\n') + '\n'
	);
	const ok = spawnSync(
		process.execPath,
		[
			moduleUrl.pathname,
			'notes',
			'--tag',
			'v2.5.3',
			'--sha',
			sha,
			'--repository',
			'ThomasCrouzet/deckmark',
			'--identity',
			IDENTITY,
			'--sums',
			sums,
			'--output',
			output
		],
		{ encoding: 'utf8' }
	);
	assert.equal(ok.status, 0, ok.stderr);
	const notes = readFileSync(output, 'utf8');
	assert.equal((notes.match(/^\| `deckmark/gm) ?? []).length, 7);
	assert.match(notes, /deckmark_2\.5\.3_macOS_Apple-Silicon\.dmg/);

	writeFileSync(sums, `${'a'.repeat(64)}  deckmark_2.5.3_aarch64.dmg\n`);
	const missing = spawnSync(
		process.execPath,
		[
			moduleUrl.pathname,
			'notes',
			'--tag',
			'v2.5.3',
			'--sha',
			sha,
			'--repository',
			'ThomasCrouzet/deckmark',
			'--identity',
			IDENTITY,
			'--sums',
			sums,
			'--output',
			join(directory, 'missing.md')
		],
		{ encoding: 'utf8' }
	);
	assert.notEqual(missing.status, 0);
	assert.match(missing.stderr, /Missing installer format/);

	writeFileSync(
		sums,
		[
			`${'a'.repeat(64)}  deckmark_2.5.3_aarch64.dmg`,
			`${'b'.repeat(64)}  deckmark_2.5.3_amd64.deb`,
			`${'c'.repeat(64)}  deckmark_2.5.3_amd64.AppImage`,
			`${'d'.repeat(64)}  deckmark_2.5.3_x64-setup.exe`,
			`${'e'.repeat(64)}  deckmark_2.5.3_x64_en-US.msi`
		].join('\n') + '\n'
	);
	const removed = spawnSync(
		process.execPath,
		[
			moduleUrl.pathname,
			'notes',
			'--tag',
			'v2.5.3',
			'--sha',
			sha,
			'--repository',
			'ThomasCrouzet/deckmark',
			'--identity',
			IDENTITY,
			'--sums',
			sums,
			'--output',
			join(directory, 'removed.md')
		],
		{ encoding: 'utf8' }
	);
	assert.notEqual(removed.status, 0);
	assert.match(removed.stderr, /Unsupported installer format/);

	// No identity means no verifiable certificate claim, so the command stops.
	const noIdentity = spawnSync(
		process.execPath,
		[
			moduleUrl.pathname,
			'notes',
			'--tag',
			'v2.5.3',
			'--sha',
			sha,
			'--repository',
			'ThomasCrouzet/deckmark',
			'--sums',
			sums,
			'--output',
			join(directory, 'identity.md')
		],
		{ encoding: 'utf8' }
	);
	assert.notEqual(noIdentity.status, 0);
	assert.match(noIdentity.stderr, /--identity is required/);
});

test('the notes command renders the packaging table without CLI archives', () => {
	// A packaging-only run never builds the CLI and MCP archives, so its
	// checksum file lists the four installers only. The strict command keeps
	// refusing that file, and the packaging option renders the table of the
	// four installers without the CLI section.
	const directory = mkdtempSync(join(tmpdir(), 'desktop-notes-packaging-'));
	const sums = join(directory, 'SHA256SUMS');
	writeFileSync(
		sums,
		[
			`${'a'.repeat(64)}  deckmark_2.5.3_macOS_Apple-Silicon.dmg`,
			`${'b'.repeat(64)}  deckmark_2.5.3_amd64.deb`,
			`${'c'.repeat(64)}  deckmark_2.5.3_amd64.AppImage`,
			`${'d'.repeat(64)}  deckmark_2.5.3_x64-setup.exe`
		].join('\n') + '\n'
	);
	const base = [
		moduleUrl.pathname,
		'notes',
		'--tag',
		'v2.5.3',
		'--sha',
		sha,
		'--repository',
		'ThomasCrouzet/deckmark',
		'--identity',
		IDENTITY,
		'--sums',
		sums
	];
	const strict = spawnSync(process.execPath, [...base, '--output', join(directory, 'strict.md')], {
		encoding: 'utf8'
	});
	assert.notEqual(strict.status, 0);
	assert.match(strict.stderr, /Missing CLI archive format: cli-linux-x64/);
	const packaging = spawnSync(
		process.execPath,
		[...base, '--without-cli-archives', '--output', join(directory, 'packaging.md')],
		{ encoding: 'utf8' }
	);
	assert.equal(packaging.status, 0, packaging.stderr);
	const notes = readFileSync(join(directory, 'packaging.md'), 'utf8');
	assert.equal((notes.match(/^\| `deckmark/gm) ?? []).length, 4);
	assert.match(notes, /^## DeckMark 2\.5\.3 desktop installers$/m);
	assert.doesNotMatch(notes, /CLI and MCP archives/);
	assert.doesNotMatch(notes, /deckmark-cli-/);
	// A missing installer still fails the packaging table.
	writeFileSync(sums, `${'a'.repeat(64)}  deckmark_2.5.3_amd64.deb\n`);
	const missing = spawnSync(
		process.execPath,
		[...base, '--without-cli-archives', '--output', join(directory, 'missing.md')],
		{ encoding: 'utf8' }
	);
	assert.notEqual(missing.status, 0);
	assert.match(missing.stderr, /Missing installer format/);
});

test('the upload plan command refuses an unknown tag and writes the upload list', () => {
	const directory = mkdtempSync(join(tmpdir(), 'desktop-plan-'));
	const sums = join(directory, 'SHA256SUMS');
	const bundle = join(directory, 'SHA256SUMS.sigstore.json');
	const release = join(directory, 'release.json');
	writeFileSync(sums, `${'a'.repeat(64)}  deckmark_2.5.3_amd64.deb\n`);
	writeFileSync(bundle, '{"mediaType":"application/vnd.dev.sigstore.bundle+json;version=0.3"}');
	writeFileSync(release, JSON.stringify({ tagName: 'v2.5.3', assets: [] }));
	const result = spawnSync(
		process.execPath,
		[
			moduleUrl.pathname,
			'plan-upload',
			'--release',
			release,
			'--sums',
			sums,
			'--signature',
			bundle,
			'--tag',
			'v2.5.3',
			'--output',
			join(directory, 'upload.txt')
		],
		{ encoding: 'utf8' }
	);
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(readFileSync(join(directory, 'upload.txt'), 'utf8').trim().split('\n'), [
		'deckmark_2.5.3_amd64.deb',
		'SHA256SUMS',
		'SHA256SUMS.sigstore.json'
	]);
	const mismatch = spawnSync(
		process.execPath,
		[
			moduleUrl.pathname,
			'plan-upload',
			'--release',
			release,
			'--sums',
			sums,
			'--signature',
			bundle,
			'--tag',
			'v2.5.2',
			'--output',
			join(directory, 'other.txt')
		],
		{ encoding: 'utf8' }
	);
	assert.notEqual(mismatch.status, 0);
	assert.match(mismatch.stderr, /The existing release does not match the expected tag/);
});

test('the upload plan command refuses a desktop tag, a draft and a prerelease', () => {
	const directory = mkdtempSync(join(tmpdir(), 'desktop-plan-target-'));
	const sums = join(directory, 'SHA256SUMS');
	const bundle = join(directory, 'SHA256SUMS.sigstore.json');
	const release = join(directory, 'release.json');
	writeFileSync(sums, `${'a'.repeat(64)}  deckmark_2.5.3_amd64.deb\n`);
	writeFileSync(bundle, 'bundle');
	const plan = (tag, overrides = {}) => {
		writeFileSync(release, JSON.stringify({ tagName: tag, assets: [], ...overrides }));
		return spawnSync(
			process.execPath,
			[
				moduleUrl.pathname,
				'plan-upload',
				'--release',
				release,
				'--sums',
				sums,
				'--signature',
				bundle,
				'--tag',
				tag,
				'--output',
				join(directory, 'upload.txt')
			],
			{ encoding: 'utf8' }
		);
	};

	const desktop = plan('desktop-v2.5.3');
	assert.notEqual(desktop.status, 0);
	assert.match(desktop.stderr, /installers belong to a stable release tag: desktop-v2\.5\.3/);

	const draft = plan('v2.5.3', { draft: true });
	assert.notEqual(draft.status, 0);
	assert.match(draft.stderr, /The existing release is a draft/);

	const prerelease = plan('v2.5.3', { prerelease: true });
	assert.notEqual(prerelease.status, 0);
	assert.match(prerelease.stderr, /The existing release is a prerelease/);

	assert.equal(plan('v2.5.3').status, 0);
});

test('the checksum file never lists its own digest', () => {
	const directory = mkdtempSync(join(tmpdir(), 'desktop-selfsum-'));
	const path = join(directory, 'SHA256SUMS');
	writeFileSync(
		path,
		`${sumLine('a', 'deckmark_2.5.3_amd64.deb')}\n${sumLine('b', 'SHA256SUMS')}\n`
	);
	assert.throws(() => readChecksums(path), /must not list itself/);
});

test('the published file digests come from the published bytes', () => {
	const directory = mkdtempSync(join(tmpdir(), 'desktop-sumdigest-'));
	const path = join(directory, 'SHA256SUMS');
	writeFileSync(
		path,
		`${INSTALLERS.map((name, index) => sumLine(String(index), name)).join('\n')}\n`
	);
	assert.deepEqual(checksumFileAsset(path), { name: CHECKSUM_ASSET, sha256: digestOf(path) });
	assert.equal(CHECKSUM_ASSET, 'SHA256SUMS');
	assert.equal(SIGNATURE_ASSET, 'SHA256SUMS.sigstore.json');

	const bundle = join(directory, 'SHA256SUMS.sigstore.json');
	writeFileSync(bundle, '{"bundle":true}');
	assert.deepEqual(signatureFileAsset(bundle), { name: SIGNATURE_ASSET, sha256: digestOf(bundle) });
	assert.throws(() => signatureFileAsset(path), /must be named SHA256SUMS\.sigstore\.json/);
	assert.throws(() => checksumFileAsset(bundle), /must be named SHA256SUMS/);
});

test('the upload plan always includes the checksum file and its bundle', () => {
	const checksums = INSTALLERS.map((name, index) => ({ name, sha256: String(index).repeat(64) }));
	const checksumFile = { name: CHECKSUM_ASSET, sha256: 'e'.repeat(64) };
	const signatureFile = { name: SIGNATURE_ASSET, sha256: 'd'.repeat(64) };
	const plan = planAssetUpload({ checksums, checksumFile, signatureFile });
	assert.deepEqual(plan.upload, [...INSTALLERS, CHECKSUM_ASSET, SIGNATURE_ASSET]);
	assert.deepEqual(plan.skip, []);
});

test('an existing checksum asset is skipped only when GitHub reports the same digest', () => {
	const checksums = [{ name: INSTALLERS[0], sha256: '1'.repeat(64) }];
	const checksumFile = { name: CHECKSUM_ASSET, sha256: 'e'.repeat(64) };
	const signatureFile = { name: SIGNATURE_ASSET, sha256: 'd'.repeat(64) };
	const same = planAssetUpload({
		existingAssets: [
			{ name: INSTALLERS[0], digest: `sha256:${'1'.repeat(64)}` },
			{ name: CHECKSUM_ASSET, digest: `sha256:${'e'.repeat(64)}` },
			{ name: SIGNATURE_ASSET, digest: `sha256:${'d'.repeat(64)}` }
		],
		checksums,
		checksumFile,
		signatureFile
	});
	assert.deepEqual(same.upload, []);
	assert.deepEqual(same.skip, [INSTALLERS[0], CHECKSUM_ASSET, SIGNATURE_ASSET]);

	assert.throws(
		() =>
			planAssetUpload({
				existingAssets: [{ name: CHECKSUM_ASSET, digest: `sha256:${'f'.repeat(64)}` }],
				checksums,
				checksumFile,
				signatureFile
			}),
		/Refusing to replace SHA256SUMS: the release holds different bytes/
	);
	assert.throws(
		() =>
			planAssetUpload({
				existingAssets: [{ name: SIGNATURE_ASSET, digest: `sha256:${'f'.repeat(64)}` }],
				checksums,
				checksumFile,
				signatureFile
			}),
		/Refusing to replace SHA256SUMS\.sigstore\.json: the release holds different bytes/
	);
	assert.throws(
		() =>
			planAssetUpload({
				existingAssets: [{ name: CHECKSUM_ASSET }],
				checksums,
				checksumFile,
				signatureFile
			}),
		/Cannot verify the existing digest of SHA256SUMS/
	);
});

test('the plan-upload command publishes the checksum file and its bundle', () => {
	const directory = mkdtempSync(join(tmpdir(), 'desktop-plan-sums-'));
	const sums = join(directory, 'SHA256SUMS');
	const bundle = join(directory, 'SHA256SUMS.sigstore.json');
	const release = join(directory, 'release.json');
	const output = join(directory, 'upload.txt');
	writeFileSync(
		sums,
		`${INSTALLERS.map((name, index) => sumLine(String(index), name)).join('\n')}\n`
	);
	writeFileSync(bundle, '{"mediaType":"application/vnd.dev.sigstore.bundle+json;version=0.3"}');
	const original = readFileSync(sums);
	const checksumDigest = digestOf(sums);

	const fresh = spawnSync(
		process.execPath,
		[
			moduleUrl.pathname,
			'plan-upload',
			'--sums',
			sums,
			'--signature',
			bundle,
			'--tag',
			'v2.5.3',
			'--output',
			output
		],
		{ encoding: 'utf8' }
	);
	assert.equal(fresh.status, 0, fresh.stderr);
	assert.deepEqual(readFileSync(output, 'utf8').trim().split('\n'), [
		...INSTALLERS,
		CHECKSUM_ASSET,
		SIGNATURE_ASSET
	]);
	assert.deepEqual(readFileSync(sums), original, 'the checksum file must not be rewritten');
	assert.doesNotMatch(readFileSync(sums, 'utf8'), /^[a-f0-9]{64} {2}SHA256SUMS$/m);

	writeFileSync(
		release,
		JSON.stringify({
			tagName: 'v2.5.3',
			assets: [
				{ name: INSTALLERS[0], digest: `sha256:${'0'.repeat(64)}` },
				{ name: CHECKSUM_ASSET, digest: `sha256:${checksumDigest}` }
			]
		})
	);
	const unchanged = spawnSync(
		process.execPath,
		[
			moduleUrl.pathname,
			'plan-upload',
			'--release',
			release,
			'--sums',
			sums,
			'--signature',
			bundle,
			'--tag',
			'v2.5.3',
			'--output',
			output
		],
		{ encoding: 'utf8' }
	);
	assert.equal(unchanged.status, 0, unchanged.stderr);
	assert.deepEqual(readFileSync(output, 'utf8').trim().split('\n'), [
		...INSTALLERS.slice(1),
		SIGNATURE_ASSET
	]);

	writeFileSync(
		release,
		JSON.stringify({
			tagName: 'v2.5.3',
			assets: [{ name: CHECKSUM_ASSET, digest: `sha256:${'f'.repeat(64)}` }]
		})
	);
	const changed = spawnSync(
		process.execPath,
		[
			moduleUrl.pathname,
			'plan-upload',
			'--release',
			release,
			'--sums',
			sums,
			'--signature',
			bundle,
			'--tag',
			'v2.5.3',
			'--output',
			output
		],
		{ encoding: 'utf8' }
	);
	assert.notEqual(changed.status, 0);
	assert.match(changed.stderr, /Refusing to replace SHA256SUMS/);
});

test('the Desktop workflow installs Node from .node-version with a positive guard', () => {
	const desktop = readFileSync(
		new URL('../.github/workflows/desktop.yml', import.meta.url),
		'utf8'
	);
	const setups = desktop.match(/uses: actions\/setup-node@/g) ?? [];
	assert.ok(setups.length >= 10, 'every job sets up Node');
	assert.equal((desktop.match(/node-version-file: \.node-version/g) ?? []).length, setups.length);
	assert.doesNotMatch(desktop, /^\s+node-version: 22$/m);
	const pinned = readFileSync(new URL('../.node-version', import.meta.url), 'utf8').trim();
	assert.match(pinned, /^[1-9][0-9]*$/);
	const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
	const minimum = /^>=(\d+)$/.exec(pkg.engines.node);
	assert.ok(minimum, 'the package declares a minimum Node major');
	assert.ok(Number(pinned) >= Number(minimum[1]));
});

test('the Desktop cargo-audit cache checks the exact pinned version', () => {
	const desktop = readFileSync(
		new URL('../.github/workflows/desktop.yml', import.meta.url),
		'utf8'
	);
	assert.doesNotMatch(desktop, /grep -q '0\.22\.2'/);
	assert.match(desktop, /\[ "\$\([^)]*--version[^)]*\)" = "cargo-audit \$version" \]/);
	assert.match(desktop, /audit --file src-tauri\/Cargo\.lock --deny unsound/);
});

test('verify-source and plan-upload accept the release file the workflow writes', () => {
	// The workflow writes one release file with jq and passes it to both
	// commands. Rebuild that file from the jq projection in desktop.yml, so a
	// key that one command reads and the projection omits fails here.
	const workflow = readFileSync(
		new URL('../.github/workflows/desktop.yml', import.meta.url),
		'utf8'
	);
	const projection = /releases\/tags\/\$SOURCE_TAG" \\\s*--jq '\{([^}]*)\}'/.exec(workflow);
	assert.ok(projection, 'the source release projection is missing from desktop.yml');
	const githubRelease = {
		id: 42,
		tag_name: 'v2.5.3',
		draft: false,
		prerelease: false,
		assets: []
	};
	const written = Object.fromEntries(
		projection[1].split(',').map((pair) => {
			const [key, field] = pair.split(':').map((part) => part.trim());
			return [key, githubRelease[field.replace(/^\./, '')]];
		})
	);
	const directory = mkdtempSync(join(tmpdir(), 'desktop-source-shape-'));
	const release = join(directory, 'source-release.json');
	const sums = join(directory, 'SHA256SUMS');
	const bundle = join(directory, 'SHA256SUMS.sigstore.json');
	writeFileSync(release, JSON.stringify(written));
	writeFileSync(sums, `${'a'.repeat(64)}  deckmark_2.5.3_amd64.deb\n`);
	writeFileSync(bundle, 'bundle');
	const sha = 'b'.repeat(40);
	const verify = spawnSync(
		process.execPath,
		[
			moduleUrl.pathname,
			'verify-source',
			'--release',
			release,
			'--tag',
			'v2.5.3',
			'--sha',
			sha,
			'--tag-sha',
			sha
		],
		{ encoding: 'utf8' }
	);
	assert.equal(verify.status, 0, verify.stderr);
	const plan = spawnSync(
		process.execPath,
		[
			moduleUrl.pathname,
			'plan-upload',
			'--release',
			release,
			'--sums',
			sums,
			'--signature',
			bundle,
			'--tag',
			'v2.5.3',
			'--output',
			join(directory, 'upload.txt')
		],
		{ encoding: 'utf8' }
	);
	assert.equal(plan.status, 0, plan.stderr);
});
