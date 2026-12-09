# Editing

rely-office edits in three ways, one per kind of document:

- **Text documents** are edited as a document tree. `read_document_tree` turns a docx, a doc or an
  odt into neutral blocks an editor maps onto its own schema, and `read_document_tree_named` reads
  a Markdown or an HTML file the same way; `write_docx`, `write_odt`, `write_markdown` and
  `write_html` turn the tree back into a file, so a document is saved in the format it came in or
  any other of these. The tree is the contract with the editor; the frontend package has the
  editor built on it.
- **Presentations** are edited as slides. `read_presentation` turns a pptx, an odp or a ppt into
  the slide model, serializable as JSON like the tree; `write_pptx` and `write_odp` write it back.
- **Spreadsheets** are edited through `rely-office-sheet`, a workbook model with formulas that an
  editor drives cell by cell, and that opens xlsx, xls, Excel 2003 XML, ods, csv and tsv and saves
  xlsx, ods and csv.

The old binary formats are converted, not edited in place: a doc becomes a docx or an odt and a
ppt a pptx or an odp through the same structures the new formats are read into, so nothing
downstream knows the old formats and a file saved after an edit is always in a new one.

## Writing a docx

`write_docx(&DocumentTree) -> Vec<u8>` writes every block and mark of the tree
(see [document-tree.md](document-tree.md)) with Word's built-in styles, so Word, LibreOffice and
this crate read the file the same way:

| Tree | docx |
| --- | --- |
| `heading` 1 to 6 | paragraph styles `Heading1` to `Heading6` (`heading 1` ...), with the look of Word's default template |
| `paragraph` with `align` | a paragraph with `w:jc` |
| `listItem` | `List Paragraph` with `w:numPr`; one numbering instance and one abstract definition per `listId`, so no list resets another and items with the same `listId` apart in the text go on counting; each level takes the `numbering` of its first item (its start, `w:numFmt`, `w:lvlText` and bullet font), else bullets and numbers by level (`1.`, `a.`, `i.`) from one |
| `table` | `w:gridSpan` for column spans, `w:vMerge` with continuation cells for row spans, `w:tblHeader` for header rows; a table with no looks in `Table Grid` with equal columns over the text width, one with `columnWidthsTwips`, `borders` or `cellMarginsTwips` with its grid, `w:tblBorders` and `w:tblCellMar` and no grid style |
| a cell's `fill`, `borders` and `verticalAlign` | `w:shd`, `w:tcBorders` and `w:vAlign` in its `w:tcPr` |
| a paragraph's `format.borders` and `format.shading` | `w:pBdr` (`between` as `w:between`) and `w:shd` in its `w:pPr` |
| `blockquote` | its paragraphs in the `Quote` style |
| `codeBlock` | one `Code` paragraph per line |
| `horizontalRule` | an empty paragraph with a bottom border |
| `text` marks | `w:b`, `w:i`, `w:u`, `w:strike`, `w:vertAlign`, the `Code Char` style, `w:rFonts`, `w:sz` and `w:color` for `textStyle`, `w:shd` for `highlight`, and a `w:hyperlink` to an external relationship for `link` |
| page number and page count runs | `fldSimple` with `PAGE` and `NUMPAGES` |
| `hardBreak`, tabs | `w:br`, `w:tab` |
| `image` | an inline drawing of its size, cut to the text width, the image stored once in `word/media/`; a picture with no size takes the image's own size and proportions; `picture` writes its crop (`a:srcRect`), rotation and flips (`a:xfrm`) and its exact `extentEmu` while its pixel size is unchanged; an `insertion` or `deletion` mark wraps it in `w:ins` or `w:del`; EMF and WMF pictures are kept as they are |
| `defaultFont` | the document defaults of `word/styles.xml` (`w:rFonts`, `w:sz`); Calibri 11 when the tree names none |
| the families the text uses, with `fonts` | `word/fontTable.xml` lists each family the body or a run sets, with its alternative name, PANOSE, character set, kind and pitch when the tree knows them and the kind of the common families otherwise; each face the tree embeds is written to `word/fonts/` obfuscated with a key taken from its bytes (so the same file writes the same package), with `w:embedTrueTypeFonts` in the settings, as Word's "Embed fonts in the file" does |
| an `image` an embedded object names | a `w:object` with a VML shape of the picture and an `o:OLEObject` naming the object, stored in `word/embeddings/` as a package (`relationships/package`) or an OLE compound file (`relationships/oleObject`, `.bin`) |
| `math` | Office Math, `m:oMath` in the line or `m:oMathPara` on a line of its own |
| `comment` marks, `commentAnchor` and `comments` | `w:commentRangeStart`, `w:commentRangeEnd` and `w:commentReference`, the comments in `comments.xml` and their replies and done states in `commentsExtended.xml` |
| `insertion` and `deletion` marks | `w:ins` and `w:del` with their author and date, a deleted run as `w:delText` |
| `formatChange` marks | `w:rPrChange` inside the run's `w:rPr`, with its author, date and the `previous` marks as the old `w:rPr` |
| `noteReference` and `notes` | `w:footnoteReference` and `w:endnoteReference`, the notes in `footnotes.xml` and `endnotes.xml` with their separators |
| `headersFooters` | header and footer parts with their own relationships, `w:titlePg` for a first page, `w:evenAndOddHeaders` in `settings.xml` for even pages |
| the looks (Rust) | paragraph tabs, spacing and indents and the fonts the styles give; a numbered heading keeps its label as text (the borders, shading and table looks above cross the JSON as well) |
| the layout's page | `w:sectPr` with the page size, orientation, margins, columns and the default tab stop |
| `sections` | a `w:sectPr` in the paragraph that ends each section, with its own page, headers and footers and `w:type` `continuous` when it goes on on the same page |
| a floating image's `anchor` | a `wp:anchor` with its position, size and wrapping, instead of `wp:inline`; a tight wrap with its outline as `wp:wrapPolygon` |
| a floating text box's `frame` | a `wps:wsp` text box at its anchor, with its fill, outline and the `prstGeom` of its shape, holding its blocks |
| the spacing rule of the layout | `w:doNotUseHTMLParagraphAutoSpacing` in `settings.xml` when the spaces between paragraphs add up |

An image whose bytes are not a type Word shows is left out, its alternative text kept as text.
Text is escaped, and the characters XML 1.0 cannot hold are dropped. Reading the written file
gives back the same blocks, marks, alignment, spans, images and page (tested in
`document/write/tests.rs`); list ids are renumbered, as numbering instances are the file's own.

What an editor changes is all in the tree: the text of a shape is the blocks of its text box, an
equation its LaTeX, a comment its blocks, a tracked change the mark on its run. An embedded object
is not edited, only kept: its picture moves with the text and its bytes are written back as they
were read.

From JavaScript: `writeDocx({ blocks, media, page, notes, headersFooters, sections, comments,
objects })`, where `media` lists the bytes of each image in the order `image.media` indexes them,
`objects` the embedded objects as `readDocumentTree` gave them, and `page` is `{ widthTwips,
heightTwips, marginsTwips }`. `convertToDocx(bytes)` reads a doc, an odt or a docx and writes it
as a docx in one call.

### What a paragraph sets itself

A paragraph, a heading and a list item carry `format`, what they set themselves beside what their
style gives them: one of the named styles of Word (`title`, `subtitle`, `intenseQuote`, `caption`,
`noSpacing`, read from the style's name in English or Italian and written with the style
definition), the space before and after, the line spacing (a multiple, exact or at least), the
indents and a page break before, and the borders and shading it is drawn with. A paragraph that
sets nothing and draws no box has no `format`, so a tree read before stays the same.

A table carries `columnWidthsTwips` when the file gives its grid, its lines as `borders` and the
margins of its cells as `cellMarginsTwips`, and each cell its `fill`, `borders` and
`verticalAlign`, the ones its table style gives it included, so a contract template whose table
has a coloured header row and ruled lines is written back with them: read, edited and saved, the
file Word opens shows the same table ([document-tree.md](document-tree.md#the-looks-of-tables-and-paragraphs)).

The React `DocumentEditor` keeps them: a table node holds `borders` and `cellMarginsTwips`, a cell
`fill`, `borders` and `verticalAlign`, and a paragraph's `format` its borders and shading, each
drawn in the editor (`RelyTableLooks`) and given back by `getTree` and `saveDocx` as they came in.
Editing a cell's text keeps its looks. A table, a row or a column made in the editor has no looks
of its own: a new table is written with Word's grid, and a new row draws the lines of its table
but no fill or edge of a cell. A paragraph made by Enter takes the format of the one it splits,
its borders and shading included, as Word does with direct formatting.

### The Markdown profile

`DocumentEditor` takes `features?: 'full' | 'markdown'` (`DocumentFeatures`), `full` by default.
`markdown` is for a document whose body is Markdown, or a Rely Drive "Documento", which holds the
same: the editor offers paragraphs, headings 1 to 6, bold, italic, underline, strike, inline
code, links, bulleted, numbered and task lists, quotes, code blocks, horizontal rules, tables,
images in the line and line breaks, and nothing else.

The restriction is the schema's: `createRelyDocumentExtensions({ features: 'markdown' })`
registers StarterKit, the list identity and checklists, an image without the floating `anchor`
and the `picture` look (`RelyMarkdownImage`), the pasted image and Word list handling, tables
without resizable columns nor the table looks, find and replace and the Ctrl history keys, and the
host's extensions. Fonts, sizes, colours, highlight, alignment, paragraph formats and named
styles, page breaks, superscript and subscript, equations, comments, notes, tracked changes,
section breaks, the pagination of the page view and the format painter have no node, mark,
attribute or command, so neither the keyboard nor a paste can bring them in: pasted HTML loses
them while parsing and keeps its text.

On top of the schema, `DocumentEditor` with `features="markdown"`:

- shows a toolbar of undo and redo, the Text style select with Paragraph and Heading 1 to 6 only,
  bold, italic, underline, strike, code, the lists (Checklist included) and their indent, quote,
  code block, rule, link, image, table (rows and columns, no merging or splitting of cells),
  Clear formatting and Find;
- leaves out of the context menu the format painter, Add comment and Merge or Split cells;
- has no side panel, page view or track changes, whatever `sidePanel`, `pageView` and
  `trackChanges` say;
- loads content made for the full editor (a docx opened with `openDocument`, a host's stored
  JSON) through `fitContentToSchema(content, schema)`: a mark the schema lacks is dropped, an
  equation becomes its LaTeX, a note reference, a comment anchor and a section break are dropped,
  and the text stays. Without it TipTap would replace content it cannot read with an empty
  document. A shared document's seed goes through it too. The clients of one shared document
  use the same profile: the Yjs content of a full editor can hold what a Markdown one has no
  type for.

The comments, notes, headers and page of a document opened in the Markdown profile still ride in
`aside`, but nothing in the text refers to them any more, so `editorToDocumentTree` leaves out the
comments and notes. `features` is read when the editor is made: key the component to change it.

Tested in `src/document/markdown-profile.test.tsx`.

### Images the host keeps

By default an image of the editor names an item of `document.media` (`media`), whose bytes the
document carries. A host that stores images itself (an upload service, Drive files) passes
`externalImages` to `DocumentEditor` (or to `createRelyDocumentExtensions`):

```ts
interface ExternalImages {
  resolve(ref: string, options: { refresh: boolean }): Promise<string | null>;
  upload?(file: File): Promise<string | null>;
  labels?: { loading?: string; unavailable?: string };
}
```

- **The node.** The image node has an attribute `ref` (a string of at most 2048 characters,
  `MAX_IMAGE_REF_LENGTH`, or null), written to HTML as `data-ref` and read back from it; an
  `<img data-ref>` without a `src` is parsed too. Hosts that store the editor's JSON keep it.
- **Drawing.** An image with a `ref` and no `media` is drawn by the image node view: it shows a
  placeholder with `labels.loading` ("Loading image") while `resolve(ref, { refresh: false })`
  runs, then the address it gives. When that address fails to load (an expired signed URL) it
  asks once more with `refresh: true`; after a second failure, a null answer, a rejected promise,
  or with no `externalImages` at all, it shows `labels.unavailable` ("Image unavailable"), with
  the alternative text in its accessible name. An answer that comes after the image changed or
  left the document is ignored.
- **Inserting.** With `upload`, an image file chosen from the toolbar, pasted or dropped is
  handed to `upload(file)` and inserted as `{ ref }`, with no bytes in `document.media`; when it
  gives null nothing is inserted. An image pasted as HTML is fetched as below (`fetchPastedImage`)
  and its bytes, as a `File` named after its alternative text, go through `upload` the same way
  (`AdoptedImage.ref`). Without `upload` both go through `onImageFile` into `document.media`.
- **Pasting a ref.** With `externalImages`, a pasted image that names a `ref` and no media item
  is kept by its `ref` (`pastedImages.keepRefs`, set by `createRelyDocumentExtensions`), so a copy
  inside the document keeps its image. Its `src` is dropped, even when the HTML carries one, so
  no address from outside the document reaches the stored JSON or HTML. A `ref` can thus come from any HTML: `resolve` checks it
  is one of the host's own and that the viewer may see it. Without `externalImages` such an image
  is treated as any pasted image (fetched by its source, or left as its alternative text).
- **The tree.** The document tree has no reference images: `editorToDocumentTree` (and so
  `getTree`, `saveDocx` and `saveDocumentAs`) writes an image with a `ref` and no `media` as its
  alternative text, or as nothing when it has none, instead of dropping it silently. A host that
  needs the picture in a saved file puts its bytes into `media` first, or keeps the editor's JSON.

Tested in `src/document/external-images.test.tsx`.

### Pasted images and styles

An image pasted, dropped or inserted from HTML into the React `DocumentEditor` may point
anywhere, and may carry a `data-media` attribute naming a media item of the document it came
from. The `RelyPastedImages` extension keeps an image as it is only when it is this document's
own: `isKnownMedia(index, src)`, which `DocumentEditor` and the header, footer and note editor
(`BlocksEditor`) answer true when the item exists and `imageSource` shows it with that very
source (a copy inside the document, an undo). Every other
image is taken out of the text in the same transaction, with a placeholder where it was, and its
index is never trusted. Its bytes are then read (`fetchPastedImage`): a base64 `data:` URL is
decoded in place, and `https:` and `blob:` sources, and `http:` ones of the page's own origin, are
fetched through CORS with no credentials and no referrer, within 15 seconds. They are kept only
when they fit in `MAX_PASTED_IMAGE_BYTES` (10 MB) and their first bytes prove PNG, JPEG, GIF or
WebP (`PASTED_IMAGE_TYPES`), whatever type the source declared. One paste fetches at most
`MAX_PASTED_IMAGES` (50) images, `PASTED_IMAGE_CONCURRENCY` (4) at a time, and
`MAX_PASTED_TOTAL_BYTES` (40 MB) in all. The bytes are passed to the host's `onImageFile` as a
`File` named after the alternative text, stored as a new media item and inserted where the
placeholder is, shown by `imageSource` (a `data:` URL by default); the images of one paste are put
back in their order. When any step fails, or the paste is past its limits, the alternative text
is left there instead, or nothing. An external source is never kept in the document, so neither a
saved file nor a shared room ever holds one. The image put back joins the paste's undo step (the
history's last step, or the Yjs undo manager's while it is capturing), so one Ctrl+Z takes the
whole paste away however long the fetch took, and track changes still records it.

An image file pasted or dropped with no HTML around it (a screenshot, a file copied in the system's
file manager) of one of `PASTED_IMAGE_TYPES` is read by `onImageFile` and inserted as a new media
item at the caret, or at the drop point, as one undo step. An
image that comes with HTML (copied from a page or an office application) goes through the HTML
paste above.

`imageSource` must give the same string for the same item every time (an object URL cached per
item, not a new one per call), since that comparison is what tells the document's own images.

`createRelyDocumentExtensions({ pastedImages: { adopt, isKnownMedia, maxBytes, maxTotalBytes,
maxImages, fetch } })` sets the same for a host's own editor. Without `isKnownMedia` no media
index is trusted: every image that names one is adopted again, as a new image, or leaves its
alternative text, so a host whose content names media items passes `isKnownMedia`. An image that
names none is kept only when its source is a base64 `data:` URL of an allowed type within
`maxBytes` whose bytes prove that type; without `adopt` a fetched image is inserted as a `data:`
URL that names no media item.

A pasted `data-anchor` is kept only as the docx and odt writers accept it: whole EMU within 224
inches (204,825,600) and a tight wrap's outline of exactly 16 bands a side; anything else would
make the document fail to save, for every client of a shared one.

Lists Word puts on the clipboard (paragraphs styled `mso-list`, their bullet or number written in
a `<![if !supportLists]>` conditional) come in as nested lists without the label
(`transformWordLists` in `word-paste.ts`). A span with a background colour or Word's
`mso-highlight`, as Word and Google Docs paste highlighted text, is a highlight; a white or
transparent one is none. Any colour the editor holds, `rgb()`, `hsl()` and names included, is
written to the docx as hex.

The colour, font size, font family and highlight of pasted HTML keep only plain values
(`safeCssColor`, `safeCssFontSize`, `safeCssFontFamily`): hex colours of 3, 4, 6 or 8 digits,
`rgb()`/`hsl()` of numbers, colour names, sizes with a unit or a size keyword, family names of
letters of any script, digits, spaces and `- _ . ,`, up to 64 characters. A `var()`, `calc()`,
`url()`, `;` or any other function is dropped with the attribute. The `data-anchor` of an image is
rebuilt by `cleanAnchor` from the fields an `ImageAnchor` has, each checked for its type and
bounds, or dropped.

Tested in `src/document/pasted-images.test.tsx`.

### The format painter

The React `DocumentEditor` has Word's format painter (`RelyFormatPainter`, one of
`createRelyDocumentExtensions`, so a host's own editor has it too). Its toolbar button (a brush,
`labels.formatPainter`, "Paint format" and "Copia formato") copies the formatting of the selection
or the caret; a click paints it on the next selection, made with the mouse (when the button is let
go) or with Shift and the arrows (when Shift is let go), and turns off; a double click keeps it on
until Escape or another click on the button. While it is armed the button is pressed and the
editable element has the class `rely-format-painting`, which draws a brush cursor from
`--rely-format-painter-cursor` (the copy cursor where a browser draws no SVG cursor).
Ctrl+Shift+C copies the formatting without arming the painter and Ctrl+Shift+V puts it on the
selection, as in Word; with nothing copied Ctrl+Shift+V is left to the browser, which pastes as
plain text. The brush forgets what it copied once it is done (a single paint, Escape or a click
that turns it off), so after using it Ctrl+Shift+V is again the paste as plain text the context
menu offers; only Ctrl+Shift+C keeps a formatting for Ctrl+Shift+V. No other binding of the
editor uses them, but a browser may keep Ctrl+Shift+C for its developer tools.

What is copied:

- **the text marks** of the first text of the selection, or the ones at the caret:
  `FORMATTING_MARKS` (bold, italic, underline, strike, code, superscript, subscript, `textStyle`
  with the font, size and colour, and `highlight`). Links, comments and tracked changes are not
  formatting and are neither copied nor touched.
- **the paragraph formatting** of the paragraph or heading the selection starts in: its type (a
  heading and its level, or a paragraph), its `align` and its `format` (named style, spacing,
  line spacing, indents, borders, shading) without its page break before, which belongs to where
  the paragraph is. A list item keeps being one: the paragraph inside it takes the alignment and
  the format, never the type of a heading, and lists are never made or undone.

What is painted: the formatting marks of the target selection are cleared and the copied ones set
on it. The paragraph formatting goes on every paragraph the target touches only when, as Word's
paragraph mark decides, the source held a whole paragraph (from its start to its end, or across
into another one), or the target does; otherwise a word painted onto a word changes no paragraph.
Each painted paragraph keeps its own page break. Ctrl+Shift+V at the caret sets the marks typed
next, and the paragraph formatting of a whole copied paragraph.

The copy and the arming are kept in the plugin's state (`formatPainterKey`, read with
`formatPainterState`) by transactions that are not undone and change nothing; painting is one
ordinary transaction, so it is undone in one step, recorded as a formatting change while changes
are tracked, and carried to the others of a shared document by the Yjs binding, whose undo takes
it back in one step too. `readFormat(state)` and `applyFormat(tr, format)` are exported for a
host's own commands.

Tested in `src/document/format-painter.test.tsx` and, shared, in `test/collab-editors.test.tsx`.

### Tracked changes, find and Clear formatting

- **Accepting a deletion** (or rejecting an insertion), one change or all of them, deletes the
  text and then the blocks that deleting it left empty (`deleteTrackedRanges` in
  `track-changes.ts`): a table whose cells are all empty (a table deleted while changes were
  tracked; a document left with nothing holds an empty paragraph), a row whose cells are all empty
  (a deleted row), and a paragraph that held only deleted text. A block that was empty before is
  kept, and a cell or a list item keeps one paragraph.
- **Find and replace** (`findMatches` in `search.ts`) reads the text as it will be: text with the
  `deletion` mark is skipped, so a match replaced with track changes on is no match any more and
  Replace all can be run again safely. A search without case folds one character at a time, so a
  letter whose lower case is longer (`İ`) does not shift the matches after it.
- **Clear formatting**, in the context menu and the toolbar, removes `FORMATTING_MARKS` only
  (`removeFormattingMarks`) and turns the blocks into paragraphs: tracked changes, comment ranges
  and links stay.
- **A picture deleted or inserted while changes are tracked** is marked as text is
  (`markDeleted` in `track-changes.ts`): it stays marked deleted until the change is accepted or
  rejected, and it is saved inside `w:del` or `w:ins`. An equation, a note reference or a comment
  anchor still goes at once: the tree records a tracked deletion of text and pictures only.

Tested in `src/document/editor-fixes.test.tsx` and `test/document-editor-regressions.test.tsx`.

### Lists, the style select and the line after the last block

- **Lists keep their `listId`** from the editor back to the tree (`editorToDocumentTree`): two
  lists apart in the text with the same id, as Word writes a numbered list that a paragraph or
  another list interrupts, stay one numbering instance, so a list that counted `1. 2.` before a
  paragraph goes on with `3.` after it, as in the file that was opened. A list made in the editor
  has no id and gets a new one, so it counts from one.
- **Checklists**: the editor has task lists (`taskList` of `taskItem`, TipTap's `TaskList` and
  `TaskItem` from `@tiptap/extension-list`, nested allowed), whose items carry a boolean
  `checked`; hosts that store the editor's JSON keep these names. A host that already passes its
  own `TaskList` or `TaskItem` in `extensions` keeps its own: `createRelyDocumentExtensions` then
  leaves out the built-in one of that name. The toolbar's Checklist button
  toggles one, "[ ] " or "[x] " typed at the start of a paragraph makes one (Ctrl+Shift+9 too),
  Increase and Decrease indent nest a task as they nest a list item, and the context menu ticks
  and unticks the task at the caret (Mark as done, Mark as not done). The tree has no task item:
  a task is a bulleted `listItem` whose text starts with "☐ " (open) or "☑ " (done), what the
  Markdown reader gives for `- [ ]` and `- [x]`. `documentTreeToEditor` opens such an item as a
  task item, the glyph taken off its text; where tasks and other items of one level meet, the
  level goes on in a list of the other kind, the top one with the same `listId`, so
  `editorToDocumentTree` gives the tree one list back, the glyph in front of each task's text. A
  numbered item, or a glyph that is not followed by a space at the start, stays text.
  `write_markdown` writes an item whose text starts with "☐ " or "☑ " as `- [ ]` or `- [x]`, so a
  Markdown file round trips; a docx and an odt keep the glyph as the item's first character.
- **The Text style select** names the named style before the heading level: Word's Title, which
  the reader keeps as a top heading with the `title` style, reads Title, not Heading 1.
- **The line after the last block**: the editor keeps an empty paragraph after a last list, table
  or heading (`RelyTrailingParagraph`, in place of StarterKit's `TrailingNode`), so there is a line
  to type on below it. That paragraph is the editor's: `editorToDocumentTree` leaves it out while
  it stays empty, and adding it is not reported to `onChange`, so opening a file and saving it adds
  nothing. A remote change of a shared document never adds it; the client that made the last
  block does.

Tested in `test/document-editor-regressions.test.tsx` and `test/document-roundtrip.test.ts` (with
a docx made by python-docx when python-docx is installed).

## Writing an odt

`write_odt(&DocumentTree) -> Vec<u8>` writes the same tree as an OpenDocument text LibreOffice and
Word open, its looks in automatic styles and its structure in LibreOffice's own named styles:

| Tree | odt |
| --- | --- |
| `heading` 1 to 6, `blockquote`, `codeBlock`, `horizontalRule` | `text:h` in `Heading_20_1` to `_6`, paragraphs in `Quotations`, `Preformatted_20_Text` and `Horizontal_20_Line` |
| `paragraph` with `align` and `format` | a paragraph style with its alignment, spacing, indents, line spacing and page break, kept once per look |
| `listItem` | `text:list` nested by level, one list style per kind of list, bullets and numbers by level |
| `table` | `table:table` with its column widths, header rows, cells spanned and the cells they cover, each paragraph of a cell in `Table_20_Contents` |
| `text` marks | bold, italic, underline, strike, super- and subscript, font, size and colour, highlight, code as `Source_20_Text`, links as `text:a` in `Internet_20_link` |
| `image` | a `draw:frame` in the line, the image stored once in `Pictures/`; a floating image's `anchor` as a frame anchored to its paragraph, with a graphic style for its wrapping (parallel, none, run-through in front or behind), position and margins |
| `math` | the LaTeX as text, since no formula object is written |
| `noteReference` and `notes` | `text:note` with its citation and body, in place |
| `comment` marks, `commentAnchor` and `comments` | `office:annotation` and `office:annotation-end` around the text, replies after their parent with `loext:parent-name`, a comment on no text at its point |
| `insertion` and `deletion` marks | `text:tracked-changes` with each change's author and date, `text:change-start` and `text:change-end` in the text, deleted text inside the change |
| page number and page count runs | `text:page-number` and `text:page-count` |
| the families the text uses, with `fonts` | `office:font-face-decls` in `styles.xml` with each family's kind and pitch; a face the tree embeds as a `svg:font-face-uri` to its file under `Fonts/` (`application/x-font-ttf` in the manifest), and `EmbedFonts` in the settings so LibreOffice keeps them on its next save |
| `headersFooters`, `sections` | a master page per section with its page layout, headers and footers in `styles.xml`, each section starting on its master page |

The `mimetype` member comes first and uncompressed, as OpenDocument asks. Reading the written file
gives back the same blocks, marks, lists, tables, notes, comments and changes (tested in
`opendocument/text_write/tests.rs`), and LibreOffice draws it as the tree says (checked by hand).

## Markdown and HTML

`read_document_tree_named(bytes, file_name, limits, options)` reads a Markdown file (`.md`, by its
name) with CommonMark and its common extensions, and an HTML page (by its name or a doctype or
`<html>` at its start):

- **Markdown** (through `pulldown-cmark`): headings, paragraphs, emphasis, strong, strike,
  inline code and code blocks, block quotes, nested lists and task lists (an item's text starting
  with `☐ ` or `☑ `, which `write_markdown` writes back as `[ ]` and `[x]`), tables,
  links, footnotes, inline and display math (`$…$`, `$$…$$`), and the inline HTML
  a Markdown file uses for what it has no syntax for (`<u>`, `<sup>`, `<sub>`, `<mark>`, `<br>`).
  An image written as a `data:` URL is kept as an image; one on the web stays a link, since
  nothing is fetched.
- **HTML** (through `html5gum`, which tokenizes and never runs anything): headings, paragraphs,
  the inline formatting tags, lists, tables with their header cells and spans,
  block quotes, `pre`, `hr`, links and `data:` images. Scripts, styles, frames, forms and the head
  are left out, and only links to the web and to mail are kept.

`write_markdown(&tree)` writes CommonMark with the same extensions, keeping in inline HTML what
Markdown cannot say, and the images as `data:` URLs; `write_html(&tree, title)` writes a page of
its own with the images inside, the notes at its end, a floating image floated to its side and
math as LaTeX in a `span` a math renderer can typeset. Every font it names is a stack ending
with the bundled family of the same metrics and the generic family (`'Calibri', 'Carlito',
sans-serif`, `css_font_stack`), the body in the document's own font and size, and the faces the
tree embeds come inline as `@font-face` rules while they are small: 512 KB a face and 2 MB
together (`MAX_HTML_FONT_FACE_BYTES`, `MAX_HTML_FONT_BYTES`); past them a family falls back to
its stack. Text is escaped in both, and a link that is
not to the web or to mail is written as text.

### The language of a code block

A `codeBlock` keeps the language its code is written in, `language` in the tree (`Option<String>`
in Rust, `language?: string` in TypeScript, left out of the JSON when there is none):

| Source | Read from | Written as |
| --- | --- | --- |
| Markdown | the info string of a fenced block, ` ```rust ` or `~~~rust`; an indented block has none | the fence followed by the language, ` ```rust ` |
| HTML | `class="language-rust"` or `class="lang-rust"` on the `code` inside a `pre`, else on the `pre` | `<pre><code class="language-rust">`, the class escaped |
| document editor | the `language` attribute of TipTap's `codeBlock` node | the same attribute |
| docx, doc, odt | nothing: the formats have no place for it | nothing: a code block is its `Code` or `Preformatted Text` paragraphs |
| PDF and PNG | | Typst's `raw` with `lang`, which colours a language it knows |

One function, `code_language` in `rely-office-core`, cleans every language read and every
language written: it keeps the first word of the info string or class and only when it is 1 to 32
characters, each a letter, a digit or one of `_ + # . -` (`rust`, `c++`, `c#`, `objective-c`).
Anything else (`{.python}`, a quote, a backtick, an angle bracket, a longer word) is no language,
so a language can never close a fence or leave an attribute. Two code paragraphs in a row join
into one block only when their languages are the same, or both absent. Tested in
`document/markdown/tests.rs`, `document/html/tests.rs`, `document/convert.rs` and the editor's
`mapping.test.ts`.

## Writing a pptx

`write_pptx(&Presentation) -> Vec<u8>` writes the slide model `read_presentation` gives, from a
pptx, an odp or a ppt, as a pptx PowerPoint and LibreOffice open. What the source drew from its
masters and layouts is already resolved into each slide's shapes, so the file has one blank master
and layout and every shape on the slide itself:

| Slide model | pptx |
| --- | --- |
| the page size | `p:sldSz`, clamped to the 1 to 56 inch PowerPoint accepts |
| `background` | a `p:bg` with its solid, gradient or picture fill |
| a rectangle, rounded rectangle, ellipse or line | `p:sp` with its `prstGeom`, a line flipped when it runs the other way |
| a `Path` geometry | `a:custGeom` in the shape's own size, each path with its fill and stroke switches |
| fill, line, rotation | `a:solidFill`, `a:gradFill` with its stops and its angle or centre, `a:blipFill` stretched or tiled with the image stored once; `a:ln` with its width, `rot` on `a:xfrm` |
| `Text` | a `p:txBody` with its insets, anchor and wrapping; each paragraph's level, alignment, indents, line spacing, spacing and bullet or numbering; runs with size, bold, italic, underline, strike, colour and font, line breaks as `a:br` |
| `Picture` | `p:pic` with the image stored once in `ppt/media/`, EMF and WMF included; its `crop` as `a:srcRect`, its mirroring as `flipH` and `flipV` and its `alt` as the `descr` of `p:cNvPr`, read back the same; an odp keeps the crop as `fo:clip`, the mirroring as `style:mirror` and the description as `svg:desc`; an image PowerPoint does not show (unknown bytes) is left out |
| `Table` | a `graphicFrame` holding an `a:tbl` with column widths, row heights, cell text and fills, `gridSpan`, `rowSpan`, and `hMerge` on a covered cell; an odp writes a covered cell with its style, so its fill is back when the merge is undone |
| `notes` | a notes slide over a notes master, the text in its body placeholder |
| `hidden` | `show="0"` on the slide |
| `transition` | `p:transition` with its effect, direction, speed, `advClick` and `advTm` |
| `animations` | `p:timing` with one effect per shape in order, its class, preset, subtype, trigger, delay, duration and motion path |
| a shape's `id` | its `p:cNvPr` id, which the animations name |

A shape with neither fill, line nor content draws nothing and is left out; a presentation with no
slides gets one blank slide. A colour that is not six hex digits is written as black, since the
JSON can come from outside the library. Reading the written file gives back the same slides
(tested in `slides/write/tests.rs`).

The slides are read with their show: the speaker notes, whether the slide is hidden, its
transition and the effects of its shapes come from the pptx timing tree and notes slides, from
the odp animation tree, drawing-page style and notes page, and from the ppt slide show atom,
notes pages, PowerPoint 2002 timeline and PowerPoint 97 builds. Each shape keeps its id; one drawn
from the layout or the master is marked `inherited`, so an editor can show it locked.

From JavaScript: `readPresentation(bytes, limits?)` returns `{ widthEmu, heightEmu, slides, media,
truncated }`, the slides tagged by `type` like the tree's blocks, and `writePptx({ widthEmu,
heightEmu, slides, media })` and `writeOdp(...)` write them; `convertToPptx(bytes)` reads a ppt, an
odp or a pptx and writes it as a pptx in one call. A picture, a picture fill or a background names
its image by `MediaItem.index`, which need not be the item's place in `media` (shared slides leave
gaps); bare bytes in `media` are named by their place.

A `roundRect` with the default corners reads as a rounded rectangle, which is written back as the
same preset; one with other corners reads as its path. An odp's `draw:transform` angle is written
in full and read to the micro degree, so whole-degree rotations read back whole.

## Writing an odp

`write_odp(&Presentation) -> Vec<u8>` writes the same slides as an OpenDocument presentation, every
page on one empty master: a text shape as a `draw:frame` with its text box, any other geometry as a
`draw:custom-shape` (rectangles, rounded rectangles and ellipses by type, a path by its enhanced
path), lines, pictures and tables; rotation in `draw:transform`; fills (solid, gradient, picture),
outlines, text anchors, insets and wrapping in graphic styles; paragraphs with their bullets and
numbers in list styles. The speaker notes, hidden slides, transitions (type, direction, speed and
how they advance) and animations (an `anim:par` tree with LibreOffice's presets, triggers and
delays) are written too, and read back to the same slides.

## Macros

A docm, an xlsm and a pptm are read like a docx, an xlsx and a pptx, and their macros are kept
as they are and never run: `read_macro_project` takes the VBA project, `vbaProject.bin`, with every
part it relates to (the data Word keeps beside it, a signature) into a `MacroProject`, which the
document tree (`DocumentTree::macro_project`), the slides (`Presentation::macro_project`) and the
workbook (`Workbook::macro_project`) carry. `write_docx`, `write_pptx` and `write_xlsx` put it back
with `insert_macro_project`: the main part relates to it again and takes the macro-enabled content
type, so the file saved is a docm, a pptm or an xlsm again. An xlsm also keeps the `codeName` of
the workbook and of each sheet, which its macros name them by.

`holds_macros` tells whether a file holds macros in any format: the VBA project of an OOXML
package, the `Macros` storage of a doc, `_VBA_PROJECT_CUR` of an xls, the VBA record of a ppt's
document. Nothing writes the binary formats, so their macros are left out of what they are
converted to; the import report says so (`ImportReport::macros`, `Presentation::holds_macros`,
`Workbook::holds_macros`) for a host to tell the user. The OpenDocument writers leave macros out:
ODF has its own Basic, not VBA.

From JavaScript the project is an opaque `Uint8Array`: `readDocumentTree` and `readPresentation`
give it as `macroProject`, which `writeDocx` and `writePptx` write back, `report.macros` and
`holdsMacros` say the file held macros, and a sheet's `macros()` answers `kept`, `dropped` or
`none`.

## The spreadsheet model

`rely-office-sheet` holds a `Workbook` of up to 256 sheets and 2,000,000 cells with content, on
Excel's grid of 1,048,576 rows by 16,384 columns. A cell keeps what was typed (`Input`: a number, a
text, a boolean or a parsed formula) and how its number is shown (`NumberFormat`: general, date,
date and time, percent, a fixed number of decimals, or a format code of the file such as
`#,##0.00 "€"`). Every edit recalculates, so `value` and `display` always answer with current
results.

### The editable limit

`MAX_CELLS`, 2,000,000 cells with content over all the sheets, is the engine's hard cap: a file
past it is not read, and no edit grows a workbook past it. Below it an editor sets a lower limit
of its own, `Workbook::set_editable_cells(Some(limit))` (`setEditableCellLimit(limit)` from
JavaScript, `cellCount()` and `editableCellLimit()` to read them): an edit that would grow the
workbook past it is refused with `EditError::TooLargeToEdit { cells, limit }`, code
`WORKBOOK_TOO_LARGE_TO_EDIT`, and changes nothing. It is counted on what each edit adds once the
cells it overwrites or clears are taken away (typing into an empty cell, a paste, a fill, a copy, a
region or a sheet put back, a pivot table written), so an edit that adds no cells passes even
above the limit. Reading, rendering, extracting text and saving never look at it, and the backend
package sets none: the server still previews and indexes a workbook the editor would not open.

The browser runtime of `@relybytes/rely-office-react` opens for editing: its `openSheet` counts
the cells with content of the workbook it read and, past `maxEditableCells` (1,000,000 by
default, `DEFAULT_MAX_EDITABLE_CELLS`, as Google Sheets keeps its own limit), frees it and throws
a `WorkbookTooLargeToEditError` (`code`, `cellCount`, `limit`); otherwise it sets the limit on the
workbook it returns, as `createSheet` does. `maxEditableCells: null` leaves only `MAX_CELLS`. In a
shared workbook (`SheetCollaboration`) the limit refuses this client's own edits only: an
operation the room already ordered is applied past it, so every client keeps the same workbook.

Tested in `crates/rely-office-sheet/src/model/tests.rs`, `packages/rely-office-react/test/runtime.test.ts`
(a workbook at 1,000,000 cells opens, one at 1,000,001 does not and still reads),
`test/collab.test.ts` and the backend smoke test (render, text and opening of a workbook past the
limit).

### Styles, merges and sizes

A cell can carry a `CellStyle`: font (family, size, bold, italic, underline, strike, colour),
fill, borders per side, horizontal and vertical alignment, wrapping, an indent (0 to 250 steps,
`indent` in xlsx, `fo:margin-left` in ods at 7.5 points a step as LibreOffice converts Excel's)
and a number format code. An ods writes Excel's hair, thin, medium and thick lines as 0.25, 0.74,
1.75 and 2.5 points, a thin dashed line as `fine-dashed` and a double line with its
`style:border-line-width`, as LibreOffice writes them, so LibreOffice keeps them; reading one, a
width becomes the nearest of Excel's four. Styles are kept once in the workbook and cells point at them.

- `set_style(sheet, range, patch)` merges a `StylePatch` into every cell of a range: only the
  fields the patch names change, so making a range bold keeps its fill.
- `set_borders(sheet, range, placement, border)` draws or clears borders as a toolbar does:
  `all`, `outline`, `inside`, `top`, `bottom`, `left`, `right`.
- `clear_styles(sheet, range)` returns a range to the default look.
- `merge_cells` merges a range, clearing the content of every cell but the first, as Excel asks;
  `unmerge_cells` splits it again. `set_row_height` sets a row's height, 0 hiding it;
  `set_row_heights` and `set_column_widths` size a band of rows or columns in one edit.
- `set_rows_hidden` and `set_columns_hidden` hide a band (size 0, which an xlsx writes as
  `hidden="1"` and an ods as `table:visibility="collapse"`, both read back hidden) or show the
  hidden ones among it again. The model remembers the size a hidden row or column had, moves it
  with inserted and deleted rows and columns, and gives it back when the band is shown, as Excel
  does; an xlsx keeps it as the `width` of a hidden `col` and the `ht` of a hidden `row`, and reads
  it back. Setting a size forgets the remembered one. An ods does not keep it. The rows a filter
  hides are the filter's, and come back with it.
- `copy_styles(sheet, source, target_sheet, target)` is the format painter: each target cell
  takes the style and the number format of a source cell, never its content. A target larger than
  the source repeats it in both directions, as Google Sheets tiles a pasted format; a smaller one
  takes the part that fits. Merges are not copied.

Row and column edits move styles, merges, row heights and column widths with the cells. A range
can style at most 1,000,000 cells at once and a sheet hold 2,000,000 styled cells.

### Conditional formats and validation

Each sheet holds its conditional formats and data validations (`sheet_rules` in
`rely-office-core`, the model the renderer shares):

- `set_conditional_formats(sheet, formats)` replaces the formats of a sheet, each a list of ranges
  and rules: a cell value against one or two values, a formula, a colour scale of two or three
  points, a data bar, an icon set, the top or bottom ranks, above or below the average, text that
  contains, starts or ends with, duplicates and unique values, blanks, errors and date periods,
  each with its differential look (font, fill, borders, number format) and its stop flag.
- `conditional_looks(sheet)` computes the look each cell takes from the current values, rules in
  priority order, so an editor draws what Excel draws. Most rules are checked inside the sheet's
  used area only; a blanks rule and a formula rule, which can hold on an empty cell, cover their
  whole range, except along a whole row or column, where they stop with the used area.
- `set_validations(sheet, validations)` replaces the validations: whole and decimal numbers, a
  list (inline or from a range), dates, times, text length or a formula, with the input and error
  messages and their style. `validation_at`, `is_valid`, `invalid_cells` and `validation_items`
  (the items a list offers) answer an editor checking a cell.

Ranges move with inserted and deleted rows and columns, and the formulas of rules follow the cells
they read, sheets renamed and removed included. A rule's relative references count from the first
cell of its ranges, as Excel keeps them, so when that cell's row or column is deleted the formula
is written again for the cell that becomes the first: `A1>5` on `A1:A3` stays `A1>5` on `A1:A2`
after row 1 goes, still reading "this cell". A rule's formula must parse; a sheet holds at most
10,000 formats and 10,000 validations (`MAX_RULES`).

### Typing

`set_input(sheet, cell, text, locale)` reads text as a person types it:

- `=` starts a formula; a leading `'` keeps the rest as text;
- a number in the locale's notation is a number: `1.234,5` in Italian, `1,234.5` in English, with
  an optional sign or parentheses (`(5)` is -5), `%`, `€` or `$`, and an exponent that may carry a
  sign (`1,5E-12`). A group separator counts only before groups of three digits, so in Italian
  `1.5`, `12.34` and `1.2.3` stay text instead of becoming 15, 1234 and 123;
- a date in the locale's order (`27/10/2026` in Italian, `10/27/2026` in English, `-` works as
  well as `/`), an ISO date (`2026-10-27`), either with a time after it, or a time alone (`14:30`,
  `14:30:15`) is its serial number; a two-digit year is 2000 to 2029 for `00` to `29` and 1930 to
  1999 otherwise, as Excel reads it, and an impossible date (`31/02/2026`) stays text; a day and
  a month without the year (`27/10`, `1-2` in Italian, `10/27` in English) is a date of the year
  of `set_today`, shown `dd-mmm` as Excel shows it, and stays text while no day is set;
- `TRUE` and `FALSE`, or `VERO` and `FALSO`, are booleans;
- an empty text clears the cell, keeping its format.

A cell with no format of its own takes the one the typing asks for, as Excel does: `12%` the
percent format, `€ 10` or `10 €` a currency code (`"€ "#,##0`, with `.00` when decimals were
typed), a date the date format, a date and time the date and time format, a time `hh:mm` or
`hh:mm:ss`. A cell that has a format keeps it. A format set on an empty cell, or left on a cell
whose content is cleared (`set_input` with an empty text or `clear_range`), is kept in the cell's
style as the code that means it and given back to the cell when something is typed there.

A code set through `set_style` (the editor's number-format menu) replaces the model's format of
the cells it covers, a date or a `0.00` read from a file among them; `set_format` in turn drops
the code. The General format shows very large and very small numbers as Excel does, `1E+20` and
`1,5E-12`; the date and time format carries the day when the time rounds up to midnight; an empty
section of a code hides the values it is for (`;;;` hides them all). A formula that gives an empty
cell (`=B1`, `=IFERROR(B1;1)`, `=INDEX(B1:B2;1)`, a range that spills) gives 0, as in Excel; an
array a function builds keeps its blanks.

A formula cell with no format of its own (General, no code in its style) shows the format Excel
would give it from its operands; nothing is stored in the cell, it is worked out from the operands
each time the cell is shown or saved (`inference.rs`), so it follows a change of their formats:

- a cell reference passes on its date, date and time, percent or currency format (a code that
  shows a date or a time, holds a currency symbol or `[$`, or a `%` outside quotes); a number of
  decimals or another code stays with its cell; a range passes on the format of its first cell;
- `+` and unary signs take the first operand's format (`=F2+1` with a date in `F2` is a date);
  `-` too, except that the difference of two dates is a plain number; `*` keeps a percent or a
  currency of either side (`=A1*2` with `12%` is `24%`), never a date; `/` keeps the left
  operand's percent or currency only when the right one has none;
- `TODAY`, `DATE`, `EDATE`, `EOMONTH`, `WORKDAY`, `WORKDAY.INTL` and `DATEVALUE` are dates and
  `NOW` a date and time; `SUM`, `MIN`, `MAX`, `AVERAGE`, `MEDIAN`, `ROUND`, `ROUNDUP`,
  `ROUNDDOWN`, `ABS`, `INT`, `TRUNC`, `IFERROR` and `IFNA` take their first argument's format with
  one, `IF` that of its branches;
- only a number is shown with it; a format set on the cell, or a code in its style, always wins;
- a formula read from an xlsx with the General format infers nothing (`Cell::general_kept`):
  Excel infers a format only when a formula is entered and saves it, so General in the file is
  General on purpose (a user's choice, or a generator such as openpyxl writing `=A2+30`), and the
  cell is saved with `numFmtId` 0 again. Entering a formula in the cell infers again; a fill, a
  copy, a sort or a move carries the flag with the cell. An ods formula with no format infers
  one, as LibreOffice does.

The cells a formula reads are worked out first with a stack of its own, as the recalculation
does, so a chain of thousands of `=G2+1` stays a chain of dates; a loop infers nothing.
`Workbook::shown_formats()` (`ShownFormats`) keeps what it worked out for showing many cells, as
the grid's window, a csv and the filter choices do. `write_xlsx` and `write_ods` save the
inferred format as the cell's number format (`numFmtId` 14 for a date, a `date-value` in an
ods), so Excel and LibreOffice show the same and the file read back has it as the cell's own.

The criteria of the conditional functions (`SUMIF`, `COUNTIF`, `SUMIFS`, the database functions)
read a number in either notation: `">2.4"` and the Italian `">2,4"` are the same number.

`set_inputs` types several cells in one recalculation and changes nothing when one is refused,
as a paste should.

### Formulas

Formulas are stored and printed in the syntax xlsx files use: English function names, `,` between
arguments, `.` in numbers. What a person types is accepted too: the Italian names of the common
functions (`SOMMA`, `SE`, `CERCA.VERT`, `SE.ERRORE`, `CONTA.SE`, ...) become the English ones, and a
formula that separates arguments with `;` reads `,` as the decimal separator, so
`=SE(A1>1,5;"sì";"no")` is stored as `IF(A1>1.5,"sì","no")`. Typed in the Italian locale, a `,`
between two digits is a decimal comma even with no `;` in the formula (`=A1*1,5`), as Italian Excel
reads it.

An editor shows a formula as its locale writes it: `Input::text_in` and `print_formula_in` give
Italian names, `;` between arguments and `,` in numbers (`=SOMMA(A1;0,5)`), `VERO` and `FALSO`, and
a number as `1234,5`; a text that would read as something else gets its leading `'`. What they
give reads back to the same cell, and the file keeps the English syntax. A function Italian Excel
does not rename (`XOR`, `INT`) keeps its name.

- **References**: `A1`, `$A$1`, `A$1`, ranges `A1:B9`, whole columns `A:C`, other sheets
  `Riepilogo!A1` and `'Vendite 2026'!B2:C9`, sheet names case-insensitive, and the same cells on
  every sheet from one to another (`SUM(Gennaio:Marzo!B2)`), which the aggregates read sheet by
  sheet. The reference operators bind tightest: `:` between a cell and a function that answers a
  reference (`D2:INDEX(D2:D9,3)`, `XLOOKUP(2,D2:D9,F2:F9):F9`), a space for the cells two
  references share (`B2:B3 B3:B4`, `#NULL!` for none), `,` in parentheses for several areas
  (`AREAS((A1:B2,C3))`), `#` after a cell for the range its formula spills (`SUM(D1#)`) and `@`
  for Excel's implicit intersection (`@A1:A9`: the cell on the formula's row, `#VALUE!` outside).
  An xlsx stores the last two as Excel does, `_xlfn.ANCHORARRAY(D1)` and `_xlfn.SINGLE(A1:A9)`.
  `INDEX`, `CHOOSE` and `XLOOKUP` over a range answer a reference, and `INDEX` with a row or a
  column 0 answers the whole column or row.
- **Operators** with Excel's precedence: comparison `= <> < <= > >=`, `&`, `+ -`, `* /`, `^` (left
  to right, so `2^3^2` is 64), unary signs (tighter than `^`, so `-2^2` is 4), postfix `%`. `0^0`
  is `#NUM!` and 0 to a negative power `#DIV/0!`, with `^` and `POWER` alike.
- **Arguments left out**: `IF(A1,,2)` leaves an argument out, which a function reads as its
  default or, for a branch of `IF`, as 0; an empty text `""` stays a text and is written back as
  `""`.
- **Functions** (502, listed by `FUNCTION_NAMES` and, in the locale's names, by `function_names`
  for an editor's suggestions), in families: mathematics (`SUM`, `SUMPRODUCT`, `ROUND`, `MROUND`, `TRUNC`,
  `FLOOR`, `GCD`, `LOG`, the trigonometric functions, ...), statistics (`AVERAGE`, `MEDIAN`,
  `MODE.SNGL`, `STDEV.S`, `VAR.P`, `LARGE`, `SMALL`, `RANK.EQ`, `MAXIFS`, `MINIFS`, ...), logic (`IF`,
  `IFS`, `SWITCH`, `IFERROR`, `IFNA`, `XOR`, ...), text (`TEXT`, `TEXTJOIN`, `SUBSTITUTE`, `SEARCH`,
  `PROPER`, `VALUE`, ...), lookup (`VLOOKUP`, `HLOOKUP`, `XLOOKUP`, `LOOKUP`, `MATCH`, `INDEX`,
  `CHOOSE`, `ROW`, `COLUMN`, ...), dates (`DATE`, `EOMONTH`, `EDATE`, `WORKDAY`, `NETWORKDAYS`,
  `DATEDIF`, `WEEKDAY`, `ISOWEEKNUM`, `YEARFRAC`, ...) and finance (`PMT`, `IPMT`, `PPMT`, `FV`, `PV`,
  `NPER`, `RATE`, `NPV`, `IRR`), with the criteria of the `IF` functions (`>5`, `<>x`, `=x` and the
  wildcards `*` `?`, which match texts only, never a blank cell; `"7"` and `7` also match the text
  7). `SUMIF` and `AVERAGEIF` read as many cells of their sum range as the criteria range has,
  from its first cell, and the `IFS` functions give `#VALUE!` for ranges of different sizes. The
  exact matches of `VLOOKUP`, `HLOOKUP` and `MATCH` (type 0) read the same wildcards, and a lookup
  value that is an error is passed on. `SUBTOTAL` leaves out the rows a filter hides, from 101 also
  the rows hidden by hand, and the `SUBTOTAL`s inside its ranges. A second set covers what a workbook reaches for after those: hyperbolic and
  reciprocal trigonometry, combinations and permutations, `ROMAN`, `BASE`, `SUBTOTAL`; the
  statistics of samples and pairs (`GEOMEAN`, `KURT`, `SKEW`, `PERCENTILE.INC` and `.EXC`,
  `QUARTILE`, `PERCENTRANK`, `RANK.AVG`, `TRIMMEAN`, `CORREL`, `SLOPE`, `INTERCEPT`, `FORECAST`,
  `COVARIANCE.S`, `STEYX`, the `A` aggregates); the normal, exponential, Poisson and binomial
  distributions, `CONFIDENCE.NORM`, `GAMMA` and `FISHER`; depreciation (`SLN`, `SYD`, `DDB`, `DB`),
  `EFFECT`, `NOMINAL`, `CUMIPMT`, `CUMPRINC`, `MIRR`, `XNPV`, `XIRR`, `PDURATION`, `RRI`; dates with
  custom weekends (`WORKDAY.INTL`, `NETWORKDAYS.INTL`) and `DAYS360`; engineering (`BIN2DEC` and
  the eleven other base conversions, the `BIT` functions, `CONVERT` over length, mass, volume,
  time, speed, area, energy, power, pressure, information and temperature); text (`FIXED`,
  `DOLLAR`, `NUMBERVALUE`, `TEXTBEFORE`, `TEXTAFTER`, `UNICHAR`); information (`TYPE`,
  `ERROR.TYPE`, `ISREF`, `ADDRESS`). A third set completes Excel's library: the beta,
  chi-squared, F, gamma, hypergeometric, lognormal, negative binomial, Student's t and Weibull
  distributions with their inverses and their legacy names, `BINOM.DIST.RANGE`, `CHISQ.TEST`,
  `F.TEST`, `T.TEST` (paired, equal and unequal variances), `Z.TEST`, `CONFIDENCE.T`, `PROB`,
  `SKEW.P`, `ERF`, `ERFC` and `GAUSS`; complex numbers (`COMPLEX` and the 26 `IM` functions, in
  `i` or `j`, written with Excel's fifteen digits) and the Bessel functions; the database functions
  (`DSUM`, `DAVERAGE`, `DCOUNT`, `DGET` and the rest, a plain text criterion matching what begins
  with it); bonds and discounted securities (the six `COUP` functions, `PRICE`, `YIELD`,
  `DURATION`, `MDURATION`, `ACCRINT`, `ACCRINTM`, `DISC`, `INTRATE`, `RECEIVED`, `PRICEDISC`,
  `PRICEMAT`, `YIELDDISC`, `YIELDMAT`, the three Treasury bill functions, `AMORLINC`,
  `AMORDEGRC`, `VDB`) on Excel's five day-count bases; regression and matrices (`LINEST` and
  `LOGEST` with their statistics, `TREND`, `GROWTH`, `MINVERSE`, `MDETERM`, `MODE.MULT`); the
  references a formula computes (`OFFSET`, `INDIRECT` in A1 and R1C1, `TRIMRANGE`), `XMATCH`,
  `AGGREGATE` with its options, `CELL`, `SHEET`, `SHEETS`, `AREAS`, `FORMULATEXT`, `ISFORMULA`;
  random numbers (`RAND`, `RANDBETWEEN`, `RANDARRAY`, drawn again at each recalculation); regular
  expressions (`REGEXTEST`, `REGEXEXTRACT` in its three modes, `REGEXREPLACE` with `$1`
  groups and an occurrence, Unicode classes so `\w` takes `à`); and `SERIESSUM`, `PERCENTOF`,
  `ENCODEURL`, `VALUETOTEXT`, `ARRAYTOTEXT`, `ASC`, `DBCS` and the byte variants of the text
  functions. Every function has its Italian name where Italian Excel gives it one. `TEXT` reads
  its format code in Italian notation too. The `_xlfn.` prefix files store before the newer
  functions is read and written back, and `_xlfn._xlws.` before `FILTER` and `SORT`.

  Also: the exponential smoothing of `FORECAST.ETS`, `FORECAST.ETS.CONFINT`,
  `FORECAST.ETS.SEASONALITY` and `FORECAST.ETS.STAT` (additive trend and season, the season found
  from the autocorrelation once the trend is removed, the constants fitted to the history, so a
  noisy series forecasts close to Excel without matching it to the digit); the odd-period bonds
  `ODDFPRICE`, `ODDFYIELD`, `ODDLPRICE` and `ODDLYIELD` on Excel's quasi-coupon periods (on basis
  1 LibreOffice reads a year fraction instead and differs); `EUROCONVERT` at the fixed rates of the
  twenty currencies the euro replaced, with triangulation; `BAHTTEXT`, where 101 reads "et" as
  Thai does and LibreOffice does not; `PHONETIC`, which gives the text itself since no reading
  guide is kept; `INFO` for `numfile`, `recalc`, `release`, `system` and `osversion`, `#N/A` for
  the keys that would name the host's folders or memory; and `FILTERXML` over the abbreviated
  XPath (paths, `//`, `*`, `@name`, `text()`, `node()`, `.`, `..`, `[n]`, `[last()]`), on XML with
  no document type and no entity but the predefined ones.

  Never called: what reaches outside the workbook (`CALL`, `REGISTER.ID`, `RTD`, `WEBSERVICE`,
  `STOCKHISTORY`, `IMAGE`, `TRANSLATE`). A file's formula holding one keeps the value the file
  stored and is written back as it was, through edits that move its cell; typed anew it is
  `#VALUE!`.
- **Arrays**: a formula whose result is an array spills it into the cells below and to the right
  of its own (`=FILTER(A2:C9;B2:B9="Nord")`). `GROUPBY` and `PIVOTBY` take every argument of
  Excel's: the function is one named (`SUM`, any function of the list), a `LAMBDA`, or several
  stacked with `HSTACK` or `VSTACK` (`HSTACK(SUM;AVERAGE)`, a column per function and value
  column, function by function, captioned `Importo SUM`); a function of two arguments, `PERCENTOF`
  or a two-parameter `LAMBDA`, also gets the values a group is measured against: the whole for
  `GROUPBY`, and for `PIVOTBY` its `relative_to`, the column total (0, the default), the row total
  (1), the grand total (2), or the total of the parent column (3) or row (4). Field headers are
  detected or set (0 to 3); a total depth of 1 puts the grand total at the end, 2 and deeper add a
  subtotal per level of key, a negative depth puts them first; the sort order is one column or an
  array of them (`{-1;2}`), keys then summaries, negative for descending, applied level by level
  through the hierarchy (a group ranks by its own summary), or row by row with the field
  relationship of `GROUPBY` set to 1, which takes no subtotals; the filter keeps the rows it marks.
  `FILTER`, `SORT`, `SORTBY`, `UNIQUE`, `SEQUENCE`,
  `TRANSPOSE`, `TAKE`, `DROP`, `CHOOSEROWS`, `CHOOSECOLS`, `VSTACK`, `HSTACK`, `TOCOL`, `TOROW`,
  `WRAPROWS`, `WRAPCOLS`, `EXPAND`, `MMULT`, `MUNIT`, `FREQUENCY` and `TEXTSPLIT` return one, and so
  does a range or an operator over ranges (`=C2:C9*2`), computed value by value with a single value
  stretched over the other side; the aggregates read an array as they read a range
  (`=SUM(C2:C9*2)`). A function of single values given a range or an array is computed value by
  value, as Excel 365 does (`SUMPRODUCT(--ISNUMBER(A1:A9))`, `SUM(LEN(B1:B9))`,
  `SUM(IF(A1:A9>1,A1:A9,0))`, `SUM(IFERROR(A1:A9,0))`); `IF` with a single condition still computes
  only the branch it takes. Array constants are typed `{1,2;3,4}` in English and `{1;2|3;4}` in Italian.
  The spilled cells hold no input, and a formula reads them like any other cell; a spill that
  would cover a cell with content, another spill or the grid's edge gives `#SPILL!` in the
  formula's cell, and a `FILTER` that keeps nothing gives `#CALC!`. `spills(sheet)` lists the
  ranges and `spill_anchor(sheet, cell)` the formula a cell is filled by. An xlsx stores the
  formula as Excel's dynamic array (`t="array"`, `cm="1"` and `xl/metadata.xml`) and an ods as a
  matrix formula; both read back to the same spill.
- **Values and errors** follow Excel: numbers before text before booleans in comparisons, text
  without case, numbers equal when they are to 15 significant digits (`0.1+0.2=0.3` is TRUE) and
  turned into text with 15 digits (`1/3&""` is `0.333333333333333`, `1E+20&""` is `1E+20`);
  `ROUND`, `ROUNDUP`, `ROUNDDOWN` and `TRUNC` work on the 15-digit value. A text a formula
  computes with is a number when `VALUE` reads it as one (`"50%"*2`, `"(3)"`, `"2024-01-31"+1`,
  `"6:00 PM"`). The aggregates skip the text and booleans of a cell reference as they skip a
  range's, and read the ones typed as arguments (`COUNT(1,"2",TRUE)` is 3); `PRODUCT` of no number
  is 0; `#DIV/0!`, `#VALUE!`, `#REF!`, `#NAME?` (an unknown function or name), `#N/A`,
  `#NUM!` (an infinite result), and `#CIRC!` for a formula that reaches itself, which Excel stops
  at with a warning and an xlsx stores as `#REF!`.
- **Dates** are serial day counts from 30 December 1899, as in Excel's 1900 system, with its
  serials before March 1900: 1 January 1900 is 1, 60 the 29 February 1900 Excel counts, and 0 the
  day before (`date_from_serial` and `serial_from_date` give them too). A workbook in the 1904
  system counts from 1 January 1904 instead (see [The 1904 date system](#the-1904-date-system)).
  `TODAY` and `NOW` read a date the host sets with `set_today`, since WebAssembly has no clock.
- **Names**: a word that is no cell is a name. `LET(x, 2, y, x*3, x+y)` binds names for the
  formula it ends with, `LAMBDA(x, y, x*y)` makes a function called in place (`LAMBDA(x, x*2)(3)`)
  or by `MAP`, `REDUCE`, `SCAN`, `BYROW`, `BYCOL` and `MAKEARRAY`, `ISOMITTED` says a parameter
  was left out, and a function sees the names around the `LAMBDA` that made it. The workbook
  defines names (`set_defined_name`, `remove_defined_name`, `defined_names`), for the whole
  workbook or for one sheet, which wins on its own sheet: a range, a value or a formula, a
  `LAMBDA` among them, which formulas then call by its name, recursion included. A name defined
  from a formula keeps the sheet of each reference, as Excel's name manager does, and follows the
  rows and columns inserted and deleted and the sheets renamed and removed. Names compare without
  case; one Excel refuses (`A1`, `R1C1`, `TRUE`, a space) is refused with `InvalidName`. An xlsx
  keeps them as `definedName` (a function's parameters with the `_xlpm.` prefix Excel writes), an
  ods as `table:named-expressions`; both read back.
- **References a formula computes**: `OFFSET`, `INDIRECT` and `TRIMRANGE` give a range known only
  while computing, so the formula cells they reach are found then, and the formula is computed
  again after them; one that reaches its own cell is `#CIRC!`. A function that only describes a
  reference, `ROW`, `COLUMNS` or `OFFSET`'s first argument, makes no dependency on it.
- **Limits**: 8,192 characters and 128 levels of nesting per formula; functions and names call
  one another at most 100 levels deep, then `#NUM!`.

Recalculation computes every formula once, each after the formulas it reads, walking its own stack
rather than recursing: a chain of 100,000 formulas computes in WebAssembly without exhausting the
stack (tested).

### Undo

`EditHistory` keeps the workbook as it was before each edit (`record`, then `undo` and `redo`),
and a new edit drops what could be redone. A step is a whole copy rather than the inverse of the
edit, because an edit that moves rows rewrites formulas on every sheet: a copy cannot be wrong.
The copies are bounded, at most 100 steps and 2,000,000 cells together, the oldest going first, so
a large workbook keeps fewer steps rather than its size a hundred times over.

A workbook edited together cannot undo with copies, since a copy would also undo what the others
wrote. It undoes with a `Region` instead: the cells, looks, merges and comments of one rectangle
as they were (`Workbook::region`, at most `MAX_REGION_CELLS`, 200,000 cells), put back by
`Workbook::restore_region`. A region keeps every merge that touches its rectangle, whole even where
it reaches past it, and putting it back drops the merges that touch the rectangle or one of the
region's merges first: undoing an edit of a merged cell, an unmerge through part of a merge or a
merge over another brings those merges back. The WebAssembly document adds what the shared grid needs around it:
`setHistoryEnabled(false)` turns the snapshot history off, `checkpoint` and `rollback` keep the
workbook as the room last agreed it, and `setLocale` applies another client's input in the locale
it was typed in. See [collaboration.md](collaboration.md).

### Sorting, filtering, freezing and filling

- `sort_range(sheet, window, keys, has_header)` orders the rows of a rectangle by up to 64 keys,
  each a column and a direction: numbers before text (without case, an accented Latin letter
  with its base letter, so `èlite` comes between `Elena` and `falco`) before booleans before
  errors, blank cells last in either direction, equal rows in the order they had. The cells move
  with their looks and their notes, and a formula that moves points from its new row, as Excel
  moves it. Rows to sort that hold merged cells are refused (`OutOfBounds`), as Excel refuses
  them.
- `set_auto_filter(sheet, window)` puts filter buttons on the first row of a rectangle;
  `set_filter_column(sheet, column, shown)` chooses the values a column shows, and the rows whose
  value is left out are hidden, each keeping the height it had to come back to. `filter_choices`
  gives the values a column can show, as keys (what a file stores) and as the locale shows them.
  The filter is read from and written to an xlsx with the hidden name Excel keeps for it, and it
  follows the rows and columns inserted or deleted around it.
- `set_frozen(sheet, rows, columns)` freezes the first rows and columns; an xlsx keeps them as a
  frozen pane.
- `fill_range(sheet, source, target)` is the fill handle: the target holds the source and reaches
  past it on one side, and each row or column of the source makes its own series. Numbers follow
  their least-squares trend (`1, 3` gives `5, 7`), a single date counts days, dates on the same
  day of their months a whole number of months apart go on by months (`1 Jan, 1 Mar` gives
  `1 May, 1 Jul`; a day past the end of a shorter month stays on its last day, as `EDATE`), a text
  ending in a number counts on keeping its zeros (`Lotto 08`, `Lotto 09`), whatever character
  comes before the number (`Tavolo n°3`, `Città2`, a non-breaking space), quarters wrap after the
  fourth (`Q3`, `Qtr3`, `Quarter 3` go on with 4, 1, 2), an English ordinal takes the right suffix
  (`1st Period` gives `2nd Period`, `3rd Period`), month and weekday names in Italian and English
  follow the calendar in the case they were written (the first list that holds every source name
  wins, so `Mar` alone is Italian but `Jan, Feb` is English), formulas move their relative
  references, and anything else repeats with its look. It is one step of the history.

### Comments

`set_comment(sheet, cell, author, text)` writes the comment of a cell, an empty text removing it,
and `Sheet::comments` and `Sheet::comment` read them. A comment moves with its cell when rows and
columns are inserted and deleted, and goes when its row or column does. An xlsx keeps the comments
in its comments part with the VML note boxes Excel shows them in; an ods as `office:annotation`;
both read back with the author and the lines.

A comment is a note, as older Excel and LibreOffice write them, or a thread, as Excel 365 does:
`start_comment_thread(sheet, cell, author, text, date)` opens one, `reply_to_comment` answers it,
`set_comment_resolved` resolves or reopens it and `remove_comment_reply` takes a reply away; a
note answered or resolved becomes a thread, and `set_comment` on a thread changes its text and
keeps its author and replies. A date is ISO 8601 (`2026-10-30T09:00:00.000Z`), passed in by the
host, since WebAssembly has no clock; a thread keeps at most 1,000 replies.

An xlsx keeps a thread in its `threadedComments` part, the people who wrote it in
`xl/persons/person.xml`, and beside it the note Excel writes for the versions that do not read
threads, its author `tc=` and the thread's id and its text the thread spelled out. Reading an
xlsx takes the threads and the notes on the cells no thread is on. The ids are GUIDs made from
where each thread sits, so the same workbook is always written the same way. ODF has no
threads: an ods writes a thread as the annotation of its cell, the replies following its text as
paragraphs that open with their author, and reads it back as one note.

### Pivot tables

A `PivotTable` summarises a range, a header row then records, into the cells of a sheet: the
columns of the source placed on its rows, its columns and its filters (`PivotField`, by position,
with the labels of the items it hides), and the columns it summarises (`PivotValue`, by a
`PivotFunction`: sum, count, average, max, min, product, count numbers, standard deviation and
variance, sample and population, with an optional caption). From its anchor the table writes its
filters, each with `(All)`, the one item shown or `(Multiple Items)`, a blank row, then the table
in one of Excel's three forms (`PivotLayout`):

- **compact**, the default: the row fields share one column headed `Row Labels`, each level
  indented one step under the one before (the cell style's `indent`), each group on its own row;
- **outline**: a column per row field headed by its name, each group on its own row above its
  items;
- **tabular**: a column per row field, a group's label beside its first item.

`subtotals` (`PivotSubtotals`) puts the total of each group of an outer field on the group's own
row (`Top`, the default), on a row of its own below it, `Nord Total` (`Bottom`, and always in the
tabular form, which has no group row), or nowhere (`Off`); the column fields nest the same way,
with a `Feb Total` column after each group. `repeat_labels` fills every row with the labels of its
groups in the outline and tabular forms. With column fields the header is a caption row (the value
caption, then `Column Labels` or the column fields' names), a row of labels per column field and,
with several values, a row of value captions; the grand total row ends the rows and the grand total
columns (`Total Sum of Importo` for each of several values) end the columns, each switched by
`row_grand_totals` and `column_grand_totals`. Labels are ordered numbers first, then text ignoring
case, logical values, errors and blanks, and the captions are English or Italian (`locale`).

Several values lay along the columns, a column per value under each column label, or along the
rows (`values_axis`, `PivotValuesAxis`), Excel's `Σ Values` placed among the row fields at
`values_position` (0 for the outermost, after the last when `None`). Along the rows each group of
the fields above `Σ Values` gets a row per value, `Sum of Importo`, `Count of Importo`, and one
column of numbers under each column label; in the outline and tabular forms `Σ Values` takes a
column of its own headed `Values`. A group over a field below `Σ Values` totals each value on a
row of its own below the group, `Nord Sum of Importo` (where else its total would be its own row,
which cannot hold several values), and the grand total is a row per value, `Total Sum of Importo`.
A group with nothing but the values below it has no total: its value rows are its totals. With one
value the axis makes no difference. On the columns `Σ Values` sits at `values_position` among
the column fields the same way: outermost, the header shows each value's caption over a block of
the column labels (`Sum of Importo` over `Feb`, `Gen`, then `Count of Importo` over them again);
between two fields, each group of the outer field gets a block per value and, when a field lies
below the values, a subtotal column per value after its blocks (`Feb Sum of Importo`). An xlsx
lists it as the field `-2` among `colFields`, an ods as the data layout field among the column
fields.

A cell shows a value's function over the records that fall in it, and stays **empty** when none
does, or when every value those records hold for the field is blank, whatever the function, as
Excel draws it: a group whose amounts are all blank shows an empty cell, not 0. `GETPIVOTDATA`
reads that empty cell as a formula reads any, as 0.

`add_pivot_table`, `set_pivot_table` and `remove_pivot_table` make, change and remove a table,
its cells written and cleared with it; `refresh_pivot_table` and `refresh_pivot_tables` compute
again from the source, as a refresh in Excel does: the cells keep what the last refresh wrote,
however the source changes. `pivot_source_fields` gives the names and items of a range for an
editor's lists. A table follows rows and columns inserted and deleted, its own and its source's,
and a renamed sheet; it is refused when it would cover its own source, when a column falls outside
the source or is placed twice, past 64 tables a sheet, 10,000 row labels or 256 column labels.
`GETPIVOTDATA(field, table, [name, item]...)` reads a table as last refreshed.

An xlsx writes a table as a pivot cache definition, its source and the items of every placed
field, without records and marked to refresh on load, and a pivot table definition, its location,
fields, hidden items, page fields and data fields, and its form: `compact`, `outline` and
`compactData` on the definition, `compact`, `outline`, `subtotalTop` and `defaultSubtotal` on each
placed field, `fillDownLabels` in the field's `x14` extension for repeated labels, and the values'
axis: the field `-2` among `rowFields` or `colFields`, where it sits, `dataOnRows` and
`dataPosition`. Excel rebuilds the cache when it opens the file, and LibreOffice builds the table
again from its source. Reading an xlsx
takes each pivot table whose source is a range of the workbook into the model, its form from the
first row field (else the first column field), and carries any other (a source that is a named
table or another workbook) unchanged, as before. An ods writes and reads the tables as
`table:data-pilot-tables`, each field named by its header, with `table:data-pilot-layout-info`
(`tabular-layout`, `outline-subtotals-top`, `outline-subtotals-bottom`), automatic
`table:data-pilot-subtotals`, `calcext:repeat-item-labels`, and the data layout field
(`table:is-data-layout-field`) among the row or column fields, where it sits. An ods has no
compact form: a
compact table is written, and read back, in outline form, and a tabular table reads back with its
subtotals at the top, where it draws them below all the same.

The numbers are checked against LibreOffice, which builds a pivot table again from its source when
it opens an xlsx: `node scripts/pivot-check.mjs` (after `node scripts/build-npm.mjs`, with
`SOFFICE` naming LibreOffice) writes sixty sales records, some with a blank amount, and three
tables, an outline one over two row fields, a tabular one with a column field and a sum and a
count, and one nesting two column fields with an average; LibreOffice opens the xlsx and saves it
as ods, and every number of each table must be the same, captions and order aside, since each
program writes its own. A wrong number planted in a table's cells must be gone, or LibreOffice kept
the file's cells and the check proves nothing. Run with LibreOffice 24.2 on 30 October 2026, the
three tables, 13, 40 and 22 numbers, are the same. `GROUPBY` and `PIVOTBY` cannot be checked this
way: LibreOffice 24.2 does not know them and shows the value the file stored, so they follow
Excel's documentation.

### Charts

`charts(sheet)` lists the charts of a sheet, each with where it sits (`ChartPlacement`: the cell
of its corner, the offset into it and the size, in EMU) and, when an editor can change it, a
`ChartSpec`: its type (column, bar, line, area, pie, doughnut, scatter), whether it stacks, its
title and legend, and the ranges its categories and series read, as chart formulas
(`'Vendite'!$B$2:$B$7`). `chart_for_range(sheet, range, type)` makes the spec a selection
suggests: a series for each column, or each row of a selection wider than tall, a first row of
text naming them and a first column of text giving the categories. `add_chart`, `set_chart` (what
it shows, where it sits, or both) and `remove_chart` edit them; a range on a sheet the workbook
does not have is refused with `InvalidChart`.

The charts live in the drawing part the sheet carries: a new chart is an anchor and a chart part
added to it, a changed one has its part written again, and everything else the drawing holds,
pictures and charts no editor can describe, stays as the file had it. A chart part of one plot
whose series read ranges is described, so a chart made here, or a simple one from Excel or
LibreOffice, stays editable after a save. The parts are written with explicit colours, so the
chart looks the same in a workbook without a theme, and with no cached values: Excel and
LibreOffice compute them from the cells.

`Workbook::pictures(sheet)` draws the pictures and charts of a sheet, each chart from the values
its cells hold now, so a chart follows an edit; the drawing is kept until the workbook changes, a
change of a chart included. Every chart is drawn, the ones no spec describes too, by the same SVG
drawer that draws a chart in a rendered page. `Workbook::pictures_in(sheet, locale)` writes the
numbers of the axes and labels as the locale writes them, `0,5` or `0.5`; `pictures` writes them
in Italian. Each drawing carries the crop, rotation and mirroring of its picture (`a:srcRect`,
`a:xfrm`), which the grid draws as Excel does; `SheetGrid` also draws the pictures and charts
anchored in frozen rows or columns in their frozen pane.

### A sheet put back

`sheet_snapshot(sheet)` keeps a whole sheet as it is, to put back with `restore_sheet(index,
&snapshot)`: what undoing a sheet's removal needs. A `SheetSnapshot` is the xlsx of a workbook
holding the sheet alone, with its own defined names, plus what a file does not say exactly: the
look of each cell as the workbook kept it, and the language of each pivot table's captions. Through
the xlsx everything a file keeps comes back: cells and formulas, looks, merges, rules, validations,
comments and threads, charts, pictures, pivot tables, sizes, frozen panes and the filter. The sheet
returns at `index`, the sheets from there moving right, and the formulas of the workbook that name
it read it again; a part of its drawing or pivot tables whose name another sheet took since gets a
new one, the relationships following, and a pivot cache an id no other uses. A snapshot is at most
16 MB (`MAX_SNAPSHOT_BYTES`); a restore is refused when a sheet took the name since. The
`SheetDocument` of both packages has `sheetSnapshot(sheet)`, an opaque text, and
`restoreSheet(index, snapshot)`.

### Sheet tabs

Besides `add_sheet`, `rename_sheet` and `remove_sheet` (`src/model.rs`), `src/tabs.rs` gives a
sheet's tab what a spreadsheet's tab menu offers:

- `duplicate_sheet(sheet, name)` copies a sheet just after it and returns the copy's index: cells
  and formulas, looks, sizes, merges, rules, validations, comments and threads, the filter, the
  frozen panes, the tab colour, the pictures, the charts and the pivot tables, plus its own copy of
  the names that belong to the sheet. The parts of its drawing and pivot tables get names no other
  sheet uses (as `restore_sheet` renames them) and its pivot caches new ids. The copy's formulas
  name the sheets the original's named; a copy of a hidden sheet is shown, and its macro code name
  is left out. The copy's formulas, rules, charts and own names that named the sheet itself name
  the copy, as Excel copies a sheet (`=Sheet1!B1` on the copy reads the copy's B1); those that
  name other sheets keep them. The caller gives the name: `SheetGrid` uses `copyOfSheet(name, number)`, "Copia di
  Foglio1", cut to 31 characters and numbered until no sheet has it.
- `move_sheet(from, to)` moves a sheet so it ends at index `to`; the others close the gap, the
  names that belong to each sheet follow it, and formulas, which name sheets by name, are
  unchanged.
- `set_sheet_hidden(sheet, hidden)` hides or shows a tab; its cells stay and still compute. Hiding
  the only sheet shown is refused with `LAST_SHEET`, and removing the last sheet shown shows the
  first sheet left, so a workbook always has a tab to open.
- `set_sheet_tab_color(sheet, colour)` takes `RRGGBB` or `#RRGGBB` (`INVALID_STYLE` otherwise), or
  `None` for the default.

`Sheet::hidden` and `Sheet::tab_color` (`RRGGBB`) carry them. An xlsx keeps them as the sheet's
`state="hidden"` in `workbook.xml` (a `veryHidden` sheet reads as hidden) and `<tabColor
rgb="FFRRGGBB"/>` in the worksheet's `sheetPr`; when the first sheet is hidden the workbook view
opens on the first sheet shown (`activeTab`, `firstSheet`). An ods keeps them in the table's
automatic style: `table:display="false"` and `tableooo:tab-color="#rrggbb"`; the colour is read
from ODF 1.3's `table:tab-color`, which LibreOffice writes now, as well. Both are read back, the hidden state through calamine's sheet list, so a snapshot
that undoes a removal brings them back too. Tests: `src/tabs/tests.rs`.

### Edits that move cells

Inserting and deleting rows and columns move the cells and every formula of the workbook follows:
references after the edit shift, ranges grow or shrink, a reference to a deleted cell becomes
`#REF!`, and an insertion that would push content off the grid is refused. Renaming a sheet
rewrites the formulas that name it; removing one turns them into `#REF!`; the last sheet stays.
The formulas the charts read, every `<c:f>` and `<cx:f>` of their parts, follow the same way, so a
chart keeps plotting the cells it plotted, and one whose cells are all deleted reads `#REF!`. A
chart made or changed by a call takes `#REF!` for such a range too and draws nothing there; an ods,
which has no address for it, leaves that series out, and keeps a chart with none left as its
picture.

The anchors of the sheet's drawing, its charts and pictures, move with the rows and columns as
Excel moves them:

| Anchor | Inserted or deleted rows and columns |
| --- | --- |
| `twoCellAnchor`, moving and sizing with its cells (the default) | both corners follow the cells under them: rows inserted inside it make it taller, rows deleted inside it make it shorter |
| `oneCellAnchor`, or a `twoCellAnchor` with `editAs="oneCell"`, moving but keeping its size | its top-left corner follows its cell, and its width and height stay: a `twoCellAnchor` has its bottom-right corner put back where they end over the rows and columns as they are after the edit; a chart made or placed here is a `oneCellAnchor` |
| `absoluteAnchor`, or `editAs="absolute"` | stays where it is |

Rows inserted where an anchor ends, flush with the top of the row, fall below it. A corner on a
deleted row or column goes to the edge of the deletion with no offset into it, and an anchor whose
cells are all deleted moves there keeping its size rather than going. A corner pushed past the last
row or column stays on the grid. Lengths are measured as Excel places drawings: a row its height
in points (15 when it has none), a column its width in characters as Excel's pixels, 7 a character
plus 5 (64 when it has none).
`copy_range` pastes a rectangle with relative references moved by the offset and absolute ones
kept, clearing the target first, as a spreadsheet's paste does.

`move_range(sheet, from, target_sheet, to)` (in `cut.rs`) is a cut and paste, on the same sheet or
onto another one. The cells go with their formulas, looks and comments, and with the merges that
lie all inside the rectangle and the conditional formats and validations whose ranges all do; the
source is left empty and without a look, and what the cells it lands on held (content, looks,
comments, the merges that cross them) is replaced. Every formula keeps reading the cells it read,
as in Excel and LibreOffice:

- a moved formula keeps its references to the cells that stayed: `=A1*10` cut from `Foglio1!B1` to
  another sheet reads `=Foglio1!A1*10` there, so it still computes from `Foglio1!A1`;
- a reference anywhere in the workbook (cells, charts, defined names, stored values) that lies all
  inside the rectangle names where its cells went: `=B1` reads `=D3` once `B1` is cut to `D3`, and
  `=Dati!C1` once it is cut to another sheet. A range only part of which moved keeps its cells;
- a conditional format or validation that stays follows only with its absolute references, since
  it reads the relative ones from each cell it covers; one that moves follows with all of them.

A reference to a cell the move lands on still names that cell (Excel makes it `#REF!`), and the
pivot tables, the filter and the pictures and charts stay where they were. A move onto itself
changes nothing; a target past the grid, or one that would bring the target sheet past
`MAX_MERGES` or `MAX_RULES`, is refused with `OUT_OF_BOUNDS`. Tested in `cut/tests.rs`.

`move_rows(sheet, from, count, to)` and `move_columns` take a band out and put it back before the
row or column `to` names, as dragging headers does in Excel and Google Sheets: nothing is inserted
or deleted, the rows between close the gap (`Shift::MoveRows`, a permutation). Everything that
moves with inserted rows moves the same way, each row taking its cells, looks, sizes, comments,
rules and validations, filter and drawing anchors along. A reference follows its cell wherever the
cell goes; each end of a range follows its own cell, and a range whose ends cross is written in
order again, each end keeping its `$`: `=SUM(A2:A4)` reads `=SUM(A3:A4)` once row 2 moves below
row 4. A move onto itself changes nothing; a band or a place past the grid, or a move that
would split a merged range (the band, its edges or its landing place cutting through one), is
refused with `OUT_OF_BOUNDS`.

### Opening and saving

`read_spreadsheet(bytes, name, limits, locale)` opens xlsx, xls, Excel 2003 XML, ods, csv and tsv
(Excel 2003 XML read only, see [spreadsheet-xml.md](spreadsheet-xml.md)): every formula
and value, dates as dates, column widths and sheet names, and from an xlsx and an ods the cell
styles, merged cells, row heights, conditional formats and validations. An ods's formulas are
read from OpenFormula and its ISO dates and durations become serial numbers. A CSV holds values,
not formulas, so a
leading `=` or `'` stays part of the text; its numbers, percentages, currencies and dates are read
as typed (see [Typing](#typing)) and take the format they were written with, so a CSV saved, opened
and saved again keeps its text. A new workbook, and the sheet of a CSV, is `Foglio1` in Italian
and `Sheet1` in English (`Workbook::new_in(locale)`; `Workbook::new()` is Italian). `write_xlsx` saves each formula with
its computed value cached, so a viewer that does not recalculate (this crate's own previews
included) shows the results, and asks Excel to recalculate on opening; numbers, inline text,
booleans, number formats, styles, merged cells, column widths and row heights are kept. The
pictures and charts of each sheet, and the workbook's theme they take their colours from, are
written back as the file had them, their anchors moved by the rows and columns inserted and
deleted since (see [Edits that move cells](#edits-that-move-cells)). Conditional formats are written with their
differential formats and validations with their messages; pivot tables are described in
[Pivot tables](#pivot-tables). LibreOffice
opens and recalculates the files (checked by hand on the corpus); the round trip is tested in
`xlsx/tests.rs`.

`write_ods` saves the workbook as an ods: cells with their computed values, formulas in
OpenFormula, styles with data styles built from the number formats (every section of a code,
the last one the main style with a `style:map` to each other, as `#,##0;(#,##0)` or `0;-0;"-"`;
`[$€-410]` as a `number:currency-symbol` with its language; scientific numbers, fractions,
elapsed times such as `[h]:mm` with `number:truncate-on-overflow="false"`, and text between
digits such as `000-0000` as `number:embedded-text`, all read back the same, from LibreOffice's
files too), merges, column widths and row
heights, conditional formats and validations as LibreOffice writes them, the defined names and the
comments. Each picture is written as an image and each chart a spec describes as a chart object
reading the same cells, both in a frame anchored to their cell, its offset from the cell's corner;
a chart no spec describes is written as the picture it is drawn as. A cropped or mirrored picture
gets a graphic style with `fo:clip` and `style:mirror`; a rotation is not written. The content
carries `table:calculation-settings` with wildcards on and regular expressions off, so LibreOffice
matches the criteria of `SUMIF`, `COUNTIF`, `VLOOKUP` and `MATCH` as Excel and the engine do.
Reading an ods, a frame in a cell keeps its offset inside the cell, and a frame placed on the sheet
(`table:shapes`) is anchored in the cell it starts in, so an xlsx saved from it names that cell. A sheet read from an ods gets the same drawing a sheet of an
xlsx carries, built from its pictures and charts, so they are edited the same way and an xlsx saved
from it keeps them as charts. Pivot tables are written as data pilot tables. An xls is always saved
as xlsx.

`write_csv(workbook, sheet, locale, separator)` saves one sheet as UTF-8 with its byte order mark
and CRLF line ends, each cell as it is shown, fields quoted when they hold the separator, a quote
or a line break; `default_separator(locale)` is `;` in Italian and `,` in English, and
`Workbook::delimiter` gives the one of the csv or tsv the workbook was read from, so a save writes
the file back as it came.

An ods keeps the frozen panes in `settings.xml` and the filter as a `table:database-range` with its
conditions, the rows it hides marked as filtered.

### The 1904 date system

A workbook made on an early Mac counts its date serials from 1 January 1904, not from
30 December 1899: the same day is 1,462 less (27 October 2026 is 44860, not 46322). The file
says so with `<workbookPr date1904="1"/>` in an xlsx's `xl/workbook.xml`, the `DATEMODE` (1904)
record of an xls, or a `table:null-date` of `1904-01-01` in the `table:calculation-settings` of
an ods's `content.xml` (the default null date, 30 December 1899, is the 1900 system; any other
null date is read as the 1900 system too).

- **The model**: `read_spreadsheet` reads the system into the `Workbook` (`date_system()`, a
  `DateSystem` re-exported from `rely-office-core`, and `date1904()`); a new workbook and a csv
  are in the 1900 system. The serials stay as the file holds them: nothing is rewritten. An
  ods's ISO dates become serials of the workbook's system.
- **Shown and computed**: date formats (the model's date and date-and-time formats and every date
  code, through `format_number_dated` in `rely-office-core`), `TEXT`, `DATE`, `YEAR`, `MONTH`,
  `DAY`, `WEEKDAY`, `WEEKNUM`, `ISOWEEKNUM`, `EDATE`, `EOMONTH`, `DATEDIF`, `DATEVALUE`,
  `DAYS360`, `YEARFRAC`, `NETWORKDAYS`, `WORKDAY` (and their `.INTL` forms), the coupon
  functions (`COUPNCD` and `COUPPCD` give serials of the workbook's system), the date periods of
  conditional formats and the month series of `fill_range` count from 1 January 1904. Elapsed
  times (`[h]:mm`) and plain numbers are not shifted. A date written as text and turned into a
  number inside a formula (`VALUE("2026-10-27")`, `="2026-10-27"+0`, `YEAR("2026-10-27")`)
  counts from 1 January 1904 too, as `DATEVALUE` does. A computed or typed date has no day
  before 1 January 1904: `DATE(1903,12,31)` is `#NUM!`, `VALUE("1903-12-31")` is `#VALUE!` and
  typing `01/01/1900` keeps the text, as in Excel.
- **Days before 1904**: an ods whose null date is 1904 can store a date from 1 January 1900 to
  31 December 1903. It is read as a negative serial, shown as its day and written back by
  `write_ods` as the same ISO date; `format_number_dated` shows it too. A negative serial before
  1 January 1900 shows `########`.
- **Today**: `set_today` always takes days since 30 December 1899 (the host's clock); `TODAY` and
  `NOW` give it as a serial of the workbook's system.
- **Typing**: a typed date or a day and month (`27/10/2026`, `27/10`) becomes the serial of the
  workbook's system; a time alone (`14:30`) stays a fraction of a day.
- **Saving**: `write_xlsx` writes `date1904="1"` on `workbookPr` (an xls is saved as an xlsx and
  keeps it there), and `write_ods` writes the null date `1904-01-01` and each date as its ISO
  day, so the round trip keeps both the serials and the days they show.
- **Reading only**: `read_workbook` in `rely-office-core` (behind `readSheets`) reads the same
  flag into `Workbook::dates` and shows each date of an xlsx, an xls or an ods from it;
  `read_ods_date_system(bytes, limits)` reads the null date of an ods alone.
- **JavaScript**: `SheetDocument.date1904()` and the `date1904` field of `readSheets` say which
  system the file uses; neither can change it.

Not counted from 1904 yet: the axis labels of a chart drawn from dates, which still count from
1900. The tests are in
`rely-office-sheet/src/date_system_tests.rs` and in `rely-office-core`'s `sheet.rs`.

Not kept: formulas with functions outside the list, which show `#NAME?` after an edit
recalculates them.

## From JavaScript

`createSheet({ locale })` and `openSheet(bytes, name, { locale })` return a `SheetDocument`; the
frontend package `@relybytes/rely-office-react` has the same class behind `await initSheets()`,
and its `SheetGrid` is an editor built on it. An
editor asks for the cells of the window it shows (`cells(sheet, { top, left, bottom, right })`,
each with its `input`, `display`, `kind` and `format`) and sends each action as a call: `setInput`,
`setInputs`, `setFormat`, `setColumnWidth`, `setRowHeight`, `setStyle`, `setBorders`,
`clearStyles`, `mergeCells`, `unmergeCells`, `clearRange`, `copyRange`, `moveRange`, `insertRows`, `deleteRows`,
`insertColumns`, `deleteColumns`, `moveRows`, `moveColumns`, `setRowsHidden`, `setColumnsHidden`,
`setRowHeights`, `setColumnWidths`, `copyStyles`, `addSheet`, `renameSheet`, `removeSheet`,
`duplicateSheet(sheet, name)` (returns the copy's index), `moveSheet(from, to)`,
`setSheetHidden(sheet, hidden)`, `setSheetTabColor(sheet, '#RRGGBB' | null)`,
`setConditionalFormats`, `setValidations`, `fillRange`, `sortRange`, `setAutoFilter`,
`setFilterColumn`, `setFrozen`, `setDefinedName`, `removeDefinedName`, `setComment`,
`startCommentThread`, `replyToComment`, `setCommentResolved`, `removeCommentReply`,
`addPivotTable`, `setPivotTable`, `refreshPivotTable`, `refreshPivotTables`, `removePivotTable`, `addChart`,
`setChart`, `removeChart`, `setToday`, `save`, `saveOds`, `saveCsv`; `filterChoices`, `pictures`
with `pictureBytes`, `definedNames`, `comments`, `pivotTables`, `pivotSourceFields`, `charts`,
`chartForRange`, `macros`, `delimiter`, `date1904` (read-only, see
[The 1904 date system](#the-1904-date-system)) and
`functionNames` serve an editor's menus; `stylesJson` and
`mergesJson` give the styles and merges to draw, `conditionalFormats`, `validations`,
`conditionalLooks`, `validation` and `invalidCells` the rules and what they make of the cells. A
cell of `cells` carries its `style`. `sheets()` gives each sheet's `hidden` and, when it has one,
its `tabColor` (`#RRGGBB`).
Every call that changes the workbook is a step of its history: `undo()` and `redo()` move along
it and `canUndo()` and `canRedo()` say whether they can; a call that is refused leaves no step.
`input` gives a cell as the document's locale writes it, Italian names and `;` in Italian. Failures
throw a `RelyOfficeError` with a stable
code (`INVALID_FORMULA`, `NO_SUCH_SHEET`, `DUPLICATE_SHEET_NAME`, `INVALID_SHEET_NAME`,
`LAST_SHEET`, `OUT_OF_BOUNDS`, `INVALID_INPUT`, `INVALID_LOCALE`, `INVALID_STYLE`, `INVALID_NAME`,
`INVALID_CHART`, and the reading codes on open).

### When the engine traps

A bug of the engine (a Rust panic) traps the WebAssembly call it happens in and leaves that
`SheetDocument` borrowed for good: wasm-bindgen would refuse every later call, `free()` included
("attempted to take ownership of Rust value while it was borrowed"). The browser runtime turns
the trap into a `SheetEngineError` (code `ENGINE_FAILURE`, the trap as its `cause`), throws the
same error on every later call instead of reaching the engine, and makes `free()` do nothing on
that object: it is left as it is, so a host's cleanup never throws; its memory stays taken in the engine's
heap until the page reloads, because the trap left the object borrowed for good.
`toSheetEngineError(error)` tells such an error (or a raw trap) from a refused edit.

`SheetGrid` catches the trap, whether it comes from an edit or from drawing, so it never reaches
the host's error boundary: it shows `labels.engineFailed` in place of the workbook and calls its
`onEngineError(error)` prop once for that `sheet`. The host opens the workbook again from its last
saved (or shared) version and passes the new `SheetDocument`, and the grid draws it. In a shared
workbook `SheetCollaboration` also calls its `onReload` (see
[collaboration.md](collaboration.md)).

### Typing, pointing and the clipboard in the grid

`SheetGrid` follows Excel where a user's hands expect it:

- **Enter mode and Edit mode.** A key typed on a cell opens its editor in Enter mode: the arrows
  write the entry and move, as Enter does. F2, a double click or the formula bar open it in Edit
  mode, where the arrows move the caret. Ctrl+Enter writes the entry into every chosen cell and
  keeps the selection, a formula's relative references moving with each cell (`shiftFormula` in
  `geometry.ts`).
- **Pointing in a formula.** While a formula is typed and the caret stands where a reference can
  go (after `=`, an operator, `(` or a separator), a click on a cell puts its reference in, a drag
  a range, and a second click replaces the reference the first put in. In Enter mode the arrows
  point the same way from the cell being typed, Shift growing the range. The cells pointed at are
  framed (`rely-sheet-point`). After a value a click writes the edit and moves.
- **A refused edit** (an invalid formula, a value a validation stops) stays open on its cell with
  the reason shown over the top of the grid (`rely-sheet-message-floating`, so the grid does not
  move); a click on another cell leaves it there, and Escape, in the editor or on the grid, drops
  it. The formula bar shows an edit only for the cell it belongs to. The engine's reason for an
  invalid formula (`invalid formula at character N: reason`) is shown through the labels
  `invalidFormula(position, reason)` and `formulaErrors` (Italian: "Formula non valida al
  carattere 3: la formula finisce troppo presto"); a reason missing from `formulaErrors` is shown
  as the engine gives it.
- **Moving in a range.** With a range chosen, Enter and Tab move the active cell inside it
  (down the columns, along the rows, Shift backwards, wrapping round) and keep the range. An Enter
  that ends a run of Tabs goes back to the column the run started from. The arrows and Enter step
  out of a merged cell from its far side.
- **The name box** takes a cell or a range (`B2:C4`); what names no cell changes nothing and the
  box shows the selection again.
- **Headers.** A drag across column or row headers chooses those passed over, Shift+click
  reaches from the active cell's column or row, and the corner chooses the whole sheet. The edges
  of the headers are grabbed over 8 pixels to resize. A frozen sheet draws each header once.
- **Copy and paste.** A copy leaves out the rows a filter hides (pasted in the workbook, the rows
  it took land one under another, one undo step per run of rows). A paste lands at the top-left
  cell of the selection and the pasted cells are chosen after. The workbook's own copy repeats
  over a larger selection that holds it a whole number of times (one cell over a range fills the
  range), its looks by `copyStyles` and its cells by one `setInputs` (two undo steps); text from
  elsewhere lands once. A clipboard with no plain text pastes the first table of its HTML, and one
  with neither (a picture, files) changes nothing. A copy is still recognised after Windows turned
  its line ends into CRLF. A cut pastes once: its text, still on the system clipboard, brings
  nothing back after.
- **Text running on.** A text too long for its cell, aligned left or not aligned, not wrapped and
  out of any merge, runs on over the empty cells to its right, their gridlines hidden under it; a
  filled neighbour stops it, and numbers never run on.
- **The fill handle** is driven by pointer events captured by the handle: the window listeners
  go on in the pointerdown handler itself, the target follows the pointer at most once a frame,
  and the release fills to the cell under the point where it happens (over another pane or
  outside the page), also when no move came before it; a cancelled pointer, the window losing
  the focus or Escape drops the drag. A press that moves no more than 3 pixels from where it went
  down (`FILL_DRAG_THRESHOLD`) is a click and fills nothing: half of the square and its margin
  lie over the next row and column, and a click there must not fill them, as in Excel. The square drawn is 7 pixels, but an invisible margin
  around it (`::before`, 15 pixels in all, 21 under `pointer: coarse`) takes the pointer, so a
  drag that starts a few pixels off the square still fills instead of selecting a range.
  Row and column offsets come from running sums found by a binary search (`GridAxis`), so a
  workbook that gives every row a height of its own still draws quickly while dragging.
- **Tab colours.** The entries of the tab colour submenu show their colour (`swatch` on a
  `ContextMenuItem`).

Tested in `test/sheet-grid-excel.test.tsx`.

### List validation in the grid

A cell whose validation is a list (`kind: 'list'`, its items from `validation(sheet, row,
column).items`) offers its choices as Excel and Google Sheets do:

- In an editable grid the active cell shows a small arrow (`rely-sheet-validation-arrow`, named
  "Show choices", "Mostra le scelte" in Italian) inside the cell against its right edge, left of
  an autofilter button, so it never covers the next column. It is drawn in the pane the cell is
  in, frozen panes included, and hides while the cell is typed into. Its hit area is at least 24 by 24 pixels. A right click on
  it opens the cell's menu, as on the rest of the cell. A list whose rule sets `dropdown: false`
  shows no arrow; a read-only grid shows none, as its values cannot change. A read-only grid's
  autofilter menu neither sorts nor filters: every edit of a grid with `editable={false}` is
  refused, whatever control asks for it. Closing the autofilter menu (Escape, OK, a sort) gives the
  keyboard back to the grid.
- A click on the arrow, or Alt+Down on the active cell, opens a list (`role="listbox"`) of every
  item, whatever the cell holds, under the cell (above it when there is no room below) and kept
  inside the window, at most 260 pixels high and scrolled beyond (`overscroll-behavior: contain`,
  so the wheel at its end does not scroll the page). The current value is checked
  (`aria-selected`), compared without case as the engine accepts the items, and focused. The
  arrow keys, Page Up and Down, Home, End and typing the start of an item move through it (a space
  typed within the typeahead pause is part of the search, as in "Non p"); the pointer moves the
  focus too, so one row only is marked (a tint and an accent bar) and Enter chooses it; Enter,
  Space or a click chooses; Escape or Tab closes it and gives the focus back to the grid. A press
  outside it closes it and leaves the focus where the press put it. A scroll of the grid, of the
  page or of a box around it, a resize of the window, or moving to another cell closes it too
  (the list is `position: fixed` where its cell was), and the focus goes back to the grid when it
  was in the list.
- Choosing writes the item through the same path as typing (`setInput` and the validation check),
  so it is one step of the history, one shared operation and the invalid marks follow. When the
  rule allows blanks (`allowBlank` not `false`) and the cell has a value, a first "(Empty)"
  ("(Vuoto)") choice clears it.
- While a cell is typed into, Alt+Down (or the arrow, still shown) drops the edit and opens the
  list on the first item the typed text starts. The editor has no browser `datalist`: it filtered
  the items by the text already in the cell, so a filled cell offered nothing else. A typed value
  is still checked on Enter, and one a stop rule refuses is not written.

The list is `ValidationListMenu` in `sheet/sheet-menus.tsx`; the labels are `validationChoices`
and `validationClear`.

### Row and column actions in the grid

`SheetGrid` gives rows and columns the actions of Google Sheets, each one call of the workbook, so
one step of the history and one shared operation:

- A right click on a row header, a column header or the cells opens a menu (`role="menu"`) for
  the rows or columns chosen, worded for how many there are (`insertRowsAbove(3)`, "Inserisci 3
  righe sopra"): Cut, Copy and Paste first; insert above or below, left or right; delete; clear
  the contents; hide, and show the hidden rows or columns inside the band or right beside it;
  resize; move up, down, left or right by one; freeze down to this row or up to this column, and
  unfreeze; for a column, sort the sheet by it from A to Z or Z to A, and create or remove the
  filter. The sort keeps the frozen rows on top, or a heading row read as the toolbar's sort reads
  it, and sorts a filter's range when the column is in it. A right click inside the chosen headers
  keeps them; elsewhere it chooses the header first.
- The cells' menu: Cut, Copy, Paste, Paste values only (what the cells show, no formula or look),
  Paste formats only (the looks of cells copied in this workbook, `copyStyles`); insert and delete
  rows and columns; Clear contents (`clearRange`) and Clear formatting (`clearStyles`); Merge cells
  (off for one cell) and Unmerge (on when the selection meets a merge); Sort range A to Z or Z to A
  (the toolbar's sort); Create or Remove the filter; Insert comment (the comments panel), Insert
  chart (a column chart of the selection, the charts panel open) and Define named range (the names
  panel); the format painter. A right click outside the selection moves it there first.
- A sheet tab's menu (right click, or Shift+F10 and the Menu key on the focused tab): Rename (the
  inline name field), Insert sheet, Duplicate (`duplicateSheet`), Delete (off for the only sheet),
  Move left and Move right (past the next tab shown, `moveSheet`), Hide sheet (off for the only
  sheet shown), Unhide sheet (a submenu of the hidden sheets) and Tab colour (a submenu of eight
  colours and No colour, each a `menuitemcheckbox`). Hidden sheets leave the tab bar; when the
  sheet shown is hidden, the grid shows the next sheet shown. A coloured tab has a line of its
  colour under its name. Deleting or hiding another sheet's tab keeps the open sheet open; a
  moved sheet becomes the open one. The open sheet is followed by name, so a sheet inserted,
  duplicated, moved or removed before it, here, by an undo or by another client, never switches
  the grid to another sheet. A name typed in a tab is kept when the field loses the focus, as with
  Enter; Escape keeps the old name.
- A chart on the grid (right click on its frame, or Shift+F10 while it is chosen): Edit chart (the
  charts panel) and Delete chart (`removeChart`). Pictures a file carries have no menu: the engine
  has no call that removes them.
- A grid that cannot be changed opens the cells' and the headers' menus with Copy and Select all
  only, and no menu on the tabs and charts.
- From the keyboard: Shift+Space chooses the rows of the selection and Ctrl+Space its columns,
  Shift+F10 or the context menu key opens the menu of what is chosen (rows, columns or cells),
  the arrow keys, Home, End and typed letters move through it, Enter or Space chooses, Escape or
  Tab closes it, and the focus goes back to the grid. The menus are the shared `ContextMenu`
  ([context-menus.md](context-menus.md)).
- Selected headers dragged elsewhere move their rows or columns before the one the pointer is
  nearest (`moveRows`, `moveColumns`); a line shows where they land, and the selection follows
  them. A click on a selected header without moving chooses it alone.
- A hidden run of rows or columns shows a small marker on the headers where it is; a click shows
  the run again.
- The size panel takes a size in pixels for every row or column chosen, or fits them to the data
  (their automatic size, `setRowHeights(..., null)` and `setColumnWidths(..., null)`).
- The format painter (the brush, "Copia formato", beside undo and redo as in Google Sheets) takes
  the look of the selection; the next selection made with the pointer receives it
  (`copyStyles`), a single cell taking the source's whole size from there, and the painter turns
  off. A double click keeps it on until Escape or another click on it. While it is on the button
  is pressed (`aria-pressed`) and the cells show a brush cursor.

Cut and Copy from a menu put the selection's text on the clipboard without a copy event
(`writeClipboardText`) and keep the copy for a paste in this workbook, framed as Ctrl+C frames it.
Paste from a menu pastes that copy first, formulas following and a cut moving its cells once, as
Ctrl+V does; with no copy of its own it reads the system clipboard where the browser lets the page
read it, else it is off with a hint pointing to Ctrl+V (see [context-menus.md](context-menus.md)).

`pictures` draws the charts in the document's locale. `SheetGrid` shows each one where it sits,
named for assistive technology as "Chart" and its title, in an editable grid and in a read-only
one; an editable grid lays over it the frame that moves and resizes it. The picture addresses
are object URLs made in an effect and released when the pictures change or the grid goes, so
React's strict mode never leaves a chart on a released address; where the page has no object
URLs they are `data:` addresses.
