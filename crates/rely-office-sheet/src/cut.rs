// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Cut and paste: the cells of a rectangle moved elsewhere, with what belongs to them, and the
//! formulas of the workbook that read them following them.

use std::collections::BTreeMap;

use rely_office_core::{CellRange, ConditionalFormat, DataValidation};

use crate::address::{CellRef, MAX_COLUMNS, MAX_ROWS};
use crate::charts::rewrite_chart_formulas;
use crate::edit::transform;
use crate::formula::{CellAddress, Expr, RangeAddress};
use crate::model::{Cell, Comment, DefinedName, EditError, Sheet, Workbook};
use crate::rules::{MAX_RULES, format_formulas, rewrite_rule_formula, rewrite_rule_formulas};
use crate::styling::MAX_MERGES;
use crate::value::{Input, Value};

/// The rectangle a cut takes and the cell its top-left corner lands on.
#[derive(Debug, Clone, Copy)]
struct Cut {
    top: u32,
    left: u32,
    bottom: u32,
    right: u32,
    to: CellRef,
}

impl Cut {
    fn inside(self, cell: CellRef) -> bool {
        (self.top..=self.bottom).contains(&cell.row)
            && (self.left..=self.right).contains(&cell.column)
    }

    fn holds(self, range: &CellRange) -> bool {
        self.inside(CellRef::new(range.first_row, range.first_column))
            && self.inside(CellRef::new(range.last_row, range.last_column))
    }

    /// Whether every range of a rule lies inside the rectangle, so the rule moves with it.
    fn holds_all(self, ranges: &[CellRange]) -> bool {
        !ranges.is_empty() && ranges.iter().all(|range| self.holds(range))
    }

    /// The last row and column the cut lands on.
    fn landing_end(self) -> (u32, u32) {
        (
            self.to.row + (self.bottom - self.top),
            self.to.column + (self.right - self.left),
        )
    }

    /// Whether a cell lies where the cut lands.
    fn covers(self, cell: CellRef) -> bool {
        let (bottom, right) = self.landing_end();
        (self.to.row..=bottom).contains(&cell.row)
            && (self.to.column..=right).contains(&cell.column)
    }

    fn overlaps_landing(self, range: &CellRange) -> bool {
        let (bottom, right) = self.landing_end();
        range.first_row <= bottom
            && range.last_row >= self.to.row
            && range.first_column <= right
            && range.last_column >= self.to.column
    }

    /// Where a cell of the rectangle lands.
    fn cell(self, cell: CellRef) -> CellRef {
        CellRef::new(
            cell.row - self.top + self.to.row,
            cell.column - self.left + self.to.column,
        )
    }

    /// The entries of a map taken from the rectangle, at the cells they land on.
    fn land<T>(self, entries: Vec<(CellRef, T)>) -> impl Iterator<Item = (CellRef, T)> {
        entries
            .into_iter()
            .map(move |(cell, value)| (self.cell(cell), value))
    }

    fn range(self, range: CellRange) -> CellRange {
        let first = self.cell(CellRef::new(range.first_row, range.first_column));
        let last = self.cell(CellRef::new(range.last_row, range.last_column));
        CellRange {
            first_row: first.row,
            first_column: first.column,
            last_row: last.row,
            last_column: last.column,
        }
    }
}

/// How a cut rewrites the formulas that read its cells.
#[derive(Debug, Clone, Copy)]
struct Follow<'a> {
    cut: Cut,
    /// The name of the sheet the cells are taken from, as written and in lower case.
    source: &'a str,
    lower_source: &'a str,
    /// The name of the sheet the cells go to, when it is another one.
    target: Option<&'a str>,
}

/// Where a formula is read from, for its references that name no sheet.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Reader {
    /// A formula that stays where it is, on the source sheet (`true`) or on another one.
    Stays(bool),
    /// A formula the cut moves: written on the source sheet, it lands on the target.
    Moves,
}

impl Follow<'_> {
    /// A formula after the cut: a reference to the source sheet that lies all inside the
    /// rectangle names where its cells went, and the others still name the cells they named, so
    /// a moved formula that lands on another sheet names the source for them. With
    /// `absolute_only` only references absolute in row and column follow: a rule reads its
    /// relative references from each cell it covers, so they do not name fixed cells.
    fn read(self, expression: &Expr, reader: Reader, absolute_only: bool) -> Expr {
        let names_source = |sheet: &Option<String>| match sheet {
            None => reader != Reader::Stays(false),
            Some(name) => name.to_lowercase() == self.lower_source,
        };
        let fixed = |address: &CellAddress| {
            !absolute_only || (address.absolute_row && address.absolute_column)
        };
        // A followed reference names the target sheet, unless it names none and its formula
        // lands there too.
        let followed_sheet = |sheet: &Option<String>| match (self.target, sheet) {
            (Some(name), Some(_)) => Some(name.to_owned()),
            (Some(name), None) if reader != Reader::Moves => Some(name.to_owned()),
            _ => sheet.clone(),
        };
        // A moved formula that lands on another sheet names the source for the cells that
        // stayed.
        let kept_sheet = |sheet: &Option<String>| match (self.target, sheet) {
            (Some(_), None) if reader == Reader::Moves => Some(self.source.to_owned()),
            _ => sheet.clone(),
        };
        let cut = self.cut;
        transform(expression, &mut |node| match node {
            Expr::Cell(address) => {
                let follows =
                    names_source(&address.sheet) && fixed(address) && cut.inside(address.cell);
                let (sheet, cell) = if follows {
                    (followed_sheet(&address.sheet), cut.cell(address.cell))
                } else {
                    (kept_sheet(&address.sheet), address.cell)
                };
                Some(Expr::Cell(CellAddress {
                    sheet,
                    cell,
                    ..address.clone()
                }))
            }
            Expr::Range(range) => {
                let follows = !range.whole_columns
                    && names_source(&range.sheet)
                    && fixed(&range.start)
                    && fixed(&range.end)
                    && cut.inside(range.start.cell)
                    && cut.inside(range.end.cell);
                let corner = |address: &CellAddress| {
                    if follows {
                        CellAddress {
                            sheet: followed_sheet(&address.sheet),
                            cell: cut.cell(address.cell),
                            ..address.clone()
                        }
                    } else {
                        CellAddress {
                            sheet: kept_sheet(&address.sheet),
                            ..address.clone()
                        }
                    }
                };
                Some(Expr::Range(RangeAddress {
                    sheet: if follows {
                        followed_sheet(&range.sheet)
                    } else {
                        kept_sheet(&range.sheet)
                    },
                    start: corner(&range.start),
                    end: corner(&range.end),
                    whole_columns: range.whole_columns,
                }))
            }
            _ => None,
        })
    }
}

/// What a cut takes from its sheet.
#[derive(Default)]
struct Taken {
    cells: Vec<(CellRef, Cell)>,
    styles: Vec<(CellRef, u32)>,
    comments: Vec<(CellRef, Comment)>,
    stored: Vec<(CellRef, (Expr, Value))>,
    merges: Vec<CellRange>,
    formats: Vec<ConditionalFormat>,
    validations: Vec<DataValidation>,
}

/// Take the entries of a map that lie inside the rectangle.
fn take_inside<T>(map: &mut BTreeMap<CellRef, T>, cut: Cut) -> Vec<(CellRef, T)> {
    let inside: Vec<CellRef> = map
        .keys()
        .filter(|cell| cut.inside(**cell))
        .copied()
        .collect();
    inside
        .into_iter()
        .filter_map(|cell| map.remove(&cell).map(|value| (cell, value)))
        .collect()
}

impl Taken {
    /// Take from a sheet what lies inside the rectangle.
    fn from(sheet: &mut Sheet, cut: Cut) -> Self {
        let mut taken = Self {
            cells: take_inside(&mut sheet.cells, cut),
            styles: take_inside(&mut sheet.styles, cut),
            comments: take_inside(&mut sheet.comments, cut),
            stored: take_inside(&mut sheet.stored, cut),
            ..Self::default()
        };
        (taken.merges, sheet.merges) = std::mem::take(&mut sheet.merges)
            .into_iter()
            .partition(|merge| cut.holds(merge));
        (taken.formats, sheet.conditional_formats) = std::mem::take(&mut sheet.conditional_formats)
            .into_iter()
            .partition(|format| cut.holds_all(&format.ranges));
        (taken.validations, sheet.validations) = std::mem::take(&mut sheet.validations)
            .into_iter()
            .partition(|validation| cut.holds_all(&validation.ranges));
        taken
    }

    /// Put what was taken where the cut lands, replacing what those cells held.
    fn land(self, sheet: &mut Sheet, cut: Cut) {
        sheet.cells.retain(|cell, _| !cut.covers(*cell));
        sheet.styles.retain(|cell, _| !cut.covers(*cell));
        sheet.comments.retain(|cell, _| !cut.covers(*cell));
        sheet.stored.retain(|cell, _| !cut.covers(*cell));
        sheet.merges.retain(|merge| !cut.overlaps_landing(merge));
        sheet.cells.extend(cut.land(self.cells));
        sheet.styles.extend(cut.land(self.styles));
        sheet.comments.extend(cut.land(self.comments));
        sheet.stored.extend(cut.land(self.stored));
        sheet
            .merges
            .extend(self.merges.into_iter().map(|merge| cut.range(merge)));
        let moved_ranges =
            |ranges: &[CellRange]| ranges.iter().map(|range| cut.range(*range)).collect();
        sheet
            .conditional_formats
            .extend(self.formats.into_iter().map(|mut format| {
                format.ranges = moved_ranges(&format.ranges);
                format
            }));
        sheet
            .validations
            .extend(self.validations.into_iter().map(|mut validation| {
                validation.ranges = moved_ranges(&validation.ranges);
                validation
            }));
    }
}

impl Follow<'_> {
    /// Make every formula of the workbook that reads the cells taken from `source` follow them.
    fn rewrite_workbook(self, sheets: &mut [Sheet], names: &mut [DefinedName], source: usize) {
        for (index, sheet) in sheets.iter_mut().enumerate() {
            let reader = Reader::Stays(index == source);
            let mut read = |expression: &Expr| self.read(expression, reader, false);
            for content in sheet.cells.values_mut() {
                if let Input::Formula(expression) = &mut content.input {
                    **expression = read(expression);
                }
            }
            for (expression, _) in sheet.stored.values_mut() {
                *expression = read(expression);
            }
            rewrite_chart_formulas(sheet, &mut read);
            rewrite_rule_formulas(sheet, &mut |expression: &Expr| {
                self.read(expression, reader, true)
            });
        }
        for defined in names {
            let reader = Reader::Stays(defined.sheet == Some(source));
            defined.expression = self.read(&defined.expression, reader, false);
        }
    }

    /// Rewrite the formulas the cut moves.
    fn rewrite_taken(self, taken: &mut Taken) {
        let mut moved = |expression: &Expr| self.read(expression, Reader::Moves, false);
        for (_, content) in &mut taken.cells {
            if let Input::Formula(expression) = &mut content.input {
                **expression = moved(expression);
            }
        }
        for (_, (expression, _)) in &mut taken.stored {
            *expression = moved(expression);
        }
        for format in &mut taken.formats {
            for formula in format_formulas(format) {
                rewrite_rule_formula(formula, &mut moved);
            }
        }
        for validation in &mut taken.validations {
            for formula in &mut validation.formulas {
                rewrite_rule_formula(formula, &mut moved);
            }
        }
    }
}

impl Workbook {
    /// Move the cells of a rectangle so its top-left corner lands on `to`, as a cut and paste
    /// does. The cells go with their formulas, looks and comments, and with the merges that lie
    /// all inside the rectangle and the conditional formats and validations whose ranges all
    /// do; the cells the rectangle leaves are empty and without a look, and what the cells it
    /// lands on held is replaced.
    ///
    /// The formulas keep reading the cells they read: a moved formula's reference to a cell
    /// outside the rectangle still names that cell, with the source sheet's name when the cells
    /// go to another sheet, and a reference anywhere in the workbook that lies all inside the
    /// rectangle names where its cells went. A rule that stays follows only with its absolute
    /// references, as it reads the relative ones from each cell it covers. A reference to a
    /// cell the move lands on still names that cell, and the pivot tables, the filter and the
    /// pictures and charts stay where they were.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], [`EditError::OutOfBounds`] past the grid, or past
    /// [`MAX_MERGES`] or [`MAX_RULES`] on the target sheet.
    pub fn move_range(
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
        let Some(landing) = self.sheets.get(target_sheet) else {
            return Err(EditError::NoSuchSheet(target_sheet));
        };
        let (start, end) = from;
        let cut = Cut {
            top: start.row.min(end.row),
            left: start.column.min(end.column),
            bottom: start.row.max(end.row),
            right: start.column.max(end.column),
            to,
        };
        let target_bottom = to.row.checked_add(cut.bottom - cut.top);
        let target_right = to.column.checked_add(cut.right - cut.left);
        let (Some(target_bottom), Some(target_right)) = (target_bottom, target_right) else {
            return Err(EditError::OutOfBounds);
        };
        if target_bottom >= MAX_ROWS || target_right >= MAX_COLUMNS {
            return Err(EditError::OutOfBounds);
        }
        if sheet == target_sheet && to.row == cut.top && to.column == cut.left {
            return Ok(());
        }
        if sheet != target_sheet {
            let merges = source
                .merges
                .iter()
                .filter(|merge| cut.holds(merge))
                .count();
            let formats = source
                .conditional_formats
                .iter()
                .filter(|format| cut.holds_all(&format.ranges))
                .count();
            let validations = source
                .validations
                .iter()
                .filter(|validation| cut.holds_all(&validation.ranges))
                .count();
            if landing.merges.len() + merges > MAX_MERGES
                || landing.conditional_formats.len() + formats > MAX_RULES
                || landing.validations.len() + validations > MAX_RULES
            {
                return Err(EditError::OutOfBounds);
            }
        }
        let source_name = source.name.clone();
        let lower_source = source_name.to_lowercase();
        let target_name = (sheet != target_sheet).then(|| landing.name.clone());
        let follow = Follow {
            cut,
            source: &source_name,
            lower_source: &lower_source,
            target: target_name.as_deref(),
        };

        // A move never adds cells with content: the source empties as the target fills, so
        // neither MAX_CELLS nor the editable limit can refuse it.
        let mut taken = Taken::from(&mut self.sheets[sheet], cut);
        follow.rewrite_workbook(&mut self.sheets, &mut self.names, sheet);
        follow.rewrite_taken(&mut taken);
        taken.land(&mut self.sheets[target_sheet], cut);
        self.recalculate();
        Ok(())
    }
}

#[cfg(test)]
mod tests;
