// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

#![no_main]

use libfuzzer_sys::fuzz_target;
use rely_office_core::board::board_to_json;
use rely_office_core::{BoardMedia, Limits, read_board, write_board};

// A crafted file never panics the strict reader, and a room's JSON never panics the writer.
// What the writer produces reads back strictly, and writing it again gives the same bytes.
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
    }
});
