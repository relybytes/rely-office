// Shared helpers for the deep formula tests: a soft-assert checker that reports every
// mismatching case of a test at once, so a single run lists all defects of an area.
#![allow(dead_code)]

use rely_office_sheet::{CellRef, ErrorKind, Locale, Value, Workbook, print_formula};

pub fn cell(address: &str) -> CellRef {
    CellRef::parse(address).unwrap_or_else(|| panic!("bad address {address}"))
}

pub fn book(inputs: &[(&str, &str)]) -> Workbook {
    let mut workbook = Workbook::new();
    put(&mut workbook, 0, inputs);
    workbook
}

pub fn put(workbook: &mut Workbook, sheet: usize, inputs: &[(&str, &str)]) {
    let inputs: Vec<(CellRef, String)> = inputs
        .iter()
        .map(|(address, typed)| (cell(address), (*typed).to_owned()))
        .collect();
    workbook
        .set_inputs(sheet, &inputs, Locale::English)
        .unwrap_or_else(|error| panic!("set_inputs failed: {error:?}"));
}

/// Expected outcome of a formula.
#[derive(Debug, Clone, Copy)]
pub enum X {
    N(f64),
    T(&'static str),
    B(bool),
    E(ErrorKind),
    Empty,
}

pub fn matches(actual: &Value, expected: &X) -> bool {
    match (actual, expected) {
        (Value::Number(a), X::N(e)) => (a - e).abs() <= 1e-9 * e.abs().max(1.0),
        (Value::Text(a), X::T(e)) => a == e,
        (Value::Bool(a), X::B(e)) => a == e,
        (Value::Error(a), X::E(e)) => a == e,
        (Value::Empty, X::Empty) => true,
        _ => false,
    }
}

#[derive(Default)]
pub struct Checker {
    pub failures: Vec<String>,
    pub checked: usize,
}

impl Checker {
    pub fn new() -> Self {
        Self::default()
    }

    /// Type `formula` into a scratch cell of `workbook` (sheet 0) and compare.
    pub fn eval(&mut self, workbook: &mut Workbook, formula: &str, expected: X) {
        self.eval_at(workbook, 0, "ZZ999", formula, expected);
    }

    pub fn eval_at(
        &mut self,
        workbook: &mut Workbook,
        sheet: usize,
        at: &str,
        formula: &str,
        expected: X,
    ) {
        self.checked += 1;
        match workbook.set_input(sheet, cell(at), formula, Locale::English) {
            Ok(()) => {
                let actual = workbook.value(sheet, cell(at));
                if !matches(&actual, &expected) {
                    self.failures
                        .push(format!("{formula}: expected {expected:?}, got {actual:?}"));
                }
            }
            Err(error) => self.failures.push(format!(
                "{formula}: expected {expected:?}, refused: {error:?}"
            )),
        }
        let _ = workbook.set_input(sheet, cell(at), "", Locale::English);
    }

    pub fn value(&mut self, workbook: &Workbook, sheet: usize, at: &str, expected: X, what: &str) {
        self.checked += 1;
        let actual = workbook.value(sheet, cell(at));
        if !matches(&actual, &expected) {
            self.failures.push(format!(
                "{what} [{at}]: expected {expected:?}, got {actual:?}"
            ));
        }
    }

    pub fn formula_text(
        &mut self,
        workbook: &Workbook,
        sheet: usize,
        at: &str,
        expected: &str,
        what: &str,
    ) {
        self.checked += 1;
        let actual = workbook
            .formula(sheet, cell(at))
            .map_or_else(|| "<no formula>".to_owned(), print_formula);
        if actual != expected {
            self.failures.push(format!(
                "{what} [{at}]: formula expected {expected}, got {actual}"
            ));
        }
    }

    pub fn truth(&mut self, ok: bool, what: String) {
        self.checked += 1;
        if !ok {
            self.failures.push(what);
        }
    }

    pub fn finish(self, area: &str) {
        eprintln!(
            "{area}: {} checks, {} failures",
            self.checked,
            self.failures.len()
        );
        assert!(
            self.failures.is_empty(),
            "{area}: {} of {} checks failed:\n  {}",
            self.failures.len(),
            self.checked,
            self.failures.join("\n  ")
        );
    }
}
