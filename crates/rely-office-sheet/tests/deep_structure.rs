// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Deep behavioural tests of the structural edits of a workbook, checked against what Excel
//! documents: inserting and deleting rows and columns, copying and moving ranges, the fill
//! handle, sorting, the filter, merges, freezing, hiding, and the sheet tab operations.

use rely_office_sheet::{
    CellRange, CellRef, ChartPlacement, ChartSeriesSpec, ChartSpec, ChartType, ComparisonOperator,
    Condition, ConditionalFormat, ConditionalRule, DataValidation, EditError, EditHistory,
    ErrorStyle, Locale, NumberFormat, SortKey, StylePatch, ValidationKind, Value, Workbook,
    print_formula,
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
fn fresh() -> Workbook {
    let mut workbook = Workbook::new();
    workbook.rename_sheet(0, "Sheet1").unwrap();
    workbook
}

fn book(inputs: &[(&str, &str)]) -> Workbook {
    let mut workbook = fresh();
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

/// The input of a cell as stored: a formula with its `=`.
fn input(workbook: &Workbook, sheet: usize, address: &str) -> String {
    workbook.sheets()[sheet]
        .cell(c(address))
        .map_or_else(String::new, |cell| cell.input.text())
}

fn shown(workbook: &Workbook, sheet: usize, address: &str) -> String {
    workbook.display(sheet, c(address), Locale::English)
}

fn column(workbook: &Workbook, sheet: usize, addresses: &[&str]) -> Vec<String> {
    addresses
        .iter()
        .map(|address| shown(workbook, sheet, address))
        .collect()
}

fn fill(workbook: &mut Workbook, source: &str, target: &str) {
    workbook.fill_range(0, r(source), r(target)).unwrap();
}

fn validation(ranges: &str, kind: ValidationKind, formulas: &[&str]) -> DataValidation {
    DataValidation {
        ranges: vec![cr(ranges)],
        kind,
        operator: ComparisonOperator::Between,
        formulas: formulas
            .iter()
            .map(|formula| (*formula).to_owned())
            .collect(),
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

fn expression_format(ranges: &str, formula: &str) -> ConditionalFormat {
    ConditionalFormat {
        ranges: vec![cr(ranges)],
        rules: vec![ConditionalRule {
            condition: Condition::Expression {
                formula: formula.to_owned(),
            },
            look: None,
            priority: 1,
            stop_if_true: false,
        }],
    }
}

fn rule_formula(workbook: &Workbook, sheet: usize) -> String {
    match &workbook.sheets()[sheet].conditional_formats()[0].rules[0].condition {
        Condition::Expression { formula } => formula.clone(),
        other => panic!("not an expression rule: {other:?}"),
    }
}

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

fn placement() -> ChartPlacement {
    ChartPlacement {
        row: 10,
        column: 5,
        offset_emu: (0, 0),
        width_emu: 3_000_000,
        height_emu: 2_000_000,
    }
}

fn hidden_row(workbook: &Workbook, sheet: usize, row: u32) -> bool {
    workbook.sheets()[sheet].row_heights.get(&row) == Some(&0.0)
}

// ---------------------------------------------------------------------------------------------
// Inserting and deleting rows and columns
// ---------------------------------------------------------------------------------------------

fn numbers_one_to_five() -> Workbook {
    book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("A4", "4"),
        ("A5", "5"),
        ("B1", "=SUM(A1:A5)"),
        ("C1", "=A3"),
        ("D1", "=$A$4"),
        ("E1", "=A$2+$A2"),
    ])
}

#[test]
fn insert_rows_inside_a_range_grows_it_and_moves_single_references() {
    let mut workbook = numbers_one_to_five();
    workbook.insert_rows(0, 2, 2).unwrap();
    assert_eq!(input(&workbook, 0, "B1"), "=SUM(A1:A7)");
    assert_eq!(input(&workbook, 0, "C1"), "=A5");
    assert_eq!(input(&workbook, 0, "D1"), "=$A$6");
    assert_eq!(input(&workbook, 0, "E1"), "=A$2+$A2");
    assert_eq!(shown(&workbook, 0, "B1"), "15");
    assert_eq!(shown(&workbook, 0, "C1"), "3");
    assert_eq!(shown(&workbook, 0, "D1"), "4");
    assert_eq!(input(&workbook, 0, "A3"), "");
    assert_eq!(input(&workbook, 0, "A5"), "3");
}

#[test]
fn insert_rows_above_everything_moves_formulas_with_their_cells() {
    let mut workbook = numbers_one_to_five();
    workbook.insert_rows(0, 0, 1).unwrap();
    assert_eq!(input(&workbook, 0, "B2"), "=SUM(A2:A6)");
    assert_eq!(input(&workbook, 0, "C2"), "=A4");
    assert_eq!(input(&workbook, 0, "D2"), "=$A$5");
    assert_eq!(input(&workbook, 0, "E2"), "=A$3+$A3");
    assert_eq!(shown(&workbook, 0, "B2"), "15");
    assert_eq!(shown(&workbook, 0, "E2"), "4");
    assert_eq!(input(&workbook, 0, "B1"), "");
}

#[test]
fn insert_rows_just_below_a_range_leaves_it() {
    let mut workbook = numbers_one_to_five();
    workbook.insert_rows(0, 5, 3).unwrap();
    assert_eq!(input(&workbook, 0, "B1"), "=SUM(A1:A5)");
    // At the first row of the range, the range moves down whole.
    let mut workbook = book(&[("A3", "1"), ("A4", "2"), ("B1", "=SUM(A3:A4)")]);
    workbook.insert_rows(0, 2, 1).unwrap();
    assert_eq!(input(&workbook, 0, "B1"), "=SUM(A4:A5)");
    assert_eq!(shown(&workbook, 0, "B1"), "3");
}

#[test]
fn insert_rows_with_zero_count_changes_nothing() {
    let mut workbook = numbers_one_to_five();
    workbook.insert_rows(0, 1, 0).unwrap();
    assert_eq!(input(&workbook, 0, "B1"), "=SUM(A1:A5)");
    assert_eq!(input(&workbook, 0, "A2"), "2");
}

#[test]
fn insert_rows_refuses_to_push_content_off_the_grid() {
    let mut workbook = book(&[("A1048576", "end")]);
    assert_eq!(workbook.insert_rows(0, 0, 1), Err(EditError::OutOfBounds));
    assert_eq!(input(&workbook, 0, "A1048576"), "end");
}

#[test]
fn delete_rows_shrinks_ranges_and_breaks_single_references() {
    let mut workbook = numbers_one_to_five();
    workbook.delete_rows(0, 1, 2).unwrap();
    assert_eq!(input(&workbook, 0, "B1"), "=SUM(A1:A3)");
    assert_eq!(shown(&workbook, 0, "B1"), "10");
    assert_eq!(input(&workbook, 0, "C1"), "=#REF!");
    assert_eq!(
        workbook.value(0, c("C1")),
        Value::Error(rely_office_sheet::ErrorKind::Ref)
    );
    assert_eq!(input(&workbook, 0, "D1"), "=$A$2");
    assert_eq!(shown(&workbook, 0, "D1"), "4");
}

#[test]
fn delete_rows_taking_a_whole_range_breaks_it() {
    let mut workbook = book(&[("A2", "1"), ("A3", "2"), ("B1", "=SUM(A2:A3)")]);
    workbook.delete_rows(0, 1, 2).unwrap();
    assert!(input(&workbook, 0, "B1").contains("#REF!"));
    assert_eq!(shown(&workbook, 0, "B1"), "#REF!");
}

#[test]
fn delete_rows_at_the_start_or_end_of_a_range() {
    let mut workbook = book(&[
        ("A2", "1"),
        ("A3", "2"),
        ("A4", "3"),
        ("A5", "4"),
        ("B1", "=SUM(A2:A5)"),
    ]);
    workbook.delete_rows(0, 1, 1).unwrap();
    assert_eq!(input(&workbook, 0, "B1"), "=SUM(A2:A4)");
    assert_eq!(shown(&workbook, 0, "B1"), "9");
    workbook.delete_rows(0, 3, 5).unwrap();
    assert_eq!(shown(&workbook, 0, "B1"), "5");
}

#[test]
fn delete_rows_moves_a_formula_up_with_its_cell() {
    let mut workbook = book(&[("A1", "1"), ("A10", "=A1*2"), ("A11", "=A10+1")]);
    workbook.delete_rows(0, 3, 2).unwrap();
    assert_eq!(input(&workbook, 0, "A8"), "=A1*2");
    assert_eq!(input(&workbook, 0, "A9"), "=A8+1");
    assert_eq!(shown(&workbook, 0, "A9"), "3");
}

#[test]
fn insert_and_delete_columns_follow_references() {
    let mut workbook = book(&[
        ("A1", "1"),
        ("B1", "2"),
        ("C1", "3"),
        ("A2", "=SUM(A1:C1)"),
        ("B2", "=B1"),
        ("C2", "=$C$1"),
    ]);
    workbook.insert_columns(0, 1, 1).unwrap();
    assert_eq!(input(&workbook, 0, "A2"), "=SUM(A1:D1)");
    assert_eq!(input(&workbook, 0, "C2"), "=C1");
    assert_eq!(input(&workbook, 0, "D2"), "=$D$1");
    assert_eq!(shown(&workbook, 0, "A2"), "6");
    workbook.delete_columns(0, 2, 1).unwrap();
    assert_eq!(input(&workbook, 0, "A2"), "=SUM(A1:C1)");
    assert_eq!(shown(&workbook, 0, "A2"), "4");
    // C2 (=C1) went with column C; D2 (=$D$1) moved to C2 and follows D1 to C1.
    assert_eq!(input(&workbook, 0, "C2"), "=$C$1");
}

#[test]
fn whole_column_references_ignore_rows_and_follow_columns() {
    let mut workbook = book(&[("A1", "1"), ("A2", "2"), ("C1", "=SUM(A:A)")]);
    workbook.insert_rows(0, 0, 3).unwrap();
    assert_eq!(input(&workbook, 0, "C4"), "=SUM(A:A)");
    assert_eq!(shown(&workbook, 0, "C4"), "3");
    workbook.insert_columns(0, 0, 1).unwrap();
    assert_eq!(input(&workbook, 0, "D4"), "=SUM(B:B)");
    assert_eq!(shown(&workbook, 0, "D4"), "3");
}

#[test]
fn row_edits_reach_formulas_on_other_sheets_and_only_for_that_sheet() {
    let mut workbook = book(&[("A3", "30")]);
    workbook.add_sheet("Due").unwrap();
    put(
        &mut workbook,
        1,
        &[
            ("A3", "7"),
            ("B1", "=Sheet1!A3"),
            ("B2", "=A3"),
            ("B3", "=SUM(Sheet1!A1:A5)"),
        ],
    );
    workbook.insert_rows(0, 0, 2).unwrap();
    assert_eq!(input(&workbook, 1, "B1"), "=Sheet1!A5");
    assert_eq!(input(&workbook, 1, "B2"), "=A3");
    assert_eq!(input(&workbook, 1, "B3"), "=SUM(Sheet1!A3:A7)");
    assert_eq!(shown(&workbook, 1, "B1"), "30");
    assert_eq!(shown(&workbook, 1, "B2"), "7");
    workbook.delete_rows(0, 4, 1).unwrap();
    assert_eq!(input(&workbook, 1, "B1"), "=#REF!");
    assert_eq!(input(&workbook, 1, "B3"), "=SUM(Sheet1!A3:A6)");
}

#[test]
fn row_edits_move_defined_names() {
    let mut workbook = numbers_one_to_five();
    workbook
        .set_defined_name("Totale", None, "=Sheet1!$A$1:$A$5", Locale::English)
        .unwrap();
    put(&mut workbook, 0, &[("F10", "=SUM(Totale)")]);
    workbook.insert_rows(0, 2, 1).unwrap();
    let defined = &workbook.defined_names()[0];
    assert_eq!(print_formula(&defined.expression), "Sheet1!$A$1:$A$6");
    assert_eq!(shown(&workbook, 0, "F11"), "15");
    workbook.delete_rows(0, 0, 1).unwrap();
    let defined = &workbook.defined_names()[0];
    assert_eq!(print_formula(&defined.expression), "Sheet1!$A$1:$A$5");
    assert_eq!(shown(&workbook, 0, "F10"), "14");
}

#[test]
fn row_edits_move_merges() {
    let mut workbook = fresh();
    workbook.merge_cells(0, r("A2:B3")).unwrap();
    workbook.insert_rows(0, 0, 1).unwrap();
    assert_eq!(workbook.merges(0), &[cr("A3:B4")]);
    workbook.insert_rows(0, 3, 2).unwrap();
    assert_eq!(workbook.merges(0), &[cr("A3:B6")]);
    workbook.delete_rows(0, 3, 2).unwrap();
    assert_eq!(workbook.merges(0), &[cr("A3:B4")]);
    workbook.insert_columns(0, 1, 1).unwrap();
    assert_eq!(workbook.merges(0), &[cr("A3:C4")]);
    workbook.delete_columns(0, 0, 3).unwrap();
    assert!(workbook.merges(0).is_empty());
}

#[test]
fn row_edits_move_validations_and_conditional_format_ranges() {
    let mut workbook = fresh();
    workbook
        .set_validations(
            0,
            vec![validation("B2:B10", ValidationKind::Whole, &["1", "9"])],
        )
        .unwrap();
    workbook
        .set_conditional_formats(0, vec![expression_format("C2:C10", "$C2>5")])
        .unwrap();
    workbook.insert_rows(0, 0, 2).unwrap();
    assert_eq!(
        workbook.sheets()[0].validations()[0].ranges,
        vec![cr("B4:B12")]
    );
    assert_eq!(
        workbook.sheets()[0].conditional_formats()[0].ranges,
        vec![cr("C4:C12")]
    );
    assert_eq!(rule_formula(&workbook, 0), "$C4>5");
    workbook.delete_rows(0, 5, 3).unwrap();
    assert_eq!(
        workbook.sheets()[0].validations()[0].ranges,
        vec![cr("B4:B9")]
    );
    assert_eq!(
        workbook.sheets()[0].conditional_formats()[0].ranges,
        vec![cr("C4:C9")]
    );
    workbook.insert_columns(0, 0, 1).unwrap();
    assert_eq!(
        workbook.sheets()[0].validations()[0].ranges,
        vec![cr("C4:C9")]
    );
    assert_eq!(rule_formula(&workbook, 0), "$D4>5");
    workbook.delete_rows(0, 0, 20).unwrap();
    assert!(workbook.sheets()[0].validations().is_empty());
    assert!(workbook.sheets()[0].conditional_formats().is_empty());
}

#[test]
fn deleting_the_first_row_of_a_conditional_format_keeps_its_relative_rule() {
    // A rule's relative references count from the top-left cell of its range, as Excel
    // stores them: deleting that row keeps the rule meaning "this cell".
    let mut workbook = book(&[("A1", "1"), ("A2", "9"), ("A3", "2")]);
    workbook
        .set_conditional_formats(0, vec![expression_format("A1:A3", "A1>5")])
        .unwrap();
    workbook.delete_rows(0, 0, 1).unwrap();
    assert_eq!(
        workbook.sheets()[0].conditional_formats()[0].ranges,
        vec![cr("A1:A2")]
    );
    let formula = rule_formula(&workbook, 0);
    assert!(!formula.contains("#REF!"), "rule formula became {formula}");
}

#[test]
fn row_edits_move_chart_ranges() {
    let mut workbook = book(&[
        ("A2", "a"),
        ("A3", "b"),
        ("A4", "c"),
        ("B2", "1"),
        ("B3", "2"),
        ("B4", "3"),
    ]);
    workbook
        .add_chart(
            0,
            &chart("Sheet1!$A$2:$A$4", "Sheet1!$B$2:$B$4"),
            placement(),
        )
        .unwrap();
    workbook.insert_rows(0, 0, 1).unwrap();
    let spec = workbook.charts(0)[0].spec.clone().unwrap();
    assert_eq!(spec.categories.as_deref(), Some("Sheet1!$A$3:$A$5"));
    assert_eq!(spec.series[0].values, "Sheet1!$B$3:$B$5");
    workbook.delete_rows(0, 3, 1).unwrap();
    let spec = workbook.charts(0)[0].spec.clone().unwrap();
    assert_eq!(spec.series[0].values, "Sheet1!$B$3:$B$4");
    workbook.insert_columns(0, 0, 2).unwrap();
    let spec = workbook.charts(0)[0].spec.clone().unwrap();
    assert_eq!(spec.series[0].values, "Sheet1!$D$3:$D$4");
    assert_eq!(spec.categories.as_deref(), Some("Sheet1!$C$3:$C$4"));
}

#[test]
fn row_edits_move_sizes_hidden_rows_styles_comments_and_the_filter() {
    let mut workbook = book(&[("A1", "h"), ("A2", "1"), ("A3", "2")]);
    workbook.set_row_height(0, 2, Some(30.0)).unwrap();
    workbook.set_rows_hidden(0, 4, 1, true).unwrap();
    workbook.set_column_widths(0, 1, 1, Some(20.0)).unwrap();
    workbook
        .set_style(
            0,
            r("A3"),
            &StylePatch {
                bold: Some(true),
                ..StylePatch::default()
            },
        )
        .unwrap();
    workbook.set_comment(0, c("A3"), "nota", "Ada").unwrap();
    workbook.set_auto_filter(0, Some(r("A1:A3"))).unwrap();
    workbook.insert_rows(0, 0, 2).unwrap();
    let sheet = &workbook.sheets()[0];
    assert_eq!(sheet.row_heights.get(&4), Some(&30.0));
    assert!(hidden_row(&workbook, 0, 6));
    assert!(!hidden_row(&workbook, 0, 4) || sheet.row_heights.get(&4) == Some(&30.0));
    assert!(workbook.style(0, c("A5")).font.bold);
    assert!(!workbook.style(0, c("A3")).font.bold);
    assert!(workbook.sheets()[0].comment(c("A5")).is_some());
    assert_eq!(
        workbook.sheets()[0].auto_filter().unwrap().range,
        cr("A3:A5")
    );
    workbook.insert_columns(0, 0, 1).unwrap();
    assert_eq!(workbook.sheets()[0].column_widths.get(&2), Some(&20.0));
    assert!(workbook.style(0, c("B5")).font.bold);
    assert_eq!(
        workbook.sheets()[0].auto_filter().unwrap().range,
        cr("B3:B5")
    );
}

#[test]
fn move_rows_and_columns_carry_their_references() {
    let mut workbook = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("A4", "4"),
        ("C10", "=A1"),
        ("D10", "=SUM(A1:A4)"),
    ]);
    // Row 1 lands before row 5 now: after row 4.
    workbook.move_rows(0, 0, 1, 4).unwrap();
    assert_eq!(
        column(&workbook, 0, &["A1", "A2", "A3", "A4"]),
        ["2", "3", "4", "1"]
    );
    assert_eq!(input(&workbook, 0, "C10"), "=A4");
    assert_eq!(shown(&workbook, 0, "C10"), "1");
    workbook.move_rows(0, 3, 1, 0).unwrap();
    assert_eq!(
        column(&workbook, 0, &["A1", "A2", "A3", "A4"]),
        ["1", "2", "3", "4"]
    );
    assert_eq!(input(&workbook, 0, "C10"), "=A1");
    let mut workbook = book(&[("A1", "a"), ("B1", "b"), ("C1", "c"), ("A2", "=C1")]);
    workbook.move_columns(0, 2, 1, 0).unwrap();
    assert_eq!(column(&workbook, 0, &["A1", "B1", "C1"]), ["c", "a", "b"]);
    assert_eq!(input(&workbook, 0, "B2"), "=A1");
    assert_eq!(shown(&workbook, 0, "B2"), "c");
}

#[test]
fn move_rows_refuses_to_split_a_merge() {
    let mut workbook = fresh();
    workbook.merge_cells(0, r("A2:B3")).unwrap();
    assert_eq!(workbook.move_rows(0, 1, 1, 6), Err(EditError::OutOfBounds));
    assert_eq!(workbook.merges(0), &[cr("A2:B3")]);
    workbook.move_rows(0, 1, 2, 6).unwrap();
    assert_eq!(workbook.merges(0), &[cr("A5:B6")]);
}

// ---------------------------------------------------------------------------------------------
// Copy and move ranges
// ---------------------------------------------------------------------------------------------

#[test]
fn copy_range_moves_relative_references_and_keeps_absolute_ones() {
    let mut workbook = book(&[
        ("A1", "=B1+$C$1+B$1+$B1"),
        ("A2", "=SUM($A$10:A12)"),
        ("A3", "=SUM(B1:B3)"),
    ]);
    workbook.copy_range(0, r("A1:A3"), 0, c("D5")).unwrap();
    assert_eq!(input(&workbook, 0, "D5"), "=E5+$C$1+E$1+$B5");
    assert_eq!(input(&workbook, 0, "D6"), "=SUM($A$10:D16)");
    assert_eq!(input(&workbook, 0, "D7"), "=SUM(E5:E7)");
    // The source stays.
    assert_eq!(input(&workbook, 0, "A1"), "=B1+$C$1+B$1+$B1");
}

#[test]
fn copy_range_off_the_grid_gives_ref_errors() {
    let mut workbook = book(&[("B2", "=A1"), ("B3", "=$A$1")]);
    workbook.copy_range(0, r("B2:B3"), 0, c("A1")).unwrap();
    assert_eq!(input(&workbook, 0, "A1"), "=#REF!");
    assert_eq!(shown(&workbook, 0, "A1"), "#REF!");
    assert_eq!(input(&workbook, 0, "A2"), "=$A$1");
}

#[test]
fn copy_range_overlapping_its_source_reads_the_source_as_it_was() {
    let mut workbook = book(&[("A1", "1"), ("A2", "2"), ("A3", "3")]);
    workbook.copy_range(0, r("A1:A3"), 0, c("A2")).unwrap();
    assert_eq!(
        column(&workbook, 0, &["A1", "A2", "A3", "A4"]),
        ["1", "1", "2", "3"]
    );
}

#[test]
fn copy_range_empty_source_cells_empty_their_targets() {
    let mut workbook = book(&[
        ("A1", "1"),
        ("A3", "3"),
        ("C1", "x"),
        ("C2", "y"),
        ("C3", "z"),
    ]);
    workbook.copy_range(0, r("A1:A3"), 0, c("C1")).unwrap();
    assert_eq!(column(&workbook, 0, &["C1", "C2", "C3"]), ["1", "", "3"]);
}

#[test]
fn copy_range_to_another_sheet_reads_that_sheet() {
    let mut workbook = book(&[("A1", "=B1"), ("B1", "5"), ("A2", "=Sheet1!B1")]);
    workbook.add_sheet("Due").unwrap();
    put(&mut workbook, 1, &[("D3", "50")]);
    workbook.copy_range(0, r("A1:A2"), 1, c("C3")).unwrap();
    assert_eq!(input(&workbook, 1, "C3"), "=D3");
    assert_eq!(shown(&workbook, 1, "C3"), "50");
    assert_eq!(input(&workbook, 1, "C4"), "=Sheet1!D3");
}

#[test]
fn copy_range_brings_styles_and_number_formats() {
    let mut workbook = book(&[("A1", "0.5")]);
    workbook
        .set_format(0, c("A1"), NumberFormat::Percent)
        .unwrap();
    workbook
        .set_style(
            0,
            r("A1"),
            &StylePatch {
                italic: Some(true),
                ..StylePatch::default()
            },
        )
        .unwrap();
    workbook.copy_range(0, r("A1"), 0, c("B2")).unwrap();
    assert_eq!(shown(&workbook, 0, "B2"), "50%");
    assert!(workbook.style(0, c("B2")).font.italic);
}

#[test]
fn copy_range_brings_the_merges_of_its_source() {
    // Excel pastes merged cells merged.
    let mut workbook = book(&[("A1", "title")]);
    workbook.merge_cells(0, r("A1:B1")).unwrap();
    workbook.copy_range(0, r("A1:B1"), 0, c("A5")).unwrap();
    assert_eq!(shown(&workbook, 0, "A5"), "title");
    assert!(
        workbook.merges(0).contains(&cr("A5:B5")),
        "merges after the paste: {:?}",
        workbook.merges(0)
    );
}

#[test]
fn move_range_makes_references_follow_the_cells() {
    let mut workbook = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("D1", "=SUM(A1:A3)"),
        ("D2", "=A2"),
        ("D3", "=$A$3"),
        ("D4", "=SUM(A1:A4)"),
    ]);
    workbook.move_range(0, r("A1:A3"), 0, c("C1")).unwrap();
    assert_eq!(input(&workbook, 0, "D1"), "=SUM(C1:C3)");
    assert_eq!(input(&workbook, 0, "D2"), "=C2");
    assert_eq!(input(&workbook, 0, "D3"), "=$C$3");
    // A range only partly moved stays.
    assert_eq!(input(&workbook, 0, "D4"), "=SUM(A1:A4)");
    assert_eq!(shown(&workbook, 0, "D1"), "6");
    assert_eq!(input(&workbook, 0, "A1"), "");
}

#[test]
fn move_range_keeps_the_text_of_moved_formulas_except_references_inside() {
    let mut workbook = book(&[("A1", "=A2*2"), ("A2", "5"), ("A3", "=B9"), ("B9", "4")]);
    workbook.move_range(0, r("A1:A3"), 0, c("D4")).unwrap();
    assert_eq!(input(&workbook, 0, "D4"), "=D5*2");
    assert_eq!(input(&workbook, 0, "D6"), "=B9");
    assert_eq!(shown(&workbook, 0, "D4"), "10");
    assert_eq!(shown(&workbook, 0, "D6"), "4");
}

#[test]
fn move_range_over_cells_others_read_keeps_those_references() {
    // docs/editing.md: a reference to a cell the move lands on still names that cell (Excel makes it #REF!).
    let mut workbook = book(&[("A1", "7"), ("C1", "9"), ("E1", "=C1")]);
    workbook.move_range(0, r("A1"), 0, c("C1")).unwrap();
    assert_eq!(shown(&workbook, 0, "C1"), "7");
    assert_eq!(input(&workbook, 0, "E1"), "=C1");
    assert_eq!(shown(&workbook, 0, "E1"), "7");
}

#[test]
fn move_range_onto_an_overlapping_place() {
    let mut workbook = book(&[("A1", "1"), ("A2", "2"), ("A3", "3"), ("B1", "=SUM(A1:A3)")]);
    workbook.move_range(0, r("A1:A3"), 0, c("A2")).unwrap();
    assert_eq!(
        column(&workbook, 0, &["A1", "A2", "A3", "A4"]),
        ["", "1", "2", "3"]
    );
    assert_eq!(input(&workbook, 0, "B1"), "=SUM(A2:A4)");
    assert_eq!(shown(&workbook, 0, "B1"), "6");
}

#[test]
fn move_range_to_another_sheet_qualifies_references() {
    let mut workbook = book(&[("A1", "3"), ("D1", "=A1*2")]);
    workbook.add_sheet("Due").unwrap();
    workbook.move_range(0, r("A1"), 1, c("B2")).unwrap();
    assert_eq!(input(&workbook, 0, "D1"), "=Due!B2*2");
    assert_eq!(shown(&workbook, 0, "D1"), "6");
    assert_eq!(input(&workbook, 1, "B2"), "3");
}

#[test]
fn move_range_carries_merges_rules_and_validations_inside_it() {
    let mut workbook = book(&[("A1", "x")]);
    workbook.merge_cells(0, r("A1:B1")).unwrap();
    workbook
        .set_validations(
            0,
            vec![validation("A2:B2", ValidationKind::Whole, &["1", "9"])],
        )
        .unwrap();
    workbook
        .set_conditional_formats(0, vec![expression_format("A1:B2", "A1>1")])
        .unwrap();
    workbook.move_range(0, r("A1:B2"), 0, c("D5")).unwrap();
    assert_eq!(workbook.merges(0), &[cr("D5:E5")]);
    assert_eq!(
        workbook.sheets()[0].validations()[0].ranges,
        vec![cr("D6:E6")]
    );
    assert_eq!(
        workbook.sheets()[0].conditional_formats()[0].ranges,
        vec![cr("D5:E6")]
    );
    assert_eq!(rule_formula(&workbook, 0), "D5>1");
}

// ---------------------------------------------------------------------------------------------
// The fill handle
// ---------------------------------------------------------------------------------------------

#[test]
fn fill_numbers_follow_their_step() {
    let mut workbook = book(&[("A1", "1"), ("A2", "2")]);
    fill(&mut workbook, "A1:A2", "A1:A6");
    assert_eq!(
        column(&workbook, 0, &["A3", "A4", "A5", "A6"]),
        ["3", "4", "5", "6"]
    );
    let mut workbook = book(&[("A1", "1"), ("A2", "3")]);
    fill(&mut workbook, "A1:A2", "A1:A5");
    assert_eq!(column(&workbook, 0, &["A3", "A4", "A5"]), ["5", "7", "9"]);
    let mut workbook = book(&[("A1", "10"), ("A2", "8")]);
    fill(&mut workbook, "A1:A2", "A1:A5");
    assert_eq!(column(&workbook, 0, &["A3", "A4", "A5"]), ["6", "4", "2"]);
    let mut workbook = book(&[("A1", "0.1"), ("A2", "0.2")]);
    fill(&mut workbook, "A1:A2", "A1:A4");
    assert_eq!(workbook.value(0, c("A3")), Value::Number(0.3));
    assert_eq!(workbook.value(0, c("A4")), Value::Number(0.4));
    let mut workbook = book(&[("A1", "1999"), ("B1", "2000")]);
    fill(&mut workbook, "A1:B1", "A1:D1");
    assert_eq!(column(&workbook, 0, &["C1", "D1"]), ["2001", "2002"]);
}

#[test]
fn fill_a_single_number_copies_it() {
    let mut workbook = book(&[("A1", "7")]);
    fill(&mut workbook, "A1", "A1:A3");
    assert_eq!(column(&workbook, 0, &["A2", "A3"]), ["7", "7"]);
}

#[test]
fn fill_up_and_left_continue_backwards() {
    let mut workbook = book(&[("A4", "10"), ("A5", "20")]);
    fill(&mut workbook, "A4:A5", "A1:A5");
    assert_eq!(
        column(&workbook, 0, &["A1", "A2", "A3"]),
        ["-20", "-10", "0"]
    );
    let mut workbook = book(&[("C1", "Item 3")]);
    workbook.fill_range(0, r("C1"), r("A1:C1")).unwrap();
    assert_eq!(column(&workbook, 0, &["A1", "B1"]), ["Item 1", "Item 2"]);
}

#[test]
fn fill_each_column_makes_its_own_series() {
    let mut workbook = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("B1", "5"),
        ("B2", "10"),
        ("C1", "x"),
        ("C2", "y"),
    ]);
    fill(&mut workbook, "A1:C2", "A1:C5");
    assert_eq!(column(&workbook, 0, &["A3", "A4", "A5"]), ["3", "4", "5"]);
    assert_eq!(
        column(&workbook, 0, &["B3", "B4", "B5"]),
        ["15", "20", "25"]
    );
    assert_eq!(column(&workbook, 0, &["C3", "C4", "C5"]), ["x", "y", "x"]);
}

#[test]
fn fill_a_date_counts_days() {
    let mut workbook = book(&[("A1", "46023")]); // 2026-01-01
    workbook.set_format(0, c("A1"), NumberFormat::Date).unwrap();
    fill(&mut workbook, "A1", "A1:A4");
    assert_eq!(workbook.value(0, c("A2")), Value::Number(46024.0));
    assert_eq!(workbook.value(0, c("A4")), Value::Number(46026.0));
    assert_eq!(
        workbook.sheets()[0].cell(c("A4")).unwrap().format,
        NumberFormat::Date
    );
}

#[test]
fn fill_two_dates_a_week_apart_steps_a_week() {
    let mut workbook = book(&[("A1", "46023"), ("A2", "46030")]);
    workbook.set_format(0, c("A1"), NumberFormat::Date).unwrap();
    workbook.set_format(0, c("A2"), NumberFormat::Date).unwrap();
    fill(&mut workbook, "A1:A2", "A1:A4");
    assert_eq!(workbook.value(0, c("A3")), Value::Number(46037.0));
    assert_eq!(workbook.value(0, c("A4")), Value::Number(46044.0));
}

#[test]
fn fill_two_dates_on_the_first_of_months_steps_by_months() {
    // Excel's documented example: 1-Jan, 1-Mar continues 1-May, 1-Jul, 1-Sep.
    // 2026-01-01 = 46023, 2026-03-01 = 46082, 2026-05-01 = 46143, 2026-07-01 = 46204.
    let mut workbook = book(&[("A1", "46023"), ("A2", "46082")]);
    workbook.set_format(0, c("A1"), NumberFormat::Date).unwrap();
    workbook.set_format(0, c("A2"), NumberFormat::Date).unwrap();
    fill(&mut workbook, "A1:A2", "A1:A4");
    assert_eq!(workbook.value(0, c("A3")), Value::Number(46143.0));
    assert_eq!(workbook.value(0, c("A4")), Value::Number(46204.0));
}

#[test]
fn fill_italian_month_and_weekday_names() {
    let mut workbook = book(&[
        ("A1", "gennaio"),
        ("B1", "Lunedì"),
        ("C1", "GEN"),
        ("D1", "lun"),
        ("E1", "Novembre"),
    ]);
    fill(&mut workbook, "A1:E1", "A1:E4");
    assert_eq!(
        column(&workbook, 0, &["A2", "A3", "A4"]),
        ["febbraio", "marzo", "aprile"]
    );
    assert_eq!(
        column(&workbook, 0, &["B2", "B3", "B4"]),
        ["Martedì", "Mercoledì", "Giovedì"]
    );
    assert_eq!(
        column(&workbook, 0, &["C2", "C3", "C4"]),
        ["FEB", "MAR", "APR"]
    );
    assert_eq!(
        column(&workbook, 0, &["D2", "D3", "D4"]),
        ["mar", "mer", "gio"]
    );
    assert_eq!(
        column(&workbook, 0, &["E2", "E3", "E4"]),
        ["Dicembre", "Gennaio", "Febbraio"]
    );
    let mut workbook = book(&[("A1", "Sabato")]);
    fill(&mut workbook, "A1", "A1:A3");
    assert_eq!(column(&workbook, 0, &["A2", "A3"]), ["Domenica", "Lunedì"]);
}

#[test]
fn fill_english_full_names() {
    let mut workbook = book(&[
        ("A1", "January"),
        ("B1", "Monday"),
        ("C1", "December"),
        ("D1", "Sunday"),
    ]);
    fill(&mut workbook, "A1:D1", "A1:D3");
    assert_eq!(column(&workbook, 0, &["A2", "A3"]), ["February", "March"]);
    assert_eq!(
        column(&workbook, 0, &["B2", "B3"]),
        ["Tuesday", "Wednesday"]
    );
    assert_eq!(column(&workbook, 0, &["C2", "C3"]), ["January", "February"]);
    assert_eq!(column(&workbook, 0, &["D2", "D3"]), ["Monday", "Tuesday"]);
}

#[test]
fn fill_english_weekday_abbreviations() {
    let mut workbook = book(&[("A1", "Mon"), ("B1", "Fri"), ("C1", "Wed")]);
    fill(&mut workbook, "A1:C1", "A1:C4");
    assert_eq!(
        column(&workbook, 0, &["A2", "A3", "A4"]),
        ["Tue", "Wed", "Thu"]
    );
    assert_eq!(
        column(&workbook, 0, &["B2", "B3", "B4"]),
        ["Sat", "Sun", "Mon"]
    );
    assert_eq!(
        column(&workbook, 0, &["C2", "C3", "C4"]),
        ["Thu", "Fri", "Sat"]
    );
}

#[test]
fn fill_english_month_abbreviation_jan_stays_english() {
    let mut workbook = book(&[("A1", "Jan")]);
    fill(&mut workbook, "A1", "A1:A6");
    assert_eq!(
        column(&workbook, 0, &["A2", "A3", "A4", "A5", "A6"]),
        ["Feb", "Mar", "Apr", "May", "Jun"]
    );
}

#[test]
fn fill_month_abbreviation_mar_alone_is_italian() {
    // "Mar" alone is in both lists and the Italian one comes first (docs/editing.md, fill.rs find_names).
    let mut workbook = book(&[("A1", "Mar")]);
    fill(&mut workbook, "A1", "A1:A4");
    assert_eq!(
        column(&workbook, 0, &["A2", "A3", "A4"]),
        ["Apr", "Mag", "Giu"]
    );
    // Next to a name only English has, "Mar" is English.
    let mut workbook = book(&[("A1", "Jan"), ("A2", "Mar")]);
    fill(&mut workbook, "A1:A2", "A1:A4");
    assert_eq!(column(&workbook, 0, &["A3", "A4"]), ["May", "Jul"]);
}

#[test]
fn fill_month_abbreviation_nov_alone_is_italian() {
    // "Nov" alone is in both lists and the Italian one comes first (docs/editing.md, fill.rs find_names).
    let mut workbook = book(&[("A1", "Nov")]);
    fill(&mut workbook, "A1", "A1:A3");
    assert_eq!(column(&workbook, 0, &["A2", "A3"]), ["Dic", "Gen"]);
    // Next to a name only English has, "Nov" is English.
    let mut workbook = book(&[("A1", "Oct"), ("A2", "Nov")]);
    fill(&mut workbook, "A1:A2", "A1:A4");
    assert_eq!(column(&workbook, 0, &["A3", "A4"]), ["Dec", "Jan"]);
}

#[test]
fn fill_two_english_month_abbreviations_continue_the_series() {
    // Excel: Jan, Feb -> Mar, Apr; Jan, Apr -> Jul, Oct (documented example).
    let mut workbook = book(&[("A1", "Jan"), ("A2", "Feb")]);
    fill(&mut workbook, "A1:A2", "A1:A4");
    assert_eq!(column(&workbook, 0, &["A3", "A4"]), ["Mar", "Apr"]);
}

#[test]
fn fill_two_english_month_abbreviations_with_a_step() {
    let mut workbook = book(&[("A1", "Jan"), ("A2", "Apr")]);
    fill(&mut workbook, "A1:A2", "A1:A4");
    assert_eq!(column(&workbook, 0, &["A3", "A4"]), ["Jul", "Oct"]);
}

#[test]
fn fill_two_italian_names_with_a_step() {
    let mut workbook = book(&[
        ("A1", "gennaio"),
        ("A2", "marzo"),
        ("B1", "lunedì"),
        ("B2", "mercoledì"),
    ]);
    fill(&mut workbook, "A1:B2", "A1:B4");
    assert_eq!(column(&workbook, 0, &["A3", "A4"]), ["maggio", "luglio"]);
    assert_eq!(column(&workbook, 0, &["B3", "B4"]), ["venerdì", "domenica"]);
}

#[test]
fn fill_text_ending_in_a_number_counts_on() {
    let mut workbook = book(&[
        ("A1", "Item 1"),
        ("B1", "Lotto 07"),
        ("C1", "x9"),
        ("D1", "Fattura 10/A"),
    ]);
    fill(&mut workbook, "A1:D1", "A1:D3");
    assert_eq!(column(&workbook, 0, &["A2", "A3"]), ["Item 2", "Item 3"]);
    assert_eq!(
        column(&workbook, 0, &["B2", "B3"]),
        ["Lotto 08", "Lotto 09"]
    );
    assert_eq!(column(&workbook, 0, &["C2", "C3"]), ["x10", "x11"]);
    assert_eq!(
        column(&workbook, 0, &["D2", "D3"]),
        ["Fattura 11/A", "Fattura 12/A"]
    );
    let mut workbook = book(&[("A1", "A1"), ("A2", "A3")]);
    fill(&mut workbook, "A1:A2", "A1:A4");
    assert_eq!(column(&workbook, 0, &["A3", "A4"]), ["A5", "A7"]);
}

#[test]
fn fill_quarters_wrap_after_the_fourth() {
    // Excel's documented example: Qtr3 -> Qtr4, Qtr1, Qtr2 (also Q3 and Quarter3).
    let mut workbook = book(&[("A1", "Q3"), ("B1", "Qtr3")]);
    fill(&mut workbook, "A1:B1", "A1:B4");
    assert_eq!(
        column(&workbook, 0, &["A2", "A3", "A4"]),
        ["Q4", "Q1", "Q2"]
    );
    assert_eq!(
        column(&workbook, 0, &["B2", "B3", "B4"]),
        ["Qtr4", "Qtr1", "Qtr2"]
    );
}

#[test]
fn fill_ordinals_keep_their_suffix_right() {
    // Excel's documented example: 1st Period -> 2nd Period, 3rd Period.
    let mut workbook = book(&[("A1", "1st Period")]);
    fill(&mut workbook, "A1", "A1:A4");
    assert_eq!(
        column(&workbook, 0, &["A2", "A3", "A4"]),
        ["2nd Period", "3rd Period", "4th Period"]
    );
}

#[test]
fn fill_texts_without_numbers_repeat_their_pattern() {
    let mut workbook = book(&[("A1", "rosso"), ("A2", "verde")]);
    fill(&mut workbook, "A1:A2", "A1:A5");
    assert_eq!(
        column(&workbook, 0, &["A3", "A4", "A5"]),
        ["rosso", "verde", "rosso"]
    );
    let mut workbook = book(&[("A1", "TRUE")]);
    fill(&mut workbook, "A1", "A1:A2");
    assert_eq!(shown(&workbook, 0, "A2"), "TRUE");
}

#[test]
fn fill_formulas_move_relative_references() {
    let mut workbook = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("A4", "4"),
        ("C1", "10"),
        ("B1", "=A1*2"),
        ("D1", "=$A$1+A1+A$1+$A1"),
        ("E1", "=SUM($A$1:A1)"),
    ]);
    fill(&mut workbook, "B1:E1", "B1:E4");
    assert_eq!(input(&workbook, 0, "B4"), "=A4*2");
    assert_eq!(shown(&workbook, 0, "B4"), "8");
    assert_eq!(input(&workbook, 0, "D3"), "=$A$1+A3+A$1+$A3");
    assert_eq!(input(&workbook, 0, "E4"), "=SUM($A$1:A4)");
    assert_eq!(shown(&workbook, 0, "E4"), "10");
    // C1 is a single number in a row-wise fill line: repeated.
    assert_eq!(shown(&workbook, 0, "C4"), "10");
}

#[test]
fn fill_formulas_right_and_up() {
    let mut workbook = book(&[("A1", "1"), ("B1", "2"), ("C1", "3"), ("A2", "=A1*10")]);
    fill(&mut workbook, "A2", "A2:C2");
    assert_eq!(input(&workbook, 0, "C2"), "=C1*10");
    assert_eq!(shown(&workbook, 0, "C2"), "30");
    let mut workbook = book(&[("A5", "=A6+1"), ("A6", "1")]);
    workbook.fill_range(0, r("A5"), r("A3:A5")).unwrap();
    assert_eq!(input(&workbook, 0, "A3"), "=A4+1");
    assert_eq!(shown(&workbook, 0, "A3"), "4");
    // A reference pushed off the grid becomes #REF!.
    let mut workbook = book(&[("A2", "=A1")]);
    workbook.fill_range(0, r("A2"), r("A1:A2")).unwrap();
    assert_eq!(input(&workbook, 0, "A1"), "=#REF!");
}

#[test]
fn fill_repeats_the_look_of_the_source() {
    let mut workbook = book(&[("A1", "1"), ("A2", "2")]);
    workbook
        .set_style(
            0,
            r("A1"),
            &StylePatch {
                bold: Some(true),
                ..StylePatch::default()
            },
        )
        .unwrap();
    fill(&mut workbook, "A1:A2", "A1:A5");
    assert!(workbook.style(0, c("A3")).font.bold);
    assert!(!workbook.style(0, c("A4")).font.bold);
    assert!(workbook.style(0, c("A5")).font.bold);
}

#[test]
fn fill_refuses_two_sided_targets() {
    let mut workbook = book(&[("B2", "1")]);
    assert_eq!(
        workbook.fill_range(0, r("B2"), r("A1:C3")),
        Err(EditError::OutOfBounds)
    );
    assert_eq!(
        workbook.fill_range(0, r("B2"), r("C3:C4")),
        Err(EditError::OutOfBounds)
    );
    workbook.fill_range(0, r("B2"), r("B2")).unwrap();
}

// ---------------------------------------------------------------------------------------------
// Sort
// ---------------------------------------------------------------------------------------------

fn key(column: u32, descending: bool) -> SortKey {
    SortKey { column, descending }
}

#[test]
fn sort_numbers_ascending_and_descending_with_a_header() {
    let mut workbook = book(&[
        ("A1", "n"),
        ("A2", "3"),
        ("A3", "1"),
        ("A4", "2"),
        ("B2", "c"),
        ("B3", "a"),
        ("B4", "b"),
    ]);
    workbook
        .sort_range(0, r("A1:B4"), &[key(0, false)], true)
        .unwrap();
    assert_eq!(
        column(&workbook, 0, &["A1", "A2", "A3", "A4"]),
        ["n", "1", "2", "3"]
    );
    assert_eq!(column(&workbook, 0, &["B2", "B3", "B4"]), ["a", "b", "c"]);
    workbook
        .sort_range(0, r("A1:B4"), &[key(0, true)], true)
        .unwrap();
    assert_eq!(column(&workbook, 0, &["A2", "A3", "A4"]), ["3", "2", "1"]);
    assert_eq!(column(&workbook, 0, &["B2", "B3", "B4"]), ["c", "b", "a"]);
}

#[test]
fn sort_by_several_columns() {
    let mut workbook = book(&[
        ("A1", "Roma"),
        ("B1", "3"),
        ("A2", "Milano"),
        ("B2", "5"),
        ("A3", "Roma"),
        ("B3", "1"),
        ("A4", "Milano"),
        ("B4", "2"),
        ("A5", "Bari"),
        ("B5", "9"),
    ]);
    workbook
        .sort_range(0, r("A1:B5"), &[key(0, false), key(1, true)], false)
        .unwrap();
    assert_eq!(
        column(&workbook, 0, &["A1", "A2", "A3", "A4", "A5"]),
        ["Bari", "Milano", "Milano", "Roma", "Roma"]
    );
    assert_eq!(
        column(&workbook, 0, &["B1", "B2", "B3", "B4", "B5"]),
        ["9", "5", "2", "3", "1"]
    );
}

#[test]
fn sort_puts_numbers_before_text_before_booleans_and_blanks_last() {
    let mut workbook = book(&[
        ("A1", "b"),
        ("B1", "1"),
        ("A2", "TRUE"),
        ("B2", "2"),
        ("A3", "10"),
        ("B3", "3"),
        ("B4", "4"),
        ("A5", "a"),
        ("B5", "5"),
        ("A6", "2"),
        ("B6", "6"),
    ]);
    workbook
        .sort_range(0, r("A1:B6"), &[key(0, false)], false)
        .unwrap();
    assert_eq!(
        column(&workbook, 0, &["A1", "A2", "A3", "A4", "A5", "A6"]),
        ["2", "10", "a", "b", "TRUE", ""]
    );
    assert_eq!(shown(&workbook, 0, "B6"), "4");
    workbook
        .sort_range(0, r("A1:B6"), &[key(0, true)], false)
        .unwrap();
    assert_eq!(
        column(&workbook, 0, &["A1", "A2", "A3", "A4", "A5", "A6"]),
        ["TRUE", "b", "a", "10", "2", ""]
    );
}

#[test]
fn sort_text_ignores_case() {
    let mut workbook = book(&[
        ("A1", "banana"),
        ("A2", "Ape"),
        ("A3", "cane"),
        ("A4", "Banana2"),
        ("A5", "ape2"),
    ]);
    workbook
        .sort_range(0, r("A1:A5"), &[key(0, false)], false)
        .unwrap();
    assert_eq!(
        column(&workbook, 0, &["A1", "A2", "A3", "A4", "A5"]),
        ["Ape", "ape2", "banana", "Banana2", "cane"]
    );
}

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
        .sort_range(0, r("A1:A5"), &[key(0, false)], false)
        .unwrap();
    assert_eq!(
        column(&workbook, 0, &["A1", "A2", "A3", "A4", "A5"]),
        ["abete", "Elena", "èlite", "falco", "zebra"]
    );
}

#[test]
fn sort_moves_formulas_with_their_rows() {
    let mut workbook = book(&[
        ("A1", "3"),
        ("B1", "=A1*10"),
        ("A2", "1"),
        ("B2", "=A2*10"),
        ("A3", "2"),
        ("B3", "=A3*10"),
        ("D1", "100"),
        ("C1", "=A1+$D$1"),
        ("C2", "=A2+$D$1"),
        ("C3", "=A3+$D$1"),
    ]);
    workbook
        .sort_range(0, r("A1:C3"), &[key(0, false)], false)
        .unwrap();
    assert_eq!(
        column(&workbook, 0, &["B1", "B2", "B3"]),
        ["10", "20", "30"]
    );
    assert_eq!(
        column(&workbook, 0, &["C1", "C2", "C3"]),
        ["101", "102", "103"]
    );
    assert_eq!(input(&workbook, 0, "B1"), "=A1*10");
    assert_eq!(input(&workbook, 0, "C3"), "=A3+$D$1");
}

#[test]
fn sort_moves_looks_and_leaves_cells_outside_the_range() {
    let mut workbook = book(&[("A1", "2"), ("A2", "1"), ("B1", "outside"), ("B2", "fuori")]);
    workbook
        .set_style(
            0,
            r("A1"),
            &StylePatch {
                bold: Some(true),
                ..StylePatch::default()
            },
        )
        .unwrap();
    workbook
        .sort_range(0, r("A1:A2"), &[key(0, false)], false)
        .unwrap();
    assert!(workbook.style(0, c("A2")).font.bold);
    assert!(!workbook.style(0, c("A1")).font.bold);
    assert_eq!(column(&workbook, 0, &["B1", "B2"]), ["outside", "fuori"]);
}

#[test]
fn sort_moves_notes_with_their_rows() {
    let mut workbook = book(&[("A1", "2"), ("A2", "1")]);
    workbook.set_comment(0, c("A1"), "due", "Ada").unwrap();
    workbook
        .sort_range(0, r("A1:A2"), &[key(0, false)], false)
        .unwrap();
    assert!(
        workbook.sheets()[0].comment(c("A2")).is_some(),
        "the note stayed on A1"
    );
    assert!(workbook.sheets()[0].comment(c("A1")).is_none());
}

#[test]
fn sort_is_stable_for_equal_keys() {
    let mut workbook = book(&[
        ("A1", "1"),
        ("B1", "x"),
        ("A2", "0"),
        ("B2", "y"),
        ("A3", "1"),
        ("B3", "z"),
    ]);
    workbook
        .sort_range(0, r("A1:B3"), &[key(0, false)], false)
        .unwrap();
    assert_eq!(column(&workbook, 0, &["B1", "B2", "B3"]), ["y", "x", "z"]);
}

#[test]
fn sort_refuses_keys_outside_the_range_or_none() {
    let mut workbook = book(&[("A1", "1")]);
    assert_eq!(
        workbook.sort_range(0, r("A1:B3"), &[key(5, false)], false),
        Err(EditError::OutOfBounds)
    );
    assert_eq!(
        workbook.sort_range(0, r("A1:B3"), &[], false),
        Err(EditError::OutOfBounds)
    );
}

#[test]
fn sort_refuses_a_range_with_merged_cells() {
    // Excel: "To do this, all the merged cells need to be the same size."
    let mut workbook = book(&[("A1", "3"), ("A2", "1"), ("A3", "2")]);
    workbook.merge_cells(0, r("B1:B2")).unwrap();
    let result = workbook.sort_range(0, r("A1:B3"), &[key(0, false)], false);
    assert!(
        result.is_err(),
        "sorted across a merge, merges now {:?}",
        workbook.merges(0)
    );
}

// ---------------------------------------------------------------------------------------------
// Autofilter
// ---------------------------------------------------------------------------------------------

fn filter_book() -> Workbook {
    let mut workbook = book(&[
        ("A1", "città"),
        ("B1", "n"),
        ("A2", "Roma"),
        ("B2", "1"),
        ("A3", "Milano"),
        ("B3", "2"),
        ("A4", "Roma"),
        ("B4", "3"),
        ("B5", "4"),
        ("A6", "Bari"),
        ("B6", "5"),
    ]);
    workbook.set_auto_filter(0, Some(r("A1:B6"))).unwrap();
    workbook
}

#[test]
fn filter_choices_are_unique_sorted_with_blanks_last() {
    let workbook = filter_book();
    let choices = workbook.filter_choices(0, 0, Locale::English).unwrap();
    let keys: Vec<&str> = choices.iter().map(|(key, _)| key.as_str()).collect();
    assert_eq!(keys, ["Bari", "Milano", "Roma", ""]);
    let numbers = workbook.filter_choices(0, 1, Locale::English).unwrap();
    assert_eq!(numbers.len(), 5);
}

#[test]
fn filter_hides_rows_and_shows_them_back() {
    let mut workbook = filter_book();
    workbook
        .set_filter_column(0, 0, Some(vec!["Roma".to_owned()]))
        .unwrap();
    assert!(!hidden_row(&workbook, 0, 0));
    assert!(!hidden_row(&workbook, 0, 1));
    assert!(hidden_row(&workbook, 0, 2));
    assert!(!hidden_row(&workbook, 0, 3));
    assert!(hidden_row(&workbook, 0, 4));
    assert!(hidden_row(&workbook, 0, 5));
    workbook
        .set_filter_column(0, 1, Some(vec!["3".to_owned(), "2".to_owned()]))
        .unwrap();
    assert!(hidden_row(&workbook, 0, 1));
    assert!(!hidden_row(&workbook, 0, 3));
    workbook.set_filter_column(0, 1, None).unwrap();
    assert!(!hidden_row(&workbook, 0, 1));
    workbook
        .set_filter_column(0, 0, Some(vec![String::new()]))
        .unwrap();
    assert!(!hidden_row(&workbook, 0, 4));
    assert!(hidden_row(&workbook, 0, 1));
    workbook.set_auto_filter(0, None).unwrap();
    for row in 0..6 {
        assert!(!hidden_row(&workbook, 0, row), "row {row} still hidden");
    }
    assert!(workbook.sheets()[0].auto_filter().is_none());
}

#[test]
fn filter_keeps_rows_hidden_by_hand_hidden() {
    let mut workbook = filter_book();
    workbook.set_rows_hidden(0, 3, 1, true).unwrap();
    workbook
        .set_filter_column(0, 0, Some(vec!["Milano".to_owned()]))
        .unwrap();
    workbook.set_filter_column(0, 0, None).unwrap();
    assert!(hidden_row(&workbook, 0, 3), "the hand-hidden row came back");
    assert!(!hidden_row(&workbook, 0, 1));
}

#[test]
fn filter_rejects_columns_outside_it_and_sheets_without_one() {
    let mut workbook = filter_book();
    assert_eq!(
        workbook.set_filter_column(0, 2, None),
        Err(EditError::OutOfBounds)
    );
    let mut plain = fresh();
    assert_eq!(
        plain.set_filter_column(0, 0, None),
        Err(EditError::OutOfBounds)
    );
    assert!(plain.filter_choices(0, 0, Locale::English).is_err());
}

#[test]
fn filter_follows_inserted_rows() {
    let mut workbook = filter_book();
    workbook
        .set_filter_column(0, 0, Some(vec!["Bari".to_owned()]))
        .unwrap();
    workbook.insert_rows(0, 0, 1).unwrap();
    assert_eq!(
        workbook.sheets()[0].auto_filter().unwrap().range,
        cr("A2:B7")
    );
    assert!(hidden_row(&workbook, 0, 2));
    assert!(!hidden_row(&workbook, 0, 6));
    workbook.set_filter_column(0, 0, None).unwrap();
    assert!(!hidden_row(&workbook, 0, 2));
}

// ---------------------------------------------------------------------------------------------
// Merge, freeze and hide
// ---------------------------------------------------------------------------------------------

#[test]
fn merge_keeps_the_top_left_value_and_clears_the_rest() {
    let mut workbook = book(&[
        ("A1", "keep"),
        ("B1", "drop"),
        ("A2", "drop too"),
        ("C1", "=B1"),
    ]);
    workbook.merge_cells(0, r("A1:B2")).unwrap();
    assert_eq!(workbook.merges(0), &[cr("A1:B2")]);
    assert_eq!(shown(&workbook, 0, "A1"), "keep");
    assert_eq!(input(&workbook, 0, "B1"), "");
    assert_eq!(input(&workbook, 0, "A2"), "");
    assert_eq!(shown(&workbook, 0, "C1"), "0");
}

#[test]
fn merge_replaces_overlapping_merges_and_unmerge_splits() {
    let mut workbook = fresh();
    workbook.merge_cells(0, r("A1:B2")).unwrap();
    workbook.merge_cells(0, r("D1:E1")).unwrap();
    workbook.merge_cells(0, r("B2:C3")).unwrap();
    assert_eq!(workbook.merges(0), &[cr("D1:E1"), cr("B2:C3")]);
    workbook.merge_cells(0, r("A5")).unwrap();
    assert_eq!(workbook.merges(0).len(), 2);
    workbook.unmerge_cells(0, r("C3")).unwrap();
    assert_eq!(workbook.merges(0), &[cr("D1:E1")]);
    workbook.unmerge_cells(0, r("A1:Z100")).unwrap();
    assert!(workbook.merges(0).is_empty());
}

#[test]
fn freeze_sets_and_clears_panes() {
    let mut workbook = fresh();
    workbook.set_frozen(0, 1, 2).unwrap();
    assert_eq!(
        (
            workbook.sheets()[0].frozen_rows,
            workbook.sheets()[0].frozen_columns
        ),
        (1, 2)
    );
    workbook.set_frozen(0, 0, 0).unwrap();
    assert_eq!(
        (
            workbook.sheets()[0].frozen_rows,
            workbook.sheets()[0].frozen_columns
        ),
        (0, 0)
    );
    assert_eq!(
        workbook.set_frozen(0, 2_000_000, 0),
        Err(EditError::OutOfBounds)
    );
    assert_eq!(workbook.set_frozen(3, 1, 0), Err(EditError::NoSuchSheet(3)));
}

#[test]
fn hide_and_show_rows_and_columns() {
    let mut workbook = book(&[("A1", "1"), ("A2", "2"), ("A3", "3"), ("B1", "=SUM(A1:A3)")]);
    workbook.set_rows_hidden(0, 1, 2, true).unwrap();
    assert!(hidden_row(&workbook, 0, 1) && hidden_row(&workbook, 0, 2));
    // Hidden rows still count, as SUM counts them in Excel.
    assert_eq!(shown(&workbook, 0, "B1"), "6");
    workbook.set_rows_hidden(0, 1, 1, false).unwrap();
    assert!(!hidden_row(&workbook, 0, 1));
    assert!(hidden_row(&workbook, 0, 2));
    workbook.set_columns_hidden(0, 0, 1, true).unwrap();
    assert_eq!(workbook.sheets()[0].column_widths.get(&0), Some(&0.0));
    workbook.set_columns_hidden(0, 0, 1, false).unwrap();
    assert_eq!(workbook.sheets()[0].column_widths.get(&0), None);
    assert_eq!(
        workbook.set_rows_hidden(0, 1_048_575, 2, true),
        Err(EditError::OutOfBounds)
    );
}

#[test]
fn subtotal_109_skips_rows_hidden_by_hand_and_by_the_filter() {
    let mut workbook = book(&[
        ("A1", "h"),
        ("A2", "1"),
        ("A3", "2"),
        ("A4", "4"),
        ("B1", "=SUBTOTAL(109,A2:A4)"),
        ("C1", "=SUBTOTAL(9,A2:A4)"),
    ]);
    workbook.set_rows_hidden(0, 1, 1, true).unwrap();
    assert_eq!(shown(&workbook, 0, "B1"), "6");
    assert_eq!(shown(&workbook, 0, "C1"), "7");
}

// ---------------------------------------------------------------------------------------------
// Sheet tab operations
// ---------------------------------------------------------------------------------------------

#[test]
fn duplicate_sheet_copies_content_and_layout() {
    let mut workbook = book(&[("A1", "5"), ("A2", "=A1*2"), ("B1", "x")]);
    workbook.add_sheet("Due").unwrap();
    workbook.merge_cells(0, r("B1:C1")).unwrap();
    workbook.set_frozen(0, 1, 0).unwrap();
    workbook.set_sheet_tab_color(0, Some("#ff0000")).unwrap();
    workbook
        .set_validations(
            0,
            vec![validation("D1:D5", ValidationKind::Whole, &["1", "9"])],
        )
        .unwrap();
    workbook
        .set_conditional_formats(0, vec![expression_format("A1:A5", "A1>1")])
        .unwrap();
    workbook.set_comment(0, c("A1"), "nota", "Ada").unwrap();
    workbook.set_row_height(0, 3, Some(25.0)).unwrap();
    let copy = workbook.duplicate_sheet(0, "Sheet1 (2)").unwrap();
    assert_eq!(copy, 1);
    let names: Vec<&str> = workbook
        .sheets()
        .iter()
        .map(|sheet| sheet.name.as_str())
        .collect();
    assert_eq!(names, ["Sheet1", "Sheet1 (2)", "Due"]);
    assert_eq!(shown(&workbook, 1, "A2"), "10");
    assert_eq!(workbook.merges(1), &[cr("B1:C1")]);
    assert_eq!(workbook.sheets()[1].frozen_rows, 1);
    assert_eq!(workbook.sheets()[1].tab_color.as_deref(), Some("FF0000"));
    assert_eq!(workbook.sheets()[1].validations().len(), 1);
    assert_eq!(workbook.sheets()[1].conditional_formats().len(), 1);
    assert!(workbook.sheets()[1].comment(c("A1")).is_some());
    assert_eq!(workbook.sheets()[1].row_heights.get(&3), Some(&25.0));
    // The copy is independent.
    put(&mut workbook, 1, &[("A1", "50")]);
    assert_eq!(shown(&workbook, 0, "A2"), "10");
    assert_eq!(shown(&workbook, 1, "A2"), "100");
}

#[test]
fn duplicate_sheet_rejects_bad_names() {
    let mut workbook = fresh();
    assert!(matches!(
        workbook.duplicate_sheet(0, "Sheet1"),
        Err(EditError::DuplicateSheetName(_))
    ));
    assert!(matches!(
        workbook.duplicate_sheet(0, "sheet1"),
        Err(EditError::DuplicateSheetName(_))
    ));
    assert_eq!(
        workbook.duplicate_sheet(0, "a/b"),
        Err(EditError::InvalidSheetName)
    );
    assert_eq!(
        workbook.duplicate_sheet(0, ""),
        Err(EditError::InvalidSheetName)
    );
    assert_eq!(
        workbook.duplicate_sheet(4, "X"),
        Err(EditError::NoSuchSheet(4))
    );
    assert_eq!(workbook.sheets().len(), 1);
}

#[test]
fn duplicate_hidden_sheet_shows_the_copy() {
    let mut workbook = fresh();
    workbook.add_sheet("Due").unwrap();
    workbook.set_sheet_hidden(1, true).unwrap();
    let copy = workbook.duplicate_sheet(1, "Tre").unwrap();
    assert!(!workbook.sheets()[copy].hidden);
    assert!(workbook.sheets()[1].hidden);
}

#[test]
fn duplicate_sheet_points_its_self_references_at_the_copy() {
    // Excel: a formula on Sheet1 reading Sheet1!B1 reads 'Sheet1 (2)'!B1 on the copy.
    let mut workbook = book(&[("A1", "=Sheet1!B1"), ("B1", "1")]);
    workbook.duplicate_sheet(0, "Copia").unwrap();
    put(&mut workbook, 1, &[("B1", "2")]);
    assert_eq!(
        shown(&workbook, 1, "A1"),
        "2",
        "copy formula is {}",
        input(&workbook, 1, "A1")
    );
}

#[test]
fn duplicate_sheet_charts_read_the_copy() {
    // Excel: the charts of a copied sheet plot the copy's cells.
    let mut workbook = book(&[("A1", "a"), ("B1", "1")]);
    workbook
        .add_chart(
            0,
            &chart("Sheet1!$A$1:$A$1", "Sheet1!$B$1:$B$1"),
            placement(),
        )
        .unwrap();
    workbook.duplicate_sheet(0, "Copia").unwrap();
    let spec = workbook.charts(1)[0].spec.clone().unwrap();
    assert_eq!(spec.series[0].values, "Copia!$B$1:$B$1");
}

#[test]
fn duplicate_sheet_copies_local_names_pointing_at_the_copy() {
    let mut workbook = book(&[("A1", "1")]);
    workbook
        .set_defined_name("Base", Some(0), "=Sheet1!$A$1", Locale::English)
        .unwrap();
    workbook.duplicate_sheet(0, "Copia").unwrap();
    let local: Vec<_> = workbook
        .defined_names()
        .iter()
        .filter(|defined| defined.sheet == Some(1))
        .collect();
    assert_eq!(local.len(), 1);
    assert_eq!(print_formula(&local[0].expression), "Copia!$A$1");
}

#[test]
fn duplicate_sheet_keeps_other_sheets_formulas_on_the_original() {
    let mut workbook = book(&[("A1", "1")]);
    workbook.add_sheet("Due").unwrap();
    put(&mut workbook, 1, &[("A1", "=Sheet1!A1")]);
    workbook.duplicate_sheet(0, "Copia").unwrap();
    assert_eq!(input(&workbook, 2, "A1"), "=Sheet1!A1");
    assert_eq!(shown(&workbook, 2, "A1"), "1");
}

#[test]
fn move_sheet_keeps_formulas_and_local_names() {
    let mut workbook = book(&[("A1", "1")]);
    workbook.add_sheet("Due").unwrap();
    workbook.add_sheet("Tre").unwrap();
    put(&mut workbook, 1, &[("A1", "2")]);
    put(
        &mut workbook,
        2,
        &[("A1", "=Sheet1!A1+Due!A1"), ("A2", "=Loc")],
    );
    workbook
        .set_defined_name("Loc", Some(2), "=Tre!$A$1*10", Locale::English)
        .unwrap();
    workbook.move_sheet(2, 0).unwrap();
    let names: Vec<&str> = workbook
        .sheets()
        .iter()
        .map(|sheet| sheet.name.as_str())
        .collect();
    assert_eq!(names, ["Tre", "Sheet1", "Due"]);
    assert_eq!(shown(&workbook, 0, "A1"), "3");
    assert_eq!(shown(&workbook, 0, "A2"), "30");
    assert_eq!(workbook.defined_names()[0].sheet, Some(0));
    workbook.move_sheet(0, 2).unwrap();
    assert_eq!(shown(&workbook, 2, "A2"), "30");
    assert_eq!(workbook.move_sheet(0, 3), Err(EditError::NoSuchSheet(3)));
    assert_eq!(workbook.move_sheet(5, 0), Err(EditError::NoSuchSheet(5)));
}

#[test]
fn move_sheet_updates_the_sheet_function() {
    let mut workbook = book(&[("A1", "=SHEET()")]);
    workbook.add_sheet("Due").unwrap();
    assert_eq!(shown(&workbook, 0, "A1"), "1");
    workbook.move_sheet(0, 1).unwrap();
    assert_eq!(shown(&workbook, 1, "A1"), "2");
}

#[test]
fn hide_sheets_but_keep_one_shown() {
    let mut workbook = book(&[("A1", "4")]);
    workbook.add_sheet("Due").unwrap();
    put(&mut workbook, 1, &[("A1", "=Sheet1!A1*2")]);
    workbook.set_sheet_hidden(0, true).unwrap();
    assert!(workbook.sheets()[0].hidden);
    assert_eq!(shown(&workbook, 1, "A1"), "8");
    assert_eq!(
        workbook.set_sheet_hidden(1, true),
        Err(EditError::LastSheet)
    );
    workbook.set_sheet_hidden(0, false).unwrap();
    workbook.set_sheet_hidden(1, true).unwrap();
    // Removing the only shown sheet shows another.
    workbook.remove_sheet(0).unwrap();
    assert!(!workbook.sheets()[0].hidden);
}

#[test]
fn tab_colours_take_six_hex_digits() {
    let mut workbook = fresh();
    workbook.set_sheet_tab_color(0, Some("1a73e8")).unwrap();
    assert_eq!(workbook.sheets()[0].tab_color.as_deref(), Some("1A73E8"));
    workbook.set_sheet_tab_color(0, Some(" #00ff00 ")).unwrap();
    assert_eq!(workbook.sheets()[0].tab_color.as_deref(), Some("00FF00"));
    assert_eq!(
        workbook.set_sheet_tab_color(0, Some("#abc")),
        Err(EditError::InvalidStyle)
    );
    assert_eq!(
        workbook.set_sheet_tab_color(0, Some("red")),
        Err(EditError::InvalidStyle)
    );
    assert_eq!(
        workbook.set_sheet_tab_color(0, Some("#GG0000")),
        Err(EditError::InvalidStyle)
    );
    assert_eq!(workbook.sheets()[0].tab_color.as_deref(), Some("00FF00"));
    workbook.set_sheet_tab_color(0, None).unwrap();
    assert_eq!(workbook.sheets()[0].tab_color, None);
    assert_eq!(
        workbook.set_sheet_tab_color(1, None),
        Err(EditError::NoSuchSheet(1))
    );
}

#[test]
fn rename_and_remove_sheet_rewrite_formulas() {
    let mut workbook = book(&[("A1", "1")]);
    workbook.add_sheet("Due").unwrap();
    put(&mut workbook, 1, &[("A1", "=Sheet1!A1+1")]);
    workbook.rename_sheet(0, "Vendite 2026").unwrap();
    assert_eq!(input(&workbook, 1, "A1"), "='Vendite 2026'!A1+1");
    assert_eq!(shown(&workbook, 1, "A1"), "2");
    workbook.remove_sheet(0).unwrap();
    assert_eq!(shown(&workbook, 0, "A1"), "#REF!");
}

// ---------------------------------------------------------------------------------------------
// The engine's own undo history
// ---------------------------------------------------------------------------------------------

#[test]
fn edit_history_undoes_and_redoes_structural_edits() {
    let mut workbook = numbers_one_to_five();
    let mut history = EditHistory::new();
    history.record(&workbook);
    workbook.insert_rows(0, 0, 2).unwrap();
    history.record(&workbook);
    workbook
        .sort_range(0, r("A3:A7"), &[key(0, true)], false)
        .unwrap();
    history.record(&workbook);
    workbook.duplicate_sheet(0, "Copia").unwrap();
    assert!(history.undo(&mut workbook));
    assert_eq!(workbook.sheets().len(), 1);
    assert!(history.undo(&mut workbook));
    assert_eq!(shown(&workbook, 0, "A3"), "1");
    assert!(history.undo(&mut workbook));
    assert_eq!(input(&workbook, 0, "B1"), "=SUM(A1:A5)");
    assert!(!history.undo(&mut workbook));
    assert!(history.redo(&mut workbook));
    assert_eq!(input(&workbook, 0, "B3"), "=SUM(A3:A7)");
}

#[test]
fn moving_a_row_inside_a_summed_block_keeps_the_sum_over_the_block() {
    // Dragging row 2 below row 3 reorders the block A1:A4 inside it; a total over the block
    // keeps counting all four values.
    let mut workbook = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("A4", "4"),
        ("D10", "=SUM(A1:A4)"),
    ]);
    // Row 2 moved below row 3: both ends of A1:A4 stay, so the total still counts all four.
    workbook.move_rows(0, 1, 1, 3).unwrap();
    assert_eq!(input(&workbook, 0, "D10"), "=SUM(A1:A4)");
    assert_eq!(shown(&workbook, 0, "D10"), "10");
}

#[test]
fn moving_the_first_row_of_a_summed_block_past_its_end_moves_that_end() {
    // docs/editing.md: each end of a range follows its own cell, so A1:A4 becomes A3:A4.
    let mut workbook = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("A4", "4"),
        ("D10", "=SUM(A1:A4)"),
    ]);
    workbook.move_rows(0, 0, 1, 4).unwrap();
    assert_eq!(input(&workbook, 0, "D10"), "=SUM(A3:A4)");
    assert_eq!(shown(&workbook, 0, "D10"), "5");
}

#[test]
fn a_reference_to_an_empty_cell_shows_zero() {
    let workbook = book(&[("A1", "=B1"), ("A2", "=B1+0")]);
    assert_eq!(shown(&workbook, 0, "A2"), "0");
    assert_eq!(shown(&workbook, 0, "A1"), "0");
}

#[test]
fn subtotal_skips_rows_the_filter_hides() {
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
    workbook.set_auto_filter(0, Some(r("A1:B4"))).unwrap();
    workbook
        .set_filter_column(0, 0, Some(vec!["a".to_owned()]))
        .unwrap();
    assert_eq!(shown(&workbook, 0, "D1"), "5");
    assert_eq!(shown(&workbook, 0, "E1"), "5");
}
