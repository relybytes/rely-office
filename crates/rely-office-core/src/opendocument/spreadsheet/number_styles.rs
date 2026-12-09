// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! The data styles of `OpenDocument` (ODF 1.3, 16.29) as the number format codes of Excel,
//! which the sheet's values are shown through.

use std::collections::HashMap;

use crate::xml_tree::{Element, Namespace};

const NUMBER: Namespace = Namespace::OdfNumber;
const STYLE: Namespace = Namespace::OdfStyle;
/// No format code grows past this; a longer one is cut there.
const MAX_CODE_CHARS: usize = 255;
/// No number keeps more decimals than Excel shows.
const MAX_DECIMALS: usize = 30;

/// The Excel format code of each data style the roots declare, by name; a style with nothing
/// a code can say is left out. A style that maps values to other styles, as `LibreOffice`
/// writes `#,##0;(#,##0)`, becomes a code with a section for each.
pub(super) fn number_format_codes<'a>(
    roots: impl Iterator<Item = &'a Element>,
) -> HashMap<String, String> {
    let mut codes = HashMap::new();
    let mut maps: Vec<(String, Vec<(String, String)>)> = Vec::new();
    for root in roots {
        for container in root.elements().filter(|element| {
            element.is(Namespace::OdfOffice, "styles")
                || element.is(Namespace::OdfOffice, "automatic-styles")
        }) {
            for style in container
                .elements()
                .filter(|style| style.namespace == NUMBER)
            {
                let Some(name) = style.attribute(STYLE, "name") else {
                    continue;
                };
                if let Some(code) = format_code(style) {
                    codes.insert(name.to_owned(), code);
                }
                let mapped: Vec<(String, String)> = style
                    .elements()
                    .filter(|map| map.is(STYLE, "map"))
                    .filter_map(|map| {
                        Some((
                            map.attribute(STYLE, "condition")?.to_owned(),
                            map.attribute(STYLE, "apply-style-name")?.to_owned(),
                        ))
                    })
                    .collect();
                if !mapped.is_empty() {
                    maps.push((name.to_owned(), mapped));
                }
            }
        }
    }
    for (name, mapped) in maps {
        if let Some(code) = sectioned_code(&codes, codes.get(&name), &mapped) {
            codes.insert(name, code);
        }
    }
    codes
}

/// The code of a style with maps: the styles it maps to as the first sections, its own as the
/// last. `value()>=0` before it is Excel's positive;negative, `value()>0` and `value()<0` its
/// positive;negative;zero, and any other condition is written in brackets.
fn sectioned_code(
    codes: &HashMap<String, String>,
    main: Option<&String>,
    mapped: &[(String, String)],
) -> Option<String> {
    let conditions: Vec<String> = mapped
        .iter()
        .map(|(condition, _)| {
            condition
                .trim()
                .trim_start_matches("value()")
                .replace(' ', "")
        })
        .collect();
    let plain = matches!(
        conditions
            .iter()
            .map(String::as_str)
            .collect::<Vec<_>>()
            .as_slice(),
        [">=0"] | [">0", "<0"]
    );
    let mut sections = Vec::new();
    for ((_, target), condition) in mapped.iter().zip(&conditions) {
        let code = codes.get(target)?;
        // A mapped style holds one section; a code of several is not one.
        let first = code.split(';').next().unwrap_or_default();
        if plain {
            sections.push(first.to_owned());
        } else {
            sections.push(format!("[{condition}]{first}"));
        }
    }
    sections.push(main.cloned().unwrap_or_default());
    let code: String = sections.join(";").chars().take(MAX_CODE_CHARS).collect();
    Some(code)
}

/// The format code of one data style.
fn format_code(style: &Element) -> Option<String> {
    if style.name == "text-style" {
        return Some("@".to_owned());
    }
    if !matches!(
        style.name.as_str(),
        "number-style" | "percentage-style" | "currency-style" | "date-style" | "time-style"
    ) {
        return None;
    }
    let mut code = String::new();
    // A time that does not wrap at 24 hours shows its first part elapsed: `[h]:mm`.
    let mut elapsed = style.attribute(NUMBER, "truncate-on-overflow") == Some("false");
    for part in style.elements() {
        if part.namespace != NUMBER {
            continue;
        }
        let time_part = matches!(part.name.as_str(), "hours" | "minutes" | "seconds");
        if elapsed && time_part {
            code.push('[');
        }
        let before = code.len();
        let long = part.attribute(NUMBER, "style") == Some("long");
        let textual = part.attribute(NUMBER, "textual") == Some("true");
        match part.name.as_str() {
            "number" => code.push_str(&number_code(part)),
            "scientific-number" => {
                code.push_str(&number_code(part));
                let digits = count(part, "min-exponent-digits").clamp(1, 3);
                code.push_str("E+");
                code.push_str(&"0".repeat(digits));
            }
            "fraction" => {
                let denominator = count(part, "min-denominator-digits").clamp(1, 3);
                let numerator = count_of(part, "min-numerator-digits")
                    .unwrap_or(denominator)
                    .clamp(1, 3);
                code.push_str("# ");
                code.push_str(&"?".repeat(numerator));
                code.push('/');
                match part
                    .attribute(NUMBER, "denominator-value")
                    .filter(|value| value.chars().all(|c| c.is_ascii_digit()) && !value.is_empty())
                {
                    Some(value) => code.push_str(value),
                    None => code.push_str(&"?".repeat(denominator)),
                }
            }
            "text" => code.push_str(&literal(&part.text())),
            "currency-symbol" => code.push_str(&currency(part)),
            "day" => code.push_str(if long { "dd" } else { "d" }),
            "day-of-week" => code.push_str(if long { "dddd" } else { "ddd" }),
            "month" => code.push_str(match (textual, long) {
                (true, true) => "mmmm",
                (true, false) => "mmm",
                (false, true) => "mm",
                (false, false) => "m",
            }),
            "year" => code.push_str(if long { "yyyy" } else { "yy" }),
            "hours" => code.push_str(if long { "hh" } else { "h" }),
            "minutes" => code.push_str(if long { "mm" } else { "m" }),
            "seconds" => {
                code.push_str(if long { "ss" } else { "s" });
                let decimals = count(part, "decimal-places").min(3);
                if decimals > 0 {
                    code.push('.');
                    code.push_str(&"0".repeat(decimals));
                }
            }
            "am-pm" => code.push_str("AM/PM"),
            _ => {}
        }
        if elapsed && time_part {
            // The seconds of `[mm]:ss.00` keep their decimals outside the brackets.
            let decimals = code[before..].find('.').map(|at| before + at);
            match decimals {
                Some(at) => code.insert(at, ']'),
                None => code.push(']'),
            }
            elapsed = false;
        }
    }
    let code: String = code.chars().take(MAX_CODE_CHARS).collect();
    (!code.trim().is_empty()).then_some(code)
}

/// A `number:number` as digits: the integer part with or without grouping, then the decimals,
/// the ones that show only when set as `#`.
fn number_code(number: &Element) -> String {
    let grouping = number.attribute(NUMBER, "grouping") == Some("true");
    let integers = number
        .attribute(NUMBER, "min-integer-digits")
        .and_then(|digits| digits.parse::<usize>().ok())
        .unwrap_or(1)
        .min(MAX_DECIMALS);
    let mut code = match (grouping, integers) {
        (true, 0) => "#,###".to_owned(),
        (true, digits) => format!("#,##{}", "0".repeat(digits.max(1))),
        (false, 0) => "#".to_owned(),
        (false, digits) => "0".repeat(digits),
    };
    // Text embedded among the digits, `000-0000`, stands that many places before the decimals.
    let mut embedded: Vec<(usize, String)> = number
        .elements()
        .filter(|text| text.is(NUMBER, "embedded-text"))
        .filter_map(|text| Some((count_of(text, "position")?, literal(&text.text()))))
        .collect();
    embedded.sort_by_key(|(position, _)| std::cmp::Reverse(*position));
    for (position, text) in embedded {
        let places: Vec<usize> = code
            .char_indices()
            .filter(|(_, character)| matches!(character, '0' | '#'))
            .map(|(at, _)| at)
            .collect();
        if position == 0 {
            code.push_str(&text);
        } else if position <= places.len() {
            let at = places[places.len() - position];
            code.insert_str(at, &text);
        }
    }
    let decimals = count(number, "decimal-places").min(MAX_DECIMALS);
    let minimum = number
        .attribute(NUMBER, "min-decimal-places")
        .and_then(|digits| digits.parse::<usize>().ok())
        .unwrap_or(decimals)
        .min(decimals);
    if decimals > 0 {
        code.push('.');
        code.push_str(&"0".repeat(minimum));
        code.push_str(&"#".repeat(decimals - minimum));
    }
    code
}

/// The Windows locales of the languages and countries a currency symbol names most, as Excel
/// writes them in `[$€-410]`.
const CURRENCY_LOCALES: [(&str, &str, &str); 9] = [
    ("it", "IT", "410"),
    ("it", "CH", "810"),
    ("en", "US", "409"),
    ("en", "GB", "809"),
    ("de", "DE", "407"),
    ("fr", "FR", "40C"),
    ("es", "ES", "C0A"),
    ("nl", "NL", "413"),
    ("pt", "PT", "816"),
];

/// A currency symbol as a code writes it: `[$€-410]` for one with a locale Excel names, the
/// symbol as text otherwise.
fn currency(part: &Element) -> String {
    let symbol = part.text();
    let language = part.attribute(NUMBER, "language");
    let country = part.attribute(NUMBER, "country");
    let known = CURRENCY_LOCALES
        .iter()
        .find(|(known_language, known_country, _)| {
            language == Some(*known_language) && country == Some(*known_country)
        });
    match known {
        Some((.., lcid)) if !symbol.is_empty() && !symbol.contains([']', '"']) => {
            format!("[${symbol}-{lcid}]")
        }
        _ => literal(&symbol),
    }
}

/// A count an attribute of the `number` namespace gives, if it gives one.
fn count_of(element: &Element, name: &str) -> Option<usize> {
    element
        .attribute(NUMBER, name)
        .and_then(|value| value.parse::<usize>().ok())
}

/// A count an attribute of the `number` namespace gives; 0 when it gives none.
fn count(element: &Element, name: &str) -> usize {
    element
        .attribute(NUMBER, name)
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or(0)
}

/// Literal text in a format code: the characters Excel shows as they are stay bare, the rest
/// is quoted.
fn literal(text: &str) -> String {
    if text.is_empty() {
        return String::new();
    }
    if text.chars().all(|character| {
        matches!(
            character,
            ' ' | '-' | '/' | '.' | ',' | ':' | '(' | ')' | '%' | '\u{a0}'
        )
    }) {
        return text.replace('\u{a0}', " ");
    }
    format!("\"{}\"", text.replace('"', ""))
}

#[cfg(test)]
mod tests;
