// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Deep behavioural checks of number formats, cell styles, data validations, conditional
//! formats and comments, against the values Excel documents and shows.
//!
//! Each test collects every mismatch and fails once with the full list, so one run reports
//! every divergence of an area instead of stopping at the first.

use rely_office_core::NumberLocale;
use rely_office_sheet::{
    Border, BorderPlacement, BorderStyle, CellFont, CellRange, CellRef, ComparisonOperator,
    Condition, ConditionalFormat, ConditionalRule, DataValidation, DifferentialLook, EditError,
    ErrorStyle, HorizontalAlignment, Input, Locale, NumberFormat, ScalePoint, ScaleValue,
    StylePatch, TextOperator, ValidationKind, Value, VerticalAlignment, Workbook,
};

const IT: Locale = Locale::Italian;
const EN: Locale = Locale::English;

/// Collects mismatches and reports them all at once.
#[derive(Default)]
struct Soft {
    failures: Vec<String>,
}

impl Soft {
    #[allow(
        clippy::needless_pass_by_value,
        reason = "callers pass values built in place"
    )]
    fn eq<T: PartialEq + std::fmt::Debug>(&mut self, label: &str, actual: T, expected: T) {
        if actual != expected {
            self.failures
                .push(format!("{label}: expected {expected:?}, got {actual:?}"));
        }
    }

    fn check(&mut self, label: &str, ok: bool) {
        if !ok {
            self.failures.push(format!("{label}: condition is false"));
        }
    }

    fn finish(self) {
        assert!(
            self.failures.is_empty(),
            "{} mismatch(es):\n  {}",
            self.failures.len(),
            self.failures.join("\n  ")
        );
    }
}

fn at(address: &str) -> CellRef {
    CellRef::parse(address).unwrap()
}

fn range(reference: &str) -> CellRange {
    CellRange::parse(reference).unwrap()
}

fn span(reference: &str) -> (CellRef, CellRef) {
    let (first, last) = reference.split_once(':').unwrap_or((reference, reference));
    (at(first), at(last))
}

/// How `typed` (English notation) shows with an Excel format code, in a locale.
fn coded(typed: &str, code: &str, locale: Locale) -> String {
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), typed, EN).unwrap();
    book.set_style(
        0,
        span("A1"),
        &StylePatch {
            number_format: Some(code.to_owned()),
            ..StylePatch::default()
        },
    )
    .unwrap();
    book.display(0, at("A1"), locale)
}

/// How `typed` (English notation) shows with one of the model's formats, in a locale.
fn formatted(typed: &str, format: NumberFormat, locale: Locale) -> String {
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), typed, EN).unwrap();
    book.set_format(0, at("A1"), format).unwrap();
    book.display(0, at("A1"), locale)
}

// ---------------------------------------------------------------------------------------------
// Number formats
// ---------------------------------------------------------------------------------------------

#[test]
fn general_format_shows_numbers_as_excel_does() {
    let mut soft = Soft::default();
    let general = |typed: &str, locale| formatted(typed, NumberFormat::General, locale);
    soft.eq("1234.5 it", general("1234.5", IT), "1234,5".into());
    soft.eq("1234.5 en", general("1234.5", EN), "1234.5".into());
    soft.eq("-0.5 it", general("-0.5", IT), "-0,5".into());
    soft.eq("integer", general("42", IT), "42".into());
    soft.eq("0.1+0.2", general("=0.1+0.2", IT), "0,3".into());
    soft.eq("1-0.9", general("=1-0.9", IT), "0,1".into());
    soft.eq("zero", general("0", IT), "0".into());
    soft.eq("-0 result", general("=-0", IT), "0".into());
    // Excel writes exponents in capitals with a sign and two digits: 1E+20, 1E-10.
    soft.eq("1e20", general("1e20", EN), "1E+20".into());
    soft.eq("1e-10", general("=1/10^10", EN), "1E-10".into());
    soft.eq("-2.5e30", general("-2.5e30", EN), "-2.5E+30".into());
    soft.eq(
        "1.5e-12 it",
        general("=1.5/10^12", IT),
        "1,5E-12".to_owned(),
    );
    soft.finish();
}

#[test]
fn decimals_format_rounds_half_away_from_zero_like_excel() {
    let mut soft = Soft::default();
    let d = |typed: &str, decimals: u8| formatted(typed, NumberFormat::Decimals(decimals), IT);
    soft.eq("1234.567 /2", d("1234.567", 2), "1234,57".into());
    soft.eq("2 /2", d("2", 2), "2,00".into());
    soft.eq("0.125 /2", d("0.125", 2), "0,13".into());
    soft.eq("-0.125 /2", d("-0.125", 2), "-0,13".into());
    soft.eq("2.5 /0", d("2.5", 0), "3".into());
    soft.eq("-2.5 /0", d("-2.5", 0), "-3".into());
    soft.eq("0.5 /0", d("0.5", 0), "1".into());
    // Excel rounds the decimal it shows, not the binary double: 2.675 shows 2.68 and 1.005
    // shows 1.01 although both doubles lie a hair below the half.
    soft.eq("2.675 /2", d("2.675", 2), "2,68".into());
    soft.eq("1.005 /2", d("1.005", 2), "1,01".into());
    soft.eq("1.115 /2", d("1.115", 2), "1,12".into());
    soft.eq("8.345 /2", d("8.345", 2), "8,35".into());
    soft.eq("-0.004 /2 has no sign", d("-0.004", 2), "0,00".into());
    soft.eq("decimals clamp to 10", d("1", 30), "1,0000000000".into());
    soft.eq("1/3 /4", d("=1/3", 4), "0,3333".into());
    soft.eq(
        "en 1234.5 /1",
        formatted("1234.5", NumberFormat::Decimals(1), EN),
        "1234.5".into(),
    );
    soft.finish();
}

#[test]
fn thousands_separator_codes_group_in_the_locale() {
    let mut soft = Soft::default();
    soft.eq(
        "#,##0 it",
        coded("1234567", "#,##0", IT),
        "1.234.567".into(),
    );
    soft.eq(
        "#,##0 en",
        coded("1234567", "#,##0", EN),
        "1,234,567".into(),
    );
    soft.eq(
        "#,##0.00 it",
        coded("1234567.891", "#,##0.00", IT),
        "1.234.567,89".into(),
    );
    soft.eq(
        "#,##0.00 en",
        coded("1234567.891", "#,##0.00", EN),
        "1,234,567.89".into(),
    );
    soft.eq(
        "negative",
        coded("-1234.5", "#,##0.00", IT),
        "-1.234,50".into(),
    );
    soft.eq("small", coded("12", "#,##0", IT), "12".into());
    soft.eq("zero", coded("0", "#,##0.00", IT), "0,00".into());
    soft.eq(
        "999.5 rounds up a group",
        coded("999.5", "#,##0", IT),
        "1.000".into(),
    );
    soft.eq("scale ,", coded("1234567", "#,##0,", IT), "1.235".into());
    soft.eq(
        "scale ,, M",
        coded("1234567890", "#,##0.0,,\" M\"", IT),
        "1.234,6 M".into(),
    );
    soft.eq(
        "billions",
        coded("1234567890123", "#,##0", IT),
        "1.234.567.890.123".into(),
    );
    soft.eq(
        "2.675 two decimals",
        coded("2.675", "#,##0.00", IT),
        "2,68".into(),
    );
    soft.eq(
        "red negatives",
        coded("-5", "#,##0;[Red]-#,##0", IT),
        "-5".into(),
    );
    soft.eq(
        "parenthesis negatives",
        coded("-1234", "#,##0;(#,##0)", IT),
        "(1.234)".into(),
    );
    soft.eq(
        "zero section",
        coded("0", "#,##0;-#,##0;\"-\"", IT),
        "-".into(),
    );
    soft.finish();
}

#[test]
fn percentage_formats_scale_and_round() {
    let mut soft = Soft::default();
    soft.eq(
        "model percent 0.125",
        formatted("0.125", NumberFormat::Percent, IT),
        "12,5%".into(),
    );
    soft.eq(
        "model percent 1",
        formatted("1", NumberFormat::Percent, IT),
        "100%".into(),
    );
    soft.eq(
        "model percent en",
        formatted("0.125", NumberFormat::Percent, EN),
        "12.5%".into(),
    );
    soft.eq(
        "model percent negative",
        formatted("-0.05", NumberFormat::Percent, IT),
        "-5%".into(),
    );
    soft.eq(
        "model percent 0.1+0.2",
        formatted("=0.1+0.2", NumberFormat::Percent, IT),
        "30%".into(),
    );
    soft.eq("0% rounds half up", coded("0.125", "0%", IT), "13%".into());
    soft.eq("0% 0.005", coded("0.005", "0%", IT), "1%".into());
    soft.eq("0.00%", coded("0.125", "0.00%", IT), "12,50%".into());
    soft.eq("0.00% en", coded("0.125", "0.00%", EN), "12.50%".into());
    soft.eq(
        "0.0% negative",
        coded("-0.0333", "0.0%", IT),
        "-3,3%".into(),
    );
    soft.eq(
        "#,##0% big",
        coded("123.45", "#,##0%", IT),
        "12.345%".into(),
    );
    // Typed with a percent sign the value is the share.
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), "12,5%", IT).unwrap();
    soft.eq(
        "typed 12,5% value",
        book.value(0, at("A1")),
        Value::Number(0.125),
    );
    book.set_input(0, at("A2"), "=A1*2", IT).unwrap();
    soft.eq(
        "typed % feeds formulas",
        book.value(0, at("A2")),
        Value::Number(0.25),
    );
    soft.finish();
}

#[test]
fn euro_currency_formats_show_like_excel() {
    let mut soft = Soft::default();
    soft.eq(
        "quoted €",
        coded("1234.5", "#,##0.00 \"€\"", IT),
        "1.234,50 €".into(),
    );
    soft.eq(
        "bare €",
        coded("1234.5", "#,##0.00 €", IT),
        "1.234,50 €".into(),
    );
    soft.eq(
        "[$€-410] prefix",
        coded("1234.5", "[$€-410] #,##0.00", IT),
        "€ 1.234,50".into(),
    );
    soft.eq(
        "[$€-x] suffix",
        coded("1234.5", "#,##0.00 [$€-410]", IT),
        "1.234,50 €".into(),
    );
    soft.eq(
        "€ negative",
        coded("-1234.5", "#,##0.00 \"€\"", IT),
        "-1.234,50 €".into(),
    );
    soft.eq(
        "€ two sections negative",
        coded("-1234.5", "#,##0.00 €;-#,##0.00 €", IT),
        "-1.234,50 €".into(),
    );
    soft.eq(
        "€ red negative",
        coded("-7", "#,##0.00 €;[Red]-#,##0.00 €", IT),
        "-7,00 €".into(),
    );
    soft.eq("escaped €", coded("5", "\\€ 0.00", IT), "€ 5,00".into());
    soft.eq(
        "en € prefix",
        coded("1234.5", "[$€-2] #,##0.00", EN),
        "€ 1,234.50".into(),
    );
    soft.eq(
        "rounding €",
        coded("0.005", "#,##0.00 €", IT),
        "0,01 €".into(),
    );
    soft.eq(
        "big €",
        coded("1000000", "#,##0 €", IT),
        "1.000.000 €".into(),
    );
    // Accounting format: positives padded, zero as a dash.
    let accounting = "_-* #,##0.00 €_-;-* #,##0.00 €_-;_-* \"-\"?? €_-;_-@_-";
    let positive = coded("1234.5", accounting, IT);
    soft.check(
        &format!("accounting positive {positive:?}"),
        positive.contains("1.234,50 €"),
    );
    let zero = coded("0", accounting, IT);
    soft.check(
        &format!("accounting zero {zero:?} has a dash"),
        zero.contains('-') && !zero.contains('0'),
    );
    let negative = coded("-3", accounting, IT);
    soft.check(
        &format!("accounting negative {negative:?}"),
        negative.contains('-') && negative.contains("3,00 €"),
    );
    // Typed with the euro sign, the value is the number.
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), "€ 1.234,50", IT).unwrap();
    soft.eq(
        "typed € value",
        book.value(0, at("A1")),
        Value::Number(1234.5),
    );
    book.set_input(0, at("A2"), "10 €", IT).unwrap();
    soft.eq(
        "typed trailing €",
        book.value(0, at("A2")),
        Value::Number(10.0),
    );
    soft.finish();
}

#[test]
#[allow(clippy::too_many_lines, reason = "a table of checks, one per line")]
fn date_formats_show_dd_mm_yyyy_and_friends() {
    // 27 October 2026 is serial 46322, a Tuesday.
    let mut soft = Soft::default();
    soft.eq(
        "model date it",
        formatted("46322", NumberFormat::Date, IT),
        "27/10/2026".into(),
    );
    soft.eq(
        "model date en",
        formatted("46322", NumberFormat::Date, EN),
        "10/27/2026".into(),
    );
    soft.eq(
        "model datetime",
        formatted("46322.75", NumberFormat::DateTime, IT),
        "27/10/2026 18:00".into(),
    );
    // 23:59:59.9 rounds to the next minute, which is midnight of the next day.
    soft.eq(
        "model datetime rolls the day at midnight",
        formatted("46322.99999", NumberFormat::DateTime, IT),
        "28/10/2026 00:00".into(),
    );
    soft.eq(
        "dd/mm/yyyy",
        coded("46322", "dd/mm/yyyy", IT),
        "27/10/2026".into(),
    );
    soft.eq("d/m/yy", coded("46327", "d/m/yy", IT), "1/11/26".into());
    soft.eq(
        "dd-mmm-yyyy it",
        coded("46322", "dd-mmm-yyyy", IT),
        "27-ott-2026".into(),
    );
    soft.eq(
        "dd-mmm-yyyy en",
        coded("46322", "dd-mmm-yyyy", EN),
        "27-Oct-2026".into(),
    );
    soft.eq(
        "mmmm yyyy",
        coded("46322", "mmmm yyyy", IT),
        "ottobre 2026".into(),
    );
    soft.eq("dddd", coded("46322", "dddd", IT), "martedì".into());
    soft.eq("ddd en", coded("46322", "ddd", EN), "Tue".into());
    soft.eq("mmmmm", coded("46322", "mmmmm", EN), "O".into());
    soft.eq(
        "yyyy-mm-dd",
        coded("46322", "yyyy-mm-dd", IT),
        "2026-10-27".into(),
    );
    soft.eq("hh:mm", coded("0.75", "hh:mm", IT), "18:00".into());
    soft.eq(
        "h:mm AM/PM",
        coded("0.75", "h:mm AM/PM", EN),
        "6:00 PM".into(),
    );
    soft.eq(
        "h:mm AM/PM midnight",
        coded("0", "h:mm AM/PM", EN),
        "12:00 AM".into(),
    );
    soft.eq(
        "hh:mm:ss",
        coded("0.5000115740740741", "hh:mm:ss", IT),
        "12:00:01".into(),
    );
    soft.eq("[h]:mm", coded("1.5", "[h]:mm", IT), "36:00".into());
    soft.eq("[mm]:ss", coded("0.0625", "[mm]:ss", IT), "90:00".into());
    soft.eq(
        "mm:ss.0",
        coded("0.000011574", "mm:ss.0", IT),
        "00:01,0".into(),
    );
    soft.eq(
        "dd/mm/yyyy hh:mm",
        coded("46322.5208333333", "dd/mm/yyyy hh:mm", IT),
        "27/10/2026 12:30".into(),
    );
    // Excel's 1900 system: serial 1 is 1 January 1900 and 60 the false 29 February.
    soft.eq(
        "serial 1",
        coded("1", "dd/mm/yyyy", IT),
        "01/01/1900".into(),
    );
    soft.eq(
        "serial 59",
        coded("59", "dd/mm/yyyy", IT),
        "28/02/1900".into(),
    );
    soft.eq(
        "serial 60",
        coded("60", "dd/mm/yyyy", IT),
        "29/02/1900".into(),
    );
    soft.eq(
        "serial 61",
        coded("61", "dd/mm/yyyy", IT),
        "01/03/1900".into(),
    );
    soft.eq(
        "serial 2958465",
        coded("2958465", "dd/mm/yyyy", IT),
        "31/12/9999".into(),
    );
    soft.eq(
        "negative date",
        coded("-1", "dd/mm/yyyy", IT),
        "########".into(),
    );
    soft.eq(
        "leap 2024",
        coded("45351", "dd/mm/yyyy", IT),
        "29/02/2024".into(),
    );
    soft.finish();
}

#[test]
fn typing_a_date_makes_a_date_serial() {
    // Excel turns a typed date into its serial and gives the cell a date format.
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), "27/10/2026", IT).unwrap();
    soft.eq(
        "27/10/2026 typed in it",
        book.value(0, at("A1")),
        Value::Number(46322.0),
    );
    book.set_input(0, at("A2"), "10/27/2026", EN).unwrap();
    soft.eq(
        "10/27/2026 typed in en",
        book.value(0, at("A2")),
        Value::Number(46322.0),
    );
    book.set_input(0, at("A3"), "2026-10-27", IT).unwrap();
    soft.eq("ISO typed", book.value(0, at("A3")), Value::Number(46322.0));
    book.set_input(0, at("A4"), "=A1+1", IT).unwrap();
    soft.eq(
        "date arithmetic",
        book.value(0, at("A4")),
        Value::Number(46323.0),
    );
    soft.finish();
}

#[test]
fn typed_numbers_parse_strictly_in_the_locale() {
    let mut soft = Soft::default();
    let parse = |typed: &str, locale| Input::parse(typed, locale).unwrap();
    soft.eq(
        "1.234,5 it",
        parse("1.234,5", IT),
        Some(Input::Number(1234.5)),
    );
    soft.eq(
        "1,234.5 en",
        parse("1,234.5", EN),
        Some(Input::Number(1234.5)),
    );
    soft.eq("-3 it", parse("-3", IT), Some(Input::Number(-3.0)));
    soft.eq("+3 it", parse("+3", IT), Some(Input::Number(3.0)));
    soft.eq("1e3", parse("1e3", EN), Some(Input::Number(1000.0)));
    // Excel reads scientific notation with a signed exponent as a number.
    soft.eq("1E-05", parse("1E-05", EN), Some(Input::Number(1e-5)));
    soft.eq(
        "1,5E-12 it",
        parse("1,5E-12", IT),
        Some(Input::Number(1.5e-12)),
    );
    soft.eq("1E+20", parse("1E+20", EN), Some(Input::Number(1e20)));
    soft.eq(
        "-2,5E+3 it",
        parse("-2,5E+3", IT),
        Some(Input::Number(-2500.0)),
    );
    soft.eq(
        "text",
        parse("Rossi", IT),
        Some(Input::Text("Rossi".into())),
    );
    soft.eq(
        "leading quote",
        parse("'123", IT),
        Some(Input::Text("123".into())),
    );
    // A dotted code is no number: Excel keeps `1.2.3` as text.
    soft.eq(
        "1.2.3 it",
        parse("1.2.3", IT),
        Some(Input::Text("1.2.3".into())),
    );
    // A misplaced group separator does not make a number either.
    soft.eq(
        "1,2,3 en",
        parse("1,2,3", EN),
        Some(Input::Text("1,2,3".into())),
    );
    soft.eq(
        "12,34,5 it",
        parse("12,34,5", IT),
        Some(Input::Text("12,34,5".into())),
    );
    soft.eq("e alone", parse("e", EN), Some(Input::Text("e".into())));
    soft.eq(
        "phone",
        parse("+39 333 1234567", IT),
        Some(Input::Text("+39 333 1234567".into())),
    );
    soft.eq("vero", parse("vero", IT), Some(Input::Bool(true)));
    soft.eq("FALSE en", parse("FALSE", EN), Some(Input::Bool(false)));
    soft.eq("50%", parse("50%", IT), Some(Input::Number(0.5)));
    soft.finish();
}

#[test]
fn custom_formats_cover_sections_conditions_text_and_fractions() {
    let mut soft = Soft::default();
    soft.eq("0000 pad", coded("42", "0000", IT), "0042".into());
    soft.eq(
        "text literal around",
        coded("42", "\"N. \"0", IT),
        "N. 42".into(),
    );
    soft.eq("units", coded("3.5", "0.0 \"kg\"", IT), "3,5 kg".into());
    soft.eq(
        "condition high",
        coded("1500", "[>=1000]#,##0;0.00", IT),
        "1.500".into(),
    );
    soft.eq(
        "condition low",
        coded("5", "[>=1000]#,##0;0.00", IT),
        "5,00".into(),
    );
    soft.eq(
        "scientific",
        coded("12345.678", "0.00E+00", IT),
        "1,23E+04".into(),
    );
    soft.eq("fraction", coded("1.25", "# ?/?", IT), "1 1/4".into());
    soft.eq(
        "fraction eighths",
        coded("0.625", "# ?/8", IT),
        "5/8".into(),
    );
    soft.eq(
        "text section",
        coded("Rossi", "0;-0;0;\"Sig. \"@", IT),
        "Sig. Rossi".into(),
    );
    soft.eq("@ text format", coded("Rossi", "@", IT), "Rossi".into());
    soft.eq(
        "phone mask",
        coded("5551234", "000-0000", IT),
        "555-1234".into(),
    );
    soft.eq("optional decimals", coded("1.5", "0.0#", IT), "1,5".into());
    soft.eq(
        "General with literal",
        coded("42", "\"Tot: \"General", IT),
        "Tot: 42".into(),
    );
    soft.eq("hidden ;;;", coded("42", ";;;", IT), String::new());
    soft.eq(
        "text in number-only code",
        coded("abc", "0.00", IT),
        "abc".into(),
    );
    soft.eq(
        "bool in number code",
        coded("TRUE", "0.00", IT),
        "VERO".into(),
    );
    // Error values keep their code whatever the format.
    soft.eq(
        "error in format",
        coded("=1/0", "#,##0.00 €", IT),
        "#DIV/0!".into(),
    );
    soft.finish();
}

#[test]
fn a_style_number_format_and_the_model_format_interact() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), "0.5", EN).unwrap();
    book.set_format(0, at("A1"), NumberFormat::Percent).unwrap();
    soft.eq("percent", book.display(0, at("A1"), IT), "50%".to_owned());
    // A code set afterwards replaces the model's format.
    book.set_style(
        0,
        span("A1"),
        &StylePatch {
            number_format: Some("0.00".into()),
            ..StylePatch::default()
        },
    )
    .unwrap();
    soft.eq(
        "code after format",
        book.display(0, at("A1"), IT),
        "0,50".to_owned(),
    );
    // A format set afterwards replaces the code.
    book.set_format(0, at("A1"), NumberFormat::Decimals(1))
        .unwrap();
    soft.eq(
        "format after code",
        book.display(0, at("A1"), IT),
        "0,5".to_owned(),
    );
    soft.eq(
        "code dropped from the style",
        book.style(0, at("A1")).number_format.clone(),
        None,
    );
    // An empty code goes back to General.
    book.set_style(
        0,
        span("A1"),
        &StylePatch {
            number_format: Some(String::new()),
            ..StylePatch::default()
        },
    )
    .unwrap();
    book.set_format(0, at("A1"), NumberFormat::General).unwrap();
    soft.eq(
        "back to general",
        book.display(0, at("A1"), IT),
        "0,5".to_owned(),
    );
    // Formatting an empty cell, then typing: Excel keeps the format of the cell.
    let mut empty = Workbook::new();
    empty
        .set_format(0, at("B1"), NumberFormat::Percent)
        .unwrap();
    empty.set_input(0, at("B1"), "0.25", EN).unwrap();
    soft.eq(
        "format of an empty cell kept for typing",
        empty.display(0, at("B1"), IT),
        "25%".to_owned(),
    );
    // A code on an empty cell is kept by the style and applies to what is typed.
    let mut styled = Workbook::new();
    styled
        .set_style(
            0,
            span("C1"),
            &StylePatch {
                number_format: Some("#,##0.00 €".into()),
                ..StylePatch::default()
            },
        )
        .unwrap();
    styled.set_input(0, at("C1"), "1234.5", EN).unwrap();
    soft.eq(
        "code on empty cell",
        styled.display(0, at("C1"), IT),
        "1.234,50 €".to_owned(),
    );
    // Retyping a cell keeps its format.
    let mut retyped = Workbook::new();
    retyped.set_input(0, at("D1"), "0.1", EN).unwrap();
    retyped
        .set_format(0, at("D1"), NumberFormat::Percent)
        .unwrap();
    retyped.set_input(0, at("D1"), "0.2", EN).unwrap();
    soft.eq(
        "retyped keeps percent",
        retyped.display(0, at("D1"), IT),
        "20%".to_owned(),
    );
    // Clearing a cell and typing again: Excel keeps the format of the cell.
    retyped.set_input(0, at("D1"), "", EN).unwrap();
    retyped.set_input(0, at("D1"), "0.3", EN).unwrap();
    soft.eq(
        "cleared then retyped keeps percent",
        retyped.display(0, at("D1"), IT),
        "30%".to_owned(),
    );
    soft.finish();
}

#[test]
fn core_formatter_matches_excel_on_rounding_edges() {
    use rely_office_core::format_number;
    let mut soft = Soft::default();
    let it = |value: f64, code: &str| format_number(value, code, NumberLocale::Italian).text;
    soft.eq("0.00 2.675", it(2.675, "0.00"), "2,68".into());
    soft.eq("0.00 1.005", it(1.005, "0.00"), "1,01".into());
    soft.eq("0 0.5", it(0.5, "0"), "1".into());
    soft.eq("0 1.5", it(1.5, "0"), "2".into());
    soft.eq("0 2.5", it(2.5, "0"), "3".into());
    soft.eq("0 -2.5", it(-2.5, "0"), "-3".into());
    soft.eq("0.0 0.05", it(0.05, "0.0"), "0,1".into());
    soft.eq("0.0 0.15", it(0.15, "0.0"), "0,2".into());
    soft.eq("0.0 0.25", it(0.25, "0.0"), "0,3".into());
    soft.eq("0.0 0.35", it(0.35, "0.0"), "0,4".into());
    soft.eq(
        "#,##0.00 1e15",
        it(1e15, "#,##0.00"),
        "1.000.000.000.000.000,00".into(),
    );
    soft.eq(
        "0.00 huge",
        it(123_456_789.125, "0.00"),
        "123456789,13".into(),
    );
    soft.eq("General big", it(1e20, "General"), "1E+20".into());
    soft.eq("0% 0.125", it(0.125, "0%"), "13%".into());
    soft.eq("0% 0.135", it(0.135, "0%"), "14%".into());
    soft.finish();
}

// ---------------------------------------------------------------------------------------------
// Cell styles
// ---------------------------------------------------------------------------------------------

fn patch() -> StylePatch {
    StylePatch::default()
}

#[test]
fn style_patches_set_and_clear_each_property() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), "x", EN).unwrap();
    book.set_style(
        0,
        span("A1:B2"),
        &StylePatch {
            bold: Some(true),
            italic: Some(true),
            underline: Some(true),
            strike: Some(true),
            font_family: Some("Arial".into()),
            font_size: Some(14.0),
            font_colour: Some("#ff0000".into()),
            fill: Some("FFFF00".into()),
            horizontal: Some("center".into()),
            vertical: Some("top".into()),
            wrap: Some(true),
            indent: Some(2),
            number_format: Some("0.00".into()),
        },
    )
    .unwrap();
    for cell in ["A1", "B1", "A2", "B2"] {
        let style = book.style(0, at(cell));
        soft.eq(&format!("{cell} bold"), style.font.bold, true);
        soft.eq(&format!("{cell} italic"), style.font.italic, true);
        soft.eq(&format!("{cell} underline"), style.font.underline, true);
        soft.eq(&format!("{cell} strike"), style.font.strike, true);
        soft.eq(
            &format!("{cell} family"),
            style.font.family.clone(),
            Some("Arial".into()),
        );
        soft.eq(&format!("{cell} size"), style.font.size_tenths, Some(140));
        soft.eq(
            &format!("{cell} colour upper"),
            style.font.colour.clone(),
            Some("FF0000".into()),
        );
        soft.eq(
            &format!("{cell} fill"),
            style.fill.clone(),
            Some("FFFF00".into()),
        );
        soft.eq(
            &format!("{cell} h"),
            style.horizontal,
            Some(HorizontalAlignment::Center),
        );
        soft.eq(
            &format!("{cell} v"),
            style.vertical,
            Some(VerticalAlignment::Top),
        );
        soft.eq(&format!("{cell} wrap"), style.wrap, true);
        soft.eq(&format!("{cell} indent"), style.indent, 2);
    }
    soft.eq("C3 untouched", book.style_id(0, at("C3")), 0);
    // All four cells share one style.
    soft.eq(
        "shared style",
        book.style_id(0, at("A1")),
        book.style_id(0, at("B2")),
    );
    // Clearing back.
    book.set_style(
        0,
        span("A1:B2"),
        &StylePatch {
            bold: Some(false),
            italic: Some(false),
            underline: Some(false),
            strike: Some(false),
            font_family: Some(String::new()),
            font_size: Some(0.0),
            font_colour: Some(String::new()),
            fill: Some(String::new()),
            horizontal: Some("general".into()),
            vertical: Some("bottom".into()),
            wrap: Some(false),
            indent: Some(0),
            number_format: Some(String::new()),
        },
    )
    .unwrap();
    let style = book.style(0, at("A1"));
    soft.eq("cleared font", style.font.clone(), CellFont::default());
    soft.eq("cleared fill", style.fill.clone(), None);
    soft.eq("cleared horizontal", style.horizontal, None);
    soft.eq("cleared wrap", style.wrap, false);
    soft.eq("cleared number format", style.number_format.clone(), None);
    soft.eq("cleared indent", style.indent, 0);
    // Bottom is Excel's default vertical alignment: cleared to it, the cell has the default look.
    soft.check(
        &format!("vertical bottom is default ({:?})", style.vertical),
        style.vertical.is_none() || style.vertical == Some(VerticalAlignment::Bottom),
    );
    soft.finish();
}

#[test]
#[allow(clippy::too_many_lines, reason = "a table of checks, one per line")]
fn style_patches_refuse_bad_values_and_leave_cells_unchanged() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    let bad = [
        (
            "colour word",
            StylePatch {
                fill: Some("red".into()),
                ..patch()
            },
        ),
        (
            "short colour",
            StylePatch {
                fill: Some("FFF".into()),
                ..patch()
            },
        ),
        (
            "font colour #12345G",
            StylePatch {
                font_colour: Some("#12345G".into()),
                ..patch()
            },
        ),
        (
            "size 0.5",
            StylePatch {
                font_size: Some(0.5),
                ..patch()
            },
        ),
        (
            "size 500",
            StylePatch {
                font_size: Some(500.0),
                ..patch()
            },
        ),
        (
            "size NaN",
            StylePatch {
                font_size: Some(f64::NAN),
                ..patch()
            },
        ),
        (
            "size negative",
            StylePatch {
                font_size: Some(-3.0),
                ..patch()
            },
        ),
        (
            "horizontal diagonal",
            StylePatch {
                horizontal: Some("diagonal".into()),
                ..patch()
            },
        ),
        (
            "vertical middle",
            StylePatch {
                vertical: Some("middle".into()),
                ..patch()
            },
        ),
        (
            "indent 251",
            StylePatch {
                indent: Some(251),
                ..patch()
            },
        ),
        (
            "family too long",
            StylePatch {
                font_family: Some("x".repeat(40)),
                ..patch()
            },
        ),
    ];
    for (label, bad_patch) in bad {
        let result = book.set_style(0, span("A1"), &bad_patch);
        soft.eq(label, result, Err(EditError::InvalidStyle));
    }
    soft.eq("A1 untouched", book.style_id(0, at("A1")), 0);
    // Past the grid.
    soft.eq(
        "past the grid",
        book.set_style(
            0,
            (
                rely_office_sheet::CellRef::new(0, 0),
                rely_office_sheet::CellRef::new(0, 20_000),
            ),
            &StylePatch {
                bold: Some(true),
                ..patch()
            },
        ),
        Err(EditError::OutOfBounds),
    );
    soft.eq(
        "no such sheet",
        book.set_style(
            3,
            span("A1"),
            &StylePatch {
                bold: Some(true),
                ..patch()
            },
        ),
        Err(EditError::NoSuchSheet(3)),
    );
    soft.finish();
}

#[test]
#[allow(clippy::too_many_lines, reason = "a table of checks, one per line")]
fn borders_go_on_the_edges_each_placement_names() {
    let mut soft = Soft::default();
    let thin = Border {
        style: BorderStyle::Single,
        width_eighths: 4,
        colour: Some("000000".into()),
    };
    let build = |placement| {
        let mut book = Workbook::new();
        book.set_borders(0, span("B2:D4"), placement, Some(&thin))
            .unwrap();
        book
    };
    let edges = |book: &Workbook, cell: &str| {
        let b = &book.style(0, at(cell)).borders;
        (
            b.top.is_some(),
            b.right.is_some(),
            b.bottom.is_some(),
            b.left.is_some(),
        )
    };
    let all = build(BorderPlacement::All);
    for cell in ["B2", "C3", "D4", "B4", "D2"] {
        soft.eq(
            &format!("all {cell}"),
            edges(&all, cell),
            (true, true, true, true),
        );
    }
    soft.eq(
        "all outside",
        edges(&all, "A1"),
        (false, false, false, false),
    );
    let outline = build(BorderPlacement::Outline);
    soft.eq(
        "outline B2",
        edges(&outline, "B2"),
        (true, false, false, true),
    );
    soft.eq(
        "outline C2",
        edges(&outline, "C2"),
        (true, false, false, false),
    );
    soft.eq(
        "outline D4",
        edges(&outline, "D4"),
        (false, true, true, false),
    );
    soft.eq(
        "outline C3 centre",
        edges(&outline, "C3"),
        (false, false, false, false),
    );
    let inside = build(BorderPlacement::Inside);
    soft.eq("inside C3", edges(&inside, "C3"), (true, true, true, true));
    soft.eq(
        "inside B2",
        edges(&inside, "B2"),
        (false, true, true, false),
    );
    soft.eq(
        "inside D4",
        edges(&inside, "D4"),
        (true, false, false, true),
    );
    let top = build(BorderPlacement::Top);
    soft.eq("top C2", edges(&top, "C2"), (true, false, false, false));
    soft.eq("top C3", edges(&top, "C3"), (false, false, false, false));
    let bottom = build(BorderPlacement::Bottom);
    soft.eq(
        "bottom C4",
        edges(&bottom, "C4"),
        (false, false, true, false),
    );
    let left = build(BorderPlacement::Left);
    soft.eq("left B3", edges(&left, "B3"), (false, false, false, true));
    let right = build(BorderPlacement::Right);
    soft.eq("right D3", edges(&right, "D3"), (false, true, false, false));
    // Taking borders away.
    let mut removed = build(BorderPlacement::All);
    removed
        .set_borders(0, span("B2:D4"), BorderPlacement::All, None)
        .unwrap();
    soft.eq(
        "removed C3",
        edges(&removed, "C3"),
        (false, false, false, false),
    );
    soft.eq(
        "removed back to default style",
        removed.style_id(0, at("C3")),
        0,
    );
    // Borders and other properties combine.
    let mut combined = Workbook::new();
    combined
        .set_style(
            0,
            span("A1"),
            &StylePatch {
                bold: Some(true),
                ..patch()
            },
        )
        .unwrap();
    combined
        .set_borders(0, span("A1"), BorderPlacement::Outline, Some(&thin))
        .unwrap();
    soft.eq(
        "bold kept with border",
        combined.style(0, at("A1")).font.bold,
        true,
    );
    soft.eq(
        "border kept with bold",
        edges(&combined, "A1"),
        (true, true, true, true),
    );
    soft.finish();
}

#[test]
fn styles_follow_cells_through_row_and_column_edits() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    book.set_input(0, at("B2"), "5", EN).unwrap();
    book.set_style(
        0,
        span("B2"),
        &StylePatch {
            bold: Some(true),
            fill: Some("00FF00".into()),
            ..patch()
        },
    )
    .unwrap();
    book.insert_rows(0, 0, 1).unwrap();
    soft.eq("moved down", book.style(0, at("B3")).font.bold, true);
    soft.eq("old place plain", book.style_id(0, at("B2")), 0);
    book.insert_columns(0, 0, 2).unwrap();
    soft.eq(
        "moved right",
        book.style(0, at("D3")).fill.clone(),
        Some("00FF00".into()),
    );
    book.delete_rows(0, 0, 1).unwrap();
    soft.eq("moved up", book.style(0, at("D2")).font.bold, true);
    book.delete_columns(0, 3, 1).unwrap();
    soft.eq("deleted with its column", book.style_id(0, at("D2")), 0);
    // Copy and fill carry looks.
    let mut copy = Workbook::new();
    copy.set_input(0, at("A1"), "1", EN).unwrap();
    copy.set_style(
        0,
        span("A1"),
        &StylePatch {
            italic: Some(true),
            ..patch()
        },
    )
    .unwrap();
    let _ = copy.copy_range(0, span("A1"), 0, at("C5"));
    soft.eq(
        "copy keeps italic",
        copy.style(0, at("C5")).font.italic,
        true,
    );
    copy.fill_range(0, span("A1"), span("A1:A4")).unwrap();
    soft.eq(
        "fill keeps italic",
        copy.style(0, at("A4")).font.italic,
        true,
    );
    soft.eq("fill series", copy.value(0, at("A4")), Value::Number(1.0));
    // Clear styles leaves the content.
    copy.clear_styles(0, span("A1:A4")).unwrap();
    soft.eq("clear styles", copy.style_id(0, at("A2")), 0);
    soft.eq("content kept", copy.value(0, at("A2")), Value::Number(1.0));
    soft.finish();
}

#[test]
fn merges_replace_overlaps_and_clear_hidden_content() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    for (cell, text) in [("A1", "a"), ("B1", "b"), ("A2", "c"), ("B2", "d")] {
        book.set_input(0, at(cell), text, EN).unwrap();
    }
    book.merge_cells(0, span("A1:B2")).unwrap();
    soft.eq("one merge", book.merges(0).to_vec(), vec![range("A1:B2")]);
    soft.eq(
        "top-left kept",
        book.value(0, at("A1")),
        Value::Text("a".into()),
    );
    soft.eq("others cleared B1", book.value(0, at("B1")), Value::Empty);
    soft.eq("others cleared B2", book.value(0, at("B2")), Value::Empty);
    book.merge_cells(0, span("B2:C3")).unwrap();
    soft.eq(
        "overlap replaced",
        book.merges(0).to_vec(),
        vec![range("B2:C3")],
    );
    book.unmerge_cells(0, span("B2")).unwrap();
    soft.eq(
        "unmerge by inner cell",
        book.merges(0).to_vec(),
        Vec::<CellRange>::new(),
    );
    // Merges move with inserted rows.
    book.merge_cells(0, span("A5:C5")).unwrap();
    book.insert_rows(0, 0, 2).unwrap();
    soft.eq("merge moved", book.merges(0).to_vec(), vec![range("A7:C7")]);
    soft.finish();
}

// ---------------------------------------------------------------------------------------------
// Data validations
// ---------------------------------------------------------------------------------------------

fn validation(
    ranges: &str,
    kind: ValidationKind,
    operator: ComparisonOperator,
    formulas: &[&str],
) -> DataValidation {
    DataValidation {
        ranges: ranges.split(' ').map(range).collect(),
        kind,
        operator,
        formulas: formulas.iter().map(|f| (*f).to_owned()).collect(),
        allow_blank: true,
        dropdown: true,
        error_style: ErrorStyle::Stop,
        show_error: true,
        error_title: None,
        error: None,
        show_prompt: false,
        prompt_title: None,
        prompt: None,
    }
}

#[test]
#[allow(clippy::too_many_lines, reason = "a table of checks, one per line")]
fn list_validations_offer_and_check_their_items() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    for (cell, text) in [
        ("E1", "Rosso"),
        ("E2", "Verde"),
        ("E3", ""),
        ("E4", "Blu"),
        ("E5", "12"),
    ] {
        book.set_input(0, at(cell), text, EN).unwrap();
    }
    book.set_validations(
        0,
        vec![
            validation(
                "A1:A10",
                ValidationKind::List,
                ComparisonOperator::Between,
                &["\"Sì,No,Forse\""],
            ),
            validation(
                "B1:B10",
                ValidationKind::List,
                ComparisonOperator::Between,
                &["$E$1:$E$5"],
            ),
            validation(
                "C1:C10",
                ValidationKind::List,
                ComparisonOperator::Between,
                &["\"1,2,3\""],
            ),
            validation(
                "D1",
                ValidationKind::List,
                ComparisonOperator::Between,
                &["\" a , b \""],
            ),
        ],
    )
    .unwrap();
    soft.eq(
        "quoted items",
        book.validation_items(0, at("A3")),
        vec!["Sì".to_owned(), "No".into(), "Forse".into()],
    );
    soft.eq(
        "range items skip blanks",
        book.validation_items(0, at("B7")),
        vec![
            "Rosso".to_owned(),
            "Verde".into(),
            "Blu".into(),
            "12".into(),
        ],
    );
    soft.eq(
        "trimmed items",
        book.validation_items(0, at("D1")),
        vec!["a".to_owned(), "b".into()],
    );
    soft.eq(
        "no list outside",
        book.validation_items(0, at("F1")),
        Vec::<String>::new(),
    );
    book.set_input(0, at("A1"), "No", EN).unwrap();
    soft.eq("listed item valid", book.is_valid(0, at("A1")), true);
    book.set_input(0, at("A2"), "Mai", EN).unwrap();
    soft.eq("unlisted invalid", book.is_valid(0, at("A2")), false);
    book.set_input(0, at("B1"), "Verde", EN).unwrap();
    soft.eq("range item valid", book.is_valid(0, at("B1")), true);
    book.set_input(0, at("B2"), "Giallo", EN).unwrap();
    soft.eq("range non-item invalid", book.is_valid(0, at("B2")), false);
    book.set_input(0, at("B3"), "12", EN).unwrap();
    soft.eq("number item from range", book.is_valid(0, at("B3")), true);
    book.set_input(0, at("C1"), "2", EN).unwrap();
    soft.eq("number in quoted list", book.is_valid(0, at("C1")), true);
    book.set_input(0, at("C2"), "4", EN).unwrap();
    soft.eq(
        "number not in quoted list",
        book.is_valid(0, at("C2")),
        false,
    );
    soft.eq("blank allowed", book.is_valid(0, at("A9")), true);
    soft.eq(
        "invalid cells",
        book.invalid_cells(0),
        vec![at("A2"), at("B2"), at("C2")],
    );
    // The range list follows its source when a row is inserted above it.
    book.insert_rows(0, 0, 1).unwrap();
    soft.eq(
        "list source moved",
        book.validation_items(0, at("B8")),
        vec![
            "Rosso".to_owned(),
            "Verde".into(),
            "Blu".into(),
            "12".into(),
        ],
    );
    soft.eq(
        "validation range moved",
        book.validation_at(0, at("A11")).is_some(),
        true,
    );
    soft.eq(
        "validation range moved off A1",
        book.validation_at(0, at("A1")).is_none(),
        true,
    );
    soft.finish();
}

#[test]
fn number_date_and_length_validations_follow_their_operators() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    book.set_input(0, at("Z1"), "100", EN).unwrap();
    book.set_validations(
        0,
        vec![
            validation(
                "A1:A20",
                ValidationKind::Whole,
                ComparisonOperator::Between,
                &["1", "10"],
            ),
            validation(
                "B1:B20",
                ValidationKind::Decimal,
                ComparisonOperator::Greater,
                &["0.5"],
            ),
            validation(
                "C1:C20",
                ValidationKind::Decimal,
                ComparisonOperator::LessOrEqual,
                &["$Z$1"],
            ),
            validation(
                "D1:D20",
                ValidationKind::TextLength,
                ComparisonOperator::LessOrEqual,
                &["5"],
            ),
            validation(
                "E1:E20",
                ValidationKind::Date,
                ComparisonOperator::GreaterOrEqual,
                &["DATE(2026,1,1)"],
            ),
            validation(
                "F1:F20",
                ValidationKind::Custom,
                ComparisonOperator::Between,
                &["MOD(F1,2)=0"],
            ),
            validation(
                "G1:G20",
                ValidationKind::Whole,
                ComparisonOperator::NotBetween,
                &["1", "10"],
            ),
            validation(
                "H1:H20",
                ValidationKind::Whole,
                ComparisonOperator::NotEqual,
                &["0"],
            ),
            validation(
                "I1:I20",
                ValidationKind::Time,
                ComparisonOperator::Between,
                &["TIME(9,0,0)", "TIME(18,0,0)"],
            ),
        ],
    )
    .unwrap();
    let mut check = |cell: &str, typed: &str, expected: bool| {
        book.set_input(0, at(cell), typed, EN).unwrap();
        soft.eq(
            &format!("{cell}={typed}"),
            book.is_valid(0, at(cell)),
            expected,
        );
    };
    check("A1", "5", true);
    check("A2", "1", true);
    check("A3", "10", true);
    check("A4", "11", false);
    check("A5", "5.5", false);
    check("A6", "abc", false);
    check("A7", "0", false);
    check("B1", "0.6", true);
    check("B2", "0.5", false);
    check("C1", "100", true);
    check("C2", "100.01", false);
    check("D1", "abcde", true);
    check("D2", "abcdef", false);
    check("D3", "12345", true);
    check("E1", "46023", true); // 1 January 2026
    check("E2", "46022", false);
    check("F1", "4", true);
    check("F2", "3", false);
    check("F3", "8", true);
    check("G1", "5", false);
    check("G2", "11", true);
    check("H1", "0", false);
    check("H2", "7", true);
    check("I1", "0.5", true); // 12:00
    check("I2", "0.25", false); // 06:00
    check("I3", "=TIME(9,0,0)", true);
    soft.finish();
}

#[test]
fn validations_refuse_bad_definitions() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    soft.eq(
        "three formulas",
        book.set_validations(
            0,
            vec![validation(
                "A1",
                ValidationKind::Whole,
                ComparisonOperator::Between,
                &["1", "2", "3"],
            )],
        ),
        Err(EditError::OutOfBounds),
    );
    soft.check(
        "unparsable formula",
        book.set_validations(
            0,
            vec![validation(
                "A1",
                ValidationKind::Custom,
                ComparisonOperator::Between,
                &["=(("],
            )],
        )
        .is_err(),
    );
    soft.eq(
        "no sheet",
        book.set_validations(5, vec![]),
        Err(EditError::NoSuchSheet(5)),
    );
    let mut empty_ranges = validation("A1", ValidationKind::Any, ComparisonOperator::Between, &[]);
    empty_ranges.ranges.clear();
    soft.eq(
        "no ranges",
        book.set_validations(0, vec![empty_ranges]),
        Err(EditError::OutOfBounds),
    );
    soft.eq("nothing kept", book.sheets()[0].validations().len(), 0);
    soft.finish();
}

// ---------------------------------------------------------------------------------------------
// Conditional formats
// ---------------------------------------------------------------------------------------------

fn look_fill(fill: &str) -> DifferentialLook {
    DifferentialLook {
        fill: Some(fill.to_owned()),
        ..DifferentialLook::default()
    }
}

fn rule(condition: Condition, fill: &str, priority: u32) -> ConditionalRule {
    ConditionalRule {
        condition,
        look: Some(look_fill(fill)),
        priority,
        stop_if_true: false,
    }
}

fn format(ranges: &str, rules: Vec<ConditionalRule>) -> ConditionalFormat {
    ConditionalFormat {
        ranges: ranges.split(' ').map(range).collect(),
        rules,
    }
}

fn fill_of(book: &Workbook, cell: &str) -> Option<String> {
    book.conditional_looks(0)
        .get(&at(cell))
        .and_then(|look| look.fill.clone())
}

#[test]
fn cell_value_rules_shade_matching_cells() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    for (index, typed) in ["5", "15", "25", "-3", "abc", "", "10"].iter().enumerate() {
        let cell = rely_office_sheet::CellRef::new(u32::try_from(index).unwrap(), 0);
        book.set_input(0, cell, typed, EN).unwrap();
    }
    book.set_conditional_formats(
        0,
        vec![format(
            "A1:A7",
            vec![
                rule(
                    Condition::CellIs {
                        operator: ComparisonOperator::Greater,
                        formulas: vec!["20".into()],
                    },
                    "FF0000",
                    1,
                ),
                rule(
                    Condition::CellIs {
                        operator: ComparisonOperator::Between,
                        formulas: vec!["10".into(), "20".into()],
                    },
                    "FFFF00",
                    2,
                ),
                rule(
                    Condition::CellIs {
                        operator: ComparisonOperator::Less,
                        formulas: vec!["0".into()],
                    },
                    "0000FF",
                    3,
                ),
            ],
        )],
    )
    .unwrap();
    soft.eq("5 none", fill_of(&book, "A1"), None);
    soft.eq("15 between", fill_of(&book, "A2"), Some("FFFF00".into()));
    soft.eq("25 greater", fill_of(&book, "A3"), Some("FF0000".into()));
    soft.eq("-3 less", fill_of(&book, "A4"), Some("0000FF".into()));
    // Excel compares a text as greater than any number: "abc" > 20 holds.
    soft.eq(
        "text greater than numbers",
        fill_of(&book, "A5"),
        Some("FF0000".into()),
    );
    // An empty cell is 0 for a number comparison, not less than 0.
    soft.eq("empty none", fill_of(&book, "A6"), None);
    soft.eq(
        "10 between inclusive",
        fill_of(&book, "A7"),
        Some("FFFF00".into()),
    );
    soft.finish();
}

#[test]
fn rules_combine_by_priority_and_stop_if_true() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), "50", EN).unwrap();
    let bold = ConditionalRule {
        condition: Condition::CellIs {
            operator: ComparisonOperator::Greater,
            formulas: vec!["10".into()],
        },
        look: Some(DifferentialLook {
            bold: Some(true),
            fill: Some("00FF00".into()),
            ..DifferentialLook::default()
        }),
        priority: 2,
        stop_if_true: false,
    };
    let red = ConditionalRule {
        condition: Condition::CellIs {
            operator: ComparisonOperator::Greater,
            formulas: vec!["40".into()],
        },
        look: Some(look_fill("FF0000")),
        priority: 1,
        stop_if_true: false,
    };
    book.set_conditional_formats(0, vec![format("A1", vec![bold.clone(), red.clone()])])
        .unwrap();
    let look = book
        .conditional_looks(0)
        .get(&at("A1"))
        .cloned()
        .unwrap_or_default();
    soft.eq(
        "higher priority fill wins",
        look.fill,
        Some("FF0000".into()),
    );
    soft.eq("lower priority bold still applies", look.bold, Some(true));
    let stopping = ConditionalRule {
        stop_if_true: true,
        ..red
    };
    book.set_conditional_formats(0, vec![format("A1", vec![bold, stopping])])
        .unwrap();
    let look = book
        .conditional_looks(0)
        .get(&at("A1"))
        .cloned()
        .unwrap_or_default();
    soft.eq("stop if true keeps fill", look.fill, Some("FF0000".into()));
    soft.eq("stop if true blocks bold", look.bold, None);
    soft.finish();
}

#[test]
#[allow(clippy::too_many_lines, reason = "a table of checks, one per line")]
fn expression_text_blank_duplicate_top_and_average_rules() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    let column = [
        "10",
        "20",
        "30",
        "40",
        "50",
        "20",
        "",
        "apple pie",
        "=1/0",
        "100",
    ];
    for (index, typed) in column.iter().enumerate() {
        book.set_input(
            0,
            rely_office_sheet::CellRef::new(u32::try_from(index).unwrap(), 0),
            typed,
            EN,
        )
        .unwrap();
        book.set_input(
            0,
            rely_office_sheet::CellRef::new(u32::try_from(index).unwrap(), 1),
            typed,
            EN,
        )
        .unwrap();
    }
    // Column A: an expression relative to the first cell.
    book.set_conditional_formats(
        0,
        vec![
            format(
                "A1:A10",
                vec![rule(
                    Condition::Expression {
                        formula: "AND(ISNUMBER(A1),A1>=40)".into(),
                    },
                    "AA0000",
                    1,
                )],
            ),
            format(
                "B1:B10",
                vec![rule(Condition::Duplicates { unique: false }, "00AA00", 1)],
            ),
            format(
                "C1:C10",
                vec![rule(Condition::Blanks { blank: true }, "0000AA", 1)],
            ),
        ],
    )
    .unwrap();
    soft.eq("expr 40", fill_of(&book, "A4"), Some("AA0000".into()));
    soft.eq("expr 100", fill_of(&book, "A10"), Some("AA0000".into()));
    soft.eq("expr 30", fill_of(&book, "A3"), None);
    soft.eq("expr text", fill_of(&book, "A8"), None);
    soft.eq("dup 20 first", fill_of(&book, "B2"), Some("00AA00".into()));
    soft.eq("dup 20 second", fill_of(&book, "B6"), Some("00AA00".into()));
    soft.eq("dup unique 10", fill_of(&book, "B1"), None);
    soft.eq("dup blank not a duplicate", fill_of(&book, "B7"), None);
    soft.eq(
        "blank cell shaded in empty column",
        fill_of(&book, "C5"),
        Some("0000AA".into()),
    );
    book.set_conditional_formats(
        0,
        vec![format(
            "B1:B10",
            vec![rule(Condition::Blanks { blank: true }, "0000AB", 1)],
        )],
    )
    .unwrap();
    soft.eq(
        "blank cell among content shaded",
        fill_of(&book, "B7"),
        Some("0000AB".into()),
    );
    soft.eq("filled cell not blank", fill_of(&book, "B1"), None);
    // Text, top, average and errors on fresh books.
    let mut text_book = Workbook::new();
    for (cell, typed) in [
        ("A1", "Apple pie"),
        ("A2", "banana"),
        ("A3", "pineapple"),
        ("A4", "Pear"),
    ] {
        text_book.set_input(0, at(cell), typed, EN).unwrap();
    }
    text_book
        .set_conditional_formats(
            0,
            vec![format(
                "A1:A4",
                vec![rule(
                    Condition::Text {
                        operator: TextOperator::Contains,
                        text: "apple".into(),
                    },
                    "123456",
                    1,
                )],
            )],
        )
        .unwrap();
    soft.eq(
        "contains is case-insensitive",
        fill_of(&text_book, "A1"),
        Some("123456".into()),
    );
    soft.eq(
        "contains inside",
        fill_of(&text_book, "A3"),
        Some("123456".into()),
    );
    soft.eq("contains not", fill_of(&text_book, "A2"), None);
    text_book
        .set_conditional_formats(
            0,
            vec![format(
                "A1:A4",
                vec![rule(
                    Condition::Text {
                        operator: TextOperator::BeginsWith,
                        text: "p".into(),
                    },
                    "654321",
                    1,
                )],
            )],
        )
        .unwrap();
    soft.eq(
        "begins with P/p A3",
        fill_of(&text_book, "A3"),
        Some("654321".into()),
    );
    soft.eq(
        "begins with P/p A4",
        fill_of(&text_book, "A4"),
        Some("654321".into()),
    );
    soft.eq("begins with not A1", fill_of(&text_book, "A1"), None);

    let mut top = Workbook::new();
    for (index, number) in [5, 1, 9, 7, 3, 8, 2, 6, 4, 10].iter().enumerate() {
        top.set_input(
            0,
            rely_office_sheet::CellRef::new(u32::try_from(index).unwrap(), 0),
            &number.to_string(),
            EN,
        )
        .unwrap();
    }
    top.set_conditional_formats(
        0,
        vec![format(
            "A1:A10",
            vec![rule(
                Condition::Top {
                    rank: 3,
                    percent: false,
                    bottom: false,
                },
                "0A0A0A",
                1,
            )],
        )],
    )
    .unwrap();
    let shaded: Vec<String> = top
        .conditional_looks(0)
        .keys()
        .map(|cell| cell.a1())
        .collect();
    soft.eq(
        "top 3",
        shaded,
        vec!["A3".to_owned(), "A6".into(), "A10".into()],
    );
    top.set_conditional_formats(
        0,
        vec![format(
            "A1:A10",
            vec![rule(
                Condition::Top {
                    rank: 20,
                    percent: true,
                    bottom: true,
                },
                "0B0B0B",
                1,
            )],
        )],
    )
    .unwrap();
    let shaded: Vec<String> = top
        .conditional_looks(0)
        .keys()
        .map(|cell| cell.a1())
        .collect();
    soft.eq("bottom 20%", shaded, vec!["A2".to_owned(), "A7".into()]);
    top.set_conditional_formats(
        0,
        vec![format(
            "A1:A10",
            vec![rule(
                Condition::Average {
                    below: false,
                    or_equal: false,
                    deviations: None,
                },
                "0C0C0C",
                1,
            )],
        )],
    )
    .unwrap();
    soft.eq("above average count", top.conditional_looks(0).len(), 5);
    soft.eq(
        "6 above 5.5",
        top.conditional_looks(0).contains_key(&at("A8")),
        true,
    );
    soft.eq(
        "5 not above 5.5",
        top.conditional_looks(0).contains_key(&at("A1")),
        false,
    );

    let mut errors = Workbook::new();
    errors.set_input(0, at("A1"), "=1/0", EN).unwrap();
    errors.set_input(0, at("A2"), "1", EN).unwrap();
    errors
        .set_conditional_formats(
            0,
            vec![format(
                "A1:A2",
                vec![rule(Condition::Errors { error: true }, "EEEEEE", 1)],
            )],
        )
        .unwrap();
    soft.eq(
        "error shaded",
        fill_of(&errors, "A1"),
        Some("EEEEEE".into()),
    );
    soft.eq("number not shaded", fill_of(&errors, "A2"), None);
    soft.finish();
}

#[test]
fn colour_scales_and_data_bars_draw_along_values() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    for (index, typed) in ["0", "50", "100"].iter().enumerate() {
        book.set_input(
            0,
            rely_office_sheet::CellRef::new(u32::try_from(index).unwrap(), 0),
            typed,
            EN,
        )
        .unwrap();
        book.set_input(
            0,
            rely_office_sheet::CellRef::new(u32::try_from(index).unwrap(), 1),
            typed,
            EN,
        )
        .unwrap();
    }
    book.set_conditional_formats(
        0,
        vec![
            format(
                "A1:A3",
                vec![ConditionalRule {
                    condition: Condition::ColorScale {
                        points: vec![
                            ScalePoint {
                                value: ScaleValue::Min,
                                colour: "FF0000".into(),
                            },
                            ScalePoint {
                                value: ScaleValue::Max,
                                colour: "00FF00".into(),
                            },
                        ],
                    },
                    look: None,
                    priority: 1,
                    stop_if_true: false,
                }],
            ),
            format(
                "B1:B3",
                vec![ConditionalRule {
                    condition: Condition::DataBar {
                        min: ScaleValue::Min,
                        max: ScaleValue::Max,
                        colour: "638EC6".into(),
                        show_value: true,
                    },
                    look: None,
                    priority: 2,
                    stop_if_true: false,
                }],
            ),
        ],
    )
    .unwrap();
    soft.eq("min red", fill_of(&book, "A1"), Some("FF0000".into()));
    soft.eq("max green", fill_of(&book, "A3"), Some("00FF00".into()));
    let middle = fill_of(&book, "A2").unwrap_or_default();
    soft.check(
        &format!("middle blended {middle}"),
        middle == "808000" || middle == "7F7F00" || middle == "7F8000" || middle == "807F00",
    );
    let looks = book.conditional_looks(0);
    let bar = |cell: &str| {
        looks
            .get(&at(cell))
            .and_then(|look| look.bar.clone())
            .map(|bar| bar.length)
    };
    let shortest = bar("B1").unwrap_or(-1.0);
    let longest = bar("B3").unwrap_or(-1.0);
    soft.check(
        &format!("bar min {shortest}"),
        (shortest - 0.1).abs() < 1e-9,
    );
    soft.check(&format!("bar max {longest}"), (longest - 0.9).abs() < 1e-9);
    soft.check(
        "bar middle",
        bar("B2").is_some_and(|length| (length - 0.5).abs() < 1e-9),
    );
    soft.finish();
}

#[test]
fn conditional_formats_move_with_rows_and_refuse_bad_rules() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    book.set_input(0, at("A2"), "5", EN).unwrap();
    book.set_conditional_formats(
        0,
        vec![format(
            "A2:A5",
            vec![rule(
                Condition::Expression {
                    formula: "A2>$C$1".into(),
                },
                "ABCDEF",
                1,
            )],
        )],
    )
    .unwrap();
    book.set_input(0, at("C1"), "1", EN).unwrap();
    soft.eq("before insert", fill_of(&book, "A2"), Some("ABCDEF".into()));
    book.insert_rows(0, 0, 1).unwrap();
    soft.eq(
        "range moved",
        book.sheets()[0].conditional_formats()[0].ranges.clone(),
        vec![range("A3:A6")],
    );
    soft.eq(
        "after insert still shaded",
        fill_of(&book, "A3"),
        Some("ABCDEF".into()),
    );
    book.set_input(0, at("C2"), "10", EN).unwrap();
    soft.eq("absolute ref followed C1->C2", fill_of(&book, "A3"), None);
    // Bad rules.
    soft.check(
        "unparsable expression",
        book.set_conditional_formats(
            0,
            vec![format(
                "A1",
                vec![rule(
                    Condition::Expression {
                        formula: "((".into(),
                    },
                    "000000",
                    1,
                )],
            )],
        )
        .is_err(),
    );
    soft.eq(
        "no rules",
        book.set_conditional_formats(0, vec![format("A1", vec![])]),
        Err(EditError::OutOfBounds),
    );
    soft.finish();
}

// ---------------------------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------------------------

#[test]
fn comments_and_threads_follow_their_rules() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    book.set_comment(0, at("B2"), " Mario ", "Riga 1\r\nRiga 2")
        .unwrap();
    let comment = book.sheets()[0]
        .comment(at("B2"))
        .cloned()
        .unwrap_or_default();
    soft.eq("author trimmed", comment.author, "Mario".to_owned());
    soft.eq("CRLF normalised", comment.text, "Riga 1\nRiga 2".to_owned());
    soft.eq("note not threaded", comment.threaded, false);
    soft.check(
        "empty comment refused",
        book.set_comment(0, at("C3"), "x", "   ").is_err()
            || book.sheets()[0].comment(at("C3")).is_none(),
    );
    soft.eq(
        "too long",
        book.set_comment(
            0,
            at("C3"),
            "x",
            &"a".repeat(rely_office_sheet::MAX_COMMENT_CHARS + 1),
        ),
        Err(EditError::OutOfBounds),
    );
    book.start_comment_thread(
        0,
        at("D4"),
        "Anna",
        "Controlla",
        Some("2026-10-30T10:00:00"),
    )
    .unwrap();
    book.reply_to_comment(0, at("D4"), "Luca", "Fatto", Some("2026-10-30T11:00:00Z"))
        .unwrap();
    book.set_comment_resolved(0, at("D4"), true).unwrap();
    let thread = book.sheets()[0]
        .comment(at("D4"))
        .cloned()
        .unwrap_or_default();
    soft.eq("thread", thread.threaded, true);
    soft.eq("replies", thread.replies.len(), 1);
    soft.eq("resolved", thread.resolved, true);
    soft.eq(
        "bad date refused",
        book.reply_to_comment(0, at("D4"), "Luca", "x", Some("30/10/2026")),
        Err(EditError::InvalidComment),
    );
    soft.check(
        "reply to no comment",
        book.reply_to_comment(0, at("Z9"), "Luca", "x", None)
            .is_err(),
    );
    // Comments move with rows and columns, and go with a deleted row.
    book.insert_rows(0, 0, 1).unwrap();
    soft.check("note moved", book.sheets()[0].comment(at("B3")).is_some());
    soft.check("thread moved", book.sheets()[0].comment(at("D5")).is_some());
    book.insert_columns(0, 0, 1).unwrap();
    soft.check(
        "note moved right",
        book.sheets()[0].comment(at("C3")).is_some(),
    );
    book.delete_rows(0, 2, 1).unwrap();
    soft.check(
        "note deleted with its row",
        book.sheets()[0].comment(at("C3")).is_none(),
    );
    soft.eq("one comment left", book.sheets()[0].comments().len(), 1);
    // A comment on an empty cell survives typing into the cell and clearing it.
    let mut typed = Workbook::new();
    typed.set_comment(0, at("A1"), "x", "note").unwrap();
    typed.set_input(0, at("A1"), "5", EN).unwrap();
    typed.set_input(0, at("A1"), "", EN).unwrap();
    soft.check(
        "comment survives clear of content",
        typed.sheets()[0].comment(at("A1")).is_some(),
    );
    soft.finish();
}

#[test]
fn typing_a_percent_or_a_euro_amount_keeps_how_it_was_typed() {
    // Excel gives a cell typed as 12,5% a percent format and one typed as 10 € a currency format,
    // so the cell shows what was typed rather than 0,125 or 10.
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), "12,5%", IT).unwrap();
    let shown = book.display(0, at("A1"), IT);
    soft.check(
        &format!("typed 12,5% shows {shown:?}"),
        shown.ends_with('%'),
    );
    book.set_input(0, at("A2"), "50%", IT).unwrap();
    let shown = book.display(0, at("A2"), IT);
    soft.check(
        &format!("typed 50% shows {shown:?}"),
        shown == "50%" || shown == "50,00%",
    );
    book.set_input(0, at("A3"), "€ 1.234,50", IT).unwrap();
    let shown = book.display(0, at("A3"), IT);
    soft.check(
        &format!("typed € 1.234,50 shows {shown:?}"),
        shown.contains('€'),
    );
    book.set_input(0, at("A4"), "1.234,5", IT).unwrap();
    let shown = book.display(0, at("A4"), IT);
    soft.check(
        &format!("typed 1.234,5 shows {shown:?}"),
        shown == "1.234,5" || shown == "1.234,50" || shown == "1234,5",
    );
    soft.finish();
}
