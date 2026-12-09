// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! The styles of an ods: one automatic cell style for each look and number format the cells
//! use, the data style each number format needs, and the common styles the rules of the
//! conditional formats apply.

use std::collections::HashMap;
use std::fmt::Write as _;

use rely_office_core::{
    Border, BorderStyle, CellStyle, DifferentialLook, HorizontalAlignment, ODF_INDENT_POINTS,
    VerticalAlignment,
};

use super::escape;
use crate::address::CellRef;
use crate::inference::Inferred;
use crate::model::{NumberFormat, Workbook};

/// The cell styles of a workbook, by the look and number format they stand for.
pub(super) struct OdsStyles {
    names: HashMap<(u32, NumberFormat, Option<String>), String>,
    /// The format each formula cell with none of its own is saved with, from its operands, per
    /// sheet, so `LibreOffice` shows what the editor showed.
    inferred: Vec<HashMap<CellRef, Inferred>>,
    /// The data styles and cell styles, for `office:automatic-styles`.
    pub(super) xml: String,
}

impl OdsStyles {
    pub(super) fn new(workbook: &Workbook) -> Self {
        let mut used: Vec<(u32, NumberFormat, Option<String>)> = Vec::new();
        let mut shown = workbook.shown_formats();
        let mut inferred = vec![HashMap::new(); workbook.sheets.len()];
        for (index, sheet) in workbook.sheets.iter().enumerate() {
            for (cell, content) in &sheet.cells {
                let style = sheet.styles.get(cell).copied().unwrap_or(0);
                match shown.saved(index, *cell) {
                    Some(format) => {
                        let (format_of, code) = format.parts();
                        used.push((style, format_of, code));
                        inferred[index].insert(*cell, format);
                    }
                    None => used.push((style, content.format, None)),
                }
            }
            for (cell, style) in &sheet.styles {
                if !sheet.cells.contains_key(cell) {
                    used.push((*style, NumberFormat::General, None));
                }
            }
        }
        let mut seen = std::collections::HashSet::new();
        used.retain(|key| *key != (0, NumberFormat::General, None) && seen.insert(key.clone()));
        let mut names = HashMap::new();
        let mut xml = String::new();
        for (index, (style_id, format, code)) in used.iter().enumerate() {
            let mut style = workbook
                .styles
                .get(usize::try_from(*style_id).unwrap_or(0))
                .cloned()
                .unwrap_or_default();
            if code.is_some() {
                style.number_format.clone_from(code);
            }
            let name = format!("ce{}", index + 1);
            let data = data_style(
                &format!("N{}", index + 1),
                *format,
                style.number_format.as_deref(),
            );
            let data_name = data.as_ref().map(|(name, _)| name.clone());
            if let Some((_, data)) = data {
                xml.push_str(&data);
            }
            cell_style_xml(
                &mut xml,
                &name,
                &style,
                data_name.as_deref(),
                "table-cell",
                false,
            );
            names.insert((*style_id, *format, code.clone()), name);
        }
        Self {
            names,
            inferred,
            xml,
        }
    }

    /// The format a formula cell with none of its own is written with, from its operands.
    pub(super) fn inferred_of(&self, sheet: usize, cell: CellRef) -> Option<&Inferred> {
        self.inferred.get(sheet).and_then(|cells| cells.get(&cell))
    }

    /// The cell style of a look shown with a number format; `None` for the default.
    pub(super) fn name(
        &self,
        style: u32,
        format: NumberFormat,
        code: Option<String>,
    ) -> Option<&str> {
        self.names.get(&(style, format, code)).map(String::as_str)
    }
}

/// A `style:style` of the table-cell family for a look; `common` writes a common style, which
/// keeps only what the look sets over `Default`.
fn cell_style_xml(
    xml: &mut String,
    name: &str,
    style: &CellStyle,
    data_style: Option<&str>,
    family: &str,
    common: bool,
) {
    let _ = write!(
        xml,
        r#"<style:style style:name="{name}" style:family="{family}" style:parent-style-name="Default""#
    );
    if let Some(data) = data_style {
        let _ = write!(xml, r#" style:data-style-name="{data}""#);
    }
    xml.push('>');
    let mut cell = String::new();
    if let Some(fill) = &style.fill {
        let _ = write!(cell, r##" fo:background-color="#{}""##, colour(fill));
    }
    for (side, border) in [
        ("top", &style.borders.top),
        ("right", &style.borders.right),
        ("bottom", &style.borders.bottom),
        ("left", &style.borders.left),
    ] {
        if let Some(border) = border {
            let _ = write!(cell, r#" fo:border-{side}="{}""#, border_value(border));
            if border.style == BorderStyle::Double {
                // The widths of the two lines and the gap, without which LibreOffice draws a
                // double border as a single one.
                let _ = write!(
                    cell,
                    r#" style:border-line-width-{side}="0.018cm 0.026cm 0.018cm""#
                );
            }
        }
    }
    if style.wrap {
        cell.push_str(r#" fo:wrap-option="wrap""#);
    }
    if let Some(vertical) = style.vertical {
        let _ = write!(
            cell,
            r#" style:vertical-align="{}""#,
            match vertical {
                VerticalAlignment::Top => "top",
                VerticalAlignment::Center => "middle",
                VerticalAlignment::Bottom => "bottom",
            }
        );
    }
    if style.horizontal.is_some() {
        cell.push_str(r#" style:text-align-source="fix" style:repeat-content="false""#);
    }
    if !cell.is_empty() {
        let _ = write!(xml, "<style:table-cell-properties{cell}/>");
    }
    let mut paragraph = String::new();
    if let Some(horizontal) = style.horizontal {
        let _ = write!(
            paragraph,
            r#" fo:text-align="{}""#,
            match horizontal {
                HorizontalAlignment::Left => "start",
                HorizontalAlignment::Center => "center",
                HorizontalAlignment::Right => "end",
                HorizontalAlignment::Justify => "justify",
            }
        );
    }
    if style.indent > 0 {
        let _ = write!(
            paragraph,
            r#" fo:margin-left="{}pt""#,
            f64::from(style.indent) * ODF_INDENT_POINTS
        );
    }
    if !paragraph.is_empty() {
        let _ = write!(xml, "<style:paragraph-properties{paragraph}/>");
    }
    let font = &style.font;
    let mut text = String::new();
    if let Some(family) = &font.family {
        let _ = write!(text, r#" fo:font-family="{}""#, escape(family));
    }
    if let Some(size) = font.size_tenths {
        let _ = write!(text, r#" fo:font-size="{}pt""#, f64::from(size) / 10.0);
    }
    if font.bold {
        text.push_str(r#" fo:font-weight="bold""#);
    }
    if font.italic {
        text.push_str(r#" fo:font-style="italic""#);
    }
    if font.underline {
        text.push_str(
            r#" style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color""#,
        );
    }
    if font.strike {
        text.push_str(r#" style:text-line-through-style="solid""#);
    }
    if let Some(font_colour) = &font.colour {
        let _ = write!(text, r##" fo:color="#{}""##, colour(font_colour));
    }
    if !text.is_empty() || common {
        let _ = write!(xml, "<style:text-properties{text}/>");
    }
    xml.push_str("</style:style>");
}

/// The common style a conditional rule's look applies, as `styles.xml` lists it.
pub(super) fn conditional_style_xml(name: &str, look: &DifferentialLook) -> String {
    let style = CellStyle {
        fill: look.fill.clone(),
        font: rely_office_core::CellFont {
            colour: look.font_colour.clone(),
            bold: look.bold == Some(true),
            italic: look.italic == Some(true),
            underline: look.underline == Some(true),
            strike: look.strike == Some(true),
            ..rely_office_core::CellFont::default()
        },
        ..CellStyle::default()
    };
    let mut xml = String::new();
    cell_style_xml(&mut xml, name, &style, None, "table-cell", true);
    xml
}

/// A colour fit for `fo:color`, lower case as `LibreOffice` writes it; anything but six hex
/// digits is black.
pub(super) fn colour(value: &str) -> String {
    if value.len() == 6 && value.chars().all(|character| character.is_ascii_hexdigit()) {
        value.to_ascii_lowercase()
    } else {
        "000000".to_owned()
    }
}

fn border_value(border: &Border) -> String {
    let style = match border.style {
        BorderStyle::None => return "none".to_owned(),
        BorderStyle::Single => "solid",
        BorderStyle::Double => "double",
        BorderStyle::Dotted => "dotted",
        BorderStyle::Dashed => "dashed",
    };
    // The widths LibreOffice gives Excel's hair, thin, medium and thick lines: a thin line
    // written thinner than 0.5pt would come back from it as a hairline.
    let (points, thin) = match border.width_eighths {
        // A double line is at least as wide as LibreOffice draws Excel's double.
        0..=10 if border.style == BorderStyle::Double => ("1.76", false),
        0..=2 => ("0.25", true),
        3..=6 => ("0.74", true),
        7..=10 => ("1.75", false),
        _ => ("2.5", false),
    };
    // LibreOffice's fine dashes are Excel's thin dashed line; its plain dashes the medium one.
    let style = if style == "dashed" && thin {
        "fine-dashed"
    } else {
        style
    };
    format!(
        "{points}pt {style} #{}",
        colour(border.colour.as_deref().unwrap_or("000000"))
    )
}

/// The data style a number format needs, named `name`, with its markup; `None` for General.
pub(super) fn data_style(
    name: &str,
    format: NumberFormat,
    code: Option<&str>,
) -> Option<(String, String)> {
    let day_month_year = concat!(
        r#"<number:day number:style="long"/><number:text>/</number:text>"#,
        r#"<number:month number:style="long"/><number:text>/</number:text>"#,
        r#"<number:year number:style="long"/>"#
    );
    let markup = match format {
        NumberFormat::Date => {
            format!(
                r#"<number:date-style style:name="{name}">{day_month_year}</number:date-style>"#
            )
        }
        NumberFormat::DateTime => format!(
            concat!(
                r#"<number:date-style style:name="{name}">{date}<number:text> </number:text>"#,
                r#"<number:hours number:style="long"/><number:text>:</number:text>"#,
                r#"<number:minutes number:style="long"/></number:date-style>"#
            ),
            name = name,
            date = day_month_year
        ),
        NumberFormat::Percent => format!(
            r#"<number:percentage-style style:name="{name}"><number:number number:decimal-places="2" number:min-decimal-places="0" number:min-integer-digits="1"/><number:text>%</number:text></number:percentage-style>"#
        ),
        NumberFormat::Decimals(decimals) => format!(
            r#"<number:number-style style:name="{name}"><number:number number:decimal-places="{decimals}" number:min-decimal-places="{decimals}" number:min-integer-digits="1"/></number:number-style>"#
        ),
        NumberFormat::General => code_style(name, code?)?,
    };
    Some((name.to_owned(), markup))
}

/// The data style of an Excel format code: one style for each of its sections, the last the
/// main one with a `style:map` to each other for the values it is for, as `LibreOffice` writes
/// `#,##0;(#,##0)`; `None` for General and text.
fn code_style(name: &str, code: &str) -> Option<String> {
    let sections: Vec<(Option<String>, String)> = split_sections(code)
        .into_iter()
        .filter(|section| !section.contains('@'))
        .take(3)
        .map(|section| section_condition(&section))
        .collect();
    let explicit = sections.iter().any(|(condition, _)| condition.is_some());
    let (_, main) = sections.last()?;
    if sections.len() == 1 {
        return section_style(name, main, "");
    }
    let mut markup = String::new();
    let mut maps = String::new();
    for (index, (condition, section)) in sections[..sections.len() - 1].iter().enumerate() {
        let condition = match (explicit, index, sections.len()) {
            (true, _, _) => condition.clone()?,
            (false, 0, 2) => ">=0".to_owned(),
            (false, 0, _) => ">0".to_owned(),
            (false, _, _) => "<0".to_owned(),
        };
        let part = format!("{name}P{index}");
        let Some(style) = section_style(&part, section, "") else {
            continue;
        };
        markup.push_str(&style);
        let _ = write!(
            maps,
            r#"<style:map style:condition="value(){}" style:apply-style-name="{part}"/>"#,
            escape(&condition)
        );
    }
    markup.push_str(&section_style(name, main, &maps)?);
    Some(markup)
}

/// The sections of a format code, split at the `;` outside quotes.
fn split_sections(code: &str) -> Vec<String> {
    let mut sections = vec![String::new()];
    let mut quoted = false;
    let mut escaped = false;
    for character in code.chars() {
        let current = sections.last_mut().expect("one section at least");
        if escaped {
            escaped = false;
            current.push(character);
            continue;
        }
        match character {
            '"' => {
                quoted = !quoted;
                current.push(character);
            }
            '\\' if !quoted => {
                escaped = true;
                current.push(character);
            }
            ';' if !quoted => sections.push(String::new()),
            other => current.push(other),
        }
    }
    sections
}

/// The condition a section starts with, `[>=1000]` as `>=1000`, and the section without it.
fn section_condition(section: &str) -> (Option<String>, String) {
    let mut rest = section;
    let mut condition = None;
    while let Some(inner) = rest.strip_prefix('[') {
        let Some(end) = inner.find(']') else {
            break;
        };
        let content = &inner[..end];
        if content.starts_with(['<', '>', '=']) {
            condition = Some(content.replace(' ', ""));
        }
        rest = &inner[end + 1..];
    }
    // Keep the colours and locales before the condition, drop the condition itself.
    let without = condition.as_ref().map_or_else(
        || section.to_owned(),
        |condition| {
            let written = format!("[{condition}]");
            section.replacen(&written, "", 1)
        },
    );
    (condition, without)
}

/// The data style of one section of a code, named `name`, with `maps` written before its end:
/// a date or time, a percentage, a fraction, a scientific number or a number with its decimals,
/// grouping and the text around and inside it; `None` for General and an empty section.
fn section_style(name: &str, section: &str, maps: &str) -> Option<String> {
    let tokens = tokenize(section);
    if tokens.is_empty() {
        return None;
    }
    if tokens.iter().any(|token| matches!(token, Token::Date(_))) {
        return Some(date_style(name, &tokens, maps));
    }
    let percent = tokens
        .iter()
        .any(|token| matches!(token, Token::Literal(text) if text.contains('%')));
    let currency = tokens
        .iter()
        .any(|token| matches!(token, Token::Currency(..)));
    let kind = if percent {
        "percentage-style"
    } else if currency {
        "currency-style"
    } else {
        "number-style"
    };
    let mut markup = format!(r#"<number:{kind} style:name="{name}">"#);
    let digit_runs: Vec<usize> = tokens
        .iter()
        .enumerate()
        .filter(|(_, token)| matches!(token, Token::Digits(_)))
        .map(|(index, _)| index)
        .collect();
    let (Some(&first), Some(&last)) = (digit_runs.first(), digit_runs.last()) else {
        // A section of text alone, `"zero"`, shows its text whatever the value.
        for token in &tokens {
            markup.push_str(&text_markup(token));
        }
        let _ = write!(markup, "{maps}</number:{kind}>");
        return Some(markup);
    };
    let number = number_element(&tokens[first..], last - first + 1);
    for token in &tokens[..first] {
        markup.push_str(&text_markup(token));
    }
    markup.push_str(&number.element);
    for token in &tokens[number.consumed + first..] {
        markup.push_str(&text_markup(token));
    }
    let _ = write!(markup, "{maps}</number:{kind}>");
    Some(markup)
}

/// The number element of the tokens from a section's first digits on, the first `span` of them
/// reaching its last digits, and how many tokens it stands for: the rest are text after it.
struct NumberElement {
    element: String,
    consumed: usize,
}

fn number_element(tokens: &[Token], span: usize) -> NumberElement {
    scientific_element(tokens)
        .or_else(|| fraction_element(tokens))
        .unwrap_or_else(|| plain_element(tokens, span))
}

/// The digits of a token, if it is a run of them.
fn digits_of(token: Option<&Token>) -> Option<&str> {
    match token {
        Some(Token::Digits(digits)) => Some(digits),
        _ => None,
    }
}

/// The text of a token, if it is a literal.
fn literal_of(token: Option<&Token>) -> Option<&str> {
    match token {
        Some(Token::Literal(text)) => Some(text),
        _ => None,
    }
}

/// A scientific number: 0.00E+00.
fn scientific_element(tokens: &[Token]) -> Option<NumberElement> {
    let first = digits_of(tokens.first())?;
    let exponent = literal_of(tokens.get(1))?;
    let power = digits_of(tokens.get(2))?;
    if !(exponent.eq_ignore_ascii_case("e+") || exponent.eq_ignore_ascii_case("e-")) {
        return None;
    }
    let (integer, decimals) = first.split_once('.').unwrap_or((first, ""));
    Some(NumberElement {
        element: format!(
            r#"<number:scientific-number number:decimal-places="{}" number:min-decimal-places="{}" number:min-integer-digits="{}" number:min-exponent-digits="{}"/>"#,
            places(decimals),
            zeros(decimals),
            zeros(integer).max(1),
            power.len()
        ),
        consumed: 3,
    })
}

/// A fraction: # ?/?, # ??/??, # ?/8, ?/?.
fn fraction_element(tokens: &[Token]) -> Option<NumberElement> {
    let slash = tokens
        .iter()
        .position(|token| matches!(token, Token::Literal(text) if text.starts_with('/')))?;
    let numerator = digits_of(tokens.get(slash.checked_sub(1)?))?;
    let fixed = literal_of(tokens.get(slash))
        .map(|text| text[1..].trim().to_owned())
        .filter(|text| !text.is_empty() && text.chars().all(|c| c.is_ascii_digit()));
    let denominator = match (&fixed, tokens.get(slash + 1)) {
        (Some(value), _) => format!(r#" number:denominator-value="{value}""#),
        (None, Some(Token::Digits(digits))) => {
            format!(r#" number:min-denominator-digits="{}""#, digits.len())
        }
        (None, _) => r#" number:min-denominator-digits="1""#.to_owned(),
    };
    let integer = (slash >= 3)
        .then(|| digits_of(tokens.first()))
        .flatten()
        .map_or(0, zeros);
    Some(NumberElement {
        element: format!(
            r#"<number:fraction number:min-integer-digits="{integer}" number:min-numerator-digits="{}"{denominator}/>"#,
            numerator.len()
        ),
        consumed: if fixed.is_some() {
            slash + 1
        } else {
            slash + 2
        },
    })
}

/// A number, its digit runs joined, the text between them embedded where it stands:
/// `"Tel. "000-0000` puts the `-` before the last four digits.
fn plain_element(tokens: &[Token], span: usize) -> NumberElement {
    let mut digits = String::new();
    let mut embedded: Vec<(String, usize)> = Vec::new();
    let mut between = Vec::new();
    for token in &tokens[..span] {
        match token {
            Token::Digits(run) => {
                for text in between.drain(..) {
                    embedded.push((text, digits.len()));
                }
                digits.push_str(run);
            }
            Token::Literal(text) | Token::Currency(text, _) => between.push(text.clone()),
            Token::Date(_) => {}
        }
    }
    let (integer, decimals) = digits.split_once('.').unwrap_or((&digits, ""));
    let grouping = integer.contains(',');
    let mut element = format!(
        r#"<number:number number:decimal-places="{}" number:min-decimal-places="{}" number:min-integer-digits="{}"{}"#,
        places(decimals),
        zeros(decimals),
        zeros(integer),
        if grouping {
            r#" number:grouping="true""#
        } else {
            ""
        }
    );
    let texts: Vec<(String, usize)> = embedded
        .into_iter()
        .filter(|(_, at)| *at < integer.len())
        .map(|(text, at)| (text, places(&integer[at..])))
        .collect();
    if texts.is_empty() {
        element.push_str("/>");
    } else {
        element.push('>');
        for (text, position) in texts {
            let _ = write!(
                element,
                r#"<number:embedded-text number:position="{position}">{}</number:embedded-text>"#,
                escape(&text)
            );
        }
        element.push_str("</number:number>");
    }
    NumberElement {
        element,
        consumed: span,
    }
}

/// How many digit places a run of placeholders has.
fn places(run: &str) -> usize {
    run.chars()
        .filter(|character| matches!(character, '0' | '#' | '?'))
        .count()
}

/// How many of a run's places always show a digit.
fn zeros(run: &str) -> usize {
    run.chars().filter(|character| *character == '0').count()
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Token {
    /// A run of `0`, `#`, `?`, `,` and `.`.
    Digits(String),
    /// A run of a date or time letter, `dd`, `mmmm`, `yyyy`, `hh`, `ss`, or `AM/PM`; an
    /// elapsed time in brackets, `[h]`, keeps them.
    Date(String),
    Literal(String),
    /// A currency symbol with the Windows locale it is for, `[$€-410]`.
    Currency(String, Option<String>),
}

/// The language and country of the Windows locales currency codes name most, as
/// `number:language` and `number:country` write them; the core's reader maps them back.
const CURRENCY_LOCALES: [(&str, &str, &str); 9] = [
    ("410", "it", "IT"),
    ("810", "it", "CH"),
    ("409", "en", "US"),
    ("809", "en", "GB"),
    ("407", "de", "DE"),
    ("40C", "fr", "FR"),
    ("C0A", "es", "ES"),
    ("413", "nl", "NL"),
    ("816", "pt", "PT"),
];

/// A `number:currency-symbol` for a symbol and the locale it was written for.
fn currency_symbol(symbol: &str, locale: Option<&str>) -> String {
    let language = locale.and_then(|code| {
        CURRENCY_LOCALES
            .iter()
            .find(|(lcid, ..)| lcid.eq_ignore_ascii_case(code))
    });
    match language {
        Some((_, language, country)) => format!(
            r#"<number:currency-symbol number:language="{language}" number:country="{country}">{}</number:currency-symbol>"#,
            escape(symbol)
        ),
        None => format!(
            "<number:currency-symbol>{}</number:currency-symbol>",
            escape(symbol)
        ),
    }
}

/// The markup of a token outside the number: its text, or its currency symbol.
fn text_markup(token: &Token) -> String {
    match token {
        Token::Literal(text) => format!("<number:text>{}</number:text>", escape(text)),
        Token::Currency(symbol, locale) => currency_symbol(symbol, locale.as_deref()),
        _ => String::new(),
    }
}

fn tokenize(section: &str) -> Vec<Token> {
    if section.trim().eq_ignore_ascii_case("general") || section.contains('@') {
        return Vec::new();
    }
    let characters: Vec<char> = section.chars().collect();
    let mut tokens = Vec::new();
    let mut literal = String::new();
    let mut index = 0;
    let flush = |literal: &mut String, tokens: &mut Vec<Token>| {
        if !literal.is_empty() {
            tokens.push(Token::Literal(std::mem::take(literal)));
        }
    };
    while index < characters.len() {
        let character = characters[index];
        match character {
            '"' => {
                index += 1;
                while index < characters.len() && characters[index] != '"' {
                    literal.push(characters[index]);
                    index += 1;
                }
                index += 1;
            }
            '\\' => {
                if let Some(next) = characters.get(index + 1) {
                    literal.push(*next);
                }
                index += 2;
            }
            '[' => {
                let start = index + 1;
                while index < characters.len() && characters[index] != ']' {
                    index += 1;
                }
                let content: String = characters[start.min(index)..index].iter().collect();
                index += 1;
                if let Some(token) = bracket_token(&content) {
                    flush(&mut literal, &mut tokens);
                    tokens.push(token);
                }
            }
            '_' | '*' => index += 2,
            '0' | '#' | '?' | ',' | '.' => {
                flush(&mut literal, &mut tokens);
                let start = index;
                while index < characters.len()
                    && matches!(characters[index], '0' | '#' | '?' | ',' | '.')
                {
                    index += 1;
                }
                tokens.push(Token::Digits(characters[start..index].iter().collect()));
            }
            letter if "dDmMyYhHsS".contains(letter) => {
                flush(&mut literal, &mut tokens);
                let start = index;
                let lower = letter.to_ascii_lowercase();
                while index < characters.len() && characters[index].to_ascii_lowercase() == lower {
                    index += 1;
                }
                tokens.push(Token::Date(
                    characters[start..index]
                        .iter()
                        .collect::<String>()
                        .to_ascii_lowercase(),
                ));
            }
            'A' | 'a'
                if characters[index..]
                    .iter()
                    .take(5)
                    .collect::<String>()
                    .eq_ignore_ascii_case("am/pm") =>
            {
                flush(&mut literal, &mut tokens);
                tokens.push(Token::Date("am/pm".to_owned()));
                index += 5;
            }
            other => {
                literal.push(other);
                index += 1;
            }
        }
    }
    flush(&mut literal, &mut tokens);
    tokens
}

/// What a part of a code in brackets shows: an elapsed time, `[h]`, which counts past 24
/// hours, or a currency with its locale, `[$€-410]`; a colour, a condition or a locale alone
/// shows nothing.
fn bracket_token(content: &str) -> Option<Token> {
    let lower = content.to_ascii_lowercase();
    let first = lower.chars().next()?;
    if matches!(first, 'h' | 'm' | 's') && lower.chars().all(|letter| letter == first) {
        return Some(Token::Date(format!("[{lower}]")));
    }
    let currency = content.strip_prefix('$')?;
    let (symbol, locale) = currency
        .split_once('-')
        .map_or((currency, None), |(symbol, locale)| (symbol, Some(locale)));
    (!symbol.is_empty()).then(|| Token::Currency(symbol.to_owned(), locale.map(str::to_owned)))
}

/// A date style from the tokens of a code; `m` is the month, or the minutes right after an hour
/// or before a second.
fn date_style(name: &str, tokens: &[Token], maps: &str) -> String {
    // An elapsed time, `[h]:mm`, is a time style that does not wrap at 24 hours.
    let elapsed = tokens
        .iter()
        .any(|token| matches!(token, Token::Date(letters) if letters.starts_with('[')));
    let (kind, overflow) = if elapsed {
        ("time-style", r#" number:truncate-on-overflow="false""#)
    } else {
        ("date-style", "")
    };
    let mut markup = format!(r#"<number:{kind} style:name="{name}"{overflow}>"#);
    for (position, token) in tokens.iter().enumerate() {
        match token {
            Token::Date(letters) => {
                let bracketed = letters.starts_with('[');
                let letters = letters.trim_start_matches('[').trim_end_matches(']');
                let length = letters.len();
                let after_hour = tokens[..position]
                    .iter()
                    .rev()
                    .find_map(|token| match token {
                        Token::Date(letters) => {
                            Some(letters.trim_start_matches('[').starts_with('h'))
                        }
                        _ => None,
                    })
                    .unwrap_or(false);
                let before_second = tokens[position + 1..]
                    .iter()
                    .find_map(|token| match token {
                        Token::Date(letters) => {
                            Some(letters.trim_start_matches('[').starts_with('s'))
                        }
                        _ => None,
                    })
                    .unwrap_or(false);
                let style = if length >= 2 { "long" } else { "short" };
                let element = match letters.chars().next().unwrap_or('d') {
                    'd' if length >= 4 => r#"<number:day-of-week number:style="long"/>"#.to_owned(),
                    'd' if length == 3 => "<number:day-of-week/>".to_owned(),
                    'd' => format!(r#"<number:day number:style="{style}"/>"#),
                    'm' if bracketed || after_hour || before_second => {
                        format!(r#"<number:minutes number:style="{style}"/>"#)
                    }
                    'm' if length >= 4 => {
                        r#"<number:month number:style="long" number:textual="true"/>"#.to_owned()
                    }
                    'm' if length == 3 => r#"<number:month number:textual="true"/>"#.to_owned(),
                    'm' => format!(r#"<number:month number:style="{style}"/>"#),
                    'y' if length >= 3 => r#"<number:year number:style="long"/>"#.to_owned(),
                    'y' => "<number:year/>".to_owned(),
                    'h' => format!(r#"<number:hours number:style="{style}"/>"#),
                    's' => format!(r#"<number:seconds number:style="{style}"/>"#),
                    _ => "<number:am-pm/>".to_owned(),
                };
                markup.push_str(&element);
            }
            Token::Literal(text) => {
                let _ = write!(markup, "<number:text>{}</number:text>", escape(text));
            }
            Token::Digits(digits) | Token::Currency(digits, _) => {
                let _ = write!(markup, "<number:text>{}</number:text>", escape(digits));
            }
        }
    }
    let _ = write!(markup, "{maps}</number:{kind}>");
    markup
}

#[cfg(test)]
mod tests;
