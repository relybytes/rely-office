// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! What a sheet tab offers besides its name: a copy of the sheet, its place among the others,
//! whether it is shown, and the colour of its tab.

use std::collections::{BTreeMap, HashMap};

use crate::edit::rename_references;
use crate::model::{EditError, MAX_SHEETS, Workbook};
use crate::snapshot::freshen_parts;

/// A tab colour as `RRGGBB`, upper case, from `RRGGBB` or `#RRGGBB`.
fn tab_colour(colour: &str) -> Option<String> {
    let rgb = colour.trim().strip_prefix('#').unwrap_or(colour.trim());
    (rgb.len() == 6 && rgb.chars().all(|character| character.is_ascii_hexdigit()))
        .then(|| rgb.to_ascii_uppercase())
}

impl Workbook {
    /// Copy a sheet, named `name`, just after it, and return the copy's index. The copy has the
    /// sheet's cells, looks, sizes, merges, rules, validations, comments, filter, frozen panes,
    /// tab colour, pictures, charts and pivot tables, and its own copy of the names that belong
    /// to the sheet. Its formulas, rules, charts and names that named the sheet itself name the
    /// copy, as Excel copies a sheet; those naming other sheets keep them. A hidden sheet's
    /// copy is shown.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], [`EditError::InvalidSheetName`],
    /// [`EditError::DuplicateSheetName`], [`EditError::OutOfBounds`] past [`MAX_SHEETS`], and
    /// [`EditError::TooLargeToEdit`] past the editable limit.
    pub fn duplicate_sheet(&mut self, sheet: usize, name: &str) -> Result<usize, EditError> {
        let Some(source) = self.sheets.get(sheet) else {
            return Err(EditError::NoSuchSheet(sheet));
        };
        self.check_new_name(name, None)?;
        if self.sheets.len() >= MAX_SHEETS {
            return Err(EditError::OutOfBounds);
        }
        let total: usize = self.sheets.iter().map(|each| each.cells.len()).sum();
        self.check_cell_growth(total, total + source.cells.len())?;
        let mut copy = source.clone();
        name.clone_into(&mut copy.name);
        copy.hidden = false;
        // The macros know the original by its code name; the copy gets none, as Excel gives it
        // a new one on its next save.
        copy.code_name = None;
        for table in &mut copy.pivot_tables {
            if table.source_sheet.eq_ignore_ascii_case(&source.name) {
                name.clone_into(&mut table.source_sheet);
            }
        }
        freshen_parts(&mut copy, self);
        let index = sheet + 1;
        let mut own: Vec<_> = self
            .names
            .iter()
            .filter(|defined| defined.sheet == Some(sheet))
            .cloned()
            .collect();
        let source_name = source.name.clone();
        rename_references(
            std::slice::from_mut(&mut copy),
            &mut own,
            &source_name,
            name,
        );
        for defined in &mut self.names {
            if let Some(scope) = &mut defined.sheet
                && *scope >= index
            {
                *scope += 1;
            }
        }
        self.names
            .extend(own.into_iter().map(|defined| crate::model::DefinedName {
                sheet: Some(index),
                ..defined
            }));
        self.sheets.insert(index, copy);
        self.values.insert(index, HashMap::new());
        self.spills.insert(index, BTreeMap::new());
        self.recalculate();
        Ok(index)
    }

    /// Move the sheet at `from` so it ends at index `to`, the others closing the gap; the
    /// formulas follow, as they name sheets by name, and the names of each sheet go with it.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`] when either index is past the last sheet.
    pub fn move_sheet(&mut self, from: usize, to: usize) -> Result<(), EditError> {
        let count = self.sheets.len();
        if from >= count {
            return Err(EditError::NoSuchSheet(from));
        }
        if to >= count {
            return Err(EditError::NoSuchSheet(to));
        }
        if from == to {
            return Ok(());
        }
        let moved = |index: usize| -> usize {
            if index == from {
                to
            } else if from < to && index > from && index <= to {
                index - 1
            } else if to < from && index >= to && index < from {
                index + 1
            } else {
                index
            }
        };
        for defined in &mut self.names {
            if let Some(scope) = &mut defined.sheet {
                *scope = moved(*scope);
            }
        }
        let sheet = self.sheets.remove(from);
        self.sheets.insert(to, sheet);
        let values = self.values.remove(from);
        self.values.insert(to, values);
        let spills = self.spills.remove(from);
        self.spills.insert(to, spills);
        self.recalculate();
        Ok(())
    }

    /// Hide or show a sheet's tab. Its cells stay, and the formulas that read them still do.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], and [`EditError::LastSheet`] for hiding the only sheet shown.
    pub fn set_sheet_hidden(&mut self, sheet: usize, hidden: bool) -> Result<(), EditError> {
        if sheet >= self.sheets.len() {
            return Err(EditError::NoSuchSheet(sheet));
        }
        if hidden
            && !self
                .sheets
                .iter()
                .enumerate()
                .any(|(index, other)| index != sheet && !other.hidden)
        {
            return Err(EditError::LastSheet);
        }
        self.sheets[sheet].hidden = hidden;
        self.touch();
        Ok(())
    }

    /// Give a sheet's tab a colour, `RRGGBB` or `#RRGGBB`, or take it away with `None`.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], [`EditError::InvalidStyle`] for a colour of another form.
    pub fn set_sheet_tab_color(
        &mut self,
        sheet: usize,
        colour: Option<&str>,
    ) -> Result<(), EditError> {
        if sheet >= self.sheets.len() {
            return Err(EditError::NoSuchSheet(sheet));
        }
        let colour = match colour {
            Some(colour) => Some(tab_colour(colour).ok_or(EditError::InvalidStyle)?),
            None => None,
        };
        self.sheets[sheet].tab_color = colour;
        self.touch();
        Ok(())
    }

    /// Show the first sheet when none is shown, so a workbook always has a tab to open.
    pub(crate) fn keep_a_sheet_shown(&mut self) {
        if self.sheets.iter().all(|sheet| sheet.hidden)
            && let Some(first) = self.sheets.first_mut()
        {
            first.hidden = false;
        }
    }
}

#[cfg(test)]
mod tests;
