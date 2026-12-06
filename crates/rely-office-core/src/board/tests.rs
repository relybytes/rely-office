// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

use std::io::{Cursor, Write};

use serde_json::{Value, json};
use zip::CompressionMethod;
use zip::write::SimpleFileOptions;

use super::*;
use crate::{DocumentFormat, Limits, detect_format, extract_text};

/// A PNG signature followed by a few bytes: the format proves the type by the start.
fn png() -> Vec<u8> {
    let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
    bytes.extend_from_slice(b"rest of a png");
    bytes
}

fn sample() -> Value {
    json!({
        "formatVersion": "1.0",
        "canvas": { "background": "squares" },
        "objects": [
            { "id": "f1", "type": "frame", "x": 0, "y": 0, "width": 1200, "height": 800, "title": "Idee" },
            { "id": "n1", "type": "note", "x": 40, "y": 80, "width": 200, "height": 200, "frameId": "f1",
              "color": "yellow", "text": "Newsletter mensile", "fontSize": 24 },
            { "id": "n2", "type": "note", "x": 400, "y": 80, "width": 200, "height": 200, "frameId": "f1",
              "color": "blue", "text": "Webinar" },
            { "id": "s1", "type": "shape", "x": 40, "y": 900, "width": 120, "height": 80,
              "geometry": "diamond", "fill": "green", "stroke": { "color": "black", "width": 2, "style": "dashed" },
              "text": "Decisione", "rotation": 15 },
            { "id": "t1", "type": "text", "x": 300, "y": 900, "width": 300, "height": 40,
              "text": "Titolo", "fontFamily": "serif", "bold": true },
            { "id": "c1", "type": "connector", "from": { "objectId": "n1", "anchor": "right" },
              "to": { "objectId": "n2", "anchor": "left" }, "route": "elbow", "endMarker": "arrow",
              "points": [[240, 180], [320, 180], [320, 180], [400, 180]], "label": "poi" },
            { "id": "i1", "type": "ink", "x": 10, "y": 10, "width": 50, "height": 50,
              "points": [[10, 10], [60, 60]], "color": "pink" },
            { "id": "p1", "type": "image", "x": 700, "y": 900, "width": 100, "height": 100,
              "media": "room-image-1", "altText": "Logo" }
        ],
        "votes": [
            { "id": "v1", "endedAt": "2026-11-05T10:30:00Z", "endedAutomatically": false,
              "votesPerPerson": 3, "frameId": "f1", "totals": [{ "objectId": "n1", "count": 4 }] }
        ]
    })
}

fn write(value: &Value, media: &[BoardMedia]) -> WrittenBoard {
    write_board(&serde_json::to_vec(value).unwrap(), media).unwrap()
}

fn sample_media() -> Vec<BoardMedia> {
    vec![BoardMedia {
        path: "room-image-1".to_owned(),
        bytes: png(),
    }]
}

/// A zip with the given members in order, each `(name, bytes, stored)`.
fn zip_of(members: &[(&str, &[u8], bool)]) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, bytes, stored) in members {
        let options = if *stored {
            SimpleFileOptions::default().compression_method(CompressionMethod::Stored)
        } else {
            SimpleFileOptions::default()
        };
        zip.start_file(*name, options).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

fn board_file(board: &Value) -> Vec<u8> {
    zip_of(&[
        ("mimetype", BOARD_MIME_TYPE.as_bytes(), true),
        (
            "board.json",
            serde_json::to_vec(board).unwrap().as_slice(),
            false,
        ),
    ])
}

fn refusal(bytes: &[u8]) -> OfficeError {
    read_board(bytes, &Limits::default()).unwrap_err()
}

#[test]
fn writes_a_valid_board_that_reads_back_the_same() {
    let written = write(&sample(), &sample_media());
    assert_eq!(written.report, BoardReport::default());

    let read = read_board(&written.bytes, &Limits::default()).unwrap();
    assert_eq!(read.board.format_version, FormatVersion::CURRENT);
    assert_eq!(read.board.background, Background::Squares);
    assert_eq!(read.board.objects.len(), 8);
    assert_eq!(
        read.board.votes[0].totals,
        [VoteTotal {
            object_id: "n1".to_owned(),
            count: 4
        }]
    );

    let image_path = format!("media/{}.png", sha256::sha256_hex(&png()));
    assert_eq!(
        read.media,
        [BoardMedia {
            path: image_path.clone(),
            bytes: png()
        }]
    );
    let ObjectKind::Image { media, .. } = &read.board.objects[7].kind else {
        panic!("not an image");
    };
    assert_eq!(*media, image_path);

    // Writing what was read changes nothing.
    let again = write_board(
        &serde_json::to_vec(&board_to_json(&read.board)).unwrap(),
        &read.media,
    )
    .unwrap();
    assert_eq!(again.report, BoardReport::default());
    assert_eq!(again.bytes, written.bytes);
}

#[test]
fn stores_the_mimetype_first_and_uncompressed() {
    let written = write(&sample(), &sample_media());
    assert_eq!(&written.bytes[30..38], b"mimetype");
    assert_eq!(
        &written.bytes[38..38 + BOARD_MIME_TYPE.len()],
        BOARD_MIME_TYPE.as_bytes()
    );
    assert_eq!(detect_format(&written.bytes, None), DocumentFormat::Board);
    assert_eq!(
        detect_format(&written.bytes, Some("x.docx")),
        DocumentFormat::Board
    );
}

#[test]
fn extracts_the_text_in_reading_order() {
    let written = write(&sample(), &sample_media());
    let text = extract_text(&written.bytes, Some("lavagna.rboard"), &Limits::default()).unwrap();
    assert_eq!(text.format, DocumentFormat::Board);
    assert_eq!(
        text.text,
        "Idee\nNewsletter mensile\nWebinar\npoi\nDecisione\nTitolo\nLogo"
    );
}

#[test]
fn refuses_a_container_that_breaks_the_format() {
    let board = board_file(&json!({ "formatVersion": "1.0" }));
    assert!(read_board(&board, &Limits::default()).is_ok());

    let minimal: &[u8] = br#"{"formatVersion":"1.0"}"#;
    let mime = BOARD_MIME_TYPE.as_bytes();
    let cases: Vec<(&str, Vec<u8>)> = vec![
        (
            "mimetype not first",
            zip_of(&[("board.json", minimal, false), ("mimetype", mime, true)]),
        ),
        (
            "mimetype compressed",
            zip_of(&[("mimetype", mime, false), ("board.json", minimal, false)]),
        ),
        (
            "another MIME type",
            zip_of(&[
                ("mimetype", b"application/zip", true),
                ("board.json", minimal, false),
            ]),
        ),
        (
            "a member a board does not hold",
            zip_of(&[
                ("mimetype", mime, true),
                ("board.json", minimal, false),
                ("script.js", b"alert(1)", false),
            ]),
        ),
        (
            "a path leaving the archive",
            zip_of(&[
                ("mimetype", mime, true),
                ("board.json", minimal, false),
                ("media/../board.json", b"x", false),
            ]),
        ),
        ("no board.json", zip_of(&[("mimetype", mime, true)])),
        (
            "board.json that is not JSON",
            zip_of(&[("mimetype", mime, true), ("board.json", b"{", false)]),
        ),
    ];
    for (case, bytes) in cases {
        assert_eq!(refusal(&bytes).code(), "INVALID_BOARD", "{case}");
    }
    assert_eq!(refusal(b"not a zip").code(), "DAMAGED_CONTAINER");
}

#[test]
fn refuses_images_not_named_after_their_content_or_of_another_type() {
    let png = png();
    let right = format!("media/{}.png", sha256::sha256_hex(&png));
    let board = serde_json::to_vec(&json!({
        "formatVersion": "1.0",
        "objects": [{ "id": "p", "type": "image", "x": 0, "y": 0, "width": 9, "height": 9, "media": right }]
    }))
    .unwrap();
    let file = |name: &str, bytes: &[u8]| {
        zip_of(&[
            ("mimetype", BOARD_MIME_TYPE.as_bytes(), true),
            ("board.json", board.as_slice(), false),
            (name, bytes, true),
        ])
    };
    assert!(read_board(&file(&right, &png), &Limits::default()).is_ok());

    let svg: &[u8] = b"<svg xmlns='http://www.w3.org/2000/svg'/>";
    let wrong_hash = format!("media/{}.png", "0".repeat(64));
    let wrong_extension = format!("media/{}.gif", sha256::sha256_hex(&png));
    for (name, bytes) in [
        (wrong_hash.as_str(), png.as_slice()),
        (wrong_extension.as_str(), png.as_slice()),
        (right.as_str(), svg),
    ] {
        assert_eq!(
            refusal(&file(name, bytes)).code(),
            "INVALID_BOARD",
            "{name}"
        );
    }
    let missing = zip_of(&[
        ("mimetype", BOARD_MIME_TYPE.as_bytes(), true),
        ("board.json", board.as_slice(), false),
    ]);
    assert_eq!(refusal(&missing).code(), "INVALID_BOARD");
}

#[test]
fn reads_a_later_minor_and_refuses_a_later_major() {
    let later_minor = board_file(&json!({ "formatVersion": "1.7", "futureField": true }));
    let read = read_board(&later_minor, &Limits::default()).unwrap();
    assert_eq!(
        read.board.format_version,
        FormatVersion { major: 1, minor: 7 }
    );

    let later_major = board_file(&json!({ "formatVersion": "2.0" }));
    assert_eq!(refusal(&later_major).code(), "UNSUPPORTED_VERSION");

    for version in [json!("1"), json!("1.x"), json!(1.0), json!("01.0.0")] {
        let file = board_file(&json!({ "formatVersion": version }));
        assert_eq!(refusal(&file).code(), "INVALID_BOARD", "{version}");
    }
}

#[test]
fn a_strict_read_refuses_what_a_write_would_correct() {
    let strict_faults = [
        json!({ "id": "a", "type": "sticker", "x": 0, "y": 0, "width": 9, "height": 9 }),
        json!({ "id": "bad id!", "type": "note", "x": 0, "y": 0, "width": 9, "height": 9 }),
        json!({ "id": "a", "type": "note", "x": 0, "y": 0, "width": 0, "height": 9 }),
        json!({ "id": "a", "type": "note", "x": 2_000_000, "y": 0, "width": 9, "height": 9 }),
        json!({ "id": "a", "type": "note", "x": 0, "y": 0, "width": 9, "height": 9, "color": "#ff0000" }),
        json!({ "id": "a", "type": "note", "x": 0, "y": 0, "width": 9, "height": 9, "frameId": "nowhere" }),
        json!({ "id": "a", "type": "note", "x": 0, "y": 0, "width": 9, "height": 9, "text": "a\u{0007}b" }),
        json!({ "id": "a", "type": "note", "x": 0, "y": 0, "width": 9, "height": 9,
                "text": "x".repeat(limits::MAX_OBJECT_TEXT_CHARS + 1) }),
        json!({ "id": "a", "type": "connector", "from": { "objectId": "gone" }, "to": { "point": [0, 0] } }),
    ];
    for object in strict_faults {
        let file = board_file(&json!({ "formatVersion": "1.0", "objects": [object] }));
        assert_eq!(refusal(&file).code(), "INVALID_BOARD", "{object}");
    }
    let duplicate = board_file(&json!({ "formatVersion": "1.0", "objects": [
        { "id": "a", "type": "note", "x": 0, "y": 0, "width": 9, "height": 9 },
        { "id": "a", "type": "note", "x": 0, "y": 0, "width": 9, "height": 9 }
    ]}));
    assert_eq!(refusal(&duplicate).code(), "INVALID_BOARD");
}

#[test]
fn a_write_normalises_what_a_room_holds_and_reports_it() {
    let room = json!({
        "formatVersion": "1.0",
        "objects": [
            { "id": "f1", "type": "frame", "x": 0, "y": 0, "width": 500, "height": 500, "frameId": "f2" },
            { "id": "f2", "type": "frame", "x": 600, "y": 0, "width": 500, "height": 500 },
            { "id": "n1", "type": "note", "x": 10, "y": 10, "width": 0.2, "height": 99_999_999,
              "rotation": -90, "color": "neon", "text": "ciao\u{0000}!", "frameId": "f1" },
            { "id": "n1", "type": "note", "x": 0, "y": 0, "width": 9, "height": 9 },
            { "id": "x1", "type": "sticker" },
            { "id": "c1", "type": "connector", "from": { "objectId": "gone", "anchor": "top" },
              "to": { "objectId": "n1" }, "points": [[1, 2], [3, 4]] },
            { "id": "c2", "type": "connector", "from": { "objectId": "gone" }, "to": { "point": [0, 0] } },
            { "id": "p1", "type": "image", "x": 0, "y": 0, "width": 9, "height": 9, "media": "nope" },
            { "id": "p2", "type": "image", "x": 0, "y": 0, "width": 9, "height": 9, "media": "svg" }
        ],
        "votes": [{ "id": "v1", "endedAt": "2026-11-05T10:30:00Z", "votesPerPerson": 3,
                    "totals": [{ "objectId": "n1", "count": 2 }, { "objectId": "c1", "count": 1 }] }]
    });
    let media = [BoardMedia {
        path: "svg".to_owned(),
        bytes: b"<svg/>".to_vec(),
    }];
    let written = write(&room, &media);
    let read = read_board(&written.bytes, &Limits::default()).unwrap();
    let ids: Vec<&str> = read
        .board
        .objects
        .iter()
        .map(|object| object.id.as_str())
        .collect();
    assert_eq!(ids, ["f1", "f2", "n1", "c1"]);

    let ObjectKind::Note {
        bounds,
        rotation,
        color,
        text,
        ..
    } = &read.board.objects[2].kind
    else {
        panic!("not a note");
    };
    assert_eq!(
        (bounds.width, bounds.height),
        (limits::MIN_SIDE, limits::MAX_SIDE)
    );
    assert!((rotation - 270.0).abs() < f64::EPSILON);
    assert_eq!(*color, PaletteColor::Yellow);
    assert_eq!(text, "ciao!");
    assert_eq!(
        read.board.objects[0].frame_id, None,
        "a frame left its frame"
    );
    assert_eq!(read.board.objects[2].frame_id.as_deref(), Some("f1"));

    let ObjectKind::Connector { from, to, .. } = &read.board.objects[3].kind else {
        panic!("not a connector");
    };
    assert_eq!(*from, Endpoint::Free(Point { x: 1.0, y: 2.0 }));
    assert_eq!(
        *to,
        Endpoint::Attached {
            object_id: "n1".to_owned(),
            anchor: Anchor::Center
        }
    );
    assert_eq!(read.board.votes[0].totals.len(), 1);

    let dropped: Vec<Option<&str>> = written
        .report
        .issues
        .iter()
        .filter(|issue| issue.action == IssueAction::Dropped)
        .map(|issue| issue.object_id.as_deref())
        .collect();
    assert_eq!(
        dropped,
        [
            Some("n1"),
            Some("x1"),
            Some("c2"),
            None,
            Some("p1"),
            Some("p2")
        ]
    );
    assert!(written.report.issues.iter().any(|issue| {
        issue.action == IssueAction::Adjusted && issue.object_id.as_deref() == Some("n1")
    }));
}

#[test]
fn a_write_shares_one_member_between_identical_images() {
    let room = json!({ "formatVersion": "1.0", "objects": [
        { "id": "a", "type": "image", "x": 0, "y": 0, "width": 9, "height": 9, "media": "one" },
        { "id": "b", "type": "image", "x": 0, "y": 0, "width": 9, "height": 9, "media": "two" }
    ]});
    let media = [
        BoardMedia {
            path: "one".to_owned(),
            bytes: png(),
        },
        BoardMedia {
            path: "two".to_owned(),
            bytes: png(),
        },
    ];
    let read = read_board(&write(&room, &media).bytes, &Limits::default()).unwrap();
    assert_eq!(read.media.len(), 1);
}

#[test]
fn a_write_refuses_what_is_not_a_board_at_all() {
    assert_eq!(
        write_board(b"[1, 2]", &[]).unwrap_err().code(),
        "INVALID_BOARD"
    );
    assert_eq!(write_board(b"{}", &[]).unwrap_err().code(), "INVALID_BOARD");
    assert_eq!(
        write_board(br#"{"formatVersion":"9.0"}"#, &[])
            .unwrap_err()
            .code(),
        "UNSUPPORTED_VERSION"
    );
}

#[test]
fn text_on_every_palette_colour_has_a_contrast_of_at_least_4_5() {
    fn luminance(hex: &str) -> f64 {
        let channel = |index: usize| {
            let value = f64::from(u8::from_str_radix(&hex[index..index + 2], 16).unwrap()) / 255.0;
            if value <= 0.039_28 {
                value / 12.92
            } else {
                ((value + 0.055) / 1.055).powf(2.4)
            }
        };
        0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
    }
    for color in PaletteColor::ALL {
        let (back, text) = (luminance(color.hex()), luminance(color.text_hex()));
        let contrast = (back.max(text) + 0.05) / (back.min(text) + 0.05);
        assert!(contrast >= 4.5, "{color:?}: {contrast:.2}");
    }
}
