# Excel 2003 XML (SpreadsheetML)

Excel 2003 could save a workbook as one XML file, "XML Spreadsheet 2003". Exports from
management software and old intranet tools still produce it, often with an `.xls` name. rely-office
reads it for search, previews and the spreadsheet editor; it never writes it. A workbook opened
from it is saved as an xlsx (or an ods or a csv), as the old binary formats are.

## Detection

`detect_format` returns `DocumentFormat::SpreadsheetXml` (`as_str()` and JavaScript `'xmlss'`)
from the bytes alone, after the zip and compound file checks and before any name is looked at:

- a UTF-8 byte order mark and leading white space are skipped;
- the text then starts with `<?xml`, `<?mso-application`, `<Workbook` or `<ss:Workbook`;
- its first 4 KB hold the namespace `urn:schemas-microsoft-com:office:spreadsheet` (the
  `progid="Excel.Sheet"` instruction is optional);
- they hold neither `Word.Document` nor a `schemas.microsoft.com/office/word/` namespace, so a Word
  2003 XML document that declares the spreadsheet namespace is not taken for a workbook.

A file named `.xls`, `.xml` or anything else is detected the same way.

## Reading

`read_spreadsheet_xml(bytes, limits)` in `rely-office-core` (module `spreadsheet_xml`) reads the
file as a stream with `quick-xml`, never as a tree. The text is decoded from the encoding the XML
declaration names, through `encoding_rs` (UTF-8 when none is named; a UTF-16 name on an
ASCII-compatible file is read as UTF-8). It returns `SpreadsheetXml`:

| Field | From |
| --- | --- |
| `sheets[].name` | `Worksheet ss:Name`; an empty one is `SheetN`, a repeated one (case ignored) gets ` (2)` |
| `sheets[].hidden` | `WorksheetOptions/Visible` `SheetHidden` or `SheetVeryHidden`; when every sheet is hidden the first is shown |
| `sheets[].cells` | every `Cell` with a value or a formula: `row`, `column` from 0, `value`, `formula` |
| `sheets[].layout` | a `SheetLayout`, as an xlsx gives one (below) |
| `dates` | `ExcelWorkbook/Date1904` gives the 1904 system |
| `names` | `NamedRange` (`ss:Name`, `ss:RefersTo`, `ss:Hidden`) in the workbook's `Names` or a sheet's, formulas in A1 notation; `Print_Area`, `Print_Titles` and `_FilterDatabase` left out |

### Cells and cursors

- `Row ss:Index` (1-based) places a row; without it the row follows the previous one, after the
  rows its `ss:Span` repeats. `ss:Height` (points), `ss:Hidden` and `ss:StyleID` apply to every
  row of the span.
- `Cell ss:Index` places a cell; without it the cell follows the previous one, after the columns
  its `ss:MergeAcross` covers. `ss:MergeAcross` and `ss:MergeDown` make a merged range. A cell a
  `MergeDown` covers in a later row is not skipped by the cursor: Excel writes the next cell's
  `ss:Index` there.
- `Column ss:Index`, `ss:Span`, `ss:Width` (points, turned into 256ths of a character as for an
  ods), `ss:Hidden` and `ss:StyleID`; `Table ss:DefaultColumnWidth` and `ss:DefaultRowHeight`.
- An index or a merge outside Excel's grid (1,048,576 rows, 16,384 columns) is an
  `UnreadableWorkbook` error, as a cell outside the grid of an xlsx is.

### Values

| `Data ss:Type` | `SpreadsheetXmlValue` |
| --- | --- |
| `Number` | `Number(f64)`; text that is not a finite number stays `Text` |
| `String` | `Text`; a rich `ss:Data` (HTML `B`, `I`, `Font`...) is its text, `&#10;` a line break; an empty string is no cell |
| `Boolean` | `Bool` (`1` or `true`) |
| `DateTime` | `Date(serial)`: `2026-10-27T08:30:00.000` as the serial of the workbook's date system, counting Excel's 29 February 1900; `1899-12-31T...` is a time alone; text that is not a date stays `Text` |
| `Error` | `Error("#DIV/0!")` |

`Comment` (`ss:Author`, its `ss:Data` flattened to text) becomes a `CellComment` of the layout.

### Formulas: R1C1 to A1

`ss:Formula` is in R1C1 notation. `excel_formula_from_r1c1(formula, row, column)` (public in
`rely-office-core`) writes it in A1 notation for the cell at `row` and `column` (from 0), without
the leading `=`:

| R1C1 | A1, in B3 |
| --- | --- |
| `R[-1]C`, `RC[1]`, `RC` | `B2`, `C3`, `B3` |
| `R1C1`, `R5C[2]`, `R[1]C3` | `$A$1`, `D$5`, `$C4` |
| `R[-2]C:R[-1]C` | `B1:B2` |
| `R2`, `R2:R4`, `R` | `$2:$2`, `$2:$4`, `3:3` |
| `C3`, `C[1]:C[2]`, `C` | `$C:$C`, `C:D`, `B:B` |
| `Sheet2!R1C1`, `'My Sheet'!RC`, `[Book1.xls]Sheet1!R1C1` | `Sheet2!$A$1`, `'My Sheet'!B3`, `[Book1.xls]Sheet1!$A$1` |

String literals, quoted sheet names and bracketed parts (structured and external references) are
copied as written. A reference is only read at the start of a name and only when no name
character, `(`, `!` or `[` follows it, so `ROUND`, `COUNT`, `CHOOSE`, `RC4X`, a function `RC2(`
and a sheet `C1!` stay as they are, while `RC4` alone is `$D3`. A reference outside the grid
(`R[-1]C` in row 1, `R0C1`, `R1C16385`) or an unclosed literal gives `None`: the cell then keeps
the value the file cached and no formula, as a formula of an xlsx that does not parse does.
`ss:ArrayRange` is kept as the layout's array formula range, so the cells of a legacy array
show its result.

### Styles

`Styles/Style` (`ss:ID`, `ss:Parent`) resolve into the `CellStyle` an xlsx gives. A style lists
only what it changes: it starts from its parent, or from the `Default` style, which is index 0 of
`layout.styles` and gives the sheet's default font. A loop of parents, or a chain deeper than 32,
stops there.

| Element | `CellStyle` |
| --- | --- |
| `Font` `ss:FontName`, `ss:Size`, `ss:Color`, `ss:Bold`, `ss:Italic`, `ss:Underline` (anything but `None`), `ss:StrikeThrough` | `font` |
| `Interior ss:Color` with an `ss:Pattern` other than `None` | `fill`; no pattern is no fill, as Excel draws it |
| `Alignment ss:Horizontal`, `ss:Vertical`, `ss:WrapText`, `ss:Indent` | `horizontal` (`CenterAcrossSelection` as centre, `Distributed` as justify), `vertical`, `wrap`, `indent` |
| `Borders/Border ss:Position`, `ss:LineStyle`, `ss:Weight`, `ss:Color` | `borders`: weight 0 hairline, 1 thin, 2 medium, 3 thick; `Dot` dotted, `Dash...` dashed, `Double` double; `Borders` replaces the parent's borders as a whole |
| `NumberFormat ss:Format` | `number_format`, a named format as its code (below), any other text as the code it is |

| Named format | Code |
| --- | --- |
| `General`, `General Number` | General |
| `General Date` | `m/d/yyyy h:mm` |
| `Short Date`, `Medium Date`, `Long Date` | `m/d/yyyy`, `d-mmm-yy`, `dddd, mmmm d, yyyy` |
| `Short Time`, `Medium Time`, `Long Time` | `h:mm`, `h:mm AM/PM`, `h:mm:ss AM/PM` |
| `Fixed`, `Standard`, `Percent`, `Scientific` | `0.00`, `#,##0.00`, `0.00%`, `0.00E+00` |
| `Currency` | `"$"#,##0.00_);[Red]("$"#,##0.00)` |
| `Yes/No`, `True/False`, `On/Off` | `"Yes";"Yes";"No"` and the like |

A cell takes its own style, else its row's, else its column's (`SheetLayout::style_of`).

### View and page

`WorksheetOptions`: `FreezePanes` with `SplitHorizontal` and `SplitVertical` gives the frozen
rows and columns (a split without `FreezePanes` freezes nothing); `PageSetup/Layout
x:Orientation="Landscape"`, `PageMargins` (inches) and `Header` and `Footer` (`x:Margin`,
`x:Data`) give the page setup. Pictures, charts, conditional formats, validations, autofilters
and the tab colour of the format are not read.

## Where it is used

- `read_workbook` and `read_workbook_in` (`readSheets` in JavaScript): each value shown with its
  cell's number format in the locale; a date with no format shows as a date (with its time when it
  has one); a formula shows as `=...` only where the file cached no value. `extract_text` reads
  the same tables.
- `read_spreadsheet` in `rely-office-sheet` (`openSheet` in JavaScript, `SheetGrid`): values
  typed, a date with the model's date format, each formula parsed in A1 notation (`general_kept`,
  as for an xlsx) over its cached value, a formula calling outside the workbook kept with that
  value, the layout applied with `apply_layout` and `apply_view`, the names defined, the date
  system set, then everything recalculated. `holds_macros` is false.
- `rely-office-render` lays the sheets out as tables, as for an xlsx.
- The CLI's `rewrite` writes such a workbook as `<file>.rewritten.xlsx`.

## Limits

`Limits::max_input_bytes` bounds the input. A workbook holds at most `MAX_XML_SHEETS` (256) sheets
and `MAX_XML_CELLS` (2,000,000) cells with content, past which reading fails with `TooLarge`, as the
editable model's own limits do. Past 2,000,000 styled cells, 100,000 merges, 65,536 comments,
65,536 styles, 10,000 names, 100,000 rows given a height or a style per sheet (a `ss:Span` over
the whole grid included), 65,536 columns given a width or hidden per sheet (counted over every
`Column`, spans included), 1,024 `Column` styles per sheet and 100,000 array formulas per sheet
the rest is left out. An array formula whose `ss:ArrayRange` is a single cell spills nothing and is
read as a plain formula.

## Trying it

- Rust: `cargo test -p rely-office-core spreadsheet_xml` (detection, cursors, values, dates in
  both systems, R1C1, styles, named formats, names, comments, options, encodings, limits) and
  `cargo test -p rely-office-sheet spreadsheet_xml` (the editable model, recalculation, saving as
  xlsx, the 1904 system).
- `corpus/sources/budget-trimestrale.xml` is a realistic workbook the tests read; it is left out of
  the LibreOffice comparison (see [rendering.md](rendering.md#the-corpus-and-the-pixel-comparison)).
  `cargo run -p rely-office-cli -- png corpus/sources/budget-trimestrale.xml` draws it.
- JavaScript: the node smoke test (`packages/rely-office-node/test/smoke.cjs`) and the browser
  runtime test (`packages/rely-office-react/test/runtime.test.ts`) open it through `readSheets` and
  `openSheet`.
