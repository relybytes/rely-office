// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! The `Styles` of an Excel 2003 XML workbook: each `Style` lists only what it changes from its
//! `ss:Parent`, or from the `Default` style, and resolves into the [`CellStyle`] an xlsx gives.

use std::collections::HashMap;

use quick_xml::events::BytesStart;

use super::attribute;
use crate::document::{Border, BorderStyle, VerticalAlignment};
use crate::sheet_styles::{CellBorders, CellStyle, HorizontalAlignment, MAX_INDENT};

/// The most styles kept; Excel's own limit is 64,000.
pub(super) const MAX_STYLES: usize = 65_536;
/// How deep a chain of parents is followed; a longer one, or a loop, stops there.
const MAX_PARENTS: usize = 32;
/// The style every other one starts from.
pub(super) const DEFAULT_STYLE: &str = "Default";

/// What one `Style` element sets; unset fields come from its parent.
#[derive(Debug, Clone, Default)]
#[expect(
    clippy::option_option,
    reason = "a style can leave a look to its parent, or set it to none: no fill, no colour"
)]
pub(super) struct StyleChanges {
    parent: Option<String>,
    family: Option<String>,
    size_tenths: Option<u32>,
    colour: Option<Option<String>>,
    bold: Option<bool>,
    italic: Option<bool>,
    underline: Option<bool>,
    strike: Option<bool>,
    fill: Option<Option<String>>,
    borders: Option<CellBorders>,
    horizontal: Option<Option<HorizontalAlignment>>,
    vertical: Option<Option<VerticalAlignment>>,
    wrap: Option<bool>,
    indent: Option<u8>,
    number_format: Option<Option<String>>,
}

impl StyleChanges {
    pub(super) fn new(element: &BytesStart<'_>) -> Self {
        Self {
            parent: attribute(element, "Parent"),
            ..Self::default()
        }
    }

    /// Take in one child of a `Style`: `Font`, `Interior`, `Alignment`, `NumberFormat`, or a
    /// `Border` inside its `Borders`.
    pub(super) fn read(&mut self, name: &str, element: &BytesStart<'_>) {
        match name {
            "Font" => {
                if let Some(family) = attribute(element, "FontName") {
                    self.family = Some(family);
                }
                if let Some(size) = attribute(element, "Size").and_then(|size| points(&size)) {
                    self.size_tenths = Some(tenths(size));
                }
                if let Some(colour) = attribute(element, "Color") {
                    self.colour = Some(hex_colour(&colour));
                }
                self.bold = attribute(element, "Bold")
                    .map(|value| flag(&value))
                    .or(self.bold);
                self.italic = attribute(element, "Italic")
                    .map(|value| flag(&value))
                    .or(self.italic);
                self.strike = attribute(element, "StrikeThrough")
                    .map(|value| flag(&value))
                    .or(self.strike);
                self.underline = attribute(element, "Underline")
                    .map(|value| value != "None")
                    .or(self.underline);
            }
            "Interior" => {
                let pattern = attribute(element, "Pattern");
                let colour = attribute(element, "Color").and_then(|colour| hex_colour(&colour));
                // Excel draws an interior only with a pattern; a solid one is its colour.
                self.fill = Some(match pattern.as_deref() {
                    None | Some("None") => None,
                    Some(_) => colour,
                });
            }
            "Alignment" => {
                if let Some(horizontal) = attribute(element, "Horizontal") {
                    self.horizontal = Some(match horizontal.as_str() {
                        "Left" => Some(HorizontalAlignment::Left),
                        "Center" | "CenterAcrossSelection" => Some(HorizontalAlignment::Center),
                        "Right" => Some(HorizontalAlignment::Right),
                        "Justify" | "Distributed" | "JustifyDistributed" => {
                            Some(HorizontalAlignment::Justify)
                        }
                        _ => None,
                    });
                }
                if let Some(vertical) = attribute(element, "Vertical") {
                    self.vertical = Some(match vertical.as_str() {
                        "Top" => Some(VerticalAlignment::Top),
                        "Center" | "Justify" | "Distributed" => Some(VerticalAlignment::Center),
                        "Bottom" => Some(VerticalAlignment::Bottom),
                        _ => None,
                    });
                }
                if let Some(wrap) = attribute(element, "WrapText") {
                    self.wrap = Some(flag(&wrap));
                }
                if let Some(indent) = attribute(element, "Indent") {
                    self.indent = Some(
                        indent
                            .trim()
                            .parse::<u32>()
                            .map_or(0, |indent| u8::try_from(indent).unwrap_or(MAX_INDENT))
                            .min(MAX_INDENT),
                    );
                }
            }
            "NumberFormat" => {
                self.number_format = Some(
                    attribute(element, "Format")
                        .and_then(|format| number_format_code(&format).map(str::to_owned)),
                );
            }
            "Borders" => {
                self.borders = Some(CellBorders::default());
            }
            "Border" => {
                let borders = self.borders.get_or_insert_with(CellBorders::default);
                let edge = match attribute(element, "Position").as_deref() {
                    Some("Top") => &mut borders.top,
                    Some("Right") => &mut borders.right,
                    Some("Bottom") => &mut borders.bottom,
                    Some("Left") => &mut borders.left,
                    _ => return,
                };
                *edge = border(element);
            }
            _ => {}
        }
    }
}

/// The resolved looks of a workbook's styles, by the index a [`crate::SheetLayout`] gives
/// them: 0 is the `Default` style, then each style in the order the file first names it.
#[derive(Debug, Default)]
pub(super) struct StyleIds {
    index: HashMap<String, u32>,
    order: Vec<String>,
}

impl StyleIds {
    /// The index of a style id, given on first sight; `None` past [`MAX_STYLES`].
    pub(super) fn index_of(&mut self, id: &str) -> Option<u32> {
        if id == DEFAULT_STYLE {
            return Some(0);
        }
        if let Some(index) = self.index.get(id) {
            return Some(*index);
        }
        if self.order.len() + 1 >= MAX_STYLES {
            return None;
        }
        let index = u32::try_from(self.order.len() + 1).ok()?;
        self.order.push(id.to_owned());
        self.index.insert(id.to_owned(), index);
        Some(index)
    }

    /// Each style id resolved through its parents, the `Default` style first; an id no `Style`
    /// defines looks like the `Default` one.
    pub(super) fn resolve(&self, changes: &HashMap<String, StyleChanges>) -> Vec<CellStyle> {
        let mut styles = Vec::with_capacity(self.order.len() + 1);
        styles.push(resolved(DEFAULT_STYLE, changes, 0));
        for id in &self.order {
            styles.push(resolved(id, changes, 0));
        }
        styles
    }
}

/// A style with the changes of its ancestors applied, oldest first.
fn resolved(id: &str, changes: &HashMap<String, StyleChanges>, depth: usize) -> CellStyle {
    let own = changes.get(id);
    let mut style = if depth >= MAX_PARENTS {
        CellStyle::default()
    } else {
        match own.and_then(|own| own.parent.as_deref()) {
            Some(parent) if parent != id => resolved(parent, changes, depth + 1),
            _ if id != DEFAULT_STYLE => resolved(DEFAULT_STYLE, changes, depth + 1),
            _ => CellStyle::default(),
        }
    };
    if let Some(own) = own {
        apply(&mut style, own);
    }
    style
}

fn apply(style: &mut CellStyle, changes: &StyleChanges) {
    if let Some(family) = &changes.family {
        style.font.family = Some(family.clone());
    }
    if let Some(size) = changes.size_tenths {
        style.font.size_tenths = Some(size);
    }
    if let Some(colour) = &changes.colour {
        style.font.colour.clone_from(colour);
    }
    style.font.bold = changes.bold.unwrap_or(style.font.bold);
    style.font.italic = changes.italic.unwrap_or(style.font.italic);
    style.font.underline = changes.underline.unwrap_or(style.font.underline);
    style.font.strike = changes.strike.unwrap_or(style.font.strike);
    if let Some(fill) = &changes.fill {
        style.fill.clone_from(fill);
    }
    if let Some(borders) = &changes.borders {
        style.borders = borders.clone();
    }
    if let Some(horizontal) = changes.horizontal {
        style.horizontal = horizontal;
    }
    if let Some(vertical) = changes.vertical {
        style.vertical = vertical;
    }
    style.wrap = changes.wrap.unwrap_or(style.wrap);
    style.indent = changes.indent.unwrap_or(style.indent);
    if let Some(code) = &changes.number_format {
        style.number_format.clone_from(code);
    }
}

/// One `Border`: its line and weight (0 hairline, 1 thin, 2 medium, 3 thick) and its colour.
fn border(element: &BytesStart<'_>) -> Option<Border> {
    let line = attribute(element, "LineStyle").unwrap_or_else(|| "Continuous".to_owned());
    let weight = attribute(element, "Weight")
        .and_then(|weight| weight.trim().parse::<u32>().ok())
        .unwrap_or(1);
    let style = match line.as_str() {
        "None" => return None,
        "Double" => BorderStyle::Double,
        "Dot" => BorderStyle::Dotted,
        "Dash" | "DashDot" | "DashDotDot" | "SlantDashDot" => BorderStyle::Dashed,
        _ if weight == 0 => BorderStyle::Dotted,
        _ => BorderStyle::Single,
    };
    let width_eighths = match (style, weight) {
        (BorderStyle::Double, _) | (_, 2) => 8,
        (_, 0) => 2,
        (_, 1) => 4,
        _ => 12,
    };
    Some(Border {
        style,
        width_eighths,
        colour: attribute(element, "Color")
            .and_then(|colour| hex_colour(&colour))
            .filter(|colour| colour != "000000"),
    })
}

/// The format code of a `NumberFormat`: Excel's named formats as the codes they stand for,
/// any other text as the code it is; `None` for General.
pub(super) fn number_format_code(format: &str) -> Option<&str> {
    let code = match format {
        "" | "General" | "General Number" => return None,
        "General Date" => "m/d/yyyy h:mm",
        "Short Date" => "m/d/yyyy",
        "Medium Date" => "d-mmm-yy",
        "Long Date" => "dddd, mmmm d, yyyy",
        "Short Time" => "h:mm",
        "Medium Time" => "h:mm AM/PM",
        "Long Time" => "h:mm:ss AM/PM",
        "Fixed" => "0.00",
        "Standard" => "#,##0.00",
        "Percent" => "0.00%",
        "Scientific" => "0.00E+00",
        "Currency" => "\"$\"#,##0.00_);[Red](\"$\"#,##0.00)",
        "Yes/No" => "\"Yes\";\"Yes\";\"No\"",
        "True/False" => "\"True\";\"True\";\"False\"",
        "On/Off" => "\"On\";\"On\";\"Off\"",
        other => other,
    };
    Some(code)
}

/// `RRGGBB` from `#RRGGBB`; `None` for `Automatic` or anything else.
pub(super) fn hex_colour(value: &str) -> Option<String> {
    let value = value.trim().strip_prefix('#')?;
    (value.len() == 6 && value.chars().all(|character| character.is_ascii_hexdigit()))
        .then(|| value.to_ascii_uppercase())
}

/// A length in points, finite and not negative.
pub(super) fn points(value: &str) -> Option<f64> {
    value
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|points| points.is_finite() && *points >= 0.0)
}

/// Points in tenths of a point, a font size, at most 409 points.
fn tenths(points: f64) -> u32 {
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "the size is clamped to Excel's largest font"
    )]
    let tenths = (points * 10.0).round().clamp(10.0, 4_090.0) as u32;
    tenths
}

/// A flag written `1` or `0`, as Excel writes them, or `true` and `false`.
pub(super) fn flag(value: &str) -> bool {
    matches!(value.trim(), "1" | "true" | "True" | "-1")
}
