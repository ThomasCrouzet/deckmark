import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const { load } = await import('js-yaml');

const root = new URL('..', import.meta.url);

/** @param {string} path */
function read(path) {
	return readFileSync(new URL(path, root), 'utf8');
}

const policy = await import(new URL('scripts/desktop-release-policy.mjs', root).href);

test('the accepted policy keeps three operating-system builds and four installers', () => {
	assert.deepEqual(Object.keys(policy.DESKTOP_PLATFORM_BUNDLES).sort(), [
		'macos-15',
		'ubuntu-24.04',
		'windows-2022'
	]);
	const formats = policy.DESKTOP_RELEASE_FORMATS;
	assert.equal(formats.length, 4);
	assert.equal(new Set(formats.map((format) => format.id)).size, 4);
	assert.deepEqual(formats.map((format) => format.bundle).sort(), [
		'appimage',
		'deb',
		'dmg',
		'nsis'
	]);
	for (const format of formats) {
		assert.ok(format.pattern instanceof RegExp, format.id);
		assert.ok(
			policy.DESKTOP_PLATFORM_BUNDLES[format.platform].includes(format.bundle),
			`${format.id} belongs to its platform`
		);
	}
});

test('the policy accepts the three standalone CLI and MCP release archives', () => {
	const formats = policy.CLI_RELEASE_FORMATS;
	assert.equal(formats.length, 3);
	assert.deepEqual(
		formats.map((format) => format.id),
		['cli-linux-x64', 'cli-windows-x64', 'cli-darwin-arm64']
	);
	for (const format of formats)
		assert.ok(
			format.pattern.test(
				`deckmark-cli-2.5.3-${format.platform}.${format.platform === 'windows-x64' ? 'zip' : 'tar.gz'}`
			),
			format.id
		);
	assert.equal(policy.formatForFile('deckmark-cli-2.5.3-linux-x64.tar.gz').id, 'cli-linux-x64');
	assert.equal(policy.formatForFile('deckmark-cli-2.5.3-windows-x64.zip').id, 'cli-windows-x64');
	assert.equal(
		policy.formatForFile('deckmark-cli-2.5.3-darwin-arm64.tar.gz').id,
		'cli-darwin-arm64'
	);
	assert.equal(policy.isInstallerName('deckmark-cli-2.5.3-linux-x64.tar.gz'), false);
	const desktop = policy.RELEASE_FORMATS.length - formats.length;
	assert.equal(desktop, 4);
});

test('a removed installer format is never part of the policy', () => {
	for (const name of ['deckmark_2.5.3_x64_en-US.msi', 'deckmark-2.5.3-1.x86_64.rpm']) {
		assert.equal(policy.isInstallerName(name), false, name);
		assert.throws(() => policy.formatForFile(name), /Unsupported installer format/, name);
	}
});

test('accepted installer names map to their platform and release name', () => {
	assert.equal(policy.platformForFile('deckmark_2.5.3_aarch64.dmg'), 'macos-15');
	assert.equal(policy.platformForFile('deckmark_2.5.3_amd64.deb'), 'ubuntu-24.04');
	assert.equal(policy.platformForFile('deckmark_2.5.3_amd64.AppImage'), 'ubuntu-24.04');
	assert.equal(policy.platformForFile('deckmark_2.5.3_x64-setup.exe'), 'windows-2022');
	assert.equal(
		policy.releaseNameFor('deckmark_2.5.3_aarch64.dmg'),
		'deckmark_2.5.3_macOS_Apple-Silicon.dmg'
	);
	assert.equal(policy.releaseNameFor('deckmark_2.5.3_amd64.deb'), 'deckmark_2.5.3_amd64.deb');
});

test('bundle targets are explicit for each operating system', () => {
	assert.equal(policy.bundleTargets('macos-15'), 'dmg');
	assert.equal(policy.bundleTargets('ubuntu-24.04'), 'deb,appimage');
	assert.equal(policy.bundleTargets('windows-2022'), 'nsis');
	assert.throws(() => policy.bundleTargets('linux-386'), /Unknown desktop platform/);
	// The build stage of macOS produces the application only. The signing job
	// builds the DMG, so the dependency build never holds an identity.
	assert.equal(policy.buildBundleTargets('macos-15'), 'app');
	assert.equal(policy.buildBundleTargets('ubuntu-24.04'), 'deb,appimage');
	assert.equal(policy.buildBundleTargets('windows-2022'), 'nsis');
	assert.throws(() => policy.buildBundleTargets('linux-386'), /Unknown desktop platform/);
	assert.deepEqual(
		Object.keys(policy.DESKTOP_BUILD_BUNDLES).sort(),
		Object.keys(policy.DESKTOP_PLATFORM_BUNDLES).sort()
	);
});

test('the Tauri configuration selects the policy targets and never target all', () => {
	const base = JSON.parse(read('src-tauri/tauri.conf.json'));
	assert.deepEqual(base.bundle.targets, policy.DESKTOP_PLATFORM_BUNDLES['ubuntu-24.04']);
	const perPlatform = {
		'macos-15': 'src-tauri/tauri.macos.conf.json',
		'ubuntu-24.04': 'src-tauri/tauri.linux.conf.json',
		'windows-2022': 'src-tauri/tauri.windows.conf.json'
	};
	for (const [platform, path] of Object.entries(perPlatform)) {
		const config = JSON.parse(read(path));
		assert.deepEqual(config.bundle.targets, policy.DESKTOP_PLATFORM_BUNDLES[platform], path);
	}
});

test('the Desktop workflow builds and collects exactly the policy formats', () => {
	const workflow = load(read('.github/workflows/desktop.yml'));
	const buildJobs = ['build-desktop', 'build-macos'];
	const matrix = buildJobs.flatMap((name) => workflow.jobs[name].strategy.matrix.include);
	assert.deepEqual(
		workflow.jobs['build-macos'].strategy.matrix.include.map((entry) => entry.platform),
		['macos-15'],
		'the signing leg builds on macOS only'
	);
	assert.deepEqual(
		workflow.jobs['build-desktop'].strategy.matrix.include.map((entry) => entry.platform),
		['ubuntu-24.04', 'windows-2022']
	);
	for (const entry of matrix) {
		assert.deepEqual(
			entry.bundles,
			policy.DESKTOP_BUILD_BUNDLES[entry.platform].join(','),
			`${entry.platform} bundles`
		);
		assert.match(entry.args, /--bundles/, `${entry.platform} args keep the explicit selection`);
		const artifact =
			entry.platform === 'macos-15'
				? policy.unsignedAppArtifactName(entry.platform)
				: policy.artifactName(entry.platform);
		assert.equal(entry.artifact, artifact, `${entry.platform} artifact`);
	}
	assert.equal(matrix.length, Object.keys(policy.DESKTOP_PLATFORM_BUNDLES).length);
	for (const name of buildJobs) {
		assert.deepEqual(
			workflow.jobs[name].steps,
			workflow.jobs['build-desktop'].steps,
			`${name} runs the same reviewed build steps`
		);
		const uploads = workflow.jobs[name].steps.filter((step) =>
			step.uses?.includes('upload-artifact')
		);
		assert.equal(uploads.length, 2, 'one upload for macOS, one for the other runners');
		for (const upload of uploads) {
			assert.equal(upload.with.name, '${{ matrix.artifact }}');
		}
		assert.deepEqual(uploads.map((upload) => upload.if).sort(), [
			"runner.os != 'macOS'",
			"runner.os == 'macOS'"
		]);
	}
	const signed = workflow.jobs['sign-macos'].steps.find((step) =>
		step.uses?.includes('upload-artifact')
	);
	assert.equal(signed.with.name, policy.artifactName('macos-15'));
});

test('the native test application stays debug-only and out of packaging', () => {
	const workflow = load(read('.github/workflows/desktop.yml'));
	for (const name of ['native-smoke', 'native-benchmark']) {
		const native = workflow.jobs[name];
		assert.deepEqual(
			native.strategy.matrix.platform,
			['ubuntu-24.04', 'windows-2022', 'macos-15'],
			name
		);
		const builds = native.steps.filter((step) => /tauri -- build/.test(step.run ?? ''));
		assert.equal(builds.length, 1, `${name}: one debug build step per operating system`);
		assert.match(builds[0].run, /--debug/);
		assert.match(builds[0].run, /--features "native-smoke,agent-collaborate-test"/);
		assert.match(builds[0].run, /--no-bundle/);
		const uploads = native.steps.filter((step) => step.uses?.includes('upload-artifact'));
		for (const upload of uploads) {
			assert.equal(upload.if, 'failure()', `${name}: only failure diagnostics are uploaded`);
			assert.doesNotMatch(
				String(upload.with?.path ?? ''),
				/target|\.app|\.exe|deckmark$/,
				`${name}: the debug test application is never uploaded`
			);
		}
	}
	const smoke = workflow.jobs['native-smoke'].steps;
	const benchmark = workflow.jobs['native-benchmark'].steps;
	assert.ok(smoke.some((step) => /node scripts\/native-smoke\.mjs/.test(step.run ?? '')));
	assert.ok(!smoke.some((step) => /scripts\/benchmark-local\.mjs/.test(step.run ?? '')));
	assert.ok(benchmark.some((step) => /scripts\/benchmark-local\.mjs/.test(step.run ?? '')));
	assert.ok(
		!benchmark.some((step) => /node scripts\/native-smoke\.mjs/.test(step.run ?? '')),
		'no smoke process runs on the benchmark runner'
	);
	const release = JSON.stringify(workflow.jobs['build-desktop']);
	assert.doesNotMatch(release, /native-smoke/);
	assert.doesNotMatch(release, /tauri\.smoke\.conf\.json/);
	assert.equal(policy.isInstallerName('deckmark'), false);
});

test('the collector delegates its format list to the shared policy', () => {
	const collector = read('scripts/collect-desktop-assets.mjs');
	assert.match(collector, /from '\.\/desktop-release-policy\.mjs'/);
	assert.doesNotMatch(collector, /\\\.rpm\$|\\\.msi\$/, 'no private format list');
});

test('published install tables describe the accepted formats only', () => {
	for (const path of ['docs/EDITIONS.md', 'docs/USER_GUIDE.md', 'README.md']) {
		const text = read(path);
		assert.doesNotMatch(text, /\.msi\b/i, path);
		assert.doesNotMatch(text, /\.rpm\b/i, path);
		assert.match(text, /x64-setup\.exe/, `${path} lists the NSIS installer`);
	}
});

test('the signing job isolates the Apple secrets from the dependency build', () => {
	const workflow = load(read('.github/workflows/desktop.yml'));
	for (const name of ['build-desktop', 'build-macos']) {
		const build = workflow.jobs[name];
		assert.equal(build.environment, undefined, `${name} has no environment`);
		assert.equal(JSON.stringify(build).includes('secrets.'), false, `${name} reads no secret`);
	}

	const sign = workflow.jobs['sign-macos'];
	assert.equal(sign.environment, 'release');
	assert.equal(sign['runs-on'], 'macos-15', 'the Apple tools need a GitHub-hosted macOS runner');
	assert.deepEqual(sign.permissions, { contents: 'read' });
	assert.deepEqual(sign.needs, ['plan-release', 'build-macos']);
	const condition = sign.if.replace(/^\$\{\{|\}\}$/g, '').trim();
	assert.match(condition, /^!cancelled\(\) &&/);
	assert.match(condition, /needs\.plan-release\.outputs\.build == 'true'/);
	assert.match(condition, /needs\.build-macos\.result == 'success'/);

	// The job runs no dependency command, no cache action and no repository
	// script. Only pinned artifact actions are allowed.
	for (const step of sign.steps) {
		if (step.uses) {
			assert.match(step.uses, /^actions\/(?:download|upload)-artifact@[0-9a-f]{40}/, step.uses);
		}
		if (!step.run) continue;
		assert.doesNotMatch(
			step.run,
			/npm |npx |cargo |scripts\/|actions\/cache/,
			'no project dependency'
		);
		assert.doesNotMatch(step.run, /secrets\./, 'no secret in a run body');
		assert.doesNotMatch(step.run, /set -x/, 'no command tracing');
	}

	// Every secret sits on the env of one step, never at job level.
	assert.equal(sign.env, undefined);
	const referenced = new Set();
	for (const step of sign.steps) {
		for (const value of Object.values(step.env ?? {})) {
			for (const match of String(value).matchAll(/secrets\.([A-Za-z0-9_]+)/g)) {
				referenced.add(match[1]);
			}
		}
	}
	assert.deepEqual(
		[...referenced].sort(),
		[
			'APPLE_API_ISSUER',
			'APPLE_API_KEY',
			'APPLE_API_KEY_P8',
			'APPLE_CERTIFICATE',
			'APPLE_CERTIFICATE_PASSWORD',
			'APPLE_SIGNING_IDENTITY',
			'APPLE_TEAM_ID'
		].sort()
	);

	// The temporary keychain is created, isolated and removed on every path.
	const text = JSON.stringify(sign.steps);
	assert.match(text, /security create-keychain/);
	assert.match(text, /set-key-partition-list/);
	assert.match(text, /umask 077/);
	const cleanup = sign.steps.at(-1);
	assert.equal(cleanup.if, 'always()', 'the last step always removes the keychain');
	assert.match(cleanup.run, /security delete-keychain/);
	assert.match(cleanup.run, /rm -f/);

	// The release chain consumes the signed installer only after the job.
	for (const job of ['verify-packaging', 'publish-desktop']) {
		const block = workflow.jobs[job];
		assert.ok(block.needs.includes('sign-macos'), job);
		assert.match(block.if, /needs\.sign-macos\.result == 'success'/, job);
	}
	const tap = workflow.jobs['update-homebrew-tap'];
	assert.equal(tap.environment, 'release');
	assert.deepEqual(tap.needs, ['plan-release', 'publish-desktop']);
	assert.match(tap.if, /needs\.publish-desktop\.result == 'success'/);
	assert.match(tap['runs-on'], /^ubuntu-/);
});

test('the macOS signing job staples the application before the disk image', () => {
	const workflow = load(read('.github/workflows/desktop.yml'));
	const steps = workflow.jobs['sign-macos'].steps;
	const index = (name) => steps.findIndex((step) => step.name === name);
	const signing = index('Sign the application');
	const notarizeApp = index('Notarize and staple the application');
	const buildDmg = index('Build the disk image');
	const notarizeDmg = index('Sign and notarize the disk image');
	const staple = index('Staple the ticket');
	const mounted = index('Validate the application in the mounted disk image');
	assert.ok(signing >= 0 && notarizeApp > signing, 'notarizes the signed application');
	assert.ok(buildDmg > notarizeApp, 'builds the disk image after the application staple');
	assert.ok(notarizeDmg > buildDmg && staple > notarizeDmg, 'notarizes and staples the disk image');
	assert.ok(mounted > staple, 'validates the installed application');
	const appStep = steps[notarizeApp].run;
	assert.match(appStep, /ditto -c -k --keepParent "\$app"/);
	assert.match(appStep, /notarytool submit "\$archive"/);
	assert.match(appStep, /xcrun stapler staple "\$app"/);
	assert.match(appStep, /xcrun stapler validate "\$app"/);
	const mountedStep = steps[mounted].run;
	assert.match(mountedStep, /hdiutil attach "\$dmg" -readonly/);
	assert.match(mountedStep, /xcrun stapler validate "\$mounted_app"/);
	assert.match(mountedStep, /hdiutil detach/);
});

test('the Homebrew cask template agrees with the application bundle', () => {
	const tauri = JSON.parse(read('src-tauri/tauri.conf.json'));
	const version = '2.7.0';
	const sha = 'a'.repeat(64);
	const template = read('.github/homebrew/deckmark.rb.template');
	const cask = template.replaceAll('@VERSION@', version).replaceAll('@SHA256@', sha);
	assert.doesNotMatch(cask, /@[A-Z0-9_]+@/, 'the render replaces every placeholder');
	assert.match(cask, /^cask "deckmark" do$/m);
	assert.match(cask, /^ {2}version "2\.7\.0"$/m);
	assert.match(cask, new RegExp(`^ {2}sha256 "${sha}"$`, 'm'));
	assert.ok(
		cask.includes('releases/download/v#{version}/DeckMark_#{version}_macOS_Apple-Silicon.dmg'),
		'the url reads the installer of the stable release'
	);
	assert.doesNotMatch(cask, /desktop-v/, 'the cask reads the stable release only');
	// livecheck follows the stable v tags, so a desktop channel cannot win.
	assert.match(cask, /regex\(\/\^v\(\\d\+\(\?:\\\.\\d\+\)\+\)\$\/i\)/);
	assert.match(cask, new RegExp(`^ {2}name "${tauri.productName}"$`, 'm'));
	assert.match(cask, /^ {2}homepage "https:\/\/www\.deckmark\.dev\/"$/m);
	assert.match(cask, new RegExp(`^ {2}app "${tauri.productName}\\.app"$`, 'm'));
	assert.match(cask, /^ {2}depends_on arch: :arm64$/m);
	assert.match(cask, /strategy :github_releases/);
	// The minimum system version of the bundle selects the cask macOS value.
	const minimum = JSON.parse(read('src-tauri/tauri.macos.conf.json')).bundle.macOS
		.minimumSystemVersion;
	const names = { 11: 'big_sur', 12: 'monterey', 13: 'ventura', 14: 'sonoma', 15: 'sequoia' };
	// brew style requires the bare symbol form: it means this release or later.
	const expected = `:${names[Number(minimum.split('.')[0])]}`;
	assert.match(cask, new RegExp(`^ {2}depends_on macos: ${expected}$`, 'm'), minimum);
	// Every data path of the bundle id is removed by zap.
	const zap = /^ {2}zap trash: \[([\s\S]*?)^ {2}\]$/m.exec(cask)?.[1] ?? '';
	const paths = [...zap.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
	assert.equal(paths.length, 5);
	for (const path of paths) assert.ok(path.includes(tauri.identifier), path);
	for (const suffix of [
		'Library/Application Support/',
		'Library/Caches/',
		'Library/WebKit/',
		'Library/Preferences/',
		'Library/Saved Application State/'
	]) {
		assert.ok(
			paths.some((path) => path.includes(suffix)),
			suffix
		);
	}
	assert.ok(paths.some((path) => path.endsWith('.plist')));
	assert.ok(paths.some((path) => path.endsWith('.savedState')));
});

// Issue #1039. macOS draws its file and print dialogs in a language that the
// bundle declares. The bundler merges src-tauri/Info.plist into the produced
// Info.plist and copies the listed files into the application.
test('the macOS application declares the languages of the app', () => {
	const declared = /export const LOCALES = \[([^\]]*)\]/.exec(read('src/lib/i18n/locale.ts'))?.[1];
	const locales = [...(declared ?? '').matchAll(/'([a-z]+)'/g)].map((match) => match[1]);
	assert.deepEqual(locales.sort(), ['en', 'fr']);

	const plist = read('src-tauri/Info.plist');
	const list = /<key>CFBundleLocalizations<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(plist)?.[1];
	assert.deepEqual(
		[...(list ?? '').matchAll(/<string>([^<]+)<\/string>/g)].map((match) => match[1]).sort(),
		locales
	);
	assert.match(plist, /<key>CFBundleDevelopmentRegion<\/key>\s*<string>en<\/string>/);

	const files = JSON.parse(read('src-tauri/tauri.macos.conf.json')).bundle.macOS.files ?? {};
	for (const locale of locales) {
		const source = files[`Resources/${locale}.lproj/InfoPlist.strings`];
		assert.equal(source, `macos/${locale}.lproj/InfoPlist.strings`, locale);
		assert.match(read(`src-tauri/${source}`), /CFBundleDisplayName = "DeckMark";/, locale);
	}
});
