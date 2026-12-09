// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! What a cell holds: the input a person typed, the value it computes to, and how a value is
//! shown.

use rely_office_core::DateSystem;

use crate::formula::{
    Expr, FormulaError, number_text, parse_formula_in, print_formula, print_formula_in,
};

/// The errors a formula computes to, as spreadsheets spell them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
pub enum ErrorKind {
    Div0,
    Value,
    Ref,
    Name,
    NotAvailable,
    Num,
    Null,
    /// A formula that depends on itself, which Excel stops at with a warning.
    Circular,
    /// An array a formula cannot spill: a cell it would fill holds something.
    Spill,
    /// A function that computes an array found nothing to put in it.
    Calc,
}

impl ErrorKind {
    /// Every kind, the longer codes first so a reader matches `#N/A` before nothing shorter.
    pub const ALL: [Self; 10] = [
        Self::Spill,
        Self::Calc,
        Self::Div0,
        Self::Value,
        Self::Ref,
        Self::Name,
        Self::NotAvailable,
        Self::Num,
        Self::Null,
        Self::Circular,
    ];

    /// The code a cell shows and a file stores.
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::Div0 => "#DIV/0!",
            Self::Value => "#VALUE!",
            Self::Ref => "#REF!",
            Self::Name => "#NAME?",
            Self::NotAvailable => "#N/A",
            Self::Num => "#NUM!",
            Self::Null => "#NULL!",
            Self::Circular => "#CIRC!",
            Self::Spill => "#SPILL!",
            Self::Calc => "#CALC!",
        }
    }
}

/// What a cell computes to.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize),
    serde(tag = "type", content = "value", rename_all = "camelCase")
)]
pub enum Value {
    Empty,
    Number(f64),
    Text(String),
    Bool(bool),
    Error(ErrorKind),
}

impl Value {
    /// The value as a number, as arithmetic sees it: empty is 0, a boolean 1 or 0, a text a
    /// number only when it reads as one.
    pub(crate) fn as_number(&self) -> Result<f64, ErrorKind> {
        match self {
            Self::Empty => Ok(0.0),
            Self::Number(value) => Ok(*value),
            Self::Bool(value) => Ok(if *value { 1.0 } else { 0.0 }),
            Self::Text(text) => number_from_text(text).ok_or(ErrorKind::Value),
            Self::Error(kind) => Err(*kind),
        }
    }

    /// The value as a number, as [`Value::as_number`] reads it, with a date written as text
    /// counted in `dates`: `"2026-10-27"` is 44860 in the 1904 system.
    pub(crate) fn as_number_in(&self, dates: DateSystem) -> Result<f64, ErrorKind> {
        match self {
            Self::Text(text) => number_from_text_in(text, dates).ok_or(ErrorKind::Value),
            other => other.as_number(),
        }
    }

    /// The value as text, as `&` sees it: a number to 15 significant digits, as Excel shows it.
    pub(crate) fn as_text(&self) -> Result<String, ErrorKind> {
        match self {
            Self::Empty => Ok(String::new()),
            Self::Number(value) => Ok(general_text(*value)),
            Self::Text(text) => Ok(text.clone()),
            Self::Bool(value) => Ok(if *value { "TRUE" } else { "FALSE" }.to_owned()),
            Self::Error(kind) => Err(*kind),
        }
    }

    /// The value as a boolean, as `IF` sees it.
    pub(crate) fn as_bool(&self) -> Result<bool, ErrorKind> {
        match self {
            Self::Empty => Ok(false),
            Self::Number(value) => Ok(*value != 0.0),
            Self::Bool(value) => Ok(*value),
            Self::Text(text) => match text.to_ascii_uppercase().as_str() {
                "TRUE" | "VERO" => Ok(true),
                "FALSE" | "FALSO" => Ok(false),
                _ => Err(ErrorKind::Value),
            },
            Self::Error(kind) => Err(*kind),
        }
    }
}

/// A number rounded to the 15 significant digits a spreadsheet keeps, so the error of binary
/// arithmetic does not show: 0.1+0.2 is 0.3.
pub(crate) fn significant(number: f64) -> f64 {
    if number == 0.0 || !number.is_finite() {
        return number;
    }
    format!("{number:.14e}").parse().unwrap_or(number)
}

/// A number as text, as `&` and the text functions turn it: 15 significant digits, and an
/// exponent past them or for a very small number, `1E+20`, `1.5E-10`.
pub(crate) fn general_text(value: f64) -> String {
    let value = significant(value);
    let magnitude = value.abs();
    if value == 0.0 || !value.is_finite() || (1e-9..1e15).contains(&magnitude) {
        return number_text(value);
    }
    let formatted = format!("{value:e}");
    let (mantissa, exponent) = formatted.split_once('e').unwrap_or((&formatted, "0"));
    let exponent: i32 = exponent.parse().unwrap_or(0);
    let sign = if exponent < 0 { '-' } else { '+' };
    format!("{}E{sign}{:02}", mantissa.to_uppercase(), exponent.abs())
}

/// The number a text stands for when a formula computes with it, as `VALUE` reads it: a
/// number with grouping, a percentage, a currency or an accounting negative such as `(3)`, a
/// date or a time. A `,` and no `.` is a decimal comma, as in Italian. A date is a serial of the
/// 1900 system; [`number_from_text_in`] counts it in another.
pub(crate) fn number_from_text(text: &str) -> Option<f64> {
    number_from_text_in(text, DateSystem::Excel1900)
}

/// The number a text stands for, as [`number_from_text`] reads it, with a date counted in
/// `dates`; a date before the first day of `dates` is no number.
pub(crate) fn number_from_text_in(text: &str, dates: DateSystem) -> Option<f64> {
    let trimmed = text.trim();
    // The usual case, a plain number; Rust would also read words such as `inf`.
    if let Ok(number) = trimmed.parse::<f64>()
        && number.is_finite()
        && !trimmed
            .chars()
            .any(|character| character.is_alphabetic() && !matches!(character, 'e' | 'E'))
    {
        return Some(number);
    }
    if let Some(inner) = trimmed
        .strip_prefix('(')
        .and_then(|rest| rest.strip_suffix(')'))
    {
        return number_from_text_in(inner, dates)
            .filter(|number| *number >= 0.0)
            .map(|number| -number);
    }
    let bare = trimmed.trim_start_matches('$').trim_end_matches('$').trim();
    let number = if bare.contains(',') && !bare.contains('.') {
        Locale::Italian.parse_number(bare)
    } else {
        Locale::English
            .parse_number(bare)
            .or_else(|| Locale::Italian.parse_number(bare))
    };
    number
        .or_else(|| {
            crate::dates::parse_date(trimmed)
                .map(|serial| dates.from_1900(serial))
                .filter(|serial| *serial >= 0.0)
        })
        .or_else(|| crate::dates::parse_time(trimmed))
}

/// What a person typed into a cell.
#[derive(Debug, Clone, PartialEq)]
pub enum Input {
    Number(f64),
    Text(String),
    Bool(bool),
    /// A formula, parsed; its text without `=` is [`Input::text`].
    Formula(Box<Expr>),
}

impl Input {
    /// Read what a person typed: `=` starts a formula, a number in the locale's notation is a
    /// number, and so is a date or a time (`27/10/2026` in Italian, `10/27/2026` in English,
    /// `2026-10-27` in both, `14:30`) as its serial; `TRUE` and `FALSE` (or `VERO` and `FALSO`)
    /// are booleans, anything else is text.
    /// `None` for an empty cell. A leading `'` keeps the rest as text.
    ///
    /// # Errors
    ///
    /// [`FormulaError`] for a formula that cannot be parsed.
    pub fn parse(typed: &str, locale: Locale) -> Result<Option<Self>, FormulaError> {
        Self::parse_typed(typed, locale).map(|read| read.map(|(input, _)| input))
    }

    /// Read what a person typed, as [`Input::parse`], with the look the way it was typed
    /// asks for: `12%` a percent, `€ 10` a currency, `27/10/2026` a date, as Excel formats a
    /// cell typed so.
    pub(crate) fn parse_typed(
        typed: &str,
        locale: Locale,
    ) -> Result<Option<(Self, Option<TypedLook>)>, FormulaError> {
        Self::parse_typed_on(typed, locale, None, DateSystem::Excel1900)
    }

    /// Read what a person typed, as [`Input::parse_typed`], on the day `today` (a serial of the
    /// 1900 system): a day and a month typed without the year (`27/10`, `1-2`) are a date of
    /// today's year, as Excel reads them. Without a day known they stay text. A date is the
    /// serial `dates` counts it with; one before the first day of `dates` stays text.
    pub(crate) fn parse_typed_on(
        typed: &str,
        locale: Locale,
        today: Option<f64>,
        dates: DateSystem,
    ) -> Result<Option<(Self, Option<TypedLook>)>, FormulaError> {
        if typed.is_empty() {
            return Ok(None);
        }
        if let Some(text) = typed.strip_prefix('\'') {
            return Ok(Some((Self::Text(text.to_owned()), None)));
        }
        if let Some(formula) = typed.strip_prefix('=')
            && !formula.trim().is_empty()
        {
            return parse_formula_in(formula, locale)
                .map(|expression| Some((Self::Formula(Box::new(expression)), None)));
        }
        match typed.trim().to_ascii_uppercase().as_str() {
            "TRUE" | "VERO" => return Ok(Some((Self::Bool(true), None))),
            "FALSE" | "FALSO" => return Ok(Some((Self::Bool(false), None))),
            _ => {}
        }
        if let Some((number, look)) = locale.read_number(typed) {
            return Ok(Some((Self::Number(number), look)));
        }
        // A serial of the 1900 system as `dates` counts it; a time alone is no day and stays.
        let counted = |serial: f64| Some(dates.from_1900(serial)).filter(|serial| *serial >= 0.0);
        if let Some((serial, look)) = locale.read_date_time(typed) {
            let serial = match look {
                TypedLook::Date | TypedLook::DateTime => counted(serial),
                _ => Some(serial),
            };
            if let Some(serial) = serial {
                return Ok(Some((Self::Number(serial), Some(look))));
            }
        }
        if let Some(serial) = today
            .and_then(|today| locale.day_and_month(typed, today))
            .and_then(counted)
        {
            return Ok(Some((
                Self::Number(serial),
                Some(TypedLook::Code("dd-mmm".to_owned())),
            )));
        }
        Ok(Some((Self::Text(typed.to_owned()), None)))
    }

    /// The input as it is edited and stored: a formula with its `=`, a number in file notation.
    #[must_use]
    pub fn text(&self) -> String {
        match self {
            Self::Number(value) => number_text(*value),
            Self::Text(text) => text.clone(),
            Self::Bool(value) => if *value { "TRUE" } else { "FALSE" }.to_owned(),
            Self::Formula(expression) => format!("={}", print_formula(expression)),
        }
    }

    /// The input as a person reads and types it in a locale: in Italian a formula with the Italian
    /// names and `;`, a number with `,`, `VERO` and `FALSO`. A text that would read as something
    /// else gets the leading `'` that keeps it a text. [`Input::parse`] reads it back as it is.
    #[must_use]
    pub fn text_in(&self, locale: Locale) -> String {
        let italian = locale == Locale::Italian;
        match self {
            Self::Number(value) if italian => number_text(*value).replace('.', ","),
            Self::Bool(value) if italian => if *value { "VERO" } else { "FALSO" }.to_owned(),
            Self::Formula(expression) => format!("={}", print_formula_in(expression, locale)),
            Self::Text(text) => match Self::parse(text, locale) {
                Ok(Some(Self::Text(read))) if read == *text => text.clone(),
                _ => format!("'{text}"),
            },
            other => other.text(),
        }
    }
}

/// How numbers are typed and shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
pub enum Locale {
    /// `1.234,5`
    #[default]
    Italian,
    /// `1,234.5`
    English,
}

impl From<Locale> for rely_office_core::NumberLocale {
    fn from(locale: Locale) -> Self {
        match locale {
            Locale::Italian => Self::Italian,
            Locale::English => Self::English,
        }
    }
}

impl Locale {
    fn separators(self) -> (char, char) {
        match self {
            Self::Italian => (',', '.'),
            Self::English => ('.', ','),
        }
    }

    /// A number typed in this locale, with optional grouping, sign, percent or currency:
    /// `1.234,5`, `-3`, `(3)`, `12%`, `€ 10`, `1,5E-3`. A group separator counts only before
    /// groups of three digits, so `1.5` in Italian is no number.
    #[must_use]
    pub fn parse_number(self, typed: &str) -> Option<f64> {
        self.read_number(typed).map(|(number, _)| number)
    }

    /// A number typed in this locale, as [`Locale::parse_number`], with the look its percent
    /// or currency sign asks for.
    pub(crate) fn read_number(self, typed: &str) -> Option<(f64, Option<TypedLook>)> {
        let (decimal, group) = self.separators();
        let mut text = typed.trim();
        let mut negative = false;
        if let Some(inner) = text
            .strip_prefix('(')
            .and_then(|rest| rest.strip_suffix(')'))
        {
            text = inner.trim();
            negative = true;
        }
        let mut percent = false;
        if let Some(stripped) = text.strip_suffix('%') {
            text = stripped.trim_end();
            percent = true;
        }
        let mut signed = take_sign(&mut text, &mut negative);
        let mut currency: Option<(char, bool, bool)> = None;
        for symbol in ['€', '$'] {
            if currency.is_some() {
                break;
            }
            if let Some(rest) = text.strip_prefix(symbol) {
                currency = Some((symbol, true, rest.starts_with(char::is_whitespace)));
                text = rest.trim_start();
            } else if let Some(rest) = text.strip_suffix(symbol) {
                currency = Some((symbol, false, rest.ends_with(char::is_whitespace)));
                text = rest.trim_end();
            }
        }
        if currency.is_some() && !signed {
            signed = take_sign(&mut text, &mut negative);
        }
        if (percent && currency.is_some()) || (signed && text.starts_with(['-', '+'])) {
            return None;
        }
        let (value, decimals) = plain_number(text, decimal, group)?;
        let value = if negative { -value } else { value };
        let look = if percent {
            Some(TypedLook::Percent)
        } else {
            currency.map(|(symbol, before, spaced)| {
                let digits = if decimals == 0 { "#,##0" } else { "#,##0.00" };
                let space = if spaced { " " } else { "" };
                TypedLook::Code(if before {
                    format!("\"{symbol}{space}\"{digits}")
                } else {
                    format!("{digits}\"{space}{symbol}\"")
                })
            })
        };
        Some((if percent { value / 100.0 } else { value }, look))
    }

    /// A date, a time or both typed in this locale, as a serial with the look it asks for:
    /// `27/10/2026` (Italian) or `10/27/2026` (English), `2026-10-27` in both, a two-digit year
    /// as Excel reads it, and `14:30` or `14:30:15` after the date or alone.
    pub(crate) fn read_date_time(self, typed: &str) -> Option<(f64, TypedLook)> {
        let text = typed.trim();
        let (date, time) = match text.split_once(' ') {
            Some((date, time)) => (date, Some(time.trim())),
            None => (text, None),
        };
        if time.is_none() && date.contains(':') {
            let (fraction, seconds) = typed_time(date)?;
            let code = if seconds { "hh:mm:ss" } else { "hh:mm" };
            return Some((fraction, TypedLook::Code(code.to_owned())));
        }
        let serial = self.typed_date(date)?;
        match time {
            None => Some((serial, TypedLook::Date)),
            Some(time) => {
                let (fraction, _) = typed_time(time)?;
                Some((serial + fraction, TypedLook::DateTime))
            }
        }
    }

    /// The serial of a day and a month typed without the year, in this locale's order, in the
    /// year of the day `today`: `27/10` or `1-2` in Italian, `10/27` in English.
    fn day_and_month(self, typed: &str, today: f64) -> Option<f64> {
        let text = typed.trim();
        let separator = if text.contains('/') { '/' } else { '-' };
        let (first, second) = text.split_once(separator)?;
        let valid = |part: &str| {
            (1..=2).contains(&part.len()) && part.chars().all(|digit| digit.is_ascii_digit())
        };
        if !valid(first) || !valid(second) {
            return None;
        }
        let (first, second) = (first.parse::<i64>().ok()?, second.parse::<i64>().ok()?);
        let (month, day) = match self {
            Self::Italian => (second, first),
            Self::English => (first, second),
        };
        if !(1..=12).contains(&month) {
            return None;
        }
        let (year, _, _) = crate::dates::date_from_serial(today.floor())?;
        let serial = crate::dates::serial_from_date(year, month, day)?;
        (crate::dates::date_from_serial(serial) == Some((year, month, day))).then_some(serial)
    }

    /// The serial of a date typed in this locale's order or as ISO `yyyy-mm-dd`.
    fn typed_date(self, text: &str) -> Option<f64> {
        let separator = if text.contains('/') { '/' } else { '-' };
        let parts: Vec<&str> = text.split(separator).collect();
        let [first, second, third] = parts.as_slice() else {
            return None;
        };
        if parts
            .iter()
            .any(|part| part.is_empty() || !part.chars().all(|digit| digit.is_ascii_digit()))
        {
            return None;
        }
        let number = |part: &str| part.parse::<i64>().ok();
        let (year, month, day) = if first.len() == 4 {
            if second.len() > 2 || third.len() > 2 {
                return None;
            }
            (number(first)?, number(second)?, number(third)?)
        } else {
            if first.len() > 2 || second.len() > 2 {
                return None;
            }
            let year = match third.len() {
                4 => number(third)?,
                // Excel reads 00 to 29 as 2000 to 2029 and 30 to 99 as 1930 to 1999.
                2 => number(third).map(|year| if year < 30 { 2000 + year } else { 1900 + year })?,
                _ => return None,
            };
            match self {
                Self::Italian => (year, number(second)?, number(first)?),
                Self::English => (year, number(first)?, number(second)?),
            }
        };
        if !(1..=12).contains(&month) {
            return None;
        }
        let serial = crate::dates::serial_from_date(year, month, day)?;
        (crate::dates::date_from_serial(serial) == Some((year, month, day))).then_some(serial)
    }

    /// A number shown in this locale: integers whole, other values with up to ten significant
    /// decimals and no trailing zeros, very large and very small ones in exponent form.
    #[must_use]
    pub fn format_number(self, value: f64) -> String {
        if !value.is_finite() {
            return ErrorKind::Num.code().to_owned();
        }
        // A sum of nothing is -0 in IEEE arithmetic; a spreadsheet shows 0.
        let value = if value == 0.0 { 0.0 } else { value };
        let (decimal, _) = self.separators();
        let magnitude = value.abs();
        let text = if magnitude != 0.0 && !(1e-9..1e15).contains(&magnitude) {
            let formatted = format!("{value:.5e}");
            let (mantissa, exponent) = formatted.split_once('e').unwrap_or((&formatted, "0"));
            let mantissa = mantissa.trim_end_matches('0').trim_end_matches('.');
            // Excel writes the exponent with a capital E, a sign and at least two digits.
            let (sign, digits) = match exponent.strip_prefix('-') {
                Some(digits) => ('-', digits),
                None => ('+', exponent),
            };
            format!("{mantissa}E{sign}{digits:0>2}")
        } else if value.fract() == 0.0 {
            format!("{value:.0}")
        } else {
            let decimals = 11_usize.saturating_sub(digits_before_point(magnitude));
            let mut text = format!("{value:.decimals$}");
            while text.ends_with('0') {
                text.pop();
            }
            if text.ends_with('.') {
                text.pop();
            }
            text
        };
        text.replace('.', &decimal.to_string())
    }

    /// How a cell's value is shown.
    #[must_use]
    pub fn display(self, value: &Value) -> String {
        match value {
            Value::Empty => String::new(),
            Value::Number(number) => self.format_number(*number),
            Value::Text(text) => text.clone(),
            Value::Bool(value) => match (self, value) {
                (Self::Italian, true) => "VERO".to_owned(),
                (Self::Italian, false) => "FALSO".to_owned(),
                (Self::English, true) => "TRUE".to_owned(),
                (Self::English, false) => "FALSE".to_owned(),
            },
            Value::Error(kind) => kind.code().to_owned(),
        }
    }
}

/// The look a typed value asks its cell for, as Excel formats a cell typed as `12%` with a
/// percent, `€ 10` with a currency and `27/10/2026` with a date.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum TypedLook {
    Percent,
    Date,
    DateTime,
    /// An Excel number format code, for a currency or a time.
    Code(String),
}

/// Take a leading `-` or `+` off a typed number, flipping `negative` for a `-`.
fn take_sign(text: &mut &str, negative: &mut bool) -> bool {
    if let Some(rest) = text.strip_prefix('-') {
        *text = rest.trim_start();
        *negative = !*negative;
        true
    } else if let Some(rest) = text.strip_prefix('+') {
        *text = rest.trim_start();
        true
    } else {
        false
    }
}

/// The value of digits with decimal and group separators and an optional signed exponent,
/// and how many decimals they were typed with. A group separator stands only before groups of
/// exactly three digits, after one to three, and before the decimals.
fn plain_number(text: &str, decimal: char, group: char) -> Option<(f64, usize)> {
    let (mantissa, exponent) = match text.find(['e', 'E']) {
        Some(at) => (&text[..at], Some(&text[at + 1..])),
        None => (text, None),
    };
    let (whole, fraction) = mantissa.split_once(decimal).unwrap_or((mantissa, ""));
    let digits = |part: &str| part.chars().all(|digit| digit.is_ascii_digit());
    if !digits(fraction) || (whole.is_empty() && fraction.is_empty()) {
        return None;
    }
    let mut normalized = String::with_capacity(text.len() + 1);
    if whole.contains(group) {
        let mut groups = whole.split(group);
        let lead = groups.next().unwrap_or_default();
        if lead.is_empty() || lead.len() > 3 || !digits(lead) {
            return None;
        }
        normalized.push_str(lead);
        for rest in groups {
            if rest.len() != 3 || !digits(rest) {
                return None;
            }
            normalized.push_str(rest);
        }
    } else if digits(whole) {
        normalized.push_str(whole);
    } else {
        return None;
    }
    if normalized.is_empty() {
        normalized.push('0');
    }
    if !fraction.is_empty() {
        normalized.push('.');
        normalized.push_str(fraction);
    }
    if let Some(exponent) = exponent {
        let unsigned = exponent.strip_prefix(['+', '-']).unwrap_or(exponent);
        if unsigned.is_empty() || !digits(unsigned) {
            return None;
        }
        normalized.push('e');
        normalized.push_str(exponent.strip_prefix('+').unwrap_or(exponent));
    }
    let value = normalized.parse::<f64>().ok()?;
    value.is_finite().then_some((value, fraction.len()))
}

/// A time typed as `14:30` or `14:30:15`, as a fraction of a day, and whether it has seconds.
fn typed_time(text: &str) -> Option<(f64, bool)> {
    let parts: Vec<&str> = text.split(':').collect();
    if !(2..=3).contains(&parts.len())
        || parts.iter().any(|part| {
            part.is_empty() || part.len() > 2 || !part.chars().all(|digit| digit.is_ascii_digit())
        })
    {
        return None;
    }
    let number = |index: usize| {
        parts
            .get(index)
            .map_or(Some(0.0), |part| part.parse::<f64>().ok())
    };
    let (hours, minutes, seconds) = (number(0)?, number(1)?, number(2)?);
    if hours >= 24.0 || minutes >= 60.0 || seconds >= 60.0 {
        return None;
    }
    Some((
        (hours * 3_600.0 + minutes * 60.0 + seconds) / 86_400.0,
        parts.len() == 3,
    ))
}

fn digits_before_point(magnitude: f64) -> usize {
    let mut digits = 1;
    let mut bound = 10.0;
    while magnitude >= bound && digits < 16 {
        digits += 1;
        bound *= 10.0;
    }
    digits
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shows_an_input_as_the_locale_types_it() {
        let italian = Locale::Italian;
        let read = |typed: &str| Input::parse(typed, italian).unwrap().unwrap();

        assert_eq!(read("=somma(A1;0,5)").text_in(italian), "=SOMMA(A1;0,5)");
        assert_eq!(read("=somma(A1;0,5)").text(), "=SUM(A1,0.5)");
        assert_eq!(read("1234,5").text_in(italian), "1234,5");
        assert_eq!(read("vero").text_in(italian), "VERO");
        assert_eq!(read("Rossi").text_in(italian), "Rossi");
        assert_eq!(
            read("=somma(A1;0,5)").text_in(Locale::English),
            "=SUM(A1,0.5)"
        );
        assert_eq!(read("vero").text_in(Locale::English), "TRUE");
    }

    #[test]
    fn keeps_a_text_that_would_read_as_something_else_a_text() {
        let italian = Locale::Italian;
        for typed in ["'123", "'=SOMMA(1)", "'VERO", "''citato"] {
            let input = Input::parse(typed, italian).unwrap().unwrap();
            let shown = input.text_in(italian);
            assert_eq!(shown, typed);
            assert_eq!(Input::parse(&shown, italian).unwrap().unwrap(), input);
        }
    }

    #[test]
    fn reads_what_a_person_types() {
        let italian = Locale::Italian;
        assert_eq!(Input::parse("", italian).unwrap(), None);
        assert_eq!(
            Input::parse("1.234,5", italian).unwrap(),
            Some(Input::Number(1_234.5))
        );
        assert_eq!(
            Input::parse("12%", italian).unwrap(),
            Some(Input::Number(0.12))
        );
        assert_eq!(
            Input::parse("€ 10", italian).unwrap(),
            Some(Input::Number(10.0))
        );
        assert_eq!(
            Input::parse("-3", italian).unwrap(),
            Some(Input::Number(-3.0))
        );
        assert_eq!(
            Input::parse("vero", italian).unwrap(),
            Some(Input::Bool(true))
        );
        assert_eq!(
            Input::parse("'12", italian).unwrap(),
            Some(Input::Text("12".to_owned()))
        );
        assert_eq!(
            Input::parse("12a", italian).unwrap(),
            Some(Input::Text("12a".to_owned()))
        );
        assert_eq!(
            Input::parse("=", italian).unwrap(),
            Some(Input::Text("=".to_owned()))
        );
        assert_eq!(
            Input::parse("1,234.5", Locale::English).unwrap(),
            Some(Input::Number(1_234.5))
        );
        assert!(Input::parse("=SUM(", italian).is_err());
        let formula = Input::parse("=somma(A1;1,5)", italian).unwrap().unwrap();
        assert_eq!(formula.text(), "=SUM(A1,1.5)");
    }

    #[test]
    fn shows_numbers_in_the_locale() {
        let italian = Locale::Italian;
        assert_eq!(italian.format_number(1_234.0), "1234");
        assert_eq!(italian.format_number(0.1 + 0.2), "0,3");
        assert_eq!(italian.format_number(-2.5), "-2,5");
        assert_eq!(italian.format_number(1.0 / 3.0), "0,3333333333");
        assert_eq!(italian.format_number(12_345.678_9), "12345,6789");
        assert_eq!(italian.format_number(1e20), "1E+20");
        assert_eq!(italian.format_number(f64::NAN), "#NUM!");
        assert_eq!(Locale::English.format_number(2.5), "2.5");
        assert_eq!(italian.display(&Value::Bool(true)), "VERO");
        assert_eq!(italian.display(&Value::Error(ErrorKind::Div0)), "#DIV/0!");
        assert_eq!(italian.display(&Value::Empty), "");
    }

    #[test]
    fn converts_values_as_formulas_do() {
        assert_eq!(Value::Text(" 2 ".to_owned()).as_number(), Ok(2.0));
        assert_eq!(
            Value::Text("x".to_owned()).as_number(),
            Err(ErrorKind::Value)
        );
        assert_eq!(Value::Bool(true).as_number(), Ok(1.0));
        assert_eq!(Value::Number(2.0).as_text(), Ok("2".to_owned()));
        assert_eq!(Value::Number(0.0).as_bool(), Ok(false));
        assert_eq!(Value::Text("falso".to_owned()).as_bool(), Ok(false));
        assert_eq!(Value::Error(ErrorKind::Ref).as_text(), Err(ErrorKind::Ref));
    }
}
