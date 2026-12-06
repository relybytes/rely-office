// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! `board.json` to [`Board`], in one of two modes. A strict read refuses the first thing that
//! breaks the format; a normalising read keeps what it can, drops or adjusts the rest and says
//! so, because what a live room holds comes from browsers nobody vouches for.

use std::collections::{HashMap, HashSet};

use serde_json::{Map, Value};

use super::limits;
use super::model::{
    Anchor, Background, Board, BoardObject, Bounds, Endpoint, FontFamily, FormatVersion, Marker,
    ObjectKind, PaletteColor, Point, Route, ShapeGeometry, Stroke, StrokeStyle, TextAlign,
    VoteSession, VoteTotal,
};
use super::{BoardIssue, IssueAction};
use crate::OfficeError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Mode {
    Strict,
    Normalise,
}

/// Records what a normalising read changed; in a strict read, the first fault is the error.
pub(crate) struct Checker {
    mode: Mode,
    pub(crate) issues: Vec<BoardIssue>,
}

impl Checker {
    pub(crate) fn new(mode: Mode) -> Self {
        Self {
            mode,
            issues: Vec::new(),
        }
    }

    pub(crate) fn fault(
        &mut self,
        object_id: Option<&str>,
        action: IssueAction,
        reason: impl Into<String>,
    ) -> Result<(), OfficeError> {
        let reason = reason.into();
        match self.mode {
            Mode::Strict => Err(OfficeError::InvalidBoard(match object_id {
                Some(id) => format!("object {id}: {reason}"),
                None => reason,
            })),
            Mode::Normalise => {
                self.issues.push(BoardIssue {
                    object_id: object_id.map(str::to_owned),
                    action,
                    reason,
                });
                Ok(())
            }
        }
    }
}

/// A fault that drops the object it was found in.
struct Drop(String);

type Field<T> = Result<T, Drop>;

pub(crate) fn parse_board(value: &Value, checker: &mut Checker) -> Result<Board, OfficeError> {
    let Some(root) = value.as_object() else {
        return Err(OfficeError::InvalidBoard(
            "board.json is not an object".to_owned(),
        ));
    };
    let format_version = parse_version(root.get("formatVersion"))?;

    let background = match root
        .get("canvas")
        .and_then(|canvas| canvas.get("background"))
    {
        None => Background::Dots,
        Some(value) => match value.as_str() {
            Some("dots") => Background::Dots,
            Some("squares") => Background::Squares,
            Some("plain") => Background::Plain,
            _ => {
                checker.fault(None, IssueAction::Adjusted, "unknown canvas background")?;
                Background::Dots
            }
        },
    };

    let raw_objects = match root.get("objects") {
        None => &[][..],
        Some(Value::Array(objects)) => objects.as_slice(),
        Some(_) => {
            return Err(OfficeError::InvalidBoard(
                "objects is not a list".to_owned(),
            ));
        }
    };
    if raw_objects.len() > limits::MAX_OBJECTS {
        checker.fault(
            None,
            IssueAction::Dropped,
            format!(
                "{} objects past the limit of {}",
                raw_objects.len() - limits::MAX_OBJECTS,
                limits::MAX_OBJECTS
            ),
        )?;
    }

    let mut objects = Vec::new();
    let mut seen = HashSet::new();
    let mut text_left = limits::MAX_BOARD_TEXT_CHARS;
    for raw in raw_objects.iter().take(limits::MAX_OBJECTS) {
        let id = raw.get("id").and_then(Value::as_str);
        match parse_object(raw, checker, &mut text_left) {
            Ok(object) if seen.insert(object.id.clone()) => objects.push(object),
            Ok(object) => {
                checker.fault(Some(&object.id), IssueAction::Dropped, "duplicate id")?;
            }
            Err(Drop(reason)) => checker.fault(id, IssueAction::Dropped, reason)?,
        }
    }

    resolve_frames(&mut objects, checker)?;
    resolve_connectors(&mut objects, checker)?;
    let votes = parse_votes(root.get("votes"), &objects, checker)?;

    Ok(Board {
        format_version,
        background,
        objects,
        votes,
    })
}

fn parse_version(value: Option<&Value>) -> Result<FormatVersion, OfficeError> {
    let text = value.and_then(Value::as_str).ok_or_else(|| {
        OfficeError::InvalidBoard("formatVersion is missing or not text".to_owned())
    })?;
    let parsed = text.split_once('.').and_then(|(major, minor)| {
        let digits = |part: &str| {
            (!part.is_empty() && part.len() <= 4 && part.bytes().all(|byte| byte.is_ascii_digit()))
                .then(|| part.parse::<u32>().ok())
                .flatten()
        };
        Some(FormatVersion {
            major: digits(major)?,
            minor: digits(minor)?,
        })
    });
    let version = parsed.ok_or_else(|| {
        OfficeError::InvalidBoard(format!("formatVersion {text:?} is not major.minor"))
    })?;
    if version.major != FormatVersion::CURRENT.major {
        return Err(OfficeError::UnsupportedVersion(format!(
            "board format {version}, this library reads {}.x",
            FormatVersion::CURRENT.major
        )));
    }
    Ok(version)
}

#[expect(
    clippy::too_many_lines,
    reason = "one match over the object types of the format"
)]
fn parse_object(raw: &Value, checker: &mut Checker, text_left: &mut usize) -> Field<BoardObject> {
    let object = raw
        .as_object()
        .ok_or_else(|| Drop("an object is not a JSON object".to_owned()))?;
    let id = object
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| Drop("missing id".to_owned()))?;
    if !is_valid_id(id) {
        return Err(Drop(
            "id is not 1 to 64 characters among A-Z a-z 0-9 . _ -".to_owned(),
        ));
    }
    let frame_id = match object.get("frameId") {
        None | Some(Value::Null) => None,
        Some(Value::String(frame)) if is_valid_id(frame) => Some(frame.clone()),
        Some(_) => return Err(Drop("frameId is not an id".to_owned())),
    };

    let mut reader = Reader {
        object,
        id,
        checker,
        text_left,
    };
    let type_name = object
        .get("type")
        .and_then(Value::as_str)
        .ok_or_else(|| Drop("missing type".to_owned()))?;
    let kind = match type_name {
        "note" => ObjectKind::Note {
            bounds: reader.bounds()?,
            rotation: reader.rotation()?,
            text: reader.text("text", limits::MAX_OBJECT_TEXT_CHARS)?,
            color: reader.color("color", PaletteColor::Yellow)?,
            font_size: reader.font_size()?,
            text_align: reader.choice(
                "textAlign",
                TextAlign::Center,
                &[
                    ("left", TextAlign::Left),
                    ("center", TextAlign::Center),
                    ("right", TextAlign::Right),
                ],
            )?,
        },
        "shape" => ObjectKind::Shape {
            bounds: reader.bounds()?,
            rotation: reader.rotation()?,
            geometry: reader.choice(
                "geometry",
                ShapeGeometry::Rectangle,
                &[
                    ("rectangle", ShapeGeometry::Rectangle),
                    ("roundedRectangle", ShapeGeometry::RoundedRectangle),
                    ("ellipse", ShapeGeometry::Ellipse),
                    ("diamond", ShapeGeometry::Diamond),
                    ("triangle", ShapeGeometry::Triangle),
                ],
            )?,
            fill: reader.fill()?,
            stroke: reader.stroke()?,
            text: reader.text("text", limits::MAX_OBJECT_TEXT_CHARS)?,
            font_size: reader.font_size()?,
        },
        "text" => ObjectKind::Text {
            bounds: reader.bounds()?,
            rotation: reader.rotation()?,
            text: reader.text("text", limits::MAX_OBJECT_TEXT_CHARS)?,
            font_family: reader.choice(
                "fontFamily",
                FontFamily::Sans,
                &[
                    ("sans", FontFamily::Sans),
                    ("serif", FontFamily::Serif),
                    ("mono", FontFamily::Mono),
                ],
            )?,
            font_size: reader.font_size()?,
            bold: reader.flag("bold")?,
            italic: reader.flag("italic")?,
            color: reader.color("color", PaletteColor::Black)?,
        },
        "connector" => ObjectKind::Connector {
            from: reader.endpoint("from")?,
            to: reader.endpoint("to")?,
            route: reader.choice(
                "route",
                Route::Straight,
                &[
                    ("straight", Route::Straight),
                    ("elbow", Route::Elbow),
                    ("curved", Route::Curved),
                ],
            )?,
            points: reader.points(limits::MAX_CONNECTOR_POINTS, 0)?,
            start_marker: reader.marker("startMarker", Marker::None)?,
            end_marker: reader.marker("endMarker", Marker::Arrow)?,
            stroke: reader.stroke()?,
            label: reader.text("label", limits::MAX_LABEL_CHARS)?,
        },
        "ink" => ObjectKind::Ink {
            bounds: reader.bounds()?,
            points: reader.points(limits::MAX_INK_POINTS, 1)?,
            color: reader.color("color", PaletteColor::Black)?,
            width: reader.number("strokeWidth", 3.0, 1.0, 32.0)?,
        },
        "image" => ObjectKind::Image {
            bounds: reader.bounds()?,
            rotation: reader.rotation()?,
            media: object
                .get("media")
                .and_then(Value::as_str)
                .ok_or_else(|| Drop("an image without media".to_owned()))?
                .to_owned(),
            alt_text: reader.text("altText", limits::MAX_ALT_TEXT_CHARS)?,
        },
        "frame" => ObjectKind::Frame {
            bounds: reader.bounds()?,
            title: reader.text("title", limits::MAX_LABEL_CHARS)?,
            fill: reader.fill()?,
        },
        other => return Err(Drop(format!("unknown type {other:?}"))),
    };

    Ok(BoardObject {
        id: id.to_owned(),
        frame_id,
        kind,
    })
}

pub(crate) fn is_valid_id(id: &str) -> bool {
    (1..=limits::MAX_ID_CHARS).contains(&id.len())
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
}

/// Reads the fields of one object; a fault drops the object in both modes unless the field has a
/// safe correction, which a strict read still refuses.
struct Reader<'a> {
    object: &'a Map<String, Value>,
    id: &'a str,
    checker: &'a mut Checker,
    text_left: &'a mut usize,
}

impl Reader<'_> {
    fn adjust(&mut self, reason: String) -> Field<()> {
        // In a strict read the fault drops the object, and the drop is what refuses the file.
        match self
            .checker
            .fault(Some(self.id), IssueAction::Adjusted, reason.clone())
        {
            Ok(()) => Ok(()),
            Err(_) => Err(Drop(reason)),
        }
    }

    fn bounds(&mut self) -> Field<Bounds> {
        let coordinate = |reader: &Self, name: &str| -> Field<f64> {
            let value = finite(reader.object.get(name))
                .ok_or_else(|| Drop(format!("{name} is missing or not a number")))?;
            if value.abs() > limits::MAX_COORDINATE {
                return Err(Drop(format!("{name} is outside the board")));
            }
            Ok(value)
        };
        let x = coordinate(self, "x")?;
        let y = coordinate(self, "y")?;
        let mut side = |name: &str| -> Field<f64> {
            let value = finite(self.object.get(name))
                .ok_or_else(|| Drop(format!("{name} is missing or not a number")))?;
            let clamped = value.clamp(limits::MIN_SIDE, limits::MAX_SIDE);
            if (clamped - value).abs() > f64::EPSILON {
                self.adjust(format!("{name} {value} brought into range"))?;
            }
            Ok(clamped)
        };
        let width = side("width")?;
        let height = side("height")?;
        Ok(Bounds {
            x,
            y,
            width,
            height,
        })
    }

    fn rotation(&mut self) -> Field<f64> {
        match self.object.get("rotation") {
            None | Some(Value::Null) => Ok(0.0),
            value => {
                let degrees =
                    finite(value).ok_or_else(|| Drop("rotation is not a number".to_owned()))?;
                let normalised = degrees.rem_euclid(360.0);
                if (normalised - degrees).abs() > f64::EPSILON {
                    self.adjust(format!("rotation {degrees} brought between 0 and 360"))?;
                }
                Ok(normalised)
            }
        }
    }

    fn number(&mut self, name: &str, default: f64, min: f64, max: f64) -> Field<f64> {
        match self.object.get(name) {
            None | Some(Value::Null) => Ok(default),
            value => {
                let number =
                    finite(value).ok_or_else(|| Drop(format!("{name} is not a number")))?;
                let clamped = number.clamp(min, max);
                if (clamped - number).abs() > f64::EPSILON {
                    self.adjust(format!("{name} {number} brought between {min} and {max}"))?;
                }
                Ok(clamped)
            }
        }
    }

    fn font_size(&mut self) -> Field<f64> {
        self.number(
            "fontSize",
            limits::DEFAULT_FONT_SIZE,
            limits::MIN_FONT_SIZE,
            limits::MAX_FONT_SIZE,
        )
    }

    fn flag(&mut self, name: &str) -> Field<bool> {
        match self.object.get(name) {
            None | Some(Value::Null) => Ok(false),
            Some(Value::Bool(flag)) => Ok(*flag),
            Some(_) => {
                self.adjust(format!("{name} is not true or false"))?;
                Ok(false)
            }
        }
    }

    fn choice<T: Copy>(&mut self, name: &str, default: T, choices: &[(&str, T)]) -> Field<T> {
        match self.object.get(name) {
            None | Some(Value::Null) => Ok(default),
            Some(value) => {
                let found = value.as_str().and_then(|key| {
                    choices
                        .iter()
                        .find(|(choice, _)| *choice == key)
                        .map(|(_, item)| *item)
                });
                if let Some(item) = found {
                    Ok(item)
                } else {
                    self.adjust(format!("unknown {name}"))?;
                    Ok(default)
                }
            }
        }
    }

    fn color(&mut self, name: &str, default: PaletteColor) -> Field<PaletteColor> {
        let Some(value) = self.object.get(name).filter(|value| !value.is_null()) else {
            return Ok(default);
        };
        if let Some(color) = value.as_str().and_then(PaletteColor::from_key) {
            Ok(color)
        } else {
            self.adjust(format!("{name} is not a palette colour"))?;
            Ok(default)
        }
    }

    fn fill(&mut self) -> Field<Option<PaletteColor>> {
        let Some(value) = self.object.get("fill").filter(|value| !value.is_null()) else {
            return Ok(None);
        };
        if value.as_str() == Some("none") {
            return Ok(None);
        }
        if let Some(color) = value.as_str().and_then(PaletteColor::from_key) {
            Ok(Some(color))
        } else {
            self.adjust("fill is not a palette colour".to_owned())?;
            Ok(None)
        }
    }

    fn stroke(&mut self) -> Field<Stroke> {
        let Some(stroke) = self.object.get("stroke").filter(|value| !value.is_null()) else {
            return Ok(Stroke::default());
        };
        let Some(stroke) = stroke.as_object() else {
            self.adjust("stroke is not an object".to_owned())?;
            return Ok(Stroke::default());
        };
        let mut inner = Reader {
            object: stroke,
            id: self.id,
            checker: &mut *self.checker,
            text_left: &mut *self.text_left,
        };
        Ok(Stroke {
            color: inner.color("color", PaletteColor::Black)?,
            width: inner.number("width", 2.0, 1.0, 16.0)?,
            style: inner.choice(
                "style",
                StrokeStyle::Solid,
                &[
                    ("solid", StrokeStyle::Solid),
                    ("dashed", StrokeStyle::Dashed),
                    ("dotted", StrokeStyle::Dotted),
                ],
            )?,
        })
    }

    fn marker(&mut self, name: &str, default: Marker) -> Field<Marker> {
        self.choice(
            name,
            default,
            &[("none", Marker::None), ("arrow", Marker::Arrow)],
        )
    }

    /// Plain text with line breaks: other control characters are removed, and the text is cut at
    /// its own limit and at what is left of the whole board's.
    fn text(&mut self, name: &str, max_chars: usize) -> Field<String> {
        let raw = match self.object.get(name) {
            None | Some(Value::Null) => return Ok(String::new()),
            Some(Value::String(text)) => text,
            Some(_) => return Err(Drop(format!("{name} is not text"))),
        };
        let mut text: String = raw
            .chars()
            .filter(|character| !character.is_control() || matches!(character, '\n' | '\t'))
            .collect();
        if text.len() != raw.len() {
            self.adjust(format!("control characters removed from {name}"))?;
        }
        let allowed = max_chars.min(*self.text_left);
        if text.chars().count() > allowed {
            text = text.chars().take(allowed).collect();
            self.adjust(format!("{name} cut to {allowed} characters"))?;
        }
        *self.text_left -= text.chars().count();
        Ok(text)
    }

    fn points(&mut self, max: usize, min: usize) -> Field<Vec<Point>> {
        let raw = match self.object.get("points") {
            None | Some(Value::Null) => &[][..],
            Some(Value::Array(points)) => points.as_slice(),
            Some(_) => return Err(Drop("points is not a list".to_owned())),
        };
        if raw.len() > max {
            return Err(Drop(format!("more than {max} points")));
        }
        let points = raw
            .iter()
            .map(parse_point)
            .collect::<Option<Vec<_>>>()
            .ok_or_else(|| Drop("a point is not [x, y] on the board".to_owned()))?;
        if points.len() < min {
            return Err(Drop(format!("fewer than {min} points")));
        }
        Ok(points)
    }

    fn endpoint(&mut self, name: &str) -> Field<Endpoint> {
        let end = self
            .object
            .get(name)
            .and_then(Value::as_object)
            .ok_or_else(|| Drop(format!("{name} is missing")))?;
        if let Some(object_id) = end.get("objectId") {
            let object_id = object_id
                .as_str()
                .filter(|id| is_valid_id(id))
                .ok_or_else(|| Drop(format!("{name}.objectId is not an id")))?;
            let mut inner = Reader {
                object: end,
                id: self.id,
                checker: &mut *self.checker,
                text_left: &mut *self.text_left,
            };
            let anchor = inner.choice(
                "anchor",
                Anchor::Center,
                &[
                    ("top", Anchor::Top),
                    ("right", Anchor::Right),
                    ("bottom", Anchor::Bottom),
                    ("left", Anchor::Left),
                    ("center", Anchor::Center),
                ],
            )?;
            return Ok(Endpoint::Attached {
                object_id: object_id.to_owned(),
                anchor,
            });
        }
        end.get("point")
            .and_then(parse_point)
            .map(Endpoint::Free)
            .ok_or_else(|| Drop(format!("{name} has neither objectId nor point")))
    }
}

fn finite(value: Option<&Value>) -> Option<f64> {
    value
        .and_then(Value::as_f64)
        .filter(|number| number.is_finite())
}

fn parse_point(value: &Value) -> Option<Point> {
    let pair = value.as_array().filter(|pair| pair.len() == 2)?;
    let x = finite(pair.first())?;
    let y = finite(pair.get(1))?;
    (x.abs() <= limits::MAX_COORDINATE && y.abs() <= limits::MAX_COORDINATE)
        .then_some(Point { x, y })
}

/// A frame belongs to no frame, a member names a frame that exists, and there are at most
/// [`limits::MAX_FRAMES`] frames.
fn resolve_frames(
    objects: &mut Vec<BoardObject>,
    checker: &mut Checker,
) -> Result<(), OfficeError> {
    let mut frames = 0;
    let mut dropped = Vec::new();
    for (index, object) in objects.iter().enumerate() {
        if matches!(object.kind, ObjectKind::Frame { .. }) {
            frames += 1;
            if frames > limits::MAX_FRAMES {
                checker.fault(
                    Some(&object.id),
                    IssueAction::Dropped,
                    format!("past the limit of {} frames", limits::MAX_FRAMES),
                )?;
                dropped.push(index);
            }
        }
    }
    for index in dropped.into_iter().rev() {
        objects.remove(index);
    }

    let frame_ids: HashSet<String> = objects
        .iter()
        .filter(|object| matches!(object.kind, ObjectKind::Frame { .. }))
        .map(|object| object.id.clone())
        .collect();
    for object in objects.iter_mut() {
        let Some(frame_id) = &object.frame_id else {
            continue;
        };
        let reason = if matches!(object.kind, ObjectKind::Frame { .. }) {
            "a frame cannot belong to a frame"
        } else if !frame_ids.contains(frame_id) {
            "frameId names no frame"
        } else {
            continue;
        };
        checker.fault(Some(&object.id), IssueAction::Adjusted, reason)?;
        object.frame_id = None;
    }
    Ok(())
}

/// A connector attaches only to an object with bounds; an end whose object is gone becomes a
/// free point where the connector's route ended, and a connector left with no way to place
/// that end is dropped.
fn resolve_connectors(
    objects: &mut Vec<BoardObject>,
    checker: &mut Checker,
) -> Result<(), OfficeError> {
    let attachable: HashSet<String> = objects
        .iter()
        .filter(|object| object.kind.bounds().is_some())
        .map(|object| object.id.clone())
        .collect();
    let mut dropped = Vec::new();
    for (index, object) in objects.iter_mut().enumerate() {
        let ObjectKind::Connector {
            from, to, points, ..
        } = &mut object.kind
        else {
            continue;
        };
        for (end, fallback) in [
            (from, points.first().copied()),
            (to, points.last().copied()),
        ] {
            let Endpoint::Attached { object_id, .. } = end else {
                continue;
            };
            if attachable.contains(object_id.as_str()) {
                continue;
            }
            let Some(point) = fallback else {
                checker.fault(
                    Some(&object.id),
                    IssueAction::Dropped,
                    "an end attached to no object, with no route to place it",
                )?;
                dropped.push(index);
                break;
            };
            checker.fault(
                Some(&object.id),
                IssueAction::Adjusted,
                "an end attached to no object became a free point",
            )?;
            *end = Endpoint::Free(point);
        }
    }
    for index in dropped.into_iter().rev() {
        objects.remove(index);
    }
    Ok(())
}

fn parse_votes(
    value: Option<&Value>,
    objects: &[BoardObject],
    checker: &mut Checker,
) -> Result<Vec<VoteSession>, OfficeError> {
    let raw = match value {
        None | Some(Value::Null) => return Ok(Vec::new()),
        Some(Value::Array(votes)) => votes,
        Some(_) => {
            checker.fault(None, IssueAction::Dropped, "votes is not a list")?;
            return Ok(Vec::new());
        }
    };
    let kinds: HashMap<&str, &ObjectKind> = objects
        .iter()
        .map(|object| (object.id.as_str(), &object.kind))
        .collect();
    let mut sessions = Vec::new();
    for raw in raw.iter().take(limits::MAX_VOTE_SESSIONS) {
        match parse_vote(raw, &kinds, checker)? {
            Ok(session) => sessions.push(session),
            Err(Drop(reason)) => checker.fault(None, IssueAction::Dropped, reason)?,
        }
    }
    if raw.len() > limits::MAX_VOTE_SESSIONS {
        checker.fault(
            None,
            IssueAction::Dropped,
            format!(
                "vote sessions past the limit of {}",
                limits::MAX_VOTE_SESSIONS
            ),
        )?;
    }
    Ok(sessions)
}

fn parse_vote(
    raw: &Value,
    kinds: &HashMap<&str, &ObjectKind>,
    checker: &mut Checker,
) -> Result<Field<VoteSession>, OfficeError> {
    let Some(vote) = raw.as_object() else {
        return Ok(Err(Drop("a vote session is not an object".to_owned())));
    };
    let Some(id) = vote
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| is_valid_id(id))
    else {
        return Ok(Err(Drop("a vote session without a valid id".to_owned())));
    };
    let Some(ended_at) = vote
        .get("endedAt")
        .and_then(Value::as_str)
        .filter(|text| looks_like_timestamp(text))
    else {
        return Ok(Err(Drop(format!(
            "vote session {id}: endedAt is not a timestamp"
        ))));
    };
    let Some(votes_per_person) = vote
        .get("votesPerPerson")
        .and_then(Value::as_u64)
        .filter(|count| (1..=limits::MAX_VOTES_PER_PERSON).contains(count))
    else {
        return Ok(Err(Drop(format!(
            "vote session {id}: votesPerPerson is not 1 to {}",
            limits::MAX_VOTES_PER_PERSON
        ))));
    };
    let frame_id = match vote.get("frameId") {
        None | Some(Value::Null) => None,
        Some(Value::String(frame))
            if matches!(kinds.get(frame.as_str()), Some(ObjectKind::Frame { .. })) =>
        {
            Some(frame.clone())
        }
        Some(_) => {
            checker.fault(
                None,
                IssueAction::Adjusted,
                format!("vote session {id}: frameId names no frame"),
            )?;
            None
        }
    };
    let mut totals = Vec::new();
    for total in vote
        .get("totals")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
    {
        let object_id = total.get("objectId").and_then(Value::as_str);
        let count = total
            .get("count")
            .and_then(Value::as_u64)
            .and_then(|count| u32::try_from(count).ok());
        match (object_id, count) {
            (Some(object_id), Some(count))
                if matches!(kinds.get(object_id), Some(ObjectKind::Note { .. })) =>
            {
                totals.push(VoteTotal {
                    object_id: object_id.to_owned(),
                    count,
                });
            }
            _ => checker.fault(
                None,
                IssueAction::Dropped,
                format!("vote session {id}: a total names no note or has no count"),
            )?,
        }
    }
    Ok(Ok(VoteSession {
        id: id.to_owned(),
        ended_at: ended_at.to_owned(),
        ended_automatically: vote
            .get("endedAutomatically")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        votes_per_person: u32::try_from(votes_per_person).unwrap_or(1),
        frame_id,
        totals,
    }))
}

/// RFC 3339 in the shape `2026-11-05T10:30:00Z` or with an offset and fractions: checked for its
/// shape only, since a reader never computes with it.
fn looks_like_timestamp(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.len() >= 20
        && bytes.len() <= 35
        && bytes[..4].iter().all(u8::is_ascii_digit)
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes[10] == b'T'
        && bytes[13] == b':'
        && text.bytes().all(|byte| {
            byte.is_ascii_digit() || matches!(byte, b'-' | b':' | b'T' | b'Z' | b'.' | b'+')
        })
}
