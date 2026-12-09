// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! A value shown with its cell's number format.

use rely_office_core::{DateSystem, format_number, format_number_dated, format_text};

use crate::dates::stored_date_in;
use crate::model::NumberFormat;
use crate::value::{Locale, Value};

/// A value shown with a number format, or with an Excel format code when the cell's style
/// gives one, a date counted in the 1900 system.
#[cfg(test)]
pub(crate) fn display(
    value: &Value,
    format: NumberFormat,
    code: Option<&str>,
    locale: Locale,
) -> String {
    display_in(value, format, code, locale, DateSystem::Excel1900)
}

/// A value shown with a number format, or with an Excel format code when the cell's style
/// gives one; a date counts from the first day of `dates`.
pub(crate) fn display_in(
    value: &Value,
    format: NumberFormat,
    code: Option<&str>,
    locale: Locale,
    dates: DateSystem,
) -> String {
    if let Some(code) = code {
        match value {
            Value::Number(number) => {
                let number = if *number == 0.0 { 0.0 } else { *number };
                return format_number_dated(number, code, locale.into(), dates).text;
            }
            Value::Text(text) => return format_text(text, code),
            _ => {}
        }
    }
    let Value::Number(number) = value else {
        return locale.display(value);
    };
    let number = if *number == 0.0 { 0.0 } else { *number };
    match format {
        NumberFormat::General => locale.format_number(number),
        NumberFormat::Percent => format!("{}%", locale.format_number(round(number * 100.0, 10))),
        // Halves round away from zero, as Excel rounds them: 0,125 shows 0,13.
        NumberFormat::Decimals(0) => format_number(number, "0", locale.into()).text,
        NumberFormat::Decimals(decimals) => {
            let code = format!("0.{}", "0".repeat(usize::from(decimals.min(10))));
            format_number(number, &code, locale.into()).text
        }
        NumberFormat::Date | NumberFormat::DateTime => {
            // The time is shown to the minute, and a time that rounds up to midnight is the
            // start of the next day.
            #[allow(clippy::cast_possible_truncation)]
            let total = (number * 1_440.0).round() as i64;
            let shown = if format == NumberFormat::DateTime {
                #[allow(clippy::cast_precision_loss)]
                let day = total.div_euclid(1_440) as f64;
                day
            } else {
                number
            };
            let Some((year, month, day)) = stored_date_in(dates, shown) else {
                return locale.format_number(number);
            };
            let date = match locale {
                Locale::Italian => format!("{day:02}/{month:02}/{year}"),
                Locale::English => format!("{month:02}/{day:02}/{year}"),
            };
            if format == NumberFormat::Date {
                return date;
            }
            let minutes = total.rem_euclid(1_440);
            format!("{date} {:02}:{:02}", minutes / 60, minutes % 60)
        }
    }
}

fn round(value: f64, decimals: i32) -> f64 {
    let scale = 10f64.powi(decimals);
    (value * scale).round() / scale
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shows_negative_zero_as_zero() {
        let italian = Locale::Italian;
        let zero = Value::Number(-0.0);
        assert_eq!(display(&zero, NumberFormat::General, None, italian), "0");
        assert_eq!(
            display(&zero, NumberFormat::Decimals(2), None, italian),
            "0,00"
        );
        assert_eq!(
            display(&zero, NumberFormat::General, Some("0.0"), italian),
            "0,0"
        );
        assert_eq!(italian.format_number(-0.0), "0");
    }

    #[test]
    fn shows_numbers_with_their_format() {
        let italian = Locale::Italian;
        let number = Value::Number(46_322.5);
        assert_eq!(
            display(&number, NumberFormat::Date, None, italian),
            "27/10/2026"
        );
        assert_eq!(
            display(&number, NumberFormat::DateTime, None, italian),
            "27/10/2026 12:00"
        );
        assert_eq!(
            display(&number, NumberFormat::Date, None, Locale::English),
            "10/27/2026"
        );
        assert_eq!(
            display(&Value::Number(0.125), NumberFormat::Percent, None, italian),
            "12,5%"
        );
        assert_eq!(
            display(&Value::Number(0.07), NumberFormat::Percent, None, italian),
            "7%"
        );
        assert_eq!(
            display(
                &Value::Number(2.0),
                NumberFormat::Decimals(2),
                None,
                italian
            ),
            "2,00"
        );
        assert_eq!(
            display(
                &Value::Number(2.005),
                NumberFormat::Decimals(1),
                None,
                Locale::English
            ),
            "2.0"
        );
        assert_eq!(
            display(
                &Value::Number(1_234.5),
                NumberFormat::General,
                Some("#,##0.00 \"€\""),
                italian
            ),
            "1.234,50 €"
        );
        assert_eq!(
            display(
                &Value::Text("A1".to_owned()),
                NumberFormat::General,
                Some("\"Rif. \"@"),
                italian
            ),
            "Rif. A1"
        );
        assert_eq!(
            display(
                &Value::Bool(true),
                NumberFormat::General,
                Some("0.00"),
                italian
            ),
            "VERO"
        );
        assert_eq!(
            display(&Value::Number(3.0), NumberFormat::Date, None, italian),
            "03/01/1900"
        );
        assert_eq!(
            display(
                &Value::Text("x".to_owned()),
                NumberFormat::Date,
                None,
                italian
            ),
            "x"
        );
    }
}
