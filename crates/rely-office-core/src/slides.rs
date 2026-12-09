// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! A pptx read as slides to draw: the page size, and each slide's background and shapes with
//! their frames, fills, outlines, text, pictures and tables. What a slide leaves unsaid comes
//! from its layout, then its master, then the master's text styles and the theme, as
//! `PowerPoint` resolves it, so every value here is the one the slide shows.

mod read;
#[cfg(feature = "serde")]
mod serde_model;
mod show;
mod text;
mod write;

pub use read::read_presentation;
pub use write::write_pptx;

use crate::document::{Alignment, Media};
use crate::geometry::ShapePath;

/// A presentation's slides, in show order.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Presentation {
    /// The slide size in English Metric Units, 914,400 to the inch.
    pub width_emu: i64,
    pub height_emu: i64,
    pub slides: Vec<Slide>,
    /// The images of the slides, referenced from [`ShapeContent::Picture`] by index.
    pub media: Vec<Media>,
    /// The presentation held more slides, shapes or images than the limits let through.
    pub truncated: bool,
    /// The macros of a pptm, carried as they are and written back by [`write_pptx`], which then
    /// writes a pptm; never run.
    pub macro_project: Option<crate::MacroProject>,
    /// The file holds macros: kept in `macro_project` for a pptm, left out of a ppt.
    pub holds_macros: bool,
}

#[derive(Debug, Clone, PartialEq, Default)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase", default)
)]
pub struct Slide {
    /// The background; unset is white.
    pub background: Option<Paint>,
    /// The shapes in drawing order, the first one at the back.
    pub shapes: Vec<SlideShape>,
    /// The speaker notes, shown beside the slide while it is presented, not on it.
    pub notes: Option<TextBody>,
    /// The slide is skipped when the show plays.
    pub hidden: bool,
    /// How the slide replaces the one before it.
    pub transition: Option<Transition>,
    /// The effects that play on its shapes, in the order they start.
    pub animations: Vec<Animation>,
}

/// How a slide comes in when the show reaches it.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct Transition {
    /// The effect by its `PresentationML` name: `fade`, `push`, `wipe`, `split`, `cover`, `cut`
    /// and the rest of [`TRANSITION_EFFECTS`].
    pub effect: String,
    /// The way the effect moves, as the effect names it: `l`, `r`, `u`, `d`, `horz`, `vert`,
    /// `in`, `out`.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub direction: Option<String>,
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub duration_ms: Option<u32>,
    /// A click moves on to the next slide.
    pub advance_on_click: bool,
    /// The show moves on by itself after this long.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub advance_after_ms: Option<u32>,
}

/// The transition effects of `PresentationML`, each the name of its element.
pub const TRANSITION_EFFECTS: [&str; 21] = [
    "blinds",
    "checker",
    "circle",
    "comb",
    "cover",
    "cut",
    "diamond",
    "dissolve",
    "fade",
    "newsflash",
    "plus",
    "pull",
    "push",
    "random",
    "randomBar",
    "split",
    "strips",
    "wedge",
    "wheel",
    "wipe",
    "zoom",
];

/// An effect that plays on one shape of a slide.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct Animation {
    /// The index of the shape in [`Slide::shapes`].
    pub shape: usize,
    pub class: AnimationClass,
    /// The effect of `PowerPoint`'s gallery, by its preset number in its class: in an entrance,
    /// `1` appear, `2` fly in, `10` fade, `22` wipe, `53` zoom.
    pub preset: u32,
    /// The variant of the preset, such as the side a fly in comes from.
    pub preset_subtype: u32,
    pub trigger: AnimationTrigger,
    pub delay_ms: u32,
    pub duration_ms: u32,
    /// The path a motion follows, in `PowerPoint`'s path language over fractions of the slide.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub motion_path: Option<String>,
}

/// What an animation does to its shape.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub enum AnimationClass {
    Entrance,
    Emphasis,
    Exit,
    /// The shape moves along a path.
    Path,
}

/// When an animation starts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub enum AnimationTrigger {
    OnClick,
    WithPrevious,
    AfterPrevious,
}

/// A rectangle on the slide, in English Metric Units from the top-left corner.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct Frame {
    pub x: i64,
    pub y: i64,
    pub width: i64,
    pub height: i64,
}

/// The outline of a shape.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(
        into = "serde_model::ShapeGeometryJson",
        from = "serde_model::ShapeGeometryJson"
    )
)]
pub enum ShapeGeometry {
    Rectangle,
    RoundedRectangle,
    Ellipse,
    /// A straight line from the top-left to the bottom-right of the frame, or the other
    /// diagonal when flipped.
    Line {
        flipped: bool,
    },
    /// The paths of a preset, a custom geometry or a drawn outline, in the frame.
    Path(Vec<ShapePath>),
    /// A preset this library does not know, drawn as its rectangle.
    Other,
}

/// A shape's border line.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct ShapeLine {
    pub colour: String,
    /// The width in English Metric Units, 12,700 to the point.
    pub width_emu: i64,
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct SlideShape {
    /// The shape's id on its slide; unset for a shape written for the first time.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub id: Option<u32>,
    /// The shape is drawn from the slide's layout or master, not from the slide itself.
    #[cfg_attr(feature = "serde", serde(default))]
    pub inherited: bool,
    pub frame: Frame,
    /// Clockwise, in degrees.
    pub rotation: f64,
    pub geometry: ShapeGeometry,
    /// Unset is no fill.
    pub fill: Option<Paint>,
    pub line: Option<ShapeLine>,
    pub content: ShapeContent,
}

/// What fills a shape or a slide.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(into = "serde_model::PaintJson", from = "serde_model::PaintJson")
)]
pub enum Paint {
    /// A colour, `RRGGBB`.
    Solid(String),
    Gradient(Gradient),
    /// An image of [`Presentation::media`], stretched over the frame, or repeated at
    /// `tile_emu` from the top-left corner.
    Picture {
        media: usize,
        tile_emu: Option<(i64, i64)>,
    },
}

impl Paint {
    /// The colour that stands for the paint where only one can be drawn: the colour itself,
    /// or a gradient's first stop; `None` for a picture.
    #[must_use]
    pub fn colour(&self) -> Option<&str> {
        match self {
            Self::Solid(colour) => Some(colour),
            Self::Gradient(gradient) => gradient.stops.first().map(|stop| stop.colour.as_str()),
            Self::Picture { .. } => None,
        }
    }
}

/// A blend of colours across a frame.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct Gradient {
    /// In order of their offset, at least two.
    pub stops: Vec<GradientStop>,
    pub kind: GradientKind,
}

#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(
        tag = "type",
        rename_all = "camelCase",
        rename_all_fields = "camelCase"
    )
)]
pub enum GradientKind {
    /// Along a line through the frame, clockwise in degrees from left to right.
    Linear { angle: f64 },
    /// Out from a centre, given as fractions of the frame's width and height, to its far
    /// corners.
    Radial { centre: (f64, f64) },
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct GradientStop {
    /// From 0.0 at the start to 1.0 at the end.
    pub offset: f64,
    /// `RRGGBB`.
    pub colour: String,
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(
        tag = "type",
        rename_all = "camelCase",
        rename_all_fields = "camelCase"
    )
)]
pub enum ShapeContent {
    None,
    Text(TextBody),
    /// `media` indexes [`Presentation::media`]. `crop` is how much of the image is cut from its
    /// left, top, right and bottom, in thousandths of a percent (`a:srcRect`, `fo:clip`); the
    /// picture can be mirrored; `alt` is its description for accessibility.
    Picture {
        media: usize,
        #[cfg_attr(
            feature = "serde",
            serde(default, skip_serializing_if = "Option::is_none")
        )]
        crop: Option<[i32; 4]>,
        #[cfg_attr(
            feature = "serde",
            serde(default, skip_serializing_if = "std::ops::Not::not")
        )]
        flip_horizontal: bool,
        #[cfg_attr(
            feature = "serde",
            serde(default, skip_serializing_if = "std::ops::Not::not")
        )]
        flip_vertical: bool,
        #[cfg_attr(
            feature = "serde",
            serde(default, skip_serializing_if = "Option::is_none")
        )]
        alt: Option<String>,
    },
    Table(SlideTable),
}

impl ShapeContent {
    /// A picture of the media item `media`, whole, unmirrored and without a description.
    #[must_use]
    pub fn picture(media: usize) -> Self {
        Self::Picture {
            media,
            crop: None,
            flip_horizontal: false,
            flip_vertical: false,
            alt: None,
        }
    }
}

/// Where the text of a shape sits in its height.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub enum TextAnchor {
    Top,
    Middle,
    Bottom,
}

/// The text of a shape or a table cell.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct TextBody {
    pub paragraphs: Vec<SlideParagraph>,
    pub anchor: TextAnchor,
    /// The space between the frame and the text: left, top, right, bottom, in English Metric
    /// Units.
    pub insets_emu: [i64; 4],
    pub wrap: bool,
}

/// What a paragraph starts with.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(into = "serde_model::BulletJson", from = "serde_model::BulletJson")
)]
pub enum Bullet {
    /// A character, `•` or `–`.
    Character(String),
    /// A number the paragraph counts, as it shows: `1.`, `a)`, `iii.`.
    Number(String),
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct SlideParagraph {
    /// The outline level, 0 for the first.
    pub level: u8,
    pub align: Alignment,
    pub bullet: Option<Bullet>,
    /// The left margin and the first-line indent, in English Metric Units; a negative indent
    /// hangs the bullet.
    pub margin_left_emu: i64,
    pub indent_emu: i64,
    /// Line spacing as a percentage of single spacing.
    pub line_spacing_percent: u32,
    /// The space before and after, in hundredths of a point.
    pub space_before: u32,
    pub space_after: u32,
    pub runs: Vec<SlideRun>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "each flag is an independent mark of the run, as the file stores them"
)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct SlideRun {
    pub text: String,
    /// The size in hundredths of a point, the shape's autofit scale applied.
    pub size: u32,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
    /// The colour as `RRGGBB`.
    pub colour: String,
    pub family: String,
    /// A line break inside the paragraph instead of text.
    pub line_break: bool,
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct SlideTable {
    pub column_widths_emu: Vec<i64>,
    pub rows: Vec<SlideTableRow>,
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct SlideTableRow {
    pub height_emu: i64,
    pub cells: Vec<SlideTableCell>,
}

#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub struct SlideTableCell {
    pub body: TextBody,
    pub fill: Option<String>,
    pub col_span: u32,
    pub row_span: u32,
    /// Covered by a merge from a cell before it, and not drawn.
    pub covered: bool,
}
