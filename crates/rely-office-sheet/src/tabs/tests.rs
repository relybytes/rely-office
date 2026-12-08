// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

use rely_office_core::{ChartSeriesSpec, ChartSpec, ChartType, Limits};

use crate::address::CellRef;
use crate::charts::ChartPlacement;
use crate::model::{EditError, Workbook};
use crate::ods::write_ods;
use crate::value::{Locale, Value};
use crate::xlsx::{read_spreadsheet, write_xlsx};

fn cell(address: &str) -> CellRef {
    CellRef::parse(address).unwrap()
}

fn type_in(workbook: &mut Workbook, sheet: usize, address: &str, typed: &str) {
    workbook
        .set_input(sheet, cell(address), typed, Locale::English)
        .unwrap();
}

fn names(workbook: &Workbook) -> Vec<&str> {
    workbook
        .sheets()
        .iter()
        .map(|sheet| sheet.name.as_str())
        .collect()
}

/// Three sheets: Uno holds 2, Due doubles it, Tre adds them.
fn three() -> Workbook {
    let mut workbook = Workbook::new();
    workbook.rename_sheet(0, "Uno").unwrap();
    workbook.add_sheet("Due").unwrap();
    workbook.add_sheet("Tre").unwrap();
    type_in(&mut workbook, 0, "A1", "2");
    type_in(&mut workbook, 1, "A1", "=Uno!A1*2");
    type_in(&mut workbook, 2, "A1", "=Uno!A1+Due!A1");
    workbook
}

fn reread(bytes: &[u8], file: &str) -> Workbook {
    read_spreadsheet(bytes, Some(file), &Limits::default(), Locale::English).unwrap()
}

fn part(bytes: &[u8], name: &str) -> String {
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut text = String::new();
    std::io::Read::read_to_string(&mut archive.by_name(name).unwrap(), &mut text).unwrap();
    text
}

#[test]
fn duplicates_a_sheet_just_after_it() {
    let mut workbook = three();
    workbook
        .set_defined_name("Base", Some(1), "=Due!$A$1", Locale::English)
        .unwrap();
    workbook
        .set_defined_name("Finale", Some(2), "=Tre!$A$1", Locale::English)
        .unwrap();
    workbook.set_sheet_tab_color(1, Some("#ff0000")).unwrap();
    let index = workbook.duplicate_sheet(1, "Due (2)").unwrap();
    assert_eq!(index, 2);
    assert_eq!(names(&workbook), ["Uno", "Due", "Due (2)", "Tre"]);
    assert_eq!(workbook.value(2, cell("A1")), Value::Number(4.0));
    assert_eq!(workbook.sheets()[2].tab_color.as_deref(), Some("FF0000"));
    // The copy has its own name Base; Tre's name moved with Tre.
    let scoped: Vec<(String, Option<usize>)> = workbook
        .defined_names()
        .iter()
        .map(|defined| (defined.name.clone(), defined.sheet))
        .collect();
    assert!(scoped.contains(&("Base".to_owned(), Some(1))));
    assert!(scoped.contains(&("Base".to_owned(), Some(2))));
    assert!(scoped.contains(&("Finale".to_owned(), Some(3))));
    // The copy is a copy: changing it leaves the original.
    type_in(&mut workbook, 2, "A1", "9");
    assert_eq!(workbook.value(1, cell("A1")), Value::Number(4.0));
}

#[test]
fn refuses_a_duplicate_with_a_taken_or_invalid_name() {
    let mut workbook = three();
    assert_eq!(
        workbook.duplicate_sheet(0, "due"),
        Err(EditError::DuplicateSheetName("due".to_owned()))
    );
    assert_eq!(
        workbook.duplicate_sheet(0, "A/B"),
        Err(EditError::InvalidSheetName)
    );
    assert_eq!(
        workbook.duplicate_sheet(7, "Sette"),
        Err(EditError::NoSuchSheet(7))
    );
    assert_eq!(names(&workbook), ["Uno", "Due", "Tre"]);
}

#[test]
fn a_duplicated_chart_gets_parts_of_its_own() {
    let mut workbook = three();
    let spec = ChartSpec {
        chart_type: ChartType::Column,
        stacked: false,
        title: Some("Valori".to_owned()),
        legend: false,
        categories: None,
        series: vec![ChartSeriesSpec {
            name: None,
            values: "'Uno'!$A$1:$A$1".to_owned(),
        }],
    };
    let placement = ChartPlacement {
        row: 2,
        column: 2,
        offset_emu: (0, 0),
        width_emu: 3_000_000,
        height_emu: 2_000_000,
    };
    workbook.add_chart(0, &spec, placement).unwrap();
    workbook.duplicate_sheet(0, "Copia").unwrap();
    assert_eq!(workbook.charts(1).len(), 1);
    let read = reread(&write_xlsx(&workbook).unwrap(), "copy.xlsx");
    assert_eq!(read.charts(0).len(), 1);
    assert_eq!(read.charts(1).len(), 1);
}

#[test]
fn moves_a_sheet_and_its_names() {
    let mut workbook = three();
    workbook
        .set_defined_name("Primo", Some(0), "=Uno!$A$1", Locale::English)
        .unwrap();
    workbook.move_sheet(0, 2).unwrap();
    assert_eq!(names(&workbook), ["Due", "Tre", "Uno"]);
    assert_eq!(workbook.value(1, cell("A1")), Value::Number(6.0));
    assert_eq!(
        workbook
            .defined_names()
            .iter()
            .find(|defined| defined.name == "Primo")
            .and_then(|defined| defined.sheet),
        Some(2)
    );
    workbook.move_sheet(2, 0).unwrap();
    assert_eq!(names(&workbook), ["Uno", "Due", "Tre"]);
    workbook.move_sheet(1, 1).unwrap();
    assert_eq!(names(&workbook), ["Uno", "Due", "Tre"]);
    assert_eq!(workbook.move_sheet(3, 0), Err(EditError::NoSuchSheet(3)));
    assert_eq!(workbook.move_sheet(0, 3), Err(EditError::NoSuchSheet(3)));
}

#[test]
fn hides_and_shows_sheets_but_keeps_one_shown() {
    let mut workbook = three();
    workbook.set_sheet_hidden(0, true).unwrap();
    workbook.set_sheet_hidden(1, true).unwrap();
    assert_eq!(
        workbook.set_sheet_hidden(2, true),
        Err(EditError::LastSheet)
    );
    // A hidden sheet still computes.
    assert_eq!(workbook.value(2, cell("A1")), Value::Number(6.0));
    workbook.set_sheet_hidden(1, false).unwrap();
    assert!(!workbook.sheets()[1].hidden);
    // Removing the last sheet shown shows the first one left.
    workbook.set_sheet_hidden(2, true).unwrap();
    workbook.remove_sheet(1).unwrap();
    assert!(!workbook.sheets()[0].hidden);
}

#[test]
fn colours_a_tab_or_takes_its_colour_away() {
    let mut workbook = three();
    workbook.set_sheet_tab_color(0, Some("1a73e8")).unwrap();
    assert_eq!(workbook.sheets()[0].tab_color.as_deref(), Some("1A73E8"));
    assert_eq!(
        workbook.set_sheet_tab_color(0, Some("blue")),
        Err(EditError::InvalidStyle)
    );
    assert_eq!(workbook.sheets()[0].tab_color.as_deref(), Some("1A73E8"));
    workbook.set_sheet_tab_color(0, None).unwrap();
    assert_eq!(workbook.sheets()[0].tab_color, None);
}

#[test]
fn an_xlsx_keeps_hidden_sheets_and_tab_colours() {
    let mut workbook = three();
    workbook.set_sheet_hidden(0, true).unwrap();
    workbook.set_sheet_tab_color(2, Some("00AA55")).unwrap();
    let bytes = write_xlsx(&workbook).unwrap();
    // Excel opens the first tab shown, not the hidden first one.
    assert!(
        part(&bytes, "xl/workbook.xml").contains(r#"<workbookView firstSheet="1" activeTab="1"/>"#)
    );
    let read = reread(&bytes, "tabs.xlsx");
    assert!(read.sheets()[0].hidden);
    assert!(!read.sheets()[1].hidden);
    assert_eq!(read.sheets()[2].tab_color.as_deref(), Some("00AA55"));
    assert_eq!(read.value(2, cell("A1")), Value::Number(6.0));
}

#[test]
fn an_ods_keeps_hidden_sheets_and_tab_colours() {
    let mut workbook = three();
    workbook.set_sheet_hidden(1, true).unwrap();
    workbook.set_sheet_tab_color(0, Some("#C00000")).unwrap();
    let bytes = write_ods(&workbook).unwrap();
    let read = reread(&bytes, "tabs.ods");
    assert!(!read.sheets()[0].hidden);
    assert!(read.sheets()[1].hidden);
    assert_eq!(read.sheets()[0].tab_color.as_deref(), Some("C00000"));
    assert_eq!(read.sheets()[2].tab_color, None);
}

#[test]
fn a_removed_hidden_sheet_comes_back_hidden() {
    let mut workbook = three();
    workbook.set_sheet_hidden(1, true).unwrap();
    workbook.set_sheet_tab_color(1, Some("FFC000")).unwrap();
    let snapshot = workbook.sheet_snapshot(1).unwrap();
    workbook.remove_sheet(1).unwrap();
    workbook.restore_sheet(1, &snapshot).unwrap();
    assert!(workbook.sheets()[1].hidden);
    assert_eq!(workbook.sheets()[1].tab_color.as_deref(), Some("FFC000"));
}

#[test]
fn a_hidden_sheet_has_a_shown_copy() {
    let mut workbook = three();
    workbook.set_sheet_hidden(1, true).unwrap();
    let copy = workbook.duplicate_sheet(1, "Copia").unwrap();
    assert!(workbook.sheets()[1].hidden);
    assert!(!workbook.sheets()[copy].hidden);
}

#[test]
fn a_copy_has_no_code_name_of_its_own() {
    let mut workbook = three();
    workbook.sheets[0].code_name = Some("Foglio1".to_owned());
    let copy = workbook.duplicate_sheet(0, "Copia").unwrap();
    assert_eq!(workbook.sheets()[0].code_name.as_deref(), Some("Foglio1"));
    assert_eq!(workbook.sheets()[copy].code_name, None);
    let bytes = write_xlsx(&workbook).unwrap();
    assert!(part(&bytes, "xl/worksheets/sheet1.xml").contains(r#"<sheetPr codeName="Foglio1"/>"#));
    assert!(!part(&bytes, "xl/worksheets/sheet2.xml").contains("codeName"));
}
