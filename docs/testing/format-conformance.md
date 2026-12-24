# Portable format conformance checks

These checks prove that a file follows the portable formats of
[Portable format compatibility](../FORMAT-COMPATIBILITY.md), and that a second
implementation can prove the same result.

## Why these suites are isolated

A browser suite cannot examine the hundreds of text combinations that imitate a
framing marker, and it cannot see a schema or an exit code. The suites use the
production parser, the production serializer, the bundled command and no mock.
`e2e/format-compat.spec.ts` and `e2e/library-zip-round-trip.spec.ts` check the
visible results in a browser.

## Failure modes

The list was written before the tests.

### Presentation source

- A line inside one element can imitate the end marker of that element, of an earlier
  element, or of a later element. The parser can then close the wrong element. The deck
  becomes unreadable or its text moves.
- An unclosed fence, a synthetic closer, a literal escape, or a CRLF line ending can
  change the text of an element.
- Notes, shape labels, and front matter can contain the marker text or `-->`.
- An unchanged deck can produce different bytes.
- A damaged file can raise an error that is not a format error, or can stop the parser.

### Metadata

- A future version with a new field can be reported as damaged instead of unsupported.
- An unknown field can disappear without a message when the file is saved.
- The schema can accept a value that the parser refuses, or the reverse.
- The specification can omit a rule that the parser enforces.

### Project manifest

- An unknown field, a future version, a missing document, or an unsafe path can be
  reported with a text that a script cannot use.
- Two documents can use paths that differ only by letter case.

### Corpus and validator

- A fixture can change without a review.
- A format can change without a version decision.
- The command can report a valid file as invalid, or accept a file that the
  application refuses.
- An error code or the exit code can change between releases.
- A third party can need the application to interpret the corpus.

## Checks

| File | Risk |
| --- | --- |
| `src/lib/presentation/round-trip.test.ts` | Generated decks and damaged sources, with fixed seeds. |
| `src/lib/format-conformance.test.ts` | Corpus against the production code, schema against the parser, version decisions. |
| `scripts/format-conformance.mjs` | Corpus against an independent reader without application code. |
| `cli/validate.test.ts` | Report, error codes, and exit codes of the bundled command. |

`e2e/fixtures/conformance/manifest.json` contains the corpus. A shrunk counterexample
becomes a corpus case with the defect that it shows.

## Repeat the checks

```sh
npx vitest run src/lib/presentation/round-trip.test.ts src/lib/format-conformance.test.ts cli/validate.test.ts --maxWorkers=1
node scripts/format-conformance.mjs --json
```

Set `ROUND_TRIP_SEEDS=1,2,3` to examine other seeds in the first suite. The second
command writes a report that contains the hash of each fixture and its result.
