// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

use super::*;
use crate::document::{ParagraphLook, RunLook};

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

fn read(text: &str) -> DocumentTree {
    read_markdown_tree(text, &Limits::default()).unwrap()
}

fn text(content: &str, marks: Vec<Mark>) -> Inline {
    Inline::Text {
        text: content.to_owned(),
        marks,
        look: RunLook::default(),
    }
}

fn paragraph_of(content: Vec<Inline>) -> Block {
    Block::Paragraph {
        content,
        align: None,
        look: ParagraphLook::default(),
    }
}

#[test]
fn reads_headings_paragraphs_and_marks() {
    let tree = read(
        "# Titolo\n\nUn **grassetto**, un *corsivo*, ~~barrato~~, `codice` e \
         [un link](https://relybytes.com).\nStessa riga.  \nA capo.",
    );
    assert_eq!(
        tree.blocks[0],
        Block::Heading {
            level: 1,
            content: vec![text("Titolo", Vec::new())],
            align: None,
            look: ParagraphLook::default(),
        }
    );
    let Block::Paragraph { content, .. } = &tree.blocks[1] else {
        panic!("{:?}", tree.blocks[1]);
    };
    assert!(content.contains(&text("grassetto", vec![Mark::Bold])));
    assert!(content.contains(&text("corsivo", vec![Mark::Italic])));
    assert!(content.contains(&text("barrato", vec![Mark::Strike])));
    assert!(content.contains(&text("codice", vec![Mark::Code])));
    assert!(content.contains(&text(
        "un link",
        vec![Mark::Link {
            href: "https://relybytes.com".to_owned()
        }]
    )));
    assert!(content.contains(&Inline::HardBreak));
    assert!(
        matches!(&content[content.len() - 3], Inline::Text { text, .. } if text.ends_with("Stessa riga."))
    );
}

#[test]
fn reads_nested_lists_tasks_quotes_code_and_rules() {
    let tree = read(
        "- uno\n  - dentro\n- [x] fatto\n\n1. primo\n2. secondo\n\n> citato\n\n```rust\nfn a() {}\n```\n\n---\n",
    );
    let items: Vec<(bool, u8, u32, String)> = tree
        .blocks
        .iter()
        .filter_map(|block| match block {
            Block::ListItem {
                ordered,
                level,
                list_id,
                content,
                ..
            } => Some((
                *ordered,
                *level,
                *list_id,
                content
                    .iter()
                    .filter_map(|inline| match inline {
                        Inline::Text { text, .. } => Some(text.as_str()),
                        _ => None,
                    })
                    .collect(),
            )),
            _ => None,
        })
        .collect();
    assert_eq!(
        items,
        [
            (false, 0, 1, "uno".to_owned()),
            (false, 1, 1, "dentro".to_owned()),
            (false, 0, 1, "☑ fatto".to_owned()),
            (true, 0, 2, "primo".to_owned()),
            (true, 0, 2, "secondo".to_owned()),
        ]
    );
    assert!(tree.blocks.contains(&Block::Blockquote {
        blocks: vec![paragraph_of(vec![text("citato", Vec::new())])]
    }));
    assert!(tree.blocks.contains(&Block::CodeBlock {
        text: "fn a() {}".to_owned(),
        language: Some("rust".to_owned()),
    }));
    assert_eq!(tree.blocks.last(), Some(&Block::HorizontalRule));
}

#[test]
fn reads_tables_footnotes_math_html_marks_and_images() {
    let image = format!(
        "![logo](data:image/png;base64,{})",
        crate::base64::encode(PNG)
    );
    let tree = read(&format!(
        "| A | B |\n| :-- | --: |\n| uno | due |\n\nNota[^n] e $x^2$ <u>sotto</u><br>{image} ![fuori](https://relybytes.com/a.png)\n\n[^n]: Il testo della nota.\n"
    ));
    let Block::Table { rows, .. } = &tree.blocks[0] else {
        panic!("{:?}", tree.blocks[0]);
    };
    assert!(rows[0].header && !rows[1].header);
    assert_eq!(rows[1].cells.len(), 2);
    assert!(matches!(
        &rows[1].cells[1].blocks[0],
        Block::Paragraph {
            align: Some(Alignment::Right),
            ..
        }
    ));
    let Block::Paragraph { content, .. } = &tree.blocks[1] else {
        panic!("{:?}", tree.blocks[1]);
    };
    assert!(content.contains(&Inline::NoteReference { note: 0 }));
    assert!(content.contains(&Inline::Math {
        latex: "x^2".to_owned(),
        display: false
    }));
    assert!(content.contains(&text("sotto", vec![Mark::Underline])));
    assert!(content.contains(&Inline::HardBreak));
    assert!(
        content
            .iter()
            .any(|inline| matches!(inline, Inline::Image { media: 0, .. }))
    );
    assert!(content.contains(&text(
        "fuori",
        vec![Mark::Link {
            href: "https://relybytes.com/a.png".to_owned()
        }]
    )));
    assert_eq!(tree.media[0].content_type, "image/png");
    assert_eq!(
        tree.notes[0].blocks,
        [paragraph_of(vec![text("Il testo della nota.", Vec::new())])]
    );
}

#[test]
fn refuses_text_over_the_limit_and_drops_unsafe_links() {
    let limits = Limits {
        max_input_bytes: 4,
        ..Limits::default()
    };
    assert!(matches!(
        read_markdown_tree("troppo lungo", &limits),
        Err(OfficeError::TooLarge { .. })
    ));
    let tree = read("[clic](javascript:alert(1))");
    assert_eq!(tree.blocks, [paragraph_of(vec![text("clic", Vec::new())])]);
}

#[test]
fn writes_what_it_reads_back_to_the_same_tree() {
    let image = format!(
        "![logo](data:image/png;base64,{})",
        crate::base64::encode(PNG)
    );
    let source = format!(
        "# Titolo\n\nUn **grassetto *e corsivo***, ~~barrato~~, `a``b`, <u>sotto</u> e [link](https://relybytes.com).\\\nA capo con 3\\*4 e \\# non titolo.\n\n- uno\n  - dentro\n- due\n\n1. primo\n2. secondo\n\n> citato\n\n```\ncodice\n```\n\n| A | B |\n| --- | ---: |\n| x | 2 |\n\nNota[^1] e $x^2$ {image}\n\n---\n\n[^1]: Il testo della nota.\n"
    );
    let tree = read(&source);
    let written = write_markdown(&tree);
    let again = read(&written);
    assert_eq!(again.blocks, tree.blocks, "{written}");
    assert_eq!(again.notes, tree.notes);
    assert_eq!(again.media, tree.media);
    assert_eq!(write_markdown(&again), written);
}

#[test]
fn keeps_two_lists_apart_and_writes_what_markdown_lacks_as_html() {
    let tree = DocumentTree {
        blocks: vec![
            Block::ListItem {
                numbering: None,
                ordered: false,
                level: 0,
                list_id: 1,
                content: vec![text("a", Vec::new())],
                look: ParagraphLook::default(),
            },
            Block::ListItem {
                numbering: None,
                ordered: false,
                level: 0,
                list_id: 2,
                content: vec![text("b", Vec::new())],
                look: ParagraphLook::default(),
            },
            paragraph_of(vec![
                text("H", vec![Mark::Subscript]),
                text("2", Vec::new()),
                text(
                    "evidenza",
                    vec![Mark::Highlight {
                        color: "#FFFF00".to_owned(),
                    }],
                ),
                text(
                    "via",
                    vec![Mark::Deletion {
                        author: "A".to_owned(),
                        date: None,
                    }],
                ),
                text(" - 1. ", Vec::new()),
            ]),
            paragraph_of(vec![text("1. non lista", Vec::new())]),
        ],
        ..DocumentTree::default()
    };
    let written = write_markdown(&tree);
    assert!(written.starts_with("- a\n\n* b\n"), "{written}");
    assert!(
        written.contains("<sub>H</sub>2<mark>evidenza</mark> - 1."),
        "{written}"
    );
    assert!(!written.contains("via"));
    assert!(written.contains("1\\. non lista"), "{written}");
    let again = read(&written);
    let ids: Vec<u32> = again
        .blocks
        .iter()
        .filter_map(|block| match block {
            Block::ListItem { list_id, .. } => Some(*list_id),
            _ => None,
        })
        .collect();
    assert_eq!(ids, [1, 2]);
}

#[test]
fn writes_task_items_back_as_task_list_markers() {
    let source = "- [ ] da fare\n  - [x] fatto **bene**\n- normale\n";
    let tree = read(source);
    let written = write_markdown(&tree);
    assert_eq!(written, source);
    assert_eq!(read(&written).blocks, tree.blocks);
}

#[test]
fn writes_a_ballot_box_only_at_the_start_of_a_list_item_as_a_task() {
    let item = |content: Vec<Inline>| Block::ListItem {
        numbering: None,
        ordered: false,
        level: 0,
        list_id: 1,
        content,
        look: ParagraphLook::default(),
    };
    let tree = DocumentTree {
        blocks: vec![
            item(vec![
                text("☑ ", Vec::new()),
                text("fatto", vec![Mark::Bold]),
            ]),
            item(vec![text("☐ ", Vec::new())]),
            item(vec![text("non ☐ compito", Vec::new())]),
            item(vec![text("☐", Vec::new())]),
            paragraph_of(vec![text("☐ paragrafo", Vec::new())]),
        ],
        ..DocumentTree::default()
    };
    let written = write_markdown(&tree);
    assert_eq!(
        written,
        "- [x] **fatto**\n- [ ] \n- non ☐ compito\n- ☐\n\n☐ paragrafo\n"
    );
}

fn code(text: &str, language: Option<&str>) -> Block {
    Block::CodeBlock {
        text: text.to_owned(),
        language: language.map(str::to_owned),
    }
}

#[test]
fn reads_and_writes_the_language_of_a_fenced_code_block() {
    let tree =
        read("```rust\nfn a() {}\n```\n\n~~~c++ title=\"x\"\nint a;\n~~~\n\n    rientrato\n");
    assert_eq!(
        tree.blocks,
        vec![
            code("fn a() {}", Some("rust")),
            code("int a;", Some("c++")),
            code("rientrato", None),
        ]
    );
    let written = write_markdown(&tree);
    assert!(written.contains("```rust\nfn a() {}\n```"), "{written}");
    assert!(written.contains("```c++\nint a;\n```"), "{written}");
    assert!(written.contains("```\nrientrato\n```"), "{written}");
    let again = read(&written);
    assert_eq!(again.blocks, tree.blocks, "{written}");
    assert_eq!(write_markdown(&again), written);
}

#[test]
fn drops_a_hostile_or_overlong_code_language() {
    let long = "a".repeat(33);
    let source = format!(
        "```{{.python}}\na\n```\n\n~~~<script>alert(1)</script>\nb\n~~~\n\n~~~a`b\nc\n~~~\n\n```{long}\nd\n```\n\n```{}\ne\n```\n",
        "a".repeat(32)
    );
    let tree = read(&source);
    assert_eq!(
        tree.blocks,
        vec![
            code("a", None),
            code("b", None),
            code("c", None),
            code("d", None),
            code("e", Some(&"a".repeat(32))),
        ]
    );
    // A language set on the tree by hand is cleaned again when written.
    let tree = DocumentTree {
        blocks: vec![
            code("x", Some("js\n```\n# fuori")),
            code("y", Some("a`b")),
            code("z", Some("  ")),
        ],
        ..read("")
    };
    let written = write_markdown(&tree);
    assert_eq!(written.matches("```").count(), 6, "{written}");
    assert!(written.starts_with("```js\nx\n```"), "{written}");
    assert!(!written.contains("# fuori"), "{written}");
    assert!(!written.contains("a`b"), "{written}");
}

#[test]
fn keeps_only_a_plain_first_word_as_the_code_language() {
    assert_eq!(code_language("rust"), Some("rust".to_owned()));
    assert_eq!(code_language("  rust ignore  "), Some("rust".to_owned()));
    for kept in [
        "c#",
        "c++",
        "objective-c",
        "x86_64",
        "f.sharp",
        "a-b+c#d_e.f",
    ] {
        assert_eq!(code_language(kept).as_deref(), Some(kept));
    }
    for refused in [
        "", "   ", "{.rust}", "a\"b", "<b>", "a`b", "é", "a/b", "a=b",
    ] {
        assert_eq!(code_language(refused), None, "{refused:?}");
    }
    assert_eq!(code_language(&"x".repeat(33)), None);
}
