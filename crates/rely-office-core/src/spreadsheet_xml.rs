// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Excel 2003 XML, the `SpreadsheetML` of Office 2003 (`.xml`, often saved as `.xls`): one XML
//! file of `Worksheet`s, read as a stream. It gives the cells' values and formulas, the styles,
//! column widths and row heights, merges, comments, frozen panes, hidden sheets, the date
//! system, the names and the page setup. It is read only: a workbook read from it is saved as an
//! xlsx.
//!
//! The file places its cells with cursors: a `Row` without `ss:Index` follows the one before
//! (after its `ss:Span`), a `Cell` without `ss:Index` follows the one before, after the
//! columns its `ss:MergeAcross` covers. A cell a `ss:MergeDown` covers in a later row is not
//! skipped: Excel writes the next cell's `ss:Index` there.

use std::collections::{HashMap, HashSet};

use encoding_rs::{Encoding, UTF_8, UTF_16BE, UTF_16LE};
use quick_xml::Reader;
use quick_xml::events::{BytesStart, Event};

mod r1c1;
mod styles;

pub use r1c1::excel_formula_from_r1c1;
use styles::{StyleChanges, StyleIds, flag, points};

use crate::number_format::{DateSystem, days_from_civil};
use crate::opendocument::width_of_points;
use crate::sheet_layout::{CellRange, SheetLayout};
use crate::sheet_names::{CellComment, WorkbookName};
use crate::xml_text::attribute_value;
use crate::{Limits, OfficeError};

/// The namespace of a `SpreadsheetML` workbook, which detection looks for.
pub(crate) const NAMESPACE: &str = "urn:schemas-microsoft-com:office:spreadsheet";

/// Excel's grid.
const MAX_ROWS: u32 = 1_048_576;
const MAX_COLUMNS: u32 = 16_384;
/// The most sheets and cells of a workbook, as the editable model allows.
pub const MAX_XML_SHEETS: usize = 256;
pub const MAX_XML_CELLS: usize = 2_000_000;
/// The most cells given a style of their own, merges, comments and names; past them the rest
/// are left out.
const MAX_STYLED_CELLS: usize = 2_000_000;
const MAX_MERGES: usize = 100_000;
const MAX_COMMENTS: usize = 65_536;
const MAX_NAMES: usize = 10_000;
/// The most rows of a sheet given a height or a style, a `ss:Span` over a million rows included.
const MAX_ROW_ENTRIES: usize = 100_000;
/// The most columns of a sheet given a width or hidden, counted over every `Column`, so that many
/// `ss:Span`s over the whole grid cannot keep the reader busy.
const MAX_COLUMN_ENTRIES: usize = 65_536;
/// The most `Column` styles of a sheet: each cell without a style of its own looks them up in turn.
const MAX_COLUMN_STYLES: usize = 1_024;
/// The most array formulas of a sheet, as the xlsx and ods readers keep.
const MAX_ARRAY_FORMULAS: usize = 100_000;
/// Excel's tallest row, 409 points, in twentieths.
const MAX_ROW_HEIGHT: u32 = 8_180;
/// The height and width a hidden row or column shows with again when none is given.
const DEFAULT_ROW_TWENTIETHS: u32 = 300;
const DEFAULT_COLUMN_POINTS: f64 = 48.0;
/// The names Excel keeps for itself, which an xlsx writes as `_xlnm.`.
const BUILT_IN_NAMES: [&str; 3] = ["Print_Area", "Print_Titles", "_FilterDatabase"];

/// A workbook read from Excel 2003 XML.
#[derive(Debug, Clone, PartialEq)]
pub struct SpreadsheetXml {
    pub sheets: Vec<SpreadsheetXmlSheet>,
    /// The 1904 system when `ExcelWorkbook` holds `Date1904`.
    pub dates: DateSystem,
    /// The `NamedRange`s, their formulas in A1 notation without `=`; a name local to a sheet
    /// gives its index.
    pub names: Vec<WorkbookName>,
}

/// One `Worksheet`.
#[derive(Debug, Clone, PartialEq)]
pub struct SpreadsheetXmlSheet {
    pub name: String,
    /// `SheetHidden` or `SheetVeryHidden` in its `WorksheetOptions`.
    pub hidden: bool,
    /// The cells with a value or a formula, row by row.
    pub cells: Vec<SpreadsheetXmlCell>,
    /// Its styles (index 0 the `Default` style), the style of each cell, row and column, the
    /// widths and heights, merges, comments, frozen panes, array formulas and page setup.
    pub layout: SheetLayout,
}

/// One cell with a value or a formula, row and column from 0.
#[derive(Debug, Clone, PartialEq)]
pub struct SpreadsheetXmlCell {
    pub row: u32,
    pub column: u32,
    /// The value the file holds, the one its formula computed when it has one.
    pub value: SpreadsheetXmlValue,
    /// The formula in A1 notation without `=`; `None` too for a formula that could not be
    /// written in A1 notation, whose cached value then stands.
    pub formula: Option<String>,
}

/// A value of `ss:Type` `Number`, `String`, `Boolean`, `DateTime` or `Error`; a rich `ss:Data`
/// is its text.
#[derive(Debug, Clone, PartialEq)]
pub enum SpreadsheetXmlValue {
    Empty,
    Number(f64),
    Text(String),
    Bool(bool),
    /// A date and time as the serial of the workbook's [`DateSystem`].
    Date(f64),
    /// An error code, `#DIV/0!`.
    Error(String),
}

/// Whether bytes are Excel 2003 XML: after a byte order mark and white space they start with an
/// XML declaration, an `mso-application` instruction or the `Workbook` element, and their first
/// 4 KB name the `SpreadsheetML` namespace. A Word 2003 XML document is not one.
pub(crate) fn looks_like_spreadsheet_xml(bytes: &[u8]) -> bool {
    let start = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    let skipped = start
        .iter()
        .position(|byte| !byte.is_ascii_whitespace())
        .unwrap_or(start.len());
    let start = &start[skipped..];
    if !(start.starts_with(b"<?xml")
        || start.starts_with(b"<?mso-application")
        || start.starts_with(b"<Workbook")
        || start.starts_with(b"<ss:Workbook"))
    {
        return false;
    }
    let head = &start[..start.len().min(4 * 1024)];
    let contains = |needle: &[u8]| head.windows(needle.len()).any(|window| window == needle);
    contains(NAMESPACE.as_bytes())
        && !contains(b"Word.Document")
        && !contains(b"schemas.microsoft.com/office/word/")
}

/// Read an Excel 2003 XML workbook. Its text is decoded from the encoding its XML declaration
/// names (UTF-8 when it names none).
///
/// # Errors
///
/// [`OfficeError::TooLarge`] past [`Limits::max_input_bytes`], [`MAX_XML_SHEETS`] or
/// [`MAX_XML_CELLS`]; [`OfficeError::MalformedXml`] for XML that does not parse;
/// [`OfficeError::UnreadableWorkbook`] for a workbook with no sheet or a cell, row, column or
/// merge outside Excel's grid.
pub fn read_spreadsheet_xml(bytes: &[u8], limits: &Limits) -> Result<SpreadsheetXml, OfficeError> {
    read_capped(bytes, limits, MAX_XML_CELLS)
}

/// [`read_spreadsheet_xml`] with a cap on the cells of the whole workbook.
fn read_capped(
    bytes: &[u8],
    limits: &Limits,
    max_cells: usize,
) -> Result<SpreadsheetXml, OfficeError> {
    if bytes.len() as u64 > limits.max_input_bytes {
        return Err(OfficeError::TooLarge {
            what: "input".to_owned(),
            limit: limits.max_input_bytes,
        });
    }
    let text = decode(bytes);
    let mut reader = Reader::from_str(&text);
    let mut parser = Parser {
        max_cells,
        ..Parser::default()
    };
    loop {
        match reader
            .read_event()
            .map_err(|error| OfficeError::MalformedXml(error.to_string()))?
        {
            Event::Start(element) => parser.open(&element)?,
            Event::Empty(element) => {
                parser.open(&element)?;
                parser.close(element.local_name().as_ref())?;
            }
            Event::End(element) => parser.close(element.local_name().as_ref())?,
            Event::Text(text) => parser.text(&text.xml10_content()),
            Event::CData(text) => parser.text(&text),
            Event::GeneralRef(reference) => {
                if let Ok(Some(character)) = reference.resolve_char_ref() {
                    parser.text(character.encode_utf8(&mut [0; 4]));
                } else if let Some(resolved) = quick_xml::escape::resolve_xml_entity(&reference) {
                    parser.text(resolved);
                }
            }
            Event::Eof => break,
            _ => {}
        }
    }
    parser.finish()
}

/// The text of the file in the encoding its declaration names; UTF-16 is never named by a file
/// that starts with ASCII, so such a name is taken for UTF-8.
fn decode(bytes: &[u8]) -> String {
    let encoding = declared_encoding(bytes).unwrap_or(UTF_8);
    let encoding = if encoding == UTF_16LE || encoding == UTF_16BE {
        UTF_8
    } else {
        encoding
    };
    let (text, _, _) = encoding.decode(bytes);
    text.into_owned()
}

/// The `encoding` of the XML declaration at the start of the bytes.
fn declared_encoding(bytes: &[u8]) -> Option<&'static Encoding> {
    let start = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    let head = String::from_utf8_lossy(&start[..start.len().min(512)]);
    let declaration = head.trim_start().strip_prefix("<?xml")?;
    let declaration = &declaration[..declaration.find("?>")?];
    let after = &declaration[declaration.find("encoding")? + "encoding".len()..];
    let value = after.trim_start().strip_prefix('=')?.trim_start();
    let quote = value
        .chars()
        .next()
        .filter(|quote| matches!(quote, '"' | '\''))?;
    let value = &value[1..];
    let label = &value[..value.find(quote)?];
    Encoding::for_label(label.trim().as_bytes())
}

/// The value of an attribute by its local name, `ss:Index` as `Index`.
pub(super) fn attribute(element: &BytesStart<'_>, name: &str) -> Option<String> {
    element
        .attributes()
        .flatten()
        .find(|attribute| attribute.key.local_name().as_ref() == name)
        .and_then(|attribute| attribute_value(&attribute))
}

fn number_attribute(element: &BytesStart<'_>, name: &str) -> Option<u64> {
    attribute(element, name)?.trim().parse::<u64>().ok()
}

fn outside_grid(what: &str) -> OfficeError {
    OfficeError::UnreadableWorkbook(format!("a {what} lies outside the grid"))
}

/// A 1-based `ss:Index` as a row or column from 0, checked against the grid.
fn index_of(element: &BytesStart<'_>, limit: u32, what: &str) -> Result<Option<u32>, OfficeError> {
    match attribute(element, "Index") {
        None => Ok(None),
        Some(index) => {
            let index = index
                .trim()
                .parse::<u64>()
                .ok()
                .filter(|index| (1..=u64::from(limit)).contains(index))
                .ok_or_else(|| outside_grid(what))?;
            Ok(Some(
                u32::try_from(index - 1).map_err(|_| outside_grid(what))?,
            ))
        }
    }
}

/// A span or merge length, at most the grid.
fn span_of(element: &BytesStart<'_>, name: &str, limit: u32) -> u32 {
    number_attribute(element, name).map_or(0, |span| {
        u32::try_from(span.min(u64::from(limit))).unwrap_or(limit)
    })
}

/// Points as twentieths of a point, a row height.
fn twentieths(points: f64) -> u32 {
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "the height is clamped to Excel's tallest row"
    )]
    let twentieths = (points * 20.0)
        .round()
        .clamp(0.0, f64::from(MAX_ROW_HEIGHT)) as u32;
    twentieths
}

/// An ISO date and time, `2026-10-27T08:30:00.000`, as a serial of Excel's 1900 system, which
/// counts a 29 February 1900; `1899-12-31T08:30:00` is a time alone.
fn date_serial(text: &str) -> Option<f64> {
    let text = text.trim();
    let (date, time) = text.split_once('T').unwrap_or((text, ""));
    let mut parts = date.splitn(3, '-').map(|part| part.parse::<i64>().ok());
    let (year, month, day) = (parts.next()??, parts.next()??, parts.next()??);
    if !(1_899..=9_999).contains(&year) || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let days = days_from_civil(year, month, day) - days_from_civil(1_899, 12, 30);
    // Before 1 March 1900 Excel counts one day fewer, as it counts a 29 February 1900.
    let days = if days < 61 { days - 1 } else { days };
    if days < 0 {
        return None;
    }
    let mut fraction = 0.0;
    if !time.is_empty() {
        let mut clock = time.trim_end_matches('Z').splitn(3, ':');
        let hours = clock.next()?.parse::<f64>().ok()?;
        let minutes = clock.next().unwrap_or("0").parse::<f64>().ok()?;
        let seconds = clock.next().unwrap_or("0").parse::<f64>().ok()?;
        if !(0.0..24.0).contains(&hours)
            || !(0.0..60.0).contains(&minutes)
            || !(0.0..61.0).contains(&seconds)
        {
            return None;
        }
        fraction = (hours * 3_600.0 + minutes * 60.0 + seconds) / 86_400.0;
    }
    #[expect(
        clippy::cast_precision_loss,
        reason = "a day count of the years 1899 to 9999 fits in f64"
    )]
    let days = days as f64;
    Some(days + fraction)
}

/// A sheet while it is read.
#[derive(Debug, Default)]
struct SheetBuild {
    name: String,
    hidden: bool,
    cells: Vec<SpreadsheetXmlCell>,
    layout: SheetLayout,
    freeze: bool,
    split_rows: u32,
    split_columns: u32,
    next_row: u32,
    next_column: u32,
    row_entries: usize,
    column_entries: usize,
    styled_cells: usize,
}

/// A cell while it is read.
#[derive(Debug, Default)]
struct CellBuild {
    row: u32,
    column: u32,
    formula: Option<String>,
    array: Option<String>,
    kind: Option<String>,
    text: String,
}

/// What a text run of the file is read into.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Capture {
    Data,
    CommentData,
    Visible,
    SplitHorizontal,
    SplitVertical,
}

#[derive(Debug, Default)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "each flag is an element of the file the stream is inside"
)]
struct Parser {
    style_ids: StyleIds,
    style_changes: HashMap<String, StyleChanges>,
    in_styles: bool,
    style: Option<(String, StyleChanges)>,
    date1904: bool,
    names: Vec<WorkbookName>,
    sheets: Vec<SheetBuild>,
    sheet: Option<SheetBuild>,
    in_table: bool,
    in_row: bool,
    row: u32,
    cell: Option<CellBuild>,
    comment: Option<CellComment>,
    in_options: bool,
    in_page_setup: bool,
    capture: Option<(Capture, String)>,
    cells: usize,
    max_cells: usize,
}

impl Parser {
    fn text(&mut self, text: &str) {
        if let Some((_, captured)) = &mut self.capture {
            captured.push_str(text);
        }
    }

    fn open(&mut self, element: &BytesStart<'_>) -> Result<(), OfficeError> {
        let name = element.local_name();
        let name: &str = name.as_ref();
        if let Some((_, changes)) = &mut self.style {
            changes.read(name, element);
            return Ok(());
        }
        match name {
            "Styles" => self.in_styles = true,
            "Style" if self.in_styles => {
                let id = attribute(element, "ID").unwrap_or_default();
                self.style = Some((id, StyleChanges::new(element)));
            }
            "Date1904" if self.sheet.is_none() => self.date1904 = true,
            "NamedRange" => self.named_range(element),
            "Worksheet" => {
                if self.sheets.len() >= MAX_XML_SHEETS {
                    return Err(OfficeError::TooLarge {
                        what: "sheets".to_owned(),
                        limit: MAX_XML_SHEETS as u64,
                    });
                }
                self.sheet = Some(SheetBuild {
                    name: attribute(element, "Name").unwrap_or_default(),
                    ..SheetBuild::default()
                });
            }
            "Table" => {
                let Some(sheet) = &mut self.sheet else {
                    return Ok(());
                };
                self.in_table = true;
                if let Some(width) =
                    attribute(element, "DefaultColumnWidth").and_then(|width| points(&width))
                {
                    sheet.layout.default_column_width = Some(width_of_points(width));
                }
                if let Some(height) =
                    attribute(element, "DefaultRowHeight").and_then(|height| points(&height))
                {
                    sheet.layout.default_row_height = Some(twentieths(height));
                }
            }
            "Column" if self.in_table => self.column(element)?,
            "Row" if self.in_table => self.open_row(element)?,
            "Cell" if self.in_row => self.open_cell(element)?,
            "Data" if self.comment.is_some() => {
                self.capture = Some((Capture::CommentData, String::new()));
            }
            "Data" if self.cell.is_some() => {
                if let Some(cell) = &mut self.cell {
                    cell.kind = Some(attribute(element, "Type").unwrap_or_default());
                }
                self.capture = Some((Capture::Data, String::new()));
            }
            "Comment" if self.cell.is_some() => {
                self.comment = Some(CellComment {
                    author: attribute(element, "Author").unwrap_or_default(),
                    ..CellComment::default()
                });
            }
            "WorksheetOptions" if self.sheet.is_some() => self.in_options = true,
            "PageSetup" if self.in_options => self.in_page_setup = true,
            "Visible" if self.in_options => self.capture = Some((Capture::Visible, String::new())),
            "SplitHorizontal" if self.in_options => {
                self.capture = Some((Capture::SplitHorizontal, String::new()));
            }
            "SplitVertical" if self.in_options => {
                self.capture = Some((Capture::SplitVertical, String::new()));
            }
            "FreezePanes" if self.in_options => {
                if let Some(sheet) = &mut self.sheet {
                    sheet.freeze = true;
                }
            }
            "Layout" | "PageMargins" | "Header" | "Footer" if self.in_page_setup => {
                if let Some(sheet) = &mut self.sheet {
                    page_setup(&mut sheet.layout, name, element);
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn close(&mut self, name: &str) -> Result<(), OfficeError> {
        if self.style.is_some() {
            if name == "Style"
                && let Some((id, changes)) = self.style.take()
                && self.style_changes.len() < styles::MAX_STYLES
            {
                self.style_changes.insert(id, changes);
            }
            return Ok(());
        }
        match name {
            "Styles" => self.in_styles = false,
            "Data" => match self.capture.take() {
                Some((Capture::Data, text)) => {
                    if let Some(cell) = &mut self.cell {
                        cell.text = text;
                    }
                }
                Some((Capture::CommentData, text)) => {
                    if let Some(comment) = &mut self.comment {
                        comment.text.push_str(&text);
                    }
                }
                other => self.capture = other,
            },
            "Comment" => {
                if let (Some(mut comment), Some(cell), Some(sheet)) =
                    (self.comment.take(), &self.cell, &mut self.sheet)
                    && sheet.layout.comments.len() < MAX_COMMENTS
                {
                    comment.row = cell.row;
                    comment.column = cell.column;
                    let kept = comment.text.trim_end().len();
                    comment.text.truncate(kept);
                    sheet.layout.comments.push(comment);
                }
            }
            "Cell" => self.close_cell()?,
            "Row" => self.in_row = false,
            "Table" => self.in_table = false,
            "PageSetup" => self.in_page_setup = false,
            "WorksheetOptions" => self.in_options = false,
            "Visible" | "SplitHorizontal" | "SplitVertical" => self.close_option(),
            "Worksheet" => self.close_sheet(),
            _ => {}
        }
        Ok(())
    }

    fn named_range(&mut self, element: &BytesStart<'_>) {
        let Some(name) = attribute(element, "Name") else {
            return;
        };
        if self.names.len() >= MAX_NAMES || BUILT_IN_NAMES.contains(&name.as_str()) {
            return;
        }
        let Some(formula) = attribute(element, "RefersTo")
            .and_then(|formula| excel_formula_from_r1c1(&formula, 0, 0))
        else {
            return;
        };
        self.names.push(WorkbookName {
            name,
            sheet: self.sheet.is_some().then_some(self.sheets.len()),
            formula,
            hidden: attribute(element, "Hidden").is_some_and(|hidden| flag(&hidden)),
        });
    }

    fn style_index(&mut self, element: &BytesStart<'_>) -> Option<u32> {
        let id = attribute(element, "StyleID")?;
        self.style_ids.index_of(id.trim())
    }

    fn column(&mut self, element: &BytesStart<'_>) -> Result<(), OfficeError> {
        let style = self.style_index(element);
        let Some(sheet) = &mut self.sheet else {
            return Ok(());
        };
        let first = index_of(element, MAX_COLUMNS, "column")?.unwrap_or(sheet.next_column);
        if first >= MAX_COLUMNS {
            return Err(outside_grid("column"));
        }
        let last = first
            .saturating_add(span_of(element, "Span", MAX_COLUMNS))
            .min(MAX_COLUMNS - 1);
        sheet.next_column = last + 1;
        let width = attribute(element, "Width").and_then(|width| points(&width));
        let hidden = attribute(element, "Hidden").is_some_and(|hidden| flag(&hidden));
        if width.is_some() || hidden {
            let slots = usize::try_from(last)
                .unwrap_or(usize::MAX)
                .saturating_add(1);
            if sheet.layout.column_widths.len() < slots {
                sheet.layout.column_widths.resize(slots, None);
            }
            let shown = width.map(width_of_points);
            for column in first..=last {
                if sheet.column_entries >= MAX_COLUMN_ENTRIES {
                    break;
                }
                sheet.column_entries += 1;
                let slot = usize::try_from(column).unwrap_or(usize::MAX);
                if hidden {
                    sheet.layout.column_widths[slot] = Some(0);
                    sheet.layout.hidden_column_widths.insert(
                        column,
                        shown.unwrap_or_else(|| width_of_points(DEFAULT_COLUMN_POINTS)),
                    );
                } else {
                    sheet.layout.column_widths[slot] = shown;
                }
            }
        }
        if let Some(style) = style
            && sheet.layout.column_styles.len() < MAX_COLUMN_STYLES
        {
            sheet.layout.column_styles.push((first, last, style));
        }
        Ok(())
    }

    fn open_row(&mut self, element: &BytesStart<'_>) -> Result<(), OfficeError> {
        let style = self.style_index(element);
        let Some(sheet) = &mut self.sheet else {
            return Ok(());
        };
        let first = index_of(element, MAX_ROWS, "row")?.unwrap_or(sheet.next_row);
        if first >= MAX_ROWS {
            return Err(outside_grid("row"));
        }
        let last = first
            .saturating_add(span_of(element, "Span", MAX_ROWS))
            .min(MAX_ROWS - 1);
        sheet.next_row = last.saturating_add(1);
        sheet.next_column = 0;
        let height = attribute(element, "Height").and_then(|height| points(&height));
        let hidden = attribute(element, "Hidden").is_some_and(|hidden| flag(&hidden));
        if height.is_some() || hidden || style.is_some() {
            for row in first..=last {
                if sheet.row_entries >= MAX_ROW_ENTRIES {
                    break;
                }
                sheet.row_entries += 1;
                let shown = height.map(twentieths);
                if hidden {
                    sheet.layout.row_heights.insert(row, 0);
                    sheet.layout.hidden_row_heights.insert(
                        row,
                        shown
                            .or(sheet.layout.default_row_height)
                            .unwrap_or(DEFAULT_ROW_TWENTIETHS),
                    );
                } else if let Some(shown) = shown {
                    sheet.layout.row_heights.insert(row, shown);
                }
                if let Some(style) = style {
                    sheet.layout.row_styles.insert(row, style);
                }
            }
        }
        self.row = first;
        self.in_row = true;
        Ok(())
    }

    fn open_cell(&mut self, element: &BytesStart<'_>) -> Result<(), OfficeError> {
        let style = self.style_index(element);
        let row = self.row;
        let Some(sheet) = &mut self.sheet else {
            return Ok(());
        };
        let column = index_of(element, MAX_COLUMNS, "cell")?.unwrap_or(sheet.next_column);
        if column >= MAX_COLUMNS {
            return Err(outside_grid("cell"));
        }
        let across = number_attribute(element, "MergeAcross").unwrap_or(0);
        let down = number_attribute(element, "MergeDown").unwrap_or(0);
        let last_column = u64::from(column) + across;
        let last_row = u64::from(row) + down;
        if last_column >= u64::from(MAX_COLUMNS) || last_row >= u64::from(MAX_ROWS) {
            return Err(outside_grid("merge"));
        }
        let (last_row, last_column) = (
            u32::try_from(last_row).map_err(|_| outside_grid("merge"))?,
            u32::try_from(last_column).map_err(|_| outside_grid("merge"))?,
        );
        // The next cell follows the columns this one covers.
        sheet.next_column = last_column + 1;
        if (across > 0 || down > 0) && sheet.layout.merges.len() < MAX_MERGES {
            sheet.layout.merges.push(CellRange {
                first_row: row,
                first_column: column,
                last_row,
                last_column,
            });
        }
        if let Some(style) = style
            && sheet.styled_cells < MAX_STYLED_CELLS
        {
            sheet.styled_cells += 1;
            sheet.layout.cell_styles.insert((row, column), style);
        }
        self.cell = Some(CellBuild {
            row,
            column,
            formula: attribute(element, "Formula").filter(|formula| !formula.trim().is_empty()),
            array: attribute(element, "ArrayRange"),
            ..CellBuild::default()
        });
        Ok(())
    }

    fn close_cell(&mut self) -> Result<(), OfficeError> {
        let Some(cell) = self.cell.take() else {
            return Ok(());
        };
        self.comment = None;
        let Some(sheet) = &mut self.sheet else {
            return Ok(());
        };
        let text = cell.text;
        let value = match cell.kind.as_deref() {
            None => SpreadsheetXmlValue::Empty,
            Some("Number") => text
                .trim()
                .parse::<f64>()
                .ok()
                .filter(|number| number.is_finite())
                .map_or(SpreadsheetXmlValue::Text(text), SpreadsheetXmlValue::Number),
            Some("Boolean") => SpreadsheetXmlValue::Bool(flag(&text)),
            Some("DateTime") => date_serial(&text)
                .map_or(SpreadsheetXmlValue::Text(text), SpreadsheetXmlValue::Date),
            Some("Error") => SpreadsheetXmlValue::Error(text.trim().to_owned()),
            Some(_) if text.is_empty() => SpreadsheetXmlValue::Empty,
            Some(_) => SpreadsheetXmlValue::Text(text),
        };
        let formula = cell
            .formula
            .as_deref()
            .and_then(|formula| excel_formula_from_r1c1(formula, cell.row, cell.column));
        // A range of one cell spills nothing, so only wider ones are kept.
        if let (Some(_), Some(array)) = (&formula, &cell.array)
            && sheet.layout.array_formulas.len() < MAX_ARRAY_FORMULAS
            && let Some(range) = excel_formula_from_r1c1(array, cell.row, cell.column)
                .and_then(|range| CellRange::parse(&range))
            && (range.first_row != range.last_row || range.first_column != range.last_column)
        {
            sheet
                .layout
                .array_formulas
                .push(((cell.row, cell.column), range));
        }
        if value == SpreadsheetXmlValue::Empty && formula.is_none() {
            return Ok(());
        }
        self.cells += 1;
        if self.cells > self.max_cells {
            return Err(OfficeError::TooLarge {
                what: "cells".to_owned(),
                limit: self.max_cells as u64,
            });
        }
        sheet.cells.push(SpreadsheetXmlCell {
            row: cell.row,
            column: cell.column,
            value,
            formula,
        });
        Ok(())
    }

    fn close_option(&mut self) {
        let (Some((what, text)), Some(sheet)) = (self.capture.take(), &mut self.sheet) else {
            return;
        };
        let text = text.trim();
        let count = || {
            text.parse::<u32>()
                .ok()
                .filter(|count| *count < MAX_ROWS)
                .unwrap_or(0)
        };
        match what {
            Capture::Visible => {
                sheet.hidden = matches!(text, "SheetHidden" | "SheetVeryHidden");
            }
            Capture::SplitHorizontal => sheet.split_rows = count(),
            Capture::SplitVertical => sheet.split_columns = count().min(MAX_COLUMNS - 1),
            Capture::Data | Capture::CommentData => {}
        }
    }

    fn close_sheet(&mut self) {
        self.in_table = false;
        self.in_row = false;
        self.in_options = false;
        if let Some(mut sheet) = self.sheet.take() {
            if sheet.freeze {
                sheet.layout.frozen_rows = sheet.split_rows;
                sheet.layout.frozen_columns = sheet.split_columns;
            }
            self.sheets.push(sheet);
        }
    }

    fn finish(mut self) -> Result<SpreadsheetXml, OfficeError> {
        if self.sheets.is_empty() {
            return Err(OfficeError::UnreadableWorkbook(
                "an Excel 2003 XML workbook with no worksheet".to_owned(),
            ));
        }
        let dates = DateSystem::from_1904_flag(self.date1904);
        let styles = self.style_ids.resolve(&self.style_changes);
        let default = styles.first().cloned().unwrap_or_default();
        let mut taken = HashSet::new();
        let mut sheets = Vec::with_capacity(self.sheets.len());
        for (index, sheet) in std::mem::take(&mut self.sheets).into_iter().enumerate() {
            let mut layout = sheet.layout;
            layout.styles.clone_from(&styles);
            layout.font_family.clone_from(&default.font.family);
            layout.font_size_tenths = default.font.size_tenths;
            let mut cells = sheet.cells;
            for cell in &mut cells {
                if let SpreadsheetXmlValue::Date(serial) = &mut cell.value {
                    *serial = dates.from_1900(*serial);
                }
            }
            sheets.push(SpreadsheetXmlSheet {
                name: unique_name(&sheet.name, index, &mut taken),
                hidden: sheet.hidden,
                cells,
                layout,
            });
        }
        // A workbook shows at least one sheet.
        if sheets.iter().all(|sheet| sheet.hidden)
            && let Some(first) = sheets.first_mut()
        {
            first.hidden = false;
        }
        Ok(SpreadsheetXml {
            sheets,
            dates,
            names: self.names,
        })
    }
}

/// The margins of a page, Excel's normal ones for those a file leaves out.
fn margins(layout: &mut SheetLayout) -> &mut [u32; 6] {
    layout
        .margins_mils
        .get_or_insert([750, 700, 750, 700, 300, 300])
}

/// A sheet's name, `Sheet1` when it has none and with ` (2)` after it when another sheet has it.
fn unique_name(name: &str, index: usize, taken: &mut HashSet<String>) -> String {
    let base = if name.trim().is_empty() {
        format!("Sheet{}", index + 1)
    } else {
        name.to_owned()
    };
    let mut candidate = base.clone();
    let mut number = 2;
    while !taken.insert(candidate.to_lowercase()) {
        candidate = format!("{base} ({number})");
        number += 1;
    }
    candidate
}

/// A child of `PageSetup`: the orientation, the margins in inches, and the header and footer
/// with their margins.
fn page_setup(layout: &mut SheetLayout, name: &str, element: &BytesStart<'_>) {
    let mils = |value: Option<String>| {
        value.and_then(|value| points(&value)).map(|inches| {
            #[expect(
                clippy::cast_possible_truncation,
                clippy::cast_sign_loss,
                reason = "a margin is clamped to a page"
            )]
            let mils = (inches * 1_000.0).round().clamp(0.0, 20_000.0) as u32;
            mils
        })
    };
    match name {
        "Layout" => {
            layout.landscape = attribute(element, "Orientation").as_deref() == Some("Landscape");
        }
        "PageMargins" => {
            for (slot, side) in [(0, "Top"), (1, "Right"), (2, "Bottom"), (3, "Left")] {
                if let Some(value) = mils(attribute(element, side)) {
                    margins(layout)[slot] = value;
                }
            }
        }
        "Header" | "Footer" => {
            let slot = if name == "Header" { 4 } else { 5 };
            if let Some(value) = mils(attribute(element, "Margin")) {
                margins(layout)[slot] = value;
            }
            let data = attribute(element, "Data").filter(|data| !data.is_empty());
            if name == "Header" {
                layout.header = data;
            } else {
                layout.footer = data;
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests;
