// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Rely Board (`.rboard`, `application/vnd.relybytes.board+zip`): an open format for a
//! whiteboard of notes, shapes, text, connectors, freehand strokes, images and frames.
//!
//! The file is a zip archive: `mimetype` first and stored, then `board.json`, then one
//! `media/<sha256>.<extension>` per distinct image. `docs/board-format.md` specifies it.
//!
//! - [`read_board`] is strict: a file that breaks the format is refused with `INVALID_BOARD`, a
//!   later major version with `UNSUPPORTED_VERSION`.
//! - [`write_board`] normalises: it keeps what it can of a board coming from a live room, and its
//!   [`BoardReport`] lists what it dropped or adjusted.

mod font_metrics;
pub mod geometry;
pub mod limits;
mod model;
mod parse;
mod sha256;

use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Write};

use serde_json::{Map, Number, Value, json};
use zip::CompressionMethod;
use zip::write::SimpleFileOptions;

pub use model::{
    Anchor, Background, Board, BoardObject, Bounds, Endpoint, FontFamily, FormatVersion, Marker,
    ObjectKind, PaletteColor, Point, Route, ShapeGeometry, Stroke, StrokeStyle, TextAlign,
    VoteSession, VoteTotal,
};

use crate::archive::{open_package, read_member_bytes};
use crate::{Limits, OfficeError};
use parse::{Checker, Mode, parse_board};

/// The MIME type of a board, the content of its `mimetype` member.
pub const BOARD_MIME_TYPE: &str = "application/vnd.relybytes.board+zip";

/// An image of a board: the path `board.json` names it by, and its bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BoardMedia {
    pub path: String,
    pub bytes: Vec<u8>,
}

/// A board read from a file, with the images its objects show.
#[derive(Debug, Clone, PartialEq)]
pub struct ReadBoard {
    pub board: Board,
    pub media: Vec<BoardMedia>,
}

/// A board written to a file, with what the writer had to change to make it valid.
#[derive(Debug, Clone, PartialEq)]
pub struct WrittenBoard {
    pub bytes: Vec<u8>,
    pub report: BoardReport,
}

/// What a normalising write changed. Empty when the board was already valid.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct BoardReport {
    pub issues: Vec<BoardIssue>,
}

/// One change a normalising write made.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BoardIssue {
    /// The object it concerns, when it concerns one.
    pub object_id: Option<String>,
    pub action: IssueAction,
    pub reason: String,
}

/// Whether something was left out or corrected.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IssueAction {
    Dropped,
    Adjusted,
}

/// Read a `.rboard` file, refusing anything that breaks the format.
///
/// # Errors
///
/// `TooLarge` past the file, `board.json` or image limits; `DamagedContainer` for a zip that does
/// not open; `InvalidBoard` for a file that breaks the format (members, schema, references, image
/// types); `UnsupportedVersion` for a major version this library does not read.
pub fn read_board(bytes: &[u8], limits: &Limits) -> Result<ReadBoard, OfficeError> {
    let file_cap = limits.max_input_bytes.min(limits::MAX_FILE_BYTES);
    if bytes.len() as u64 > file_cap {
        return Err(OfficeError::TooLarge {
            what: "board".to_owned(),
            limit: file_cap,
        });
    }
    let mut package = open_package(bytes)?;
    let names = check_members(&mut package)?;

    let json_cap = limits.max_member_bytes.min(limits::MAX_BOARD_JSON_BYTES);
    let board_json = read_member_bytes(&mut package, "board.json", json_cap)?
        .ok_or_else(|| OfficeError::InvalidBoard("board.json is missing".to_owned()))?;
    let value: Value = serde_json::from_slice(&board_json)
        .map_err(|error| OfficeError::InvalidBoard(format!("board.json: {error}")))?;
    let mut checker = Checker::new(Mode::Strict);
    let board = parse_board(&value, &mut checker)?;

    let mut media = Vec::new();
    let mut total = 0u64;
    for name in names.iter().filter(|name| name.starts_with("media/")) {
        if media.len() == limits::MAX_IMAGES {
            return Err(OfficeError::InvalidBoard(format!(
                "more than {} images",
                limits::MAX_IMAGES
            )));
        }
        let bytes =
            read_member_bytes(&mut package, name, limits::MAX_IMAGE_BYTES)?.unwrap_or_default();
        total += bytes.len() as u64;
        if total > limits::MAX_TOTAL_IMAGE_BYTES {
            return Err(OfficeError::TooLarge {
                what: "the images of the board".to_owned(),
                limit: limits::MAX_TOTAL_IMAGE_BYTES,
            });
        }
        let extension = image_extension(&bytes).ok_or_else(|| {
            OfficeError::InvalidBoard(format!("{name} is not PNG, JPEG, GIF or WebP"))
        })?;
        let expected = format!("media/{}.{extension}", sha256::sha256_hex(&bytes));
        if *name != expected {
            return Err(OfficeError::InvalidBoard(format!(
                "{name} is not named after its content and type"
            )));
        }
        media.push(BoardMedia {
            path: name.clone(),
            bytes,
        });
    }
    for object in &board.objects {
        if let ObjectKind::Image { media: path, .. } = &object.kind
            && !media.iter().any(|item| item.path == *path)
        {
            return Err(OfficeError::InvalidBoard(format!(
                "object {}: {path} is not in the file",
                object.id
            )));
        }
    }
    Ok(ReadBoard { board, media })
}

/// The members a board may hold: `mimetype` first, stored and exact; `board.json`; images named
/// `media/<64 hex>.<extension>`; nothing else, no name twice, no path leaving the archive.
fn check_members(package: &mut zip::ZipArchive<Cursor<&[u8]>>) -> Result<Vec<String>, OfficeError> {
    let mut names = Vec::with_capacity(package.len());
    for index in 0..package.len() {
        let member = package
            .by_index_raw(index)
            .map_err(|error| OfficeError::DamagedContainer(error.to_string()))?;
        let name = member
            .name()
            .map_err(|error| OfficeError::DamagedContainer(error.to_string()))?
            .into_owned();
        names.push((name, member.compression()));
    }
    match names.first() {
        Some((name, CompressionMethod::Stored)) if name == "mimetype" => {}
        _ => {
            return Err(OfficeError::InvalidBoard(
                "mimetype is not the first member, stored".to_owned(),
            ));
        }
    }
    let mimetype = read_member_bytes(package, "mimetype", 256)?.unwrap_or_default();
    if mimetype != BOARD_MIME_TYPE.as_bytes() {
        return Err(OfficeError::InvalidBoard(
            "mimetype is not the board MIME type".to_owned(),
        ));
    }
    let mut seen = HashSet::new();
    for (name, _) in &names {
        if !seen.insert(name.as_str()) {
            return Err(OfficeError::InvalidBoard(format!("{name} appears twice")));
        }
        let allowed = name == "mimetype" || name == "board.json" || is_media_name(name);
        if !allowed {
            return Err(OfficeError::InvalidBoard(format!(
                "{name:?} is not a member a board holds"
            )));
        }
    }
    Ok(names.into_iter().map(|(name, _)| name).collect())
}

fn is_media_name(name: &str) -> bool {
    let Some(file) = name.strip_prefix("media/") else {
        return false;
    };
    let Some((hash, extension)) = file.split_once('.') else {
        return false;
    };
    hash.len() == 64
        && hash
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
        && matches!(extension, "png" | "jpg" | "gif" | "webp")
}

/// The extension of an image the format accepts, proven by its bytes.
fn image_extension(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("gif")
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else {
        None
    }
}

/// Write a board to a `.rboard` file from the JSON a live room holds, normalising it: objects
/// that cannot be kept are dropped, values out of range are brought into range, and every image
/// is checked again and renamed after its content. The report lists each change.
///
/// `media` holds the bytes of the images, under the paths the board's image objects name.
///
/// # Errors
///
/// `InvalidBoard` when `board_json` is not a JSON object with a valid `formatVersion`;
/// `UnsupportedVersion` for a later major; `TooLarge` when the normalised `board.json` is past its
/// limit.
pub fn write_board(board_json: &[u8], media: &[BoardMedia]) -> Result<WrittenBoard, OfficeError> {
    let value: Value = serde_json::from_slice(board_json)
        .map_err(|error| OfficeError::InvalidBoard(format!("board.json: {error}")))?;
    let mut checker = Checker::new(Mode::Normalise);
    let mut board = parse_board(&value, &mut checker)?;
    board.format_version = FormatVersion::CURRENT;

    let given: HashMap<&str, &[u8]> = media
        .iter()
        .map(|item| (item.path.as_str(), item.bytes.as_slice()))
        .collect();
    let mut stored: Vec<BoardMedia> = Vec::new();
    let mut total = 0u64;
    let mut keep = Vec::with_capacity(board.objects.len());
    for mut object in std::mem::take(&mut board.objects) {
        if let ObjectKind::Image { media: path, .. } = &mut object.kind {
            match place_image(given.get(path.as_str()).copied(), &mut stored, &mut total) {
                Ok(canonical) => *path = canonical,
                Err(reason) => {
                    checker.fault(Some(&object.id), IssueAction::Dropped, reason)?;
                    continue;
                }
            }
        }
        keep.push(object);
    }
    board.objects = keep;
    // An object dropped here may have been a frame or a connector's end.
    let value = board_to_json(&board);
    let mut recheck = Checker::new(Mode::Normalise);
    let board = parse_board(&value, &mut recheck)?;
    checker.issues.append(&mut recheck.issues);

    let json = serde_json::to_vec(&board_to_json(&board))
        .map_err(|error| OfficeError::InvalidBoard(error.to_string()))?;
    if json.len() as u64 > limits::MAX_BOARD_JSON_BYTES {
        return Err(OfficeError::TooLarge {
            what: "board.json".to_owned(),
            limit: limits::MAX_BOARD_JSON_BYTES,
        });
    }
    let bytes = package(&json, &stored)
        .map_err(|error| OfficeError::DamagedContainer(error.to_string()))?;
    Ok(WrittenBoard {
        bytes,
        report: BoardReport {
            issues: checker.issues,
        },
    })
}

/// Read the JSON a live room holds into a board, normalising it as [`write_board`] does but
/// leaving images aside: an image object keeps the path it names. The report lists each change.
///
/// # Errors
///
/// `InvalidBoard` when `board_json` is not a JSON object with a valid `formatVersion`;
/// `UnsupportedVersion` for a later major.
pub fn normalise_board(board_json: &[u8]) -> Result<(Board, BoardReport), OfficeError> {
    let value: Value = serde_json::from_slice(board_json)
        .map_err(|error| OfficeError::InvalidBoard(format!("board.json: {error}")))?;
    let mut checker = Checker::new(Mode::Normalise);
    let board = parse_board(&value, &mut checker)?;
    Ok((
        board,
        BoardReport {
            issues: checker.issues,
        },
    ))
}

/// Checks one image and gives the path it is stored under, sharing the member with an identical
/// image already stored.
fn place_image(
    bytes: Option<&[u8]>,
    stored: &mut Vec<BoardMedia>,
    total: &mut u64,
) -> Result<String, String> {
    let bytes = bytes.ok_or("its image is missing")?;
    let extension = image_extension(bytes).ok_or("its image is not PNG, JPEG, GIF or WebP")?;
    if bytes.len() as u64 > limits::MAX_IMAGE_BYTES {
        return Err(format!(
            "its image is larger than {} bytes",
            limits::MAX_IMAGE_BYTES
        ));
    }
    let path = format!("media/{}.{extension}", sha256::sha256_hex(bytes));
    if stored.iter().any(|item| item.path == path) {
        return Ok(path);
    }
    if stored.len() == limits::MAX_IMAGES {
        return Err(format!("past the limit of {} images", limits::MAX_IMAGES));
    }
    if *total + bytes.len() as u64 > limits::MAX_TOTAL_IMAGE_BYTES {
        return Err(format!(
            "past the limit of {} bytes of images",
            limits::MAX_TOTAL_IMAGE_BYTES
        ));
    }
    *total += bytes.len() as u64;
    stored.push(BoardMedia {
        path: path.clone(),
        bytes: bytes.to_vec(),
    });
    Ok(path)
}

fn package(json: &[u8], media: &[BoardMedia]) -> zip::result::ZipResult<Vec<u8>> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    zip.start_file("mimetype", stored)?;
    zip.write_all(BOARD_MIME_TYPE.as_bytes())?;
    zip.start_file("board.json", SimpleFileOptions::default())?;
    zip.write_all(json)?;
    for item in media {
        // Images are compressed already.
        zip.start_file(item.path.as_str(), stored)?;
        zip.write_all(&item.bytes)?;
    }
    Ok(zip.finish()?.into_inner())
}

/// The board as `board.json` holds it.
#[must_use]
pub fn board_to_json(board: &Board) -> Value {
    let background = match board.background {
        Background::Dots => "dots",
        Background::Squares => "squares",
        Background::Plain => "plain",
    };
    json!({
        "formatVersion": board.format_version.to_string(),
        "canvas": { "background": background },
        "objects": board.objects.iter().map(object_to_json).collect::<Vec<_>>(),
        "votes": board.votes.iter().map(vote_to_json).collect::<Vec<_>>(),
    })
}

fn number(value: f64) -> Value {
    // A whole number is written without a fraction; every number here is finite and in range.
    #[allow(clippy::cast_possible_truncation)]
    if value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0 {
        return Value::from(value as i64);
    }
    Number::from_f64(value).map_or(Value::Null, Value::Number)
}

fn point(point: Point) -> Value {
    Value::Array(vec![number(point.x), number(point.y)])
}

#[expect(
    clippy::too_many_lines,
    reason = "one match over the object types of the format"
)]
fn object_to_json(object: &BoardObject) -> Value {
    let mut fields = Map::new();
    fields.insert("id".to_owned(), Value::from(object.id.clone()));
    fields.insert("type".to_owned(), Value::from(object.kind.type_name()));
    if let Some(frame_id) = &object.frame_id {
        fields.insert("frameId".to_owned(), Value::from(frame_id.clone()));
    }
    if let Some(bounds) = object.kind.bounds() {
        fields.insert("x".to_owned(), number(bounds.x));
        fields.insert("y".to_owned(), number(bounds.y));
        fields.insert("width".to_owned(), number(bounds.width));
        fields.insert("height".to_owned(), number(bounds.height));
    }
    let mut put = |name: &str, value: Value| {
        fields.insert(name.to_owned(), value);
    };
    match &object.kind {
        ObjectKind::Note {
            rotation,
            text,
            color,
            font_size,
            text_align,
            ..
        } => {
            put("rotation", number(*rotation));
            put("text", Value::from(text.clone()));
            put("color", Value::from(color.key()));
            put("fontSize", number(*font_size));
            put(
                "textAlign",
                Value::from(match text_align {
                    TextAlign::Left => "left",
                    TextAlign::Center => "center",
                    TextAlign::Right => "right",
                }),
            );
        }
        ObjectKind::Shape {
            rotation,
            geometry,
            fill,
            stroke,
            text,
            font_size,
            ..
        } => {
            put("rotation", number(*rotation));
            put(
                "geometry",
                Value::from(match geometry {
                    ShapeGeometry::Rectangle => "rectangle",
                    ShapeGeometry::RoundedRectangle => "roundedRectangle",
                    ShapeGeometry::Ellipse => "ellipse",
                    ShapeGeometry::Diamond => "diamond",
                    ShapeGeometry::Triangle => "triangle",
                }),
            );
            put("fill", fill_to_json(*fill));
            put("stroke", stroke_to_json(stroke));
            put("text", Value::from(text.clone()));
            put("fontSize", number(*font_size));
        }
        ObjectKind::Text {
            rotation,
            text,
            font_family,
            font_size,
            bold,
            italic,
            color,
            ..
        } => {
            put("rotation", number(*rotation));
            put("text", Value::from(text.clone()));
            put(
                "fontFamily",
                Value::from(match font_family {
                    FontFamily::Sans => "sans",
                    FontFamily::Serif => "serif",
                    FontFamily::Mono => "mono",
                }),
            );
            put("fontSize", number(*font_size));
            put("bold", Value::from(*bold));
            put("italic", Value::from(*italic));
            put("color", Value::from(color.key()));
        }
        ObjectKind::Connector {
            from,
            to,
            route,
            points,
            start_marker,
            end_marker,
            stroke,
            label,
        } => {
            put("from", endpoint_to_json(from));
            put("to", endpoint_to_json(to));
            put(
                "route",
                Value::from(match route {
                    Route::Straight => "straight",
                    Route::Elbow => "elbow",
                    Route::Curved => "curved",
                }),
            );
            put("points", points.iter().copied().map(point).collect());
            put("startMarker", marker_to_json(*start_marker));
            put("endMarker", marker_to_json(*end_marker));
            put("stroke", stroke_to_json(stroke));
            put("label", Value::from(label.clone()));
        }
        ObjectKind::Ink {
            points,
            color,
            width,
            ..
        } => {
            put("points", points.iter().copied().map(point).collect());
            put("color", Value::from(color.key()));
            put("strokeWidth", number(*width));
        }
        ObjectKind::Image {
            rotation,
            media,
            alt_text,
            ..
        } => {
            put("rotation", number(*rotation));
            put("media", Value::from(media.clone()));
            put("altText", Value::from(alt_text.clone()));
        }
        ObjectKind::Frame { title, fill, .. } => {
            put("title", Value::from(title.clone()));
            put("fill", fill_to_json(*fill));
        }
    }
    Value::Object(fields)
}

fn fill_to_json(fill: Option<PaletteColor>) -> Value {
    Value::from(fill.map_or("none", PaletteColor::key))
}

fn stroke_to_json(stroke: &Stroke) -> Value {
    json!({
        "color": stroke.color.key(),
        "width": number(stroke.width),
        "style": match stroke.style {
            StrokeStyle::Solid => "solid",
            StrokeStyle::Dashed => "dashed",
            StrokeStyle::Dotted => "dotted",
        },
    })
}

fn marker_to_json(marker: Marker) -> Value {
    Value::from(match marker {
        Marker::None => "none",
        Marker::Arrow => "arrow",
    })
}

fn endpoint_to_json(endpoint: &Endpoint) -> Value {
    match endpoint {
        Endpoint::Attached { object_id, anchor } => json!({
            "objectId": object_id,
            "anchor": match anchor {
                Anchor::Top => "top",
                Anchor::Right => "right",
                Anchor::Bottom => "bottom",
                Anchor::Left => "left",
                Anchor::Center => "center",
            },
        }),
        Endpoint::Free(free) => json!({ "point": point(*free) }),
    }
}

fn vote_to_json(vote: &VoteSession) -> Value {
    let mut fields = Map::new();
    fields.insert("id".to_owned(), Value::from(vote.id.clone()));
    fields.insert("endedAt".to_owned(), Value::from(vote.ended_at.clone()));
    fields.insert(
        "endedAutomatically".to_owned(),
        Value::from(vote.ended_automatically),
    );
    fields.insert(
        "votesPerPerson".to_owned(),
        Value::from(vote.votes_per_person),
    );
    if let Some(frame_id) = &vote.frame_id {
        fields.insert("frameId".to_owned(), Value::from(frame_id.clone()));
    }
    fields.insert(
        "totals".to_owned(),
        vote.totals
            .iter()
            .map(|total| json!({ "objectId": total.object_id, "count": total.count }))
            .collect(),
    );
    Value::Object(fields)
}

/// The text of a board in reading order: each frame from top to bottom then left to right, its
/// title then its objects in the same order, then the objects outside any frame.
#[must_use]
pub fn board_text(board: &Board) -> Vec<String> {
    fn position(object: &BoardObject) -> (f64, f64) {
        match &object.kind {
            ObjectKind::Connector { points, from, .. } => points
                .first()
                .copied()
                .or(match from {
                    Endpoint::Free(point) => Some(*point),
                    Endpoint::Attached { .. } => None,
                })
                .map_or((0.0, 0.0), |point| (point.y, point.x)),
            kind => kind
                .bounds()
                .map_or((0.0, 0.0), |bounds| (bounds.y, bounds.x)),
        }
    }
    fn sorted(mut objects: Vec<&BoardObject>) -> Vec<&BoardObject> {
        objects.sort_by(|left, right| {
            let (left_y, left_x) = position(left);
            let (right_y, right_x) = position(right);
            left_y.total_cmp(&right_y).then(left_x.total_cmp(&right_x))
        });
        objects
    }
    let own_text = |object: &BoardObject| -> Option<String> {
        let text = match &object.kind {
            ObjectKind::Note { text, .. }
            | ObjectKind::Shape { text, .. }
            | ObjectKind::Text { text, .. } => text,
            ObjectKind::Connector { label, .. } => label,
            ObjectKind::Image { alt_text, .. } => alt_text,
            ObjectKind::Frame { title, .. } => title,
            ObjectKind::Ink { .. } => return None,
        };
        let trimmed = text.trim();
        (!trimmed.is_empty()).then(|| trimmed.to_owned())
    };

    let mut lines = Vec::new();
    let frames = sorted(
        board
            .objects
            .iter()
            .filter(|object| matches!(object.kind, ObjectKind::Frame { .. }))
            .collect(),
    );
    for frame in frames {
        lines.extend(own_text(frame));
        let members = sorted(
            board
                .objects
                .iter()
                .filter(|object| object.frame_id.as_deref() == Some(frame.id.as_str()))
                .collect(),
        );
        lines.extend(members.into_iter().filter_map(own_text));
    }
    let loose = sorted(
        board
            .objects
            .iter()
            .filter(|object| {
                object.frame_id.is_none() && !matches!(object.kind, ObjectKind::Frame { .. })
            })
            .collect(),
    );
    lines.extend(loose.into_iter().filter_map(own_text));
    lines
}

#[cfg(test)]
mod tests;
