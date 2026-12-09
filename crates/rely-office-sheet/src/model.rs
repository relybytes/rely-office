// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! The workbook an editor changes: sheets of cells, each with what was typed and how its value
//! is shown, and the values computed from them.

use std::collections::{BTreeMap, HashMap};

use rely_office_core::{
    CarriedDrawing, CarriedPart, CarriedPivot, CellRange, CellStyle, ChartValue, ConditionalFormat,
    DataValidation, DateSystem, Limits, MacroProject, SheetDrawing, chart_formula_range,
    redraw_carried_drawing,
};

use crate::arrange::AutoFilter;

pub use rely_office_core::CommentReply;

/// The author, text and date of a comment or a reply, checked and trimmed.
fn comment_parts(
    author: &str,
    text: &str,
    date: Option<&str>,
) -> Result<(String, String, Option<String>), EditError> {
    if text.chars().count() > MAX_COMMENT_CHARS || author.chars().count() > MAX_COMMENT_CHARS {
        return Err(EditError::OutOfBounds);
    }
    let text = text.replace("\r\n", "\n");
    if text.trim().is_empty() || date.is_some_and(|date| !is_comment_date(date)) {
        return Err(EditError::InvalidComment);
    }
    Ok((author.trim().to_owned(), text, date.map(str::to_owned)))
}

use crate::address::{CellRef, MAX_COLUMNS, MAX_ROWS};
use crate::evaluate;
use crate::formula::{Expr, FormulaError};
use crate::value::{Input, Locale, TypedLook, Value};

/// The most sheets a workbook may hold.
pub const MAX_SHEETS: usize = 256;
/// The most cells with content a workbook may hold, over all its sheets.
pub const MAX_CELLS: usize = 2_000_000;

/// How a number is shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Hash)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
pub enum NumberFormat {
    #[default]
    General,
    /// A date: `27/10/2026`.
    Date,
    /// A date with its time: `27/10/2026 14:30`.
    DateTime,
    /// A share: `12,5%`.
    Percent,
    /// A fixed number of decimals, up to 10.
    Decimals(u8),
}

impl NumberFormat {
    /// The Excel code that means this format, which a cell with no content keeps its format
    /// as, `None` for General.
    pub(crate) fn code(self) -> Option<String> {
        match self {
            Self::General => None,
            Self::Date => Some("dd/mm/yyyy".to_owned()),
            Self::DateTime => Some("dd/mm/yyyy hh:mm".to_owned()),
            Self::Percent => Some("0.##%".to_owned()),
            Self::Decimals(0) => Some("0".to_owned()),
            Self::Decimals(count) => Some(format!("0.{}", "0".repeat(usize::from(count.min(10))))),
        }
    }

    /// The model's own format for an Excel code that means the same.
    pub(crate) fn of_code(code: &str) -> Option<Self> {
        match code {
            // The second of each pair is how an ods the model wrote reads back.
            "m/d/yyyy" | "dd/mm/yyyy" => Some(Self::Date),
            "m/d/yyyy h:mm" | "dd/mm/yyyy hh:mm" => Some(Self::DateTime),
            "0.##%" => Some(Self::Percent),
            "0" => Some(Self::Decimals(0)),
            _ => {
                let decimals = code.strip_prefix("0.")?;
                (!decimals.is_empty() && decimals.len() <= 10 && decimals.chars().all(|c| c == '0'))
                    .then(|| Self::Decimals(u8::try_from(decimals.len()).unwrap_or(10)))
            }
        }
    }
}

/// The name a locale gives the first sheet of a new workbook.
pub(crate) const fn first_sheet_name(locale: Locale) -> &'static str {
    match locale {
        Locale::Italian => "Foglio1",
        Locale::English => "Sheet1",
    }
}

/// One cell with content.
#[derive(Debug, Clone, PartialEq)]
pub struct Cell {
    pub input: Input,
    pub format: NumberFormat,
    /// Whether the xlsx the cell was read from saved it with the General format: its formula
    /// then infers none, as Excel shows a saved General cell as General and infers a format only
    /// when a formula is entered.
    pub(crate) general_kept: bool,
}

impl Cell {
    /// A cell whose formula, if any, infers its format when it has none of its own.
    pub(crate) fn new(input: Input, format: NumberFormat) -> Self {
        Self {
            input,
            format,
            general_kept: false,
        }
    }
}

/// A sheet of a workbook.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Sheet {
    pub name: String,
    pub(crate) cells: BTreeMap<CellRef, Cell>,
    /// Column widths in characters, as files store them; a column not listed has the default.
    pub column_widths: BTreeMap<u32, f64>,
    /// Row heights in points, 0 for a hidden row; a row not listed fits its content.
    pub row_heights: BTreeMap<u32, f64>,
    /// The width each hidden column had, which showing it gives back, as Excel does.
    pub(crate) hidden_column_widths: BTreeMap<u32, f64>,
    /// The height each hidden row had.
    pub(crate) hidden_row_heights: BTreeMap<u32, f64>,
    /// The style of each cell that has one other than the default, an index into
    /// [`Workbook::styles`].
    pub(crate) styles: BTreeMap<CellRef, u32>,
    pub(crate) merges: Vec<CellRange>,
    /// The pictures and charts of the file the sheet was read from, written back as they were:
    /// they stay anchored to the cells they had, whatever rows or columns move.
    pub(crate) drawing: Option<CarriedDrawing>,
    pub(crate) conditional_formats: Vec<ConditionalFormat>,
    pub(crate) validations: Vec<DataValidation>,
    /// The pivot tables of the file the sheet was read from, written back as they were: the
    /// cells they show are the sheet's own, and a refresh in Excel rebuilds them.
    pub(crate) pivots: Vec<CarriedPivot>,
    /// The rows and columns frozen at the top and the left, 0 when none are.
    pub frozen_rows: u32,
    pub frozen_columns: u32,
    pub(crate) auto_filter: Option<AutoFilter>,
    /// The pictures and charts of the file, drawn as it was opened, for an editor to show.
    pub(crate) pictures: Vec<SheetDrawing>,
    pub(crate) comments: BTreeMap<CellRef, Comment>,
    /// The values a file stored for the formulas that call outside the workbook, with the
    /// formula each was stored for: such a formula is never computed and shows what it showed.
    pub(crate) stored: BTreeMap<CellRef, (Expr, Value)>,
    /// The name the macros of an xlsm know the sheet by, its `codeName`.
    pub(crate) code_name: Option<String>,
    pub(crate) pivot_tables: Vec<crate::pivots::PivotTable>,
    /// Whether the sheet's tab is hidden; a workbook keeps at least one sheet shown.
    pub hidden: bool,
    /// The colour of the sheet's tab as `RRGGBB`, `None` for the default.
    pub tab_color: Option<String>,
}

impl Sheet {
    /// The value a file stored for a cell's formula, while the cell still holds that formula.
    pub(crate) fn stored_value(&self, cell: CellRef, expression: &Expr) -> Option<&Value> {
        self.stored
            .get(&cell)
            .filter(|(stored, _)| stored == expression)
            .map(|(_, value)| value)
    }

    /// The comments of the sheet's cells, by cell.
    #[must_use]
    pub fn comments(&self) -> &BTreeMap<CellRef, Comment> {
        &self.comments
    }

    /// The comment on a cell, if it has one.
    #[must_use]
    pub fn comment(&self, cell: CellRef) -> Option<&Comment> {
        self.comments.get(&cell)
    }

    /// The conditional formats of the sheet, in the order the file lists them.
    #[must_use]
    pub fn conditional_formats(&self) -> &[ConditionalFormat] {
        &self.conditional_formats
    }

    /// The data validations of the sheet.
    #[must_use]
    pub fn validations(&self) -> &[DataValidation] {
        &self.validations
    }

    /// The filter buttons of the sheet, if it has them.
    #[must_use]
    pub fn auto_filter(&self) -> Option<&AutoFilter> {
        self.auto_filter.as_ref()
    }

    /// The pictures and charts of the file the sheet was read from, as they were drawn then.
    #[must_use]
    pub fn pictures(&self) -> &[SheetDrawing] {
        &self.pictures
    }

    /// How many pivot tables the sheet carries.
    #[must_use]
    pub fn pivot_count(&self) -> usize {
        self.pivots.len()
    }

    /// The cell at a position, if it has content.
    #[must_use]
    pub fn cell(&self, cell: CellRef) -> Option<&Cell> {
        self.cells.get(&cell)
    }

    /// How many cells have content or a style of their own: the size a copy of the sheet takes.
    #[must_use]
    pub fn cell_count(&self) -> usize {
        self.cells.len() + self.styles.len()
    }

    /// Every cell with content, row by row.
    pub fn cells(&self) -> impl Iterator<Item = (CellRef, &Cell)> {
        self.cells.iter().map(|(cell, content)| (*cell, content))
    }

    /// Every cell with a style other than the default, row by row, with the style's index.
    pub fn styled_cells(&self) -> impl Iterator<Item = (CellRef, u32)> {
        self.styles.iter().map(|(cell, style)| (*cell, *style))
    }

    /// The last row and column holding content, plus one: the used area from A1.
    #[must_use]
    pub fn extent(&self) -> (u32, u32) {
        let rows = self.cells.keys().last().map_or(0, |cell| cell.row + 1);
        let columns = self
            .cells
            .keys()
            .map(|cell| cell.column + 1)
            .max()
            .unwrap_or(0);
        (rows, columns)
    }
}

/// Why an edit was refused.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum EditError {
    #[error(transparent)]
    Formula(#[from] FormulaError),
    #[error("there is no sheet {0}")]
    NoSuchSheet(usize),
    #[error("a sheet named {0} already exists")]
    DuplicateSheetName(String),
    #[error("a sheet name must be 1 to 31 characters, without : \\ / ? * [ ]")]
    InvalidSheetName,
    #[error("a workbook keeps at least one sheet")]
    LastSheet,
    #[error("the edit goes past the grid or the workbook limits")]
    OutOfBounds,
    /// The edit would grow the workbook past the cells an editor may hold, set with
    /// [`Workbook::set_editable_cells`].
    #[error(
        "the workbook would hold {cells} cells with content, past the limit of {limit} for editing"
    )]
    TooLargeToEdit { cells: usize, limit: usize },
    #[error("a style holds a value no cell can show")]
    InvalidStyle,
    #[error("a name starts with a letter, _ or \\, holds letters, digits, . and _, and is no cell")]
    InvalidName,
    #[error(
        "a chart reads from one to 64 ranges of the workbook and has a title of 255 characters at most"
    )]
    InvalidChart,
    #[error(
        "a reply goes to a comment the cell has, names a reply it holds and carries an ISO 8601 date"
    )]
    InvalidComment,
    #[error(
        "a pivot table reads a range of an existing sheet, places each of its columns once and does not cover its own source"
    )]
    InvalidPivot,
}

/// A name the workbook defines, `Aliquota` or `Vendite`: what it refers to, a range, a value
/// or a formula, a `LAMBDA` included, and the sheet it belongs to, `None` for the whole workbook.
#[derive(Debug, Clone, PartialEq)]
pub struct DefinedName {
    pub name: String,
    pub sheet: Option<usize>,
    pub expression: Expr,
    /// Whether the file hid the name from its list, as add-ins hide theirs.
    pub hidden: bool,
}

/// A comment on a cell: who wrote it and its text, lines separated by `\n`. A thread, the
/// comment of Excel 365, also has a date, replies and whether it is resolved; a note has none.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Comment {
    pub author: String,
    pub text: String,
    /// When it was written, in ISO 8601: `2026-10-30T10:00:00`.
    pub date: Option<String>,
    pub threaded: bool,
    pub resolved: bool,
    pub replies: Vec<CommentReply>,
}

/// The longest comment a cell keeps, in characters, as Excel limits it.
pub const MAX_COMMENT_CHARS: usize = 32_767;
/// The most replies a thread keeps.
pub const MAX_COMMENT_REPLIES: usize = 1_000;

/// A date a comment may carry: ISO 8601 from the year to the second, a fraction and a zone
/// allowed after it, as `2026-10-30T10:00:00.000Z`.
fn is_comment_date(date: &str) -> bool {
    let bytes = date.as_bytes();
    let digits = |range: std::ops::Range<usize>| {
        bytes
            .get(range)
            .is_some_and(|part| part.iter().all(u8::is_ascii_digit))
    };
    date.len() <= 40
        && digits(0..4)
        && bytes.get(4) == Some(&b'-')
        && digits(5..7)
        && bytes.get(7) == Some(&b'-')
        && digits(8..10)
        && bytes.get(10) == Some(&b'T')
        && digits(11..13)
        && bytes.get(13) == Some(&b':')
        && digits(14..16)
        && bytes.get(16) == Some(&b':')
        && digits(17..19)
        && date[19..]
            .chars()
            .all(|character| character.is_ascii_digit() || ".:+-Z".contains(character))
}

/// Refuse a change from `before` to `after` cells with content that grows the workbook past
/// [`MAX_CELLS`] or past `editable`.
/// Whether a formula calls a function that leaves hidden rows out, SUBTOTAL or AGGREGATE.
fn reads_hidden_rows(expression: &Expr) -> bool {
    match expression {
        Expr::Call(name, arguments) => {
            matches!(name.as_str(), "SUBTOTAL" | "AGGREGATE")
                || arguments.iter().any(reads_hidden_rows)
        }
        Expr::Unary(_, inner) | Expr::Percent(inner) | Expr::Group(inner) => {
            reads_hidden_rows(inner)
        }
        Expr::Binary(_, left, right) => reads_hidden_rows(left) || reads_hidden_rows(right),
        Expr::Invoke(callee, arguments) => {
            reads_hidden_rows(callee) || arguments.iter().any(reads_hidden_rows)
        }
        _ => false,
    }
}

fn limit_check(editable: Option<usize>, before: usize, after: usize) -> Result<(), EditError> {
    if after <= before {
        return Ok(());
    }
    if after > MAX_CELLS {
        return Err(EditError::OutOfBounds);
    }
    match editable {
        Some(limit) if after > limit => Err(EditError::TooLargeToEdit {
            cells: after,
            limit,
        }),
        _ => Ok(()),
    }
}

/// A workbook with its computed values; every edit recalculates.
#[derive(Debug, Clone, PartialEq)]
pub struct Workbook {
    pub(crate) sheets: Vec<Sheet>,
    /// The computed value of every formula cell and every spilled cell, per sheet.
    pub(crate) values: Vec<HashMap<CellRef, Value>>,
    /// The range each formula that computes an array fills, by the formula's cell, per sheet.
    pub(crate) spills: Vec<BTreeMap<CellRef, CellRange>>,
    /// Which computation the values are from, unique across every workbook of the process.
    pub(crate) revision: u64,
    /// Today's serial date for `TODAY` and `NOW`, which a host sets: WebAssembly has no clock.
    /// It counts in the 1900 system, whatever the workbook's own.
    pub(crate) today: Option<f64>,
    /// The day the workbook's date serials count from, as the file read says; the serials are
    /// kept as the file holds them and saved with the same system.
    pub(crate) dates: DateSystem,
    /// Every style the cells use, each once; the first is the default look.
    pub(crate) styles: Vec<CellStyle>,
    pub(crate) style_index: HashMap<CellStyle, u32>,
    /// The theme of the file the workbook was read from, written back for its charts.
    pub(crate) theme: Option<CarriedPart>,
    /// The separator of the delimited file the workbook was read from.
    pub(crate) delimiter: Option<char>,
    pub(crate) names: Vec<DefinedName>,
    /// The macros of an xlsm, written back as they are and never run.
    pub(crate) macro_project: Option<MacroProject>,
    /// Whether the file read held macros, kept or, from an xls, left out.
    pub(crate) holds_macros: bool,
    /// The name the macros know the workbook by, its `codeName`.
    pub(crate) code_name: Option<String>,
    /// The most cells with content an edit may grow the workbook to, below [`MAX_CELLS`]; `None`
    /// for [`MAX_CELLS`] alone. An editor sets it; reading, rendering and saving ignore it.
    pub(crate) editable_cells: Option<usize>,
}

impl Default for Workbook {
    fn default() -> Self {
        Self::new()
    }
}

/// Whether two ranges share a cell.
fn overlaps(first: &CellRange, second: &CellRange) -> bool {
    first.first_row <= second.last_row
        && second.first_row <= first.last_row
        && first.first_column <= second.last_column
        && second.first_column <= first.last_column
}

/// The merges lying all inside the rectangle `top, left, bottom, right`, moved by an offset of rows
/// and columns; those that would leave the grid are left out.
fn copied_merges(
    merges: &[CellRange],
    (top, left, bottom, right): (u32, u32, u32, u32),
    (rows, columns): (i64, i64),
) -> Vec<CellRange> {
    let moved = |index: u32, offset: i64| u32::try_from(i64::from(index) + offset).ok();
    merges
        .iter()
        .filter(|merge| {
            merge.first_row >= top
                && merge.last_row <= bottom
                && merge.first_column >= left
                && merge.last_column <= right
        })
        .filter_map(|merge| {
            Some(CellRange {
                first_row: moved(merge.first_row, rows)?,
                last_row: moved(merge.last_row, rows)?,
                first_column: moved(merge.first_column, columns)?,
                last_column: moved(merge.last_column, columns)?,
            })
        })
        .filter(|merge| merge.last_row < MAX_ROWS && merge.last_column < MAX_COLUMNS)
        .collect()
}

impl Workbook {
    /// A workbook with one empty sheet, `Foglio1`.
    #[must_use]
    pub fn new() -> Self {
        Self::new_in(Locale::Italian)
    }

    /// A workbook with one empty sheet named as the locale names a first sheet: `Foglio1` in
    /// Italian, `Sheet1` in English.
    #[must_use]
    pub fn new_in(locale: Locale) -> Self {
        Self::from_sheets(vec![Sheet {
            name: first_sheet_name(locale).to_owned(),
            ..Sheet::default()
        }])
    }

    pub(crate) fn from_sheets(sheets: Vec<Sheet>) -> Self {
        Self::from_parts(sheets, vec![CellStyle::default()])
    }

    /// A workbook of sheets whose cells index `styles`, the default look first.
    pub(crate) fn from_parts(sheets: Vec<Sheet>, mut styles: Vec<CellStyle>) -> Self {
        if styles.first() != Some(&CellStyle::default()) {
            styles.insert(0, CellStyle::default());
        }
        let style_index = styles
            .iter()
            .enumerate()
            .rev()
            .map(|(index, style)| (style.clone(), u32::try_from(index).unwrap_or(0)))
            .collect();
        let mut workbook = Self {
            values: vec![HashMap::new(); sheets.len()],
            spills: vec![BTreeMap::new(); sheets.len()],
            revision: 0,
            sheets,
            today: None,
            dates: DateSystem::Excel1900,
            styles,
            style_index,
            theme: None,
            delimiter: None,
            names: Vec::new(),
            macro_project: None,
            holds_macros: false,
            code_name: None,
            editable_cells: None,
        };
        workbook.recalculate();
        workbook
    }

    #[must_use]
    pub fn sheets(&self) -> &[Sheet] {
        &self.sheets
    }

    /// Whether the file the workbook was read from held macros. They are never run: an xlsm
    /// keeps them in [`Workbook::macro_project`] and [`crate::write_xlsx`] writes them back,
    /// which makes the saved file an xlsm; an xls loses them, as nothing writes its format.
    #[must_use]
    pub fn holds_macros(&self) -> bool {
        self.holds_macros
    }

    /// The macros an xlsm carried, as they are.
    #[must_use]
    pub fn macro_project(&self) -> Option<&MacroProject> {
        self.macro_project.as_ref()
    }

    /// The index of a sheet by name, case-insensitive as formulas name sheets.
    #[must_use]
    pub fn sheet_index(&self, name: &str) -> Option<usize> {
        self.sheets
            .iter()
            .position(|sheet| sheet.name.to_lowercase() == name.to_lowercase())
    }

    /// Set today's date, as a serial, for `TODAY` and `NOW`: days since 30 December 1899, as
    /// the 1900 system counts them, also for a workbook in the 1904 system.
    pub fn set_today(&mut self, serial: Option<f64>) {
        self.today = serial;
        self.recalculate();
    }

    /// The day the workbook's date serials count from: [`DateSystem::Excel1904`] for a file
    /// made in the 1904 system (an xlsx with `date1904`, an xls with its 1904 record, an ods
    /// whose null date is 1 January 1904), [`DateSystem::Excel1900`] otherwise. The serials are
    /// kept as the file holds them; dates are shown and computed from this day, and saving
    /// writes the same system.
    #[must_use]
    pub fn date_system(&self) -> DateSystem {
        self.dates
    }

    /// Whether the workbook counts its dates in the 1904 system.
    #[must_use]
    pub fn date1904(&self) -> bool {
        self.dates.is_1904()
    }

    /// Count the date serials from another day, as the file read says: the serials stay as
    /// they are, so each date shows another day, as in Excel. Recalculates.
    pub(crate) fn set_date_system(&mut self, dates: DateSystem) {
        if self.dates != dates {
            self.dates = dates;
            self.recalculate();
        }
    }

    /// Today as a serial of the workbook's own system, for `TODAY`, `NOW` and the rules on
    /// dates.
    pub(crate) fn today_serial(&self) -> Option<f64> {
        self.today.map(|today| self.dates.from_1900(today))
    }

    /// What a cell shows: its computed value for a formula, its input otherwise, and for an
    /// empty cell an array spills into, the value spilled there.
    #[must_use]
    pub fn value(&self, sheet: usize, cell: CellRef) -> Value {
        let Some(content) = self
            .sheets
            .get(sheet)
            .and_then(|sheet| sheet.cells.get(&cell))
        else {
            return self
                .values
                .get(sheet)
                .and_then(|values| values.get(&cell))
                .cloned()
                .unwrap_or(Value::Empty);
        };
        match &content.input {
            Input::Number(number) => Value::Number(*number),
            Input::Text(text) => Value::Text(text.clone()),
            Input::Bool(value) => Value::Bool(*value),
            Input::Formula(_) => self.values[sheet]
                .get(&cell)
                .cloned()
                .unwrap_or(Value::Empty),
        }
    }

    /// A cell's value as the locale shows it, with the cell's number format or, for a formula
    /// cell with none of its own, the format its operands give it, as Excel infers it: `=F2+1`
    /// with a date in `F2` shows a date. [`Workbook::shown_formats`] shows many cells at once.
    #[must_use]
    pub fn display(&self, sheet: usize, cell: CellRef, locale: Locale) -> String {
        self.shown_formats().display(sheet, cell, locale)
    }

    /// Type into a cell, as an editor does: `=` starts a formula, a number in the locale's
    /// notation is a number, a date or a time its serial, an empty text clears the cell. The
    /// format stays, also on a cell emptied before; a cell with no format of its own takes the
    /// one the typing asks for, as Excel does: `12%` a percent, `€ 10` a currency, `27/10/2026`
    /// a date.
    ///
    /// # Errors
    ///
    /// [`EditError::Formula`] for a formula that cannot be parsed, [`EditError::NoSuchSheet`],
    /// [`EditError::OutOfBounds`] past the grid or [`MAX_CELLS`].
    pub fn set_input(
        &mut self,
        sheet: usize,
        cell: CellRef,
        typed: &str,
        locale: Locale,
    ) -> Result<(), EditError> {
        let input = Input::parse_typed_on(typed, locale, self.today, self.dates)?;
        self.put(sheet, cell, input)?;
        self.recalculate();
        Ok(())
    }

    /// Set several cells in one recalculation, as a paste does.
    ///
    /// # Errors
    ///
    /// As [`Workbook::set_input`]; nothing is changed when one of the inputs is refused.
    pub fn set_inputs(
        &mut self,
        sheet: usize,
        inputs: &[(CellRef, String)],
        locale: Locale,
    ) -> Result<(), EditError> {
        let parsed = inputs
            .iter()
            .map(|(cell, typed)| {
                Input::parse_typed_on(typed, locale, self.today, self.dates)
                    .map(|input| (*cell, input))
            })
            .collect::<Result<Vec<_>, _>>()?;
        let backup = self
            .sheets
            .get(sheet)
            .cloned()
            .ok_or(EditError::NoSuchSheet(sheet))?;
        for (cell, input) in parsed {
            if let Err(error) = self.put(sheet, cell, input) {
                self.sheets[sheet] = backup;
                return Err(error);
            }
        }
        self.recalculate();
        Ok(())
    }

    /// Put an input into a cell, with the look its typing asks for, or empty it. A cell keeps
    /// its format when it is emptied, in its style's code, and takes it back when typed again.
    fn put(
        &mut self,
        sheet: usize,
        cell: CellRef,
        input: Option<(Input, Option<TypedLook>)>,
    ) -> Result<(), EditError> {
        if cell.row >= MAX_ROWS || cell.column >= MAX_COLUMNS {
            return Err(EditError::OutOfBounds);
        }
        let total = self.cell_count();
        let target = self
            .sheets
            .get_mut(sheet)
            .ok_or(EditError::NoSuchSheet(sheet))?;
        match input {
            Some((input, look)) => {
                let existing = target.cells.get(&cell).map(|content| content.format);
                if existing.is_none() {
                    limit_check(self.editable_cells, total, total + 1)?;
                }
                let mut format = existing.unwrap_or_default();
                if existing.is_none()
                    && let Some(kept) = self
                        .style(sheet, cell)
                        .number_format
                        .as_deref()
                        .and_then(NumberFormat::of_code)
                {
                    format = kept;
                    self.set_format_code(sheet, cell, None);
                }
                let has_code = self.style(sheet, cell).number_format.is_some();
                if format == NumberFormat::General && !has_code {
                    match look {
                        Some(TypedLook::Percent) => format = NumberFormat::Percent,
                        Some(TypedLook::Date) => format = NumberFormat::Date,
                        Some(TypedLook::DateTime) => format = NumberFormat::DateTime,
                        Some(TypedLook::Code(code)) => {
                            self.set_format_code(sheet, cell, Some(code));
                        }
                        None => {}
                    }
                }
                self.sheets[sheet]
                    .cells
                    .insert(cell, Cell::new(input, format));
            }
            None => {
                if let Some(content) = target.cells.remove(&cell)
                    && let Some(code) = content.format.code()
                {
                    self.set_format_code(sheet, cell, Some(code));
                }
            }
        }
        Ok(())
    }

    /// Set the number format of a cell; an empty cell keeps it, in its style's code, for what
    /// is typed there.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`].
    pub fn set_format(
        &mut self,
        sheet: usize,
        cell: CellRef,
        format: NumberFormat,
    ) -> Result<(), EditError> {
        let target = self
            .sheets
            .get_mut(sheet)
            .ok_or(EditError::NoSuchSheet(sheet))?;
        let format = match format {
            NumberFormat::Decimals(decimals) => NumberFormat::Decimals(decimals.min(10)),
            other => other,
        };
        if let Some(content) = target.cells.get_mut(&cell) {
            content.format = format;
            self.drop_format_code(sheet, cell);
        } else if cell.row < MAX_ROWS && cell.column < MAX_COLUMNS {
            self.set_format_code(sheet, cell, format.code());
        }
        Ok(())
    }

    /// Set the width of a column, in characters; `None` restores the default.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], [`EditError::OutOfBounds`] past the grid.
    pub fn set_column_width(
        &mut self,
        sheet: usize,
        column: u32,
        width: Option<f64>,
    ) -> Result<(), EditError> {
        if column >= MAX_COLUMNS {
            return Err(EditError::OutOfBounds);
        }
        let target = self
            .sheets
            .get_mut(sheet)
            .ok_or(EditError::NoSuchSheet(sheet))?;
        target.hidden_column_widths.remove(&column);
        match width.filter(|width| width.is_finite()) {
            Some(width) => {
                target.column_widths.insert(column, width.clamp(0.0, 255.0));
            }
            None => {
                target.column_widths.remove(&column);
            }
        }
        Ok(())
    }

    /// Add an empty sheet at the end and return its index.
    ///
    /// # Errors
    ///
    /// [`EditError::InvalidSheetName`], [`EditError::DuplicateSheetName`], or
    /// [`EditError::OutOfBounds`] past [`MAX_SHEETS`].
    pub fn add_sheet(&mut self, name: &str) -> Result<usize, EditError> {
        self.check_new_name(name, None)?;
        if self.sheets.len() >= MAX_SHEETS {
            return Err(EditError::OutOfBounds);
        }
        self.sheets.push(Sheet {
            name: name.to_owned(),
            ..Sheet::default()
        });
        self.values.push(HashMap::new());
        self.recalculate();
        Ok(self.sheets.len() - 1)
    }

    /// Rename a sheet; formulas that name it follow.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], [`EditError::InvalidSheetName`],
    /// [`EditError::DuplicateSheetName`].
    pub fn rename_sheet(&mut self, sheet: usize, name: &str) -> Result<(), EditError> {
        if sheet >= self.sheets.len() {
            return Err(EditError::NoSuchSheet(sheet));
        }
        self.check_new_name(name, Some(sheet))?;
        let old = self.sheets[sheet].name.clone();
        crate::edit::rename_references(&mut self.sheets, &mut self.names, &old, name);
        for table in self
            .sheets
            .iter_mut()
            .flat_map(|sheet| sheet.pivot_tables.iter_mut())
            .filter(|table| table.source_sheet.eq_ignore_ascii_case(&old))
        {
            name.clone_into(&mut table.source_sheet);
        }
        name.clone_into(&mut self.sheets[sheet].name);
        self.recalculate();
        Ok(())
    }

    /// Remove a sheet; formulas that named it show `#REF!`. When only hidden sheets are left, the
    /// first is shown.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], [`EditError::LastSheet`].
    pub fn remove_sheet(&mut self, sheet: usize) -> Result<(), EditError> {
        if sheet >= self.sheets.len() {
            return Err(EditError::NoSuchSheet(sheet));
        }
        if self.sheets.len() == 1 {
            return Err(EditError::LastSheet);
        }
        let removed = self.sheets.remove(sheet);
        self.values.remove(sheet);
        crate::edit::break_references_to_sheet(&mut self.sheets, &mut self.names, &removed.name);
        // The names of the removed sheet go with it; the later sheets move up by one.
        self.names.retain(|defined| defined.sheet != Some(sheet));
        for defined in &mut self.names {
            if let Some(index) = &mut defined.sheet
                && *index > sheet
            {
                *index -= 1;
            }
        }
        self.keep_a_sheet_shown();
        self.recalculate();
        Ok(())
    }

    /// Insert `count` empty rows before `at`; cells below move down and formulas follow them.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], [`EditError::OutOfBounds`] when content would leave the grid.
    pub fn insert_rows(&mut self, sheet: usize, at: u32, count: u32) -> Result<(), EditError> {
        self.shift(sheet, crate::edit::Shift::InsertRows { at, count })
    }

    /// Delete `count` rows from `at`; formulas that named a deleted cell show `#REF!`.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`].
    pub fn delete_rows(&mut self, sheet: usize, at: u32, count: u32) -> Result<(), EditError> {
        self.shift(sheet, crate::edit::Shift::DeleteRows { at, count })
    }

    /// Insert `count` empty columns before `at`.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], [`EditError::OutOfBounds`] when content would leave the grid.
    pub fn insert_columns(&mut self, sheet: usize, at: u32, count: u32) -> Result<(), EditError> {
        self.shift(sheet, crate::edit::Shift::InsertColumns { at, count })
    }

    /// Delete `count` columns from `at`.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`].
    pub fn delete_columns(&mut self, sheet: usize, at: u32, count: u32) -> Result<(), EditError> {
        self.shift(sheet, crate::edit::Shift::DeleteColumns { at, count })
    }

    /// Move `count` rows from `from` so they land before the row `to` has now, as dragging row
    /// headers does: the rows between close the gap, and every formula follows the cells it
    /// names. A move onto itself changes nothing.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], [`EditError::OutOfBounds`] past the grid or when the move
    /// would split a merged range.
    pub fn move_rows(
        &mut self,
        sheet: usize,
        from: u32,
        count: u32,
        to: u32,
    ) -> Result<(), EditError> {
        self.move_band(sheet, from, count, to, true)
    }

    /// Move `count` columns from `from` so they land before the column `to` has now.
    ///
    /// # Errors
    ///
    /// As [`Workbook::move_rows`].
    pub fn move_columns(
        &mut self,
        sheet: usize,
        from: u32,
        count: u32,
        to: u32,
    ) -> Result<(), EditError> {
        self.move_band(sheet, from, count, to, false)
    }

    fn move_band(
        &mut self,
        sheet: usize,
        from: u32,
        count: u32,
        to: u32,
        rows: bool,
    ) -> Result<(), EditError> {
        let target = self
            .sheets
            .get(sheet)
            .ok_or(EditError::NoSuchSheet(sheet))?;
        let limit = if rows { MAX_ROWS } else { MAX_COLUMNS };
        let end = from.checked_add(count).ok_or(EditError::OutOfBounds)?;
        if end > limit || to > limit {
            return Err(EditError::OutOfBounds);
        }
        if count == 0 || (from..=end).contains(&to) {
            return Ok(());
        }
        // A merged range must move whole or stay whole: one the block or the place it lands
        // cuts through would come apart.
        let (low, high) = (from.min(to), end.max(to));
        let cuts = |first: u32, last: u32, edge: u32| first < edge && edge <= last;
        for merge in &target.merges {
            let (first, last) = if rows {
                (merge.first_row, merge.last_row)
            } else {
                (merge.first_column, merge.last_column)
            };
            if last < low || first >= high {
                continue;
            }
            if cuts(first, last, from) || cuts(first, last, end) || cuts(first, last, to) {
                return Err(EditError::OutOfBounds);
            }
        }
        let shift = if rows {
            crate::edit::Shift::MoveRows { from, count, to }
        } else {
            crate::edit::Shift::MoveColumns { from, count, to }
        };
        self.shift(sheet, shift)
    }

    fn shift(&mut self, sheet: usize, shift: crate::edit::Shift) -> Result<(), EditError> {
        if sheet >= self.sheets.len() {
            return Err(EditError::NoSuchSheet(sheet));
        }
        crate::edit::shift(&mut self.sheets, &mut self.names, sheet, shift)?;
        self.recalculate();
        Ok(())
    }

    /// Copy the cells of a rectangle so its top-left corner lands on `to`, formulas adjusted as
    /// a paste adjusts them: relative references move with the cell, absolute ones stay. The
    /// merged ranges inside the rectangle are merged again where they land, and the merges the
    /// target rectangle touched before are undone, as Excel pastes merged cells.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], [`EditError::OutOfBounds`] past the grid or [`MAX_CELLS`].
    pub fn copy_range(
        &mut self,
        sheet: usize,
        from: (CellRef, CellRef),
        target_sheet: usize,
        to: CellRef,
    ) -> Result<(), EditError> {
        let source = self
            .sheets
            .get(sheet)
            .ok_or(EditError::NoSuchSheet(sheet))?;
        if target_sheet >= self.sheets.len() {
            return Err(EditError::NoSuchSheet(target_sheet));
        }
        let (start, end) = from;
        let (top, left) = (start.row.min(end.row), start.column.min(end.column));
        let (bottom, right) = (start.row.max(end.row), start.column.max(end.column));
        let row_offset = i64::from(to.row) - i64::from(top);
        let column_offset = i64::from(to.column) - i64::from(left);
        let mut copies = Vec::new();
        for row in top..=bottom {
            for (cell, content) in source
                .cells
                .range(CellRef::new(row, left)..=CellRef::new(row, right))
            {
                let target = CellRef::new(
                    u32::try_from(i64::from(cell.row) + row_offset)
                        .map_err(|_| EditError::OutOfBounds)?,
                    u32::try_from(i64::from(cell.column) + column_offset)
                        .map_err(|_| EditError::OutOfBounds)?,
                );
                if target.row >= MAX_ROWS || target.column >= MAX_COLUMNS {
                    return Err(EditError::OutOfBounds);
                }
                let input = match &content.input {
                    Input::Formula(expression) => Input::Formula(Box::new(
                        crate::edit::offset_relative(expression, row_offset, column_offset),
                    )),
                    other => other.clone(),
                };
                copies.push((
                    target,
                    Cell {
                        input,
                        format: content.format,
                        general_kept: content.general_kept,
                    },
                ));
            }
        }
        let (target_bottom, target_right) = (
            to.row.saturating_add(bottom - top),
            to.column.saturating_add(right - left),
        );
        let overwritten =
            self.content_in(target_sheet, to, CellRef::new(target_bottom, target_right));
        let before = self.cell_count();
        self.check_cell_growth(before, before - overwritten + copies.len())?;
        // A paste brings the look of its cells along.
        let style_copies: Vec<(CellRef, u32)> = (top..=bottom)
            .flat_map(|row| {
                source
                    .styles
                    .range(CellRef::new(row, left)..=CellRef::new(row, right))
                    .filter_map(|(cell, style)| {
                        let row = u32::try_from(i64::from(cell.row) + row_offset).ok()?;
                        let column = u32::try_from(i64::from(cell.column) + column_offset).ok()?;
                        Some((CellRef::new(row, column), *style))
                    })
                    .collect::<Vec<_>>()
            })
            .collect();
        // The target rectangle is cleared first, so empty source cells empty their targets.
        let target = &mut self.sheets[target_sheet];
        let clear: Vec<CellRef> = (to.row..=target_bottom)
            .flat_map(|row| {
                target
                    .cells
                    .range(CellRef::new(row, to.column)..=CellRef::new(row, target_right))
                    .map(|(cell, _)| *cell)
                    .collect::<Vec<_>>()
            })
            .collect();
        for cell in clear {
            target.cells.remove(&cell);
        }
        for (cell, content) in copies {
            target.cells.insert(cell, content);
        }
        target.styles.retain(|cell, _| {
            !(to.row..=target_bottom).contains(&cell.row)
                || !(to.column..=target_right).contains(&cell.column)
        });
        for (cell, style) in style_copies {
            if cell.row < MAX_ROWS && cell.column < MAX_COLUMNS {
                target.styles.insert(cell, style);
            }
        }
        self.paste_merges(sheet, (top, left, bottom, right), target_sheet, to);
        self.recalculate();
        Ok(())
    }

    /// Merge again where they land the merges lying all inside a copied rectangle, undoing the
    /// merges of the target the paste lands on first.
    fn paste_merges(
        &mut self,
        sheet: usize,
        (top, left, bottom, right): (u32, u32, u32, u32),
        target_sheet: usize,
        to: CellRef,
    ) {
        let offset = (
            i64::from(to.row) - i64::from(top),
            i64::from(to.column) - i64::from(left),
        );
        let copies = copied_merges(
            &self.sheets[sheet].merges,
            (top, left, bottom, right),
            offset,
        );
        let landing = CellRange {
            first_row: to.row,
            first_column: to.column,
            last_row: to.row.saturating_add(bottom - top),
            last_column: to.column.saturating_add(right - left),
        };
        let merges = &mut self.sheets[target_sheet].merges;
        merges.retain(|merge| !overlaps(merge, &landing));
        merges.extend(copies);
    }

    /// Empty every cell of a rectangle.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`].
    pub fn clear_range(&mut self, sheet: usize, from: (CellRef, CellRef)) -> Result<(), EditError> {
        let target = self
            .sheets
            .get_mut(sheet)
            .ok_or(EditError::NoSuchSheet(sheet))?;
        let (start, end) = from;
        let (top, left) = (start.row.min(end.row), start.column.min(end.column));
        let (bottom, right) = (start.row.max(end.row), start.column.max(end.column));
        let cleared: Vec<CellRef> = (top..=bottom)
            .flat_map(|row| {
                target
                    .cells
                    .range(CellRef::new(row, left)..=CellRef::new(row, right))
                    .map(|(cell, _)| *cell)
                    .collect::<Vec<_>>()
            })
            .collect();
        for cell in cleared {
            self.put(sheet, cell, None)?;
        }
        self.recalculate();
        Ok(())
    }

    /// How many cells have content, over every sheet: what [`MAX_CELLS`] and the editable
    /// limit count.
    #[must_use]
    pub fn cell_count(&self) -> usize {
        self.sheets.iter().map(|sheet| sheet.cells.len()).sum()
    }

    /// How many cells of a sheet have content in the rectangle from `first` to `last`.
    pub(crate) fn content_in(&self, sheet: usize, first: CellRef, last: CellRef) -> usize {
        self.sheets.get(sheet).map_or(0, |target| {
            (first.row..=last.row)
                .map(|row| {
                    target
                        .cells
                        .range(CellRef::new(row, first.column)..=CellRef::new(row, last.column))
                        .count()
                })
                .sum()
        })
    }

    /// The most cells with content an edit may grow the workbook to, or `None` for
    /// [`MAX_CELLS`] alone.
    #[must_use]
    pub fn editable_cells(&self) -> Option<usize> {
        self.editable_cells
    }

    /// Refuse, with [`EditError::TooLargeToEdit`], every edit that would grow the workbook past
    /// `limit` cells with content; `None` lifts it. An edit that does not add cells is allowed
    /// even above it. [`MAX_CELLS`] stays the hard cap either way.
    pub fn set_editable_cells(&mut self, limit: Option<usize>) {
        self.editable_cells = limit;
    }

    /// Refuse an edit that takes the cells with content from `before` to `after`: past
    /// [`MAX_CELLS`], or past the editable limit, when it grows the workbook.
    pub(crate) fn check_cell_growth(&self, before: usize, after: usize) -> Result<(), EditError> {
        limit_check(self.editable_cells, before, after)
    }

    /// Recompute every formula.
    pub(crate) fn recalculate(&mut self) {
        let computed = evaluate::evaluate_workbook(self);
        self.values = computed.values;
        self.spills = computed.spills;
        self.touch();
    }

    /// Recompute the formulas after rows were hidden or shown, when one of them reads which
    /// rows are: SUBTOTAL and AGGREGATE leave hidden rows out.
    pub(crate) fn recalculate_for_hidden_rows(&mut self) {
        let reads = self.sheets.iter().any(|sheet| {
            sheet.cells.values().any(
                |cell| matches!(&cell.input, Input::Formula(expression) if reads_hidden_rows(expression)),
            )
        });
        if reads {
            self.recalculate();
        }
    }

    /// Mark the workbook changed for whoever keeps what it drew from it, values unchanged.
    pub(crate) fn touch(&mut self) {
        static NEXT_REVISION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        self.revision = NEXT_REVISION.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    }

    pub(crate) fn check_new_name(
        &self,
        name: &str,
        except: Option<usize>,
    ) -> Result<(), EditError> {
        let length = name.chars().count();
        if length == 0
            || length > 31
            || name
                .chars()
                .any(|character| matches!(character, ':' | '\\' | '/' | '?' | '*' | '[' | ']'))
            || name.starts_with('\'')
            || name.ends_with('\'')
        {
            return Err(EditError::InvalidSheetName);
        }
        if self
            .sheet_index(name)
            .is_some_and(|existing| Some(existing) != except)
        {
            return Err(EditError::DuplicateSheetName(name.to_owned()));
        }
        Ok(())
    }

    /// The names the workbook defines, the workbook's first, then each sheet's own.
    #[must_use]
    pub fn defined_names(&self) -> &[DefinedName] {
        &self.names
    }

    /// What a name a formula of `sheet` reads refers to: the sheet's own name before the
    /// workbook's. Names are compared without case, as Excel compares them.
    pub(crate) fn defined_name(&self, sheet: usize, name: &str) -> Option<&Expr> {
        let named = |defined: &&DefinedName| defined.name.eq_ignore_ascii_case(name);
        self.names
            .iter()
            .filter(named)
            .find(|defined| defined.sheet == Some(sheet))
            .or_else(|| {
                self.names
                    .iter()
                    .filter(named)
                    .find(|defined| defined.sheet.is_none())
            })
            .map(|defined| &defined.expression)
    }

    /// Define a name, or change what it refers to: `formula` is typed as in a cell, with or
    /// without its `=`, in `locale`; `sheet` keeps the name to one sheet.
    ///
    /// # Errors
    ///
    /// [`EditError::InvalidName`] for a name Excel refuses, [`EditError::NoSuchSheet`],
    /// [`EditError::Formula`] for a formula that cannot be parsed.
    pub fn set_defined_name(
        &mut self,
        name: &str,
        sheet: Option<usize>,
        formula: &str,
        locale: Locale,
    ) -> Result<(), EditError> {
        if !is_valid_name(name) {
            return Err(EditError::InvalidName);
        }
        if let Some(sheet) = sheet
            && sheet >= self.sheets.len()
        {
            return Err(EditError::NoSuchSheet(sheet));
        }
        let text = formula.trim();
        let text = text.strip_prefix('=').unwrap_or(text);
        let expression = crate::formula::parse_formula_in(text, locale)?;
        // A file keeps the sheet of every reference a name makes, as Excel's name manager does.
        let home = &self.sheets[sheet.unwrap_or(0)].name;
        let expression = crate::edit::qualify_references(&expression, home);
        let defined = DefinedName {
            name: name.to_owned(),
            sheet,
            expression,
            hidden: false,
        };
        match self
            .names
            .iter_mut()
            .find(|known| known.sheet == sheet && known.name.eq_ignore_ascii_case(name))
        {
            Some(known) => *known = defined,
            None => self.names.push(defined),
        }
        self.recalculate();
        Ok(())
    }

    /// Write a comment on a cell, or remove it with an empty text.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], [`EditError::OutOfBounds`] for a cell past the grid or a text
    /// longer than [`MAX_COMMENT_CHARS`].
    pub fn set_comment(
        &mut self,
        sheet: usize,
        cell: CellRef,
        author: &str,
        text: &str,
    ) -> Result<(), EditError> {
        let Some(target) = self.sheets.get_mut(sheet) else {
            return Err(EditError::NoSuchSheet(sheet));
        };
        if cell.row >= MAX_ROWS
            || cell.column >= MAX_COLUMNS
            || text.chars().count() > MAX_COMMENT_CHARS
            || author.chars().count() > MAX_COMMENT_CHARS
        {
            return Err(EditError::OutOfBounds);
        }
        let text = text.replace("\r\n", "\n");
        if text.trim().is_empty() {
            target.comments.remove(&cell);
        } else if let Some(known) = target.comments.get_mut(&cell) {
            known.text = text;
            if known.author.is_empty() {
                author.trim().clone_into(&mut known.author);
            }
        } else {
            target.comments.insert(
                cell,
                Comment {
                    author: author.trim().to_owned(),
                    text,
                    ..Comment::default()
                },
            );
        }
        Ok(())
    }

    /// Open a thread on a cell, as Excel 365 does, in place of any comment it had.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], [`EditError::OutOfBounds`] for a cell past the grid or a text
    /// too long, [`EditError::InvalidComment`] for an empty text or a date not in ISO 8601.
    pub fn start_comment_thread(
        &mut self,
        sheet: usize,
        cell: CellRef,
        author: &str,
        text: &str,
        date: Option<&str>,
    ) -> Result<(), EditError> {
        let (author, text, date) = comment_parts(author, text, date)?;
        if cell.row >= MAX_ROWS || cell.column >= MAX_COLUMNS {
            return Err(EditError::OutOfBounds);
        }
        let target = self
            .sheets
            .get_mut(sheet)
            .ok_or(EditError::NoSuchSheet(sheet))?;
        target.comments.insert(
            cell,
            Comment {
                author,
                text,
                date,
                threaded: true,
                ..Comment::default()
            },
        );
        Ok(())
    }

    /// Answer the comment of a cell; a note answered becomes a thread.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], [`EditError::OutOfBounds`] for a text too long,
    /// [`EditError::InvalidComment`] when the cell has no comment, the thread is full, the text
    /// is empty or the date is not in ISO 8601.
    pub fn reply_to_comment(
        &mut self,
        sheet: usize,
        cell: CellRef,
        author: &str,
        text: &str,
        date: Option<&str>,
    ) -> Result<(), EditError> {
        let (author, text, date) = comment_parts(author, text, date)?;
        let comment = self.comment_mut(sheet, cell)?;
        if comment.replies.len() >= MAX_COMMENT_REPLIES {
            return Err(EditError::InvalidComment);
        }
        comment.threaded = true;
        comment.replies.push(CommentReply { author, text, date });
        Ok(())
    }

    /// Mark the thread of a cell resolved or open again; a note marked becomes a thread.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], [`EditError::InvalidComment`] when the cell has no comment.
    pub fn set_comment_resolved(
        &mut self,
        sheet: usize,
        cell: CellRef,
        resolved: bool,
    ) -> Result<(), EditError> {
        let comment = self.comment_mut(sheet, cell)?;
        comment.threaded = true;
        comment.resolved = resolved;
        Ok(())
    }

    /// Remove a reply of the thread of a cell, by its position.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], [`EditError::InvalidComment`] when the cell has no comment or
    /// no reply at that position.
    pub fn remove_comment_reply(
        &mut self,
        sheet: usize,
        cell: CellRef,
        reply: usize,
    ) -> Result<(), EditError> {
        let comment = self.comment_mut(sheet, cell)?;
        if reply >= comment.replies.len() {
            return Err(EditError::InvalidComment);
        }
        comment.replies.remove(reply);
        Ok(())
    }

    fn comment_mut(&mut self, sheet: usize, cell: CellRef) -> Result<&mut Comment, EditError> {
        self.sheets
            .get_mut(sheet)
            .ok_or(EditError::NoSuchSheet(sheet))?
            .comments
            .get_mut(&cell)
            .ok_or(EditError::InvalidComment)
    }

    /// Remove a name; formulas that read it show `#NAME?`. False when the workbook has none.
    pub fn remove_defined_name(&mut self, name: &str, sheet: Option<usize>) -> bool {
        let before = self.names.len();
        self.names
            .retain(|known| !(known.sheet == sheet && known.name.eq_ignore_ascii_case(name)));
        let removed = self.names.len() < before;
        if removed {
            self.recalculate();
        }
        removed
    }

    /// The separator of the csv or tsv the workbook was read from, so a save writes the file
    /// back as it came; `None` for any other file.
    #[must_use]
    pub fn delimiter(&self) -> Option<char> {
        self.delimiter
    }

    /// The pictures and charts of a sheet, the charts drawn again from the values the cells hold
    /// now, so a chart follows an edit; a sheet whose drawing is not carried gives what it was
    /// read with. The numbers of the charts are written as Italian writes them; see
    /// [`Workbook::pictures_in`].
    #[must_use]
    pub fn pictures(&self, sheet: usize) -> Vec<SheetDrawing> {
        self.pictures_in(sheet, Locale::Italian)
    }

    /// The pictures and charts of a sheet as [`Workbook::pictures`] gives them, the numbers of
    /// the charts' axes and labels written as `locale` writes them.
    #[must_use]
    pub fn pictures_in(&self, sheet: usize, locale: Locale) -> Vec<SheetDrawing> {
        let Some(content) = self.sheets.get(sheet) else {
            return Vec::new();
        };
        let Some(drawing) = &content.drawing else {
            return content.pictures.clone();
        };
        let layout = self.drawing_layout(sheet);
        let values = |formula: &str| {
            let (name, range) = chart_formula_range(formula)?;
            let index = self.sheet_index(&name)?;
            let area = u64::from(range.last_row - range.first_row + 1)
                * u64::from(range.last_column - range.first_column + 1);
            if area > 100_000 {
                return None;
            }
            let mut found = Vec::new();
            for row in range.first_row..=range.last_row {
                for column in range.first_column..=range.last_column {
                    found.push(match self.value(index, CellRef::new(row, column)) {
                        Value::Number(number) => ChartValue::Number(number),
                        Value::Empty => ChartValue::Empty,
                        Value::Text(text) => ChartValue::Text(text),
                        Value::Bool(flag) => {
                            ChartValue::Text(if flag { "TRUE" } else { "FALSE" }.to_owned())
                        }
                        Value::Error(kind) => ChartValue::Text(kind.code().to_owned()),
                    });
                }
            }
            Some(found)
        };
        let drawn = redraw_carried_drawing(
            drawing,
            self.theme.as_ref(),
            &layout,
            &Limits::default(),
            &values,
            locale.into(),
        );
        if drawn.is_empty() {
            content.pictures.clone()
        } else {
            drawn
        }
    }

    /// Which computation the workbook's values are from: it changes with every edit, and a copy
    /// keeps its own, so a host can keep what it drew from the values until it changes.
    #[must_use]
    pub fn revision(&self) -> u64 {
        self.revision
    }

    /// The ranges the arrays of a sheet's formulas fill, each by the formula's cell.
    #[must_use]
    pub fn spills(&self, sheet: usize) -> Vec<(CellRef, CellRange)> {
        self.spills
            .get(sheet)
            .map(|spills| {
                spills
                    .iter()
                    .map(|(anchor, range)| (*anchor, *range))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// The cell of the formula whose array reaches a cell, the formula's own cell included.
    #[must_use]
    pub fn spill_anchor(&self, sheet: usize, cell: CellRef) -> Option<CellRef> {
        self.spills
            .get(sheet)?
            .iter()
            .find_map(|(anchor, range)| range.contains(cell.row, cell.column).then_some(*anchor))
    }

    /// The formula of a cell, parsed, if it holds one.
    #[must_use]
    pub fn formula(&self, sheet: usize, cell: CellRef) -> Option<&Expr> {
        match &self.sheets.get(sheet)?.cells.get(&cell)?.input {
            Input::Formula(expression) => Some(expression),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests;

/// Whether Excel accepts a name: a letter, `_` or `\\` first, then letters, digits, `.` and `_`,
/// at most 255 characters, neither a cell such as `A1` or `R1C1` nor `TRUE` or `FALSE`.
pub(crate) fn is_valid_name(name: &str) -> bool {
    let mut characters = name.chars();
    let Some(first) = characters.next() else {
        return false;
    };
    if !(first.is_alphabetic() || first == '_' || first == '\\') || name.chars().count() > 255 {
        return false;
    }
    if !characters
        .all(|character| character.is_alphanumeric() || matches!(character, '.' | '_' | '\\'))
    {
        return false;
    }
    let upper = name.to_ascii_uppercase();
    if matches!(
        upper.as_str(),
        "TRUE" | "FALSE" | "VERO" | "FALSO" | "R" | "C"
    ) {
        return false;
    }
    let looks_like_cell = CellRef::parse(&upper).is_some();
    let looks_like_r1c1 = upper.strip_prefix('R').is_some_and(|rest| {
        let digits = rest.chars().take_while(char::is_ascii_digit).count();
        rest[digits..]
            .strip_prefix('C')
            .is_some_and(|columns| columns.chars().all(|character| character.is_ascii_digit()))
    });
    !looks_like_cell && !looks_like_r1c1
}
