// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Functions of single values given a range or an array, as Excel 365 computes them: value by
//! value into an array of the same size, so `SUMPRODUCT(--ISNUMBER(A1:A4))` and
//! `SUM(IF(A1:A4>1,A1:A4,0))` work. `IF`, `IFERROR` and `IFNA` keep computing only the branch
//! they take when their condition is one value, and pass a range through as a range.
//!
//! The functions that answer a reference rather than a value live here too: `INDEX` and
//! `CHOOSE`, a reference a range can start or end at (`D2:INDEX(D2:D9,3)`), the range a formula
//! spills (`A1#`) and the implicit intersection (`@A1:A9`).

use super::{Evaluator, Operand, empty_as_zero, finite};
use crate::address::CellRef;
use crate::formula::Expr;
use crate::value::{ErrorKind, Value};

/// The first and last of the rows or columns INDEX picks, counted from 0.
type Span = (u32, u32);

/// The functions of single values computed value by value over a range or an array.
const LIFTED_FUNCTIONS: &[&str] = &[
    "ABS",
    "CEILING",
    "CHAR",
    "CLEAN",
    "CODE",
    "DAY",
    "EXACT",
    "EXP",
    "FIND",
    "FLOOR",
    "INT",
    "ISBLANK",
    "ISERR",
    "ISERROR",
    "ISEVEN",
    "ISLOGICAL",
    "ISNA",
    "ISNONTEXT",
    "ISNUMBER",
    "ISODD",
    "ISTEXT",
    "LEFT",
    "LEN",
    "LN",
    "LOG10",
    "LOWER",
    "MID",
    "MOD",
    "MONTH",
    "NOT",
    "POWER",
    "PROPER",
    "REPT",
    "RIGHT",
    "ROUND",
    "ROUNDDOWN",
    "ROUNDUP",
    "SEARCH",
    "SIGN",
    "SQRT",
    "SUBSTITUTE",
    "TEXT",
    "TRIM",
    "TRUNC",
    "UPPER",
    "VALUE",
    "WEEKDAY",
    "YEAR",
];

/// A value as the constant a function reads in its place; an empty cell is an argument left
/// out, which a function reads as empty.
fn constant(value: &Value) -> Expr {
    match value {
        Value::Empty => Expr::Missing,
        Value::Number(number) => Expr::Number(*number),
        Value::Text(text) => Expr::Text(text.clone()),
        Value::Bool(flag) => Expr::Bool(*flag),
        Value::Error(kind) => Expr::Error(*kind),
    }
}

/// The rows and columns of a grid.
fn size(grid: &[Vec<Value>]) -> (usize, usize) {
    (grid.len(), grid.first().map_or(0, Vec::len))
}

/// The value of a grid at a place of a larger result: a single row or column stretches, a
/// place past its end is `#N/A`, as Excel's array arithmetic does.
fn at(grid: &[Vec<Value>], row: usize, column: usize) -> Value {
    let (rows, columns) = size(grid);
    let row = if rows == 1 { 0 } else { row };
    let column = if columns == 1 { 0 } else { column };
    grid.get(row)
        .and_then(|line| line.get(column))
        .cloned()
        .unwrap_or(Value::Error(ErrorKind::NotAvailable))
}

/// The size of the result of grids combined value by value: the largest of each.
fn combined_size<'g>(grids: impl Iterator<Item = &'g Vec<Vec<Value>>>) -> (usize, usize) {
    grids.fold((1, 1), |(rows, columns), grid| {
        let (height, width) = size(grid);
        (rows.max(height), columns.max(width))
    })
}

impl Evaluator<'_> {
    /// A function of single values whose arguments are computed once: value by value over a
    /// range or an array, else with each argument's value. `None` for the other functions.
    pub(super) fn lifted_call(
        &self,
        sheet: usize,
        name: &str,
        arguments: &[Expr],
    ) -> Option<Operand> {
        match name {
            "IF" => return Some(self.if_call(sheet, arguments)),
            "IFERROR" | "IFNA" => return Some(self.if_error_call(sheet, name, arguments)),
            _ if !LIFTED_FUNCTIONS.contains(&name) => return None,
            _ => {}
        }
        let mut grids = Vec::with_capacity(arguments.len());
        for argument in arguments {
            if matches!(argument, Expr::Missing) {
                grids.push(None);
                continue;
            }
            let operand = self.evaluate(sheet, argument);
            if matches!(operand, Operand::Lambda(_)) {
                return Some(Operand::Value(Value::Error(ErrorKind::Value)));
            }
            grids.push(Some(
                self.operand_grid(operand)
                    .unwrap_or_else(|kind| vec![vec![Value::Error(kind)]]),
            ));
        }
        let (rows, columns) = combined_size(grids.iter().flatten());
        let compute = |row: usize, column: usize| {
            let constants: Vec<Expr> = grids
                .iter()
                .map(|grid| {
                    grid.as_ref()
                        .map_or(Expr::Missing, |grid| constant(&at(grid, row, column)))
                })
                .collect();
            finite(self.call(sheet, name, &constants))
        };
        if rows == 1 && columns == 1 {
            return Some(Operand::Value(compute(0, 0)));
        }
        Some(Operand::Array(
            (0..rows)
                .map(|row| (0..columns).map(|column| compute(row, column)).collect())
                .collect(),
        ))
    }

    /// A branch of IF as it computes: a value, an empty one 0, or the range or array it is.
    fn branch(&self, sheet: usize, branch: Option<&Expr>, otherwise: bool) -> Operand {
        match branch {
            None => Operand::Value(Value::Bool(otherwise)),
            Some(Expr::Missing) => Operand::Value(Value::Number(0.0)),
            Some(branch) => match self.evaluate(sheet, branch) {
                Operand::Value(value) => Operand::Value(empty_as_zero(value)),
                Operand::Range { sheet, start, end } if start == end => {
                    Operand::Value(empty_as_zero(self.cell_value(sheet, start)))
                }
                other => other,
            },
        }
    }

    /// The single value of an operand, or its grid when it holds more than one.
    fn single_or_grid(&self, operand: Operand) -> Result<Value, Vec<Vec<Value>>> {
        match operand {
            Operand::Value(value) => Ok(value),
            Operand::Range { sheet, start, end } if start == end => {
                Ok(self.cell_value(sheet, start))
            }
            Operand::Lambda(_) => Ok(Value::Error(ErrorKind::Calc)),
            other => match self.operand_grid(other) {
                Ok(grid) if size(&grid) == (1, 1) => Ok(grid[0][0].clone()),
                Ok(grid) => Err(grid),
                Err(kind) => Ok(Value::Error(kind)),
            },
        }
    }

    /// `IF(condition, then, [else])`: only the branch taken is computed; over an array of
    /// conditions, both, value by value.
    fn if_call(&self, sheet: usize, arguments: &[Expr]) -> Operand {
        if !(2..=3).contains(&arguments.len()) {
            return Operand::Value(Value::Error(ErrorKind::Value));
        }
        let conditions = match self.single_or_grid(self.evaluate(sheet, &arguments[0])) {
            Ok(condition) => {
                return match condition.as_bool() {
                    Ok(true) => self.branch(sheet, arguments.get(1), true),
                    Ok(false) => self.branch(sheet, arguments.get(2), false),
                    Err(kind) => Operand::Value(Value::Error(kind)),
                };
            }
            Err(grid) => grid,
        };
        let grid_of = |operand: Operand| {
            self.operand_grid(operand)
                .unwrap_or_else(|kind| vec![vec![Value::Error(kind)]])
        };
        let then = grid_of(self.branch(sheet, arguments.get(1), true));
        let otherwise = grid_of(self.branch(sheet, arguments.get(2), false));
        let (rows, columns) = combined_size([&conditions, &then, &otherwise].into_iter());
        Operand::Array(
            (0..rows)
                .map(|row| {
                    (0..columns)
                        .map(|column| match at(&conditions, row, column).as_bool() {
                            Ok(true) => empty_as_zero(at(&then, row, column)),
                            Ok(false) => empty_as_zero(at(&otherwise, row, column)),
                            Err(kind) => Value::Error(kind),
                        })
                        .collect()
                })
                .collect(),
        )
    }

    /// `IFERROR(value, fallback)` and `IFNA`: the fallback only where the value is an error
    /// (`#N/A` for IFNA), value by value over an array.
    fn if_error_call(&self, sheet: usize, name: &str, arguments: &[Expr]) -> Operand {
        let [value, fallback] = arguments else {
            return Operand::Value(Value::Error(ErrorKind::Value));
        };
        let caught = |value: &Value| match value {
            Value::Error(kind) => name == "IFERROR" || *kind == ErrorKind::NotAvailable,
            _ => false,
        };
        let operand = self.evaluate(sheet, value);
        let values = match self.single_or_grid(operand.clone()) {
            Ok(single) if caught(&single) => return self.branch(sheet, Some(fallback), true),
            Ok(_) => {
                return match operand {
                    Operand::Range { sheet, start, end } if start == end => {
                        Operand::Value(self.cell_value(sheet, start))
                    }
                    other => other,
                };
            }
            Err(grid) => grid,
        };
        let fallback = self
            .operand_grid(self.branch(sheet, Some(fallback), true))
            .unwrap_or_else(|kind| vec![vec![Value::Error(kind)]]);
        let (rows, columns) = combined_size([&values, &fallback].into_iter());
        Operand::Array(
            (0..rows)
                .map(|row| {
                    (0..columns)
                        .map(|column| {
                            let value = at(&values, row, column);
                            if caught(&value) {
                                empty_as_zero(at(&fallback, row, column))
                            } else {
                                value
                            }
                        })
                        .collect()
                })
                .collect(),
        )
    }

    /// `INDEX(reference, row, [column])`: the cell, or with a row or a column 0 the whole
    /// column or row, as a reference a range can end at; over an array, its values.
    pub(super) fn index(&self, sheet: usize, arguments: &[Expr]) -> Result<Operand, ErrorKind> {
        let source = arguments.first().ok_or(ErrorKind::Value)?;
        let row = self.number(sheet, arguments.get(1))?;
        let column = match arguments.get(2) {
            None => None,
            Some(argument) => Some(self.number(sheet, Some(argument))?),
        };
        if row < 0.0 || column.is_some_and(|column| column < 0.0) {
            return Err(ErrorKind::Value);
        }
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "checked not to be negative"
        )]
        let whole = |number: f64| number.trunc().min(f64::from(u32::MAX)) as u32;
        let operand = match source {
            Expr::Cell(address) => {
                let target = self
                    .sheet_of(sheet, address.sheet.as_deref())
                    .ok_or(ErrorKind::Ref)?;
                Operand::Range {
                    sheet: target,
                    start: address.cell,
                    end: address.cell,
                }
            }
            source => self.evaluate(sheet, source),
        };
        // The rows and columns picked, counted from 0, both ends included.
        let pick = |height: u32, width: u32| -> Result<(Span, Span), ErrorKind> {
            // A single row indexes its columns with one number.
            let (row, column) = match column {
                None if height == 1 => (1, whole(row)),
                None => (whole(row), 1),
                Some(column) => (whole(row), whole(column)),
            };
            if row > height || column > width {
                return Err(ErrorKind::Ref);
            }
            let rows = if row == 0 {
                (0, height - 1)
            } else {
                (row - 1, row - 1)
            };
            let columns = if column == 0 {
                (0, width - 1)
            } else {
                (column - 1, column - 1)
            };
            Ok((rows, columns))
        };
        match operand {
            Operand::Range {
                sheet: target,
                start,
                end,
            } => {
                let ((first_row, last_row), (first_column, last_column)) =
                    pick(end.row - start.row + 1, end.column - start.column + 1)?;
                Ok(self.dynamic_range(
                    target,
                    CellRef::new(start.row + first_row, start.column + first_column),
                    CellRef::new(start.row + last_row, start.column + last_column),
                ))
            }
            Operand::Value(Value::Error(kind)) => Err(kind),
            Operand::Lambda(_) => Err(ErrorKind::Calc),
            other => {
                let grid = self.operand_grid(other)?;
                let (height, width) = size(&grid);
                let (height, width) = (
                    u32::try_from(height).map_err(|_| ErrorKind::Ref)?,
                    u32::try_from(width).map_err(|_| ErrorKind::Ref)?,
                );
                if height == 0 || width == 0 {
                    return Err(ErrorKind::Ref);
                }
                let ((first_row, last_row), (first_column, last_column)) = pick(height, width)?;
                let picked: Vec<Vec<Value>> = grid[first_row as usize..=last_row as usize]
                    .iter()
                    .map(|line| line[first_column as usize..=last_column as usize].to_vec())
                    .collect();
                Ok(if size(&picked) == (1, 1) {
                    Operand::Value(picked[0][0].clone())
                } else {
                    Operand::Array(picked)
                })
            }
        }
    }

    /// `CHOOSE(index, value1, value2, ...)`: the value picked, a range kept a range.
    pub(super) fn choose(&self, sheet: usize, arguments: &[Expr]) -> Result<Operand, ErrorKind> {
        let index = self.number(sheet, arguments.first())?.trunc();
        if !(1.0..1e15).contains(&index) {
            return Err(ErrorKind::Value);
        }
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "checked to lie between 1 and 1e15"
        )]
        let index = index as usize;
        let chosen = arguments.get(index).ok_or(ErrorKind::Value)?;
        Ok(self.evaluate(sheet, chosen))
    }

    /// `A1#`: the range the formula in a cell spills, `#REF!` when it spills nothing.
    pub(super) fn spill_range(
        &self,
        sheet: usize,
        arguments: &[Expr],
    ) -> Result<Operand, ErrorKind> {
        let Some(Expr::Cell(address)) = arguments.first() else {
            return Err(ErrorKind::Ref);
        };
        let target = self
            .sheet_of(sheet, address.sheet.as_deref())
            .ok_or(ErrorKind::Ref)?;
        let range = self.spills[target]
            .get(&address.cell)
            .or_else(|| self.prior_spills[target].get(&address.cell))
            .or_else(|| self.workbook.spills.get(target)?.get(&address.cell))
            .copied();
        match range {
            Some(range) => Ok(self.dynamic_range(
                target,
                CellRef::new(range.first_row, range.first_column),
                CellRef::new(range.last_row, range.last_column),
            )),
            // A formula that spills nothing is its own cell.
            None if self.expression(target, address.cell).is_some() => {
                Ok(Operand::Value(self.cell_value(target, address.cell)))
            }
            None => Err(ErrorKind::Ref),
        }
    }

    /// `@reference`: the one cell of a range on the formula's row or column, `#VALUE!` when the
    /// range does not cross it; the first value of an array.
    pub(super) fn implicit_intersection(
        &self,
        sheet: usize,
        arguments: &[Expr],
    ) -> Result<Operand, ErrorKind> {
        let argument = arguments.first().ok_or(ErrorKind::Value)?;
        match self.evaluate(sheet, argument) {
            Operand::Range {
                sheet: target,
                start,
                end,
            } => {
                if start == end {
                    return Ok(Operand::Value(self.cell_value(target, start)));
                }
                let current = self.current.get().ok_or(ErrorKind::Value)?;
                let row = if start.row == end.row {
                    start.row
                } else if (start.row..=end.row).contains(&current.row) {
                    current.row
                } else {
                    return Err(ErrorKind::Value);
                };
                let column = if start.column == end.column {
                    start.column
                } else if (start.column..=end.column).contains(&current.column) {
                    current.column
                } else {
                    return Err(ErrorKind::Value);
                };
                Ok(Operand::Value(
                    self.cell_value(target, CellRef::new(row, column)),
                ))
            }
            Operand::Array(grid) => Ok(Operand::Value(
                grid.first()
                    .and_then(|line| line.first())
                    .cloned()
                    .unwrap_or(Value::Empty),
            )),
            Operand::Lambda(_) => Err(ErrorKind::Calc),
            Operand::Value(value) => Ok(Operand::Value(value)),
        }
    }
}
