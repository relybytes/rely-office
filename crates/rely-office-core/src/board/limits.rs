// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! The limits of the board format. They bound what a browser draws and what one collaboration
//! frame carries, so they are part of the format: every reader and writer applies the same ones.

/// Objects on one board: a board stays light to draw, sync and keep resident.
pub const MAX_OBJECTS: usize = 1_000;
/// Frames on one board.
pub const MAX_FRAMES: usize = 500;
/// Characters of the text of one note, shape or text object.
pub const MAX_OBJECT_TEXT_CHARS: usize = 5_000;
/// Characters of text on the whole board, what the search index takes.
pub const MAX_BOARD_TEXT_CHARS: usize = 1_000_000;
/// Characters of a connector label or a frame title.
pub const MAX_LABEL_CHARS: usize = 200;
/// Characters of an image's alternative text.
pub const MAX_ALT_TEXT_CHARS: usize = 500;
/// Characters of an object id.
pub const MAX_ID_CHARS: usize = 64;
/// A coordinate's distance from the origin, in board units.
pub const MAX_COORDINATE: f64 = 1_000_000.0;
/// The smallest side of an object, in board units.
pub const MIN_SIDE: f64 = 1.0;
/// The largest side of an object, in board units.
pub const MAX_SIDE: f64 = 100_000.0;
/// Points of a freehand stroke, after simplification.
pub const MAX_INK_POINTS: usize = 2_000;
/// Points of a connector's route.
pub const MAX_CONNECTOR_POINTS: usize = 1_000;
/// The font size a note, shape or text object gets when none is given, in board units.
pub const DEFAULT_FONT_SIZE: f64 = 24.0;
/// The smallest font size, in board units.
pub const MIN_FONT_SIZE: f64 = 4.0;
/// The largest font size, in board units.
pub const MAX_FONT_SIZE: f64 = 400.0;
/// Votes each person casts in one session.
pub const MAX_VOTES_PER_PERSON: u64 = 20;
/// Ended vote sessions a board keeps.
pub const MAX_VOTE_SESSIONS: usize = 1_000;
/// Bytes of `board.json`, uncompressed.
pub const MAX_BOARD_JSON_BYTES: u64 = 8 * 1024 * 1024;
/// Bytes of one image.
pub const MAX_IMAGE_BYTES: u64 = 5 * 1024 * 1024;
/// Images on one board.
pub const MAX_IMAGES: usize = 100;
/// Bytes of all the images of one board together.
pub const MAX_TOTAL_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
/// Bytes of a whole `.rboard` file.
pub const MAX_FILE_BYTES: u64 = 25 * 1024 * 1024;
