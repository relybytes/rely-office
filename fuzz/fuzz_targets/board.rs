// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

#![no_main]

use libfuzzer_sys::fuzz_target;
use rely_office_core::board::board_to_json;
use rely_office_core::board::geometry::{
    object_extent, object_text_layout, objects_extent, reroute_connectors,
};
use rely_office_core::{BoardMedia, Limits, read_board, write_board};

// A crafted file never panics the strict reader, and a room's JSON never panics the writer.
// What the writer produces reads back strictly, and writing it again gives the same bytes. The
// shared geometry lays out every object of it, and its routes are valid points of a board.
fuzz_target!(|bytes: &[u8]| {
    let _ = read_board(bytes, &Limits::default());

    let media = [BoardMedia {
        path: "m".to_owned(),
        bytes: b"\x89PNG\r\n\x1a\nimage".to_vec(),
    }];
    if let Ok(written) = write_board(bytes, &media) {
        let read = read_board(&written.bytes, &Limits::default())
            .expect("a written board reads back");
        let json = serde_json::to_vec(&board_to_json(&read.board)).expect("a board serialises");
        let again = write_board(&json, &read.media).expect("a read board writes");
        assert!(again.report.issues.is_empty(), "{:?}", again.report);
        assert_eq!(again.bytes, written.bytes);

        let mut board = read.board;
        for object in &board.objects {
            if let Some(layout) = object_text_layout(&object.kind) {
                assert!(layout.font_size > 0.0 && layout.font_size.is_finite());
            }
            let _ = object_extent(&object.kind);
        }
        let _ = objects_extent(&board.objects);
        reroute_connectors(&mut board);
        let routed = serde_json::to_vec(&board_to_json(&board)).expect("a board serialises");
        let rewritten = write_board(&routed, &read.media).expect("a routed board writes");
        assert!(rewritten.report.issues.is_empty(), "{:?}", rewritten.report);
    }
});
