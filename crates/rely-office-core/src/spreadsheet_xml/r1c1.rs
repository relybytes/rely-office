// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Formulas in Excel's R1C1 notation, as an Excel 2003 XML workbook stores them, written in A1
//! notation: `R[-1]C` in B3 is `B2`, `R1C1` is `$A$1`, `R2` is `$2:$2`, `C[1]` in B3 is `C:C`.

/// Excel's grid.
const MAX_ROWS: i64 = 1_048_576;
const MAX_COLUMNS: i64 = 16_384;

/// One end of a reference: a row or a column counted from the formula's own cell, or a fixed
/// one counted from 1.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Part {
    Relative(i64),
    Absolute(i64),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Reference {
    Cell(Part, Part),
    Row(Part),
    Column(Part),
}

/// What starts at a place of a formula.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Scan {
    /// A reference and the index after it.
    Found(Reference, usize),
    /// Anything else: a name, a function, a sheet.
    NotReference,
    /// A reference whose number is no row or column (`R0`, `R[x]`).
    Invalid,
}

/// A formula in R1C1 notation, with or without its leading `=`, in A1 notation without it, for
/// the cell at `row` and `column` (both from 0) that holds it. String literals, quoted sheet
/// names, structured and external references in brackets, and names that only start like a
/// reference (`ROUND`, `COUNT`, `RC4X`, a function `RC2(`) are kept as written. `None` when a
/// reference falls outside Excel's grid or a literal is not closed: the caller then keeps the
/// value the file cached.
#[must_use]
pub fn excel_formula_from_r1c1(formula: &str, row: u32, column: u32) -> Option<String> {
    let formula = formula.strip_prefix('=').unwrap_or(formula);
    let characters: Vec<char> = formula.chars().collect();
    let origin = (i64::from(row), i64::from(column));
    let mut written = String::with_capacity(formula.len() + 8);
    let mut index = 0;
    while let Some(&character) = characters.get(index) {
        match character {
            '"' | '\'' => {
                let end = quoted_end(&characters, index, character)?;
                written.extend(&characters[index..end]);
                index = end;
            }
            '[' => {
                let end = bracketed_end(&characters, index)?;
                written.extend(&characters[index..end]);
                index = end;
            }
            _ if is_name_character(character) => {
                let starts_name = index == 0 || !is_name_character(characters[index - 1]);
                let scan = if starts_name {
                    reference_at(&characters, index)
                } else {
                    Scan::NotReference
                };
                if let Scan::Found(reference, end) = scan {
                    index = write_reference(&characters, reference, end, origin, &mut written)?;
                } else if scan == Scan::Invalid {
                    return None;
                } else {
                    let end = name_end(&characters, index);
                    written.extend(&characters[index..end]);
                    index = end;
                }
            }
            _ => {
                written.push(character);
                index += 1;
            }
        }
    }
    Some(written)
}

/// Write a reference found at a name's start, a whole row or column with the other end of its
/// range; the index after what was written.
fn write_reference(
    characters: &[char],
    reference: Reference,
    end: usize,
    origin: (i64, i64),
    written: &mut String,
) -> Option<usize> {
    let (row, column) = origin;
    match reference {
        Reference::Cell(row_part, column_part) => {
            written.push_str(&column_text(column_part, column)?);
            written.push_str(&row_text(row_part, row)?);
            Some(end)
        }
        Reference::Row(first) => {
            let (last, after) = match range_end(characters, end) {
                Scan::Found(Reference::Row(last), after) => (last, after),
                Scan::Invalid => return None,
                _ => (first, end),
            };
            written.push_str(&row_text(first, row)?);
            written.push(':');
            written.push_str(&row_text(last, row)?);
            Some(after)
        }
        Reference::Column(first) => {
            let (last, after) = match range_end(characters, end) {
                Scan::Found(Reference::Column(last), after) => (last, after),
                Scan::Invalid => return None,
                _ => (first, end),
            };
            written.push_str(&column_text(first, column)?);
            written.push(':');
            written.push_str(&column_text(last, column)?);
            Some(after)
        }
    }
}

/// The reference after a `:` that closes a range.
fn range_end(characters: &[char], end: usize) -> Scan {
    if characters.get(end) != Some(&':') {
        return Scan::NotReference;
    }
    reference_at(characters, end + 1)
}

/// A reference starting at `start` and not running on into a longer name, a function call or a
/// sheet name.
fn reference_at(characters: &[char], start: usize) -> Scan {
    let mut index = start;
    let row = if matches!(characters.get(index), Some('R' | 'r')) {
        index += 1;
        Some(part(characters, &mut index))
    } else {
        None
    };
    let column = if matches!(characters.get(index), Some('C' | 'c')) {
        index += 1;
        Some(part(characters, &mut index))
    } else {
        None
    };
    if characters
        .get(index)
        .is_some_and(|next| is_name_character(*next) || matches!(next, '(' | '!' | '['))
    {
        // A longer name, a function or a sheet: `ROUND`, `RC4X`, `RC2(`, `C1!`.
        return Scan::NotReference;
    }
    let reference = match (row, column) {
        (Some(Some(row)), Some(Some(column))) => Reference::Cell(row, column),
        (Some(Some(row)), None) => Reference::Row(row),
        (None, Some(Some(column))) => Reference::Column(column),
        (None, None) => return Scan::NotReference,
        _ => return Scan::Invalid,
    };
    Scan::Found(reference, index)
}

/// The number after `R` or `C`: `[n]` relative, `n` fixed, nothing for the formula's own row or
/// column; `None` for a number that is neither, the index then past it all the same.
fn part(characters: &[char], index: &mut usize) -> Option<Part> {
    match characters.get(*index) {
        Some('[') => {
            let close = characters[*index..].iter().position(|c| *c == ']')? + *index;
            let text: String = characters[*index + 1..close].iter().collect();
            *index = close + 1;
            let offset = text.trim().parse::<i64>().ok()?;
            Some(Part::Relative(offset))
        }
        Some(digit) if digit.is_ascii_digit() => {
            let start = *index;
            while characters.get(*index).is_some_and(char::is_ascii_digit) {
                *index += 1;
            }
            let text: String = characters[start..*index].iter().collect();
            let number = text.parse::<i64>().ok().filter(|number| *number >= 1)?;
            Some(Part::Absolute(number))
        }
        _ => Some(Part::Relative(0)),
    }
}

/// A row in A1 notation, `$5` or `5`; `None` outside the grid.
fn row_text(part: Part, origin: i64) -> Option<String> {
    match part {
        Part::Absolute(number) => (number <= MAX_ROWS).then(|| format!("${number}")),
        Part::Relative(offset) => {
            let number = origin.checked_add(offset)?.checked_add(1)?;
            (1..=MAX_ROWS).contains(&number).then(|| number.to_string())
        }
    }
}

/// A column in A1 notation, `$C` or `C`; `None` outside the grid.
fn column_text(part: Part, origin: i64) -> Option<String> {
    match part {
        Part::Absolute(number) => {
            (number <= MAX_COLUMNS).then(|| format!("${}", column_letters(number)))
        }
        Part::Relative(offset) => {
            let number = origin.checked_add(offset)?.checked_add(1)?;
            (1..=MAX_COLUMNS)
                .contains(&number)
                .then(|| column_letters(number))
        }
    }
}

/// The letters of a column counted from 1: 1 is `A`, 27 is `AA`.
fn column_letters(number: i64) -> String {
    let mut letters = Vec::new();
    let mut rest = number;
    while rest > 0 {
        let digit = u8::try_from((rest - 1) % 26).unwrap_or(0);
        letters.push(char::from(b'A' + digit));
        rest = (rest - 1) / 26;
    }
    letters.iter().rev().collect()
}

/// A character of a name: a function, a defined name, a sheet name or a number.
fn is_name_character(character: char) -> bool {
    character.is_alphanumeric() || matches!(character, '_' | '.' | '\\' | '?')
}

fn name_end(characters: &[char], start: usize) -> usize {
    characters[start..]
        .iter()
        .position(|character| !is_name_character(*character))
        .map_or(characters.len(), |offset| start + offset)
}

/// The index after a string literal or quoted sheet name, its quote doubled inside it.
fn quoted_end(characters: &[char], start: usize, quote: char) -> Option<usize> {
    let mut index = start + 1;
    loop {
        match characters.get(index) {
            None => return None,
            Some(&character) if character == quote => {
                if characters.get(index + 1) == Some(&quote) {
                    index += 2;
                } else {
                    return Some(index + 1);
                }
            }
            Some(_) => index += 1,
        }
    }
}

/// The index after a bracketed part, `[Book1.xls]` or `Table1[[#This Row],[Cost]]`, nested
/// brackets included.
fn bracketed_end(characters: &[char], start: usize) -> Option<usize> {
    let mut depth = 0_usize;
    for (offset, character) in characters[start..].iter().enumerate() {
        match character {
            '[' => depth += 1,
            ']' => {
                depth = depth.checked_sub(1)?;
                if depth == 0 {
                    return Some(start + offset + 1);
                }
            }
            _ => {}
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn a1(formula: &str, row: u32, column: u32) -> String {
        excel_formula_from_r1c1(formula, row, column).unwrap()
    }

    #[test]
    fn writes_relative_absolute_and_mixed_cells() {
        // The formula is in B3: row 2, column 1 from 0.
        assert_eq!(a1("=R[-1]C+1", 2, 1), "B2+1");
        assert_eq!(a1("RC[1]*RC[-1]", 2, 1), "C3*A3");
        assert_eq!(a1("=R1C1", 2, 1), "$A$1");
        assert_eq!(a1("=R5C[2]+R[1]C3", 2, 1), "D$5+$C4");
        assert_eq!(a1("=RC", 2, 1), "B3");
        assert_eq!(a1("=r[1]c[1]", 2, 1), "C4");
        assert_eq!(a1("=R[ -1 ]C", 2, 1), "B2");
        assert_eq!(a1("=R1C27+R1C16384", 0, 0), "$AA$1+$XFD$1");
    }

    #[test]
    fn writes_ranges_and_whole_rows_and_columns() {
        assert_eq!(a1("=SUM(R[-4]C:R[-1]C)", 4, 0), "SUM(A1:A4)");
        assert_eq!(a1("=SUM(R1C1:R2C2)", 9, 9), "SUM($A$1:$B$2)");
        assert_eq!(a1("=SUM(R2)", 0, 0), "SUM($2:$2)");
        assert_eq!(a1("=SUM(R2:R4)", 0, 0), "SUM($2:$4)");
        assert_eq!(a1("=SUM(C3)", 0, 0), "SUM($C:$C)");
        assert_eq!(a1("=SUM(C[1]:C[2])", 0, 0), "SUM(B:C)");
        assert_eq!(a1("=SUM(R)", 4, 0), "SUM(5:5)");
        assert_eq!(a1("=SUM(C)", 0, 2), "SUM(C:C)");
        assert_eq!(a1("=SUM(R[1]:R[2])", 0, 0), "SUM(2:3)");
    }

    #[test]
    fn writes_references_to_other_sheets_and_workbooks() {
        assert_eq!(a1("=Sheet2!R1C1", 0, 0), "Sheet2!$A$1");
        assert_eq!(a1("='My Sheet'!R[1]C", 0, 0), "'My Sheet'!A2");
        assert_eq!(a1("='It''s R1C1'!RC", 0, 0), "'It''s R1C1'!A1");
        assert_eq!(a1("=Costs!R1C1:R2C1", 0, 0), "Costs!$A$1:$A$2");
        assert_eq!(a1("=C1!R1C1", 0, 0), "C1!$A$1");
        assert_eq!(
            a1("=[Book1.xls]Sheet1!R1C1", 0, 0),
            "[Book1.xls]Sheet1!$A$1"
        );
    }

    #[test]
    fn keeps_names_functions_and_literals_that_look_like_references() {
        assert_eq!(
            a1("=ROUND(RC[1],2)+COUNT(C[1])+CHOOSE(1,R1C1)", 0, 0),
            "ROUND(B1,2)+COUNT(B:B)+CHOOSE(1,$A$1)"
        );
        assert_eq!(a1("=RC4", 0, 0), "$D1");
        assert_eq!(a1("=RC4X+RC4(1)+R2D2", 0, 0), "RC4X+RC4(1)+R2D2");
        assert_eq!(
            a1("=\"R1C1 \"\"RC\"\"\"&R1C1", 0, 0),
            "\"R1C1 \"\"RC\"\"\"&$A$1"
        );
        assert_eq!(a1("=COLUMN()+ROW()", 0, 0), "COLUMN()+ROW()");
        assert_eq!(a1("=IF(TRUE,1E5,#REF!)", 0, 0), "IF(TRUE,1E5,#REF!)");
        assert_eq!(a1("=_xlfn.CONCAT(R1C1)", 0, 0), "_xlfn.CONCAT($A$1)");
        assert_eq!(
            a1("=Table1[[#This Row],[C1]]", 0, 0),
            "Table1[[#This Row],[C1]]"
        );
        assert_eq!(a1("=Città+RC", 0, 0), "Città+A1");
        assert_eq!(a1("=1+2", 0, 0), "1+2");
    }

    #[test]
    fn refuses_references_off_the_grid_and_open_literals() {
        assert_eq!(excel_formula_from_r1c1("=R[-1]C", 0, 0), None);
        assert_eq!(excel_formula_from_r1c1("=RC[-1]", 0, 0), None);
        assert_eq!(excel_formula_from_r1c1("=R1048577C1", 0, 0), None);
        assert_eq!(excel_formula_from_r1c1("=R1C16385", 0, 0), None);
        assert_eq!(excel_formula_from_r1c1("=R[1]C", 1_048_575, 0), None);
        assert_eq!(excel_formula_from_r1c1("=R0C1", 0, 0), None);
        assert_eq!(
            excel_formula_from_r1c1("=R99999999999999999999C1", 0, 0),
            None
        );
        assert_eq!(excel_formula_from_r1c1("=\"open", 0, 0), None);
        assert_eq!(excel_formula_from_r1c1("='open!R1C1", 0, 0), None);
        assert_eq!(excel_formula_from_r1c1("=T[1", 0, 0), None);
    }
}
