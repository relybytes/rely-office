// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! The shared geometry of a board: where a connector attaches and how it runs, how the text of a
//! note, shape or text object breaks and how small it is set to fit, and how a freehand stroke is
//! simplified.
//!
//! The editor calls it through the WebAssembly runtime and the server's render and writes call it
//! natively, so every reader computes the same shapes. Text is measured with the advance widths
//! of the bundled Liberation fonts, with no kerning: a renderer draws each line this module gives
//! where it says, and never wraps text again on its own. Coordinates a route returns are rounded
//! to a hundredth of a unit, so the last bit of a sine never makes two runtimes disagree.

use super::font_metrics::{
    FaceMetrics, MONO_BOLD, MONO_REGULAR, SANS_BOLD, SANS_BOLD_ITALIC, SANS_ITALIC, SANS_REGULAR,
    SERIF_BOLD, SERIF_BOLD_ITALIC, SERIF_ITALIC, SERIF_REGULAR,
};
use super::limits::{MAX_COORDINATE, MAX_FONT_SIZE, MAX_INK_POINTS, MIN_FONT_SIZE};
use super::model::{
    Anchor, Board, BoardObject, Bounds, Endpoint, FontFamily, ObjectKind, Point, Route,
    ShapeGeometry, TextAlign,
};

/// A line is this many times its font size tall.
pub const LINE_HEIGHT: f64 = 1.25;
/// The space between a note's edge and its text, in board units.
pub const NOTE_PADDING: f64 = 12.0;
/// The space between a shape's text area and its text, in board units.
pub const SHAPE_PADDING: f64 = 6.0;
/// The steps a fitted font size takes, in board units.
pub const FONT_SIZE_STEP: f64 = 0.25;
/// How far a connector leaves an anchor straight before it turns, in board units.
pub const CONNECTOR_STUB: f64 = 24.0;
/// The font size of a connector's label, in board units.
pub const CONNECTOR_LABEL_FONT_SIZE: f64 = 14.0;
/// The font size of a frame's title, in board units.
pub const FRAME_TITLE_FONT_SIZE: f64 = 16.0;
/// The gap between a frame's title and its top edge, in board units.
pub const FRAME_TITLE_GAP: f64 = 6.0;
/// How far a simplified stroke may stray from the drawn one, in board units, at first.
pub const INK_TOLERANCE: f64 = 0.5;

/// The family and face a text is set in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TextStyle {
    pub family: FontFamily,
    pub bold: bool,
    pub italic: bool,
}

impl TextStyle {
    /// The face of notes, shapes, labels: sans, regular.
    pub const PLAIN: Self = Self {
        family: FontFamily::Sans,
        bold: false,
        italic: false,
    };

    /// The CSS family a browser sets this style in, with the bundled font first.
    #[must_use]
    pub fn css_family(self) -> &'static str {
        match self.family {
            FontFamily::Sans => "'Liberation Sans', Arial, sans-serif",
            FontFamily::Serif => "'Liberation Serif', 'Times New Roman', serif",
            FontFamily::Mono => "'Liberation Mono', 'Courier New', monospace",
        }
    }

    /// The name of the bundled family.
    #[must_use]
    pub fn font_name(self) -> &'static str {
        match self.family {
            FontFamily::Sans => "Liberation Sans",
            FontFamily::Serif => "Liberation Serif",
            FontFamily::Mono => "Liberation Mono",
        }
    }

    fn face(self) -> &'static FaceMetrics {
        match (self.family, self.bold, self.italic) {
            (FontFamily::Sans, false, false) => &SANS_REGULAR,
            (FontFamily::Sans, true, false) => &SANS_BOLD,
            (FontFamily::Sans, false, true) => &SANS_ITALIC,
            (FontFamily::Sans, true, true) => &SANS_BOLD_ITALIC,
            (FontFamily::Serif, false, false) => &SERIF_REGULAR,
            (FontFamily::Serif, true, false) => &SERIF_BOLD,
            (FontFamily::Serif, false, true) => &SERIF_ITALIC,
            (FontFamily::Serif, true, true) => &SERIF_BOLD_ITALIC,
            (FontFamily::Mono, false, _) => &MONO_REGULAR,
            (FontFamily::Mono, true, _) => &MONO_BOLD,
        }
    }
}

/// How a text sits in its area from top to bottom.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VerticalAlign {
    Top,
    Middle,
}

/// One line of a laid out text, in the object's own units: from its top left corner, before
/// rotation.
#[derive(Debug, Clone, PartialEq)]
pub struct TextLine {
    pub text: String,
    /// The left end of the line.
    pub x: f64,
    /// The top of the line's box.
    pub y: f64,
    /// Where the glyphs sit, `y` plus the line's ascent.
    pub baseline: f64,
    pub width: f64,
}

/// A text broken into lines and set at the size that fits its area.
#[derive(Debug, Clone, PartialEq)]
pub struct TextLayout {
    pub style: TextStyle,
    /// The size every line is set at: the object's own size, or smaller to fit.
    pub font_size: f64,
    pub line_height: f64,
    pub lines: Vec<TextLine>,
    /// The text does not fit even at the smallest step: it runs past its area.
    pub overflows: bool,
}

/// The advance of `character` at `font_size`.
fn advance(face: &FaceMetrics, character: char, font_size: f64) -> f64 {
    let units = match character {
        '\t' => return 4.0 * advance(face, ' ', font_size),
        _ => u16::try_from(u32::from(character))
            .ok()
            .and_then(|code| {
                face.advances
                    .binary_search_by_key(&code, |&(point, _)| point)
                    .ok()
                    .map(|index| face.advances[index].1)
            })
            .unwrap_or_else(|| {
                // Wide scripts and emoji take a full em, everything else a typical letter.
                if u32::from(character) >= 0x2E80 {
                    face.units_per_em
                } else {
                    face.fallback
                }
            }),
    };
    f64::from(units) * font_size / f64::from(face.units_per_em)
}

/// The width of `text` set in `style` at `font_size`, with no kerning.
#[must_use]
pub fn measure_text(text: &str, style: TextStyle, font_size: f64) -> f64 {
    let face = style.face();
    text.chars()
        .map(|character| advance(face, character, font_size))
        .sum()
}

/// Breaks `text` into lines no wider than `max_width`: at every line break, then before a word
/// that would not fit, then inside a word wider than the line. Spaces at the end of a line do not
/// count towards its width and are dropped.
#[must_use]
pub fn break_lines(text: &str, style: TextStyle, font_size: f64, max_width: f64) -> Vec<String> {
    let face = style.face();
    let mut lines = Vec::new();
    for paragraph in text.split('\n') {
        let mut line = String::new();
        // The width of `line`, its trailing spaces included.
        let mut width = 0.0;
        for word in words(paragraph) {
            let word_ink: f64 = word
                .trim_end_matches([' ', '\t'])
                .chars()
                .map(|character| advance(face, character, font_size))
                .sum();
            let word_width: f64 = word
                .chars()
                .map(|character| advance(face, character, font_size))
                .sum();
            if !line.is_empty() && width + word_ink > max_width {
                lines.push(line.trim_end_matches([' ', '\t']).to_owned());
                line = String::new();
                width = 0.0;
            }
            if line.is_empty() && word_ink > max_width {
                // A word wider than the line breaks between its characters.
                for character in word.chars() {
                    let step = advance(face, character, font_size);
                    let blank = character == ' ' || character == '\t';
                    if !line.is_empty() && !blank && width + step > max_width {
                        lines.push(line.trim_end_matches([' ', '\t']).to_owned());
                        line = String::new();
                        width = 0.0;
                    }
                    line.push(character);
                    width += step;
                }
                continue;
            }
            line.push_str(word);
            width += word_width;
        }
        lines.push(line.trim_end_matches([' ', '\t']).to_owned());
    }
    lines
}

/// The words of a paragraph, each with the spaces after it; a hyphen ends a word too.
fn words(paragraph: &str) -> Vec<&str> {
    let mut words = Vec::new();
    let mut start = 0;
    let mut in_space = false;
    for (index, character) in paragraph.char_indices() {
        let blank = character == ' ' || character == '\t';
        if in_space && !blank {
            words.push(&paragraph[start..index]);
            start = index;
        }
        in_space = blank;
        if character == '-' {
            let end = index + character.len_utf8();
            if !paragraph[end..].starts_with([' ', '\t']) && end < paragraph.len() {
                words.push(&paragraph[start..end]);
                start = end;
            }
        }
    }
    if start < paragraph.len() {
        words.push(&paragraph[start..]);
    }
    words
}

/// Lays `text` out in `area` (in the object's own units) at `font_size`, or at the largest step
/// below it that fits both the width and the height.
#[must_use]
pub fn fit_text(
    text: &str,
    style: TextStyle,
    font_size: f64,
    area: Bounds,
    align: TextAlign,
    vertical: VerticalAlign,
) -> TextLayout {
    let largest = font_size.clamp(MIN_FONT_SIZE, MAX_FONT_SIZE);
    let fits = |size: f64| -> Option<Vec<String>> {
        let lines = break_lines(text, style, size, area.width);
        let tall = count(lines.len()) * size * LINE_HEIGHT;
        let wide = lines
            .iter()
            .all(|line| measure_text(line, style, size) <= area.width + 1e-9);
        (wide && tall <= area.height + 1e-9).then_some(lines)
    };
    let (size, lines, overflows) = if let Some(lines) = fits(largest) {
        (largest, lines, false)
    } else {
        // The largest step that fits, by halving: fitting is monotonic in the size.
        let mut low = 1_u32; // in steps
        let mut high = steps(largest);
        let mut best = None;
        while low <= high {
            let middle = low + (high - low) / 2;
            let size = f64::from(middle) * FONT_SIZE_STEP;
            if let Some(lines) = fits(size) {
                best = Some((size, lines));
                low = middle + 1;
            } else {
                high = middle - 1;
            }
        }
        match best {
            Some((size, lines)) => (size, lines, false),
            None => (
                FONT_SIZE_STEP,
                break_lines(text, style, FONT_SIZE_STEP, area.width),
                true,
            ),
        }
    };
    place_lines(&lines, style, size, area, align, vertical, overflows)
}

/// Lays `text` out on one line per paragraph, with no wrapping and no fitting, its top left at
/// `origin`.
#[must_use]
pub fn single_lines(text: &str, style: TextStyle, font_size: f64, origin: Point) -> TextLayout {
    let lines: Vec<String> = text.split('\n').map(str::to_owned).collect();
    let width = lines
        .iter()
        .map(|line| measure_text(line, style, font_size))
        .fold(0.0, f64::max);
    let height = count(lines.len()) * font_size * LINE_HEIGHT;
    let area = Bounds {
        x: origin.x,
        y: origin.y,
        width,
        height,
    };
    place_lines(
        &lines,
        style,
        font_size,
        area,
        TextAlign::Left,
        VerticalAlign::Top,
        false,
    )
}

fn place_lines(
    lines: &[String],
    style: TextStyle,
    font_size: f64,
    area: Bounds,
    align: TextAlign,
    vertical: VerticalAlign,
    overflows: bool,
) -> TextLayout {
    let face = style.face();
    let line_height = font_size * LINE_HEIGHT;
    let em = f64::from(face.units_per_em);
    let ascent = f64::from(face.ascent) / em * font_size;
    let content = (f64::from(face.ascent) + f64::from(face.descent)) / em * font_size;
    let half_leading = (line_height - content) / 2.0;
    let total = count(lines.len()) * line_height;
    let top = match vertical {
        VerticalAlign::Top => area.y,
        VerticalAlign::Middle => area.y + (area.height - total) / 2.0,
    };
    let lines = lines
        .iter()
        .enumerate()
        .map(|(index, text)| {
            let width = measure_text(text, style, font_size);
            let x = match align {
                TextAlign::Left => area.x,
                TextAlign::Center => area.x + (area.width - width) / 2.0,
                TextAlign::Right => area.x + area.width - width,
            };
            let y = top + count(index) * line_height;
            TextLine {
                text: text.clone(),
                x,
                y,
                baseline: y + half_leading + ascent,
                width,
            }
        })
        .collect();
    TextLayout {
        style,
        font_size,
        line_height,
        lines,
        overflows,
    }
}

/// The area the text of a shape is set in, in the shape's own units: the largest rectangle its
/// outline holds, less [`SHAPE_PADDING`].
#[must_use]
pub fn shape_text_area(geometry: ShapeGeometry, width: f64, height: f64) -> Bounds {
    let (x, y, inner_width, inner_height) = match geometry {
        ShapeGeometry::Rectangle | ShapeGeometry::RoundedRectangle => (0.0, 0.0, width, height),
        ShapeGeometry::Ellipse => {
            let inset = (1.0 - std::f64::consts::FRAC_1_SQRT_2) / 2.0;
            (
                width * inset,
                height * inset,
                width * std::f64::consts::FRAC_1_SQRT_2,
                height * std::f64::consts::FRAC_1_SQRT_2,
            )
        }
        ShapeGeometry::Diamond => (width / 4.0, height / 4.0, width / 2.0, height / 2.0),
        ShapeGeometry::Triangle => (width / 4.0, height / 2.0, width / 2.0, height / 2.0),
    };
    inset(
        Bounds {
            x,
            y,
            width: inner_width,
            height: inner_height,
        },
        SHAPE_PADDING,
    )
}

fn inset(bounds: Bounds, by: f64) -> Bounds {
    let width = (bounds.width - 2.0 * by).max(1.0);
    let height = (bounds.height - 2.0 * by).max(1.0);
    Bounds {
        x: bounds.x + (bounds.width - width) / 2.0,
        y: bounds.y + (bounds.height - height) / 2.0,
        width,
        height,
    }
}

/// The text of a note, a shape or a text object, laid out in the object's own units: a note's
/// text fitted inside its padding and centred from top to bottom, a shape's inside its outline,
/// a text object's from its top. Other objects have no such text.
#[must_use]
pub fn object_text_layout(kind: &ObjectKind) -> Option<TextLayout> {
    match kind {
        ObjectKind::Note {
            bounds,
            text,
            font_size,
            text_align,
            ..
        } => Some(fit_text(
            text,
            TextStyle::PLAIN,
            *font_size,
            inset(local(*bounds), NOTE_PADDING),
            *text_align,
            VerticalAlign::Middle,
        )),
        ObjectKind::Shape {
            bounds,
            geometry,
            text,
            font_size,
            ..
        } => Some(fit_text(
            text,
            TextStyle::PLAIN,
            *font_size,
            shape_text_area(*geometry, bounds.width, bounds.height),
            TextAlign::Center,
            VerticalAlign::Middle,
        )),
        ObjectKind::Text {
            bounds,
            text,
            font_family,
            font_size,
            bold,
            italic,
            ..
        } => Some(fit_text(
            text,
            TextStyle {
                family: *font_family,
                bold: *bold,
                italic: *italic,
            },
            *font_size,
            local(*bounds),
            TextAlign::Left,
            VerticalAlign::Top,
        )),
        _ => None,
    }
}

/// How tall a text object of `width` must be to hold `text` at `font_size` with no shrinking:
/// what the editor sets a text object's height to while it is typed into.
#[must_use]
pub fn text_height(text: &str, style: TextStyle, font_size: f64, width: f64) -> f64 {
    let lines = break_lines(text, style, font_size, width);
    (count(lines.len()) * font_size * LINE_HEIGHT).max(1.0)
}

/// A connector's label, on one line per paragraph, centred on the middle of its route.
#[must_use]
pub fn connector_label_layout(label: &str, route: Route, points: &[Point]) -> Option<TextLayout> {
    if label.trim().is_empty() {
        return None;
    }
    let middle = route_middle(route, points)?;
    let mut layout = single_lines(label, TextStyle::PLAIN, CONNECTOR_LABEL_FONT_SIZE, middle);
    let width = layout
        .lines
        .iter()
        .map(|line| line.width)
        .fold(0.0, f64::max);
    let height = count(layout.lines.len()) * layout.line_height;
    for line in &mut layout.lines {
        line.x += (width - line.width) / 2.0 - width / 2.0;
        line.y -= height / 2.0;
        line.baseline -= height / 2.0;
    }
    Some(layout)
}

/// A frame's title, on one line, its bottom [`FRAME_TITLE_GAP`] above the frame's top left
/// corner, in board units.
#[must_use]
pub fn frame_title_layout(title: &str, bounds: Bounds) -> Option<TextLayout> {
    if title.trim().is_empty() {
        return None;
    }
    let style = TextStyle {
        family: FontFamily::Sans,
        bold: true,
        italic: false,
    };
    let single = title.replace('\n', " ");
    let height = FRAME_TITLE_FONT_SIZE * LINE_HEIGHT;
    Some(single_lines(
        &single,
        style,
        FRAME_TITLE_FONT_SIZE,
        Point {
            x: bounds.x,
            y: bounds.y - FRAME_TITLE_GAP - height,
        },
    ))
}

/// The point halfway along a route: along its length for a straight or elbow route, the middle of
/// the curve for a curved one.
#[must_use]
pub fn route_middle(route: Route, points: &[Point]) -> Option<Point> {
    match (route, points) {
        (_, []) => None,
        (_, [only]) => Some(*only),
        (Route::Curved, [start, first, second, end]) => {
            Some(cubic_at(*start, *first, *second, *end, 0.5))
        }
        _ => {
            let total: f64 = points
                .windows(2)
                .map(|pair| distance(pair[0], pair[1]))
                .sum();
            let mut left = total / 2.0;
            for pair in points.windows(2) {
                let length = distance(pair[0], pair[1]);
                if length >= left && length > 0.0 {
                    let share = left / length;
                    return Some(Point {
                        x: pair[0].x + (pair[1].x - pair[0].x) * share,
                        y: pair[0].y + (pair[1].y - pair[0].y) * share,
                    });
                }
                left -= length;
            }
            points.last().copied()
        }
    }
}

fn cubic_at(start: Point, first: Point, second: Point, end: Point, share: f64) -> Point {
    let rest = 1.0 - share;
    let weights = [
        rest * rest * rest,
        3.0 * rest * rest * share,
        3.0 * rest * share * share,
        share * share * share,
    ];
    let controls = [start, first, second, end];
    let mut point = Point { x: 0.0, y: 0.0 };
    for (weight, control) in weights.into_iter().zip(controls) {
        point.x += weight * control.x;
        point.y += weight * control.y;
    }
    point
}

fn distance(a: Point, b: Point) -> f64 {
    (b.x - a.x).hypot(b.y - a.y)
}

fn local(bounds: Bounds) -> Bounds {
    Bounds {
        x: 0.0,
        y: 0.0,
        width: bounds.width,
        height: bounds.height,
    }
}

/// The rotation of an object in degrees, 0 for one that does not rotate.
#[must_use]
pub fn object_rotation(kind: &ObjectKind) -> f64 {
    match kind {
        ObjectKind::Note { rotation, .. }
        | ObjectKind::Shape { rotation, .. }
        | ObjectKind::Text { rotation, .. }
        | ObjectKind::Image { rotation, .. } => *rotation,
        _ => 0.0,
    }
}

/// `offset` from an object's centre turned by `rotation` degrees clockwise.
fn turn(offset: Point, rotation: f64) -> Point {
    if rotation == 0.0 {
        return offset;
    }
    let (sine, cosine) = rotation.to_radians().sin_cos();
    Point {
        x: offset.x * cosine - offset.y * sine,
        y: offset.x * sine + offset.y * cosine,
    }
}

fn centre(bounds: Bounds) -> Point {
    Point {
        x: bounds.x + bounds.width / 2.0,
        y: bounds.y + bounds.height / 2.0,
    }
}

/// Where `anchor` of an object of `bounds` turned by `rotation` degrees lies, in board units.
#[must_use]
pub fn anchor_point(bounds: Bounds, rotation: f64, anchor: Anchor) -> Point {
    let half_width = bounds.width / 2.0;
    let half_height = bounds.height / 2.0;
    let offset = match anchor {
        Anchor::Top => Point {
            x: 0.0,
            y: -half_height,
        },
        Anchor::Right => Point {
            x: half_width,
            y: 0.0,
        },
        Anchor::Bottom => Point {
            x: 0.0,
            y: half_height,
        },
        Anchor::Left => Point {
            x: -half_width,
            y: 0.0,
        },
        Anchor::Center => Point { x: 0.0, y: 0.0 },
    };
    let turned = turn(offset, rotation);
    let middle = centre(bounds);
    Point {
        x: middle.x + turned.x,
        y: middle.y + turned.y,
    }
}

/// The anchor of an object nearest to `point`, the centre left out: where a connector dropped on
/// the object snaps.
#[must_use]
pub fn nearest_anchor(bounds: Bounds, rotation: f64, point: Point) -> Anchor {
    [Anchor::Top, Anchor::Right, Anchor::Bottom, Anchor::Left]
        .into_iter()
        .min_by(|left, right| {
            distance(anchor_point(bounds, rotation, *left), point)
                .total_cmp(&distance(anchor_point(bounds, rotation, *right), point))
        })
        .unwrap_or(Anchor::Center)
}

/// One end of a route: a point, and the direction a connector leaves it in when it leaves an
/// object's side.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RouteEnd {
    pub point: Point,
    /// A unit vector out of the object, or none for a free point or a centre.
    pub direction: Option<Point>,
}

impl RouteEnd {
    /// A free end.
    #[must_use]
    pub fn free(point: Point) -> Self {
        Self {
            point,
            direction: None,
        }
    }
}

/// The end of a connector attached to `anchor` of an object, the other end's position given for
/// the centre anchor: a connector to the centre starts where the line towards the other end
/// leaves the object's outline.
#[must_use]
pub fn attached_end(bounds: Bounds, rotation: f64, anchor: Anchor, toward: Point) -> RouteEnd {
    let direction = match anchor {
        Anchor::Top => Some(Point { x: 0.0, y: -1.0 }),
        Anchor::Right => Some(Point { x: 1.0, y: 0.0 }),
        Anchor::Bottom => Some(Point { x: 0.0, y: 1.0 }),
        Anchor::Left => Some(Point { x: -1.0, y: 0.0 }),
        Anchor::Center => None,
    };
    if let Some(direction) = direction {
        return RouteEnd {
            point: anchor_point(bounds, rotation, anchor),
            direction: Some(turn(direction, rotation)),
        };
    }
    let middle = centre(bounds);
    // The other end in the object's own axes, then the outline along that line.
    let toward_local = turn(
        Point {
            x: toward.x - middle.x,
            y: toward.y - middle.y,
        },
        -rotation,
    );
    let half_width = bounds.width / 2.0;
    let half_height = bounds.height / 2.0;
    let scale_x = if toward_local.x == 0.0 {
        f64::INFINITY
    } else {
        half_width / toward_local.x.abs()
    };
    let scale_y = if toward_local.y == 0.0 {
        f64::INFINITY
    } else {
        half_height / toward_local.y.abs()
    };
    let scale = scale_x.min(scale_y);
    if !scale.is_finite() || scale >= 1.0 {
        // The other end is inside the object, or on its centre.
        return RouteEnd::free(middle);
    }
    let edge = turn(
        Point {
            x: toward_local.x * scale,
            y: toward_local.y * scale,
        },
        rotation,
    );
    RouteEnd::free(Point {
        x: middle.x + edge.x,
        y: middle.y + edge.y,
    })
}

/// The points of a connector between two ends: the ends for a straight route; the ends, a stub
/// out of each side and the turns between them for an elbow route; the ends and the two control
/// points of a cubic curve for a curved route.
#[must_use]
pub fn route_connector(start: RouteEnd, end: RouteEnd, route: Route) -> Vec<Point> {
    let points = match route {
        Route::Straight => vec![start.point, end.point],
        Route::Elbow => elbow(start, end),
        Route::Curved => {
            let reach = (distance(start.point, end.point) * 0.4).max(CONNECTOR_STUB);
            let control = |from: RouteEnd, to: Point| match from.direction {
                Some(direction) => Point {
                    x: from.point.x + direction.x * reach,
                    y: from.point.y + direction.y * reach,
                },
                None => Point {
                    x: from.point.x + (to.x - from.point.x) / 3.0,
                    y: from.point.y + (to.y - from.point.y) / 3.0,
                },
            };
            vec![
                start.point,
                control(start, end.point),
                control(end, start.point),
                end.point,
            ]
        }
    };
    points.into_iter().map(rounded).collect()
}

/// A point rounded to a hundredth of a unit and kept on the board.
fn rounded(point: Point) -> Point {
    let round = |value: f64| {
        let value = ((value * 100.0).round() / 100.0).clamp(-MAX_COORDINATE, MAX_COORDINATE);
        if value == 0.0 { 0.0 } else { value }
    };
    Point {
        x: round(point.x),
        y: round(point.y),
    }
}

fn elbow(start: RouteEnd, end: RouteEnd) -> Vec<Point> {
    // A direction snapped to the nearest axis: a turned object's side still leaves along one.
    let axis = |direction: Point| {
        if direction.x.abs() >= direction.y.abs() {
            Point {
                x: direction.x.signum(),
                y: 0.0,
            }
        } else {
            Point {
                x: 0.0,
                y: direction.y.signum(),
            }
        }
    };
    let stub = |end: RouteEnd| match end.direction {
        Some(direction) => {
            let direction = axis(direction);
            Point {
                x: end.point.x + direction.x * CONNECTOR_STUB,
                y: end.point.y + direction.y * CONNECTOR_STUB,
            }
        }
        None => end.point,
    };
    let from = stub(start);
    let to = stub(end);
    let across = (to.x - from.x).abs() >= (to.y - from.y).abs();
    let horizontal = |end: RouteEnd| {
        end.direction
            .map_or(across, |direction| axis(direction).x != 0.0)
    };
    let mut points = vec![start.point, from];
    match (horizontal(start), horizontal(end)) {
        (true, true) => {
            let middle = f64::midpoint(from.x, to.x);
            points.push(Point {
                x: middle,
                y: from.y,
            });
            points.push(Point { x: middle, y: to.y });
        }
        (false, false) => {
            let middle = f64::midpoint(from.y, to.y);
            points.push(Point {
                x: from.x,
                y: middle,
            });
            points.push(Point { x: to.x, y: middle });
        }
        (true, false) => points.push(Point { x: to.x, y: from.y }),
        (false, true) => points.push(Point { x: from.x, y: to.y }),
    }
    points.push(to);
    points.push(end.point);
    tidy(points)
}

/// Drops repeated points and the middle of three points in a line.
fn tidy(points: Vec<Point>) -> Vec<Point> {
    let mut kept: Vec<Point> = Vec::with_capacity(points.len());
    for point in points {
        if kept
            .last()
            .is_some_and(|last| (last.x - point.x).abs() < 1e-9 && (last.y - point.y).abs() < 1e-9)
        {
            continue;
        }
        if let [.., before, last] = kept.as_slice() {
            let cross =
                (last.x - before.x) * (point.y - last.y) - (last.y - before.y) * (point.x - last.x);
            let forward =
                (last.x - before.x) * (point.x - last.x) + (last.y - before.y) * (point.y - last.y);
            if cross.abs() < 1e-9 && forward >= 0.0 {
                kept.pop();
            }
        }
        kept.push(point);
    }
    kept
}

/// The position of a connector end on `board`: the anchor of the object it is attached to, or
/// its free point. `toward` is the other end, for the centre anchor. `None` when the object is
/// gone or has no bounds.
#[must_use]
pub fn endpoint_end(board: &Board, endpoint: &Endpoint, toward: Point) -> Option<RouteEnd> {
    match endpoint {
        Endpoint::Free(point) => Some(RouteEnd::free(*point)),
        Endpoint::Attached { object_id, anchor } => {
            let object = board
                .objects
                .iter()
                .find(|object| &object.id == object_id)?;
            let bounds = object.kind.bounds()?;
            Some(attached_end(
                bounds,
                object_rotation(&object.kind),
                *anchor,
                toward,
            ))
        }
    }
}

/// A rough position of a connector end, for the centre anchor of the other end: an object's
/// centre, or the free point.
fn reference(board: &Board, endpoint: &Endpoint) -> Option<Point> {
    match endpoint {
        Endpoint::Free(point) => Some(*point),
        Endpoint::Attached { object_id, anchor } => {
            let object = board
                .objects
                .iter()
                .find(|object| &object.id == object_id)?;
            let bounds = object.kind.bounds()?;
            Some(anchor_point(bounds, object_rotation(&object.kind), *anchor))
        }
    }
}

/// The route of a connector on `board`, from where its ends are now. `None` when an end is
/// attached to an object that is gone.
#[must_use]
pub fn connector_route(
    board: &Board,
    from: &Endpoint,
    to: &Endpoint,
    route: Route,
) -> Option<Vec<Point>> {
    let from_reference = reference(board, from)?;
    let to_reference = reference(board, to)?;
    let start = endpoint_end(board, from, to_reference)?;
    let end = endpoint_end(board, to, from_reference)?;
    Some(route_connector(start, end, route))
}

/// Routes every connector of `board` again from where its ends are now, and returns the ids of
/// those whose points changed. A connector with an end on a missing object keeps its points.
pub fn reroute_connectors(board: &mut Board) -> Vec<String> {
    let routes: Vec<(usize, Vec<Point>)> = board
        .objects
        .iter()
        .enumerate()
        .filter_map(|(index, object)| match &object.kind {
            ObjectKind::Connector {
                from,
                to,
                route,
                points,
                ..
            } => connector_route(board, from, to, *route)
                .filter(|routed| routed != points)
                .map(|routed| (index, routed)),
            _ => None,
        })
        .collect();
    let mut changed = Vec::with_capacity(routes.len());
    for (index, routed) in routes {
        let object = &mut board.objects[index];
        if let ObjectKind::Connector { points, .. } = &mut object.kind {
            *points = routed;
            changed.push(object.id.clone());
        }
    }
    changed
}

/// Simplifies a freehand stroke with the Ramer-Douglas-Peucker method: the points within
/// `tolerance` of the line through their neighbours go. The tolerance doubles until the stroke
/// holds at most [`MAX_INK_POINTS`].
#[must_use]
pub fn simplify_stroke(points: &[Point], tolerance: f64) -> Vec<Point> {
    let mut tolerance = tolerance.max(0.0);
    loop {
        let simplified = douglas_peucker(points, tolerance);
        if simplified.len() <= MAX_INK_POINTS {
            return simplified.into_iter().map(rounded).collect();
        }
        tolerance = if tolerance > 0.0 {
            tolerance * 2.0
        } else {
            INK_TOLERANCE
        };
    }
}

fn douglas_peucker(points: &[Point], tolerance: f64) -> Vec<Point> {
    if points.len() < 3 {
        return points.to_vec();
    }
    let mut keep = vec![false; points.len()];
    keep[0] = true;
    keep[points.len() - 1] = true;
    let mut pending = vec![(0, points.len() - 1)];
    while let Some((first, last)) = pending.pop() {
        let mut farthest = 0.0;
        let mut at = None;
        for (index, point) in points.iter().enumerate().take(last).skip(first + 1) {
            let away = segment_distance(*point, points[first], points[last]);
            if away > farthest {
                farthest = away;
                at = Some(index);
            }
        }
        if let Some(index) = at.filter(|_| farthest > tolerance) {
            keep[index] = true;
            pending.push((first, index));
            pending.push((index, last));
        }
    }
    points
        .iter()
        .zip(keep)
        .filter_map(|(point, kept)| kept.then_some(*point))
        .collect()
}

fn segment_distance(point: Point, start: Point, end: Point) -> f64 {
    let dx = end.x - start.x;
    let dy = end.y - start.y;
    let length = dx * dx + dy * dy;
    if length == 0.0 {
        return distance(point, start);
    }
    let share = (((point.x - start.x) * dx + (point.y - start.y) * dy) / length).clamp(0.0, 1.0);
    distance(
        point,
        Point {
            x: start.x + share * dx,
            y: start.y + share * dy,
        },
    )
}

/// The bounds of a stroke drawn through `points` with a line `width` wide.
#[must_use]
pub fn stroke_bounds(points: &[Point], width: f64) -> Option<Bounds> {
    let extent = points_extent(points)?;
    let half = width / 2.0;
    Some(Bounds {
        x: extent.x - half,
        y: extent.y - half,
        width: (extent.width + width).max(1.0),
        height: (extent.height + width).max(1.0),
    })
}

fn points_extent(points: &[Point]) -> Option<Bounds> {
    let first = points.first()?;
    let (mut left, mut top, mut right, mut bottom) = (first.x, first.y, first.x, first.y);
    for point in points {
        left = left.min(point.x);
        top = top.min(point.y);
        right = right.max(point.x);
        bottom = bottom.max(point.y);
    }
    Some(Bounds {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
    })
}

/// The axis-aligned box an object covers on the board, its rotation, a connector's route and a
/// frame's title included.
#[must_use]
pub fn object_extent(kind: &ObjectKind) -> Option<Bounds> {
    match kind {
        ObjectKind::Connector {
            points,
            route,
            label,
            stroke,
            ..
        } => {
            let mut extent = points_extent(points)?;
            extent = grow(extent, stroke.width / 2.0 + 8.0);
            if let Some(layout) = connector_label_layout(label, *route, points) {
                extent = union(extent, layout_extent(&layout));
            }
            Some(extent)
        }
        ObjectKind::Frame { bounds, title, .. } => Some(match frame_title_layout(title, *bounds) {
            Some(layout) => union(*bounds, layout_extent(&layout)),
            None => *bounds,
        }),
        kind => {
            let bounds = kind.bounds()?;
            let rotation = object_rotation(kind);
            if rotation == 0.0 {
                return Some(bounds);
            }
            let middle = centre(bounds);
            let corners = [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)].map(|(sx, sy)| {
                let turned = turn(
                    Point {
                        x: sx * bounds.width / 2.0,
                        y: sy * bounds.height / 2.0,
                    },
                    rotation,
                );
                Point {
                    x: middle.x + turned.x,
                    y: middle.y + turned.y,
                }
            });
            points_extent(&corners)
        }
    }
}

fn layout_extent(layout: &TextLayout) -> Bounds {
    let left = layout
        .lines
        .iter()
        .map(|line| line.x)
        .fold(f64::INFINITY, f64::min);
    let right = layout
        .lines
        .iter()
        .map(|line| line.x + line.width)
        .fold(f64::NEG_INFINITY, f64::max);
    let top = layout.lines.first().map_or(0.0, |line| line.y);
    Bounds {
        x: left,
        y: top,
        width: (right - left).max(0.0),
        height: count(layout.lines.len()) * layout.line_height,
    }
}

fn grow(bounds: Bounds, by: f64) -> Bounds {
    Bounds {
        x: bounds.x - by,
        y: bounds.y - by,
        width: bounds.width + 2.0 * by,
        height: bounds.height + 2.0 * by,
    }
}

fn union(a: Bounds, b: Bounds) -> Bounds {
    let left = a.x.min(b.x);
    let top = a.y.min(b.y);
    let right = (a.x + a.width).max(b.x + b.width);
    let bottom = (a.y + a.height).max(b.y + b.height);
    Bounds {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
    }
}

/// The box every object of `objects` covers, for "fit to view" and for an export; `None` when
/// there is none.
pub fn objects_extent<'a>(objects: impl IntoIterator<Item = &'a BoardObject>) -> Option<Bounds> {
    objects
        .into_iter()
        .filter_map(|object| object_extent(&object.kind))
        .reduce(union)
}

/// The frame an object whose centre is at `point` belongs to: the frontmost frame holding the
/// point, frames other than `except`.
#[must_use]
pub fn frame_at<'a>(board: &'a Board, point: Point, except: Option<&str>) -> Option<&'a str> {
    board
        .objects
        .iter()
        .rev()
        .find_map(|object| match &object.kind {
            ObjectKind::Frame { bounds, .. }
                if Some(object.id.as_str()) != except
                    && point.x >= bounds.x
                    && point.x <= bounds.x + bounds.width
                    && point.y >= bounds.y
                    && point.y <= bounds.y + bounds.height =>
            {
                Some(object.id.as_str())
            }
            _ => None,
        })
}

fn steps(size: f64) -> u32 {
    // Font sizes are at most MAX_FONT_SIZE, so the count of steps fits a u32.
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "a font size is between 4 and 400 units"
    )]
    let steps = (size / FONT_SIZE_STEP).floor() as u32;
    steps.max(1)
}

#[expect(
    clippy::cast_precision_loss,
    reason = "line and object counts are far below 2^52"
)]
fn count(value: usize) -> f64 {
    value as f64
}

#[cfg(test)]
mod tests;
