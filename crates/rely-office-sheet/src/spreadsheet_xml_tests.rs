// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Excel 2003 XML read into the editable model: values, formulas computed again, styles, the
//! view, the date system and names, and the workbook saved as an xlsx.

use rely_office_core::{DateSystem, DocumentFormat, Limits, detect_format};

use crate::{CellRef, Locale, Value, Workbook, read_spreadsheet, write_xlsx};

const WORKBOOK: &str = concat!(
    r#"<?xml version="1.0" encoding="UTF-8"?>"#,
    "\n",
    r#"<?mso-application progid="Excel.Sheet"?>"#,
    r#"<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" "#,
    r#"xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet" "#,
    r#"xmlns:html="http://www.w3.org/TR/REC-html40">"#,
    r#"<Styles><Style ss:ID="Default" ss:Name="Normal"><Font ss:FontName="Calibri" ss:Size="11"/></Style>"#,
    r#"<Style ss:ID="bold"><Font ss:Bold="1"/></Style>"#,
    r#"<Style ss:ID="date"><NumberFormat ss:Format="Short Date"/></Style>"#,
    r#"<Style ss:ID="money"><NumberFormat ss:Format="Standard"/></Style>"#,
    r#"<Style ss:ID="pct"><NumberFormat ss:Format="Percent"/></Style></Styles>"#,
    r#"<Names><NamedRange ss:Name="Prezzi" ss:RefersTo="=Conti!R2C2:R3C2"/></Names>"#,
    r#"<Worksheet ss:Name="Conti"><Table><Column ss:Width="96"/>"#,
    r#"<Row><Cell ss:StyleID="bold" ss:MergeAcross="1"><Data ss:Type="String">Voce</Data></Cell>"#,
    r#"<Cell ss:StyleID="date"><Data ss:Type="DateTime">2026-10-27T00:00:00.000</Data>"#,
    r#"<Comment ss:Author="Anna"><ss:Data xmlns="http://www.w3.org/TR/REC-html40">Da rivedere</ss:Data></Comment></Cell></Row>"#,
    r#"<Row><Cell><Data ss:Type="String">Pane</Data></Cell><Cell ss:StyleID="money"><Data ss:Type="Number">2.5</Data></Cell></Row>"#,
    r#"<Row><Cell><Data ss:Type="String">Latte</Data></Cell><Cell ss:StyleID="money"><Data ss:Type="Number">1.25</Data></Cell></Row>"#,
    r#"<Row><Cell><Data ss:Type="String">Totale</Data></Cell>"#,
    r#"<Cell ss:StyleID="money" ss:Formula="=SUM(R[-2]C:R[-1]C)"><Data ss:Type="Number">3.75</Data></Cell>"#,
    r#"<Cell ss:Formula="=SUM(Prezzi)"><Data ss:Type="Number">3.75</Data></Cell>"#,
    r#"<Cell ss:Formula="=R[-3]C[-1]+1"><Data ss:Type="DateTime">2026-10-28T00:00:00.000</Data></Cell>"#,
    r#"<Cell ss:Formula="=NOTAFUNCTION((("><Data ss:Type="Number">7</Data></Cell>"#,
    r#"<Cell ss:Formula="=R[-9]C"><Data ss:Type="String">fuori</Data></Cell>"#,
    r#"<Cell ss:StyleID="pct"><Data ss:Type="Number">0.25</Data></Cell>"#,
    r#"<Cell><Data ss:Type="Boolean">1</Data></Cell><Cell><Data ss:Type="Error">#N/A</Data></Cell></Row>"#,
    r#"</Table><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/>"#,
    r#"<SplitHorizontal>1</SplitHorizontal></WorksheetOptions></Worksheet>"#,
    r#"<Worksheet ss:Name="Nascosto"><Table><Row><Cell ss:Formula="=Conti!R4C2*2"><Data ss:Type="Number">7.5</Data></Cell></Row></Table>"#,
    r#"<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><Visible>SheetHidden</Visible></WorksheetOptions></Worksheet>"#,
    "</Workbook>"
);

fn at(address: &str) -> CellRef {
    CellRef::parse(address).unwrap()
}

fn read(xml: &str) -> Workbook {
    read_spreadsheet(
        xml.as_bytes(),
        Some("conti.xls"),
        &Limits::default(),
        Locale::Italian,
    )
    .unwrap()
}

fn number(value: &Value) -> f64 {
    match value {
        Value::Number(number) => *number,
        other => panic!("{other:?}"),
    }
}

fn near(value: &Value, expected: f64) -> bool {
    (number(value) - expected).abs() < 1e-9
}

#[test]
fn reads_values_styles_and_the_view() {
    assert_eq!(
        detect_format(WORKBOOK.as_bytes(), Some("conti.xls")),
        DocumentFormat::SpreadsheetXml
    );
    let book = read(WORKBOOK);
    assert_eq!(book.sheets().len(), 2);
    assert_eq!(book.sheets()[0].name, "Conti");
    assert!(!book.sheets()[0].hidden);
    assert!(book.sheets()[1].hidden);
    assert!(!book.holds_macros());
    assert_eq!(book.date_system(), DateSystem::Excel1900);
    assert_eq!(book.value(0, at("A1")), Value::Text("Voce".to_owned()));
    assert!(book.style(0, at("A1")).font.bold);
    assert_eq!(book.merges(0).len(), 1);
    assert_eq!(book.display(0, at("C1"), Locale::Italian), "27/10/2026");
    assert_eq!(book.display(0, at("B2"), Locale::Italian), "2,50");
    assert_eq!(book.display(0, at("G4"), Locale::Italian), "25,00%");
    assert_eq!(book.value(0, at("H4")), Value::Bool(true));
    assert!(matches!(book.value(0, at("I4")), Value::Error(_)));
    let sheet = &book.sheets()[0];
    assert_eq!(sheet.frozen_rows, 1);
    assert!(sheet.column_widths.contains_key(&0));
    assert_eq!(
        sheet.comment(at("C1")).map(|comment| comment.text.as_str()),
        Some("Da rivedere")
    );
}

#[test]
fn computes_formulas_again_and_keeps_what_does_not_parse() {
    let mut book = read(WORKBOOK);
    assert!(book.formula(0, at("B4")).is_some());
    assert!(near(&book.value(0, at("B4")), 3.75));
    // A defined name is read and computed.
    assert!(
        book.defined_names()
            .iter()
            .any(|name| name.name == "Prezzi")
    );
    assert!(near(&book.value(0, at("C4")), 3.75));
    // A date formula keeps the date format of its cached value.
    assert_eq!(book.display(0, at("D4"), Locale::Italian), "28/10/2026");
    // A formula that does not parse, and one above the first row, keep the cached value.
    assert!(book.formula(0, at("E4")).is_none());
    assert!(near(&book.value(0, at("E4")), 7.0));
    assert_eq!(book.value(0, at("F4")), Value::Text("fuori".to_owned()));
    // The formulas follow an edit, on another sheet too.
    book.set_input(0, at("B2"), "10", Locale::Italian).unwrap();
    assert!(near(&book.value(0, at("B4")), 11.25));
    assert!(near(&book.value(1, at("A1")), 22.5));
}

#[test]
fn saves_a_workbook_read_from_xml_as_an_xlsx() {
    let book = read(WORKBOOK);
    let saved = write_xlsx(&book).unwrap();
    assert_eq!(detect_format(&saved, None), DocumentFormat::Xlsx);
    let again = read_spreadsheet(&saved, None, &Limits::default(), Locale::Italian).unwrap();
    assert_eq!(again.sheets()[0].name, "Conti");
    assert!(again.sheets()[1].hidden);
    assert_eq!(again.display(0, at("C1"), Locale::Italian), "27/10/2026");
    assert!(near(&again.value(0, at("B4")), 3.75));
    assert_eq!(again.sheets()[0].frozen_rows, 1);
}

#[test]
fn counts_dates_in_the_1904_system() {
    let xml = WORKBOOK.replace(
        "<Styles>",
        r#"<ExcelWorkbook xmlns="urn:schemas-microsoft-com:office:excel"><Date1904/></ExcelWorkbook><Styles>"#,
    );
    let book = read(&xml);
    assert_eq!(book.date_system(), DateSystem::Excel1904);
    assert!(near(&book.value(0, at("C1")), 44_860.0));
    assert_eq!(book.display(0, at("C1"), Locale::Italian), "27/10/2026");
    assert_eq!(book.display(0, at("D4"), Locale::Italian), "28/10/2026");
}
