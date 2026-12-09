// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! The formula engine against Excel: conditional aggregates, comparisons and text to 15
//! digits, rounding, counting, powers, lookups, references a function answers, reference
//! operators, spills, functions over arrays, dates, text read as numbers and SUBTOTAL over
//! hidden rows. Each test names the behaviour it keeps.

use rely_office_core::Limits;
use rely_office_sheet::{
    CellRef, ErrorKind, Locale, Value, Workbook, parse_formula, print_formula, read_spreadsheet,
    write_xlsx,
};

fn cell(address: &str) -> CellRef {
    CellRef::parse(address).unwrap_or_else(|| panic!("bad address {address}"))
}

fn book(inputs: &[(&str, &str)]) -> Workbook {
    let mut workbook = Workbook::new();
    put(&mut workbook, 0, inputs);
    workbook
}

fn put(workbook: &mut Workbook, sheet: usize, inputs: &[(&str, &str)]) {
    let inputs: Vec<(CellRef, String)> = inputs
        .iter()
        .map(|(address, typed)| (cell(address), (*typed).to_owned()))
        .collect();
    workbook
        .set_inputs(sheet, &inputs, Locale::English)
        .unwrap();
}

/// The value of a formula typed at `at` of the first sheet.
fn value_at(workbook: &mut Workbook, at: &str, formula: &str) -> Value {
    workbook
        .set_input(0, cell(at), formula, Locale::English)
        .unwrap_or_else(|error| panic!("{formula} is refused: {error:?}"));
    workbook.value(0, cell(at))
}

fn value(workbook: &mut Workbook, formula: &str) -> Value {
    value_at(workbook, "ZZ999", formula)
}

#[track_caller]
fn number(workbook: &mut Workbook, formula: &str, expected: f64) {
    match value(workbook, formula) {
        Value::Number(actual) if (actual - expected).abs() <= 1e-9 * expected.abs().max(1.0) => {}
        other => panic!("{formula}: expected {expected}, got {other:?}"),
    }
}

#[track_caller]
fn same(workbook: &mut Workbook, formula: &str, expected: &Value) {
    assert_eq!(&value(workbook, formula), expected, "{formula}");
}

#[track_caller]
fn error(workbook: &mut Workbook, formula: &str, expected: ErrorKind) {
    same(workbook, formula, &Value::Error(expected));
}

#[track_caller]
fn text(workbook: &mut Workbook, formula: &str, expected: &str) {
    same(workbook, formula, &Value::Text(expected.to_owned()));
}

/// Names in A2:A8 (A9 blank) beside 10 to 80 in B2:B9, mixed values in C2:C9.
fn names_and_amounts() -> Workbook {
    book(&[
        ("A1", "Nome"),
        ("A2", "Rossi"),
        ("A3", "Bianchi"),
        ("A4", "Rossi"),
        ("A5", "Verdi"),
        ("A6", "Bianchi"),
        ("A7", "Rossi"),
        ("A8", "verdi"),
        ("B2", "10"),
        ("B3", "20"),
        ("B4", "30"),
        ("B5", "40"),
        ("B6", "50"),
        ("B7", "60"),
        ("B8", "70"),
        ("B9", "80"),
        ("C2", "5"),
        ("C3", "testo"),
        ("C4", "TRUE"),
        ("C6", "-3"),
        ("C7", "'7"),
        ("C8", "0"),
        ("C9", "2.5"),
    ])
}

#[test]
fn a_wildcard_criterion_matches_texts_only() {
    let mut workbook = names_and_amounts();
    number(&mut workbook, "=COUNTIF(A2:A9,\"*\")", 7.0);
    number(&mut workbook, "=SUMIF(A2:A9,\"*\",B2:B9)", 280.0);
    number(&mut workbook, "=COUNTIF(A2:A9,\"<>*\")", 1.0);
    number(&mut workbook, "=COUNTIF(B2:B9,\"1*\")", 0.0);
}

#[test]
fn a_smaller_sum_range_grows_to_the_criteria_range() {
    let mut workbook = names_and_amounts();
    number(&mut workbook, "=SUMIF(A2:A9,\"Rossi\",B2)", 100.0);
    number(
        &mut workbook,
        "=AVERAGEIF(A2:A9,\"Rossi\",B2:B3)",
        100.0 / 3.0,
    );
}

#[test]
fn criteria_ranges_of_other_sizes_are_a_value_error() {
    let mut workbook = names_and_amounts();
    error(
        &mut workbook,
        "=SUMIFS(B2:B9,A2:A3,\"Rossi\")",
        ErrorKind::Value,
    );
    error(
        &mut workbook,
        "=COUNTIFS(A2:A9,\"Rossi\",B2:B3,\">0\")",
        ErrorKind::Value,
    );
    error(
        &mut workbook,
        "=MAXIFS(B2:B9,A2:A3,\"Rossi\")",
        ErrorKind::Value,
    );
    number(&mut workbook, "=SUMIFS(B2:B9,A2:A9,\"Rossi\")", 100.0);
}

#[test]
fn a_numeric_criterion_matches_a_number_stored_as_text() {
    let mut workbook = names_and_amounts();
    number(&mut workbook, "=COUNTIF(C2:C9,\"7\")", 1.0);
    number(&mut workbook, "=COUNTIF(C2:C9,7)", 1.0);
    number(&mut workbook, "=COUNTIF(C2:C9,\">6\")", 0.0);
}

#[test]
fn numbers_compare_and_turn_into_text_to_fifteen_digits() {
    let mut workbook = book(&[]);
    same(&mut workbook, "=0.1+0.2=0.3", &Value::Bool(true));
    same(&mut workbook, "=0.1+0.2<>0.3", &Value::Bool(false));
    same(&mut workbook, "=1+1E-10=1", &Value::Bool(false));
    text(&mut workbook, "=\"v\"&0.1+0.2", "v0.3");
    text(&mut workbook, "=1/3&\"\"", "0.333333333333333");
    text(&mut workbook, "=1E+20&\"\"", "1E+20");
    text(&mut workbook, "=-1.5E-12&\"\"", "-1.5E-12");
    text(&mut workbook, "=12345&\"\"", "12345");
}

#[test]
fn rounding_works_on_the_fifteen_digit_value() {
    let mut workbook = book(&[]);
    number(&mut workbook, "=ROUNDDOWN(0.3-0.1,1)", 0.2);
    number(&mut workbook, "=ROUNDUP(0.1+0.2,1)", 0.3);
    number(&mut workbook, "=TRUNC(0.3-0.1,1)", 0.2);
    number(&mut workbook, "=ROUNDUP(1.21,1)", 1.3);
    number(&mut workbook, "=ROUNDDOWN(-1.29,1)", -1.2);
}

#[test]
fn count_reads_numbers_and_booleans_typed_as_arguments() {
    let mut workbook = book(&[("A1", "TRUE"), ("A2", "'2")]);
    number(&mut workbook, "=COUNT(1,\"2\",TRUE,\"x\")", 3.0);
    number(&mut workbook, "=COUNT(A1,A2)", 0.0);
}

#[test]
fn a_product_of_no_number_is_zero() {
    let mut workbook = book(&[("C3", "testo"), ("C4", "TRUE")]);
    number(&mut workbook, "=PRODUCT(G1:G3)", 0.0);
    number(&mut workbook, "=PRODUCT(C3:C5)", 0.0);
    number(&mut workbook, "=SUBTOTAL(6,G1:G3)", 0.0);
    number(&mut workbook, "=PRODUCT(2,3)", 6.0);
}

#[test]
fn zero_to_the_power_zero_is_a_num_error() {
    let mut workbook = book(&[]);
    error(&mut workbook, "=0^0", ErrorKind::Num);
    error(&mut workbook, "=POWER(0,0)", ErrorKind::Num);
    error(&mut workbook, "=POWER(0,-1)", ErrorKind::Div0);
    error(&mut workbook, "=0^-1", ErrorKind::Div0);
    number(&mut workbook, "=POWER(2,3)", 8.0);
}

#[test]
fn small_and_large_with_k_below_one_are_a_num_error() {
    let mut workbook = book(&[("A1", "1"), ("A2", "2")]);
    error(&mut workbook, "=SMALL(A1:A2,-1)", ErrorKind::Num);
    error(&mut workbook, "=LARGE(A1:A2,0)", ErrorKind::Num);
    number(&mut workbook, "=LARGE(A1:A2,1)", 2.0);
}

#[test]
fn aggregates_skip_the_text_of_a_single_cell_reference() {
    let mut workbook = book(&[("A1", "x"), ("A2", "3")]);
    number(&mut workbook, "=SUM(A1,A2)", 3.0);
    number(&mut workbook, "=MAX(A1,A2)", 3.0);
    number(&mut workbook, "=AVERAGE(A1,A2)", 3.0);
    error(&mut workbook, "=AVERAGE(A1)", ErrorKind::Div0);
    error(&mut workbook, "=SUM(\"x\",A2)", ErrorKind::Value);
}

#[test]
fn an_argument_left_out_of_if_is_zero_and_an_empty_text_stays_text() {
    let mut workbook = book(&[("A1", "1")]);
    number(&mut workbook, "=IF(A1>3,\"y\",)", 0.0);
    number(&mut workbook, "=IF(A1<3,,\"n\")", 0.0);
    text(&mut workbook, "=IF(A1>3,\"y\",\"\")", "");
    same(&mut workbook, "=IF(A1>3,\"y\")", &Value::Bool(false));
    number(&mut workbook, "=SUM(1,)", 1.0);
    // An empty text is kept apart from an argument left out when printed back.
    for formula in ["IF(A1,\"\",1)", "IF(A1,,1)", "IF(A1,1,)"] {
        assert_eq!(print_formula(&parse_formula(formula).unwrap()), formula);
    }
}

#[test]
fn and_over_only_empty_cells_is_a_value_error() {
    let mut workbook = book(&[("A1", "TRUE"), ("A2", "x")]);
    error(&mut workbook, "=AND(A5)", ErrorKind::Value);
    error(&mut workbook, "=OR(A5:A6)", ErrorKind::Value);
    same(&mut workbook, "=AND(A1,A5)", &Value::Bool(true));
    same(&mut workbook, "=AND(A1,A2)", &Value::Bool(true));
}

/// D1:F5 a small table: ids, names in no order and scores; J1:J3 an unsorted list.
fn table() -> Workbook {
    book(&[
        ("D1", "id"),
        ("E1", "name"),
        ("F1", "score"),
        ("D2", "1"),
        ("D3", "2"),
        ("D4", "3"),
        ("D5", "5"),
        ("E2", "Anna"),
        ("E3", "Bob"),
        ("E4", "carl"),
        ("E5", "Dan"),
        ("F2", "90"),
        ("F3", "80"),
        ("F4", "70"),
        ("F5", "60"),
        ("J1", "30"),
        ("J2", "10"),
        ("J3", "20"),
    ])
}

#[test]
fn match_type_zero_is_an_exact_match() {
    let mut workbook = table();
    error(&mut workbook, "=MATCH(4,D2:D5,0)", ErrorKind::NotAvailable);
    number(&mut workbook, "=MATCH(20,J1:J3,0)", 3.0);
    number(
        &mut workbook,
        "=INDEX(D1:F5,MATCH(\"Bob\",E1:E5,0),MATCH(\"score\",D1:F1,0))",
        80.0,
    );
    number(&mut workbook, "=MATCH(4,D2:D5,1)", 3.0);
    number(&mut workbook, "=MATCH(4,D2:D5)", 3.0);
}

#[test]
fn exact_lookups_read_wildcards() {
    let mut workbook = table();
    number(&mut workbook, "=VLOOKUP(\"b*\",E2:F5,2,FALSE)", 80.0);
    number(&mut workbook, "=VLOOKUP(\"?an\",E2:F5,2,FALSE)", 60.0);
    number(&mut workbook, "=MATCH(\"c*\",E2:E5,0)", 3.0);
    number(&mut workbook, "=HLOOKUP(\"sc*\",D1:F5,2,FALSE)", 90.0);
}

#[test]
fn a_lookup_passes_on_an_error_in_its_value() {
    let mut workbook = table();
    error(
        &mut workbook,
        "=VLOOKUP(1/0,D2:F5,2,FALSE)",
        ErrorKind::Div0,
    );
    error(&mut workbook, "=MATCH(1/0,D2:D5,0)", ErrorKind::Div0);
}

#[test]
fn index_with_row_or_column_zero_is_the_whole_column_or_row() {
    let mut workbook = table();
    number(&mut workbook, "=SUM(INDEX(D2:F5,0,3))", 300.0);
    number(&mut workbook, "=SUM(INDEX(D2:F5,2,0))", 82.0);
    number(&mut workbook, "=INDEX(D2:F5,2,3)", 80.0);
    number(&mut workbook, "=INDEX(D2:D5,3)", 3.0);
    error(&mut workbook, "=INDEX(D2:F5,5,1)", ErrorKind::Ref);
}

#[test]
fn functions_that_answer_a_reference_can_end_a_range() {
    let mut workbook = table();
    number(&mut workbook, "=SUM(D2:INDEX(D2:D5,3))", 6.0);
    number(&mut workbook, "=SUM(XLOOKUP(2,D2:D5,F2:F5):F5)", 210.0);
    number(&mut workbook, "=SUM(CHOOSE(2,D2:D5,F2:F5))", 300.0);
    number(&mut workbook, "=XLOOKUP(2,D2:D5,F2:F5)", 80.0);
    for formula in ["SUM(D2:INDEX(D2:D5,3))", "SUM(XLOOKUP(2,D2:D5,F2:F5):F5)"] {
        assert_eq!(print_formula(&parse_formula(formula).unwrap()), formula);
    }
    assert!(parse_formula("SUM(1:A1)").is_err());
}

#[test]
fn address_writes_r1c1_and_quotes_sheet_names() {
    let mut workbook = book(&[]);
    text(&mut workbook, "=ADDRESS(2,3,1,FALSE)", "R2C3");
    text(&mut workbook, "=ADDRESS(2,3,4,FALSE)", "R[2]C[3]");
    text(
        &mut workbook,
        "=ADDRESS(1,1,1,TRUE,\"My Sheet\")",
        "'My Sheet'!$A$1",
    );
    text(&mut workbook, "=ADDRESS(1,1,1,TRUE,\"Data\")", "Data!$A$1");
}

#[test]
fn reference_operators_intersect_join_and_cross_sheets() {
    let mut workbook = table();
    let data = workbook.add_sheet("Data").unwrap();
    put(&mut workbook, data, &[("A1", "10")]);
    put(&mut workbook, 0, &[("A1", "5")]);
    number(&mut workbook, "=SUM(F2:F3 F3:F4)", 80.0);
    error(&mut workbook, "=SUM(F2 F3)", ErrorKind::Null);
    number(&mut workbook, "=AREAS((D1:E2,F3))", 2.0);
    number(&mut workbook, "=SUM((D2:D3,F2))", 93.0);
    let first = workbook.sheets()[0].name.clone();
    number(&mut workbook, &format!("=SUM({first}:Data!A1)"), 15.0);
    for formula in [
        "SUM(B2:B3 B3:B4)",
        "AREAS((D1:E2,F3))",
        "SUM(Foglio1:Data!A1:B2)",
    ] {
        assert_eq!(print_formula(&parse_formula(formula).unwrap()), formula);
    }
}

#[test]
fn spilled_ranges_and_implicit_intersection() {
    let mut workbook = book(&[("A1", "3"), ("A2", "1"), ("A3", "2"), ("A4", "1")]);
    put(&mut workbook, 0, &[("D1", "=SEQUENCE(3)")]);
    number(&mut workbook, "=SUM(D1#)", 6.0);
    number(&mut workbook, "=ROWS(D1#)", 3.0);
    // `@` picks the cell on the formula's own row, and finds none outside the range.
    same(&mut workbook, "=@A1:A4", &Value::Error(ErrorKind::Value));
    assert_eq!(value_at(&mut workbook, "B2", "=@A1:A4"), Value::Number(1.0));
    for formula in ["SUM(D1#)", "@A1:A4"] {
        assert_eq!(print_formula(&parse_formula(formula).unwrap()), formula);
    }
    // A file stores them as the functions Excel names them by.
    put(&mut workbook, 0, &[("F1", "=SUM(D1#)"), ("F2", "=@A1:A4")]);
    let bytes = write_xlsx(&workbook).unwrap();
    let read = read_spreadsheet(
        &bytes,
        Some("book.xlsx"),
        &Limits::default(),
        Locale::English,
    )
    .unwrap();
    let formula = |address: &str| {
        read.sheets()[0]
            .cell(cell(address))
            .map(|content| content.input.text())
    };
    assert_eq!(formula("F1").as_deref(), Some("=SUM(D1#)"));
    assert_eq!(formula("F2").as_deref(), Some("=@A1:A4"));
    assert_eq!(read.value(0, cell("F1")), Value::Number(6.0));
}

#[test]
fn functions_of_single_values_work_value_by_value_over_arrays() {
    let mut workbook = book(&[
        ("A1", "3"),
        ("A2", "1"),
        ("A3", "=1/0"),
        ("A4", "x"),
        ("B1", "ab"),
        ("B2", "abc"),
        ("B3", "a"),
    ]);
    number(&mut workbook, "=SUM(IF(A1:A2>1,A1:A2,0))", 3.0);
    number(&mut workbook, "=SUMPRODUCT(--ISERROR(A1:A4))", 1.0);
    number(&mut workbook, "=SUMPRODUCT(--ISNUMBER(A1:A4))", 2.0);
    number(&mut workbook, "=SUMPRODUCT(--ISTEXT(A1:A4))", 1.0);
    number(&mut workbook, "=SUM(LEN(B1:B3))", 6.0);
    number(&mut workbook, "=SUMPRODUCT(LEN(B1:B3))", 6.0);
    number(&mut workbook, "=SUM(IFERROR(A1:A3,10))", 14.0);
    number(&mut workbook, "=MAX(IF(B1:B3=\"abc\",2,0))", 2.0);
    number(&mut workbook, "=SUMPRODUCT(--(LEFT(B1:B3,2)=\"ab\"))", 2.0);
    number(&mut workbook, "=SUM(ABS({-1,-2}))", 3.0);
    // A condition of one value still computes only the branch it takes.
    number(&mut workbook, "=IF(TRUE,1,1/0)", 1.0);
    number(&mut workbook, "=SUM(IF(TRUE,A1:A2))", 4.0);
    // A cell of the sheet spills the values.
    put(&mut workbook, 0, &[("D1", "=LEN(B1:B3)")]);
    assert_eq!(workbook.value(0, cell("D3")), Value::Number(1.0));
}

#[test]
fn date_functions_read_the_serials_before_march_1900() {
    let mut workbook = book(&[]);
    number(&mut workbook, "=DATE(1900,1,1)", 1.0);
    number(&mut workbook, "=DATE(1900,2,28)", 59.0);
    number(&mut workbook, "=DATE(1900,3,1)", 61.0);
    number(&mut workbook, "=YEAR(1)", 1900.0);
    number(&mut workbook, "=DAY(59)", 28.0);
    number(&mut workbook, "=DAY(60)", 29.0);
    number(&mut workbook, "=MONTH(60)", 2.0);
    number(&mut workbook, "=DAY(61)", 1.0);
    number(&mut workbook, "=YEAR(0)", 1900.0);
    number(&mut workbook, "=DAY(0)", 0.0);
    error(&mut workbook, "=DAY(-1)", ErrorKind::Num);
}

#[test]
fn date_functions_read_dates_written_as_text() {
    let mut workbook = book(&[("C3", "'2024-01-31"), ("C2", "x")]);
    number(&mut workbook, "=YEAR(\"2024-01-31\")", 2024.0);
    number(&mut workbook, "=MONTH(\"2024-01-31\")", 1.0);
    number(&mut workbook, "=EDATE(\"2024-01-31\",1)", 45351.0);
    number(&mut workbook, "=YEAR(C3)", 2024.0);
    number(&mut workbook, "=C3+1", 45323.0);
    error(&mut workbook, "=YEAR(C2)", ErrorKind::Value);
    number(&mut workbook, "=TIMEVALUE(\"6:00 PM\")", 0.75);
    number(&mut workbook, "=TIMEVALUE(\"12:00 AM\")", 0.0);
    number(&mut workbook, "=TIMEVALUE(\"18:00\")", 0.75);
}

#[test]
fn text_reads_as_a_number_as_value_reads_it() {
    let mut workbook = book(&[]);
    number(&mut workbook, "=\"50%\"*2", 1.0);
    number(&mut workbook, "=VALUE(\"(3)\")", -3.0);
    number(&mut workbook, "=\"(3)\"+0", -3.0);
    number(&mut workbook, "=VALUE(\"$12\")", 12.0);
    number(&mut workbook, "=\"2.5\"*2", 5.0);
    error(&mut workbook, "=\"x\"*2", ErrorKind::Value);
    error(&mut workbook, "=\"inf\"*2", ErrorKind::Value);
}

#[test]
fn subtotal_leaves_out_the_rows_a_filter_hides() {
    let mut workbook = book(&[
        ("A1", "k"),
        ("A2", "a"),
        ("A3", "b"),
        ("A4", "a"),
        ("B2", "1"),
        ("B3", "2"),
        ("B4", "4"),
        ("D1", "=SUBTOTAL(9,B2:B4)"),
        ("E1", "=SUBTOTAL(109,B2:B4)"),
    ]);
    workbook
        .set_auto_filter(0, Some((cell("A1"), cell("B4"))))
        .unwrap();
    workbook
        .set_filter_column(0, 0, Some(vec!["a".to_owned()]))
        .unwrap();
    assert_eq!(workbook.value(0, cell("D1")), Value::Number(5.0));
    assert_eq!(workbook.value(0, cell("E1")), Value::Number(5.0));
    workbook.set_filter_column(0, 0, None).unwrap();
    assert_eq!(workbook.value(0, cell("D1")), Value::Number(7.0));
}

#[test]
fn subtotal_from_101_leaves_out_the_rows_hidden_by_hand() {
    let mut workbook = book(&[
        ("A2", "1"),
        ("A3", "2"),
        ("A4", "4"),
        ("A5", "=SUBTOTAL(9,A2:A3)"),
        ("B1", "=SUBTOTAL(109,A2:A5)"),
        ("C1", "=SUBTOTAL(9,A2:A5)"),
    ]);
    workbook.set_rows_hidden(0, 1, 1, true).unwrap();
    // A SUBTOTAL inside the range is left out, so its rows are not counted twice.
    assert_eq!(workbook.value(0, cell("B1")), Value::Number(6.0));
    assert_eq!(workbook.value(0, cell("C1")), Value::Number(7.0));
    workbook.set_rows_hidden(0, 1, 1, false).unwrap();
    assert_eq!(workbook.value(0, cell("B1")), Value::Number(7.0));
}
