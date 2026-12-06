#!/usr/bin/env python3
# Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
# SPDX-License-Identifier: Apache-2.0
"""Writes crates/rely-office-core/src/board/font_metrics.rs from the bundled Liberation fonts.

The board's shared geometry breaks and fits text with these advance widths, so the editor, the
server's render and the server's writes break every line at the same place. Run it again only
when a bundled font changes:

    python scripts/board-font-metrics.py

It needs fontTools (`pip install fonttools`).
"""

from pathlib import Path

from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
FONTS = ROOT / "fonts"
OUTPUT = ROOT / "crates" / "rely-office-core" / "src" / "board" / "font_metrics.rs"

# The board families and their faces. Liberation Mono has no italic: a browser slants the
# regular face, which keeps its widths.
FACES = [
    ("SANS_REGULAR", "LiberationSans-Regular.ttf"),
    ("SANS_BOLD", "LiberationSans-Bold.ttf"),
    ("SANS_ITALIC", "LiberationSans-Italic.ttf"),
    ("SANS_BOLD_ITALIC", "LiberationSans-BoldItalic.ttf"),
    ("SERIF_REGULAR", "LiberationSerif-Regular.ttf"),
    ("SERIF_BOLD", "LiberationSerif-Bold.ttf"),
    ("SERIF_ITALIC", "LiberationSerif-Italic.ttf"),
    ("SERIF_BOLD_ITALIC", "LiberationSerif-BoldItalic.ttf"),
    ("MONO_REGULAR", "LiberationMono-Regular.ttf"),
    ("MONO_BOLD", "LiberationMono-Bold.ttf"),
]

# Latin, Greek, Cyrillic, punctuation, currency and arrows: what notes are written in. Other
# characters take the face's fallback advance.
RANGES = [
    (0x0020, 0x024F),
    (0x0370, 0x03FF),
    (0x0400, 0x04FF),
    (0x2000, 0x206F),
    (0x20A0, 0x20CF),
    (0x2100, 0x214F),
    (0x2190, 0x21FF),
]


def face(name, file):
    font = TTFont(FONTS / file)
    cmap = font.getBestCmap()
    hmtx = font["hmtx"]
    hhea = font["hhea"]
    units = font["head"].unitsPerEm
    advances = []
    for first, last in RANGES:
        for code in range(first, last + 1):
            glyph = cmap.get(code)
            if glyph is not None:
                advances.append((code, hmtx[glyph][0]))
    # The fallback is the advance of "n", a typical lower-case letter.
    fallback = hmtx[cmap[ord("n")]][0]
    pairs = ", ".join(f"({code}, {advance})" for code, advance in advances)
    return (
        f"pub(super) static {name}: FaceMetrics = FaceMetrics {{\n"
        f"    units_per_em: {units},\n"
        f"    ascent: {hhea.ascent},\n"
        f"    descent: {-hhea.descent},\n"
        f"    fallback: {fallback},\n"
        f"    advances: &[{pairs}],\n"
        f"}};\n"
    )


def main():
    header = (
        "// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>\n"
        "// SPDX-License-Identifier: Apache-2.0\n"
        "\n"
        "//! The advance widths of the bundled Liberation fonts, written by\n"
        "//! `scripts/board-font-metrics.py`: do not edit by hand.\n"
        "\n"
        "#![cfg_attr(rustfmt, rustfmt_skip)]\n"
        "\n"
        "/// One face: its em, its line box and the advance of each character it holds.\n"
        "pub(super) struct FaceMetrics {\n"
        "    pub(super) units_per_em: u16,\n"
        "    pub(super) ascent: u16,\n"
        "    pub(super) descent: u16,\n"
        "    /// The advance of a character missing from `advances`.\n"
        "    pub(super) fallback: u16,\n"
        "    /// `(code point, advance)`, by code point.\n"
        "    pub(super) advances: &'static [(u16, u16)],\n"
        "}\n"
    )
    body = "\n".join(face(name, file) for name, file in FACES)
    OUTPUT.write_text(header + "\n" + body, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
