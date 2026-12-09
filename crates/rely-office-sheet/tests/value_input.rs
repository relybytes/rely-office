// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! What a person types into a cell and how the cell shows it, against what Excel does: numbers
//! in the locale's notation, dates and times, percentages and currencies, the formats a cell
//! keeps, and the criteria of the conditional functions.

use rely_office_sheet::{CellRef, Input, Locale, NumberFormat, StylePatch, Value, Workbook};

const IT: Locale = Locale::Italian;
const EN: Locale = Locale::English;

fn at(address: &str) -> CellRef {
    CellRef::parse(address).unwrap()
}

fn code(code: &str) -> StylePatch {
    StylePatch {
        number_format: Some(code.to_owned()),
        ..StylePatch::default()
    }
}

/// How `typed` (English notation) shows with one of the model's formats, in a locale.
fn formatted(typed: &str, format: NumberFormat, locale: Locale) -> String {
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), typed, EN).unwrap();
    book.set_format(0, at("A1"), format).unwrap();
    book.display(0, at("A1"), locale)
}

/// How `typed` (English notation) shows with an Excel format code, in a locale.
fn coded(typed: &str, number_format: &str, locale: Locale) -> String {
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), typed, EN).unwrap();
    book.set_style(0, (at("A1"), at("A1")), &code(number_format))
        .unwrap();
    book.display(0, at("A1"), locale)
}

#[test]
fn typed_numbers_parse_strictly_in_the_locale() {
    let parse = |typed: &str, locale| Input::parse(typed, locale).unwrap();
    let number = |value: f64| Some(Input::Number(value));
    let text = |value: &str| Some(Input::Text(value.to_owned()));
    assert_eq!(parse("1.234,5", IT), number(1_234.5));
    assert_eq!(parse("1.234.567", IT), number(1_234_567.0));
    assert_eq!(parse("1,234.5", EN), number(1_234.5));
    assert_eq!(parse(",5", IT), number(0.5));
    assert_eq!(parse("+3", IT), number(3.0));
    assert_eq!(parse("(5)", EN), number(-5.0));
    // A signed exponent, as the General format shows very large and very small numbers.
    assert_eq!(parse("1E-05", EN), number(1e-5));
    assert_eq!(parse("1,5E-12", IT), number(1.5e-12));
    assert_eq!(parse("1E+20", EN), number(1e20));
    assert_eq!(parse("-2,5E+3", IT), number(-2_500.0));
    assert_eq!(parse("3.5E+3", EN), number(3_500.0));
    assert_eq!(parse("5e-2", EN), number(0.05));
    // A group separator stands only before groups of three digits: Italian reads an English
    // decimal point as text, never as 15 or 1234.
    assert_eq!(parse("1.5", IT), text("1.5"));
    assert_eq!(parse("12.34", IT), text("12.34"));
    assert_eq!(parse("1.2.3", IT), text("1.2.3"));
    assert_eq!(parse("1,2,3", EN), text("1,2,3"));
    assert_eq!(parse("1,2,3", IT), text("1,2,3"));
    assert_eq!(parse("12,34,5", IT), text("12,34,5"));
    assert_eq!(parse("e", EN), text("e"));
    assert_eq!(parse("1e", EN), text("1e"));
    assert_eq!(parse("+39 333 1234567", IT), text("+39 333 1234567"));
    assert_eq!(parse("50%", IT), number(0.5));
    assert_eq!(parse("€ 1.000,50", IT), number(1_000.5));
    assert_eq!(parse("-€ 7", IT), number(-7.0));
    assert_eq!(parse("$5", EN), number(5.0));
}

#[test]
fn typing_a_date_or_a_time_makes_its_serial_with_a_date_format() {
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), "27/10/2026", IT).unwrap();
    book.set_input(0, at("A2"), "10/27/2026", EN).unwrap();
    book.set_input(0, at("A3"), "2026-10-27", IT).unwrap();
    book.set_input(0, at("A4"), "=A1+1", IT).unwrap();
    book.set_input(0, at("A5"), "27/10/26", IT).unwrap();
    book.set_input(0, at("A6"), "15/01/2024 12:30", IT).unwrap();
    book.set_input(0, at("A7"), "12:30", IT).unwrap();
    for cell in ["A1", "A2", "A3", "A5"] {
        assert_eq!(book.value(0, at(cell)), Value::Number(46_322.0), "{cell}");
        assert_eq!(book.display(0, at(cell), IT), "27/10/2026", "{cell}");
    }
    assert_eq!(book.value(0, at("A4")), Value::Number(46_323.0));
    assert_eq!(book.display(0, at("A6"), IT), "15/01/2024 12:30");
    assert_eq!(book.value(0, at("A7")), Value::Number(12.5 / 24.0));
    assert_eq!(book.display(0, at("A7"), IT), "12:30");
    // Not a date: a month past 12, a day past the month; without today's date known, a day and
    // a month with no year.
    for typed in ["13/13/2026", "31/02/2026", "27/10", "1-2"] {
        book.set_input(0, at("B1"), typed, IT).unwrap();
        assert_eq!(
            book.value(0, at("B1")),
            Value::Text(typed.to_owned()),
            "{typed}"
        );
    }
}

#[test]
fn a_day_and_a_month_typed_without_the_year_are_a_date_of_this_year() {
    let mut book = Workbook::new();
    // 15 March 2026.
    book.set_today(Some(46_096.0));
    book.set_input(0, at("A1"), "1/2", IT).unwrap();
    book.set_input(0, at("A2"), "27-10", IT).unwrap();
    book.set_input(0, at("A3"), "10/27", Locale::English)
        .unwrap();
    book.set_input(0, at("A4"), "31/2", IT).unwrap();
    book.set_input(0, at("A5"), "1/13", IT).unwrap();
    // 1 February and 27 October 2026, shown as Excel shows them.
    assert_eq!(book.value(0, at("A1")), Value::Number(46_054.0));
    assert_eq!(book.display(0, at("A1"), IT), "01-feb");
    assert_eq!(book.value(0, at("A2")), Value::Number(46_322.0));
    assert_eq!(book.value(0, at("A3")), Value::Number(46_322.0));
    assert_eq!(book.value(0, at("A4")), Value::Text("31/2".to_owned()));
    assert_eq!(book.value(0, at("A5")), Value::Text("1/13".to_owned()));
}

#[test]
fn typing_a_percent_or_a_currency_gives_the_cell_its_format() {
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), "15%", IT).unwrap();
    book.set_input(0, at("A2"), "=A1*200", IT).unwrap();
    book.set_input(0, at("A3"), "12,5%", IT).unwrap();
    book.set_input(0, at("A4"), "€ 1.234,50", IT).unwrap();
    book.set_input(0, at("A5"), "€ 10", IT).unwrap();
    book.set_input(0, at("A6"), "1.234,5", IT).unwrap();
    book.set_input(0, at("A7"), "$5", EN).unwrap();
    assert_eq!(book.value(0, at("A1")), Value::Number(0.15));
    assert_eq!(book.display(0, at("A1"), IT), "15%");
    assert_eq!(book.value(0, at("A2")), Value::Number(30.0));
    assert_eq!(book.display(0, at("A3"), IT), "12,5%");
    assert_eq!(book.display(0, at("A4"), IT), "€ 1.234,50");
    assert_eq!(book.display(0, at("A5"), IT), "€ 10");
    assert_eq!(book.display(0, at("A6"), IT), "1234,5");
    assert_eq!(book.display(0, at("A7"), EN), "$5");
    // A cell with a format of its own keeps it.
    book.set_input(0, at("B1"), "0.5", EN).unwrap();
    book.set_format(0, at("B1"), NumberFormat::Decimals(2))
        .unwrap();
    book.set_input(0, at("B1"), "25%", EN).unwrap();
    assert_eq!(book.display(0, at("B1"), EN), "0.25");
}

#[test]
fn a_format_is_kept_by_an_empty_cell_for_what_is_typed_there() {
    let mut empty = Workbook::new();
    empty
        .set_format(0, at("B1"), NumberFormat::Percent)
        .unwrap();
    empty.set_input(0, at("B1"), "0.25", EN).unwrap();
    assert_eq!(empty.display(0, at("B1"), IT), "25%");
    assert_eq!(
        empty.sheets()[0].cell(at("B1")).map(|cell| cell.format),
        Some(NumberFormat::Percent)
    );
    assert_eq!(empty.style(0, at("B1")).number_format, None);

    let mut retyped = Workbook::new();
    retyped.set_input(0, at("D1"), "0.1", EN).unwrap();
    retyped
        .set_format(0, at("D1"), NumberFormat::Percent)
        .unwrap();
    retyped.set_input(0, at("D1"), "0.2", EN).unwrap();
    assert_eq!(retyped.display(0, at("D1"), IT), "20%");
    retyped.set_input(0, at("D1"), "", EN).unwrap();
    retyped.set_input(0, at("D1"), "0.3", EN).unwrap();
    assert_eq!(retyped.display(0, at("D1"), IT), "30%");
    retyped.clear_range(0, (at("D1"), at("D1"))).unwrap();
    retyped.set_input(0, at("D1"), "0.4", EN).unwrap();
    assert_eq!(retyped.display(0, at("D1"), IT), "40%");
}

#[test]
fn a_code_chosen_for_a_cell_replaces_its_model_format_and_back() {
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), "0.5", EN).unwrap();
    book.set_format(0, at("A1"), NumberFormat::Percent).unwrap();
    assert_eq!(book.display(0, at("A1"), IT), "50%");
    book.set_style(0, (at("A1"), at("A1")), &code("0.00"))
        .unwrap();
    assert_eq!(book.display(0, at("A1"), IT), "0,50");
    book.set_format(0, at("A1"), NumberFormat::Decimals(1))
        .unwrap();
    assert_eq!(book.display(0, at("A1"), IT), "0,5");
    assert_eq!(book.style(0, at("A1")).number_format, None);

    // A date and a 0.00 cell read from a file take the code the toolbar sets.
    let mut source = Workbook::new();
    source.set_input(0, at("A1"), "46322", EN).unwrap();
    source.set_format(0, at("A1"), NumberFormat::Date).unwrap();
    source.set_input(0, at("A2"), "1234.5", EN).unwrap();
    source
        .set_format(0, at("A2"), NumberFormat::Decimals(2))
        .unwrap();
    let bytes = rely_office_sheet::write_xlsx(&source).unwrap();
    let mut back = rely_office_sheet::read_spreadsheet(
        &bytes,
        Some("f.xlsx"),
        &rely_office_core::Limits::default(),
        IT,
    )
    .unwrap();
    assert_eq!(back.display(0, at("A1"), IT), "27/10/2026");
    back.set_style(0, (at("A1"), at("A1")), &code("")).unwrap();
    assert_eq!(back.display(0, at("A1"), IT), "46322");
    back.set_style(0, (at("A2"), at("A2")), &code("#,##0.00 \"€\""))
        .unwrap();
    assert_eq!(back.display(0, at("A2"), IT), "1.234,50 €");
    back.set_style(0, (at("A2"), at("A2")), &code("0%"))
        .unwrap();
    assert_eq!(back.display(0, at("A2"), IT), "123450%");
}

#[test]
fn numbers_show_as_excel_shows_them() {
    // The General format writes exponents in capitals with a sign and two digits.
    assert_eq!(formatted("1e20", NumberFormat::General, EN), "1E+20");
    assert_eq!(formatted("=1/10^10", NumberFormat::General, EN), "1E-10");
    assert_eq!(formatted("-2.5e30", NumberFormat::General, EN), "-2.5E+30");
    assert_eq!(
        formatted("=1.5/10^12", NumberFormat::General, IT),
        "1,5E-12"
    );
    // 23:59:59.9 rounds to the next minute, which is midnight of the next day.
    assert_eq!(
        formatted("46322.99999", NumberFormat::DateTime, IT),
        "28/10/2026 00:00"
    );
    assert_eq!(
        formatted("46322.75", NumberFormat::DateTime, IT),
        "27/10/2026 18:00"
    );
    // An empty section hides the values it is for.
    assert_eq!(coded("42", ";;;", IT), "");
    assert_eq!(coded("0", "0;-0;", IT), "");
    assert_eq!(coded("-3", "0;-0;", IT), "-3");
    assert_eq!(coded("42", "General", IT), "42");
}

#[test]
fn a_formula_that_gives_an_empty_cell_shows_zero() {
    let mut book = Workbook::new();
    for (cell, typed) in [
        ("A1", "=B1"),
        ("A2", "=IFERROR(B1,1)"),
        ("A3", "=IF(TRUE,B1)"),
        ("A4", "=INDEX(B1:B2,1)"),
        ("A5", "=B1+0"),
        ("A6", "=\"\""),
    ] {
        book.set_input(0, at(cell), typed, EN).unwrap();
    }
    for cell in ["A1", "A2", "A3", "A4", "A5"] {
        assert_eq!(book.value(0, at(cell)), Value::Number(0.0), "{cell}");
        assert_eq!(book.display(0, at(cell), EN), "0", "{cell}");
    }
    assert_eq!(book.value(0, at("A6")), Value::Text(String::new()));
    // A range spills its empty cells as 0 too.
    book.set_input(0, at("C1"), "1", EN).unwrap();
    book.set_input(0, at("C3"), "3", EN).unwrap();
    book.set_input(0, at("D1"), "=C1:C3", EN).unwrap();
    assert_eq!(book.value(0, at("D2")), Value::Number(0.0));
}

#[test]
fn italian_criteria_read_the_decimal_comma() {
    let mut book = Workbook::new();
    let inputs: Vec<(CellRef, String)> = [
        ("C2", "5"),
        ("C3", "testo"),
        ("C4", "VERO"),
        ("C6", "-3"),
        ("C7", "'7"),
        ("C8", "0"),
        ("C9", "2,5"),
        ("A2", "Rossi"),
        ("A3", "Bianchi"),
        ("B2", "10"),
        ("B3", "20"),
    ]
    .iter()
    .map(|(cell, typed)| (at(cell), (*typed).to_owned()))
    .collect();
    book.set_inputs(0, &inputs, IT).unwrap();
    let check = |book: &mut Workbook, formula: &str, expected: f64| {
        book.set_input(0, at("Z1"), formula, IT).unwrap();
        assert_eq!(
            book.value(0, at("Z1")),
            Value::Number(expected),
            "{formula}"
        );
    };
    check(&mut book, "=CONTA.NUMERI(C2:C9)", 4.0);
    check(&mut book, "=SOMMA.SE(C2:C9;\">2,4\")", 7.5);
    check(&mut book, "=CONTA.SE(C2:C9;\"2,5\")", 1.0);
    check(&mut book, "=CONTA.SE(C2:C9;\">2.4\")", 2.0);
    check(&mut book, "=SOMMA.PIÙ.SE(B2:B3;A2:A3;\"Rossi\")", 10.0);
    check(&mut book, "=SOMMA(1,5;2,5)", 4.0);
    check(&mut book, "=ARROTONDA(2,345;2)", 2.35);
}

#[test]
fn a_new_workbook_names_its_first_sheet_in_its_locale() {
    assert_eq!(Workbook::new().sheets()[0].name, "Foglio1");
    assert_eq!(Workbook::new_in(IT).sheets()[0].name, "Foglio1");
    assert_eq!(Workbook::new_in(EN).sheets()[0].name, "Sheet1");
}
