// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! The board corpus in `corpus/boards`: every file is a valid board as written, its connectors
//! are routed as the shared geometry routes them, and it survives a write and a read unchanged.
//!
//! `BOARD_CORPUS_UPDATE=1 cargo test --test board_corpus` writes the routes back into the files
//! after a change to the geometry.

use std::fs;
use std::path::{Path, PathBuf};

use rely_office_core::Limits;
use rely_office_core::board::geometry::reroute_connectors;
use rely_office_core::board::{BoardMedia, ObjectKind, board_to_json, read_board, write_board};

fn corpus() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../corpus/boards")
}

fn boards() -> Vec<PathBuf> {
    let mut paths: Vec<PathBuf> = fs::read_dir(corpus())
        .expect("the board corpus")
        .map(|entry| entry.expect("a corpus entry").path())
        .filter(|path| path.to_string_lossy().ends_with(".board.json"))
        .collect();
    paths.sort();
    assert!(paths.len() >= 3, "the corpus holds its boards");
    paths
}

fn media() -> Vec<BoardMedia> {
    fs::read_dir(corpus().join("media"))
        .expect("the corpus media")
        .map(|entry| {
            let path = entry.expect("a media entry").path();
            BoardMedia {
                path: format!(
                    "media/{}",
                    path.file_name().expect("a file name").to_string_lossy()
                ),
                bytes: fs::read(&path).expect("an image"),
            }
        })
        .collect()
}

#[test]
fn every_corpus_board_is_valid_routed_and_stable() {
    let media = media();
    let update = std::env::var_os("BOARD_CORPUS_UPDATE").is_some();
    for path in boards() {
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        let source = fs::read(&path).unwrap();
        let written = write_board(&source, &media).unwrap();
        assert!(
            written.report.issues.is_empty(),
            "{name} is not valid as written: {:?}",
            written.report.issues
        );
        let read = read_board(&written.bytes, &Limits::default()).unwrap();

        let mut routed = read.board.clone();
        let changed = reroute_connectors(&mut routed);
        if update && !changed.is_empty() {
            let json = serde_json::to_string_pretty(&board_to_json(&routed)).unwrap();
            fs::write(&path, json + "\n").unwrap();
            continue;
        }
        assert!(
            changed.is_empty(),
            "{name}: the connectors {changed:?} are not routed as the geometry routes them; \
             run with BOARD_CORPUS_UPDATE=1"
        );
        for object in &read.board.objects {
            if let ObjectKind::Connector { points, .. } = &object.kind {
                assert!(points.len() >= 2, "{name}: {} has a route", object.id);
            }
        }

        let again = write_board(
            serde_json::to_string(&board_to_json(&read.board))
                .unwrap()
                .as_bytes(),
            &read.media,
        )
        .unwrap();
        assert_eq!(again.bytes, written.bytes, "{name} reads back as written");
    }
}

#[test]
#[allow(
    clippy::float_cmp,
    reason = "the limits are whole numbers written alike in both; clippy versions differ on it"
)]
fn the_schema_agrees_with_the_library() {
    use rely_office_core::board::PaletteColor;
    use rely_office_core::board::limits;
    use serde_json::Value;

    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../schemas/board-1.schema.json");
    let schema: Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
    let at = |pointer: &str| {
        schema
            .pointer(pointer)
            .unwrap_or_else(|| panic!("{pointer} is in the schema"))
            .clone()
    };
    let number = |pointer: &str| at(pointer).as_f64().unwrap();
    let count = |pointer: &str| usize::try_from(at(pointer).as_u64().unwrap()).unwrap();

    let keys: Vec<Value> = PaletteColor::ALL
        .iter()
        .map(|color| Value::from(color.key()))
        .collect();
    assert_eq!(at("/$defs/color/enum"), Value::Array(keys));
    assert_eq!(count("/properties/objects/maxItems"), limits::MAX_OBJECTS);
    assert_eq!(
        count("/properties/votes/maxItems"),
        limits::MAX_VOTE_SESSIONS
    );
    assert_eq!(number("/$defs/coordinate/maximum"), limits::MAX_COORDINATE);
    assert_eq!(number("/$defs/coordinate/minimum"), -limits::MAX_COORDINATE);
    assert_eq!(number("/$defs/side/minimum"), limits::MIN_SIDE);
    assert_eq!(number("/$defs/side/maximum"), limits::MAX_SIDE);
    assert_eq!(number("/$defs/fontSize/minimum"), limits::MIN_FONT_SIZE);
    assert_eq!(number("/$defs/fontSize/maximum"), limits::MAX_FONT_SIZE);
    assert_eq!(
        count("/$defs/objectText/anyOf/0/maxLength"),
        limits::MAX_OBJECT_TEXT_CHARS
    );
    assert_eq!(
        count("/$defs/label/anyOf/0/maxLength"),
        limits::MAX_LABEL_CHARS
    );
    let types = at("/$defs/object/allOf");
    let rule = |kind: &str| {
        types
            .as_array()
            .unwrap()
            .iter()
            .find(|rule| rule.pointer("/if/properties/type/const") == Some(&Value::from(kind)))
            .unwrap()
            .clone()
    };
    assert_eq!(
        rule("ink")
            .pointer("/then/properties/points/maxItems")
            .unwrap(),
        &Value::from(limits::MAX_INK_POINTS)
    );
    assert_eq!(
        rule("connector")
            .pointer("/then/properties/points/maxItems")
            .unwrap(),
        &Value::from(limits::MAX_CONNECTOR_POINTS)
    );
    assert_eq!(
        rule("image")
            .pointer("/then/properties/altText/anyOf/0/maxLength")
            .unwrap(),
        &Value::from(limits::MAX_ALT_TEXT_CHARS)
    );
    assert_eq!(
        at("/$defs/voteSession/properties/votesPerPerson/maximum"),
        Value::from(limits::MAX_VOTES_PER_PERSON)
    );
}
