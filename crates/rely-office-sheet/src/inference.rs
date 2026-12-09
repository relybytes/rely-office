// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! The format a formula shows when its cell has none of its own, as Excel infers it: a formula
//! takes the date, time, currency or percent format of the first operand that has one in simple
//! arithmetic. `=F2+1` with a date in `F2` is a date, the difference of two dates a plain number,
//! `TODAY()` and `DATE()` dates, `NOW()` a date with its time and a percent times a number a
//! percent.
//!
//! Nothing of this is stored in the cell: the format is worked out from the operands each time
//! the cell is shown or saved, so it follows a change of their formats. Saving writes it as the
//! cell's number format, so Excel and `LibreOffice` show the same.
//!
//! A formula read from an xlsx with the General format infers nothing: Excel infers a format
//! only when a formula is entered and saves it, so a General cell in the file is General on
//! purpose. Entering a formula in that cell infers again.

use std::collections::{HashMap, HashSet};

use rely_office_core::is_date_code;

use crate::address::CellRef;
use crate::formula::{BinaryOperator, Expr};
use crate::model::{NumberFormat, Workbook};
use crate::value::{Input, Locale, Value};

/// An inferred format: one of the model's own, or an Excel code a style gives.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(crate) enum Inferred {
    Format(NumberFormat),
    Code(String),
}

impl Inferred {
    /// Whether the format shows a date or a time.
    fn is_date(&self) -> bool {
        match self {
            Self::Format(format) => matches!(format, NumberFormat::Date | NumberFormat::DateTime),
            Self::Code(code) => is_date_code(code),
        }
    }

    /// Whether the format shows a share or an amount of money: what a product or a quotient
    /// keeps, unlike a date.
    fn is_scaled(&self) -> bool {
        !self.is_date()
    }

    /// The format as a cell is shown and saved with it: a number format and a style's code.
    pub(crate) fn parts(&self) -> (NumberFormat, Option<String>) {
        match self {
            Self::Format(format) => (*format, None),
            Self::Code(code) => (NumberFormat::General, Some(code.clone())),
        }
    }
}

/// Whether a code passes on to the formulas that read it: a date or time, a currency or a
/// percent. Other codes, a number of decimals or a text, stay with their cell, as in Excel.
fn passes_on(code: &str) -> bool {
    if is_date_code(code) || code.contains("[$") || code.contains(['€', '$', '£', '¥']) {
        return true;
    }
    // A percent sign counts outside quotes: `0" %"` is a number with a sign after it.
    let mut quoted = false;
    let mut escaped = false;
    for character in code.chars() {
        match character {
            _ if escaped => escaped = false,
            '\\' => escaped = true,
            '"' => quoted = !quoted,
            '%' if !quoted => return true,
            _ => {}
        }
    }
    false
}

/// The formats a workbook's cells are shown with, each formula's inferred one worked out once
/// for as long as it is kept: a host showing or saving many cells keeps one.
pub struct ShownFormats<'a> {
    workbook: &'a Workbook,
    inferred: HashMap<(usize, CellRef), Option<Inferred>>,
}

impl<'a> ShownFormats<'a> {
    pub(crate) fn new(workbook: &'a Workbook) -> Self {
        Self {
            workbook,
            inferred: HashMap::new(),
        }
    }

    /// A cell's value as the locale shows it, with the cell's number format or, for a formula
    /// cell with none, the one its operands give it.
    #[must_use]
    pub fn display(&mut self, sheet: usize, cell: CellRef, locale: Locale) -> String {
        let value = self.workbook.value(sheet, cell);
        let (format, code) = self.workbook.shown_format(sheet, cell);
        if matches!(value, Value::Number(_))
            && let Some(inferred) = self.inferred(sheet, cell)
        {
            let (format, code) = inferred.parts();
            return crate::display::display_in(
                &value,
                format,
                code.as_deref(),
                locale,
                self.workbook.dates,
            );
        }
        crate::display::display_in(&value, format, code, locale, self.workbook.dates)
    }

    /// The format a cell is saved with when it has none of its own and its formula infers one
    /// for the number it computes.
    pub(crate) fn saved(&mut self, sheet: usize, cell: CellRef) -> Option<Inferred> {
        if !matches!(self.workbook.value(sheet, cell), Value::Number(_)) {
            return None;
        }
        self.inferred(sheet, cell)
    }

    /// The formula of a cell that has no format of its own, whose format is inferred.
    fn open_formula(&self, sheet: usize, cell: CellRef) -> Option<&'a Expr> {
        let content = self.workbook.sheets.get(sheet)?.cells.get(&cell)?;
        let Input::Formula(expression) = &content.input else {
            return None;
        };
        (content.format == NumberFormat::General
            && !content.general_kept
            && self.workbook.style(sheet, cell).number_format.is_none())
        .then_some(&**expression)
    }

    /// The format a formula cell with none of its own infers; `None` for General. The cells it
    /// reads are worked out first with a stack of its own, not by recursion, so a chain of a
    /// hundred thousand formulas cannot exhaust the WebAssembly stack; a formula that reaches
    /// itself infers nothing from the cells of the loop.
    pub(crate) fn inferred(&mut self, sheet: usize, cell: CellRef) -> Option<Inferred> {
        self.open_formula(sheet, cell)?;
        if let Some(known) = self.inferred.get(&(sheet, cell)) {
            return known.clone();
        }
        let mut stack = vec![(sheet, cell)];
        let mut visiting = HashSet::new();
        while let Some(&(current_sheet, current)) = stack.last() {
            if self.inferred.contains_key(&(current_sheet, current)) {
                stack.pop();
                continue;
            }
            let Some(expression) = self.open_formula(current_sheet, current) else {
                stack.pop();
                continue;
            };
            if visiting.insert((current_sheet, current)) {
                let mut read = Vec::new();
                self.references(current_sheet, expression, &mut read);
                stack.extend(read.into_iter().filter(|key| {
                    !self.inferred.contains_key(key)
                        && !visiting.contains(key)
                        && self.open_formula(key.0, key.1).is_some()
                }));
            } else {
                let found = self.of(current_sheet, expression);
                self.inferred.insert((current_sheet, current), found);
                stack.pop();
            }
        }
        self.inferred.get(&(sheet, cell)).cloned().flatten()
    }

    /// The cells whose formats an expression's format may come from: each cell it names and the
    /// first cell of each range.
    fn references(&self, sheet: usize, expression: &Expr, found: &mut Vec<(usize, CellRef)>) {
        match expression {
            Expr::Cell(address) => {
                if let Some(target) = self.sheet_of(sheet, address.sheet.as_deref()) {
                    found.push((target, address.cell));
                }
            }
            Expr::Range(range) => {
                if let Some(target) = self.sheet_of(sheet, range.sheet.as_deref()) {
                    found.push((target, range.bounds().0));
                }
            }
            Expr::Unary(_, operand) | Expr::Percent(operand) | Expr::Group(operand) => {
                self.references(sheet, operand, found);
            }
            Expr::Binary(_, left, right) => {
                self.references(sheet, left, found);
                self.references(sheet, right, found);
            }
            Expr::Call(_, arguments) => {
                for argument in arguments {
                    self.references(sheet, argument, found);
                }
            }
            Expr::Number(_)
            | Expr::Text(_)
            | Expr::Bool(_)
            | Expr::Error(_)
            | Expr::Array(_)
            | Expr::Name(_)
            | Expr::Invoke(..)
            | Expr::Missing => {}
        }
    }

    fn sheet_of(&self, current: usize, name: Option<&str>) -> Option<usize> {
        match name {
            None => Some(current),
            Some(name) => self.workbook.sheet_index(name),
        }
    }

    /// The format a cell passes on to a formula that reads it: its own when that is a date, a
    /// time, a currency or a percent, else the one its formula inferred.
    fn of_cell(&self, sheet: usize, cell: CellRef) -> Option<Inferred> {
        let content = self.workbook.sheets.get(sheet)?.cells.get(&cell)?;
        match content.format {
            NumberFormat::Date | NumberFormat::DateTime | NumberFormat::Percent => {
                return Some(Inferred::Format(content.format));
            }
            NumberFormat::Decimals(_) => return None,
            NumberFormat::General => {}
        }
        if let Some(code) = &self.workbook.style(sheet, cell).number_format {
            return passes_on(code).then(|| Inferred::Code(code.clone()));
        }
        if matches!(content.input, Input::Formula(_)) {
            return self.inferred.get(&(sheet, cell)).cloned().flatten();
        }
        None
    }

    /// The format an expression infers, from the formats already known of the cells it reads.
    fn of(&self, sheet: usize, expression: &Expr) -> Option<Inferred> {
        match expression {
            Expr::Cell(address) => {
                let target = self.sheet_of(sheet, address.sheet.as_deref())?;
                self.of_cell(target, address.cell)
            }
            Expr::Range(range) => {
                let target = self.sheet_of(sheet, range.sheet.as_deref())?;
                self.of_cell(target, range.bounds().0)
            }
            Expr::Unary(_, operand) | Expr::Group(operand) => self.of(sheet, operand),
            Expr::Binary(operator, left, right) => {
                let (left, right) = (self.of(sheet, left), self.of(sheet, right));
                match operator {
                    // A date plus days is a date; the days between two dates are a number.
                    BinaryOperator::Add => left.or(right),
                    BinaryOperator::Subtract => match (&left, &right) {
                        (Some(first), Some(second)) if first.is_date() && second.is_date() => None,
                        _ => left.or(right),
                    },
                    // A percent or an amount times a number keeps its format, a date does not.
                    BinaryOperator::Multiply => match (left, right) {
                        (Some(first), _) if first.is_scaled() => Some(first),
                        (_, Some(second)) if second.is_scaled() => Some(second),
                        _ => None,
                    },
                    BinaryOperator::Divide => match (left, right) {
                        (Some(first), None) if first.is_scaled() => Some(first),
                        _ => None,
                    },
                    _ => None,
                }
            }
            Expr::Call(name, arguments) => self.of_call(sheet, name, arguments),
            _ => None,
        }
    }

    fn of_call(&self, sheet: usize, name: &str, arguments: &[Expr]) -> Option<Inferred> {
        let first = |arguments: &[Expr]| {
            arguments
                .iter()
                .find_map(|argument| self.of(sheet, argument))
        };
        match name {
            "TODAY" | "DATE" | "EDATE" | "EOMONTH" | "WORKDAY" | "WORKDAY.INTL" | "DATEVALUE" => {
                Some(Inferred::Format(NumberFormat::Date))
            }
            "NOW" => Some(Inferred::Format(NumberFormat::DateTime)),
            "SUM" | "MIN" | "MAX" | "AVERAGE" | "MEDIAN" | "ROUND" | "ROUNDUP" | "ROUNDDOWN"
            | "ABS" | "INT" | "TRUNC" | "IFERROR" | "IFNA" => first(arguments),
            "IF" => first(arguments.get(1..).unwrap_or_default()),
            _ => None,
        }
    }
}

impl Workbook {
    /// The formats of the cells as shown, for showing or saving many cells: each formula's
    /// inferred format is worked out once.
    #[must_use]
    pub fn shown_formats(&self) -> ShownFormats<'_> {
        ShownFormats::new(self)
    }
}

#[cfg(test)]
mod tests;
