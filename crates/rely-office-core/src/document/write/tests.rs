// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

use super::*;
use crate::document::{
    AnchorAlign, AnchorBase, AnchorPosition, CellLook, ImportReport, PageLayout, ParagraphLook,
    RunLook, TableCell, TableLook, Wrap, WrapOutline,
};
use crate::{Limits, read_document_tree};

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01\0\0\0\x01";

fn text(value: &str, marks: Vec<Mark>) -> Inline {
    Inline::Text {
        text: value.to_owned(),
        marks,
        look: RunLook::default(),
    }
}

fn paragraph(content: Vec<Inline>, align: Option<Alignment>) -> Block {
    Block::Paragraph {
        content,
        align,
        look: ParagraphLook::default(),
    }
}

fn item(ordered: bool, level: u8, list_id: u32, value: &str) -> Block {
    Block::ListItem {
        numbering: None,
        ordered,
        level,
        list_id,
        content: vec![text(value, Vec::new())],
        look: ParagraphLook::default(),
    }
}

fn cell(value: &str, col_span: u32, row_span: u32) -> TableCell {
    TableCell {
        col_span,
        row_span,
        blocks: vec![paragraph(vec![text(value, Vec::new())], None)],
        look: CellLook::default(),
    }
}

fn tree(blocks: Vec<Block>, media: Vec<Media>) -> DocumentTree {
    DocumentTree {
        blocks,
        media,
        report: ImportReport::default(),
        layout: PageLayout::default(),
        ..DocumentTree::default()
    }
}

/// The tree with its looks reset and its list ids renumbered in order of appearance, for
/// comparing structure across a write and a read.
fn normalized(blocks: &[Block], lists: &mut Vec<u32>) -> Vec<Block> {
    blocks
        .iter()
        .map(|block| match block.clone() {
            Block::Heading {
                level,
                content,
                align,
                ..
            } => Block::Heading {
                level,
                content: inlines(&content),
                align,
                look: ParagraphLook::default(),
            },
            Block::Paragraph { content, align, .. } => Block::Paragraph {
                content: inlines(&content),
                align,
                look: ParagraphLook::default(),
            },
            Block::ListItem {
                ordered,
                level,
                list_id,
                content,
                ..
            } => {
                let index = lists
                    .iter()
                    .position(|id| *id == list_id)
                    .unwrap_or_else(|| {
                        lists.push(list_id);
                        lists.len() - 1
                    });
                Block::ListItem {
                    numbering: None,
                    ordered,
                    level,
                    list_id: u32::try_from(index).unwrap(),
                    content: inlines(&content),
                    look: ParagraphLook::default(),
                }
            }
            Block::Table { rows, .. } => Block::Table {
                rows: rows
                    .into_iter()
                    .map(|row| TableRow {
                        header: row.header,
                        cells: row
                            .cells
                            .into_iter()
                            .map(|cell| TableCell {
                                blocks: normalized(&cell.blocks, lists),
                                ..cell
                            })
                            .collect(),
                    })
                    .collect(),
                look: TableLook::default(),
            },
            Block::Blockquote { blocks } => Block::Blockquote {
                blocks: normalized(&blocks, lists),
            },
            other => other,
        })
        .collect()
}

fn inlines(content: &[Inline]) -> Vec<Inline> {
    content
        .iter()
        .map(|inline| match inline.clone() {
            Inline::Text { text, marks, .. } => Inline::Text {
                text,
                marks,
                look: RunLook::default(),
            },
            other => other,
        })
        .collect()
}

fn round_trip(original: &DocumentTree) -> DocumentTree {
    let bytes = write_docx(original).unwrap();
    read_document_tree(&bytes, &Limits::default()).unwrap()
}

#[test]
fn reads_back_the_tree_it_wrote() {
    let blocks = vec![
        Block::Heading {
            level: 1,
            content: vec![text("Contratto", Vec::new())],
            align: Some(Alignment::Center),
            look: ParagraphLook::default(),
        },
        Block::Heading {
            level: 9,
            content: vec![text("Livello", Vec::new())],
            align: None,
            look: ParagraphLook::default(),
        },
        paragraph(
            vec![
                text("grassetto", vec![Mark::Bold]),
                text(" corsivo ", vec![Mark::Italic, Mark::Underline]),
                text("barrato", vec![Mark::Strike]),
                text("x", vec![Mark::Code]),
                text("2", vec![Mark::Superscript]),
                text("i", vec![Mark::Subscript]),
                text(
                    "sito",
                    vec![Mark::Link {
                        href: "https://relybytes.com/?a=1&b=2".to_owned(),
                    }],
                ),
                Inline::HardBreak,
                text("a\tb <&> \"c\" 'd'", Vec::new()),
            ],
            Some(Alignment::Justify),
        ),
        item(false, 0, 7, "uno"),
        item(false, 1, 7, "due"),
        item(true, 0, 9, "primo"),
        item(true, 0, 9, "secondo"),
        Block::Blockquote {
            blocks: vec![
                paragraph(vec![text("citato", Vec::new())], None),
                paragraph(vec![text("ancora", Vec::new())], Some(Alignment::Right)),
            ],
        },
        Block::CodeBlock {
            text: "fn main() {\n    println!(\"ciao\");\n}".to_owned(),
            language: None,
        },
        Block::HorizontalRule,
        paragraph(Vec::new(), None),
    ];
    let original = tree(blocks, Vec::new());
    let read = round_trip(&original);
    assert_eq!(
        normalized(&read.blocks, &mut Vec::new()),
        normalized(
            &original
                .blocks
                .iter()
                .map(|block| match block {
                    Block::Heading { level: 9, .. } => Block::Heading {
                        level: 6,
                        content: vec![text("Livello", Vec::new())],
                        align: None,
                        look: ParagraphLook::default(),
                    },
                    other => other.clone(),
                })
                .collect::<Vec<_>>(),
            &mut Vec::new()
        )
    );
    assert_eq!(read.report, ImportReport::default());
}

#[test]
fn writes_tables_with_spans_and_merges() {
    let rows = vec![
        TableRow {
            header: true,
            cells: vec![cell("Voce", 2, 1), cell("Totale", 1, 3)],
        },
        TableRow {
            header: false,
            cells: vec![cell("a", 1, 2), cell("b", 1, 1)],
        },
        TableRow {
            header: false,
            cells: vec![cell("c", 1, 1)],
        },
    ];
    let original = tree(
        vec![Block::Table {
            rows,
            look: TableLook::default(),
        }],
        Vec::new(),
    );
    let read = round_trip(&original);
    assert_eq!(
        normalized(&read.blocks, &mut Vec::new()),
        normalized(&original.blocks, &mut Vec::new())
    );
    let Block::Table { look, .. } = &read.blocks[0] else {
        panic!("not a table");
    };
    assert!(look.borders);
    assert_eq!(look.column_widths_twips.len(), 3);
}

#[test]
fn places_merged_cells_on_the_grid() {
    let rows = vec![
        TableRow {
            header: false,
            cells: vec![cell("a", 1, 3), cell("b", 2, 1)],
        },
        TableRow {
            header: false,
            cells: vec![cell("c", 1, 1)],
        },
        TableRow {
            header: false,
            cells: vec![],
        },
    ];
    let placed = place_cells(&rows);
    assert_eq!(placed.columns, 3);
    let kinds: Vec<Vec<SlotKind>> = placed
        .rows
        .iter()
        .map(|row| row.iter().map(|slot| slot.kind).collect())
        .collect();
    assert_eq!(
        kinds,
        vec![
            vec![
                SlotKind::Cell {
                    cell: 0,
                    merge_start: true
                },
                SlotKind::Cell {
                    cell: 1,
                    merge_start: false
                }
            ],
            vec![
                SlotKind::Continuation,
                SlotKind::Cell {
                    cell: 0,
                    merge_start: false
                }
            ],
            vec![SlotKind::Continuation],
        ]
    );
}

#[test]
fn writes_images_and_drops_those_word_cannot_show() {
    let media = vec![
        Media {
            content_type: "image/png",
            bytes: PNG.to_vec(),
        },
        Media {
            content_type: "application/octet-stream",
            bytes: vec![1, 2, 3],
        },
    ];
    let blocks = vec![paragraph(
        vec![
            Inline::Image {
                marks: Vec::new(),
                picture: crate::PictureLook::default(),
                media: 0,
                alt: Some("Il \"logo\"".to_owned()),
                width: Some(100),
                height: Some(50),
                anchor: None,
            },
            Inline::Image {
                marks: Vec::new(),
                picture: crate::PictureLook::default(),
                media: 0,
                alt: None,
                width: Some(10_000),
                height: Some(1_000),
                anchor: None,
            },
            Inline::Image {
                marks: Vec::new(),
                picture: crate::PictureLook::default(),
                media: 1,
                alt: Some("grafico".to_owned()),
                width: None,
                height: None,
                anchor: None,
            },
            Inline::Image {
                marks: Vec::new(),
                picture: crate::PictureLook::default(),
                media: 9,
                alt: None,
                width: None,
                height: None,
                anchor: None,
            },
        ],
        None,
    )];
    let read = round_trip(&tree(blocks, media));
    assert_eq!(read.media.len(), 1, "the same image is stored once");
    assert_eq!(read.media[0].bytes, PNG);
    let Block::Paragraph { content, .. } = &read.blocks[0] else {
        panic!("not a paragraph");
    };
    assert_eq!(
        content[0],
        Inline::Image {
            marks: Vec::new(),
            picture: crate::PictureLook::default(),
            media: 0,
            alt: Some("Il \"logo\"".to_owned()),
            width: Some(100),
            height: Some(50),
            anchor: None,
        }
    );
    let Inline::Image { width, height, .. } = &content[1] else {
        panic!("not an image");
    };
    assert_eq!(
        (*width, *height),
        (Some(604), Some(60)),
        "cut to the text width"
    );
    assert_eq!(content[2], text("grafico", Vec::new()));
    assert_eq!(content.len(), 3);
}

#[test]
fn keeps_the_page_of_the_tree() {
    let mut landscape = tree(vec![paragraph(Vec::new(), None)], Vec::new());
    landscape.layout.width_twips = 16_838;
    landscape.layout.height_twips = 11_906;
    landscape.layout.margins_twips = [720, 1_080, 720, 1_080];
    let read = round_trip(&landscape);
    assert_eq!(read.layout.width_twips, 16_838);
    assert_eq!(read.layout.height_twips, 11_906);
    assert_eq!(read.layout.margins_twips, [720, 1_080, 720, 1_080]);
    assert_eq!(read.layout.font_family.as_deref(), Some("Calibri"));
}

#[test]
fn escapes_text_and_drops_what_xml_cannot_hold() {
    assert_eq!(
        escape("a<b>&\"c'\u{1}\u{fffe}\td"),
        "a&lt;b&gt;&amp;&quot;c&apos;\td"
    );
}

fn floating_anchor(wrap: Wrap, horizontal: AnchorPosition, vertical: AnchorPosition) -> Anchor {
    Anchor {
        horizontal,
        vertical,
        width_emu: 1_828_800,
        height_emu: 914_400,
        wrap,
        distance_emu: [0, 0, 114_300, 114_300],
    }
}

fn at(base: AnchorBase, offset_emu: i64, align: Option<AnchorAlign>) -> AnchorPosition {
    AnchorPosition {
        base,
        offset_emu,
        align,
    }
}

fn framed(value: &str, frame: &TextFrame) -> Block {
    Block::Paragraph {
        content: vec![text(value, Vec::new())],
        align: None,
        look: ParagraphLook {
            frame: Some(frame.clone()),
            ..ParagraphLook::default()
        },
    }
}

#[test]
#[expect(
    clippy::too_many_lines,
    reason = "one document with every kind of floating object"
)]
fn writes_floating_pictures_and_text_boxes_where_they_float() {
    let outline = WrapOutline::from_polygon(&[
        (1_000.0, 0.0),
        (20_000.0, 0.0),
        (20_000.0, 21_600.0),
        (1_000.0, 21_600.0),
    ])
    .unwrap();
    let picture_anchor = floating_anchor(
        Wrap::Contour(outline),
        at(AnchorBase::Margin, 0, Some(AnchorAlign::End)),
        at(AnchorBase::Paragraph, 127_000, None),
    );
    let boxed = TextFrame {
        shape: Some("ellipse".to_owned()),
        id: 1,
        anchor: floating_anchor(
            Wrap::InFront,
            at(AnchorBase::Page, 914_400, None),
            at(AnchorBase::Page, 0, Some(AnchorAlign::Center)),
        ),
        fill: Some("FFF2CC".to_owned()),
        line: Some(("C00000".to_owned(), 12)),
    };
    let behind = TextFrame {
        shape: None,
        id: 2,
        anchor: floating_anchor(
            Wrap::Behind,
            at(AnchorBase::Line, 0, Some(AnchorAlign::Start)),
            at(AnchorBase::Line, 0, Some(AnchorAlign::End)),
        ),
        fill: None,
        line: None,
    };
    let above_and_below = TextFrame {
        shape: None,
        id: 3,
        anchor: floating_anchor(
            Wrap::TopAndBottom,
            at(AnchorBase::Column, 0, Some(AnchorAlign::Center)),
            at(AnchorBase::Margin, 0, Some(AnchorAlign::Start)),
        ),
        fill: None,
        line: None,
    };
    let blocks = vec![
        framed("prima del testo", &above_and_below),
        paragraph(
            vec![
                text("Ancora", Vec::new()),
                Inline::Image {
                    marks: Vec::new(),
                    picture: crate::PictureLook::default(),
                    media: 0,
                    alt: Some("logo".to_owned()),
                    width: Some(192),
                    height: Some(96),
                    anchor: Some(Box::new(picture_anchor)),
                },
            ],
            None,
        ),
        framed("riga uno", &boxed),
        framed("riga due", &boxed),
        framed("dietro", &behind),
        Block::Table {
            rows: vec![TableRow {
                header: false,
                cells: vec![cell("cella", 1, 1)],
            }],
            look: TableLook::default(),
        },
        framed("dopo la tabella", &above_and_below),
    ];
    let media = vec![Media {
        content_type: "image/png",
        bytes: PNG.to_vec(),
    }];
    let bytes = write_docx(&tree(blocks, media)).unwrap();
    let read = read_document_tree(&bytes, &Limits::default()).unwrap();
    assert_eq!(read.report.text_boxes, 4);
    let frame_of = |block: &Block| match block {
        Block::Paragraph { look, .. } => look.frame.clone(),
        _ => None,
    };
    let texts: Vec<String> = read
        .blocks
        .iter()
        .filter_map(|block| match block {
            Block::Paragraph { content, .. } => Some(
                content
                    .iter()
                    .filter_map(|inline| match inline {
                        Inline::Text { text, .. } => Some(text.as_str()),
                        _ => None,
                    })
                    .collect(),
            ),
            _ => None,
        })
        .collect();
    assert_eq!(
        texts,
        [
            "",
            "prima del testo",
            "Ancora",
            "riga uno",
            "riga due",
            "dietro",
            "",
            "dopo la tabella"
        ],
        "a box after a table, or first, gets a paragraph of its own"
    );
    let Block::Paragraph { content, .. } = &read.blocks[2] else {
        panic!("the anchoring paragraph");
    };
    let Inline::Image { anchor, .. } = &content[1] else {
        panic!("the picture");
    };
    assert_eq!(anchor.as_deref(), Some(&picture_anchor));
    let first = frame_of(&read.blocks[3]).unwrap();
    let second = frame_of(&read.blocks[4]).unwrap();
    assert_eq!(first.id, second.id, "two paragraphs of one box");
    assert_eq!(first.anchor, boxed.anchor);
    assert_eq!(first.fill.as_deref(), Some("FFF2CC"));
    assert_eq!(first.line, Some(("C00000".to_owned(), 12)));
    assert_eq!(
        first.shape.as_deref(),
        Some("ellipse"),
        "a box keeps its shape"
    );
    let dietro = frame_of(&read.blocks[5]).unwrap();
    assert_eq!(dietro.shape, None);
    assert_eq!(dietro.anchor, behind.anchor);
    assert_eq!((dietro.fill, dietro.line), (None, None));
    let column = frame_of(&read.blocks[1]).unwrap();
    assert_eq!(column.anchor, above_and_below.anchor);
}

#[test]
fn keeps_metafile_pictures_word_shows() {
    let media = vec![
        Media {
            content_type: "image/emf",
            bytes: vec![1, 0, 0, 0],
        },
        Media {
            content_type: "image/wmf",
            bytes: vec![0xD7, 0xCD, 0xC6, 0x9A],
        },
    ];
    let image = |media: usize| Inline::Image {
        marks: Vec::new(),
        picture: crate::PictureLook::default(),
        media,
        alt: None,
        width: Some(10),
        height: Some(10),
        anchor: None,
    };
    let bytes = write_docx(&tree(
        vec![paragraph(vec![image(0), image(1)], None)],
        media,
    ))
    .unwrap();
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    assert!(archive.by_name("word/media/image1.emf").is_ok());
    assert!(archive.by_name("word/media/image2.wmf").is_ok());
    let mut types = String::new();
    std::io::Read::read_to_string(
        &mut archive.by_name("[Content_Types].xml").unwrap(),
        &mut types,
    )
    .unwrap();
    assert!(types.contains(r#"<Default Extension="emf" ContentType="image/x-emf"/>"#));
}

#[test]
#[expect(
    clippy::too_many_lines,
    reason = "one document carries comments, a reply, a point comment and both changes"
)]
fn writes_comments_replies_and_tracked_changes_that_read_back() {
    use crate::document::{Comment, TrackedChanges, TreeOptions, read_document_tree_with};
    let text = |text: &str, marks: Vec<Mark>| Inline::Text {
        text: text.to_owned(),
        marks,
        look: RunLook::default(),
    };
    let comment = |author: &str, words: &str, parent: Option<usize>, resolved: bool| Comment {
        author: author.to_owned(),
        initials: Some("GD".to_owned()),
        date: Some("2026-10-27T10:30:00Z".to_owned()),
        blocks: vec![Block::Paragraph {
            content: vec![text(words, Vec::new())],
            align: None,
            look: ParagraphLook::default(),
        }],
        parent,
        resolved,
    };
    let inserted = Mark::Insertion {
        author: "Revisore".to_owned(),
        date: Some("2026-10-27T11:00:00Z".to_owned()),
    };
    let deleted = Mark::Deletion {
        author: "Revisore".to_owned(),
        date: None,
    };
    let tree = DocumentTree {
        blocks: vec![
            Block::Paragraph {
                content: vec![
                    text("Prima ", Vec::new()),
                    text(
                        "commentato",
                        vec![Mark::Comment { comment: 0 }, Mark::Comment { comment: 1 }],
                    ),
                    text(" poi ", Vec::new()),
                    text("aggiunto", vec![inserted.clone()]),
                    text("tolto", vec![deleted.clone()]),
                    Inline::CommentAnchor { comment: 2 },
                ],
                align: None,
                look: ParagraphLook::default(),
            },
            Block::Paragraph {
                content: vec![text("fino a qui", vec![Mark::Comment { comment: 3 }])],
                align: None,
                look: ParagraphLook::default(),
            },
        ],
        comments: vec![
            comment("Anna", "Da rivedere", None, false),
            comment("Bruno", "Fatto", Some(0), true),
            comment("Carla", "Qui manca una frase", None, false),
            comment("Dario", "Fine", None, false),
        ],
        ..DocumentTree::default()
    };
    let written = write_docx(&tree).unwrap();
    let keep = TreeOptions {
        tracked_changes: TrackedChanges::Keep,
    };
    let read = read_document_tree_with(&written, &Limits::default(), &keep).unwrap();
    assert_eq!(read.comments.len(), 4);
    assert_eq!(read.comments[0].author, "Anna");
    assert_eq!(
        read.comments[0].date.as_deref(),
        Some("2026-10-27T10:30:00Z")
    );
    assert_eq!(read.comments[1].parent, Some(0), "a reply keeps its thread");
    assert!(read.comments[1].resolved && !read.comments[0].resolved);
    let Block::Paragraph { content, .. } = &read.blocks[0] else {
        panic!("a paragraph");
    };
    let marks_of = |words: &str| {
        content
            .iter()
            .find_map(|inline| match inline {
                Inline::Text { text, marks, .. } if text == words => Some(marks.clone()),
                _ => None,
            })
            .unwrap_or_else(|| panic!("{words} in {content:?}"))
    };
    assert!(marks_of("commentato").contains(&Mark::Comment { comment: 0 }));
    assert!(marks_of("commentato").contains(&Mark::Comment { comment: 1 }));
    assert_eq!(marks_of("aggiunto"), vec![inserted]);
    assert_eq!(marks_of("tolto"), vec![deleted]);
    assert!(content.contains(&Inline::CommentAnchor { comment: 2 }));
    let accepted = read_document_tree(&written, &Limits::default()).unwrap();
    let Block::Paragraph { content, .. } = &accepted.blocks[0] else {
        panic!("a paragraph");
    };
    let words: String = content
        .iter()
        .filter_map(|inline| match inline {
            Inline::Text { text, .. } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(
        words, "Prima commentato poi aggiunto",
        "accepted, the deletion is gone"
    );
}

#[test]
fn writes_equations_as_office_math_that_reads_back() {
    let math = |latex: &str, display: bool| Inline::Math {
        latex: latex.to_owned(),
        display,
    };
    let tree = DocumentTree {
        blocks: vec![
            Block::Paragraph {
                content: vec![
                    Inline::Text {
                        text: "Sia ".to_owned(),
                        marks: Vec::new(),
                        look: RunLook::default(),
                    },
                    math(r"x=\frac{-b\pm\sqrt{b^2-4ac}}{2a}", false),
                ],
                align: None,
                look: ParagraphLook::default(),
            },
            Block::Paragraph {
                content: vec![math(r"\sum_{i=1}^n{i}=\frac{n(n+1)}{2}", true)],
                align: None,
                look: ParagraphLook::default(),
            },
        ],
        ..DocumentTree::default()
    };
    let written = write_docx(&tree).unwrap();
    let read = read_document_tree(&written, &Limits::default()).unwrap();
    let equations: Vec<&Inline> = read
        .blocks
        .iter()
        .flat_map(|block| match block {
            Block::Paragraph { content, .. } => content.iter().collect::<Vec<_>>(),
            _ => Vec::new(),
        })
        .filter(|inline| matches!(inline, Inline::Math { .. }))
        .collect();
    assert_eq!(
        equations,
        vec![
            &math(r"x=\frac{-b\pm\sqrt{b^2-4ac}}{2a}", false),
            &math(r"\sum_{i=1}^n{i}=\frac{n(n+1)}{2}", true),
        ]
    );
    assert_eq!(read.report.equations, 2);
}

#[test]
fn keeps_whether_the_spaces_of_two_paragraphs_add_up() {
    let mut original = DocumentTree {
        blocks: vec![paragraph(vec![text("uno", Vec::new())], None)],
        ..DocumentTree::default()
    };
    assert!(!round_trip(&original).layout.spacing_adds_up);
    original.layout.spacing_adds_up = true;
    assert!(round_trip(&original).layout.spacing_adds_up);
}

#[test]
fn writes_and_reads_back_the_format_a_paragraph_sets_itself() {
    let format = crate::document::ParagraphFormat {
        style: Some(crate::document::NamedStyle::Title),
        space_before_twips: Some(240),
        space_after_twips: Some(0),
        line_spacing: Some(crate::document::LineSpacingFormat::Auto(360)),
        indent_left_twips: Some(720),
        indent_right_twips: None,
        indent_first_line_twips: Some(-360),
        page_break_before: true,
    };
    let original = tree(
        vec![
            paragraph(vec![text("Prima", Vec::new())], None),
            Block::Paragraph {
                content: vec![text("Titolo", Vec::new())],
                align: None,
                look: format.to_look(),
            },
        ],
        Vec::new(),
    );

    let read = round_trip(&original);

    // The title of Word reads as a top heading that keeps its style.
    let Block::Heading { level: 1, look, .. } = &read.blocks[1] else {
        panic!("not a top heading: {:?}", read.blocks[1]);
    };
    assert_eq!(look.format, format);
    let Block::Heading { look: again, .. } = &round_trip(&read).blocks[1] else {
        panic!("the title did not stay a heading");
    };
    assert_eq!(again.format, format);
}

#[test]
fn writes_and_reads_back_the_column_widths_of_a_table() {
    let cell = |value: &str| TableCell {
        col_span: 1,
        row_span: 1,
        blocks: vec![paragraph(vec![text(value, Vec::new())], None)],
        look: CellLook::default(),
    };
    let original = tree(
        vec![Block::Table {
            rows: vec![crate::document::TableRow {
                header: false,
                cells: vec![cell("a"), cell("b")],
            }],
            look: TableLook {
                column_widths_twips: vec![1_500, 4_500],
                ..TableLook::default()
            },
        }],
        Vec::new(),
    );

    let Block::Table { look, .. } = &round_trip(&original).blocks[0] else {
        panic!("not a table");
    };
    assert_eq!(look.column_widths_twips, vec![1_500, 4_500]);
}

#[cfg(feature = "serde")]
#[test]
fn writes_and_reads_back_the_page_fields_of_a_footer_from_json() {
    let footer: Vec<Block> = serde_json::from_str(
        r#"[{"type":"paragraph","content":[
            {"type":"text","text":"Pagina "},{"type":"text","text":"1","field":"page"},
            {"type":"text","text":" di "},{"type":"text","text":"3","field":"pages"}]}]"#,
    )
    .unwrap();
    let mut original = tree(
        vec![paragraph(vec![text("Corpo", Vec::new())], None)],
        Vec::new(),
    );
    original.headers_footers.footer = footer;
    let read = round_trip(&original);
    let written = serde_json::to_string(&read.headers_footers.footer).unwrap();
    assert!(written.contains(r#""field":"page""#), "{written}");
    assert!(written.contains(r#""field":"pages""#), "{written}");
}

#[test]
fn writes_and_reads_back_a_tracked_formatting_change() {
    use crate::document::{TrackedChanges, TreeOptions, read_document_tree_with};
    let change = Mark::FormatChange {
        author: "Revisore".to_owned(),
        date: Some("2026-10-28T09:00:00Z".to_owned()),
        previous: vec![Mark::Italic],
    };
    let original = tree(
        vec![paragraph(
            vec![
                text("Prima ", Vec::new()),
                text("in grassetto", vec![Mark::Bold, change.clone()]),
            ],
            None,
        )],
        Vec::new(),
    );
    let written = write_docx(&original).unwrap();
    let keep = TreeOptions {
        tracked_changes: TrackedChanges::Keep,
    };
    let read = read_document_tree_with(&written, &Limits::default(), &keep).unwrap();
    let Block::Paragraph { content, .. } = &read.blocks[0] else {
        panic!("a paragraph");
    };
    let Some(Inline::Text { marks, .. }) = content.last() else {
        panic!("{content:?}");
    };
    assert_eq!(marks, &vec![Mark::Bold, change]);
    let accepted = read_document_tree(&written, &Limits::default()).unwrap();
    let Block::Paragraph { content, .. } = &accepted.blocks[0] else {
        panic!("a paragraph");
    };
    let Some(Inline::Text { marks, .. }) = content.last() else {
        panic!("{content:?}");
    };
    assert_eq!(
        marks,
        &vec![Mark::Bold],
        "accepted, the new formatting stays"
    );
}

fn part(bytes: &[u8], name: &str) -> String {
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut text = String::new();
    std::io::Read::read_to_string(&mut archive.by_name(name).unwrap(), &mut text).unwrap();
    text
}

fn numbered(list_id: u32, level: u8, value: &str, numbering: ListNumbering) -> Block {
    Block::ListItem {
        ordered: numbering.format != "bullet",
        numbering: Some(numbering),
        level,
        list_id,
        content: vec![text(value, Vec::new())],
        look: ParagraphLook::default(),
    }
}

fn labels(tree: &DocumentTree) -> Vec<String> {
    tree.blocks
        .iter()
        .filter_map(|block| match block {
            Block::ListItem { look, .. } => {
                look.list_label.as_ref().map(|label| label.text.clone())
            }
            _ => None,
        })
        .collect()
}

#[test]
fn a_list_keeps_its_start_and_label_format() {
    let level = |format: &str, text: &str, start: u32| ListNumbering {
        format: format.to_owned(),
        text: text.to_owned(),
        start,
        font: None,
    };
    let original = tree(
        vec![
            numbered(7, 0, "Parte da cinque", level("decimal", "%1.", 5)),
            numbered(7, 0, "Sei", level("decimal", "%1.", 6)),
            numbered(7, 1, "Uno a", level("lowerLetter", "%2)", 1)),
        ],
        Vec::new(),
    );
    let read = round_trip(&original);
    assert_eq!(labels(&read), ["5.", "6.", "a)"]);
    let Block::ListItem { numbering, .. } = &read.blocks[2] else {
        panic!("a list item")
    };
    assert_eq!(
        numbering.as_ref().map(|level| level.text.as_str()),
        Some("%2)")
    );
}

#[test]
fn a_list_between_the_items_of_another_does_not_restart_it() {
    let original = tree(
        vec![
            item(true, 0, 1, "Numero 1"),
            item(true, 0, 1, "Numero 2"),
            item(true, 0, 2, "Numero 2.a"),
            paragraph(vec![text("Interruzione", Vec::new())], None),
            item(true, 0, 1, "Numero 3"),
        ],
        Vec::new(),
    );
    let bytes = write_docx(&original).unwrap();
    let numbering = part(&bytes, "word/numbering.xml");
    assert_eq!(numbering.matches("<w:abstractNum ").count(), 2);
    let read = read_document_tree(&bytes, &Limits::default()).unwrap();
    assert_eq!(labels(&read), ["1.", "2.", "1.", "3."]);
}

#[test]
fn a_numbering_format_word_does_not_know_is_not_written() {
    let original = tree(
        vec![numbered(
            1,
            0,
            "voce",
            ListNumbering {
                format: "<bad/>".to_owned(),
                text: "%1)".to_owned(),
                start: 3,
                font: None,
            },
        )],
        Vec::new(),
    );
    let numbering = part(&write_docx(&original).unwrap(), "word/numbering.xml");
    assert!(!numbering.contains("bad"));
    assert!(numbering.contains(r#"<w:numFmt w:val="decimal"/>"#));
}

#[test]
fn a_picture_with_no_size_is_written_at_its_natural_size() {
    let mut png = PNG.to_vec();
    png[16..20].copy_from_slice(&30_u32.to_be_bytes());
    png[20..24].copy_from_slice(&90_u32.to_be_bytes());
    let original = tree(
        vec![paragraph(
            vec![Inline::Image {
                marks: Vec::new(),
                picture: crate::PictureLook::default(),
                media: 0,
                alt: None,
                width: None,
                height: None,
                anchor: None,
            }],
            None,
        )],
        vec![Media {
            content_type: "image/png",
            bytes: png,
        }],
    );
    let document = part(&write_docx(&original).unwrap(), "word/document.xml");
    assert!(
        document.contains(r#"<wp:extent cx="285750" cy="857250"/>"#),
        "{document}"
    );
}
