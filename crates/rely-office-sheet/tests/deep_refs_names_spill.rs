// Deep coverage of references: circular references, cross-sheet references, relative,
// absolute and mixed references under copy, fill (drag) and structural edits, named ranges,
// and dynamic arrays that spill.
mod deep_lookup_support;

use X::{B, E, N, T};
use deep_lookup_support::{Checker, X, book, cell, put};
use rely_office_sheet::{ErrorKind, Locale, Value, Workbook};

const CIRC: X = E(ErrorKind::Circular);
const REF: X = E(ErrorKind::Ref);
const NAME: X = E(ErrorKind::Name);

#[test]
fn circular_references() {
    let mut c = Checker::new();

    let mut b = book(&[("A1", "=B1+1"), ("B1", "=A1+1")]);
    c.value(&b, 0, "A1", CIRC, "two-cell loop");
    c.value(&b, 0, "B1", CIRC, "two-cell loop");
    put(&mut b, 0, &[("B1", "5")]);
    c.value(&b, 0, "A1", N(6.0), "loop broken");

    let b = book(&[("A1", "=A1")]);
    c.value(&b, 0, "A1", CIRC, "self reference");

    let b = book(&[("A1", "=SUM(A1:A3)"), ("A2", "1")]);
    c.value(&b, 0, "A1", CIRC, "self inside range");

    let b = book(&[("A1", "=B1"), ("B1", "=C1"), ("C1", "=A1"), ("D1", "=A1+1")]);
    c.value(&b, 0, "C1", CIRC, "three-cell loop");
    c.value(&b, 0, "D1", CIRC, "reader of a loop");

    let b = book(&[("A1", "=INDIRECT(\"A1\")")]);
    c.value(&b, 0, "A1", CIRC, "indirect self");

    let b = book(&[("A1", "=OFFSET(A1,0,0)+1")]);
    c.value(&b, 0, "A1", CIRC, "offset self");

    let b = book(&[("A1", "=ROW(A1)+COLUMN(A1)")]);
    c.value(&b, 0, "A1", N(2.0), "ROW/COLUMN of self is not circular");

    let b = book(&[("A1", "=ROWS(A1:A5)")]);
    c.value(
        &b,
        0,
        "A1",
        N(5.0),
        "ROWS of range holding self is not circular",
    );

    // Not a loop: a long chain resolves.
    let mut chain: Vec<(String, String)> = vec![("A1".to_owned(), "1".to_owned())];
    for row in 2..=200 {
        chain.push((format!("A{row}"), format!("=A{}+1", row - 1)));
    }
    let refs: Vec<(&str, &str)> = chain
        .iter()
        .map(|(a, b)| (a.as_str(), b.as_str()))
        .collect();
    let b = book(&refs);
    c.value(&b, 0, "A200", N(200.0), "long chain");

    // Cross-sheet loop.
    let mut b = Workbook::new();
    let other = b.add_sheet("Due").unwrap();
    put(&mut b, other, &[("A1", "=Foglio1!A1+1")]);
    put(&mut b, 0, &[("A1", "=Due!A1+1")]);
    c.value(&b, 0, "A1", CIRC, "cross-sheet loop");
    c.value(&b, other, "A1", CIRC, "cross-sheet loop");

    c.finish("circular");
}

#[test]
fn cross_sheet_references() {
    let mut c = Checker::new();
    let mut b = Workbook::new();
    let data = b.add_sheet("Data").unwrap();
    let spaced = b.add_sheet("My Sheet").unwrap();
    put(
        &mut b,
        data,
        &[("A1", "10"), ("A2", "20"), ("A3", "30"), ("B1", "x")],
    );
    put(&mut b, spaced, &[("A1", "7")]);
    let cases: &[(&str, X)] = &[
        ("=Data!A1*2", N(20.0)),
        ("=data!A1*2", N(20.0)),
        ("=SUM(Data!A1:A3)", N(60.0)),
        ("=SUM(Data!A:A)", N(60.0)),
        ("='My Sheet'!A1", N(7.0)),
        ("='My Sheet'!A1+Data!A2", N(27.0)),
        ("=Data!B1", T("x")),
        ("=Nope!A1", REF),
        ("=VLOOKUP(20,Data!A1:A3,1,FALSE)", N(20.0)),
        ("=INDIRECT(\"Data!A2\")", N(20.0)),
        ("=INDIRECT(\"'My Sheet'!A1\")", N(7.0)),
        ("=SUM(Foglio1:Data!A1)", N(10.0)),
        ("=COUNTIF(Data!A1:A3,\">15\")", N(2.0)),
    ];
    for (formula, expected) in cases {
        c.eval(&mut b, formula, *expected);
    }

    put(&mut b, 0, &[("C1", "=Data!A1+1"), ("C2", "='My Sheet'!A1")]);
    put(&mut b, data, &[("A1", "100")]);
    c.value(
        &b,
        0,
        "C1",
        N(101.0),
        "recalculates after the other sheet changes",
    );

    b.rename_sheet(data, "Numbers").unwrap();
    c.formula_text(&b, 0, "C1", "Numbers!A1+1", "rename follows");
    c.value(&b, 0, "C1", N(101.0), "rename keeps value");

    b.rename_sheet(data, "Two Words").unwrap();
    c.formula_text(
        &b,
        0,
        "C1",
        "'Two Words'!A1+1",
        "rename to name needing quotes",
    );
    c.value(&b, 0, "C1", N(101.0), "rename with space keeps value");

    // A formula typed against a missing sheet starts working once the sheet is added? Excel
    // keeps it #REF!; here we only check the reference to a removed sheet becomes #REF!.
    let spaced_index = b.sheet_index("My Sheet").unwrap();
    b.remove_sheet(spaced_index).unwrap();
    c.value(&b, 0, "C2", REF, "removed sheet");

    // Insert rows on the referenced sheet moves the cross-sheet reference.
    let data = b.sheet_index("Two Words").unwrap();
    b.insert_rows(data, 0, 2).unwrap();
    c.formula_text(
        &b,
        0,
        "C1",
        "'Two Words'!A3+1",
        "insert rows on referenced sheet",
    );
    c.value(&b, 0, "C1", N(101.0), "value after insert rows");
    // Insert rows on the formula's own sheet does not move the other-sheet reference.
    b.insert_rows(0, 0, 1).unwrap();
    c.formula_text(&b, 0, "C2", "'Two Words'!A3+1", "insert rows on own sheet");

    c.finish("cross-sheet");
}

#[test]
fn copy_paste_relative_absolute_mixed() {
    let mut c = Checker::new();
    let mut b = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("B1", "10"),
        ("B2", "20"),
        ("B3", "30"),
        ("D1", "=A1*2"),
        ("E1", "=$A$1*2"),
        ("F1", "=$A1+A$1"),
        ("G1", "=SUM(A1:B1)"),
        ("H1", "=SUM($A$1:A1)"),
        ("I1", "=A1:A3"),
    ]);
    b.copy_range(0, (cell("D1"), cell("H1")), 0, cell("D3"))
        .unwrap();
    c.formula_text(&b, 0, "D3", "A3*2", "relative copy down");
    c.value(&b, 0, "D3", N(6.0), "relative copy down value");
    c.formula_text(&b, 0, "E3", "$A$1*2", "absolute copy");
    c.value(&b, 0, "E3", N(2.0), "absolute copy value");
    c.formula_text(&b, 0, "F3", "$A3+A$1", "mixed copy down");
    c.value(&b, 0, "F3", N(4.0), "mixed copy value");
    c.formula_text(&b, 0, "G3", "SUM(A3:B3)", "range copy");
    c.value(&b, 0, "G3", N(33.0), "range copy value");
    c.formula_text(&b, 0, "H3", "SUM($A$1:A3)", "running total");
    c.value(&b, 0, "H3", N(6.0), "running total value");

    // Copy right by two columns.
    b.copy_range(0, (cell("F1"), cell("F1")), 0, cell("H5"))
        .unwrap();
    c.formula_text(&b, 0, "H5", "$A5+C$1", "mixed copy diagonal");

    // Copy that pushes a relative reference off the grid gives #REF!.
    let mut b = book(&[("B3", "=A1"), ("C3", "=B2+1")]);
    b.copy_range(0, (cell("B3"), cell("B3")), 0, cell("A1"))
        .unwrap();
    c.value(&b, 0, "A1", REF, "copy off the top-left gives #REF!");
    b.copy_range(0, (cell("C3"), cell("C3")), 0, cell("C1"))
        .unwrap();
    c.value(&b, 0, "C1", REF, "copy off the top gives #REF!");

    // Copy to another sheet keeps relative refs relative to the target sheet.
    let mut b = book(&[("A1", "5"), ("B1", "=A1*2")]);
    let other = b.add_sheet("Altro").unwrap();
    put(&mut b, other, &[("A1", "50")]);
    b.copy_range(0, (cell("B1"), cell("B1")), other, cell("B1"))
        .unwrap();
    c.formula_text(&b, other, "B1", "A1*2", "copy to other sheet");
    c.value(
        &b,
        other,
        "B1",
        N(100.0),
        "copy to other sheet reads target sheet",
    );

    // Copy a block that references itself (relative inside block).
    let mut b = book(&[("A1", "1"), ("A2", "=A1+1"), ("A3", "=A2+1")]);
    b.copy_range(0, (cell("A1"), cell("A3")), 0, cell("C1"))
        .unwrap();
    c.value(&b, 0, "C3", N(3.0), "copied block keeps internal chain");
    c.formula_text(&b, 0, "C3", "C2+1", "copied block internal ref");

    c.finish("copy");
}

#[test]
fn fill_handle_drag() {
    let mut c = Checker::new();
    let mut b = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("A4", "4"),
        ("B1", "=A1*2"),
        ("C1", "=$A$1+A1"),
        ("D1", "=A$1*$A1"),
    ]);
    b.fill_range(0, (cell("B1"), cell("D1")), (cell("B1"), cell("D4")))
        .unwrap();
    c.formula_text(&b, 0, "B4", "A4*2", "fill down relative");
    c.value(&b, 0, "B4", N(8.0), "fill down relative value");
    c.formula_text(&b, 0, "C4", "$A$1+A4", "fill down absolute");
    c.value(&b, 0, "C4", N(5.0), "fill down absolute value");
    c.formula_text(&b, 0, "D4", "A$1*$A4", "fill down mixed");
    c.value(&b, 0, "D4", N(4.0), "fill down mixed value");

    // Fill right.
    let mut b = book(&[("A1", "1"), ("B1", "2"), ("C1", "3"), ("A2", "=A1*10")]);
    b.fill_range(0, (cell("A2"), cell("A2")), (cell("A2"), cell("C2")))
        .unwrap();
    c.formula_text(&b, 0, "C2", "C1*10", "fill right");
    c.value(&b, 0, "C2", N(30.0), "fill right value");

    // Fill up and left.
    let mut b = book(&[("A1", "1"), ("A2", "2"), ("A3", "3"), ("B3", "=A3+1")]);
    b.fill_range(0, (cell("B3"), cell("B3")), (cell("B1"), cell("B3")))
        .unwrap();
    c.formula_text(&b, 0, "B1", "A1+1", "fill up");
    c.value(&b, 0, "B1", N(2.0), "fill up value");
    let mut b = book(&[("A1", "1"), ("B1", "2"), ("C1", "3"), ("C2", "=C1*2")]);
    b.fill_range(0, (cell("C2"), cell("C2")), (cell("A2"), cell("C2")))
        .unwrap();
    c.formula_text(&b, 0, "A2", "A1*2", "fill left");

    // Fill off the edge of references yields #REF!.
    let mut b = book(&[("B2", "=A1")]);
    b.fill_range(0, (cell("B2"), cell("B2")), (cell("B1"), cell("B2")))
        .unwrap();
    c.value(&b, 0, "B1", REF, "fill up past row 1");

    // Number series.
    let mut b = book(&[("A1", "1"), ("A2", "2")]);
    b.fill_range(0, (cell("A1"), cell("A2")), (cell("A1"), cell("A5")))
        .unwrap();
    c.value(&b, 0, "A5", N(5.0), "linear series 1,2 -> 5");
    let mut b = book(&[("A1", "10"), ("A2", "7")]);
    b.fill_range(0, (cell("A1"), cell("A2")), (cell("A1"), cell("A4")))
        .unwrap();
    c.value(&b, 0, "A4", N(1.0), "decreasing series 10,7 -> 1");
    let mut b = book(&[("A1", "5")]);
    b.fill_range(0, (cell("A1"), cell("A1")), (cell("A1"), cell("A3")))
        .unwrap();
    c.value(&b, 0, "A3", N(5.0), "single number repeats");
    let mut b = book(&[("A1", "0.5"), ("A2", "1")]);
    b.fill_range(0, (cell("A1"), cell("A2")), (cell("A1"), cell("A4")))
        .unwrap();
    c.value(&b, 0, "A4", N(2.0), "fractional step");

    // Text with a trailing number.
    let mut b = book(&[("A1", "Item1")]);
    b.fill_range(0, (cell("A1"), cell("A1")), (cell("A1"), cell("A3")))
        .unwrap();
    c.value(&b, 0, "A3", T("Item3"), "text+number series");
    let mut b = book(&[("A1", "abc")]);
    b.fill_range(0, (cell("A1"), cell("A1")), (cell("A1"), cell("A3")))
        .unwrap();
    c.value(&b, 0, "A3", T("abc"), "plain text repeats");

    // Months and days.
    let mut b = book(&[("A1", "January"), ("B1", "Mon"), ("C1", "gennaio")]);
    b.fill_range(0, (cell("A1"), cell("C1")), (cell("A1"), cell("C3")))
        .unwrap();
    c.value(&b, 0, "A3", T("March"), "month series");
    c.value(&b, 0, "B3", T("Wed"), "weekday series");
    c.value(&b, 0, "C3", T("marzo"), "italian month series");

    // Two text cells alternate.
    let mut b = book(&[("A1", "a"), ("A2", "b")]);
    b.fill_range(0, (cell("A1"), cell("A2")), (cell("A1"), cell("A4")))
        .unwrap();
    c.value(&b, 0, "A3", T("a"), "pattern repeats");
    c.value(&b, 0, "A4", T("b"), "pattern repeats");

    // Formula pair fill keeps the pattern.
    let mut b = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("A4", "4"),
        ("B1", "=A1"),
        ("B2", "=A2*100"),
    ]);
    b.fill_range(0, (cell("B1"), cell("B2")), (cell("B1"), cell("B4")))
        .unwrap();
    c.formula_text(&b, 0, "B3", "A3", "formula pattern fill row 3");
    c.formula_text(&b, 0, "B4", "A4*100", "formula pattern fill row 4");

    // Dates.
    let mut b = book(&[("A1", "=DATE(2024,1,31)")]);
    b.fill_range(0, (cell("A1"), cell("A1")), (cell("A1"), cell("A2")))
        .unwrap();
    c.formula_text(&b, 0, "A2", "DATE(2024,1,31)", "constant formula repeats");
    let mut b = Workbook::new();
    b.set_input(0, cell("A1"), "2024-01-31", Locale::English)
        .unwrap();
    b.fill_range(0, (cell("A1"), cell("A1")), (cell("A1"), cell("A3")))
        .unwrap();
    c.value(&b, 0, "A3", N(45324.0), "typed date fills by day");

    c.finish("fill");
}

#[test]
fn structural_edits_move_references() {
    let mut c = Checker::new();
    let mut b = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("B1", "=SUM(A1:A3)"),
        ("B2", "=A3*2"),
        ("B3", "=$A$2+1"),
        ("C1", "=A2"),
    ]);
    // Insert one row before row 2 (index 1).
    b.insert_rows(0, 1, 1).unwrap();
    c.formula_text(&b, 0, "B1", "SUM(A1:A4)", "range grows on insert inside");
    c.value(&b, 0, "B1", N(6.0), "sum after insert");
    c.formula_text(&b, 0, "B3", "A4*2", "relative moves on insert");
    c.formula_text(&b, 0, "B4", "$A$3+1", "absolute moves on insert");
    c.formula_text(&b, 0, "C1", "A3", "ref below insertion moves");

    // Delete the referenced row.
    b.delete_rows(0, 2, 1).unwrap(); // deletes row 3 (old A2)
    c.value(&b, 0, "C1", REF, "deleted row gives #REF!");
    c.formula_text(&b, 0, "B1", "SUM(A1:A3)", "range shrinks on delete inside");
    c.value(&b, 0, "B1", N(4.0), "sum after delete");

    // Columns.
    let mut b = book(&[
        ("A1", "1"),
        ("B1", "2"),
        ("C1", "3"),
        ("A2", "=SUM(A1:C1)"),
        ("B2", "=C1"),
    ]);
    b.insert_columns(0, 1, 1).unwrap();
    c.formula_text(&b, 0, "A2", "SUM(A1:D1)", "range grows on column insert");
    c.formula_text(&b, 0, "C2", "D1", "ref moves on column insert");
    b.delete_columns(0, 3, 1).unwrap();
    c.value(&b, 0, "C2", REF, "deleted column gives #REF!");
    c.value(&b, 0, "A2", N(3.0), "sum after column delete");

    // Deleting a whole range referenced.
    let mut b = book(&[("A1", "1"), ("A2", "2"), ("C5", "=SUM(A1:A2)")]);
    b.delete_rows(0, 0, 2).unwrap();
    c.value(&b, 0, "C3", REF, "range fully deleted");

    // Moving a range: references follow the moved cells.
    let mut b = book(&[("A1", "5"), ("B1", "=A1*2")]);
    b.move_range(0, (cell("A1"), cell("A1")), 0, cell("D4"))
        .unwrap();
    c.formula_text(&b, 0, "B1", "D4*2", "reference follows moved cell");
    c.value(&b, 0, "B1", N(10.0), "value after move");

    // Moving a formula keeps its references (unlike copy).
    let mut b = book(&[("A1", "5"), ("B1", "=A1*2")]);
    b.move_range(0, (cell("B1"), cell("B1")), 0, cell("C5"))
        .unwrap();
    c.formula_text(&b, 0, "C5", "A1*2", "moved formula keeps refs");

    c.finish("structure");
}

#[test]
fn named_ranges() {
    let mut c = Checker::new();
    let mut b = book(&[("A1", "10"), ("A2", "20"), ("A3", "30"), ("B1", "2")]);
    let other = b.add_sheet("Altro").unwrap();
    b.set_defined_name("Rate", None, "0.2", Locale::English)
        .unwrap();
    b.set_defined_name("Prices", None, "Foglio1!$A$1:$A$3", Locale::English)
        .unwrap();
    b.set_defined_name("Factor", None, "=Foglio1!$B$1", Locale::English)
        .unwrap();
    b.set_defined_name("Twice", None, "=Factor*2", Locale::English)
        .unwrap();
    b.set_defined_name("Local", Some(other), "100", Locale::English)
        .unwrap();
    b.set_defined_name("Local", None, "1", Locale::English)
        .unwrap();
    let cases: &[(&str, X)] = &[
        ("=100*Rate", N(20.0)),
        ("=SUM(Prices)", N(60.0)),
        ("=SUM(prices)", N(60.0)),
        ("=AVERAGE(Prices)*Factor", N(40.0)),
        ("=Twice", N(4.0)),
        ("=INDEX(Prices,2)", N(20.0)),
        ("=VLOOKUP(30,Prices,1,FALSE)", N(30.0)),
        ("=ROWS(Prices)", N(3.0)),
        ("=Local", N(1.0)),
        ("=Missing", NAME),
        ("=SUM(INDIRECT(\"Prices\"))", N(60.0)),
    ];
    for (formula, expected) in cases {
        c.eval(&mut b, formula, *expected);
    }
    c.eval_at(&mut b, other, "A1", "=Local", N(100.0));
    c.eval_at(&mut b, other, "A1", "=SUM(Prices)", N(60.0));

    // Updating a name recalculates its readers.
    put(&mut b, 0, &[("C1", "=100*Rate")]);
    b.set_defined_name("Rate", None, "0.5", Locale::English)
        .unwrap();
    c.value(&b, 0, "C1", N(50.0), "redefining a name recalculates");
    b.remove_defined_name("Rate", None);
    c.value(&b, 0, "C1", NAME, "removing a name gives #NAME?");

    // A name refers to cells that move.
    put(&mut b, 0, &[("C2", "=SUM(Prices)")]);
    b.insert_rows(0, 0, 1).unwrap();
    c.value(&b, 0, "C3", N(60.0), "named range follows inserted rows");
    put(&mut b, 0, &[("A5", "40")]);
    b.insert_rows(0, 2, 1).unwrap();
    c.value(
        &b,
        0,
        "C4",
        N(60.0),
        "named range grows with row inserted inside (sum unchanged)",
    );
    let prices = b
        .defined_names()
        .iter()
        .find(|name| name.name == "Prices")
        .map(|name| rely_office_sheet::print_formula(&name.expression));
    c.truth(
        prices.as_deref() == Some("Foglio1!$A$2:$A$5"),
        format!("Prices after inserts expected Foglio1!$A$2:$A$5, got {prices:?}"),
    );

    // Invalid names.
    for wrong in ["A1", "1abc", "R1C1", "has space", "", "TRUE"] {
        let refused = b
            .set_defined_name(wrong, None, "1", Locale::English)
            .is_err();
        c.truth(refused, format!("name {wrong:?} should be refused"));
    }
    for good in ["_x", "Tax.Rate", "abcd_1", "\\backslash"] {
        let accepted = b.set_defined_name(good, None, "1", Locale::English).is_ok();
        c.truth(accepted, format!("name {good:?} should be accepted"));
    }

    c.finish("names");
}

#[test]
fn dynamic_arrays_and_spill() {
    let mut c = Checker::new();
    let mut b = book(&[
        ("A1", "3"),
        ("A2", "1"),
        ("A3", "2"),
        ("A4", "1"),
        ("B1", "c"),
        ("B2", "a"),
        ("B3", "b"),
        ("B4", "a"),
    ]);
    put(&mut b, 0, &[("D1", "=SEQUENCE(3)")]);
    c.value(&b, 0, "D1", N(1.0), "SEQUENCE anchor");
    c.value(&b, 0, "D3", N(3.0), "SEQUENCE spilled");
    c.truth(
        b.spill_anchor(0, cell("D2")) == Some(cell("D1")),
        "D2 should belong to the D1 spill".to_owned(),
    );
    c.eval(&mut b, "=SUM(D1#)", N(6.0));
    put(&mut b, 0, &[("E1", "=SUM(D1:D3)")]);
    put(&mut b, 0, &[("D2", "x")]);
    c.value(&b, 0, "D1", E(ErrorKind::Spill), "blocked spill");
    c.value(
        &b,
        0,
        "E1",
        E(ErrorKind::Spill),
        "reader of blocked spill gets #SPILL!",
    );
    put(&mut b, 0, &[("D2", "")]);
    c.value(&b, 0, "D3", N(3.0), "spill comes back after unblocking");

    put(&mut b, 0, &[("F1", "=A1:A4*2")]);
    c.value(&b, 0, "F4", N(2.0), "range arithmetic spills");
    put(&mut b, 0, &[("G1", "=SORT(A1:A4)")]);
    c.value(&b, 0, "G1", N(1.0), "SORT");
    c.value(&b, 0, "G4", N(3.0), "SORT last");
    put(&mut b, 0, &[("H1", "=UNIQUE(B1:B4)")]);
    c.value(&b, 0, "H3", T("b"), "UNIQUE");
    c.value(&b, 0, "H4", X::Empty, "UNIQUE size");
    put(&mut b, 0, &[("I1", "=FILTER(B1:B4,A1:A4=1)")]);
    c.value(&b, 0, "I1", T("a"), "FILTER");
    c.value(&b, 0, "I2", T("a"), "FILTER second");
    put(&mut b, 0, &[("J1", "=FILTER(B1:B4,A1:A4>10)")]);
    c.value(&b, 0, "J1", E(ErrorKind::Calc), "FILTER empty is #CALC!");
    put(&mut b, 0, &[("J2", "=FILTER(B1:B4,A1:A4>10,\"none\")")]);
    c.value(&b, 0, "J2", T("none"), "FILTER if_empty");
    put(&mut b, 0, &[("K1", "={1,2;3,4}")]);
    c.value(&b, 0, "L2", N(4.0), "array constant spills 2x2");
    put(&mut b, 0, &[("M1", "=SORTBY(B1:B4,A1:A4,-1)")]);
    c.value(&b, 0, "M1", T("c"), "SORTBY descending");
    put(&mut b, 0, &[("N1", "=TRANSPOSE(A1:A3)")]);
    c.value(&b, 0, "P1", N(2.0), "TRANSPOSE spills across");

    let cases: &[(&str, X)] = &[
        ("=SUM({1,2,3})", N(6.0)),
        ("=SUM({1,2;3,4})", N(10.0)),
        ("=SUMPRODUCT((A1:A4=1)*1)", N(2.0)),
        ("=SUMPRODUCT(A1:A4,{1;1;1;1})", N(7.0)),
        ("=SUM(A1:A4*(B1:B4=\"a\"))", N(2.0)),
        ("=COUNTA(UNIQUE(B1:B4))", N(3.0)),
        ("=ROWS(SEQUENCE(5,2))", N(5.0)),
        ("=INDEX(SEQUENCE(5,2),3,2)", N(6.0)),
        ("=MAX(SEQUENCE(4,1,10,-2))", N(10.0)),
        ("=TEXTJOIN(\",\",TRUE,SORT(B1:B4))", T("a,a,b,c")),
        ("=XLOOKUP(1,A1:A4,B1:B4)", T("a")),
        ("=SUM(IF(A1:A4>1,A1:A4,0))", N(5.0)),
        ("=LET(x,2,y,3,x*y)", N(6.0)),
        ("=LAMBDA(x,x*2)(4)", N(8.0)),
        ("=SUM(MAP(A1:A4,LAMBDA(v,v*10)))", N(70.0)),
        ("=CHOOSECOLS({1,2,3},2)", N(2.0)),
        ("=SUM(VSTACK(A1:A2,A3:A4))", N(7.0)),
    ];
    for (formula, expected) in cases {
        c.eval(&mut b, formula, *expected);
    }
    // Implicit intersection takes the cell of the range on the formula's own row.
    c.eval_at(&mut b, 0, "Z1", "=@A1:A4", N(3.0));
    c.eval_at(&mut b, 0, "Z3", "=@A1:A4", N(2.0));
    // Outside rows 1-4 there is no intersection: #VALUE!, as in Excel.
    c.eval(&mut b, "=@A1:A4", E(ErrorKind::Value));

    // A spilling formula sees its inputs change.
    let mut b = book(&[("A1", "1"), ("A2", "2"), ("C1", "=A1:A2*10")]);
    put(&mut b, 0, &[("A2", "5")]);
    c.value(&b, 0, "C2", N(50.0), "spill recalculates");
    // Spill shrinks when source shrinks.
    let mut b = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("C1", "=FILTER(A1:A3,A1:A3>1)"),
    ]);
    c.value(&b, 0, "C2", N(3.0), "filter spill 2 rows");
    put(&mut b, 0, &[("A3", "0")]);
    c.value(&b, 0, "C2", X::Empty, "spill shrinks, stale cell cleared");

    let _ = Value::Empty;
    let _ = B(true);
    c.finish("spill");
}

#[test]
fn array_lifting_of_scalar_functions() {
    // Excel 365 evaluates scalar functions element-wise over arrays inside SUM/SUMPRODUCT.
    let mut c = Checker::new();
    let mut b = book(&[
        ("A1", "3"),
        ("A2", "1"),
        ("A3", "=1/0"),
        ("A4", "x"),
        ("B1", "ab"),
        ("B2", "abc"),
        ("B3", "a"),
    ]);
    let cases: &[(&str, X)] = &[
        ("=SUM(IF(A1:A2>1,A1:A2,0))", N(3.0)),
        ("=SUMPRODUCT(--ISERROR(A1:A4))", N(1.0)),
        ("=SUMPRODUCT(--ISNUMBER(A1:A4))", N(2.0)),
        ("=SUMPRODUCT(--ISTEXT(A1:A4))", N(1.0)),
        ("=SUM(LEN(B1:B3))", N(6.0)),
        ("=SUMPRODUCT(LEN(B1:B3))", N(6.0)),
        ("=SUM(IFERROR(A1:A3,10))", N(14.0)),
        ("=MAX(IF(B1:B3=\"abc\",2,0))", N(2.0)),
        ("=SUMPRODUCT(--(LEFT(B1:B3,2)=\"ab\"))", N(2.0)),
        ("=SUM(ABS({-1,-2}))", N(3.0)),
    ];
    for (formula, expected) in cases {
        c.eval(&mut b, formula, *expected);
    }
    c.finish("array lifting");
}

#[test]
fn reference_to_empty_cell_shows_zero() {
    let mut c = Checker::new();
    let b = book(&[
        ("A1", "=B1"),
        ("A2", "=IFERROR(B1,1)"),
        ("A3", "=IF(TRUE,B1)"),
        ("A4", "=INDEX(B1:B2,1)"),
    ]);
    for at in ["A1", "A2", "A3", "A4"] {
        let shown = b.display(0, cell(at), Locale::English);
        c.truth(
            shown == "0",
            format!("{at} referencing empty B1 should display 0, shows {shown:?}"),
        );
    }
    c.finish("empty reference");
}
