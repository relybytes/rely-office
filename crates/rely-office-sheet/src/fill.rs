// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! The fill handle: dragging a selection over its neighbours continues it as a spreadsheet does.
//! Numbers follow their trend, a date goes on a day at a time (or a month at a time when the
//! source dates fall on the same day of their months), a text ending in a number counts on
//! (quarters wrap after the fourth, ordinals keep a right suffix), month and weekday names follow
//! the calendar, formulas move their relative references and anything else repeats.

use std::collections::BTreeMap;

use crate::address::{CellRef, MAX_COLUMNS, MAX_ROWS};
use rely_office_core::DateSystem;

use crate::dates::{date_in, serial_in};
use crate::model::{Cell, EditError, NumberFormat, Workbook};
use crate::value::Input;

/// The most cells one fill writes.
pub const MAX_FILL_CELLS: usize = 1_000_000;

const NAME_LISTS: [&[&str]; 8] = [
    &[
        "gennaio",
        "febbraio",
        "marzo",
        "aprile",
        "maggio",
        "giugno",
        "luglio",
        "agosto",
        "settembre",
        "ottobre",
        "novembre",
        "dicembre",
    ],
    &[
        "gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic",
    ],
    &[
        "lunedì",
        "martedì",
        "mercoledì",
        "giovedì",
        "venerdì",
        "sabato",
        "domenica",
    ],
    &["lun", "mar", "mer", "gio", "ven", "sab", "dom"],
    &[
        "january",
        "february",
        "march",
        "april",
        "may",
        "june",
        "july",
        "august",
        "september",
        "october",
        "november",
        "december",
    ],
    &[
        "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
    ],
    &[
        "monday",
        "tuesday",
        "wednesday",
        "thursday",
        "friday",
        "saturday",
        "sunday",
    ],
    &["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
];

/// Which way a fill runs from its source.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Direction {
    Down,
    Up,
    Right,
    Left,
}

/// How the cells of one line of the source go on.
#[derive(Debug, Clone, PartialEq)]
enum Series {
    /// A straight line through the numbers: the value at a step counted from the first.
    Trend { start: f64, step: f64 },
    /// Dates on the same day of their months, a fixed number of months apart.
    Months {
        year: i64,
        month: i64,
        day: i64,
        step: i64,
        /// The system the serials count in.
        dates: DateSystem,
    },
    /// A text before and after a whole number that counts on.
    Counter {
        prefix: String,
        suffix: String,
        start: i64,
        step: i64,
        width: usize,
        /// An English ordinal suffix (`st`, `nd`, `rd`, `th`) follows the number, written in
        /// capitals when true.
        ordinal: Option<bool>,
        /// The counter runs from 1 to this and starts again, as quarters do.
        wrap: Option<i64>,
    },
    /// The names of a list, from an index of it.
    Names {
        list: usize,
        start: i64,
        step: i64,
        case: NameCase,
    },
    /// The cells as they are, again and again.
    Repeat,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum NameCase {
    Lower,
    Capital,
    Upper,
}

fn name_case(text: &str) -> NameCase {
    if text.chars().all(|character| !character.is_lowercase()) {
        NameCase::Upper
    } else if text.chars().next().is_some_and(char::is_uppercase) {
        NameCase::Capital
    } else {
        NameCase::Lower
    }
}

fn cased(name: &str, case: NameCase) -> String {
    match case {
        NameCase::Lower => name.to_owned(),
        NameCase::Upper => name.to_uppercase(),
        NameCase::Capital => {
            let mut characters = name.chars();
            characters.next().map_or_else(String::new, |first| {
                first.to_uppercase().chain(characters).collect()
            })
        }
    }
}

/// A text split around its last whole number.
struct Split {
    prefix: String,
    number: i64,
    suffix: String,
    width: usize,
    /// The number is followed by an English ordinal suffix, in capitals when true.
    ordinal: Option<bool>,
}

/// A text split around its last whole number: `Lotto 07` is `"Lotto "`, 7, `""` and 2 digits,
/// and the ordinal suffix of `1st Period` is set apart from the rest (` Period`).
fn split_counter(text: &str) -> Option<Split> {
    // The digits are ASCII, so `end` and `start` both sit on character boundaries whatever
    // precedes the number (`n°3`, `Città2`, a non-breaking space).
    let end = text.rfind(|character: char| character.is_ascii_digit())? + 1;
    let start = text[..end]
        .trim_end_matches(|character: char| character.is_ascii_digit())
        .len();
    let digits = &text[start..end];
    if digits.len() > 15 {
        return None;
    }
    let rest = &text[end..];
    let ordinal = ordinal_suffix(rest);
    Some(Split {
        prefix: text[..start].to_owned(),
        number: digits.parse().ok()?,
        suffix: if ordinal.is_some() {
            rest[2..].to_owned()
        } else {
            rest.to_owned()
        },
        width: digits.len(),
        ordinal,
    })
}

/// Whether a text right after a number starts with an English ordinal suffix that ends there or
/// before a non-letter, and whether it is in capitals.
fn ordinal_suffix(rest: &str) -> Option<bool> {
    let head = rest.get(..2)?;
    if rest[2..].chars().next().is_some_and(char::is_alphabetic) {
        return None;
    }
    matches!(
        head.to_ascii_lowercase().as_str(),
        "st" | "nd" | "rd" | "th"
    )
    .then(|| head.chars().all(|character| character.is_ascii_uppercase()))
}

/// The English ordinal suffix of a number: 1st, 2nd, 3rd, 4th, 11th, 21st.
fn ordinal_of(value: i64) -> &'static str {
    let value = value.unsigned_abs();
    if (11..=13).contains(&(value % 100)) {
        return "th";
    }
    match value % 10 {
        1 => "st",
        2 => "nd",
        3 => "rd",
        _ => "th",
    }
}

/// Whether the text before a counter names a quarter (`Q3`, `Qtr3`, `Quarter 3`), whose number
/// wraps after the fourth.
fn is_quarter(prefix: &str) -> bool {
    matches!(
        prefix.trim_end().to_lowercase().as_str(),
        "q" | "qtr" | "qtr." | "quarter"
    )
}

/// The index of a month or weekday name in one list.
fn name_index(list: usize, text: &str) -> Option<i64> {
    let lower = text.trim().to_lowercase();
    NAME_LISTS[list]
        .iter()
        .position(|name| *name == lower)
        .and_then(|index| i64::try_from(index).ok())
}

/// The list holding every one of the names and their indexes in it: the first list that knows
/// them all wins, so `Mar` alone is Italian but `Jan, Mar` is English.
fn find_names(texts: &[&str]) -> Option<(usize, Vec<i64>)> {
    (0..NAME_LISTS.len()).find_map(|list| {
        texts
            .iter()
            .map(|text| name_index(list, text))
            .collect::<Option<Vec<_>>>()
            .map(|indexes| (list, indexes))
    })
}

/// The month series of dates on the same day of their months, a fixed whole number of months
/// apart, as `1 Jan, 1 Mar`; `None` for other dates.
fn month_series(numbers: &[f64], system: DateSystem) -> Option<Series> {
    let dates = numbers
        .iter()
        .map(|number| {
            if number.fract() == 0.0 {
                date_in(system, *number)
            } else {
                None
            }
        })
        .collect::<Option<Vec<_>>>()?;
    let months = |(year, month, _): (i64, i64, i64)| year * 12 + month;
    let (year, month, day) = *dates.first()?;
    let step = months(*dates.get(1)?) - months(dates[0]);
    let regular = step != 0
        && dates.iter().all(|date| date.2 == day)
        && dates
            .windows(2)
            .all(|pair| months(pair[1]) - months(pair[0]) == step);
    regular.then_some(Series::Months {
        year,
        month,
        day,
        step,
        dates: system,
    })
}

/// The series a line of source cells makes; dated numbers count days, their serials in
/// `system`.
fn series_of(cells: &[Option<&Cell>], system: DateSystem) -> Series {
    let inputs: Vec<&Input> = cells.iter().flatten().map(|cell| &cell.input).collect();
    if inputs.len() != cells.len() || inputs.is_empty() {
        return Series::Repeat;
    }
    if let Some(numbers) = inputs
        .iter()
        .map(|input| match input {
            Input::Number(number) => Some(*number),
            _ => None,
        })
        .collect::<Option<Vec<f64>>>()
    {
        if numbers.len() == 1 {
            let dated = cells[0].is_some_and(|cell| {
                matches!(cell.format, NumberFormat::Date | NumberFormat::DateTime)
            });
            return if dated {
                Series::Trend {
                    start: numbers[0],
                    step: 1.0,
                }
            } else {
                Series::Repeat
            };
        }
        let dated = cells.iter().all(|cell| {
            cell.is_some_and(|cell| {
                matches!(cell.format, NumberFormat::Date | NumberFormat::DateTime)
            })
        });
        if dated && let Some(months) = month_series(&numbers, system) {
            return months;
        }
        let (start, step) = trend(&numbers);
        return Series::Trend { start, step };
    }
    let texts: Option<Vec<&str>> = inputs
        .iter()
        .map(|input| match input {
            Input::Text(text) => Some(text.as_str()),
            _ => None,
        })
        .collect();
    let Some(texts) = texts else {
        return Series::Repeat;
    };
    if let Some((list, indexes)) = find_names(&texts) {
        let step = match indexes.as_slice() {
            [.., before, last] => last - before,
            _ => 1,
        };
        return Series::Names {
            list,
            start: indexes[0],
            step,
            case: name_case(texts[0]),
        };
    }
    if let Some(split) = texts
        .iter()
        .map(|text| split_counter(text))
        .collect::<Option<Vec<_>>>()
        && split.iter().all(|part| {
            part.prefix == split[0].prefix
                && part.suffix == split[0].suffix
                && part.ordinal.is_some() == split[0].ordinal.is_some()
        })
    {
        let first = &split[0];
        let step = match split.as_slice() {
            [.., before, last] => last.number - before.number,
            _ => 1,
        };
        let wrap = (is_quarter(&first.prefix)
            && first.ordinal.is_none()
            && split.iter().all(|part| (1..=4).contains(&part.number)))
        .then_some(4);
        return Series::Counter {
            prefix: first.prefix.clone(),
            suffix: first.suffix.clone(),
            start: first.number,
            step,
            width: first.width,
            ordinal: first.ordinal,
            wrap,
        };
    }
    Series::Repeat
}

/// The least-squares line through values at steps 0, 1, 2...: its value at 0 and its slope.
fn trend(values: &[f64]) -> (f64, f64) {
    #[expect(clippy::cast_precision_loss, reason = "a fill line is short")]
    let count = values.len() as f64;
    let mean_step = (count - 1.0) / 2.0;
    let mean_value = values.iter().sum::<f64>() / count;
    let (mut covariance, mut variance) = (0.0, 0.0);
    for (index, value) in values.iter().enumerate() {
        #[expect(clippy::cast_precision_loss, reason = "a fill line is short")]
        let offset = index as f64 - mean_step;
        covariance += offset * (value - mean_value);
        variance += offset * offset;
    }
    let slope = if variance == 0.0 {
        0.0
    } else {
        covariance / variance
    };
    (mean_value - slope * mean_step, slope)
}

/// The input at a step of a series counted from the first source cell; `None` repeats.
fn series_input(series: &Series, step: i64) -> Option<Input> {
    match series {
        Series::Trend { start, step: slope } => {
            #[expect(clippy::cast_precision_loss, reason = "a fill step is small")]
            let value = start + slope * step as f64;
            // A trend of whole numbers stays whole, whatever the float error.
            let rounded = (value * 1e9).round() / 1e9;
            Some(Input::Number(rounded))
        }
        Series::Months {
            year,
            month,
            day,
            step: increment,
            dates,
        } => {
            let months = month.checked_add(increment.checked_mul(step)?)?;
            // A day past the end of a shorter month stays on its last day, as EDATE does.
            let first = serial_in(*dates, *year, months, 1)?;
            let next = serial_in(*dates, *year, months + 1, 1)?;
            #[expect(clippy::cast_precision_loss, reason = "a day of a month is small")]
            let serial = first + (*day as f64 - 1.0).min(next - first - 1.0);
            Some(Input::Number(serial))
        }
        Series::Counter {
            prefix,
            suffix,
            start,
            step: increment,
            width,
            ordinal,
            wrap,
        } => {
            let mut value = start.checked_add(increment.checked_mul(step)?)?;
            if let Some(length) = wrap {
                value = (value - 1).rem_euclid(*length) + 1;
            }
            let digits = if value < 0 {
                format!("-{:0width$}", value.unsigned_abs())
            } else {
                format!("{value:0width$}")
            };
            let ordinal = match ordinal {
                Some(true) => ordinal_of(value).to_uppercase(),
                Some(false) => ordinal_of(value).to_owned(),
                None => String::new(),
            };
            Some(Input::Text(format!("{prefix}{digits}{ordinal}{suffix}")))
        }
        Series::Names {
            list,
            start,
            step: increment,
            case,
        } => {
            let names = NAME_LISTS[*list];
            let length = i64::try_from(names.len()).ok()?;
            let index = (start + increment * step).rem_euclid(length);
            Some(Input::Text(cased(
                names[usize::try_from(index).ok()?],
                *case,
            )))
        }
        Series::Repeat => None,
    }
}

fn corners(from: (CellRef, CellRef)) -> (u32, u32, u32, u32) {
    let (start, end) = from;
    (
        start.row.min(end.row),
        start.column.min(end.column),
        start.row.max(end.row),
        start.column.max(end.column),
    )
}

/// Which way a fill runs, true when down or up, and the places it writes along that way, as
/// steps from the first source cell; `None` when the target adds nothing.
fn fill_steps(
    source: (u32, u32, u32, u32),
    target: (u32, u32, u32, u32),
) -> Result<Option<(bool, Vec<i64>)>, EditError> {
    let (top, left, bottom, right) = source;
    let (target_top, target_left, target_bottom, target_right) = target;
    if target_bottom >= MAX_ROWS
        || target_right >= MAX_COLUMNS
        || target_top > top
        || target_left > left
        || target_bottom < bottom
        || target_right < right
    {
        return Err(EditError::OutOfBounds);
    }
    let sides = [
        (target_bottom > bottom, Direction::Down),
        (target_top < top, Direction::Up),
        (target_right > right, Direction::Right),
        (target_left < left, Direction::Left),
    ];
    let mut grows = sides.iter().filter(|(grows, _)| *grows);
    let Some((_, direction)) = grows.next() else {
        return Ok(None);
    };
    if grows.next().is_some() {
        return Err(EditError::OutOfBounds);
    }
    let vertical = matches!(direction, Direction::Down | Direction::Up);
    let (length, width) = if vertical {
        (bottom - top + 1, right - left + 1)
    } else {
        (right - left + 1, bottom - top + 1)
    };
    let added = match direction {
        Direction::Down => target_bottom - bottom,
        Direction::Up => top - target_top,
        Direction::Right => target_right - right,
        Direction::Left => left - target_left,
    };
    if u64::from(added) * u64::from(width) > MAX_FILL_CELLS as u64 {
        return Err(EditError::OutOfBounds);
    }
    let steps = (1..=i64::from(added))
        .map(|step| match direction {
            Direction::Down | Direction::Right => step + i64::from(length) - 1,
            Direction::Up | Direction::Left => -step,
        })
        .collect();
    Ok(Some((vertical, steps)))
}

impl Workbook {
    /// Continue the cells of `source` over the rest of `target`, which holds it and reaches past
    /// it on one side only, as the fill handle does: each row or column of the source makes its
    /// own series, and the looks of the source repeat along.
    ///
    /// # Errors
    ///
    /// [`EditError::NoSuchSheet`], [`EditError::OutOfBounds`] for a target that does not hold
    /// the source, reaches past it on more than one side, runs off the grid or writes more than
    /// [`MAX_FILL_CELLS`].
    pub fn fill_range(
        &mut self,
        sheet: usize,
        source: (CellRef, CellRef),
        target: (CellRef, CellRef),
    ) -> Result<(), EditError> {
        let content = self
            .sheets
            .get(sheet)
            .ok_or(EditError::NoSuchSheet(sheet))?;
        let (top, left, bottom, right) = corners(source);
        let Some((vertical, steps)) = fill_steps(corners(source), corners(target))? else {
            return Ok(());
        };
        let (length, lines) = if vertical {
            (bottom - top + 1, left..=right)
        } else {
            (right - left + 1, top..=bottom)
        };
        let place = |line: u32, step: i64| -> Option<CellRef> {
            let along = i64::from(if vertical { top } else { left }) + step;
            let along = u32::try_from(along).ok()?;
            Some(if vertical {
                CellRef::new(along, line)
            } else {
                CellRef::new(line, along)
            })
        };
        let length = i64::from(length);
        let mut written: BTreeMap<CellRef, Option<Cell>> = BTreeMap::new();
        let mut styles: BTreeMap<CellRef, Option<u32>> = BTreeMap::new();
        for line in lines {
            let sources: Vec<CellRef> = (0..length).filter_map(|step| place(line, step)).collect();
            let cells: Vec<Option<&Cell>> =
                sources.iter().map(|cell| content.cells.get(cell)).collect();
            let series = series_of(&cells, self.dates);
            for step in &steps {
                let Some(cell) = place(line, *step) else {
                    continue;
                };
                let origin_index = usize::try_from(step.rem_euclid(length)).unwrap_or(0);
                let origin = sources[origin_index];
                styles.insert(cell, content.styles.get(&origin).copied());
                let from = cells[origin_index];
                let filled = match series_input(&series, *step) {
                    Some(input) => Some(Cell::new(
                        input,
                        cells[0].map_or(NumberFormat::General, |cell| cell.format),
                    )),
                    None => from.map(|repeated| {
                        let input = match &repeated.input {
                            Input::Formula(expression) => {
                                Input::Formula(Box::new(crate::edit::offset_relative(
                                    expression,
                                    i64::from(cell.row) - i64::from(origin.row),
                                    i64::from(cell.column) - i64::from(origin.column),
                                )))
                            }
                            other => other.clone(),
                        };
                        Cell {
                            input,
                            format: repeated.format,
                            general_kept: repeated.general_kept,
                        }
                    }),
                };
                written.insert(cell, filled);
            }
        }
        let added = written
            .iter()
            .filter(|(cell, filled)| filled.is_some() && !content.cells.contains_key(cell))
            .count();
        let before = self.cell_count();
        self.check_cell_growth(before, before + added)?;
        let target = &mut self.sheets[sheet];
        for (cell, filled) in written {
            match filled {
                Some(filled) => target.cells.insert(cell, filled),
                None => target.cells.remove(&cell),
            };
        }
        for (cell, style) in styles {
            match style {
                Some(style) => target.styles.insert(cell, style),
                None => target.styles.remove(&cell),
            };
        }
        self.recalculate();
        Ok(())
    }
}

#[cfg(test)]
mod tests;
