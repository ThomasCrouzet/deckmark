# User guide

## Editions

DeckMark has two editions: **DeckMark Web** and **DeckMark Desktop**.
DeckMark Web is the complete browser edition. It is free and it is not a trial.
DeckMark Desktop uses the same editor and adds native file access, local Git
tools, scheduled backups, global quick capture, and a native API key vault.
The [edition matrix](EDITIONS.md) lists shared capabilities, Desktop-only
capabilities, system requirements, and support boundaries.

Open the [web app](https://www.deckmark.dev/) to use DeckMark Web. If the custom
domain is not available, open the
[GitHub Pages fallback](https://thomascrouzet.github.io/deckmark/).
The desktop installers are on the
[latest stable release](https://github.com/ThomasCrouzet/deckmark/releases/latest),
beside the source, `SHA256SUMS` and the signature bundle.
**Settings > About** shows the installed version. Include that version when you
report a defect.

## Start writing

Select **New file**. In the
**Create a document** dialog, choose **Note** or **Presentation**. A note opens in
its last Edit, Source, or Read mode. A presentation opens in the inline slide
editor. The app does not convert notes to presentations.

`Cmd+N` (`Ctrl+N` on Windows and Linux) opens the same dialog. The command palette
also has **Create a note** and **Create a presentation** commands. Escape or
**Cancel** closes the dialog without creating a file.

Drafts stay in the current browser profile. The app does not create an account or
remote copy. The header, library, and search results identify each document type.

Closing a tab keeps the document in the library. The delete command moves it to the trash for 30 days. Open the library and trash from the sidebar.

The **Actions** button gives direct access to documents, search, export, and settings. The keyboard icon opens all commands and their shortcuts. Labels use Command on macOS and Control on Windows and Linux. File navigation uses Control on every platform.

Open **Document library** to filter open and closed documents by filename, title, or tag. The list shows recent changes first. It also lists unresolved or ambiguous wiki links. Open the referring document to correct a target.

Use the library checkboxes to select documents, then select **Delete selected**.
**Select all results** follows the current filter. **Delete all** includes the full
library, including closed documents. Confirm the count before you continue.
Documents move to trash. In the trash, select individual documents or use
**Empty trash** to remove them permanently. This removes their version history
and unused disk permissions, but does not delete files from disk.

For notes, **Document outline** in Actions works in all three modes and on small screens. Source mode includes headings outside code and front matter. Reading and Edit modes use the visible headings. Find in document keeps the current mode. In source mode, the search panel also supports replacement.

On wide screens, the table of contents stays beside the note in all three modes.
It includes heading levels H1 through H6 and changes as you edit.
Select a heading to move to that section. In Source and Edit modes, this also moves the caret.
The column stays hidden in focus mode and when the document has no headings.

Source mode keeps a separate undo history for each recently used draft. A change of draft cannot undo content from another draft.
Source mode and Edit mode keep separate undo histories. A source-mode edit cannot be undone after you switch to Edit mode, and an Edit mode edit cannot be undone after you switch to source mode.
The current browser session keeps editor positions for up to 32 recently used drafts. Reloading clears undo history, but keeps these positions.

<a id="install-the-pwa"></a>

## Install the PWA

Use the browser install action from the web app. Wait for **Ready offline** before you disconnect the network. The cache contains the note and presentation editors, Markdown rendering, formulas, fonts, and export modules. On a normal connection, the optional Mermaid diagram code is cached after first idle. On Save-Data or cellular connections it is not precached; open or preview one diagram online before you go offline to cache it. You can then create, edit, search, and export documents offline.

The service worker caches the application for the current address and base path.
The scope is `/` on a custom domain and `/deckmark/` on the GitHub Pages fallback.
A deep-link refresh opens the cached application shell.
A PWA installed on one origin stays on that origin after a domain change.

A new version waits for IndexedDB writes before it reloads the app. If a local save fails, the document stays visible. The update does not force a reload.

## Import documents

A selection or folder can contain up to 300 files and 64 MiB. Each file can contain up to 16 MiB. Supported text files must be UTF-8 without NUL characters. Other control characters, such as ESC from a pasted terminal log or a form feed, stay allowed. Images and PDFs use separate binary import paths. The app shows a result for each rejection. If you cancel an import, the app keeps imported documents and reports how many it added.

A note with at least 262,144 characters opens first in source mode. You must confirm before you change to visual rendering because parsing can take more time.

Imported presentations open directly in the slide editor. The presentation data
in the file determines its type. A malformed presentation stays in that editor
with a source error so you can repair it.

On supported systems, opening a file with the installed PWA uses the same import limits.

## Code, images, and PDFs

Select **New file > Code** to create a local code or text file. Choose a language
and a file name. The dialog suggests an extension for the selected language and
refuses a mismatched extension. Select **JSON** to create a valid empty object.
The new file opens in the code editor with a ready caret. A created file stays a
local draft until you link or export it; creation does not grant disk access.

Import a supported code or text file to open the code editor. Use its controls
for indentation, line endings, word wrap, and visible whitespace. JSON files
have syntax checks, duplicate-key reports, **Format**, and **Minify** actions.
JSON with comments (`.jsonc`) keeps comments and does not run the strict JSON
checks or transformations. C# (`.cs`) and PowerShell (`.ps1`) use their own
grammars. A code extension without a registered grammar opens as plain text and
shows the extension, for example **Plain text (rb)**. The editor does not
execute imported code.

Import an image to open the annotation canvas. Use the pen, highlighter, eraser,
zoom, and undo controls. Export a flattened PNG to keep the annotations.
Strokes are temporary and do not change the original image. The **Annotate**
control in a note's Read mode also creates temporary ink, not saved document content.

Import a PDF to keep it in the library. **Open PDF** opens it in a separate
browser viewer. **Export** downloads the PDF. Inline viewing depends on browser
support and the security policy. The production Web policy permits local blob frames.
Use the open or download action if the document area is blank. DeckMark has
no PDF text extraction, OCR, annotation, or editing tools.

## Import an Obsidian vault or a Notion export

Select **Projects** in the sidebar, then import a ZIP or a folder. DeckMark detects an
Obsidian vault when the archive contains a `.obsidian` folder. It detects a Notion
export when file names end with a 32-character hexadecimal id.

- DeckMark skips `.obsidian`, `.trash`, and `.git` entries. It removes a single shared
  top folder and, for Notion, the id suffix from each name.
- It renames a path only to avoid a collision, and it adds a number such as `(2)`.
- It rewrites Markdown links, image links, and `[[wiki links]]` when a path changes.
  Links that it cannot resolve, or that match several documents, keep their original text.
- Images, PDFs, and other files become project assets. Canvas, base, and Excalidraw files
  stay as assets and do not render.
- The **Import report** lists the document and asset counts, renamed paths, skipped
  entries, files kept as assets, and the links to fix. The source archive does not change.

The import follows the project limits in [Portable projects](#portable-projects).
DeckMark Web accepts up to 300 documents, 1,300 entries, eight directory levels, and
64 MiB in one project. DeckMark Desktop accepts up to 3,000 documents. An import above
the limit fails before it changes storage. Split a large vault into several ZIP files, or
use DeckMark Desktop.

## Import Marp, reveal.js, and Slidev decks

Select **Projects** in the sidebar, then import a ZIP or a folder. DeckMark finds slide
decks in the Markdown files and converts each deck into a presentation. It uses only
signs that an ordinary note does not contain:

- **Marp:** `marp: true` in the front matter.
- **reveal.js:** a `<!-- .slide: -->` or `<!-- .element: -->` comment in a file with `---`
  separators, or `revealOptions` in the front matter.
- **Slidev:** a setting that only Slidev uses, such as `theme: seriph` or `mdc: true`, or a
  slide header with a Slidev layout, such as `layout: two-cols`.

Horizontal rules, a `Note:` line, or a theme name are not sufficient. Such a file stays a
note. To convert it, use **Import slide decks** and select the file. This command converts
each selected file, and it splits a file without a sign at each `---` line that follows a
blank line. Select a ZIP or a folder when the deck uses local images.

The presentation takes the path of the deck. The unchanged source stays beside it, for
example `talk.original.md` for `talk.md`. Delete that file when you do not need it.

| Source | Result |
| --- | --- |
| Slide text | One text box for each slide. A Slidev `two-cols` slide has two. |
| Speaker notes | Presenter notes. Marp comments, reveal.js `Note:` lines and `<aside class="notes">`, and the last comment of a Slidev slide. |
| Hexadecimal background and text colors | Slide background and text color |
| Background images | Image objects behind or beside the text |
| Marp header and footer | Text boxes |
| `4:3` size | A slide of 960 by 720 |

The **Slide deck report** lists the slides, the notes, and each type of element that the
format cannot hold: themes, custom CSS, classes, scripts, animations, components, included
files, and page numbers. Vertical reveal.js slides become a sequence. HTML in a slide uses
the same sanitizer as a note. The import makes no network request.

A deck with more than 1,000 slides stays a note. A deck also stays a note when the project
has no room for the presentation and its source. A disk folder that DeckMark Desktop opens is
not converted.

A ZIP or folder import does not convert a kept source, such as `talk.original.md`, when
`talk.md` beside it is a DeckMark presentation. DeckMark also does not convert the decks of its
own project export. In Safari, import the ZIP of an export and not the extracted folder. Safari
does not give hidden files to a web page, so DeckMark cannot identify an extracted export. It
then converts a deck that you kept as a note, and the source stays beside the presentation.

## Portable projects

Select **Projects** in the sidebar. Create a project, import a ZIP, or import a folder.
In DeckMark Web, the command palette command **Import a folder** also imports
the folder as a project. The project gets the folder name. Notes keep their
relative paths, images and other files become project assets, and links between
them still resolve. The import report names the files that are kept only as
assets, the files with a name that a project cannot hold, and the ignored
folders, such as `.git` and `node_modules`. The project
limits apply. DeckMark Desktop keeps its linked Markdown import for this command.
Documents keep their paths, so `README.md` and `notes/README.md` remain separate documents.
Relative Markdown links and images resolve inside the project. Wiki paths also stay within the source project.

Use **New project document** to add a path such as `notes/guide.md`.
A folder import skips `.git`, `node_modules`, and internal Obsidian metadata before it checks paths and entry counts.
Rename an open document through the toolbar. DeckMark updates incoming document links and keeps history checkpoints.
Select **Check links** to list missing resources, ambiguous wiki links, paths outside the project, and remote images.

Select **Export project** to download the documents and resources together.
The ZIP contains `.mdsh/project.json` and `.mdsh/link-report.json` for project metadata and link diagnostics.
A portable manifest can contain up to 1 MiB. DeckMark refuses a larger manifest before it reads or parses the file, for both a ZIP import and a folder import.
A typed text or code document keeps its MIME value through a project ZIP export and import. DeckMark refuses an invalid MIME value.
Image data embedded in Markdown becomes a separate asset in the archive. The stored source remains unchanged.
An individual Markdown download keeps its relative references. Use the project ZIP when those references need local resources.

Projects accept up to 3,000 documents, 6,500 entries, 16 directory levels, and 256 MiB of uncompressed data in DeckMark Desktop. DeckMark Web accepts up to 300 documents, 1,300 entries, eight directory levels, and 64 MiB. The same limits apply to a project import, a drag and drop, an internal copy or move, and a documentation-site export.
The byte budget counts UTF-8 document bytes, the decoded bytes of a typed image or PDF document, and the bytes of each project asset.
Each document can contain up to 16 MiB. Each image can contain up to 2 MiB.
Unsafe paths, duplicate paths, symbolic links, and unsupported archives are rejected before import changes storage.
A same-project move does not add document entries or bytes to the project budget.

On Desktop, select **Open a disk folder** to keep a native directory connection.
Use **Refresh from disk** to read external changes. Use **Save project to disk** to write local changes.
These actions report failed paths and keep local drafts when the directory becomes unavailable.
Creating or renaming disk documents requires filesystem hard link support.
If that support is unavailable, the operation fails without replacing an existing file.
Disconnecting keeps local documents and assets. Backups do not contain directory permissions.

Library ZIP exports use the same edition project budget: 300 documents and 64 MiB in DeckMark Web, or 3,000 documents and 256 MiB in DeckMark Desktop.

## Check and export documentation

Open **Check documentation** from Commands. Select a project, then **Run check**.
The checker reports link, anchor, heading, front matter, code fence, image, and
presentation metadata problems. Select a result to open its source line.
Use **Export JSON** to keep the report. Checks run locally and do not fetch
remote resources. The report lists checks that were skipped.

Open **Export documentation site** from Commands. Select a project and choose
whether to include the local search index. **Export site** creates a ZIP with
HTML pages, navigation, local assets, and a resource report. Extract the ZIP to
read the site or publish its files on a static host. DeckMark does not upload it.
The site keeps only inert file types under their own names: images, PDF, CSS,
fonts, Markdown and plain text or source code. It appends `.txt` to every other
file, such as XML, XSLT, SVGZ, RSS or HTML, so a static host cannot run it as an
active document. The report lists each renamed file.
The export does not change source documents or download remote images. Resolve
reported resource errors before you retry a blocked export.

## Source and preview

For a note in Source mode, select **Show preview**. The preview follows the source after a short delay.
Drag the divider, or focus it and use the arrow keys. Home and End select the minimum and maximum sizes.
The panes stack vertically on narrow screens. Section synchronization follows source navigation without changing the document.

| Content | Source and preview | Visual editing |
| --- | --- | --- |
| Whitespace and Markdown delimiters | Source text stays unchanged | Serialization can normalize formatting |
| Front matter and code examples | Source text stays unchanged | Use Source for exact syntax |
| Local project image paths | Assets resolve without replacing source paths | Existing references remain paths |
| Tables, task lists, formulas, and diagrams | Preview renders supported syntax | Supported structures can be edited visually |

A visit to the visual editor preserves the source if you make no edit.
Visual edits can normalize Markdown syntax.
Use Source when a document requires exact formatting or syntax outside the visual editor's supported structures.

## Search and disk links

Whole-word search includes Unicode letters, marks, numbers, and underscores. Apostrophes and hyphens separate words. Search and replacement use the same boundaries.

Cross-file search includes closed documents by default. Select **Open tabs** to limit its scope. Replacement uses the selected scope and saves a history checkpoint. Search shows up to 200 matching lines and reports this limit.

Search includes presentation slide text. Tags, backlinks, and the link graph
apply to notes. Presentation text does not enter those note indices.

Global replacement first shows a comparison for each affected document.
Confirmation refuses an outdated preview. Create a new preview after another tab changes an input document.
History and disk conflicts also show line comparisons. Large comparisons identify omitted lines and approximate counts.

Wiki links reopen closed targets without making a copy. A rename updates incoming name-based links, including links in closed documents. Code examples and displayed aliases stay intact. A backup merge updates identifier-based links to the imported IDs. If several documents have the same target name, select the correct document in the library.

In Read mode, click a wiki link to open its target. In Edit mode, a plain click places the caret. Press `Cmd` and click (`Ctrl` and click on Windows and Linux) to open the link. You can also put the caret in the link and press `Option+Return` (`Alt+Enter` on Windows and Linux), or run **Open the link under the caret** from the command palette. The demo document describes these steps with the keys of your platform.

In DeckMark Web, linked disk files need the File System Access API. Chromium
provides this API. Firefox and Safari use a download fallback. A browser link
covers only the file that you select and does not give the app unrestricted
filesystem access.

The top bar and the status bar tell if the file on disk contains your last change. A file from an open disk folder saves to its original place with `Cmd+S` (`Ctrl+S` on Windows and Linux).

Before saving a linked file, the app compares its content with the last saved reference. If the check fails, it stops the save.
An older link without a reference requires an explicit decision before the first write. Use a new target if you cannot verify the file.

For a conflict, choose the local revision, the disk revision, or cancellation after reviewing the comparison.
The app keeps a checkpoint before replacement and checks the reviewed revision again.
Browser file APIs cannot make this final check and write atomic. Avoid simultaneous writes from another application.

In Desktop, change the name in the toolbar and press Enter or leave the field to rename the linked file on disk. Escape cancels the edit. A rename keeps the file in the same folder and refuses a name that another file uses. In a browser, renaming disconnects the old disk link. Save the renamed draft to a new file; the original disk file stays unchanged.

Importing an exact copy of one linked document, with the same name and content, opens its existing tab. A different content version remains a separate draft.

## Local search index

Open **Local search index** from Commands and enable it. Select the library or
current project, choose a model, then select **Build or refresh index**. Search
results show the source path and line. Refresh the index after document changes.

The feature-hash model matches word and character features. The local
co-occurrence model uses terms that occur together in the selected documents.
Both run on this device without a model download or provider request. The index
contains note, slide and code text in IndexedDB. It does not contain speaker
notes. **Clear index** removes the stored index.
Disabling search alone does not delete it.

## Snippets and content blocks

Use **Save selection as snippet...** or **Save file as snippet...** from Commands.
Open **Code snippets** to edit, copy, or export snippets. Search uses titles,
tags, folders, and language names. It does not search the code body.
Favorites and project filters limit the results.

Copy can resolve `${PROJECT_NAME}`, `${FILE_NAME}`, `${DOCUMENT_TITLE}`,
`${DATE}`, and `${TIME}`. Check the resolved preview before you copy.
Use `\${NAME}` to keep a placeholder as text. A snippet JSON export keeps the
stored code and metadata. Full library backups also include snippets.

To define a reusable content block, add these markers in a note's Source mode:

```markdown
<!-- mdsh-block id="support" -->
Contact the support team before you change the configuration.
<!-- /mdsh-block -->
```

Open the destination note, then **Linked content blocks** from Commands. Select
the source block and insert it. The destination keeps a readable Markdown
snapshot. **Update** copies a changed source block. **Freeze** keeps the current
snapshot, and **Detach** removes its link while retaining the text. Source
changes do not update destination notes automatically.

## Local and remote images

The app embeds images that you add with the picker, clipboard, or drag and drop. Embedded images remain available after a reload and appear in PDF and standalone HTML exports. Older versions created temporary links that cannot be recovered after expiration. Import the image again from its original file.

Source mode hides long image payloads behind **Image data**. Activate the control to show the original data.
Copy and Markdown export retain all bytes. Visual images keep their proportions when you change the editor width.

The app blocks remote images by default. Reading mode can load and embed them in the current document. This action contacts the image host and reveals your IP address. The request sends no cookies or referrer and rejects redirects. Each remote image can contain up to 2 MiB. One operation can fetch up to 8 MiB in total. The app sanitizes SVG files before it embeds them.

To resolve a relative image path, select the applicable file or folder. The app then embeds the image to keep the document portable.

Mermaid diagrams reject images and network styles. Put images directly in the Markdown.
Diagrams use the Dagre layout online and offline. Document settings cannot select
the ELK layout. The app keeps these settings in the Markdown source without applying them.

## AI and network access

AI is optional and disabled by default in both editions. In Settings, configure
an OpenAI-compatible API base URL, a model identifier, and a provider key.
Enable AI features to use the assistant. A connection test contacts the provider
with a test prompt, without document content.

DeckMark Web requires consent to use a browser-resident key. It keeps the key in
page memory and tab session storage. That storage is accessible to page scripts
and is not a secure vault. Session storage survives a reload. A normal tab
close clears it, but a browser session restore can restore it. **Forget key**
removes the key from both places for explicit cleanup. Provider CORS rules and
the app's connection policy can prevent browser requests.

Desktop stores the key in the operating-system credential store. The key passes
from the entry field to the vault. Stored keys are not returned to the WebView.
Rust reads the key for provider requests. **Delete key** removes it from the vault.
Each key belongs to a full endpoint, including its port and path. If you used an
older host-only key entry, enter the key again for the configured endpoint.

Open **AI assistant** from Commands. Choose a selection, document, file list, or
project as context. Review the included paths and text before you send a prompt.
That action sends the prompt and context to the configured provider. Review
proposed changes before applying them. A reply does not run commands or apply
edits automatically.

**Stop** aborts a reply that is still arriving. The panel keeps the text that
already arrived and adds the localized stopped marker, for example
`[Request stopped]` in English and `[Requête arrêtée]` in French. On Desktop,
the reply is discarded when the native request returns and the same marker
appears. A partial reply is not added to the conversation history. **Stop**
never applies a patch. A proposal still needs your review and **Apply selected
changes**.

In the Web edition, **Stop** aborts the local request. In the Desktop edition,
the abort does not reach the native request. The provider can therefore finish
the work and bill it, even though the app ignores the reply. A closed
connection does not prove that the remote provider stopped.

No local inference engine is bundled. A separately installed compatible provider
can use a local endpoint where the edition's network policy permits it.
The app requires no backend or cloud storage and sends no telemetry or crash
reports. Remote images still require a separate fetch action.
See the [Web AI client cost snapshot](PERFORMANCE.md#web-ai-client-cost-snapshot)
for local measurements of startup, first activation and a controlled text
stream. These figures do not measure a real provider's latency or billing.

<a id="backups-and-storage-health"></a>

## Backups and storage health

Settings shows whether the browser granted persistent storage. It also shows the estimated quota and the date of the latest successful external backup. Export a backup regularly. Always make one before you clear browser data or change profiles. Clearing site data, using private browsing, or evicting site storage can remove all local drafts, history, and assets.

DeckMark Web and DeckMark Desktop use the same backup format. New metadata can
require a newer release. Check a backup before you restore it in another version.

The status bar identifies local draft saves. A linked disk file requires the explicit **Save to disk** action. The backup reminder opens Settings. You can dismiss the reminder for a week.

If the status says **Not saved locally**, keep the editor open. Free storage and
select **Retry save**. The latest text stays in memory until that save succeeds.
Backup export and workspace saves stop if pending drafts cannot be saved.
An abrupt browser or system exit can lose text that has not reached IndexedDB.
Version history can contain a newer recovery point, but it is not an external backup.

Each document keeps at most 30 regular history versions for 30 days. The app
usually adds a version at intervals of at least five minutes. Conflict copies
are separate closed documents, so normal history pruning does not delete them.

In **Version history**, select **Name the current version** to keep a known
state, for example before a rewrite. Named versions come first in the list. You
can compare one named version with another. A document can have 10 named versions.
They count in the total of 30, and the oldest regular versions make room for them.
The 30-day limit does not apply to a named version. Remove its name to make it a
regular version again. When you permanently delete a document, its named versions
are deleted too.

Trash also retains documents for 30 days. Closing tabs does not free this space.

The **Data** section shows the age of the latest backup and the last successful restore check. These dates stay on this device. **Start the guided export** exports a file, then asks you to copy it and to check the copy. A check counts for the latest backup only when you check the file from that export.

Select **Check a backup** to validate a JSON file or decrypt and validate an encrypted backup without changing your library. A restore first shows the backup date and document counts, then asks whether to merge or replace. In a browser, wait for the download to finish before you rely on an exported file.

A check compares the SHA-256 hashes, the counts, the workspace references, the links and the presentations. It does not change the file. A backup from version 4.1.0 or older has no hashes, so the check shows a warning. If a restore finds damage, it warns you before you choose a mode.

**Save the verification report** writes a JSON file with the version, the platform, the backup schema and the check results. The report contains no title, path or text of your documents. DeckMark does not send it. You can attach it to an issue. The [command-line interface](CLI.md#backup-verify) makes the same report.

A backup contains open and closed documents, their named versions, projects, assets, workspaces, custom templates, snippets, and comments.
It excludes trash, regular version history, the search index, API keys, browser file handles, and Desktop path permissions.
Version 2 backups use schema 2. The app also accepts schema 1 backups from version 1.9.
The format accepts up to 3,000 documents, 300 workspaces, 16 MiB per document, and 64 MiB in total.
The app checks these limits before it reports a successful download. When a limit stops a backup, the message names the limit and the document that crosses it.
The app also warns you when the library reaches about 80% of the document count, the total text size, or the size of one document. The warning counts text in UTF-16 units, so it can come before the real limit but not after it. The warning does not count named versions.
You cannot recover an encrypted backup without its passphrase.

Replace mode keeps old documents in the trash and preserves variants that share an identifier. Merge mode assigns new identifiers to added drafts and updates workspace references.

Replace mode also disconnects disk links. Imported content cannot reuse an old file permission. Merge mode keeps links for existing local drafts.

On Desktop, open **Automatic local backups** in Settings. Choose a folder, set
the interval and retention count, then enable scheduled backups. The schedule
runs while the app is open. It is not an operating-system background service.
An overdue schedule runs at startup. A schedule without a previous snapshot
starts its first backup when enabled. Older path-only settings require you to
select the folder again.
**Back up now** creates a snapshot immediately. **Preview** shows the snapshot
counts before restore. Older DeckMark snapshots are removed according to the
retention count. Scheduled snapshots are unencrypted JSON. Use manual encrypted
export when you need a passphrase-protected backup.

## Performance dashboard

The **Performance** section of Settings shows how fast the app reacts on this
device. It is disabled by default. Turn on **Record local performance samples**
to start it.

With recording on, the app measures the startup time, the mode switches, the
document switches, the search input, the long frames, and the long tasks as a
separate series. It stores the samples in this browser only, in a separate
IndexedDB database. It never stores them with your documents. It makes no
network request and sends no result anywhere. Turn recording off to stop it.
**Delete all samples** deletes every stored sample.

**Download JSON report** writes a report in the `deckmark-interactions/1` format.
This is the same format as the benchmark reports in
[the performance documentation](PERFORMANCE.md#user-interaction-budgets).
**Download Markdown report** writes the same summary as text. You can attach
either file to an issue by hand. **Read a benchmark report** reads a file you
select, for example a report of `scripts/benchmark-interactions.mjs`. It compares
it with the local samples only when the corpus, the machine class and the browser
engine match. DeckMark Desktop stores the samples on the computer. The Settings
texts of DeckMark Desktop do not show the corpus hash or the budget classes of
[the performance documentation](PERFORMANCE.md#user-interaction-budgets).

The dashboard measures your own library on your own device. Its values are not
benchmark results and do not replace them.

## Export

PDF export renders content, embedded images, formulas, code blocks, and diagrams before it opens the print dialog. The app reports success only after preparation finishes. Select a PDF printer in the browser or system dialog. You can disable browser headers and footers in that dialog.

On macOS Desktop, use the native print panel's **PDF** menu to save the document.
The editor returns after the print operation finishes or you cancel it.
Tall images fit within the A4 printable height without cropping.

During HTML or PDF preparation, select **Cancel export** in the progress message
to stop waiting for media or styles. In a native save or print panel, use its
**Cancel** button. Cancellation keeps the draft and its unexported-change marker.
You can edit the document and start another export.

For notes, select **PDF (A4)** under **Editor width** in Settings or through Commands. This
preset uses the 178 mm text width of an A4 page with 16 mm side margins. It is a
width guide. Fonts, page breaks, and print settings can differ from the editor.

The standalone HTML file embeds its styles, images, and required KaTeX fonts. You can read the local file without a network. Markdown, ZIP, and HTML exports do not include direct disk-access permissions.

**Export all files (ZIP)** includes open and closed documents in the library. **Export open tabs as ZIP** limits the archive to the current session. Selection export includes only selected tabs.

Library ZIP exports keep each project in a separate nested ZIP with its assets.
Open-tab and selection exports include the selected project documents. Their link reports identify references to documents outside that selection.

## Presentations

Select **New file**, then **Presentation**. The slide editor opens directly in the
document area with one empty slide. Open an existing presentation from a tab or
the library to edit its stored layout. Notes remain notes; there is no conversion
action or global Slides button.

Presentations have their own controls. Note modes, split preview, outline, tags,
backlinks, and the link graph do not apply to them. Disk links, version history,
trash, and backups work for both document types.

The slide strip lists slides. Add, duplicate, move, or delete a slide there. The
canvas holds text, images, rectangles, ellipses, lines, and arrows. Drag an object
to move it, or use the arrow keys for one-pixel steps and Shift with an arrow for
ten-pixel steps. Drag a corner to resize, or use the properties panel for exact
position and size. Shift-click selects more than one object. The properties panel
also controls stacking, grouping, alignment, colors, text size, and connectors.

The **Presenter notes** panel is visible below the slide by default. Write your
speech there. Use the header control to hide or show the panel.

Select **Present**, or press `Cmd+Shift+L` (`Ctrl+Shift+L` on Windows and Linux),
to use the full-screen overlay. Use the arrow keys, Page Up, Page Down, Space,
Home, and End to move. Use **Show notes** to display your speech. Press Escape to
return to the inline editor. Select another tab or library file to change documents.

The overlay also has a timer and a presenter console. Open **Presenter console** to
show the current slide, the next slide, your notes, the elapsed and remaining time,
and the audience controls. When a second display is available, the audience window
opens there and receives the current slide only. See
[Use the presenter console](presentation-editor.md#use-the-presenter-console) for
the audience window steps on one display and in a browser.

**Advanced > Markdown source** opens a draft of the complete file. Keep the slide
and element markers and the terminal presentation data. Select **Apply** to save
the source, or **Cancel** to discard the draft. Apply rejects a missing
presentation marker and keeps both your draft and the previous file content.
A marker inside code or front matter does not satisfy this check. Malformed
metadata keeps the presentation type and shows a parse error. Correct it to
resume visual editing.

Use **Export** to select **Markdown**, **HTML**, or **PDF / Print**. HTML works
offline. PDF and print produce one slide per page at the stored canvas size.
PDF always omits presenter notes. HTML omits them by default. To add them, select
**Include presenter notes** below **HTML** in the **Export** menu, then select
**HTML**. The exported file then has a **Presenter notes** panel that shows the
notes of the current slide. The panel is closed when the file opens, and print
omits it. A person who receives the file can read all the notes. The option goes
back to off when you open the document again. Markdown always keeps the notes in
the presentation data.
Notes keep their A4 print settings.

A presentation is one Markdown file with optional front matter, slide content, and
one terminal `mdsh-presentation` metadata block. The format remains version 1;
existing files need no migration. The metadata block controls
geometry and styles. The Markdown body controls text and image content. If a file
uses an unknown format version, the editor shows an error and keeps the file
unchanged. See the [presentation format](presentation-format.md) for the complete
contract.

## Templates

Use Commands to create a document from a built-in or custom template, or save the current document as a template. Settings contains **Manage templates** for editing and deleting custom templates. The `{{date}}` variable uses the local calendar date. Built-in template labels follow the interface language.

## Keyboard shortcuts

Open **Settings**, then **Keyboard shortcuts**, to view writing shortcuts and customize application shortcuts.
The writing section identifies the modes that support each shortcut.
In Edit mode, Bold stays `Ctrl+B`, or `Cmd+B` on macOS, and inline code stays `Ctrl+E`, or `Cmd+E` on macOS.
The Panel command uses `Ctrl+Shift+X`, or `Cmd+Shift+X` on macOS, and Edit mode uses `Ctrl+Shift+Y`, or `Cmd+Shift+Y` on macOS.
On Linux, Firefox can reserve `Ctrl+Shift+Y` for Downloads; you can change the Edit mode shortcut in **Settings**, then **Keyboard shortcuts**.
In Edit mode, point to a heading or put the caret inside it to show its level, H1 through H6.
The level indicator does not change the document or its exports.
Press Tab to insert indentation at the caret. In a list, Tab indents the item. In a table, Tab moves to the next cell.

In a table cell, press Enter or Shift+Enter to add a line break. Press Shift+Tab
to move to the previous cell. Press Ctrl+Enter, or Cmd+Enter on macOS, to leave
the table. Markdown exports use `<br>` for line breaks inside cells.
In a plain text block, use Shift+Tab to move focus out of the editor.
Press Escape, then Tab, to move focus out of Edit mode to the next control.
Press Alt+F10 to move focus to the selection formatting toolbar. Use the arrow keys to move between items, Enter to apply one, and Escape to return to the text.
Table controls and block handles are buttons. Focus them with Tab when the table cell or block has focus, and press Enter to activate them.

The Commands menu shows all active shortcuts. In Settings, you can customize commands, detect conflicts, and restore defaults. The app saves web and Desktop profiles separately. Application commands use chords that do not overlap the writing shortcuts.

macOS Desktop keeps the standard application and Window menus, including Hide, Services, Minimize, Full Screen, and Quit.
Undo and Redo use the active editor's history. Control-only text-navigation shortcuts remain available.
`Cmd+W` closes the current document tab. `Cmd+Q` quits after pending draft writes finish.

In the sidebar, focus a draft and press Space to change its selection. Press Enter to open the draft.
Focus another draft and press Shift+Space to select the range. The buttons expose their selection state to screen readers.

Use `Ctrl+Tab` for the next workspace file and `Ctrl+Shift+Tab` for the previous file. Both shortcuts use Control on macOS too. Navigation follows the workspace order and continues from the last file to the first. Some browsers reserve these shortcuts for browser tabs. The Desktop app receives them directly.

In the visual editor, type `/h1` through `/h6`, or `/t1` through `/t6`, to select
a heading level. Press Enter to apply it. The full translated command names also
remain available.

<a id="desktop-beta-app"></a>
<a id="desktop-complete-app"></a>

## DeckMark Desktop app

DeckMark Desktop is the native edition. It uses the same editor, storage model,
and document formats as DeckMark Web. It adds native in-place file editing, native
folder access, file associations, native menus, and the macOS print panel.
See the [edition matrix](EDITIONS.md) for the full comparison.

The macOS disk image is signed with a Developer ID certificate and notarized by Apple, so Gatekeeper accepts it without a warning. The Windows and Linux builds are not signed, so Windows SmartScreen can show a warning. Download files only from the stable release of the version that you want. Compare their checksums with `SHA256SUMS`, check the Sigstore signature of `SHA256SUMS`, and check the GitHub build provenance attestation. The commands are in [the download steps](#deckmark-desktop-app).

Install DeckMark on macOS with Homebrew (Apple Silicon, macOS 14 or later):

```sh
brew install --cask thomascrouzet/tap/deckmark
```

Use the full name for the first install: Homebrew then adds the
[ThomasCrouzet/homebrew-tap](https://github.com/ThomasCrouzet/homebrew-tap) tap and
trusts the cask. Update with `brew upgrade --cask deckmark`. Remove the app with
`brew uninstall --cask deckmark`. Add `--zap` to also delete settings, caches and
WebKit data; export a backup first.

Or open the DMG and copy DeckMark to **Applications**. The cask and the DMG install the
same application. Desktop 2.8.0 is the first signed macOS release. Earlier disk images
are unsigned: for those files only, open **System Settings > Privacy & Security** and
choose **Open Anyway**, or run `xattr -dr com.apple.quarantine /Applications/DeckMark.app`.
On Windows, choose **More info > Run anyway** in the SmartScreen prompt. On Linux,
install the `.deb` with your package manager, or mark the `.AppImage` executable.
Compare every file with `SHA256SUMS` before you trust it.

| Platform | Artifact | Requirement |
| --- | --- | --- |
| macOS | `DeckMark_<version>_macOS_Apple-Silicon.dmg` | macOS 14 or later on an Apple Silicon Mac. |
| Windows x64 | `DeckMark_<version>_x64-setup.exe` | WebView2. The installer can add WebView2 if it is absent. |
| Linux x64 | `DeckMark_<version>_amd64.deb` or `DeckMark_<version>_amd64.AppImage` | WebKitGTK 4.1 and the packaged native libraries. |

The release provides these four installers. Choose the NSIS installer on
Windows. Choose the deb package or the portable AppImage on Linux. A managed MSI
package and an RPM package are not published.

Check the downloads of a release before you install:

```sh
sha256sum --check SHA256SUMS
cosign verify-blob --bundle SHA256SUMS.sigstore.json \
  --certificate-identity https://github.com/ThomasCrouzet/deckmark/.github/workflows/desktop.yml@refs/heads/main \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  SHA256SUMS
gh attestation verify DeckMark_<version>_amd64.deb --repo ThomasCrouzet/deckmark
```

`gh attestation verify` accepts the deb, the AppImage or the disk image.

Earlier releases use the previous `mdsh_` filename prefix.
Desktop update delivery is on standby. The app does not check for or install
updates. Download and install a new release manually, and keep your JSON backups
and exported files. See [Desktop updates](UPDATES.md).

Native selections and file associations authorize each Markdown path. The app restores that access after restart, so `Cmd+Shift+S` or `Ctrl+Shift+S` saves the restored draft directly. Removing a disk link revokes access. Files first selected in an older version need one new native selection to enter the access registry.

The native boundary does not provide unrestricted filesystem access. JavaScript
cannot add a path to the native access registry. Background disk scanning and a
general file browser are not available.

## Desktop tools

For Git, open a disk folder that contains an existing repository. Save draft
changes to disk before you open **Git changes**. The panel reads disk state,
shows diffs and recent commits, and lets you stage, unstage, and commit changes.
A commit uses the exact staged tree and repository identity that you reviewed.
If another process changes the index, HEAD, or branch before the commit runs,
DeckMark refuses it and shows the refreshed status for a new confirmation.
Stage and commit are disabled when the project is inside a parent repository.
The panel does not provide clone, fetch, push, or pull actions.

Enable global quick capture in Settings to register its shortcut. The default
is `Cmd+Shift+Space` on macOS and `Ctrl+Shift+Space` on Windows and Linux.
The capture window saves a note or snippet without opening the main editor.
The shortcut is disabled by default. To change it, select the shortcut field in
Settings and press the new keys. If the system refuses the keys, the previous
shortcut stays active.

The [CLI](CLI.md) and [local MCP server](MCP.md) run as separate Node processes
from a source checkout. The MCP server accepts explicit roots and provides
read, search, check, and patch-proposal tools. It starts no network listener and
does not write files. The MCP client controls any later use of returned content.
