// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Boards for JavaScript: a `.rboard` read into its `board.json` with its images beside it, a
//! board written from a live room's JSON with the report of what was changed, and the shared
//! geometry, so the editor in the browser and the server in Node lay a board out alike.
//!
//! Boards cross as `board.json` text, objects as the JSON of one object of it.

use rely_office_core::board::geometry::{
    self, TextLayout, TextStyle, anchor_point, connector_route, nearest_anchor, object_extent,
    object_rotation, object_text_layout, objects_extent, reroute_connectors, simplify_stroke,
    stroke_bounds, text_height,
};
use rely_office_core::board::{
    Anchor, Board, BoardIssue, BoardMedia, BoardObject, Bounds, FontFamily, IssueAction,
    ObjectKind, Point, board_text, board_to_json, normalise_board, read_board, write_board,
};
use serde_json::{Map, Value, json};
use wasm_bindgen::prelude::*;

use super::{Failure, parse_limits, throw};

fn invalid(message: impl Into<String>) -> Failure {
    Failure {
        code: "INVALID_BOARD",
        message: message.into(),
    }
}

fn text_of(value: &Value) -> String {
    value.to_string()
}

/// A board read for JavaScript: its `board.json` and the list of its images, and the bytes of
/// each image, which stay here until they are taken.
#[wasm_bindgen]
#[derive(Debug)]
pub struct BoardHandle {
    json: String,
    media: Vec<BoardMedia>,
}

#[wasm_bindgen]
impl BoardHandle {
    /// `{ board, formatVersion, media: [{ index, path, byteLength }] }`: `board` is the
    /// `board.json` of the file, `formatVersion` the version it declared.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn json(&self) -> String {
        self.json.clone()
    }

    /// The bytes of image `index`, moved out of the handle: a second call returns none.
    #[wasm_bindgen(js_name = takeMediaBytes)]
    pub fn take_media_bytes(&mut self, index: usize) -> Option<Vec<u8>> {
        self.media
            .get_mut(index)
            .map(|media| std::mem::take(&mut media.bytes))
    }
}

/// Read a `.rboard` strictly.
///
/// # Errors
///
/// The library's error for the file, or `INVALID_LIMITS`.
pub fn read_board_handle(bytes: &[u8], limits_json: Option<&str>) -> Result<BoardHandle, Failure> {
    let limits = parse_limits(limits_json)?;
    let read = read_board(bytes, &limits)?;
    let media: Vec<Value> = read
        .media
        .iter()
        .enumerate()
        .map(|(index, item)| json!({ "index": index, "path": item.path, "byteLength": item.bytes.len() }))
        .collect();
    let json = json!({
        "board": board_to_json(&read.board),
        "formatVersion": read.board.format_version.to_string(),
        "media": media,
    });
    Ok(BoardHandle {
        json: text_of(&json),
        media: read.media,
    })
}

/// # Errors
///
/// An `Error` whose message starts with the failure code.
#[wasm_bindgen(js_name = readBoardHandle)]
#[expect(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen hands an optional string over owned; it has no Option<&str>"
)]
pub fn read_board_js(bytes: &[u8], limits_json: Option<String>) -> Result<BoardHandle, JsError> {
    read_board_handle(bytes, limits_json.as_deref()).map_err(|failure| throw(&failure))
}

fn issue_json(issue: &BoardIssue) -> Value {
    json!({
        "objectId": issue.object_id,
        "action": match issue.action {
            IssueAction::Dropped => "dropped",
            IssueAction::Adjusted => "adjusted",
        },
        "reason": issue.reason,
    })
}

/// Writes a board for JavaScript: images are added under the paths the board names them by,
/// then the board is written from its JSON.
#[wasm_bindgen]
#[derive(Debug, Default)]
pub struct BoardWriter {
    media: Vec<BoardMedia>,
    report: String,
}

#[wasm_bindgen]
impl BoardWriter {
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new() -> Self {
        Self {
            media: Vec::new(),
            report: "{\"issues\":[]}".to_owned(),
        }
    }

    /// Add the bytes of the image the board's image objects name `path`.
    #[wasm_bindgen(js_name = addMedia)]
    pub fn add_media(&mut self, path: String, bytes: Vec<u8>) {
        self.media.push(BoardMedia { path, bytes });
    }

    /// Write the `.rboard`, normalising the board; `report` then lists what was changed.
    ///
    /// # Errors
    ///
    /// An `Error` whose message starts with the failure code.
    #[wasm_bindgen]
    pub fn write(&mut self, board_json: &str) -> Result<Vec<u8>, JsError> {
        let written = write_board(board_json.as_bytes(), &std::mem::take(&mut self.media))
            .map_err(|error| throw(&error.into()))?;
        let issues: Vec<Value> = written.report.issues.iter().map(issue_json).collect();
        self.report = text_of(&json!({ "issues": issues }));
        Ok(written.bytes)
    }

    /// `{ issues: [{ objectId, action, reason }] }` of the last write.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn report(&self) -> String {
        self.report.clone()
    }
}

/// `{ board, report }`: the board a live room holds, normalised as a write would, its images
/// left aside.
///
/// # Errors
///
/// `INVALID_BOARD` or `UNSUPPORTED_VERSION`.
pub fn normalise_board_json(board_json: &str) -> Result<String, Failure> {
    let (board, report) = normalise_board(board_json.as_bytes())?;
    let issues: Vec<Value> = report.issues.iter().map(issue_json).collect();
    Ok(text_of(&json!({
        "board": board_to_json(&board),
        "report": { "issues": issues },
    })))
}

/// # Errors
///
/// An `Error` whose message starts with the failure code.
#[wasm_bindgen(js_name = normaliseBoardJson)]
pub fn normalise_board_js(board_json: &str) -> Result<String, JsError> {
    normalise_board_json(board_json).map_err(|failure| throw(&failure))
}

/// The text of a live room's board in reading order, one entry per object, as a JSON list.
///
/// # Errors
///
/// `INVALID_BOARD` or `UNSUPPORTED_VERSION`.
pub fn board_text_json(board_json: &str) -> Result<String, Failure> {
    let (board, _) = normalise_board(board_json.as_bytes())?;
    Ok(text_of(&json!(board_text(&board))))
}

/// # Errors
///
/// An `Error` whose message starts with the failure code.
#[wasm_bindgen(js_name = boardTextJson)]
pub fn board_text_js(board_json: &str) -> Result<String, JsError> {
    board_text_json(board_json).map_err(|failure| throw(&failure))
}

/// The objects of `objects_json` (a JSON list of objects) as a board, normalised; frames are
/// kept only when listed, so an object's `frameId` naming another one is dropped.
fn objects_board(objects: Vec<Value>) -> Result<Board, Failure> {
    let mut root = Map::new();
    root.insert("formatVersion".to_owned(), Value::from("1.0"));
    root.insert("objects".to_owned(), Value::Array(objects));
    let value = Value::Object(root);
    let (board, _) = normalise_board(value.to_string().as_bytes())?;
    Ok(board)
}

fn parse_value(json: &str) -> Result<Value, Failure> {
    serde_json::from_str(json).map_err(|error| invalid(format!("not JSON: {error}")))
}

/// One object of a board from its JSON, normalised on its own; `None` when it cannot be kept.
fn lone_object(object_json: &str) -> Result<Option<BoardObject>, Failure> {
    let mut value = parse_value(object_json)?;
    if let Some(fields) = value.as_object_mut() {
        fields.remove("frameId");
        if fields.get("type").and_then(Value::as_str) == Some("connector") {
            return Err(invalid("a connector is laid out with its ends"));
        }
    }
    Ok(objects_board(vec![value])?.objects.into_iter().next())
}

fn point_json(point: Point) -> Value {
    json!([point.x, point.y])
}

fn bounds_json(bounds: Bounds) -> Value {
    json!({ "x": bounds.x, "y": bounds.y, "width": bounds.width, "height": bounds.height })
}

fn layout_json(layout: &TextLayout) -> Value {
    let family = match layout.style.family {
        FontFamily::Sans => "sans",
        FontFamily::Serif => "serif",
        FontFamily::Mono => "mono",
    };
    let lines: Vec<Value> = layout
        .lines
        .iter()
        .map(|line| {
            json!({
                "text": line.text,
                "x": line.x,
                "y": line.y,
                "baseline": line.baseline,
                "width": line.width,
            })
        })
        .collect();
    json!({
        "fontFamily": family,
        "fontName": layout.style.font_name(),
        "cssFontFamily": layout.style.css_family(),
        "bold": layout.style.bold,
        "italic": layout.style.italic,
        "fontSize": layout.font_size,
        "lineHeight": layout.line_height,
        "lines": lines,
        "overflows": layout.overflows,
    })
}

/// The text of a note, shape or text object laid out in its own units (`null` for other
/// objects), as `{ fontFamily, fontName, cssFontFamily, bold, italic, fontSize, lineHeight,
/// lines: [{ text, x, y, baseline, width }], overflows }`.
///
/// # Errors
///
/// `INVALID_BOARD` for JSON that is not an object, or for a connector.
pub fn layout_object_text_json(object_json: &str) -> Result<String, Failure> {
    let layout = lone_object(object_json)?.and_then(|object| object_text_layout(&object.kind));
    Ok(text_of(&layout.as_ref().map_or(Value::Null, layout_json)))
}

/// # Errors
///
/// An `Error` whose message starts with the failure code.
#[wasm_bindgen(js_name = layoutBoardObjectText)]
pub fn layout_object_text_js(object_json: &str) -> Result<String, JsError> {
    layout_object_text_json(object_json).map_err(|failure| throw(&failure))
}

/// The route of a connector between the objects its ends are attached to, as a JSON list of
/// `[x, y]` points; `null` when an attached end's object is not given or cannot be kept.
/// `ends_json` is a JSON list of the objects the connector's ends name.
///
/// # Errors
///
/// `INVALID_BOARD` for JSON that is not an object or a list of objects.
pub fn route_connector_json(connector_json: &str, ends_json: &str) -> Result<String, Failure> {
    let mut connector = parse_value(connector_json)?;
    if let Some(fields) = connector.as_object_mut() {
        fields.remove("frameId");
        // Any id: the ends below name theirs, and a connector never names itself.
        fields.insert("id".to_owned(), Value::from("connector.routed"));
    }
    let Value::Array(mut objects) = parse_value(ends_json)? else {
        return Err(invalid("the ends are not a list"));
    };
    for object in &mut objects {
        if let Some(fields) = object.as_object_mut() {
            fields.remove("frameId");
        }
    }
    objects.push(connector);
    let board = objects_board(objects)?;
    let route = board.objects.iter().find_map(|object| match &object.kind {
        ObjectKind::Connector {
            from, to, route, ..
        } if object.id == "connector.routed" => connector_route(&board, from, to, *route),
        _ => None,
    });
    Ok(text_of(&route.map_or(Value::Null, |points| {
        Value::Array(points.into_iter().map(point_json).collect())
    })))
}

/// # Errors
///
/// An `Error` whose message starts with the failure code.
#[wasm_bindgen(js_name = routeBoardConnector)]
pub fn route_connector_js(connector_json: &str, ends_json: &str) -> Result<String, JsError> {
    route_connector_json(connector_json, ends_json).map_err(|failure| throw(&failure))
}

/// `{ board, changed }`: a live room's board normalised, every connector routed again from
/// where its ends are now, and the ids of those whose route changed.
///
/// # Errors
///
/// `INVALID_BOARD` or `UNSUPPORTED_VERSION`.
pub fn reroute_board_json(board_json: &str) -> Result<String, Failure> {
    let (mut board, _) = normalise_board(board_json.as_bytes())?;
    let changed = reroute_connectors(&mut board);
    Ok(text_of(&json!({
        "board": board_to_json(&board),
        "changed": changed,
    })))
}

/// # Errors
///
/// An `Error` whose message starts with the failure code.
#[wasm_bindgen(js_name = rerouteBoardJson)]
pub fn reroute_board_js(board_json: &str) -> Result<String, JsError> {
    reroute_board_json(board_json).map_err(|failure| throw(&failure))
}

fn anchor_of(name: &str) -> Option<Anchor> {
    match name {
        "top" => Some(Anchor::Top),
        "right" => Some(Anchor::Right),
        "bottom" => Some(Anchor::Bottom),
        "left" => Some(Anchor::Left),
        "center" => Some(Anchor::Center),
        _ => None,
    }
}

fn anchor_name(anchor: Anchor) -> &'static str {
    match anchor {
        Anchor::Top => "top",
        Anchor::Right => "right",
        Anchor::Bottom => "bottom",
        Anchor::Left => "left",
        Anchor::Center => "center",
    }
}

/// Where `anchor` of an object lies on the board, as `[x, y]`; `null` for an object without
/// bounds.
///
/// # Errors
///
/// `INVALID_BOARD` for JSON that is not an object, or an anchor that is none.
pub fn anchor_point_json(object_json: &str, anchor: &str) -> Result<String, Failure> {
    let anchor = anchor_of(anchor).ok_or_else(|| invalid(format!("no anchor {anchor:?}")))?;
    let point = lone_object(object_json)?.and_then(|object| {
        let bounds = object.kind.bounds()?;
        Some(anchor_point(bounds, object_rotation(&object.kind), anchor))
    });
    Ok(text_of(&point.map_or(Value::Null, point_json)))
}

/// # Errors
///
/// An `Error` whose message starts with the failure code.
#[wasm_bindgen(js_name = boardAnchorPoint)]
pub fn anchor_point_js(object_json: &str, anchor: &str) -> Result<String, JsError> {
    anchor_point_json(object_json, anchor).map_err(|failure| throw(&failure))
}

/// The side anchor of an object nearest to `(x, y)`, where a connector dropped there snaps;
/// `center` for an object without bounds.
///
/// # Errors
///
/// `INVALID_BOARD` for JSON that is not an object.
pub fn nearest_anchor_name(object_json: &str, x: f64, y: f64) -> Result<&'static str, Failure> {
    let anchor = lone_object(object_json)?
        .and_then(|object| {
            let bounds = object.kind.bounds()?;
            Some(nearest_anchor(
                bounds,
                object_rotation(&object.kind),
                Point { x, y },
            ))
        })
        .unwrap_or(Anchor::Center);
    Ok(anchor_name(anchor))
}

/// # Errors
///
/// An `Error` whose message starts with the failure code.
#[wasm_bindgen(js_name = nearestBoardAnchor)]
pub fn nearest_anchor_js(object_json: &str, x: f64, y: f64) -> Result<String, JsError> {
    nearest_anchor_name(object_json, x, y)
        .map(str::to_owned)
        .map_err(|failure| throw(&failure))
}

fn points_of(flat: &[f64]) -> Vec<Point> {
    flat.chunks_exact(2)
        .filter(|pair| pair[0].is_finite() && pair[1].is_finite())
        .map(|pair| Point {
            x: pair[0],
            y: pair[1],
        })
        .collect()
}

/// A freehand stroke simplified, from and to `[x0, y0, x1, y1, ...]`.
#[wasm_bindgen(js_name = simplifyBoardStroke)]
#[must_use]
pub fn simplify_stroke_js(flat: &[f64], tolerance: f64) -> Vec<f64> {
    simplify_stroke(&points_of(flat), tolerance)
        .into_iter()
        .flat_map(|point| [point.x, point.y])
        .collect()
}

/// The bounds of a stroke through `[x0, y0, x1, y1, ...]` with a line `width` wide, as
/// `{ x, y, width, height }`, or `null` for no point.
#[wasm_bindgen(js_name = boardStrokeBounds)]
#[must_use]
pub fn stroke_bounds_js(flat: &[f64], width: f64) -> String {
    text_of(&stroke_bounds(&points_of(flat), width).map_or(Value::Null, bounds_json))
}

/// How tall a text object `width` wide must be to hold `text` with no shrinking; `family` is
/// `sans`, `serif` or `mono`.
#[wasm_bindgen(js_name = boardTextHeight)]
#[must_use]
pub fn text_height_js(
    text: &str,
    family: &str,
    bold: bool,
    italic: bool,
    font_size: f64,
    width: f64,
) -> f64 {
    let family = match family {
        "serif" => FontFamily::Serif,
        "mono" => FontFamily::Mono,
        _ => FontFamily::Sans,
    };
    text_height(
        text,
        TextStyle {
            family,
            bold,
            italic,
        },
        font_size.clamp(
            rely_office_core::board::limits::MIN_FONT_SIZE,
            rely_office_core::board::limits::MAX_FONT_SIZE,
        ),
        width.max(1.0),
    )
}

/// The box an object covers on the board, as `{ x, y, width, height }`, or `null`. A connector
/// is given with its points as they are.
///
/// # Errors
///
/// `INVALID_BOARD` for JSON that is not an object.
pub fn object_extent_json(object_json: &str) -> Result<String, Failure> {
    let mut value = parse_value(object_json)?;
    let mut objects = Vec::new();
    if let Some(fields) = value.as_object_mut() {
        fields.remove("frameId");
        if fields.get("type").and_then(Value::as_str) == Some("connector") {
            // Free ends at the route's ends, so the connector stands alone.
            free_ends(fields);
        }
    }
    objects.push(value);
    let board = objects_board(objects)?;
    let extent = board
        .objects
        .first()
        .and_then(|object| object_extent(&object.kind));
    Ok(text_of(&extent.map_or(Value::Null, bounds_json)))
}

fn free_ends(fields: &mut Map<String, Value>) {
    let points = fields
        .get("points")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    for (end, point) in [("from", points.first()), ("to", points.last())] {
        if let Some(point) = point {
            fields.insert(end.to_owned(), json!({ "point": point }));
        }
    }
}

/// # Errors
///
/// An `Error` whose message starts with the failure code.
#[wasm_bindgen(js_name = boardObjectExtent)]
pub fn object_extent_js(object_json: &str) -> Result<String, JsError> {
    object_extent_json(object_json).map_err(|failure| throw(&failure))
}

/// The box every object of a board covers, as `{ x, y, width, height }`, or `null` for an
/// empty board: what "fit to view" and an export show.
///
/// # Errors
///
/// `INVALID_BOARD` or `UNSUPPORTED_VERSION`.
pub fn board_extent_json(board_json: &str) -> Result<String, Failure> {
    let (board, _) = normalise_board(board_json.as_bytes())?;
    Ok(text_of(
        &objects_extent(&board.objects).map_or(Value::Null, bounds_json),
    ))
}

/// # Errors
///
/// An `Error` whose message starts with the failure code.
#[wasm_bindgen(js_name = boardExtentJson)]
pub fn board_extent_js(board_json: &str) -> Result<String, JsError> {
    board_extent_json(board_json).map_err(|failure| throw(&failure))
}

/// The constants of the shared geometry and the format's limits, as JSON, so an editor applies
/// the same ones.
#[wasm_bindgen(js_name = boardGeometryConstants)]
#[must_use]
pub fn geometry_constants_js() -> String {
    use rely_office_core::board::limits;
    text_of(&json!({
        "lineHeight": geometry::LINE_HEIGHT,
        "notePadding": geometry::NOTE_PADDING,
        "shapePadding": geometry::SHAPE_PADDING,
        "fontSizeStep": geometry::FONT_SIZE_STEP,
        "connectorStub": geometry::CONNECTOR_STUB,
        "connectorLabelFontSize": geometry::CONNECTOR_LABEL_FONT_SIZE,
        "frameTitleFontSize": geometry::FRAME_TITLE_FONT_SIZE,
        "frameTitleGap": geometry::FRAME_TITLE_GAP,
        "inkTolerance": geometry::INK_TOLERANCE,
        "maxObjects": limits::MAX_OBJECTS,
        "maxFrames": limits::MAX_FRAMES,
        "maxObjectTextChars": limits::MAX_OBJECT_TEXT_CHARS,
        "maxBoardTextChars": limits::MAX_BOARD_TEXT_CHARS,
        "maxLabelChars": limits::MAX_LABEL_CHARS,
        "maxAltTextChars": limits::MAX_ALT_TEXT_CHARS,
        "maxCoordinate": limits::MAX_COORDINATE,
        "minSide": limits::MIN_SIDE,
        "maxSide": limits::MAX_SIDE,
        "maxInkPoints": limits::MAX_INK_POINTS,
        "maxConnectorPoints": limits::MAX_CONNECTOR_POINTS,
        "minFontSize": limits::MIN_FONT_SIZE,
        "maxFontSize": limits::MAX_FONT_SIZE,
        "maxVotesPerPerson": limits::MAX_VOTES_PER_PERSON,
        "maxImageBytes": limits::MAX_IMAGE_BYTES,
        "maxImages": limits::MAX_IMAGES,
        "maxTotalImageBytes": limits::MAX_TOTAL_IMAGE_BYTES,
        "maxFileBytes": limits::MAX_FILE_BYTES,
    }))
}
