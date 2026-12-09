// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Reads office documents for previews and search, without an office suite.
//!
//! Four entry points, each bounded so an uploaded file can never exhaust memory:
//!
//! - [`detect_format`] tells what a file is from its bytes, never from its name alone;
//! - [`extract_text`] returns the text a search index needs;
//! - [`read_workbook`] returns the sheets of a spreadsheet as tables of displayed values;
//! - [`read_document_tree`] returns a docx as a neutral tree of blocks for a rich-text editor.
//!
//! Every input is treated as untrusted: archive members are read through a size cap, and no
//! function panics on malformed bytes.

mod archive;
mod base64;
pub mod board;
mod chart;
mod chart_spec;
mod compound;
mod doc;
mod document;
mod error;
mod format;
mod geometry;
mod limits;
mod macros;
mod math;
mod metafile;
mod mtx;
mod number_format;
mod office_art;
mod opendocument;
mod ppt;
mod presentation;
mod relationships;
mod sheet;
mod sheet_drawings;
mod sheet_layout;
mod sheet_names;
mod sheet_rules;
mod sheet_styles;
mod slides;
mod spreadsheet_xml;
mod text;
mod theme;
mod word;
mod xml_text;
mod xml_tree;

#[cfg(test)]
mod test_support;

pub use base64::{decode as decode_base64, encode as encode_base64};
pub use board::{
    BOARD_MIME_TYPE, Board, BoardIssue, BoardMedia, BoardReport, IssueAction, ReadBoard,
    WrittenBoard, read_board, write_board,
};
pub use chart_spec::{
    ChartSeriesSpec, ChartSpec, ChartType, chart_part_xml, chart_range_formula,
    odf_chart_object_xml, read_chart_spec, read_odf_chart_spec,
};
pub use document::{
    Alignment, Anchor, AnchorAlign, AnchorBase, AnchorPosition, Block, Border, BorderStyle,
    Borders, CellLook, Comment, DocumentFont, DocumentFonts, DocumentTree, EmbeddedObject,
    FaceStyle, FontFace, FontGeneric, FontPitch, HeadersFooters, ImportReport, Inline, LabelSuffix,
    LineSpacing, LineSpacingFormat, ListLabel, ListNumbering, MAX_FONT_FILE_BYTES, MAX_FONT_FILES,
    MAX_FONTS, MAX_TOTAL_FONT_BYTES, Mark, Media, NamedStyle, Note, NoteKind, OUTLINE_BANDS,
    PageField, PageLayout, ParagraphFormat, ParagraphLook, PictureLook, RunLook, SUBSTITUTES,
    Section, TabKind, TabLeader, TabStop, TableCell, TableLook, TableRow, TextFrame,
    TrackedChanges, TreeOptions, VerticalAlignment, Wrap, WrapOutline, code_language,
    css_font_stack, face_style_of, font_generic, font_substitute, image_pixel_size, is_font_file,
    known_font, read_document_tree, read_document_tree_named, read_document_tree_with,
    read_html_tree, read_markdown_tree, sniff_image_type, used_families, write_docx, write_html,
    write_markdown,
};
pub use error::OfficeError;
pub use format::{DocumentFormat, detect_format};
pub use geometry::{FillShade, PathCommand, PathPoint, ShapePath, preset_outline};
pub use limits::Limits;
pub use macros::{MacroProject, holds_macros, insert_macro_project, read_macro_project};
pub use math::latex_to_typst;
pub use metafile::convert_metafile_to_svg;
pub use mtx::decompress_mtx;
pub use number_format::{
    DateSystem, FormattedNumber, NumberLocale, builtin_format_code, format_number,
    format_number_dated, format_text, general_number, is_date_code,
};
pub use opendocument::{excel_formula_from_odf, read_ods_date_system, write_odp, write_odt};
pub use sheet::{
    Sheet, Workbook, delimited_separator, read_ods_sheet_layouts, read_workbook, read_workbook_in,
};
pub use sheet_drawings::{
    CarriedDrawing, CarriedPart, CarriedPivot, ChartValue, DrawingAnchor, SheetDrawing,
    chart_formula_range, drawing_anchors, redraw_carried_drawing,
};
pub use sheet_layout::{
    AutoFilterLayout, CellRange, MergePlace, SheetLayout, XlsxCodeNames, read_xlsx_code_names,
    read_xlsx_drawing_parts, read_xlsx_layouts, read_xlsx_pivot_parts, read_xlsx_theme_part,
};
pub use sheet_names::{CellComment, CommentReply, WorkbookName, read_workbook_names};
pub use sheet_rules::{
    ComparisonOperator, Condition, ConditionalFormat, ConditionalRule, DataValidation,
    DifferentialLook, ErrorStyle, ScalePoint, ScaleValue, TextOperator, ValidationKind,
    parse_ranges, range_reference,
};
pub use sheet_styles::{
    CellBorders, CellFont, CellStyle, HorizontalAlignment, INDENT_POINTS, MAX_INDENT,
    ODF_INDENT_POINTS,
};
pub use slides::{
    Animation, AnimationClass, AnimationTrigger, Bullet, Frame, Gradient, GradientKind,
    GradientStop, Paint, Presentation, ShapeContent, ShapeGeometry, ShapeLine, Slide,
    SlideParagraph, SlideRun, SlideShape, SlideTable, SlideTableCell, SlideTableRow,
    TRANSITION_EFFECTS, TextAnchor, TextBody, Transition, read_presentation, write_pptx,
};
pub use spreadsheet_xml::{
    MAX_XML_CELLS, MAX_XML_SHEETS, SpreadsheetXml, SpreadsheetXmlCell, SpreadsheetXmlSheet,
    SpreadsheetXmlValue, excel_formula_from_r1c1, read_spreadsheet_xml,
};
pub use text::{ExtractedText, extract_text};
