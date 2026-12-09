// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

use super::*;
use crate::document::{Border, BorderStyle, VerticalAlignment};
use crate::sheet_styles::HorizontalAlignment;
use crate::{DocumentFormat, NumberLocale, detect_format, read_workbook, read_workbook_in};

/// A workbook with the given styles and worksheets, as Excel 2003 writes one.
fn workbook(styles: &str, sheets: &str) -> String {
    format!(
        concat!(
            r#"<?xml version="1.0"?>"#,
            "\n",
            r#"<?mso-application progid="Excel.Sheet"?>"#,
            "\n",
            r#"<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" "#,
            r#"xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet" "#,
            r#"xmlns:html="http://www.w3.org/TR/REC-html40">"#,
            "\n<Styles>{}</Styles>\n{}\n</Workbook>\n"
        ),
        styles, sheets
    )
}

fn sheet(name: &str, rows: &str) -> String {
    format!(r#"<Worksheet ss:Name="{name}"><Table>{rows}</Table></Worksheet>"#)
}

fn parse(xml: &str) -> SpreadsheetXml {
    read_spreadsheet_xml(xml.as_bytes(), &Limits::default()).unwrap()
}

fn cell_at(sheet: &SpreadsheetXmlSheet, row: u32, column: u32) -> &SpreadsheetXmlCell {
    sheet
        .cells
        .iter()
        .find(|cell| cell.row == row && cell.column == column)
        .unwrap_or_else(|| panic!("no cell at {row},{column}: {:?}", sheet.cells))
}

fn number(value: &SpreadsheetXmlValue) -> f64 {
    match value {
        SpreadsheetXmlValue::Number(number) | SpreadsheetXmlValue::Date(number) => *number,
        other => panic!("{other:?}"),
    }
}

fn close(left: f64, right: f64) -> bool {
    (left - right).abs() < 1e-9
}

const DEFAULT_STYLE_XML: &str = r##"<Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Bottom"/><Font ss:FontName="Calibri" x:Family="Swiss" ss:Size="11" ss:Color="#000000"/></Style>"##;

#[test]
fn detects_spreadsheet_xml_by_its_namespace_whatever_its_name() {
    let xml = workbook("", &sheet("A", ""));
    for name in [None, Some("report.xls"), Some("report.xml"), Some("a.csv")] {
        assert_eq!(
            detect_format(xml.as_bytes(), name),
            DocumentFormat::SpreadsheetXml
        );
    }
    let bare = r#"<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="A"/></Workbook>"#;
    assert_eq!(
        detect_format(bare.as_bytes(), None),
        DocumentFormat::SpreadsheetXml
    );
    let with_bom = format!("\u{feff}\r\n  {xml}");
    assert_eq!(
        detect_format(with_bom.as_bytes(), None),
        DocumentFormat::SpreadsheetXml
    );
    assert_eq!(DocumentFormat::SpreadsheetXml.as_str(), "xmlss");
}

#[test]
fn does_not_take_word_xml_or_other_xml_for_a_workbook() {
    let word = concat!(
        r#"<?xml version="1.0"?><?mso-application progid="Word.Document"?>"#,
        r#"<w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml" "#,
        r#"xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><w:body/></w:wordDocument>"#
    );
    assert_eq!(
        detect_format(word.as_bytes(), None),
        DocumentFormat::Unknown
    );
    let svg = r#"<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>"#;
    assert_eq!(detect_format(svg.as_bytes(), None), DocumentFormat::Unknown);
    // The namespace past the first 4 KB is not looked for.
    let late = format!(
        r#"<?xml version="1.0"?><!--{}--><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"/>"#,
        "x".repeat(5_000)
    );
    assert_eq!(
        detect_format(late.as_bytes(), None),
        DocumentFormat::Unknown
    );
    // Text that only mentions the namespace does not start like XML.
    let text = "note: urn:schemas-microsoft-com:office:spreadsheet";
    assert_eq!(
        detect_format(text.as_bytes(), Some("a.csv")),
        DocumentFormat::Csv
    );
}

#[test]
fn reads_typed_values_and_rich_text() {
    let rows = concat!(
        r#"<Row><Cell><Data ss:Type="Number">1.5</Data></Cell>"#,
        r#"<Cell><Data ss:Type="String">testo &amp; più&#10;righe</Data></Cell>"#,
        r#"<Cell><Data ss:Type="Boolean">1</Data></Cell>"#,
        r#"<Cell><Data ss:Type="Boolean">0</Data></Cell>"#,
        r#"<Cell><Data ss:Type="Error">#DIV/0!</Data></Cell>"#,
        r##"<Cell><ss:Data ss:Type="String" xmlns="http://www.w3.org/TR/REC-html40"><B>Gras</B><Font html:Color="#FF0000">setto</Font></ss:Data></Cell>"##,
        r#"<Cell><Data ss:Type="Number">abc</Data></Cell>"#,
        r#"<Cell><Data ss:Type="String"><![CDATA[<x>]]></Data></Cell>"#,
        r#"<Cell><Data ss:Type="String"></Data></Cell>"#,
        r#"<Cell><Data ss:Type="Number">-2.5E-3</Data></Cell>"#,
        "</Row>"
    );
    let read = parse(&workbook("", &sheet("Dati", rows)));
    let cells = &read.sheets[0].cells;
    assert_eq!(read.sheets[0].name, "Dati");
    assert!(close(number(&cells[0].value), 1.5));
    assert_eq!(
        cells[1].value,
        SpreadsheetXmlValue::Text("testo & più\nrighe".to_owned())
    );
    assert_eq!(cells[2].value, SpreadsheetXmlValue::Bool(true));
    assert_eq!(cells[3].value, SpreadsheetXmlValue::Bool(false));
    assert_eq!(
        cells[4].value,
        SpreadsheetXmlValue::Error("#DIV/0!".to_owned())
    );
    assert_eq!(
        cells[5].value,
        SpreadsheetXmlValue::Text("Grassetto".to_owned())
    );
    assert_eq!(cells[6].value, SpreadsheetXmlValue::Text("abc".to_owned()));
    assert_eq!(cells[7].value, SpreadsheetXmlValue::Text("<x>".to_owned()));
    // The empty string is no cell; the next one is in column J.
    assert_eq!(cells.len(), 9);
    assert_eq!(cells[8].column, 9);
    assert!(close(number(&cells[8].value), -0.0025));
}

#[test]
fn reads_dates_as_serials_of_the_workbook_date_system() {
    let rows = concat!(
        r#"<Row><Cell><Data ss:Type="DateTime">2026-10-27T00:00:00.000</Data></Cell>"#,
        r#"<Cell><Data ss:Type="DateTime">1899-12-31T08:30:00.000</Data></Cell>"#,
        r#"<Cell><Data ss:Type="DateTime">1900-02-28T00:00:00</Data></Cell>"#,
        r#"<Cell><Data ss:Type="DateTime">1900-03-01T12:00:00</Data></Cell>"#,
        r#"<Cell><Data ss:Type="DateTime">ieri</Data></Cell></Row>"#,
    );
    let read = parse(&workbook("", &sheet("A", rows)));
    assert_eq!(read.dates, DateSystem::Excel1900);
    let cells = &read.sheets[0].cells;
    assert!(close(number(&cells[0].value), 46_322.0));
    assert!(close(number(&cells[1].value), 8.5 / 24.0));
    assert!(close(number(&cells[2].value), 59.0));
    assert!(close(number(&cells[3].value), 61.5));
    assert_eq!(cells[4].value, SpreadsheetXmlValue::Text("ieri".to_owned()));

    let dated = workbook("", &sheet("A", rows)).replace(
        "<Styles>",
        r#"<ExcelWorkbook xmlns="urn:schemas-microsoft-com:office:excel"><Date1904/></ExcelWorkbook><Styles>"#,
    );
    let read = parse(&dated);
    assert_eq!(read.dates, DateSystem::Excel1904);
    assert!(close(
        number(&read.sheets[0].cells[0].value),
        46_322.0 - 1_462.0
    ));
}

#[test]
fn places_cells_by_index_and_merge_cursors() {
    let rows = concat!(
        // A1, then C1 by index, then D1 merged across D1:F1, then G1 after the merge.
        r#"<Row><Cell><Data ss:Type="Number">1</Data></Cell>"#,
        r#"<Cell ss:Index="3"><Data ss:Type="Number">3</Data></Cell>"#,
        r#"<Cell ss:MergeAcross="2" ss:MergeDown="1"><Data ss:Type="Number">4</Data></Cell>"#,
        r#"<Cell><Data ss:Type="Number">7</Data></Cell></Row>"#,
        // Row 2 follows; its cell under the merge is written with an index past it.
        r#"<Row><Cell><Data ss:Type="String">a</Data></Cell><Cell ss:Index="7"><Data ss:Type="String">g</Data></Cell></Row>"#,
        // Row 5 by index, then a row spanning 6 and 7, then row 8 after the span.
        r#"<Row ss:Index="5"><Cell ss:Index="2"><Data ss:Type="String">b5</Data></Cell><Cell/><Cell><Data ss:Type="String">d5</Data></Cell></Row>"#,
        r#"<Row ss:Span="1" ss:Height="30"/>"#,
        r#"<Row><Cell ss:MergeAcross="1"/><Cell><Data ss:Type="String">c8</Data></Cell></Row>"#,
    );
    let read = parse(&workbook("", &sheet("A", rows)));
    let sheet = &read.sheets[0];
    let places: Vec<(u32, u32)> = sheet
        .cells
        .iter()
        .map(|cell| (cell.row, cell.column))
        .collect();
    assert_eq!(
        places,
        [
            (0, 0),
            (0, 2),
            (0, 3),
            (0, 6),
            (1, 0),
            (1, 6),
            (4, 1),
            (4, 3),
            (7, 2)
        ]
    );
    assert_eq!(
        sheet.layout.merges,
        [
            CellRange {
                first_row: 0,
                first_column: 3,
                last_row: 1,
                last_column: 5
            },
            CellRange {
                first_row: 7,
                first_column: 0,
                last_row: 7,
                last_column: 1
            }
        ]
    );
    assert_eq!(sheet.layout.row_heights.get(&5), Some(&600));
    assert_eq!(sheet.layout.row_heights.get(&6), Some(&600));
    assert_eq!(sheet.layout.row_heights.get(&7), None);
}

#[test]
fn refuses_an_index_or_merge_outside_the_grid() {
    for rows in [
        r#"<Row ss:Index="1048577"/>"#,
        r#"<Row ss:Index="0"/>"#,
        r#"<Row><Cell ss:Index="16385"/></Row>"#,
        r#"<Row><Cell ss:Index="16384" ss:MergeAcross="1"/></Row>"#,
        r#"<Row ss:Index="1048576"><Cell ss:MergeDown="1"/></Row>"#,
        r#"<Row><Cell ss:Index="16384"/><Cell/></Row>"#,
        r#"<Row ss:Index="1048576" ss:Span="3"/><Row/>"#,
        r#"<Column ss:Index="16385"/>"#,
        r#"<Row><Cell ss:Index="-1"/></Row>"#,
    ] {
        let error = read_spreadsheet_xml(
            workbook("", &sheet("A", rows)).as_bytes(),
            &Limits::default(),
        )
        .unwrap_err();
        assert!(
            matches!(error, OfficeError::UnreadableWorkbook(_)),
            "{rows}: {error:?}"
        );
    }
    // The last cell of the grid is in it.
    let corner = r#"<Row ss:Index="1048576"><Cell ss:Index="16384"><Data ss:Type="Number">1</Data></Cell></Row>"#;
    let read = parse(&workbook("", &sheet("A", corner)));
    assert_eq!(
        (read.sheets[0].cells[0].row, read.sheets[0].cells[0].column),
        (1_048_575, 16_383)
    );
}

#[test]
fn writes_formulas_in_a1_notation_and_keeps_the_cached_value() {
    let rows = concat!(
        r#"<Row><Cell><Data ss:Type="Number">2</Data></Cell><Cell><Data ss:Type="Number">3</Data></Cell></Row>"#,
        r#"<Row><Cell ss:Formula="=SUM(R[-1]C:R[-1]C[1])"><Data ss:Type="Number">5</Data></Cell>"#,
        r#"<Cell ss:Formula="=R[-1]C*Sheet2!R1C1"/>"#,
        r#"<Cell ss:Formula="=R[-5]C"><Data ss:Type="Number">9</Data></Cell>"#,
        r#"<Cell ss:Formula="=&quot;R1C1&quot;&amp;RC[-3]"><Data ss:Type="String">R1C15</Data></Cell></Row>"#,
    );
    let read = parse(&workbook("", &sheet("A", rows)));
    let sheet = &read.sheets[0];
    let sum = cell_at(sheet, 1, 0);
    assert_eq!(sum.formula.as_deref(), Some("SUM(A1:B1)"));
    assert!(close(number(&sum.value), 5.0));
    let product = cell_at(sheet, 1, 1);
    assert_eq!(product.formula.as_deref(), Some("B1*Sheet2!$A$1"));
    assert_eq!(product.value, SpreadsheetXmlValue::Empty);
    // Above the first row: the formula is dropped and the cached value stands.
    let off = cell_at(sheet, 1, 2);
    assert_eq!(off.formula, None);
    assert!(close(number(&off.value), 9.0));
    assert_eq!(cell_at(sheet, 1, 3).formula.as_deref(), Some("\"R1C1\"&A2"));
}

#[test]
fn resolves_styles_through_their_parents_and_named_formats() {
    let styles = concat!(
        r##"<Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Bottom"/><Font ss:FontName="Calibri" ss:Size="11" ss:Color="#000000"/></Style>"##,
        r##"<Style ss:ID="title"><Font ss:FontName="Arial" ss:Size="14" ss:Bold="1" ss:Italic="1" ss:Underline="Single" ss:StrikeThrough="1" ss:Color="#1f3864"/>"##,
        r##"<Interior ss:Color="#FFFF00" ss:Pattern="Solid"/><Alignment ss:Horizontal="Center" ss:Vertical="Top" ss:WrapText="1" ss:Indent="2"/>"##,
        r##"<Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="2" ss:Color="#FF0000"/><Border ss:Position="Top" ss:LineStyle="Double" ss:Weight="3"/>"##,
        r#"<Border ss:Position="Left" ss:LineStyle="Dot" ss:Weight="1"/><Border ss:Position="Right" ss:LineStyle="None"/></Borders></Style>"#,
        r#"<Style ss:ID="child" ss:Parent="title"><Font ss:Bold="0"/><Interior ss:Pattern="None"/><NumberFormat ss:Format="Percent"/></Style>"#,
        r#"<Style ss:ID="loop1" ss:Parent="loop2"><NumberFormat ss:Format="0.000"/></Style><Style ss:ID="loop2" ss:Parent="loop1"/>"#,
        r#"<Style ss:ID="short"><NumberFormat ss:Format="Short Date"/></Style>"#,
        r#"<Style ss:ID="general"><NumberFormat ss:Format="General"/></Style>"#,
    );
    let rows = concat!(
        r#"<Row><Cell ss:StyleID="title"><Data ss:Type="String">T</Data></Cell><Cell ss:StyleID="child"/>"#,
        r#"<Cell ss:StyleID="loop1"/><Cell ss:StyleID="short"/><Cell ss:StyleID="missing"/><Cell ss:StyleID="general"/></Row>"#,
    );
    let read = parse(&workbook(styles, &sheet("A", rows)));
    let layout = &read.sheets[0].layout;
    assert_eq!(layout.font_family.as_deref(), Some("Calibri"));
    assert_eq!(layout.font_size_tenths, Some(110));
    let style = |column| layout.style_of(0, column).unwrap();
    let title = style(0);
    assert_eq!(title.font.family.as_deref(), Some("Arial"));
    assert_eq!(title.font.size_tenths, Some(140));
    assert_eq!(title.font.colour.as_deref(), Some("1F3864"));
    assert!(title.font.bold && title.font.italic && title.font.underline && title.font.strike);
    assert_eq!(title.fill.as_deref(), Some("FFFF00"));
    assert_eq!(title.horizontal, Some(HorizontalAlignment::Center));
    assert_eq!(title.vertical, Some(VerticalAlignment::Top));
    assert!(title.wrap);
    assert_eq!(title.indent, 2);
    assert_eq!(
        title.borders.bottom,
        Some(Border {
            style: BorderStyle::Single,
            width_eighths: 8,
            colour: Some("FF0000".to_owned())
        })
    );
    assert_eq!(
        title.borders.top.as_ref().map(|border| border.style),
        Some(BorderStyle::Double)
    );
    assert_eq!(
        title
            .borders
            .left
            .as_ref()
            .map(|border| (border.style, border.width_eighths)),
        Some((BorderStyle::Dotted, 4))
    );
    assert_eq!(title.borders.right, None);
    let child = style(1);
    assert!(!child.font.bold && child.font.italic);
    assert_eq!(child.font.family.as_deref(), Some("Arial"));
    assert_eq!(child.fill, None);
    assert_eq!(child.number_format.as_deref(), Some("0.00%"));
    assert_eq!(child.borders, title.borders);
    // A loop of parents stops, and the style keeps what it sets itself.
    assert_eq!(style(2).number_format.as_deref(), Some("0.000"));
    assert_eq!(style(3).number_format.as_deref(), Some("m/d/yyyy"));
    // A style no element defines looks like the default one.
    assert_eq!(style(4), &layout.styles[0]);
    assert_eq!(style(4).font.family.as_deref(), Some("Calibri"));
    assert_eq!(style(4).vertical, Some(VerticalAlignment::Bottom));
    assert_eq!(style(5).number_format, None);
}

#[test]
fn maps_every_named_number_format() {
    for (name, code) in [
        ("General", None),
        ("General Number", None),
        ("General Date", Some("m/d/yyyy h:mm")),
        ("Short Date", Some("m/d/yyyy")),
        ("Medium Date", Some("d-mmm-yy")),
        ("Long Date", Some("dddd, mmmm d, yyyy")),
        ("Short Time", Some("h:mm")),
        ("Medium Time", Some("h:mm AM/PM")),
        ("Long Time", Some("h:mm:ss AM/PM")),
        ("Fixed", Some("0.00")),
        ("Standard", Some("#,##0.00")),
        ("Percent", Some("0.00%")),
        ("Scientific", Some("0.00E+00")),
        ("Currency", Some("\"$\"#,##0.00_);[Red](\"$\"#,##0.00)")),
        ("Yes/No", Some("\"Yes\";\"Yes\";\"No\"")),
        ("True/False", Some("\"True\";\"True\";\"False\"")),
        ("On/Off", Some("\"On\";\"On\";\"Off\"")),
        ("0.0%", Some("0.0%")),
        ("[$-410]d\\ mmmm\\ yyyy;@", Some("[$-410]d\\ mmmm\\ yyyy;@")),
    ] {
        assert_eq!(styles::number_format_code(name), code, "{name}");
    }
}

#[test]
fn reads_columns_rows_and_their_styles() {
    let styles = concat!(
        r#"<Style ss:ID="Default"/>"#,
        r##"<Style ss:ID="col"><Interior ss:Color="#00FF00" ss:Pattern="Solid"/></Style>"##,
        r#"<Style ss:ID="row"><Font ss:Bold="1"/></Style>"#,
    );
    let table = concat!(
        r#"<Worksheet ss:Name="A"><Table ss:DefaultColumnWidth="60" ss:DefaultRowHeight="15">"#,
        r#"<Column ss:Width="96"/><Column ss:Index="3" ss:Span="1" ss:Width="30" ss:StyleID="col"/>"#,
        r#"<Column ss:Hidden="1" ss:Width="40"/><Column ss:Hidden="1"/>"#,
        r#"<Row ss:Height="20.25" ss:StyleID="row"><Cell><Data ss:Type="String">x</Data></Cell><Cell ss:Index="3"/></Row>"#,
        r#"<Row ss:Hidden="1"/><Row ss:Hidden="1" ss:Height="25"/>"#,
        "</Table></Worksheet>"
    );
    let read = parse(&workbook(styles, table));
    let layout = &read.sheets[0].layout;
    assert_eq!(layout.default_column_width, Some(width_of_points(60.0)));
    assert_eq!(layout.default_row_height, Some(300));
    assert_eq!(
        layout.column_widths,
        [
            Some(width_of_points(96.0)),
            None,
            Some(width_of_points(30.0)),
            Some(width_of_points(30.0)),
            Some(0),
            Some(0)
        ]
    );
    assert_eq!(
        layout.hidden_column_widths.get(&4),
        Some(&width_of_points(40.0))
    );
    assert_eq!(
        layout.hidden_column_widths.get(&5),
        Some(&width_of_points(DEFAULT_COLUMN_POINTS))
    );
    assert_eq!(layout.row_heights.get(&0), Some(&405));
    assert_eq!(layout.row_heights.get(&1), Some(&0));
    assert_eq!(layout.hidden_row_heights.get(&1), Some(&300));
    assert_eq!(layout.hidden_row_heights.get(&2), Some(&500));
    // A cell takes its row's style before its column's.
    assert!(layout.style_of(0, 2).unwrap().font.bold);
    assert_eq!(layout.style_of(0, 2).unwrap().fill, None);
    assert_eq!(
        layout.style_of(5, 3).unwrap().fill.as_deref(),
        Some("00FF00")
    );
    assert_eq!(layout.style_of(5, 1), None);
}

#[test]
fn reads_comments_options_names_and_page_setup() {
    let sheets = concat!(
        r#"<Names><NamedRange ss:Name="Totale" ss:RefersTo="=Primo!R1C1:R2C2"/>"#,
        r#"<NamedRange ss:Name="Nascosto" ss:RefersTo="=Primo!R1C1" ss:Hidden="1"/>"#,
        r#"<NamedRange ss:Name="Rotto" ss:RefersTo="=Primo!R0C1"/></Names>"#,
        r#"<Worksheet ss:Name="Primo"><Names><NamedRange ss:Name="Print_Area" ss:RefersTo="=Primo!R1C1:R5C5"/>"#,
        r#"<NamedRange ss:Name="Locale" ss:RefersTo="=Primo!C2"/></Names><Table>"#,
        r#"<Row><Cell><Data ss:Type="Number">1</Data><Comment ss:Author="Anna"><ss:Data xmlns="http://www.w3.org/TR/REC-html40">"#,
        r#"<B><Font html:Face="Tahoma">Anna:</Font></B><Font>&#10;Da rivedere</Font></ss:Data></Comment></Cell>"#,
        r#"<Cell><Comment><Data>solo nota</Data></Comment></Cell></Row></Table>"#,
        r#"<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><PageSetup><Layout x:Orientation="Landscape"/>"#,
        r#"<Header x:Margin="0.4" x:Data="&amp;CPagina &amp;P"/><PageMargins x:Top="1" x:Left="0.5"/></PageSetup>"#,
        r#"<FreezePanes/><FrozenNoSplit/><SplitHorizontal>2</SplitHorizontal><TopRowBottomPane>2</TopRowBottomPane>"#,
        r#"<SplitVertical>1</SplitVertical><LeftColumnRightPane>1</LeftColumnRightPane></WorksheetOptions></Worksheet>"#,
        r#"<Worksheet ss:Name="Secondo"><Table/><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">"#,
        r#"<Visible>SheetHidden</Visible><SplitHorizontal>3</SplitHorizontal></WorksheetOptions></Worksheet>"#,
        r#"<Worksheet ss:Name="primo"/><Worksheet/>"#,
    );
    let read = parse(&workbook("", sheets));
    assert_eq!(
        read.names,
        [
            WorkbookName {
                name: "Totale".to_owned(),
                sheet: None,
                formula: "Primo!$A$1:$B$2".to_owned(),
                hidden: false
            },
            WorkbookName {
                name: "Nascosto".to_owned(),
                sheet: None,
                formula: "Primo!$A$1".to_owned(),
                hidden: true
            },
            WorkbookName {
                name: "Locale".to_owned(),
                sheet: Some(0),
                formula: "Primo!$B:$B".to_owned(),
                hidden: false
            },
        ]
    );
    let first = &read.sheets[0];
    assert!(!first.hidden);
    assert_eq!(
        first.layout.comments,
        [
            CellComment {
                row: 0,
                column: 0,
                author: "Anna".to_owned(),
                text: "Anna:\nDa rivedere".to_owned(),
                ..CellComment::default()
            },
            CellComment {
                row: 0,
                column: 1,
                text: "solo nota".to_owned(),
                ..CellComment::default()
            }
        ]
    );
    // A cell with only a comment holds no value.
    assert_eq!(first.cells.len(), 1);
    assert_eq!(
        (first.layout.frozen_rows, first.layout.frozen_columns),
        (2, 1)
    );
    assert!(first.layout.landscape);
    assert_eq!(first.layout.header.as_deref(), Some("&CPagina &P"));
    assert_eq!(
        first.layout.margins_mils,
        Some([1_000, 700, 750, 500, 400, 300])
    );
    let second = &read.sheets[1];
    assert!(second.hidden);
    // A split without frozen panes freezes nothing.
    assert_eq!(second.layout.frozen_rows, 0);
    let names: Vec<&str> = read
        .sheets
        .iter()
        .map(|sheet| sheet.name.as_str())
        .collect();
    assert_eq!(names, ["Primo", "Secondo", "primo (2)", "Sheet4"]);
}

#[test]
fn shows_a_sheet_when_the_file_hides_them_all() {
    let hidden = r#"<Worksheet ss:Name="A"><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><Visible>SheetVeryHidden</Visible></WorksheetOptions></Worksheet>"#;
    let read = parse(&workbook("", hidden));
    assert!(!read.sheets[0].hidden);
}

#[test]
fn keeps_the_range_of_an_array_formula() {
    let rows = r#"<Row><Cell ss:ArrayRange="RC:R[1]C[1]" ss:Formula="=TRANSPOSE(R5C1:R6C2)"><Data ss:Type="Number">1</Data></Cell></Row>"#;
    let read = parse(&workbook("", &sheet("A", &format!("<Row/>{rows}"))));
    assert_eq!(
        read.sheets[0].layout.array_formulas,
        [(
            (1, 0),
            CellRange {
                first_row: 1,
                first_column: 0,
                last_row: 2,
                last_column: 1
            }
        )]
    );
}

#[test]
fn decodes_the_encoding_its_declaration_names() {
    let xml = workbook(
        "",
        &sheet(
            "Città",
            r#"<Row><Cell><Data ss:Type="String">perché €</Data></Cell></Row>"#,
        ),
    )
    .replace(
        r#"<?xml version="1.0"?>"#,
        r#"<?xml version="1.0" encoding="ISO-8859-1"?>"#,
    )
    .replace('€', "e");
    let (latin, _, unmappable) = encoding_rs::WINDOWS_1252.encode(&xml);
    assert!(!unmappable);
    assert_eq!(detect_format(&latin, None), DocumentFormat::SpreadsheetXml);
    let read = read_spreadsheet_xml(&latin, &Limits::default()).unwrap();
    assert_eq!(read.sheets[0].name, "Città");
    assert_eq!(
        read.sheets[0].cells[0].value,
        SpreadsheetXmlValue::Text("perché e".to_owned())
    );
    // UTF-8 with a byte order mark, and a declaration with single quotes.
    let utf8 = format!(
        "\u{feff}{}",
        workbook("", &sheet("Città", "")).replace(
            r#"<?xml version="1.0"?>"#,
            "<?xml version='1.0' encoding='UTF-8'?>"
        )
    );
    assert_eq!(
        read_spreadsheet_xml(utf8.as_bytes(), &Limits::default())
            .unwrap()
            .sheets[0]
            .name,
        "Città"
    );
    assert_eq!(
        declared_encoding(b"<?xml version=\"1.0\" encoding=\"utf-16\"?>"),
        Some(UTF_16LE)
    );
    assert_eq!(
        decode(b"<?xml version=\"1.0\" encoding=\"utf-16\"?><a/>"),
        "<?xml version=\"1.0\" encoding=\"utf-16\"?><a/>"
    );
}

#[test]
fn keeps_to_its_limits() {
    let xml = workbook(
        "",
        &sheet(
            "A",
            r#"<Row><Cell><Data ss:Type="Number">1</Data></Cell></Row>"#,
        ),
    );
    let small = Limits {
        max_input_bytes: 10,
        ..Limits::default()
    };
    assert!(matches!(
        read_spreadsheet_xml(xml.as_bytes(), &small),
        Err(OfficeError::TooLarge { .. })
    ));
    let many = workbook(
        "",
        &r#"<Worksheet ss:Name="x"/>"#.repeat(MAX_XML_SHEETS + 1),
    );
    assert!(matches!(
        read_spreadsheet_xml(many.as_bytes(), &Limits::default()),
        Err(OfficeError::TooLarge { what, .. }) if what == "sheets"
    ));
    assert!(matches!(
        read_spreadsheet_xml(workbook("", "").as_bytes(), &Limits::default()),
        Err(OfficeError::UnreadableWorkbook(_))
    ));
    assert!(matches!(
        read_spreadsheet_xml(b"<Workbook><Worksheet></Workbook>", &Limits::default()),
        Err(OfficeError::MalformedXml(_))
    ));
    // A span over the whole grid gives at most its share of row entries.
    let spanned = parse(&workbook(
        "",
        &sheet("A", r#"<Row ss:Span="1048575" ss:Height="20"/>"#),
    ));
    assert_eq!(spanned.sheets[0].layout.row_heights.len(), MAX_ROW_ENTRIES);
}

#[test]
fn bounds_the_columns_many_spans_give() {
    // Every `Column` spans the whole grid, hidden and styled: past the budget the rest is left out.
    let columns = r#"<Column ss:Index="1" ss:Span="16383" ss:Hidden="1" ss:StyleID="s1"/>"#
        .repeat(MAX_COLUMN_ENTRIES / 16_384 + 3);
    let more_styles = r#"<Column ss:Index="2" ss:StyleID="s1"/>"#.repeat(MAX_COLUMN_STYLES + 10);
    let read = parse(&workbook(
        r#"<Style ss:ID="s1"><Font ss:Bold="1"/></Style>"#,
        &sheet("A", &format!("{columns}{more_styles}")),
    ));
    let layout = &read.sheets[0].layout;
    assert_eq!(layout.column_widths.len(), 16_384);
    assert!(layout.column_widths.iter().all(|width| *width == Some(0)));
    assert_eq!(layout.hidden_column_widths.len(), 16_384);
    assert_eq!(layout.column_styles.len(), MAX_COLUMN_STYLES);
    assert_eq!(
        layout.column_styles[0],
        (0, 16_383, layout.column_styles[0].2)
    );
}

#[test]
fn bounds_the_array_formulas_and_skips_single_cells() {
    let single = r#"<Row><Cell ss:Formula="=1" ss:ArrayRange="RC"><Data ss:Type="Number">1</Data></Cell></Row>"#;
    let read = parse(&workbook("", &sheet("A", single)));
    assert!(read.sheets[0].layout.array_formulas.is_empty());
    let wide = r#"<Row><Cell ss:Formula="=1" ss:ArrayRange="RC:RC[1]"><Data ss:Type="Number">1</Data></Cell></Row>"#
        .repeat(MAX_ARRAY_FORMULAS + 5);
    let read = parse(&workbook("", &sheet("A", &wide)));
    assert_eq!(
        read.sheets[0].layout.array_formulas.len(),
        MAX_ARRAY_FORMULAS
    );
}

#[test]
fn counts_the_cell_limit_across_sheets() {
    let rows = r#"<Row><Cell><Data ss:Type="Number">1</Data></Cell><Cell ss:StyleID="s"/></Row>"#
        .repeat(3);
    let xml = workbook("", &format!("{}{}", sheet("A", &rows), sheet("B", &rows)));
    assert_eq!(
        read_capped(xml.as_bytes(), &Limits::default(), 6)
            .unwrap()
            .sheets
            .len(),
        2
    );
    assert!(matches!(
        read_capped(xml.as_bytes(), &Limits::default(), 5),
        Err(OfficeError::TooLarge { what, .. }) if what == "cells"
    ));
}

#[test]
fn reads_sheets_as_tables_of_displayed_values() {
    let styles = concat!(
        r#"<Style ss:ID="date"><NumberFormat ss:Format="Short Date"/></Style>"#,
        r##"<Style ss:ID="money"><NumberFormat ss:Format="#,##0.00;[Red]-#,##0.00"/></Style>"##,
        r#"<Style ss:ID="yes"><NumberFormat ss:Format="Yes/No"/></Style>"#,
    );
    let rows = concat!(
        r#"<Row><Cell ss:StyleID="date"><Data ss:Type="DateTime">2026-10-27T00:00:00.000</Data></Cell>"#,
        r#"<Cell ss:StyleID="money"><Data ss:Type="Number">-1234.5</Data></Cell>"#,
        r#"<Cell><Data ss:Type="DateTime">2026-10-27T18:30:00.000</Data></Cell>"#,
        r#"<Cell><Data ss:Type="Boolean">1</Data></Cell>"#,
        r#"<Cell ss:StyleID="yes"><Data ss:Type="Number">0</Data></Cell>"#,
        r#"<Cell ss:Formula="=RC[-5]+1"/><Cell><Data ss:Type="Number">0.1</Data></Cell></Row>"#,
    );
    let xml = workbook(
        &format!("{DEFAULT_STYLE_XML}{styles}"),
        &sheet("Conti", rows),
    );
    let workbook = read_workbook(xml.as_bytes(), Some("conti.xls"), &Limits::default()).unwrap();
    assert_eq!(workbook.format, DocumentFormat::SpreadsheetXml);
    let sheet = &workbook.sheets[0];
    assert_eq!(sheet.name, "Conti");
    assert_eq!(
        sheet.rows,
        [[
            "10/27/2026",
            "-1,234.50",
            "10/27/2026 18:30",
            "TRUE",
            "No",
            "=A1+1",
            "0.1"
        ]]
    );
    assert_eq!(sheet.value_colours.get(&(0, 1)), Some(&"FF0000"));
    assert_eq!((sheet.total_rows, sheet.total_columns), (1, 7));
    let italian = read_workbook_in(
        xml.as_bytes(),
        None,
        &Limits::default(),
        NumberLocale::Italian,
    )
    .unwrap();
    assert_eq!(italian.sheets[0].rows[0][1], "-1.234,50");

    let cut = read_workbook(
        xml.as_bytes(),
        None,
        &Limits {
            max_columns: 2,
            ..Limits::default()
        },
    )
    .unwrap();
    assert_eq!(cut.sheets[0].rows, [["10/27/2026", "-1,234.50"]]);
    assert_eq!(cut.sheets[0].total_columns, 7);

    let text = crate::extract_text(xml.as_bytes(), None, &Limits::default()).unwrap();
    assert_eq!(text.format, DocumentFormat::SpreadsheetXml);
    assert!(
        text.text.starts_with("Conti\n10/27/2026\t-1,234.50"),
        "{}",
        text.text
    );
}

#[test]
fn reads_the_corpus_budget() {
    const BUDGET: &[u8] = include_bytes!("../../../../corpus/sources/budget-trimestrale.xml");
    assert_eq!(
        detect_format(BUDGET, Some("budget-trimestrale.xml")),
        DocumentFormat::SpreadsheetXml
    );
    let read = read_spreadsheet_xml(BUDGET, &Limits::default()).unwrap();
    assert_eq!(read.names.len(), 1);
    let budget = &read.sheets[0];
    assert_eq!(budget.name, "Budget");
    assert_eq!(budget.layout.frozen_rows, 3);
    assert!(budget.layout.landscape);
    assert_eq!(budget.layout.merges.len(), 1);
    assert_eq!(budget.layout.comments.len(), 1);
    assert_eq!(cell_at(budget, 3, 4).formula.as_deref(), Some("SUM(B4:D4)"));
    assert_eq!(
        cell_at(budget, 8, 1).formula.as_deref(),
        Some("B4-SUM(B5:B8)")
    );
    let shown = read_workbook_in(BUDGET, None, &Limits::default(), NumberLocale::Italian).unwrap();
    let rows = &shown.sheets[0].rows;
    assert_eq!(rows[1][1], "09/12/2026");
    assert_eq!(rows[3][4], "155.450,00");
    assert_eq!(rows[4][5], "41,4%");
    assert_eq!(rows[10][0], "Importi in euro, IVA esclusa.");
}
