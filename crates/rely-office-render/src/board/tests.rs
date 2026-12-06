// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

use std::path::Path;

use rely_office_core::board::geometry::object_text_layout;
use rely_office_core::board::{BoardMedia, ObjectKind, write_board};
use rely_office_core::{Limits, read_board};

use super::*;
use crate::{BoardRenderRequest, MAX_BOARD_PNG_PIXELS, RenderError, Renderer};

fn renderer() -> Renderer {
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fonts");
    let fonts = std::fs::read_dir(directory)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.extension().is_some_and(|extension| extension == "ttf"))
        .map(|path| std::fs::read(path).unwrap());
    Renderer::new(fonts)
}

fn corpus(name: &str) -> (Board, Vec<BoardMedia>) {
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../corpus/boards");
    let media: Vec<BoardMedia> = std::fs::read_dir(directory.join("media"))
        .unwrap()
        .map(|entry| {
            let path = entry.unwrap().path();
            BoardMedia {
                path: format!("media/{}", path.file_name().unwrap().to_string_lossy()),
                bytes: std::fs::read(path).unwrap(),
            }
        })
        .collect();
    let json = std::fs::read(directory.join(name)).unwrap();
    let written = write_board(&json, &media).unwrap();
    let read = read_board(&written.bytes, &Limits::default()).unwrap();
    (read.board, read.media)
}

fn png_size(png: &[u8]) -> (u32, u32) {
    let width = u32::from_be_bytes(png[16..20].try_into().unwrap());
    let height = u32::from_be_bytes(png[20..24].try_into().unwrap());
    (width, height)
}

#[test]
fn every_line_of_text_is_in_the_source_as_the_geometry_laid_it_out() {
    let (board, media) = corpus("every-object.board.json");
    let (source, files) = board_source(&board, &media, &BoardScope::Board);
    for object in &board.objects {
        if let Some(layout) = object_text_layout(&object.kind) {
            for line in layout
                .lines
                .iter()
                .filter(|line| !line.text.trim().is_empty())
            {
                assert!(
                    source.contains(&string_literal(&line.text)),
                    "{}: {:?}",
                    object.id,
                    line.text
                );
            }
        }
    }
    for text in ["\"Idee\"", "\"Da approfondire\"", "\"dopo l'estate\""] {
        assert!(source.contains(text), "{text}");
    }
    assert_eq!(files.len(), 1);
    assert!(files[0].0.starts_with("/media/board/"));
    // Frames come first, under everything else.
    let frame = source.find("rgb(\"#C9CED6\")").unwrap();
    let note = source.find("rgb(\"#FFE27A\")").unwrap();
    assert!(frame < note);
}

#[test]
fn draws_a_board_to_pdf_png_and_svg() {
    let renderer = renderer();
    let (board, media) = corpus("every-object.board.json");
    let drawn = renderer
        .render_board(
            &board,
            &media,
            &BoardRenderRequest {
                png: true,
                svg: true,
                ..BoardRenderRequest::default()
            },
        )
        .unwrap();
    assert_eq!(drawn.page_count, 1);
    assert!(drawn.pdf.unwrap().starts_with(b"%PDF"));
    assert_eq!(drawn.png.len(), 1);
    assert!(drawn.png[0].starts_with(b"\x89PNG"));
    let (width, height) = png_size(&drawn.png[0]);
    let extent = objects_extent(&board.objects).unwrap();
    let expected = (extent.width + 2.0 * PAGE_MARGIN) * 2.0;
    assert!(
        (f64::from(width) - expected).abs() <= 2.0,
        "{width} {expected}"
    );
    assert!(height > 0);
    assert_eq!(drawn.svg.len(), 1);
    assert!(drawn.svg[0].contains("<svg"));
}

#[test]
fn draws_frames_as_pages_in_reading_order() {
    let renderer = renderer();
    let (board, media) = corpus("every-object.board.json");
    let drawn = renderer
        .render_board(
            &board,
            &media,
            &BoardRenderRequest {
                scope: BoardScope::FramesAsPages,
                ..BoardRenderRequest::default()
            },
        )
        .unwrap();
    assert_eq!(drawn.page_count, 2);
    let pages = pages(&board, &BoardScope::FramesAsPages);
    // "Idee" is left of "Da approfondire" at the same height.
    assert!(pages[0].region.x < pages[1].region.x);
    assert!(pages[0].objects.iter().any(|object| object.id == "n1"));
    assert!(pages[0].objects.iter().all(|object| object.id != "s1"));
    // The connector between two notes of the first frame is on its page, as is the free one
    // drawn inside it; the one between the frames' shapes is on the second.
    assert!(pages[0].objects.iter().any(|object| object.id == "c1"));
    assert!(pages[0].objects.iter().any(|object| object.id == "c4"));
    assert!(pages[1].objects.iter().any(|object| object.id == "c3"));

    let one = renderer
        .render_board(
            &board,
            &media,
            &BoardRenderRequest {
                scope: BoardScope::Frame("f2".to_owned()),
                pdf: false,
                png: true,
                ..BoardRenderRequest::default()
            },
        )
        .unwrap();
    assert_eq!(one.page_count, 1);
    assert!(one.pdf.is_none());
    let missing = renderer.render_board(
        &board,
        &media,
        &BoardRenderRequest {
            scope: BoardScope::Frame("n1".to_owned()),
            ..BoardRenderRequest::default()
        },
    );
    assert!(matches!(missing, Err(RenderError::Office(_))));
}

#[test]
fn a_huge_board_is_scaled_to_fit_the_page_and_the_png() {
    let renderer = renderer();
    let json = br#"{ "formatVersion": "1.0", "objects": [
        { "id": "a", "type": "note", "x": -900000, "y": 0, "width": 200, "height": 200, "text": "far left" },
        { "id": "b", "type": "note", "x": 900000, "y": 0, "width": 200, "height": 200, "text": "far right" }
    ] }"#;
    let (board, _) = rely_office_core::board::normalise_board(json).unwrap();
    let drawn = renderer
        .render_board(
            &board,
            &[],
            &BoardRenderRequest {
                png: true,
                ..BoardRenderRequest::default()
            },
        )
        .unwrap();
    let (width, _) = png_size(&drawn.png[0]);
    assert!(width <= MAX_BOARD_PNG_PIXELS);
    let (source, _) = board_source(&board, &[], &BoardScope::Board);
    assert!(source.contains(&format!("#page(width: {}", points(MAX_PAGE_POINTS))));
}

#[test]
fn an_empty_board_and_an_empty_frame_still_draw_a_page() {
    let renderer = renderer();
    let (empty, _) = corpus("empty.board.json");
    let drawn = renderer
        .render_board(&empty, &[], &BoardRenderRequest::default())
        .unwrap();
    assert_eq!(drawn.page_count, 1);

    let json = br#"{ "formatVersion": "1.0", "objects": [
        { "id": "f", "type": "frame", "x": 0, "y": 0, "width": 300, "height": 200, "title": "Vuoto" }
    ] }"#;
    let (board, _) = rely_office_core::board::normalise_board(json).unwrap();
    let (source, _) = board_source(&board, &[], &BoardScope::Frame("f".to_owned()));
    assert!(source.contains("\"Vuoto\""));
}

#[test]
fn a_board_file_previews_like_any_document() {
    let renderer = renderer();
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../corpus/boards");
    let json = std::fs::read(directory.join("mind-map.board.json")).unwrap();
    let bytes = write_board(&json, &[]).unwrap().bytes;
    let drawn = renderer
        .render(
            &bytes,
            None,
            &crate::RenderRequest {
                thumbnail_width: Some(400),
                ..crate::RenderRequest::default()
            },
        )
        .unwrap();
    assert_eq!(drawn.format, rely_office_core::DocumentFormat::Board);
    assert_eq!(drawn.page_count, 1);
    assert!(drawn.thumbnail.is_some());
}

#[test]
fn text_never_becomes_markup() {
    let json = br##"{ "formatVersion": "1.0", "objects": [
        { "id": "n", "type": "note", "x": 0, "y": 0, "width": 300, "height": 300,
          "text": "#import \"x\": * ] [ \\ $ javascript:alert(1)" }
    ] }"##;
    let (board, _) = rely_office_core::board::normalise_board(json).unwrap();
    let (source, _) = board_source(&board, &[], &BoardScope::Board);
    assert!(source.lines().all(|line| !line.starts_with("#import")));
    assert!(source.contains("\"#import \\\"x\\\": *"));
    renderer()
        .render_board(&board, &[], &BoardRenderRequest::default())
        .unwrap();
    let ObjectKind::Note { .. } = &board.objects[0].kind else {
        unreachable!()
    };
}

#[test]
fn an_emoji_in_a_note_falls_back_to_noto_emoji() {
    let json = r##"{ "formatVersion": "1.0", "objects": [
        { "id": "n", "type": "note", "x": 0, "y": 0, "width": 300, "height": 300,
          "text": "Ottimo lavoro 🎉" }
    ] }"##;
    let (board, _) = rely_office_core::board::normalise_board(json.as_bytes()).unwrap();
    let (source, _) = board_source(&board, &[], &BoardScope::Board);
    assert!(
        source.contains("text(font: (\"Liberation Sans\", \"Noto Emoji\")"),
        "{source}"
    );
    let drawn = renderer()
        .render_board(&board, &[], &BoardRenderRequest::default())
        .unwrap();
    let pdf = drawn.pdf.unwrap();
    assert!(pdf.starts_with(b"%PDF"));
    // The PDF embeds the emoji face it drew the party popper with.
    assert!(pdf.windows(9).any(|window| window == b"NotoEmoji"));
}
