# DeckMark command-line interface

The DeckMark command-line interface (CLI) is a local Node companion executable.
It reuses the documentation checker, project archive, search matcher, front
matter parser, and link rules from the application. It does not start the GUI,
the Tauri shell, a server, or a network request.

Use the CLI for local scripts and CI pipelines. The application remains offline,
private, and client-side.

## Requirements

- No Node install for the release archive. The archive bundles its Node runtime.
- Node 22 or later for the contributor checkout.

## Install from a release

Download the archive for your platform and `SHA256SUMS` from the
[latest release](https://github.com/ThomasCrouzet/deckmark/releases/latest):

| Platform | Archive |
| --- | --- |
| Linux x64 | `deckmark-cli-<version>-linux-x64.tar.gz` |
| Windows x64 | `deckmark-cli-<version>-windows-x64.zip` |
| macOS ARM64 | `deckmark-cli-<version>-darwin-arm64.tar.gz` |

The archive bundles its Node runtime. It needs no Node install and no source
checkout. The macOS package is unsigned and not notarized. See
[CLI and MCP installation](CLI-MCP-INSTALLATION.md) for the quarantine note.

Verify the archive against the release `SHA256SUMS` before you extract it. Keep
both files in one directory. This Linux command checks the files you downloaded:

```sh
sha256sum --check --ignore-missing SHA256SUMS
```

On macOS, check one archive:

```sh
grep "deckmark-cli-<version>-darwin-arm64.tar.gz" SHA256SUMS | shasum -a 256 -c -
```

On Windows PowerShell, compare the hash:

```powershell
$archive = "deckmark-cli-<version>-windows-x64.zip"
$expected = (Select-String -Path SHA256SUMS -Pattern $archive).Line.Split()[0]
(Get-FileHash $archive -Algorithm SHA256).Hash.ToLower() -eq $expected
```

The expression prints `True` or `False`. Continue only on `True`. The release
`SHA256SUMS` also lists the desktop installers, and it has a Sigstore signature
and build provenance attestations. The command names are in
[CLI and MCP installation](CLI-MCP-INSTALLATION.md).

Extract the archive and add its `bin` directory to `PATH` for the session.

Linux and macOS:

```sh
mkdir -p ~/.local/opt
tar -xzf deckmark-cli-<version>-<os>-<arch>.tar.gz -C ~/.local/opt
export PATH="$HOME/.local/opt/deckmark-cli-<version>-<os>-<arch>/bin:$PATH"
deckmark --version
```

The `os` and `arch` values are `linux-x64`, `darwin-arm64`, or `windows-x64` in
the file name. The first two use the `.tar.gz` archive. Windows uses the `.zip`
archive:

```powershell
Expand-Archive .\deckmark-cli-<version>-windows-x64.zip -DestinationPath $env:LOCALAPPDATA\DeckMark
$env:Path = "$env:LOCALAPPDATA\DeckMark\deckmark-cli-<version>-windows-x64\bin;$env:Path"
deckmark.cmd --version
```

The package layout, uninstall steps, and MCP client configuration are in
[CLI and MCP installation](CLI-MCP-INSTALLATION.md).

## Contributor install

The CLI and the MCP server are private repository tools. The project publishes
no npm package for either tool. The contributor path needs Node 22 or later and
a source checkout with its dependencies installed.

```sh
git clone https://github.com/ThomasCrouzet/deckmark.git
cd deckmark
npm ci
```

The first command builds a cached CLI bundle in `.cli/`. The build uses the
existing Vite dependency. A later source change rebuilds the bundle. The Web
build does not read `.cli/`, and the PWA precache does not include it.

## Start a command

Use one of these forms:

```sh
node bin/deckmark.mjs --help
npm run cli -- check docs
npm run cli:build
```

The package declares a `deckmark` bin entry. After `npm link`, run `deckmark`
directly.

## Commands

| Command | Purpose |
| --- | --- |
| `check [path]` | Validate links, anchors, front matter, and document structure. |
| `search <query> [path]` | Search text files with stable order. |
| `render <file>` | Render one Markdown note to standalone HTML. |
| `export <path> --format <md\|html\|zip> --out <file>` | Export a note, file, or project. |
| `inspect <file>` | Report the document kind, front matter, headings, and link counts. |
| `validate <path>` | Validate the portable formats of a file, a project, or an archive. |
| `backup verify <file>` | Check that a JSON backup is complete and can be restored. |

Each command accepts `--help`. Use `deckmark --version` for the package version.

## Common options

| Option | Default | Meaning |
| --- | --- | --- |
| `--json` | off | Write machine-readable JSON on standard output. |
| `--timeout <ms>` | `30000` | Stop after this time. `0` disables the limit. Maximum: `3600000`. |
| `--concurrency <n>` | `4` | Read this many files at the same time. Range: `1` to `32`. |

`check`, `search`, `render`, `export`, and `validate` accept the timeout and concurrency
options. `inspect` does not read files in parallel.

## Exit codes

The exit codes are stable for scripts.

| Code | Name | Meaning |
| --- | --- | --- |
| `0` | Success | The command completed. |
| `1` | Failure | An unexpected failure occurred. |
| `2` | Usage | An option, command, format, input kind, or output extension is not supported. |
| `3` | Input | An input path is missing, unreadable, too large, or not UTF-8 text. |
| `4` | Unsafe path | An output path contains `..` or leaves the working directory. |
| `5` | Check failed | `check`, `validate` or `backup verify` found errors. With `--strict`, it also fails on warnings. |
| `6` | Output | The CLI cannot create or write the output file. |
| `7` | Aborted | The timeout expired or the operator cancelled with `SIGINT`. |

`search` exits `0` when it finds no match.

## check

```sh
deckmark check docs --json
deckmark check docs/guide.md --root . --strict
```

`check` uses the same `runDocsCheck` function as the application. It reads
Markdown, MDX, and text documents, plus all other files as project assets. The
default path is the current directory.

- `--root <dir>` sets the project root for links and assets.
- `--strict` also fails on warnings.
- A file path filters the report to that file. Link resolution still uses the
  full project root.

Human output uses one line for each issue:

```text
docs/guide.md:12:4: error link-missing: Missing link target "setup.md".
Checked 8 documents: 1 error, 0 warnings.
```

JSON output is the existing `mdsh-docs-check/1` report. It has these fields:

| Field | Type | Meaning |
| --- | --- | --- |
| `schema` | string | `mdsh-docs-check/1`. |
| `documents` | number | Count of checked documents. |
| `summary.errors` | number | Count of error issues. |
| `summary.warnings` | number | Count of warning issues. |
| `issues[]` | array | Sorted issues. |
| `issues[].code` | string | Stable check code, for example `link-missing`. |
| `issues[].severity` | string | `error` or `warning`. |
| `issues[].documentId` | string | Document identifier. The CLI uses the project path. |
| `issues[].path` | string | Project path. |
| `issues[].line` | number | One-based source line. |
| `issues[].column` | number | One-based source column. |
| `issues[].target` | string | Optional link, anchor, or resource. |
| `issues[].message` | string | Stable English message. |
| `skipped[]` | array | Checks that need a renderer or network access. |

## search

```sh
deckmark search "release" docs --json
deckmark search "TODO" . --whole-word --max-results 50
deckmark search "fix\(.*\)" . --regex
```

`search` reads Markdown, text, and code files. It uses the same matcher as the
application search worker.

| Option | Meaning |
| --- | --- |
| `--case-sensitive` | Match letter case. |
| `--whole-word` | Match whole words with Unicode word boundaries. |
| `--regex` | Use a regular expression. Unsafe patterns are rejected. |
| `--max-results <n>` | Stop after this count. Default: `200`. Maximum: `5000`. |

The query needs at least 2 characters. Results use path, line, and column order.
The JSON output uses the `deckmark-search/1` schema:

| Field | Type | Meaning |
| --- | --- | --- |
| `schema` | string | `deckmark-search/1`. |
| `query` | string | Trimmed query. |
| `root` | string | Search root. `.` is the current directory. |
| `options` | object | Case, whole-word, regex, and maximum values. |
| `total` | number | Count of matches. |
| `truncated` | boolean | True when the search found more matches than the maximum. Also true when the timeout expired after the list was full: the search then did not examine every file. The list then holds the first `maxResults` matches. |
| `matches[].path` | string | Project path. |
| `matches[].line` | number | One-based line. |
| `matches[].column` | number | One-based start column. |
| `matches[].endColumn` | number | One-based end column. |
| `matches[].snippet` | string | Context text with ellipsis markers from the shared matcher. |

## render

```sh
deckmark render notes/guide.md --out guide.html
deckmark render notes/guide.md --json
```

`render` writes one self-contained HTML file. It uses Marked with escaped raw
HTML. The file has an inline style and a restrictive content security policy.
The policy accepts images only from `data:`, `blob:`, and the origin of the
file, so a relative local image path still loads. It has no script and no
network dependency.

Options:

- `--out <file>` writes a file. Without it, the HTML goes to standard output.
- `--title <text>` overrides the document title.
- `--lang <tag>` sets the HTML language. The default is `en`. A `fr` tag also
  gives French placeholder text.
- `--no-frontmatter` omits the front matter block.
- `--json` writes a report. If `--out` is absent, the report contains the HTML.

The JSON output uses the `deckmark-render/1` schema:

| Field | Type | Meaning |
| --- | --- | --- |
| `schema` | string | `deckmark-render/1`. |
| `input` | string | Input path. |
| `output` | string or null | Output path. Null means standard output. |
| `title` | string | Document title. |
| `bytes` | number | HTML byte count. |
| `warnings` | array | Problems that do not stop the render. Each item has a `code` and a `message`. |
| `html` | string | HTML text. Present only when `--out` is absent. |

A front matter block that does not parse stays in the page as body text, as in
the app. The command then reports the `frontmatter-invalid` warning: in
`warnings` with `--json`, else on standard error. The exit code stays 0.

## export

```sh
deckmark export notes/guide.md --format html --out guide.html
deckmark export notes/guide.md --format md --out guide.md
deckmark export . --format zip --out project.zip --name my-project
```

| Format | Input | Result |
| --- | --- | --- |
| `md` | One Markdown or text file. | An exact byte copy. |
| `html` | One Markdown note. | The same output as `render`. |
| `zip` | A directory or one Markdown file. | A portable project archive. |

`md` accepts Markdown, text, and code files. `html` accepts Markdown notes only.
Both formats reject image and PDF inputs with `unsupported-format` and exit `2`
before they create an output file. A PDF extension is a binary document, even
when its bytes decode as UTF-8. `zip` keeps binary files such as PDF and images
as project assets.

For `zip`, a directory is a project. A file becomes the only document. The
archive uses the shared `buildProjectZip` function. It includes project
documents, assets, embedded image extraction, `.mdsh/project.json`, and
`.mdsh/link-report.json`.

- `--name <name>` sets the project name in `.mdsh/project.json`.
- The ZIP entry date is `1980-01-01T00:00:00.000Z` for all entries.

The JSON output uses the `deckmark-export/1` schema:

| Field | Type | Meaning |
| --- | --- | --- |
| `schema` | string | `deckmark-export/1`. |
| `input` | string | Input path. |
| `format` | string | `md`, `html`, or `zip`. |
| `output` | string | Output path. |
| `title` | string or null | Title for `md` and `html`. Null for `zip`. |
| `documents` | number | Exported document count. |
| `assets` | number | Exported asset count. |
| `bytes` | number | Output byte count. |
| `warnings` | array | Render warnings for `html`, as in `render`. Empty for `md` and `zip`. |

## inspect

```sh
deckmark inspect notes/guide.md --json
```

`inspect` reports one text document. It uses the shared document kind detection,
front matter parser, heading scanner, and link scanner.

The JSON output uses the `deckmark-inspect/1` schema:

| Field | Type | Meaning |
| --- | --- | --- |
| `schema` | string | `deckmark-inspect/1`. |
| `path` | string | Input path. |
| `kind` | string | `note`, `presentation`, or `code`. |
| `title` | string | Front matter title, first H1, or file name. |
| `frontmatter` | object | Parsed YAML values. |
| `headings[]` | array | Items with `level`, `text`, and `line`. |
| `links.markdown` | number | Markdown links without images. |
| `links.images` | number | Markdown image destinations. |
| `links.wiki` | number | Wiki links. |
| `links.external` | number | External destinations. |
| `links.internal` | number | Resolved project destinations. |
| `links.anchors` | number | In-document anchors. |
| `links.total` | number | Markdown, image, and wiki count. |
| `statistics.lines` | number | Source line count. |
| `statistics.words` | number | Source word count without front matter. Words are split on white space. |
| `statistics.characters` | number | Source character count. |

The `statistics` values are source counts. They are not the counts of the app
status bar. The status bar leaves out code, link targets, and some Markdown
syntax, so the two values can be different.

Image and PDF inspection are not supported. The command exits `3` for a binary
document and writes no report.

## validate

```sh
deckmark validate notes/slides.md
deckmark validate . --json
deckmark validate project.zip --strict
```

`validate` examines the portable formats. It uses the readers of the application and does
not change a file. `check` examines links and document structure, and `validate` does not.

| Input | Scope |
| --- | --- |
| A Markdown file | Encoding, front matter, and presentation format. |
| A `.txt` file | Encoding, as a `code` document. |
| A `.json` file | The project manifest format. |
| A `.zip` file | The archive, its manifest, and each document. |
| A directory | The paths, `.mdsh/project.json`, and each document. |

- `--strict` also fails on warnings.
- Each other input type gives `unsupported-format` and exit `2`.
- A directory scan ignores the folders in [Limits and cancellation](#limits-and-cancellation).
  The command still examines a document that the manifest lists.

The JSON output uses the `deckmark-validate/1` schema. Its JSON Schema is
[validate-report-v1.schema.json](schemas/validate-report-v1.schema.json):

| Field | Type | Meaning |
| --- | --- | --- |
| `schema` | string | `deckmark-validate/1`. |
| `input` | string | Input path. |
| `type` | string | `document`, `manifest`, `project`, or `archive`. |
| `valid` | boolean | True when the report has no error. A warning does not change it. |
| `summary.errors` | number | Count of errors. |
| `summary.warnings` | number | Count of warnings. |
| `manifest` | object or null | `path` and `version` of the project manifest. The version is null when the manifest is not valid. |
| `documents[]` | array | `path`, `kind`, and `version` in path order. The version is null for a document that is not a valid presentation. |
| `issues[].code` | string | Stable code from [the code table](FORMAT-COMPATIBILITY.md#validator). |
| `issues[].severity` | string | `error` or `warning`. |
| `issues[].path` | string | File that has the problem. |
| `issues[].message` | string | English message. The text can change. |

## backup verify

```sh
deckmark backup verify deckmark-backup-2026-12-24.json
deckmark backup verify backup.encrypted.json --passphrase-stdin --json < passphrase.txt
deckmark backup verify backup.json --out report.json
```

`backup verify` opens one JSON backup for reading only. It never writes to the
backup. It uses the same reader as a restore in the application.

| Option | Meaning |
| --- | --- |
| `--passphrase-stdin` | Read the passphrase from standard input. One final line break is removed. |
| `--strict` | Also fail on warnings. |
| `--out <file>` | Also write the JSON report to a `.json` file. The backup file is refused. |
| `--json` | Write the `deckmark-backup-verify/1` report on standard output. |
| `--timeout <ms>` | Stop after this time. Default: `30000`. |

The `DECKMARK_BACKUP_PASSPHRASE` variable is the alternative to
`--passphrase-stdin`. No option takes the passphrase as an argument, because
other processes can read the arguments. The passphrase is not in the output.

The exit code is `0` without errors, and `5` when the backup has an error. An
encrypted backup without a passphrase exits `2` with the `passphrase-required`
error.

| Field | Meaning |
| --- | --- |
| `schema` | `deckmark-backup-verify/1`. |
| `status` | `passed`, `passed-with-warnings`, or `failed`. |
| `application` | Name, version, and surface: `cli`, `web`, or `desktop`. |
| `platform` | Operating system and runtime. |
| `source` | Byte count, SHA-256 hash of the file, and encryption state. |
| `backup` | Format, schema version, export date, integrity state, and row counts. It is `null` when the backup cannot be read. |
| `scope.checks[]` | Each check with `passed`, `warning`, `failed`, or `skipped`. |
| `scope.excluded[]` | Library data that a backup never contains, for example `regular-version-history`. |
| `summary` | Count of errors, warnings, and issues left out after the first 200. |
| `issues[]` | `code`, `severity`, `message`, and, when known, `collection`, `position`, and `count`. |

The report contains no title, path, link target, or text. An issue names a row
by its collection and its position in the file. You can attach the report to a
public issue. DeckMark does not send it.

These codes are errors:

| Code | Cause |
| --- | --- |
| `truncated` | The file ends before its JSON text is complete. |
| `invalid-encoding`, `invalid-json` | The file is not UTF-8 text or not JSON. |
| `not-a-backup`, `invalid-structure`, `invalid-rows` | The content is not a valid backup. |
| `invalid-schema`, `unsupported-schema` | The schema version is not valid, or it is newer than this version. |
| `limit-exceeded` | The backup exceeds a restore limit. |
| `invalid-envelope` | The encryption data is damaged or not supported. |
| `wrong-passphrase` | The passphrase is wrong, or the encrypted data is damaged. AES-GCM cannot separate these two causes. |
| `integrity-invalid` | The integrity data is damaged. |
| `count-mismatch`, `hash-mismatch` | The rows are different from the exported rows. |
| `document-missing`, `asset-missing` | A row from the export is not in the file. |

A file larger than 64 MiB is an input error: the command exits `3` with
`file-too-large`.

These codes are warnings. The backup can be restored:

| Code | Cause |
| --- | --- |
| `integrity-absent` | A version before the integrity data made the backup. Its hashes cannot be checked. |
| `integrity-unsupported`, `hashing-unavailable` | The hashes cannot be checked here. |
| `workspace-reference-missing`, `comment-reference-missing` | The library already had a reference without a document. |
| `link-unresolved`, `asset-unresolved` | A link or a project image has no target in the backup. |
| `presentation-invalid` | A presentation does not open as slides. |

## JSON errors

When a command fails and `--json` is present, standard error receives one JSON
object. Standard output stays empty.

```json
{
  "schema": "deckmark-error/1",
  "code": "unsafe-output",
  "message": "Unsafe output path: ../escape.html"
}
```

Stable error codes include `usage`, `unsupported-format`, `unsupported-output`,
`unsafe-output`, `input-not-found`, `input-unreadable`, `input-not-text`,
`file-too-large`, `entry-limit`, `no-documents`, `invalid-regex`, `timeout`, and
`output-failed`.

## Reproducible output

The CLI is designed for repeated runs:

- Project paths use slash separators and code point order.
- JSON keys follow the documented order. Reports contain no time or locale data.
- HTML output has no timestamp and no random identifier.
- ZIP output sorts documents and assets, uses a fixed entry date, and uses
  deterministic DEFLATE settings.
- The project name is the `--name` value or the input directory name. Use
  `--name` when the directory name can change between runs.

## Limits and cancellation

| Limit | Value |
| --- | --- |
| Files in a scan | `5000` |
| File size | `16 MiB` |
| Project archive entries | `1300` |
| Project archive bytes | `64 MiB` |
| Project documents | `300` |
| Concurrent reads | `1` to `32`, default `4` |
| Default timeout | `30000` ms |

The CLI does not follow symbolic links during a directory scan. It ignores
`.git`, `.mdsh`, `.svelte-kit`, `build`, `coverage`, `dist`, `node_modules`,
`playwright-report`, `target`, and `test-results`.

`SIGINT` stops the process with exit code `7`. A timeout uses the same code.
The timeout is checked between file reads and before output.
If the `search` list is full when the timeout expires, `search` exits with `0`
and reports the list with `truncated: true`.
The Markdown render of `render` and `export --format html` stops when the
timeout expires.
A synchronous check pass is not interrupted in the middle.

## Output path safety

The CLI accepts user-supplied paths. It applies these rules to every output:

- Reject a NUL byte or any `..` path segment.
- Reject an extension that does not match the format.
- Reject an existing directory.
- Keep a relative path below the current directory. Resolve the nearest existing
  parent and compare its real path with the working directory.
- Accept an absolute path as an explicit user decision.
- Write to a temporary file in the target directory, then rename it.

The input paths are read only. The CLI never deletes a project file.

## Known differences from the GUI

`check` uses the same checker and the same codes as the GUI.

The CLI HTML renderer is a small Node-safe path. It does not have these GUI
features:

- No DOMPurify pass. The renderer escapes all raw HTML instead.
- No KaTeX formula rendering. Formula source stays visible as text.
- No Mermaid SVG rendering. Diagram source stays in a code block.
- No highlight theme. Code has `hljs` classes but no stylesheet theme.
- No project image embedding. Local image paths stay as written.
- No remote image load. An image URL with a scheme or a `//` prefix becomes a
  visible placeholder: "Remote image not loaded" and the alt text. With
  `--lang fr`, the text is "Image distante non chargée". The
  placeholder keeps the address in `data-mdsh-remote-src` and has no `src`.
  Thus the file sends no request when it opens. The app export applies the same
  rule by default.
- No heading permalink control.
- No presentation HTML export. Use the GUI for a slide show or slide PDF.
- No PDF export. Use the GUI print dialog.

`export --format zip` uses the shared project archive. It keeps the GUI link
report and portable path rules. It does not start the GUI or a print dialog.

## Web bundle isolation

The CLI source is in `cli/` and `bin/`. The Web build does not import it. The
CLI bundle goes to `.cli/`, which is ignored by Git, Prettier, ESLint, the Web
build, and the PWA precache. The CLI uses existing dependencies and adds no Web
dependency.

## Tests

The Node tests use real temporary directories and golden files:

```sh
npx vitest run cli/cli.test.ts
npm run cli:build
```

Fixtures and golden output are in `cli/test/fixtures` and `cli/test/golden`.
