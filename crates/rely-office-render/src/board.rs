// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! A board written out as Typst source: one page per region (the whole board, one frame, or
//! every frame), the objects placed in board units scaled to points, their text drawn line by
//! line where the shared geometry laid it out, so the page shows what the editor shows.

use std::collections::HashMap;
use std::fmt::Write;

use rely_office_core::board::geometry::{
    TextLayout, connector_label_layout, frame_title_layout, object_text_layout, objects_extent,
};
use rely_office_core::board::{
    Board, BoardMedia, BoardObject, Bounds, Endpoint, Marker, ObjectKind, PaletteColor, Point,
    Route, ShapeGeometry, Stroke, StrokeStyle,
};

use crate::markup::{points, string_literal};

/// Points per board unit: 1 unit is 1 CSS pixel, 0.75 pt.
pub const POINTS_PER_UNIT: f64 = 0.75;
/// The largest side of a page, in points: the limit of common PDF readers.
pub const MAX_PAGE_POINTS: f64 = 14_400.0;
/// The space left around what a page shows, in board units.
pub const PAGE_MARGIN: f64 = 40.0;
/// The colour of a frame's outline and of an image that cannot be drawn.
pub const FRAME_OUTLINE: &str = "#C9CED6";
/// How opaque a frame's fill is over the page, so the notes on it keep their colour.
pub const FRAME_FILL_OPACITY: f64 = 0.3;
/// The colour of a frame's title and of text with no colour of its own.
pub const INK: &str = "#1F2328";

/// What a board export shows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BoardScope {
    /// Every object, on one page.
    Board,
    /// One frame and its members, on one page.
    Frame(String),
    /// Every frame on a page of its own, in reading order; the whole board when it has none.
    FramesAsPages,
}

/// The Typst source of a board's pages, and the image files it names.
pub(crate) fn board_source(
    board: &Board,
    media: &[BoardMedia],
    scope: &BoardScope,
) -> (String, Vec<(String, Vec<u8>)>) {
    let mut writer = Writer {
        media: media
            .iter()
            .map(|item| (item.path.as_str(), item.bytes.as_slice()))
            .collect(),
        files: HashMap::new(),
        scale: POINTS_PER_UNIT,
        origin: Point { x: 0.0, y: 0.0 },
    };
    let mut source = String::from(concat!(
        "#set text(lang: \"it\", hyphenate: false, kerning: false, ligatures: false, ",
        "top-edge: \"baseline\", bottom-edge: \"baseline\")\n",
        "#set par(spacing: 0pt, linebreaks: \"simple\")\n#set block(spacing: 0pt)\n",
    ));
    for page in pages(board, scope) {
        writer.page(&mut source, &page);
    }
    let files = writer.files.into_values().collect();
    (source, files)
}

/// One page: the region it shows and the objects on it, in drawing order.
struct Page<'a> {
    region: Bounds,
    objects: Vec<&'a BoardObject>,
}

fn pages<'a>(board: &'a Board, scope: &BoardScope) -> Vec<Page<'a>> {
    let frames = |board: &'a Board| -> Vec<&'a BoardObject> {
        let mut frames: Vec<&BoardObject> = board
            .objects
            .iter()
            .filter(|object| matches!(object.kind, ObjectKind::Frame { .. }))
            .collect();
        frames.sort_by(|left, right| {
            let (Some(left), Some(right)) = (left.kind.bounds(), right.kind.bounds()) else {
                return std::cmp::Ordering::Equal;
            };
            left.y.total_cmp(&right.y).then(left.x.total_cmp(&right.x))
        });
        frames
    };
    match scope {
        BoardScope::Board => vec![whole(board)],
        BoardScope::Frame(id) => board
            .objects
            .iter()
            .find(|object| &object.id == id && matches!(object.kind, ObjectKind::Frame { .. }))
            .map_or_else(Vec::new, |frame| vec![frame_page(board, frame)]),
        BoardScope::FramesAsPages => {
            let frames = frames(board);
            if frames.is_empty() {
                vec![whole(board)]
            } else {
                frames
                    .into_iter()
                    .map(|frame| frame_page(board, frame))
                    .collect()
            }
        }
    }
}

fn whole(board: &Board) -> Page<'_> {
    let region = objects_extent(&board.objects).unwrap_or(Bounds {
        x: 0.0,
        y: 0.0,
        width: 320.0,
        height: 200.0,
    });
    Page {
        region: grow(region, PAGE_MARGIN),
        objects: in_drawing_order(board.objects.iter()),
    }
}

/// A frame, its members, and the connectors whose ends are both on them.
fn frame_page<'a>(board: &'a Board, frame: &'a BoardObject) -> Page<'a> {
    let member = |id: &str| {
        id == frame.id
            || board
                .objects
                .iter()
                .any(|object| object.id == id && object.frame_id.as_deref() == Some(&frame.id))
    };
    let bounds = frame.kind.bounds().unwrap_or(Bounds {
        x: 0.0,
        y: 0.0,
        width: 1.0,
        height: 1.0,
    });
    let inside = |point: &Point| {
        point.x >= bounds.x
            && point.x <= bounds.x + bounds.width
            && point.y >= bounds.y
            && point.y <= bounds.y + bounds.height
    };
    let objects: Vec<&BoardObject> = board
        .objects
        .iter()
        .filter(|object| match &object.kind {
            ObjectKind::Connector {
                from, to, points, ..
            } => {
                let end = |endpoint: &Endpoint| match endpoint {
                    Endpoint::Attached { object_id, .. } => member(object_id),
                    Endpoint::Free(point) => inside(point),
                };
                end(from) && end(to) && !points.is_empty()
            }
            _ => object.id == frame.id || object.frame_id.as_deref() == Some(&frame.id),
        })
        .collect();
    let region = objects_extent(objects.iter().copied()).unwrap_or(bounds);
    Page {
        region: grow(region, PAGE_MARGIN),
        objects: in_drawing_order(objects.into_iter()),
    }
}

/// Frames first, then the rest, each in the board's order.
fn in_drawing_order<'a>(objects: impl Iterator<Item = &'a BoardObject>) -> Vec<&'a BoardObject> {
    let (mut frames, rest): (Vec<_>, Vec<_>) =
        objects.partition(|object| matches!(object.kind, ObjectKind::Frame { .. }));
    frames.extend(rest);
    frames
}

fn grow(bounds: Bounds, by: f64) -> Bounds {
    Bounds {
        x: bounds.x - by,
        y: bounds.y - by,
        width: bounds.width + 2.0 * by,
        height: bounds.height + 2.0 * by,
    }
}

struct Writer<'a> {
    media: HashMap<&'a str, &'a [u8]>,
    /// Board media path to the path Typst reads it at.
    files: HashMap<String, (String, Vec<u8>)>,
    /// Points per board unit on the page being written.
    scale: f64,
    /// The board point at the page's top left corner.
    origin: Point,
}

fn colour(color: PaletteColor) -> String {
    format!("rgb(\"{}\")", color.hex())
}

impl Writer<'_> {
    fn length(&self, units: f64) -> String {
        points(units * self.scale)
    }

    fn x(&self, x: f64) -> String {
        self.length(x - self.origin.x)
    }

    fn y(&self, y: f64) -> String {
        self.length(y - self.origin.y)
    }

    fn page(&mut self, source: &mut String, page: &Page<'_>) {
        let longest = page.region.width.max(page.region.height) * POINTS_PER_UNIT;
        self.scale = if longest > MAX_PAGE_POINTS {
            POINTS_PER_UNIT * MAX_PAGE_POINTS / longest
        } else {
            POINTS_PER_UNIT
        };
        self.origin = Point {
            x: page.region.x,
            y: page.region.y,
        };
        let _ = writeln!(
            source,
            "#page(width: {}, height: {}, margin: 0pt, fill: white)[",
            self.length(page.region.width),
            self.length(page.region.height)
        );
        for object in &page.objects {
            self.object(source, object);
        }
        source.push_str("]\n");
    }

    fn object(&mut self, source: &mut String, object: &BoardObject) {
        match &object.kind {
            ObjectKind::Frame {
                bounds,
                title,
                fill,
            } => self.frame(source, *bounds, title, *fill),
            ObjectKind::Connector {
                route,
                points: route_points,
                start_marker,
                end_marker,
                stroke,
                label,
                ..
            } => self.connector(
                source,
                *route,
                route_points,
                (*start_marker, *end_marker),
                *stroke,
                label,
            ),
            ObjectKind::Ink {
                points: stroke_points,
                color,
                width,
                ..
            } => self.ink(source, stroke_points, *color, *width),
            kind => self.boxed(source, kind),
        }
    }

    /// A note, shape, text or image: drawn in its own box, turned about its centre.
    fn boxed(&mut self, source: &mut String, kind: &ObjectKind) {
        let Some(bounds) = kind.bounds() else {
            return;
        };
        let width = self.length(bounds.width);
        let height = self.length(bounds.height);
        let mut body = String::new();
        let (rotation, text_fill) = match kind {
            ObjectKind::Note {
                rotation, color, ..
            } => {
                let _ = write!(
                    body,
                    "#place(top + left, rect(width: {width}, height: {height}, fill: {}, stroke: none, radius: {}))",
                    colour(*color),
                    self.length(2.0)
                );
                (*rotation, color.text_hex())
            }
            ObjectKind::Shape {
                rotation,
                geometry,
                fill,
                stroke,
                ..
            } => {
                let outline = self.outline(*geometry, bounds, *fill, *stroke);
                let _ = write!(body, "#place(top + left, {outline})");
                (*rotation, fill.map_or(INK, PaletteColor::text_hex))
            }
            ObjectKind::Text {
                rotation, color, ..
            } => (*rotation, color.hex()),
            ObjectKind::Image {
                rotation, media, ..
            } => {
                let picture = match self.image_file(media) {
                    Some(path) => format!(
                        "image({}, width: {width}, height: {height}, fit: \"stretch\")",
                        string_literal(&path)
                    ),
                    None => format!(
                        "rect(width: {width}, height: {height}, fill: luma(240), stroke: {} + rgb(\"{FRAME_OUTLINE}\"))",
                        self.length(1.0)
                    ),
                };
                let _ = write!(body, "#place(top + left, {picture})");
                (*rotation, INK)
            }
            _ => return,
        };
        if let Some(layout) = object_text_layout(kind) {
            self.lines(&mut body, &layout, text_fill, Point { x: 0.0, y: 0.0 });
        }
        let block = format!("block(width: {width}, height: {height})[{body}]");
        let turned = if rotation == 0.0 {
            block
        } else {
            format!("rotate({}deg, reflow: false, {block})", round(rotation))
        };
        let _ = writeln!(
            source,
            "#place(top + left, dx: {}, dy: {}, {turned})",
            self.x(bounds.x),
            self.y(bounds.y)
        );
    }

    /// Each line of a layout at its baseline, `offset` from the box the layout is in.
    fn lines(&self, body: &mut String, layout: &TextLayout, fill: &str, offset: Point) {
        let weight = if layout.style.bold { "bold" } else { "regular" };
        let style = if layout.style.italic {
            "italic"
        } else {
            "normal"
        };
        for line in &layout.lines {
            if line.text.trim().is_empty() {
                continue;
            }
            // A box wider than the line, so Typst never breaks it again.
            let _ = write!(
                body,
                "#place(top + left, dx: {}, dy: {}, box(width: {}, text(font: ({}, {}), size: {}, weight: \"{weight}\", style: \"{style}\", fill: rgb(\"{fill}\"), {})))",
                self.length(offset.x + line.x),
                self.length(offset.y + line.baseline),
                self.length(line.width * 1.5 + 8.0),
                string_literal(layout.style.font_name()),
                string_literal(crate::fonts::EMOJI),
                self.length(layout.font_size),
                string_literal(&line.text),
            );
        }
    }

    fn stroke(&self, stroke: Stroke) -> String {
        let dash = match stroke.style {
            StrokeStyle::Solid => "none",
            StrokeStyle::Dashed => "\"dashed\"",
            StrokeStyle::Dotted => "\"dotted\"",
        };
        format!(
            "(paint: {}, thickness: {}, dash: {dash}, cap: \"round\", join: \"round\")",
            colour(stroke.color),
            self.length(stroke.width)
        )
    }

    fn outline(
        &self,
        geometry: ShapeGeometry,
        bounds: Bounds,
        fill: Option<PaletteColor>,
        stroke: Stroke,
    ) -> String {
        let width = self.length(bounds.width);
        let height = self.length(bounds.height);
        let fill = fill.map_or_else(|| "none".to_owned(), colour);
        let stroke = self.stroke(stroke);
        match geometry {
            ShapeGeometry::Rectangle => {
                format!("rect(width: {width}, height: {height}, fill: {fill}, stroke: {stroke})")
            }
            ShapeGeometry::RoundedRectangle => format!(
                "rect(width: {width}, height: {height}, fill: {fill}, stroke: {stroke}, radius: {})",
                self.length((bounds.width.min(bounds.height) * 0.15).min(24.0))
            ),
            ShapeGeometry::Ellipse => {
                format!("ellipse(width: {width}, height: {height}, fill: {fill}, stroke: {stroke})")
            }
            ShapeGeometry::Diamond => format!(
                "polygon(fill: {fill}, stroke: {stroke}, ({}, 0pt), ({width}, {}), ({}, {height}), (0pt, {}))",
                self.length(bounds.width / 2.0),
                self.length(bounds.height / 2.0),
                self.length(bounds.width / 2.0),
                self.length(bounds.height / 2.0),
            ),
            ShapeGeometry::Triangle => format!(
                "polygon(fill: {fill}, stroke: {stroke}, ({}, 0pt), ({width}, {height}), (0pt, {height}))",
                self.length(bounds.width / 2.0),
            ),
        }
    }

    fn at(&self, point: Point) -> String {
        format!("({}, {})", self.x(point.x), self.y(point.y))
    }

    fn connector(
        &self,
        source: &mut String,
        route: Route,
        route_points: &[Point],
        (start_marker, end_marker): (Marker, Marker),
        stroke: Stroke,
        label: &str,
    ) {
        let [first, .., last] = route_points else {
            return;
        };
        let mut curve = format!(
            "curve(stroke: {}, curve.move({})",
            self.stroke(stroke),
            self.at(*first)
        );
        match (route, route_points) {
            (Route::Curved, [_, control_a, control_b, end]) => {
                let _ = write!(
                    curve,
                    ", curve.cubic({}, {}, {})",
                    self.at(*control_a),
                    self.at(*control_b),
                    self.at(*end)
                );
            }
            _ => {
                for point in &route_points[1..] {
                    let _ = write!(curve, ", curve.line({})", self.at(*point));
                }
            }
        }
        curve.push(')');
        let _ = writeln!(source, "#place(top + left, {curve})");
        // An arrow points along the last piece of the route into its end.
        let before_last = route_points[route_points.len() - 2];
        let after_first = route_points[1];
        if end_marker == Marker::Arrow {
            self.arrow(source, before_last, *last, stroke);
        }
        if start_marker == Marker::Arrow {
            self.arrow(source, after_first, *first, stroke);
        }
        if let Some(layout) = connector_label_layout(label, route, route_points) {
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
            #[expect(clippy::cast_precision_loss, reason = "a label has few lines")]
            let height = layout.lines.len() as f64 * layout.line_height;
            let _ = writeln!(
                source,
                "#place(top + left, dx: {}, dy: {}, rect(width: {}, height: {}, fill: white, stroke: none))",
                self.x(left - 4.0),
                self.y(top),
                self.length(right - left + 8.0),
                self.length(height),
            );
            let mut body = String::new();
            self.lines(
                &mut body,
                &layout,
                INK,
                Point {
                    x: -self.origin.x,
                    y: -self.origin.y,
                },
            );
            source.push_str(&body);
            source.push('\n');
        }
    }

    fn arrow(&self, source: &mut String, from: Point, tip: Point, stroke: Stroke) {
        let dx = tip.x - from.x;
        let dy = tip.y - from.y;
        let length = dx.hypot(dy);
        if length == 0.0 {
            return;
        }
        let (ux, uy) = (dx / length, dy / length);
        let size = 8.0 + 2.0 * stroke.width;
        let back = Point {
            x: tip.x - ux * size,
            y: tip.y - uy * size,
        };
        let half_width = size * 0.5;
        let left = Point {
            x: back.x - uy * half_width,
            y: back.y + ux * half_width,
        };
        let right = Point {
            x: back.x + uy * half_width,
            y: back.y - ux * half_width,
        };
        let _ = writeln!(
            source,
            "#place(top + left, polygon(fill: {}, stroke: none, {}, {}, {}))",
            colour(stroke.color),
            self.at(tip),
            self.at(left),
            self.at(right)
        );
    }

    fn ink(&self, source: &mut String, stroke_points: &[Point], color: PaletteColor, width: f64) {
        match stroke_points {
            [] => {}
            [only] => {
                let _ = writeln!(
                    source,
                    "#place(top + left, dx: {}, dy: {}, circle(radius: {}, fill: {}, stroke: none))",
                    self.x(only.x - width / 2.0),
                    self.y(only.y - width / 2.0),
                    self.length(width / 2.0),
                    colour(color)
                );
            }
            [first, rest @ ..] => {
                let mut curve = format!(
                    "curve(stroke: (paint: {}, thickness: {}, cap: \"round\", join: \"round\"), curve.move({})",
                    colour(color),
                    self.length(width),
                    self.at(*first)
                );
                for point in rest {
                    let _ = write!(curve, ", curve.line({})", self.at(*point));
                }
                curve.push(')');
                let _ = writeln!(source, "#place(top + left, {curve})");
            }
        }
    }

    fn frame(&self, source: &mut String, bounds: Bounds, title: &str, fill: Option<PaletteColor>) {
        let fill = fill.map_or_else(
            || "white".to_owned(),
            |color| {
                format!(
                    "rgb(\"{}\").transparentize({}%)",
                    color.hex(),
                    round((1.0 - FRAME_FILL_OPACITY) * 100.0)
                )
            },
        );
        let _ = writeln!(
            source,
            "#place(top + left, dx: {}, dy: {}, rect(width: {}, height: {}, fill: {fill}, stroke: {} + rgb(\"{FRAME_OUTLINE}\"), radius: {}))",
            self.x(bounds.x),
            self.y(bounds.y),
            self.length(bounds.width),
            self.length(bounds.height),
            self.length(1.0),
            self.length(4.0),
        );
        if let Some(layout) = frame_title_layout(title, bounds) {
            let mut body = String::new();
            self.lines(
                &mut body,
                &layout,
                INK,
                Point {
                    x: -self.origin.x,
                    y: -self.origin.y,
                },
            );
            source.push_str(&body);
            source.push('\n');
        }
    }

    /// The path Typst reads an image at; `None` for one the board does not hold.
    fn image_file(&mut self, media: &str) -> Option<String> {
        let bytes = *self.media.get(media)?;
        let name = media.rsplit('/').next().unwrap_or(media);
        Some(
            self.files
                .entry(media.to_owned())
                .or_insert_with(|| (format!("/media/board/{name}"), bytes.to_vec()))
                .0
                .clone(),
        )
    }
}

fn round(value: f64) -> String {
    let rounded = (value * 100.0).round() / 100.0;
    format!("{rounded}")
}

#[cfg(test)]
mod tests;
