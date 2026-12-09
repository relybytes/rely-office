// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Workbooks in the 1904 date system: each format read, the dates shown and computed from
//! 1 January 1904, the serials kept and the system written back.

use std::io::{Cursor, Read, Write};

use rely_office_core::{DateSystem, Limits};
use zip::write::SimpleFileOptions;

use crate::{CellRef, Locale, Value, Workbook, read_spreadsheet, write_ods, write_xlsx};

/// 27 October 2026, a Tuesday, in the 1904 system; 46,322 in the 1900 one.
const DAY_1904: f64 = 44_860.0;
const DAY_1900: f64 = 46_322.0;

fn at(address: &str) -> CellRef {
    CellRef::parse(address).unwrap()
}

fn member(bytes: &[u8], name: &str) -> String {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    let mut text = String::new();
    archive
        .by_name(name)
        .unwrap()
        .read_to_string(&mut text)
        .unwrap();
    text
}

fn read(bytes: &[u8], name: &str) -> Workbook {
    read_spreadsheet(bytes, Some(name), &Limits::default(), Locale::Italian).unwrap()
}

fn typed(book: &mut Workbook, address: &str, text: &str) -> Value {
    book.set_input(0, at(address), text, Locale::Italian)
        .unwrap();
    book.value(0, at(address))
}

/// An xlsx whose `A1` holds `serial` shown `dd/mm/yyyy`, with `date1904` set as asked.
fn dated_xlsx(serial: f64, date1904: bool) -> Vec<u8> {
    let mut workbook = rust_xlsxwriter::Workbook::new();
    let date = rust_xlsxwriter::Format::new().set_num_format("dd/mm/yyyy");
    workbook
        .add_worksheet()
        .write_with_format(0, 0, serial, &date)
        .unwrap();
    let original = workbook.save_to_buffer().unwrap();
    if !date1904 {
        return original;
    }
    let mut source = zip::ZipArchive::new(Cursor::new(original)).unwrap();
    let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for index in 0..source.len() {
        let mut entry = source.by_index(index).unwrap();
        let name = entry.name().unwrap().into_owned();
        let mut content = Vec::new();
        entry.read_to_end(&mut content).unwrap();
        if name == "xl/workbook.xml" {
            content = String::from_utf8(content)
                .unwrap()
                .replace("<workbookPr ", r#"<workbookPr date1904="1" "#)
                .into_bytes();
        }
        writer
            .start_file(name, SimpleFileOptions::default())
            .unwrap();
        writer.write_all(&content).unwrap();
    }
    writer.finish().unwrap().into_inner()
}

/// A BIFF8 record: its type, its length and its body.
fn biff_record(kind: u16, body: &[u8]) -> Vec<u8> {
    let mut record = kind.to_le_bytes().to_vec();
    record.extend_from_slice(&u16::try_from(body.len()).unwrap().to_le_bytes());
    record.extend_from_slice(body);
    record
}

/// An xls (BIFF8) whose `A1` holds `serial` with the built-in short date format, and a 1904
/// record (`DATEMODE`) set as asked.
fn dated_xls(serial: f64, date1904: bool) -> Vec<u8> {
    let beginning = |kind: u16| {
        let mut body = 0x0600_u16.to_le_bytes().to_vec();
        body.extend_from_slice(&kind.to_le_bytes());
        body.extend_from_slice(&[0; 12]);
        biff_record(0x0809, &body)
    };
    let format = |number_format: u16| {
        let mut body = vec![0; 20];
        body[2..4].copy_from_slice(&number_format.to_le_bytes());
        biff_record(0x00E0, &body)
    };
    let name = b"Foglio1";
    let mut stream = beginning(0x0005);
    stream.extend(biff_record(0x0022, &u16::from(date1904).to_le_bytes()));
    stream.extend(format(0));
    // Built-in format 14 is the short date.
    stream.extend(format(14));
    let end = biff_record(0x000A, &[]);
    let sheet_offset = stream.len() + 4 + 8 + name.len() + end.len();
    let mut entry = u32::try_from(sheet_offset).unwrap().to_le_bytes().to_vec();
    entry.extend_from_slice(&[0, 0, u8::try_from(name.len()).unwrap(), 0]);
    entry.extend_from_slice(name);
    stream.extend(biff_record(0x0085, &entry));
    stream.extend(&end);
    let mut cell = vec![0, 0, 0, 0, 1, 0];
    cell.extend_from_slice(&serial.to_le_bytes());
    stream.extend(beginning(0x0010));
    stream.extend(biff_record(0x0203, &cell));
    stream.extend(&end);

    let mut compound_file =
        cfb::CompoundFile::create_with_version(cfb::Version::V3, Cursor::new(Vec::new())).unwrap();
    compound_file
        .create_stream("/Workbook")
        .unwrap()
        .write_all(&stream)
        .unwrap();
    compound_file.flush().unwrap();
    compound_file.into_inner().into_inner()
}

/// An ods whose one sheet holds the date `2026-10-27` in `A1`, with `settings` before it.
fn dated_ods(settings: &str) -> Vec<u8> {
    dated_ods_on(settings, "2026-10-27")
}

/// An ods whose one sheet holds the ISO date `date` in `A1`, with `settings` before it.
fn dated_ods_on(settings: &str, date: &str) -> Vec<u8> {
    let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let stored = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    writer.start_file("mimetype", stored).unwrap();
    writer
        .write_all(b"application/vnd.oasis.opendocument.spreadsheet")
        .unwrap();
    writer.start_file("META-INF/manifest.xml", stored).unwrap();
    writer
        .write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>"#,
        )
        .unwrap();
    writer.start_file("content.xml", stored).unwrap();
    write!(
        writer,
        concat!(
            r#"<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">"#,
            "<office:body><office:spreadsheet>{}",
            r#"<table:table table:name="Foglio1"><table:table-row>"#,
            r#"<table:table-cell office:value-type="date" office:date-value="{}">"#,
            "<text:p>{}</text:p></table:table-cell></table:table-row></table:table>",
            "</office:spreadsheet></office:body></office:document-content>"
        ),
        settings, date, date
    )
    .unwrap();
    writer.finish().unwrap().into_inner()
}

#[test]
fn shows_and_computes_the_dates_of_a_1904_xlsx_from_1904() {
    let mut book = read(&dated_xlsx(DAY_1904, true), "mac.xlsx");
    assert!(book.date1904());
    assert_eq!(book.date_system(), DateSystem::Excel1904);
    assert_eq!(book.value(0, at("A1")), Value::Number(DAY_1904));
    assert_eq!(book.display(0, at("A1"), Locale::Italian), "27/10/2026");

    assert_eq!(typed(&mut book, "B1", "=YEAR(A1)"), Value::Number(2026.0));
    assert_eq!(typed(&mut book, "B2", "=MONTH(A1)"), Value::Number(10.0));
    assert_eq!(typed(&mut book, "B3", "=DAY(A1)"), Value::Number(27.0));
    assert_eq!(typed(&mut book, "B4", "=WEEKDAY(A1)"), Value::Number(3.0));
    assert_eq!(
        typed(&mut book, "B5", "=DATE(2026;10;27)"),
        Value::Number(DAY_1904)
    );
    assert_eq!(book.display(0, at("B5"), Locale::Italian), "27/10/2026");
    assert_eq!(
        typed(&mut book, "B6", "=EOMONTH(A1;0)"),
        Value::Number(DAY_1904 + 4.0)
    );
    assert_eq!(
        typed(&mut book, "B7", "=DATEVALUE(\"2026-10-27\")"),
        Value::Number(DAY_1904)
    );
    assert_eq!(
        typed(&mut book, "B8", "=NETWORKDAYS(A1;A1+6)"),
        Value::Number(5.0)
    );
    assert_eq!(
        typed(&mut book, "B9", "=TEXT(A1;\"yyyy-mm-dd\")"),
        Value::Text("2026-10-27".to_owned())
    );
    assert_eq!(
        typed(&mut book, "B10", "=DATE(1903;12;31)"),
        Value::Error(crate::ErrorKind::Num),
        "the 1904 system has no day before 1 January 1904"
    );

    // A date written as text in a formula counts from 1904 too, as DATEVALUE reads it.
    assert_eq!(
        typed(&mut book, "B11", "=YEAR(\"2026-10-27\")"),
        Value::Number(2026.0)
    );
    assert_eq!(
        typed(&mut book, "B12", "=VALUE(\"2026-10-27\")"),
        Value::Number(DAY_1904)
    );
    assert_eq!(
        typed(&mut book, "B13", "=\"2026-10-27\"+0"),
        Value::Number(DAY_1904)
    );
    assert_eq!(
        typed(&mut book, "B14", "=VALUE(\"1903-12-31\")"),
        Value::Error(crate::ErrorKind::Value)
    );

    // The host's clock counts in the 1900 system.
    book.set_today(Some(DAY_1900 + 0.5));
    assert_eq!(typed(&mut book, "C1", "=TODAY()"), Value::Number(DAY_1904));
    assert_eq!(
        typed(&mut book, "C2", "=NOW()"),
        Value::Number(DAY_1904 + 0.5)
    );

    // A typed date is the serial of the workbook's system; a time alone is no day.
    assert_eq!(
        typed(&mut book, "D1", "28/10/2026"),
        Value::Number(DAY_1904 + 1.0)
    );
    assert_eq!(book.display(0, at("D1"), Locale::Italian), "28/10/2026");
    assert_eq!(typed(&mut book, "D2", "12:00"), Value::Number(0.5));
    assert_eq!(
        typed(&mut book, "D3", "28/10"),
        Value::Number(DAY_1904 + 1.0)
    );
    assert_eq!(
        typed(&mut book, "D4", "01/01/1900"),
        Value::Text("01/01/1900".to_owned())
    );
}

#[test]
fn a_1904_xlsx_keeps_its_serials_and_its_system_when_saved() {
    let book = read(&dated_xlsx(DAY_1904, true), "mac.xlsx");
    let saved = write_xlsx(&book).unwrap();
    assert!(member(&saved, "xl/workbook.xml").contains(r#"date1904="1""#));
    let again = read(&saved, "again.xlsx");
    assert!(again.date1904());
    assert_eq!(again.value(0, at("A1")), Value::Number(DAY_1904));
    assert_eq!(again.display(0, at("A1"), Locale::Italian), "27/10/2026");

    let plain = read(&dated_xlsx(DAY_1900, false), "pc.xlsx");
    assert!(!plain.date1904());
    assert_eq!(plain.display(0, at("A1"), Locale::Italian), "27/10/2026");
    let saved = write_xlsx(&plain).unwrap();
    assert!(!member(&saved, "xl/workbook.xml").contains("date1904"));
}

#[test]
fn a_1904_workbook_saved_as_ods_names_its_null_date() {
    let book = read(&dated_xlsx(DAY_1904, true), "mac.xlsx");
    let ods = write_ods(&book).unwrap();
    let content = member(&ods, "content.xml");
    assert!(
        content.contains(r#"<table:null-date table:date-value="1904-01-01"/>"#),
        "{content}"
    );
    assert!(content.contains(r#"office:date-value="2026-10-27""#));
    let again = read(&ods, "again.ods");
    assert!(again.date1904());
    assert_eq!(again.value(0, at("A1")), Value::Number(DAY_1904));
    assert_eq!(again.display(0, at("A1"), Locale::Italian), "27/10/2026");

    let plain = write_ods(&read(&dated_xlsx(DAY_1900, false), "pc.xlsx")).unwrap();
    assert!(!member(&plain, "content.xml").contains("null-date"));
}

#[test]
fn reads_the_null_date_of_an_ods() {
    let settings = r#"<table:calculation-settings><table:null-date table:date-value="1904-01-01"/></table:calculation-settings>"#;
    let mut book = read(&dated_ods(settings), "mac.ods");
    assert!(book.date1904());
    assert_eq!(book.value(0, at("A1")), Value::Number(DAY_1904));
    assert_eq!(book.display(0, at("A1"), Locale::Italian), "27/10/2026");
    assert_eq!(typed(&mut book, "B1", "=YEAR(A1)"), Value::Number(2026.0));

    let plain = read(&dated_ods(""), "pc.ods");
    assert!(!plain.date1904());
    assert_eq!(plain.value(0, at("A1")), Value::Number(DAY_1900));
}

#[test]
fn keeps_a_date_before_the_null_date_of_a_1904_ods() {
    let settings = r#"<table:calculation-settings><table:null-date table:date-value="1904-01-01"/></table:calculation-settings>"#;
    let book = read(&dated_ods_on(settings, "1902-05-01"), "old.ods");
    assert!(book.date1904());
    // 1 May 1902 is 852 in the 1900 system, so a negative serial from 1904.
    let serial = 852.0 - DateSystem::OFFSET_1904;
    assert_eq!(book.value(0, at("A1")), Value::Number(serial));
    assert_eq!(book.display(0, at("A1"), Locale::Italian), "01/05/1902");

    let saved = write_ods(&book).unwrap();
    let content = member(&saved, "content.xml");
    assert!(
        content.contains(r#"office:value-type="date" office:date-value="1902-05-01""#),
        "{content}"
    );
    let again = read(&saved, "again.ods");
    assert_eq!(again.value(0, at("A1")), Value::Number(serial));
    assert_eq!(again.display(0, at("A1"), Locale::Italian), "01/05/1902");
}

#[test]
fn reads_the_1904_record_of_an_xls_and_saves_it_as_xlsx() {
    let mut book = read(&dated_xls(DAY_1904, true), "mac.xls");
    assert!(book.date1904());
    assert_eq!(book.value(0, at("A1")), Value::Number(DAY_1904));
    assert_eq!(book.display(0, at("A1"), Locale::Italian), "27/10/2026");
    assert_eq!(typed(&mut book, "B1", "=YEAR(A1)"), Value::Number(2026.0));
    let saved = write_xlsx(&book).unwrap();
    assert!(member(&saved, "xl/workbook.xml").contains(r#"date1904="1""#));

    let plain = read(&dated_xls(DAY_1900, false), "pc.xls");
    assert!(!plain.date1904());
    assert_eq!(plain.display(0, at("A1"), Locale::Italian), "27/10/2026");
}

#[test]
fn fills_a_month_series_in_the_1904_system() {
    let mut book = read(&dated_xlsx(DAY_1904, true), "mac.xlsx");
    typed(&mut book, "E1", "15/01/2026");
    typed(&mut book, "E2", "15/02/2026");
    book.fill_range(0, (at("E1"), at("E2")), (at("E1"), at("E4")))
        .unwrap();
    assert_eq!(book.display(0, at("E3"), Locale::Italian), "15/03/2026");
    assert_eq!(book.display(0, at("E4"), Locale::Italian), "15/04/2026");
}
