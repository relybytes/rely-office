// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

use rely_office_core::Limits;

use super::*;
use crate::styling::StylePatch;
use crate::{read_spreadsheet, write_ods, write_xlsx};

fn at(name: &str) -> CellRef {
    CellRef::parse(name).unwrap()
}

/// A workbook with `27/10/2026` typed in F2, as an Italian user types it.
fn with_date() -> Workbook {
    let mut book = Workbook::new();
    book.set_input(0, at("F2"), "27/10/2026", Locale::Italian)
        .unwrap();
    assert_eq!(
        book.sheets()[0].cell(at("F2")).unwrap().format,
        NumberFormat::Date
    );
    book
}

fn member(bytes: &[u8], name: &str) -> String {
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut text = String::new();
    std::io::Read::read_to_string(&mut archive.by_name(name).unwrap(), &mut text).unwrap();
    text
}

fn type_in(book: &mut Workbook, cell: &str, typed: &str) {
    book.set_input(0, at(cell), typed, Locale::English).unwrap();
}

fn shown(book: &Workbook, cell: &str) -> String {
    book.display(0, at(cell), Locale::Italian)
}

#[test]
fn a_date_plus_days_is_a_date() {
    let mut book = with_date();
    type_in(&mut book, "G2", "=F2+1");
    type_in(&mut book, "H2", "=1+F2");
    type_in(&mut book, "I2", "=F2-7");
    type_in(&mut book, "J2", "=(F2+1)");
    assert_eq!(shown(&book, "G2"), "28/10/2026");
    assert_eq!(shown(&book, "H2"), "28/10/2026");
    assert_eq!(shown(&book, "I2"), "20/10/2026");
    assert_eq!(shown(&book, "J2"), "28/10/2026");
    assert_eq!(book.display(0, at("G2"), Locale::English), "10/28/2026");
    // The cell keeps no format of its own: it is worked out from F2.
    assert_eq!(
        book.sheets()[0].cell(at("G2")).unwrap().format,
        NumberFormat::General
    );
    assert_eq!(book.style(0, at("G2")).number_format, None);
}

#[test]
fn the_days_between_two_dates_are_a_number() {
    let mut book = with_date();
    book.set_input(0, at("F3"), "01/11/2026", Locale::Italian)
        .unwrap();
    type_in(&mut book, "G3", "=F3-F2");
    assert_eq!(shown(&book, "G3"), "5");
}

#[test]
fn date_functions_give_dates_and_now_a_time() {
    let mut book = with_date();
    book.set_today(Some(46_322.5));
    type_in(&mut book, "A1", "=TODAY()");
    type_in(&mut book, "A2", "=DATE(2026,12,25)");
    type_in(&mut book, "A3", "=EDATE(F2,1)");
    type_in(&mut book, "A4", "=NOW()");
    type_in(&mut book, "A5", "=TODAY()+30");
    assert_eq!(shown(&book, "A1"), "27/10/2026");
    assert_eq!(shown(&book, "A2"), "25/12/2026");
    assert_eq!(shown(&book, "A3"), "27/11/2026");
    assert_eq!(shown(&book, "A4"), "27/10/2026 12:00");
    assert_eq!(shown(&book, "A5"), "26/11/2026");
}

#[test]
fn a_percent_times_a_number_is_a_percent_and_an_amount_stays_an_amount() {
    let mut book = Workbook::new();
    book.set_input(0, at("A1"), "12%", Locale::Italian).unwrap();
    book.set_input(0, at("A2"), "€ 10", Locale::Italian)
        .unwrap();
    type_in(&mut book, "B1", "=A1*2");
    type_in(&mut book, "B2", "=A2+5");
    type_in(&mut book, "B3", "=SUM(A2:A2)*3");
    type_in(&mut book, "B4", "=A2/A2");
    assert_eq!(shown(&book, "B1"), "24%");
    let amount = book.style(0, at("A2")).number_format.clone().unwrap();
    assert_eq!(
        shown(&book, "B2"),
        crate::display::display(
            &Value::Number(15.0),
            NumberFormat::General,
            Some(&amount),
            Locale::Italian
        )
    );
    assert!(shown(&book, "B2").contains('€'), "{}", shown(&book, "B2"));
    assert!(shown(&book, "B3").contains('€'), "{}", shown(&book, "B3"));
    assert_eq!(shown(&book, "B4"), "1");
}

#[test]
fn a_date_times_a_number_and_a_formula_of_plain_numbers_stay_general() {
    let mut book = with_date();
    type_in(&mut book, "A1", "=F2*2");
    type_in(&mut book, "A2", "=1+2");
    type_in(&mut book, "A3", "=F2>1");
    type_in(&mut book, "A4", "=F2&\"\"");
    assert_eq!(shown(&book, "A1"), "92644");
    assert_eq!(shown(&book, "A2"), "3");
    assert_eq!(shown(&book, "A3"), "VERO");
    assert_eq!(shown(&book, "A4"), "46322");
}

#[test]
fn a_format_of_the_cell_itself_wins() {
    let mut book = with_date();
    type_in(&mut book, "G2", "=F2+1");
    type_in(&mut book, "H2", "=F2+1");
    book.set_format(0, at("G2"), NumberFormat::Decimals(2))
        .unwrap();
    book.set_style(
        0,
        (at("H2"), at("H2")),
        &StylePatch {
            number_format: Some("0.0".to_owned()),
            ..StylePatch::default()
        },
    )
    .unwrap();
    assert_eq!(shown(&book, "G2"), "46323,00");
    assert_eq!(shown(&book, "H2"), "46323,0");
}

#[test]
fn the_format_follows_the_operands_and_runs_down_a_chain() {
    let mut book = with_date();
    type_in(&mut book, "G2", "=F2+1");
    let chain: Vec<(CellRef, String)> = (3..=5_000)
        .map(|row| (at(&format!("G{row}")), format!("=G{}+1", row - 1)))
        .collect();
    book.set_inputs(0, &chain, Locale::English).unwrap();
    assert_eq!(shown(&book, "G3"), "29/10/2026");
    assert_eq!(shown(&book, "G5000"), date_text(46_322.0 + 4_999.0));
    // A chain read from its far end, the order a viewer of the last rows shows it in.
    let mut shown_formats = book.shown_formats();
    assert_eq!(
        shown_formats.display(0, at("G5000"), Locale::Italian),
        date_text(46_322.0 + 4_999.0)
    );
    book.set_format(0, at("F2"), NumberFormat::General).unwrap();
    assert_eq!(shown(&book, "G2"), "46323");
    assert_eq!(shown(&book, "G5000"), "51321");
}

fn date_text(serial: f64) -> String {
    crate::display::display(
        &Value::Number(serial),
        NumberFormat::Date,
        None,
        Locale::Italian,
    )
}

#[test]
fn a_loop_infers_nothing_and_ends() {
    let mut book = with_date();
    type_in(&mut book, "A1", "=B1+F2");
    type_in(&mut book, "B1", "=A1+1");
    assert_eq!(
        book.value(0, at("A1")),
        Value::Error(crate::value::ErrorKind::Circular)
    );
    type_in(&mut book, "C1", "=IF(F2>0,F2+1,0)");
    type_in(&mut book, "C2", "=IFERROR(F2+2,0)");
    assert_eq!(shown(&book, "C1"), "28/10/2026");
    assert_eq!(shown(&book, "C2"), "29/10/2026");
}

#[test]
fn saving_writes_the_inferred_format_so_other_programs_show_the_same() {
    let mut book = with_date();
    book.set_input(0, at("A1"), "12%", Locale::Italian).unwrap();
    book.set_input(0, at("A2"), "€ 10", Locale::Italian)
        .unwrap();
    type_in(&mut book, "G2", "=F2+1");
    type_in(&mut book, "B1", "=A1*2");
    type_in(&mut book, "B2", "=A2+5");
    type_in(&mut book, "C1", "=1+2");
    let expected: Vec<String> = ["G2", "B1", "B2", "C1"]
        .iter()
        .map(|cell| shown(&book, cell))
        .collect();

    let xlsx = write_xlsx(&book).unwrap();
    let styles = member(&xlsx, "xl/styles.xml");
    assert!(styles.contains(r#"<xf numFmtId="14""#), "{styles}");
    let sheet = member(&xlsx, "xl/worksheets/sheet1.xml");
    assert!(sheet.contains(r#"<c r="G2" s=""#), "{sheet}");
    assert!(sheet.contains(r#"<c r="C1"><f>"#), "{sheet}");

    for (bytes, name) in [
        (xlsx, "conti.xlsx"),
        (write_ods(&book).unwrap(), "conti.ods"),
    ] {
        let read =
            read_spreadsheet(&bytes, Some(name), &Limits::default(), Locale::Italian).unwrap();
        let again: Vec<String> = ["G2", "B1", "B2", "C1"]
            .iter()
            .map(|cell| shown(&read, cell))
            .collect();
        assert_eq!(again, expected, "{name}");
    }
}

#[test]
fn a_general_formula_read_from_an_xlsx_stays_general_until_it_is_entered_again() {
    // `=A1+1` next to a date, saved by a generator with the General format, as openpyxl or an
    // ERP export writes it: Excel shows the serial number, not a date.
    let mut writer = rust_xlsxwriter::Workbook::new();
    let sheet = writer.add_worksheet();
    let date = rust_xlsxwriter::Format::new().set_num_format("dd/mm/yyyy");
    sheet
        .write_number_with_format(0, 0, 46322.0, &date)
        .unwrap();
    sheet
        .write_formula(
            0,
            1,
            rust_xlsxwriter::Formula::new("=A1+1").set_result("46323"),
        )
        .unwrap();
    let bytes = writer.save_to_buffer().unwrap();
    let raw = member(&bytes, "xl/worksheets/sheet1.xml");
    assert!(raw.contains(r#"<c r="B1"><f>"#), "{raw}");

    let mut book = read_spreadsheet(
        &bytes,
        Some("export.xlsx"),
        &Limits::default(),
        Locale::Italian,
    )
    .unwrap();
    assert_eq!(shown(&book, "A1"), "27/10/2026");
    assert_eq!(shown(&book, "B1"), "46323");
    // Saving writes B1 with the General format it was read with.
    let saved = member(&write_xlsx(&book).unwrap(), "xl/worksheets/sheet1.xml");
    assert!(saved.contains(r#"<c r="B1"><f>"#), "{saved}");

    // A formula entered in the editor infers its format again, as Excel does on entry.
    type_in(&mut book, "B1", "=A1+1");
    assert_eq!(shown(&book, "B1"), "28/10/2026");
    // An ods formula with no format infers one, as LibreOffice does.
    let ods = write_ods(
        &read_spreadsheet(
            &bytes,
            Some("export.xlsx"),
            &Limits::default(),
            Locale::Italian,
        )
        .unwrap(),
    )
    .unwrap();
    let read = read_spreadsheet(
        &ods,
        Some("export.ods"),
        &Limits::default(),
        Locale::Italian,
    )
    .unwrap();
    assert_eq!(shown(&read, "B1"), "28/10/2026");
}
