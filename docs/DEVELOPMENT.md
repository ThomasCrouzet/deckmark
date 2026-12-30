# Development guide

Use [CONTRIBUTING.md](../CONTRIBUTING.md) for setup and code rules.
Use [ARCHITECTURE.md](../ARCHITECTURE.md) for design decisions and [TESTING.md](TESTING.md) for verification.

## Daily commands

Use Node 22 or later and the committed npm lockfile.

```sh
npm ci --legacy-peer-deps
npm run dev
npm run check
npm run lint
npm test
npm run build           # DeckMark Web plus the native-boundary check
npm run build:desktop   # DeckMark Desktop assets for Tauri
npm run check:edition   # Verify build/edition.json and the Web boundary
npm run size
npm run preview
npm run preview:pages
```

`make dev` binds Vite to `127.0.0.1`.
`make dev-tailnet` exposes the development server on a private network address and prints the URL.
`npm run preview` serves the root build.
`npm run preview:pages` builds with `BASE_PATH=/deckmark` and serves the project-site path.
Run the browser and native commands from [TESTING.md](TESTING.md) for changed workflows.
Do not run two builds in the same working directory at the same time.
On a shared machine, use `npm test -- --maxWorkers=1`, Playwright `--workers=1`,
and `CARGO_BUILD_JOBS=2`. Run the heavy checks in sequence.

## Web publishing

Publish DeckMark Web to both independent hosts through `.github/workflows/deploy.yml`:

- Cloudflare Pages project `deckmark` receives the root build for
  `https://www.deckmark.dev/`.
- GitHub Pages receives the `/deckmark` build for
  `https://thomascrouzet.github.io/deckmark/`.

Both artifacts use the same source commit. Both deployments require the build,
E2E, and Lighthouse checks to pass. The Cloudflare deployment uses the tested root
artifact. It does not rebuild the app after the checks.

To publish a change:

1. Set the repository secrets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`
   for the existing Cloudflare Pages project `deckmark`.
2. Keep the existing Cloudflare domain and DNS setup for `www.deckmark.dev`.
3. Keep **Settings > Pages > Custom domain** empty. Do not add a GitHub Pages
   `CNAME` file or redirect the project URL to the mirror.
4. Push the reviewed change to `main`, or run `.github/workflows/deploy.yml`
   manually from `main`.
5. Check both deployment results and the post-deployment browser report.

Missing Cloudflare secrets fail the deployment. A skipped mirror deployment is
not a successful release. These credentials belong to CI, not the browser app.
The workflow does not migrate DNS or add an application server.

To verify the deployed source from its checkout, run:

```sh
EXPECTED_SHA=$(git rev-parse HEAD) npx playwright test --config=playwright.production.config.ts
```

The `github-pages` and `cloudflare-pages` projects check the normal public URLs.
They compare `edition.json` source SHA, version, and base path, then check startup,
saved edits, and offline use. Keep `production-report/` and `production-results/`
with the command, source revision, environment, fixtures, and results.
The `htmlSha256` field binds the served HTML to the expected build. A fresh
metadata file cannot hide an old HTML response.

`static/_headers` sets `Cache-Control: no-transform` on Cloudflare HTML responses.
This prevents the proxy from adding Web Analytics to the HTML. The app shell,
service worker, and release metadata require revalidation. Files under
`_app/immutable/` have versioned names and use a one-year browser cache.
Keep `no-transform` off JavaScript and CSS so Cloudflare can compress those files.

The daily drift check reads both public origins. If either deployment is stale,
it starts the same gated deployment workflow and fails with a repair message.
The detection run remains failed. The post-deployment browser checks confirm
repair. A dispatch result, upload result, or stored SHA alone cannot confirm it.

See [EDITIONS.md](EDITIONS.md#hosting-and-downloads) for the hosting contract and
[TESTING.md](TESTING.md#edition-and-hosting-checks) for verification details.

## Desktop development

Tauri wraps the same static application. Use the Rust version from `rust-toolchain.toml`.
Platform libraries are listed in [CONTRIBUTING.md](../CONTRIBUTING.md#setup).

```sh
npm run desktop:dev
BASE_PATH='' npm run desktop:build
```

| Concern | Implementation |
| --- | --- |
| Disk access | Native pickers and opaque Rust tokens. IndexedDB keeps links, not authority. |
| Menus | macOS application, File, Edit, and Window menus. Custom accelerators follow the Desktop shortcut profile. |
| Editing | Native Undo and Redo use the active editor history. Standard clipboard commands use the system responder. |
| PDF | macOS uses an asynchronous WKWebView print operation. Its completion callback releases the prepared DOM. |
| Window state | `tauri-plugin-window-state` restores size and position. |
| File associations | `.md`, `.markdown`, `.mdx`, and `.txt`; argv and operating-system open events. |
| Service worker | Disabled in Desktop. Assets come from the package. |
| Version | `package.json`; Tauri reads this file directly. |

Generate brand assets with [BRANDING.md](BRANDING.md). Do not use a separate icon source.

## Module map

### Application and editors

| Path | Purpose |
| --- | --- |
| `src/routes/+page.svelte` | Coordinates modes, commands, file intents, and panels. |
| `src/lib/components/EditorPane.svelte` | Selects the editor and controls document width. |
| `src/lib/components/Editor.svelte` | Milkdown lifecycle, image scaling, native history, and diagram previews. |
| `src/lib/components/SourceEditor.svelte` | Lazy CodeMirror loading, search, history, and caret restoration. |
| `src/lib/source-extensions.ts` | Markdown parsing and reversible image-data concealment. |
| `src/lib/components/ReadView.svelte` | Rendered content, wiki navigation, and explicit image embedding. |
| `src/lib/components/DocumentNavigator.svelte` | In-mode search and outline navigation. |
| `src/lib/editor-state.ts` | Per-document source history and session positions, limited to 32 documents. |
| `src/lib/milkdown-mermaid-preview.ts` | Lazy Mermaid previews and stale-result protection. |

### State and local data

| Path | Purpose |
| --- | --- |
| `src/lib/files.svelte.ts` | Reactive library, open tabs, selection, and operation coordination. |
| `src/lib/db.ts` | Dexie schema for drafts, trash, workspaces, versions, templates, and metadata. |
| `src/lib/save-queue.ts` | Serialized draft writes, 400 ms debounce, conflict copies, and durability barriers. |
| `src/lib/trash.ts` | Atomic deletion and restoration; purge keeps live history and disk ownership. |
| `src/lib/cross-tab*.ts` | Broadcast delivery and conflict policy. |
| `src/lib/disk-sync.ts`, `fsa.ts`, `disk-tauri.ts` | Browser and native disk links, revision checks, rename, and permission renewal. |
| `src/lib/services/backup.ts`, `crypto.ts` | Validated backup, merge, replacement, and optional encryption. |
| `src/lib/services/backup-format.ts` | Backup types, limits, and validation without storage. The CLI uses the same reader. |
| `src/lib/services/backup-integrity.ts`, `backup-verify.ts` | SHA-256 integrity data and the read-only verification report. |
| `src/lib/meta-index.ts`, `wiki-links.ts` | Cached metadata, link resolution, backlinks, and target rewriting. |
| `src/lib/workspaces.svelte.ts`, `templates.svelte.ts` | Saved tab sessions and document templates. |
| `src/lib/version-history.ts` | Checkpoints, retention, and version comparisons. |
| `src/lib/named-versions.ts` | Names of history versions. Loaded with the history panel or the backup module. |
| `src/lib/perf/setting.ts` | Opt-in flag of the performance dashboard. Imported at boot; keeps the sampler out of the startup graph. |
| `src/lib/perf/samples.ts` | Local sampler and its `mdsh-perf` IndexedDB database. Loaded only when sampling is on. |
| `src/lib/perf/report.ts` | Builds and reads `deckmark-interactions/1` reports (issue #993 format). No network call. |
| `src/lib/components/PerformancePanel.svelte` | Settings dashboard. Loaded on the first visit of its section (issue #945). |

### Rendering and export

| Path | Purpose |
| --- | --- |
| `src/lib/render/markdown.ts` | Lazy Markdown, math, code, and diagram rendering. |
| `src/lib/render/sanitize-html.ts` | Shared HTML, CSS, SVG, and remote-image controls. |
| `src/lib/render/image-media.ts` | Image validation, size limits, and portable bytes. |
| `src/lib/render/document-media.ts` | Rewrites image destinations after explicit file selection or consent. |
| `src/lib/render/image-optimize.ts` | Resizes and recompresses a new image at import. Runs the image worker or the main thread fallback. |
| `src/lib/render/image-optimize-core.ts` | Shared resize, classification and encode steps for the worker and the fallback. |
| `src/lib/render/image-bytes.ts` | Animation checks and metadata removal without a re-encode. |
| `src/lib/render/image-markdown.ts` | Preserves image alternatives, captions, and scale metadata. |
| `src/lib/services/export.ts`, `export-ops.ts` | Export snapshots, downloads, native saves, and feedback. |
| `src/lib/render/print.ts`, `print-desktop.ts` | Print documents, asset preparation, and platform dispatch. |
| `src-tauri/src/printing.rs` | Native macOS print panel, pagination, and completion callback. |
| `src/lib/services/clipboard.ts` | Markdown and rich HTML clipboard formats. |
| `cli/`, `bin/deckmark.mjs`, `scripts/build-cli.mjs` | Separate Node CLI bundle for check, search, render, export, and inspect. |
| `static/print/print.css`, `static/katex/` | Local print styles and math fonts. |

### Shared interface and workers

| Path | Purpose |
| --- | --- |
| `src/lib/i18n/messages/{en,fr}.ts` | Interface catalogs. English defines the message keys. |
| `src/lib/ui/commands.ts`, `keyboard.svelte.ts`, `shortcuts.svelte.ts` | Command metadata, profile overrides, and keyboard dispatch. |
| `src/lib/desktop-shell.ts` | Native menus, file delivery, external links, and close guard. |
| `src/lib/ui/modals.svelte.ts` | Lazy panels and retry after an unavailable chunk. |
| `src/lib/ui/theme.svelte.ts`, `theme.ts` | System, light, and dark themes, including diagram updates. |
| `src/lib/ui/pwa-update.ts`, `offline.svelte.ts` | Offline readiness and save-before-update behavior. |
| `src/lib/search-core.ts`, `replace.ts`, `workers/` | Bounded search and replacement. |
| `src/lib/report.ts`, `notify.svelte.ts`, `storage.ts` | Error reporting, notifications, and storage status. |
| `src/app.css`, `src/lib/styles/`, `milkdown.css` | Theme tokens and editor typography. |

## Bundle and offline limits

Rendering libraries and editor engines must stay outside the startup graph.
Use dynamic imports for Markdown, KaTeX, Mermaid, highlighting, ZIP, and YAML.
Keep Tauri API imports behind the Desktop boundary.

Keep the KaTeX override linked to the direct dependency through `$katex`.
This shares one parser version across Milkdown, Mermaid, and Markdown rendering.
Regenerate the bundled CSS and fonts after a KaTeX update.
The visual editor loads its Milkdown plugin imports through one deferred module.

### Images at import

A new image that a user brings into a document goes through `prepareImportedImage` before validation.
The paths are: paste, drop and the file picker in Edit mode, a window drop, the slide editor, and
the Read mode embed of selected files or remote images. The source file is only read.

- JPEG, PNG, static WebP and static AVIF are candidates. GIF and SVG do not change.
  An animated PNG, WebP or AVIF keeps its frames and loses its metadata.
- The long edge is scaled down to the setting (1280, 1920 or 2560 px, default 1920) in steps of one half.
- The EXIF orientation is applied in the pixels. The canvas encode drops all metadata.
- Photos become JPEG. Graphics and alpha images become WebP when the engine can encode it, or PNG.
  The smallest valid candidate wins. A runtime probe reads the first bytes of each encode,
  because Safari and WKWebView return PNG for a WebP request.
- A source of 100 KB or less that needs no resize keeps its image data.
- The original stays when the result is above 90 % of its size, or above the source size after a resize.
  A kept original loses its Exif, XMP, IPTC and PNG text data without a re-encode.
  A kept JPEG is made again from an allow list: SOI, one frame header (SOF), DHT, DQT, DRI, DAC,
  each SOS with its entropy-coded data and restart markers, and EOI. Of the application segments,
  only the first JFIF segment (without its thumbnail, length 16), the ICC profile chunks (APP2) and
  an Adobe segment of exactly 12 bytes (APP14, made again from its color transform) stay. COM, all
  other application segments (for example JFXX thumbnails, MPF, XMP, IPTC) and JPG0 to JPG13 are
  removed, also between the scans. All bytes after EOI go (for example the second image of an MPO
  file). Each other marker, a table or header segment with bytes after its fields, ICC chunks that
  are not numbered 1 to N in order, or a scan without a frame header give no result.
  A kept JPEG, PNG or WebP with an orientation other than 1 gets a minimal Exif segment, `eXIf` chunk
  or `EXIF` chunk with only the Orientation tag. A corrupt Exif block gives no orientation.
- An AVIF file (still image or sequence) loses its metadata in place with an allow list, and no
  byte moves. The parser walks the whole box tree. Only the boxes that a decoder needs stay: `ftyp`,
  `mdat`, the first `meta` (with `hdlr` of type `pict`, `pitm`, `iloc`, `iinf` and `infe`, `iref`,
  `iprp` with `ipco` and `ipma`, `idat`, `dinf`, `grpl`) and the known item properties (`ispe`,
  `pixi`, `av1C`, `colr`, `pasp`, `clap`, `irot`, `imir`, `auxC`, `a1op`, `lsel`, `a1lx`, `clli`,
  `mdcv`), and for a sequence `moov` with `mvhd` and the sample table tree of each picture track.
  Each other box in these containers (for example `uuid`, `udta`, `xml `, `free` and a track that
  does not hold pictures) becomes a `free` box of the same size with zero bytes. The text fields
  become `_` or zero bytes: the handler names, the item names and content types, and the compressor
  name of the `av01` sample entry. The `ftyp` box keeps its known brands; its minor version and the
  unknown compatible brands become zero bytes. In the `mdat` and `idat` boxes, only the data of the
  `av01`, `grid` and `iovl` items and the samples of the picture tracks stay. All other bytes become
  zero bytes, and an Exif item becomes an empty Exif block. A color profile in `colr` stays.
  The structure is unknown, and the parser returns no result, when a box that can come only once
  comes twice (for example a second `iprp` or `ipco`), when an item ID has two `iloc` entries, when
  a box that the parser reads has bytes after its fields, when a box below the top level has the size
  0, when an item that is not an image item has no `iloc` entry, when an Exif item has less than 18
  bytes (the size of an empty Exif block), when an item extent or a sample is not fully in the body of
  a top-level `mdat` box or of the `idat` box, or when the data of a cleared item overlaps an image
  item.
- A static AVIF follows the rule for the other formats: it keeps its image data when the re-encoded
  result is not smaller. So the stored file is the smallest result without metadata. When the
  smallest result is above 2 MB, the import is rejected with the size message.
- No path keeps the metadata of a candidate. A source whose structure the metadata parser cannot
  read always gets the re-encoded result. An AVIF sequence cannot be re-encoded, so it is rejected
  as unreadable. When the decode or the worker fails, the original stays without its metadata, or the
  import is rejected as unreadable.
- A candidate source can have up to 16 MB when the setting is on, also a remote source in Read mode.
  The stored result keeps the 2 MB limit.
- The work runs in `src/lib/workers/image-optimize.worker.ts`, one job at a time.
  Without OffscreenCanvas in a worker, the same steps run on the main thread.
  A cancelled import stops its worker job. A job with no answer in 60 s stops the worker.
- When storage does not accept a setting, the value applies for the session.

An export or a copy that embeds a remote image after the consent removes its metadata without a
re-encode, with the rules of a kept original, when the setting is on. A remote image whose structure
the parser cannot read is not embedded, and the export reports it.

Project folder files, archives, vaults, backups, duplicates and templates do not go through this step.
A project image linked to a folder on disk keeps its bytes, because the original file on disk never
changes.
The settings are in Settings, Editor, Images (`src/lib/image-import-settings.svelte.ts`).

### Milkdown image proxy patch

Milkdown 7.25.0 initializes each image view with the raw Markdown source.
The view mounts before an asynchronous image proxy resolves.
A relative project path can therefore cause a request to the application origin.
Milkdown 7.25.0 also rebinds the source only while the bound source is empty,
and it answers a later source change with a new view.

`patches/milkdown/image-proxy-race.patch` initializes block and inline image views with an empty source.
The existing proxy then supplies a data URI or the blocked-image placeholder.
The patch adds `crossorigin="anonymous"` and `referrerpolicy="no-referrer"` to the image elements.
It also writes an image height only when the value changes.
The patch changes the published JavaScript files that Vite imports.
It also changes their TypeScript source files for inspection.

`npm run patch:milkdown` applies the patch and verifies the installed package version.
`npm run patch:milkdown:check` fails if the package version or required patch state differs.
The prepare, development, check, and build commands apply the patch idempotently.
This also repairs a cached `node_modules` directory before a production build.
The patch script requires Git, which is already required for repository development.

Remove the patch after Milkdown ships the same fix and the browser media workflow passes.

### Milkdown block handle patch

Milkdown 7.25.0 creates the floating-ui subscription of the block handle when
the editor mounts. It releases the subscription only when the editor unmounts.
floating-ui listens to the ancestors of the handle, and those ancestors include
the visual viewport. An open note therefore holds one `scroll` listener and one
`resize` listener on `window.visualViewport` for the whole life of the editor,
even while the handle is hidden.

`patches/milkdown/block-handle-viewport.patch` takes the subscription in
`show()` and releases it in `hide()`, in the hidden show message, and in
`destroy()`. The handle keeps its tracking while it is visible. A resting note
holds no visual-viewport listener, which is the state that
`e2e/presentation-visual-viewport.spec.ts` requires after a presentation
closes.

Remove the patch after Milkdown subscribes only while the handle is visible.

### Milkdown icon sanitize cache patch

Milkdown 7.25.0 calls DOMPurify for each icon of each table and each list item
that it mounts. A note with many tables cleans the same constant strings many
times. `patches/milkdown/icon-sanitize-cache.patch` keeps the clean result for
each exact string, for a maximum of 64 strings. Each different icon is still
sanitized before its first use.

Remove the patch after Milkdown keeps the sanitized icons.

### Bundle budgets

`npm run size` checks public chunks, transitive mode graphs, and the PWA precache.
Its graph artifact is `.svelte-kit/output/client/.vite/bundle-graph.json`.
Do not add all mode totals: the graphs share modules.
The large Mermaid ELK chunk is excluded because the application uses the Dagre layout.

After a chunk-layout change, check startup imports and a fresh offline browser context.
Do not raise a budget to hide an unintended eager import.

## Release procedure

1. Complete the checks in [TESTING.md](TESTING.md).
2. Push reviewed Conventional Commits and wait for the applicable CI checks.
3. Review and merge the release-please version and changelog pull request.
4. Verify the stable `v*` source release and its exact Pages deployment.
5. Verify the `v*` release: installers, `SHA256SUMS`, its Sigstore signature and the
   provenance attestation.

Each release note must identify the changed edition, the tested platforms, and
the test limits. Link DeckMark Web and the stable release that carries the
installers. State the installer signing status and any format or schema
migration. Describe DeckMark Web as a complete free edition, not a trial. See the
[release note checklist](EDITIONS.md#release-note-checklist).

Desktop publishing does not generate or upload SBOMs. `npm run sbom:npm` generates
an npm SBOM from the lockfile. `scripts/annotate-cargo-sbom.mjs` adds GLib backport
records to an existing Cargo SBOM; it does not generate the inventory.

On a main push, Desktop validation, source release creation, packaging and
publication use one workflow dependency chain. The release planner binds the
source SHA, run SHA and tag before publication. It does not poll another run or
accept validation from a nearby commit. See [CI.md](CI.md#release-orchestration-and-installers).

A manual Desktop run can set `release_tag` and must run from that source tag.
Alternatively, `packaging_only` builds and verifies the four installers without
creating a tag, release or attestation. Pushing a tag alone does not start the
Desktop workflow. The release also carries the three standalone CLI and MCP
archives in `SHA256SUMS`. See [GITHUB_SETTINGS.md](GITHUB_SETTINGS.md) for repository controls.
