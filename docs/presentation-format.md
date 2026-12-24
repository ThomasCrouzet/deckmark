# Markdown presentation format

This document defines the version 1 presentation format. The schema of the metadata is
[presentation-v1.schema.json](schemas/presentation-v1.schema.json). Terms, error codes,
and the version policy that all formats share are in
[Portable format compatibility](FORMAT-COMPATIBILITY.md).

## Document type

A file is either a note or a presentation. Its content determines the type; no
separate database field is stored. A recognized terminal presentation metadata
block selects the inline slide editor, even when the metadata is malformed.
A file without that block opens as a note. Markers inside fenced code, YAML front
matter, or framed element content do not select the presentation editor.

New presentations contain version 1 metadata and one empty slide before the first
edit. Existing files need no migration or rewrite. The app does not convert notes
to presentations. It keeps the version 1 format unchanged.

**Advanced > Markdown source** uses a draft with Apply and Cancel. Apply rejects
source without a recognized presentation marker and keeps the previous file
content. Malformed metadata retains the presentation type and exposes the parse
error for correction. Cancel discards changes to the source draft.

## Failure risks

The implementation must control these failures before it reads or writes a presentation:

- A slide separator inside a fenced code block can split code and lose content.
- A metadata marker inside a fenced code block can activate presentation mode by mistake.
- Consecutive separators can remove intentional blank slides.
- A front matter parser can change unknown keys, comments, spacing, or scalar syntax.
- Invalid JSON can cause an editor to replace the document with an empty deck.
- A future metadata version can contain fields that version 1 cannot interpret safely.
- Duplicate slide or element identifiers can make selection and connectors ambiguous.
- Invalid coordinates can move an element outside the slide or cause invalid CSS.
- Excessive numeric values can slow rendering or create an unusable export.
- A connector can refer to a missing element or an element on another slide.
- A serializer can place the metadata block inside an open code fence.
- A serializer can omit Markdown text when it writes visual layout metadata.
- A stale metadata copy can hide a source edit to text or an image.
- A source marker can refer to a missing or incompatible element.
- Source text can contain a line that matches a framing marker.
- A horizontal rule inside an element can become a slide separator.
- An unclosed code fence can hide the next structural marker.
- An image data URL can be truncated during a parse and serialize cycle.
- Platform newline conversion can change a document that the user did not edit.

The parser throws `PresentationFormatError` for invalid or unsupported presentation metadata.
It does not replace invalid metadata with default values.

## File layout

A presentation remains one Markdown file. It has three ordered sections:

1. Optional YAML front matter.
2. Standard Markdown slide content.
3. One terminal presentation metadata block.

The parser preserves the complete front matter block. This includes its delimiters and final newline.
The serializer writes that block without parsing or normalizing YAML.

An isolated line of three or more hyphens (`---`) separates slides. The separator line needs column 0, the start of the body, or a blank line before it. Other horizontal rule forms (`***`, `___`, `- - -`) do not separate slides. A setext heading (`Title` followed by a `---` underline) does not create a slide boundary. This compatibility rule also applies to ordinary Markdown notes opened as presentations through `importOrdinaryMarkdown`.

```markdown
# First slide

---

# Second slide
```

A separator inside a backtick or tilde code fence stays in the slide content.
A separator inside a `$$` display-math block and a dash line used as a setext heading underline do not split slides.
Consecutive separators represent blank slides.

## Metadata block

The metadata block starts and ends on isolated lines:

```markdown
<!-- mdsh-presentation
{"version":1,"width":1280,"height":720,"theme":"light","slides":[{"id":"slide-1","background":"#ffffff","notes":"","elements":[]}]}
-->
```

The block must be the last non-whitespace content in the file.
The parser only recognizes a block outside fenced code, YAML front matter, and
framed element content.
The parser accepts the HTML comment terminators `-->` and `--!>`.
The serializer always writes the canonical `-->` terminator.
The serializer uses JSON Unicode escapes for angle brackets inside metadata.
This rule prevents metadata values from closing the Markdown comment.
The JSON object stores the visual layout.
The Markdown body controls slide order and source-backed content.

Version 1 uses slide coordinates in CSS pixels. The default slide size is 1280 by 720.
A 4:3 deck can use 960 by 720. Custom sizes are valid within the documented limits.

The deck object has these fields. Only `durationMinutes` is optional.

| Field | Type | Rule |
| --- | --- | --- |
| `version` | number | `1`. The reader examines this field first. |
| `width`, `height` | number | 320 to 7680. |
| `theme` | string | A letter or a digit, then up to 63 letters, digits, `.`, `_`, or `-`. The reader does not know each theme name. |
| `durationMinutes` | number | The planned length of the talk. A whole number from 1 to 600. |
| `slides` | array | 1 to 1000 slides. |

A slide has these fields. Each field is necessary.

| Field | Type | Rule |
| --- | --- | --- |
| `id` | string | An identifier. It is unique in the deck. |
| `background` | string | A color. |
| `notes` | string | Presenter notes. Maximum: 2 MiB of UTF-16 code units. |
| `elements` | array | 0 to 2000 elements. |

An element has these fields. Only the last two rows are optional.

| Field | Type | Rule |
| --- | --- | --- |
| `id` | string | An identifier. It is unique in the deck. |
| `type` | string | `text`, `image`, `rectangle`, `rounded-rectangle`, `ellipse`, `line`, or `arrow`. |
| `x`, `y` | number | From 0 to the width or height of the deck. |
| `width`, `height` | number | At least 1. A line or an arrow can have 0 or a negative value. |
| `rotation` | number | Degrees, from -3600 to 3600. |
| `fill`, `stroke`, `color` | string | A color. |
| `strokeWidth` | number | 0 to 64. |
| `fontSize` | number | 1 to 512. |
| `textAlign` | string | `left`, `center`, or `right`. |
| `content` | string | The label of a shape. For text and images, the body has the value and this field is ignored. |
| `groupId` | string | An identifier that the elements of one group share. |
| `startId`, `endId` | string | Only for a line or an arrow. The identifier of a different element of the same slide. |

An identifier is a letter or a digit, then up to 127 letters, digits, `.`, `_`, `:`, or
`-`. A color is `none`, `transparent`, or `#` with 3 to 8 hexadecimal digits.

The schema cannot state these rules:

- Identifiers are unique, and a connector refers to an element of its slide. The reader
  examines a connector again after it reads the body.
- `x + width` and `y + height` stay from 0 to the size of the deck, before rotation.
- `content` is not longer than 2 MiB of UTF-16 code units, or 48 MiB for an image. An
  image source has no line break and no NUL character.
- The JSON text is not longer than 64 MiB. White space around it is ignored.

The optional `durationMinutes` key stores the planned length of the talk. Its value
is a whole number from 1 to 600. The serializer writes it between `theme` and `slides`,
and only when the author sets a duration. The parser refuses any other value.

The serializer writes the `slides` array in the slide order of the body.
When the two orders differ, the body order wins and the next save writes the array again.
The order of each `elements` array is its stacking order.
The last element renders above earlier elements.

## Markdown content

The standard Markdown section remains useful without DeckMark.
Within a presentation, each unmarked Markdown slide becomes one editable text element.
The element keeps the slide Markdown in its `content` field.

The serializer frames each source-backed element with isolated start and end markers:

```markdown
<!-- mdsh-slide:slide-1 -->

<!-- mdsh-element:title-1 -->
# First slide
<!-- mdsh-end-element:title-1 gap=1 -->

---

<!-- mdsh-slide:slide-2 -->

<!-- mdsh-element:image-1 -->
![Image](data:image/png;base64,AAAA)
<!-- mdsh-end-element:image-1 gap=1 -->
```

The parser recognizes identity markers only outside closed code fences.
Slide markers connect body sections to slide metadata.
Element markers connect Markdown blocks to text or image metadata.
Element identifiers are unique across the complete deck.
The end marker keeps exact trailing line breaks.
Its `gap` value identifies one framing line break that is not element content.

The serializer prefixes a conflicting literal line with this invisible comment:

```markdown
<!-- mdsh-literal -->
<!-- mdsh-element:user-example -->
```

The prefix escapes one following line.
The parser removes the prefix and keeps the following line unchanged.
The serializer also escapes a literal `<!-- mdsh-literal -->` line.
This recursive rule keeps the transformation reversible.

The serializer escapes framing markers and horizontal rules outside closed code fences.
Markers inside a closed backtick or tilde fence remain literal source text.
An unclosed fence receives a synthetic closing line before its element end marker.
The end marker records that closer with `fence=b3` or `fence=t3`.
The letter selects backticks or tildes. The number gives the fence length.
The parser removes the synthetic closer and restores the original unclosed fence.

An element ends at the first end marker with its identifier that is outside a code
fence and has no literal prefix. Element text can therefore quote the end marker of
any element. A file that was edited outside DeckMark can contain an unclosed fence
without a synthetic closer. If no marker satisfies the rule, the last end marker with
the identifier closes the element.

Text that is not in an element is unmarked text. One unmarked block of display math
stops at the start of an element. A code fence line has effect inside display math.

A slide without end markers can use the early framing. The content of an element then
continues to the next element marker, less two line breaks, or to the end of the slide.
The early framing has no literal prefix. The next save adds the end markers.

These rules keep the Markdown body readable in another editor.
They also prevent element content from changing slide boundaries or presentation metadata.

The body controls slide order and text or image content.
The metadata controls geometry, styles, shapes, notes, and connector attachments.
Source edits therefore update existing elements instead of using stale metadata content.
Serialized text and image elements use an empty metadata `content` value.
This rule prevents duplicate text and large duplicate data images.

Unmarked nonempty Markdown becomes the text element of its slide that has no source
block. If the slide has no such element, the reader adds a text element: position
80, 80; size 480 by 180; font size 40; color `#111827`; left alignment; no fill and no
stroke. If the slide has two such elements, the reader refuses the file.

An editor can change the structure of the body. The reader applies these rules in order:

1. A slide marker selects the metadata with the same identifier.
2. A slide without a marker selects the unused metadata at the same position.
3. A slide without metadata gets a white background, empty notes, and no elements. The
   reader refuses an unknown slide marker at the position of unused metadata.
4. A metadata slide that the body does not contain is removed, with its notes.
5. A text or image element that the body does not contain is removed. Shapes stay.

The reader gives an identifier to each slide or element that it adds. The value of a new
identifier is not part of the format.

A new presentation contains one blank slide without elements and its metadata
block. Opening an existing note or presentation does not rewrite its source.
The parser can read ordinary Markdown, and an unedited parse and serialize cycle
returns its original bytes. This low-level behavior is not an application
conversion path. The slide editor accepts presentation files only.

The serializer writes text and image content into the standard Markdown section.
Shapes and connectors remain in the metadata because standard Markdown cannot describe them.
Presenter notes remain in `slide.notes` in the metadata. Markdown export retains
them. They do not appear on rendered slides or in PDF exports. An HTML export
contains them only when the user selects **Include presenter notes**.

## Validation

The parser accepts metadata version 1 only. It rejects other versions before it reads
the other fields. A later version with new fields therefore gives a version error.
The parser refuses an unknown field at each level. An editor cannot keep a value that it
does not know, so a save would remove it.
The editor shows the parse error and keeps the source unchanged.
It validates every required scalar, identifier, enum, array, and object.
It rejects unknown element types and unsafe numeric values.
It rejects duplicate identifiers and invalid connector references.

The serializer applies the same validation before it writes data.
Creation helpers provide safe defaults for new decks, slides, and elements.
Geometry helpers keep edited rectangles inside the slide bounds.

## Format decision: presentation duration

Date: 2026-12-24. Status: proposed, for maintainer review.

`durationMinutes` is an optional key of version 1. The version number does not change.

- The serializer omits the key when no duration is set. Existing files and new files
  without a duration keep their exact bytes and stay readable in all releases.
- DeckMark 4.1.0 and earlier refuse unknown metadata keys. They show the source error
  for a file with a duration and keep its bytes. The author can remove the key in the
  source to open the file there.
- A version 2 marker gives the same result in those releases, because they refuse it
  with the same message. It would also make each other version 1 reader and the
  version 2 refusal fixture change for one optional number.
- `docs/FORMAT-COMPATIBILITY.md`, version policy rule 1, asks for a version bump when
  an older reader cannot understand a change. This decision is an exception to that
  rule. If the maintainer rejects it, write version 2 only for a deck with a duration.
- The timer display choice is a setting of the device. It is not in the file.

## Compatibility

`isPresentation()` checks for the terminal metadata block.
It returns true for malformed presentation metadata so callers can show the parse error.
It returns false when the only marker is inside a fenced code block.
It also ignores a marker inside YAML front matter or framed element content.

Horizontal rules alone do not make a note a presentation.
The inline slide editor uses this format only when the metadata block is present.
Invalid or unsupported metadata shows an error instead of opening the note editor.

## Refusal of a damaged file

A refused file keeps its bytes. The reader does not correct it and does not use default
values. `deckmark validate` reports these codes:

| Condition | Code |
| --- | --- |
| The version is absent, is not a number, or is not 1. | `presentation-version-unsupported` |
| A field is not in the tables above. | `presentation-field-unknown` |
| The metadata comment is not closed, or it does not contain JSON. | `presentation-json-invalid` |
| A field is absent, has an incorrect type or value, or refers to an absent element. | `presentation-metadata-invalid` |
| The file has two metadata blocks, or content after the block. | `presentation-source-invalid` |
| A marker has no match in the metadata, occurs two times, or has no start or end. | `presentation-source-invalid` |
| The body is empty and the deck has more than one slide. | `presentation-source-invalid` |

## Round trip

| Operation | Rule |
| --- | --- |
| Open and save without an edit. | Same bytes. The application does not write the file. |
| Read and write a file from the DeckMark writer. | Same bytes. |
| Read and write a file that a different editor changed. | Same deck. The writer can add markers, sort the metadata, and use `-->`. |
| Write a deck and read it. | Same deck, which includes notes, colors, identifiers, and line endings of the text. |

Two decks are the same when all their fields have the same JSON values, and the front
matter has the same characters. A changed deck keeps the front matter byte for byte.

A second JSON writer can use a different field order, number form, or string escape. The
result is the same deck. If a JSON object contains one field two times, the last value
applies.
