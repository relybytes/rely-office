// Deep behavioural tests of the formula engine: arithmetic, percentages, aggregates,
// conditional aggregates, rounding, statistics, ranking, random numbers and Italian input.
// Expected values are the ones Excel documents (cross-checked with LibreOffice where noted).
// Each test collects every mismatch and fails once with the full list, so one run shows
// every defect of an area.

#![allow(
    clippy::approx_constant,
    reason = "3.14, 3.141 and 3.142 are rounded spreadsheet results, not pi"
)]

use rely_office_sheet::{CellRef, ErrorKind, Locale, Value, Workbook};

fn cell(address: &str) -> CellRef {
    CellRef::parse(address).unwrap()
}

/// The shared data most tests read.
///
/// A2:A9 names (A9 blank), B2:B9 10..80, C2:C9 mixed values, E1:E8 a statistics sample,
/// F1 a formula that returns "".
const DATA: &[(&str, &str)] = &[
    ("A1", "Nome"),
    ("A2", "Rossi"),
    ("A3", "Bianchi"),
    ("A4", "Rossi"),
    ("A5", "Verdi"),
    ("A6", "Bianchi"),
    ("A7", "Rossi"),
    ("A8", "verdi"),
    ("B1", "Importo"),
    ("B2", "10"),
    ("B3", "20"),
    ("B4", "30"),
    ("B5", "40"),
    ("B6", "50"),
    ("B7", "60"),
    ("B8", "70"),
    ("B9", "80"),
    ("C2", "5"),
    ("C3", "testo"),
    ("C4", "TRUE"),
    ("C6", "-3"),
    ("C7", "'7"),
    ("C8", "0"),
    ("C9", "2.5"),
    ("E1", "2"),
    ("E2", "4"),
    ("E3", "4"),
    ("E4", "4"),
    ("E5", "5"),
    ("E6", "5"),
    ("E7", "7"),
    ("E8", "9"),
    ("F1", "=\"\""),
];

fn book(inputs: &[(&str, &str)], locale: Locale) -> Workbook {
    let mut workbook = Workbook::new();
    let inputs: Vec<(CellRef, String)> = inputs
        .iter()
        .map(|(address, typed)| (cell(address), (*typed).to_owned()))
        .collect();
    workbook.set_inputs(0, &inputs, locale).unwrap();
    workbook
}

#[derive(Clone, Copy)]
enum Want {
    Num(f64),
    Text(&'static str),
    Bool(bool),
    Err(ErrorKind),
}

struct Checker {
    workbook: Workbook,
    locale: Locale,
    failures: Vec<String>,
    checked: usize,
}

impl Checker {
    fn new(inputs: &[(&str, &str)], locale: Locale) -> Self {
        Self {
            workbook: book(inputs, locale),
            locale,
            failures: Vec::new(),
            checked: 0,
        }
    }

    fn data() -> Self {
        Self::new(DATA, Locale::English)
    }

    fn eval(&mut self, formula: &str) -> Result<Value, String> {
        let target = cell("Z99");
        self.workbook
            .set_input(0, target, formula, self.locale)
            .map_err(|error| format!("{error:?}"))?;
        Ok(self.workbook.value(0, target))
    }

    fn check(&mut self, formula: &str, want: Want) {
        self.checked += 1;
        let got = match self.eval(formula) {
            Ok(value) => value,
            Err(error) => {
                self.failures
                    .push(format!("{formula}: refused to parse ({error})"));
                return;
            }
        };
        let ok = match (&want, &got) {
            (Want::Num(expected), Value::Number(actual)) => {
                let scale = expected.abs().max(1.0);
                (expected - actual).abs() <= 1e-9 * scale
            }
            (Want::Text(expected), Value::Text(actual)) => expected == actual,
            (Want::Bool(expected), Value::Bool(actual)) => expected == actual,
            (Want::Err(expected), Value::Error(actual)) => expected == actual,
            _ => false,
        };
        if !ok {
            let expected = match want {
                Want::Num(value) => format!("Number({value})"),
                Want::Text(value) => format!("Text({value:?})"),
                Want::Bool(value) => format!("Bool({value})"),
                Want::Err(kind) => format!("Error({})", kind.code()),
            };
            self.failures
                .push(format!("{formula}: expected {expected}, got {got:?}"));
        }
    }

    fn num(&mut self, formula: &str, expected: f64) {
        self.check(formula, Want::Num(expected));
    }
    fn text(&mut self, formula: &str, expected: &'static str) {
        self.check(formula, Want::Text(expected));
    }
    fn boolean(&mut self, formula: &str, expected: bool) {
        self.check(formula, Want::Bool(expected));
    }
    fn err(&mut self, formula: &str, expected: ErrorKind) {
        self.check(formula, Want::Err(expected));
    }

    fn finish(self, area: &str) {
        assert!(
            self.failures.is_empty(),
            "{area}: {} of {} checks failed:\n  {}",
            self.failures.len(),
            self.checked,
            self.failures.join("\n  ")
        );
    }
}

#[test]
fn deep_arithmetic_and_precedence() {
    let mut c = Checker::data();
    c.num("=1+2*3", 7.0);
    c.num("=(1+2)*3", 9.0);
    c.num("=2^3*2", 16.0);
    c.num("=2*3^2", 18.0);
    c.num("=-2^2", 4.0);
    c.num("=0-2^2", -4.0);
    c.num("=2^-1", 0.5);
    c.num("=10/4", 2.5);
    c.num("=10-2-3", 5.0);
    c.num("=100/10/2", 5.0);
    c.num("=2^3^2", 64.0);
    c.num("=+5", 5.0);
    c.num("=3-+2", 1.0);
    c.num("=5-(-3)", 8.0);
    c.num("=--\"3\"", 3.0);
    c.num("=--TRUE", 1.0);
    c.num("=TRUE+TRUE", 2.0);
    c.num("=\"3\"+\"4\"", 7.0);
    c.text("=\"3\"&\"4\"", "34");
    c.text("=\"a\"&1+2", "a3");
    c.text("=1&2+3", "15");
    c.boolean("=1+1=2", true);
    c.boolean("=1<2=TRUE", true);
    c.num("=((((1+2))))*((3))", 9.0);
    c.num("=1.5e3+1", 1501.0);
    c.num("=B2+B3*B4", 610.0);
    c.num("=(B2+B3)*B4", 900.0);
    c.num("=B9/B2-B3/B2", 6.0);
    c.num("=G1+1", 1.0); // an empty cell is 0
    c.num("=G1*5", 0.0);
    c.text("=G1&\"x\"", "x");
    c.err("=1/0", ErrorKind::Div0);
    c.err("=0/0", ErrorKind::Div0);
    c.err("=B2/G1", ErrorKind::Div0);
    c.err("=0^0", ErrorKind::Num);
    c.err("=(-8)^(1/3)", ErrorKind::Num);
    c.err("=0^-1", ErrorKind::Div0);
    c.err("=2^1024", ErrorKind::Num);
    c.num("=(-8)^3", -512.0);
    c.num("=(-2)^2", 4.0);
    c.err("=A2+1", ErrorKind::Value);
    c.err("=\"abc\"*2", ErrorKind::Value);
    c.err("=1/0+\"x\"", ErrorKind::Div0); // the left error wins
    c.boolean("=0.1+0.2=0.3", true);
    c.boolean("=\"abc\"<\"abd\"", true);
    c.boolean("=\"B\">\"a\"", true);
    c.boolean("=1<\"a\"", true); // numbers sort before text
    c.boolean("=\"z\"<TRUE", true); // text before booleans
    c.boolean("=FALSE<TRUE", true);
    c.boolean("=G1=\"\"", true);
    c.boolean("=G1=0", true);
    c.boolean("=\"1\"=1", false);
    c.boolean("=1<>2", true);
    c.boolean("=3=3.0", true);
    c.boolean("=2>=2", true);
    c.boolean("=2<=1", false);
    c.text("=\"\"&\"\"", "");
    c.num("=-B2", -10.0);
    c.num("=-(-B2)", 10.0);
    c.num("=B2%", 0.1);
    c.finish("arithmetic");
}

#[test]
fn deep_percentages() {
    let mut c = Checker::data();
    c.num("=50%", 0.5);
    c.num("=200*10%", 20.0);
    c.num("=-50%", -0.5);
    c.num("=(1+10%)*100", 110.0);
    c.num("=100*(1-20%)", 80.0);
    c.num("=5%*5%", 0.0025);
    c.num("=2^50%", std::f64::consts::SQRT_2); // % before ^
    c.num("=10%%", 0.001);
    c.num("=B3*15%", 3.0);
    c.num("=(B2+B3)%", 0.3);
    c.finish("percentages");

    // A percentage typed into a cell is a number, and Excel shows it as a percentage.
    let mut workbook = book(&[("A1", "15%"), ("A2", "=A1*200")], Locale::Italian);
    assert_eq!(workbook.value(0, cell("A1")), Value::Number(0.15));
    assert_eq!(workbook.value(0, cell("A2")), Value::Number(30.0));
    assert_eq!(workbook.display(0, cell("A1"), Locale::Italian), "15%");
    workbook
        .set_input(0, cell("A3"), "12,5%", Locale::Italian)
        .unwrap();
    assert_eq!(workbook.value(0, cell("A3")), Value::Number(0.125));
}

#[test]
fn deep_sum_family() {
    let mut c = Checker::data();
    c.num("=SUM(B2:B9)", 360.0);
    c.num("=SUM(B2:B9,100)", 460.0);
    c.num("=SUM(C2:C9)", 4.5); // text and booleans in a range are skipped
    c.num("=SUM(TRUE,\"7\",C2)", 13.0); // typed directly they count
    c.num("=SUM(B2:B3,B3:B4)", 80.0);
    c.num("=SUM(B:B)", 360.0);
    c.num("=SUM(B2:B9)/COUNT(B2:B9)", 45.0);
    c.num("=SUM(G1:G9)", 0.0);
    c.num("=SUM(B9:B2)", 360.0); // a reversed range is the same range
    c.num("=SUM(B2:B9*2)", 720.0);
    c.num("=SUM(B2:B3 B3:B4)", 20.0); // intersection
    c.num("=SUM(-1,-2.5)", -3.5);
    c.err("=SUM(1/0)", ErrorKind::Div0);
    c.err("=SUM(B2:B9,\"abc\")", ErrorKind::Value);

    c.num("=SUMIF(A2:A9,\"Rossi\",B2:B9)", 100.0);
    c.num("=SUMIF(A2:A9,\"rossi\",B2:B9)", 100.0);
    c.num("=SUMIF(B2:B9,\">40\")", 260.0);
    c.num("=SUMIF(B2:B9,\">=40\")", 300.0);
    c.num("=SUMIF(B2:B9,\"<40\")", 60.0);
    c.num("=SUMIF(B2:B9,\"<=40\")", 100.0);
    c.num("=SUMIF(B2:B9,\"<>40\")", 320.0);
    c.num("=SUMIF(B2:B9,40)", 40.0);
    c.num("=SUMIF(B2:B9,\"40\")", 40.0);
    c.num("=SUMIF(B2:B9,\"=40\")", 40.0);
    c.num("=SUMIF(A2:A9,\"R*\",B2:B9)", 100.0);
    c.num("=SUMIF(A2:A9,\"?erdi\",B2:B9)", 110.0);
    c.num("=SUMIF(A2:A9,\"*i\",B2:B9)", 280.0);
    c.num("=SUMIF(A2:A9,\"<>Rossi\",B2:B9)", 260.0);
    c.num("=SUMIF(A2:A9,\"\",B2:B9)", 80.0);
    c.num("=SUMIF(A2:A9,\"*\",B2:B9)", 280.0);
    c.num("=SUMIF(B2:B9,\">\"&B5)", 260.0);
    c.num("=SUMIF(A2:A9,\"Rossi\",B2)", 100.0); // a short sum range grows to the criteria's shape
    c.num("=SUMIF(C2:C9,\">0\")", 7.5);
    c.num("=SUMIF(A2:A9,\"~*\",B2:B9)", 0.0);
    c.num("=SUMIF(A2:A9,\"Nessuno\",B2:B9)", 0.0);
    c.num("=SUMIF(A2:A9,A2,B2:B9)", 100.0);

    c.num("=SUMIFS(B2:B9,A2:A9,\"Rossi\",B2:B9,\">20\")", 90.0);
    c.num("=SUMIFS(B2:B9,A2:A9,\"Bianchi\")", 70.0);
    c.num("=SUMIFS(B2:B9,A2:A9,\"Rossi\",A2:A9,\"Bianchi\")", 0.0);
    c.num("=SUMIFS(B2:B9,B2:B9,\">=20\",B2:B9,\"<=50\")", 140.0);
    c.num("=SUMIFS(B2:B9,A2:A9,\"<>\")", 280.0);
    c.err("=SUMIFS(B2:B9,A2:A3,\"Rossi\")", ErrorKind::Value);

    c.num("=SUMPRODUCT(B2:B4,B3:B5)", 2000.0);
    c.num("=SUMPRODUCT(B2:B9)", 360.0);
    c.num("=SUMPRODUCT((A2:A9=\"Rossi\")*B2:B9)", 100.0);
    c.num("=SUMPRODUCT(--(B2:B9>40))", 4.0);
    c.num("=SUMPRODUCT((B2:B9>20)*(B2:B9<60))", 3.0);
    c.num("=SUMPRODUCT({1,2,3},{4,5,6})", 32.0);
    c.num("=SUMPRODUCT(C2:C4,{1;1;1})", 5.0); // text and booleans count as 0
    c.num("=SUMPRODUCT(B2:B3,B2:B3,B2:B3)", 9000.0);
    c.err("=SUMPRODUCT(B2:B4,B2:B5)", ErrorKind::Value);
    c.finish("sum family");
}

#[test]
fn deep_average_family() {
    let mut c = Checker::data();
    c.num("=AVERAGE(B2:B9)", 45.0);
    c.num("=AVERAGE(C2:C9)", 1.125);
    c.num("=AVERAGE(1,2,TRUE)", 4.0 / 3.0);
    c.num("=AVERAGE(1,\"2\")", 1.5);
    c.num("=AVERAGE(B2:B3,30)", 20.0);
    c.err("=AVERAGE(G1:G5)", ErrorKind::Div0);
    c.err("=AVERAGE(C3:C5)", ErrorKind::Div0);
    c.err("=AVERAGE(1,\"x\")", ErrorKind::Value);
    c.num("=AVERAGEA(C2:C9)", 5.5 / 7.0);
    c.num("=AVERAGEIF(A2:A9,\"Rossi\",B2:B9)", 100.0 / 3.0);
    c.num("=AVERAGEIF(B2:B9,\">40\")", 65.0);
    c.num("=AVERAGEIF(A2:A9,\"B*\",B2:B9)", 35.0);
    c.err("=AVERAGEIF(A2:A9,\"Nessuno\",B2:B9)", ErrorKind::Div0);
    c.num("=AVERAGEIFS(B2:B9,A2:A9,\"Rossi\",B2:B9,\">10\")", 45.0);
    c.num("=AVERAGEIFS(B2:B9,B2:B9,\">=20\",B2:B9,\"<=40\")", 30.0);
    c.err("=AVERAGEIFS(B2:B9,A2:A9,\"X\")", ErrorKind::Div0);
    c.finish("average family");
}

#[test]
fn deep_count_family() {
    let mut c = Checker::data();
    c.num("=COUNT(B1:B9)", 8.0);
    c.num("=COUNT(C2:C9)", 4.0);
    c.num("=COUNT(1,\"2\",TRUE,\"x\")", 3.0);
    c.num("=COUNT(G1:G9)", 0.0);
    c.num("=COUNT(1/0,1)", 1.0); // an error argument is not counted
    c.num("=COUNTA(C2:C9)", 7.0);
    c.num("=COUNTA(1,\"\",FALSE)", 3.0);
    c.num("=COUNTA(F1)", 1.0); // a formula that returns "" is not empty
    c.num("=COUNTA(G1:G9)", 0.0);
    c.num("=COUNTBLANK(C2:C9)", 1.0);
    c.num("=COUNTBLANK(F1:F2)", 2.0); // "" counts as blank
    c.num("=COUNTBLANK(G1:H5)", 10.0);

    c.num("=COUNTIF(A2:A9,\"Rossi\")", 3.0);
    c.num("=COUNTIF(A2:A9,\"verdi\")", 2.0);
    c.num("=COUNTIF(A2:A9,\"VERDI\")", 2.0);
    c.num("=COUNTIF(B2:B9,\">=50\")", 4.0);
    c.num("=COUNTIF(B2:B9,\"<50\")", 4.0);
    c.num("=COUNTIF(B2:B9,50)", 1.0);
    c.num("=COUNTIF(A2:A9,\"\")", 1.0);
    c.num("=COUNTIF(A2:A9,\"<>\")", 7.0);
    c.num("=COUNTIF(A2:A9,\"*\")", 7.0);
    c.num("=COUNTIF(A2:A9,\"?????\")", 5.0);
    c.num("=COUNTIF(A2:A9,\"*an*\")", 2.0);
    c.num("=COUNTIF(C2:C9,\"7\")", 1.0);
    c.num("=COUNTIF(C2:C9,TRUE)", 1.0);
    c.num("=COUNTIF(C2:C9,\"<0\")", 1.0);
    c.num("=COUNTIF(C2:C9,\">=0\")", 3.0);
    c.num("=COUNTIF(B2:B9,\"<>\"&B2)", 7.0);
    c.num("=COUNTIF(B2:B9,\">\"&AVERAGE(B2:B9))", 4.0);
    c.num("=COUNTIF(E1:E8,4)", 3.0);
    c.num("=COUNTIF(E1:E8,\"4\")", 3.0);
    c.num("=COUNTIF(B:B,\">0\")", 8.0);
    c.num("=COUNTIFS(A2:A9,\"Rossi\",B2:B9,\">20\")", 2.0);
    c.num("=COUNTIFS(B2:B9,\">10\",B2:B9,\"<80\")", 6.0);
    c.num("=COUNTIFS(A2:A9,\"Rossi\")", 3.0);
    c.num("=COUNTIFS(A2:A9,\"<>Rossi\",A2:A9,\"<>\")", 4.0);
    c.err("=COUNTIFS(A2:A9,\"Rossi\",B2:B3,\">0\")", ErrorKind::Value);
    c.finish("count family");
}

#[test]
fn deep_min_max_family() {
    let mut c = Checker::data();
    c.num("=MIN(B2:B9)", 10.0);
    c.num("=MAX(B2:B9)", 80.0);
    c.num("=MIN(C2:C9)", -3.0);
    c.num("=MAX(C2:C9)", 5.0);
    c.num("=MAX(C3:C5)", 0.0);
    c.num("=MIN(G1:G5)", 0.0);
    c.num("=MAX(1,\"5\",TRUE)", 5.0);
    c.num("=MAX(-1,-5)", -1.0);
    c.num("=MIN(-1,-5)", -5.0);
    c.num("=MIN(B2:B9,5)", 5.0);
    c.num("=MAXA(C2:C9)", 5.0);
    c.num("=MINA(C2:C9)", -3.0);
    c.num("=MAXA(C3:C4)", 1.0); // text 0, TRUE 1
    c.err("=MAX(1,\"x\")", ErrorKind::Value);
    c.err("=MIN(B2:B9,1/0)", ErrorKind::Div0);
    c.num("=MINIFS(B2:B9,A2:A9,\"Rossi\")", 10.0);
    c.num("=MAXIFS(B2:B9,A2:A9,\"Rossi\")", 60.0);
    c.num("=MAXIFS(B2:B9,A2:A9,\"Nessuno\")", 0.0);
    c.num("=MINIFS(B2:B9,A2:A9,\"Nessuno\")", 0.0);
    c.num("=MINIFS(B2:B9,A2:A9,\"Bianchi\",B2:B9,\">20\")", 50.0);
    c.num("=MAXIFS(B2:B9,A2:A9,\"?erdi\")", 70.0);
    c.num("=MAXIFS(B2:B9,B2:B9,\"<55\")", 50.0);
    c.err("=MAXIFS(B2:B9,A2:A3,\"Rossi\")", ErrorKind::Value);
    c.finish("min max family");
}

#[test]
fn deep_rounding_and_math() {
    let mut c = Checker::data();
    c.num("=ROUND(2.5,0)", 3.0);
    c.num("=ROUND(-2.5,0)", -3.0);
    c.num("=ROUND(0.5,0)", 1.0);
    c.num("=ROUND(1.5,0)", 2.0);
    c.num("=ROUND(1.005,2)", 1.01);
    c.num("=ROUND(2.675,2)", 2.68);
    c.num("=ROUND(1234.5678,2)", 1234.57);
    c.num("=ROUND(1234.5678,-2)", 1200.0);
    c.num("=ROUND(-1.234,1)", -1.2);
    c.num("=ROUND(5,-1)", 10.0);
    c.num("=ROUND(15,-1)", 20.0);
    c.num("=ROUND(25,-1)", 30.0);
    c.num("=ROUND(3.14159,2.7)", 3.14);
    c.num("=ROUND(0.285,2)", 0.29);
    c.num("=ROUND(1234.5678,0)", 1235.0);
    c.num("=ROUND(\"2.5\",0)", 3.0);
    c.num("=ROUNDUP(3.2,0)", 4.0);
    c.num("=ROUNDUP(-3.2,0)", -4.0);
    c.num("=ROUNDUP(3.14159,3)", 3.142);
    c.num("=ROUNDUP(31415.92654,-2)", 31500.0);
    c.num("=ROUNDUP(0.1+0.2,1)", 0.3);
    c.num("=ROUNDUP(3,0)", 3.0);
    c.num("=ROUNDUP(1.1*3,1)", 3.3);
    c.num("=ROUNDDOWN(3.9,0)", 3.0);
    c.num("=ROUNDDOWN(-3.9,0)", -3.0);
    c.num("=ROUNDDOWN(3.14159,3)", 3.141);
    c.num("=ROUNDDOWN(31415.92654,-2)", 31400.0);
    c.num("=ROUNDDOWN(0.3-0.1,1)", 0.2);
    c.num("=INT(8.9)", 8.0);
    c.num("=INT(-8.9)", -9.0);
    c.num("=INT(-0.5)", -1.0);
    c.num("=INT(5)", 5.0);
    c.num("=TRUNC(8.9)", 8.0);
    c.num("=TRUNC(-8.9)", -8.0);
    c.num("=TRUNC(3.14159,2)", 3.14);
    c.num("=TRUNC(1234,-2)", 1200.0);
    c.num("=MOD(3,2)", 1.0);
    c.num("=MOD(-3,2)", 1.0);
    c.num("=MOD(3,-2)", -1.0);
    c.num("=MOD(-3,-2)", -1.0);
    c.num("=MOD(5.5,2)", 1.5);
    c.num("=MOD(10,3)", 1.0);
    c.num("=MOD(0,5)", 0.0);
    c.num("=MOD(6,3)", 0.0);
    c.num("=MOD(-6,3)", 0.0);
    c.err("=MOD(3,0)", ErrorKind::Div0);
    c.num("=ABS(-2)", 2.0);
    c.num("=ABS(2)", 2.0);
    c.num("=ABS(-0)", 0.0);
    c.num("=ABS(G1)", 0.0);
    c.err("=ABS(\"x\")", ErrorKind::Value);
    c.num("=POWER(2,10)", 1024.0);
    c.num("=POWER(4,0.5)", 2.0);
    c.num("=POWER(-2,3)", -8.0);
    c.num("=POWER(2,-2)", 0.25);
    c.err("=POWER(0,0)", ErrorKind::Num);
    c.err("=POWER(-8,1/3)", ErrorKind::Num);
    c.err("=POWER(0,-1)", ErrorKind::Div0);
    c.num("=SQRT(16)", 4.0);
    c.num("=SQRT(0)", 0.0);
    c.num("=SQRT(2)", std::f64::consts::SQRT_2);
    c.err("=SQRT(-1)", ErrorKind::Num);
    c.num("=SQRT(ABS(-16))", 4.0);
    c.num("=PRODUCT(B2:B4)", 6000.0);
    c.num("=PRODUCT(C2:C9)", 0.0);
    c.num("=PRODUCT(C2,C6,C9)", -37.5);
    c.num("=PRODUCT(2,\"3\",TRUE)", 6.0);
    c.num("=PRODUCT(G1:G3)", 0.0);
    c.num("=PRODUCT(C3:C5)", 0.0);
    c.num("=PRODUCT(B2:B3,0.5)", 100.0);
    c.err("=PRODUCT(2,\"x\")", ErrorKind::Value);
    c.finish("rounding and math");
}

#[test]
fn deep_statistics() {
    let mut c = Checker::data();
    c.num("=MEDIAN(E1:E8)", 4.5);
    c.num("=MEDIAN(1,3,2)", 2.0);
    c.num("=MEDIAN(C2:C9)", 1.25);
    c.num("=MEDIAN(B2:B9)", 45.0);
    c.err("=MEDIAN(G1:G3)", ErrorKind::Num);
    c.num("=MODE(E1:E8)", 4.0);
    c.num("=MODE.SNGL(E1:E8)", 4.0);
    c.num("=MODE(1,1,2,2)", 1.0);
    c.num("=MODE(2,2,1,1)", 2.0);
    c.err("=MODE(1,2,3)", ErrorKind::NotAvailable);
    c.err("=MODE(B2:B9)", ErrorKind::NotAvailable);
    c.num("=STDEV(E1:E8)", 2.138_089_935_299_395);
    c.num("=STDEV.S(E1:E8)", 2.138_089_935_299_395);
    c.num("=STDEVP(E1:E8)", 2.0);
    c.num("=STDEV.P(E1:E8)", 2.0);
    c.num("=VAR(E1:E8)", 4.571_428_571_428_571);
    c.num("=VAR.S(E1:E8)", 4.571_428_571_428_571);
    c.num("=VARP(E1:E8)", 4.0);
    c.num("=VAR.P(E1:E8)", 4.0);
    c.num("=STDEV(C2:C9)", 3.424_787_098_005_753);
    c.num("=VAR(C2:C9)", 11.729_166_666_666_666);
    c.num("=STDEVP(C2:C9)", 2.965_952_629_426_168);
    c.num("=STDEV(2,4,4,4,5,5,7,9)", 2.138_089_935_299_395);
    c.err("=STDEV(5)", ErrorKind::Div0);
    c.err("=VAR(5)", ErrorKind::Div0);
    c.num("=STDEVP(5)", 0.0);
    c.num("=VARP(5)", 0.0);
    c.err("=STDEV(G1:G5)", ErrorKind::Div0);

    c.num("=RANK(B4,B2:B9)", 6.0);
    c.num("=RANK(B4,B2:B9,1)", 3.0);
    c.num("=RANK(B4,B2:B9,0)", 6.0);
    c.num("=RANK(4,E1:E8)", 5.0);
    c.num("=RANK(4,E1:E8,1)", 2.0);
    c.num("=RANK.EQ(4,E1:E8)", 5.0);
    c.num("=RANK.AVG(4,E1:E8)", 6.0);
    c.num("=RANK.AVG(5,E1:E8)", 3.5);
    c.num("=RANK(9,E1:E8)", 1.0);
    c.num("=RANK(2,E1:E8)", 8.0);
    c.err("=RANK(3,E1:E8)", ErrorKind::NotAvailable);

    c.num("=LARGE(B2:B9,1)", 80.0);
    c.num("=LARGE(B2:B9,3)", 60.0);
    c.num("=SMALL(B2:B9,2)", 20.0);
    c.num("=LARGE(E1:E8,2)", 7.0);
    c.num("=SMALL(E1:E8,4)", 4.0);
    c.num("=SMALL(E1:E8,8)", 9.0);
    c.num("=LARGE(C2:C9,1)", 5.0);
    c.num("=SMALL(C2:C9,1)", -3.0);
    c.num("=LARGE({3,1,2},2)", 2.0);
    c.err("=LARGE(B2:B9,0)", ErrorKind::Num);
    c.err("=LARGE(B2:B9,9)", ErrorKind::Num);
    c.err("=SMALL(B2:B9,-1)", ErrorKind::Num);
    c.err("=SMALL(G1:G4,1)", ErrorKind::Num);
    c.finish("statistics");
}

#[test]
fn deep_random_numbers_stay_in_bounds() {
    let mut workbook = Workbook::new();
    let mut inputs = Vec::new();
    for row in 1..=200 {
        inputs.push((cell(&format!("A{row}")), "=RAND()".to_owned()));
        inputs.push((cell(&format!("B{row}")), "=RANDBETWEEN(1,6)".to_owned()));
        inputs.push((cell(&format!("C{row}")), "=RANDBETWEEN(-5,5)".to_owned()));
    }
    workbook.set_inputs(0, &inputs, Locale::English).unwrap();
    let mut failures = Vec::new();
    let mut rand_values = Vec::new();
    let mut dice = [0_u32; 7];
    for row in 1..=200 {
        match workbook.value(0, cell(&format!("A{row}"))) {
            Value::Number(n) if (0.0..1.0).contains(&n) => rand_values.push(n),
            other => failures.push(format!("A{row} RAND() = {other:?}")),
        }
        match workbook.value(0, cell(&format!("B{row}"))) {
            Value::Number(n) if n.fract() == 0.0 && (1.0..=6.0).contains(&n) => {
                #[allow(
                    clippy::cast_possible_truncation,
                    clippy::cast_sign_loss,
                    reason = "the guard keeps n to the whole numbers 1 to 6"
                )]
                let face = n as usize;
                dice[face] += 1;
            }
            other => failures.push(format!("B{row} RANDBETWEEN(1,6) = {other:?}")),
        }
        match workbook.value(0, cell(&format!("C{row}"))) {
            Value::Number(n) if n.fract() == 0.0 && (-5.0..=5.0).contains(&n) => {}
            other => failures.push(format!("C{row} RANDBETWEEN(-5,5) = {other:?}")),
        }
    }
    let distinct: std::collections::BTreeSet<u64> =
        rand_values.iter().map(|n| n.to_bits()).collect();
    if distinct.len() < 190 {
        failures.push(format!(
            "RAND() gave only {} distinct values of 200",
            distinct.len()
        ));
    }
    for (face, count) in dice.iter().enumerate().skip(1) {
        if *count == 0 {
            failures.push(format!("RANDBETWEEN(1,6) never gave {face} in 200 draws"));
        }
    }
    // A recalculation draws again.
    let before = workbook.value(0, cell("A1"));
    workbook
        .set_input(0, cell("Z1"), "1", Locale::English)
        .unwrap();
    if workbook.value(0, cell("A1")) == before {
        failures.push("RAND() did not change after an edit recalculated the sheet".to_owned());
    }
    let mut c = Checker::new(&[], Locale::English);
    c.num("=RANDBETWEEN(5,5)", 5.0);
    c.err("=RANDBETWEEN(6,1)", ErrorKind::Num);
    c.boolean("=AND(RAND()>=0,RAND()<1)", true);
    failures.extend(c.failures);
    assert!(failures.is_empty(), "random: {}", failures.join("\n  "));
}

#[test]
fn deep_italian_function_names_and_separators() {
    // Typed in Italian, the decimal of C9 is a comma: "2.5" would stay text.
    let data: Vec<(&str, &str)> = DATA
        .iter()
        .map(|&(address, typed)| {
            if address == "C9" {
                (address, "2,5")
            } else {
                (address, typed)
            }
        })
        .collect();
    let mut c = Checker::new(&data, Locale::Italian);
    c.num("=SOMMA(B2:B9)", 360.0);
    c.num("=somma(B2:B9)", 360.0);
    c.num("=SOMMA(1,5;2,5)", 4.0);
    c.num("=SOMMA(B2:B3;B4)", 60.0);
    c.num("=1,5*2", 3.0);
    c.num("=ARROTONDA(2,345;2)", 2.35);
    c.num("=ARROTONDA(1234,5678;-2)", 1200.0);
    c.num("=ARROTONDA.PER.ECC(3,2;0)", 4.0);
    c.num("=ARROTONDA.PER.DIF(3,9;0)", 3.0);
    c.num("=MEDIA(1;2;3)", 2.0);
    c.num("=CONTA.SE(A2:A9;\"Rossi\")", 3.0);
    c.num("=CONTA.PIÙ.SE(A2:A9;\"Rossi\";B2:B9;\">20\")", 2.0);
    c.num("=SOMMA.SE(A2:A9;\"Rossi\";B2:B9)", 100.0);
    c.num("=SOMMA.PIÙ.SE(B2:B9;A2:A9;\"Rossi\";B2:B9;\">20\")", 90.0);
    c.num("=MEDIA.SE(B2:B9;\">40\")", 65.0);
    c.num("=MEDIA.PIÙ.SE(B2:B9;A2:A9;\"Rossi\";B2:B9;\">10\")", 45.0);
    c.num("=MATR.SOMMA.PRODOTTO(B2:B4;B3:B5)", 2000.0);
    c.num("=CONTA.NUMERI(C2:C9)", 4.0);
    c.num("=CONTA.VALORI(C2:C9)", 7.0);
    c.num("=CONTA.VUOTE(C2:C9)", 1.0);
    c.num("=MIN.PIÙ.SE(B2:B9;A2:A9;\"Rossi\")", 10.0);
    c.num("=MAX.PIÙ.SE(B2:B9;A2:A9;\"Rossi\")", 60.0);
    c.num("=RESTO(-3;2)", 1.0);
    c.num("=POTENZA(2;10)", 1024.0);
    c.num("=RADQ(16)", 4.0);
    c.num("=ASS(-2)", 2.0);
    c.num("=TRONCA(8,9)", 8.0);
    c.num("=TRONCA(3,14159;2)", 3.14);
    c.num("=INT(-8,9)", -9.0);
    c.num("=PRODOTTO(B2:B4)", 6000.0);
    c.num("=MEDIANA(E1:E8)", 4.5);
    c.num("=MODA(E1:E8)", 4.0);
    c.num("=MODA.SNGL(E1:E8)", 4.0);
    c.num("=DEV.ST(E1:E8)", 2.138_089_935_299_395);
    c.num("=DEV.ST.C(E1:E8)", 2.138_089_935_299_395);
    c.num("=DEV.ST.POP(E1:E8)", 2.0);
    c.num("=DEV.ST.P(E1:E8)", 2.0);
    c.num("=VAR(E1:E8)", 4.571_428_571_428_571);
    c.num("=VAR.C(E1:E8)", 4.571_428_571_428_571);
    c.num("=VAR.POP(E1:E8)", 4.0);
    c.num("=VAR.P(E1:E8)", 4.0);
    c.num("=RANGO(B4;B2:B9)", 6.0);
    c.num("=RANGO.UG(B4;B2:B9;1)", 3.0);
    c.num("=RANGO.MEDIA(4;E1:E8)", 6.0);
    c.num("=GRANDE(B2:B9;3)", 60.0);
    c.num("=PICCOLO(B2:B9;2)", 20.0);
    c.num("=CASUALE.TRA(5;5)", 5.0);
    c.boolean("=E(CASUALE()>=0;CASUALE()<1)", true);
    c.num("=VERO()+1", 2.0);
    c.text("=SE(B2>1,5;\"si\";\"no\")", "si");
    c.text("=CONCATENA(\"a;b\";\"c\")", "a;bc");
    c.num("=SOMMA.SE(C2:C9;\">2,4\")", 7.5); // a criterion typed in the locale
    c.num("=CONTA.SE(C2:C9;\">2,4\")", 2.0);
    c.num("=CONTA.SE(C2:C9;\"2,5\")", 1.0);
    c.num("=SOMMA({1;2;3})", 6.0);
    c.num("=10%*B3", 2.0);
    c.finish("italian");
}

#[test]
fn deep_decimal_comma_input_and_display() {
    let mut failures = Vec::new();
    let mut expect = |label: &str, got: Value, want: Value| {
        if got != want {
            failures.push(format!("{label}: expected {want:?}, got {got:?}"));
        }
    };
    let mut workbook = Workbook::new();
    let it = Locale::Italian;
    for (typed, want) in [
        ("1,5", Value::Number(1.5)),
        ("-1,5", Value::Number(-1.5)),
        ("1.234,56", Value::Number(1234.56)),
        ("1.234.567", Value::Number(1_234_567.0)),
        ("0,001", Value::Number(0.001)),
        (",5", Value::Number(0.5)),
        ("1,5e3", Value::Number(1500.0)),
        ("€ 1.000,50", Value::Number(1000.5)),
        ("10,5%", Value::Number(0.105)),
        // A dot that is not a valid thousands grouping is not a number in Italian.
        ("1.5", Value::Text("1.5".to_owned())),
        ("12.34", Value::Text("12.34".to_owned())),
        ("1,2,3", Value::Text("1,2,3".to_owned())),
    ] {
        workbook.set_input(0, cell("A1"), typed, it).unwrap();
        expect(
            &format!("typed {typed:?}"),
            workbook.value(0, cell("A1")),
            want,
        );
    }

    // A1 kept the currency format typed with "€ 1.000,50" (as Excel does), and a formula
    // times a currency shows the currency: check that, then display on a fresh workbook.
    workbook.set_input(0, cell("A1"), "2,5", it).unwrap();
    workbook.set_input(0, cell("A2"), "=A1*3", it).unwrap();
    let mut kept = Vec::new();
    for (address, want) in [("A1", "€ 2,50"), ("A2", "€ 7,50")] {
        let got = workbook.display(0, cell(address), it);
        if got != want {
            kept.push(format!(
                "kept currency {address}: expected {want:?}, got {got:?}"
            ));
        }
    }
    let mut workbook = Workbook::new();
    workbook.set_input(0, cell("A1"), "2,5", it).unwrap();
    workbook.set_input(0, cell("A2"), "=A1*3", it).unwrap();
    workbook.set_input(0, cell("A3"), "=A1/3", it).unwrap();
    workbook
        .set_input(0, cell("A4"), "=1234567,891", it)
        .unwrap();
    workbook.set_input(0, cell("A5"), "=0,1+0,2", it).unwrap();
    workbook.set_input(0, cell("A6"), "=1-0,9", it).unwrap();
    expect("A2", workbook.value(0, cell("A2")), Value::Number(7.5));
    failures.extend(kept);
    let shown = |book: &Workbook, address: &str| book.display(0, cell(address), Locale::Italian);
    for (address, want) in [
        ("A1", "2,5"),
        ("A2", "7,5"),
        ("A3", "0,8333333333"),
        ("A5", "0,3"),
        ("A6", "0,1"),
    ] {
        let got = shown(&workbook, address);
        if got != want {
            failures.push(format!("display {address}: expected {want:?}, got {got:?}"));
        }
    }
    let english = workbook.display(0, cell("A2"), Locale::English);
    if english != "7.5" {
        failures.push(format!(
            "English display A2: expected \"7.5\", got {english:?}"
        ));
    }
    // The formula is shown back in Italian notation.
    let a4 = workbook.sheets()[0]
        .cell(cell("A4"))
        .map(|c| c.input.text_in(it));
    if a4.as_deref() != Some("=1234567,891") {
        failures.push(format!("A4 edited text: {a4:?}"));
    }
    assert!(
        failures.is_empty(),
        "decimal comma:\n  {}",
        failures.join("\n  ")
    );
}

#[test]
fn deep_italian_and_english_agree() {
    // The same formulas typed in both locales compute the same values.
    let pairs = [
        ("=SUM(B2:B9)", "=SOMMA(B2:B9)"),
        ("=ROUND(AVERAGE(B2:B9)/7,3)", "=ARROTONDA(MEDIA(B2:B9)/7;3)"),
        (
            "=SUMIF(A2:A9,\"Rossi\",B2:B9)",
            "=SOMMA.SE(A2:A9;\"Rossi\";B2:B9)",
        ),
        (
            "=COUNTIFS(A2:A9,\"Rossi\",B2:B9,\">20\")",
            "=CONTA.PIÙ.SE(A2:A9;\"Rossi\";B2:B9;\">20\")",
        ),
        ("=STDEV.S(E1:E8)", "=DEV.ST.C(E1:E8)"),
        ("=MOD(-7.5,2)", "=RESTO(-7,5;2)"),
        ("=IF(SUM(B2:B3)>25,1.5,2.5)", "=SE(SOMMA(B2:B3)>25;1,5;2,5)"),
    ];
    let mut failures = Vec::new();
    for (english, italian) in pairs {
        let mut en = Checker::new(DATA, Locale::English);
        let mut itc = Checker::new(DATA, Locale::Italian);
        let a = en.eval(english);
        let b = itc.eval(italian);
        if a != b || a.is_err() {
            failures.push(format!("{english} = {a:?} but {italian} = {b:?}"));
        }
    }
    assert!(failures.is_empty(), "locales:\n  {}", failures.join("\n  "));
}

#[test]
fn deep_recalculation_chains() {
    let mut workbook = book(
        &[
            ("A1", "10"),
            ("A2", "=A1*2"),
            ("A3", "=A2+A1"),
            ("A4", "=SUM(A1:A3)"),
            ("A5", "=A4/COUNT(A1:A3)"),
            ("A6", "=ROUND(A5*1.2345,2)"),
        ],
        Locale::English,
    );
    assert_eq!(workbook.value(0, cell("A4")), Value::Number(60.0));
    assert_eq!(workbook.value(0, cell("A5")), Value::Number(20.0));
    assert_eq!(workbook.value(0, cell("A6")), Value::Number(24.69));
    workbook
        .set_input(0, cell("A1"), "1", Locale::English)
        .unwrap();
    assert_eq!(workbook.value(0, cell("A4")), Value::Number(6.0));
    assert_eq!(workbook.value(0, cell("A6")), Value::Number(2.47));
    workbook
        .set_input(0, cell("A1"), "", Locale::English)
        .unwrap();
    assert_eq!(workbook.value(0, cell("A4")), Value::Number(0.0));
    assert_eq!(workbook.value(0, cell("A5")), Value::Number(0.0));
    workbook
        .set_input(0, cell("A1"), "=A4", Locale::English)
        .unwrap();
    assert_eq!(
        workbook.value(0, cell("A4")),
        Value::Error(ErrorKind::Circular)
    );
}
