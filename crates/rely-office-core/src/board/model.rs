// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! The board as `board.json` holds it, after validation: every number finite and in range, every
//! reference pointing at an object of the right type.

/// The `major.minor` version of the board format a file declares.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct FormatVersion {
    /// A new major changes meaning: a reader refuses a major higher than its own.
    pub major: u32,
    /// A new minor only adds optional fields: a reader of the same major opens the file.
    pub minor: u32,
}

impl FormatVersion {
    /// The version this library writes.
    pub const CURRENT: Self = Self { major: 1, minor: 0 };
}

impl std::fmt::Display for FormatVersion {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{}.{}", self.major, self.minor)
    }
}

/// A whole board: what it looks like, what is on it, and the results of its ended votes.
#[derive(Debug, Clone, PartialEq)]
pub struct Board {
    /// The version the file declared; a board this library writes is at [`FormatVersion::CURRENT`].
    pub format_version: FormatVersion,
    /// The pattern drawn behind the objects.
    pub background: Background,
    /// The objects in drawing order, the first drawn at the back. A frame is drawn below every
    /// other object whatever its place in the list.
    pub objects: Vec<BoardObject>,
    /// The ended vote sessions, oldest first. Who voted is never kept.
    pub votes: Vec<VoteSession>,
}

impl Default for Board {
    fn default() -> Self {
        Self {
            format_version: FormatVersion::CURRENT,
            background: Background::Dots,
            objects: Vec::new(),
            votes: Vec::new(),
        }
    }
}

/// The pattern behind the objects.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Background {
    Dots,
    Squares,
    Plain,
}

/// One object on the board.
#[derive(Debug, Clone, PartialEq)]
pub struct BoardObject {
    /// Unique in the board: 1 to 64 characters among `A-Z a-z 0-9 . _ -`.
    pub id: String,
    /// The frame the object belongs to. A frame belongs to no frame.
    pub frame_id: Option<String>,
    /// What the object is, with the fields of its type.
    pub kind: ObjectKind,
}

/// A rectangle in board units: 1 unit is 1 CSS pixel at 100% zoom and 0.75 pt in a PDF.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// A point in board units.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

/// An object's type and the fields that come with it.
#[derive(Debug, Clone, PartialEq)]
pub enum ObjectKind {
    /// A note: plain text on a coloured square.
    Note {
        bounds: Bounds,
        /// Degrees clockwise, from 0 up to 360.
        rotation: f64,
        text: String,
        color: PaletteColor,
        font_size: f64,
        text_align: TextAlign,
    },
    /// A shape, with optional text inside.
    Shape {
        bounds: Bounds,
        rotation: f64,
        geometry: ShapeGeometry,
        fill: Option<PaletteColor>,
        stroke: Stroke,
        text: String,
        font_size: f64,
    },
    /// Free text.
    Text {
        bounds: Bounds,
        rotation: f64,
        text: String,
        font_family: FontFamily,
        font_size: f64,
        bold: bool,
        italic: bool,
        color: PaletteColor,
    },
    /// A line between two objects or two points, as routed by the shared geometry.
    Connector {
        from: Endpoint,
        to: Endpoint,
        route: Route,
        points: Vec<Point>,
        start_marker: Marker,
        end_marker: Marker,
        stroke: Stroke,
        label: String,
    },
    /// A freehand stroke.
    Ink {
        bounds: Bounds,
        points: Vec<Point>,
        color: PaletteColor,
        /// The width of the stroke, from 1 to 32 units; `strokeWidth` in `board.json`, since
        /// `width` is the side of the bounds.
        width: f64,
    },
    /// An image held in the file under `media/`.
    Image {
        bounds: Bounds,
        rotation: f64,
        /// The path of the member, `media/<sha256>.<extension>`.
        media: String,
        alt_text: String,
    },
    /// A frame: a titled area that groups the objects whose centre was dropped inside it.
    Frame {
        bounds: Bounds,
        title: String,
        fill: Option<PaletteColor>,
    },
}

impl ObjectKind {
    /// The name of the type as `board.json` spells it.
    #[must_use]
    pub fn type_name(&self) -> &'static str {
        match self {
            Self::Note { .. } => "note",
            Self::Shape { .. } => "shape",
            Self::Text { .. } => "text",
            Self::Connector { .. } => "connector",
            Self::Ink { .. } => "ink",
            Self::Image { .. } => "image",
            Self::Frame { .. } => "frame",
        }
    }

    /// The rectangle the object occupies; a connector has none of its own.
    #[must_use]
    pub fn bounds(&self) -> Option<Bounds> {
        match self {
            Self::Note { bounds, .. }
            | Self::Shape { bounds, .. }
            | Self::Text { bounds, .. }
            | Self::Ink { bounds, .. }
            | Self::Image { bounds, .. }
            | Self::Frame { bounds, .. } => Some(*bounds),
            Self::Connector { .. } => None,
        }
    }
}

/// The colours of the palette. The format fixes each one's value and the colour of text on it,
/// so every reader draws a board alike.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PaletteColor {
    Yellow,
    Orange,
    Pink,
    Purple,
    Blue,
    LightBlue,
    Green,
    Gray,
    Black,
}

impl PaletteColor {
    /// Every colour, in the order a colour picker lists them.
    pub const ALL: [Self; 9] = [
        Self::Yellow,
        Self::Orange,
        Self::Pink,
        Self::Purple,
        Self::Blue,
        Self::LightBlue,
        Self::Green,
        Self::Gray,
        Self::Black,
    ];

    /// The key `board.json` uses.
    #[must_use]
    pub fn key(self) -> &'static str {
        match self {
            Self::Yellow => "yellow",
            Self::Orange => "orange",
            Self::Pink => "pink",
            Self::Purple => "purple",
            Self::Blue => "blue",
            Self::LightBlue => "lightBlue",
            Self::Green => "green",
            Self::Gray => "gray",
            Self::Black => "black",
        }
    }

    /// The colour as `#rrggbb`.
    #[must_use]
    pub fn hex(self) -> &'static str {
        match self {
            Self::Yellow => "#FFE27A",
            Self::Orange => "#FFC08A",
            Self::Pink => "#FFB3CF",
            Self::Purple => "#D7BDFF",
            Self::Blue => "#2F6FDB",
            Self::LightBlue => "#A8DBFF",
            Self::Green => "#B5E8B0",
            Self::Gray => "#DDE1E6",
            Self::Black => "#1F2328",
        }
    }

    /// The colour of text drawn on this colour, `#rrggbb`, with a contrast of at least 4.5:1.
    #[must_use]
    pub fn text_hex(self) -> &'static str {
        match self {
            Self::Blue | Self::Black => "#FFFFFF",
            _ => "#1F2328",
        }
    }

    pub(crate) fn from_key(key: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|color| color.key() == key)
    }
}

/// How the text of a note lines up.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextAlign {
    Left,
    Center,
    Right,
}

/// The outline of a shape.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShapeGeometry {
    Rectangle,
    RoundedRectangle,
    Ellipse,
    Diamond,
    Triangle,
}

/// A line's colour, width and pattern.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Stroke {
    pub color: PaletteColor,
    /// From 1 to 16 units.
    pub width: f64,
    pub style: StrokeStyle,
}

impl Default for Stroke {
    fn default() -> Self {
        Self {
            color: PaletteColor::Black,
            width: 2.0,
            style: StrokeStyle::Solid,
        }
    }
}

/// The pattern of a line.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StrokeStyle {
    Solid,
    Dashed,
    Dotted,
}

/// The families the renderer bundles.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FontFamily {
    Sans,
    Serif,
    Mono,
}

/// One end of a connector.
#[derive(Debug, Clone, PartialEq)]
pub enum Endpoint {
    /// Attached to an anchor of an object that has bounds; it follows the object.
    Attached { object_id: String, anchor: Anchor },
    /// A free point on the board.
    Free(Point),
}

/// Where on an object a connector attaches.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Anchor {
    Top,
    Right,
    Bottom,
    Left,
    Center,
}

/// How a connector runs between its ends.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Route {
    Straight,
    Elbow,
    Curved,
}

/// What a connector draws at an end.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Marker {
    None,
    Arrow,
}

/// The result of an ended vote.
#[derive(Debug, Clone, PartialEq)]
pub struct VoteSession {
    pub id: String,
    /// When the session ended, as RFC 3339 text.
    pub ended_at: String,
    /// The session ended because the last person left the board.
    pub ended_automatically: bool,
    /// From 1 to 20.
    pub votes_per_person: u32,
    /// The frame the vote covered; `None` for the whole board.
    pub frame_id: Option<String>,
    /// Votes per note; a note with no vote is left out.
    pub totals: Vec<VoteTotal>,
}

/// The votes a note received in a session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VoteTotal {
    pub object_id: String,
    pub count: u32,
}
