// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Number formats, sizes and looks saved as xlsx, ods and csv and read back, against what
//! Excel and `LibreOffice` show and keep.

use std::io::Read as _;

use rely_office_core::Limits;
use rely_office_sheet::{
    Border, BorderPlacement, BorderStyle, CellRef, Locale, NumberFormat, StylePatch, Value,
    Workbook, read_spreadsheet, write_csv, write_ods, write_xlsx,
};

const IT: Locale = Locale::Italian;
const EN: Locale = Locale::English;

fn at(address: &str) -> CellRef {
    CellRef::parse(address).unwrap()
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

/// The `content.xml` of an ods.
fn ods_content(bytes: &[u8]) -> String {
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut content = String::new();
    archive
        .by_name("content.xml")
        .unwrap()
        .read_to_string(&mut content)
        .unwrap();
    content
}

#[test]
fn percent_format_survives_xlsx_as_the_same_display() {
    let mut book = Workbook::new();
    for (cell, typed) in [("A1", "0.125"), ("A2", "0.5"), ("A3", "0.3333")] {
        book.set_input(0, at(cell), typed, EN).unwrap();
        book.set_format(0, at(cell), NumberFormat::Percent).unwrap();
    }
    for (name, bytes) in [
        ("p.xlsx", write_xlsx(&book).unwrap()),
        ("p.ods", write_ods(&book).unwrap()),
    ] {
        let back = read(&bytes, name, IT);
        for cell in ["A1", "A2", "A3"] {
            assert_eq!(
                back.display(0, at(cell), IT),
                book.display(0, at(cell), IT),
                "{name} {cell}"
            );
            assert_eq!(
                back.sheets()[0]
                    .cell(at(cell))
                    .map(|content| content.format),
                Some(NumberFormat::Percent),
                "{name} {cell}"
            );
        }
    }
}

/// Format codes Excel users pick, with values that exercise each section.
const SECTION_CASES: [(&str, &str, &str); 19] = [
    ("#,##0;(#,##0)", "-1234", "(1.234)"),
    ("#,##0;(#,##0)", "1234", "1.234"),
    ("#,##0.00;[Red]-#,##0.00", "-5", "-5,00"),
    ("0;-0;\"zero\"", "0", "zero"),
    ("0.00;-0.00;\"-\"", "0", "-"),
    ("[>=1000]#,##0;0.00", "5", "5,00"),
    ("[$€-410] #,##0.00", "1234.5", "€ 1.234,50"),
    ("#,##0.00 [$€-410]", "1234.5", "1.234,50 €"),
    ("[$€-410] #,##0.00;-[$€-410] #,##0.00", "-7", "-€ 7,00"),
    ("0.00E+00", "12345.678", "1,23E+04"),
    ("0.0E+0", "0.000123", "1,2E-4"),
    ("# ?/?", "1.25", "1 1/4"),
    ("# ??/??", "3.5", "3 1/2"),
    ("# ?/8", "0.625", "5/8"),
    ("[h]:mm", "1.5", "36:00"),
    ("[h]:mm:ss", "2.25", "54:00:00"),
    ("[mm]:ss", "0.0625", "90:00"),
    ("0.0%", "0.125", "12,5%"),
    ("\"Tel. \"000-0000", "5551234", "Tel. 555-1234"),
];

#[test]
fn ods_keeps_every_section_of_a_format_code() {
    let mut book = Workbook::new();
    for (row, (number_format, typed, _)) in SECTION_CASES.iter().enumerate() {
        let cell = CellRef::new(u32::try_from(row).unwrap(), 0);
        book.set_input(0, cell, typed, EN).unwrap();
        book.set_style(0, (cell, cell), &code(number_format))
            .unwrap();
    }
    for (name, bytes) in [
        ("codes.xlsx", write_xlsx(&book).unwrap()),
        ("codes.ods", write_ods(&book).unwrap()),
    ] {
        let back = read(&bytes, name, IT);
        for (row, (number_format, typed, shown)) in SECTION_CASES.iter().enumerate() {
            let cell = CellRef::new(u32::try_from(row).unwrap(), 0);
            assert_eq!(
                book.display(0, cell, IT),
                *shown,
                "{number_format} with {typed}"
            );
            assert_eq!(
                back.display(0, cell, IT),
                *shown,
                "{name}: {number_format} with {typed}"
            );
        }
    }
}

#[test]
fn ods_writes_borders_and_indents_as_libreoffice_reads_them() {
    let mut book = Workbook::new();
    let line = |style, width_eighths| Border {
        style,
        width_eighths,
        colour: None,
    };
    for (cell, border) in [
        ("A1", line(BorderStyle::Single, 4)),
        ("B1", line(BorderStyle::Dashed, 4)),
        ("C1", line(BorderStyle::Single, 8)),
        ("D1", line(BorderStyle::Double, 0)),
    ] {
        book.set_input(0, at(cell), "x", EN).unwrap();
        book.set_borders(
            0,
            (at(cell), at(cell)),
            BorderPlacement::Bottom,
            Some(&border),
        )
        .unwrap();
    }
    book.set_style(
        0,
        (at("A2"), at("A2")),
        &StylePatch {
            indent: Some(2),
            ..StylePatch::default()
        },
    )
    .unwrap();
    let bytes = write_ods(&book).unwrap();
    let content = ods_content(&bytes);
    // LibreOffice reads a line under 0.5pt as a hairline, plain dashes as medium ones, a double
    // line without its widths as a single one, and 7.5pt as one step of indent.
    for wanted in [
        "0.74pt solid #000000",
        "0.74pt fine-dashed #000000",
        "1.75pt solid #000000",
        "1.76pt double #000000",
        r#"style:border-line-width-bottom="0.018cm 0.026cm 0.018cm""#,
        r#"fo:margin-left="15pt""#,
    ] {
        assert!(content.contains(wanted), "{wanted}\n{content}");
    }
    let back = read(&bytes, "looks.ods", IT);
    let bottom = |cell: &str| {
        back.style(0, at(cell))
            .borders
            .bottom
            .clone()
            .map(|border| (border.style, border.width_eighths))
    };
    assert_eq!(bottom("A1"), Some((BorderStyle::Single, 4)));
    assert_eq!(bottom("B1"), Some((BorderStyle::Dashed, 4)));
    assert_eq!(bottom("C1"), Some((BorderStyle::Single, 8)));
    assert_eq!(bottom("D1"), Some((BorderStyle::Double, 8)));
    assert_eq!(back.style(0, at("A2")).indent, 2);
}

#[test]
fn a_hidden_row_or_column_keeps_its_size_through_xlsx() {
    let mut sized = Workbook::new();
    sized.set_column_widths(0, 0, 1, Some(33.0)).unwrap();
    sized.set_columns_hidden(0, 0, 1, true).unwrap();
    sized.set_row_heights(0, 0, 1, Some(50.0)).unwrap();
    sized.set_rows_hidden(0, 0, 1, true).unwrap();
    assert_eq!(sized.sheets()[0].column_widths.get(&0), Some(&0.0));
    assert_eq!(sized.sheets()[0].row_heights.get(&0), Some(&0.0));

    let mut shown = sized.clone();
    shown.set_columns_hidden(0, 0, 1, false).unwrap();
    shown.set_rows_hidden(0, 0, 1, false).unwrap();
    assert_eq!(shown.sheets()[0].column_widths.get(&0), Some(&33.0));
    assert_eq!(shown.sheets()[0].row_heights.get(&0), Some(&50.0));

    let mut after_save = read(&write_xlsx(&sized).unwrap(), "h.xlsx", IT);
    assert_eq!(after_save.sheets()[0].column_widths.get(&0), Some(&0.0));
    assert_eq!(after_save.sheets()[0].row_heights.get(&0), Some(&0.0));
    after_save.set_columns_hidden(0, 0, 1, false).unwrap();
    after_save.set_rows_hidden(0, 0, 1, false).unwrap();
    assert_eq!(after_save.sheets()[0].column_widths.get(&0), Some(&33.0));
    assert_eq!(after_save.sheets()[0].row_heights.get(&0), Some(&50.0));

    // A hidden column moves with its size when a column is inserted before it.
    let mut moved = sized.clone();
    moved.insert_columns(0, 0, 1).unwrap();
    moved.set_columns_hidden(0, 1, 1, false).unwrap();
    assert_eq!(moved.sheets()[0].column_widths.get(&1), Some(&33.0));

    // A size set while hidden is the one it shows with.
    let mut resized = sized.clone();
    resized.set_column_widths(0, 0, 1, None).unwrap();
    resized.set_columns_hidden(0, 0, 1, false).unwrap();
    assert_eq!(resized.sheets()[0].column_widths.get(&0), None);
}

fn csv_text(book: &Workbook, locale: Locale, separator: char) -> String {
    String::from_utf8(write_csv(book, 0, locale, separator).unwrap()).unwrap()
}

#[test]
fn csv_round_trip_keeps_the_text_of_every_cell() {
    // Excel's CSV round trip: save as CSV, open the CSV, save it again: the same text.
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
    let first = csv_text(&book, IT, ';');
    let reopened = read(first.as_bytes(), "dati.csv", IT);
    assert_eq!(csv_text(&reopened, IT, ';'), first);
    assert_eq!(reopened.value(0, at("B2")), Value::Number(1_234.5));
    assert_eq!(reopened.value(0, at("C2")), Value::Number(0.125));
    assert_eq!(reopened.value(0, at("D2")), Value::Number(46_322.0));
    assert_eq!(reopened.value(0, at("E2")), Value::Text("'00123".into()));
    assert_eq!(reopened.value(0, at("D3")), Value::Text("1.2.3".into()));
    assert_eq!(reopened.value(0, at("E3")), Value::Number(10.0));
    assert_eq!(reopened.value(0, at("D4")), Value::Text("=A1".into()));
    assert_eq!(reopened.sheets()[0].name, "Foglio1");
    assert_eq!(
        read(b"a,b\r\n1,2\r\n", "en.csv", EN).sheets()[0].name,
        "Sheet1"
    );
}
