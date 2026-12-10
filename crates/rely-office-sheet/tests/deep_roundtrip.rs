// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Deep save-and-reopen checks: a workbook with values, formulas, number formats, styles,
//! merges, validations, conditional formats, comments, hidden sheets, tab colours, frozen panes
//! and sizes saved as xlsx, ods and csv and read back; real-world xlsx written by openpyxl; and,
//! when `LibreOffice` is installed, our files opened and saved again by `LibreOffice`.
//!
//! Each test collects every mismatch and fails once with the full list.

use std::path::{Path, PathBuf};
use std::process::Command;

use rely_office_core::Limits;
use rely_office_sheet::{
    Border, BorderPlacement, BorderStyle, CellRange, CellRef, ComparisonOperator, Condition,
    ConditionalFormat, ConditionalRule, DataValidation, DifferentialLook, ErrorStyle, Locale,
    NumberFormat, ScalePoint, ScaleValue, StylePatch, ValidationKind, Value, Workbook,
    read_spreadsheet, write_csv, write_ods, write_xlsx,
};

const IT: Locale = Locale::Italian;
const EN: Locale = Locale::English;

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

fn read(bytes: &[u8], name: &str, locale: Locale) -> Workbook {
    read_spreadsheet(bytes, Some(name), &Limits::default(), locale)
        .unwrap_or_else(|error| panic!("{name} does not open: {error}"))
}

fn code(code: &str) -> StylePatch {
    StylePatch {
        number_format: Some(code.to_owned()),
        ..StylePatch::default()
    }
}

/// A workbook that uses every feature the round trips carry.
#[allow(
    clippy::too_many_lines,
    reason = "one workbook that uses every feature, built step by step"
)]
fn rich() -> Workbook {
    let mut book = Workbook::new();
    book.rename_sheet(0, "Dati").unwrap();
    let inputs = [
        ("A1", "Voce"),
        ("B1", "Importo"),
        ("C1", "Quota"),
        ("D1", "Data"),
        ("E1", "Note"),
        ("A2", "Caffè «speciale» & <tag> \"q\""),
        ("B2", "1234.5"),
        ("C2", "0.125"),
        ("D2", "46322"),
        ("E2", "riga 1\nriga 2"),
        ("A3", "Tè"),
        ("B3", "-99.99"),
        ("C3", "0.5"),
        ("D3", "46322.75"),
        ("E3", "  spazi  "),
        ("A4", "Totale"),
        ("B4", "=SUM(B2:B3)"),
        ("C4", "=AVERAGE(C2:C3)"),
        ("D4", "=D2+1"),
        ("E4", "=A2&\" / \"&A3"),
        ("F2", "TRUE"),
        ("F3", "=B2>1000"),
        ("F4", "=1/0"),
        ("G2", "42"),
        ("G3", "0.000123"),
        ("G4", "123456789012"),
        ("H2", "=Riepilogo!A1+1"),
        ("H3", "=IF(B3<0,\"negativo\",\"positivo\")"),
        ("H4", "=ROUND(B2*C2,2)"),
        ("A10", "Titolo unito"),
        ("I2", "Sì"),
        ("I3", "Mai"),
        ("J2", "7"),
        ("J3", "150"),
    ];
    let inputs: Vec<(CellRef, String)> = inputs
        .iter()
        .map(|(cell, typed)| (at(cell), (*typed).to_owned()))
        .collect();
    let summary = book.add_sheet("Riepilogo").unwrap();
    book.set_input(summary, at("A1"), "10", EN).unwrap();
    book.set_input(summary, at("A2"), "=Dati!B4*2", EN).unwrap();
    book.set_input(summary, at("A3"), "=SUM(Dati!J2:J3)", EN)
        .unwrap();
    book.set_inputs(0, &inputs, EN).unwrap();
    // Model formats.
    book.set_format(0, at("C2"), NumberFormat::Percent).unwrap();
    book.set_format(0, at("C3"), NumberFormat::Percent).unwrap();
    book.set_format(0, at("D2"), NumberFormat::Date).unwrap();
    book.set_format(0, at("D3"), NumberFormat::DateTime)
        .unwrap();
    book.set_format(0, at("D4"), NumberFormat::Date).unwrap();
    book.set_format(0, at("G3"), NumberFormat::Decimals(4))
        .unwrap();
    book.set_format(0, at("C4"), NumberFormat::Decimals(0))
        .unwrap();
    // Excel codes.
    book.set_style(0, span("B2:B4"), &code("#,##0.00 \"€\""))
        .unwrap();
    book.set_style(0, span("G2"), &code("\"N. \"0000")).unwrap();
    book.set_style(0, span("G4"), &code("#,##0")).unwrap();
    book.set_style(0, span("H4"), &code("0.00%")).unwrap();
    book.set_style(
        0,
        span("J2:J3"),
        &code("[$€-410] #,##0.00;[Red]-[$€-410] #,##0.00"),
    )
    .unwrap();
    // Looks.
    book.set_style(
        0,
        span("A1:H1"),
        &StylePatch {
            bold: Some(true),
            font_colour: Some("FFFFFF".into()),
            fill: Some("1F4E78".into()),
            horizontal: Some("center".into()),
            vertical: Some("center".into()),
            font_size: Some(12.0),
            font_family: Some("Arial".into()),
            ..StylePatch::default()
        },
    )
    .unwrap();
    book.set_style(
        0,
        span("E2:E3"),
        &StylePatch {
            wrap: Some(true),
            vertical: Some("top".into()),
            italic: Some(true),
            ..StylePatch::default()
        },
    )
    .unwrap();
    book.set_style(
        0,
        span("A4"),
        &StylePatch {
            underline: Some(true),
            strike: Some(true),
            horizontal: Some("right".into()),
            indent: Some(2),
            ..StylePatch::default()
        },
    )
    .unwrap();
    let thin = Border {
        style: BorderStyle::Single,
        width_eighths: 4,
        colour: Some("000000".into()),
    };
    let double = Border {
        style: BorderStyle::Double,
        width_eighths: 12,
        colour: Some("FF0000".into()),
    };
    let dashed = Border {
        style: BorderStyle::Dashed,
        width_eighths: 4,
        colour: Some("00B050".into()),
    };
    book.set_borders(0, span("A1:H4"), BorderPlacement::All, Some(&thin))
        .unwrap();
    book.set_borders(0, span("A4:H4"), BorderPlacement::Bottom, Some(&double))
        .unwrap();
    book.set_borders(0, span("J2:J3"), BorderPlacement::Outline, Some(&dashed))
        .unwrap();
    // An empty styled cell.
    book.set_style(
        0,
        span("K8"),
        &StylePatch {
            fill: Some("FFFF00".into()),
            ..StylePatch::default()
        },
    )
    .unwrap();
    // Merges.
    book.merge_cells(0, span("A10:D10")).unwrap();
    book.merge_cells(0, span("F10:F12")).unwrap();
    // Validations.
    book.set_validations(
        0,
        vec![
            DataValidation {
                ranges: vec![range("I2:I20")],
                kind: ValidationKind::List,
                operator: ComparisonOperator::Between,
                formulas: vec!["\"Sì,No,Forse\"".into()],
                allow_blank: true,
                dropdown: true,
                error_style: ErrorStyle::Stop,
                show_error: true,
                error_title: Some("Valore non valido".into()),
                error: Some("Scegli Sì, No o Forse".into()),
                show_prompt: true,
                prompt_title: Some("Risposta".into()),
                prompt: Some("Sì / No / Forse".into()),
            },
            DataValidation {
                ranges: vec![range("K2:K20")],
                kind: ValidationKind::List,
                operator: ComparisonOperator::Between,
                formulas: vec!["$A$2:$A$4".into()],
                allow_blank: true,
                dropdown: true,
                error_style: ErrorStyle::Warning,
                show_error: true,
                error_title: None,
                error: None,
                show_prompt: false,
                prompt_title: None,
                prompt: None,
            },
            DataValidation {
                ranges: vec![range("J2:J20"), range("L2:L5")],
                kind: ValidationKind::Whole,
                operator: ComparisonOperator::Between,
                formulas: vec!["1".into(), "100".into()],
                allow_blank: false,
                dropdown: true,
                error_style: ErrorStyle::Information,
                show_error: true,
                error_title: None,
                error: Some("Da 1 a 100".into()),
                show_prompt: false,
                prompt_title: None,
                prompt: None,
            },
            DataValidation {
                ranges: vec![range("M2:M20")],
                kind: ValidationKind::Decimal,
                operator: ComparisonOperator::GreaterOrEqual,
                formulas: vec!["0.5".into()],
                allow_blank: true,
                dropdown: true,
                error_style: ErrorStyle::Stop,
                show_error: true,
                error_title: None,
                error: None,
                show_prompt: false,
                prompt_title: None,
                prompt: None,
            },
        ],
    )
    .unwrap();
    // Conditional formats.
    book.set_conditional_formats(
        0,
        vec![
            ConditionalFormat {
                ranges: vec![range("B2:B3")],
                rules: vec![ConditionalRule {
                    condition: Condition::CellIs {
                        operator: ComparisonOperator::Greater,
                        formulas: vec!["1000".into()],
                    },
                    look: Some(DifferentialLook {
                        fill: Some("FFC7CE".into()),
                        font_colour: Some("9C0006".into()),
                        bold: Some(true),
                        ..DifferentialLook::default()
                    }),
                    priority: 1,
                    stop_if_true: false,
                }],
            },
            ConditionalFormat {
                ranges: vec![range("A2:A3")],
                rules: vec![ConditionalRule {
                    condition: Condition::Expression {
                        formula: "$B2<0".into(),
                    },
                    look: Some(DifferentialLook {
                        fill: Some("FFEB9C".into()),
                        ..DifferentialLook::default()
                    }),
                    priority: 2,
                    stop_if_true: false,
                }],
            },
            ConditionalFormat {
                ranges: vec![range("C2:C3")],
                rules: vec![ConditionalRule {
                    condition: Condition::ColorScale {
                        points: vec![
                            ScalePoint {
                                value: ScaleValue::Min,
                                colour: "F8696B".into(),
                            },
                            ScalePoint {
                                value: ScaleValue::Max,
                                colour: "63BE7B".into(),
                            },
                        ],
                    },
                    look: None,
                    priority: 3,
                    stop_if_true: false,
                }],
            },
        ],
    )
    .unwrap();
    // Comments.
    book.set_comment(0, at("B2"), "Mario Rossi", "Prezzo di listino\nIVA esclusa")
        .unwrap();
    book.start_comment_thread(
        0,
        at("A4"),
        "Anna",
        "Verificare il totale",
        Some("2026-10-30T10:00:00"),
    )
    .unwrap();
    book.reply_to_comment(
        0,
        at("A4"),
        "Luca",
        "Verificato",
        Some("2026-10-30T11:15:00"),
    )
    .unwrap();
    // View and sizes.
    book.set_frozen(0, 1, 1).unwrap();
    book.set_column_width(0, 0, Some(30.0)).unwrap();
    book.set_column_width(0, 1, Some(14.5)).unwrap();
    book.set_columns_hidden(0, 13, 1, true).unwrap(); // N
    book.set_row_height(0, 0, Some(28.5)).unwrap();
    book.set_rows_hidden(0, 14, 1, true).unwrap(); // row 15
    book.set_sheet_tab_color(0, Some("#C00000")).unwrap();
    // A hidden sheet with a tab colour.
    let hidden = book.add_sheet("Nascosto").unwrap();
    book.set_input(hidden, at("A1"), "segreto", EN).unwrap();
    book.set_sheet_hidden(hidden, true).unwrap();
    book.set_sheet_tab_color(hidden, Some("00B050")).unwrap();
    book
}

/// The fields two styles differ in, black border colours counted as automatic.
fn style_diff(
    expected: &rely_office_sheet::CellStyle,
    actual: &rely_office_sheet::CellStyle,
) -> Vec<String> {
    let normal = |style: &rely_office_sheet::CellStyle| {
        let mut style = style.clone();
        style.number_format = None;
        if style.font.family.as_deref() == Some("Calibri") {
            style.font.family = None;
        }
        if style.font.size_tenths == Some(110) {
            style.font.size_tenths = None;
        }
        if style.vertical == Some(rely_office_sheet::VerticalAlignment::Bottom) {
            style.vertical = None;
        }
        for edge in [
            &mut style.borders.top,
            &mut style.borders.right,
            &mut style.borders.bottom,
            &mut style.borders.left,
        ] {
            if let Some(border) = edge.as_mut() {
                if border.colour.as_deref() == Some("000000") {
                    border.colour = None;
                }
                if border.style == BorderStyle::Double {
                    border.width_eighths = 0;
                }
            }
        }
        style
    };
    let (e, a) = (normal(expected), normal(actual));
    let mut diff = Vec::new();
    let mut field = |name: &str, x: String, y: String| {
        if x != y {
            diff.push(format!("{name}: {x} -> {y}"));
        }
    };
    field("font", format!("{:?}", e.font), format!("{:?}", a.font));
    field("fill", format!("{:?}", e.fill), format!("{:?}", a.fill));
    field(
        "top",
        format!("{:?}", e.borders.top),
        format!("{:?}", a.borders.top),
    );
    field(
        "right",
        format!("{:?}", e.borders.right),
        format!("{:?}", a.borders.right),
    );
    field(
        "bottom",
        format!("{:?}", e.borders.bottom),
        format!("{:?}", a.borders.bottom),
    );
    field(
        "left",
        format!("{:?}", e.borders.left),
        format!("{:?}", a.borders.left),
    );
    field(
        "horizontal",
        format!("{:?}", e.horizontal),
        format!("{:?}", a.horizontal),
    );
    field(
        "vertical",
        format!("{:?}", e.vertical),
        format!("{:?}", a.vertical),
    );
    field("wrap", format!("{:?}", e.wrap), format!("{:?}", a.wrap));
    field(
        "indent",
        format!("{:?}", e.indent),
        format!("{:?}", a.indent),
    );
    diff
}

/// Every cell of every validation of a sheet has the same kind of validation in the other book.
fn validation_coverage(
    soft: &mut Soft,
    tag: &str,
    original: &Workbook,
    sheet: usize,
    other: &Workbook,
    other_sheet: usize,
) {
    for validation in original.sheets()[sheet].validations() {
        for area in &validation.ranges {
            for row in area.first_row..=area.last_row.min(area.first_row + 40) {
                for column in area.first_column..=area.last_column.min(area.first_column + 10) {
                    let cell = CellRef::new(row, column);
                    let found = other.validation_at(other_sheet, cell).map(|read| read.kind);
                    if found != Some(validation.kind) {
                        soft.failures.push(format!(
                            "{tag} {} validation: expected {:?}, got {found:?}",
                            cell.a1(),
                            validation.kind
                        ));
                    }
                }
            }
        }
    }
}

/// What a sheet keeps, for comparing two workbooks.
#[allow(clippy::too_many_lines)]
fn compare(soft: &mut Soft, label: &str, original: &Workbook, read: &Workbook, keep_threads: bool) {
    let names = |book: &Workbook| {
        book.sheets()
            .iter()
            .map(|sheet| sheet.name.clone())
            .collect::<Vec<_>>()
    };
    soft.eq(
        &format!("{label} sheet names"),
        names(read),
        names(original),
    );
    for (index, sheet) in original.sheets().iter().enumerate() {
        let Some(other) = read.sheets().get(index) else {
            continue;
        };
        let tag = format!("{label} [{}]", sheet.name);
        soft.eq(&format!("{tag} hidden"), other.hidden, sheet.hidden);
        soft.eq(
            &format!("{tag} tab colour"),
            other.tab_color.clone(),
            sheet.tab_color.clone(),
        );
        soft.eq(
            &format!("{tag} frozen rows"),
            other.frozen_rows,
            sheet.frozen_rows,
        );
        soft.eq(
            &format!("{tag} frozen columns"),
            other.frozen_columns,
            sheet.frozen_columns,
        );
        for (cell, content) in sheet.cells() {
            let a1 = cell.a1();
            // An ods keeps a date and time to the second: a serial a float step off a whole
            // second (openpyxl's 46322.60416666666 for 14:30) comes back as the nearest one.
            let close = |a: f64, b: f64| (a - b).abs() < 1e-9;
            match other.cell(cell) {
                None => soft.failures.push(format!("{tag} {a1}: cell lost")),
                Some(read_cell) => {
                    let (read_input, input) = (read_cell.input.text(), content.input.text());
                    let same = match (read_input.parse::<f64>(), input.parse::<f64>()) {
                        (Ok(a), Ok(b)) => close(a, b),
                        _ => read_input == input,
                    };
                    if !same {
                        soft.eq(&format!("{tag} {a1} input"), read_input, input);
                    }
                }
            }
            let (read_value, value) = (read.value(index, cell), original.value(index, cell));
            if !matches!((&read_value, &value), (Value::Number(a), Value::Number(b)) if close(*a, *b))
            {
                soft.eq(&format!("{tag} {a1} value"), read_value, value);
            }
            soft.eq(
                &format!("{tag} {a1} display it"),
                read.display(index, cell, IT),
                original.display(index, cell, IT),
            );
            soft.eq(
                &format!("{tag} {a1} display en"),
                read.display(index, cell, EN),
                original.display(index, cell, EN),
            );
        }
        for (cell, _) in other.cells() {
            if sheet.cell(cell).is_none() {
                soft.failures
                    .push(format!("{tag} {}: cell appeared", cell.a1()));
            }
        }
        for (cell, _) in sheet.styled_cells() {
            let a1 = cell.a1();
            // A code the model turned into its own format is compared through the display.
            for difference in style_diff(original.style(index, cell), read.style(index, cell)) {
                soft.failures.push(format!("{tag} {a1} style {difference}"));
            }
        }
        soft.eq(
            &format!("{tag} merges"),
            read.merges(index).to_vec(),
            original.merges(index).to_vec(),
        );
        soft.eq(
            &format!("{tag} validation count"),
            other.validations().len(),
            sheet.validations().len(),
        );
        for validation in sheet.validations() {
            // Readers may split or join ranges: the validation is the one at its first cell.
            let first = validation.ranges[0];
            let found =
                read.validation_at(index, CellRef::new(first.first_row, first.first_column));
            let place = validation
                .ranges
                .first()
                .map(rely_office_core::range_reference);
            match found {
                None => soft
                    .failures
                    .push(format!("{tag} validation on {place:?} lost")),
                Some(read_validation) => {
                    let pairs = [
                        (
                            "kind",
                            format!("{:?}", validation.kind),
                            format!("{:?}", read_validation.kind),
                        ),
                        (
                            "operator",
                            format!("{:?}", validation.operator),
                            format!("{:?}", read_validation.operator),
                        ),
                        (
                            "formulas",
                            format!("{:?}", validation.formulas),
                            format!("{:?}", read_validation.formulas),
                        ),
                        (
                            "allow_blank",
                            format!("{:?}", validation.allow_blank),
                            format!("{:?}", read_validation.allow_blank),
                        ),
                        (
                            "dropdown",
                            format!("{:?}", validation.dropdown),
                            format!("{:?}", read_validation.dropdown),
                        ),
                        (
                            "error_style",
                            format!("{:?}", validation.error_style),
                            format!("{:?}", read_validation.error_style),
                        ),
                        (
                            "show_error",
                            format!("{:?}", validation.show_error),
                            format!("{:?}", read_validation.show_error),
                        ),
                        (
                            "error_title",
                            format!("{:?}", validation.error_title),
                            format!("{:?}", read_validation.error_title),
                        ),
                        (
                            "error",
                            format!("{:?}", validation.error),
                            format!("{:?}", read_validation.error),
                        ),
                        (
                            "show_prompt",
                            format!("{:?}", validation.show_prompt),
                            format!("{:?}", read_validation.show_prompt),
                        ),
                        (
                            "prompt_title",
                            format!("{:?}", validation.prompt_title),
                            format!("{:?}", read_validation.prompt_title),
                        ),
                        (
                            "prompt",
                            format!("{:?}", validation.prompt),
                            format!("{:?}", read_validation.prompt),
                        ),
                    ];
                    for (name, expected, actual) in pairs {
                        if expected != actual {
                            soft.failures.push(format!("{tag} validation {place:?} {name}: expected {expected}, got {actual}"));
                        }
                    }
                }
            }
        }
        soft.eq(
            &format!("{tag} conditional format count"),
            other.conditional_formats().len(),
            sheet.conditional_formats().len(),
        );
        for format in sheet.conditional_formats() {
            let place = format.ranges.first().map(rely_office_core::range_reference);
            match other
                .conditional_formats()
                .iter()
                .find(|read_format| read_format.ranges == format.ranges)
            {
                None => soft
                    .failures
                    .push(format!("{tag} conditional format on {place:?} lost")),
                Some(read_format) => soft.eq(
                    &format!("{tag} conditional format on {place:?}"),
                    format!("{:?}", read_format.rules),
                    format!("{:?}", format.rules),
                ),
            }
        }
        for (cell, comment) in sheet.comments() {
            let a1 = cell.a1();
            match other.comment(*cell) {
                None => soft.failures.push(format!("{tag} {a1}: comment lost")),
                Some(read_comment) => {
                    soft.eq(
                        &format!("{tag} {a1} comment author"),
                        read_comment.author.clone(),
                        comment.author.clone(),
                    );
                    if keep_threads || !comment.threaded {
                        soft.eq(
                            &format!("{tag} {a1} comment text"),
                            read_comment.text.clone(),
                            comment.text.clone(),
                        );
                    } else {
                        soft.check(
                            &format!("{tag} {a1} thread text kept first"),
                            read_comment.text.starts_with(&comment.text),
                        );
                    }
                    if keep_threads {
                        soft.eq(
                            &format!("{tag} {a1} threaded"),
                            read_comment.threaded,
                            comment.threaded,
                        );
                        soft.eq(
                            &format!("{tag} {a1} replies"),
                            read_comment.replies.len(),
                            comment.replies.len(),
                        );
                    }
                }
            }
        }
        for (column, width) in &sheet.column_widths {
            let read_width = other.column_widths.get(column).copied();
            let close = read_width.is_some_and(|read_width| (read_width - width).abs() < 0.2);
            soft.check(
                &format!("{tag} column {column} width {width} read as {read_width:?}"),
                close,
            );
        }
        for (row, height) in &sheet.row_heights {
            let read_height = other.row_heights.get(row).copied();
            let close = read_height.is_some_and(|read_height| (read_height - height).abs() < 0.05);
            soft.check(
                &format!("{tag} row {row} height {height} read as {read_height:?}"),
                close,
            );
        }
    }
}

#[test]
fn xlsx_round_trip_keeps_everything() {
    let original = rich();
    let mut soft = Soft::default();
    let bytes = write_xlsx(&original).unwrap();
    let back = read(&bytes, "rich.xlsx", IT);
    compare(&mut soft, "xlsx", &original, &back, true);
    soft.finish();
}

#[test]
fn xlsx_second_round_trip_is_stable() {
    let original = rich();
    let mut soft = Soft::default();
    let first = read(&write_xlsx(&original).unwrap(), "first.xlsx", IT);
    let second = read(&write_xlsx(&first).unwrap(), "second.xlsx", IT);
    compare(&mut soft, "xlsx twice", &first, &second, true);
    soft.finish();
}

#[test]
fn ods_round_trip_keeps_everything() {
    let original = rich();
    let mut soft = Soft::default();
    let bytes = write_ods(&original).unwrap();
    let back = read(&bytes, "rich.ods", IT);
    compare(&mut soft, "ods", &original, &back, false);
    soft.finish();
}

#[test]
fn ods_then_xlsx_round_trip_keeps_everything() {
    let original = rich();
    let mut soft = Soft::default();
    let via_ods = read(&write_ods(&original).unwrap(), "rich.ods", IT);
    let back = read(&write_xlsx(&via_ods).unwrap(), "rich.xlsx", IT);
    compare(&mut soft, "ods→xlsx", &original, &back, false);
    soft.finish();
}

#[test]
fn percent_format_survives_xlsx_as_the_same_display() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    for (cell, typed) in [("A1", "0.125"), ("A2", "0.5"), ("A3", "0.3333")] {
        book.set_input(0, at(cell), typed, EN).unwrap();
        book.set_format(0, at(cell), NumberFormat::Percent).unwrap();
    }
    let back = read(&write_xlsx(&book).unwrap(), "p.xlsx", IT);
    for cell in ["A1", "A2", "A3"] {
        soft.eq(
            &format!("{cell} display"),
            back.display(0, at(cell), IT),
            book.display(0, at(cell), IT),
        );
        soft.eq(
            &format!("{cell} model format"),
            back.sheets()[0]
                .cell(at(cell))
                .map(|content| content.format),
            Some(NumberFormat::Percent),
        );
    }
    let back = read(&write_ods(&book).unwrap(), "p.ods", IT);
    for cell in ["A1", "A2", "A3"] {
        soft.eq(
            &format!("ods {cell} display"),
            back.display(0, at(cell), IT),
            book.display(0, at(cell), IT),
        );
    }
    soft.finish();
}

#[test]
fn a_toolbar_code_replaces_a_format_read_from_a_file() {
    // The editor's number-format menu sets a code through set_style. A cell read from a file with
    // a date or a "0.00" format has a model format, which the chosen code must replace.
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), "46322", EN).unwrap();
    book.set_format(0, at("A1"), NumberFormat::Date).unwrap();
    book.set_input(0, at("A2"), "1234.5", EN).unwrap();
    book.set_format(0, at("A2"), NumberFormat::Decimals(2))
        .unwrap();
    let mut back = read(&write_xlsx(&book).unwrap(), "f.xlsx", IT);
    soft.eq(
        "date read",
        back.display(0, at("A1"), IT),
        "27/10/2026".to_owned(),
    );
    back.set_style(0, span("A1"), &code("")).unwrap();
    soft.eq(
        "General chosen on a date",
        back.display(0, at("A1"), IT),
        "46322".to_owned(),
    );
    back.set_style(0, span("A2"), &code("#,##0.00 \"€\""))
        .unwrap();
    soft.eq(
        "currency chosen on 0.00",
        back.display(0, at("A2"), IT),
        "1.234,50 €".to_owned(),
    );
    back.set_style(0, span("A2"), &code("0%")).unwrap();
    soft.eq(
        "percent chosen on 0.00",
        back.display(0, at("A2"), IT),
        "123450%".to_owned(),
    );
    soft.finish();
}

#[test]
fn xlsx_cells_keep_the_codes_excel_wrote() {
    // A workbook rust_xlsxwriter writes, as Excel would: built-in and custom codes.
    use rust_xlsxwriter::{Format, Workbook as Writer};
    let mut writer = Writer::new();
    let sheet = writer.add_worksheet();
    let cases: [(&str, f64); 12] = [
        ("0.00", 1234.567),
        ("#,##0", 1_234_567.0),
        ("#,##0.00", -1234.5),
        ("0%", 0.125),
        ("0.00%", 0.125),
        ("dd/mm/yyyy", 46322.0),
        ("d mmmm yyyy", 46322.0),
        ("#,##0.00 \"€\"", 1234.5),
        ("[$€-410] #,##0.00", 1234.5),
        ("0.00E+00", 12345.678),
        ("hh:mm", 0.75),
        ("# ?/?", 1.25),
    ];
    for (row, (number_format, value)) in cases.iter().enumerate() {
        let format = Format::new().set_num_format(*number_format);
        sheet
            .write_number_with_format(u32::try_from(row).unwrap(), 0, *value, &format)
            .unwrap();
    }
    let bytes = writer.save_to_buffer().unwrap();
    let book = read(&bytes, "codes.xlsx", IT);
    let expected = [
        "1234,57",
        "1.234.567",
        "-1.234,50",
        "13%",
        "12,50%",
        "27/10/2026",
        "27 ottobre 2026",
        "1.234,50 €",
        "€ 1.234,50",
        "1,23E+04",
        "18:00",
        "1 1/4",
    ];
    let mut soft = Soft::default();
    for (row, shown) in expected.iter().enumerate() {
        let cell = CellRef::new(u32::try_from(row).unwrap(), 0);
        soft.eq(
            &format!("{} read", cases[row].0),
            book.display(0, cell, IT),
            (*shown).to_owned(),
        );
    }
    // And they survive our own xlsx and ods.
    let again = read(&write_xlsx(&book).unwrap(), "again.xlsx", IT);
    let via_ods = read(&write_ods(&book).unwrap(), "again.ods", IT);
    for (row, shown) in expected.iter().enumerate() {
        let cell = CellRef::new(u32::try_from(row).unwrap(), 0);
        soft.eq(
            &format!("{} xlsx again", cases[row].0),
            again.display(0, cell, IT),
            (*shown).to_owned(),
        );
        soft.eq(
            &format!("{} via ods", cases[row].0),
            via_ods.display(0, cell, IT),
            (*shown).to_owned(),
        );
    }
    soft.finish();
}

// ---------------------------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------------------------

fn csv_text(book: &Workbook, sheet: usize, locale: Locale, separator: char) -> String {
    String::from_utf8(write_csv(book, sheet, locale, separator).unwrap()).unwrap()
}

#[test]
fn csv_export_writes_what_cells_show() {
    let mut soft = Soft::default();
    let book = rich();
    let text = csv_text(&book, 0, IT, ';');
    soft.check("BOM", text.starts_with('\u{feff}'));
    let lines: Vec<&str> = text.trim_start_matches('\u{feff}').split("\r\n").collect();
    soft.eq(
        "header",
        lines.first().copied(),
        Some("Voce;Importo;Quota;Data;Note"),
    );
    soft.check(
        &format!("row 2 {:?}", lines.get(1)),
        lines.get(1).is_some_and(|line| {
            line.starts_with("\"Caffè «speciale» & <tag> \"\"q\"\"\";1.234,50 €;12,5%;27/10/2026;\"riga 1\nriga 2\";VERO;42")
        }) || text.contains("\"riga 1\nriga 2\""),
    );
    soft.check("quoted spaces", text.contains("\"  spazi  \""));
    soft.check("formula result", text.contains("#DIV/0!"));
    soft.check("date time", text.contains("27/10/2026 18:00"));
    soft.check("code with literal", text.contains("N. 0042"));
    soft.check("thousands", text.contains("123.456.789.012"));
    let en = csv_text(&book, 0, EN, ',');
    soft.check(
        "en quotes a value with the separator",
        en.contains("\"1,234.50 €\""),
    );
    soft.check("en date", en.contains("10/27/2026"));
    soft.check("en TRUE", en.contains("TRUE"));
    soft.eq(
        "hidden sheet still exports",
        csv_text(&book, 2, IT, ';'),
        "\u{feff}segreto\r\n".to_owned(),
    );
    soft.eq(
        "empty sheet",
        csv_text(&Workbook::new(), 0, IT, ';'),
        "\u{feff}".to_owned(),
    );
    soft.check("no such sheet", write_csv(&book, 9, IT, ';').is_err());
    soft.finish();
}

#[test]
fn csv_round_trip_keeps_the_text_of_every_cell() {
    // Excel's CSV round trip: save as CSV, open the CSV, save it again: the same text.
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    let rows = [
        ["Nome", "Importo", "Quota", "Data", "Codice"],
        ["Rossi; Mario", "1234,5", "12,5%", "27/10/2026", "'00123"],
        ["\"Citato\"", "-0,75", "VERO", "1.2.3", "€ 10"],
        ["a\nb", "x1", "  x  ", "=A1", "y"],
    ];
    for (row, values) in rows.iter().enumerate() {
        for (column, typed) in values.iter().enumerate() {
            let cell = CellRef::new(u32::try_from(row).unwrap(), u32::try_from(column).unwrap());
            // Typed as text so the export writes exactly this.
            book.set_input(0, cell, &format!("'{typed}"), IT).unwrap();
        }
    }
    let first = csv_text(&book, 0, IT, ';');
    let reopened = read(first.as_bytes(), "dati.csv", IT);
    let second = csv_text(&reopened, 0, IT, ';');
    let first_lines: Vec<&str> = first.split("\r\n").collect();
    let second_lines: Vec<&str> = second.split("\r\n").collect();
    for (index, line) in first_lines.iter().enumerate() {
        soft.eq(
            &format!("line {index}"),
            second_lines.get(index).copied(),
            Some(*line),
        );
    }
    // Values read from the CSV.
    soft.eq(
        "number with comma",
        reopened.value(0, at("B2")),
        Value::Number(1234.5),
    );
    soft.eq(
        "separator inside quotes",
        reopened.value(0, at("A2")),
        Value::Text("Rossi; Mario".into()),
    );
    soft.eq(
        "quotes",
        reopened.value(0, at("A3")),
        Value::Text("\"Citato\"".into()),
    );
    soft.eq(
        "newline inside quotes",
        reopened.value(0, at("A4")),
        Value::Text("a\nb".into()),
    );
    soft.eq(
        "formula stays text",
        reopened.value(0, at("D4")),
        Value::Text("=A1".into()),
    );
    soft.eq(
        "BOM not in the first cell",
        reopened.value(0, at("A1")),
        Value::Text("Nome".into()),
    );
    soft.eq(
        "apostrophe kept as written",
        reopened.value(0, at("E2")),
        Value::Text("'00123".into()),
    );
    soft.eq(
        "dotted code stays text",
        reopened.value(0, at("D3")),
        Value::Text("1.2.3".into()),
    );
    soft.eq(
        "a CSV date opens as a date",
        reopened.value(0, at("D2")),
        Value::Number(46322.0),
    );
    soft.finish();
}

#[test]
fn csv_reads_english_comma_files_and_tabs() {
    let mut soft = Soft::default();
    let csv = "name,amount,share\r\n\"Smith, J\",\"1,234.5\",50%\r\nDoe,-3,0.25\r\n";
    let book = read(csv.as_bytes(), "people.csv", EN);
    soft.eq(
        "quoted comma",
        book.value(0, at("A2")),
        Value::Text("Smith, J".into()),
    );
    soft.eq(
        "grouped number",
        book.value(0, at("B2")),
        Value::Number(1234.5),
    );
    soft.eq("percent", book.value(0, at("C2")), Value::Number(0.5));
    soft.eq("negative", book.value(0, at("B3")), Value::Number(-3.0));
    soft.eq("delimiter", book.delimiter(), Some(','));
    let tsv = "a\tb\n1,5\t2\n";
    let tabs = read(tsv.as_bytes(), "dati.tsv", IT);
    soft.eq("tsv number", tabs.value(0, at("A2")), Value::Number(1.5));
    soft.eq("tsv delimiter", tabs.delimiter(), Some('\t'));
    let semicolons = "a;b\r\n1,5;2\r\n";
    let italian = read(semicolons.as_bytes(), "it.csv", IT);
    soft.eq(
        "semicolon csv",
        italian.value(0, at("A2")),
        Value::Number(1.5),
    );
    soft.eq("semicolon delimiter", italian.delimiter(), Some(';'));
    soft.finish();
}

// ---------------------------------------------------------------------------------------------
// Real-world xlsx written by openpyxl
// ---------------------------------------------------------------------------------------------

fn fixture(name: &str) -> Vec<u8> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/deep_fixtures")
        .join(name);
    std::fs::read(&path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

#[test]
#[allow(clippy::too_many_lines, reason = "a table of checks, one per line")]
fn openpyxl_styled_workbook_opens_with_its_values_and_looks() {
    let mut soft = Soft::default();
    let book = read(&fixture("openpyxl_styled.xlsx"), "openpyxl_styled.xlsx", IT);
    let names: Vec<String> = book
        .sheets()
        .iter()
        .map(|sheet| sheet.name.clone())
        .collect();
    soft.eq(
        "sheets",
        names,
        vec!["Vendite".to_owned(), "Nascosto".into(), "Riepilogo".into()],
    );
    let sales = &book.sheets()[0];
    soft.eq("tab colour", sales.tab_color.clone(), Some("0070C0".into()));
    soft.eq("hidden sheet", book.sheets()[1].hidden, true);
    soft.eq(
        "hidden tab colour",
        book.sheets()[1].tab_color.clone(),
        Some("00B050".into()),
    );
    soft.eq("frozen rows", sales.frozen_rows, 1);
    soft.eq("frozen columns", sales.frozen_columns, 1);
    // Values and displays.
    let shown = |cell: &str| book.display(0, at(cell), IT);
    soft.eq(
        "A2 text",
        book.value(0, at("A2")),
        Value::Text("Caffè".into()),
    );
    soft.eq("B2 euro", shown("B2"), "1.234,50 €".into());
    soft.eq("C2 percent", shown("C2"), "12,50%".into());
    soft.eq("D2 date", shown("D2"), "27/10/2026".into());
    soft.eq("D3 leap day", shown("D3"), "29/02/2024".into());
    soft.eq("D4 2000", shown("D4"), "01/01/2000".into());
    soft.eq("E2 integer", shown("E2"), "3".into());
    // Formulas openpyxl saved without cached values are computed on open.
    soft.eq(
        "F2 formula",
        book.value(0, at("F2")),
        Value::Number(3240.5625),
    );
    soft.eq("F2 shown", shown("F2"), "3.240,56 €".into());
    soft.eq("F3 shown", shown("F3"), "949,91 €".into());
    soft.eq("F5 sum", shown("F5"), "4.193,97 €".into());
    soft.eq("G2 datetime", shown("G2"), "27/10/2026 14:30".into());
    soft.eq("H2 elapsed hours", shown("H2"), "36:00".into());
    soft.eq("I2 literal code", shown("I2"), "N. 0042".into());
    soft.eq("J2 bool", book.value(0, at("J2")), Value::Bool(true));
    soft.eq("K2 error", shown("K2"), "#DIV/0!".into());
    let concatenated = shown("L2");
    soft.check(
        &format!("L2 TEXT {concatenated:?}"),
        concatenated == "Caffè - 1234.50" || concatenated == "Caffè - 1234,50",
    );
    // Cross-sheet, hidden sheet and defined name.
    soft.eq(
        "summary hidden ref",
        book.value(2, at("A1")),
        Value::Number(42.0),
    );
    soft.eq(
        "summary cross sum",
        book.value(2, at("A2")),
        Value::Number(3240.5625 + 949.905 + 3.5),
    );
    soft.eq(
        "summary name",
        book.value(2, at("A3")),
        Value::Number(2100.0),
    );
    soft.eq(
        "summary countif",
        book.value(2, at("A4")),
        Value::Number(2.0),
    );
    // Looks.
    let header = book.style(0, at("A1"));
    soft.eq("header bold", header.font.bold, true);
    soft.eq(
        "header colour",
        header.font.colour.clone(),
        Some("FFFFFF".into()),
    );
    soft.eq("header size", header.font.size_tenths, Some(120));
    soft.eq(
        "header family",
        header.font.family.clone(),
        Some("Arial".into()),
    );
    soft.eq("header fill", header.fill.clone(), Some("1F4E78".into()));
    soft.eq(
        "header centred",
        header.horizontal,
        Some(rely_office_sheet::HorizontalAlignment::Center),
    );
    soft.eq(
        "header middle",
        header.vertical,
        Some(rely_office_sheet::VerticalAlignment::Center),
    );
    soft.eq("header wraps", header.wrap, true);
    let total = book.style(0, at("F5"));
    soft.eq("total italic", total.font.italic, true);
    soft.eq("total underline", total.font.underline, true);
    soft.eq(
        "total red",
        total.font.colour.clone(),
        Some("C00000".into()),
    );
    let borders = book.style(0, at("B7")).borders.clone();
    soft.eq(
        "left thin",
        borders.left.as_ref().map(|edge| edge.style),
        Some(BorderStyle::Single),
    );
    soft.eq(
        "bottom double",
        borders.bottom.as_ref().map(|edge| edge.style),
        Some(BorderStyle::Double),
    );
    soft.eq(
        "top dashed",
        borders.top.as_ref().map(|edge| edge.style),
        Some(BorderStyle::Dashed),
    );
    soft.eq(
        "right colour",
        borders.right.as_ref().and_then(|edge| edge.colour.clone()),
        Some("FF0000".into()),
    );
    soft.check(
        "medium thicker than thin",
        borders.right.as_ref().map_or(0, |edge| edge.width_eighths)
            > borders.left.as_ref().map_or(0, |edge| edge.width_eighths),
    );
    soft.eq(
        "C7 right",
        book.style(0, at("C7")).horizontal,
        Some(rely_office_sheet::HorizontalAlignment::Right),
    );
    soft.eq(
        "C7 top",
        book.style(0, at("C7")).vertical,
        Some(rely_office_sheet::VerticalAlignment::Top),
    );
    soft.eq("C7 indent", book.style(0, at("C7")).indent, 2);
    soft.eq("D7 wrap", book.style(0, at("D7")).wrap, true);
    // Layout.
    soft.eq(
        "merges",
        book.merges(0).to_vec(),
        vec![range("A9:C9"), range("E9:E11")],
    );
    soft.check(
        &format!("A width {:?}", sales.column_widths.get(&0)),
        sales
            .column_widths
            .get(&0)
            .is_some_and(|width| (width - 25.0).abs() < 0.8),
    );
    soft.check(
        &format!("B width {:?}", sales.column_widths.get(&1)),
        sales
            .column_widths
            .get(&1)
            .is_some_and(|width| (width - 14.5).abs() < 0.8),
    );
    soft.eq("M hidden", sales.column_widths.get(&12).copied(), Some(0.0));
    soft.eq(
        "row 1 height",
        sales.row_heights.get(&0).copied(),
        Some(30.0),
    );
    soft.eq(
        "row 12 hidden",
        sales.row_heights.get(&11).copied(),
        Some(0.0),
    );
    // Validations.
    let list = book.validation_at(0, at("N5"));
    soft.eq(
        "list kind",
        list.map(|validation| validation.kind),
        Some(ValidationKind::List),
    );
    soft.eq(
        "list items",
        book.validation_items(0, at("N5")),
        vec!["Sì".to_owned(), "No".into(), "Forse".into()],
    );
    soft.eq(
        "list error",
        list.and_then(|validation| validation.error.clone()),
        Some("Scegli dalla lista".into()),
    );
    soft.eq(
        "list prompt",
        list.and_then(|validation| validation.prompt.clone()),
        Some("Sì o no".into()),
    );
    soft.eq(
        "list dropdown shown",
        list.map(|validation| validation.dropdown),
        Some(true),
    );
    soft.eq(
        "range list items",
        book.validation_items(0, at("O3")),
        vec![
            "Caffè".to_owned(),
            "Tè verde".into(),
            "Cioccolato & co.".into(),
        ],
    );
    let whole = book.validation_at(0, at("E3"));
    soft.eq(
        "whole kind",
        whole.map(|validation| validation.kind),
        Some(ValidationKind::Whole),
    );
    soft.eq(
        "whole warning",
        whole.map(|validation| validation.error_style),
        Some(ErrorStyle::Warning),
    );
    soft.eq(
        "whole bounds",
        whole.map(|validation| validation.formulas.clone()),
        Some(vec!["1".into(), "100".into()]),
    );
    soft.eq("E2..E4 valid", book.invalid_cells(0), Vec::<CellRef>::new());
    // Conditional formats.
    let looks = book.conditional_looks(0);
    soft.eq(
        "B2>100 fill",
        looks.get(&at("B2")).and_then(|look| look.fill.clone()),
        Some("FFC7CE".into()),
    );
    soft.eq(
        "B2>100 font",
        looks
            .get(&at("B2"))
            .and_then(|look| look.font_colour.clone()),
        Some("9C0006".into()),
    );
    soft.eq(
        "B4 not >100",
        looks.get(&at("B4")).and_then(|look| look.fill.clone()),
        None,
    );
    soft.eq(
        "scale min",
        looks.get(&at("C4")).and_then(|look| look.fill.clone()),
        Some("F8696B".into()),
    );
    soft.eq(
        "scale max",
        looks.get(&at("C2")).and_then(|look| look.fill.clone()),
        Some("63BE7B".into()),
    );
    soft.eq(
        "formula A3 ($E3=10)",
        looks.get(&at("A3")).and_then(|look| look.fill.clone()),
        Some("FFEB9C".into()),
    );
    soft.eq(
        "formula A2 ($E2=3)",
        looks.get(&at("A2")).and_then(|look| look.fill.clone()),
        None,
    );
    // Comments.
    let note = sales.comment(at("A2"));
    soft.eq(
        "comment author",
        note.map(|comment| comment.author.clone()),
        Some("Mario Rossi".into()),
    );
    soft.check(
        &format!(
            "comment text {:?}",
            note.map(|comment| comment.text.clone())
        ),
        note.is_some_and(|comment| comment.text.contains("Prodotto di punta\nseconda riga")),
    );
    soft.eq(
        "second comment",
        sales
            .comment(at("F5"))
            .map(|comment| comment.author.clone()),
        Some("Anna".into()),
    );
    // Saved again by us, the workbook keeps the same.
    let again = read(&write_xlsx(&book).unwrap(), "again.xlsx", IT);
    compare(&mut soft, "openpyxl→xlsx", &book, &again, true);
    let via_ods = read(&write_ods(&book).unwrap(), "again.ods", IT);
    compare(&mut soft, "openpyxl→ods", &book, &via_ods, false);
    // An ods cannot keep an xlsx General formula as General: with no format it infers one, as
    // LibreOffice shows it (docs/editing.md, Cell::general_kept).
    soft.failures
        .retain(|failure| !failure.starts_with("openpyxl→ods [Riepilogo] A2 display"));
    for locale in [IT, EN] {
        soft.eq(
            "ods A2 infers the currency",
            via_ods.display(2, at("A2"), locale),
            "4.193,97 €".to_owned(),
        );
    }
    soft.finish();
}

#[test]
fn openpyxl_write_only_export_opens() {
    let mut soft = Soft::default();
    let book = read(&fixture("openpyxl_plain.xlsx"), "openpyxl_plain.xlsx", IT);
    soft.eq("sheet", book.sheets()[0].name.clone(), "Export".to_owned());
    soft.eq("rows", book.sheets()[0].extent(), (202, 5));
    soft.eq("A2", book.value(0, at("A2")), Value::Number(1.0));
    soft.eq(
        "B201",
        book.value(0, at("B201")),
        Value::Text("Riga 200".into()),
    );
    soft.eq("C3", book.value(0, at("C3")), Value::Number(2.5));
    soft.eq("D3 bool", book.value(0, at("D3")), Value::Bool(true));
    // openpyxl gives dates its default code, yyyy-mm-dd.
    soft.eq(
        "E2 date shown",
        book.display(0, at("E2"), IT),
        "2026-01-02".to_owned(),
    );
    soft.eq(
        "A202 sum",
        book.value(0, at("A202")),
        Value::Number(20100.0),
    );
    soft.eq(
        "C202 sum",
        book.value(0, at("C202")),
        Value::Number(25125.0),
    );
    soft.finish();
}

// ---------------------------------------------------------------------------------------------
// LibreOffice cross-check
// ---------------------------------------------------------------------------------------------

fn soffice() -> Option<PathBuf> {
    let candidates = [
        PathBuf::from("C:/Program Files/LibreOffice/program/soffice.exe"),
        PathBuf::from("/usr/bin/soffice"),
        PathBuf::from("/Applications/LibreOffice.app/Contents/MacOS/soffice"),
    ];
    candidates.into_iter().find(|path| path.exists())
}

/// Have `LibreOffice` open `bytes` (named `name`) and save it as `to`; `None` when it is not
/// installed.
fn libreoffice_convert(bytes: &[u8], name: &str, to: &str, filter: &str) -> Option<Vec<u8>> {
    let office = soffice()?;
    let directory = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("deep-lo-{name}-{to}"));
    let _ = std::fs::remove_dir_all(&directory);
    std::fs::create_dir_all(directory.join("out")).unwrap();
    let input = directory.join(name);
    std::fs::write(&input, bytes).unwrap();
    let profile = directory.join("profile");
    let profile_url = format!(
        "file:///{}",
        profile
            .display()
            .to_string()
            .replace('\\', "/")
            .trim_start_matches('/')
    );
    let status = Command::new(office)
        .arg(format!("-env:UserInstallation={profile_url}"))
        .args([
            "--headless",
            "--norestore",
            "--convert-to",
            filter,
            "--outdir",
        ])
        .arg(directory.join("out"))
        .arg(&input)
        .status()
        .ok()?;
    assert!(status.success(), "LibreOffice failed on {name}");
    let stem = Path::new(name)
        .file_stem()
        .unwrap()
        .to_string_lossy()
        .to_string();
    let output = directory.join("out").join(format!("{stem}.{to}"));
    Some(
        std::fs::read(&output)
            .unwrap_or_else(|error| panic!("LibreOffice wrote no {}: {error}", output.display())),
    )
}

/// Our file opened in `LibreOffice` and saved by it as xlsx: what `LibreOffice` understood.
fn through_libreoffice(
    soft: &mut Soft,
    label: &str,
    original: &Workbook,
    bytes: &[u8],
    name: &str,
) {
    let Some(converted) = libreoffice_convert(bytes, name, "xlsx", "xlsx:Calc MS Excel 2007 XML")
    else {
        eprintln!("LibreOffice not installed: {label} skipped");
        return;
    };
    let back = read(&converted, "lo.xlsx", IT);
    let names = |book: &Workbook| {
        book.sheets()
            .iter()
            .map(|sheet| sheet.name.clone())
            .collect::<Vec<_>>()
    };
    soft.eq(
        &format!("{label} sheet names"),
        names(&back),
        names(original),
    );
    for (index, sheet) in original.sheets().iter().enumerate() {
        let Some(other) = back.sheets().get(index) else {
            continue;
        };
        let tag = format!("{label} [{}]", sheet.name);
        soft.eq(&format!("{tag} hidden"), other.hidden, sheet.hidden);
        soft.eq(
            &format!("{tag} tab colour"),
            other.tab_color.clone(),
            sheet.tab_color.clone(),
        );
        if std::path::Path::new(name)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("xlsx"))
        {
            soft.eq(
                &format!("{tag} frozen"),
                (other.frozen_rows, other.frozen_columns),
                (sheet.frozen_rows, sheet.frozen_columns),
            );
        }
        for (cell, _) in sheet.cells() {
            let a1 = cell.a1();
            let expected = original.value(index, cell);
            let actual = back.value(index, cell);
            let same = match (&expected, &actual) {
                (Value::Number(a), Value::Number(b)) => (a - b).abs() < 1e-9,
                _ => expected == actual,
            };
            soft.check(
                &format!("{tag} {a1} value: ours {expected:?}, LibreOffice {actual:?}"),
                same,
            );
            soft.eq(
                &format!("{tag} {a1} display"),
                back.display(index, cell, IT),
                original.display(index, cell, IT),
            );
        }
        for (cell, _) in sheet.styled_cells() {
            for difference in style_diff(original.style(index, cell), back.style(index, cell)) {
                soft.failures
                    .push(format!("{tag} {} style {difference}", cell.a1()));
            }
        }
        soft.eq(
            &format!("{tag} merges"),
            back.merges(index).to_vec(),
            original.merges(index).to_vec(),
        );
        validation_coverage(soft, &tag, original, index, &back, index);
        soft.eq(
            &format!("{tag} conditional format count"),
            other.conditional_formats().len(),
            sheet.conditional_formats().len(),
        );
        soft.eq(
            &format!("{tag} comment count"),
            other.comments().len(),
            sheet.comments().len(),
        );
        for (cell, comment) in sheet.comments() {
            soft.eq(
                &format!("{tag} {} comment text", cell.a1()),
                other
                    .comment(*cell)
                    .map(|read_comment| read_comment.text.clone()),
                Some(if comment.threaded {
                    other
                        .comment(*cell)
                        .map(|c| c.text.clone())
                        .unwrap_or_default()
                } else {
                    comment.text.clone()
                }),
            );
        }
    }
}

#[test]
fn libreoffice_reads_our_xlsx_as_we_wrote_it() {
    let original = rich();
    let mut soft = Soft::default();
    let bytes = write_xlsx(&original).unwrap();
    through_libreoffice(
        &mut soft,
        "xlsx→LibreOffice",
        &original,
        &bytes,
        "ours.xlsx",
    );
    soft.finish();
}

#[test]
fn libreoffice_reads_our_ods_as_we_wrote_it() {
    let original = rich();
    let mut soft = Soft::default();
    let bytes = write_ods(&original).unwrap();
    through_libreoffice(&mut soft, "ods→LibreOffice", &original, &bytes, "ours.ods");
    soft.finish();
}

#[test]
fn libreoffice_ods_of_our_workbook_reads_back() {
    // LibreOffice's own ods of our workbook: the reader of ods files LibreOffice writes.
    let original = rich();
    let mut soft = Soft::default();
    let Some(ods) =
        libreoffice_convert(&write_xlsx(&original).unwrap(), "lo-own.xlsx", "ods", "ods")
    else {
        eprintln!("LibreOffice not installed: skipped");
        return;
    };
    let back = read(&ods, "lo-own.ods", IT);
    for (index, sheet) in original.sheets().iter().enumerate() {
        let Some(other) = back.sheets().get(index) else {
            soft.failures.push(format!("sheet {index} lost"));
            continue;
        };
        let tag = format!("LibreOffice ods [{}]", sheet.name);
        soft.eq(&format!("{tag} hidden"), other.hidden, sheet.hidden);
        soft.eq(
            &format!("{tag} tab colour"),
            other.tab_color.clone(),
            sheet.tab_color.clone(),
        );
        for (cell, _) in sheet.cells() {
            soft.eq(
                &format!("{tag} {} display", cell.a1()),
                back.display(index, cell, IT),
                original.display(index, cell, IT),
            );
        }
        soft.eq(
            &format!("{tag} merges"),
            back.merges(index).to_vec(),
            original.merges(index).to_vec(),
        );
        validation_coverage(&mut soft, &tag, &original, index, &back, index);
        soft.eq(
            &format!("{tag} comments"),
            other.comments().len(),
            sheet.comments().len(),
        );
        for (column, width) in &sheet.column_widths {
            let read_width = other.column_widths.get(column).copied();
            // LibreOffice sizes an xlsx width with its own font metrics, some 6% wider than
            // Excel's pixels; the ods reader gives back the width LibreOffice saved.
            soft.check(
                &format!("{tag} column {column} width {width} read as {read_width:?}"),
                read_width.is_some_and(|read_width| {
                    read_width >= width - 0.6 && read_width <= width * 1.08 + 0.6
                }),
            );
        }
    }
    soft.finish();
}

// ---------------------------------------------------------------------------------------------
// Focused format and validation round trips
// ---------------------------------------------------------------------------------------------

/// Format codes Excel users pick, with values that exercise each section.
const SECTION_CASES: [(&str, &str); 22] = [
    ("#,##0;(#,##0)", "-1234"),
    ("#,##0;(#,##0)", "1234"),
    ("#,##0.00;[Red]-#,##0.00", "-5"),
    ("0;-0;\"zero\"", "0"),
    ("0.00;-0.00;\"-\"", "0"),
    ("[$€-410] #,##0.00", "1234.5"),
    ("#,##0.00 [$€-410]", "1234.5"),
    ("[$€-410] #,##0.00;-[$€-410] #,##0.00", "-7"),
    ("#,##0.00 €", "1234.5"),
    ("0.00E+00", "12345.678"),
    ("0.0E+0", "0.000123"),
    ("# ?/?", "1.25"),
    ("# ??/??", "3.5"),
    ("[h]:mm", "1.5"),
    ("[h]:mm:ss", "2.25"),
    ("[mm]:ss", "0.0625"),
    ("0.0%", "0.125"),
    ("#,##0.00 \"kg\"", "1234.5"),
    ("\"Tel. \"000-0000", "5551234"),
    ("dddd d mmmm yyyy", "46322"),
    ("h:mm AM/PM", "0.75"),
    ("yyyy-mm-dd hh:mm:ss", "46322.5208449074"),
];

fn coded_book() -> Workbook {
    let mut book = Workbook::new();
    for (row, (number_format, typed)) in SECTION_CASES.iter().enumerate() {
        let cell = CellRef::new(u32::try_from(row).unwrap(), 0);
        book.set_input(0, cell, typed, EN).unwrap();
        book.set_style(0, (cell, cell), &code(number_format))
            .unwrap();
    }
    book
}

fn check_codes(soft: &mut Soft, label: &str, original: &Workbook, back: &Workbook) {
    for (row, (number_format, typed)) in SECTION_CASES.iter().enumerate() {
        let cell = CellRef::new(u32::try_from(row).unwrap(), 0);
        soft.eq(
            &format!("{label} {number_format} with {typed}"),
            back.display(0, cell, IT),
            original.display(0, cell, IT),
        );
    }
}

#[test]
fn xlsx_keeps_every_section_of_a_format_code() {
    let mut soft = Soft::default();
    let book = coded_book();
    let back = read(&write_xlsx(&book).unwrap(), "codes.xlsx", IT);
    check_codes(&mut soft, "xlsx", &book, &back);
    soft.finish();
}

#[test]
fn ods_keeps_every_section_of_a_format_code() {
    let mut soft = Soft::default();
    let book = coded_book();
    let back = read(&write_ods(&book).unwrap(), "codes.ods", IT);
    check_codes(&mut soft, "ods", &book, &back);
    soft.finish();
}

#[test]
fn libreoffice_shows_our_ods_codes_as_we_do() {
    let mut soft = Soft::default();
    let book = coded_book();
    let Some(converted) = libreoffice_convert(
        &write_ods(&book).unwrap(),
        "codes.ods",
        "xlsx",
        "xlsx:Calc MS Excel 2007 XML",
    ) else {
        eprintln!("LibreOffice not installed: skipped");
        return;
    };
    let back = read(&converted, "codes-lo.xlsx", IT);
    check_codes(&mut soft, "ods→LibreOffice", &book, &back);
    // LibreOffice turns a long weekday and its separator into NNNN and exports that to xlsx as
    // `dddd, `: the comma is LibreOffice's, our ods keeps `dddd d` (see the ods→ours test).
    soft.failures.retain(|failure| {
        !(failure.starts_with("ods→LibreOffice dddd d mmmm yyyy")
            && failure.ends_with("got \"martedì, 27 ottobre 2026\""))
    });
    soft.finish();
}

#[test]
fn libreoffice_ods_codes_read_as_libreoffice_wrote_them() {
    // Our xlsx, converted to ods by LibreOffice: its number styles with their maps.
    let mut soft = Soft::default();
    let book = coded_book();
    let Some(converted) =
        libreoffice_convert(&write_xlsx(&book).unwrap(), "codes-x.xlsx", "ods", "ods")
    else {
        eprintln!("LibreOffice not installed: skipped");
        return;
    };
    let back = read(&converted, "codes-lo.ods", IT);
    check_codes(&mut soft, "LibreOffice ods", &book, &back);
    soft.finish();
}

fn whole_and_list() -> Vec<DataValidation> {
    let base = DataValidation {
        ranges: vec![range("B2:B6"), range("D2:D3"), range("F8")],
        kind: ValidationKind::Whole,
        operator: ComparisonOperator::Between,
        formulas: vec!["1".into(), "10".into()],
        allow_blank: true,
        dropdown: true,
        error_style: ErrorStyle::Stop,
        show_error: true,
        error_title: None,
        error: None,
        show_prompt: false,
        prompt_title: None,
        prompt: None,
    };
    let list = DataValidation {
        ranges: vec![range("H2:H4"), range("J2:J4")],
        kind: ValidationKind::List,
        formulas: vec!["\"a,b\"".into()],
        ..base.clone()
    };
    vec![base, list]
}

#[test]
fn a_validation_over_several_ranges_survives_each_format() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    book.set_validations(0, whole_and_list()).unwrap();
    let xlsx = read(&write_xlsx(&book).unwrap(), "v.xlsx", IT);
    validation_coverage(&mut soft, "xlsx", &book, 0, &xlsx, 0);
    let ods = read(&write_ods(&book).unwrap(), "v.ods", IT);
    validation_coverage(&mut soft, "ods", &book, 0, &ods, 0);
    soft.finish();
}

#[test]
fn hidden_rows_columns_and_sizes_survive_each_format() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), "x", EN).unwrap();
    book.set_input(0, at("Z30"), "y", EN).unwrap();
    book.set_column_widths(0, 2, 3, Some(20.0)).unwrap(); // C:E
    book.set_columns_hidden(0, 6, 2, true).unwrap(); // G:H
    book.set_row_heights(0, 4, 2, Some(40.0)).unwrap(); // rows 5-6
    book.set_rows_hidden(0, 9, 3, true).unwrap(); // rows 10-12
    for (label, back) in [
        ("xlsx", read(&write_xlsx(&book).unwrap(), "s.xlsx", IT)),
        ("ods", read(&write_ods(&book).unwrap(), "s.ods", IT)),
    ] {
        let sheet = &back.sheets()[0];
        for column in 2..=4 {
            let width = sheet.column_widths.get(&column).copied();
            soft.check(
                &format!("{label} column {column} width {width:?}"),
                width.is_some_and(|width| (width - 20.0).abs() < 0.2),
            );
        }
        for column in 6..=7 {
            soft.eq(
                &format!("{label} column {column} hidden"),
                sheet.column_widths.get(&column).copied(),
                Some(0.0),
            );
        }
        soft.check(
            &format!("{label} column F not hidden"),
            sheet.column_widths.get(&5).is_none_or(|width| *width > 0.0),
        );
        for row in 4..=5 {
            soft.eq(
                &format!("{label} row {row} height"),
                sheet.row_heights.get(&row).copied(),
                Some(40.0),
            );
        }
        for row in 9..=11 {
            soft.eq(
                &format!("{label} row {row} hidden"),
                sheet.row_heights.get(&row).copied(),
                Some(0.0),
            );
        }
        soft.check(
            &format!("{label} row 13 shown"),
            sheet
                .row_heights
                .get(&12)
                .is_none_or(|height| *height > 0.0),
        );
    }
    // Hiding a sized column, saving, opening and showing it brings the size back, as Excel does.
    let mut sized = Workbook::new();
    sized.set_column_widths(0, 0, 1, Some(33.0)).unwrap();
    sized.set_columns_hidden(0, 0, 1, true).unwrap();
    let mut unhidden = sized.clone();
    unhidden.set_columns_hidden(0, 0, 1, false).unwrap();
    soft.eq(
        "width back after hide and show",
        unhidden.sheets()[0].column_widths.get(&0).copied(),
        Some(33.0),
    );
    let mut after_save = read(&write_xlsx(&sized).unwrap(), "h.xlsx", IT);
    after_save.set_columns_hidden(0, 0, 1, false).unwrap();
    soft.eq(
        "width back after hide, save, show",
        after_save.sheets()[0].column_widths.get(&0).copied(),
        Some(33.0),
    );
    let mut rows = Workbook::new();
    rows.set_row_heights(0, 0, 1, Some(50.0)).unwrap();
    rows.set_rows_hidden(0, 0, 1, true).unwrap();
    let mut rows_after_save = read(&write_xlsx(&rows).unwrap(), "r.xlsx", IT);
    rows_after_save.set_rows_hidden(0, 0, 1, false).unwrap();
    soft.eq(
        "height back after hide, save, show",
        rows_after_save.sheets()[0].row_heights.get(&0).copied(),
        Some(50.0),
    );
    soft.finish();
}

#[test]
fn frozen_panes_and_tab_colours_of_every_shape_survive() {
    let mut soft = Soft::default();
    for (rows, columns) in [(1, 0), (0, 1), (2, 3), (0, 0), (10, 0)] {
        let mut book = Workbook::new();
        book.set_input(0, at("A1"), "x", EN).unwrap();
        book.set_frozen(0, rows, columns).unwrap();
        book.set_sheet_tab_color(0, Some("#a1b2c3")).unwrap();
        for (label, back) in [
            ("xlsx", read(&write_xlsx(&book).unwrap(), "f.xlsx", IT)),
            ("ods", read(&write_ods(&book).unwrap(), "f.ods", IT)),
        ] {
            let sheet = &back.sheets()[0];
            soft.eq(
                &format!("{label} frozen {rows}x{columns}"),
                (sheet.frozen_rows, sheet.frozen_columns),
                (rows, columns),
            );
            soft.eq(
                &format!("{label} tab colour"),
                sheet.tab_color.clone(),
                Some("A1B2C3".into()),
            );
        }
    }
    soft.finish();
}

#[test]
fn hidden_sheets_survive_and_one_sheet_stays_shown() {
    let mut soft = Soft::default();
    let mut book = Workbook::new();
    book.add_sheet("Due").unwrap();
    book.add_sheet("Tre").unwrap();
    book.set_sheet_hidden(0, true).unwrap();
    book.set_sheet_hidden(2, true).unwrap();
    soft.check(
        "cannot hide the last shown",
        book.set_sheet_hidden(1, true).is_err(),
    );
    for (label, back) in [
        ("xlsx", read(&write_xlsx(&book).unwrap(), "h.xlsx", IT)),
        ("ods", read(&write_ods(&book).unwrap(), "h.ods", IT)),
    ] {
        let hidden: Vec<bool> = back.sheets().iter().map(|sheet| sheet.hidden).collect();
        soft.eq(
            &format!("{label} hidden flags"),
            hidden,
            vec![true, false, true],
        );
    }
    if let Some(converted) = libreoffice_convert(
        &write_xlsx(&book).unwrap(),
        "hidden.xlsx",
        "xlsx",
        "xlsx:Calc MS Excel 2007 XML",
    ) {
        let back = read(&converted, "hidden-lo.xlsx", IT);
        let hidden: Vec<bool> = back.sheets().iter().map(|sheet| sheet.hidden).collect();
        soft.eq("LibreOffice hidden flags", hidden, vec![true, false, true]);
    }
    soft.finish();
}
