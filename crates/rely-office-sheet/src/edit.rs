// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Edits that move cells, and the formulas that follow them: inserting and deleting rows and
//! columns, renaming and removing sheets, and copying with relative references.

use std::collections::BTreeMap;

use rely_office_core::CellRange;

use crate::address::{CellRef, MAX_COLUMNS, MAX_ROWS};
use crate::anchors::move_drawing_anchors;
use crate::charts::rewrite_chart_formulas;
use crate::formula::{CellAddress, Expr, RangeAddress};
use crate::model::{DefinedName, EditError, Sheet};
use crate::rules::{anchor_of, format_formulas, rewrite_rule_formula, rewrite_rule_formulas};
use crate::value::{ErrorKind, Input};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Shift {
    InsertRows {
        at: u32,
        count: u32,
    },
    DeleteRows {
        at: u32,
        count: u32,
    },
    InsertColumns {
        at: u32,
        count: u32,
    },
    DeleteColumns {
        at: u32,
        count: u32,
    },
    /// The rows `from..from + count` taken out and put back before the row `to` had: a
    /// permutation, nothing is inserted or deleted. `to` lies outside `from..=from + count`.
    MoveRows {
        from: u32,
        count: u32,
        to: u32,
    },
    MoveColumns {
        from: u32,
        count: u32,
        to: u32,
    },
}

/// Where an index lands when the block `from..from + count` moves before `to`.
pub(crate) fn moved_index(index: u32, from: u32, count: u32, to: u32) -> u32 {
    let end = from.saturating_add(count);
    if (from..end).contains(&index) {
        if to > end {
            index + (to - end)
        } else {
            index - (from - to)
        }
    } else if to > end && (end..to).contains(&index) {
        index - count
    } else if to < from && (to..from).contains(&index) {
        index + count
    } else {
        index
    }
}

impl Shift {
    pub(crate) fn rows(self) -> bool {
        matches!(
            self,
            Self::InsertRows { .. } | Self::DeleteRows { .. } | Self::MoveRows { .. }
        )
    }

    fn limit(self) -> u32 {
        if self.rows() { MAX_ROWS } else { MAX_COLUMNS }
    }

    /// Where an index lands, `None` when it is deleted or pushed off the grid.
    fn index(self, index: u32) -> Option<u32> {
        match self {
            Self::InsertRows { at, count } | Self::InsertColumns { at, count } => {
                if index < at {
                    Some(index)
                } else {
                    index
                        .checked_add(count)
                        .filter(|moved| *moved < self.limit())
                }
            }
            Self::DeleteRows { at, count } | Self::DeleteColumns { at, count } => {
                let end = at.saturating_add(count);
                if index < at {
                    Some(index)
                } else if index < end {
                    None
                } else {
                    Some(index - count)
                }
            }
            Self::MoveRows { from, count, to } | Self::MoveColumns { from, count, to } => {
                Some(moved_index(index, from, count, to))
            }
        }
    }

    /// Where a span `first..=last` lands: an insertion inside it widens it, a deletion shrinks
    /// it, and `None` when all of it is deleted. Past a move each end follows its own row or
    /// column, and ends that cross are put back in order.
    fn span(self, first: u32, last: u32) -> Option<(u32, u32)> {
        match self {
            Self::MoveRows { from, count, to } | Self::MoveColumns { from, count, to } => {
                let start = moved_index(first, from, count, to);
                let end = moved_index(last, from, count, to);
                Some((start.min(end), start.max(end)))
            }
            Self::InsertRows { .. } | Self::InsertColumns { .. } => {
                let first = self.index(first)?;
                let last = self.index(last).unwrap_or(self.limit() - 1);
                Some((first, last))
            }
            Self::DeleteRows { at, count } | Self::DeleteColumns { at, count } => {
                let end = at.saturating_add(count);
                let first = if first >= end {
                    first - count
                } else if first >= at {
                    at
                } else {
                    first
                };
                let last = if last >= end {
                    last - count
                } else if last >= at {
                    at.checked_sub(1)?
                } else {
                    last
                };
                (first <= last).then_some((first, last))
            }
        }
    }

    /// The index, of the span `first..=last`, that lands first once the span moves: the first
    /// one that is not deleted, or after a move whichever end comes first.
    fn first_kept(self, first: u32, last: u32) -> Option<u32> {
        match self {
            Self::InsertRows { .. } | Self::InsertColumns { .. } => Some(first),
            Self::DeleteRows { at, count } | Self::DeleteColumns { at, count } => {
                let end = at.saturating_add(count);
                let kept = if (at..end).contains(&first) {
                    end
                } else {
                    first
                };
                (kept <= last).then_some(kept)
            }
            Self::MoveRows { from, count, to } | Self::MoveColumns { from, count, to } => {
                if moved_index(first, from, count, to) <= moved_index(last, from, count, to) {
                    Some(first)
                } else {
                    Some(last)
                }
            }
        }
    }

    fn cell(self, cell: CellRef) -> Option<CellRef> {
        if self.rows() {
            Some(CellRef::new(self.index(cell.row)?, cell.column))
        } else {
            Some(CellRef::new(cell.row, self.index(cell.column)?))
        }
    }
}

/// The offset from the first cell of a rule's ranges to the cell that becomes their first once
/// they move; `None` when no range is left.
fn anchor_offset(ranges: &[CellRange], shift: Shift) -> Option<(i64, i64)> {
    let anchor = anchor_of(ranges);
    let kept = ranges.iter().find_map(|range| {
        if shift.rows() {
            let row = shift.first_kept(range.first_row, range.last_row)?;
            Some(CellRef::new(row, range.first_column))
        } else {
            let column = shift.first_kept(range.first_column, range.last_column)?;
            Some(CellRef::new(range.first_row, column))
        }
    })?;
    Some((
        i64::from(kept.row) - i64::from(anchor.row),
        i64::from(kept.column) - i64::from(anchor.column),
    ))
}

/// Write the formulas of the sheet's rules for the cell that becomes the first of their ranges
/// once they move, as a spreadsheet keeps them relative to that cell: deleting the first row of
/// a format whose rule reads `A1>5` leaves a rule that still reads "this cell".
fn reanchor_rules(sheet: &mut Sheet, shift: Shift) {
    let reanchor = |ranges: &[CellRange], formulas: Vec<&mut String>| {
        let Some((rows, columns)) = anchor_offset(ranges, shift) else {
            return;
        };
        if (rows, columns) == (0, 0) {
            return;
        }
        for formula in formulas {
            rewrite_rule_formula(formula, &mut |expression: &Expr| {
                offset_relative(expression, rows, columns)
            });
        }
    };
    for format in &mut sheet.conditional_formats {
        let ranges = format.ranges.clone();
        reanchor(&ranges, format_formulas(format));
    }
    for validation in &mut sheet.validations {
        reanchor(&validation.ranges, validation.formulas.iter_mut().collect());
    }
}

/// Move what a sheet keeps beside its cells: styles go with their cells, merged ranges and
/// column widths or row heights with their rows and columns; a merge left a single cell ends.
fn move_looks(sheet: &mut Sheet, shift: Shift) {
    sheet.styles = std::mem::take(&mut sheet.styles)
        .into_iter()
        .filter_map(|(cell, style)| shift.cell(cell).map(|cell| (cell, style)))
        .collect();
    sheet.merges = std::mem::take(&mut sheet.merges)
        .into_iter()
        .filter_map(|mut merge| {
            if shift.rows() {
                (merge.first_row, merge.last_row) = shift.span(merge.first_row, merge.last_row)?;
            } else {
                (merge.first_column, merge.last_column) =
                    shift.span(merge.first_column, merge.last_column)?;
            }
            (merge.first_row != merge.last_row || merge.first_column != merge.last_column)
                .then_some(merge)
        })
        .collect();
    for format in &mut sheet.conditional_formats {
        format.ranges = shift_ranges(&format.ranges, shift);
    }
    sheet
        .conditional_formats
        .retain(|format| !format.ranges.is_empty());
    for validation in &mut sheet.validations {
        validation.ranges = shift_ranges(&validation.ranges, shift);
    }
    sheet
        .validations
        .retain(|validation| !validation.ranges.is_empty());
    move_auto_filter(sheet, shift);
    let moved = |sizes: &mut BTreeMap<u32, f64>| {
        *sizes = std::mem::take(sizes)
            .into_iter()
            .filter_map(|(index, size)| shift.index(index).map(|index| (index, size)))
            .collect();
    };
    if shift.rows() {
        moved(&mut sheet.row_heights);
        moved(&mut sheet.hidden_row_heights);
    } else {
        moved(&mut sheet.column_widths);
        moved(&mut sheet.hidden_column_widths);
    }
}

/// Move the filter of a sheet with its rows and columns: its filtered columns keep their
/// cells, the rows it hides stay hidden, and a filter whose range is all deleted is gone.
fn move_auto_filter(sheet: &mut Sheet, shift: Shift) {
    let Some(mut filter) = sheet.auto_filter.take() else {
        return;
    };
    let range = filter.range;
    if shift.rows() {
        let Some((first_row, last_row)) = shift.span(range.first_row, range.last_row) else {
            return;
        };
        (filter.range.first_row, filter.range.last_row) = (first_row, last_row);
        filter.hidden = std::mem::take(&mut filter.hidden)
            .into_iter()
            .filter_map(|(row, height)| shift.index(row).map(|row| (row, height)))
            .collect();
    } else {
        let Some((first_column, last_column)) = shift.span(range.first_column, range.last_column)
        else {
            return;
        };
        (filter.range.first_column, filter.range.last_column) = (first_column, last_column);
        filter.columns = std::mem::take(&mut filter.columns)
            .into_iter()
            .filter_map(|(column, shown)| {
                let moved = shift.index(range.first_column + column)?;
                Some((moved.checked_sub(first_column)?, shown))
            })
            .collect();
    }
    sheet.auto_filter = Some(filter);
}

/// Where the ranges of a rule land; a range all deleted is gone.
fn shift_ranges(ranges: &[CellRange], shift: Shift) -> Vec<CellRange> {
    ranges
        .iter()
        .filter_map(|range| {
            let mut range = *range;
            if shift.rows() {
                (range.first_row, range.last_row) = shift.span(range.first_row, range.last_row)?;
            } else {
                (range.first_column, range.last_column) =
                    shift.span(range.first_column, range.last_column)?;
            }
            Some(range)
        })
        .collect()
}

/// A formula of `local` sheet, or of another, after the cells of the sheet named `target` move.
pub(crate) fn shifted_expression(
    expression: &Expr,
    local: bool,
    target: &str,
    shift: Shift,
) -> Expr {
    let names_target = |sheet: &Option<String>| match sheet {
        None => local,
        Some(name) => name.to_lowercase() == target,
    };
    transform(expression, &mut |node| match node {
        Expr::Cell(address) if names_target(&address.sheet) => Some(
            shift
                .cell(address.cell)
                .map_or(Expr::Error(ErrorKind::Ref), |cell| {
                    Expr::Cell(CellAddress {
                        cell,
                        ..address.clone()
                    })
                }),
        ),
        Expr::Range(range) if names_target(&range.sheet) => Some(shift_range(range, shift)),
        _ => None,
    })
}

/// Move the cells of a sheet and make every formula of the workbook follow them.
pub(crate) fn shift(
    sheets: &mut [Sheet],
    names: &mut [DefinedName],
    target: usize,
    shift: Shift,
) -> Result<(), EditError> {
    if let Shift::InsertRows { count, .. } | Shift::InsertColumns { count, .. } = shift {
        if count == 0 {
            return Ok(());
        }
        // Content pushed off the grid would be lost: refuse instead.
        if sheets[target]
            .cells
            .keys()
            .any(|cell| shift.cell(*cell).is_none())
        {
            return Err(EditError::OutOfBounds);
        }
    }
    // The sizes along the axis before they move, for the anchors that keep their size.
    let sizes_before = if sheets[target].drawing.is_none() {
        BTreeMap::new()
    } else if shift.rows() {
        sheets[target].row_heights.clone()
    } else {
        sheets[target].column_widths.clone()
    };
    let moved: BTreeMap<CellRef, _> = std::mem::take(&mut sheets[target].cells)
        .into_iter()
        .filter_map(|(cell, content)| shift.cell(cell).map(|cell| (cell, content)))
        .collect();
    sheets[target].cells = moved;
    reanchor_rules(&mut sheets[target], shift);
    move_looks(&mut sheets[target], shift);
    sheets[target].comments = std::mem::take(&mut sheets[target].comments)
        .into_iter()
        .filter_map(|(cell, comment)| shift.cell(cell).map(|cell| (cell, comment)))
        .collect();
    sheets[target].stored = std::mem::take(&mut sheets[target].stored)
        .into_iter()
        .filter_map(|(cell, stored)| shift.cell(cell).map(|cell| (cell, stored)))
        .collect();
    move_pivot_tables(sheets, target, shift);
    move_drawing_anchors(&mut sheets[target], shift, &sizes_before);

    let target_name = sheets[target].name.to_lowercase();
    for (index, sheet) in sheets.iter_mut().enumerate() {
        let local = index == target;
        let mut moved =
            |expression: &Expr| shifted_expression(expression, local, &target_name, shift);
        for content in sheet.cells.values_mut() {
            if let Input::Formula(expression) = &mut content.input {
                **expression = moved(expression);
            }
        }
        rewrite_rule_formulas(sheet, &mut moved);
        rewrite_chart_formulas(sheet, &mut moved);
        rewrite_stored(sheet, &mut moved);
    }
    for defined in names.iter_mut() {
        let local = defined.sheet == Some(target);
        defined.expression = shifted_expression(&defined.expression, local, &target_name, shift);
    }
    Ok(())
}

/// Move the pivot tables a shift reaches: a table on the sheet moves with its cells, one deleted
/// with them goes, and a source on the sheet grows, shrinks or moves with its rows or columns.
fn move_pivot_tables(sheets: &mut [Sheet], target: usize, shift: Shift) {
    let span = |first: u32, last: u32| shift.span(first, last);
    let range = |range: rely_office_core::CellRange| {
        if shift.rows() {
            span(range.first_row, range.last_row).map(|(first, last)| rely_office_core::CellRange {
                first_row: first,
                last_row: last,
                ..range
            })
        } else {
            span(range.first_column, range.last_column).map(|(first, last)| {
                rely_office_core::CellRange {
                    first_column: first,
                    last_column: last,
                    ..range
                }
            })
        }
    };
    let target_name = sheets[target].name.to_lowercase();
    for (index, sheet) in sheets.iter_mut().enumerate() {
        if index == target {
            sheet
                .pivot_tables
                .retain_mut(|table| match shift.cell(table.anchor) {
                    Some(anchor) => {
                        table.anchor = anchor;
                        table.area = table.area.and_then(range);
                        true
                    }
                    None => false,
                });
        }
        for table in &mut sheet.pivot_tables {
            if table.source_sheet.to_lowercase() == target_name
                && let Some(source) = range(table.source)
            {
                table.source = source;
            }
        }
    }
}

fn shift_range(range: &RangeAddress, shift: Shift) -> Expr {
    let (top_left, bottom_right) = range.bounds();
    let ordered = |range: &RangeAddress| {
        let (start, end) = if range.start.cell == top_left {
            (range.start.clone(), range.end.clone())
        } else {
            (range.end.clone(), range.start.clone())
        };
        (start, end)
    };
    let (mut start, mut end) = ordered(range);
    start.cell = top_left;
    end.cell = bottom_right;
    if shift.rows() {
        if range.whole_columns {
            return Expr::Range(range.clone());
        }
        let Some((first, last)) = shift.span(top_left.row, bottom_right.row) else {
            return Expr::Error(ErrorKind::Ref);
        };
        start.cell.row = first;
        end.cell.row = last;
    } else {
        let Some((first, last)) = shift.span(top_left.column, bottom_right.column) else {
            return Expr::Error(ErrorKind::Ref);
        };
        start.cell.column = first;
        end.cell.column = last;
    }
    Expr::Range(RangeAddress {
        sheet: range.sheet.clone(),
        start,
        end,
        whole_columns: range.whole_columns,
    })
}

/// Formulas that name `old` name `new` instead.
pub(crate) fn rename_references(
    sheets: &mut [Sheet],
    names: &mut [DefinedName],
    old: &str,
    new: &str,
) {
    let old = old.to_lowercase();
    rewrite_named(sheets, names, &old, &mut |sheet| {
        sheet.as_ref().map(|_| new.to_owned())
    });
}

/// References to a removed sheet become `#REF!`.
pub(crate) fn break_references_to_sheet(
    sheets: &mut [Sheet],
    workbook_names: &mut [DefinedName],
    name: &str,
) {
    let name = name.to_lowercase();
    let named = |sheet: &Option<String>| {
        sheet
            .as_ref()
            .is_some_and(|sheet| sheet.to_lowercase() == name)
    };
    let mut broken = |expression: &Expr| {
        transform(expression, &mut |node| match node {
            Expr::Cell(address) if named(&address.sheet) => Some(Expr::Error(ErrorKind::Ref)),
            Expr::Range(range) if named(&range.sheet) => Some(Expr::Error(ErrorKind::Ref)),
            _ => None,
        })
    };
    for sheet in sheets.iter_mut() {
        for content in sheet.cells.values_mut() {
            if let Input::Formula(expression) = &mut content.input {
                **expression = broken(expression);
            }
        }
        rewrite_rule_formulas(sheet, &mut broken);
        rewrite_chart_formulas(sheet, &mut broken);
        rewrite_stored(sheet, &mut broken);
    }
    for defined in workbook_names.iter_mut() {
        defined.expression = broken(&defined.expression);
    }
}

/// The formulas a stored value was kept for, rewritten as the cells' own are, so the value
/// stays with its formula.
fn rewrite_stored(sheet: &mut Sheet, rewrite: &mut dyn FnMut(&Expr) -> Expr) {
    for (expression, _) in sheet.stored.values_mut() {
        *expression = rewrite(expression);
    }
}

fn rewrite_named(
    sheets: &mut [Sheet],
    workbook_names: &mut [DefinedName],
    old: &str,
    rename: &mut dyn FnMut(&Option<String>) -> Option<String>,
) {
    let named = |sheet: &Option<String>| {
        sheet
            .as_ref()
            .is_some_and(|sheet| sheet.to_lowercase() == old)
    };
    let mut renamed = |expression: &Expr| {
        transform(expression, &mut |node| match node {
            Expr::Cell(address) if named(&address.sheet) => Some(Expr::Cell(CellAddress {
                sheet: rename(&address.sheet),
                ..address.clone()
            })),
            Expr::Range(range) if named(&range.sheet) => {
                let sheet = rename(&range.sheet);
                Some(Expr::Range(RangeAddress {
                    start: CellAddress {
                        sheet: sheet.clone(),
                        ..range.start.clone()
                    },
                    end: CellAddress {
                        sheet: sheet.clone(),
                        ..range.end.clone()
                    },
                    sheet,
                    whole_columns: range.whole_columns,
                }))
            }
            _ => None,
        })
    };
    for sheet in sheets.iter_mut() {
        for content in sheet.cells.values_mut() {
            if let Input::Formula(expression) = &mut content.input {
                **expression = renamed(expression);
            }
        }
        rewrite_rule_formulas(sheet, &mut renamed);
        rewrite_chart_formulas(sheet, &mut renamed);
        rewrite_stored(sheet, &mut renamed);
    }
    for defined in workbook_names.iter_mut() {
        defined.expression = renamed(&defined.expression);
    }
}

/// A formula moved by an offset, as a paste moves it: relative rows and columns follow, absolute
/// ones stay, and a reference pushed off the grid becomes `#REF!`.
pub(crate) fn offset_relative(expression: &Expr, rows: i64, columns: i64) -> Expr {
    let moved = |address: &CellAddress, whole_columns: bool| -> Option<CellAddress> {
        let row = if address.absolute_row || whole_columns {
            i64::from(address.cell.row)
        } else {
            i64::from(address.cell.row) + rows
        };
        let column = if address.absolute_column {
            i64::from(address.cell.column)
        } else {
            i64::from(address.cell.column) + columns
        };
        let row = u32::try_from(row).ok().filter(|row| *row < MAX_ROWS)?;
        let column = u32::try_from(column)
            .ok()
            .filter(|column| *column < MAX_COLUMNS)?;
        Some(CellAddress {
            cell: CellRef::new(row, column),
            ..address.clone()
        })
    };
    transform(expression, &mut |node| match node {
        Expr::Cell(address) => {
            Some(moved(address, false).map_or(Expr::Error(ErrorKind::Ref), Expr::Cell))
        }
        Expr::Range(range) => Some(
            match (
                moved(&range.start, range.whole_columns),
                moved(&range.end, range.whole_columns),
            ) {
                (Some(start), Some(end)) => Expr::Range(RangeAddress {
                    start,
                    end,
                    ..range.clone()
                }),
                _ => Expr::Error(ErrorKind::Ref),
            },
        ),
        _ => None,
    })
}

/// A formula with every reference that names no sheet given `sheet`.
pub(crate) fn qualify_references(expression: &Expr, sheet: &str) -> Expr {
    transform(expression, &mut |node| match node {
        Expr::Cell(address) if address.sheet.is_none() => Some(Expr::Cell(CellAddress {
            sheet: Some(sheet.to_owned()),
            ..address.clone()
        })),
        Expr::Range(range) if range.sheet.is_none() => {
            let named = Some(sheet.to_owned());
            Some(Expr::Range(RangeAddress {
                start: CellAddress {
                    sheet: named.clone(),
                    ..range.start.clone()
                },
                end: CellAddress {
                    sheet: named.clone(),
                    ..range.end.clone()
                },
                sheet: named,
                whole_columns: range.whole_columns,
            }))
        }
        _ => None,
    })
}

/// A copy of an expression where `replace` may substitute any node; the others are copied with
/// their children transformed.
pub(crate) fn transform(expression: &Expr, replace: &mut dyn FnMut(&Expr) -> Option<Expr>) -> Expr {
    if let Some(replaced) = replace(expression) {
        return replaced;
    }
    match expression {
        Expr::Unary(operator, operand) => {
            Expr::Unary(*operator, Box::new(transform(operand, replace)))
        }
        Expr::Percent(operand) => Expr::Percent(Box::new(transform(operand, replace))),
        Expr::Group(operand) => Expr::Group(Box::new(transform(operand, replace))),
        Expr::Binary(operator, left, right) => Expr::Binary(
            *operator,
            Box::new(transform(left, replace)),
            Box::new(transform(right, replace)),
        ),
        Expr::Call(name, arguments) => Expr::Call(
            name.clone(),
            arguments
                .iter()
                .map(|argument| transform(argument, replace))
                .collect(),
        ),
        Expr::Invoke(callee, arguments) => Expr::Invoke(
            Box::new(transform(callee, replace)),
            arguments
                .iter()
                .map(|argument| transform(argument, replace))
                .collect(),
        ),
        other => other.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moves_indexes_and_spans() {
        let insert = Shift::InsertRows { at: 2, count: 3 };
        assert_eq!(insert.index(1), Some(1));
        assert_eq!(insert.index(2), Some(5));
        assert_eq!(insert.index(MAX_ROWS - 1), None);
        assert_eq!(insert.span(0, 4), Some((0, 7)));
        assert_eq!(insert.span(2, 4), Some((5, 7)));

        let delete = Shift::DeleteColumns { at: 2, count: 3 };
        assert_eq!(delete.index(1), Some(1));
        assert_eq!(delete.index(3), None);
        assert_eq!(delete.index(5), Some(2));
        assert_eq!(delete.span(0, 9), Some((0, 6)));
        assert_eq!(delete.span(3, 9), Some((2, 6)));
        assert_eq!(delete.span(0, 3), Some((0, 1)));
        assert_eq!(delete.span(2, 4), None);
        assert_eq!(Shift::DeleteRows { at: 0, count: 2 }.span(0, 1), None);
    }

    #[test]
    fn moves_indexes_and_spans_as_a_permutation() {
        // Rows 2..4 land before row 7: rows 4..6 move up by two.
        let down = Shift::MoveRows {
            from: 2,
            count: 2,
            to: 7,
        };
        let landed: Vec<_> = (0..8).filter_map(|row| down.index(row)).collect();
        assert_eq!(landed, vec![0, 1, 5, 6, 2, 3, 4, 7]);
        // Columns 5..7 land before column 1: columns 1..4 move right by two.
        let left = Shift::MoveColumns {
            from: 5,
            count: 2,
            to: 1,
        };
        let landed: Vec<_> = (0..8).filter_map(|column| left.index(column)).collect();
        assert_eq!(landed, vec![0, 3, 4, 5, 6, 1, 2, 7]);
        // The ends of a span follow their own rows, put back in order.
        assert_eq!(down.span(0, 3), Some((0, 6)));
        assert_eq!(down.span(3, 5), Some((3, 6)));
        assert_eq!(down.span(2, 4), Some((2, 5)));
        assert_eq!(left.span(1, 6), Some((2, 3)));
    }
}
