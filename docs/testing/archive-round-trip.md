# Archive round-trip checks

These checks prove that a ZIP export and its import return the same library. They
generate libraries, so they cover combinations that a fixed fixture does not cover.

## Why this suite is isolated

The checks run in Vitest, not in a browser. One browser import takes seconds, so a
browser suite cannot examine hundreds of generated libraries. The suite uses the
production writer, the production reader, the vault normalizer, JSZip and an
IndexedDB implementation. It replaces only the download click.

`e2e/library-zip-round-trip.spec.ts` checks the same path one time through the
interface.

## Failure modes

The list was written before the tests.

### Library ZIP

- A code, image, or PDF document can return as a project asset, because the archive
  has no document type.
- A document can lose its MIME value.
- Two names that differ only by letter case or Unicode form can make the reader refuse
  the complete archive.
- A name that is valid in the library can be refused by the portable path rules.
- A loose document can collide with the reserved `.mdsh` path.
- A name that ends with 32 hexadecimal digits can start the Notion conversion, which
  renames the file.
- An import that moves no file can change the text of a link.
- Text can lose a byte order mark, a CRLF line ending, or a control character.
- Text with an unpaired surrogate can make the reader refuse the complete archive.

### Project ZIP

- The writer can create an archive that the reader refuses.
- Two folders that differ only by letter case can stop the export.
- The writer can change the bytes of a code document that contains Markdown text.
- An inline image can point to a missing or different asset after its extraction.
- A wiki link that uses an internal identifier can point to a different document.
- The link report can name a resource that exists.
- A second export and import can change the result of the first.

### Obsidian vault

- A document or an attachment can disappear without an entry in the report.
- A link can point to a different file after the shared top folder is removed.
- A link to a `.txt` or `.markdown` note can lose its target when the extension is removed.
- Text outside a rewritten link can change.
- A name collision can overwrite a file.

## Equality rules

| Data | Rule |
| --- | --- |
| Text of a loose document | Exact string. |
| Text of a project document | Exact string, except for the two rewrites below. |
| Image, PDF, and asset data | Exact bytes. |
| Portable, unique file name or path | Exact string in Unicode NFC. |
| Other loose file name | The result of the documented file name rules. The document stays present. |
| Document type and MIME value | Same effective value. |
| Document order | Same order. |
| Front matter and tags | Exact, because they are part of the text. |
| Links of a vault document | Same target file. An unresolved link keeps its exact text. |

A project export makes two documented rewrites. An inline image becomes an asset, and a
wiki link that uses an internal identifier becomes a relative path.

The ZIP does not contain identifiers, dates, open tabs, workspaces, disk links, or
version history. Use a backup to keep them.

A nested project ZIP is a separate archive. The check extracts it and imports it, as a
user does.

## Seeds and counterexamples

`e2e/fixtures/archive-round-trip/corpus.json` contains the fixed seeds and each
shrunk counterexample. The suite runs the counterexamples first. When a property fails:

1. Keep the seed and the path from the failure message.
2. Add the shrunk case to the corpus with the defect that it shows.
3. Correct the product. Do not make the generator smaller to hide the case.

## Open risks

- A project that has assets but no document is not in the library ZIP. The export starts
  from the documents, and the reader refuses an archive without a document.
- The library ZIP does not import its nested project ZIPs in one step. Import each
  nested archive.
- A project can contain the document `a.md` and the document `a.md/b.md`. The export
  refuses this project, because a file system cannot hold it.
- A wiki link keeps its text when the target has a name that a ZIP cannot hold, such as
  `Meeting: Q1.md`. The link can then lose its target.

## Repeat the checks

```sh
npx vitest run src/lib/archive-round-trip.test.ts --maxWorkers=1
npx playwright test library-zip-round-trip.spec.ts --project=chromium --workers=1
```

Set `ROUND_TRIP_SEEDS=1,2,3` to examine other seeds. Add `--reporter=default --reporter=json --outputFile=test-results/archive-round-trip.json`
to the first command to retain a result file.
