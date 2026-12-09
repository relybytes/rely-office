# The document tree

`read_document_tree` (Rust) and `readDocumentTree` (Node) read a `.docx`, a `.doc` (Word 97-2003,
and Word 6 and 95) or an `.odt`, and given the file's name a Markdown or an HTML file
([editing.md](editing.md#markdown-and-html)), as a neutral tree for import into a rich-text editor. It is not HTML and not any editor's schema:
the caller maps each block and mark onto its own. The JSON names below are those of the `serde`
feature and of the npm package; the Rust names are the same in snake case. The sections below
describe the docx; [the odt](#the-odt) and [the doc](#the-doc) give the same tree from their own
structures.

## Result

```text
{
  blocks: Block[], media: MediaItem[], report: ImportReport,
  notes: Note[], headersFooters: HeadersFooters, page: PageSize, sections?: Section[],
  comments?: Comment[], objects?: EmbeddedObject[],
  fonts?: DocumentFont[], fontFiles?: Uint8Array[], defaultFont?: DefaultFont
}
```

- `notes`: the footnotes and endnotes, `{ kind: "footnote" | "endnote", blocks }`, in the order
  the text refers to them; a `noteReference` inline points at one by index.
- `headersFooters`: `{ header, footer, firstHeader?, firstFooter?, evenHeader?, evenFooter? }`,
  each a list of blocks, of the last section. The first-page pair is present only when the
  section has a different first page, the even pair only when odd and even pages differ.
- `page`: `{ widthTwips, heightTwips, marginsTwips }`, the margins top, right, bottom, left, in
  twentieths of a point, of the last section. A page of several text columns adds `columns` and
  `columnGapTwips`; header and footer distances from the edge other than Word's default add
  `headerDistanceTwips` and `footerDistanceTwips`. Each is written back as it was read.
- `sections`: present only when the document has more than one section, each
  `{ endBlock, page, headersFooters, continuous }`: the block it ends before, its own page and
  headers, and whether it goes on on the page the section before ends on. A section that names no
  header or footer of a kind keeps the one of the section before, as Word does; the tree carries
  each section's resolved parts. `writeDocx` writes the sections back.
- `comments`: present when the document has any, each `{ author, initials?, date?, blocks,
  parent?, resolved }`: `date` as the file stores it (ISO 8601), `parent` the index of the
  comment it answers, `resolved` whether the discussion is done. The text a comment is on carries
  a `comment` mark; a comment on a point is a `commentAnchor` inline. `writeDocx` writes them
  back, with the replies and done states of `commentsExtended`.
- `objects`: present when the document embeds any, each `{ media, program?, name, package,
  bytes }`: an OLE object or an Office file inside the document, shown by the image whose `media`
  it names (an `image` inline with that index is the object). `program` is its ProgID
  (`Excel.Sheet.12`), `package` says whether `bytes` is an Office package (xlsx, docx, pptx)
  rather than a compound file holding an OLE object. `writeDocx` writes each back under
  `word/embeddings`, where Word and LibreOffice open it as the object again.
- `fonts`: present when the file lists families, each `{ name, altName?, generic, pitch,
  charset?, panose?, faces? }`: a docx's font table (`word/fontTable.xml`), the font face
  declarations of an odt, or the font names of a doc. `generic` is the kind (`roman`, `swiss`,
  `modern`, `script`, `decorative`, `auto`) a reader without the face picks the nearest by;
  `faces` are the faces the file embeds, `{ style: "regular" | "bold" | "italic" | "boldItalic",
  file }`, `file` indexing `fontFiles`.
- `fontFiles`: the embedded font files, plain TrueType or OpenType. A docx stores them obfuscated
  (`w:embedRegular` and its kin with a `w:fontKey`): the first 32 bytes are combined by exclusive
  or with the key's GUID read from its last pair of digits to its first, as ECMA-376 Part 2
  says, and the tree holds them already de-obfuscated. An odt names them under `Fonts/` from
  `svg:font-face-uri`; their face is read from the `macStyle` of their `head` table. A doc lists
  them in `SttbTtmbd`, each an Embedded OpenType structure in the `WordDocument` stream with its
  family's index in the font table and whether it is bold or italic: the font data is its last
  member, taken back from the exclusive or with 0x50 that may hide it, then, when the structure
  says it is compressed, from MicroType Express (`decompress_mtx`, below). At most 32
  files, 16 MB each and 48 MB together (`MAX_FONT_FILES`, `MAX_FONT_FILE_BYTES`,
  `MAX_TOTAL_FONT_BYTES`); a face past them, unreadable or not a font is counted in
  `fontsLeftOut` and its family kept without it.
- `defaultFont`: `{ family?, sizeHalfPoints? }`, the font of body text: a docx's document defaults
  and default paragraph style, an odt's default paragraph style. A theme reference
  (`w:asciiTheme="minorHAnsi"`) is resolved against the document's theme (`+mn-lt` and `+mj-lt`,
  Aptos and Aptos Display in Office 2023); a docx without a theme part keeps Word 2007's Calibri
  and Cambria.

## Blocks

| `type` | Fields | From |
| --- | --- | --- |
| `heading` | `level` 1 to 6, `content`, `align`, `format` | a `heading N` or `Title` style, else the outline level of the style or the paragraph; levels past 6 become 6 |
| `paragraph` | `content`, `align`, `format` | any other paragraph, an empty one included |
| `listItem` | `ordered`, `level` (0 outermost), `listId`, `content`, `numbering`, `format` | a paragraph with numbering, from the paragraph or its style; `numFmt` `bullet` is unordered, any other format ordered, `none` is no list |
| `table` | `rows`: `{ header, cells: { colSpan, rowSpan, blocks, fill?, borders?, verticalAlign? }[] }[]`, `columnWidthsTwips`, `borders`, `cellMarginsTwips` | `w:tbl`; `tblHeader` marks a header row, `gridSpan` the columns, a `vMerge` continuation folds into the cell above; the looks are [below](#the-looks-of-tables-and-paragraphs) |
| `blockquote` | `blocks` | quote styles; consecutive quote paragraphs share one blockquote |
| `codeBlock` | `text`, `language` | code styles; consecutive code paragraphs are the lines of one block. `language` comes from a Markdown fence or an HTML class (see [the language of a code block](editing.md#the-language-of-a-code-block)) and is absent from a docx, a doc and an odt, which have no place for it |
| `horizontalRule` | | an empty paragraph with a VML rule, a bottom border, or a horizontal line style |

`align` is `left`, `center`, `right` or `justify`, from the paragraph or its style, and absent
when neither sets one.

`format` is what the paragraph sets itself, beside what its style gives it, and absent when it
sets nothing and draws no border or shading: `style`, one of Word's named styles (`title`, `subtitle`, `intenseQuote`, `caption`,
`noSpacing`, known by the style's name in English or Italian), `spaceBeforeTwips`,
`spaceAfterTwips`, `lineSpacing` (`{ rule: 'auto' | 'exact' | 'atLeast', value }`, `auto` in
240ths of a line, the others in twips), `indentLeftTwips`, `indentRightTwips`,
`indentFirstLineTwips` (negative hangs) and `pageBreakBefore`; beside them `borders` and
`shading`, which are the ones the paragraph is drawn with, its style's included
([below](#the-looks-of-tables-and-paragraphs)). `writeDocx` writes it back, the named styles with
their definitions. `columnWidthsTwips` is the grid of a table, when the file gives one.

In Rust, paragraphs, headings, list items, tables and text runs also carry a `look`: spacing,
line spacing, indents, page breaks, tabs, fonts, sizes and colours, column widths, cell margins
and borders, and the tree has a `layout` with the page size, margins and body font, and the
blocks of a floating text box a `frame` with its anchor, the box's fill and outline and the
preset shape it is drawn as. The renderer lays the document out from them. The JSON carries the
part an editor keeps and a save needs: a paragraph's `format` with its borders and shading, a
table's column widths, lines and cell margins, a cell's fill, edges and vertical alignment, and a
run's page field. What a style gives a paragraph beside its borders and shading (spacing, fonts,
tabs) is not serialized, since an editor has its own styles. The tree also deserializes from the
same JSON, which is how `writeDocx` reads it.

### The looks of tables and paragraphs

So a document read, edited and written keeps how its tables and boxed paragraphs look, the tree
carries their lines, fills and margins in the units Word stores: lengths in twips (twentieths of
a point), border widths in eighths of a point, colours as CSS colours (`#C00000`).

```json
{ "type": "table", "rows": [{ "header": true, "cells": [{
    "colSpan": 1, "rowSpan": 1, "blocks": [...],
    "fill": "#1F3864",
    "borders": { "bottom": { "style": "dashed", "widthEighths": 12, "color": "#00B050" } },
    "verticalAlign": "center" }] }],
  "columnWidthsTwips": [3000, 6000],
  "borders": {
    "top": { "style": "single", "widthEighths": 12, "color": "#C00000" },
    "bottom": { "style": "single", "widthEighths": 12, "color": "#C00000" },
    "insideH": { "style": "single", "widthEighths": 4, "color": "#808080" },
    "insideV": { "style": "none" } },
  "cellMarginsTwips": { "top": 57, "left": 113, "bottom": 57, "right": 113 } }

{ "type": "paragraph", "content": [...], "format": {
    "spaceAfterTwips": 0,
    "borders": { "top": { "style": "single", "widthEighths": 8, "color": "#C00000" } },
    "shading": "#FFF2CC" } }
```

- A **border line** is `{ style, widthEighths?, color? }`: `style` is `single`, `double`,
  `dotted`, `dashed`, or `none`, which hides a line a style would draw and has no width;
  `widthEighths` goes from 2 (a quarter point) to 96 (six points), 4 when left out; `color` left
  out is automatic, black. Word's other line styles are read as the nearest of these.
- A **table's** `borders` are its outer edges (`top`, `left`, `bottom`, `right`) and the lines
  between its rows (`insideH`) and its columns (`insideV`): its own over those of its table
  style. A side left out draws no line. `cellMarginsTwips` is the space between a cell's edges
  and its text, `{ top, left, bottom, right }`, a side left out Word's default (none above and
  below, 108 twips beside).
- A **cell's** `fill`, `borders` (four sides) and `verticalAlign` (`top`, `center`, `bottom`) are
  its own over what the table style's conditional formats give it (header row, banded rows, first
  column), so a table keeps its colours without the style.
- A **paragraph's** `borders` (`top`, `left`, `bottom`, `right`, and `between`, the line between
  it and a next paragraph with the same borders) and `shading` (its background) are the ones it
  is drawn with, its style's included: a written docx keeps no style of the file it was read from,
  so a heading whose style draws a rule under it keeps the rule as its own.
- A table with no `columnWidthsTwips`, `borders` or `cellMarginsTwips` is one an editor made:
  `writeDocx` gives it Word's grid (`Table Grid`) over the width of the text. A table with any of
  them is written with exactly those: its lines as `w:tblBorders` and no grid style, so a table
  without lines stays without.
- What comes in is checked before it reaches the file: a colour that is not six hex digits (the
  `#` may be left out) is automatic, a width or a margin is brought within Word's limits, and an
  unknown line style refuses the tree (`INVALID_TREE`).
- An odt gives the same: its cells' fills, borders, padding and vertical alignment, the padding of
  the first cell as the table's margins (an odt draws its lines on its cells, so its tables have
  no `borders` of their own), and the borders and background of its paragraph styles. A doc
  gives its cells' fills, and a table that draws borders Word's grid as its `borders`.
- A tree written before 0.12.0, without any of these, reads as it did.

A floating image does cross the JSON: its `anchor` says where it stands and how the text goes
around it, so an editor keeps it floating and a save writes it back where it was:

```json
{ "type": "image", "media": 0, "width": 100, "height": 50, "anchor": {
    "horizontal": { "base": "column", "offsetEmu": 0, "align": "end" },
    "vertical": { "base": "paragraph", "offsetEmu": 12700 },
    "widthEmu": 952500, "heightEmu": 476250,
    "wrap": { "type": "around" },
    "distanceEmu": [0, 0, 114300, 114300] } }
```

`base` is `page`, `margin`, `column`, `paragraph` or `line`; `align`, when given, is `start`,
`center` or `end` and wins over the offset; `wrap` is `around`, `topAndBottom`, `inFront`,
`behind`, or `contour` with its `outline` (sixteen bands from the top, each side in 255ths of the
width); `distanceEmu` is the space kept from the text at the top, bottom, left and right. An image
without `anchor` stands in the line.

Lists are flat: an editor that nests lists builds the nesting from `level`, grouping consecutive
items with the same `listId`. A heading wins over list numbering, a list over a quote style.
A list item's `numbering` is the definition of its level in the file: `format` (the `w:numFmt`,
`decimal`, `lowerLetter`, `bullet`, ...), `text` (the `w:lvlText`, `%2)`, or the bullet glyph),
`start` (the number the item shows, so a list with `w:startOverride` 5 starts at 5) and `font`
(the font of the label, the one a Symbol or Wingdings bullet is drawn in).
Content controls, smart tags, custom XML and the choice of `mc:AlternateContent` are read through;
an empty paragraph holding only a page break is dropped. A page or column break inside the text of
a paragraph splits it: the text after the break is a paragraph of the same look with
`pageBreakBefore`, as Word starts it on a new page.

A paragraph in a style of the document's own (not the default style, a style the tree names or a
heading, quote or code style) gives the bold, italic, underline, font, size and colour of its style
to its runs as marks, under their own formatting, since the editor and the writer know no such
style.

Style names are matched in English, the names Word stores whatever the language of its interface,
and in Italian, the names LibreOffice writes from an Italian interface:

| Role | Name contains |
| --- | --- |
| quote | `quot`, `block text`, `citazione` |
| code | `code`, `preformatted`, `codice`, `preformattato` |
| horizontal rule | `horizontal line`, `linea orizzontale` |

The style chain (`w:basedOn`) is followed for up to 16 steps.

## Inline content

| `type` | Fields |
| --- | --- |
| `text` | `text`, `marks` (left out when empty) |
| `hardBreak` | a line break inside the block (`w:br` without a type, `w:cr`) |
| `image` | `media` (index into `media`), `alt`, `width`, `height` in CSS pixels (each left out when unknown), and `anchor` for a floating image |
| `noteReference` | `note`, the index of the note in `notes`; the number it shows is its position among the notes of its kind |
| `math` | `latex`, `display`: an equation as LaTeX, in the line or, with `display`, on a line of its own |
| `commentAnchor` | `comment`, the index of a comment on a point rather than on text |

Adjacent runs with the same marks are merged. Tabs are `\t` in the text. A page number or a page
count field is text whose look says which (`PAGE`, `NUMPAGES`, `text:page-number`), so a
renderer can draw the page it lands on; in JSON the run carries it as `field`, `page` or `pages`,
and `writeDocx` writes it back as the field.

Marks, in this order: `bold`, `italic`, `underline`, `strike` (single or double), `code` (a
monospace font or a character style named like code or verbatim), `superscript`, `subscript`,
`textStyle` with the `fontFamily`, `fontSize` (`"14pt"`) and `color` (`"#1F3864"`) the run sets
itself (the paragraph's own font is not repeated), `highlight` with its `color`, `link` with
`href`, `comment` with the index of the comment the text is under, and, only when changes are
kept, `insertion` and `deletion` with the `author` and `date` of the change, and `formatChange`
with its `author`, `date` and the marks the run had before it, `previous` (from `w:rPrChange`). A
run's character style applies first and its own properties over it. A link's underline is not repeated as a mark, nor is the underline of a link that was
dropped.

Tracked changes are accepted by default: inserted text is in the tree, deleted text is not.
`read_document_tree_with(bytes, limits, &TreeOptions { tracked_changes: TrackedChanges::Keep })`,
or `readDocumentTree(bytes, limits, { trackedChanges: 'keep' })`, keeps both, each run marked with
its change, from `w:ins` and `w:del`, the tracked-changes regions of an odt and the revision marks
and reviewer table of a doc; `writeDocx` writes them back as `w:ins`, `w:del` and `w:rPrChange`.
Accepted, a formatting change keeps the new formatting.

Equations are read as LaTeX, the language an editor's formula field takes: from the Office Math
of a docx and from the MathML of an odt formula object, read before the picture that stands in for
it. One formula tree sits under the conversions, so a formula read, edited and written back stays
the same; `writeDocx` writes Office Math.

Links come from `w:hyperlink` (an external relationship, with its anchor appended) and from
`HYPERLINK` fields. Only `http:`, `https:` and `mailto:` targets are kept; anything else (internal
bookmarks, `javascript:`, `file:`, a missing relationship) keeps its text, loses the link and is
counted in `unsupportedLinks`.

Fields keep the text they last showed and drop their instructions; an instruction left without a
separator at the end of a paragraph is closed there, so a damaged field cannot swallow the rest of
the document.

## Media

`{ index, contentType, bytes }`, each image once however many times it is referenced. The type is
sniffed from the bytes: PNG, JPEG, GIF, BMP, TIFF, WebP, WMF, EMF, SVG, else
`application/octet-stream`. WMF and EMF are returned as they are: the renderer draws them, and in
Rust `convert_metafile_to_svg` turns one into SVG for a caller that shows it elsewhere. An SVG is
returned as it is and must be sanitized before a browser shows it.

Images come from DrawingML pictures (`a:blip r:embed`) and from VML (`v:imagedata r:id`, sized by
the shape's `width` and `height` in `pt` or `px`). A picture's `picture` keeps how Word draws it:
`crop` from `a:srcRect` (left, top, right, bottom in thousandths of a percent), `rotation` from
`a:xfrm rot` (60,000ths of a degree), `flipHorizontal` and `flipVertical`, and `extentEmu`, the
size in EMU when whole pixels do not say it exactly; the writer writes them back, the editor and the
PDF draw them. A picture inside `w:ins` or `w:del`, read with `trackedChanges: 'keep'`, carries
the `insertion` or `deletion` mark in its `marks`. A chart, a surface chart and the Office 2016
kinds included, becomes an `image/svg+xml` image drawn from the values the chart stores, with its
title as `alt`; written back, it stays a picture. A SmartArt becomes an `image/svg+xml` image of
the drawing Office keeps of it. An OLE object (`w:object`) is the image of its replacement picture,
and its object goes to `objects`. A drawn shape or group with no text box of its own (a docx `wps` shape or `wpg` group, an odt
rectangle, ellipse, line, polygon, path or custom shape, a doc's OfficeArt shape) becomes an
`image/svg+xml` image of its outline, fill, line and text, anchored where the shape floats. An
image is returned only within `maxImageBytes` each, `maxImages` in number and
`maxTotalImageBytes` together.

## Report

Counts of what the tree leaves out or changes:

| Field | Counts |
| --- | --- |
| `truncated` | `true` when `maxTextChars` cut the document; the rest is left out |
| `textBoxes` | DrawingML and VML text boxes; their content follows the paragraph that anchors them, an editor getting it in the flow |
| `footnotes`, `endnotes` | note references; the notes are in `notes` |
| `comments` | comment references; the comments are in `comments` |
| `headersAndFooters` | header and footer parts; their content is in `headersFooters` |
| `fieldsKeptAsText` | fields kept as their result |
| `charts` | charts, drawn as SVG images when their values can be read |
| `smartArt` | SmartArt, drawn as SVG images when Office kept their drawing |
| `equations` | equations, read as `math` inlines |
| `shapes` | shapes and groups that draw nothing (no size, no fill and no line, or a geometry this reader does not know), left out |
| `embeddedObjects` | OLE objects, shown as their picture and kept in `objects` when the object itself is in the file |
| `unsupportedLinks` | links dropped by the target rule |
| `oversizedImages` | images past `maxImageBytes` |
| `imagesOverLimit` | images past `maxImages` or `maxTotalImageBytes` |
| `missingImages` | images whose part is missing or linked from outside the package |
| `trackedInsertions` | tracked insertions and moves in: accepted, their text is in the tree, or kept, marked `insertion` |
| `trackedDeletions` | tracked deletions, moves out and deleted rows: accepted, their text is gone, or kept, marked `deletion` |
| `hiddenRuns` | runs formatted as hidden, left out |
| `fontsLeftOut` | embedded font faces left out: unreadable, not a font, or past the limits |

## Example

```json
{
  "blocks": [
    { "type": "heading", "level": 1, "content": [{ "type": "text", "text": "Contratto di fornitura" }] },
    {
      "type": "paragraph",
      "content": [
        { "type": "text", "text": "Il " },
        { "type": "text", "text": "fornitore", "marks": [{ "type": "bold" }] },
        { "type": "text", "text": " accetta, vedi " },
        { "type": "text", "text": "il sito", "marks": [{ "type": "link", "href": "https://relybytes.com/" }] },
        { "type": "hardBreak" },
        { "type": "image", "media": 0, "alt": "Logo", "width": 100, "height": 50 }
      ]
    },
    { "type": "listItem", "ordered": false, "level": 0, "listId": 1, "content": [{ "type": "text", "text": "Primo punto" }] },
    { "type": "listItem", "ordered": false, "level": 1, "listId": 1, "content": [{ "type": "text", "text": "Sotto punto" }] },
    {
      "type": "table",
      "rows": [
        {
          "header": true,
          "cells": [
            { "colSpan": 1, "rowSpan": 1, "blocks": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Mese" }] }] },
            { "colSpan": 1, "rowSpan": 1, "blocks": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Ricavi" }] }] }
          ]
        }
      ]
    },
    { "type": "blockquote", "blocks": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Una citazione" }] }] },
    { "type": "codeBlock", "text": "let a = 1;\nlet b = 2;" },
    { "type": "horizontalRule" }
  ],
  "media": [{ "index": 0, "contentType": "image/png", "bytes": "<Uint8Array>" }],
  "report": {
    "truncated": false, "textBoxes": 0, "footnotes": 0, "endnotes": 0, "comments": 1,
    "headersAndFooters": 1, "fieldsKeptAsText": 2, "charts": 0, "smartArt": 0, "equations": 0,
    "shapes": 0, "embeddedObjects": 0, "unsupportedLinks": 1, "oversizedImages": 0,
    "imagesOverLimit": 0, "missingImages": 0, "trackedInsertions": 0, "trackedDeletions": 0,
    "hiddenRuns": 0
  }
}
```

## The odt

An odt gives the same tree. Its styles are resolved through their parents to the family's
default style, the automatic styles of `content.xml` applying to the body and those of
`styles.xml` to the headers and footers.

| Block | From |
| --- | --- |
| `heading` | `text:h`, its `text:outline-level` (past 6 becomes 6), labelled by the outline numbering when it numbers |
| `paragraph` | `text:p`, its text collapsed as `OpenDocument` lays it out: a run of spaces is one, `text:s` keeps its count |
| `listItem` | a paragraph of `text:list`, numbered by the list style of the list or of its paragraph's style, each level in its own format; `text:continue-numbering` carries the count on, `text:list-header` has no label |
| `table` | `table:table` with its header rows, spans, column widths, the padding of its first cell as the cell margins, and each cell's fill, borders and vertical alignment; repeated rows and cells are repeated, a run of empty repeated rows is kept once |
| `blockquote`, `codeBlock` | the `Quotations` and `Preformatted Text` styles and their Italian names |

Notes are `text:note`; images `draw:image` in a `draw:frame`; a text box's paragraphs follow the
one that anchors it, and a custom shape whose enhanced geometry names a preset is a text box of
that shape; a chart object (`draw:object`) is drawn as an SVG image from the table it carries, a
formula object is read as its MathML, and a `draw:object-ole` is its picture with the compound
file kept in `objects`; comments are `office:annotation`, their ranges closed by
`office:annotation-end`; sections and indexes are read through. The page, columns, headers and footers come from
the master page of the first paragraph's style, else `Standard`: a header's height and spacing
are added to the top margin, as the page lays it out.

## The doc

A Word 97-2003 file is read from its own structures ([MS-DOC]): the File Information Block, the
piece table that says where each run of characters lies, the formatted disk pages that give each
run and paragraph its modifiers, the style sheet they apply over, the font table, the lists and
their overrides, and the section table. Character properties toggle against their style as Word
toggles them.

| Block | From |
| --- | --- |
| `heading` | a paragraph whose style is the built-in heading 1 to 9, or whose outline level is set |
| `paragraph` | a run of text up to its paragraph mark, with alignment, indents, spacing, line spacing, page breaks, shading and borders; contextual spacing drops the space between paragraphs of one style |
| `listItem` | a paragraph naming a list override, its label counted in the level's number format and template, a start override restarting it |
| `table` | the paragraphs in a table, a cell ending at its cell mark and a row at its row mark, whose cell layout (`sprmTDefTable`) gives the grid, the merges going across and down, the header rows, the cell fills, and whether the table draws borders, which it then carries as Word's grid; a nested table, whose cells end at paragraph marks flagged as inner cell ends, becomes a table in the cell that holds it |

Inline pictures are read from the Data stream (`PICF` and the drawing records that hold their
bytes); floating pictures and text boxes from the drawings the main text anchors, their position
from the shape's own properties over its anchor's. Footnotes, endnotes, headers and footers come
from their stories; fields keep their result, `HYPERLINK` makes a link and `PAGE` and `NUMPAGES`
the page fields. Comments come from their reference and text tables, with their author from the
owners table; an embedding field keeps its picture, and the storage of the object pool its
separator names is kept in `objects` as a compound file of its own. Hidden text, deletions and the
codes of fields are left out and counted. A doc is written as a docx with `writeDocx`, or in one
call with `convertToDocx`.

A Word 6 or Word 95 file (`nFib` below 192) is read into the same tree: its shorter File
Information Block, its 8-bit text, its formatting pages with two-byte page numbers and seven-byte
paragraph entries, its style sheet of 8-bit names and its one-byte property modifiers are each
rewritten as Word 97 stores them, so the same converter builds the tree. Text, styles, headings,
character and paragraph formatting, tables, sections, footnotes and endnotes are read, and the
comments, from their 20-byte references and the 8-bit table of authors. A picture is the `PIC` of
the `WordDocument` stream: a metafile becomes SVG, a bitmap a BMP, a TIFF stays as it is. The
drawing layer comes from the drawing objects (`DO`) the text anchors: lines, rectangles, rounded
rectangles, ellipses, arcs, polylines, groups, text boxes and callouts. An object's shapes become
one `image/svg+xml` picture over their bounding box, anchored where the object stands; each text
box becomes a frame with its text, from the text box story. The pairs of the File Information
Block past the 38th stand after five words Word 97 moved elsewhere.

The faces a doc embeds may be compressed with MicroType Express, the compression of Embedded
OpenType (the W3C member submission of 2008). `decompress_mtx(bytes, maxBytes)`, public in
`rely-office-core`, gives the TrueType font back: ten bytes of header, then three blocks each
uncompressed by `LZCOMP` (LZ77 over three adaptive Huffman trees and 8,192 bytes both sides know,
optionally behind a run-length layer), which hold the font in the Compact Table Format. The first
block is the font with its `glyf` as triplets of coordinate changes, its `loca` left out, its
`cvt ` as deltas and its `hdmx` and `VDMX` as the errors of a prediction; the second the values
each glyph program pushes first, with the hop codes that repeat a value two back; the third the
rest of the programs. The file rebuilt is not byte for byte the one compressed: `loca` is
written again, a glyph program pushes its values with instructions of its own choosing, and the
tables are written sorted with fresh checksums; every outline, metric and instruction is the same.
An `hdmx` or `VDMX` table that cannot be read is left out, a damaged `glyf` or `cvt ` refuses the
font, and every block and the font are capped at `maxBytes`. The decoder is checked against a
writer built from the same submission for the tests, not against a file Word compressed. A Word 6
or 95 file has no table of embedded fonts.

## Trying it

```sh
cargo run -p rely-office-cli -- tree contract.docx
cargo run -p rely-office-cli -- tree verbale.odt
cargo run -p rely-office-cli -- tree relazione.doc
```

prints the blocks, the media list and the report in Rust's debug form.
