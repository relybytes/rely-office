// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Regression tests of the structural edits of a workbook, checked against what Excel
//! documents: the fill handle, sorting, copying ranges, conditional formats that follow deleted
//! rows, and duplicated sheets.

use rely_office_sheet::{
    CellRange, CellRef, ChartPlacement, ChartSeriesSpec, ChartSpec, ChartType, Condition,
    ConditionalFormat, ConditionalRule, DifferentialLook, Locale, NumberFormat, SortKey, Value,
    Workbook, print_formula,
};

fn c(address: &str) -> CellRef {
    CellRef::parse(address).unwrap()
}

fn r(range: &str) -> (CellRef, CellRef) {
    let (start, end) = range.split_once(':').unwrap_or((range, range));
    (c(start), c(end))
}

fn cr(range: &str) -> CellRange {
    CellRange::parse(range).unwrap()
}

/// A workbook whose first sheet is named `Sheet1` (a new one is named `Foglio1`).
fn book(inputs: &[(&str, &str)]) -> Workbook {
    let mut workbook = Workbook::new();
    workbook.rename_sheet(0, "Sheet1").unwrap();
    put(&mut workbook, 0, inputs);
    workbook
}

fn put(workbook: &mut Workbook, sheet: usize, inputs: &[(&str, &str)]) {
    let inputs: Vec<(CellRef, String)> = inputs
        .iter()
        .map(|(address, typed)| (c(address), (*typed).to_owned()))
        .collect();
    workbook
        .set_inputs(sheet, &inputs, Locale::English)
        .unwrap();
}

fn input(workbook: &Workbook, sheet: usize, address: &str) -> String {
    workbook.sheets()[sheet]
        .cell(c(address))
        .map_or_else(String::new, |cell| cell.input.text())
}

fn shown(workbook: &Workbook, sheet: usize, address: &str) -> String {
    workbook.display(sheet, c(address), Locale::English)
}

fn column(workbook: &Workbook, addresses: &[&str]) -> Vec<String> {
    addresses
        .iter()
        .map(|address| shown(workbook, 0, address))
        .collect()
}

fn fill(workbook: &mut Workbook, source: &str, target: &str) {
    workbook.fill_range(0, r(source), r(target)).unwrap();
}

fn key(column: u32) -> SortKey {
    SortKey {
        column,
        descending: false,
    }
}

fn shaded(ranges: &str, condition: Condition) -> ConditionalFormat {
    ConditionalFormat {
        ranges: vec![cr(ranges)],
        rules: vec![ConditionalRule {
            condition,
            look: Some(DifferentialLook {
                fill: Some("0000AA".to_owned()),
                ..DifferentialLook::default()
            }),
            priority: 1,
            stop_if_true: false,
        }],
    }
}

fn fill_colour(workbook: &Workbook, address: &str) -> Option<String> {
    workbook
        .conditional_looks(0)
        .get(&c(address))
        .and_then(|look| look.fill.clone())
}

// The fill handle

#[test]
fn fill_two_english_month_abbreviations_continue_the_series() {
    // Excel: Jan, Feb goes on with Mar, Apr; Jan, Apr with Jul, Oct (its documented example).
    let mut workbook = book(&[("A1", "Jan"), ("A2", "Feb"), ("B1", "Jan"), ("B2", "Apr")]);
    fill(&mut workbook, "A1:B2", "A1:B4");
    assert_eq!(column(&workbook, &["A3", "A4"]), ["Mar", "Apr"]);
    assert_eq!(column(&workbook, &["B3", "B4"]), ["Jul", "Oct"]);
}

#[test]
fn fill_two_dates_on_the_first_of_months_steps_by_months() {
    // Excel's documented example: 1-Jan, 1-Mar goes on with 1-May, 1-Jul.
    let mut workbook = book(&[("A1", "46023"), ("A2", "46082")]);
    workbook.set_format(0, c("A1"), NumberFormat::Date).unwrap();
    workbook.set_format(0, c("A2"), NumberFormat::Date).unwrap();
    fill(&mut workbook, "A1:A2", "A1:A4");
    assert_eq!(workbook.value(0, c("A3")), Value::Number(46143.0));
    assert_eq!(workbook.value(0, c("A4")), Value::Number(46204.0));
}

#[test]
fn fill_month_ends_stay_on_the_last_day_of_shorter_months() {
    // 31-Jan-2026, 31-Mar-2026 go on with 31-May, 31-Jul and 30-Sep, as EDATE counts them.
    let mut workbook = book(&[("A1", "46053"), ("A2", "46112")]);
    workbook.set_format(0, c("A1"), NumberFormat::Date).unwrap();
    workbook.set_format(0, c("A2"), NumberFormat::Date).unwrap();
    fill(&mut workbook, "A1:A2", "A1:A5");
    assert_eq!(workbook.value(0, c("A3")), Value::Number(46173.0));
    assert_eq!(workbook.value(0, c("A5")), Value::Number(46295.0));
}

#[test]
fn fill_two_dates_a_week_apart_still_steps_a_week() {
    let mut workbook = book(&[("A1", "46023"), ("A2", "46030")]);
    workbook.set_format(0, c("A1"), NumberFormat::Date).unwrap();
    workbook.set_format(0, c("A2"), NumberFormat::Date).unwrap();
    fill(&mut workbook, "A1:A2", "A1:A4");
    assert_eq!(workbook.value(0, c("A3")), Value::Number(46037.0));
}

#[test]
fn fill_quarters_wrap_after_the_fourth() {
    // Excel's documented example: Qtr3 goes on with Qtr4, Qtr1, Qtr2 (and Q3 likewise).
    let mut workbook = book(&[("A1", "Q3"), ("B1", "Qtr3"), ("C1", "Item 3")]);
    fill(&mut workbook, "A1:C1", "A1:C4");
    assert_eq!(column(&workbook, &["A2", "A3", "A4"]), ["Q4", "Q1", "Q2"]);
    assert_eq!(
        column(&workbook, &["B2", "B3", "B4"]),
        ["Qtr4", "Qtr1", "Qtr2"]
    );
    assert_eq!(
        column(&workbook, &["C2", "C3", "C4"]),
        ["Item 4", "Item 5", "Item 6"]
    );
}

#[test]
fn fill_ordinals_keep_their_suffix_right() {
    // Excel's documented example: 1st Period goes on with 2nd Period, 3rd Period.
    let mut workbook = book(&[("A1", "1st Period"), ("B1", "10TH")]);
    fill(&mut workbook, "A1:B1", "A1:B4");
    assert_eq!(
        column(&workbook, &["A2", "A3", "A4"]),
        ["2nd Period", "3rd Period", "4th Period"]
    );
    assert_eq!(
        column(&workbook, &["B2", "B3", "B4"]),
        ["11TH", "12TH", "13TH"]
    );
}

// Sort

#[test]
fn sort_text_puts_accented_letters_with_their_base_letter() {
    // Excel and LibreOffice collate è with e, not after z.
    let mut workbook = book(&[
        ("A1", "zebra"),
        ("A2", "èlite"),
        ("A3", "abete"),
        ("A4", "Elena"),
        ("A5", "falco"),
    ]);
    workbook
        .sort_range(0, r("A1:A5"), &[key(0)], false)
        .unwrap();
    assert_eq!(
        column(&workbook, &["A1", "A2", "A3", "A4", "A5"]),
        ["abete", "Elena", "èlite", "falco", "zebra"]
    );
}

#[test]
fn sort_refuses_a_range_with_merged_cells() {
    // Excel: "To do this, all the merged cells need to be the same size."
    let mut workbook = book(&[("A1", "3"), ("A2", "1"), ("A3", "2")]);
    workbook.merge_cells(0, r("B1:B2")).unwrap();
    let before = workbook.clone();
    assert!(
        workbook
            .sort_range(0, r("A1:B3"), &[key(0)], false)
            .is_err()
    );
    assert_eq!(workbook, before);
}

#[test]
fn sort_moves_notes_with_their_rows() {
    let mut workbook = book(&[("A1", "2"), ("A2", "1")]);
    workbook.set_comment(0, c("A1"), "due", "Ada").unwrap();
    workbook
        .sort_range(0, r("A1:A2"), &[key(0)], false)
        .unwrap();
    assert!(workbook.sheets()[0].comment(c("A2")).is_some());
    assert!(workbook.sheets()[0].comment(c("A1")).is_none());
}

// Copying ranges

#[test]
fn copy_range_brings_the_merges_of_its_source() {
    // Excel pastes merged cells merged, and the paste undoes the merges it lands on.
    let mut workbook = book(&[("A1", "title")]);
    workbook.merge_cells(0, r("A1:B1")).unwrap();
    workbook.merge_cells(0, r("A5:A6")).unwrap();
    workbook.copy_range(0, r("A1:B1"), 0, c("A5")).unwrap();
    assert_eq!(shown(&workbook, 0, "A5"), "title");
    assert_eq!(workbook.merges(0), [cr("A1:B1"), cr("A5:B5")]);
}

// Conditional formats

#[test]
fn deleting_the_first_row_of_a_conditional_format_keeps_its_relative_rule() {
    // A rule's relative references count from the first cell of its range, as Excel keeps
    // them: deleting that row keeps the rule reading "this cell".
    let mut workbook = book(&[("A1", "1"), ("A2", "9"), ("A3", "2")]);
    workbook
        .set_conditional_formats(
            0,
            vec![shaded(
                "A1:A3",
                Condition::Expression {
                    formula: "A1>5".to_owned(),
                },
            )],
        )
        .unwrap();
    workbook.delete_rows(0, 0, 1).unwrap();
    let format = &workbook.sheets()[0].conditional_formats()[0];
    assert_eq!(format.ranges, [cr("A1:A2")]);
    assert_eq!(
        format.rules[0].condition,
        Condition::Expression {
            formula: "A1>5".to_owned()
        }
    );
    assert_eq!(fill_colour(&workbook, "A1"), Some("0000AA".to_owned()));
    assert_eq!(fill_colour(&workbook, "A2"), None);
}

#[test]
fn a_blanks_rule_shades_blank_cells_past_the_used_area() {
    let mut workbook = book(&[("A1", "1"), ("A10", "2")]);
    workbook
        .set_conditional_formats(0, vec![shaded("C1:C10", Condition::Blanks { blank: true })])
        .unwrap();
    assert_eq!(fill_colour(&workbook, "C5"), Some("0000AA".to_owned()));
    assert_eq!(fill_colour(&workbook, "C11"), None);
}

// Duplicating a sheet

fn chart(categories: &str, values: &str) -> ChartSpec {
    ChartSpec {
        chart_type: ChartType::Column,
        stacked: false,
        title: None,
        legend: true,
        categories: Some(categories.to_owned()),
        series: vec![ChartSeriesSpec {
            name: None,
            values: values.to_owned(),
        }],
    }
}

#[test]
fn duplicate_sheet_points_its_self_references_at_the_copy() {
    // Excel: a formula of Sheet1 reading Sheet1!B1 reads the copy's B1 on the copy.
    let mut workbook = book(&[("A1", "=Sheet1!B1"), ("B1", "1")]);
    workbook.add_sheet("Due").unwrap();
    put(&mut workbook, 1, &[("A1", "=Sheet1!B1")]);
    workbook.duplicate_sheet(0, "Copia").unwrap();
    put(&mut workbook, 1, &[("B1", "2")]);
    assert_eq!(input(&workbook, 1, "A1"), "=Copia!B1");
    assert_eq!(shown(&workbook, 1, "A1"), "2");
    // The original and the other sheets keep reading the original.
    assert_eq!(shown(&workbook, 0, "A1"), "1");
    assert_eq!(input(&workbook, 2, "A1"), "=Sheet1!B1");
}

#[test]
fn duplicate_sheet_charts_read_the_copy() {
    let mut workbook = book(&[("A1", "a"), ("B1", "1")]);
    let placement = ChartPlacement {
        row: 10,
        column: 5,
        offset_emu: (0, 0),
        width_emu: 3_000_000,
        height_emu: 2_000_000,
    };
    workbook
        .add_chart(0, &chart("Sheet1!$A$1:$A$1", "Sheet1!$B$1:$B$1"), placement)
        .unwrap();
    workbook.duplicate_sheet(0, "Copia").unwrap();
    let copied = workbook.charts(1)[0].spec.clone().unwrap();
    assert_eq!(copied.series[0].values, "Copia!$B$1:$B$1");
    let original = workbook.charts(0)[0].spec.clone().unwrap();
    assert_eq!(original.series[0].values, "Sheet1!$B$1:$B$1");
}

#[test]
fn duplicate_sheet_copies_local_names_pointing_at_the_copy() {
    let mut workbook = book(&[("A1", "1")]);
    workbook
        .set_defined_name("Base", Some(0), "=Sheet1!$A$1", Locale::English)
        .unwrap();
    workbook.duplicate_sheet(0, "Copia").unwrap();
    let scoped = |sheet: usize| {
        workbook
            .defined_names()
            .iter()
            .filter(|defined| defined.sheet == Some(sheet))
            .map(|defined| print_formula(&defined.expression))
            .collect::<Vec<_>>()
    };
    assert_eq!(scoped(1), ["Copia!$A$1"]);
    assert_eq!(scoped(0), ["Sheet1!$A$1"]);
}
