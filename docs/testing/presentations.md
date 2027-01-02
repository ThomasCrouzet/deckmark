# Presentation editor test plan

## Scope

These workflows verify separate note and presentation files, the inline slide editor, Markdown persistence,
presentation playback, and exported artifacts. The editor must remain local and
usable without a network connection.

The core browser tests use the English locale. They select controls through
stable `data-testid` values and accessible names. The responsive review must also
check French labels.

## Primary workflow

1. Open New and select Note. Confirm the note editor and unchanged note content.
2. Open New and select Presentation. Confirm the inline editor and initial metadata.
3. Add slides and reorder their thumbnails.
4. Add text, an image, shapes, a line, and an arrow.
5. Move, resize, and rotate objects with pointer input.
6. Select several objects, align them, group them, and change their order.
7. Attach a connector and move its connected shape.
8. Edit Markdown text inside a text object.
9. Use copy, paste, duplicate, delete, undo, and redo.
10. Set slide notes, background, and aspect ratio.
11. Switch files, then reopen the presentation. Reload and verify its type and layout.
12. Start the slide show and navigate with visible controls and the keyboard.
13. Use Export to download Markdown, offline HTML, and PDF artifacts.
14. Open Advanced > Markdown source. Apply a valid edit, reject a missing marker,
    and cancel a draft. Confirm stored content and retained input after rejection.

The format remains version 1. No step converts a note or requires a database migration.

## Failure risks

- Opening the editor can replace or lose existing Markdown content.
- A late lazy import can show an empty document area or the previous file's deck.
- A failed lazy import can leave the page inert or hide the error.
- A presentation chunk can be absent from the PWA precache on its first offline use.
- A horizontal rule or fenced code separator can become an unintended slide.
- Reordering thumbnails can reorder the visible slides but not the saved source.
- A thumbnail can show stale content after an object edit.
- Pointer coordinates can change when the canvas scales to the viewport.
- Dragging can select text, scroll the page, or move more than one object.
- Resizing can invert an object or move the opposite edge unexpectedly.
- Rotation can change the object center or lose its angle after reload.
- Keyboard movement can use screen pixels instead of slide coordinates.
- Touch movement can pan the viewport instead of moving the selected object.
- A small touch target can make resize and rotation controls unusable.
- Pinch zoom can change stored object coordinates.
- Multi-selection can omit an object or retain a hidden object.
- Grouping can change the visual positions of its children.
- Ungrouping can lose transforms or object order.
- Front and back commands can save an order that differs from the canvas.
- Alignment can change the wrong axis or move the reference object.
- Copy and paste can reuse identifiers or connector references.
- Duplicate can overlap without a visible offset or omit object properties.
- Delete, undo, and redo can leave disconnected history or selection state.
- Redo can replay stale text after it commits an active text edit.
- Text editing can insert plain text and lose Markdown marks or line breaks.
- A source edit can discard visual metadata or corrupt the document body.
- Source input can write before Apply or overwrite an external source change.
- Cancel can create a document or save a source draft.
- A missing metadata marker can convert a presentation to a note.
- Invalid metadata can hide the repair view by opening the note editor.
- Note-only commands can write to a presentation or add metadata to a note.
- An unsupported metadata version can remove readable Markdown content.
- Image insertion can save a temporary blob URL or request a private path.
- Large image data can block pointer interaction or exceed local storage.
- A connector can detach, point to stale identifiers, or stop following a shape.
- Moving a selected connector can keep stale attachment identifiers.
- A line or arrow can expose resize controls that change the wrong endpoint.
- Presenter notes can disappear from the default editing panel or from saved Markdown.
- Presenter notes can appear on audience slides or in HTML and PDF exports.
- Background and aspect settings can apply to the wrong slide.
- A non-default aspect ratio can stretch objects or export at the wrong size.
- Overflowing content can be clipped silently or create an extra PDF page.
- Slide playback can show editor controls or stale slide content.
- Escape can close the document when it must return from Present to inline editing.
- Fullscreen rejection can prevent the in-page slide show from working.
- Export can use an edit state that differs from the saved Markdown state.
- HTML export can depend on application assets or make a network request.
- HTML export can lose object geometry, images, navigation, or aspect ratio.
- Shape Markdown can render in the editor but disappear from HTML or PDF output.
- PDF export can add blank pages or split one slide across several pages.
- PDF export can omit backgrounds, shapes, arrows, images, or slide text.
- Print CSS can use the printer paper ratio instead of the slide ratio.
- Repeated export can reuse a stale artifact or duplicate temporary content.
- Export cancellation or failure can leave the editor inert.
- A quota failure can look saved or omit the retry action inside the editor.
- Reload can lose slides during the 400 ms delayed save.
- Concurrent tabs can replace newer slide metadata with an older revision.
- A malformed presentation block can make the source unreadable in DeckMark.
- A marker inside a YAML literal can misclassify ordinary Markdown.
- Alignment can invert or move a negative line endpoint outside the slide.
- A reserved slide marker in element text can start a new slide after reload.
- A reserved element marker in element text can create a different object.
- A metadata marker and terminator in element text can truncate the document.
- An alternative HTML comment close can bypass metadata framing or become noncanonical.
- Text that resembles the framing escape marker can change after a round trip.
- A Markdown horizontal rule inside an element can become a slide separator.
- Closed backtick or tilde fences can expose internal markers to the parser.
- An unclosed fence can consume the next element or presentation metadata.
- An ordinary fenced marker can incorrectly classify a document as a presentation.
- A presentation can write its timer choice to the file and change its bytes.
- A paused or delayed background window can make the presentation timer slow.
- An invalid duration can load as a default and replace the stored value.
- The timer can push a control out of a 320 px phone bar.
- Presenter notes can enter the audience document or a message to that window.
- The audience window can keep an old slide after navigation or a reload.
- A window that opens can end full screen and stop the presentation by mistake.
- A blocked window, a refused display permission or a missing browser API can stop the talk.
- An audience window can stay open after the presentation or its editor ends.
- A remote control can send keys to the audience window and have no effect.
- Long notes can use a remote control key to scroll instead of a slide change.
- Accessibility names can disappear from icon-only controls.
- Selection, focus, and status changes can be unavailable to assistive software.
- New or Present can fail to confine focus or restore it on exit.
- The inline editor can incorrectly confine focus and block file navigation.
- New cards and labeled Export or Advanced controls can overflow narrow screens.
- The editor can contain serious or critical axe violations.
- A representative deck can miss the interaction frame budget during drag.
- Long tasks during drag can make desktop or mobile input visibly stall.
- Firefox or WebKit can interpret pointer capture differently from Chromium.
- WebKit can retain inspector input focus after object selection and ignore clipboard commands.
- WebKit GTK can omit clipboard events for Ctrl+C, Ctrl+X, and Ctrl+V.
- Native clipboard events and keyboard fallbacks can apply cut or paste twice.
- A later paste shortcut can cancel an earlier clipboard read before it applies.
- A delayed cut fallback can remove objects selected after the shortcut.
- A failed rich clipboard read can hide text that remains available through `readText`.

## Browser scenarios

Use `e2e/presentation-files.spec.ts` for the document-type workflow. Check New
dialog focus and cancellation, both creation choices, type labels, persistence,
file switching, the source guard, and return from Present. Verify that notes
have no Slides conversion action. Include palette commands and narrow-screen
checks in the review. This section defines required evidence, not a passing result.

The desktop workflow uses Chromium, Firefox, and WebKit. It verifies slide
management, every object type, direct manipulation, selection commands, text
editing, presentation settings, persistence, and slide playback.

`e2e/fixtures/presentation-complete.md` keeps front matter, a blank slide, all
object types, a group, connector references, a negative line direction, an
embedded image, notes, and a fenced separator. The workflow compares its exact
Markdown bytes after open and reload.

The framing workflow creates element text with reserved slide, element, and
metadata markers. It also covers horizontal rules, escape-like text, closed
backtick and tilde fences, and an unclosed fence. It verifies deterministic
Markdown after reload, source editing, parsing, and export. A separate ordinary
Markdown fixture keeps the same marker lines inside a fence and must stay an
ordinary document.

The mobile workflow uses Chromium and WebKit device profiles. It verifies one
touch drag, one touch resize, touch multi-selection, grouping, alignment,
toolbar access, slide navigation, text editing, and application overflow.

`e2e/presentation-timer.spec.ts` checks the timer, the stored duration and the phone bar.
`e2e/presentation-console.spec.ts` uses two real browser windows. It records each message
that the audience window receives and searches the messages and the document for notes.
It simulates the display list, because a test browser has one display. Run both specs on
three browsers:

```sh
E2E_NIGHTLY=1 npx playwright test presentation-timer presentation-console \
  --project=chromium --project=firefox --project=webkit --retries=0
```

The specs do not prove window placement on physical displays. They also do not run the
native audience window of DeckMark Desktop (`src-tauri/src/audience.rs`).

The accessibility workflow checks keyboard operation, focus restoration, live
selection state, and axe results. Serious and critical violations fail the test.

The performance workflow uses a representative deck with 20 slides and 200
objects. It records pointer event timing, animation frame intervals, long tasks,
and the final saved geometry. It checks a real drag instead of static values.

The PWA workflow first installs the service worker without opening the editor.
It deletes the runtime cache, disables the network, and opens the lazy editor.
It edits, saves, reloads, and restores a two-slide deck while offline. Chromium
and Firefox run this workflow. Playwright 1.62 WebKit rejects service worker
responses during offline emulation. The portable-project outage workflow stops
a real origin and verifies the WebKit service worker separately.

Presentation saves use the shared draft save queue. The storage-pressure
workflow applies a real Chromium quota limit and verifies the visible failure
and retry states. Presentation tests verify the same queue's saved state and
restored Markdown without an IndexedDB mock.

## Export scenarios

The HTML workflow downloads the exported file and opens it in a new offline
browser context. It checks all slides, object geometry, embedded images,
keyboard navigation, and an empty network request log.

The PDF workflow captures the product print document and produces a real PDF
through Chromium. It requires exactly one PDF page for each slide. It also
checks page dimensions, backgrounds, first and last slide text, and object
content. The report retains the Markdown, print HTML, PDF, and measured results.

Browser PDF generation cannot verify every native print dialog or printer
driver. Desktop smoke tests must keep native print cancellation and final PDF
checks for supported desktop platforms.

## Stable UI contract

The creation dialog and inline presentation editor use these test identifiers:

- `create-note`, `create-presentation`, and `document-kind`
- `presentation-editor`, `slide-canvas`, `slide-thumbnail`, and `slide-object`
- `slide-add`, `slide-duplicate-slide`, `slide-delete-slide`,
  `slide-move-prev`, and `slide-move-next`
- `slide-add-text`, `slide-add-image`, `slide-add-rectangle`,
  `slide-add-rounded-rectangle`, `slide-add-ellipse`, `slide-add-line`, and
  `slide-add-arrow`
- `slide-prop-x`, `slide-prop-y`, `slide-prop-width`, `slide-prop-height`, and
  `slide-prop-rotation`
- `slide-undo`, `slide-redo`, `slide-copy`, `slide-paste`, `slide-duplicate`,
	`slide-delete`, `slide-group`, `slide-ungroup`, and `slide-multiselect`
- `slide-front`, `slide-back`, `slide-align-left`, `slide-align-center`,
  `slide-align-right`, `slide-align-top`, `slide-align-middle`, and
  `slide-align-bottom`
- `slide-connect`, `slide-prop-startId`, and `slide-prop-endId`
- `slide-notes`, `slide-notes-toggle`, `slide-background`, `slide-aspect`,
  `slide-advanced`, `slide-source`, `slide-source-editor`, `slide-source-apply`,
  `slide-source-cancel`, `slide-present`, `slide-present-exit`,
  `slide-present-prev`, `slide-present-next`, `slide-present-notes`,
  `slide-presenter-notes`, `slide-export`, `slide-export-html`, and `slide-export-pdf`
- `slide-text-editor`, `slide-edit-text`, `slide-text-done`, `slide-rotate`,
  `slide-resize-nw`, `slide-resize-ne`, `slide-resize-sw`, and
  `slide-resize-se`
- `slide-image-input`

Object nodes expose a stable object identifier and object type through data
attributes. Thumbnails expose the stable slide identifier. Resize and rotation
handles expose their operation through a data attribute.
Select the New dialog by its accessible name, **Create a document**.

## Commands and evidence

Check the native audience window on a session with two displays:

```bash
npm run tauri -- build --debug --features native-smoke --no-bundle \
  --config src-tauri/tauri.smoke.conf.json
NATIVE_TEST_OUTPUT=native-audience node scripts/native-audience.mjs
```

The script opens a deck with notes and starts the console. It checks that the audience
window fills the second display without a menu bar, follows navigation, contains no notes
or controls, and closes at exit. It also checks the console text, and that Enter and a
double-click do not add a second full-screen state. It writes `native-audience.json` and two screenshots. On one display the
script fails, because the console opens no window. A virtual X server needs two RandR
outputs, for example two outputs of the Xorg `dummy` driver. GTK ignores a virtual
monitor that has no output.

Check the audience and capture windows from full screen on one display (macOS):

```bash
npm run tauri -- build --debug --features native-smoke --no-bundle \
  --config src-tauri/tauri.smoke.conf.json
NATIVE_BINARY=<target>/debug/deckmark \
  NATIVE_TEST_OUTPUT=native-audience-one-display \
  node scripts/native-audience-one-display.mjs
```

The script starts the app with the launch argument `-AppleWindowTabbingMode always`.
The argument domain tops the preference search list that `NSWindow.userTabbingPreference`
reads, so the app reports the user preference `always` and no preference domain is
written. cfprefsd serves the persistent domains from the user's real home and does not
honor an isolated HOME, so a plist written in a fake home never reaches the app; a launch
argument needs no domain at all. The argument does not depend on the executable name or
the bundle identifier, so a copied or renamed binary reads the same preference. The
script reads the application domains and the global domain before and after the run and
proves in the evidence file that none of them changed: the Mac keeps its own settings.
The isolated home holds only the app's file data. It starts a
presentation in full screen with a trusted click, opens the capture window and then the
audience window from that full screen, and checks that the app stays responsive, that
both windows refuse automatic tabs through their window tabbing mode, that the editor
leaves full screen after the audience window exists (the exit transition is asynchronous
and completes once the window is up), and that the audience document has no notes or
controls. tauri-runtime-wry already disables app-wide automatic tabbing when
it creates a window without a tabbing identifier; the check reads that class property
and the per-window mode through the smoke command `desktop_smoke_window_tabbing`. It
writes `native-audience-one-display.json` and two screenshots. The script needs a real
GUI session on one display; it asserts macOS and fails on a two-display session, because
the automatic request would open a window. The macOS leg of the `native-smoke` job runs
it in CI (docs/CI.md).

Check the show timeout path of an auxiliary window (macOS):

```bash
npm run tauri -- build --debug --features native-smoke --no-bundle \
  --config src-tauri/tauri.smoke.conf.json
NATIVE_BINARY=<target>/debug/deckmark \
  NATIVE_TEST_OUTPUT=native-show-timeout \
  node scripts/native-show-timeout.mjs
```

The smoke command `desktop_smoke_show_timeout` creates a hidden window, blocks the main
thread for 12 s, longer than the 10 s wait of `show_auxiliary_window`, and calls the
show. The window-state plugin denies the window label, so the window stays hidden until
its own show. The show closure stays queued on the event loop and the wait times out. On
the timeout path the code queues the destruction of the window behind the show closure
without waiting, so when the main thread answers again the show closure runs first and
the destruction removes the window: no window stays hidden or half open. The command
reports the timeout error and whether the window was destroyed. The script asserts both,
that no window handle remains, and that the app stays responsive. It writes
`native-show-timeout.json` and proves that no watched preference domain changed. The
script needs a real GUI session and asserts macOS. It is a local check and does not run
in CI.

Stress the full-screen exit of Present (issue #1028, macOS):

```bash
npm run tauri -- build --debug --features native-smoke --no-bundle \
  --config src-tauri/tauri.smoke.conf.json
for mode in direct present; do
  NATIVE_BINARY=<target>/debug/deckmark FULLSCREEN_MODE=$mode FULLSCREEN_CYCLES=200 \
    NATIVE_TEST_OUTPUT=native-fullscreen-exit-$mode node scripts/native-fullscreen-exit.mjs
done
```

A macOS benchmark run stopped with exit code 101, a Rust panic, near the last exit of
Present. This script reproduced it on a Mac mini (M4, macOS 27.3.1). WebKit keeps a
short time, near the event that reports an exit, in which a new full-screen request
leaves the web view in no window for good. The application is then blank, and the next
native call panics in wry, which reads that window. A wait from the exit request is not
sufficient, because the event comes 0.5 s to 1.2 s later.
`src/lib/presentation/fullscreen.ts` thus waits for the event and then 500 ms.

`present` uses the buttons and must pass. `direct` makes the requests without that
order. It shows the WebKit defect, so a failure on macOS is the expected result. Each run
writes `native-fullscreen-exit.json` with the exit code, the count of full-screen entries
and the panic text, and `application.log` with the backtrace. A Linux pass proves only
that the script works. `e2e/presentation-prelaunch.spec.ts` and
`e2e/presentation-console.spec.ts` check the order of the requests.

`e2e/native-audience.spec.ts` checks the console text and the full-screen input for each
native placement. It mocks the native commands. The Web suite skips it. Serve a Desktop
build with the configuration of `docs/TESTING.md` for native project moves, then run:

```bash
NATIVE_AUDIENCE_DESKTOP=1 npx playwright test --config=review-reports/native-moves.config.ts \
  e2e/native-audience.spec.ts --project=chromium --retries=0
```

Run the focused desktop workflows with:

```sh
npm run test:e2e -- presentation-files.spec.ts presentation-editor.spec.ts presentation-export.spec.ts --project=chromium --workers=1
```

Run the mobile workflows with:

```sh
npm run test:e2e -- presentation-mobile.spec.ts --project=mobile-chromium --project=mobile-webkit --workers=1
```

Run the cross-browser workflow with:

```sh
npm run test:e2e -- presentation-editor.spec.ts --project=firefox --project=webkit --workers=1
```

Run the first-use offline workflow with:

```sh
npm run test:e2e -- presentation-offline.spec.ts --project=chromium --project=firefox --workers=1
```

The Playwright HTML and JSON reports record the command, source revision,
working diff identity, environment, fixtures, assertions, timings, and results.
Each presentation scenario also attaches its Markdown fixture and workflow
evidence. Export scenarios attach the downloaded artifact and inspection data.

After each presentation-file run, retain
`test-results/presentation-files-<revision>.json` with the exact command, source
revision and working diff identity, platform, Node and browser versions, fixtures,
pass/fail/skipped results, and HTML report path. Link the retained screenshots,
source files, and exports. See [test policy and evidence](../TESTING.md#presentation-workflows).

Review English and French at widths 320, 360, 390, 768, 1024, 1280, and 1440 in
portrait and landscape. Include 200 percent zoom and reduced motion. Record
keyboard-only, first-use, and human screen reader results separately from
automated checks. Mark checks without evidence as **not run**. The full application
gate remains required before release.
