// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

use rely_office_core::{
    ComparisonOperator, Condition, ConditionalRule, ErrorStyle, ValidationKind,
};

use super::*;
use crate::formula::print_formula;
use crate::value::Locale;

fn cell(address: &str) -> CellRef {
    CellRef::parse(address).unwrap()
}

fn range(reference: &str) -> CellRange {
    CellRange::parse(reference).unwrap()
}

fn typed(book: &mut Workbook, sheet: usize, address: &str, text: &str) {
    book.set_input(sheet, cell(address), text, Locale::English)
        .unwrap();
}

fn formula(book: &Workbook, sheet: usize, address: &str) -> String {
    book.sheets()[sheet]
        .cell(cell(address))
        .unwrap()
        .input
        .text()
}

fn expression_format(ranges: &str, formula: &str) -> ConditionalFormat {
    ConditionalFormat {
        ranges: vec![range(ranges)],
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

fn whole_number_validation(ranges: &str, minimum: &str) -> DataValidation {
    DataValidation {
        ranges: vec![range(ranges)],
        kind: ValidationKind::Whole,
        operator: ComparisonOperator::GreaterOrEqual,
        formulas: vec![minimum.to_owned()],
        allow_blank: true,
        dropdown: false,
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
fn a_formula_moved_to_another_sheet_reads_the_cells_it_read() {
    let mut book = Workbook::new();
    let other = book.add_sheet("Dati").unwrap();
    typed(&mut book, 0, "A1", "2");
    typed(&mut book, 0, "A2", "3");
    typed(&mut book, 0, "B1", "=A1*10");
    typed(&mut book, 0, "C1", "=B1+SUM(A1:A2)");
    typed(&mut book, other, "A1", "5");
    typed(&mut book, other, "A2", "7");

    book.move_range(0, (cell("B1"), cell("C1")), other, cell("C1"))
        .unwrap();

    // The cells left on the source sheet are named by it; the moved one by none, as it lands
    // on the same sheet as the formula.
    assert_eq!(formula(&book, other, "C1"), "=Foglio1!A1*10");
    assert_eq!(formula(&book, other, "D1"), "=C1+SUM(Foglio1!A1:A2)");
    assert_eq!(book.value(other, cell("C1")), Value::Number(20.0));
    assert_eq!(book.value(other, cell("D1")), Value::Number(25.0));
}

#[test]
fn the_formulas_that_read_the_moved_cells_follow_them() {
    let mut book = Workbook::new();
    let other = book.add_sheet("Dati").unwrap();
    typed(&mut book, 0, "B1", "1");
    typed(&mut book, 0, "B2", "2");
    typed(&mut book, 0, "B5", "4");
    typed(&mut book, 0, "A1", "=B1");
    typed(&mut book, 0, "A2", "=SUM(B1:B2)");
    typed(&mut book, 0, "A3", "=SUM(B1:B5)");
    typed(&mut book, other, "A1", "=Foglio1!B2*10");
    book.set_defined_name("First", None, "=Foglio1!$B$1", Locale::English)
        .unwrap();

    book.move_range(0, (cell("B1"), cell("B2")), 0, cell("D3"))
        .unwrap();

    assert_eq!(formula(&book, 0, "A1"), "=D3");
    assert_eq!(formula(&book, 0, "A2"), "=SUM(D3:D4)");
    assert_eq!(book.value(0, cell("A2")), Value::Number(3.0));
    // A range only part of which moved keeps the cells it named.
    assert_eq!(formula(&book, 0, "A3"), "=SUM(B1:B5)");
    assert_eq!(book.value(0, cell("A3")), Value::Number(4.0));
    assert_eq!(formula(&book, other, "A1"), "=Foglio1!D4*10");
    assert_eq!(book.value(other, cell("A1")), Value::Number(20.0));
    assert_eq!(
        print_formula(&book.defined_names()[0].expression),
        "Foglio1!$D$3"
    );

    // Cut to another sheet, a formula that reads the cell names that sheet.
    book.move_range(0, (cell("D3"), cell("D3")), other, cell("C1"))
        .unwrap();
    assert_eq!(formula(&book, 0, "A1"), "=Dati!C1");
    assert_eq!(book.value(0, cell("A1")), Value::Number(1.0));
    assert_eq!(
        print_formula(&book.defined_names()[0].expression),
        "Dati!$C$1"
    );
}

#[test]
fn comments_merges_and_rules_inside_the_rectangle_move_with_it() {
    let mut book = Workbook::new();
    let other = book.add_sheet("Dati").unwrap();
    typed(&mut book, 0, "B1", "1");
    book.set_comment(0, cell("B1"), "Anna", "Da controllare")
        .unwrap();
    book.set_comment(0, cell("F5"), "Anna", "Coperta dallo spostamento")
        .unwrap();
    book.merge_cells(0, (cell("B1"), cell("C1"))).unwrap();
    book.merge_cells(0, (cell("E5"), cell("E6"))).unwrap();
    book.set_conditional_formats(
        0,
        vec![
            expression_format("B1:C1", "B1>0"),
            // Only part of it lies inside: it stays, its absolute reference follows and its
            // relative one, read from each cell it covers, does not.
            expression_format("A1:B1", "AND($B$1>0,B1>0)"),
        ],
    )
    .unwrap();
    book.set_validations(0, vec![whole_number_validation("B1:C1", "$A$9")])
        .unwrap();

    book.move_range(0, (cell("B1"), cell("C1")), 0, cell("E5"))
        .unwrap();

    let sheet = &book.sheets()[0];
    assert_eq!(sheet.comment(cell("E5")).unwrap().text, "Da controllare");
    assert!(sheet.comment(cell("B1")).is_none());
    assert!(
        sheet.comment(cell("F5")).is_none(),
        "the cells the move lands on lose what they held"
    );
    assert_eq!(book.merges(0), [range("E5:F5")]);
    let formats = sheet.conditional_formats();
    assert_eq!(formats.len(), 2);
    assert_eq!(formats[0].ranges, [range("A1:B1")]);
    assert_eq!(
        formats[0].rules[0].condition,
        Condition::Expression {
            formula: "AND($E$5>0,B1>0)".to_owned()
        }
    );
    assert_eq!(formats[1].ranges, [range("E5:F5")]);
    assert_eq!(
        formats[1].rules[0].condition,
        Condition::Expression {
            formula: "E5>0".to_owned()
        }
    );
    assert_eq!(sheet.validations()[0].ranges, [range("E5:F5")]);
    assert_eq!(sheet.validations()[0].formulas, ["$A$9"]);

    // To another sheet, a moved rule names the source for the cells that stayed.
    book.move_range(0, (cell("E5"), cell("F5")), other, cell("A1"))
        .unwrap();
    let moved = &book.sheets()[other];
    assert_eq!(book.merges(other), [range("A1:B1")]);
    assert_eq!(moved.comment(cell("A1")).unwrap().text, "Da controllare");
    assert_eq!(moved.conditional_formats()[0].ranges, [range("A1:B1")]);
    assert_eq!(moved.validations()[0].ranges, [range("A1:B1")]);
    assert_eq!(moved.validations()[0].formulas, ["Foglio1!$A$9"]);
    assert!(book.sheets()[0].validations().is_empty());
    assert_eq!(book.sheets()[0].conditional_formats().len(), 1);
}
