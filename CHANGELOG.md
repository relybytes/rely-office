# Changelog

All notable changes to rely-office. The project follows [Semantic Versioning](https://semver.org);
below 1.0, a minor version may change the API.

## Unreleased

### Fixed

- Sheets: a pasted cell that starts with a quote but is not a quoted field, such as
  `"quoted" text`, is pasted as it is, quotes included, instead of losing them. A quote that is
  never closed no longer joins the rows after it into one cell. `parseTabSeparated` takes a field
  as quoted only when its closing quote ends the field.
- Slides: the column widths and row heights of a new table add up to its frame exactly, the
  rounding spread across them (`newTableShape`), so the frame matches the grid whatever its size.
- Whiteboard: a move, resize, group resize or rotation is one undo step however long the pointer
  rests during the drag; a pause of more than 300 ms split it in two. `SharedBoard.holdCapturing()`
  keeps an undo step open until the next `stopCapturing()`.

## 0.21.0

### Added

- Spreadsheets: Excel 2003 XML (SpreadsheetML, "XML Spreadsheet 2003") is read, never written.
  `detect_format` tells it by its namespace in the first 4 KB, whatever the file's name
  (`DocumentFormat::SpreadsheetXml`, `'xmlss'` in JavaScript), and a Word 2003 XML document is
  not taken for one. `readSheets`, `extractText`, `render`, `openSheet` and `SheetGrid` open it:
  typed values, dates in the 1900 or 1904 system, formulas turned from R1C1 into A1 notation and
  computed again (a formula that cannot be turned keeps the cached value), styles with their
  parents and Excel's named number formats, column widths, row heights, hidden rows, columns and
  sheets, merges, comments, frozen panes, names and the page setup. Saving such a workbook writes
  an xlsx. In Rust, `read_spreadsheet_xml`, `SpreadsheetXml`, `SpreadsheetXmlSheet`,
  `SpreadsheetXmlCell`, `SpreadsheetXmlValue`, `MAX_XML_SHEETS`, `MAX_XML_CELLS` and
  `excel_formula_from_r1c1` in `rely-office-core`; see docs/spreadsheet-xml.md.

- Documents: a code block keeps its language. `Block::CodeBlock` has a `language: Option<String>`
  (`{ type: 'codeBlock'; text: string; language?: string }` in TypeScript, left out of the JSON
  when there is none), read from the info string of a Markdown fence and from a
  `class="language-x"` or `class="lang-x"` on an HTML `code` or `pre`, and written back as
  ` ```x ` and `<pre><code class="language-x">`. `DocumentEditor` keeps it in the `language`
  attribute of its `codeBlock` node, and a PDF or PNG colours the code of a language Typst knows.
  `code_language` in `rely-office-core` keeps only a first word of 1 to 32 letters, digits or
  `_ + # . -`, so a hostile info string or class is no language. Two code paragraphs in a row join
  into one block only when their languages match. A docx, a doc and an odt have no place for the
  language: it is not read from them nor written to them.

## 0.20.0

### Changed

- Collaboration: the optional peer `@tiptap/y-tiptap` now needs `^3.1.0`. Versions 3.0.10 to
  3.0.12 are deprecated upstream and write top-level Yjs maps named
  `__tiptap_position_migrations:*`, which a room that refuses unknown fields answers by closing
  the socket with 4422, so a shared document stopped syncing. The package is built and tested
  against TipTap 3.35.2 and `@tiptap/y-tiptap` 3.3.2. `@tiptap/y-tiptap` 3.3 reserves the
  awareness field `lastSelection`, and with the editor option `enableContentCheck` on,
  `@tiptap/extension-collaboration` 3.33 emits `contentError` instead of deleting content that
  does not fit the schema; see docs/collaboration.md.

### Added

- Documents: checklists in `DocumentEditor` and `createRelyDocumentExtensions`, as TipTap's
  `taskList` and `taskItem` nodes (attribute `checked`, nested allowed): a toolbar button,
  "[ ] " and "[x] " typed at the start of a paragraph, and Mark as done or not done in the context
  menu. In the document tree a task is a bulleted list item whose text starts with "☐ " or "☑ ",
  as a Markdown `- [ ]` and `- [x]` are read, so a task list opened from Markdown shows as a
  checklist. A host that already passes its own `TaskList` or `TaskItem` through `extensions`
  keeps it: the built-in one of that name is then left out, so there is no duplicate. Such a
  host may also remove its own and take the package's (nested allowed).
  `@tiptap/extension-list` is a new optional peer dependency (StarterKit already
  installs it, but a strict package manager such as pnpm does not let the package import it
  unless the application lists it).
- Documents: `DocumentEditor` takes `features?: 'full' | 'markdown'` (`DocumentFeatures`,
  `full` by default), and `createRelyDocumentExtensions` the same option. `markdown` offers only
  what Markdown and a Drive "Documento" body hold: paragraphs, headings 1 to 6, bold, italic,
  underline, strike, inline code, links, bulleted, numbered and task lists, quotes, code blocks,
  rules, tables, images and line breaks. The extensions for the rest are not registered, so the
  toolbar, the context menu, the shortcuts and pasted content cannot bring in fonts, sizes,
  colours, highlight, alignment, named styles, superscript, subscript, equations, comments,
  footnotes, tracked changes, floating images or merged cells, and there is no side panel or page
  view. `fitContentToSchema(content, schema)`, exported, loads content made for the full editor
  into the profile with its text kept.
- Documents: images the host keeps. The image node has a `ref` attribute (`data-ref` in HTML),
  and `DocumentEditor` takes `externalImages?: { resolve(ref, { refresh }), upload?(file),
  labels?: { loading?, unavailable? } }` (`ExternalImages`, also an option of
  `createRelyDocumentExtensions`). An image with a `ref` and no media is drawn from what
  `resolve` gives, with loading and unavailable placeholders and one retry with
  `refresh: true` when the address fails to load. With `upload`, an image file inserted, pasted
  or dropped, and an image fetched from pasted HTML, is uploaded and inserted as `{ ref }` with
  no bytes; a null upload inserts nothing. `editorToDocumentTree` writes such an image as its
  alternative text (or nothing) instead of dropping it silently. `AdoptedImage` takes an
  optional `ref` and `PastedImagesOptions` a `keepRefs` flag; a pasted image kept by its `ref`
  loses any `src` it came with.
- Markdown: a list item whose text starts with "☐ " or "☑ " is written as `- [ ]` or `- [x]`,
  so a task list read from Markdown and saved again stays a task list. A docx and an odt keep the
  glyph as text.

### Fixed

- Spreadsheets: a workbook in the 1904 date system (`date1904` in an xlsx, the 1904 record of an
  xls, a null date of 1 January 1904 in an ods) showed every date 4 years and 1 day early, in
  `SheetGrid`, `openSheet` and `readSheets`. The system is now read into the workbook and dates
  are shown and computed from 1 January 1904: date formats, `TEXT`, `DATE`, `TODAY`, `NOW`,
  `YEAR` and the other date functions, dates written as text inside a formula (`VALUE`,
  `="2026-10-27"+0`), typed dates, date periods of conditional formats and month fills. An ods
  date between 1900 and 1903 in a 1904 workbook stays a date (a negative serial) and is saved
  back as the same day. The serials stay as the file holds them, and `save` and `saveOds` write the system back.
  `SheetDocument.date1904()` and the `date1904` field of `readSheets` give it, read-only; in Rust,
  `Workbook::date_system` and `Workbook::date1904` in `rely-office-sheet`, and `Workbook::dates`,
  `DateSystem`, `format_number_dated` and `read_ods_date_system` in `rely-office-core`. A number
  passed to `setToday` still counts days since 30 December 1899.
- Documentation: the doc comments of `readDocumentTree` in the browser runtime, of the
  WebAssembly module's `document_tree` and of `DocumentEditor` say that a Markdown file or an HTML
  page is read too when its file name is given, as it already was.
- Documents: a change of a table's lines or cell margins redraws the table in place with TipTap
  3.35, whose table view otherwise builds a new table for any change of its attributes.

## 0.19.2

### Fixed

- Sheets: a formula cell with no format of its own shows the format Excel infers from its
  operands: `=F2+1` with a date in `F2` is a date instead of a serial number such as `46323`, the
  difference of two dates a number, `TODAY()`, `DATE()` and `EDATE()` dates, `NOW()` a date and
  time, a percent or a currency times a number a percent or a currency. A format set on the cell
  wins, and xlsx and ods files are saved with the inferred format, so Excel and LibreOffice show
  the same. A formula read from an xlsx with the General format stays General, as Excel shows it,
  and is saved with it, until a formula is entered in the cell again.
- Sheets: a drag of the fill handle released before any pointer move was seen fills to the cell
  where it is released instead of filling nothing. A click on the handle with no drag (the
  pointer moving no more than 3 pixels) fills nothing, also over the part of the handle that lies
  on the next row or column.
- Sheets: the fill handle takes the pointer over a margin around its 7 pixel square (15 pixels,
  21 on a touch screen), so a drag that starts just off the square fills instead of selecting a
  range.

## 0.19.1

### Fixed

- Rendering: a picture set behind the text is drawn under all the text of its page, instead of
  over the paragraphs that come before its anchor.
- Slides: the crop of a picture (`a:srcRect`, `fo:clip`, a filled picture placeholder's
  included), its mirroring (`flipH`, `style:mirror`) and its description (`descr`) are read, shown
  and saved instead of the whole image stretched unmirrored.
- Slides: a picture keeps its proportions when a corner is dragged, as in PowerPoint, and Shift
  keeps any shape's.
- Slides: the same image inserted or pasted again is stored once.
- Slides: a table cell a merge covers keeps its fill through an odp.
- Whiteboards: images deleted from the board no longer count against the limit of 100 images and
  20 MB, and an image over 2 MB copied to another board keeps its bytes.
- Sheets: a picture or chart anchored in a cell of an ods keeps its offset inside the cell, and one
  placed on the sheet stays where it was instead of jumping to A1; an xlsx saved from it anchors
  it in the cell it starts in.
- Sheets: an ods tells LibreOffice to match criteria with wildcards and without regular
  expressions, so `SUMIF(A1:A5;"a*";B1:B5)` and `VLOOKUP("b?";...)` give there what they give in
  Excel and in the engine.
- Sheets: pictures and charts anchored in frozen rows or columns are drawn in the frozen pane
  instead of hidden behind it.
- Sheets: a cropped, rotated or mirrored picture is drawn cropped, rotated and mirrored, and an
  ods keeps its crop and mirroring.
- Sheets: a day and a month typed without the year (`27/10`) is a date of the current year, as in
  Excel, once the workbook knows today's date.
- Documents: a collaborator who joins while the document is being seeded keeps its pictures, so
  its save no longer drops every image it shows.
- Documents: the crop, rotation and mirroring of a picture (`a:srcRect`, `a:xfrm rot`, `flipH`,
  `flipV`) are read, shown in the editor and the PDF, and written back, instead of the whole image
  stretched upright into the frame.
- Documents: a picture inside a tracked insertion or deletion keeps it when read with
  `trackedChanges: 'keep'` and is written back inside `w:ins` or `w:del`; with track changes on, a
  picture deleted in the editor stays marked deleted until accepted or rejected, and an inserted
  one is saved as a tracked insertion.
- Documents: a page break inside a paragraph splits it, the text after the break on a new page,
  instead of gluing the two texts together and moving the break after the paragraph.
- Documents: a paragraph in a style of the document's own keeps the bold, colour, font and size
  its style gives it through the editor and the save.
- Documents: a list keeps its start (`w:start`, `w:startOverride`), its label format (`%2)`,
  `upperRoman`) and its bullet font; each list is written with an abstract definition of its own,
  so a list between the items of another no longer makes it count again from one.
- Documents: the text columns of a section and its header and footer distances survive the
  editor and the save.
- Documents: colours given as `rgb()`, `hsl()`, short hex or names, as pasted text from Google
  Docs and Word has them, are saved instead of dropped.
- Documents: a list pasted from Word comes in as a list without its bullet glyphs, and text pasted
  highlighted (a span with a background colour or `mso-highlight`) keeps its highlight.
- Documents: undoing the deletion of a picture in a header or footer brings it back in the saved
  file.
- Documents: a picture inserted, pasted or dropped with no size is saved at its natural size and
  proportions instead of a fixed 300 by 200 pixels.
- Documents: a picture that is not resized keeps its exact size in EMU, inline and floating.
- Documents: a picture wrapped tight around its contour keeps the contour when saved as odt and
  read back.
- Sheets: in Italian a dot that does not group thousands is no longer dropped, so `1.5`, `12.34`
  and `1.2.3` (typed, pasted or read from a CSV) stay text instead of becoming 15, 1234 and 123;
  numbers with a signed exponent (`1E-05`, `1,5E-12`), in parentheses (`(5)`) or with `$` are
  numbers.
- Sheets: a date or a time typed, pasted or read from a CSV (`27/10/2026` in Italian,
  `10/27/2026` in English, `2026-10-27`, `14:30`) is its serial with a date format instead of
  text, so date arithmetic, sorting and fills work on it.
- Sheets: a value typed as `12%`, `€ 10` or `$5` gives a cell with no format the percent or
  currency format, as Excel does, so it keeps showing as typed and a CSV round trip keeps it.
- Sheets: a number format set on an empty cell, or left on a cell whose content is cleared, is
  kept for what is typed there.
- Sheets: a number format chosen from the toolbar now replaces the date, percent or decimals
  format a cell had, a cell read from a file among them.
- Sheets: the criteria of `SUMIF`, `COUNTIF` and the other conditional functions read the Italian
  decimal comma (`">2,4"`).
- Sheets: a formula that gives an empty cell (`=B1`, `=IFERROR(B1,1)`, `=INDEX(...)`) shows 0, as
  in Excel and LibreOffice.
- Sheets: the General format writes exponents as Excel does (`1E+20`, `1E-10`); the date and time
  format moves to the next day when the time rounds up to midnight; `;;;` and other empty
  sections of a code hide the value.
- Sheets: the percent format is saved in an xlsx as `0.##%` instead of `0.00%`, so the file shows
  and reopens as it showed.
- Sheets: a hidden row or column keeps its size, also through an xlsx, and shows with it again.
- Sheets: an ods keeps every section of a number format code (`#,##0;(#,##0)`, `0;-0;"zero"`),
  `[$€-410]` currencies, scientific numbers, fractions, elapsed times (`[h]:mm`) and text between
  digits (`000-0000`); opening an ods written by LibreOffice applies its sections and elapsed
  times and reads the tab colours ODF 1.3 writes.
- Sheets: an ods writes thin borders, dashed borders, double borders and indents as LibreOffice
  reads them, so opening it in LibreOffice no longer turns them into hairlines, dotted lines or a
  deeper indent.
- Sheets: a CSV field starting with `'` keeps its apostrophe.
- Sheets: a new English workbook names its first sheet `Sheet1` instead of `Foglio1`.
- Spreadsheet: the fill handle continues two English month abbreviations (`Jan, Feb` gives
  `Mar, Apr`, `Jan, Apr` gives `Jul, Oct`) instead of repeating them, steps by months from dates
  on the same day of their months (`1 Jan, 1 Mar` gives `1 May, 1 Jul`), wraps quarters after the
  fourth (`Q3` gives `Q4, Q1, Q2`) and writes the right ordinal suffix (`1st Period` gives
  `2nd Period`, `3rd Period`).
- Spreadsheet: sorting puts accented letters with their base letter (`èlite` between `Elena` and
  `falco`, not after `z`), moves notes with their rows, and refuses rows that hold merged cells,
  as Excel does, instead of sorting the cells under a merge that stays put.
- Spreadsheet: copying a range brings the merges inside it, and undoes the merges it lands on.
- Spreadsheet: deleting the first row or column of a conditional format or validation keeps its
  rule formula relative to the new first cell instead of turning it into `#REF!`.
- Spreadsheet: a blanks rule (and a formula rule) shades the empty cells of its range past the
  sheet's used area.
- Spreadsheet: a duplicated sheet's formulas, charts and own names that read the sheet itself read
  the copy, as in Excel, instead of the original.
- Spreadsheet, shared: undoing typing into or clearing a merged cell, an unmerge through part of a
  merge, or a merge over another merge brings the merges back instead of leaving the cells
  unmerged. A `Region` now carries every merge that touches its rectangle.
- Spreadsheet, shared: choosing the values a filter column shows is one undo step (it used to have
  none, so Ctrl+Z removed the whole filter), and undoing the removal of a filter filters its rows
  again.
- React: with a context menu open, Ctrl+S, Ctrl+D and Ctrl+R no longer reach the browser (Save
  page as, bookmark, reload losing unsaved work); Ctrl+S calls the host's `onSaveShortcut`, in
  every editor.
- React: a right click right after closing a menu opened from the keyboard or by a long press
  opens the menu again instead of nothing.
- React: on a Mac, shortcut hints written with a localised Shift (`Ctrl+Maiusc+]`, `Maiusc+1`)
  take the Mac symbols, and the whiteboard's Delete entry shows `⌫` as the other editors do.
- Documents: Clear formatting (menu and toolbar) removes only formatting; tracked insertions and
  deletions, comment ranges and links stay.
- Documents: find and replace skips text a tracked change deleted, so with track changes on a
  replaced match is no match any more and Replace all run twice does not insert the text again.
- Documents: find works after letters whose lower case is longer (Turkish `İ`): later matches
  are no longer dropped or highlighted one character off.
- Documents: accepting a tracked deletion of a table or of rows removes them instead of leaving
  an empty grid, and paragraphs that held only deleted text go too.
- Documents: Ctrl+K opens the link field, as the context menu says.
- Documents: a numbered list that a paragraph or another list interrupts goes on counting after
  open and save instead of starting again from one: lists keep their `listId` from the editor.
- Documents: the Text style select reads Title, not Heading 1, on a paragraph in Word's Title
  style, also after the file is saved and opened again.
- Documents: a document that ends in a list, a table or a heading no longer gains an empty
  paragraph, nor reports a change, just by being opened.
- Documents: a picture, an equation or a note reference deleted while changes are tracked is
  removed instead of coming back at once, unmarked, with the delete doing nothing.
- Documents: Ctrl+F or Ctrl+H with the find box open gives it the focus back.
- Documents: opening the link field from the menu while Find is open clears the find highlights.
- Documents: after the format painter's brush was used, Ctrl+Shift+V pastes as plain text again,
  as the context menu says, instead of painting the format once more.
- Documents: toolbar commands (Undo, Redo, Insert table, ...) no longer carry `aria-pressed`, so
  screen readers no longer announce them as toggle buttons.
- Text: in a shared text, another client's edit no longer moves the local caret to the end of the
  text, and Ctrl+Z and Ctrl+Y work under React StrictMode (Next.js in development).
- Text: a Windows-1252 file holding the bytes 0x81, 0x8D, 0x8F, 0x90 or 0x9D is saved back in
  Windows-1252 byte for byte instead of being converted to UTF-8 with a warning.
- Text: a U+FEFF right after the byte order mark is kept as text instead of being dropped.
- Whiteboard: duplicating (Ctrl+D) or copying and pasting a frame brings its content along,
  belonging to the new frame, instead of an empty frame over the original content.
- Whiteboard: notes and objects pasted (or text dropped) inside a frame join it, as created ones do.
- Whiteboard: `onChange` is no longer called when a board is opened, only after a change.
- Whiteboard: Enter, Space and Delete pressed on a button of the contents panel (or the vote, the
  timer, a hint) work the button instead of editing or deleting the canvas selection.
- Whiteboard: F2 or Enter on a selected image or pen stroke no longer opens a text box that
  writes a stray `text` into the object.
- Whiteboard: images show under React StrictMode instead of using revoked blob addresses.
- Whiteboard: a click on a connector endpoint without dragging no longer rebinds it to a side
  or adds an undo step.
- Whiteboard: Enter finishes a frame title or a connector label instead of adding a space or a
  raw line break.
- Whiteboard: with snap to grid on, every move and resize lands on the 24 unit grid, not only
  those dropped within 6 pixels of a line.
- Presentations: text typed in a shape or a table cell is kept when the user clicks another
  shape, another cell or the empty slide.
- Presentations: Enter, Edit text and a double click put the caret in the text, so the keys typed
  next go into it.
- Presentations: the slide show no longer closes when the editor re-renders (another client's
  edit, a host render, a resize), and F5 in the show restarts it instead of reloading the page.
- Presentations: undo, redo and another client's edit show in the speaker notes field, which no
  longer writes stale notes back on its next blur.
- Presentations: in a collaboration, undo takes back one action, not the one before it too
  (`SlideCollaboration.shared` gains an optional `stopCapturing`).
- Presentations: the toolbar Paste pastes the clipboard text as the menu Paste does; the shapes
  gallery closes on Escape and on a click elsewhere; Duplicate slide has an icon of its own; the
  Text colour, Fill and Outline tools look disabled when they are.
- Spreadsheet formulas: `MATCH` with match type 0 is an exact match; it used to search as on a
  sorted list and could give a wrong row.
- Spreadsheet formulas: the wildcard `*` of `COUNTIF`, `SUMIF` and the like no longer matches blank
  cells or numbers, a numeric criterion such as `"7"` also matches the text 7, `SUMIF` and
  `AVERAGEIF` grow a smaller sum range to the size of the criteria range, and the `IFS` functions
  give `#VALUE!` for ranges of different sizes.
- Spreadsheet formulas: numbers compare and turn into text to 15 significant digits, as in Excel
  (`0.1+0.2=0.3` is TRUE, `"v"&0.1+0.2` is `v0.3`), and `ROUND`, `ROUNDUP`, `ROUNDDOWN` and `TRUNC`
  round the 15-digit value (`ROUNDDOWN(0.3-0.1,1)` is 0.2).
- Spreadsheet formulas: `COUNT` counts numbers as text and booleans typed as arguments, `PRODUCT`
  of no number is 0, `0^0` and `POWER(0,0)` are `#NUM!`, `POWER(0,-1)` is `#DIV/0!`, and `SMALL`
  and `LARGE` with a negative k are `#NUM!`.
- Spreadsheet formulas: `SUM`, `MAX`, `AVERAGE` and the other aggregates skip the text of a single
  cell reference (`SUM(A1,A2)` with text in A1) instead of giving `#VALUE!`, and `AND` and `OR`
  over empty cells only give `#VALUE!`.
- Spreadsheet formulas: an argument left out of `IF` (`IF(A1,"y",)`) is 0, and an empty text `""`
  is written back to files as `""` instead of as an argument left out, which Excel read as 0.
- Spreadsheet formulas: the exact matches of `VLOOKUP`, `HLOOKUP` and `MATCH` read the wildcards
  `*` and `?`, a lookup value that is an error is passed on, and `INDEX` with row or column 0
  gives the whole column or row.
- Spreadsheet formulas: `INDEX`, `CHOOSE` and `XLOOKUP` answer references, so a range can start or
  end at them (`D2:INDEX(D2:D9,3)`) and `CHOOSE` can pick a range; the parser reads the
  intersection operator (a space), unions in parentheses (`AREAS((A1:B2,C3))`), references across
  sheets (`SUM(Gennaio:Marzo!B2)`), the spill range `A1#` and the implicit intersection `@`.
  `Expr` gains `Missing` and `BinaryOperator` gains `Range`, `Intersect` and `Union`.
- Spreadsheet formulas: functions of single values (`IF`, `IFERROR`, `ISNUMBER`, `LEN`, `LEFT`,
  `ABS`, ...) given a range or an array inside `SUM` or `SUMPRODUCT` are computed value by value,
  as in Excel 365, instead of giving `#VALUE!` or a single value.
- Spreadsheet formulas: `ADDRESS` writes R1C1 references when its fourth argument is FALSE and
  quotes a sheet name with spaces, so `INDIRECT` reads it back.
- Spreadsheet formulas: the dates before March 1900 have Excel's serials (`DATE(1900,1,1)` is 1,
  `DAY(60)` is 29), date functions and arithmetic read dates written as text
  (`YEAR("2024-01-31")`, `"2024-01-31"+1`), `TIMEVALUE` reads `6:00 PM`, and a text computed with
  is a number whenever `VALUE` reads one (`"50%"*2`, `"(3)"`).
- Spreadsheet formulas: `SUBTOTAL` leaves out the rows a filter hides, and from 101 also the rows
  hidden by hand; hiding or filtering rows computes such formulas again.
- Presentations: deleting a slide shows the notes of the slide now current in the speaker notes
  field, and leaving the field no longer writes the deleted slide's notes onto it.
- Presentations: `writePptx` and `writeOdp` find each picture's image by its `MediaItem.index`,
  not by its place in `media`, so a picture, a picture fill or a slide background whose index is
  not its place (shared slides, removed images) keeps its image instead of another or none.
- Presentations: a picture pasted from another presentation keeps its own image when the target
  holds a different image of the same size under the same index.
- Presentations: adding or deleting rows and columns of a table with merged cells keeps the
  merges whole: a row or column added inside a merge joins it, one deleted inside it shrinks it,
  and deleting the row or column a merge starts on moves the merge and its text to the next one,
  so no covered cell is left without its merge.
- Presentations: a table grows and shrinks with the columns and rows added or deleted from the
  toolbar, so its frame, selection box and the written `graphicFrame` match its grid.
- Presentations: a rounded rectangle written as a pptx reads back as a rounded rectangle, as a
  PowerPoint `roundRect` with the default corners does, instead of a fixed path.
- Presentations: rotations written to an odp read back exactly (359 degrees no longer becomes
  358.998).
- Presentations: in the slide show a click no longer leaves a slide whose transition does not
  advance on click; its effects still run on a click, and the keys still move on.
- Spreadsheet: a pending cut is called off by any other change of the workbook, and a copy is
  forgotten when its sheet moved, so a paste never moves or wipes the cells of another sheet or
  of the row now at the cut's old place.
- Spreadsheet: in a shared workbook, a sheet another client inserts, duplicates, moves or removes
  before the open one no longer switches the grid (and the typing) to another sheet.
- Spreadsheet: a read-only grid's autofilter menu no longer sorts or filters the workbook.
- Spreadsheet: the arrows, Tab, Enter, Page Up and Page Down pass over hidden rows and columns.
- Spreadsheet: deleting or hiding another sheet from its tab menu keeps the open sheet open.
- Spreadsheet: choosing whole columns or rows (headers, Ctrl+Space, Shift+Space) or the whole
  sheet again and again no longer grows the grid each time.
- Spreadsheet: closing the autofilter menu gives the keyboard back to the grid.
- Spreadsheet: a sheet name typed into its tab is kept when the field loses the focus.
- Spreadsheet: a paste lands at the top-left cell of the selection whatever way it was dragged,
  the pasted cells are chosen after, and a copied cell pasted on a range fills the whole range.
  A clipboard without plain text (a picture, files) no longer empties the active cell; an HTML
  table alone is pasted. A copy is still recognised after Windows turned its line ends into CRLF.
- Spreadsheet: a copy leaves out the rows a filter hides, as Excel does.
- Spreadsheet: a cut is pasted once; a second paste of its text brings nothing back.
- Spreadsheet: after typing into a cell the arrows write it and move (Excel's Enter mode), and
  while a formula is typed a click, a drag or an arrow puts the cells' reference in (point mode)
  instead of writing a lone `=`. Ctrl+Enter writes the entry into every chosen cell.
- Spreadsheet: Enter and Tab move the active cell inside a chosen range instead of losing it, an
  Enter after a run of Tabs goes back to the column the run started from, and the arrows and
  Enter leave a merged cell from its far side.
- Spreadsheet: a refused formula keeps its edit on its cell, Escape drops it (also once its field
  lost the focus), and the formula bar no longer shows its text on other cells. The reason is
  given in the grid's language ("Formula non valida al carattere 3: la formula finisce troppo
  presto") and floats over the grid instead of pushing it down.
- Spreadsheet: the name box takes a range (`B2:C4`) and puts the selection back after a name it
  cannot read.
- Spreadsheet: a drag across column or row headers chooses them all, Shift+click on a header
  reaches from the active cell, the corner chooses the whole sheet, and a frozen sheet draws each
  header once.
- Spreadsheet: the edges of the headers are grabbed over 8 pixels, so a drag resizes instead of
  choosing a column or a row.
- Spreadsheet: the list arrow of a cell is drawn inside its right edge instead of over the next
  column, and the tab colour entries show their colour.
- Spreadsheet: a long text runs on over the empty cells to its right, as in Excel.
- Spreadsheet: a drag of the fill handle follows the pointer once a frame and ends wherever the
  pointer is let go (over another pane or outside the page), and rows and columns are measured
  without walking every size of their own, so a sheet whose rows all have a height of their own
  no longer freezes the page during the drag or leaves the fill undone.
- Spreadsheet, shared: undoing a sheet removal after another client moved a sheet puts the
  formulas back on the sheets that held them instead of overwriting the restored sheet.
- Spreadsheet, shared: moving a sheet to the end while another client removes the last sheet is
  no longer lost, and undoing such a move no longer throws `there is no sheet N`.
- Spreadsheet, shared: rows or columns an undo puts back are no longer lost when another client
  removed and restored a sheet before them.
- Spreadsheet, shared: undoing a sheet removal after another client renamed or removed a sheet
  its formulas read restores those formulas with the new name (or `#REF!`), as for every other
  formula. `restoreSheet` operations may carry `sheetRenames`.
- Spreadsheet, shared: undoing the removal of the only sheet shown hides again the sheet the
  removal had to show.

## 0.19.0

### Added

- React: one shared context menu, exported from the package: `ContextMenu` (entries with
  shortcuts, hints, toggles, a destructive look and one level of submenus; arrows, Home, End,
  typeahead, Enter, Space, Escape and Tab; kept inside the window), `useContextMenu` (right click,
  a finger resting 500 ms within 8 pixels, Shift+F10 and the Menu key; in text surfaces Ctrl or
  Shift with a right click keeps the browser's menu for spelling), `pasteMenuItem`,
  `readClipboard` and `canReadClipboard` for Paste from a menu, and the generic labels
  `ITALIAN_CONTEXT_MENU_LABELS` and `ENGLISH_CONTEXT_MENU_LABELS`. Every editor's menus are built
  on it. Shortcut hints are written once as on Windows (`Ctrl+Shift+V`) and drawn with the Mac
  symbols on Apple devices (`⇧⌘V`); `pasteUnavailable` is a function of the paste keys, so its
  hint names `⌘V` there, and `deleteKey` names the key that deletes (`Canc`, `Del`, `⌫` on a
  Mac).
- Spreadsheet engine: `duplicateSheet(sheet, name)` copies a sheet just after it (cells, looks,
  rules, comments, charts, pictures, pivot tables and its names) and returns the copy's index,
  `moveSheet(from, to)` moves a sheet, `setSheetHidden(sheet, hidden)` hides or shows its tab
  (one sheet always shown, `LAST_SHEET` otherwise) and `setSheetTabColor(sheet, color)` colours it
  (`#RRGGBB` or `null`). Hidden sheets and tab colours are read from and written to xlsx and ods,
  and `sheets()` gives each sheet's `hidden` and `tabColor`. In Node, in the browser and in a
  shared workbook, where the four are new mutators with their undo: a room that checks the
  operations it accepts must allow `duplicateSheet(number, string)`, `moveSheet(number, number)`,
  `setSheetHidden(number, boolean)` and `setSheetTabColor(number, string | null)`.
  `movedSheetIndex(index, from, to)`, exported from `@relybytes/rely-office-react/collab`, gives
  where a sheet index lands once another sheet moved.
- Spreadsheet: the cell menu gains Cut, Copy, Paste, Paste values only, Paste formats only, Clear
  contents, Clear formatting, Merge, Unmerge, Sort range, Create or Remove a filter, Insert comment,
  Insert chart and Define named range; the row and column menus start with Cut, Copy and Paste and
  the column menu creates a filter; a sheet tab has a menu (rename, insert, duplicate, delete, move
  left and right, hide, unhide, tab colour) and a chart on the grid one too (edit, delete). A grid
  that cannot be changed opens Copy and Select all. New labels: `cut`, `copy`, `paste`,
  `pasteValuesOnly`, `pasteFormatsOnly`, `pasteUnavailable`, `pasteFormatsUnavailable`, `deleteKey`,
  `selectAll`, `clearContents`, `clearFormatting`, `sortRangeAscending`, `sortRangeDescending`,
  `createFilter`, `removeFilter`, `insertComment`, `defineNamedRange`, `sheetMenu`,
  `renameSheetEntry`, `insertSheet`, `duplicateSheet`, `deleteSheet`, `moveSheetLeft`,
  `moveSheetRight`, `hideSheet`, `unhideSheet`, `tabColour`, `noTabColour`, `tabColours`,
  `copyOfSheet(name, number)`, `chartMenu`, `editChart`, `deleteChart`.
- Documents: a context menu on the page (Cut, Copy, Paste, Paste as plain text, Select all, the
  format painter, Clear formatting, Insert link, Add comment), with Open, Copy address, Edit and
  Remove on a link, rows, columns, merge, split and delete on a table, and Cut, Copy, Edit alt text
  and Delete on an image; Copy and Select all when the document cannot be changed. New labels:
  `contextMenu`, `cut`, `copy`, `paste`, `pastePlainText`, `pasteUnavailable`, `deleteKey`,
  `selectAll`, `insertLink`, `editLink`, `openLink`, `copyLinkAddress`, `insertRowAbove`,
  `insertRowBelow`, `insertColumnLeft`, `insertColumnRight`, `deleteImage`, `editAltText`,
  `altText`, `apply`, `cancel`.
- Presentations: context menus on a slide thumbnail (new, duplicate, delete, move up and down,
  hide in the show), on the shapes (cut, copy, paste, duplicate, delete, forward, backward, to the
  front, to the back, edit text), on the empty slide (paste, select all, text box, rectangle,
  ellipse) and on the text being written (cut, copy, paste, select all). New labels: `slideMenu`,
  `shapeMenu`, `canvasMenu`, `textMenu`, `bringToFront`, `sendToBack`, `editText`, `selectAll`,
  `pasteUnavailable`, `deleteKey`; new export `withShapeAtEdge`.
- Text files: a context menu with Cut, Copy, Paste and Select all, steps of the editor's own undo.
  New labels: `contextMenu`, `cut`, `copy`, `paste`, `pasteUnavailable`, `selectAll`.
- Whiteboard: the canvas menu inserts a shape, a text or a frame where it opened (Insert here). New
  label: `insertHere`.
- React: `writeClipboardText` and the text actions of a menu, `cutText`, `copyText`, `pasteText`,
  `selectAllText` and `chosenText`, for a text area, an input or an editable element.
- React: `onSaveShortcut` on `DocumentEditor`, `SheetGrid`, `SlideEditor`, `TextEditor` and
  `WhiteboardEditor`, called on Ctrl+S (Cmd+S) anywhere in the editor so the host saves. The
  browser's "Save page as" never opens from an editor, and Ctrl+D (bookmark) and Ctrl+R (reload)
  never reach the browser either. The keys of every editor are listed in
  `docs/keyboard-shortcuts.md`.
- Spreadsheet engine: `SheetDocument.moveRange(sheet, window, targetSheet, row, column)` moves a
  range as a cut and paste does, as one undo step, in Node, in the browser and in a shared
  workbook. The cells go with their looks, comments, and the merges, conditional formats and
  validations that lie all inside the range; the source is left empty. Every formula keeps
  reading the cells it read: a moved formula names the source sheet for the cells that stayed
  when it lands on another sheet, and the references of the workbook to the moved cells follow
  them. In a shared workbook it is a new mutator: a room that checks the operations it accepts
  must allow `moveRange(number, CellWindow, number, number, number)`
  (sheet, source window, target sheet, row, column).
- Spreadsheet: Ctrl+A chooses the used range, then the whole sheet; Ctrl+Arrow jumps to the edge
  of the data; Home, Ctrl+Home, Ctrl+End, Page Up and Page Down move; a copied or cut range is
  framed by a dashed line until Escape or its paste.
- Documents: an image file pasted or dropped without HTML (a screenshot, a file from the file
  manager) goes in as an image of the document; Shift+Enter in the find box goes to the previous
  match; Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z undo and redo on a Mac as Cmd does.
- Presentations: the slide list answers the arrows, Home, End, Delete, Ctrl+D, Enter and Escape;
  Page Up and Page Down change slide from the canvas.
- Whiteboard: F2 edits the text of the selected object, as Enter does; the shortcuts dialog lists
  F2 and Ctrl+S.
- Text files: Escape and then Tab leave the editor, so the keyboard is never trapped in it.

### Changed

- Spreadsheet and whiteboard context menus: disabled entries are announced and skipped by the
  keys (`aria-disabled`), typed letters jump to an entry, Space runs one, and the whiteboard's menu
  is placed in the window (`position: fixed`) instead of inside the canvas. Its Paste and Paste
  here are disabled, with the new label `pasteUnavailable`, when the board has no copy of its own
  and the browser cannot read the clipboard. The menu items' class names are now
  `rely-context-menu-*`; the menus keep `rely-sheet-context-menu` and `rely-board-menu` as extra
  classes.
- React: the toolbars and panel buttons of the document, spreadsheet, presentation and
  whiteboard editors draw bundled SVG line icons (24 unit grid, `currentColor`, `aria-hidden`)
  instead of text symbols such as `↶`, `A↓`, `⊞`, `▾` and `×`, which took their size and weight
  from the system's fonts and looked squashed and uneven; Bold, Italic, Underline and
  Strikethrough are drawn too. Toolbar buttons are squares of the new custom property
  `--rely-tool-size` (28 pixels, 32 under a finger) with the icon centred at 16 pixels; buttons
  with words grow to fit them. Names, tooltips and `aria-pressed` are unchanged. The menus' check
  marks and submenu arrows use the same icons.
- React: the find bar's previous and next buttons, the slide effects panel's move and remove
  buttons, the remove button of a sheet comment reply and the border menu's placement buttons
  are squares like the other icon buttons, and the document's line spacing select shows "Line
  spacing" instead of the `↕` symbol while no spacing is set.

### Fixed

- Spreadsheet: a cut and a paste inside the workbook move the cells instead of pasting blanks: the
  cut takes nothing away until its paste. Escape takes the copy frame away, calls off a cut and
  shrinks the selection.
- Spreadsheet: AltGr characters (`@`, `#`, `€` on an Italian keyboard) start a cell edit, and
  Ctrl+Alt is no longer read as Ctrl.
- Spreadsheet: Ctrl+C and Ctrl+X in the cell editor copy and cut the text chosen there instead of
  the cell; Ctrl+C and Ctrl+X still copy when the browser sends no copy event (Safari).
- Spreadsheet: Ctrl+D on one row and Ctrl+R on one column fill from the cell above or to the left
  instead of opening the bookmark dialog or reloading the page.
- Documents: an image pasted from a page is one undo step with its paste, however long its fetch
  takes.
- Documents: with track changes and collaboration on, another client's change, a shared undo or
  redo and the seed of the shared document are no longer recorded as new tracked changes.
- Presentations: the toolbar's Copy and Cut write the system clipboard too, so Ctrl+V after them
  pastes the shapes instead of an older text.
- Presentations: during the slide show the editing keys and the clipboard no longer change the
  presentation; Escape leaves the text or table cell being written; a shape inserted from the
  toolbar takes the keys at once; a focused select keeps its own keys; a read-only presentation
  keeps Ctrl+A from choosing the whole page.
- Text files: Ctrl+Z and Ctrl+Y undo and redo the typing and the tabs reliably, alone (a history of
  the editor's own) and in a shared text (a Yjs undo manager over this client's edits).
- Whiteboard: AltGr characters typed on a selected note, shape or text write into it; Ctrl+C and
  Ctrl+X copy when the browser sends no copy event, and the paste of that copy's text pastes the
  objects.

## 0.18.1

### Fixed

- Spreadsheet: a cell with a list validation opens its choices again. The active cell of an
  editable grid shows an arrow by its right edge (in frozen panes too); a click on it, or Alt+Down,
  opens every item of the list whatever the cell holds, the current one checked, moved through
  with the arrow keys, Home, End and typing, chosen with Enter or a click (one undo step, through
  the same path as typing), closed with Escape. A rule allowing blanks adds an "(Empty)" choice.
  The cell editor no longer uses a browser `datalist`, which filtered the items by the text in
  the cell and so offered nothing else on a filled cell. A read-only grid shows no arrow.
- Spreadsheet list choices: the arrow sits just outside the cell's right edge, so it no longer
  covers right-aligned values, the cell editor or an autofilter button, and has a 24 pixel hit
  area; a right click on it opens the cell's menu. The current value is checked whatever its
  case. A scroll of the grid or the page, or a resize, closes the list and gives the focus back to
  the grid; the wheel at the end of the list no longer scrolls the page. The pointer moves the
  focus, so one row only is marked, with a stronger indicator; a space typed while searching is
  part of the search.
- New labels: `validationChoices`, `validationClear`.

## 0.18.0

### Added

- Whiteboard: the connector tool draws by two clicks as well as by a drag, and stays on after each
  connector until Esc or V; Esc or a right click drops a connector being drawn; C pressed again
  changes the route of the next connectors (elbow, straight, curved), named in a hint under the
  toolbar.
- Whiteboard: new connectors take the route, outline and arrows last chosen in the properties.
  The properties of connectors gain a Label field (200 characters), Reverse direction, and the
  route as three icon buttons.
- Whiteboard: an accent outline on the object under the pointer (drawn in its own overlay layer, so
  a board of 1,000 objects is not drawn again), the `move` cursor over the selection and `pointer`
  over connectors; larger handles, and 20 pixel targets on touch screens.
- Whiteboard: Shift+2, the zoom menu and the new handle method `zoomToSelection()` zoom to the
  selection.
- New labels: `zoomToSelection`, `strokeStyle`, `reverse`, `connectorHint(route)`.
- Whiteboard: connection dots on a selected note, shape, text or image (and on one the pointer
  rests on for 400 ms): a drag from a dot draws a connector, a click adds the next object on that
  side, connected by an elbow arrow, as one undo step. Dragged to empty space, a dot adds a
  connected copy where it is dropped. Ctrl+Arrow does the same from the keyboard, Alt+Arrow walks
  along the connectors.
- Whiteboard: a connector being drawn shows its real route, the target's outline and its four
  sides; an end within 12 pixels of a side snaps to it, an end on the body binds to the centre
  (the line leaves the side facing the other end), Alt fixes the nearest side, Ctrl leaves the end
  free.
- Whiteboard: the shape button keeps the last geometry and its caret opens a menu of all five, from
  which a shape is inserted with a click or dragged onto the canvas; R and O choose the rectangle
  and the ellipse; new shapes have a light fill.
- Whiteboard: Q, a padlock button or a double click on a tool locks a creation tool.
- Whiteboard: typing on a selected note, shape or text starts editing it; Tab while typing in a
  note makes the next note, Ctrl+Enter the next connected shape; a paste lands at the pointer
  without a room too. The `singleKeyShortcuts` prop turns the one-character shortcuts off.
- Whiteboard: frames are containers: a press inside one is empty space (a marquee, or a note that
  joins the frame on a double click), and a frame drawn, resized or dropped around objects takes
  them in; a frame lights up as the target of a drag.
- Whiteboard: files and text dropped on the canvas are inserted at the drop point
  ("Rilascia per inserire"); the `onExternalDrop` prop lets the host claim a drop. The handle gains
  `insertImage(bytes, { at, altText })`, `insertObjects(objects, { at })`, `viewportCenter()`,
  `pointer()` and `openQuickInsert()`, each insertion one undo step and one change for the peers.
- Whiteboard: the quick insert palette (Ctrl+/) searches notes, shapes, text, frame, the connector
  tool, images, emoji stickers (a text of size 64) and the host's `insertItems`, in Italian and
  English, the recently used first.
- New exports: `BOARD_EMOJI`, `newEmoji`, and the types `WhiteboardInsertItem`,
  `WhiteboardInsertContext`, `WhiteboardInsertOptions`, `WhiteboardInsertResult`,
  `WhiteboardInsertRefusal`, `BoardEmojiName`.
- New labels: `sides`, `connectionDot(side)`, `connectorModifiers`, `shapeMenu`, `lockTool`,
  `toolLockedHint(tool)`, `dropHint`, `quickInsert`, `quickInsertPlaceholder`, `quickInsertEmpty`,
  `noteOf(color)`, `imageFromComputer`, `emoji`, `emojiNames`; new entries in `shortcutList`.
- Whiteboard: moved and resized objects snap to the edges and centres of the objects in view,
  within 6 pixels, with accent guide lines; Alt turns snapping off, and a grid button ("Aggancia
  alla griglia") adds the 24 unit grid. Shift keeps the proportions on a resize (an image always
  keeps them) and turns in steps of 15 degrees.
- Whiteboard: Alt and a drag moves a copy, connectors between the copies kept; several selected
  objects get a box with eight handles that resizes them together; align (left, centre, right,
  top, middle, bottom, also Ctrl+Shift+Arrow) and distribute (horizontally, vertically); Ctrl+] and
  Ctrl+[ bring forward and send backward, with Shift to the front and the back. Each is one undo
  step and one change for the peers, with the connectors routed again.
- Whiteboard: a context menu on a right click, a 500 ms long press, Shift+F10 or the Menu key: cut,
  copy, paste, duplicate, the drawing order, connect, edit the text, the alternative text, delete
  on an object; paste here, add a note here, select all, fit on the canvas. Keyboard operable,
  each entry with its shortcut.
- Whiteboard: the properties float above the selection (below it near the top edge), 48 pixels
  clear of it, hidden during drags, reached with Tab from the selection or Alt+F10; mixed shapes
  and connectors share the outline colour, strokes get a width from 1 to 32.
- Whiteboard: bundled SVG icons replace the Unicode symbols of the toolbars; a one-line hint names
  what the active tool does, and can be hidden; an empty board shows a welcome with its first
  actions (never when viewing).
- Whiteboard: a polite live region announces the selection, its place in the Tab order and its
  connections; Alt+Arrow on a connector selects the object at its start or end; a focus ring on
  the selection while the canvas has the keyboard; the shortcuts dialog has preferences for the
  single-key shortcuts, connectors in the Tab order and the hints, kept per viewer in
  `localStorage`.
- `SharedBoard.reorder(ids, step)` also takes `forward` and `backward`.
- The handle gains `element()` (the element to put in full screen, `toolbarEnd` included),
  `align(alignment)`, `distribute(distribution)` and `reorder(step)`.
- New exports: `BoardIcon`, `alignOffsets`, `distributeOffsets`, `steppedOrder`, `BOARD_ALIGNMENTS`,
  `snapMove`, `snapAngle`, and the types `BoardAlignment`, `BoardDistribution`, `BoardOrderStep`,
  `BoardIconName`, `BoardToolName`, `SnapLines`, `SnapResult`.
- New labels: `snapToGrid`, `align`, `alignments`, `distributions`, `bringForward`,
  `sendBackward`, `contextMenu`, `cut`, `copy`, `paste`, `pasteHere`, `addNoteHere`, `selectAll`,
  `editText`, `editAltText`, `selectionToolbar`, `toolHints`, `hideHints`, `welcomeTitle`,
  `addNote`, `announceObject(kind, text, position, total)`, `connectedTo(names)`,
  `announceMany(count)`, `connectorBetween(from, to)`, `freeEnd`, `preferences`,
  `singleKeyShortcutsOption`, `connectorsInTabOrder`, `toolHintsOption`, `keys`; new entries in
  `shortcutList`; `emptyHint` reads "Doppio clic per una nota · Ctrl+/ per inserire · ? per le
  scorciatoie".

### Changed

- Elbow connectors go around the two objects they join instead of through them, and a connector
  to an object's centre leaves from the side facing the other end, switching at 45 degrees. A
  route keeps at most five segments, enters its target from outside along the side's normal, and
  two close objects share the gap between them. Straight and curved routes are unchanged, and the
  format is too: routes are stored, so a peer on an earlier version may draw an older route until
  it next moves an end. `RouteEnd` gains `object` (a new `RouteObject`), the object an end is
  attached to.

### Fixed

- Whiteboard: a connector started or ended in empty space inside a frame no longer binds to the
  frame; a frame binds only by its title or within 8 pixels of its outline.
- Whiteboard: a connector dragged or nudged alone lets go of its bound ends instead of drawing away
  from them; an endpoint can no longer be dropped on the object at the other end.
- Whiteboard: the label editor opens on the label, at the middle of the route.
- Whiteboard: outline changes on several objects keep each one's other fields; the arrow toggles
  turn the arrow on for all unless all have it; a change of route is its own undo step.
- Whiteboard: a connector is taken within 6 pixels of its line at any zoom; ellipses, diamonds and
  triangles by their outline, not their box.
- Whiteboard: a text object left empty leaves nothing behind; a dragged text box keeps its height
  as a minimum and grows with the text.
- Whiteboard: Ctrl and the wheel, or a pinch, no longer zoom the page; Space no longer sticks after
  the window loses focus; the zoom menu shows the current zoom as its label. Unreachable code for
  the N key and the image tool is gone.
- Whiteboard: Enter or Space on a button of a toolbar works the button instead of editing the
  selected object's text; copy, cut and paste in a field of the properties are the field's own.
- Whiteboard: a quick create from a text no longer leaves an arrow pointing at nothing when the
  copy is left empty: the copy and its arrow reach the board with the copy's first character.
- Whiteboard: an undo after an emptied text was removed brings back its text, never an empty
  invisible object.
- Whiteboard: typing into the selection works with the select tool only, so C (route) and Q (lock)
  no longer overwrite the text of a note selected under the connector or a locked creation tool;
  with the single-key shortcuts off, typing no longer edits the selection and Shift+1 and Shift+2
  no longer act.
- Whiteboard: the pointer is forgotten when it leaves the board or the window loses focus, so the
  palette, a paste and `handle.pointer()` fall back to the selection or the middle of the view;
  a paste after a scroll under a still pointer lands under it.
- Whiteboard: the context menu's Paste matches Ctrl+V (text copied elsewhere since the last board
  copy is pasted as text), and each editor keeps its own copy.
- Whiteboard: Tab from the selection reaches its floating toolbar (one stop, arrows inside, Tab on
  to the next object, Shift+Tab or Esc back to the canvas).
- Whiteboard: a double click on a connection dot makes one object, not a stray note in the gap or
  a label editor on the new arrow.
- Whiteboard: the click of the connector's click-click mode is measured in screen pixels, the same
  at any zoom.
- Whiteboard: images dropped together, or inserted by the host several at once, no longer push a
  board past 1,000 objects.
- Whiteboard: on the Italian layout Ctrl with the `-` and `+` keys is the browser's page zoom again,
  not the palette and the drawing order.
- Whiteboard: the live region announces a selection once, not again for each character typed in
  it or each change of a peer.
- Whiteboard: Esc closes the shortcuts dialog from its options, Tab stays inside it, and closing it
  gives the keyboard back to the canvas; the shape menu gives it back to its caret, and the
  palette leaves it where the person moved it.

### Known gaps

- Whiteboard: the NVDA smoke test of the accessibility pass (the selection announced) has not been
  run yet; it is due before the release.

## 0.17.1

### Fixed

- Dragging the fill handle from a text whose number follows a non-ASCII character (`Tavolo n°3`,
  `Città2`, `Ospite €5`, a non-breaking space pasted from Excel or Word) panicked in
  `fill_range`, which trapped the WebAssembly module and crashed the page hosting `SheetGrid`
  ("attempted to take ownership of Rust value while it was borrowed" from `free()`). The text now
  counts on.
- A trap of the spreadsheet engine no longer takes down the host page: the browser
  `SheetDocument` throws a `SheetEngineError` (code `ENGINE_FAILURE`) from then on and its
  `free()` never throws; `SheetGrid` shows `engineFailed` in place of the workbook and calls the
  new `onEngineError` prop; `SheetCollaboration` sends nothing, stops following the room, calls
  `onReload` and exposes the error as `failure`. New exports: `SheetEngineError` and
  `toSheetEngineError`.
- `SheetGrid` ran the fill of the fill handle inside a React state updater, which React may call
  twice; it now runs once, in the mouseup handler.
- After a trap, a host that gives `SheetGrid` a new workbook at once (inside `onEngineError`)
  sees it drawn: the engine boundary starts afresh for each workbook. Errors thrown by the host's
  `onReload` or change listeners while `SheetCollaboration` handles a trap no longer escape it.

## 0.17.0

### Added

- Rows and columns move: `move_rows(sheet, from, count, to)` and `move_columns` in
  `rely-office-sheet` (a `Shift::MoveRows` permutation: cells, looks, sizes, merges, rules,
  validations, the filter, comments, pivot tables and drawing anchors follow their rows, and every
  formula, rule, name and chart range follows the cells it names, a range whose ends cross put
  back in order), refused when it would split a merged range; `moveRows` and `moveColumns` on the
  `SheetDocument` of both npm packages.
- `set_rows_hidden`, `set_columns_hidden`, `set_row_heights` and `set_column_widths`, a band of
  rows or columns hidden, shown again or sized in one step (`setRowsHidden`, `setColumnsHidden`,
  `setRowHeights`, `setColumnWidths`); hidden rows and columns are kept as size 0, which an xlsx
  and an ods write as hidden.
- `copy_styles`, the format painter: a target takes the styles and number formats of a source
  repeated over it, never its content (`copyStyles(sheet, source, targetSheet, target)`).
- `SheetGrid`: menus on the row and column headers and on the cells (right click, Shift+F10 or the
  context menu key, Shift+Space and Ctrl+Space to choose rows and columns) to insert, delete,
  clear, hide and show, resize (in pixels or fitted to the data), move, freeze and, for a column,
  sort the sheet; selected headers dragged elsewhere move their rows or columns; markers on the
  headers show hidden runs again; a format painter button ("Copia formato", "Paint format"),
  kept on by a double click. New labels in `SheetGridLabels`.
- Shared spreadsheets carry the new calls as operations (`SHEET_MUTATORS`): a move is moved past
  and moves the others' edits, formulas included, and each new action is undone by its author.
- A format painter in `DocumentEditor`: a toolbar button (Paint format, Copia formato) copies the
  text marks and the paragraph formatting of the selection and paints them on the next selection,
  once with a click or until Escape with a double click, with a brush cursor; Ctrl+Shift+C and
  Ctrl+Shift+V copy and paste a formatting as in Word. Painting is one undo step and is shared in
  a collaboration. `RelyFormatPainter` (in `createRelyDocumentExtensions`), its commands
  `copyFormat`, `pasteFormat` and `stopFormatPainter`, `readFormat`, `applyFormat`,
  `formatPainterKey`, `formatPainterState` and the label `formatPainter`.

### Changed

- `SheetGrid` draws a column of width 0 as hidden, where it drew it 5 pixels wide.
- `DocumentEditorLabels` has a new field, `formatPainter`: a host that builds a full set of labels
  of its own adds it.

## 0.16.0

### Changed

- A board holds at most 1,000 objects instead of 5,000 (`limits::MAX_OBJECTS`, the JSON Schema's
  `maxItems`, `boardGeometry().maxObjects` and `WhiteboardEditor`): a board stays light to draw,
  to sync in one frame and to keep resident on a server. Reading a board drops the objects past
  the limit and reports them, as it did past 5,000.

### Added

- Noto Emoji (SIL Open Font License 1.1) in `fonts/` and in the Node package: the board render
  names it after each text's face, so an emoji in a note is drawn in one colour in a PNG, SVG or
  PDF instead of a missing glyph. `bundled_font_families` lists it.

## 0.15.0

### Added

- The Rely Board format (`.rboard`, `application/vnd.relybytes.board+zip`) in `rely-office-core`,
  specified in `docs/board-format.md`: `read_board` reads a board strictly, `write_board` writes
  one from a live room's JSON and reports what it dropped or adjusted, `detect_format` recognises
  it as `DocumentFormat::Board`, and `extract_text` gives its text in reading order. New error
  codes `INVALID_BOARD` and `UNSUPPORTED_VERSION`; a new `board` fuzz target.
- The JSON Schema of a board's `board.json` (`schemas/board-1.schema.json`) and a board corpus
  (`corpus/boards`) checked against the library.
- The shared geometry of boards, `board::geometry`: anchors, straight, elbow and curved connector
  routes, text broken and fitted with the bundled Liberation fonts' widths, stroke
  simplification and object extents, so the editor, the render and the server's writes compute
  the same shapes. The `board` fuzz target lays out and routes every board it writes.
- Boards in both npm packages: `readBoard`, `writeBoard`, `normaliseBoard`, `boardText` and the
  shared geometry (`layoutBoardText`, `routeBoardConnector`, `rerouteBoard`, `boardAnchorPoint`,
  `nearestBoardAnchor`, `simplifyBoardStroke`, `boardStrokeBounds`, `boardTextHeight`,
  `boardObjectExtent`, `boardExtent`, `boardGeometry`), typed in `model.d.ts`; `normalise_board`
  in the core.
- Boards drawn to PDF, PNG and SVG: `render_board` in `rely-office-render` and `renderBoard` in
  the backend package, for the whole board, one frame, or every frame on a page of its own; `render`
  previews a `.rboard` as one page fitted to its objects.
- `WhiteboardEditor` in `@relybytes/rely-office-react`: notes, shapes, text, connectors, freehand
  strokes, images and frames on an infinite canvas, with keyboard paths, a contents list, a view
  mode for phones, and Italian and English labels. `SharedBoard` in `/collab` and the collaboration
  kind `whiteboard`: the board edited together over Yjs, with presence, per-person undo, a vote and
  a shared timer.

### Changed

- `OfficeError` and `DocumentFormat` have new variants: a caller that matches every variant needs
  an arm for them.
- `CollabKind` has a new value, `whiteboard`: a host that switches over every kind handles it, and
  a server that checks a room's content knows its shared types (`BOARD_SHARED_TYPES`).

### Security

- `calamine` 0.39.0 (RUSTSEC-2026-0628): its `.xls`, `.xlsb` and `.ods` readers could panic or
  allocate without bound on a crafted file. calamine now rejects some malformed files it used to
  read, so a broken workbook that opened before may now be refused as unreadable.
- `url` 2.5.9 (RUSTSEC-2026-0592): `Url::origin()` overflowed the stack on nested `blob:` URLs.
- `pin-project-lite` 0.2.19, replacing the yanked 0.2.17.

### Fixed

- `rely-office-core` builds again with `html5gum` 0.9.2, which added a processing-instruction
  token: the HTML reader ignores it like a comment. The fuzz targets failed to compile since then.
- A formula with a name made only of the `_xlpm.` prefix, or of the prefix and a word that reads
  as something else (`_xlpm.A1`, `_xlpm.TRUE`), keeps the prefix: it used to print back to a
  formula that no longer parsed or meant something else. Found by the `formula` fuzz target.
- A formula calling a function whose name grows in bytes in capitals (`և` becomes `ԵՒ`) no
  longer panics while reading the function's `_xlfn.` prefix. Found by the `formula` fuzz target.

## 0.14.0

### Changed

- `CollabStatus` has a new value, `refused`: a host that switches over every status handles it.
- `openSheet` and `createSheet` of `@relybytes/rely-office-react` open a workbook for editing with
  a limit of 1,000,000 cells with content (`maxEditableCells`, `DEFAULT_MAX_EDITABLE_CELLS`): a
  larger workbook is not opened, and `openSheet` throws a `WorkbookTooLargeToEditError` (code
  `WORKBOOK_TOO_LARGE_TO_EDIT`, with `cellCount` and `limit`) so the host offers its download and
  PDF preview; an open workbook refuses an edit that would grow it past the limit with the same
  error, and the grid shows `labels.tooLargeToEdit`. `maxEditableCells: null` keeps the previous
  behaviour, the engine's 2,000,000 cells alone. Rendering, `extractText`, `readSheets`,
  `readDocumentTree` and the backend package have no such limit.
- `CollabSession` no longer starts its reconnection waits again as soon as a socket opens, only
  once a connection has stayed up `stableAfter` (5 seconds by default) after its welcome: a
  socket that the server closes right after it opens keeps backing off up to the last delay.
  Each wait is scaled by a random factor between 0.5 and 1.5 (`random` option).
- A refusal of a pivot table or chart change for the editable limit is shown in the grid's
  words (`labels.tooLargeToEdit`).
- `imageSource` of `DocumentEditor` must give the same string for the same item every time;
  a host without `isKnownMedia` in its own editor has every pasted image's media index dropped.

### Added

- A session whose socket the server closes with code 4422 (`CONTENT_REFUSED_CLOSE_CODE`), because
  it refused the content the client sent, stops reconnecting: its status becomes `refused`, it
  emits an `error` event `{ code: 'CONTENT_REFUSED', closeCode, reason }` (`CollabSessionError`),
  kept as `session.error`, and `connect()` does nothing after it. The host shows the document
  read-only with a message.
- `cellCount()`, `editableCellLimit()` and `setEditableCellLimit(limit)` on `SheetDocument`, in
  both packages, and `Workbook::cell_count`, `editable_cells`, `set_editable_cells` with
  `EditError::TooLargeToEdit` in `rely-office-sheet`; the error codes `WORKBOOK_TOO_LARGE_TO_EDIT`,
  `INVALID_COMMENT` and `INVALID_PIVOT` in `ErrorCode`; `WorkbookTooLargeToEditError`,
  `EditableSheetOptions` and the `tooLargeToEdit` label of the grid, in English and Italian.
- `RelyPastedImages`, `fetchPastedImage`, `isAllowedImageDataUrl`, `PASTED_IMAGE_TYPES`,
  `MAX_PASTED_IMAGE_BYTES`, `MAX_PASTED_TOTAL_BYTES`, `MAX_PASTED_IMAGES`,
  `PASTED_IMAGE_CONCURRENCY`, `bytesDataUrl`, `safeCssColor`, `safeCssFontSize`,
  `safeCssFontFamily` and `cleanAnchor`, and the `pastedImages` option of
  `createRelyDocumentExtensions` (`adopt`, `isKnownMedia`, `maxBytes`, `maxTotalBytes`,
  `maxImages`, `fetch`).

### Fixed

- An image pasted, dropped or inserted from HTML into the document editor kept its external
  source, which a shared room deletes, so the image vanished. It is now taken out at once, its
  bytes fetched (CORS, no credentials, at most 10 MB) and, when they are PNG, JPEG, GIF or WebP,
  passed through `onImageFile` and inserted as an image of the document; otherwise its
  alternative text is left. An external source is never kept.
- An `<img>` without `data-media` was read as the document's first image (`media` 0), so a
  pasted image was saved as a copy of that one. An `<img>` with a `data-media` (from a web page
  or another document) is no longer trusted either: unless it is this document's own image, shown
  with that item's source, it is adopted as a new image and never keeps its source.
- One paste fetches at most 50 images, four at a time and 40 MB in all; `http:` images only from
  the page's own origin; a `data:` image is decoded in place and kept only when its bytes prove
  an allowed type within the size cap.
- The colour, font size, font family and highlight of pasted HTML keep only plain values;
  `var()`, `calc()`, `url()`, `;` and other functions are dropped, and a hex colour has 3, 4, 6
  or 8 digits. The `data-anchor` of a pasted image is checked as the docx and odt writers check it (whole
  EMU within 224 inches, an outline of 16 bands a side), so a pasted anchor can no longer make a
  document, shared or not, fail to save.
- A copy of a range over cells that already have content counted them twice against the cell cap,
  and a pivot table or a sheet put back was not counted at all.

## 0.13.0

### Changed

- The document editor keeps the page at the width of the document's page, so its lines break
  where the file's do: an editor narrower than the page scrolls it sideways instead of narrowing
  it, and only under 720 pixels does the text follow the screen. The panel of comments, notes and
  headers no longer takes a fixed width beside the page: a rail of buttons at the right edge, each
  with how many items it holds, opens it one tab at a time, beside the page when both fit at full
  width and over the canvas otherwise (Escape or its close button closes it). A document that
  comes with comments or notes opens the panel beside the page; adding a comment or a footnote
  opens it on them.
- The page's own header and footer are edited on the page, over and under the text, with a hint
  when they are empty; the panel keeps the others (a first or even page's, an earlier section's),
  reached also from a button under the page header. `sidePanel={false}` hides the rail and the
  header and footer on the page as well.
- Comments in the text and in the panel take their tint from the new `--rely-comment` custom
  property over `--rely-surface`, so they read in a dark theme; they were a fixed light yellow.

### Added

- Labels `addHeader`, `addFooter`, `otherHeaders`, `headersOnPage`, `sidePanel`, `closePanel`,
  `noComments` and `noNotes`, in English and Italian.

## 0.12.1

### Fixed

- A table laid out as PDF or as a picture draws its double borders as two lines and the gap
  between them, as Word does, on rows of any height and in either direction; they were a single
  line twice as wide.
- An edge two table cells share is decided once for both, as Word decides it: a cell's own
  border wins over the table's inside line, and between two own borders the heavier, its width
  times the number of its style (single 1, double 3, dotted 4, dashed 5). A cell's own bottom
  border was lost to the next row's inside line, and a solid line could take the dash of a
  dotted line beside it; every stroke now names its dash, sheets included.

### Security

- `calamine` 0.38.0 (RUSTSEC-2026-0436): its CFB/OLE2 reader could panic or allocate without
  bound on a malformed `.xls`.
- `pulldown-cmark` 0.13.6 (RUSTSEC-2026-0433): quadratic parsing of nested image wikilinks, an
  option rely-office does not enable.

## 0.12.0

### Added

- The looks of tables and paragraphs cross the JSON document tree, so a document read with
  `readDocumentTree`, edited and written with `writeDocx` keeps how its tables and boxed
  paragraphs look. A `table` carries `borders` (`top`, `left`, `bottom`, `right`, `insideH`,
  `insideV`) and `cellMarginsTwips` (`{ top, left, bottom, right }`) beside `columnWidthsTwips`; a
  cell its `fill`, `borders` and `verticalAlign` (`top`, `center`, `bottom`); a paragraph, a
  heading and a list item `borders` (with `between`) and `shading` in their `format`. A border
  line is `{ style, widthEighths?, color? }`: `none`, `single`, `double`, `dotted` or `dashed`,
  in eighths of a point from 2 to 96, colours as CSS colours (`#C00000`). They are read from a
  docx (a table's own lines over its table style's, a cell's own look over what the style's
  conditional formats give it, a paragraph's borders and shading as drawn, its style's included),
  from an odt (its cells' fills, borders, padding and vertical alignment, its paragraph styles'
  borders and background) and from a doc (its cells' fills, a bordered table's grid), and
  written back as `w:tblBorders`, `w:tblCellMar`, `w:shd`, `w:tcBorders`, `w:vAlign` and
  `w:pBdr`. What comes in is checked first: a colour that is not six hex digits is automatic, a
  width or a margin is brought within Word's limits, an unknown line style refuses the tree.
  The model of both packages gains `BorderLine`, `TableBorders`, `CellBorders`, `CellMargins` and
  `ParagraphBorders`.
- `DocumentEditor` keeps the looks: a table holds its lines and cell margins, a cell its fill,
  edges and vertical alignment, a paragraph's `format` its borders and shading, all drawn in the
  editor and given back by `getTree` and `saveDocx` as they came in, a cell whose text is edited
  included. A table, a row or a column made in the editor has none of its own. The extension and
  the table view that do it, `RelyTableLooks` and `RelyTableView`, are exported for a host that
  builds its own editor.
- `Borders::grid()` in `rely-office-core`: Word's Table Grid as a table's edges.

### Changed

- A table of the JSON tree that names its column widths, lines or cell margins is written with
  exactly those lines and no grid style, so a table without lines stays without; one that names
  none of them is still written with Word's grid. A tree read before 0.12.0 reads as it did.
- A Word 97-2003 table that draws borders carries them as Word's grid in its edges, so they
  cross the JSON tree.
- In the editor's stylesheet, a table whose lines the document names draws them instead of the
  editor's grey grid, with a faint dashed guide while editing; `--rely-cell-padding` sets the
  padding of a table's cells.

## 0.11.0

### Changed

- The React editors' licence: `@relybytes/rely-office-react` is licensed under the Apache License
  2.0 together with the additional term of `LICENSE-ATTRIBUTION`. The "Powered by RelyBytes
  S.r.l." line of `DocumentEditor`, `SheetGrid`, `SlideEditor` and `TextEditor` stays visible
  wherever an editor is shown; hiding it, `poweredBy={false}` included, needs the written
  permission of RelyBytes S.r.l. The package's `license` field reads
  `SEE LICENSE IN LICENSE-ATTRIBUTION` and its sources
  `SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution`. The Rust crates
  and `@relybytes/rely-office` stay under the Apache License 2.0 alone; 0.10.3 and earlier keep
  the licence they were published with.

## 0.10.3

### Added

- The editors credit their maker: `DocumentEditor`, `SheetGrid`, `SlideEditor` and `TextEditor`
  show a "Powered by RelyBytes S.r.l." line at their bottom left (`.rely-powered-by`). The new
  `poweredBy` prop, `true` by default, hides it once RelyBytes S.r.l. has agreed it with the host.

### Changed

- The READMEs and the npm descriptions present rely-office as an Office editor to embed in AI
  products: a model reads files as text, tables and a document tree, writes real docx, xlsx and
  pptx, and people review its work in the editors.

## 0.10.2

### Added

- A sheet kept whole and put back where it was: `Workbook::sheet_snapshot` and
  `Workbook::restore_sheet` (`SheetSnapshot`, at most 16 MB), `sheetSnapshot` and `restoreSheet`
  on the `SheetDocument` of both packages. The sheet travels as an xlsx of its own with the looks
  of its cells and the language of its pivot tables; parts another sheet took the names of since
  are renamed. `encode_base64` and `decode_base64` in `rely-office-core`.
- Editing a spreadsheet together, a sheet's removal is undone: the sheet comes back at its place
  with all it held, and the formulas, rules, validations, names and charts of the other sheets
  that named it are put back, guarded and moved past what the others did since
  (`restoreSheet`, `restoredSheet` on a `SheetOperation`). Redoing removes it again.
- `scripts/pivot-check.mjs` compares the pivot tables of a workbook with the ones LibreOffice
  builds from the same definitions.
- `decompress_mtx(bytes, max_bytes)` in `rely-office-core`: a MicroType Express font back as
  TrueType, as the W3C member submission of 2008 describes it, in safe Rust and capped at the size
  given. The faces a Word 97-2003 document embeds compressed are now read into `fontFiles` rather
  than counted in `fontsLeftOut`, so a doc converted to docx keeps them and its pages are drawn
  with them. A fuzz target, `mtx`, runs it every week.
- Three slide decks in the comparison with LibreOffice (quarterly results, an agenda with a table,
  a process drawn with shapes), written as Flat ODP and turned into pptx by LibreOffice: 17 of 17
  pages pass, the slides at 0.014 at most.
- Several values of a pivot table along the rows, Excel's `Σ Values` among the row fields:
  `values_axis` (`PivotValuesAxis`) and `values_position` on a `PivotTable`, `valuesAxis` and
  `valuesPosition` from JavaScript and in collaboration, and a "Values" control in the grid's pivot
  panel. Each group gets a row per value, a group over a field below the values a total row per
  value, and the grand total a row per value. They are written to and read from xlsx (the field
  `-2` among `rowFields`, `dataOnRows`, `dataPosition`) and ods (the data layout field among the
  row fields).

### Changed

- rely-office is licensed under the Apache License 2.0 from this release, with the attribution in
  `NOTICE` required of every distribution (section 4(d)): whoever ships rely-office or a product
  built on it shows "Office files powered by rely-office, by RelyBytes S.r.l." where the product
  lists the software it uses. Every source file carries `SPDX-License-Identifier: Apache-2.0`,
  except `geometry/enhanced_presets.rs`, generated from a LibreOffice table and kept under
  MPL-2.0. Releases before this one were published under the Mozilla Public License 2.0.
- A release publishes both npm packages to the public npm registry as well, with provenance, when
  the repository secret `NPM_TOKEN` is set; the packages lose their `publishConfig`, so each job
  of `release.yml` names its registry and one tarball goes to both.
- Several values of a pivot table along the columns sit at `values_position` among the column
  fields, as along the rows: outermost, the header shows each value over a block of the column
  labels; between two fields, each group of the outer one gets a block per value and a subtotal
  column per value. Written to and read from xlsx (`-2` among `colFields`) and ods (the data layout
  field among the column fields).
- A chart made or changed by a call takes `#REF!` for a range whose cells are gone and draws
  nothing there, as the workbook keeps it for a chart it holds; editing together, such a series is
  kept rather than dropped. An ods leaves the series out, and keeps a chart with none left as its
  picture.
- A cell of a pivot table whose records hold only blanks for its field is empty, as in Excel,
  rather than 0 or a count of 0; `GETPIVOTDATA` gives the same empty value.

### Fixed

- A chart or picture anchored to move but keep its size, a `twoCellAnchor` with
  `editAs="oneCell"`, keeps its width and height over rows and columns of other heights and widths
  when rows or columns are inserted or deleted, rather than the number of rows it spans.
- The lines of a slide's text are as tall as PowerPoint and Impress make them: the first baseline
  of a frame or a paragraph stood the typographic ascender below its top, a third of a line short
  in Liberation Sans, and a paragraph closed up on the one before it.
- Editing a spreadsheet together, undoing a deletion of rows or columns puts back what it broke
  elsewhere: the formulas of every sheet, the rules and validations, the defined names and the
  charts whose references became `#REF!` or shrank, as they were before. What another client
  changed since is left as they made it (`guarded`), and the restore moves around the rows the
  undo inserts again (`follows`, `RestoredBand`).
- A row or column change made before another client renamed its sheet carries the new name, so a
  formula written after the rename still moves with it.
- The ranges of a chart added or changed while another client inserted or deleted rows or columns,
  renamed or removed a sheet move as the workbook moves those of a chart it holds; a series whose
  cells were deleted is dropped rather than refused.
- The charts and pictures of a sheet move with its inserted and deleted rows and columns as Excel
  moves them: one that moves and sizes with its cells has both corners follow them, one that keeps
  its size has its top-left corner follow its cell, one placed on the sheet stays; one whose cells
  are all deleted moves to the edge of the deletion with its size.
- Editing a spreadsheet together, a chart added or moved while another client inserted or deleted
  rows or columns lands where the workbook moves a chart it holds.

## 0.10.0

### Added

- The demo of the frontend package shows two people on one shared document (the view "Insieme"),
  and the README shows the editors, the architecture, the collaboration handshake and the page
  comparison with LibreOffice.
- The fonts a Word 97-2003 document embeds are read: the faces `SttbTtmbd` lists come out of their
  Embedded OpenType structures into `fontFiles`, so a doc converted to docx keeps them and its
  pages are drawn with them. A face compressed with MicroType Express is counted in
  `fontsLeftOut`.
- `Workbook::pictures_in(sheet, locale)` draws the charts of a sheet with their numbers written as
  the locale writes them; the sheet module's `pictures` uses the document's locale.
- Pivot tables in Excel's three forms, `PivotLayout` compact (now the default), outline and
  tabular, with `PivotSubtotals` at the top or the bottom of each group or none, and
  `repeat_labels`; the column fields nest with subtotal columns. They are written to and read from
  xlsx (the definition's and each field's `compact`, `outline`, `subtotalTop`, `defaultSubtotal`
  and `fillDownLabels`) and ods (`table:data-pilot-layout-info`, subtotals and
  `calcext:repeat-item-labels`; compact is kept as outline). `layout`, `subtotals` and
  `repeatLabels` on a pivot table definition from JavaScript, and in the grid's pivot panel.
- The indent of a cell: `CellStyle::indent` and `StylePatch::indent`, read and written in xlsx
  (`indent`) and ods (`fo:margin-left`), drawn by the renderer and the grid.
- Every argument of `GROUPBY` and `PIVOTBY`: several functions stacked with `HSTACK` or `VSTACK`,
  `PERCENTOF` and two-parameter `LAMBDA`s measured against the whole or, for `PIVOTBY`, its
  `relative_to`; subtotals at every level of key, above or below; a sort order of several columns,
  through the hierarchy or, with the field relationship of `GROUPBY`, row by row.

### Changed

- A pivot table lays out its header as Excel does: with column fields, a caption row then a row
  of labels per column field, and a value caption row when there are several values; the tabular
  form shows a subtotal row below each group of an outer row field unless subtotals are off.

### Fixed
- Editing a spreadsheet together, a formula written while another client inserted or deleted rows
  or columns, renamed or removed a sheet now points where the workbook would have moved it:
  references shift, ranges grow and shrink, what was deleted becomes `#REF!`, and a renamed sheet
  is written with its new name. The same holds for the rules of conditional formats and
  validations, whose ranges also move, and for defined names (`shiftFormula`,
  `renameFormulaSheet`, `removeFormulaSheet`, and `sheetName` on a `SheetOperation`).
- `SheetGrid` showed a chart as an empty frame under React's strict mode: the picture addresses
  were released by the effect's first cleanup and never made again. They are now made and
  released in one effect, and a page without object URLs gets `data:` addresses.
- A chart in the grid is named "Chart" and its title for assistive technology, in a read-only grid
  too.
- The formulas of a chart follow inserted and deleted rows and columns, and renamed and removed
  sheets, as the cells' formulas do; a range whose cells are all deleted reads `#REF!`.

## 0.9.0

### Added

- Real-time collaboration in the frontend package, over Yjs: `@relybytes/rely-office-react/collab`
  carries the channel protocol, `CollabRoom` for the server, `CollabSession` for the page, and the
  bindings `SharedDocumentAside`, `SharedPresentation` and `SheetCollaboration`;
  `@relybytes/rely-office-react/collab-editor` carries `documentCollaborationExtensions` for
  TipTap. `DocumentEditor`, `SheetGrid`, `SlideEditor` and `TextEditor` take a `collaboration`
  prop. Documents, presentations and plain text merge as a CRDT; a spreadsheet is a log of
  operations the room orders and every client moves past each other with the same transform. Undo
  takes back one's own edits only. See [docs/collaboration.md](docs/collaboration.md).
- `TextEditor`, an editor for plain text files, with `readTextFile` and `writeTextFile` keeping
  the file's encoding (UTF-8, UTF-16 LE or BE, Windows-1252), byte order mark and line ending.
- Regions of a sheet in `rely-office-sheet` (`Region`, `Workbook::region`,
  `Workbook::restore_region`, bounded by `MAX_REGION_CELLS`), and from JavaScript `region`,
  `restoreRegion`, `checkpoint`, `rollback`, `discardCheckpoint`,
  `hasCheckpoint`, `setHistoryEnabled`, `locale` and `setLocale` on `SheetDocument` from
  JavaScript.
- `FORECAST.ETS`, `FORECAST.ETS.CONFINT`, `FORECAST.ETS.SEASONALITY` and `FORECAST.ETS.STAT`,
  `ODDFPRICE`, `ODDFYIELD`, `ODDLPRICE`, `ODDLYIELD`, `EUROCONVERT`, `BAHTTEXT`, `PHONETIC`, `INFO`
  (its safe keys) and `FILTERXML`, with their Italian names: 502 functions.
- A formula that calls outside the workbook (`WEBSERVICE`, `STOCKHISTORY`, `IMAGE`, `TRANSLATE`,
  `RTD`, `CALL`, `REGISTER.ID`) keeps the value its file stored instead of `#NAME?`, and is
  written back with its `_xlfn.` prefix; it is never called.
- The bent, curved, circular and U-turn arrows, the left-up and left-right-up arrows, the quad
  arrow callout, the elliptical ribbons and the action buttons of a ppt or a doc are drawn from
  their own geometry with the adjust values they set, as PowerPoint and LibreOffice draw them.
- A free-form shape of a ppt draws its arcs, elliptical quadrants, angle ellipses and quadratic
  curves, and leaves unfilled or unlined the paths its file says.
- Threaded comments of Excel 365: read from and written to xlsx with their people, replies,
  dates and resolved state, and the note Excel keeps beside each thread for older versions;
  `start_comment_thread`, `reply_to_comment`, `set_comment_resolved` and `remove_comment_reply`,
  `startCommentThread`, `replyToComment`, `setCommentResolved` and `removeCommentReply` from
  JavaScript, and replies, resolving and reopening in the grid's comments panel. An ods writes a
  thread as one annotation with its replies.
- Macros kept and never run: a docm, an xlsm and a pptm are read with their VBA project
  (`read_macro_project`, `MacroProject`) and written back as a docm, an xlsm and a pptm
  (`insert_macro_project`), an xlsm with its code names; `holds_macros` tells a doc, an xls or a
  ppt whose macros a conversion leaves out, reported as `ImportReport::macros`,
  `Presentation::holds_macros` and `Workbook::holds_macros`. From JavaScript, `macroProject` on
  the tree and the slides, and `macros()` on a sheet. A docm and a pptm are now detected as Word
  and PowerPoint files.
- Pivot tables as a model: `PivotTable` with its rows, columns, values (`PivotFunction`) and
  filters, computed into the cells of a sheet by `add_pivot_table`, `set_pivot_table`,
  `refresh_pivot_table` and `refresh_pivot_tables`, removed by `remove_pivot_table`, following
  row, column and sheet edits. Read from and written to xlsx (a cache that refreshes on load and
  the table definition) and ods (data pilot tables, which an ods used to drop); a table whose
  source is not a range stays carried as before. `GETPIVOTDATA`, `GROUPBY` and `PIVOTBY`. From
  JavaScript, `pivotTables`, `pivotSourceFields`, `addPivotTable`, `setPivotTable`,
  `refreshPivotTable`, `refreshPivotTables` and `removePivotTable`, and a pivot panel in the grid.
- The fonts of a document: `fonts`, `fontFiles` and `defaultFont` on the document tree, read
  from a docx font table with its embedded faces de-obfuscated, from the font face declarations
  of an odt with the files under `Fonts/`, and from the font names of a doc; theme fonts
  (`minorHAnsi`, `majorHAnsi`) resolved against the document's own theme. `fontsLeftOut` in the
  report counts the faces left out.
- The writers list the families a tree uses: a docx font table with every face embedded again
  and the body font in the document defaults, odt font face declarations with the faces under
  `Fonts/`, and HTML font stacks with small embedded faces inline.
- The renderer sets text with the faces a document embeds, substitutes more Office families
  (Aptos, Segoe UI, Georgia, Book Antiqua, Consolas...) and falls back by a family's kind.
- `fontStack`, `fontSubstitute` and `fontGeneric` in both packages; in the editor, the document's
  fonts at the head of the font picker with the bundled face a family is shown with, the
  document's body font as the editor's, embedded faces loaded with the FontFace API, and the
  bundled OFL fonts with their licences in `@relybytes/rely-office-react/fonts.css`, opt-in.

### Changed

- Every peer dependency of `@relybytes/rely-office-react` is optional, so a server that runs
  collaboration rooms installs neither React nor TipTap. `yjs`, `y-protocols` and `lib0` are
  dependencies.

## 0.8.0

### Added

- Markdown and HTML read into the document tree (`read_document_tree_named`, and
  `readDocumentTree(bytes, limits, options, fileName)` from JavaScript): CommonMark with tables,
  task lists, footnotes and math through `pulldown-cmark`, and HTML through `html5gum`, which
  never runs what a page holds. `write_markdown` and `write_html` write the tree back; the
  renderer draws both formats like a document.
- `write_odt` writes the document tree as an odt: styles, lists, tables, images, notes, comments
  with replies, tracked changes, page fields, headers, footers and sections. `write_odp` writes
  slides as an odp, with their shapes, fills, tables, notes, transitions and animations. From
  JavaScript, `writeOdt`, `writeMarkdown`, `writeHtml`, `writeOdp`; in the frontend package,
  `saveDocumentAs(document, 'odt' | 'markdown' | 'html' | 'docx')` and the slide editor's
  `saveOdp`.
- `write_csv` saves a sheet as csv (UTF-8 with its byte order mark, CRLF, the cells as shown),
  with `default_separator(locale)` and `Workbook::delimiter` for the separator of the file read;
  `saveCsv` and `delimiter` from JavaScript.
- Names in formulas: `LET`, `LAMBDA` called in place or by `MAP`, `REDUCE`, `SCAN`, `BYROW`,
  `BYCOL` and `MAKEARRAY`, `ISOMITTED`, and the names a workbook defines (`set_defined_name`,
  `remove_defined_name`, `defined_names`), for the workbook or one sheet, which follow row,
  column and sheet edits and are read and written in xlsx and ods; a named `LAMBDA` is called by
  its name.
- Cell comments: `set_comment`, `Sheet::comments`, read from and written to xlsx (with Excel's
  note boxes) and ods, moved with their cells.
- The rest of Excel's function library, 489 functions in all, each with its Italian name where it
  has one: the distributions and their tests, complex numbers and Bessel functions, the database
  functions, bonds and discounted securities, regression and matrices, `OFFSET`, `INDIRECT`,
  `TRIMRANGE`, `XMATCH`, `AGGREGATE`, `CELL`, random numbers and regular expressions. See
  `docs/editing.md` for the list and for the functions left out on purpose.
- Charts made and changed in a sheet: `charts`, `chart_for_range`, `add_chart`, `set_chart` and
  `remove_chart`, over the drawing part the sheet carries, so the rest of the drawing is kept as
  the file had it; a chart read back from xlsx or ods stays editable. `ChartSpec` is read from
  and written as a `DrawingML` chart part and an `OpenDocument` chart object.
- The grid: panels for comments, defined names and charts, a commented cell marked and its
  comment shown on hover, charts chosen, dragged, resized and removed with Delete.
- Floating images in the document editor: the anchor crosses the JSON, the image stands on its
  side of the text, and the toolbar sets its wrapping and side; resizing it resizes its anchor.

### Changed

- A floating image's `anchor` is part of the tree's JSON (`ImageAnchor` in the model); an editor
  that ignores it keeps it as it came.
- An ods keeps its pictures and charts on save, and a chart of an xlsx goes to an ods as a chart.
- The odt writer and the HTML writer place a floating image as its anchor says.
- `YEARFRAC` on basis 1 follows Excel within a year, and on basis 0 applies the February rule.
- A reference a function only describes (`ROW`, `COLUMNS`, `OFFSET`'s first argument) is no
  longer a dependency, so `=OFFSET(A1,1,0)` in `A1` is not circular.
- A function the grid does not know keeps the name it was typed with, as a defined `LAMBDA`
  needs; an unknown name computes `#NAME?` as before.
- New error codes: `INVALID_NAME` and `INVALID_CHART`.

### Fixed

- `styles.css` sets the size and weight of headings, the markers and indent of lists and the
  rule of a horizontal line in the document editor and in the panel's small editors. A host with
  a CSS reset, Tailwind's preflight among them, showed headings at the size of the text and lists
  without bullets.

## 0.7.0

### Added

- `@relybytes/rely-office-react`, the frontend package: documents, presentations and spreadsheets
  read and written in the browser (`initDocuments`, `readDocumentTree`, `writeDocx`,
  `convertToDocx`, `readPresentation`, `writePptx`, `convertToPptx`, `initSheets`, `createSheet`,
  `openSheet`), from the reading and spreadsheet modules bound for the web.
- `DocumentEditor`, a React editor on TipTap over the document tree. `documentTreeToEditor` and
  `editorToDocumentTree` map every block, mark and inline both ways, alignment, superscript and
  subscript, font, size and colour, highlights, comments, tracked changes (accepted or rejected
  from the toolbar), footnote references, equations, inline images and section breaks included;
  what the editor does not show as text rides along and is written back. `openDocument` and
  `saveDocument` open a docx, doc or odt and save a docx; `createRelyDocumentExtensions` serves a
  host that draws its own editor.
- `SheetGrid`, a spreadsheet grid over `SheetDocument`, drawn by window: a formula bar, styles,
  number formats, merges, conditional formats with data bars and icons, validation that refuses a
  value or offers its list, rows, columns and sheets, and the clipboard, which pastes a copy of
  the workbook with its references moved.
- `SlideEditor`, a slide editor over the slide model: thumbnails, shapes drawn with their
  geometry, fill, gradient, picture and outline, moved, resized and written into with the
  formatting of each run kept, text styling, pictures, tables, slides added, duplicated,
  reordered and hidden, speaker notes; layout shapes show locked.
- English and Italian labels for the three editors; the look is set by CSS custom properties.
- The document editor's side panel: comments with replies and resolved state, footnotes and
  endnotes, headers and footers (a section's own included), each in a small editor of the same
  schema (`BlocksEditor`); a comment on the selection and a footnote at the caret from the toolbar.
  On save only what the text still refers to is kept, the notes numbered in order
  (`compactNotes`, `compactComments`).
- Formulas in the locale: `parse_formula_in` and `print_formula_in` read and write the Italian
  names, `;` and the decimal comma; `Input::text_in` shows a cell as its locale types it.
- Undo and redo: `EditHistory` in `rely-office-sheet`, `undo`, `redo`, `canUndo` and `canRedo` on
  every `SheetDocument`, and in the grid and the slide editor with Ctrl+Z and Ctrl+Y.
- The document tree carries what a paragraph sets itself, `format`: a named style of Word
  (title, subtitle, intense quote, caption, no spacing), spacing, line spacing, indents and a page
  break; and a table its `columnWidthsTwips`. Both are read from docx and written back.
- The document editor: font, size and line spacing in the toolbar, the named styles of Word in
  the style list, page breaks, a page view with the document's page size, margins, headers and
  footers drawn on every page and pages numbered, find and replace (Ctrl+F) with case and
  replace all, tracked changes recorded while typing by the author and accepted or rejected one at
  a time, images resized by their corner with their proportions kept, and table columns resized
  with the mouse.
- 143 more spreadsheet functions, 298 in all, each with its Italian name: statistics of samples
  and pairs, distributions, depreciation and loans, engineering conversions and bits, text and
  information (see `docs/editing.md`). `FUNCTION_NAMES` and `function_names(locale)` list them.
- Sorting by several keys, the autofilter, frozen panes and the fill handle's series in the
  spreadsheet engine (`sort_range`, `set_auto_filter`, `set_filter_column`, `filter_choices`,
  `set_frozen`, `fill_range`); the filter and the frozen panes are read from and written to xlsx.
- The grid: rows and columns resized by dragging their header edge and fitted by a double click,
  the fill handle and Ctrl+D or Ctrl+R, frozen panes, sort and filter buttons with a menu of the
  values to show, a borders menu, panels that create and remove conditional formats and
  validations, the pictures and charts of the file drawn over the cells, and function names
  suggested while a formula is typed.
- The slide editor: a slide show (F5) with the transitions and the animations played click by
  click, a panel that sets the transition and adds, orders and times the animations, several
  shapes selected with Shift or a dragged box and moved together, rotation by a handle or a
  number, copy, cut, paste (shapes, text and images from elsewhere) and duplicate, twenty preset
  shapes drawn as outlines that stretch with their frame, tables inserted and edited cell by cell
  with rows, columns and colours, and guides that a moved shape snaps to.

- Dynamic arrays: a formula whose result is an array spills it into the cells beside its own,
  with `#SPILL!` where they are taken and `#CALC!` for an empty `FILTER`. `FILTER`, `SORT`,
  `SORTBY`, `UNIQUE`, `SEQUENCE`, `TRANSPOSE`, `TAKE`, `DROP`, `CHOOSEROWS`, `CHOOSECOLS`,
  `VSTACK`, `HSTACK`, `TOCOL`, `TOROW`, `WRAPROWS`, `WRAPCOLS`, `EXPAND`, `MMULT`, `MUNIT`,
  `FREQUENCY` and `TEXTSPLIT`, with their Italian names; operators over ranges computed value by
  value; array constants. Written to xlsx as Excel's dynamic arrays and to ods as matrix
  formulas, and read back from both (`Workbook::spills`, `Workbook::spill_anchor`).
- Charts drawn again from the values the cells hold now (`Workbook::pictures`,
  `redraw_carried_drawing`), so the grid's charts follow an edit.
- The frozen panes and the filter of an ods, read and written.
- The page view splits a paragraph that does not fit between its lines and a table between its
  rows, and fills in the page number and page count of headers and footers; a page field is the
  `field` of a text run in JSON.
- Tracked formatting changes: the `formatChange` mark with the marks a run had before, read from
  and written to `w:rPrChange`, recorded by the editor while changes are tracked and accepted or
  rejected like the others.

### Changed

- The model is declared once, in `packages/rely-office-node/model.d.ts`, and the frontend package
  compiles the same file, so the two packages declare the same shapes.
- `@relybytes/rely-office` is the backend package only: its browser entry
  `@relybytes/rely-office/web` moves into `@relybytes/rely-office-react`.
- `SheetDocument.input` and the `input` of `cells` give a cell in the document's locale
  (`=SOMMA(A1;0,5)` in Italian) instead of the file's English syntax; `setInput` reads both.
- In the Italian locale a `,` between two digits of a typed formula is a decimal comma even with
  no `;` in it: `=SOMMA(1,5)` is now one argument, 1.5, as Italian Excel reads it.

### Fixed

- A sum of nothing showed as `-0`: Rust's float sum starts from negative zero, and zero is now
  shown as `0` in every number format.

## 0.6.0

### Added

- Every DrawingML preset shape: the 97 that were drawn as their rectangle (curved and circular
  arrows, ribbons, waves, braces, scrolls, action buttons) come from LibreOffice's preset table
  (MPL-2.0), generated by `scripts/enhanced-presets.py`; a face a preset shades darker or lighter
  is drawn in its shade (`FillShade`).
- Gradient and picture fills (`Paint`): linear and radial gradients, stretched and tiled pictures,
  on shapes and slide backgrounds, read from pptx, odp and ppt, drawn, and written back by
  `write_pptx`.
- The pictures and charts of a sheet are drawn over the cells they are anchored in
  (`SheetDrawing::offset_emu`).
- ods rendering with its own layout: column widths, row heights, cell styles and their data
  styles as format codes, merges, page setup, header and footer, pictures and charts. A number
  wider than its column shows as `#` signs.
- EMF and WMF pictures drawn as SVG in documents, slides and sheets
  (`convert_metafile_to_svg`, the CLI's `svg` command); `write_docx` and `write_pptx` keep them.
- The drawn shapes and groups of a docx, an odt and a doc become SVG pictures where they float,
  with their fill, line and text.
- A doc's nested tables are read as tables inside their cell.
- Radar, bubble and stock charts, the last with high-low lines, up-down bars and close ticks; the
  chart of an ods reads the sheet ranges it names from its own copy of the cells.
- Presentations edited as slides: the slide model serializes to JSON, npm `readPresentation` and
  `writePptx`; each slide carries its speaker notes, `hidden`, its `Transition` and its
  `Animation`s, read from pptx, odp and ppt and written back as notes slides, `p:transition` and
  `p:timing`; shapes keep their `id` and are marked `inherited` when drawn from a layout or master.
- Comments of docx, odt and doc in `DocumentTree::comments`, with replies and done states, marked
  in the text by `Mark::Comment` and `Inline::CommentAnchor`; tracked changes kept as
  `Mark::Insertion` and `Mark::Deletion` with `TreeOptions { tracked_changes: Keep }`. Both are
  written back by `write_docx`.
- Equations: `Inline::Math` holds LaTeX read from Office Math and MathML, set as Typst math and
  written as Office Math; DejaVu Math TeX Gyre ships with the npm package.
- SmartArt drawn from the drawing Office keeps of it, in docx and pptx.
- The text of a shape stays editable: a shape with text is a text box whose `TextFrame::shape`
  names its preset, drawn as its outline and written back as `prstGeom`.
- Conditional formats and data validations of a sheet (`sheet_rules`): read from xlsx and ods,
  drawn, edited (`set_conditional_formats`, `conditional_looks`, `set_validations`,
  `validation_at`, `is_valid`, `invalid_cells`, `validation_items`) and written back; pivot tables
  carried through an xlsx; `write_ods`, npm `saveOds` and the CLI's `ods` command.
- Surface charts and the Office 2016 kinds of `cx:chartSpace`: waterfall, funnel, treemap,
  sunburst, histogram, Pareto and box and whisker.
- A ppt's and a doc's shapes take the adjust values they set, for about sixty shape types whose
  handles map onto their DrawingML preset; the binary trapezoid is drawn the right way up.
- Text flows around a picture along its outline (`Wrap::Contour`, `WrapOutline`), a tight wrap
  written back as `wp:wrapPolygon`; a paragraph flows around several pictures at once, with its
  tabs.
- Word 6 and Word 95 documents read into the document tree, with their comments, endnotes,
  pictures and drawing objects.
- Embedded objects in `DocumentTree::objects` (`EmbeddedObject`): the package or OLE compound file
  of a docx, the `draw:object-ole` of an odt and the object pool storage of a doc, each with the
  picture that shows it, written back by `write_docx` under `word/embeddings`; npm
  `readDocumentTree` returns them and `writeDocx` takes them.

### Changed

- `SlideShape::fill` and `Slide::background` are an `Option<Paint>` instead of a colour.
- `ImportReport::shapes` counts only the shapes that draw nothing; a shape that draws is a picture
  in `media`.
- `DocumentTree` gains `comments` and `objects`, `Inline` the `Math` and `CommentAnchor` variants,
  `Mark` the `Comment`, `Insertion` and `Deletion` variants, `TextFrame` its `shape`, `Wrap` the
  `Contour` variant, `PageLayout` `spacing_adds_up`, and `Slide` and `SlideShape` their show and
  identity fields: code that builds them field by field adds the new ones.
- Between two paragraphs the renderer keeps the larger space, as Word since 2007 and LibreOffice
  do, and adds them only for a document that asks for Word 2003's rule; a line's box is the office
  suite's single line. The corpus comparison passes 11 of 11 pages.
- A table row is taller by the double border under it.
- A docx `w:object` is its replacement picture instead of being left out.
- `rely-office-render` depends on `rely-office-sheet`, which computes the looks of conditional
  formats.
- Compound files built by the tests are version 3, as Office writes them.

## 0.5.0

### Added

- doc: Word 97-2003 files read into the document tree from their own structures (piece table,
  formatting pages, styles, fonts, lists, sections, pictures and drawings, notes, headers and
  footers, fields), laid out like a docx, imported into an editor and written back as a docx.
- ppt: PowerPoint 97-2003 files read into slides from their persist directories, masters, colour
  schemes, shapes with their preset or free-form geometry, groups, text styles, pictures and
  tables, and drawn like a pptx.
- `write_pptx`: the slide model back to a pptx, so a ppt or an odp converts to the new format.
- docx and odt sections of their own page: each section's size, orientation, margins, columns,
  headers and footers, read into `sections`, laid out and written back.
- Floating images and text boxes where they float: `wp:anchor`, VML positioning and odt frames
  read into an `anchor`, drawn in front, behind, beside or between the lines, and written back
  as `wp:anchor` pictures and `wps` text boxes.
- Shape geometry: the DrawingML presets (arrows, stars, callouts, flowchart symbols and about
  120 more) and custom geometries from their guide formulas, OpenDocument enhanced geometries,
  polygons and SVG paths, drawn as curves (`ShapeGeometry::Path`).
- npm: `convertToDocx` and `convertToPptx`; the tree's `sections`; `readDocumentTree` and
  `render` accept doc, and `render` lays out ppt.
- CLI: `rewrite` converts a doc to docx and a ppt, odp or pptx to pptx.

### Changed

- `Rendered::fidelity` is `layout` for doc and ppt; `text` only when such a file cannot be read.
- `ShapeGeometry` is no longer `Copy`, since a path geometry holds its commands.

## 0.4.0

### Added

- docx: headers and footers with their first-page and even-page variants and page numbers,
  footnotes and endnotes, text boxes, tab stops with their leaders, list labels in the
  numbering's own formats, table styles with their conditional regions, per-cell borders, fills
  and vertical alignment, paragraph borders and shading, highlights and the run fonts, sizes and
  colours as `textStyle` marks. All of it is read into the tree (`notes`, `headersFooters`,
  `page`, the `noteReference` inline, the `textStyle` and `highlight` marks), drawn, and written
  back by `write_docx`.
- odt: read into the same document tree, laid out like a docx and imported into an editor the
  same way; the tree is written back as a docx.
- pptx and odp: drawn as slides, one page each at the slide's size, over their layouts and
  masters, with backgrounds, text frames, bullets and numbering, custom shapes, lines, groups,
  rotations, tables and pictures (`read_presentation`).
- Charts: the charts of docx, xlsx, pptx, odt and odp are drawn as SVG from the values they
  store, or from the workbook's cells when they store none: columns, bars, lines, areas, pies,
  doughnuts and scatter charts with titles, legends, axis titles, gridlines, data labels and a
  secondary axis.
- xlsx rendering: number formats in Italian and English notation, fonts, fills, borders,
  alignment, wrapping, merged cells, row heights, hidden rows, and the sheet's pictures and charts
  after its cells (`SheetLayout::drawings`).
- `rely-office-sheet`: cell styles (`set_style` with a `StylePatch`, `set_borders`,
  `clear_styles`), `merge_cells` and `unmerge_cells`, `set_row_height`, number format codes, and
  102 more functions, 155 in all. Saving keeps the styles, merges and row heights, and writes the
  pictures, charts and theme of the file back unchanged (`read_xlsx_drawing_parts`,
  `read_xlsx_theme_part`).
- npm: `setStyle`, `setBorders`, `clearStyles`, `stylesJson`, `mergesJson`, `mergeCells`,
  `unmergeCells`, `setRowHeight` and the `INVALID_STYLE` code; the tree's `notes`,
  `headersFooters` and `page`; `readDocumentTree` and `render` accept odt, and `render` lays out
  pptx and odp.

### Changed

- `read_document_tree` accepts an odt besides a docx; `Rendered::fidelity` is `layout` for docx,
  odt, xlsx, xls, ods, csv, tsv, pptx and odp, `text` only for doc and ppt.
- A chart of a docx is an image of the tree instead of a count in the report.
- `read_workbook` reads numbers in English notation and `read_workbook_in` in the locale it is
  given; the renderer reads sheets in Italian.

## 0.3.0

### Added

- `rely-office-render`: documents to PDF and PNG through Typst 0.15, in process. A docx is laid
  out from its document tree with its page, spacing, line height computed from the fonts' metrics,
  indents, page breaks, fonts, sizes, colours, list indents, table grids, cell margins and borders;
  xlsx sheets print with their orientation, margins, column widths, header, footer and grid lines;
  xls, ods, csv and tsv with Excel's defaults; pptx, odt, odp, doc and ppt as their text. See
  `docs/rendering.md`.
- `write_docx`: a document tree back to a docx that reads back to the same tree.
- `rely-office-sheet`: an editable spreadsheet with formulas (53 functions, Italian names and
  separators accepted), iterative recalculation with cycle detection, number formats, row, column
  and sheet edits that move references, paste with relative references, and xlsx, xls, ods, csv
  and tsv in, xlsx out with cached values. See `docs/editing.md`.
- The document tree carries `align` on paragraphs and headings, and, in Rust only, the looks of
  paragraphs, runs and tables and the page layout; it also deserializes from JSON.
- `read_xlsx_layouts` and `Sheet::layout`: the print settings of xlsx sheets.
- npm: `render`, `writeDocx`, `createSheet`, `openSheet`, and the browser entry
  `@relybytes/rely-office/web` for the spreadsheet; the package ships the OFL fonts.
- CLI: `typst`, `pdf`, `png` and `rewrite`.
- The corpus of Italian documents and the page comparison with LibreOffice in CI
  (`scripts/corpus.mjs`, `rely-office-corpus`), and six cargo-fuzz targets with a weekly run.

### Changed

- The minimum Rust version is 1.92, which Typst requires.
- The npm package is published to GitHub Packages.
- Error cells of a spreadsheet show their code (`#DIV/0!`) instead of the reader's debug name.
- The WebAssembly modules are built with their symbols stripped.

## 0.2.0

### Added

- Text extraction for pptx (slides in presentation order, each followed by its speaker notes),
  odt (body, then the headers and footers of the master pages), odp (pages in order with their
  notes), doc (Word 97-2003, through the piece table) and ppt (PowerPoint 97-2003, through the text
  atoms of the document stream, masters left out).
- `read_document_tree`: a docx as a neutral tree of headings, paragraphs, list items, tables,
  quotes, code blocks and rules, with marked text runs, links limited to http, https and mailto,
  hard breaks and images, plus the embedded images with their sniffed type and an import report of
  what the tree left out. See `docs/document-tree.md`.
- The `serde` feature of `rely-office-core`, serializing the document tree and its report.
- `Limits::max_image_bytes`, `max_images` and `max_total_image_bytes` for the images of a tree.
- `OfficeError::code()`, a stable code per error, and the variants `UnreadableDocument` and
  `Encrypted` (a password-protected doc or ppt).
- `DocumentFormat::as_str()`, the lowercase name of a format.
- `rely-office-wasm` and the npm package `@relybytes/rely-office`: `detectFormat`, `extractText`,
  `readSheets` and `readDocumentTree` from Node through WebAssembly, errors as `RelyOfficeError`
  with the stable code, built and packed by `scripts/build-npm.mjs`.
- The `tree` command of the CLI.
- CI builds the npm package and runs its smoke test; `release.yml` publishes it on a `v*` tag.

### Changed

- `extract_text` returns an `ExtractedText` (`format`, `text`, `truncated`) instead of a `String`.
- Empty paragraphs no longer add blank lines to the search text, and the fallback branch of
  `mc:AlternateContent` is no longer read twice into a docx's text.

## 0.1.0

- Format detection from the bytes, text extraction for docx and spreadsheets, sheet tables from
  A1 for xlsx, xls, ods, csv and tsv, and the `rely-office` command.
