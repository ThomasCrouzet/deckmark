# Portable format compatibility

DeckMark has four different version numbers. They do not move together:

| Version | Where it lives | Rule |
| --- | --- | --- |
| Application version | `package.json`, release tags | Identifies a build. It is not a file-format version. |
| Presentation format | `version` inside `<!-- mdsh-presentation` metadata | A change needs a format decision, a version bump and a corpus fixture. |
| Backup schema | `schemaVersion` in `mdsh-backup` JSON | Readers accept the supported schema range and refuse newer schemas. |
| IndexedDB schema | Dexie version in `src/lib/db.ts` | Local database migration. It is not a portable format. |

## Portable formats

| Format | Version | Specification | Schema | Fixtures |
| --- | --- | --- | --- | --- |
| Markdown document | None | [Markdown document](#markdown-document) | Not applicable | `notes/` |
| Presentation | 1 | [Presentation format](presentation-format.md) | [presentation-v1](schemas/presentation-v1.schema.json) | `presentations/` |
| Project manifest | 1 | [Project manifest](#project-manifest) | [project-manifest-v1](schemas/project-manifest-v1.schema.json) | `projects/` |
| Project manifest | 2 | [Project manifest](#project-manifest) | [project-manifest-v2](schemas/project-manifest-v2.schema.json) | `projects/`, `archives/` |
| Backup | 1, 2 | Not published. A backup is a recovery file for DeckMark. | None | `e2e/fixtures/compat/` |

The fixture folders are in `e2e/fixtures/conformance/`. The schemas use JSON Schema
draft 2020-12. A `maxLength` value counts UTF-16 code units in DeckMark. A validator that
counts Unicode code points accepts some longer texts.

## Markdown document

A Markdown document is a UTF-8 file with the extension `.md`, `.markdown`, or `.mdx`.
A `.txt` file is a text document of kind `code`. DeckMark applies the same UTF-8 and NUL
checks to it, but without a manifest kind it never reads it as Markdown or as a
presentation. A byte order mark is permitted and stays in the file. LF and CRLF line
endings are permitted and stay in the file. A NUL character marks a binary file. The
reader refuses that file and a file that is not UTF-8.

The text of a Markdown document is CommonMark with the GitHub extensions for tables,
task lists, strikethrough, and autolinks. DeckMark adds these constructs:

- **Front matter.** The first line is `---`, with optional white space. The block ends at
  the next line that starts with `---` and has no other character. The content is a YAML
  mapping. An unclosed block, or a block that is not valid YAML, is body text. The bytes
  of the block always stay, with its unknown keys and comments.
- **Wiki link.** `[[target]]` or `[[target|label]]`, outside code and front matter. The
  target is a project path or a file name that is unique in the project, with or without
  its extension. Letter case has no effect. The link has no effect on the validity of a file.
- **Presentation.** A terminal metadata block selects the
  [presentation format](presentation-format.md).

A Markdown renderer can show the same document in a different way. The rendered HTML is
not part of the format.

## Project manifest

A project is a directory, or a ZIP archive of that directory. The optional file
`.mdsh/project.json` gives its name and the types of its documents.

| Field | Version | Rule |
| --- | --- | --- |
| `format` | 1, 2 | `mdsh-project`. |
| `schemaVersion` | 1, 2 | `1` or `2`. |
| `name` | 1, 2 | 1 to 200 UTF-16 code units, with one character that is not white space. |
| `documents` | 2 | An array of document entries. |
| `documents[].path` | 2 | The portable path of a file of the project. |
| `documents[].kind` | 2 | `note`, `presentation`, `code`, `image`, or `pdf`. |
| `documents[].mime` | 2 | A media type of a maximum of 200 characters. An image or a PDF needs it. |

A file that the list does not contain is a text document when it has the extension
`.md`, `.markdown`, `.mdx`, or `.txt`. Each other file is an asset. For a Markdown
extension, the content of the file selects a note or a presentation. A `note` or
`presentation` value does not change this. A `.txt` file without a manifest kind is a
`code` document. A `note` or `presentation` kind gives that kind to a `.txt` file.
The media type of an image agrees with the extension: `png`, `jpg`, `jpeg`, `webp`,
`gif`, `avif`, `bmp`, or `ico`. A PDF has the extension `.pdf`. A code document can have
each extension.

The writer uses version 1 when each document is a note without a media type. If not, it
uses version 2 and lists each document.

A portable path has these properties:

- It uses `/`, is relative, and has a maximum of 1024 UTF-16 code units.
- It has a maximum of 9 parts in DeckMark Web and 17 parts in DeckMark Desktop.
- No part is empty, `.`, or `..`, or ends with a period or a space.
- No part contains a control character, U+007F, or one of `\ : * ? " < > |`.
- No part is a Windows device name, such as `con` or `lpt1.txt`.
- Two paths of a project are different after Unicode NFC and a change to lower case.

The `.mdsh` folder contains only `project.json` and the informative file
`link-report.json`. A reader ignores the link report.

A ZIP archive uses the stored or deflate method and UTF-8 names. It has no encrypted
entry, no symbolic link, no ZIP64 data, and no data after its directory. DeckMark Web
reads 300 documents, 1300 entries, 16 MiB for each file, and 64 MiB in total. These
values are limits of the application, not of the format.

## Equality rules

| Data | Rule |
| --- | --- |
| A document that is not edited | Same bytes. |
| A presentation from the DeckMark writer | Same bytes after a read and a write. |
| A presentation from a different editor | Same deck after a read and a write. The first edit can change the bytes. |
| A project after an export and an import | Same paths, document types, document text, and asset bytes. |
| The bytes of a ZIP archive | No rule. The compression and the entry order can change. |
| `project.json` | Same JSON values. Field order and white space can change. Unknown fields do not stay. |

A project export changes the text of a document in two cases. An inline image becomes an
asset, and a wiki link that contains an internal identifier becomes a path.
[Archive round-trip checks](testing/archive-round-trip.md) contains the complete list.

## Unknown and malformed data

| Data | Behavior |
| --- | --- |
| A later presentation version | Refused. The source stays available. |
| An unknown field of presentation metadata | Refused, because a save would remove it. |
| Malformed presentation metadata | Refused. The file stays a presentation with its source. |
| A later manifest version or a different `format` | The import is refused. |
| An unknown field of a manifest | Ignored. An export writes a manifest without it. |
| A malformed manifest, or a listed document that is absent | The import is refused. |
| Malformed or unclosed front matter | The block is body text. The bytes stay. |
| Unknown front matter keys | They stay. |

## Validator

`deckmark validate` examines a file, a project, or an archive with the readers of the
application. [The CLI guide](CLI.md#validate) describes the options. The codes are
stable. A release can add a code, but it does not rename a code or use it for a different
condition. The messages can change.

| Code | Severity | Condition |
| --- | --- | --- |
| `archive-invalid` | Error | The ZIP archive is damaged, uses an unsupported feature, or is above a limit. |
| `encoding-invalid` | Error | A text file is not UTF-8. |
| `text-nul` | Error | A text file contains a NUL character. |
| `frontmatter-unclosed` | Warning | The front matter has no end. It is body text. |
| `frontmatter-invalid` | Warning | The front matter is not YAML. It is body text. |
| `presentation-version-unsupported` | Error | The metadata version is not supported. |
| `presentation-field-unknown` | Error | The metadata contains an unknown field. |
| `presentation-json-invalid` | Error | The metadata is not JSON or is not closed. |
| `presentation-metadata-invalid` | Error | A metadata value or reference is not valid. |
| `presentation-source-invalid` | Error | The Markdown body does not agree with the metadata. |
| `manifest-json-invalid` | Error | The manifest is not JSON. |
| `manifest-format-unknown` | Error | The `format` value is not `mdsh-project`. |
| `manifest-version-unsupported` | Error | The manifest version is not supported. |
| `manifest-invalid` | Error | A manifest value is absent or not valid. |
| `manifest-type-mismatch` | Error | The type of a document does not agree with its extension. |
| `manifest-document-missing` | Error | A listed document is not in the project. |
| `manifest-field-unknown` | Warning | The manifest contains a field that DeckMark ignores. |
| `path-not-portable` | Error | A path does not follow the portable path rules. |
| `path-duplicate` | Error | Two paths are the same after NFC and lower case. |
| `path-reserved` | Error | The `.mdsh` folder contains a different file. |

The validator reports the first error of each presentation and of the manifest. It does
not examine links, the document limits of an edition, or the content of an image or PDF.

## Conformance corpus

`e2e/fixtures/conformance/` is public sample data. It is synthetic and contains no data of
a user. A second implementation can use it without DeckMark:

1. Read `manifest.json`. Compare each file with its `sha256` value.
2. Read the file, directory, or archive at the `path` of each case.
3. Compare the result with `valid` and with the `issues` codes. An unknown code name is not
   a failure of a different validator. The `valid` value is necessary.
4. For a valid presentation, compare the deck with the JSON file at `expected`.
5. For a valid archive, compare the documents with the directory at `expected`.
6. Write the result and read it again. Apply the `roundTrip` rule: `bytes` for the same
   bytes, `semantic` for the same deck or project, `refused` for no write.

For a note, `outline` gives headings, a count of HTML elements, and a count of wiki
links. The counts are for a renderer without DeckMark additions.

`scripts/format-conformance.mjs` is an example. It has no dependency and imports no
application code. `node scripts/format-conformance.mjs --json` writes a report. CI runs it
with `npm test`, and compares it with the production parser for generated files.

## Compatibility corpus

`e2e/fixtures/compat/` keeps released and synthetic fixtures. The manifest records
the producer tag and commit, the creation method, the SHA-256 hash and the
expected result. Released entries are serialized with the code from tag `v2.4.0`
at commit `523a946`. Synthetic entries are hand-authored and labeled. Do not
describe a synthetic fixture as historical evidence.

`e2e/format-compat.spec.ts` checks the visible behavior:

- A valid released presentation keeps its exact bytes through save and reload.
- A future presentation version shows the source error and keeps the original bytes.
- A BOM and CRLF note keeps its exact bytes.
- Literal and fenced presentation markers stay ordinary notes.
- Metadata that is not at the end is classified as a presentation and then refused
  with the original source.
- The backup corpus is parsed by the current readers.

`src/lib/presentation/detect.test.ts` checks marker placement independently of a
browser. `src/lib/format-compat.test.ts` checks that each manifest hash matches
the committed bytes.

## Version policy

1. A portable-format change that an older reader cannot understand requires a
   version bump. Add a fixture and the expected-result entry before the change.
2. A reader must refuse a newer format with an actionable message and keep the
   original source available. It must not coerce the file into another kind.
3. Opening a valid file without an edit must not normalize it. A permitted rewrite
   must be documented and asserted.
4. Unknown optional metadata is preserved. If preservation is not possible, refuse
   the file safely and offer the untouched original.
5. A backup schema bump updates `BACKUP_SCHEMA_VERSION`, the parser, the writer
   and the corpus. Older schema readers keep their fixtures.
6. Do not automatically downgrade a file. A conversion is an explicit user action
   with a preview when it can lose information.
7. A change to a schema, to a writer, or to the meaning of a field needs a decision.
   Append it to `formats[].decisions` in the conformance manifest and to the table below.
   State if the version changes and why. Do not edit an earlier decision.
   `src/lib/format-conformance.test.ts` fails when a schema has no current decision, when
   a writer uses a version that is not registered, or when the bytes of a presentation
   writer change.

| Date | Format | Decision |
| --- | --- | --- |
| 2026-12-24 | `presentation` 1 | First published schema of the released version 1. The format does not change. |
| 2026-12-24 | `presentation` 1 | Add the optional `durationMinutes` field. The version does not change, because a deck without a duration keeps its bytes. DeckMark 4.1.0 and earlier refuse a deck with a duration and keep its source. |
| 2026-12-24 | `project-manifest` 1 | First published schema of the released version 1. The format does not change. |
| 2026-12-24 | `project-manifest` 2 | First published schema of the released version 2. The format does not change. |

## Ambiguities and decisions

The text of the earlier specification did not answer these questions. The decision is the
behavior of the released reader, unless the table states a correction.

| Question | Decision |
| --- | --- |
| Which end marker closes an element when the text quotes an end marker? | The first marker with the identifier, outside a fence and without a literal prefix. Correction: the reader used the last marker of the file, so some decks could not be read. |
| Is a file with an absent end marker a note or a damaged presentation? | A damaged presentation. Correction: the reader opened it as a note. |
| Which error does a later version with a new field have? | A version error. Correction: the reader reported the unknown field. |
| Can display math in unmarked text continue into an element? | No. Correction: the element text could close the math. |
| Is a fence line inside display math a fence? | Yes, for each scan. Correction: the separator scan had a different rule. |
| Is a source without end markers valid? | Yes. It uses the early framing. |
| Is an end marker without a start valid, also inside a fence? | No, when the slide has no element. In a slide that has an element, it is unmarked text. |
| Does an unknown metadata field stay, or stop the reader? | It stops the reader for a presentation. It is ignored for a manifest. |
| Does the `kind` value or the content select a presentation? | The content, for a Markdown extension. A `.txt` file with a `presentation` kind is a presentation; without a kind it is code. |
| Does `...` close front matter, as in YAML? | No. The validator then reports `frontmatter-unclosed`. `deckmark check` accepts it. |
| Is front matter that is not a mapping an error? | No. It stays, but it gives no title and no tags. |
| Is a backtick fence with a backtick in its information text a fence? | Yes, for the framing scan. CommonMark does not agree. |
| Is a color with 5 or 7 digits valid? | Yes, for the reader. CSS does not show it. |
| Do size limits count bytes, code points, or code units? | UTF-16 code units for text values. Bytes for files. |
| Is the BMP or ICO type valid for an image document? | Yes. Version 2 always permitted `image/*`. An earlier reader refuses these two types. |

## Backup integrity data

A backup can have an `integrity` object at its end. The schema stays at version
2, because older readers ignore this field and restore the other data. A backup
without the field stays valid. The fixtures `backup-v2-library.json` and
`backup-v2-library.encrypted.json` come from release 4.1.0 and pin this rule.

The data uses SHA-256 with lowercase hexadecimal text:

1. The payload fields are `content`, `code` and `data`. A payload hash uses the
   UTF-8 text. For `projectAssets`, it uses the decoded Base64 bytes.
2. A row line is the compact `JSON.stringify` text of the row, in file key
   order, with each payload replaced by its hash.
3. `collections.<name>` has the row `count` and the hash of the row lines, joined
   with one line feed. A collection that is absent from the file, for example
   `namedVersions`, has the values of an empty collection.
4. `documents[]` has the `id` of each draft and the hash of its `data`, or of its
   `content` when `data` is absent. `assets[]` has the same pair for each project
   asset.
5. `sha256` is the hash of the compact JSON array `[format, schemaVersion,
   exportedAt, collections, documents, assets]`.

The data detects damage. It is not a signature: a person who changes a backup can
also calculate new hashes. The writer omits the field on an insecure origin,
where WebCrypto is not available, and when only this field would put the file
over the 64 MiB limit.

## Limits

The corpus proves the listed cases on the tested source. It does not prove that
an older application can edit every future feature. Web and Desktop share the
client code. A cross-edition transfer still needs the tested build on each target.
