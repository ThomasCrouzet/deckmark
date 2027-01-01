# Test policy and evidence

## Run the tests in five commands

Run these commands from the repository root after `npm ci`. Each command reports
its own failure.

```sh
npm run check    # Type and Svelte checks, then the KaTeX asset check
npm run lint     # ESLint and Prettier checks
npm test         # Vitest, the CI contract tests and the backup scheduler check
npm run build    # DeckMark Web production build and the native boundary check
npm run test:e2e # Browser workflows against the current build
```

Use `npm run test:e2e -- <spec>` for one browser workflow. The sections below
record the retained failure risks, the full commands and the evidence paths.

## Gate scope and removed tests

The CI gate runs a core set of Firefox and WebKit workflows and no benchmark
spec. Set `E2E_NIGHTLY=1` to run the full Firefox and WebKit selections and the
benchmark specs locally, as the nightly workflow does. `docs/CI.md` lists the
scope.

These tests were removed because they failed without a defect in the product and
another test covers the risk:

- `presentation-responsive-tasks.spec.ts`, gesture guides clear at pointer
  cancel, undo and slide switch. It compared sub-pixel guide positions after a
  keyboard nudge and failed on runner timing. `presentation-gesture-cancel.spec.ts`
  covers the cancel path.
- `modal-initial-focus.spec.ts`, an unsaved editor change survives a named
  dialog open and close. It depended on the order of the palette results.
  `save-recovery-review.spec.ts` and `abrupt-exit.spec.ts` cover unsaved edits.
- `capture-snippets-review.spec.ts`, an open snippet panel receives another
  window save. It ran only with `CAPTURE_REVIEW_DESKTOP=1` and never in CI.

`mobile.spec.ts` now reads the save state size after the autosave ends. During a
save the status bar replaces the save state with the saving label, so a
measurement at that time returned 0.

## Public site pages

Issues #954 and #998 cover the static roadmap and the example gallery. Risks:

- The service worker can answer a page address with the app.
- A page can load a script, a remote resource or an archive without a user action.
- An archive can lose a file, change bytes, or contain an unresolved link.
- A deck, a formula, a diagram or a figure can fail after an offline import.

```sh
npx playwright test e2e/roadmap-page.spec.ts e2e/gallery.spec.ts --project=chromium --retries=0
```

The specs attach the page screenshots and each tested archive. The archive cases use
the server of `e2e/pwa-update-server.ts`: the Vite preview server sends
`Vary: Origin`, and a cached diagram module then does not match an offline import.

## Portable format checks

`docs/testing/archive-round-trip.md` and `docs/testing/format-conformance.md` list the
failure modes, the seeds and the commands of the property checks for the ZIP archives
and the portable formats.

## Backup download lifetime

The backup and encrypted backup downloads use the shared `triggerDownload`.
`e2e/export-download-lifetime.spec.ts` checks that their object URL stays
reachable for more than 1 s after the click, on Chromium and WebKit.

## Backup control characters, limits and capacity warnings

Review findings DATA-02 and DATA-03 cover a stored note with a control
character, the backup limits and the warning before a limit.

- A note with ESC, form feed, backspace or vertical tab must stay in the backup,
  the encrypted backup and the project ZIP. A restore must return the exact
  bytes. A NUL character still marks a binary file on import.
- A failed backup must name the cause and the document in English and French.
  The limit cases are one document above 16 MiB, five documents of 13 MiB that
  cross 64 MiB, and 3,001 documents.
- The library warns at 80% of a limit. The check reads index keys only. A trailing
  throttle limits it to one run per 10 s, so typing does not start a check per
  key. The case attaches the measured duration of each check.

`e2e/backup-control-characters.spec.ts` seeds rows in IndexedDB or restores a
generated backup. It uses the Settings and Projects dialogs and reads the
downloaded bytes and the stored rows. Run it on both browsers:

```sh
npx playwright test e2e/backup-control-characters.spec.ts --project=chromium --workers=1 --retries=0
npx playwright test e2e/backup-control-characters.spec.ts --project=webkit --workers=1 --retries=0
```

Retain the JSON and HTML reports, source identity, command and browser
environment. The disk conflict check and the Desktop scheduler share the same
validation but need a native shell. This spec does not run them.

## Slide deck import

Issue #947 covers the import of Marp, reveal.js, and Slidev Markdown. The retained risks are:

- An ordinary note with `---` rules, a `Note:` line, blog front matter, or a fenced deck
  example becomes a presentation.
- A separator inside code, math, or a multiline comment splits a slide.
- The source text of a deck is lost or changed, including its line ends.
- A DeckMark project export changes when it is imported again.
- A kept source, such as `talk.original.md`, is converted again when the export has no manifest.
- Speaker notes appear on a slide, or code text becomes a note.
- HTML or a script from a deck runs.
- A deck above a limit stops the import of the other files.
- The converter enters the startup bundle.

`e2e/import-decks.spec.ts` imports small decks from `e2e/fixtures/import-decks.ts` through
the Projects dialog. It reads the stored rows, opens the converted slides, and checks the
report in English and French. WebKit does not list hidden files in a folder selection, so an
extracted export has no manifest there. The folder case asserts the documented conversion on
WebKit and the unchanged note on the other browsers. Run it on each browser:

```sh
npx playwright test e2e/import-decks.spec.ts --project=chromium --workers=1 --retries=0
E2E_NIGHTLY=1 npx playwright test e2e/import-decks.spec.ts --project=firefox --workers=1 --retries=0
E2E_NIGHTLY=1 npx playwright test e2e/import-decks.spec.ts --project=webkit --workers=1 --retries=0
```

Retain the JSON and HTML reports, source identity, command, and browser environment. The
spec does not compare the look of a slide with its source tool.

## Library ZIP edition budget

Finding DATA-04: `src/lib/export-zip.test.ts` is an isolated test. The
edition is a build constant, so a browser run of the Web build cannot observe the
Desktop budget of 3,000 documents and 256 MiB.

## Source fallback bytes at the end of a note

Risk: the whole-document source route can append or remove top-level blocks at
the end of a note. The browser case needs a publication without an incremental
hint, which a loaded runner produces and an idle one does not, so
`e2e/editor-large-note-visibility.spec.ts` detects the wrong bytes only some of
the time.

`src/lib/source-fidelity.test.ts` holds the exact byte rule for both cases: a new
end block starts at the end of the last block and keeps the final newline of the
file, and a removed end run takes its own separator with it. The parse check
cannot detect either fault, because a blank line parses to the same tree.

## Documentation site active content

Finding SEC-01: a static host runs XML, XSLT and SVGZ files as active documents.
`e2e/docs-site-export-active-content.spec.ts` exports a project with the review
payloads, serves the extracted site with the content types of a static host and
visits every published file. No payload may call back. Every file that is not an
image, PDF, CSS, font, Markdown or plain text must end in `.txt`.

```sh
npx playwright test e2e/docs-site-export-active-content.spec.ts --project=chromium --workers=1 --retries=0
npx playwright test e2e/docs-site-export-active-content.spec.ts --project=webkit --workers=1 --retries=0
```

## Project link report scale

Finding PERF-01: `e2e/project-link-performance.spec.ts` has a case with 300
documents and 16 wiki links each. Check links and the project ZIP export must
finish in 1.2 s with a heartbeat gap below 700 ms. The case attaches the elapsed
time. Before the index fix the same project took more than 5 s in Chromium.

## Code block plain text language

Issue #775 covers a visual editor code block that cannot return to plain text
after a language change. The language picker lists only the CodeMirror
languages, so a block with a language had no plain text entry.
`e2e/code-block-language.spec.ts` creates a block with `/code`, selects
Python, selects `text`, and checks the saved draft, the Markdown source and a
reload. It then selects another language and returns to `text` again.

Run `npx playwright test e2e/code-block-language.spec.ts --project=chromium
--workers=1 --retries=0` and the same command with `--project=webkit`. Retain
the JSON and HTML reports, source identity, command and browser environment.

## Touch project action geometry

The mobile project action case measures the three action buttons after the
drawer transition ends. A bounding box during translation can have a fractional
width even when the layout width is 44 CSS px. The case keeps the 44 px width
and height assertions and the rename, move, delete and open actions.

Run `npx playwright test e2e/mobile.spec.ts --project=mobile-webkit --workers=1
--retries=0 --grep 'shows rename, move and delete without hover'`. Retain the
JSON and HTML reports, source identity, command and browser environment. A
test-only style that sets an action width to 43 px must fail the width assertion.
This case does not prove touch behavior on a physical device.

## Hybrid pointer touch targets

DeckMark reads `(any-pointer: coarse)` and publishes `data-touch-capable` on the
root element. A hybrid device with a fine primary pointer and an available touch
screen therefore keeps the 44 px targets and the 52 px sidebar rows. The shared
CSS and the sidebar row-height model must use the same capability, or the
virtual window can disagree with the rendered rows.

`e2e/touch-capability.spec.ts` seeds 180 plain files and 40 files with a project
path. It checks the toolbar, the document title input, the scroll navigation,
the dialog and the sidebar targets. It walks the full virtual list, changes the
pointer capability without a reload, and keeps the active file, the selection
and the scroll anchor. It also checks that a narrow window opens a drawer and
that a wide window restores a static column.

The target check covers each visible button and summary in the toolbar, the
files panel and an open dialog. That sweep found the mode switch group: its
component rule set 32 px and carried an extra scoping class. The shared rule now
names `:root[data-touch-capable='true'] #app-toolbar .mdsh-mode-switch button` to
win the specificity tie.

A second case starts from a coarse-only pointer and changes to hybrid and
fine-only. It checks the target size, the row model, the active file, the
selection and the scroll anchor at each step, then reattaches the touch screen.
A third case starts from a full mouse pointer and checks the compact density,
the row model, keyboard focus and plain click navigation.

Playwright cannot report `pointer: fine` with `any-pointer: coarse`. The case
replaces only the pointer media queries through an init script and records the
simulated values in the attached JSON. Run

```sh
npx playwright test e2e/touch-capability.spec.ts --project=chromium --workers=1 --retries=0
```

Retain the JSON and HTML reports, source identity, command and browser
environment in `test-results/`. This case does not establish the media values or
the target sizes on a physical iPad. It also does not replace the Safari tab and
installed PWA checks.

## Large rendered input risks

Retain local input latency at both ends of a 5 MB note. Keep each raw
beforeinput-to-second-frame sample, not only the last position. This measures
browser frame scheduling, not physical display latency. Record warmup input
and navigation tasks separately from steady input and its final save. Keep the
130 ms p95 input budget and the 250 ms long-task budget. Disable Playwright DOM
tracing for timing runs. Retain JSON samples and screenshots instead.
The 1 MB slow-input case includes publication and the 400 ms draft save between
keys. Compare saved source bytes after edits and immediate mode changes.

The 5 MB case has its own budget because a GitHub-hosted runner changes its
median by 45%. Main run 46162123881 measured p50 50 ms and p95 74. Main run
46313676377 measured p50 49 ms and p95 67. Main run 46320669992 measured p50
72 ms and p95 101, then p50 71 ms and p95 100 on its retry. The same commit
therefore passed and failed on the runner, and the failed shard stopped before
its deployment. Keep the budget at 130 ms until the runner spread narrows. A
doubling of the keystroke cost still fails it.

The 1 MB autosave case separates the first (cold) key from the nine warm keys.
The cold key has a 200 ms budget. The warm keys keep the 100 ms p95 budget. The
case then reads the stored note: the typed text must end the note, and the
status bar must show a finished save. A native Ctrl+End in a long document
stops at the start of the last block, because the browser skips the layout of
offscreen blocks. The visual editor therefore moves the caret to the document
boundary in its own state. Without that handler, the text is stored at the
start of the last block, and the failure attachment `save-diagnostics.json`
shows the stored tail, the status bar text and the storage spans. Run
`npx playwright test e2e/editor-input-latency.spec.ts --grep 'ordinary visual
typing|stays interactive while autosave' --project=chromium --workers=1
--retries=0 --repeat-each=5` and keep the attachments.

Incremental serialization must preserve block separators, lists, empty blocks,
inline marks, images, tables, undo and structural edits. Source fidelity and
document revision workflows check exact exports and outgoing snapshots. Offscreen
layout must still permit selection, find and outline navigation.

The mounted editor must remain read-only until source reconciliation is ready.
Heading ID updates must keep duplicate IDs consistent after edits and undo.
The ID timer must stop when the editor is destroyed. Large notes use the native
caret. Retain inline mark editing and keyboard selection through browser checks.
Plain headings and paragraphs use scoped source reconciliation. Structural edits
retain the conservative whole-document path.

Run `npx playwright test e2e/editor-input-latency.spec.ts --grep 'large rendered'
--project=chromium --workers=1 --retries=0 --trace=off`. Retain the JSON and HTML reports,
fixture hash, browser version, source revision, working diff, command and raw
measurements. Run source-fidelity, document-revisions, toc-modes and navigation
workflows for correctness. Chromium timings do not establish native WebView or
other browser performance.

The retained `markdown-incremental.test.ts` checks the serializer work bound:
an unchanged top-level block must not be serialized after a local edit. Browser
export checks establish source bytes but do not identify that internal work.
Use the browser source-fidelity corpus for actual Milkdown serialization.

### WebKit large-note paragraph paint

Issue #553 covers the WebKit gap left after #431. The retained risks are a new
paragraph that stays in the DOM while the next frame paints nothing, text that
is transparent, clipped or covered, a scroll that hides the paragraph, a mode
change or reload that loses inserted bytes, and an undo that removes a
different range.

`e2e/editor-large-note-visibility.spec.ts` seeds a 240 KB note with several
headings, inline images and several hundred lines. It opens the visual editor
and inserts three consecutive paragraphs through real Enter and text input.
It then checks each paragraph before any pointer event:

- A screenshot of the viewport is decoded in the page. The modal background
  color is the local reference. Glyph pixels more than 90 color-distance units
  from that background must number more than 20 in each paragraph rectangle.
  A test paragraph with hidden, transparent, clipped or covered text keeps
  this count near zero.
- The rectangle must have a positive size and stay inside the viewport. The
  computed display, visibility, opacity, color alpha and `user-select` must
  permit visible, selectable text.
- `document.elementFromPoint` at the paragraph center must resolve to that
  paragraph or a descendant.
- A Range over the paragraph text must select the exact text and produce at
  least one client rectangle.

The case repeats the paint check after scroll out and back, after a Source and
WYSIWYG round trip, and after reload. It compares the downloaded Markdown with
the exact prior source plus the three paragraphs after every durable state. It
checks undo and redo before the mode change. The spec is selected by the
`webkit` project. It uses no Chromium-only API. The mobile WebKit project does
not select it: on the 240 KB fixture, one Enter can be lost in the mobile
emulation and the paragraphs merge. A mobile paint case needs a smaller
fixture and a separate review.

Run:

```sh
npx playwright test e2e/editor-large-note-visibility.spec.ts \
  --project=webkit --workers=1 --retries=0
```

Keep the attached `visibility-evidence.json` and `visible-paragraphs.png` with
the fixture hash, browser version, source identity and command. The screenshot
proves compositor output for the test viewport. It does not prove a physical
display, a native WKWebView paint, or a different engine.

## Save contention across browsers

The stress runner waits for durable completion after each character. It does not
show a burst that resumes while a save is active, or a mode switch during
publication. `e2e/save-contention.spec.ts` keeps these failure risks:

- A second burst queued behind a slow drafts write loses bytes or duplicates input.
- A Read switch during the 400 ms save delay drops the last source revision.
- A file switch with a pending save writes the wrong note or loses the active text.
- The measurement misses a deliberate input stall or a deliberately wrong durable row.

The spec seeds 1 MiB and 240 KiB notes through IndexedDB, places the caret through
the CodeMirror view, types with the browser text-input channel, and observes the
exact drafts put and transaction completion. A one-shot 600 ms stall inside that
put is an explicit contention control, not a product timing claim. A one-shot
120 ms busy wait in the `beforeinput` probe proves that the frame measurement
detects a CPU regression. A deliberately corrupted `drafts.content` write proves
that the byte check detects a persistence regression; a later normal edit must
replace the wrong bytes.

Each sample records the base revision, the accepted span, the result revision and
the durable revision. The result and durable revisions must match. The attached
JSON keeps the raw input-to-frame, dispatch, queue and handler-proxy samples,
p50, p95 and max with the denominator, long tasks, publication and metadata
measures, save transactions and one row for each environment. A second animation
frame is a frame opportunity, not compositor paint. The queue and handler values
are proxies.

Run:

```sh
npx playwright test e2e/save-contention.spec.ts --project=chromium --workers=1 --retries=0
npx playwright test e2e/save-contention.spec.ts --project=firefox --workers=1 --retries=0
npx playwright test e2e/save-contention.spec.ts --project=webkit --workers=1 --retries=0
```

Keep the JSON files, source revision, working diff, browser versions, command and
exit code locally. The latency values are report-only. The gate enforces exact
bytes, the sample count and the two negative controls. A reviewed 20-run baseline
must exist before a latency budget becomes blocking.

This run is desktop Playwright only. Installed PWA, physical iPhone and iPad
Safari and Home Screen, Windows WebView2, Linux WebKitGTK and macOS WKWebView
remain **not tested**. Each artifact records those rows as not tested. A desktop
browser result is not an installed PWA or native WebView result.

## Draft projection trace matrix

The retained risks for issue 574 are an adjacent-insert chain that loses its
composition and therefore runs a complete projection, a save stage that no
measure separates, a lost or duplicated accepted byte, and a next key that waits
for a save. `e2e/draft-projection-trace-matrix.spec.ts` keeps each one.

The spec seeds a 1 MiB note and measures one changed save per scenario. It uses
zero, one and four embedded images and four equivalent project assets. It types
a burst and spaced edits at 250, 500 and 1100 ms. The 500 ms case starts the next
key during the 400 ms save, and the 1100 ms case lets the save complete first.
The trace separates these stages on the `performance` clock:

- `mdsh:document-serialization` for the source snapshot.
- `mdsh:draft-manifest` and `mdsh:draft-metadata` for the hook CPU, with the
  decision mode and reason.
- `mdsh:draft-read`, `mdsh:draft-put`, `mdsh:draft-write` and `mdsh:draft-commit`
  for the IndexedDB read, the Dexie put call, the put request and the transaction
  commit. The test probe times the synchronous `IDBObjectStore.put` call and
  records it as the clone stage.
- `mdsh:history` for the version history transaction.
- The trusted `beforeinput` start and the second animation frame for the input
  and the next key delay.

`src/lib/metadata-delta.ts` composes adjacent insertions into one span. The base
position cannot tell the order of two insertions at the same point, so
`insertionAt` uses the edited offset and joins the text on the correct side. A
different path that keeps a complete projection reports `mode=full`, and the
control case checks that result.

Run:

```sh
npx playwright test e2e/draft-projection-trace-matrix.spec.ts \
  --project=chromium --workers=1 --retries=0
```

Keep `draft-projection-trace-<variant>.json` and
`draft-projection-trace-control.json` with the source revision, working diff,
command and browser version. Each save row holds the stage spans, the hook reason
and the next key delay. The values are report-only; the gate enforces the stage
set, the incremental mode for a plain edit and the exact durable bytes. This case
is Chromium only. A function duration is not compositor paint, an installed PWA
or a native WebView result.

## Publication stall attribution

The retained risks for issue 569 are a complete source restore that runs on the
main thread between two accepted keystrokes, a durable save hook that blocks the
same thread, and a long task that no named stage explains. A trace must show
where a wait starts. A duration alone cannot place a stage on the timeline.

`e2e/editor-publish-stall.spec.ts` seeds a 240 KB mixed-format note with bold,
links, inline code, lists, a table and one noisy 320 by 240 image. It types three
trusted `insertText` events at 45 ms spacing, pauses for 300, 500, 800 and 1200
ms, and sends one more key. It also sends a four-key burst 240 ms after a burst.
Each sample records the delay between two accepted input events, the second
painted frame, engine long tasks, the product stage windows and the durable save
measures.

The case fails when the mixed-format edit parses the complete source, when a
publication or a resumed key exceeds 250 ms, when a long task above 250 ms does
not overlap a stage that reported its own start and end time, when a resume
delay of at least 250 ms does not fall inside a named stage, or when a durable
projection hook exceeds 250 ms. Tasks between 100 and 250 ms stay in the
evidence as near misses because their consumers do not publish a span yet.

The durable save already emits the `mdsh:document-storage`, `mdsh:draft-manifest`
and `mdsh:draft-metadata` measures with their own start and duration. The case
reads those entries into the attribution, so a long task inside the put has a
named owner instead of appearing as unexplained latency. The save queue does not
import the editor performance module: that import moves a shared chunk into the
boot graph and exceeds the boot budget.

The second case covers a paste and a structural split. A trusted paste of plain
text in the mixed paragraph keeps the bounded route (about 36 ms at 240 KB). A
following Enter split in a plain paragraph also keeps the bounded route. The
case checks the exact bytes after the paste, the image identity after the split,
and exact undo back to the seed.

An Enter split inside a mixed-format paragraph keeps the local route too. The
restore inserts only the paragraph break at the matching source offset. It
keeps the original inline markers and never parses the complete source.
`e2e/rich-text-publication.spec.ts` checks this case at 240 KB with an embedded
image. It fails when the split counter stays at zero, when a complete source
restore runs, when the full serializer fallback runs, or when an unchanged byte
changes.

Before the bounded source path, the same fixture parsed the complete source for
each publication (p50 1.6 s to 1.8 s) and the resumed key waited 0.7 s to 2.1 s.
At the current source, the publication stays under 20 ms, the resumed key stays
under 170 ms, and no typed character parses the complete source. The build
before the stage boundary change reported no stage start times, so 11 of 17 long
tasks had no named owner.

Run:

```sh
npx playwright test e2e/editor-publish-stall.spec.ts --project=chromium --workers=1 --retries=0 --trace=off
```

Keep `editor-publish-stall.json`, `editor-publish-structural.json` and
`saved-note.md` with the fixture hash, the image hash, the raw key samples, the
stage windows, the long tasks, the near misses, the save measures, the saved
bytes, the caret and the undo result, the source revision and the command. A
Chromium result does not establish Firefox, WebKit, a native WebView, an
installed PWA or a physical device.

## Scoped table publication on a large note

The retained risk for issue 709 (work item W1) is a whole-document source
restore for an edit inside a table cell of a large note. A container anywhere in
the note used to force the full route. The serializer also collapsed its block
reuse cache when two adjacent bullet lists alternate markers, and the image
round trip re-fingerprinted every embedded data URI.

`e2e/table-publish-scope.spec.ts` builds a 600 KB note in the browser. The note
has a padded table with alignment markers, two adjacent bullet lists, six
embedded base64 JPEG images and dense prose. The case opens Edit mode, places the
caret in one table cell and types twelve characters at 350 ms cadence.

The case fails when a key reports `sourceFidelityFull`, when a
`sourceFidelityFullReason` counter appears, when `markdownIncrementalFallback`
runs, when `imageMarkdownFull` runs, when publication p95 is 150 ms or more, when
a long task between keys is 250 ms or more, or when the durable bytes differ
from the expected source.

On the same host, the build before this change reported publication p50 603 ms
and p95 856 ms with twelve long tasks of 857 ms. The current source reports p50
14 to 29 ms and p95 24 to 50 ms with no long task above 50 ms, and every key
takes the scoped container route.

Run:

```sh
npx playwright test e2e/table-publish-scope.spec.ts --project=chromium --workers=1 --retries=0
```

Keep `table-publish-scope.json` with the command, the revision, the environment,
the fixture hash and shape, the route counters, the publication samples, the long
tasks, the caret and the saved bytes. A Chromium result does not establish
Firefox, WebKit, a native WebView or a physical device.

## Image-rich rendered input risks

Keep the image-heavy typing attribution independent from the text-only latency
cases. The measured risks are a decoded bitmap that grows without a bound, a
project image that is read and hashed again for an unchanged source, a NodeView
update that resolves the proxy again, a resize callback loop, a late fetch
policy write that restarts a load, and layout work that moves scroll anchors.
Compare a text-only control with 1, 4 and 12 images at equal text size, a
near-limit pixel image with small encoded bytes, and project-linked assets.
Record p50 and p95 input-to-second-frame time, engine long tasks, image proxy
calls, project media reads, decodes and the saved Markdown bytes.

Run:

```sh
E2E_PORT=4395 npx playwright test e2e/image-input-latency.spec.ts --project=chromium --workers=1 --retries=0
```

The spec attaches `image-input-latency.json` with the fixture hash, image sizes,
raw samples, counters and the browser version, plus `saved-note.md`. The WebKit
project runs the same scenarios. A Chromium and WebKit result does not cover a
native WebView, a physical display or a thermal state.

The visual preview budget is separate from the upload limit. Keep the original
Markdown, the original image bytes and the Read and export sources exact. The
WYSIWYG node may use a bounded object URL. Retain the preflight rejection case:
an image with a small encoded size and a huge declared pixel count must fail
before a bitmap decode. Run
`npx playwright test e2e/image-preview-budget.spec.ts --project=chromium --workers=1 --retries=0`
and the WebKit project. The reports record the decoded size, generated previews,
revoked object URLs, import counters and available heap values.

## Image optimization at import risks

The retained failure modes are: a large photo that is rejected instead of resized, an EXIF
orientation that is lost or applied two times, a GPS position that stays in the stored bytes, a
kept original that is re-encoded, an alpha image that loses its transparency, an animated GIF or
PNG that loses its frames, an engine that returns PNG for a WebP request, a project asset whose
name does not match its type, and a setting that does not persist or does not apply. Review round 2
added: metadata that stays on a worker failure, a timeout or an unknown structure; a kept PNG or WebP
that loses its orientation or keeps its GPS position; an AVIF that keeps its Exif item; an animated
WebP or AVIF that loses its frames; a corrupt Exif block that turns a kept JPEG; a cancelled job that
blocks the next import; a failed encoder probe that stays cached; a remote source above 2 MB; a file
that is decoded after the Read mode budget is full; and blocked storage that shows other settings
than the import uses. Review round 3 added: an animated AVIF that keeps its Exif or XMP item or its
movie location, or that stops to play after the metadata removal; bytes after the JPEG end (a second
MPO image); a JPEG application block other than the ICC profile; a static AVIF that is stored larger
than its source; and a remote image that an HTML export embeds with its GPS position. Review round 4
added: a JFXX thumbnail or a JFIF thumbnail in a kept JPEG; a `uuid` box in the AVIF `meta` or `ipco`
box; and an AVIF metadata item with no location, with less than 18 bytes of Exif data, or with an
extent over the box tree. Review round 5 added: a COM, APP14 or JPGn segment with private text in a
kept JPEG, before or after the scan data; an AVIF Exif item with two `iloc` entries; a `udta` or
`xml ` box in the AVIF `meta` box, a second `iprp` box, a `free` box with data, bytes in `mdat` that
no item uses, and `uuid` or `udta` boxes deep in the track of an AVIF sequence. An AVIF with two
`iloc` entries for one item or with a second `iprp` box is not decoded by Chromium, Firefox or
WebKit, so those cases prove that no engine stores it; the Node probes of the review prove the
parser result.

Run:

```sh
E2E_PORT=4419 npx playwright test e2e/image-optimize.spec.ts --project=chromium --project=firefox --project=webkit --project=mobile-chromium --project=mobile-webkit --workers=4
```

The spec generates its fixtures in the page and in Node. The exception is three small AVIF files in
base64, because no browser engine can encode AVIF; the spec records the commands that made them.
Two more files in base64 come from the third review: a JPEG with a JFXX thumbnail that holds an
Exif block, and an AVIF with an XMP `uuid` box in `meta`. The spec builds the other round 4 AVIF
files in Node. A `uuid` box directly in `iprp` is not an E2E case: Chromium, Firefox and WebKit do
not decode such a file, so the import rejects it before the store.
The spec adds Exif, XMP and location metadata to the animated AVIF in Node. The animated AVIF case
reads each frame with `ImageDecoder`, or samples an `<img>` element for 2.5 s when the engine has no
`ImageDecoder`, and attaches `animated-avif.json`.
The worker failure cases replace the worker script with a route. The 60 s worker limit runs on the
Playwright clock, so the case does not wait. It attaches `large-photo.json`, `alpha.json`,
`settings.json` and `original-size.json` with the source and stored sizes.
WebKit skips the image block picker case: on WebKit 4.0.0 an image block upload stores Markdown
that ends inside the data URI, with or without optimization. The phone projects skip the project
and Read mode cases, because those controls are in a drawer there. The desktop projects cover them.

## Project media cache epochs

A repeated resolve of an unchanged project image must return the resolved data
URI before an IndexedDB read or a byte fingerprint. Retain the counters
`assetReads`, `fingerprintCalls`, `decodeCalls` and `resolvedHits` in the
`__MDSH_PROJECT_MEDIA__` probe. A draft content save in another tab must not
increment the global media epoch or cancel another document's image work. An
asset write, a project asset broadcast and a backup restore must still invalidate
the resolved path. The same ID, MIME and byte length with different bytes must
return the new image.

Run:

```sh
npx playwright test e2e/project-media-cache.spec.ts --project=chromium --workers=1 --retries=0
```

The WebKit project runs the same cases. The spec attaches the raw counters, the
replacement byte length and the observed image pixels. A cached string and DOM
result do not prove GPU texture release or native WebView memory.

## Image block geometry risks

Keep the image sizing work bounded. The risks are a ResizeObserver feedback
loop, a synchronous layout read for every image on every frame, a fetch policy
write during a sizing pass and an offscreen image with a 2.4em intrinsic height.
The editor stores the observed block width once per delivery, reads all sizes
before writes and writes a style only when the value changes. An image block
uses the measured display width and aspect height for its intrinsic box.

Run:

```sh
npx playwright test e2e/image-resize-budget.spec.ts --project=chromium --workers=1 --retries=0
```

The Chromium, Firefox and WebKit projects run the case. It attaches the block
metrics, the attribute mutations from a viewport resize and a typing burst, and
a screenshot. A DOM attribute count is not a compositor or layout count.

## Image NodeView proxy risks

Keep the NodeView proxy work tied to a changed image source. The risks are a
resolution for an unchanged source, a late promise that writes an older image
into a newer node, and a write after the NodeView is destroyed. The patched
Milkdown 7.23.0 view stores the bound source, checks it before the proxy call
and fences each promise with a monotonic token. A self-contained `data:` image
returns a synchronous visual source and never imports the project media module.

Run:

```sh
npx playwright test e2e/image-nodeview-proxy.spec.ts --project=chromium --workers=1 --retries=0
```

The Chromium, Firefox and WebKit projects run the two cases. The spec uses the
instrumented editor view handle, which a normal build does not expose. It
attaches proxy and project media counters. The stale case fails on the earlier
view with the 1500 px project image after a newer 80 px inline source. A
counter is not a native WebView result.

## Image fetch policy ordering

Set `crossorigin` and `referrerpolicy` before the first `src` value. A relevant
image-data update restarts resource selection when those attributes change
after a load starts. Retain a probe that records each image when it enters the
DOM and every later change to those two attributes. The image-node and inline
views in the pinned Milkdown patch carry the attributes when the element is
created. The editor sizing path writes them only when a value differs.

Run:

```sh
npx playwright test e2e/image-fetch-policy.spec.ts --project=chromium --workers=1 --retries=0
```

The Chromium, Firefox and WebKit projects run the case. It attaches each
inserted image record, the policy mutations, a per-element load count and the
saved Markdown. The earlier view fails the insertion assertion. The load count
is local evidence for a data URI and does not prove a network request count.

## Split heading index risks

Retain the complete navigation index separately from the legacy 300-heading
helper contract. Check headings after 300 in Source and Read. Split caret movement
must not parse unchanged source or query heading nodes. Warm preview scrolling
must not measure every heading. Retain 240 KB and 1 MB fixtures with 1,000 headings,
raw two-frame samples, heading query and rectangle counts, fixture hashes, and
engine-supported CPU/layout counters. A rectangle call is not proof of forced
layout. A two-frame sample is not proof of compositor paint. Mark unsupported
WebKit counters as unavailable, not zero.

Large heading fixtures use a real IndexedDB draft followed by reload. This setup
does not measure bulk typing. Keep insertion-timeout attempts separately from
navigation failures. Use real input for the subsequent structural edits.

Check inserted and deleted headings, pane width, theme, fonts, image load, file
replacement, detached nodes, teardown, focus, undo, and alternating scroll sources.
Keep the 400 ms scroll suppression and draft save delay. Run
`npx playwright test e2e/split-view.spec.ts e2e/toc-modes.spec.ts e2e/navigation-stats-scroll.spec.ts --project=chromium --workers=1 --retries=0`.
Keep the command, source/diff identity, raw measurements and screenshots locally.

Use E2E tests as the preferred verification method. Test observable results through
the application. For a complex change, write the workflow and its failure cases
before implementation. Never write unit tests after implementation.

If isolated tests are necessary, first record all identified failure risks. Explain
which risk each test detects and why the browser suite cannot detect it. Do not add
tests only to increase coverage. Do not test dependency internals, type contracts,
constant values, or mocked call sequences alone.

## Presentation visual-viewport movement

An open software keyboard can move the visual viewport without a window resize.
The presentation editor must recompute focused-control visibility from the
viewport size and offset on `visualViewport.resize` and
`visualViewport.scroll`. A scroll-only change must not leave a stale height or
scroll target. Repeated events at the same offset must not move the editor
again, and closing or changing the presentation must remove both listeners.

`e2e/presentation-visual-viewport.spec.ts` installs a test-only VisualViewport
target before the application starts. It changes `offsetTop` at a constant
`height`, dispatches only `scroll`, and checks the editor height, the focused
field bounds, a stable second event and listener teardown. Run:

```sh
npx playwright test e2e/presentation-visual-viewport.spec.ts --project=chromium --workers=1 --retries=0
npx playwright test e2e/presentation-visual-viewport.spec.ts --project=mobile-chromium --workers=1 --retries=0
```

This simulates the event and the geometry. It does not reproduce an operating
system keyboard, a WebKit visual viewport or a physical display. A device check
must still enter text in a slide and in the presenter notes, move the page, and
confirm that the field, caret and saved source remain correct.

### Visual-viewport listener ownership

The spec counts every listener on the test target, so a listener of another
component also fails it. An open note must hold none: Milkdown 7.23.1 creates
the floating-ui subscription of its block handle at mount, and the ancestors of
that handle include the visual viewport. `patches/milkdown/block-handle-viewport.patch`
releases the subscription while the handle is hidden. The note editor mounts a
few hundred milliseconds after the note appears, so a failure here needs a slow
first poll sample, not a slow note. The spec therefore waits for the note
editor and requires the same zero count after it.

## Presentation thumbnail retention

An intersection callback can mount a thumbnail once and retain its rich subtree
after it leaves the filmstrip. Visiting a long deck then retains every preview.
The retention case in `e2e/presentation-performance.spec.ts` applies a deterministic
300-slide source fixture through the application. It scrolls the complete strip
forward and backward twice. At each step, it records visible slides, 160 CSS px
overscan, selected/focused pins, mounted rich previews and DOM node counts.
Visible sentinels must render. Rich previews must stay within the current range
plus pins. Lightweight keyed buttons must remain available for all 300 slides.
This case does not establish drag, touch, native parity or a heap budget.

Run the targeted case before application changes:

```sh
npm run test:e2e -- e2e/presentation-performance.spec.ts --project=chromium --workers=1 --retries=0 --grep 'releases offscreen thumbnail previews'
```

Retain `thumbnail-retention-fixture.md`, `thumbnail-retention.json`, the screenshot,
failure trace and standard source metadata with the actual command and exit code.
The JSON records the exact fixture hash, browser, method and every scroll sample.
Keep unavailable tools and failed runs. A DOM count is not a heap measurement.

The content cache bound case applies 300 unique large text slides and visits every
preview. It reads the local `window.__MDSH_PRESENTATION_CACHE__` counters from the
instrumented build. Entries must stay at or below 512, estimated bytes at or below
8 MiB, evictions must occur and no render may remain in flight. The estimate counts
key, source and HTML characters. It is not a heap measurement.

Run the targeted presentation performance file before and after application changes:

```sh
npm run test:e2e -- e2e/presentation-performance.spec.ts --project=chromium --workers=1 --retries=0
```

Retain `presentation-cache-bounds.json` with the fixture hash, browser, command and
cache counters.

## Presentation connector endpoint lookup

A dense slide with linked connectors must not scan every element for each
connector endpoint. The browser suite checks visible connector geometry. It
cannot count the element reads behind one render pass, so it cannot detect a
return to a full slide scan per connector. `render-connectors.test.ts` keeps that
bound. It checks one endpoint index per render pass, a linear id-read count, the
connected and missing endpoint fallback, duplicate ids, and a geometry change
after the index is built. The same file records a 4,000-element,
2,000-connector render benchmark.

Run `npx vitest run src/lib/presentation/render-connectors.test.ts --maxWorkers=1`.
The read count and timings are local diagnostics, not a CI latency budget.

## Large presentation source risks

Decks above 512 KiB open their Advanced source in a lazily loaded CodeMirror
document. The plain textarea remains for small decks and for existing exact-value
checks. The large path must keep the document editable, apply one validated
snapshot, and leave the deck untouched on Cancel. Draft state remains keyed by
file, and source conflicts still compare the original base.

`e2e/presentation-format.spec.ts` checks the CodeMirror path on a 600 KiB deck,
the applied tail edit and the durable row. It does not establish native IME,
physical paint or a 5 MB deck profile; those remain benchmark and native work.

## Release review regressions

`e2e/external-editor-patches.spec.ts` checks a tiny external update in Source and
Code. The failure risks are lost selection direction, a viewport jump, and an
editor feedback write that replaces accepted external bytes. The workflow imports
a real file, selects text backward below the edit, then commits an IndexedDB row
and sends the existing BroadcastChannel notification. It records selection,
scroll, exact fixture bytes and hashes, the durable row and the browser version.
Run `npx playwright test e2e/external-editor-patches.spec.ts --project=chromium --workers=1 --retries=0 --trace=on`.
Keep the HTML and JSON reports, trace and attached observation with the exact
command, source revision, working diff and environment. This small workflow does
not prove native coverage, stale-conflict handling or large-file performance.

`src/lib/code/external-changes.test.ts` covers the native patch helper. The
isolated risks are a change boundary that splits a UTF-16 surrogate pair and
native line-ending normalization for CRLF or bare CR input, plus the large-region
replacement threshold. A browser workflow cannot force those byte boundaries
cheaply. Run
`npx vitest run src/lib/code/external-changes.test.ts --maxWorkers=1`.
The browser workflow still proves selection mapping, scroll position, durable
bytes and the feedback loop through the application.

### Incremental Read rendering risks

Before a renderer change, retain these failure cases: cancelled work can replace a
new file or theme; a section edit can replace all diagram and code nodes; cached
SVG identifiers can collide or lose fragment references; cached output can retain
old media consent or project membership; a width change can leave stale geometry;
and a preview optimization can omit the end of an HTML or print export. Markdown
reference definitions and duplicate headings need document-global parsing.

`rendering.spec.ts` retains DOM handles across a Split edit and checks a complete
101-diagram, 1000-heading HTML download. `read-preview-isolation.spec.ts` checks
delayed file and theme work and layout identity after a width change. Existing
rendering and media-consent cases check offline HTML, PDF and blocked requests.
Run the focused Chromium specs with one worker and retain the standard JSON/HTML
reports, trace, fixture source, downloaded HTML and source identity. Performance
diagnostics must keep raw samples and explicit engine support limits. A diagnostic
without enforced budgets is not a strict gate result.

The Read preview mounts its parsed HTML before the Mermaid lane finishes. A file
or theme switch must cancel the obsolete lane, and the final render must replace
the placeholders without losing headings, anchors or the article identity.
`rendering.spec.ts` covers this with a 30-diagram note that switches to a
one-diagram note after the first non-diagram content. It checks the new document,
the exact diagram count and `mermaid.cancel` counters.

Run `npx playwright test e2e/rendering.spec.ts --project=chromium --workers=1
--retries=0 --grep 'cancels the obsolete Mermaid lane'`. Keep the attached JSON
counters, fixture hashes, browser version and command. The counters are local
diagnostics, not a latency budget.

`src/lib/milkdown-mermaid-preview.test.ts` checks that a second WYSIWYG preview
request aborts the first signal before SVG work starts. The browser workflow shows
only the final preview, so it cannot prove that abandoned queued work was
cancelled. Run `npx vitest run src/lib/milkdown-mermaid-preview.test.ts
--maxWorkers=1`. This does not establish Mermaid CPU cost or native WebView
behavior.

### Incremental visual source reconciliation

Retain these failure risks for issue 310: a scoped patch can target a repeated
paragraph, change decoded escapes or mixed line endings, or use a rejected edit
as its accepted cache. References, block changes, large paragraphs and uncertain
offset mappings need the conservative whole-document check. Multiple changed
blocks must not be treated as a single safe text leaf.
An unresolved reference can become a link to a definition outside the scoped
paragraph. Keep reference-like text on the whole-document semantic route.

`src/lib/source-fidelity.test.ts` checks exact source and parser input sizes.
Exact export checks cannot detect repeated whole-note parsing, so this isolated
resource regression retains real parser and normalizer calls. It uses the full
rich corpus, not a repeated plain-text substitute. Run
`npx vitest run src/lib/source-fidelity.test.ts --maxWorkers=1`.
`e2e/source-fidelity.spec.ts` checks the actual visual editor and exported bytes.
Run `npx playwright test e2e/source-fidelity.spec.ts --project=chromium --workers=1`.
Keep source, expected and exported files, hashes, path decisions, command, source
identity and raw timings with each report. Core parser timings do not establish
browser edit, save, switch or native performance.

### Mixed-format visual source restoration

Retain these failure risks for issue 572: a paragraph or heading with unchanged
bold, emphasis, link or inline code returns to complete source parsing after an
ordinary letter insertion; a new bracket label resolves to a definition outside
the block; a stale hint accepts bytes from a rejected transaction; and a large
embedded image forces one complete snapshot for each publication.

`src/lib/source-fidelity.ts` patches the changed inline leaf in a mixed paragraph
or heading and keeps the block semantic check. Text whose brackets name a
document definition keeps the whole-document route. `src/lib/source-edit.ts`
defines the shared revision and changed-span contract for the metadata and
persistence lanes. The span stays in editor Markdown coordinates. A consumer
that works on the portable source must map the frontmatter and restoration
boundary, or use a full fallback. A full revision is explicit, not a silent
local span.

`e2e/rich-text-publication.spec.ts` seeds 1 MB and 5 MB notes with an embedded
image and four mixed paragraphs. It appends one letter at the start, middle and
end, then checks the exact exported bytes, the scoped counter, a full counter at
zero and the accepted edit span. It also splits a mixed paragraph with Enter at
240 KB and checks the same bounded route and exact bytes. Run:

```sh
npx playwright test e2e/rich-text-publication.spec.ts --project=chromium --workers=1 --retries=0
```

The case attaches `mixed-<size>mb-publication.json` with the path counters,
stage durations, accepted edits, source sizes and exact-byte result, plus the
expected and actual Markdown. The Chromium, Firefox and WebKit projects run it.
A desktop browser result does not prove physical iPhone or iPad input latency,
installed PWA behavior or a native WebView.

### Large container source restoration

Retain these failure risks for issue #572: a text edit inside one list item or
table cell parses the complete source; a table serializer re-pads every cell and
the byte diff therefore covers the complete table; a stale hint accepts bytes
from a rejected transaction; a changed list marker or table delimiter is treated
as a text leaf; and an accepted baseline clone moves a following node to a wrong
offset.

`src/lib/source-fidelity.ts` bounds the work to the changed container. The first
strategy diffs the changed Markdown bytes and patches one text leaf. When a table
serializer re-pads unchanged cells, the second strategy parses only the changed
container and diffs its tree. Both parse one paragraph or one cell for the
semantic check. A container above 256 KiB keeps the conservative route when its
serializer bytes are not local. An inline code leaf, a reference bracket that
names a document definition, and a change outside one text leaf also keep the
whole-document route.

`src/lib/source-fidelity.test.ts` checks the parser input length for one list and
one table edit. The browser cannot observe the parser input size, so this
isolated resource check stays. Run
`npx vitest run src/lib/source-fidelity.test.ts --maxWorkers=1`.

`e2e/container-source-publication.spec.ts` seeds a 345 KB note above the
large-document confirmation threshold. The note holds a 3,000 item list, a 1,400
row table and one embedded image. The case edits one list item and one table
cell. It checks the scoped counter, a full counter at zero, the exact durable and
exported bytes, the image identity hash, the caret, undo, redo, the
large-document confirmation and the mode switch. Run:

```sh
npx playwright test e2e/container-source-publication.spec.ts --project=chromium --workers=1 --retries=0
npx playwright test e2e/container-source-publication.spec.ts --project=firefox --workers=1 --retries=0
npx playwright test e2e/container-source-publication.spec.ts --project=webkit --workers=1 --retries=0
```

The case keeps `container-source-publication.json` with the route counters, the
stage durations, the caret, the edited spans and the exact-byte result. A
desktop browser result does not prove a physical iPhone or iPad, an installed
PWA or a native WebView.

### Representative editor report

Issue #327 asks for one representative report with raw samples, tail
statistics, long tasks, queue delay, handler duration, frame opportunities and
the next-input delay for each case. Issue #572 asks for the WYSIWYG route
matrix around the same workloads. `e2e/representative-editor-report.spec.ts`
covers both requests on one 36 KB note. The note holds plain and mixed inline
paragraphs near the start, middle and end, a 320 item list, a 140 row table, an
embedded image and a tail sentinel.

The case records these rows:

| Row | Workload |
| --- | --- |
| `plain-start`, `plain-middle`, `plain-end` | Three letters in a plain paragraph. |
| `mixed-start`, `mixed-middle`, `mixed-end` | Three letters in a paragraph with unchanged bold, emphasis, link and inline code. |
| `list-edit` | Three letters inside one item of a large list. |
| `table-edit` | Three letters inside one cell of a large table. |
| `mixed-enter-split` | Enter before a bold run in a mixed paragraph. |
| `slow-key-repeat` | Three keys at 45 ms, then one key after 300, 500, 800 and 1200 ms pauses. |
| `control-no-change` | The same idle interval without a key. |

Each case runs one declared warmup pass and 20 measured passes. The report
keeps every pass in `rawRuns` and pools the measured passes in `cases`. The
warmup pass is excluded from every denominator, percentile and budget. A
three-key case therefore reports 60 input-to-frame samples and 40 next-input
gaps per browser. The Enter row reports 20 samples. The slow repeat reports 140
samples and 120 gaps.

Each metric record has `denominator`, `p50`, `p95`, `max` and a `status`:

- `measured` when at least 20 samples exist.
- `insufficient-samples` when fewer than 20 exist. The report keeps the value
  and does not claim a tail.
- `unsupported` when the engine exposes no such metric. Firefox and WebKit do
  not expose `PerformanceObserver` long tasks or `performance.memory` in this
  case. Chromium reports both where present.

Each row also keeps the queue delay, the dispatch proxy, the second-frame
opportunity, the next-input delay, every product stage with its own start and
end, the `performance.measure` durable stages, every long task, the accepted
edit spans, the coarse fallback reason, the editor snapshot length, the posted
metadata and allocated snapshot character counts, the durable character and
byte length, and the exact-byte result. The posted and allocated counts are
UTF-16 code units. The durable byte count is UTF-8. The route reason names the
changed top-level block for a rejected local restore, for example
`container-list` or `container-table`. It is a coarse class, not the exact
internal predicate.

The report also records the first editor mount in a fresh browser context
(`cold`) and a Source to WYSIWYG switch on the same document (`warm`). Service
workers are blocked. This is a browser cache note, not an installed PWA cache
update.

The case records one negative control: one letter after a test-only 120 ms busy
wait in the input path. The frame metric must show at least 80 ms. This proves
that a deliberate CPU stall is visible. It is not a product timing claim. A
control pass without a key must stay at zero samples, zero route decisions and
zero accepted edits.

Budgets live in `scripts/representative-budgets.json`. The reviewed p95 limits
come from 20 measured passes per case on Linux Chromium, Firefox and WebKit.
The gate applies a 50 percent tolerance to those limits, so ordinary
shared-runner variance passes while a repeated stall fails. A p95 with fewer
than 20 samples fails closed. The case enforces the budgets when the measured
run count reaches the reviewed minimum. `REPRESENTATIVE_SAMPLES` controls the
count and defaults to 20 in CI and 1 locally.

Run one browser at a time:

```sh
REPRESENTATIVE_SAMPLES=20 npx playwright test e2e/representative-editor-report.spec.ts \
  --project=chromium --workers=1 --retries=0 --trace=off
```

Repeat for `firefox` and `webkit`. Keep each
`representative-editor-report.json`, the expected and actual Markdown, the
source revision, command and browser version locally. The report records the
source commit, working diff hash, build mode, prebuilt flag, fixture hash and
browser version. Audit a retained report independently:

```sh
node scripts/representative-audit.mjs \
  --report "$ARTIFACT/representative-editor-report.json"
```

The audit recomputes every aggregate from `rawRuns`. It rejects a forged p95, a
dropped measured pass, a five-sample tail, a wrong export and an over-budget
case. The case checks the scoped route for the plain, mixed, Enter, list and
table rows, a full counter at zero for each of them, exact durable bytes, exact
exported Markdown and the restored source after every Enter undo.

Reviewed baseline on 2026-11-18, Linux, 20 measured passes per case. The values
are nearest-rank p95 input-to-frame milliseconds:

| Case | Chromium 158.0.8127.18 | Firefox 159.0 | WebKit 27.2 |
| --- | ---: | ---: | ---: |
| `plain-start` | 37.2 | 44 | 48 |
| `mixed-start` | 33.6 | 33 | 88 |
| `plain-middle` | 33.8 | 34 | 52 |
| `mixed-middle` | 53.6 | 34 | 40 |
| `plain-end` | 32.3 | 35 | 42 |
| `mixed-end` | 33.5 | 40 | 46 |
| `list-edit` | 32.1 | 44 | 42 |
| `table-edit` | 32.6 | 33 | 46 |
| `mixed-enter-split` | 32.5 | 31 | 51 |
| `slow-key-repeat` | 32.9 | 34 | 41 |

A final-head 20-run confirmation passed every reviewed budget on all three
browsers. The highest p95 was 37 ms. The negative control measured 130 ms to
158 ms, so the 80 ms detection threshold held. The list and table budgets stay
above the earlier whole-document route. They are upper bounds, not targets, and
the bounded route now records its lower values.

The budgets are regression guards, not performance targets. The Chromium,
Firefox and WebKit projects select this case. A frame opportunity is not
compositor paint. These are desktop Playwright results. They do not prove a
physical iOS device, an installed PWA or an optimized native WebView. Those
rows stay **not tested**.

### Shared derived-state edit spans

One accepted edit record feeds the metadata index and the statistics runtime.
The producer publishes the exact changed span of the source that it accepted.
A consumer must not compare the complete previous and next strings to find the
change again.

Retain these failure risks for issue 369:

- A scoped restore can report a span that omits bytes that the image round trip
  or the source-fidelity restore also changed. The producer must validate the
  span with one splice and one string equality before it publishes the record.
  A rejected span keeps the full request.
- A note with inline code, link brackets or image syntax can hide a construct
  that crosses a plain line range. Such a note keeps the complete count. The
  same rule applies to several spans in one job.
- A consumer must accept a span only when its baseline document revision
  matches the base of the record. Any other case keeps the previous diff
  request. A replaced Worker or an evicted metadata baseline needs one
  validated full snapshot.
- A stale result must not replace newer counters or metadata. The existing
  token and revision checks still decide acceptance.
- The producer-side validation is a splice and a string equality, not a search
  for the common prefix and suffix. A complete comparison in a consumer is the
  regression that this workflow detects.

`e2e/derived-state-spans.spec.ts` checks a rendered prose edit, a Source edit at
the start, middle and end, and a structural edit with undo. It records the
source bytes, the delta bytes, every Worker post, the count route and the full
fallback reason. Run:

```sh
E2E_PORT=4319 npx playwright test e2e/derived-state-spans.spec.ts \
  --project=chromium --workers=1 --retries=0 --trace=off
```

Keep `review-reports/i369/*.json` and the screenshot with the command, source
identity, browser version and the exact fixture hash. This Chromium workflow
does not establish native WebView, physical device or 10 MiB evidence. The
5 MiB and 10 MiB rendered cases and the per-Worker byte budget remain open.

### Versioned JSON worker risks

The JSON browser workflows retain these risks: a full parse on the input thread,
unbounded snapshots, stale diagnostics after edits or file changes, a cancelled
action that changes source, lost number or escape tokens, grouped undo, deep input,
invalid large input, and duplicate-key loss. Run the JSON and code editor specs with
one Chromium worker. The JSON profile attaches raw paint samples, fixture hashes,
request and response times, and main-thread long tasks. Chromium attempts a CDP
worker heap measurement. Other engines report an unavailable counter. This profile
does not replace the benchmark gate or native checks.

Run `npx playwright test e2e/json-tools.spec.ts e2e/code-editor.spec.ts --project=chromium --workers=1 --retries=0`.
The standard report retains fixtures, traces on failure, source metadata, and the
`json-worker-profile.json` attachment. Firefox and WebKit include these specs in
their remote project lists. No existing performance budget changes.

The optional schema callback is not exposed by a browser workflow. Isolated JSON
tests retain callback output and exception semantics and check parsed-value reuse.
This bridge cannot move an arbitrary caller closure into a Worker.

The JSON workflow also holds revalidation while an unchanged minify action or an
injected action transport failure replaces it. Both paths must clear Checking,
preserve saved bytes and permit Validate to retry. The formatting workflow checks
a reversed noncollapsed selection and single undo. The JSON offline case uses a
private production-asset server. WebKit stops that origin and proves access fails;
Chromium and Firefox use browser offline emulation. Each case confirms service
worker control, reload, exact formatted bytes and undo, and attaches request and
response evidence. The fixture changes only its test root precache revision and
release marker. This is not native or production-CSP acceptance.

The duplicate/CRLF workflow must not require an unused OPFS file. WebKit rejected
that setup before the required CRLF checks. Keep duplicate keys, saved CRLF bytes,
the download filename and actual exported bytes as exact assertions. A local
rejecting OPFS trap received no calls after removal. A corrupt export kept saved
CRLF text but downloaded LF text and failed the unchanged byte assertion.
Retained local evidence: `<evidence-dir>/issue-314/ci-repro-20261108/result.md`
and its JSON receipts. Three byte-identical archived recovery cases executed;
three duplicate cases did not run. This is mechanism evidence, not CI acceptance.

### Source typewriter centering

Retain these risks for issue 328: a key burst can queue obsolete scroll targets;
an already centered caret can cause a redundant scroll transaction; a disabled or
destroyed extension can dispatch against the old view; wrapped text can change
caret geometry; selection, composition, undo, accessible input and saved bytes
can change while the mode is active.

Run `npx playwright test navigation-stats-scroll.spec.ts editor-input-latency.spec.ts
--grep typewriter --project=chromium --workers=1 --retries=0 --trace=on`.
Keep the standard source metadata, trace, screenshots and attached JSON files.
The performance cases record raw frame intervals, p50, p95, pending frame counts,
center scroll targets and fixture hashes for small, 1 MB and 5 MB notes. Counts
include the CodeMirror measure frame. The probe uses real editor key handlers.
It does not prove physical key repeat, a native IME or screen-reader output.
The existing strict performance budgets stay unchanged.
Run `npx playwright test keyboard-platform.spec.ts --grep typewriter --workers=1`
for the accessible input, synthetic composition, selection, undo and save case.
This spec is in the Chromium, Firefox and WebKit project lists. The navigation
cases also check repeated disable and re-enable, mode exit and a file switch.
Construct `InputEvent` explicitly for a synthetic `beforeinput` history action.
Playwright's generic event driver does not retain `inputType`. The keyboard case
checks the constructor, target, input type and cancellation before it checks redo.
Use `CompositionEvent` for the synthetic composition boundaries. These events do
not reproduce an operating-system input method.

### Inactive editor history risks

History pressure must not remove cursor, selection direction or scroll metadata.
A restored Code editor must use saved selection even without history. Byte totals
must release replaced and deleted entries. Oversized histories must not remove
unsaved text or alter the 400 ms draft save queue. Native history must not retain
old view callbacks, cross file boundaries or survive a different raw source.
Raw BOM and mixed line endings must remain separate from native coordinates.

`e2e/editor-state.spec.ts` drives navigation after 35 file switches and resident
undo/redo with an immediate unsaved switch in Source and Code. It attaches final
text and navigation evidence. Run `npx playwright test e2e/editor-state.spec.ts
--project=chromium --workers=1 --retries=0`. Keep the standard report, source/diff
identity, environment, command and attachments for each run.

The 35-file navigation and 40-file pressure cases are Chromium-only. Firefox and
WebKit keep the retained coordinates in the cache but do not expose the restored
DOM selection after a deferred body mount. The cache unit tests still check the
exact coordinates, and the Chromium workflow checks selection, scroll and bytes.
Do not read a skipped engine as a passing cross-engine result.

`e2e/project-backup.spec.ts` ignores the derived `manifest` index key when it
compares migrated rows. The key is rebuilt on every write and on the version 9
upgrade; document bytes and identifiers remain the compared data.

`src/lib/editor-state.test.ts` retains deterministic byte accounting, independent
LRU and invalid-charge cases. Browser workflows cannot precisely attribute a
replacement or malformed numeric charge to an internal budget. Run
`npx vitest run src/lib/editor-state.test.ts --maxWorkers=1`. These cases do not
replace browser content, selection or history evidence.

`src/lib/editor-history.test.ts` detects undercharged removed text, selection
events, recache resets and unknown retained history effects. A cache estimate is
not browser heap measurement. Unsupported effect providers must refuse inactive
history without scanning or serializing it. Run this file with the cache cases.

`e2e/review-regressions.spec.ts` checks these failures through the application:

- A rename can replace a code or image extension with `.md`. Compare downloaded
  bytes and the filename after reload.
- A note rename can rewrite wiki-like text inside a code file. Compare its export.
- A delayed editor mount can take focus from the filename input. Continue typing
  after the editor loads and check the complete name.
- A new document in another window can remain absent from the library. Check its
  content without a reload and keep the current document selected until the user
  opens the new one.

Run `npx playwright test e2e/review-regressions.spec.ts --project=chromium --workers=1`.
The standard report records the source revision, working diff, environment, and
command. The cases attach exports and screenshots as repeatable evidence.

### Retained closed-document source risks

A closed durable document keeps five source owners: the item body, the document
revision snapshot, the save-queue baseline, the metadata index source and the
metadata Worker baseline. The retained risks are one owner that survives the
close, a body that returns with different bytes, a metadata source that is
re-parsed from the empty placeholder and replaces the tags, an eviction that
drops a pending or failed write, and a pin that does not stop an eviction during
an export. Two more risks apply to the derived metadata: a main-thread projection
cache that counts entries instead of bytes, and an older durable projection that
returns after a hydrated note changes its title.

`e2e/document-memory.spec.ts` reads the local `window.__MDSH_DOCUMENT_MEMORY__`
probe. The probe reports logical characters and UTF-16 bytes per owner, the
lifecycle state, the pending flag, the pin owners, the eviction and rehydration
counters and the Chromium heap values when the browser exposes them. The spec
checks that a durable close releases every owner and that the reopened export
keeps exact bytes. It seeds 12 closed notes of 512 KiB, reloads, and requires
the closed body budget to hold with evicted owners at zero. It also checks a
disk-dirty but durable note: the dirty flag stays and the body is released. A
failed local write keeps its body and its failure until a durable retry
succeeds. A full library export pins every body and releases the pins when the
archive is complete. These sizes are logical counts. They are not heap or RSS
measurements.

The metadata case imports two notes above the closed body budget. It records a
selection and a scroll offset, closes and evicts both notes, then checks that:

- the library filter finds the closed note by its YAML tag and by its title;
- the reopened note shows its own title and the backlink from the other
  evicted note;
- the selection and the scroll offset return after the deferred body hydrates;
- undo in the reopened note changes only that note, and the other note keeps
  its exact bytes; redo restores the accepted bytes;
- after a title edit and a second eviction, the filter finds the new title and
  not the old one.

The projection state cache in `src/lib/draft-metadata.ts` now keeps a measured
UTF-16 byte budget, `DOCUMENT_MEMORY.projectionBytes`. One source larger than the
budget stays so the active note keeps its incremental chain. A rehydrated body
drops the older durable projection, so the next eviction derives it from the
current row.

Run:

```sh
npx playwright test e2e/document-memory.spec.ts --project=chromium --workers=1 --retries=0
```

Keep the attached `document-memory-owners.json`, `document-memory-budget.json`,
`document-memory-disk-dirty.json` and `document-memory-eviction-metadata.json`
with the source revision, the browser version, the command and the fixture
sizes.

### Retained heap plateau over 100 large notes

`e2e/document-memory-plateau.spec.ts` covers the measured heap criterion of
issue 373. It seeds 100 distinct closed notes of 5 MiB of ASCII text through the
application draft hooks. Each iteration opens one note, inserts a marker at the
end, waits for the durable local save, closes the note and waits for the body
eviction. After each close it calls the Chromium DevTools protocol
`HeapProfiler.collectGarbage` and `Runtime.getHeapUsage` and records the used V8
heap. The case attaches every raw sample and the logical owners.

The bounds are explicit: the mean of the last 20 samples may exceed the mean of
samples 10 to 29 by at most 32 MiB, and the least-squares slope after the first
10 samples may be at most 256 KiB per iteration. A leak of one 5 MiB source per
visit adds about 10 MiB of UTF-16 text and crosses both bounds. The case also
requires all 100 notes to be deferred with zero logical owners and at least 100
evictions and 100 rehydrations. A local Chromium run measured a 0.84 MiB window
growth and a 0.01 MiB slope. The result depends on the device, the browser
version and the V8 heap layout. It is a page main-heap result, not Worker heap
or process RSS.

Run:

```sh
npx playwright test e2e/document-memory-plateau.spec.ts --project=chromium --workers=1 --retries=0
```

Keep `document-memory-plateau.json` with the source revision, the browser
version, the command, the seeding method, the bounds, the per-iteration samples
and the final owner counters.

The specs do not cover a physical device, a native WebView, concurrent export
pressure, a Firefox or WebKit heap counter, or process RSS. Physical iPhone and
iPad, Windows WebView2, macOS WKWebView and Linux WebKitGTK memory checks remain
DEVICE_ONLY manual procedures.


`cli/mcp.test.ts` starts the real Node server with temporary filesystem roots.
It checks sensitive symlink targets, ambiguous paths across roots, malformed
JSON-RPC recovery, and notifications. A browser cannot exercise this process or
its filesystem boundary. Run `npx vitest run cli/mcp.test.ts --maxWorkers=1`.
The review evidence in `<evidence-dir>/mcp-review-evidence.json` records the command,
revision, environment, fixture source, hashes, and before-and-after results.

### CLI filesystem boundary risks

`cli/cli-security.test.ts` keeps the access-time identity checks for CLI input
reads and output writes. A browser cannot run the Node CLI. A spawned process
also cannot be paused between the directory walk, a metadata check, an open, a
write, and a rename without a test-only hook. The cases therefore call the
shared helpers with real temporary directories and real symbolic links.

The retained input risks are a leaf file replaced by a symlink, an ancestor
directory replaced by a symlink after the walk, the same swap for a binary
asset, a file that grows past the byte budget, and a relative path that leaves
the approved root. The explicit user-selected symlink case stays supported.
The retained output risks are an absent or existing parent directory replaced
by an outside symlink after approval, a leaf target replaced by a symlink, a
write failure, and an outside sentinel that must stay unchanged.

Node does not expose directory-relative creation (`openat`) to JavaScript. The
writer pins the approved parent identity, checks it before the directory
create, after the create, after the temporary open and before the rename, and
writes bytes only after the post-open check. A swap that moves the temporary
file leaves the outside sentinel intact, and the rename cannot find the random
temporary name.

Directory links run on Unix. Windows file links need an extra privilege, so the
selected-symlink case skips there. Run
`npx vitest run cli/cli-security.test.ts --maxWorkers=1`.
The browser suite cannot detect these races. The installed-package workflow
still checks the normal command workflows.

`cli/text-only.test.ts` keeps the text-only input policy for `inspect`, HTML
export, and Markdown export. A browser cannot run the Node CLI or its real
filesystem boundary. The cases use an ASCII PDF whose bytes are valid UTF-8 and
a PDF with invalid UTF-8 bytes. A PDF extension is a binary document in both
cases. The checks require the same error code, no standard output, and no output
file. They also keep note, text, code, presentation, and ZIP asset behavior.
Run `npx vitest run cli/text-only.test.ts --maxWorkers=1`. The installed-package
suite `scripts/pack-cli.test.mjs` repeats the PDF rejection with the installed
CLI in the CLI package workflow on Linux, Windows, and macOS.

`e2e/binary-review.spec.ts` compares image and PDF bytes after disk copy actions,
library ZIP export, and project ZIP export. Binary copies must stay unlinked.
An oversized restored PDF must produce an export error. `e2e/pdf-viewer.spec.ts`
checks the native browser viewer under the production CSP. Retain fixture PDFs,
downloads, ZIP files, screenshots, and JSON reports. Run both specs with
`npx playwright test e2e/binary-review.spec.ts e2e/pdf-viewer.spec.ts --project=chromium --workers=1`.

### Library ZIP download boundary

Retain these failure risks for the library export: a saved download can be a
different non-ZIP file, empty, or truncated before JSZip parses it. The first
hosted failures in PR641, PR642, PR643 and PR645 were JSZip end-of-central-
directory errors with no retained payload. On a JSZip parse failure only, the
spec emits one compact `[library-zip-boundary]` JSON line and attaches
`binary-library-zip-boundary.json`. The record contains the intended command,
the actual suggested filename, the expected filename classification, the byte
length, the first 8 and last 32 hex bytes, the local header, and the EOCD offset
and end completeness. It does not include the complete binary. Missing values
stay null.

The diagnostic does not preempt JSZip, change a wait, timeout, retry, fixture or
assertion, or replace the original exception. A failure to attach or format the
diagnostic is reported on the console and the original JSZip exception is
rethrown. A wrong filename indicates a wrong command or download. The expected
filename with no local header indicates wrong or empty bytes. The expected
filename with a missing or incomplete EOCD indicates truncation. A complete
boundary with a JSZip failure points to central-directory or parser
investigation. A retry recovery is flaky, not a clean pass.

`downloadBytes` now rejects one download only: the live download whose URL equals
the current `pdf-frame` `src` at event time. Headless Chromium can auto-download
the preview iframe blob as a UUID-named PDF before the intended export. The
predicate keeps the native wait deadline and event order. It does not filter by
MIME, filename suffix, byte length or the PDF type. A different PDF, including
the intended `review.pdf` save-as export, remains visible to the original
assertions.

The controls use real browser events. A preview-only case makes one UUID PDF
download and the predicate rejects it; no export succeeds. A non-preview PDF
save-as produces `review.pdf`, the predicate accepts it, and JSZip still rejects
its bytes, so the original ZIP and filename assertions remain effective. These
are helper-contract controls, not product regression claims.

Run the real library and PDF save-as cases with one worker and no retries:

```sh
E2E_PORT=4227 npx playwright test e2e/binary-review.spec.ts \
  --project=chromium --project=firefox --project=webkit --workers=1 --retries=0 \
  --grep 'library ZIP preserves|save-as preserves review.pdf bytes'
```

PDF save-to-disk is a Chromium-only control in this file. Firefox and WebKit
have no routed save-to-disk control, so a broad grep that includes it fails at
`getByTestId('save-to-disk')` before any download. That is an unrelated routed-
control limit, not an export or predicate regression.

The zero, truncated and non-ZIP boundary checks are test-only evidence controls.
They prove the boundary fields and the preserved JSZip error. They are not product
RED, a hosted reproduction, or proof that the export is corrupt. The hosted
failure artifact remains unavailable, so the old hosted incident is not
retroactively clean. The local pre-repair run produced a 39-byte UUID PDF; the
repair ignores only that exact preview URL. Native and physical-device checks
remain separate.

The native Git tests use real repositories. They check executable filters,
included configuration, parent-repository confinement, literal diff paths, and
unstage before the first commit. Check unchanged index and working-tree bytes.
The commit cases capture the staged tree and repository identity, then add a
staged file, restage a file, move HEAD, or switch branch before the commit. A
rejection must leave HEAD, the index and the committed tree unchanged. The
initial commit must create exactly the captured tree. A browser cannot inspect
native subprocesses or the Git index. Run
`cargo test --manifest-path src-tauri/Cargo.toml git::tests`. The shell marker case
runs on Unix. Keep the command, source hash, environment, fixtures, and Cargo output.
Unused global and system LFS settings must permit ordinary Git workflows.
Each child command disables executable drivers and requires conversion success.
Git must reject a conversion that needs a disabled driver. Log and cached diff
can read stored objects without conversion. Check conditional includes, attribute
macros, index fallback, info attributes, global attributes, and directory paths.
Compare index and disk bytes after rejected staging. Use separate child
environments for global and system LFS settings. Do not change environment
variables inside parallel tests. Evidence is in `<evidence-dir>/git-ci-fix/`.

Native AI tests bind keys to canonical endpoints, reject caller-selected key IDs,
and check that pending HTTP requests yield. They use an in-memory secret store
and loopback servers with synthetic keys. Browser tests cannot execute this Rust
boundary. The retained cancellation risks are a cancel that arrives before the
command registers, a connection that stays open during headers or a streaming
body, a stalled response that reaches the full timeout, a second window that
cancels another request, a request that stays registered after completion, and
later requests that fail after one cancellation. A loopback server holds the
response and records the request arrival. Each case checks the stable
`cancelled` code, a measured bound below the request timeout, and no secret or
prompt text in the error. Run
`cargo test --manifest-path src-tauri/Cargo.toml ai::tests` and
`cargo test --manifest-path src-tauri/Cargo.toml vault::tests`. The frontend
`AbortSignal` still needs a Desktop panel check. Keep the report in
`<evidence-dir>/ai-review-cargo-final-evidence.json`. Old host-only entries require key re-entry.

### Linux vault tests against a real Secret Service

The Linux vault stores provider keys through the Secret Service D-Bus API. A
browser workflow cannot observe the stored form of an item, so
`src-tauri/src/vault/linux.rs` keeps isolated tests for these risks: an item
must keep the attributes and the label that released versions stored, a legacy
item without a target attribute must stay reachable, a save must replace in
place, two matching items must give an error and no silent choice, and an absent
entry must read as absent. The tests are ignored by default because they need a
real Secret Service. They do not observe the session
encryption: to check it, record the private bus with `dbus-monitor`, and confirm
that `OpenSession` uses `dh-ietf1024-sha256-aes128-cbc-pkcs7` and that the
capture does not contain the secret.

Run them on a Linux machine with `gnome-keyring-daemon` and `dbus-run-session`.
The command starts a private bus and gives the daemon temporary directories, so
it never touches the keyring of the user:

```sh
dbus-run-session -- bash -c 'd=$(mktemp -d); echo -n test | env HOME="$d" XDG_DATA_HOME="$d" XDG_RUNTIME_DIR="$d" gnome-keyring-daemon --unlock --components=secrets > /dev/null; cargo test --manifest-path src-tauri/Cargo.toml --locked vault::linux::tests -- --ignored'
```

Keep the command, the source revision, and the Cargo output with the run. No CI
job runs these tests: the native-smoke Linux leg does not install
`gnome-keyring`, and no workflow adds that package for this test. The tests
still compile in CI, because the Desktop workflow builds the test target.

Web provider redirects are refused before the approved prompt can move to a new
origin. `e2e/ai-patches.spec.ts` starts two real loopback HTTPS origins with a
short-lived self-signed certificate generated by `openssl` at test start and
`ignoreHTTPSErrors`. The private key stays in a temporary directory and is never
committed. Origin A
answers 307 to origin B, and B records every request body. The case fails when B
receives the canary context and passes when the Web adapter refuses the redirect
with a redacted error. `src/lib/ai/openai-compatible.test.ts` checks the
`redirect: 'error'` option on chat and model discovery and checks that a
redirect-style fetch failure does not echo the token or prompt. Run
`npx vitest run src/lib/ai/openai-compatible.test.ts --maxWorkers=1` and
`npx playwright test e2e/ai-patches.spec.ts --project=chromium --workers=1 --retries=0 --grep 'provider redirect'`.
The browser case does not prove external provider behavior or every redirect
status. Native parity comes from the existing `redirect::Policy::none()` client.

Backup boundary tests check forged grants, persisted grants, replaced roots,
symlink confinement, and retention. Browser tests cannot inspect native directory
handles. Run `cargo test --manifest-path src-tauri/Cargo.toml backup::tests --lib`.
Run `node scripts/verify-desktop-backup-scheduler.mjs` for remaining delays,
overdue startup, opt-in, concurrent disable, and retry behavior. Its JSON report
records the command, revision, source diff, environment, fixtures, and results in
`test-results/backup-scheduler.json`. The native smoke checks picker grants
and denied renderer paths through real IPC.
Close fixture directory handles before cleanup. Windows refuses to remove a
directory while these handles remain open.
An enabled schedule without a previous successful snapshot must run at startup.
Otherwise, repeated sessions shorter than the interval can prevent its first backup.

`src/lib/components/DesktopBackupPanel.component.test.ts` retains the snapshot
list and preview identity risks. A late list must not replace the rows of a new
backup folder. A late rejection must not show an error for the old folder. A
preview must read the exact root and filename that the row displayed. The test
also covers A to B to A changes, the same filename with different bytes, a
missing file, and panel unmount. The Web edition does not load this panel, so
the browser suite cannot mount it. These cases replace the native bridge and
use deferred list and read promises. Run
`npx vitest run src/lib/components/DesktopBackupPanel.component.test.ts --maxWorkers=1`.
The cases do not replace the native picker, grant confinement, or scheduler
checks above.

## Bounded backup and archive work

Backup collection can hold the complete corpus. The retained risks are a
second Base64 corpus, a second complete JSON string, a re-decode of bytes that
this build just generated, one long main-thread task, a cancellation that only
rejects the outer promise, and success or partial output after a failure or a
cancellation.

The policy is in `src/lib/services/backup.ts`, in the lazy backup module. A
page reads at most 32 rows and yields between pages. One raw project asset is
converted and released at a time. Serialized JSON is kept in chunks of at most
512 KiB. A cancel is checked at every page and every chunk. The key order of
each store is captured once, so a concurrent insert or delete cannot shift a
later page. Generated asset byte lengths come from the IndexedDB row, so the
generated path does not decode its own Base64. Imported backups still take the
complete hostile-input validation in `validateBackupValue`.

`e2e/backup-export-bounds.spec.ts` seeds a supported corpus directly in
IndexedDB and runs the real Settings export. It records the pipeline counters,
every long-task duration, typing during the export, the exact downloaded bytes,
and a cancellation that must publish no file. The default corpus is 16 MiB;
set `MDSH_BACKUP_CORPUS_MIB` for a larger supported local corpus. A 64 MiB text
corpus exceeds the 64 MiB backup text limit after JSON and line-ending escaping.
A separate case seeds that corpus, starts the export, and checks the failure
notice, no download and no completed pipeline run. Two more cases cancel a
library ZIP and a documentation site ZIP. A throwing JSZip update callback stops
the stream and rejects the promise, so compression does not continue after the
cancel. `buildProjectZip` takes the same signal and progress options and keeps
the exact entry bytes.

A fifth case runs the encrypted Settings export and reads the AES-GCM envelope.
It records the collection, encoding and encryption phases, the contiguous
plaintext copy that AES-GCM needs, the ciphertext length and the long tasks. A
sixth case measures the library ZIP, the project ZIP and the documentation site
ZIP with local `mdsh:export-profile` performance measures. The library and
project ZIPs separate planning from compression and output. The documentation
site separates planning, rendering, entry assembly and compression. Each lazy
module publishes its own measures, so the shared graph and the precache entry
count stay unchanged. The case reads the measure detail to group each phase by
operation.

```sh
E2E_PORT=4411 npx playwright test e2e/backup-export-bounds.spec.ts \
  --project=chromium --workers=1 --retries=0
```

Keep the JSON and HTML reports, `backup-export-bounds.json`,
`backup-cancellation.json`, `library-zip-cancellation.json`,
`docs-site-cancellation.json`, `encrypted-backup-profile.json`,
`archive-phase-profiles.json`, the downloaded backup, `selection.zip` and
`docs-site.zip` with the source revision, command and browser version. The
asserted budgets are one long task of at most 250 ms and one raw asset row at a
time. The test-only
`__MDSH_EXPORT_PIPELINE_DELAY_MS__` value makes the yield points observable; it
does not change production behavior. Engine long-task entries and
`performance` values are local Chromium evidence.

This profile does not prove native WebView behavior, a physical device, real
memory pressure or the installed PWA lifecycle. The scheduled desktop snapshot
uses the same bounded collection, but its native schedule and IPC path need a
Desktop client run. A cancelled project export uses the same archive options,
but its native save dialog and the Desktop client still need a separate run.

`e2e/capture-snippets-review.spec.ts` checks snippet updates across windows.
Desktop-edition cases also check first-mount templates, duplicate and concurrent
saves, and failed writes that retain capture input. Set `CAPTURE_REVIEW_DESKTOP=1`
with a Desktop server for those cases. The native-command fixture does not prove
the operating-system shortcut or native window lifecycle. Native smoke covers
those paths. Each browser case retains source metadata, fixtures, and screenshots.
The PDF viewer case uses full Chromium headless mode because the headless shell
does not include the PDF viewer.

`e2e/capture-template-race.spec.ts` holds delivery of a real IndexedDB template
read while the user types. The draft and focus must stay in the content field
after delivery. Run the Desktop build and the Chromium case with:

```sh
CAPTURE_REVIEW_DESKTOP=1 npx playwright test --config=playwright.capture.config.ts e2e/capture-template-race.spec.ts --project=chromium --workers=1 --retries=0
```

Keep the JSON and HTML reports, `capture-template-race.json`, source revision,
working diff, browser version and command. The native bridge is simulated. This
case does not prove native window lifecycle or physical WebView behavior. A
negative control that removes the post-read guards must replace the draft and
fail the content assertion. The regular Web build skips this Desktop-only case.

`e2e/capture-template-aba.spec.ts` holds three real template reads during an A,
B, A selection sequence. The first A and B results must not fill the form. The
last A result must fill it. Run:

```sh
CAPTURE_REVIEW_DESKTOP=1 npx playwright test --config=playwright.capture.config.ts e2e/capture-template-aba.spec.ts --project=chromium --workers=1 --retries=0
```

Keep `capture-template-aba.json` with the standard reports and source identity.
Removing the request check after the template read must make the first A result
fill the form and fail the empty-body assertion. The native bridge is simulated.

The Quick Capture key handler must not cancel or save during IME composition.
The retained risks are an Escape that closes the window while it dismisses a
candidate list, a Ctrl/Cmd+Enter save before the composition commits, a legacy
key code 229 event, a lost draft, a moved caret, duplicate input and a lost
focus. The Web edition does not mount this component. A Desktop-edition browser
build can mount it with a native bridge fixture.
`QuickCapture.component.test.ts` replaces the native window bridge and the
stores. It dispatches composition and
legacy key code sequences, then checks the normal Escape and Ctrl+Enter paths,
the draft text, the focus and the call counts. Run
`npx vitest run src/lib/components/QuickCapture.component.test.ts --maxWorkers=1`.
The Desktop browser case in `e2e/capture-snippets-review.spec.ts` also checks the
draft, the caret range, the focus, the input event count, the composition
start and end counts, the default prevention of each composing key, the saved
snippet count, the hide requests and the reset event that a re-shown window
sends. It uses a fixture for the native window bridge. The default Web suite
skips this Desktop case. To repeat it, create the ignored configuration below
and run the command. Keep the JSON report and its attachments.

```sh
mkdir -p review-reports
cat > review-reports/capture-ime.config.ts <<'EOF'
import { defineConfig } from '@playwright/test';
import base from '../playwright.config';

const { webServer: _webServer, ...rest } = base;

export default defineConfig(rest, {
  testDir: '../e2e',
  webServer: {
    command: 'npm run build:desktop && npm run preview -- --host 127.0.0.1 --port 4405 --strictPort',
    env: { VITE_SOURCE_FIDELITY_METRICS: '1' },
    url: 'http://127.0.0.1:4405',
    reuseExistingServer: false,
    timeout: 120000
  },
  use: { baseURL: 'http://127.0.0.1:4405' }
});
EOF
CAPTURE_REVIEW_DESKTOP=1 CI=1 xvfb-run -a npx playwright test \
  --config=review-reports/capture-ime.config.ts --project=chromium \
  --workers=1 --retries=0 --grep 'keeps the capture draft during composing shortcuts'
```
Synthetic composition events do not prove a physical IME, Windows WebView2,
macOS WKWebView or Linux WebKitGTK behavior. Use this manual procedure and keep
the recorded values:

1. Build the Desktop edition. Start the Windows x64 build in WebView2, the macOS
   Apple Silicon build in WKWebView, and the Linux x64 build in WebKitGTK when
   that runtime is available.
2. Enable a Japanese, Chinese or Korean IME.
3. Open Quick Capture from its global shortcut. Type several characters, then
   start a composition in the content field.
4. Press Escape during the composition. Record whether the candidate list
   closes, whether the capture window stays visible, and whether the draft
   remains.
5. Start a new composition and press Ctrl+Enter on Windows or Linux, or
   Cmd+Enter on macOS. Record whether a snippet is saved before the commit.
6. Commit the composition. Press Ctrl/Cmd+Enter outside composition. The
   window must hide and must save exactly one snippet with the committed text.
   Open Quick Capture again and confirm that the form is empty. Press Escape
   outside composition. The window must hide, and the draft must not return.
7. Record the OS version, the WebView version, the IME name, the window
   visibility, the saved snippet count, the `isComposing` and key code values,
   and the focus target at each step.

### Dialog Enter and composition closeout evidence

The shared prompt must not confirm when a user activates Cancel or Close with
Enter. The retained risks are an ancestor Enter handler that suppresses the
focused button, a second confirmation from bubbling, a Space activation that no
longer cancels, and a cancellation that still writes a durable row. The snippets
and search overlays must also keep their form and focus when an IME owns Escape,
and a nested confirmation must close alone.

`e2e/prompt-keyboard.spec.ts` checks the input, Cancel, Close and Confirm paths
with a real project row as the durable result. It also cancels a rename prompt
and checks the unchanged active name. `e2e/ime-dialogs.spec.ts` checks the five
listed overlays, the legacy key code 229 path, the retained snippet text and
focus, the restored Search focus, Enter activation after composition, Arrow
navigation and the nested confirmation order. Run:

```sh
E2E_PORT=4616 npx playwright test e2e/prompt-keyboard.spec.ts e2e/ime-dialogs.spec.ts \
  --project=chromium --workers=1 --retries=0
```

Keep the JSON and HTML reports, the attached JSON files, the screenshots and the
source identity locally. These cases send synthetic keyboard events. They do not
prove a physical IME, an external iPad keyboard, VoiceOver output, Windows
WebView2, macOS WKWebView or Linux WebKitGTK behavior. Those rows need the
manual procedure in the issue record.

The PDF case checks the native viewer, page count, rendered thumbnail pixels, and
exact fixture text before and after reload. It also compares the downloaded bytes.
Keep `frame-src blob:` and `object-src 'none'` in the production CSP.
A blob URL alone does not prove that the PDF rendered. If Chromium changes its
viewer API, inspect a rendered PDF before changing the assertions.

`e2e/cross-window-review.spec.ts` checks two overlapping draft changes. A later
write must replace an earlier read that waits for disk-link lookup. A removal must
invalidate that read, even when the draft is not yet in the receiving window.
The fixture holds a real transaction on `mdsh-fs.handles`. A second window commits
the changes in `mdsh` and sends BroadcastChannel notifications. The cases compare
visible content, the active document, and the persisted row after transaction release.
Run `npx playwright test e2e/cross-window-review.spec.ts --project=chromium --workers=1`.
Keep `sync-evidence.json`, the screenshot, trace, and source metadata with the report.
Both cases failed before the correction and passed in the development check.
The reports are in `<evidence-dir>/cross-window-review-red/` and
`<evidence-dir>/cross-window-review-green/`. The production suite checks them again.

## Durable draft projection risks

The durable `manifest` and `metadata` index keys are a pure function of the
source, the name, the kind, the project location and the binary payload. A save
can reuse the previous projection only when the accepted edit chain composes to
one range that ends at the published source and touches plain body lines. The
retained risks are a wrong change range, a frontmatter or heading change inside
a line that looks plain, a wiki target change, a project byte count that
drifts, a value kept after a rename or a location change, and a reuse decision
based on the 32-bit fingerprint alone.

The metadata index records the accepted editor spans. The shared updating hook,
installed with the durable draft library, composes the chain prefix that ends at
the source of the write and checks it against that exact source. It reuses the
previous projection only when the source, name, kind, project location and
binary payload match. The metadata key carries the fingerprint state, so the
first save after a boot seeds the path from the durable row without a second
scan. A single-range edit replaces the line contributions and the UTF-8 byte
delta. A portable source span is usable only for the last record of a chain,
because its inserted text comes from the published source. Every other case
keeps the complete path: several ranges, an import or a restore, a worker
fallback, a name or kind change and a damaged key. The metadata key version
moved to 3 and the backfill rewrites older rows. The manifest and metadata
hooks stay out of the boot bundle. The library installs the creating and
updating hooks before it opens the database, so every application write sees
them.

`e2e/draft-projection-performance.spec.ts` seeds 1 MiB and 4 MiB notes with 0
and 4 images. It applies one-character plain edits, a structural control edit,
undo and redo, and an immediate close. The instrumented build reports
`mdsh:draft-metadata` and `mdsh:draft-manifest` with a `mode` and the scanned
byte count. The test-build seam `__MDSH_PROJECTION_PROBE__` recomputes the
complete key from the durable row, and each case compares that key with the
durable key. The control case proves that a structural edit still reads the
whole source.

Run:

```sh
npx playwright test e2e/draft-projection-performance.spec.ts \
  --project=chromium --workers=1 --retries=0
```

Keep the JSON attachments, the raw measures, the fixture sizes, the recomputed
equality result, the browser version, the source revision and the command. The
plain edit must report a small scan and the control edit must report the full
source. The measures are local Chromium function timings. They do not measure
browser typing, IndexedDB latency, a native WebView, an installed PWA or a
physical display.

## Browser download object URL risks

A browser reads an object URL after the click task returns. WebKit fails a
download when the URL is revoked in that same task (WebKit bug 211234). The
retained risks are a revocation before the browser has consumed the bytes, a
second consecutive download that loses the URL of the first download, a failed
click that leaves the URL allocated, and a large ZIP or image blob that stays
reachable without a bound.

`e2e/export-download-lifetime.spec.ts` instruments `URL.createObjectURL`,
`URL.revokeObjectURL` and `HTMLAnchorElement.prototype.click` before the
application starts. It downloads Markdown three times, a library ZIP and an
image above one MiB. It compares bytes and SHA-256 digests, checks that each
URL is not revoked within one second of its click, checks that each URL is
revoked within the bound, and checks that a failed click still revokes. The
spec is in the Chromium, Firefox and WebKit projects. A download filename is
browser and platform specific: the checks compare bytes and do not require one
ZIP or binary filename from another engine. Native Tauri save and cancellation
are not part of this browser case; the isolated export tests keep that path.

Run `npx playwright test e2e/export-download-lifetime.spec.ts --project=chromium --workers=1 --retries=0`
and repeat with `--project=firefox` and `--project=webkit`.

## Edition and hosting checks

### Installed iOS and iPadOS chrome

The viewport uses `viewport-fit=cover`. The shared shell resolves the platform
`env(safe-area-inset-*)` values once and applies them to the persistent toolbar,
editor and status bar. The fixed mobile drawer applies the same values at the
viewport boundary. Other fixed surfaces that render outside the padded shell
apply the same values at their own anchored edge, with the earlier gap added to
the inset. WebKit deprecated the `black-translucent` status-bar mode; the
document must not request `apple-mobile-web-app-status-bar-style`.

`e2e/safe-area.spec.ts` overrides the resolved custom properties to simulate a
notched device and checks the toolbar, drawer and status bar against the
simulated box. It also checks fixed surfaces that render against the
viewport, not the padded shell: the storage recovery banner, the focus-mode exit
control and the undo toast. The export spinner and the import report use the same
utilities. Each surface keeps its earlier gap when an inset is zero. A
custom-property override does not reproduce WebKit installation geometry: some
iOS releases inset the web content before `env()` is resolved, and a fresh
install can report different values than an older install. The browser suite
cannot replace the device checks below.

Run:

```sh
npx playwright test e2e/safe-area.spec.ts --project=chromium --workers=1 --retries=0
npx playwright test e2e/safe-area.spec.ts --project=mobile-chromium --workers=1 --retries=0
```

On a notched iPhone, record the device model, iOS version, install date,
orientation, `innerHeight`, `visualViewport` values and each
`env(safe-area-inset-*)` value in Safari tab and Home Screen mode. Repeat on an
iPad in portrait, landscape and two window widths. Check the toolbar actions,
drawer controls, editor area and save status. Reinstall the Home Screen app once
to compare a fresh install with the earlier one. Keep the screenshots and
measurements with the report. A Chromium viewport emulation is not a device test.

### Retained hosting failure risks

Record these risks before changes to the deployment workflow or production checks:

- Removal of a publisher can leave a public origin on an old build while the
  other origin continues to update.
- A missing or stale `edition.json` can hide the deployed source revision.
  A matching version alone cannot identify the source commit.
- A successful upload or a recorded SHA can hide stale public HTML and assets.
  Verify the normal public URLs after deployment.
- A GitHub Pages custom domain can redirect the fallback to the mirror and remove
  its independence.
- Missing Cloudflare credentials can silently skip the mirror deployment unless
  the deployment fails explicitly.
- A wrong base path can produce a blank offline shell or an empty precache.
- A manifest identity that resolves to the shared origin root can collide with
  another installed project application. Check the emitted `id` at each base
  path, not only the source manifest.
- A service worker with the wrong scope can lose deep-link refresh and offline
  first use. An old worker can also keep stale application assets.
- An absolute asset URL can work on one host and fail on the other.
- A Desktop-only module can enter the Web bundle or precache.
- An update can reload before a draft reaches IndexedDB.
- A daily check can report repair too early after it starts a deployment.
  Keep the detection run failed. A separate post-deployment check confirms repair.
- A metadata check alone cannot prove startup, saved edits, or offline use.
- Cloudflare can inject Web Analytics outside the EU even when Pages project
  analytics are disabled. The HTML digest check must detect this change.
  `static/_headers` prevents proxy transformations with `no-transform`.
- A first public install fetches hundreds of precache files in sequence. Allow
  90 seconds for **Ready offline**. A download still in progress at 45 seconds
  is not proof of an offline failure. Keep network traces when this check fails.

### Local hosting checks

Cloudflare Pages and GitHub Pages publish DeckMark Web as independent sites. Check
DeckMark Web and DeckMark Desktop as different editions. A browser result does not
replace a native Desktop check, and a native result does not replace a browser result.

The deployment workflow builds the root path for Cloudflare Pages and
`/deckmark` for GitHub Pages. Both must produce a usable PWA with the correct
service worker scope. `deploy` and `deploy-cloudflare` publish in parallel after
the correctness, build, E2E and Lighthouse gates. The final `verify-public` job then checks
both origins, so one stale origin fails the run.

Build and serve the project-site path:

```sh
npm run preview:pages
```

Build and serve the root path:

```sh
BASE_PATH='' npm run build
npm run preview -- --host 127.0.0.1 --port 4893 --strictPort
```

Run these checks in a fresh browser profile for each base path:

1. Open the served URL and wait for **Ready offline**.
2. Disable the network, reload a deep link, and create a note from the cached shell.
3. Reload the note and confirm that its content remains in IndexedDB.
4. Deploy a new build, save a draft, and apply the update. Confirm that the draft
   reaches IndexedDB before the page reloads.
5. Confirm that application assets and the service worker use the same base path.
6. Confirm that no Desktop-only native module appears in the Web build or precache.
7. Read the served manifest. Its effective `id` must be `/` for the root build
   and `/deckmark/` for the project build. Its effective `start_url` and `scope`
   must match the same app root. The two IDs must differ.

`e2e/pwa.spec.ts` checks the emitted artifact for one build at a time. Set
`E2E_STATIC_PREVIEW=1` so the server reads `build/` directly. Vite preview
resolves `manifest.webmanifest` from `static/`, so it cannot prove the emitted
identity. Run the two base paths separately:

```sh
E2E_STATIC_PREVIEW=1 BASE_PATH='' npx playwright test e2e/pwa.spec.ts --project=chromium --workers=1 --retries=0
E2E_STATIC_PREVIEW=1 BASE_PATH=/deckmark npx playwright test e2e/pwa.spec.ts --project=chromium --workers=1 --retries=0
```

The case reads the served manifest and `build/manifest.webmanifest`, resolves
`id`, `start_url` and `scope` through the manifest URL, reads the identity twice,
and checks the service worker scope. The offline case writes and exports a note
from the active base path. The update case rewrites the real service worker for
that base path. `scripts/manifest-id.test.mjs` keeps the build emitter contract
for both bases. The production suite repeats the manifest and worker scope
checks on both public origins.

A published identity change also needs the reinstall check in
[EDITIONS.md](EDITIONS.md#hosting-and-downloads). An installed copy with the
earlier identity can remain separate; browser storage is origin-local and must
keep the drafts.

Confirm HTTPS and an independent app at each origin. The GitHub Pages URL must
not redirect to the Cloudflare site. Keep the existing DNS setup and leave the
GitHub Pages custom domain empty. Each origin has separate browser storage and
a separate service worker. A local preview cannot establish a production result.

Keep the command, source revision, browser version, base path, domain state, and
results in the run artifact. The browser suite still produces the standard
`playwright-report/index.html` and `test-results/results.json` files.

### Public production checks

Run the standalone production suite from the checkout of the expected deployment:

```sh
EXPECTED_SHA=$(git rev-parse HEAD) npx playwright test --config=playwright.production.config.ts
```

This configuration checks live sites without a local build or preview server:

| Playwright project | Normal public URL | Expected base path |
| --- | --- | --- |
| `github-pages` | `https://thomascrouzet.github.io/deckmark/` | `/deckmark` |
| `cloudflare-pages` | `https://www.deckmark.dev/` | Empty string for the root |

For each project, verify these observable results:

1. The normal public URL opens the app on the expected origin and path.
2. `edition.json` reports DeckMark Web, `sourceSha` equal to `EXPECTED_SHA`, the
   checkout's package version, and the expected base path.
   The served HTML must match the manifest's `htmlSha256` digest.
3. The app starts in a fresh browser context and accepts a note edit.
4. The edit remains after the save completes and the page reloads.
5. After **Ready offline**, the app reloads without the network and retains the edit.

Missing metadata, an old source SHA, or a wrong version or base path fails the
check. Check normal public URLs, not only a deployment preview or a URL with a
cache-bypass query. A metadata match alone does not prove that the app works.

For local runs, keep `production-report/` and `production-results/`, including
failed runs. Retain the command, expected and observed source revisions,
environment, browser version, public URLs, fixture content, results and browser
evidence. These files must permit another maintainer to repeat the same checks.
Hosted CI creates these files on its runner without uploading them. They are
temporary and are lost when the runner VM is destroyed. (Only the E2E shard and
the Desktop benchmark and smoke jobs upload failure diagnostics; see the CI
evidence sections below.)

### Daily drift detection and repair

The daily check compares both public origins with the expected source revision.
A missing or stale deployment starts `.github/workflows/deploy.yml` through a
workflow dispatch. The repair uses the same build, E2E, and Lighthouse gates as
a normal deployment. Cloudflare Pages project `deckmark` receives the tested
root artifact. Missing `CLOUDFLARE_ACCOUNT_ID` or `CLOUDFLARE_API_TOKEN` fails the
deployment instead of skipping the mirror.

The detection run remains failed and reports that it requested repair. Keep the
observed public metadata and the repair message with that run. A successful
dispatch, an upload, or a saved SHA record is not proof of repair. Only the
post-deployment production browser checks can confirm that both public sites
serve the expected source and pass the startup, edit, and offline checks.

See [EDITIONS.md](EDITIONS.md#hosting-and-downloads) for the hosting contract and
[DEVELOPMENT.md](DEVELOPMENT.md#web-publishing) for the maintainer steps.

## Dialog visual viewport risks

The search, command, settings, library and comments dialogs use a fixed overlay.
A fixed overlay follows the layout viewport, so an on-screen keyboard, browser
chrome or pinch zoom can hide the focused field or the close control. The
retained risks are a lost query or selection after a viewport change, a dialog
that leaves the visible region, a close control that is not reachable, and a
changed desktop layout when no keyboard is present.

`src/lib/a11y/focusTrap.ts` exports the `visualViewportPanel` action that keeps
the overlay inside the visual viewport.
It applies only when the visual viewport is smaller than the layout viewport or
moves from the top. It restores the CSS defaults when the viewport is unchanged.
The action sets the overlay top and height and a panel maximum height from the
visible height and the overlay padding. The action accepts an optional panel
selector. The shared `.mdsh-dialog-panel` class is the default. The Comments
dialog passes `.comments-panel` because its scoped styles keep the compact panel
shape.

`e2e/dialog-visual-viewport.spec.ts` replaces `window.visualViewport` before the
application starts and moves or shrinks it for all five dialogs. It checks the
dialog panel, the focused field, a search result, the first command, the close
control, the query, the input selection and the dialog scroll. It also checks
focus containment, the background inert state, the comment submit action and a
normal viewport that keeps the CSS defaults. This is a simulation and does not
prove a physical iOS keyboard, Safari viewport panning, VoiceOver output or a
native WebView.

Run:

```sh
npx playwright test e2e/dialog-visual-viewport.spec.ts --project=chromium --workers=1 --retries=0
npx playwright test e2e/dialog-visual-viewport.spec.ts --project=firefox --workers=1 --retries=0
npx playwright test e2e/dialog-visual-viewport.spec.ts --project=webkit --workers=1 --retries=0
```

Keep `visual-viewport-dialogs.json` and `visual-viewport-comments.json` with the
source revision, browser version, command and the viewport cases. Physical
iPhone Safari in tab and PWA mode, and iPad Safari in portrait and landscape,
remain required evidence.

## Presentation inspector width risks

The presentation Properties inspector uses a 252 px side panel above an 800 px
container width and an absolute overlay below it. The retained risks are:

- A default open state read from the outer window width while the files sidebar
  holds part of that width.
- A stale open state after an orientation or window change.
- A reopen after the user closed the panel.
- A lost focus when the panel closes.
- An overlay without a reachable dismiss control.
- A changed selected object.
- An essential toolbar control hidden by the overlay.
- A viewport change that turns the desktop sidebar into a drawer.

`SlideEditor.svelte` reads the actual presentation container width with a
`ResizeObserver`. The automatic state follows the 800 px breakpoint. A manual
toggle sets an explicit open or closed preference that later resizes keep. An
automatic close moves focus to the Properties toggle when the panel held focus.
An explicit dismiss also returns focus to the toggle.

`e2e/presentation-inspector-width.spec.ts` keeps the original live resize case.
It also checks these cases:

1. A deck starts at a 960 px viewport with the files sidebar closed. The editor
   is wider than 800 px and the inspector opens. Opening the sidebar narrows the
   editor below 800 px and closes the inspector. Closing the sidebar reopens it.
2. A narrow editor opens the inspector as an overlay. The case adds and selects
   a text object. It checks the Close control and the add text, export, notes,
   present and properties controls as real hit targets. It checks that the
   overlay stays inside the editor. It resizes to a 1500 px viewport, then to a
   720 px viewport where the sidebar collapses to a closed drawer. It checks
   that the selected object, the selection status and the focus stay stable. An
   explicit Close returns focus to the toggle, keeps the object selected and
   makes the canvas a hit target again.
3. A wide editor has a selected text object and focus on the inspector Close
   button. A resize closes the automatic inspector. Focus moves to Properties
   and the same object stays selected. The case sets focus directly; it does not
   prove keyboard traversal into the inspector.

These cases resize without a reload. They attach JSON and screenshots. The JSON
records the source revision and tree, the working diff hash, the environment,
the viewport, the editor and inspector boxes, the sidebar state, the toggle
state, the selected object and the focused element.

The cases use desktop Chromium viewport simulation. They do not prove physical
iPad portrait or landscape, iPad Stage Manager windows, the native 720 px
minimum window, browser or platform zoom, Tauri WebView layout, touch input or
presentation playback.

Run `npx playwright test e2e/presentation-inspector-width.spec.ts --project=chromium --workers=1 --retries=0`.

## Note scroll shortcut scope

The Alt+Home and Alt+End note shortcuts listen on `window`. The retained risks
are a scroll of an inert note while a dialog is open, a consumed key that
belongs to a foreground control, a scroll of a short note with no scroll target,
a stale scroller after a mode or file switch, and a scroll during IME
composition.

`ScrollNav.svelte` resolves the live scroller on each keydown. It ignores an
event that is already prevented, a composition event, a repeat, a target in an
inert subtree, an open modal dialog, and an editable field outside the active
note. It also ignores a note without a scroll range. The pointer and touch
buttons stay available when the note is scrollable.

`e2e/scroll-nav-scope.spec.ts` checks both boundaries in a long note, then the
same keys with Settings open, with an outside field focused, during a synthetic
composition, and in a short note. It records `defaultPrevented` and the scroller
position. A second case checks the keyboard in Edit and Read and the pointer
buttons in Read. A third case checks a long note after a mode switch, a short
second note after a file switch, an orientation change and a presentation
workspace switch, then the same note again. A fourth case sends Alt+End in the
first frame that shows the long note after a file switch. CodeMirror reports an
estimated scroll height in that frame, so a single jump stopped about 100 px
short of the real end. `ScrollNav.svelte` now pins the bottom while the scroll
height changes and stops at the first user input or after a bounded number of
frames. Synthetic events and desktop emulation do not prove a physical iPad
keyboard, a screen reader or a native WebView.

Run `npx playwright test e2e/scroll-nav-scope.spec.ts --project=chromium --workers=1 --retries=0`.

## Version 2.0 project risks

At native 200% browser zoom in a 320 by 844 viewport, save-status text can wrap
and reduce the slide editor height. A button that had keyboard focus before the
save can then be covered by the application status bar. Check English and French.
Hold the browser clock before notes input, reach Properties with Tab, then advance
the existing 400 ms save timer. Record the control and editor bounds before and
after the saved-state indicator changes. Keep native zoom, clipping, hit-test,
keyboard, source, and export checks. Retain the runner trace and screenshots.

Run the focused workflow with `npx playwright test e2e/slide-zoom-review.spec.ts
--project=chromium --workers=1 --retries=0`. Record source revision, environment,
build hashes, command, fixtures, and results with each report.

A folder import can read and parse an oversized `.mdsh/project.json` before it applies
the ZIP manifest limit. `src/lib/project-archive.test.ts` keeps the no-read case with a
fake `File` whose `arrayBuffer()` records a call. The browser suite cannot observe
whether a real file read occurred. The Chromium case in
`e2e/project-archive-risks.spec.ts` checks the visible rejection and the absence of a
stored project. Run `npx vitest run src/lib/project-archive.test.ts --maxWorkers=1` and
`npx playwright test e2e/project-archive-risks.spec.ts --project=chromium --workers=1 --retries=0 --grep 'oversized folder manifest'`.

A typed image or PDF document stores its bytes in `data` with an empty `content`.
A project capacity check that sums only `content` omits those bytes and can accept a
project that later fails portable export. `src/lib/project-transfer-capacity.test.ts`
keeps the occupancy, legacy manifest fallback, import, Create Document and manifest
projection cases. A browser workflow cannot fill a 64 MiB project cheaply or forge a
legacy manifest key. Run
`npx vitest run src/lib/project-transfer-capacity.test.ts --maxWorkers=1`. The portable
project workflows in `e2e/binary-review.spec.ts` and `e2e/project-archive-risks.spec.ts`
still prove binary bytes and archive import through the application.

A portable project manifest can carry a MIME value for a text or code document.
`src/lib/projects.test.ts` keeps the direct `buildProjectZip` to `readProjectZip`
path, the manifest value, a malformed value and the schema 1 default. The browser
workflow in `e2e/project-archive-risks.spec.ts` checks the user-facing import, export
and reimport. Run `npx vitest run src/lib/projects.test.ts --maxWorkers=1` and
`npx playwright test e2e/project-archive-risks.spec.ts --project=chromium --workers=1 --retries=0 --grep 'explicit code MIME'`.
A ZIP manifest check alone cannot show that the durable row keeps the value.

Write browser scenarios before implementation. Test the following failures through visible results and downloaded artifacts where possible.

- Old drafts or backups can lose documents during the schema upgrade. Keep a version 1.9 fixture and compare its complete content.
- Duplicate basenames can overwrite each other. Import separate directories with identical filenames and compare both exported files.
- Archive paths can escape the project root through absolute paths, traversal, encoding, or symlinks. Reject unsafe archives before storage changes.
- Large archives can exhaust memory or storage. Apply entry, depth, compressed, expanded, and image limits before atomic import.
- Missing assets, malformed images, and unsupported links can appear complete. Show a link report with precise document paths and destinations.
- Rendering can replace source image paths or contact a remote host. Compare source text and record requests during offline rendering.
- Visual editing can request a private relative image path before local asset resolution. Record requests for block and inline images.
- Renames can break incoming links, fragments, aliases, code samples, or documents with duplicate basenames. Check each destination after export.
- A storage failure can leave partial projects. Keep existing data and make failed writes visible.
- Backup merge can collide with project identifiers or paths. Keep a complete project copy and make repeated merges idempotent.
- Native directory access can escape through symlinks or stale grants. Check confinement, revocation, restart, and actual file contents.
- External edits can occur during comparison. Recheck the exact revision before overwrite or reload and retain the local version.
- Source preview can reset undo, lose the caret, or block typing. Check navigation, resizing, small screens, and a large document.
- A large comparison can block the interface. Bound comparison work and show any omitted context explicitly.
- A replacement preview can become stale. Refuse changed inputs and rebuild the preview before applying changes.

Feature scenarios cover [split view](testing/split-view.md), [comparisons](testing/diff-workflows.md), [project backups](testing/project-backup.md), [backup verification](testing/backup-verification.md), [native projects](testing/native-projects.md), and [presentations](testing/presentations.md).

### Native project refresh cost risks

A metadata-first refresh can still hide whole-project work in the webview. The
retained risks are a full deferred-document hydration before the no-change check,
a full project scan for each new entry, a baseline map written once per entry,
and a project body read disguised as a metadata query. `projects-native.ts` builds
path identity from compound index keys and hydrates only matched entries. The
baseline writer deduplicates changes and flushes once per operation or per 128
changes. `scripts/native-refresh-cost-smoke.mjs` creates 600, 1000 and 3000
document native projects, reloads so closed bodies are deferred, and records
p50/p95 refresh time, body reads, baseline writes, manifest versus snapshot IPC
bytes, RSS and Linux process CPU. The same file ran against the pre-fix commit:
the 601-document first refresh read 344 document bodies and the save wrote the
baseline 601 times; the 1001-document run read 744 bodies and wrote 1001 times.
The post-fix runs read and write zero at 600, 1000 and 3000 documents. These are
local diagnostics on the native smoke build, not a browser heap or a universal
CPU budget. The verified manual refresh still hashes every file on the native side
so a same-size, same-mtime external write cannot be missed; the hashes are
metadata and no file body crosses IPC.

### Native project removal review risks

An external disk removal must not drop the last record of a local document or
asset. The `project-native-missing:` metadata review keeps the exact path, kind,
last disk revision and local-only choice. A refresh reports pending paths; it
does not remove local bytes, history or the disk baseline. Recreate writes the
exact local bytes with a null expected revision. Keep local skips later project
saves until the path is recreated. A failed review write, a cancelled operation
and a restart keep the review retryable. A path restored on disk closes it.
`scripts/native-projects.mjs` checks clean and dirty Markdown, a binary asset,
a second refresh, a restart, an injected metadata failure, recreate, keep local
and a later save. That workflow requires the native smoke binary on a desktop
session. The browser suite cannot run these Tauri commands.

### Native project move risks

A folder rename or a move inside a disk-linked project must move the files on
disk. If only the project rows change, a later save writes a second copy at the
new path and keeps the old file. A move to another project must not start,
because the native layer has no delete command. `e2e/native-project-moves.spec.ts`
replaces the native project commands with an in-memory disk. It renames a
folder, saves, and checks the disk paths and the rewritten link. It also checks
that a move to another project fails and keeps the disk unchanged. A third case
stops the app after the disk rename of a document and before the project rows
change, then reloads. Startup recovery must repair the inbound link. The default
Web suite skips it. Serve a Desktop build and set `NATIVE_PROJECT_DESKTOP=1`:

```sh
npm run build:desktop
cat > review-reports/native-moves.config.ts <<'EOF'
import base from '../playwright.config';

const { webServer: _webServer, reporter: _reporter, ...rest } = base;

export default {
  ...rest,
  testDir: '../e2e',
  reporter: [['list'], ['json', { outputFile: 'native-moves.json' }]],
  webServer: {
    command: 'node scripts/preview-build.mjs --host 127.0.0.1 --port 4427',
    cwd: '..',
    url: 'http://127.0.0.1:4427/manifest.webmanifest',
    reuseExistingServer: false
  },
  use: { ...rest.use, baseURL: 'http://127.0.0.1:4427/' }
};
EOF
NATIVE_PROJECT_DESKTOP=1 npx playwright test --config=review-reports/native-moves.config.ts \
  e2e/native-project-moves.spec.ts --project=chromium --workers=1 --retries=0
```

The fixture proves the frontend command sequence, not the Rust file system code.

### Disk save state risks

`e2e/native-disk-state.spec.ts` runs the Desktop build with the in-memory disk of
`e2e/native-disk.ts`. Use the configuration and the variable of the section
above. `e2e/file-storage-status.spec.ts` checks the Web edition. These specs
retain these failure risks:

- An open, a mode change or a reload can mark a file as changed when the text
  is the text of the file. CRLF line ends and a byte order mark must not count
  as an edit. A real edit must stay marked after a restart.
- Save on a file of a disk folder can open a file picker and write a copy. It
  must write the original file. An external change or a deleted file must open
  the conflict dialog first. Cancel must write nothing and show no error.
- A rename can change links in other files and leave those files old on disk.
  Each of these files must be written or listed with a save action.
- The top bar, the status bar, the sidebar and the disk icon can contradict each
  other. They read `filesStore.storageStatus` only.
- One file can open as two documents: alone first and then with its folder, or
  in the other order. The edit of the open document must stay. Documents with
  equal names must show a path in each list.

`project_locate` maps an absolute path to an approved folder. The Rust test
`locate_maps_only_files_inside_an_approved_root` covers it, because the browser
suite cannot run Tauri commands.

## Collections saved views and ARIA indices

`e2e/collection-views.spec.ts` and `e2e/collection-accessibility.spec.ts` retain
these failure risks:

- A saved-view write can fail after the live list changes. A rejected Save must
  keep the list, stored value and entered name unchanged, and show one translated
  alert. A rejected Delete must keep the view and its selection.
- A failed `getItem` must not become an empty trusted list. A later save must
  retry the read before it appends. It must not overwrite unread views. A
  present value that parses as a non-array is unreadable. Keep its exact bytes
  until a later read can parse a proper list. Absence of the key stays an empty
  trusted list. The table must stay usable when preference storage is
  unavailable.
- A retry must append each view once and preserve filter, sort, direction, group
  and mode after reload.
- Empty names must not add a view. Duplicate stored IDs must not crash the keyed
  list. Quota and security exceptions must not escape as `pageerror` or
  `unhandledrejection`.
- The view-name field needs an explicit label. Do not use a placeholder as its
  only accessible name. Check `getByLabel`, `element.labels` and the accessible
  name in English and French.
- The virtualized table must expose `aria-rowcount`, `aria-colcount`, header
  `aria-rowindex=1`, absolute body `aria-rowindex` and absolute `aria-colindex`
  for the title and each rendered YAML column. Check sort, both scroll axes,
  filter and resize. A resize or a sort after an off-screen column window must
  keep the same absolute indices. Spacers stay `aria-hidden`, carry no index
  and carry no text. The accessibility tree must not list a spacer as a column
  header. Keep a snapshot of the first window and of a later window.
- Keyboard activation of a visible row opens the note with that logical row
  index. The view-name focus order stays selector, name, Save and Delete at
  520 px, 400 px, 375 px and at 200 percent CSS zoom.
- A rejected Delete keeps the view and its selection. Clear the failure and
  click Delete again. Check one removal, an empty selection and the stored
  list. A successful retry adds each view once.

Run the focused cases with one worker and no retries:

```sh
npx playwright test e2e/collection-views.spec.ts e2e/collection-accessibility.spec.ts --project=chromium --workers=1 --retries=0
```

The storage cases inject failures only for `mdsh:collection-views`. Keep
`collection-view-storage-failure.json`, `collection-view-read-failure.json`,
`collection-view-non-array.json`, `collection-view-duplicate-ids.json`,
`collection-view-name-label.json` and `collection-aria-indices.json` with the
local browser report.

Browser emulation does not prove physical iPad, VoiceOver, NVDA or native WebView
behavior. Record these checks separately:

- On an iPad in Safari with VoiceOver and a hardware keyboard, open Collections
  with at least 250 notes and 50 properties. Scroll in both axes. Record the
  spoken row and column numbers and the header association for logical column
  25. Repeat after a sort, a filter and a window resize.
- On macOS with VoiceOver and on Windows with NVDA, repeat the table pass and
  one saved-view pass. Tab from the saved-view selector through the name field
  and the Save and Delete buttons. Record the spoken label with an empty name
  and with a saved name.
- In DeckMark Desktop on Windows WebView2, Linux WebKitGTK and macOS WKWebView,
  reject the `mdsh:collection-views` write. Retry Save and Delete. Check the
  note draft, the sorting and the focus.

## Code snippets

`e2e/snippets.spec.ts` checks the legacy snippet library in Chromium.
`e2e/snippets-keyboard.spec.ts` checks the active-descendant keyboard layout on
Chromium, Firefox and WebKit. The cases are:

- A selection becomes a snippet. A second save with the same code and language
  shows the duplicate message and does not add a row.
- A snippet copies from the keyboard. `${PROJECT_NAME}` and `${FILE_NAME}`
  resolve. An escaped `\${PROJECT_NAME}` stays literal. The favorite state
  survives a reload.
- Search returns 100 of 3000 metadata rows in less than three seconds. The
  panel mounts one code editor, not one editor per result. A query that only
  matches code text returns no result.
- The JSON export and import keep exact code bytes, language, tags, folder, and
  favorite state.
- A backup export and restore keeps the snippet collection and the exact code.
- A 375 by 812 viewport fits the panel. The dialog, search box, list, and close
  button have accessible names.
- The active snippet stays fully visible through 60 ArrowDown and 60 ArrowUp
  presses at 375 by 812 and at 200 percent zoom. Enter copies, Shift+Enter
  edits, Escape cancels, and the favorites filter keeps a visible active
  option.

The specs attach JSON reports and screenshots with the run. Run them with:

```sh
E2E_PORT=4177 npx playwright test e2e/snippets.spec.ts --project=chromium --workers=1 --retries=0
E2E_PORT=4177 npx playwright test e2e/snippets-keyboard.spec.ts --project=chromium --project=firefox --project=webkit --workers=1 --retries=0
```

The legacy suite uses browser storage and the Chromium clipboard permission and
proves OS readback. The cross-engine suite keeps that readback on Chromium. On
Firefox and WebKit it records the exact text passed to the real
`clipboard.writeText` call and requires the real write to resolve, but it does
not prove OS clipboard readback on those engines. A native Desktop clipboard
and a physical screen reader need a manual smoke test.
The retained failure risks are a lost code byte during a backup round trip, a
search path that reads code instead of metadata, a stale snippet list after a
restore, and a panel that loads every code editor.

The outline and editor keyboard scenarios in `e2e/toc-modes.spec.ts` and
`e2e/editor-tab.spec.ts` check two failure modes. A render can replace heading
nodes before the outline refresh. Tab can move focus and scroll the page instead
of inserting indentation. The Tab scenario runs in Chromium, WebKit, and Firefox.
The outline scenarios run in Chromium. The outline check replaces the heading
nodes in the same frame as the click, so a detached node cannot hide the failure.

The browser filesystem workflow uses an OPFS file selected by its fixture.
It verifies cancellation, stale comparison rejection, reload, and a retained local checkpoint.
Browser file APIs cannot make the final revision check and write atomic against another application.

## Local file and copy workflows

### Disk-link ownership fences

The `mdsh` owner rows and the `mdsh-fs` link records cannot share one
IndexedDB transaction. A purge cleanup, a manual unlink, a relink, a restore
and a backup import can interleave. Retain these failure risks:

- A cleanup reads "no owner", then a restore or import creates the same id and
  relinks it. The old cleanup must not delete the new record or revoke its path.
- A link moves from P to P2 during cleanup. The P job must not delete P2.
- Two live drafts share one native path. Unlinking one must keep the other
  draft and its capability valid.
- A failed handle delete must not revoke the grant first.
- A stale record from an older epoch is still removed without touching a newer
  record.

`src/lib/disk-2.ts` provides the document and path locks, the durable link
generation and the captured link identity. `src/lib/disk-cleanup.test.ts`
keeps the cross-database interleavings with deferred I/O. A browser workflow
cannot pause between the owner read and the link delete, so these isolated
cases are required. Run:

```sh
npx vitest run src/lib/disk-cleanup.test.ts src/lib/disk-sync.test.ts --maxWorkers=1
```

`e2e/disk-link-ownership.spec.ts` checks the observable result: unlinking one
of two drafts that share a handle keeps the other draft linked. Run:

```sh
npx playwright test e2e/disk-link-ownership.spec.ts --project=chromium --workers=1 --retries=0
```

The browser case replaces the native path backend with FSA handles. The
native grant reference count still needs the isolated cleanup cases and a
Desktop smoke check.

### Disk-link health checks

A health scan awaits link and file-status I/O after a library load or a
cross-tab change. Retain these failure risks:

- A late old-path result can mark a repaired link broken or clear its linked
  state.
- A newer successful scan can finish before an older scan resumes publication.
- A reload can replace the object under the same id.
- A truly missing or broken link must still be reported, including FSA
  permission-needed and native path failure.

`src/lib/disk-sync.test.ts` and `src/lib/broken-links.test.ts` keep the checked
link epoch, path, revision and handle identity with deferred I/O. The browser
suite cannot hold one publication between the link read and the compare-and-set.
Run:

```sh
npx vitest run src/lib/disk-sync.test.ts src/lib/broken-links.test.ts --maxWorkers=1
```

`e2e/disk-link-health.spec.ts` checks the observable result: a late failed read
leaves a repaired handle linked and saving to its new file. Run:

```sh
npx playwright test e2e/disk-link-health.spec.ts --project=chromium --workers=1 --retries=0
```

The browser case uses OPFS handles. Native path checks still need the isolated
cases and a Desktop smoke check.

`disk-workflows.spec.ts` checks the visible disk and copy behavior. The cases are:

- A browser without the File System Access API downloads a copy. The status stays
  `draft`, and the original source is not touched.
- A linked file saves in place through the granted handle. An external change
  shows the conflict dialog. Cancel keeps the disk bytes and the local draft.
- Save As writes a new file and leaves the linked source unchanged. A target that
  is the linked source is refused.
- A denied permission shows an error and does not write. The status stays
  `pending`.
- A cancelled save dialog keeps the original and the draft.

The spec attaches a JSON report and a screenshot for each case. Run it with:

```sh
npx playwright test e2e/disk-workflows.spec.ts --project=chromium --workers=1
```

The test replaces the native pickers with OPFS handles. This checks the browser
code path only. A native Tauri save, permission revocation, and conflict flow
needs a manual smoke test on Windows, Linux, and macOS.

The portable project scenario verifies cached rendering after network loss.
Wait for the saved-state indicator before reloading a reopened document.
Service worker readiness does not confirm that the open tab state reached IndexedDB.
Chromium and Firefox use browser offline emulation.
WebKit uses a stopped origin server because [Playwright offline emulation can reject service worker responses](https://github.com/microsoft/playwright/issues/42775).
The report records the disruption and confirms service worker control.
This server outage check does not reproduce every operating system network condition.

## Durable draft projection reuse

The `manifest` and `metadata` keys are index projections on the `drafts` table.
Dexie reports a field in the update hook only when its value changed. A save
that keeps the content, name, kind, project location and binary presence can
therefore reuse the content-derived slots of the durable manifest key. The
metadata hook already skips an update that touches none of these fields.

Retain these failure risks: a reused slot can describe a previous content
revision; a rename can keep an old document kind; a project move can keep an old
byte count; a missing or damaged key must fall back to a full projection; and an
external or raw write must still be detected at boot. An unchanged image-rich
save must report `reused` with zero scanned bytes. A source edit must report the
new metadata title, targets and content length.

`e2e/draft-projection-performance.spec.ts` creates real drafts with 0, 1 and 4
embedded images, waits for the durable projections, then closes the tab. It
reads the instrumented `mdsh:draft-manifest` and `mdsh:draft-metadata` measures
and checks the durable key values after the save. Run:

```sh
npx playwright test e2e/draft-projection-performance.spec.ts --project=chromium --workers=1 --retries=0
```

Keep the attached `draft-projection-reuse-*.json` and
`draft-projection-recompute.json` files with the standard report metadata. The
measure records hook duration, reuse state and scanned bytes. It does not
measure garbage collection, native WebView behavior or another browser engine.
Next-input latency stays in `editor-input-latency.spec.ts`.

## Visual table risks

`table-editing.spec.ts` checks Enter and Shift+Enter in header and body cells.
The first-click case waits for two animation frames, then types without End.
The cell must keep a collapsed caret and retain its existing text.
Line breaks must remain in the selected cell, including consecutive breaks.
Trailing breaks and breaks in empty cells must survive reload and undo.
Imported `<br>` tags must appear as line breaks. Other HTML must remain inert.
HTML paste must keep line breaks and the content of adjacent cells.
The WebKit case sends composition events to check the Safari Enter guard.
This case does not reproduce a physical input method or phone keyboard.
Mode changes, reload, and Markdown export must keep the edited content and other
cells. A copied row pasted into a table must keep one table, the row content, and
the surrounding paragraphs. The rectangle-paste, insert, delete, move, and
alignment matrix lives in the retained clipboard audit, not in this spec.
Hidden table controls must leave the tab order, and tabbable controls need
accessible names. The HTML-paste case runs in Chromium only because it uses the
browser clipboard permission.
Retain the input Markdown, stored and exported bytes, screenshots, and browser
traces with the command and source identity.

```sh
CI=1 xvfb-run -a npm run test:e2e -- table-editing.spec.ts --workers=1 --retries=0
```

## AI context serialization risks

The provider context must keep an independent approval manifest and one JSON
entry for each approved file. A file name or body that contains `</file>`, a
fake `<file path="...">` tag, quote characters, newlines or Unicode separators
must stay inside its JSON string. The preview manifest must list the same
approved paths and token totals as the transmitted payload.

`src/lib/ai/context.test.ts` checks hostile names and bodies, quote and newline
handling, deterministic order and the selection payload. `e2e/ai-panel.spec.ts`
sends the real request through the panel with a hostile body and checks that
the provider receives one approved entry, not an invented one. Run:

```sh
npx vitest run src/lib/ai/context.test.ts --maxWorkers=1
npx playwright test e2e/ai-panel.spec.ts --project=chromium --workers=1 --retries=0 --grep 'hostile file markers'
```

The preview path must not encode or hash a body that is ignored, secret,
binary, outside the token budget or absent from the approved scope. A large
library can hold 3000 documents, so a full-body pass on each input or scope
change is the failure. The same isolated file spies on
`TextEncoder.prototype.encode` for the budget and path exclusions, checks that
`previewContext` does not encode a body, and compares the preview manifest with
the transmitted entries. The panel builds the preview for the review UI and
uses Set and Map indexes for the send revision guard. A browser timing check
cannot attribute that work to one preview rebuild.

## Retained isolated risks

### Service worker update lifecycle risks

The update entry point is a page singleton. The retained risks are a second
`updatefound` listener, a second hourly poller, a late failed attempt that
reports an error after a newer attempt succeeded, a duplicate offline or update
notification, and a retry that stacks a poller on the active registration. The
browser suite cannot count duplicated pollers or hold a registration promise in
the out-of-order state without a test-only hook in the production page.

`src/lib/ui/pwa-update.test.ts` holds fake timers and deferred registration
promises for these cases. It checks one base path for the root host and one for
the nested GitHub Pages host. It also checks that an update activation flushes
the draft queue before the reload, and that a failed flush stops the reload.
Run `npx vitest run src/lib/ui/pwa-update.test.ts --maxWorkers=1`.
These cases do not prove real browser activation, a native WebView, or the
update check of a live deployment.

### Statistics counting risks

`stats.test.ts` compares the exact legacy stripping order and UTF-16 counts with
a frozen oracle. Its deterministic malformed-syntax corpus includes lone
surrogates, CRLF, Unicode whitespace and headings exposed by earlier replacements.
Editor normalization and DOM text cannot reliably preserve every such input.
Keep this isolated differential check for those concrete boundaries, not coverage.
Run `npx vitest run src/lib/stats.test.ts --maxWorkers=1`.

The stats cases in `navigation-stats-scroll.spec.ts` check selection in Source,
Edit and Read and coalesced edits across file switches.
`navigation-stats-large.spec.ts` checks fresh counts without focus loss for
deterministic 1 MB and 5 MB multiline and single-line notes. It runs without a
trace: the 5 MB outline has about 85 000 entries, and a trace snapshots the whole
page at each action.
They also hold the on-demand statistics module during a file switch and reject
its first load. The latest file must win. Editing and local saves must remain
available, and a reload must recover both the edit and the counters.
The two asset-failure cases block service workers so the network fixture can hold
or reject the module request. They do not prove offline use.
They find the unique runtime export in the served build instead of guessing its
hash-only filename. This also works with the prebuilt CI artifact.
Run `npx playwright test e2e/navigation-stats-scroll.spec.ts
e2e/navigation-stats-large.spec.ts --project=chromium --workers=1
--grep 'counts the current selection|stats '`.
Keep the standard source metadata and attached fixture hashes, counts, publication
intervals and screenshots. These workflow assertions are not timing budgets.
Counter-only heap and timing diagnostics must retain raw samples, fixture hashes,
Node or engine identity, source hashes, warmups and post-GC versus temporary heap.
They do not replace browser or native performance gates.
### Project wiki indexes

Record these risks before changes to project resolution and backlinks:

- Exact IDs, relative paths, root paths, extension rules, and basename collisions
  can change candidate priority or library order.
- Encoded separators, invalid encoding, Unicode, traversal, fragments, reserved
  paths, and case collisions can change confinement or ambiguity.
- Content, type, name, path, project membership, delete, restore, and cross-tab
  changes can leave stale references. A new candidate can shadow an old target.
- Repeated reads can scan unrelated files or links. An edit can rebuild every
  path. Cached results can grow without a bound or retain removed documents.
- A non-reactive index can leave the sidebar unchanged after a pending save.

`src/lib/project-paths.test.ts` compares indexed answers with the original
resolver over generated and adversarial paths. It checks affected-reference work
through observed property reads. The browser suite cannot exhaust this path space
or distinguish a fast full scan from an indexed lookup on a small fixture.
The guarded-publication case checks that location updates retain complete targets
without deriving a pending body. It also rejects publication after removal.
The deferred worker belongs to issue 307 and needs combined browser checks after
integration. This branch uses the existing synchronous metadata adapter.
`e2e/project-wiki-index.spec.ts` checks visible project backlinks and real document
switches at 300, 600, and 3000 documents. It retains raw times, fixture hashes,
Chromium CPU profiles, heap samples, screenshots, and source identity. Baseline
mode records switch measurements only, without claiming an index gate pass.
Strict mode also checks the saved edit and affected backlinks.
`e2e/project-wiki-updates.spec.ts` checks cross-tab path collisions, moves,
removal, restoration, and project rename through visible backlinks and navigation.

Run the focused checks:

```sh
npx vitest run src/lib/project-paths.test.ts src/lib/meta-index.test.ts --maxWorkers=1
npx playwright test e2e/project-wiki-index.spec.ts e2e/project-wiki-updates.spec.ts e2e/wiki-links.spec.ts e2e/project-link-performance.spec.ts e2e/project-scale.spec.ts e2e/metadata-index-incremental.spec.ts e2e/project-explorer.spec.ts --project=chromium --workers=1 --retries=0
```

Keep each run in separate local storage. The campaign report names the exact
command, revision, working diff, OS, browser, build mode, fixtures, and results.
A Chromium result does not establish native Desktop or other browser acceptance.

### Presentation input snapshot risks

`presentation-performance.spec.ts` inserts 24 characters into text and notes in
100- and 300-slide decks. It records model serialization and parse counters,
raw input-to-frame and synchronous samples, p50/p95, CPU profiles, frame gaps,
heap metrics, browser identity, and fixture hashes. These are local diagnostics,
not a replacement for the existing performance budgets. Net heap size is not
an allocated-byte measurement.

`presentation-editor.spec.ts` checks idle publication without textarea or
selection replacement, continuous notes input with a maximum wait, idempotent
flushes, undo/redo, slide switches, immediate Markdown export, close followed by
backup, concurrent external revisions, and failed serialization followed by retry.
A materialization failure must stop a backup or detach and keep local input.
Generic flush must not apply an advanced-source draft.
`presentation-format.spec.ts` compares stored and exported bytes after idle edits.
It keeps BOM/CRLF frontmatter, comments, IDs, notes, and literal marker framing.
Textarea values normalize CRLF, so exact byte checks use downloads and IndexedDB.

Run focused Chromium evidence with:

```sh
npm run test:e2e -- presentation-editor.spec.ts presentation-format.spec.ts presentation-performance.spec.ts --project=chromium --workers=1
```

Keep the command, revision and diff hash, environment, fixtures, JSON and HTML
reports, downloads, and failure traces locally. Native WebView close and abrupt
process termination need separate evidence. A synchronous source snapshot does
not confirm an IndexedDB commit. Keep the existing 400 ms draft save delay.

### Incremental source bytes

`src/lib/code/source-text.test.ts` checks the raw separator map before editor
integration. Normalized CodeMirror positions differ from raw positions at CRLF
and bare CR. Multi-range changes can shift a later separator, and a delayed
snapshot can read a later edit. Browser export cases cannot inspect an immutable
pending revision or prove that applying a change does not read a full raw string.
The isolated cases compare exact mixed-EOL and BOM bytes, retained snapshots,
multi-range edits, and boundary edits in 1 MB and 5 MB documents. A seeded change
sequence compares the new buffer with the existing raw conversion function.
Run `npx vitest run src/lib/code/source-text.test.ts --maxWorkers=1`.
This check does not establish editor, persistence, or native integration.

### Editor raw-buffer integration

`SourceEditor` and `CodeEditor` keep an immutable `SourceText` buffer for the
mounted file. An accepted change updates only the touched separators. Ordinary
typing does not scan all line endings or rebuild the raw string in the change
filter. Raw publication is throttled: the first change after a pause publishes
immediately, and a typing burst coalesces to one materialization per 150 ms.
Explicit boundaries materialize synchronously: `mdsh:flush-editor`, save, export,
pagehide, editor detach and `getSnapshot()`. `getSnapshot()` returns the captured
file ID, the buffer-local revision and the exact text. The buffer revision is not
a store generation.

The E2E build records `mdsh:source-buffer-apply`, `mdsh:code-buffer-apply`,
`mdsh:source-full-rebuild`, `mdsh:code-full-rebuild`, `mdsh:source-change` and
`mdsh:code-snapshot` performance marks. Ordinary typing must show zero full
rebuilds and at least one buffer apply per accepted change. Run:

```sh
npx playwright test editor-input-latency.spec.ts code-editor.spec.ts \
  --project=chromium --workers=1 --retries=0
```

These checks do not cover Firefox, WebKit, native WebViews, a full local CI
profile or a paint/allocation budget. Keep those as separate acceptance work.

### Native store revision wire

`SourceEditor` and `CodeEditor` accept optional `getRevision`, `applyChange` and
`resyncSnapshot` functions. `EditorPane` and `+page.svelte` supply the existing
`documentRevision`, `applyDocumentChange` and `documentSnapshot` store methods.
On the native path an accepted change updates the immutable buffer and applies a
`DocumentChange` whose `readText` captures that exact `SourceText` instance. The
editor does not publish a string per key. The store materializes at its own
100 ms publication boundary and keeps the 400 ms Dexie save.

Identified failure modes before the adapter test and code:

1. A rejected base is replaced with a fresh store revision, and the next edit
   publishes an unchanged stale buffer over an external change.
2. The store's own publication is treated as an external replacement, which
   rebuilds the document and loses undo, selection or scroll.
3. A lazy reader closes over a mutable buffer and later returns newer text than
   the change it represents.
4. A canceled outgoing flush still writes or claims a save.

`src/lib/code/native-adapter.test.ts` keeps the pure rejection decision: adopt
only a same-file snapshot whose captured text equals the accepted text, otherwise
block. A browser cannot deterministically force a stale store generation between
two accepted keystrokes without a mock or a test-only hook. The own-echo and
outgoing-cancellation failures are proven through the real application in
`editor-state.spec.ts`, `document-revisions.spec.ts` and the latency cases.
The own-echo case accepts either engine history grouping: one undo must remove
typed text, and one redo must restore the full echo. Firefox can group two
adjacent insertions that Chromium and WebKit keep separate. Do not assert the
exact intermediate prefix.

The test build sets `VITE_SOURCE_FIDELITY_METRICS=1`. Under that flag only,
`+page.svelte` exposes `window.__mdshTest.forceNativeConflict(external, fileId)`.
The seam advances the real store revision with an external change and makes the
next native apply return null. It does not change production scheduling, guards
or budgets; the flag is compile-time and the block is removed from production.
The E2E then checks that the local rejected text remains, the authoritative store
bytes are not overwritten, a conflict is visible, and close is cancelled. This
is the deterministic reproduction of failure modes 1 and 4.

### Revisioned document publication

The revision scheduler must reject an obsolete base, isolate files, retain pending
text after a snapshot error, and invalidate callbacks after removal or reload.
A lazy reader can also accept another edit while it materializes an old snapshot.
The current string editor adapters cannot create these internal races through the
browser. `src/lib/document-revisions.test.ts` retains these cases until native
editor adapters expose equivalent browser observations. Write these checks before
the scheduler implementation. Do not use local revision numbers as cross-tab or
portable format identifiers.

The save queue also retains a snapshot-reader failure and retries it at the next
explicit barrier. Its internal saved callback must carry the captured revision,
not the revision that happens to be current when the write completes. Browser
storage rows deliberately exclude these process-local identities. The isolated
save queue cases inspect this internal boundary and the unchanged durable row.

`e2e/document-revisions.spec.ts` checks immediate visual close and source mode/file
switches. It compares the first closed draft write, saved bytes, and restored undo.
It also cancels one outgoing capture, checks that the view and dirty input remain,
and retries close. Cancellation must not write a stale closed snapshot or claim a save.
Run `npx playwright test e2e/document-revisions.spec.ts --project=chromium --workers=1 --retries=0`.
Keep the JSON report, source identity, fixture bytes, and trace with the run.
### Deferred note metadata

An edit queues its file ID. The next task sends the current source to one
persistent worker. Reads keep the last complete per-file snapshot until the
worker returns the current revision. Publication changes the snapshot, tag
counts, and backlink contributions together, then updates reactive consumers.
Closing a tab does not remove its library metadata. Removal cancels queued work.
Reload disposes the old worker. Bulk changes keep the lazy index rebuild.

The worker keeps only its last document for the plain-line fast path. Other
edits use the same full parser as cold reads. If workers are unavailable or fail,
the queue processes one file per task on the main thread. This recovery path
preserves correctness, but does not establish nonblocking large-note performance.
The initial library read can still parse cold documents synchronously.

`metadata-index-incremental.spec.ts` checks one MB input tasks, visible tag and
backlink parity through seeded structural edits, and a delayed worker result
after a newer edit and tab close. Keep the input CPU profile, raw samples,
fixture content, source identity, screenshot, and standard browser reports.

The retained risks are a reader that forces a full parse during input, stale
publication after replacement or removal, mismatched tags and backlinks,
unbounded queued source copies, and changed code or front matter boundaries.
`meta-index.test.ts` compares the conservative worker fast path with full
derivation through 600 seeded edits. The short visible browser sequence cannot
exhaust these parser-state combinations. Keep full recomputation as the oracle.

```sh
npm exec -- vitest run src/lib/meta-index.test.ts src/lib/wiki-links.test.ts --maxWorkers=1
E2E_PORT=4307 npm exec -- playwright test e2e/metadata-index-incremental.spec.ts e2e/wiki-links.spec.ts e2e/cross-window-review.spec.ts --project=chromium --workers=1
```

Browser results do not establish native WebView performance. Keep native and
large-library resource acceptance separate from the short browser workflows.

The test review removed duplicate creation, selection, rendering, export, and
preference tests. Browser workflows verify those results. The remaining isolated
tests cover these additional risks:

| Area | Failure risks absent from the browser suite |
| --- | --- |
| Saves, trash, history, and workspaces | Write ordering, concurrent variants, rollback, history retention, invalid records, and failed durability barriers. |
| Native and browser disk access | Revoked permissions, stale capabilities, changed revisions, interrupted reads, rename rollback, and restart recovery. |
| Backup, crypto, and export | Malformed backups, linked ID remapping, authentication failure, invalid crypto parameters, name collisions, and cancellation cleanup. |
| Markdown, search, and media | Hostile CSS and SVG, parser time limits, code and YAML boundaries, Unicode matching, unsafe regexes, invalid images, and resource limits. |
| UI coordination | Competing prompts, rejected lazy imports, stale search results, worker timeouts, failed preference writes, and keyboard composition. |
| Release scripts and budgets | Incorrect checksums, missing installers, source identity, SBOM patch provenance, changelog boundaries, and shared-chunk accounting. |
| Native Rust code | Symlink substitution, persisted grants, file replacement, close ordering, the GLib iterator security regression, vault lifecycle, endpoint validation, and error redaction. |

The native AI boundary tests use an in-memory secret store. A headless Linux
machine can lack a Secret Service. The Linux vault tests run against a real
Secret Service in a private bus with a temporary HOME; the section "Linux vault
tests against a real Secret Service" gives the command. The tests cover endpoint
rejection, a missing key that stops the request, stable error codes, redaction,
request body building, and command return types.

The presentation round-trip test keeps one byte-identity case that a browser workflow
cannot observe directly. The browser suite checks the visible import, edit, and save
path. The isolated test compares the exact parse and serialize result for an ordinary
document and confirms that a model edit adds the metadata block. This is a
low-level format check, not an application conversion path. The application
opens notes only in the note editor.

Remove an isolated case when a reliable E2E test covers the same risk. Keep the
reason for each remaining case clear in its test name. `npm run test:coverage`
still reports coverage for diagnosis. No percentage target requires extra tests.

## Performance benchmarks and native WebView coverage

### Gesture geometry cache risks

Issue 317 retains these risks: equal-distance candidate order, signed connectors,
moving connector targets, selected groups, fractional canvas scales, stale static
geometry, slide dimensions, and queued frames after cancel, undo, or slide change.
`src/lib/presentation/gestures-cache.test.ts` compares real gesture results with the
previous scan over seeded layouts. It also counts stationary geometry reads. A
browser timing sample cannot prove that no geometry read occurs or exhaustively
check tie ordering. The isolated checks use the real editor and render geometry.

Run `npx vitest run src/lib/presentation/gestures-cache.test.ts --maxWorkers=1`.
Run `npx playwright test presentation-performance.spec.ts --project=chromium --workers=1`.
The dense cases retain raw frame intervals, p50/p95, long tasks, fixture hashes,
source identity, environment and browser identity. These additive measurements do
not replace the existing strict performance assertions or native acceptance.
Run the `gesture guides` case in `presentation-responsive-tasks.spec.ts` for
visible pointer cancellation, undo, slide changes and exact keyboard nudges.
Keep all reports local with the standard JSON and HTML run artifacts.
### Cross-mode stress checks

The separate stress matrix and commands are in
[PERFORMANCE.md](PERFORMANCE.md#cross-mode-stress-evidence). Run
`node --test scripts/benchmark-stress.test.mjs` for the focused CLI contract.
Run a selected production browser set with
`node scripts/benchmark-local.mjs --suite stress --prebuilt --runs 20 --cases source/markdown-1mb/lib-0,code/code-1mb/lib-0,json/json-1mb/lib-0 --output "$OUT/stress.json"`.
`OUT` must exist outside the repository. Record clean build provenance first.

Before isolated checks, retain these failure risks: absent cases, duplicate or
dropped samples, aborted input, missing required stages, negative values, low
counts, mismatched profiles, missing source/build identities, lost bytes,
missing export/history/reload assertions, unknown optional metric support,
unreviewed limits, and a forged summary that hides a raw regression. Browser
E2E cannot exercise malformed report files or verify audit process exits. The
CLI tests start the real audit process and retain those risks. They also check
the listed mode/size tiers and deterministic exact-size fixture output.

The version 2 contract retains these additional concrete false-green risks:
missing method/input evidence, untrusted or wrong input type, an invalid position
schedule/selection/offset, a relabeled fixture/library/mode, dirty or inconsistent
source/provenance, absent external artifact trust, missing capabilities/resources,
invalid supported units/values, ignored resource limits and booleans that hide
missing export/history/reload observations. The parent reproduced G1-G4 through
the real frozen CLI before hardening. New process controls precede validator code.
Each semantic mutation uses a fresh synthetic receipt, so rejection cannot rely
only on a stale report digest. A separate control checks a wrong receipt pin.
One unsupported heap sample must fail a configured heap limit even when other
samples have supported values. A partial maximum is not complete resource evidence.

Controls use real deterministic fixture/export bytes but explicitly synthetic
timings, keyboard records and build identities. They prove the CLI's structural,
replay, artifact-binding and process-exit behavior, not execution of the browser
producer. An independent external receipt is a stated trust input, not browser
attestation. Old version 1 reports remain historical and cannot be promoted by
inventing missing observations. Preserve original controls and failed attempts.

Each browser case checks a trusted input event, exact editor and saved bytes
after each measured edit, a second file's undo isolation, redo, downloaded bytes
and saved reload. Its external JSON report retains raw samples, fixture hashes,
source/build identity, command, environment, renderer, support limits, resource
sizes and failures. Preserve failed reports as well as passing cases. A low-count
diagnostic, an unavailable case or an unreviewed profile is not a strict pass.

This first delivery implements Source, Code, JSON and Split browser adapters.
The listed remaining modes, bursts/paste timing, failed-save/crash recovery,
native stress transport and calibrated release/resource limits remain open.
Existing browser and native suites still own their existing checks. A catalog
entry does not replace them. Reports remain local and are not uploaded.

### Native mode transport

`scripts/benchmark-modes-native.mjs` runs the mode matrix against the built Tauri
WebView through the embedded test WebDriver. Retain these failure risks:

- The WebKitGTK driver reports injected key events as untrusted. The input probe
  uses the editing command channel and requires a trusted `beforeinput`. A future
  driver that changes that channel must fail the trusted-input assertion.
- The native Markdown export opens a GTK save dialog. The Linux run answers it
  through `xdotool` and reads the exact written bytes. A missing tool must report
  unsupported, never a zero byte count or a stored-source substitute.
- A large note opens a render confirmation. The clock starts after acceptance;
  measuring the confirmation wait as Read render time would mix two workflows.
- A debug test binary, Xvfb, no window manager and an isolated profile are part
  of the measurement. Do not compare it with a release WebView, a packaged
  installer or the Web production profile.
- Windows WebView2 and macOS WKWebView save dialogs are not automated. Their
  profiles stay report-only and must not be marked as passed.

Build and run the focused matrix:

```sh
npm run tauri -- build --debug --features native-smoke --no-bundle \
  --config src-tauri/tauri.smoke.conf.json
WEBKIT_DISABLE_DMABUF_RENDERER=1 dbus-run-session -- xvfb-run -a \
  node scripts/benchmark-modes.mjs --profile native-complete-linux-webkitgtk-debug \
  --cases "$CASES" --runs 20 --output "$OUT/native-modes.json"
```

Keep the raw JSON report, the fixture and export sidecars, the external receipt,
the binary SHA-256, the source identity and the failing screenshots. The native
transport is not a browser result and does not replace the per-mode browser
checks.

Use `scripts/benchmark-local.mjs` for repeatable performance evidence. It is one
command with two separate targets. A web run and a native run never share a
result, because a browser process and a native WebView have different renderers,
process models and startup paths.

```sh
npm run build
npm run benchmark:local
node scripts/benchmark-local.mjs --output /tmp/benchmark/web-chromium.json
node scripts/benchmark-local.mjs --browser firefox --runs 5 --output /tmp/benchmark/web-firefox.json
node scripts/benchmark-local.mjs --browser webkit --runs 5 --output /tmp/benchmark/web-webkit.json
```

A native run needs the isolated test binary first:

```sh
npm run tauri -- build --debug --features native-smoke --no-bundle --config src-tauri/tauri.smoke.conf.json
node scripts/benchmark-local.mjs --target native --build-mode debug --output /tmp/benchmark/native.json
```

The command reads local files and writes one raw JSON report. It sends no
telemetry. Its only network request is to the local static server that serves
`build/`.

The report holds the schema version, target, build mode, source revision,
runtime identity, fixture identity, method text, p50 and p95 summaries, raw
samples, a budget comparison and explicit limits. Runtime identity includes the
Node version, OS name and version, CPU model and count, total memory, browser
name and version or WebDriver WebView capabilities, and the CI runner name.
Each fixture records its description, byte count and SHA-256. Generated fixtures
record their generator name and arguments.

### Measured stages

| Metric | Web target | Native target |
| --- | --- | --- |
| Startup | Cold navigation to the ready shell, service worker restart, first contentful paint, DOM content loaded. | Process spawn to the WebDriver ready endpoint, shell ready, close, then warm restart. |
| Typing | In-page insert to the next animation frame, synchronous insert cost, and WebDriver text insertion. Source and visual editor. | The same probes through the embedded WebDriver. |
| Document work | Library reload, document switch, large note open, read mode and visual mode switch. | The same stages in the native editor. |
| Scroll | Scroll to position plus two animation frames in read mode. | The same probe in the native WebView. |
| Project tree | Projects panel open to the expected row count. | The same probe with the native project panel. |
| Presentation | Editor load, slide switch and present mode toggle. | The same stages with native slide rendering. |
| Export | HTML export from the command palette to the browser download event. | Export preparation to the print document. macOS writes the real PDF. Linux and Windows stop before the OS print dialog. |
| Memory | Chromium JS heap from CDP; other engines report `performance.memory` when present. | Resident bytes or working set for the application process tree, including WebView helper processes when the platform reports them. |

The input probe dispatches one `execCommand` insert, then waits one animation
frame. It excludes driver round trip. The sample includes any product work that
the input triggers, such as save scheduling and index updates. WebDriver text
insertion is recorded separately because it includes driver IPC. Do not compare
an engine that handles one insert with an engine that processes each key.

### Scroll sample timeline diagnostics

A `scrollFrame` budget failure keeps the existing summary line and adds one
bounded numeric line for each scroll sample. The CI gate uses twenty samples. The
line records the run, the scroll ratio, the measured duration, the start time,
the two animation frame times, the requested and applied `scrollTop`, the scroll
room and the number of reported long-task entries that overlap the sample. A
final line records the long-task support and a bounded entry list.

The two-frame timer does not wait for paint or compositing. The timeline can show
a delayed frame or a deferred charge to a later sample. It does not prove the
cause.

The long-task observer is installed once for the scroll samples, only when the
engine lists the `longtask` entry type. It keeps at most 32 entries, performs no
DOM read, and is disconnected in a `finally` block. The observer adds one
callback per reported long task. The first-frame timestamp adds one monotonic
clock read. The second frame keeps the existing end read. If the engine does not
support the entry type, the output says `unavailable`. A zero entry count is not
proof that no stall occurred.

These diagnostics never enter the numeric samples, the summary, the budget, the
exit code or the thrown error. Use them only on a dedicated regression run with a
local report outside the repository. Do not upload the report or print paths,
document text or private data.

### Fixture corpus and budgets

`scripts/benchmark-fixtures/manifest.json` describes the corpus. The repository
keeps `note-small.md`, `presentation.md`, `note-200k-mixed.md`,
`note-600k-mixed.md`, `note-1mb-mixed.md` and deterministic generators in
`scripts/benchmark-fixtures/corpus.mjs` and `mixed.mjs`:

- `note-large` creates about 240 KB of Markdown.
- `library` creates 300 notes of about 16 KB each.
- `project-tree` creates one project with 600 documents in 30 nested folders.
- The mixed notes copy the reported note shape. They have uneven prose, one
  padded table of 64 rows, one list of 96 items and inline base64 images on
  single long lines. `note-600k-mixed.md` has six images and a longest line of
  90,002 characters. Regenerate them with
  `node scripts/benchmark-fixtures/generate-mixed.mjs`, then copy the printed
  descriptors into the manifest.

### Mixed typing suite

`scripts/benchmark-local.mjs` measures the mixed notes in a separate browser
context. The suite closes the measured blind spots of the earlier gate: a
generated note with no image and short lines, a 3000 ms visual typing limit, an
unused long-task observer, and a five-sample p95 that equaled the maximum.

The suite places the caret by text target at four positions: prose middle, table
cell, list item, and a paragraph after the last chart image. Each position runs
three passes of one declared warmup key and twenty measured keys. The gate value
is the median of the three pass p95 values. The report keeps every raw sample,
the heartbeat gaps, and the `sourceFidelityFullReason` counters.

Retain these failure risks:

- A headless engine can omit the `longtask` entry type. The report records the
  support value. A missing long-task entry is not proof that no stall occurred.
- The full plan runs on Chromium only. Firefox and WebKit keep a five-key
  diagnostic probe, because the full plan would exceed the 25 minute job limit.
  Their mixed budget entries are `optional` and stay report-only.
- The tables-removed case is a diagnostic. It compares the same caret with and
  without table lines. It does not prove the cause of a stall on its own.
- The mixed suite uses a short-lived context with one document. A large library
  and project tree are not part of a mixed typing sample.
- A change to a mixed fixture changes the route. Compare the recorded descriptor
  and route reasons before a budget change. The loader fails closed on a
  descriptor drift, a missing image, a short longest line, a small table or a
  short list.

The E2E case `mixed 600 KB table cell publish` in
`e2e/editor-input-latency.spec.ts` asserts that one table-cell key does not
block the main thread for 250 ms. It records the fixture hash, ten per-key
publish-block values and the route reasons in its attached JSON. It fails on the
pre-fix build with about 1.2 to 1.8 seconds.

`scripts/benchmark-budgets.json` holds one baseline set for each platform key:
`web-chromium`, `web-firefox`, `web-webkit`,
`native-linux-webkitgtk`, `native-windows-webview2` and
`native-macos-wkwebview`. A baseline is a recorded p95 for one platform. It is
not a claim that two platforms have equal timings. The default tolerance is
0.25, so a measurement can be 25 percent above the recorded baseline before it
reports `over-budget`. The report always includes the comparison. Pass
`--enforce-budgets` only for a dedicated regression run with a stable machine.

The recorded Chromium baseline near 2.5 s for a document switch uses the
900-document fixture library. This value reproduces the reported desktop
responsiveness problem and is not an acceptance target. Diagnose the stage
before you tighten or raise the value. Keep the matching artifact with any
budget change.

Do not compare these results across platforms, build modes, machines or corpus
counts. A debug native build is slower than a release build. A hosted CI runner
has unequal hardware and a shared CPU.

### Retained benchmark and native risks

- A headless browser does not prove a native WebView result. Keep web and native
  artifacts separate.
- Headless animation frames can be throttled. A large frame delay can include
  engine scheduling and is not always editor work.
- The native benchmark uses a test binary with the embedded WebDriver feature.
  Packaged installers have no test driver. Native timing evidence does not prove
  release performance. Record `buildMode` and compare equal modes only.
- The native matrix uses hosted runners with unequal hardware. A failed platform
  job must keep `results.json`, screenshots, `application.log` and the source
  snapshots.
  The configured output path must receive a report on failure. Record partial
  samples, the read-mode iteration, process state, and diagnostic errors.
  A failed screenshot must not replace the first benchmark error.
- Read mode must not allocate a full-document annotation canvas before the user
  enables annotations. `read-annotations.spec.ts` switches the full native
  benchmark note between Source and Read five times. Keep the canvas dimensions,
  fixture hash, screenshot, and source snapshot. Existing ink must remain visible
  when the user closes the tools. Reload and Clear must remove the ink.
- Linux native tests use WebKitGTK under Xvfb with the DMA-BUF renderer disabled.
  This does not prove compositor behavior on a physical display.
- The benchmark seeds IndexedDB directly. It does not cover the import dialog,
  file picker, disk latency or network conditions.
- A change to a fixture count or generator invalidates a comparison. Compare the
  recorded fixture hashes and corpus counts first.
- A document switch sample includes the pending save flush. A switch on a small
  library is not comparable.
- Small sample counts are explicit in the report. An expensive stage uses five
  samples by default. Treat its p95 as an indication, not a precise percentile.
- Native export evidence stops before the OS print dialog on Linux and Windows.
  Only the macOS run writes the product PDF.
- The native capture workflow uses the command API. A successful browser or
  command result does not prove that an operating-system hotkey is available.
  Hotkey registration on macOS and Windows is recorded only by the CI runners,
  and the system can refuse a shortcut that another application owns.

### Viewport annotation risks

`e2e/read-annotations.spec.ts` checks active ink on 1 MB and 5 MB notes at DPR 2.
The bitmap must fit the read viewport, with a 4096 pixel side limit and a 16 MiB
RGBA area limit. Keep document dimensions separate from bitmap dimensions.
The generated notes use repeated plain paragraphs and record exact fixture hashes.

The projection workflow checks pen, transparent highlighter and eraser pixels after
vertical and horizontal scroll, resize, offscreen culling and a file switch. It
forces article width to exercise horizontal overflow. A separate workflow injects
DPR 16 to test the allocation cap, then checks pointer input at CSS zoom 1.25.
This is not physical-device or native browser zoom evidence. DPR 2 is a real
browser-context setting. Existing cases keep Clear, print, reload and keyboard
coverage. `e2e/image-annotations.spec.ts` retains flattened PNG export and original
image byte checks. Read-view strokes remain temporary and do not enter exports.

The canvas must stay at the same viewport position in the task that changes native
scroll offsets. A delayed scroll event or ink frame must not move the surface.
The same-task scroll regression records the actual offset change, canvas identity,
scroller identity and scroller rectangle before it checks exact canvas coordinates.
It does not replace the original workflow or add a wait before its position check.
An absent scroll, changed surface or changed layout is not position-failure proof.

A viewport overlay can cover scrollbars, escape the scroll viewport or break pointer
input. Keep both canvas dimensions within the scroller client area and keep clipping.
A stationary box can still hold wrongly projected ink. Keep the point-specific
scroll, resize, DPR, pen, highlighter and eraser checks. Keep pointer capture, file
switch, reload, keyboard and print checks. Same-task geometry does not prove correct
stroke projection before a queued redraw or establish a past remote callback order.

The zero-size sticky anchor keeps the canvas in the native scroller for clipping
and wheel input. It must not add document width or height. Canvas position does
not depend on the queued ink renderer. Raster redraw still uses the current scroll
offsets and the existing animation-frame scheduler.

Stroke paint is also queued in an animation frame. The first pen pixel assertion
must run `inkFrame()` after `drawOnCanvas()` and before the unchanged greater-than
100 check. The remote WebKit flake read 43 pixels before that frame. Local WebKit
passed without the wait, so this is a timing precondition, not a product defect.
Do not add a fixed delay or change the threshold.

Clear removes stroke data immediately and clears the bitmap in the queued animation
frame. A completed button click does not confirm that this frame has run. Use the
existing `inkFrame()` helper before the Clear pixel check. Require exactly zero
nontransparent pixels. Do not use a fixed delay or a pixel tolerance. A browser
probe must distinguish pixels before and after the queued clear. A missing canvas
clear must still fail the zero-pixel check after the frame wait.

Scroll also queues canvas compensation. Use `inkFrame()` after the scroll change
and before reading the canvas box. Keep exact viewport y equality. The retained
issue 314 probe observed y=-108 before compensation and y=52 on frame 2. Releasing
a held callback restored y=52. A persistent transform defect still failed the
same equality after the wait. Both positive cases kept ink, content, saved-state,
print and reload assertions. Local evidence does not establish the remote cause.

Run the focused checks against the production preview:

```sh
npm run test:e2e -- e2e/read-annotations.spec.ts e2e/image-annotations.spec.ts --project=chromium --workers=1 --retries=0
npm run test:e2e -- e2e/read-annotations.spec.ts --project=webkit --workers=1 --retries=0
npm run test:e2e -- e2e/read-annotations.spec.ts --project=chromium --workers=1 --retries=0 --grep 'keeps the ink viewport fixed in the native scroll task' --trace=on
```

Keep JSON and HTML reports, source snapshots, command exits, screenshots, engine
versions, OS, build mode and fixture hashes. Long-note cases retain raw intervals
from a scroll change to two animation frames, p50 and p95, estimated canvas bytes
and Chromium heap usage. Other engines report heap measurement as unavailable.
These timings are diagnostic, not a new performance budget or a strict gate pass.
Native Desktop and physical display checks remain separate acceptance work.
The same-task case attaches `native-scroll-position.json` and a screenshot even
when its position assertion fails. Keep that first failure and its trace. A later
green run does not remove the original remote flake or complete issue acceptance.

### Native WebView workflow coverage

`scripts/native-smoke.mjs` runs against the built Tauri binary on its real
WebView. The suite now also records:

- Source and visual note editing, undo, redo and save.
- The project tree row count after a native project import.
- Linked disk save, rename, restart, revocation and stale-write races.
- Focus mode and theme toggles.
- Built-in template creation and the return to the linked note.
- Presentation editing and separate menu and shortcut PDF exports.
- The opt-in quick capture window: command-based opening, a library note, a
  project note, a code snippet, a built-in template, a durable IndexedDB row, a
  reused window, and a cancel path with no new row. The session switches
  windows instead of opening a second WebDriver session. The artifact is
  `native-capture.json`.
- The update standby state: the settings dialog has no update panel, and the
  four update commands are not registered.
- Process memory for the application process tree, startup, reload, save, close
  and template timings, and platform identity from the driver capabilities.
- A failure screenshot, the page state and the last driver response.

The suite does not claim coverage for features that do not exist. The
`features` block in `results.json` records edition capabilities. Do not add a
check for an absent feature. Add one only when the product provides an
observable workflow and the browser suite has a matching case. Desktop AI and
Git have Rust coverage but no interactive WebView capture, because they depend
on credentials or on a repository. Backup snapshots have native command coverage
in `native-desktop-tools.mjs`, which also checks that the update commands stay
unregistered.

The repository keeps browser E2E on Chromium, Firefox and WebKit. A Chromium
browser pass is not a native desktop pass, and a headless WebKit pass is not a
WebKitGTK pass.

### Native window work-area risks

A fixed logical size can be larger than the monitor work area at a high display
scale or on a small screen. A saved window can also restore to an origin on a
monitor that is no longer connected. The quick capture window is frameless and
not resizable, so an oversized window can hide its Cancel and Save controls
with no way to resize it.

A window decoration also counts against the work area. A title bar or frame
makes the outer rectangle larger than the inner content box. A fit that uses
only the inner size can put the lower outer edge below the work area. A
maximized window needs no resize, because a size change can restore it to the
normal state.

The retained failure risks are:

- The main default or minimum size exceeds the logical work area.
- A decoration makes the outer rectangle exceed the work area after a fit.
- A restored main window keeps an origin outside the work area.
- A reused capture window stays sized for a monitor with another scale factor.
- A short work area hides the capture content field or its footer actions.
- A size change moves the window to an origin that belonged to the old size.
- A launch fit shrinks a maximized saved window and restores the normal state.

`src-tauri/src/window_geometry.rs` owns the fit and clamp rules. The fit
subtracts the measured decoration, which is the outer minus inner size, before
it clamps the content size. A maximized window keeps its size and origin. Run
the pure fit cases with:

```sh
cargo test --manifest-path src-tauri/Cargo.toml window_geometry::tests
```

`scripts/native-window-geometry.mjs` runs against the real WebView. It records
the monitor work area, physical and logical window bounds, scale factor, OS,
WebView version and a screenshot for the main window and for the capture window
at launch and after reuse. It checks the main toolbar and every visible button.
At narrow widths, it checks Save, Export and Settings through the command palette.
It also checks the capture title, content field, Cancel and Save. Run it on a
small screen or at a high scale:

```sh
GDK_SCALE=2 NATIVE_TEST_OUTPUT="${TMPDIR:-$HOME/.cache}/deckmark-native-window-geometry" \
  dbus-run-session -- xvfb-run -a -s "-screen 0 1366x768x24" \
  node scripts/native-window-geometry.mjs
```

At that scale the logical work area is 683 by 384 pixels. On a test window
manager without decorations the main window fits at 667 by 368 and the capture
window fits at 560 by 368. A 30 px logical title bar reduces the main content
height to 338 px, so the decorated outer box stays inside the work area. The
artifact `native-window-geometry.json` and the screenshots are local evidence.
Keep the command, source revision, platform and WebView version with them.
Keep the tested binary and its SHA-256 before another build replaces it.

The 30 px decoration is a pure geometry fixture, not a measured native title bar.
On Linux, `src-tauri/tauri.geometry-fixture.conf.json` sets an initial content
size of 650 by 370 logical px. At scale 2, the content fits in the 683 by 384
logical px work area, but its decoration can make the outer window too tall.
The fixture must be non-maximized, have a nonzero vertical decoration, shrink
the content, and keep the outer rectangle inside the work area. The normal
maximized run remains a separate check. Keep Windows, macOS, monitor moves and
DPI transitions separate. A geometry query error can still abort capture
creation; the success runs do not prove that failure path.

Build the fixture and run it with Xvfb and xfwm4:

```sh
npm run tauri -- build --debug --features native-smoke --no-bundle --config src-tauri/tauri.geometry-fixture.conf.json
GDK_SCALE=2 NATIVE_EXPECT_NONMAX_DECORATED=1 NATIVE_TEST_OUTPUT="$PWD/native-window-geometry-fixture" \
  dbus-run-session -- xvfb-run -a -s "-screen 0 1366x768x24" \
  node scripts/native-window-geometry-xfwm.mjs
```

The JSON records the fixture, binary hash, environment and actual bounds. Keep
the binary, build log, run log, JSON and screenshots. The fixture changes only
the initial main-window size and the smoke identity. It is not a physical display
or a production packaging result.

`scripts/native-capture.mjs` also records the main and capture geometry in the
regular native smoke run on Ubuntu, Windows and macOS. It checks the outer
right and bottom edges for decorated windows too. This proves the default work
area on each runner. A Windows WebView2 or macOS high-scale desktop remains an
on-device check, and the script does not simulate a multi-monitor move. Use this
manual procedure and keep the recorded values:

1. On Windows x64, set the display scale so the work area is below 720 by 480
   logical pixels, for example 1366 by 768 at 200 percent with a visible
   taskbar. Repeat at 200 to 250 percent on 1920 by 1080.
2. Launch the Desktop build. Record the monitor work area, the scale factor, the
   inner and outer bounds, the OS version, the WebView version and a screenshot
   of the main window.
3. Open Save, Export and Settings with a pointer, and through the command
   palette. Record each result and whether each control is inside the work
   area.
4. Open Quick Capture. Record its bounds and a screenshot. At a work area
   shorter than 420 logical pixels, check the title, the content field, Cancel
   and Save.
5. Move each window to a monitor with another scale factor. Reopen Quick
   Capture. Record the new bounds and a screenshot.
6. Disconnect the external display and relaunch. Record the restored bounds and
   a screenshot.
7. On macOS Apple Silicon, repeat the launch, reopen, display change and
   reconnect steps with the Dock and the menu bar inside the usable area.

### CI tier and routing failure risks

Browser tests cannot observe Actions event routing or aggregate process exits.
The CLI workflow tests retain these failures: a deferred draft becomes green,
a failed tier decision starts heavy work, a ready transition does not rerun,
or a failed, skipped, cancelled or absent shard passes the final aggregate.
Run `node --test scripts/ci-web-workflow.test.mjs` to exercise the aggregate
shell from the actual workflow and check its heavy-job dependency guards.

The same test keeps the documentation-only class honest. It runs the aggregate
with `class=docs` and three skipped browser jobs, then with each job changed to
`success`, `failure`, `cancelled` and an empty value. Each mixed result must fail.
It also rejects an empty, misspelled, differently cased or unknown class, a
`docs` class with a non-documentation reason, and a `full` class with no reason.

`scripts/ci-changes.test.mjs` starts the real classifier. It retains these
routing risks:

- A root documentation file with a known name must select `docs`, with or without
  an extension.
- A same-named file in another directory, a `docs/` file with an unknown
  extension, a source file, a test file, a workflow file and a policy script
  must select `full`.
- An absolute path, a trailing slash, a duplicated slash, a newline in the path,
  a parent segment or a nested non-documentation path must not reach the cheap
  route.
- An empty change set and every event other than `pull_request` must select
  `full`.
- A missing or malformed event name and an unknown argument must exit nonzero
  with no class on standard output.

`scripts/ci-playwright-image.test.mjs` retains the image-pin risks. A manifest
version that differs from `package.json` or from the three lockfile entries, a
tag that does not match the version, an invalid digest, an untrusted image
repository, and a missing or malformed manifest must fail with no image reference.
`scripts/ci-web-workflow.test.mjs` then runs the resolver shell step from both
`deploy.yml` and `verify-deployment.yml` and checks the written Action outputs.

### Benchmark and native CI evidence

`.github/workflows/desktop.yml` runs these jobs for a Desktop change:

- `web-benchmark` on Ubuntu for Chromium (main and mixed-source groups), Firefox
  and WebKit (all group). Each job downloads the single `web-build` artifact and
  verifies its provenance before it measures. Each Chromium group enforces only
  its own budget metrics; their union covers the full Chromium budget. Local
  report: `$RUNNER_TEMP/web-benchmark-<browser>-<group>.json`.
- `native-smoke` on Ubuntu, Windows and macOS. Each job builds one isolated debug
  test application, records the native source before and after the build, and
  runs `scripts/native-smoke.mjs` on the real WebView. The macOS leg also runs
  `scripts/native-audience-one-display.mjs`, the one-display audience check of
  `docs/testing/presentations.md`. Local results: `native-test-results/`.
- `native-benchmark` on Ubuntu, Windows and macOS. Each job builds its own debug
  test application and measures the benchmark. No smoke process runs on that
  runner. Local report: `$RUNNER_TEMP/native-benchmark.json`, with screenshots and
  the application log beside it. The macOS jobs assert an ARM64 runner.
- `desktop-validation` requires every requested job above to succeed. On a main
  push it also accepts a proven identical pull request tree: the pull request run
  must contain one successful `validate-desktop`, `native-smoke` and
  `native-benchmark` job for each platform, one successful `web-benchmark` job for
  each browser and group, and one successful gate (`scripts/ci-tree-proof.mjs`).

The native jobs keep these risks. A smoke failure must stay visible as its own
failed job and must not be hidden by a benchmark result. The benchmark must not
start while a smoke process is running, or its samples include competing work;
the separate benchmark job starts no smoke process. The source snapshots before
and after each build still identify the exact revision that the binary came from.
The debug application carries the test feature and is never an installer input.

The performance jobs pass `--enforce-budgets` and fail on a non-ok budget
result. A harness failure, missing result or functional native check failure
also fails the job. Shared-runner variance does not turn a failed budget into
a passing result. See [PERFORMANCE.md](PERFORMANCE.md) for the metric contract.

A failed job uploads its report for 3 days: `web-benchmark-failure-<browser>-<group>-attempt-<n>`
holds the benchmark JSON, `native-smoke-failure-<platform>-attempt-<n>` holds
`native-test-results/`, and `native-benchmark-failure-<platform>-attempt-<n>` holds
the benchmark JSON and `native-test-results/`. A successful job uploads no report.
The fixtures are synthetic. Keep local reproduction reports outside Git. Build inputs transferred between jobs and
release deliverables remain separate from test reports.
Lighthouse CI writes its output to the filesystem at `test-results/lighthouse`
on the hosted runner, not to temporary public storage. That output is discarded
with the runner. The existing collection and assertion settings stay unchanged.

## Command-line interface checks

The CLI is a Node process. A browser suite cannot start it and cannot inspect its
exit codes or filesystem refusals. Keep the isolated CLI suite for these failure
risks:

- An output path can escape the working directory through `..`.
- An unsupported format or output extension can create a misleading file.
- A failed check can return a success code in a pipeline.
- Non-deterministic archive dates or path order can break golden files.
- A renderer change can alter the standalone HTML contract.
- A CLI import can enter the Web bundle or the PWA precache.

Run the suite:

```sh
npx vitest run cli/cli.test.ts
```

The suite uses temporary project directories, golden JSON and HTML files in
`cli/test/golden`, and a fixed project archive digest. It records these results:

- The check report and exit code `5`.
- The filtered check exit code `0`.
- Search order and the `deckmark-search/1` schema.
- The inspect report for a note and a presentation.
- The golden render HTML.
- HTML, Markdown, and reproducible ZIP export results.
- Path traversal exit code `4`, usage exit code `2`, and input exit code `3`.

Keep the command, source revision, Node version, fixture paths, and results with
the run. The CLI does not start the GUI, the Tauri shell, or a network service.

## Repeat the browser suite

Browser profiles, downloads, and traces need free temporary storage. If `/tmp`
uses a small memory filesystem, set `TMPDIR` to an empty directory on disk before
the run. Keep any `ENOSPC` failure report and repeat the affected cases after the
storage problem is corrected. Do not treat a failed trace write as an application result.

### Command palette load order

`e2e/palette-load-review.spec.ts` holds a real IndexedDB transaction on
`workspaces` and `templates`. The user types an export query and selects HTML
with ArrowDown. After the transaction completes, saved commands must appear
without changes to the query, focus, or selection. Enter must download the
expected HTML. A second opening must start with an empty query.

Run `npx playwright test e2e/palette-load-review.spec.ts --workers=1`.
Keep the report, source revision, diff, fixtures, screenshots, and exported HTML.
The test runs in Chromium, Firefox, and WebKit.

The export benchmark confirms the named, enabled HTML option directly. Its
measured interval ends at the download event. Completion and byte checks follow
that interval. `exportDownloads` records the filename, byte count, and SHA-256.
On failure, the JSON report retains browser state and errors, then the command
fails. An incomplete run has no budget result.

Run `node scripts/benchmark-local.mjs --browser webkit --runs 5 --build-mode production-static --output ${TMPDIR:-/tmp}/bench/web-benchmark-webkit.json`
against a recorded production build. Keep its build hashes with the report.

### Compact toolbars

`e2e/toolbar-density.spec.ts` checks English and French at widths from 320 to
1600 pixels. The app toolbar must fit one row on desktop and two rows on narrow
screens. Check visible mode labels, control bounds, document rename, and menu
focus return. Retain the measured geometry and screenshots.

`ux-review.spec.ts` also checks 44-pixel touch targets and real 200 percent
browser zoom. Use a short `TMPDIR` path on disk for Chromium persistent profiles.
Long paths can exceed the operating system limit for the browser socket.
Desktop backup controls must keep the same touch target size as Settings.

`e2e/presentation-toolbar-density.spec.ts` checks compact presentation controls
with keyboard and touch input, in both languages. It checks source changes,
exact Markdown export bytes, Present, and focus return. It retains geometry,
screenshots, browser errors, fixture content, and source hashes.
The resize case checks browser error events while the viewport changes from
320 to 1280 pixels. Canvas scale updates must run after resize delivery to
prevent a ResizeObserver notification loop.
At widths below 260 CSS pixels, presentation controls can wrap. The native
200 percent zoom checks verify keyboard access before and after a draft save.
Native PDF checks use the command palette because the direct toolbar action
can be hidden at the default window width. The native export benchmark opens
the palette before it starts the export timer.
The offline status keeps a fixed width. `e2e/toolbar-stability.spec.ts` holds
service worker registration, then checks that the mode button stays under the
pointer when offline preparation completes. Long status text uses an ellipsis.
The 400-section source fidelity case has a 60-second timeout. It types each
character through the browser, exports the file, and compares the exact bytes.
Firefox can use most of the default 30-second limit for typing alone. This
timeout permits the export check to finish; it is not a performance budget.

### Blank lines in Markdown downloads

`e2e/markdown-blank-lines.spec.ts` types two paragraphs with an empty paragraph
between them. The downloaded file must contain blank Markdown lines, without an
HTML placeholder. Check the exact bytes after a mode change, a second edit, and
a reload. Wait for the committed draft before reload.

Shift+Enter must use a Markdown hard break. Preserve HTML that the source
already contains, including a separate `<br />`, code, and table cell breaks.
Markdown parsers do not retain empty paragraph nodes. Source fidelity must keep
the blank lines when the editor mounts again and changes nearby text.
The existing-note cases cover LF, CRLF, reference definitions, and blockquotes.
A visual insertion must change the saved gap even when the parsed block content
stays equal.
After export, click the document to place a caret at its start. ProseMirror can
restore the previous selection after programmatic focus. Check the collapsed
selection before the next key.

Run `npx playwright test markdown-blank-lines.spec.ts table-editing.spec.ts source-fidelity.spec.ts --workers=2 --retries=0`.
Keep the report, traces, downloaded bytes, source revision, command, browser,
environment, and fixture text. The blank-line spec attaches each download.

### Code editor focus after delayed loading

`e2e/code-focus-review.spec.ts` delays the code editor while the user types a
snippet title. The title must retain the complete input and focus. Code must
remain unchanged. The test checks saved bytes, keyboard copy, favorites, and
reload. A second case checks initial focus when no control has focus.

Run `npx playwright test e2e/code-focus-review.spec.ts e2e/snippets.spec.ts e2e/code-editor.spec.ts --project=chromium --workers=1 --retries=0`.
Keep the JSON values, screenshots, source revision, environment, and fixtures.

### Pathological long lines in the code and source editors

One physical line above 16,384 UTF-16 code units selects a reduced editor
configuration. The guard suspends the language grammar, folding, bracket
matching, automatic indentation, image-data decorations and effective line
wrapping. Text, selection, search, undo, manual indentation, save and exact byte
export stay active. A visible status reports the reduced highlighting and the
paused wrapping. The guard removes itself after the content shrinks and a
debounced full scan finds only short lines.

The retained failure risks are a late grammar reply that restores syntax on an
unsafe document, a guard scan that itself blocks input, a stale risk state after
undo or an external replacement, and a fallback that hides lost content. The
browser cases compare stored and exported bytes, keep the selection usable, and
check that ordinary files keep syntax tokens.

The Chromium fixtures are generated in the spec. They cover a 1,000,000-byte
JavaScript line, a 1,000,000-byte minified JSON document, a 100,000-column log
line and a Markdown note with 20,000-character fence lines. Each case attaches
the fixture byte count, UTF-16 length, maximum line length and SHA-256. The
measurement case keeps raw synchronous and next-frame input samples for four
named scenarios: long line, requested wrapping, invisibles and ordinary
grammar. Those samples are diagnostic. The strict platform budgets stay under
the common benchmark owner.

```sh
E2E_PORT=4398 npx playwright test e2e/code-editor.spec.ts e2e/editor-input-latency.spec.ts e2e/json-tools.spec.ts --project=chromium --workers=1 --retries=0
```

Keep the HTML and JSON reports, the attached fixture metadata and measurement
samples, downloads and failure traces. A browser result does not prove native
WebView performance. The JSON worker boundary remains a separate dependency.

### Whole-application review

The presentation-file review found failures in shared workflows. These retained
browser cases check their observable results:

| Spec | Failure risk and retained result |
| --- | --- |
| `durability-review.spec.ts` | Single delete and a delayed cross-tab read can lose the final visual edit. Check restored content, rollback, conflict copies, and history. Record the event intervals. |
| `note-type-guard.spec.ts` | A rejected note edit can remain visible with a saved status. Check source and visual input, the caret before and after rejection, undo, export, and reopened bytes. |
| `read-preview-isolation.spec.ts` | A delayed render can show interactive content from another file. Check the visible preview and link targets during the delay. |
| `editor-state.spec.ts` | Removing the read article can reset its scroll position before storage. A language change can replace a focused search control and send Undo to another control. Check restored positions, search focus, and exact saved content. |
| `presentation-review.spec.ts` | Delayed image insertion can replace newer edits. Check edits made during decoding, file drops, and text shortcuts. |
| `backup-review.spec.ts` | Replace restore can remove trash resources. Repeated merge can duplicate projects or break ID fragments. Check recovery, binary assets, rollback, and downloaded bytes. |
| `project-link-performance.spec.ts` | Unmatched brackets can block Check links and project export. Record heartbeat gaps and verify nested links and exported Markdown. |
| `modal-isolation-review.spec.ts` | File drops can change the document behind a dialog. Error notices can become inaccessible. Check unchanged content after reload and one accessible alert. |
| `save-recovery-review.spec.ts` | A recovered draft can keep a failure warning, or one recovery can clear another draft's warning. Check per-file retry, partial recovery, and durable content after reload. |
| `toast-overlap.spec.ts` | Save warnings can cover actions, leave recovery controls outside the focus trap, or collapse the document list. Check row selection, direct deletion, Retry, and dismiss in Library and its confirmation dialog at 320 and 1280 px, in English and French. |
| `mixed-document-review.spec.ts` | Search, replacement, backup merge, and project export can use the wrong document type. Compare complete deck bytes, literal ID links, relative links, and presenter notes. |
| `ux-review.spec.ts` | Creation cards and titles can clip at native browser zoom. Check English and French, card-child bounds, Cancel visibility, filename editing, and 44 px controls. |
| `slide-guidance-review.spec.ts` | Disabled source and selection actions can have no visible reason. Check contextual guidance and accessible descriptions at narrow and desktop widths. |
| `slide-zoom-review.spec.ts` | The slide header, inspector, and source actions can become unreachable at 200 percent browser zoom. Complete the English and French keyboard workflows and compare exported source. |
| `presentation-responsive-tasks.spec.ts` | Landscape footers can cover Apply, and a smaller visible viewport can hide the focused field. Check the full task matrix, pointer hit targets, reduced motion, and keyboard-height simulation. |

Run these cases against a production build:

```sh
npm run test:e2e -- durability-review.spec.ts note-type-guard.spec.ts read-preview-isolation.spec.ts presentation-review.spec.ts backup-review.spec.ts project-link-performance.spec.ts modal-isolation-review.spec.ts --project=chromium --workers=1
```

Keep the HTML and JSON reports, fixtures, downloads, screenshots, and failure
traces with the command and source identity. Development-server results establish
the correction only. Run the complete production suite before release.

### Command palette shortcut after reload

`e2e/audit-ui.spec.ts` proves a customized palette shortcut persists across a
reload. A shortcut sent before the application is interactive is discarded by
design, so the case waits for `.mdsh-shell[aria-busy="false"]:not([inert])`
immediately after `page.reload()`, as `resetAppState` does. Without that wait a
bootstrap race can fail the case for a reason it does not intend to test. The
readiness wait does not relax the click, the custom value, the chord, the dialog
assertion, or the assertion timeout. Removing the stored override must still keep
the configured shortcut from opening the palette after the app is interactive.

## Documentation check report provenance

A documentation check report belongs to the project that produced it. The
retained risks are a report that stays visible after the project selector
changes, an export that uses the newly selected project name with old report
bytes, an Export button that stays enabled without a completed check, and a
serialized report that gains a non-deterministic field.

`e2e/docs-check.spec.ts` seeds two projects with different diagnostics. It runs
Project A, changes the selector to Project B, and checks that the report and
Export action are unavailable. It then runs Project B and compares the export
name and bytes, and repeats the same rule on the way back to Project A.
The worker case observes the real worker message and errors while the user runs
the five-document fixture. It fails if a main-thread fallback hides a worker
startup error. The fixture includes invalid YAML and checks the returned report.
The full report case checks the named dialog and its `aria-labelledby` value.
It counts the issues through that dialog, then extracts their attributes through
the unique dialog with the same label reference. This avoids a local Firefox
crash in the named-role locator's `evaluateAll` after a count assertion. The
count, issue values, keyboard checks and export assertions stay in place. The
cause of the Firefox crash is not established.

```sh
npx playwright test e2e/docs-check.spec.ts --project=chromium --workers=1 --retries=0
```

Keep the local JSON and HTML reports, downloaded JSON files, and the
`docs-check-provenance.json` and `docs-worker-report.json` attachments with the command, revision, environment
and fixtures. The case proves panel state and export bytes in Chromium. It does
not prove another browser engine, a physical device or a native WebView.

## Version history missing body

A version summary can list a row that no longer exists when its body is read.
The retained risks are a preview that stays in Loading, a Restore action that
targets an absent row, a stale read that replaces a newer preview, and a refresh
that keeps the missing selection.

`e2e/version-history.spec.ts` seeds three version rows. The instrumented E2E
build exposes a one-shot read gate for a version id. The case holds the read,
deletes the row in a separate transaction, releases the read, and checks the
missing status, disabled Restore action and refresh path. A second case holds
an older read, selects another version, releases the read, and checks that the
newer preview stays. A third case restores the missing row with the same id
before refresh. The refresh must read its body again and enable Restore.

```sh
npx playwright test e2e/version-history.spec.ts --project=chromium --workers=1 --retries=0
```

Keep the local reports and the `missing-version.json`, `returned-version.json` and
`out-of-order-version.json` attachments. The read gate is conditional on
`VITE_SOURCE_FIDELITY_METRICS=1`, which the E2E build sets. Production builds
must expose no read gate. This case does not prove an operating-system removal,
a native WebView or a physical device.

## Named versions

The retained risks are a named version that pruning deletes, a list that loads
version bodies, a comparison with the wrong base, a schema upgrade that changes
history rows, and a backup or restore that loses or duplicates a named version.

`e2e/named-versions.spec.ts` checks the name, rename and remove actions, the list
order after a reload, the 10-name limit, and the total of 30 versions. It counts
the body reads of the panel. It creates the exact schema 19 stores, upgrades them
and names an old version. It also checks a backup through a replacement, two
merges and a damaged file. One case uses a phone viewport.

```sh
npx playwright test e2e/named-versions.spec.ts --project=chromium --workers=1 --retries=0
```

Keep the local reports and the JSON and PNG attachments. The spec does not run in
the Firefox or WebKit selection. It does not prove a native WebView or a physical
device.

## Semantic search operation errors

A local IndexedDB failure must not stay silent. The retained risks are an
unhandled rejection from a count, build or query operation, a missing error
state, a failed index write that removes committed rows, a failure that clears a
usable result, and an obsolete failure that publishes after a newer success.
Changing the model during a held index read must invalidate that build. Its late
failure must not show an alert, and its late success must not replace stored rows.
During a held write, a model change must abort the transaction and preserve the
previous model's committed row. The browser case keeps the actual transaction
active with count requests. Its negative control removes the post-write guard.
If the model changes and then changes back during the write, the transaction
must still abort. Its negative control removes model-change invalidation.
The same rule applies when the scope changes and then changes back. Its negative
control removes scope-change invalidation.
Disabling and enabling the index during the write must also abort it. Its
negative control removes opt-in invalidation.
Closing and reopening the panel during the write must abort it even if the
panel component is destroyed before it observes the closed state.

`e2e/semantic-search.spec.ts` patches `semanticIndex` store and index requests in
the page. It delays and rejects a scoped read, rejects an index write, and
waits for an older query read before it starts a newer query. It releases the
older rejection after a different result appears, then waits for its delivery.
The negative control removes the stale-query failure guard. The case checks alert
text, committed rows before and after the failed write, the retry path, the
retained result, and the `unhandledrejection` count.

```sh
npx playwright test e2e/semantic-search.spec.ts --project=chromium --workers=1 --retries=0
```

Keep the local reports and the `semantic-rejection-recovery.json`,
`stale-index-error.json` and `stale-index-success.json` attachments.
Also keep `stale-index-transaction.json`,
`stale-index-transaction-model-return.json` and the negative-control reports.
Keep `stale-index-transaction-scope-return.json` as well.
Keep `stale-index-transaction-opt-in-return.json` as well.
Keep `stale-index-transaction-panel-return.json` and its failing report.
Injected faults are browser evidence. They do not reproduce a real quota limit,
a native IndexedDB implementation or a physical device.

## Search quality

Issue #996 adds a bilingual corpus with expected results. The retained risks are
an evaluation command that ranks differently from the panel, an index build or a
request without a user action, and a different result for another accent or case
form. `e2e/search-quality.spec.ts` covers them. It compares each result list in
the panel with the evaluation command, offline, for the two models. Read
`docs/SEARCH-EVALUATION.md` for the corpus, the figures and the change rule.

```sh
npx playwright test e2e/search-quality.spec.ts --project=chromium --workers=1 --retries=0
```

Keep the `search-quality-ranking.json`, `search-quality-spelling.json` and
`search-quality-exact.json` attachments. They hold the corpus digest and the
result lists. This case does not measure latency on a physical device.

## Documentation check risks

The documentation check must not change files or start requests. A broad scan can
also block the editor or report a malformed example as a real link. The browser
workflow imports a project archive, runs the check twice, opens one issue, and
compares two downloaded JSON reports. It records the stored documents before and
after the check and rejects every external request. Keep the archive, both JSON
reports, the summary artifact, and the browser trace with the command and source
revision.

The focused source fixtures cover code fences, anchors, duplicate headings,
missing images and alt text, traversal, invalid front matter, ambiguous wiki
targets, and presentation image resources. These cases compare exact issue codes
and source positions. The browser suite cannot show every parser boundary without
a large fixture. The E2E case confirms the report order, navigation, and stable
bytes. A remote image is a warning because the checker never downloads it.
Presentation overflow stays under "Not checked" because text layout needs a
renderer and the model clamps element bounds.

```sh
npx playwright test e2e/docs-check.spec.ts --project=chromium --workers=1 --reporter=line
```

Project link reports follow database traversal order. Random document IDs can
change the order between documents. The project link performance test sorts a
copy by document path before comparison. It checks complete issue objects, their
counts, and their order within each document. Keep the original report and ZIP
downloads in the artifacts. To check repeated imports without retries, run:

```sh
npm run test:e2e -- project-link-performance.spec.ts --project=chromium --workers=1 --retries=0 --repeat-each=8
```

## Documentation site export risks

The site export must not change source Markdown, start requests, or write a
partial ZIP. The browser workflow imports a nested project, exports the site,
reads the ZIP in Node, and resolves every local link and asset from each HTML
page. It compares the stored documents before and after the export. It also opens
the extracted site from a `file://` URL with the network disabled, follows one
navigation link, and rejects every external request.

Keep the source archive, the site ZIP, the report JSON, the summary artifact, and
the browser trace with the command and source revision. Run:

```sh
E2E_PORT=4178 npx playwright test e2e/docs-site-export.spec.ts --project=chromium --workers=1 --reporter=line
```

The isolated fixtures cover nested links, anchors, missing local images, external
images, generated HTML escaping, wiki targets, and deterministic file order. The
browser suite cannot inspect every path boundary without a large archive. A remote
image is a warning and the export removes its source. A missing local image is an
error and the export stops before ZIP creation. The exporter and the Markdown
renderer stay in lazy chunks. Run `npm run size` after a change to the export
entry points.

The visual note guard sets a collapsed DOM range at the paragraph end and waits
for browser selection events before paste. This fixture does not test native End-key
navigation. Keep `before-paste-caret.json`, `after-rejection-caret.json`, and
`after-insertion-caret.json` with the exact source and export comparisons. The
post-rejection check must not move the caret.

For source search, open Settings from the search control with the keyboard.
Change the language and close Settings. Check focus before Escape and Undo.
The replacement input and Replace button share a name. Check that each control
keeps its own focus target. Retain the search values, selection, scroll position,
and exact saved bytes before and after reload.

For responsive presentation checks, wait for the creation dialog to close before
using the editor. The previous presentation can remain visible during creation.
Select motion targets and read their styles in one browser task. Require the
filename input and Present button in both samples. Reject non-finite durations
and keep the 0.001-second reduced-motion limit. Retain every viewport cell and
its exact Markdown export comparison.
On a failed pointer hit test, report the covering element, editor bounds, scroll
position, and focused control. A boolean result alone cannot identify a covered
button in a CI-only failure.

Repeat the editor, modal, and responsive workflows with one worker:

```sh
CI=1 xvfb-run -a npm run test:e2e -- editor-state.spec.ts modal-isolation-review.spec.ts presentation-responsive-tasks.spec.ts --workers=1
```

Keep the JSON and HTML reports, focus traces, motion samples, and exported files.

The native zoom fixture uses a local Chromium extension to set browser zoom to
200 percent. It records the viewport width and device pixel ratio and confirms
that CSS zoom remains unchanged. This differs from the CSS zoom scenario in
`presentation-files.spec.ts`. Neither fixture establishes physical phone keyboard
behavior.

The slide zoom fixture lets Playwright own the trace for its persistent context.
Starting a second trace fails before the workflow. Wait for service worker
installation and the normal offline-ready notice to finish before geometry checks.
A zero-notice count before installation does not establish this barrier. Keep the
successful traces as well as the screenshots, focus checks, and exported bytes.

Save-warning checks include a failed Retry from the warning itself, a later
failure after manual dismissal, and recovery of only one failed draft. Trash
rollback must restore an open tab's active ID when no other tab is active. It must
not replace a tab that the user selected while the operation was pending.

For imported document reload checks, wait for the saved indicator and the
exact committed fixture before reload. Record the same draft ID and content after
reload. An import report confirms parsing, not completion of the 400 ms save.
Use the same barrier before a second tab loads an imported malformed presentation.
Check its exact initial source before the remote repair. Keep the local correction
and revision-conflict checks after that repair.

`e2e/offline-review.spec.ts` checks first-use presentation creation, reload, and
source editing after network loss. It also compares Mermaid diagram geometry
online and offline when the document requests another layout. The application
uses Dagre in both cases to keep its offline resource budget. Chromium and
Firefox use offline emulation. WebKit stops the origin server. Each case confirms
service worker control and retains build hashes, requests, and source bytes.

To repeat these cases against the current production build without rebuilding:

```sh
OFFLINE_REVIEW_PHASE=final npx playwright test --config e2e/offline-review.config.ts
```

### Desktop release checks

The Desktop reuse validator must reject missing, repeated, failed, skipped, or
incomplete platform jobs. It must reject a different source SHA, workflow, or run
event. A valid run has one `validate-desktop`, one `native-smoke` and one
`native-benchmark` job for each of Ubuntu, Windows, and macOS, one `web-benchmark`
job for each Chromium group and for Firefox and WebKit, plus one successful aggregate gate. The workflow
trigger must reach the same path classifier for frontend and native changes.

The packaging matrix builds exactly four installers: macOS ARM64 DMG, Windows x64
NSIS EXE, and Linux x64 deb plus AppImage. `scripts/desktop-release-policy.mjs` is
the single policy. It must refuse a missing, duplicated, misplaced or foreign
file, and a name with a removed `.msi` or `.rpm` extension. The collector records
the source SHA and tag beside `SHA256SUMS`. A `packaging_only` run applies the same
collection and checksum steps and creates no tag, release or attestation.

Browser tests cannot observe GitHub job records. The release-review artifact
retains a 75-case runner that executes the workflow's JavaScript with recorded job
fixtures. It includes the pre-fix and corrected results, commands, and hashes.

The native smoke workflow checks presentation creation, editing, source Apply and
Cancel, file restoration, note editing, the project tree, disk access, focus and
theme, built-in templates, and separate menu and shortcut exports on each platform.
Keep both exports under `native-test-results/presentation-pdf/menu/` and
`native-test-results/presentation-pdf/shortcut/`. Inspect the menu result before
the shortcut export starts. macOS checks the native print operation and its PDF
pixels. Linux and Windows use driver capture of the prepared print document; this
does not prove an operating system print dialog. The workflow writes these
results to `native-test-results/` on the runner. A failed smoke job uploads them
for 3 days; a successful job uploads nothing, so they disappear when the runner is
destroyed.

The native presentation color gate must reject white slide backgrounds and white
shape interiors even when borders remain visible. It must also reject missing
borders and missing arrows when slide backgrounds are present. The PDF inspector
uses sRGB pixels, four background patches per page, and a patch inside each filled
shape. Each patch must match the retained Markdown fixture within eight channel
units for at least 99 percent of its pixels. The rectangle fill must differ from
its slide background so a transparent rectangle cannot pass. Keep all page PNGs
and the inspection JSON even when a color check fails.

Repeat the macOS inspection without rebuilding the app:

```sh
swiftc -O scripts/inspect-native-presentation-pdf.swift -o /tmp/presentation-pdf-inspector
/tmp/presentation-pdf-inspector native-test-results/presentation-pdf/menu/native-presentation.pdf native-test-results/presentation-pdf/menu native-test-results/presentation-pdf/native-presentation.md
/tmp/presentation-pdf-inspector native-test-results/presentation-pdf/shortcut/native-presentation.pdf native-test-results/presentation-pdf/shortcut native-test-results/presentation-pdf/native-presentation.md
```

Linux PDF rendering can demonstrate the retained macOS color defect. Only a new
macOS native run can verify the corrected WKWebView and AppKit print operation.

Native build tools can change tracked configuration files. A working diff hash
alone cannot identify those changes. Keep `source-before-build/`,
`source-after-build/`, and `source-runtime/` under `native-test-results/`. Each
snapshot contains the binary Git diff, full porcelain status, source tree ID,
metadata, and any untracked source bytes. Compare these snapshots with the runtime
binary hash before assigning results to a revision.

### Media consent and export

The legacy HTML background case checks that table, header, and cell background
attributes are removed before preview and HTML export. Visible text must remain.
Passive `cite`, `href`, and `usemap` controls check for automatic requests.
The red-first development proof and downloaded HTML are in
`<evidence-dir>/media-background/`. Repeat the seven scoped cases with:

```sh
MEDIA_REVIEW_PHASE=green npx playwright test --config test-results/expert-review/media-consent/background.config.ts
```

The `srcset` case repeats HTML export after the first error is dismissed. Both
attempts must report the same error without a request or download. The existing
isolated media test compares the complete issue arrays and HTML across repeated
preparation, including the expired-blob marker. Its old count of three omitted
two retained `srcset` diagnostics. Evidence is in `<evidence-dir>/media-diagnostics/`.

`e2e/media-consent-review.spec.ts` records requests from HTML media and escaped
SVG paint URLs. It also checks that unsupported `srcset` causes an export error,
local images and fragment paints survive HTML export, and an ordinary remote
image is fetched only after consent. Each test retains its fixture, intercepted
requests, export outcome, screenshot, and any downloaded HTML.

Run `npx playwright test e2e/media-consent-review.spec.ts --project chromium`
for the production workflow. The scoped development proof uses port 4303:

```sh
MEDIA_REVIEW_PHASE=green-final npx playwright test --config test-results/expert-review/media-consent/playwright.config.ts
```

The scoped configuration, source hashes, pre-fix failures, and corrected results
are in `test-results/expert-review/media-consent/`. This development proof does
not verify the production CSP, service worker, native printing, or audio playback.

### Heading navigation and editing controls

- The table of contents must remain available in Source, Edit, and Read modes.
  Check H1 through H6, duplicate headings, source line navigation, and live edits.
  Code examples and front matter must not create entries.
  Empty documents, narrow windows, and focus mode must not reserve a column.
- A delayed table of contents update can shift a link during pointer activation.
  Record the link geometry from its first visible frame until the column appears.
  Require stable geometry, deliver one normal click, and keep the target heading in the viewport.
  Retain the geometry JSON, final screenshot, HTML report, and failure trace.
- Heading level indicators must follow the pointer and caret without changing document content or exported files.
- The link editor must keep a text contrast ratio of at least 4.5 in the light theme.
  Wait for offline readiness before the fixture reload. An unfinished first installation can show a persistent update notice after reload.
- Delayed search results can move option buttons between pointer movement and activation.
  Record replacement-button geometry before and after results. Require one click at the original point to open replacement controls.
- Visual editor mark boundaries can consume an arrow key without moving the selection.
  Select the wiki alias text explicitly. Check the visible selection before replacement, then verify saved Markdown and navigation.
- A Markdown image without a title must open in Edit mode after a reload.
  Normalize absent parser titles before Milkdown validates image attributes.
  Preserve the source image, caption, and export bytes.
- Shortcut help must distinguish editing commands from configurable application commands.
  A changed binding must survive reload and execute its action once.

Run the heading, outline, link, and shortcut workflows with:

```sh
npm run test:e2e -- toc-modes.spec.ts heading-level.spec.ts link-theme.spec.ts keyboard-settings.spec.ts
```

Repeat the project anchor check with:

```sh
npm run test:e2e -- portable-projects.spec.ts --grep "same-document project links"
```

The browser report retains screenshots, fixtures, and measured link contrast.
Its source metadata identifies the commit and working diff.

### Durability and resource pressure risks

- A restored draft can appear unsaved after reload although its content is durable.
  Check the saved label after content restoration. Keep pending writes and write failures visible.
  Do not use an imported modification date as the local save time.
- A process kill before the 400 ms timer can lose the in-memory revision. An
  unload event is not a durability barrier. Record the last committed revision
  separately from the text that existed only in the editor.
- A kill during an IndexedDB transaction must retain the previous committed
  data. A completed backup or workspace barrier must survive a process restart.
- Concurrent saves must retain both branches, including the closed conflict
  copy. A failed conflict write must not replace the original draft.
- Large libraries can fill storage through drafts, history, and trash. Record
  both logical bytes and the browser storage estimate. A quota error must keep
  the save status in error and roll back the whole backup replacement.
- An export can stop at consent, media fetch, image decoding, stylesheet loading,
  or the native dialog. Cancellation must remove progress UI and print DOM,
  preserve edits and the dirty indicator, and permit the next export.
- An external process can replace, rename, or substitute a selected disk path
  while a save is staged. Native permission revocation must serialize with file
  writes. Check actual filesystem contents and retain each result.
- PDF inspection can exceed its deadline through per-pixel AppKit allocations.
  Keep all page images and pixel assertions, with a measured inspection budget.

These workflows use real browser processes, IndexedDB, and the native WebView.
Test-only gates select interruption points. They do not report simulated
filesystem or quota errors as native evidence.

### Durability and resource pressure evidence

Run the focused browser workflows with one worker:

```sh
npm run test:e2e -- abrupt-exit.spec.ts storage-pressure.spec.ts export-cancellation.spec.ts --project=chromium --workers=1
```

| Workflow | Observable result and artifact |
| --- | --- |
| `abrupt-exit.spec.ts` | SIGKILL before debounce, during a live transaction, and after backup, workspace, and conflict writes. The same profile reopens. `abrupt-exit.json` records process IDs, signals, before/after rows, lost memory-only text, and recoverable history. The backup case also retains its downloaded JSON. |
| `storage-pressure.spec.ts` | A seeded xorshift32 corpus has 300 drafts of 32 KiB, 9,000 history rows of about 2 KiB, and 100 trash entries. `storage-pressure.json` records timestamps, table counts, logical bytes, SHA-256 values, and Chromium usage/quota measurements. A real quota override rejects a save and replacement restore. Retry succeeds when quota returns. |
| `export-cancellation.spec.ts` | Cancel consent, a held image response, image decoding, CSS, fonts, and browser print preparation. Each case keeps the draft and dirty marker, removes progress within two seconds, and downloads a subsequent HTML export. |

The crash workflow delays only the save timer or holds a real IndexedDB
transaction at a known point. The transaction and conflict cases request a
flush first. SIGKILL itself does not run an unload handler.
On Unix, it kills the owned process group, including Chromium's storage and
rendering processes. Temporary-profile cleanup has bounded filesystem retries.
It tests browser-process loss, not device power loss or deletion of a profile.
The quota workflow waits 32 seconds for Chromium's bucket-space cache before
each constrained write. This avoids filling the host disk. The decoder workflow
holds the real bitmap operation until cancellation, then releases it to check
that a late result cannot trigger a download.

For native evidence, build and run in sequence:

```sh
CARGO_BUILD_JOBS=2 BASE_PATH='' npm run tauri -- build --debug --features native-smoke --no-bundle --config src-tauri/tauri.smoke.conf.json
node scripts/native-smoke.mjs
```

`disk-races.json` records actual file replacement, external rename, native rename,
symlink substitution on Unix, and permission revocation before a pending write.
Test-only gates wait at most 15 seconds and are absent from normal builds.
On macOS, the runner cancels the actual Markdown, ZIP, HTML, and print panels
through AppKit. The result includes editor content and dirty state. A later
native print operation must produce a complete PDF.

The macOS runner compiles the PDF inspector once with `swiftc -O` (60 second
compile limit). It inspects two separate product exports. Each inspection has
a 20 second internal budget and a 30 second process deadline on both Apple
Apple Silicon CI runner. The inspector renders every page to a 595 by 842
RGBA bitmap, counts both colored image bands, and checks A4 dimensions and the
final paragraph. It retains both PDFs, all PNG pages, extracted text, per-page
timings, and `native-pdf-inspection.json`, including under `repeated-pdf/`.
The parent `results.json` records source, environment, binary hash, and command.

Browser consent checks replace two isolated tests that asserted mocked export
calls. Native panel checks replace the old assumption that a frontend abort can
remove print content while an AppKit panel remains open. Isolated printer-error
and invalid-stylesheet checks remain because these workflows do not cause those
failures through the operating system.

### Image layout and native export risks

- Milkdown can mount an image node before its asynchronous proxy resolves. Never assign the relative Markdown source to the DOM image.
- Test existing and missing project images. Include block images, inline images, queries, and cross-tab document updates.
- Embedded image data can fill the source editor. Hide the payload with a keyboard-accessible
  control. Editing, undo, mode changes, reload, and Markdown export must preserve the bytes.
- A fixed image height can crop pixels when the PDF width guide or window becomes narrower.
  Check wide and tall images, image resize handles, and the saved scale.
- An image taller than the printable A4 area can cross a page boundary. Check its aspect ratio
  and the actual PDF, including the first and last rows of pixels.
- WebKit can display SVG while `createImageBitmap` rejects it. Use the native image decoder
  as a fallback and retain the image limits and sanitization.
- JavaScript `window.print()` can do nothing in WKWebView. The macOS test must use the product's
  native print operation and save a real PDF. A WebDriver screen capture is not equivalent.
- Native print cancellation, asset failure, repeated export, and a long-running dialog must
  restore the editor without deleting the print content before the operation completes.
- Replacing the macOS application menu can remove Hide, Services, Minimize, and Full Screen.
  Native edit commands must reach the active editor, including Undo and Redo. Application
  shortcuts must execute once and respect user overrides.
- Installer renaming can cause collisions or incorrect checksums. Keep architecture checks
  before collection and calculate checksums from the final published names.
- Presentation separators must stay inside code fences until a matching closing fence.
- An initial horizontal rule without a closing YAML marker must not hide source headings.
- An hourly service worker update can fail offline. Editing must remain usable without an
  unhandled rejection.
- Selection ZIP export must keep the content snapshot taken when the command starts.
- System theme changes must refresh diagram colors without replacing editor history.
- Reading mode must restore list markers removed by the global CSS reset. Check nested
  bullets, ordered-list start values, and task lists without duplicate markers.
- A Safari-compatible user agent can report a Linux keyboard platform. Prefer the platform
  for shortcut labels. App commands use one primary modifier: Command on a Mac-reported
  platform and Control on Windows and Linux. `keyboard-platform.spec.ts` holds a Mac-reported
  web case that rejects Control-only N/O/E/F in Source and Edit, keeps the editor Control
  bindings, and checks the Command mode, find and new commands, the Control+Tab file
  exception, a custom binding, dialog focus and composition.
- The offline status label can change between pointer movement and a click.
  Keep the mode buttons at the same position through service worker activation.
  `toolbar-stability.spec.ts` holds real registration, then checks geometry and
  one pointer click in Chromium and Firefox.

Run the focused browser media workflows with:

```sh
npm run test:e2e -- project-media.spec.ts image-layout.spec.ts media-export.spec.ts source-fidelity.spec.ts portable-projects.spec.ts
```

The project media workflow records all requests for private relative paths.
It covers the initial mount and a cross-tab update of the same visual editor.
The attached ZIP contains existing and missing block and inline image fixtures.
The request artifact must contain an empty JSON array.

Run the native build command from `.github/workflows/desktop.yml`, then
`node scripts/native-smoke.mjs`. On macOS, `native-test-results/native.pdf` comes from
the same native print operation as the application. The test supplies a save destination
instead of a print panel. PDFKit checks A4 pages, the final paragraph, and both colored
image borders on one page. It writes page images and `native-pdf-inspection.json`.
Native menu checks inspect shortcut bindings and execute the associated AppKit actions.
Reports include the command, source SHA, working diff identity, binary hash, environment,
fixture, and results.

Use the Node version from `.node-version` and the committed lockfile:

```sh
npm ci --legacy-peer-deps
npx playwright install --with-deps chromium firefox webkit
npx playwright test --ignore-snapshots --grep-invert "Snapshots visuels"
```

Playwright builds the application and starts a new preview server. Each workflow
uses a fresh browser context. Test helpers reset local data. Visual snapshots are
local-only, as specified in [CONTRIBUTING.md](../CONTRIBUTING.md#visual-tests-snapshots).

On a Linux host without a display, prefix the browser command with `xvfb-run -a`.
The scrollbar tests use headed Firefox because its headless mode hides native
scrollbars. CI supplies a virtual display for the same checks.

For the bulk deletion, PDF width, scrollbar, and heading-command workflows:

```sh
npm run test:e2e -- bulk-delete.spec.ts editor-width.spec.ts slash-commands.spec.ts
```

The deletion fixtures stop the browser context clock before the pending edit.
Separate clock installation and pause calls can race with real time and reject the pause timestamp.
Keep the edit, deletion, storage, and reload assertions active when correcting clock setup.
The cross-tab cases use real IndexedDB transactions and BroadcastChannel messages while editor and save timers remain stopped.

## Verify the artifacts

Every browser run produces:

- `playwright-report/index.html`: test results, steps, attachments, and Git metadata.
- `test-results/results.json`: machine-readable results, project settings, source metadata, and timing.
- `test-results/`: failed-test screenshots and traces, plus workflow attachments.
  The PDF width test attaches the actual A4 PDF that it measures.
  Cross-tab tests attach saved document and active-view evidence. Scrollbar tests
  attach screenshots and measured drag positions.

Open the HTML report with `npx playwright show-report playwright-report`. Inspect a
failed trace with `npx playwright show-trace <trace.zip>`. Use the report's file,
test title, and browser project to repeat one case with `--project` and `--grep`.

CI runs sixteen browser shards with one worker each. The protected `e2e` check
requires every planned shard to succeed. Chromium runs all scenarios. Firefox and
WebKit run engine-sensitive persistence, editing, layout, and source checks. CI
partitions the suite with duration-balanced `--test-list` selections, not with
Playwright `--shard`. To repeat one CI shard, build the same plan locally and run
its list:

```sh
npx playwright test --list --ignore-snapshots --grep-invert "Snapshots visuels" --reporter=json > /tmp/all-tests.json
node scripts/e2e-shards.mjs plan --list /tmp/all-tests.json --weights scripts/e2e-shard-weights.json --shards 16 --out /tmp/e2e-plan
npx playwright test --ignore-snapshots --grep-invert "Snapshots visuels" --test-list=/tmp/e2e-plan/shard-3.list
```

A failed CI job uploads its Playwright traces (first failed attempt), screenshots
and JSON report for 3 days. A successful job uploads no report. Fixtures are
synthetic. CI retries a failed test once for diagnosis; a test that passes only on
its retry fails the shard unless `e2e/flaky-quarantine.json` covers that failure, and
a shard stops at its first hard failure. The rules of that list are in
[CI.md](CI.md#flaky-test-quarantine-policy). Keep repeatable local-run evidence in local storage.
Compare its source commit with the release tag before using it.

Source fidelity and library export limits use [source-fidelity.md](testing/source-fidelity.md).
The source comparison algorithm also needs isolated checks. Browser exports cannot
identify which span or semantic check selected a fallback. The retained risks are
word offsets, edits across marks, repeated occurrences, block insertion and removal,
delimiter changes, CRLF, the BOM prefix, final newlines, empty input, and rejection
of a patch that changes meaning. Write these checks before changes to the algorithm.
Use the real Markdown parser and exact strings. Run
`npm run test -- src/lib/source-fidelity.test.ts`. The BOM check uses the same
prefix removal as the visual editor. Browser cases still verify the complete save.
Add `--reporter=default --reporter=json --outputFile=test-results/fidelity-unit.json`
to retain exact test results and path counts in each result's `meta.pathCounts`.

Run `E2E_PORT=4287 npm run test:fidelity -- --workers=3` for sentence edits,
source syntax, line endings, undo, mode changes, reload, and export. Inspect
`test-results/source-fidelity.json`. Every comparison must be exact, with zero
unexpected changed lines. Check test statuses as well as comparison totals.
The BOM import, disk save, and external-conflict browser cases replace the
isolated disk test that expected BOM removal and checked mocked revision calls.
The browser case retains actual disk bytes and confirms that an external
revision cannot be replaced without consent.
Repeat it with `npm run test:fidelity -- --project=chromium --grep "a linked disk file"`.
Its `bom-disk-save-disk-bytes.md` and `bom-disk-conflict-disk-bytes.md` attachments
come from fresh file snapshots. The case compares complete UTF-8 buffers before
it decodes them for the source report. This checks the browser linked-file path
with a real origin-private file handle. It cannot run Tauri native file writes.

## Presentation source action containment

A short landscape viewport can leave a fractional part of the source action
row below the editor scrollport. Retain the full-containment assertion in
`e2e/presentation-toolbar-density.spec.ts`. The row must stay inside the visible
scrollport after an invalid Apply focuses its alert. Keep its normal position
at taller sizes and keep every control reachable by keyboard.

```sh
npx playwright test e2e/presentation-toolbar-density.spec.ts --project=chromium --workers=1 --retries=0
npx playwright test e2e/presentation-mobile.spec.ts --project=mobile-chromium --project=mobile-webkit --workers=1 --retries=0
```

Keep the local reports with the source identity, viewport and locale. Browser
emulation does not prove physical Safari or native WebView behavior. Do not
relax the viewport ratio to accept a clipped action.

## Presentation workflows

Document type comes from content. Notes open in the note editor; valid and
malformed presentation markers select the inline slide editor. The format stays
at version 1 with no database migration.

Retain these failure risks for `e2e/presentation-files.spec.ts` and the existing
presentation workflows:

- New can create the wrong type, create a file after Cancel, or lose keyboard focus.
- Opening, switching, or reloading files can rewrite source or show the previous deck.
- A note action can add presentation data, or a note-only shortcut can edit a deck.
- A fenced or front matter marker can misclassify a note. Invalid metadata can
  incorrectly open the note editor and hide the source error.
- Advanced source can save before Apply, discard a rejected draft, remove the
  presentation marker, or overwrite an external change. Verify Apply and Cancel.
- The inline editor can block global navigation as if it were a modal. Only
  Present must confine focus; Escape must restore the inline editor.
- Presenter notes can be hidden on first open, lost after reload, or included in
  HTML or PDF. Markdown must retain them.
- Creation cards, Export, Advanced, and presenter notes controls can become
  unavailable at narrow widths, with French labels, or at 200 percent zoom.

Run the browser workflows with:

```sh
npm run test:e2e -- presentation-files.spec.ts presentation-editor.spec.ts presentation-format.spec.ts presentation-export.spec.ts presentation-offline.spec.ts presentation-performance.spec.ts --project=chromium --workers=1
npm run test:e2e -- presentation-mobile.spec.ts --project=mobile-chromium --workers=1
```

The editor workflow checks fenced separators, front matter bytes, object editing,
save failures, keyboard playback, selection announcements, focus restoration, and axe results.
The format workflow checks an unknown version, malformed JSON, duplicate identifiers,
an element outside the slide, a marker inside a fence, and a separator inside a fence.
Each failure case must keep the source bytes visible and unchanged.
The export workflow retains the HTML file and the PDF. It checks one PDF page for each slide.
The offline workflow opens the lazy editor after the first installation loses its network.
The performance workflow drags a 20-slide deck and records the interaction budget.

Each run keeps the HTML report, `test-results/results.json`, traces, screenshots,
and the attachments written by the workflow. Keep these files local.
The source metadata in the JSON report identifies the commit, working diff, Node
version, and browser projects. Do not upload reports to GitHub.

At the end of each presentation-file run, record a summary in
`test-results/presentation-files-<revision>.json`. Use the tested source revision
in the name. Include the exact command, source revision and working diff
identity, platform, Node and browser versions, fixtures, pass/fail/skipped
results, and the path to `playwright-report/index.html`. Include paths to the
retained Markdown, HTML, PDF, and screenshot evidence as applicable.

Record the responsive and first-use review with that artifact. Test widths 320,
360, 390, 768, 1024, 1280, and 1440 in portrait and landscape, English and French,
200 percent zoom, and reduced motion. Review creation, editing, presenter notes,
Present, and Export. Record keyboard-only and human screen reader checks
separately from axe and accessibility-tree assertions. Mark a check that was not
run as **not run**. This test plan does not report a passing run or manual review.

See [presentation scenarios](testing/presentations.md) and the
[presentation file review](testing/presentation-files.md). The release gate also
requires `npm run check`, `npm run lint`, `npm run test`, `npm run build`, and the
full E2E suite because document types affect navigation, storage, export, and PWA
paths. A focused run does not replace that gate.

## Read navigation lifecycle

Issue #618 keeps read navigation continuity separate from draft durability. The
read view writes the position when the document becomes hidden, and it keeps a
per-file live offset for a same-file rerender. A lifecycle save skips a deferred
render that can report a clamped zero. The restoration still assumes that
`sessionStorage` survives the reload. It does not claim survival after an
operating-system process discard.

`e2e/read-lifecycle.spec.ts` runs six workflows in each desktop browser
project. The Chromium, Firefox and WebKit projects select the file, so a normal
full run checks all eighteen cases:

- A changed position is saved on `visibilitychange` without `pagehide`. A repeat
  hidden event keeps the deep position, the active file does not change, and a
  wake does not move the document.
- A `pagehide` event, a file switch and a mode switch that destroys the view
  each save the active file offset. Reopening the view restores that offset.
- A reload that keeps `sessionStorage` restores the saved position.
- A same-file theme rerender keeps the live position instead of the older cached
  position.
- A project link with a fragment wins over a stale cached read offset. The test
  opens the target, scrolls deep, returns to the source note and follows the
  fragment link. It checks the heading position and the settled scroll offset.
- A short source note opens a target with a deep cached position. A
  MutationObserver hides the document after the final render marker and before
  the restore animation frame. The stored deep read position must remain. The
  test also checks the normal restore and a reload.

The read view owns a pending restore from the time it schedules an animation
frame until the frame applies the saved offset. A lifecycle save must not treat
the initial scroller offset as authoritative in that window. The live user
offset still wins. A newer restore token supersedes an older restore, and an
older callback cannot clear the newer guard.

The WebKit run gives the pending restore case a 240 s budget. Two long notes,
one reload and the restore poll can exceed the 120 s budget while the machine is
busy. The extra budget does not change an assertion or a wait condition.

Run the file in all three desktop projects:

```sh
E2E_PORT=4203 npx playwright test e2e/read-lifecycle.spec.ts \
  --project=chromium --project=firefox --project=webkit \
  --workers=1 --retries=0
```

Keep the JSON attachments with the fixture hashes and the screenshot. The suite
does not simulate a physical iPhone or iPad background cycle, an installed PWA
relaunch, or a native Tauri WebView. It does not prove that an operating-system
process discard keeps `sessionStorage`.

## Cancelled read ink

Issue #626 separates a committed release from an interrupted gesture. `pointerup`
commits the stroke. `pointercancel` and an unexpected `lostpointercapture` remove
the partial pen, highlighter or eraser stroke from the band index and repaint the
viewport. A later `lostpointercapture` after a completed release must not remove
the committed stroke.

`e2e/read-annotations.spec.ts` adds two Chromium cases. They record the real
`pointerId` from `pointerdown`, dispatch `pointercancel` or `lostpointercapture`,
and check canvas alpha before and after the event. They also check a scroll away
and back, a later valid stroke, and the existing Clear, print, reload, large-note
and mode-switch cases. Canvas pixels and the repaint check are the observable
index evidence. The index is not exposed to the test.

## Cancelled image annotation gestures

`src/lib/components/ImageDocument.svelte` uses the same cancelled gesture
contract for image pen, highlighter and eraser input. `pointerup` commits exactly
once. `pointercancel` and an unexpected `lostpointercapture` discard the active
stroke, repaint the image and committed strokes, and keep the redo stack. The
handlers match `pointerId`, so a second pointer cannot extend or end the active
stroke.

`e2e/image-annotations.spec.ts` adds two Chromium cases. The pen case draws a
committed stroke, undoes another stroke to fill the redo stack, cancels a partial
stroke and checks the pixel, the redo state and the flattened export. It then
replays redo, draws a later stroke and clears the ink. The second case cancels
highlighter and eraser input, checks the exact restored pixels, cancels a
capture, and sends a pointer id that does not match the active pointer before a
later valid move and release.

## Modal initial focus risks

The shared `focusTrap` action moves initial focus to the first tabbable control
when a dialog mounts. The retained risks are a double focus bounce with a panel
that focuses its own control, focus in an inert or closed lower dialog, a nested
prompt that loses focus, a pending frame that runs after close, a restore to the
body or to a removed palette option, and a changed mobile drawer activation
behavior. A delayed first animation frame must not leave Escape outside the
newly opened dialog.

`e2e/modal-initial-focus.spec.ts` opens Collections, Export Profiles, Document
properties, Linked content blocks and AI. It checks `document.activeElement`
inside the foreground dialog, the header Close button, Tab and Shift+Tab wrap,
the actual restore target after close, a keyboard-only palette route, an
unsaved editor change, trigger restoration, rapid close and reopen, a nested
project prompt, and a delayed lazy chunk. It attaches `initial-focus.json`,
`keyboard-focus.json`, `unsaved-input.json` and `delayed-lazy-focus.json`.
Each named dialog restores focus to the visible Palette de commandes button.
The keyboard route restores the sidebar file control. The unsaved editor route
keeps the text and restores the editor.
The early-Escape case holds animation frames while Collections opens. It records
focus and verifies that Escape closes the dialog before the frames are released.
Keep `early-escape.json` and the failing pre-fix report.
## Front matter numeric input risks

Keep the raw text of a numeric front matter field until the value is complete. The
measured risks are a cleared field that becomes `0`, a lost negative sign, decimal
point or exponent marker, a moved caret, an incomplete number that saves as another
value or an empty YAML scalar, and a numeric value that no longer round-trips through
Source and Properties. A quoted string must stay a string.

Keep typed number parsing separate from source classification. A typed field may accept
a signed leading dot. Source classification must use the decimal grammar of js-yaml and
must require a finite result. `-.5`, `+.5`, `1e999` and `1e309` are strings in the
parser. They must show the string kind and keep their exact text. Hex, octal, binary,
`.inf` and `.nan` keep their earlier string treatment in this panel.

`e2e/frontmatter-properties.spec.ts` types every character with real key events. It
asserts every recorded value and caret, not only the final value. It covers `12` to
`-12.75`, `-2.5` to `0.125`, `1e3` to `1000`, a blank field, a lone minus sign, and the
parser string tokens `-.5` and `1e999`. The invalid cases must keep the typed text,
focus the field and leave the source unchanged. A removal case must delete an overflow
token without a silent no-op.

Saving a property must make that local change undoable in the mounted Source
editor without removing unrelated note content. Redo must restore the saved
value. A change received from another tab must not become a local undo step.
The browser cases check both paths and reload the redone value from storage.

Run:

```sh
E2E_PORT=4203 npx playwright test e2e/read-annotations.spec.ts e2e/read-lifecycle.spec.ts e2e/image-annotations.spec.ts --project=chromium --workers=1 --retries=0
```

Physical iPhone and iPad touch, Apple Pencil cancellation, iPad trackpad
cancellation and native desktop WebView pen input remain separate hardware
checks. A synthetic `PointerEvent` does not prove those devices. A flattened PNG
check proves the decoded export at the sampled points, not a native print or
display pipeline.

The cancellation cases record raw evidence, not only claim flags. The read cases
store canvas alpha at each sampled coordinate and phase, plus the final
nontransparent pixel count. The image pen case stores RGB and alpha at each
sampled canvas and export coordinate, the exported PNG byte length and SHA-256,
and attaches the flattened PNG. The image tool case stores the baseline,
interim and restored RGB values. Keep these values with the report.

E2E_PORT=4207 npx playwright test e2e/modal-initial-focus.spec.ts \
  --project=chromium --project=firefox --project=webkit \
  --workers=1 --retries=0
E2E_PORT=4207 npx playwright test e2e/mobile.spec.ts \
  --project=mobile-chromium --project=mobile-webkit \
  --workers=1 --retries=0
```

Keep the JSON and HTML reports, the command, the source revision, the working
diff and the first failure. Browser runs on Chromium, Firefox and WebKit, and
the mobile Chromium and WebKit emulation, do not prove physical iPhone or iPad
Safari, VoiceOver, a hardware keyboard, a physical IME, a native WebView or the
software keyboard outcome. The unsaved-input case measures editor content, not an
unsaved input or select form field.
E2E_PORT=4205 npx playwright test e2e/frontmatter-properties.spec.ts \
  --project=chromium --project=firefox --project=webkit --workers=1 --retries=0
```

The spec attaches `frontmatter-number-input.json` with every sample,
`frontmatter-number-invalid.json` with the blocked values and
`frontmatter-source-numbers.json` with the parser string tokens. A test that reloads a
just-saved panel waits for the durable IndexedDB row before the reload. The toolbar
sync badge can stay pending after the draft is durable. It is not the reload boundary.

Chromium, Firefox and WebKit key events do not prove a physical iPhone or iPad software
keyboard, a hardware keyboard, a native IME session or a Tauri WebView. Those checks
stay separate.

`e2e/frontmatter-number-touch.spec.ts` repeats the two numeric retypes and the blocked
incomplete value in the mobile Chromium and mobile WebKit projects. The desktop
projects ignore this file because it needs a touch pointer. A touch project
hides the desktop welcome and rename controls, so the case seeds one draft through
IndexedDB and reloads. It taps the field, presses End and Backspace with real key
events, then types each character. Every step records the DOM value and the caret.
The case checks the `inputmode="decimal"` hint that a numeric soft keyboard reads, the
saved Markdown and the reopened `nombre` kind. Run:

```sh
E2E_PORT=4205 npx playwright test e2e/frontmatter-number-touch.spec.ts \
  --project=mobile-chromium --project=mobile-webkit --workers=1 --retries=0
```

Keep `frontmatter-number-touch.json` and `frontmatter-number-touch-invalid.json` with
the viewport, touch capability and user agent. The viewport, the tap and the key
events are emulated. A physical iPhone or iPad software keyboard, an iPad hardware
keyboard, a Windows WebView2 window and a Linux WebKitGTK window remain manual
checks. A desktop or emulated pass is not a native result.

## Command palette pagination and search result activation

Keep the pagination action outside the command listbox. The retained risks are a
button inside the listbox, an owned listbox child that is not an option, a page
that drops the query text or the input focus, and a disabled command that runs
from a pointer or a keyboard event. `e2e/palette-pagination.spec.ts` seeds 220
workspaces, pages with the keyboard, checks the option count and the axe result,
and checks small, empty and disabled states.

Keep one activation target for each search result. The retained risk is a nested
button that owns the action while the announced option has no handler.
`e2e/search-replace.spec.ts` checks the option accessible name, the absent nested
button and tab stop, keyboard activation, and a real mouse click on the option.

Run:

```sh
E2E_PORT=4211 npx playwright test e2e/palette-pagination.spec.ts e2e/search-replace.spec.ts \
  --project=chromium --project=firefox --project=webkit --workers=1 --retries=0
```

The spec attaches `palette-pagination.json`, `palette-small-states.json` and
`search-option-activation.json`. A browser run shows the structure and the
handlers that the DOM exposes. It cannot prove what a screen reader announces or
which element a screen reader activates. Emulation does not reproduce the iOS
gesture model, the PWA process, or a native WebView accessibility bridge. A
physical check must enable VoiceOver, open the palette with more than 100
commands, find and activate Show more, and navigate to the new options. Repeat on
iPadOS Safari with a hardware keyboard. Then activate a search result option and
confirm that the correct file and line open. Record the OS, browser and each
announcement.

## Export profile listbox risks

Keep one Tab stop for the profile listbox. The measured risks are one Tab stop per
profile, missing ArrowUp, ArrowDown, Home and End, no active option for assistive
technology, arrow navigation that activates a profile for exports, a selection,
`aria-selected` or editing form that disagrees after keyboard or pointer input, and a
selected option outside the visible scroll window. Focus must stay inside the dialog
after delete, import, rename, format change or active status change. A 375 px viewport
and simulated CSS zoom must keep the same model.

A scrollable panel body can become its own Tab stop in Firefox. The export profile panel
marks that container `tabindex="-1"` so the listbox stays the one Tab entry. Keep the
selected option visible when the listbox receives focus and after Add.

`e2e/export-profiles.spec.ts` imports 1, 2, 30 and 100 profiles. It checks one Tab into
the listbox, one Tab to the first editing field, the `tabindex` values, the active
descendant, arrow and Home and End selection, and an unchanged active profile before
the Use action. It also checks pointer selection, focus retention, scroll of the active
and newly added option, and a 375 px viewport with CSS zoom at 200 percent. Recovery
from a stale selection id is source-reviewed; it has no dedicated stale-id E2E case.

Run:

```sh
E2E_PORT=4205 npx playwright test e2e/export-profiles.spec.ts \
  --project=chromium --project=firefox --project=webkit --workers=1 --retries=0
```

The spec attaches `export-profile-listbox-navigation.json`,
`export-profile-focus-retention.json`, `export-profile-scroll.json` and
`export-profile-viewport.json`. CSS zoom is a simulation. It does not prove the browser
zoom control, a physical iPad keyboard, VoiceOver, NVDA, Windows WebView2, Linux
WebKitGTK or macOS WKWebView.
## Native Git diff review and quick-capture template race

Two DeckMark Desktop workflows do not have a DeckMark Web surface. Keep one
isolation choice for each workflow, not a duplicate unit set beside the stronger
browser or native check.

### Git diff review beyond the 2000-line preview

The retained risks are a late diff response for another file, an unreachable
final hunk, a lost selected path or worktree/staged mode, a staged view that
shows worktree lines, a whole-diff DOM mount, an exact last-page range, lost
keyboard focus at a page bound, a section control that Tab cannot reach, a stale
scroll offset that hides the start of a section, an aria-disabled control that
moves the list, a native 1 MiB rejection shown as a generic error or an empty
diff, a partial preview confused with a full review, a stale page after a
refresh, and a stale Git error that remains after a valid diff loads.
The panel keeps a 2000-line page, shows the current range and section count, and
offers first, previous, next, and last section controls. The last section states
that all lines are reviewable. A native output rejection shows a separate
size-limit state. A section change resets the list scroll to the section start.
The Last control moves the list to its end so the final hunk is visible without
another scroll. A control at its page bound returns before it changes the page,
scroll, or focus.

`e2e/git-diff.spec.ts` is the retained Git review check. It is a real Chromium
workflow against a DeckMark Desktop build with a Git and project command
fixture. It checks the bounded first page, scrolls it to its end, activates the
last section by pointer, requires the final marker inside the list viewport,
keeps the path and mode, returns to the first page by keyboard, requires
scrollTop 0 and line 0001 inside the list viewport, checks the First and Next
boundary controls do not move the list or focus, checks the separate 1 MiB
state, and checks a generic Git error. A separate GitPanel component set was
removed because it duplicated this stronger browser case and could not measure
layout, scroll, or viewport reach. The 1 MiB state in this Chromium workflow is a
fixture; the real backend rejection is proved by the native case below.

The workflow now moves between the four section controls with real Tab and
Shift+Tab presses. It requires focus on each control in DOM order, activates the
last section and the first section with Enter, and keeps focus on the activated
control after the row count changes. It uses a second distinct 2600-line staged
fixture. A mode change must return to the first section, show the staged marker,
and show no worktree line, then the reverse for the worktree view. The selected
path heading stays visible through both modes. The 1 MiB state must have no diff
rows. A generic error from one file must disappear when a valid diff loads.
These checks prove Chromium keyboard traversal, not native Tab traversal,
screen-reader output, or a physical keyboard.

The Desktop workflow is opt-in because the default Playwright server builds DeckMark Web, where the Git panel cannot mount. `playwright.capture.config.ts` builds the Desktop
edition and serves it. Run the file with one worker and no retries:

```sh
GIT_REVIEW_DESKTOP=1 npx playwright test e2e/git-diff.spec.ts \
  --config=playwright.capture.config.ts --project=chromium --workers=1 --retries=0
```

The default suite skips this file because the standard server is DeckMark Web. A
Chromium result is not native WebView proof.

`scripts/native-git.mjs` prepares a real repository with a 2600-line worktree
change in `long.md` and a distinct 2600-line staged change in `staged.md`. It
opens the native project, checks the worktree page and final hunk, checks the
staged page and final hunk, checks the staged file has no worktree diff, returns
to the staged diff, then returns to the worktree diff. The script focuses the
Last control, sends a real X Return key with `xdotool` when `DISPLAY` is
available, tries WebDriver key actions, and falls back to a pointer click. It
records the focus result, the activation method, and the fallback. A Linux
WebKitGTK run with `xdotool` activated the control; a run without it records the
focus path and the pointer fallback. `scripts/native-smoke.mjs` calls it after
the native capture scenario.

The same native case adds `huge.md`, a real worktree change whose measured
`git diff` output is 1,176,171 bytes against the backend cap of 1,048,576 bytes.
It selects the file in the real Git panel and requires the distinct size-limit
message, with no empty diff, generic error, or partial preview. A direct
`git_diff` command for the same file rejects with exactly
`Git output exceeds the 1 MiB limit`. The staged and
worktree paging, final hunks, boundary controls, selected path, and row bounds
stay unchanged. `native-git.json` records the diff byte count, cap, UI state,
and message; it does not retain the large fixture content. The retained
native-smoke binary was built at 25f6388 and reused after its SHA-256 and app
source equivalence were checked. The retained copy has SHA-256
20dc0c6774ecb7c1bf97d528a8e3478fd998c7df8f02478ff39b95c12109f42b. The final
head differs only in `scripts/native-git.mjs`; no rebuild was needed. Keep `native-git.json`, the
repository head, the fixture SHA-256 values, the row counts, the range state,
the staged and worktree markers, the output-cap result, the keyboard result,
and the browser and native runtime identity with the report.

A Linux WebKitGTK result does not prove Windows WebView2 or macOS WKWebView.
High-DPI and keyboard-zoom checks remain separate. Linux high-DPI at a
non-default scale may also require the separately owned PR625 window geometry
fix; this stream does not edit its Rust files and does not treat simulated scale
as physical hardware. The Chromium workflow still mocks the 1 MiB rejection; the
real backend rejection is proved on Linux WebKitGTK.

### Quick-capture late template resolution

The retained risks are a late template result that replaces typed text or typed
whitespace, an older A result that overwrites a newer B choice, a reset, cancel,
or save that receives a late write, a note template that fills a snippet, a
note-to-snippet-to-note round trip that revives the old request, a cleared
selection that still applies, a body or title that is typed then cleared, a
typed title that is replaced, a missing or rejected template without a useful
error, a late rejection after a superseding edit, an unhandled rejection, a
settlement after unmount, and lost focus after a superseded result.

The component stores a capture generation and a template request counter. It
rechecks the body, title, selected id, kind, and generation after each await. A
body input, a title input, a paste, a kind change, a template selection, reset,
save, cancel, and component teardown invalidate pending work. A kind change
clears the template selection. Only the current request may set the title, body,
and focus. The textarea and title stay editable and the publication path does
not take focus from a superseded edit.

Keep the QuickCapture component cases. Issue 638 explicitly requires deferred
component cases for lifecycle races that a browser workflow cannot force, and
the default DeckMark Web server cannot mount the capture window. The file uses
deferred `resolve()` promises, input actions, a reset listener, and capture-kind
changes. It keeps the PR 613 composition cases and covers the body and title
typed-text races, whitespace, typed-then-cleared, A/B out-of-order, reset,
cancel, kind switch, note-to-snippet-to-note, cleared selection, unmount, the
normal empty-form application with focus, a missing template, a superseded
rejection, and a current empty-form rejection. Run
`npx vitest run src/lib/components/QuickCapture.component.test.ts --maxWorkers=1`.

PR 613 also adds IME cases to this file and a composition guard to
`handleKeydown`. The merged file keeps both test groups. This stream does not
change the IME guard.

`scripts/native-capture.mjs` adds a native race case. It uses a programmatic
value assignment and input event, not physical typing. It selects a template and
writes the body before the dynamic import and IndexedDB read can resume, waits,
and checks that the programmatic body and the empty title remain. Keep
`native-capture.json` with the other capture evidence. A native Linux WebKitGTK
run does not prove Windows WebView2 or macOS WKWebView focus and lifecycle, and
it does not prove a physical keyboard or IME.


## Version 2 accessibility

The project tree, split view, history comparison, and disk comparison must support keyboard operation.
Check initial focus, focus confinement, focus restoration, scroll access, and text contrast.

Run `npm run test:e2e -- v2-accessibility.spec.ts --project=chromium`.
The Playwright report retains screenshots and axe results.
Wait for interface animations before the contrast check. Keep all serious and critical violations as failures.

## DeckMark Relay design

The Relay checks retain these failure risks: a first visit can follow a light OS
instead of the dark default; a saved theme can be lost; touch targets can be too
small; the toolbar can overflow; list semantics and keyboard focus can be lost.
A library with more than 80 documents can hide rows if virtual offsets do not
include the height of touch controls or a second line for project paths.

Build the app, start a preview, then run the design check in another terminal:

```sh
npm run build
npm run preview -- --host 127.0.0.1 --port 4893 --strictPort
RELAY_URL=http://127.0.0.1:4893 node scripts/relay-review.mjs
```

The check uses the Night survey document. It captures dark and light views at
1440 by 900, 820 by 1180, and 390 by 844 pixels. It asserts tagged axe results,
44 px touch toolbar targets, theme persistence, system theme changes, drawer
focus, and reflow at 320, 600, 768, and 1024 pixels. It keeps screenshots and
`test-results/relay/validation/browser.json`, including the command, source
revision, working diff hash, environment, fixture, and results. These checks do
not replace review with assistive technology on physical devices.

Filled danger buttons must keep readable text in both themes. Check the disk
conflict and replacement dialogs with axe. The System theme fixtures must select
System explicitly because the first visit starts dark. Reading and slide views
must show one checkbox per task without an additional list marker.

Run the full browser suite on Linux with a virtual display:

```sh
xvfb-run -a npm run test:e2e -- --ignore-snapshots --grep-invert "Snapshots visuels" --workers=4 --output=test-results/final-e2e
```

The final browser output is in `test-results/final-e2e/`. The HTML report and
JSON result use the standard paths above. Use a separate output directory to
keep capture evidence from an earlier run.

### Native text export source bytes

The browser cannot run the Tauri export bridge. A UTF-8 decode in that bridge can
remove a Markdown byte order mark before the native write. Keep one isolated
integration case for this failure. It supplies the native picker grant and writes
the bridge output to a real temporary file. Compare the saved bytes with the
export Blob. Do not replace this check with a mocked call-count assertion.
Run `npm run test -- src/lib/disk-tauri.test.ts` to repeat this case.

The drag performance fixture waits for a stable object after it closes Source
view. A pending canvas resize can move the screen baseline without a drag error.
Keep the movement and frame-time limits. Retain measurements before assertions.
The disk source fixture retries a fresh File snapshot while a write completes.
A browser can reject an older snapshot with `NotReadableError` during that write.
The fixture must still compare the committed file bytes and the rejected branch.

## Project explorer and project drops

The project explorer keeps its expansion state in `mdsh:project-expanded`.
`e2e/project-explorer.spec.ts` checks these failure risks through the browser:

- A document switch or reload can lose the expanded folder state.
- A project document can appear twice or receive a new identity when it opens.
- A drop can place a file in the wrong folder or steal an operating system drop.
- An accepted drop can leave the editor overlay in place. `e2e/drop-overlay-projects.spec.ts` drops one Markdown file on a project row and expects the overlay to go and the file to join the project. The row stops the drop event, so the window handler never sees it, and only a capture-phase clear removes the overlay.
- A name conflict can overwrite an existing document.
- A folder move can break Markdown links, wiki links, or image paths.
- A cancelled conflict can leave a partial move.
- A path traversal or unsupported file can change the project before it fails.
- A large folder can block the interface without bounded rendering.

The spec records the stored drafts, the rewritten Markdown, a screenshot, and a
JSON report with the expansion keys or the drop result. It also records a
heartbeat for the 320 document fixture.

Run the focused workflow with:

```sh
npx playwright test e2e/project-explorer.spec.ts --project=chromium --workers=1 --retries=0
```

The operating system directory case uses `webkitRelativePath` on a synthetic
`DataTransfer`. Chromium does not give `webkitGetAsEntry` entries to a synthetic
drag, so the test checks the relative path fallback. A manual desktop drag of a
real directory is still necessary for the entry traversal branch. The test does
not reproduce a denied operating system permission or a real storage quota
failure. The move transaction is the rollback boundary for those failures.

## Local diagnostics report

`src/lib/diagnostics.test.ts` plants sentinels in error messages, unsafe error
codes and document text. It checks that the automatically collected report keeps
error names only, keeps structural statistics only, and reports unknown values as
null. `e2e/diagnostics.spec.ts` plants a file name, document body and API key,
builds a report from Settings through the command palette, and checks that:

- the preview and the downloaded bytes are identical;
- all sentinels are absent;
- no network request occurs while the report is built;
- Cancel leaves no preview and downloads nothing.

Run `npx playwright test e2e/diagnostics.spec.ts --project=chromium` and keep the
preview and downloaded JSON attachments. The issue template asks for the optional
bundle and warns that free text can contain sensitive data.
## First-run and storage recovery

`e2e/first-run-recovery.spec.ts` denies IndexedDB, checks the visible blocking
message and the retry action, restores storage access, and verifies that the retry
loads an empty library without deleting data. The artifact records the retry and
the row count. This covers a first visit where the storage API fails. The browser
can recover after the user restores access; the library is not reset.

The other first-run risks reuse existing specs instead of a second harness:

- Quota failure and draft preservation: `e2e/storage-pressure.spec.ts`.
- Prepared app offline and stale cache: `e2e/offline-review.spec.ts`.
- Remote media consent: `e2e/media-consent-review.spec.ts`.
- Reload during a pending save: `e2e/durability.spec.ts`.
- Corrupt archive refusal: `e2e/format-compat.spec.ts` and
  `e2e/project-archive-risks.spec.ts`.

A first visit with no cached application and no network cannot show DeckMark's
own error interface. That case is a browser limitation, not an application test.
Offline guarantees start after the service worker installs the required assets.

The **Ready offline** label comes from service worker activation. If registration
fails, Settings shows **Offline cache unavailable** and a retry action. The retry
runs the existing registration path. It does not claim that an uncached first visit
can recover without a network.

## Optional AI privacy and review

`e2e/ai-idle-privacy.spec.ts` configures a mock provider, enables AI, and then
edits and imports documents. It checks that the request count stays at zero until
an explicit action. The mock provider uses a loopback-style host name and no real
credential or paid call.

The other AI requirements reuse existing coverage:

- disabled state, session key lifetime and local storage exclusion:
  `e2e/ai-settings.spec.ts`
- reviewed context, streamed reply and cancellation: `e2e/ai-panel.spec.ts`
- stale patch refusal and scoped application: `e2e/ai-patches.spec.ts`
- patch parsing and adversarial fixtures: `src/lib/ai/patches.test.ts`

Web keys stay in tab session storage. Desktop keys stay behind the native
boundary and are tested by the Rust vault suite. A failed provider request must
leave the editor state intact; the existing error cases assert this.

## Agent and MCP checks

The agent feature has four test layers. Each layer reports its own failure.
Run them from the repository root.

1. The Rust tests: `cargo test --manifest-path src-tauri/Cargo.toml --locked`.
   The `agent_adversarial` target holds the threat model cases of issue #994.
   The `agent_live` target holds the live socket cases. The lib target holds
   the consent store, the token file, the session and the installed skill
   copy tests.
2. The MCP contract: `npx vitest run cli/mcp.test.ts --maxWorkers=1` with
   `DECKMARK_MCP_BIN` set to the absolute path of a built `deckmark` binary.
   Without the variable, all 48 cases skip and name the reason in the test
   title. `cli/mcp-node-entry.test.ts` covers the Node entry while the package
   ships it. The `validate-desktop` job fails its step when the variable is
   empty, so a leg cannot skip the contract without a notice.
3. The browser specs of the Desktop edition: `npm run build:desktop`, then
   `AGENT_DESKTOP=1 AGENT_E2E_PORT=4431 npx playwright test --config=playwright.agent.config.ts`.
   The specs are the `e2e/agent-*.spec.ts` files. `agent-folders` covers the
   folder and scope refusals, and `agent-changes` covers the suggestion preview
   and the marks of agent text. They run on Chromium and WebKit. They write `test-results/` and
   `playwright-report/`.
4. The native checks on macOS, after the native-smoke build:
   - `NATIVE_BINARY=<target>/debug/deckmark NATIVE_TEST_OUTPUT=native-test-results/agent-link node scripts/native-agent-link.mjs`
     writes `native-test-results/agent-link/native-agent-link.json` with one
     record per check. A failed smoke job uploads the directory for 3 days; a
     successful job uploads nothing.
   - `node scripts/agent-fresh-install.mjs --bin <binary> --hermes <cli>` runs
     the fresh-install scenario in a temporary home. It never touches the real
     data directory.
   - `DECKMARK_MCP_BIN=<binary> node scripts/mcp-no-window.mjs` exits 0 when
     the MCP process owns no window, 1 when it owns one, and 2 when the check
     cannot run. The `validate-desktop` job runs it on macOS.

The registry parity test is `src/lib/agent/registry.test.ts` (Vitest). It maps
every exposed action id and every literal `data-testid` on an element with an
event handler in `src/lib/presentation/` to a registry entry. Run
`node scripts/export-agent-registry.mjs --check` after a registry change; use
`--write` to regenerate `src-tauri/src/mcp/registry.json` and
`src/lib/agent/shortcuts.generated.ts`. After a `SKILL.md` change, run
`node scripts/build-skill-index.mjs --write`.
`src/lib/agent/published-skill.test.ts` checks that the index matches the
tree, and the skill version must move with the content.

Retained failure risks:

- The parity scan reads literal `data-testid` values on the elements with an
  event handler in `src/lib/presentation/` only. Controls in other component
  trees route their actions through `dispatchAction` and are not scanned. A
  new control in the presentation tree with an unmapped id fails the test.
- On a gate without `DECKMARK_MCP_BIN` the MCP protocol has no coverage, only
  the skips. The Desktop legs set the variable and fail when it is empty.
- The Linux no-window leg needs `xdotool` or `xwininfo`. The ubuntu-24.04
  runners have neither, so no workflow step runs it there. When a Linux leg
  has one of the tools, the command is
  `dbus-run-session -- xvfb-run -a node scripts/mcp-no-window.mjs`.
- A pending request file that cannot be parsed is removed at the next consent
  request instead of counting against the cap. An expired session clears at
  the next store write or read (the authorize calls and the panel load) and
  its token file goes with it. The Rust tests of
  `src-tauri/src/mcp/consent.rs` assert both.
- The token file mode 0600 and the owner check are asserted in the Rust unit
  tests. A run of the settings panel itself is not part of the gate.
- The installed skill copy check reads `$HERMES_HOME/skills/deckmark/SKILL.md`
  (default `~/.hermes`) at the exact path only, and refuses a symlink. The
  tests point `HERMES_HOME` at an empty directory of the temporary tree, so
  no test reads the real client configuration of the host. A run against a
  real home reports the state of the copy that exists there: missing when
  no copy is installed, changed when the copy differs from the index embedded
  in the binary. The layer refuses the calls with `skill-changed` only when
  the copy deviates from the hash the consent recorded (`skillHashes`): a
  changed or vanished copy with a recorded hash, and an unreadable copy
  always. A readable copy without a recorded hash is reported, not refused,
  until a new consent records it.
- The removal of a token file after the store lock is released has a short
  race window with a concurrent session start. The direction is fail closed: a
  new file can be removed, and the next call then refuses the session. No test
  drives this interleaving.

## CI contract test suite

`npm run test:ci` is the single entry point for the Node tests that guard the CI
protocol. `npm test` runs it after Vitest, and `npm run test:coverage` runs it
after the local coverage report. `npm run test:benchmark-gate` is an alias for the
same command. `scripts/ci-test-suites.mjs` holds the file list. A pull request that
changes no input of these scripts runs only the product suite in CI, and the nightly
workflow runs everything ([CI.md](CI.md#contract-test-scope)). The step uses `--test-concurrency=1` because several files start
real child processes, write temporary output files and run workflow shell
fragments. Parallel files would change those shared inputs.

The suite covers:

- The benchmark contracts and the fail-closed benchmark gate.
- Build provenance for the instrumented and production builds.
- The E2E manifest check and the duration-balanced shard plan.
- The CI tier policy and the Web aggregate, including the documentation class.
- The Ubuntu APT helper.
- The Playwright image pin, its failure cases and its two workflow steps.
- The Web documentation classifier and the Desktop path filter.
- The security scope classifier, the gitleaks range helper and the cargo audit helper.
- The installed CLI package contract.
- The Desktop release policy, the installer collector and the release notes.

A failing assertion means the workflow, the script and the documented contract
disagree. Correct the file that is wrong. Do not delete the assertion or relax it
to accept a skipped, deferred or unknown result.

The security tests retain these failure risks. Rust, GLib and Cargo inputs must
request the Cargo audit and the Rust CodeQL scan. Node dependency inputs must
request the npm audit only. Shared workflow scripts and actions must request both.
An unknown top-level path, an empty change set or an unreadable range must request
both audits. A malformed path must exit nonzero. The required `dependency-audit`
and Rust CodeQL aggregates must fail when the classifier fails or when the scan is
missing. `codeql (rust, none)` must use build mode `none` without a full build, and
analysis must stay local.

## Contract test scope

The browser suite cannot observe which Node tests CI selects. These failure risks
need an isolated test:

- A new test file is in no suite, so no event runs it.
- A change to a release, build, benchmark or CI script skips its tests.
- An unknown path, an empty change set, a missing output or an event that is not a
  pull request selects the skip.
- A contract test starts to read a file that the scope rule treats as unrelated.
- The scheduled workflow or the Desktop release gate loses its tests.

`scripts/ci-test-suites.test.mjs` starts the real CLI and reads the workflows.

## CI cost and reliability report

These failure risks need an isolated test, because the report reads the GitHub API:

- An API error or an incomplete job stops the run or prints a wrong total.
- A matrix hides its longest job in the sum.
- The report becomes a dependency of a gate or of a deployment.
- A malformed or missing shard log changes the flake rate without a notice.

`scripts/ci-report.test.mjs` starts the real script with a fake `gh` command.

## Flaky-test gate

The browser suite cannot observe the rules that judge it. These failure risks need an
isolated test:

- A retry turns an unstable test green with no record, in the gate or in a nightly slice.
- A quarantine entry outlives its date, or its test moves and the entry covers nothing.
- An entry hides a different failure of the same test, or a failure on another platform.
- An entry has no owner, issue, shard or signature, so nobody can act on it.
- A green shard with a quarantined flake drops the evidence of the first failure.
- `playwright test | tee` returns the status of `tee`, and a failed test passes.

`scripts/check-e2e-manifest.test.mjs` starts the real check with written reports.
`scripts/ci-web-workflow.test.mjs` checks the shell, the gate and the upload of both
workflows.

## Disk image retry

Only a release run on a hosted macOS runner executes this step, so these failure risks
need an isolated test:

- A transient `Resource busy` result stops a release.
- The retry hides another `hdiutil` error, or changes its exit code.
- The retry has no limit, or no log of the failed attempts.
- A partial image of a failed attempt reaches the signature.
- The diagnostic upload includes the signing material.

`scripts/desktop-disk-image.test.mjs` runs the real step from `desktop.yml` with fake
`hdiutil`, `ditto` and `sleep` commands. It does not prove the behavior of the real
`hdiutil`. A release run must confirm the signed and notarized image.

## Commit message hook tests

The browser suite cannot observe a Git hook. These failure risks need an isolated
test:

- A message in French or another language can enter the history and the release
  notes. The hook must stop the commit and name the reason.
- An English message that quotes French interface text, or that uses a loan word,
  must not be stopped. A hook with false positives gets disabled.
- Git adds comment lines in the locale of the user, and `git commit --verbose`
  adds the diff. Neither is part of the message.
- Merge, revert and fixup messages that Git writes must pass.
- The configuration can be correct while the hook does not run it.

`scripts/ci-commit-message.test.mjs` starts the real commitlint CLI with the
committed configuration. One case installs the `commit-msg` hook in a temporary
repository and makes two real commits. Run
`node --test scripts/ci-commit-message.test.mjs`. No CI job lints commits, so the
published history does not change.

## CI tier policy tests

`scripts/ci-tier.mjs` classifies a workflow run as full or draft from the event
identity. The browser suite cannot observe this decision. These failure risks
need an isolated test:

- A pull request event with a missing or non-boolean `draft` field can start the
  full matrix or skip it. The script must exit nonzero instead.
- A `ready_for_review` event with `draft: true`, or a `converted_to_draft` event
  with `draft: false`, is contradictory. A stale payload must not select the tier.
- A `synchronize` event on a ready pull request must stay full. An action-name
  only rule would defer it.
- Push, schedule, workflow_dispatch, workflow_call and release runs have no draft
  state. They must always be full.
- A malformed event file, a missing event name and an unknown event name must not
  fall back to the fast tier.
- A label, a workflow input or a missing output must not select the fast tier.

`scripts/ci-tier.test.mjs` starts the real CLI as a child process. It checks
stdout and the exit code for each case. Run `node --test scripts/ci-tier.test.mjs`.
A nonzero exit on a malformed event is the expected result, not a test failure.
Keep the command, the source revision and the exit codes with the run evidence.

## Benchmark gate tests

`scripts/benchmark-shared.test.mjs` checks the fail-closed benchmark gate. It
covers an over-budget p95, a missing baseline, a missing required metric, too few
samples, a unit mismatch, a non-finite value, an ungated summary metric, and an
invalid budget. It also starts `scripts/benchmark-gate.mjs` as a child process and
checks that valid evidence exits 0 while over-budget or incomplete evidence exits
nonzero. Run `node --test scripts/benchmark-shared.test.mjs`, or `npm run test:ci`
for the complete CI contract. Keep the JSON report and the exit code
with the run evidence. The gate does not replace a browser or native benchmark
run. It decides whether the retained measurements permit publication.

## Database upgrade safety

`e2e/upgrade-safety.spec.ts` creates a real IndexedDB version 5 database with a
draft before the app starts. It checks that the current Dexie schema upgrades to
version 80, keeps the draft bytes, and renders the content.

A second case holds a version 5 connection open in another tab. The app must not
stay on an endless loading shell: after the reviewed timeout it shows the storage
error and the retry action. Closing the stale tab and retrying recovers the draft.
The artifact records the blocked state and the recovery.

The timeout is a bounded recovery path, not a migration shortcut. A stale tab
cannot be forced to close, and unsaved text that was never written remains outside
the durability guarantee.
## Dual-host transfer

`e2e/host-transfer.spec.ts` starts a second local origin from the same production
build. It creates a note and an AI session key on the first origin, exports a
portable backup, imports it on the second origin with **Merge**, and checks that
the document content arrives while the key stays absent. It also checks the host
identity text and cancellation path. The artifact records both origins and the
key result.

`src/lib/host.test.ts` covers the main host, the fallback host, local development
and an unknown self-hosted copy. The public deployment checks in
`playwright.production.config.ts` and `verify-deployment.yml` still verify each
live host independently against its own expected base path and source SHA.

## Local semantic search query risks

`e2e/semantic-search.spec.ts` checks the observable results. A scoped clear keeps
the library and the other project rows. An edited document stays out of the
ranking until a rebuild. A saved index from another model revision is never
scored.

```sh
E2E_PORT=4399 npx playwright test e2e/semantic-search.spec.ts --project=chromium --workers=1 --retries=0
```

The query race needs an out-of-order completion that the browser suite cannot
schedule without replacing IndexedDB request objects. `src/lib/semantic-search-query.test.ts`
holds a deferred read for query A, resolves query B first, then releases A. Only
B may publish. `src/lib/semantic-search.test.ts` checks the trained-revision
boundary, the A to B to A corpus transition, a fresh-index oracle, and scoped row
reads at 300, 900 and 3,000 rows. The 3,000-row timing budget stays with #327.
Keep the Playwright JSON and HTML reports with the command and source revision.

## Dialog keyboard and IME risks

Retain these failure risks for the shared dialog fixes:

- A prompt Enter shortcut that runs from the dialog ancestor can confirm when
  Cancel or Close owns the key. The browser default action and the shortcut must
  not both run. Keep one browser case with a durable side effect.
- A conditional Code File form can unmount while it owns focus. Restore focus to
  its disclosure after the DOM update. A delayed language focus from an earlier
  open must not run against a closed or reopened form, or move focus away from
  a control the user selected while the language catalog loads. Keep Enter, Space and
  pointer activation of that form's Cancel button. Record a full-dialog-close
  RED timeout as a harness limit, not as a stale-focus behavior proof.
- A scrollable snippet listbox can move `aria-activedescendant` beyond the
  visible rows. The application scrolls the active option; native focus does not.
  Keep the rectangle comparison inside the results scroller.
- A composing Enter in the Library filter can open and activate a document
  instead of committing an IME candidate. The query, focus, result list and
  active document must stay unchanged. A normal Enter still opens the first
  match once. Keep the composing and legacy key code cases separate.
- A composing Escape can bubble from a field to the dialog overlay. The overlay
  must ignore `isComposing`, legacy key code 229 and an event a child already
  handled. A normal Escape must still close only the top layer.

Run the focused cross-engine cases:

```sh
E2E_PORT=4202 npx playwright test e2e/prompt-keyboard.spec.ts \
  e2e/code-creation.spec.ts e2e/snippets-keyboard.spec.ts e2e/ime-dialogs.spec.ts \
  --project=chromium --project=firefox --project=webkit --workers=1 --retries=0 --trace=off
```

The legacy `e2e/snippets.spec.ts` OS clipboard readback stays a Chromium case.
Run it separately with `--project=chromium`.

Keep `test-results/results.json`, the HTML report and the attached JSON files.
The component cases use synthetic `KeyboardEvent` values. The browser cases use
synthetic composing events and CSS zoom. Firefox and WebKit prove the exact text
passed to the real clipboard write, not OS clipboard readback. These checks do
not prove a physical IME, iPhone or iPad keyboard, VoiceOver, native Tauri
webviews, or real browser zoom. Record those separately as remaining
verification.

Keep the recorded source and working diff hash with each artifact. A run made
before its commit can name the parent SHA plus a working diff hash. Prove the
tested content equals the commit with `git diff PARENT COMMIT | sha256sum`.
Do not relabel the old artifact or repeat a large suite only to clean the label.

The Library composing Enter case is in the same browser file and is part of
the required #624 policy. It still needs a physical IME check with a hardware
keyboard. Do not treat the synthetic event as that check.

## Status bar state synchronization (#619, #620)

Retain these failure risks:

- A cold statistics runtime can publish a selection count after the selection
  is cleared or the active file changes. The runtime must not publish its own
  selection count. Only the selection effect owns the request generation, and
  it must cancel a cleared selection.
- A manual external backup can succeed while the mounted status bar keeps the
  reminder from its mount. A same-document `localStorage` write does not fire a
  `storage` event. The success path must notify mounted listeners, and the
  reminder refresh must read only the two reminder timestamps. Do not poll the
  full storage health, which reads project asset keys and calls
  `navigator.storage.estimate()`.
- A health read, a Settings open or close, and a document change are not
  reminder actions. They must not write the reminder timestamp.
- Only an explicit dismissal or a successful manual backup acknowledges the
  reminder. A failed or cancelled export must preserve an overdue reminder and
  must not write a success timestamp.
- Unavailable timestamp storage must not throw into the status bar and must not
  publish a false cleared reminder.
- The numerical 30 day backup and 7 day reminder windows and the explicit
  dismissal stay unchanged.

Cases retained in `e2e/backup-reminder.spec.ts`:

- Successful manual export removes the reminder in the same tab, while Settings
  is open and after close, then stays hidden after reload.
- Failed export with a controlled overdue state and no re-aging after the
  failure: no download, no reminder timestamp, no success timestamp advance, an
  error timestamp, and a visible reminder after close and reload.
- Cancelled export with a controlled overdue state: six large notes force
  several bounded serialized chunks, the test clicks the export cancel action
  during a real chunk yield, and the case requires no download, no success
  toast, no timestamp change of any kind, and a visible reminder after close
  and reload.
- Settings open, Settings close, a second note creation and a return to the
  first note: no timestamp changes and the reminder stays due.
- Unavailable timestamps: the three `mdsh:storage` keys throw after setup. A
  successful export still downloads and shows its toast, no page error occurs,
  no timestamp changes, and the reminder is still visible after reload.
- Explicit dismissal still writes the reminder timestamp and survives reload.
- Three age and reminder-window cases.

Cold selection cases in `e2e/navigation-stats-scroll.spec.ts`:

- Held result: a cleared selection while the cold runtime count is pending
  shows no counters after the held Worker result is released.
- No post: a selection cleared before the runtime is ready starts no selection
  Worker post at all.
- A file switch rejects the initial selection Worker result.

The selection helper walks the preview text nodes. A browser can split a long
line into several text nodes (WebKit used 65 536 character chunks), so a range
on the first node alone can stay below the 64 KiB Worker threshold. The helper
still requires at least 64 KiB and records the actual selected length.

Commands:

```sh
E2E_PORT=4204 npx playwright test e2e/navigation-stats-scroll.spec.ts e2e/backup-reminder.spec.ts --project=chromium --project=firefox --project=webkit --workers=1 --retries=0 --grep "cold runtime count is pending|cleared before the cold runtime|file switch rejects the initial selection|successful Settings export|failed export preserves|cancelled Settings export|opening, closing Settings|unavailable reminder timestamps|dismissing the reminder|backup age and reminder windows"
```

Do not include the 5 MB multiline case in a status run. It times out at the
input base on this host. The exclusion is local and does not change repository
routing. Never describe the remaining targeted run as full-suite success.

The repository routes backup reminders to Firefox and WebKit and cold-selection cases to Firefox through additive file entries. Every previous route stays. The local grep above is targeted; it does not remove the large-note cases from repository routing or prove full-suite success.

Keep the direct process exit, source revision, working diff, command, environment and actual result objects with the attachments. Decode JSON attachment bodies from the reporter when needed. Count executed projects from their results, not from the configuration list. The browser cases do not prove physical iPhone/iPad, WebKitGTK, WKWebView, native Desktop save-dialog cancellation or screen-reader output. The Web export cancel action stops the bounded pipeline before the download. The native save dialog must separately prove the same non-success rule, with no success/reminder timestamp and an overdue reminder preserved.
## Native Git fixture config isolation

Use an ordinary empty file for `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_SYSTEM` in the owned fixture area, outside the repository under test. Git for Windows rejects the Windows null-device path returned by Node `os.devNull` with `Invalid argument` before `git init` completes. Keep the config file out of Git status and diffs. Preserve per-subprocess environments and fixture commit identities, no signing, source boundaries, all Git/UI assertions, the 1 MiB cap and the huge fixture. A Linux smoke pass does not prove the repaired Windows fixture; require fresh native Windows validation on the final head.

## CI failure evidence and typewriter setup

Keep these risks and evidence boundaries for #628:

- An enforcing benchmark can fail without preserving the values that crossed a budget. `scripts/benchmark-local.mjs` now prints one bounded line for each failed metric: metric name, count, min, max, p50, p95 and at most 64 numeric samples in run order. It does not print paths, notes, capabilities or the complete report. An ok budget emits no failure-sample line. The failure message, tolerance, budget and nonzero exit remain unchanged. A negative control uses the existing `--budgets` option with a stricter private budget file outside Git; retain its failed exit separately from a healthy run.
- The image input probe retains the product duration events `imageMarkdownScopedStage`, `imageMarkdownFullStage`, `restoreMarkdown`, `filterTransaction` and `sourceFidelityScopeAttempt`. It clears events with the samples and long tasks before each position. Its local attachment has raw samples, overall and per-position stage summaries, and the count of samples at or above 100 ms. The console has the overall stage summary and gated sample metrics. These stage values are not gated p50 or p95. They have no timestamp or sample index, so they cannot identify the stage behind one named slow sample. The extra event listener and array push have unmeasured observer cost.
- Work already queued before a typewriter burst can enter the burst observation. The probe `ready()` waits for two quiet frames with no queued object measure request and no new centre dispatch. It uses the frame function captured at installation, outside the pending-frame counter. It reads `view.measureRequests` from the pinned CodeMirror 6.43.15 and rejects a detached view, unavailable queue or two-second deadline. This is a pre-burst barrier, not a change to product scheduling.
- A first burst at the clamped top can record no centre, which makes the same-head assertion vacuous. The retained first case requires at least one centre in addition to the existing upper bound, same-head check and `maxPending <= 2`. Before capture, PageDown moves the caret off the top, `ready()` drains the caret measure, a 40 px scroll offset queues the scroll measure, one frame lets it enter the queue, and a second `ready()` drains it. The original 30-key burst and 20-frame settle stay unchanged. A later centered collapse can legitimately need no centre. The zero-centre RED and external zero/duplicate controls are coverage and assertion controls, not product regressions.
- The inactive-editor history selection poll can fail without retaining its DOM boundary. On failure only, `editor-state.spec.ts` prints `[selection-boundary]` and attaches the same JSON: focus, active element, range endpoints/text, mounted content count, active file, cached position and available EditorView selection/viewport/measure state. Missing fields stay null. Capture is bounded to two seconds and rethrows the original error. The 35-file sequence, selection assertion and timeout stay unchanged.
- A TOC visibility failure can lack evidence of headings, mode and resource loading. On failure only, `editor-width.spec.ts` prints `[toc-boundary]` and attaches heading presence, bounded text, aside connectivity/inert/display/visibility, nav/items, active/stored mode and at most 20 same-origin script timings. It retains the exact 5000 ms visibility assertion, adds no pre-assertion wait and rethrows the original error after bounded capture.
- The native test application must never reach a public installer. `scripts/desktop-release-policy.test.mjs` checks that `native-smoke` and `native-benchmark` each have one debug build step per operating system, that the build uses `--no-bundle` with the `native-smoke` feature, that the jobs upload only failure diagnostics and never the application, and that `build-desktop` and `build-macos` never select the smoke feature or the smoke configuration. The collector also refuses a binary that has no accepted installer extension. This is a static guard. A real installer still needs the release run and the checksum check.

### Navigation test import boundary

The 35-file navigation test starts an asynchronous import. `setInputFiles` returns
before `importFiles` completes, and every `createNew` call activates its file. The
first open and selection can therefore target a later file. Two local attempts with
a 120 ms read delay lost the intended association at the first selection assertion.
A stable control delayed each file after `cache-00` by 2 s. It kept `cache-01` active
for the key presses, selected `ation` in `cache-01`, left `cache-00` without a source
entry, and the final reopen of `cache-00` failed with an empty selection. The control
shows one setup path. It does not name the file that received the selection in a
hosted attempt.

`e2e/editor-state.spec.ts` now waits for the existing `aria-setsize` list attribute to
equal the file count before the first open. The attribute follows
`filteredFiles.length`. The last `createNew` pushes and activates its file before the
next render, so the observed value means the final activation is complete. This is a
state precondition, not a sleep. The selection, scroll, saved bytes assertions, the
120 s timeout and the fail-only `[selection-boundary]` capture stay unchanged.

Run the two cases with one worker, no retries and the production build:

```sh
E2E_PORT=4228 npx playwright test e2e/editor-state.spec.ts \
  --project=chromium --workers=1 --retries=0 --grep 'history pressure'
```

Keep the JSON report, the direct exit and the source revision. The delayed-import
control is an external setup check. It does not prove an application regression.

Run the focused positive coalescing case with one worker and no retries:

```sh
E2E_PORT=4216 npx playwright test e2e/navigation-stats-scroll.spec.ts \
  --project=chromium --project=webkit --workers=1 --retries=0 \
  --grep 'typewriter coalesces'
```

Retain the direct exit, source and working diff identity, command, environment, list log and per-project burst/centered attachments locally. Do not mistake a separate control `results.json` for the GREEN reporter object. Do not upload reports. These local controls do not establish the cause or recovery of the hosted Firefox scroll, WebKit input tail, history selection, TOC or typewriter failures. Record fresh exact-head CI evidence separately.

## Modal drawer and disclosure evidence

Keep these browser evidence limits for #614 and #615:

- A Docs Site report needs one continuous Tab sequence from the export report button through the Pages and Resources summaries to the close control. Shift+Tab must return in reverse order. A direct focus call is not a substitute for that walk.
- After Escape cancels a nested project prompt, Tab and Shift+Tab must stay in the open drawer. After Escape closes the drawer, focus must return to the visible toolbar Menu trigger. Escape and Cancel in the drawer delete confirmation must restore the same visible delete control.
- The recorded cases use mobile Chromium and WebKit emulation and desktop Chromium. They do not prove physical iPhone or iPad VoiceOver, an iPad hardware keyboard, a real IME, an installed PWA, iPad narrow or wide windows, Tauri native dialogs, or Windows, Linux and macOS browser or WebView behavior.

## First visit view

Review finding PROD-04 covers the first visit. A visitor with an empty library
opened an empty editor with no pitch, no start actions beyond three buttons, and
no desktop link. `e2e/landing.spec.ts` starts with an empty library in English and
French. It checks one level-one heading, the facts, the four start actions, the
desktop and GitHub links, the side panel hint, and that no request or image leaves
the origin. It checks that **New presentation** opens the slide editor without a
dialog. It checks that a returning user sees no introduction, also after a reload.

The layout checks use the large desktop, desktop, iPad portrait, iPad landscape,
iPhone, and narrow phone sizes in both themes. They check horizontal overflow,
44 px action targets, the primary action in the first screen, the figure, and
blocking axe violations. Axe also measures the text of the figure, although the
figure is hidden from assistive technology. On a 1440 px desktop window, each start
action keeps its label on one line in the two languages and the page does not scroll.

The keyboard case moves through the four start actions and the two links with Tab.
It compares the focus order with the positions on the desktop, iPad landscape, and
iPhone sizes. The figure case checks that the figure is hidden from assistive
technology and holds no control. With reduced motion, no animation is set and the
figure is complete. With default motion, each animation ends and the figure ends in
the same state.

The wordmark cases check that the page shows one wordmark. With the side panel on
screen, the heading shows its text only. With the side panel closed, or on a phone,
the heading shows the wordmark. In each case the page has one level-one heading.

The space cases use the two desktop sizes in the two languages. They check that the
space above the hero equals the space below it, that the three points touch the
footer, and that the spaces above the rule and below the footer are small and almost
equal. The column cases check that the three points start at the columns of the hero.
The line cases read the line boxes of the title and of the first point. They check
that no title line holds `Markdown,` only and that the wiki link token stays on one
line.

The border cases compute the contrast of the border of each secondary action with
the page and with the button surface in the two themes. Each value must be 3:1 or
more. The target check includes the two text links and the four footer links.

The figure cases use the six sizes in the two languages. They check that the slide
hides no source text, that no source line touches the edge of the sheet, that the
wire ends at the height of the slide title, and that no figure text is smaller than
11 px. They also check that the slide has its own surface, its own border and a
shadow.

The edition case reads `edition.json`. DeckMark Web shows the desktop download link.
A Desktop build does not show it. The default server is DeckMark Web. To check the
other branch, run the case with `--config=playwright.capture.config.ts`, which builds
and serves the Desktop edition.

Run `npx playwright test e2e/landing.spec.ts --project=chromium --workers=1
--retries=0` and the same command with `--project=webkit`. Retain the JSON and HTML
reports, the screenshots attached to each case, source identity, command, and browser
environment. The case does not prove the look of the page. Review the screenshots in
the report for spacing and alignment. Linux WebKit is not Safari on an iPhone or an
iPad. It does not prove safe areas, the installed web app, or the system fonts.

## First-run samples and shared files

Issue 951 covers the samples of a first run. The retained failure risks are samples for
an existing user, samples after a deletion or a restore, two pairs of samples from two
tabs, a start view that waits for the samples, samples that stay out of a backup, and
sample text that leaves its slide box. `e2e/first-run-welcome.spec.ts` starts without a
DeckMark preference. `playwright.config.ts` stores an editor mode for all other specs.
That mode is the mark of an earlier session. Thus the other specs keep an empty library.

Issue 950 covers files that the operating system shares with the installed application.
The retained failure risks are a lost file when the network is off, a file that avoids
the import limits, an import that occurs two times after a reload or a failed save, a
request from a foreign page, and a foreign form without a referrer that asks first and
adds nothing when it is refused. The installed app asks the same question about a share
that a closed browser tab left behind. They also cover a launch that drops a share because
an old window kept the focus, and a stored share that no page imports after a closed tab
or a crash. `e2e/share-target.spec.ts` sends a real multipart POST to `share-target`
through the active service worker. The foreign-form case runs on Chromium, Firefox, and
WebKit. The store failure case runs on Chromium only, because Playwright can evaluate in a
service worker only on Chromium. The spec does not prove the share sheet of Android or
ChromeOS. Only a device proves that share sheet.

Run `npx playwright test e2e/first-run-welcome.spec.ts e2e/share-target.spec.ts
--project=chromium --workers=1 --retries=0`. Retain the JSON and HTML reports, the
attached rows and screenshots, source identity, command, and browser environment.

## Served HTML metadata

Review finding PROD-03 covers the share card tags. `e2e/seo-meta.spec.ts` reads the
served HTML before any script runs. It checks that `og:image` and `twitter:image` are
absolute URLs on `https://www.deckmark.dev`, that `og:url`, `canonical`, and
`twitter:card` are correct, and that the title, the descriptions, and the static home
content name slides and link the desktop download. The GitHub Pages build keeps the
same origin on purpose. Run the spec on both builds:
`E2E_PORT=4921 npx playwright test e2e/seo-meta.spec.ts --project=chromium
--workers=1 --retries=0` and the same command with
`BASE_PATH=/deckmark E2E_STATIC_PREVIEW=1`.

## French catalog

Review finding UX-04 covers French leftovers. `e2e/fr-catalog.spec.ts` checks the
Settings About line and capability labels, the palette entries, the French home title,
and a scan of the French catalogs for a lowercase product name, the spelling
`hors-ligne`, English terms, and an informal imperative. Run `npx playwright test
e2e/fr-catalog.spec.ts --project=chromium --workers=1 --retries=0`.

## Keyboard layouts

Issue #1033. Risks: the chord that types `/` runs Focus mode or nothing on a French keyboard, a key
beside `/` runs Source mode, or a recorded chord hides a conflict. `e2e/keyboard-layouts.spec.ts`
dispatches the French, US and German events and attaches the chords. A synthetic event does not prove
the event that a physical keyboard gives on macOS.

## Quick capture recorder

Issue #1058. Risks: an AZERTY chord registers another physical key, a refused shortcut removes the
active one, or a global shortcut takes a chord of an app command.
`src/lib/capture-accelerator.test.ts` and the Rust tests of `capture.rs` cover the native mapping.
`e2e/capture-shortcut-desktop.spec.ts` covers the control with a mocked native layer. Run it with a
Desktop build:

```bash
CAPTURE_REVIEW_DESKTOP=1 npx playwright test -c playwright.capture.config.ts e2e/capture-shortcut-desktop.spec.ts --project=chromium
```

A mock does not prove the system hotkey. Check it on the target system.

## Native menus and system dialogs

Issue #1039. Risks: a predefined menu item keeps its English label, or the macOS bundle does not
declare a language, so the file and print dialogs stay in English. `src/lib/desktop-shell.test.ts`
checks each predefined item in both languages. `scripts/desktop-release-policy.test.mjs` checks
`src-tauri/Info.plist` and the `.lproj` files. Only a macOS bundle proves the dialog language.

## Graph layout

Issue #1051. Risk: a link passes through an unrelated node and reads as two links.
`src/lib/graph.test.ts` checks many graphs of 3 to 10 nodes for crossings, label room, centering and
repeatable positions. `e2e/graph-layout.spec.ts` measures the drawn graph and saves screenshots.

## Specs of batch 2027-01-01

| Spec in `e2e/` | Failure that it detects |
| --- | --- |
| `accessible-names.spec.ts` | A row button does not name its file, or one mode has two names. |
| `actions-menu.spec.ts` | The Actions menu needs a scroll, repeats an Export command, or loses a command. |
| `agent-accessibility.spec.ts` | An agent control has no keyboard access or no contrast. Desktop. |
| `agent-changes.spec.ts` | An agent suggestion hides the text before or after the change. Desktop. |
| `agent-folders.spec.ts` | The Agents panel gives a wrong folder or scope refusal. Desktop. |
| `capture-shortcut-desktop.spec.ts` | The recorded capture shortcut differs from the keys. Desktop. |
| `desktop-texts.spec.ts` | DeckMark Desktop shows a Web edition text or a developer detail. Desktop. |
| `graph-layout.spec.ts` | A graph link crosses an unrelated node or labels overlap. |
| `i18n-texts.spec.ts` | English text, a wrong plural or an English default name in the French interface. |
| `keyboard-layouts.spec.ts` | A chord of a French or German keyboard runs the wrong command. |
| `native-disk-state.spec.ts` | A disk file gets a wrong save state or changed bytes. Desktop. |
| `projects-dialog.spec.ts` | A panel of Projects loses the focus, or the header or limits are wrong. |
| `read-output.spec.ts` | Read mode or an export loses footnotes, alerts, links or images. |
| `source-search.spec.ts` | Source search has no match count or differs from Edit search. |
| `typed-markdown.spec.ts` | Typed Markdown is saved with escapes or loses text. |

The Desktop specs skip in the default Web suite. Run them with these commands:

```sh
npm run build:desktop
AGENT_DESKTOP=1 npx playwright test --config=playwright.agent.config.ts
CAPTURE_REVIEW_DESKTOP=1 npx playwright test -c playwright.capture.config.ts e2e/capture-shortcut-desktop.spec.ts --project=chromium
NATIVE_PROJECT_DESKTOP=1 npx playwright test -c playwright.capture.config.ts e2e/native-disk-state.spec.ts --project=chromium
E2E_EDITION=desktop npx playwright test -c playwright.capture.config.ts e2e/desktop-texts.spec.ts --project=chromium
GIT_REVIEW_DESKTOP=1 DESKTOP_MENU_REVIEW=1 npx playwright test -c playwright.capture.config.ts e2e/git-diff.spec.ts e2e/projects-dialog.spec.ts e2e/actions-menu.spec.ts --project=chromium
```

