// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

// The model the packages share: the backend package and the frontend package declare the same
// shapes, and this file is the one source of both.

/** A document's bytes. A Node `Buffer` is a `Uint8Array`. */
export type DocumentBytes = Uint8Array | ArrayBuffer | ArrayBufferView;

/** What a document is, read from its bytes. */
export type DocumentFormat =
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'odt'
  | 'ods'
  | 'odp'
  | 'doc'
  | 'xls'
  /** Excel 2003 XML (SpreadsheetML), read only: saving writes an xlsx. */
  | 'xmlss'
  | 'ppt'
  | 'csv'
  | 'tsv'
  | 'md'
  | 'html'
  | 'rboard'
  | 'unknown';

/** Bounds applied while reading; a field left out keeps its default. */
export interface Limits {
  /** The largest input accepted, in bytes. Default 50 MiB. */
  maxInputBytes?: number;
  /** The largest archive member or stream decompressed, in bytes. Default 128 MiB. */
  maxMemberBytes?: number;
  /** The most characters of text returned. Default 1,000,000. */
  maxTextChars?: number;
  /** The most rows of each sheet. Default 1,000. */
  maxRows?: number;
  /** The most columns of each sheet. Default 60. */
  maxColumns?: number;
  /** The largest image returned by `readDocumentTree`, in bytes. Default 10 MiB. */
  maxImageBytes?: number;
  /** The most images returned by `readDocumentTree`. Default 200. */
  maxImages?: number;
  /** The most bytes of all the images of `readDocumentTree` together. Default 100 MiB. */
  maxTotalImageBytes?: number;
}

/** The stable code of a `RelyOfficeError`. */
export type ErrorCode =
  | 'UNSUPPORTED_FORMAT'
  | 'DAMAGED_CONTAINER'
  | 'TOO_LARGE'
  | 'MALFORMED_XML'
  | 'UNREADABLE_WORKBOOK'
  | 'UNREADABLE_DOCUMENT'
  | 'ENCRYPTED'
  | 'INVALID_BOARD'
  | 'UNSUPPORTED_VERSION'
  | 'INVALID_LIMITS'
  | 'INVALID_OPTIONS'
  | 'TYPESET_FAILED'
  | 'EXPORT_FAILED'
  | 'INVALID_TREE'
  | 'INVALID_LOCALE'
  | 'INVALID_INPUT'
  | 'INVALID_FORMULA'
  | 'NO_SUCH_SHEET'
  | 'DUPLICATE_SHEET_NAME'
  | 'INVALID_SHEET_NAME'
  | 'LAST_SHEET'
  | 'OUT_OF_BOUNDS'
  | 'INVALID_STYLE'
  | 'INVALID_NAME'
  | 'INVALID_CHART'
  | 'INVALID_COMMENT'
  | 'INVALID_PIVOT'
  | 'WORKBOOK_TOO_LARGE_TO_EDIT'
  | 'ENGINE_FAILURE'
  | 'INTERNAL';

export interface ExtractedText {
  format: DocumentFormat;
  text: string;
  /** Whether the document holds more text than `maxTextChars` let through. */
  truncated: boolean;
}

export interface Sheet {
  /** Empty for CSV and TSV. */
  name: string;
  /** The displayed values from A1, row by row; every row has the same length. */
  rows: string[][];
  /** Rows in the sheet, before the cut to `maxRows`. */
  totalRows: number;
  /** Columns in the sheet, before the cut to `maxColumns`. */
  totalColumns: number;
}

export interface Workbook {
  format: DocumentFormat;
  sheets: Sheet[];
  /**
   * Whether the file counts its dates from 1 January 1904 (an xlsx with `date1904`, an xls with
   * its 1904 record, an ods whose null date is 1 January 1904); the displayed values already
   * show each date from that day.
   */
  date1904: boolean;
}

export type Mark =
  | { type: 'bold' }
  | { type: 'italic' }
  | { type: 'underline' }
  | { type: 'strike' }
  | { type: 'code' }
  | { type: 'superscript' }
  | { type: 'subscript' }
  /** The font, size and colour a run sets itself, as CSS values: `Arial`, `14pt`, `#1F3864`. */
  | { type: 'textStyle'; fontFamily?: string; fontSize?: string; color?: string }
  /** A highlight behind the text, as a CSS colour. */
  | { type: 'highlight'; color: string }
  /** Only `http:`, `https:` and `mailto:` targets are kept. */
  | { type: 'link'; href: string }
  /** Text a comment is on: `comment` indexes `DocumentTree.comments`. */
  | { type: 'comment'; comment: number }
  /** A tracked insertion, read only with `{ trackedChanges: 'keep' }`; `date` is ISO 8601. */
  | { type: 'insertion'; author: string; date?: string }
  /** A tracked deletion, still in the text until accepted; read only with `keep`. */
  | { type: 'deletion'; author: string; date?: string }
  /**
   * A tracked formatting change, read only with `keep`: `previous` holds the marks the text had
   * before it, which rejecting the change puts back.
   */
  | { type: 'formatChange'; author: string; date?: string; previous: Mark[] };

export type Inline =
  /**
   * `field` marks the page number (`page`) or the page count (`pages`) a header or a footer shows:
   * `text` is the value it showed last, and each page fills in its own.
   */
  | { type: 'text'; text: string; marks?: Mark[]; field?: 'page' | 'pages' }
  | { type: 'hardBreak' }
  /**
   * `media` indexes `DocumentTree.media`; sizes are CSS pixels. A floating image has an
   * `anchor`; one without stands in the line. `picture` keeps its crop, rotation and mirroring;
   * `marks` the tracked insertion or deletion it belongs to.
   */
  | {
      type: 'image';
      media: number;
      alt?: string;
      width?: number;
      height?: number;
      anchor?: ImageAnchor;
      picture?: PictureLook;
      marks?: Mark[];
    }
  /** A footnote or endnote: `note` indexes `DocumentTree.notes`. */
  | { type: 'noteReference'; note: number }
  /** A comment on a point rather than on text: `comment` indexes `DocumentTree.comments`. */
  | { type: 'commentAnchor'; comment: number }
  /** An equation in LaTeX, `\frac{a}{b}`; `display` sets it on a line of its own. */
  | { type: 'math'; latex: string; display: boolean };

/**
 * How a picture is drawn in its frame, as Word keeps it. `crop` is how much is cut from the
 * left, top, right and bottom of the image in thousandths of a percent (`a:srcRect`);
 * `rotation` turns it clockwise in 60,000ths of a degree; `extentEmu` is the size the file gave,
 * written back while `width` and `height` are still that size in pixels.
 */
export interface PictureLook {
  crop?: [number, number, number, number];
  rotation?: number;
  flipHorizontal?: boolean;
  flipVertical?: boolean;
  extentEmu?: [number, number];
}

/** What a floating image's position is measured from. */
export type AnchorBase = 'page' | 'margin' | 'column' | 'paragraph' | 'line';

/** One axis of a floating image's position: an offset from its base, or an alignment in it. */
export interface AnchorPosition {
  base: AnchorBase;
  /** In EMU, 914,400 to the inch. */
  offsetEmu: number;
  /** Left or top, the middle, right or bottom; it wins over the offset. */
  align?: 'start' | 'center' | 'end';
}

/** How the text goes around a floating image. */
export type ImageWrap =
  | { type: 'around' }
  /** Beside its outline, in bands from the top, each side in 255ths of the width. */
  | { type: 'contour'; outline: { left: number[]; right: number[] } }
  | { type: 'topAndBottom' }
  | { type: 'inFront' }
  | { type: 'behind' };

/** Where a floating image stands, its size in EMU and how the text goes around it. */
export interface ImageAnchor {
  horizontal: AnchorPosition;
  vertical: AnchorPosition;
  widthEmu: number;
  heightEmu: number;
  wrap: ImageWrap;
  /** The space kept from the text, in EMU: top, bottom, left, right. */
  distanceEmu: [number, number, number, number];
}

/** A comment, or a reply to one. */
export interface Comment {
  author: string;
  initials?: string;
  /** ISO 8601, as the file stores it. */
  date?: string;
  blocks: Block[];
  /** The comment this one answers, an index of `DocumentTree.comments`. */
  parent?: number;
  /** The discussion is marked as done. */
  resolved: boolean;
}

/** How a document is read. */
export interface TreeOptions {
  /**
   * `accept` (the default) reads the document as if every tracked change were accepted;
   * `keep` keeps both, each run marked `insertion` or `deletion`.
   */
  trackedChanges?: 'accept' | 'keep';
}

/**
 * One edge of a border in the document tree. `none` hides the line a style would draw, and has
 * no width.
 */
export interface BorderLine {
  style: 'none' | 'single' | 'double' | 'dotted' | 'dashed';
  /** In eighths of a point, as Word stores it: 2 (a quarter point) to 96 (six points); 4 when left out. */
  widthEighths?: number;
  /** A CSS colour, `#C00000`; left out, the line is automatic (black). */
  color?: string;
}

/** The edges of a paragraph; `between` is the line between it and a next paragraph with the same borders. */
export interface ParagraphBorders {
  top?: BorderLine;
  left?: BorderLine;
  bottom?: BorderLine;
  right?: BorderLine;
  between?: BorderLine;
}

/**
 * The lines of a table: its outer edges, between its rows (`insideH`) and between its columns
 * (`insideV`). A side left out draws no line.
 */
export interface TableBorders {
  top?: BorderLine;
  left?: BorderLine;
  bottom?: BorderLine;
  right?: BorderLine;
  insideH?: BorderLine;
  insideV?: BorderLine;
}

/** The edges of a cell, over the table's. */
export interface CellBorders {
  top?: BorderLine;
  left?: BorderLine;
  bottom?: BorderLine;
  right?: BorderLine;
}

/** The space between the edges of a table's cells and their text, in twips; a side left out is Word's default. */
export interface CellMargins {
  top?: number;
  left?: number;
  bottom?: number;
  right?: number;
}

export interface TableCell {
  colSpan: number;
  /** A cell merged with the ones below it; the covered cells are not listed. */
  rowSpan: number;
  blocks: Block[];
  /** The cell's background, a CSS colour: `#D9E2F3`. */
  fill?: string;
  borders?: CellBorders;
  /** Where the content sits in the cell's height; absent is the top. */
  verticalAlign?: 'top' | 'center' | 'bottom';
}

export interface TableRow {
  /** Whether the row repeats as the table header. */
  header: boolean;
  cells: TableCell[];
}

/** How a paragraph's lines sit between the margins; absent means the start of the line. */
export type Alignment = 'left' | 'center' | 'right' | 'justify';

/** The built-in paragraph styles of Word a paragraph can take beside the headings. */
export type NamedStyle = 'title' | 'subtitle' | 'intenseQuote' | 'caption' | 'noSpacing';

/** How the lines of a paragraph are spaced. */
export type LineSpacing =
  /** A multiple of single spacing in 240ths: 240 single, 360 one and a half, 480 double. */
  | { rule: 'auto'; value: number }
  /** Exactly this line height, in twentieths of a point. */
  | { rule: 'exact'; value: number }
  /** At least this line height, in twentieths of a point. */
  | { rule: 'atLeast'; value: number };

/**
 * What a paragraph sets itself, beside what its style gives it; every field left out is the
 * style's. Lengths in twentieths of a point (twips). `borders` and `shading` are the ones the
 * paragraph is drawn with, its style's included, since a written docx keeps no style of the file
 * it was read from.
 */
export interface ParagraphFormat {
  style?: NamedStyle;
  spaceBeforeTwips?: number;
  spaceAfterTwips?: number;
  lineSpacing?: LineSpacing;
  indentLeftTwips?: number;
  indentRightTwips?: number;
  /** Positive indents the first line, negative hangs it. */
  indentFirstLineTwips?: number;
  /** The paragraph starts a new page. */
  pageBreakBefore?: boolean;
  borders?: ParagraphBorders;
  /** The background behind the paragraph, a CSS colour: `#FFF2CC`. */
  shading?: string;
}

/**
 * How one level of a list numbers its items, as a Word file defines it: `format` is the
 * `w:numFmt` (`decimal`, `lowerLetter`, `bullet`, ...), `text` the label with `%1` to `%9` for the
 * numbers of the levels (the glyph of a bullet), `start` the number the item shows and `font` the
 * font of the label. A list starts each level at the number of its first item.
 */
export interface ListNumbering {
  format: string;
  text: string;
  start: number;
  font?: string;
}

export type Block =
  | {
      type: 'heading';
      level: 1 | 2 | 3 | 4 | 5 | 6;
      content: Inline[];
      align?: Alignment;
      format?: ParagraphFormat;
    }
  | { type: 'paragraph'; content: Inline[]; align?: Alignment; format?: ParagraphFormat }
  /**
   * One list item. Consecutive items with the same `listId` form one list; `level` is the
   * nesting depth, 0 for the outermost.
   */
  | {
      type: 'listItem';
      ordered: boolean;
      level: number;
      listId: number;
      content: Inline[];
      /** How the item's level numbers its items, as the file defines it. */
      numbering?: ListNumbering;
      format?: ParagraphFormat;
    }
  /**
   * The width of each column in twips, when the file gives them; the lines the table draws and
   * the margins of its cells. A table with none of the three is written with Word's grid.
   */
  | {
      type: 'table';
      rows: TableRow[];
      columnWidthsTwips?: number[];
      borders?: TableBorders;
      cellMarginsTwips?: CellMargins;
    }
  | { type: 'blockquote'; blocks: Block[] }
  /**
   * `language` is the language a Markdown fence or an HTML `class="language-x"` names: 1 to 32
   * letters, digits or `_ + # . -`. A docx and an odt have no place for it.
   */
  | { type: 'codeBlock'; text: string; language?: string }
  | { type: 'horizontalRule' };

export interface MediaItem {
  index: number;
  /** Sniffed from the bytes: `image/png`, `image/jpeg`, ..., or `application/octet-stream`. */
  contentType: string;
  bytes: Uint8Array;
}

/** What the tree leaves out or changes, counted by kind. */
export interface ImportReport {
  /** The text reached `maxTextChars` and the rest of the document was left out. */
  truncated: boolean;
  textBoxes: number;
  footnotes: number;
  endnotes: number;
  comments: number;
  headersAndFooters: number;
  /** Fields kept as the text they last showed. */
  fieldsKeptAsText: number;
  charts: number;
  smartArt: number;
  equations: number;
  shapes: number;
  embeddedObjects: number;
  /** Links whose target is not http, https or mailto; the text stays. */
  unsupportedLinks: number;
  /** Images larger than `maxImageBytes`. */
  oversizedImages: number;
  /** Images past `maxImages` or `maxTotalImageBytes`. */
  imagesOverLimit: number;
  /** Images whose part is missing or linked from outside the document. */
  missingImages: number;
  /** Tracked insertions, accepted. */
  trackedInsertions: number;
  /** Tracked deletions, accepted (their text is gone). */
  trackedDeletions: number;
  hiddenRuns: number;
  /**
   * The file holds macros: kept in `DocumentTree.macroProject` for a docm and written back by
   * `writeDocx`, left out of a doc; never run.
   */
  macros?: boolean;
  /** Embedded font faces left out: unreadable, not a font, or past the limits. */
  fontsLeftOut?: number;
}

/** The kind of a typeface, as Word's font table and OpenDocument name it. */
export type FontGeneric = 'auto' | 'roman' | 'swiss' | 'modern' | 'script' | 'decorative';

/** Which face of a family an embedded font file is. */
export type FaceStyle = 'regular' | 'bold' | 'italic' | 'boldItalic';

/** A face of a family a document carries; `file` indexes `fontFiles`. */
export interface FontFace {
  style: FaceStyle;
  file: number;
}

/**
 * A family a document names, from a docx font table or the font face declarations of an odt,
 * with the faces it embeds. A writer lists it again with what is known of it.
 */
export interface DocumentFont {
  name: string;
  /** Another name the family goes by. */
  altName?: string;
  generic?: FontGeneric;
  pitch?: 'default' | 'fixed' | 'variable';
  /** Word's character set, two hexadecimal digits. */
  charset?: string;
  /** The PANOSE classification, twenty hexadecimal digits. */
  panose?: string;
  faces?: FontFace[];
}

/** The font and size of body text, the document's defaults. */
export interface DefaultFont {
  family?: string;
  /** In half points: 22 is 11 pt. */
  sizeHalfPoints?: number;
}

export interface Note {
  kind: 'footnote' | 'endnote';
  blocks: Block[];
}

/**
 * The headers and footers of the last section. The first-page pair is set only when the
 * section has a different first page, the even-page pair only when odd and even pages differ.
 */
export interface HeadersFooters {
  header: Block[];
  footer: Block[];
  firstHeader?: Block[];
  firstFooter?: Block[];
  evenHeader?: Block[];
  evenFooter?: Block[];
}

/**
 * In twentieths of a point; margins top, right, bottom, left. A page of several text columns
 * gives their number and the gap between them; the header and footer distances from the edge
 * are given when they are not Word's default.
 */
export interface PageSize {
  widthTwips: number;
  heightTwips: number;
  marginsTwips: [number, number, number, number];
  columns?: number;
  columnGapTwips?: number;
  headerDistanceTwips?: number;
  footerDistanceTwips?: number;
}

/**
 * One section of a document of several: the blocks before `endBlock` that follow the section
 * before, on a page and with headers of their own; `continuous` goes on without a new page.
 */
export interface Section {
  endBlock: number;
  page: PageSize;
  headersFooters: HeadersFooters;
  continuous: boolean;
}

export interface DocumentTree {
  blocks: Block[];
  media: MediaItem[];
  report: ImportReport;
  /** The footnotes and endnotes, in the order the text refers to them. */
  notes: Note[];
  /** The headers, footers and page of the last section. */
  headersFooters: HeadersFooters;
  page: PageSize;
  /** Every section, the last included, when there are more than one. */
  sections?: Section[];
  /** The comments on the text, when there are any. */
  comments?: Comment[];
  /** The objects embedded in the text, when there are any. */
  objects?: EmbeddedObject[];
  /** The macros of a docm, an opaque value `writeDocx` writes back as they were. */
  macroProject?: Uint8Array;
  /** The families the document names, when its file lists any. */
  fonts?: DocumentFont[];
  /** The font files the document embeds, plain TrueType or OpenType; `FontFace.file` indexes them. */
  fontFiles?: Uint8Array[];
  /** The font and size of body text, when the document sets them. */
  defaultFont?: DefaultFont;
}

/**
 * An object embedded in a document (an OLE object, a workbook inside a document), which the
 * text shows as the image `media` indexes. `writeDocx` writes it back with that image.
 */
export interface EmbeddedObject {
  /** The image that shows it: an `Inline` image with this `media` is the object. */
  media: number;
  /** What opens it, as its ProgID: `Excel.Sheet.12`, `Word.Document.8`, `Package`. */
  program?: string;
  /** The name it was stored under: `Microsoft_Excel_Worksheet.xlsx`, `oleObject1.bin`. */
  name: string;
  /** An Office package (xlsx, docx, pptx) rather than an OLE object in a compound file. */
  package?: boolean;
  bytes: Uint8Array;
}

/** What to produce from one render. */
export interface RenderOptions {
  /** Write the PDF. Default true. */
  pdf?: boolean;
  /** A PNG of the first page this many pixels wide, at most 2,000. */
  thumbnailWidth?: number;
  /** A PNG of each of the first `maxPages` pages, at `pixelsPerPoint` (at most 8). */
  pageImages?: { pixelsPerPoint: number; maxPages: number };
  /**
   * Reading limits; the defaults are those of `Limits` except `maxTextChars`, 200,000, so a
   * render stays within a request.
   */
  limits?: Limits;
}

export interface Rendered {
  format: DocumentFormat;
  /**
   * `layout`: the document's own structure and page; `text`: its extracted text on A4, for a
   * doc or a ppt that cannot be read.
   */
  fidelity: 'layout' | 'text';
  pageCount: number;
  /** Whether the document held more than the limits let through. */
  truncated: boolean;
  pdf: Uint8Array | null;
  /** PNG. */
  thumbnail: Uint8Array | null;
  /** PNG, one per page. */
  pageImages: Uint8Array[];
}

/** A document tree to write as a docx: its blocks, the images they name by index, its page. */
export interface DocxInput {
  blocks: Block[];
  /** The bytes of each image; `Inline.media` indexes this list. The type is read from the bytes. */
  media?: DocumentBytes[];
  /** A4 with 2.5 cm margins when left out. */
  page?: PageSize;
  notes?: Note[];
  headersFooters?: HeadersFooters;
  /** The sections of a document of several, as `readDocumentTree` gives them. */
  sections?: Section[];
  /** The comments the marks and anchors of the blocks name. */
  comments?: Comment[];
  /** The objects the images of the blocks show, as `readDocumentTree` gives them. */
  objects?: EmbeddedObject[];
  /** The macros `readDocumentTree` gave; the file written is then a docm. */
  macroProject?: Uint8Array;
  /**
   * The families to list in the font table, as `readDocumentTree` gives them; a family the
   * text uses and this leaves out is listed with what is known of it.
   */
  fonts?: DocumentFont[];
  /**
   * The font files the faces of `fonts` embed: a docx carries them obfuscated with
   * `embedTrueTypeFonts`, an odt under `Fonts/`, an HTML page inline while small. A file that is
   * not a font, or past the limits, is left out with its faces.
   */
  fontFiles?: DocumentBytes[];
  /** The font and size of body text; Calibri 11 when left out. */
  defaultFont?: DefaultFont;
}

/** A point of a path, in EMU from the top-left corner of its frame. */
export interface PathPoint {
  x: number;
  y: number;
}

export type PathCommand =
  | { type: 'moveTo'; to: PathPoint }
  | { type: 'lineTo'; to: PathPoint }
  | { type: 'cubicTo'; controls: [PathPoint, PathPoint]; to: PathPoint }
  | { type: 'close' };

/** One path of a shape's outline. */
export interface ShapePath {
  commands: PathCommand[];
  filled: boolean;
  stroked: boolean;
  /** How the fill is shaded against the shape's colour, as a face of a cube. */
  shade: 'normal' | 'darken' | 'darkenLess' | 'lighten' | 'lightenLess';
}

export type ShapeGeometry =
  | { type: 'rectangle' }
  | { type: 'roundedRectangle' }
  | { type: 'ellipse' }
  /** From the top-left to the bottom-right corner of the frame, or the other diagonal. */
  | { type: 'line'; flipped: boolean }
  | { type: 'path'; paths: ShapePath[] }
  /** A preset the library does not know, drawn as its rectangle. */
  | { type: 'other' };

export interface Gradient {
  /** In order of their offset, from 0 to 1. */
  stops: { offset: number; colour: string }[];
  kind:
    | { type: 'linear'; angle: number }
    /** The centre as fractions of the frame's width and height. */
    | { type: 'radial'; centre: [number, number] };
}

/** What fills a shape or a slide; colours are `RRGGBB`. */
export type Paint =
  | { type: 'solid'; colour: string }
  | { type: 'gradient'; gradient: Gradient }
  /** An image of the presentation's `media`, stretched, or tiled at `tileEmu`. */
  | { type: 'picture'; media: number; tileEmu?: [number, number] };

/** A rectangle in EMU (914,400 to the inch) from the top-left corner of the slide. */
export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SlideRun {
  text: string;
  /** Hundredths of a point. */
  size: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  colour: string;
  family: string;
  /** A line break inside the paragraph instead of text. */
  lineBreak: boolean;
}

export interface SlideParagraph {
  level: number;
  align: 'left' | 'center' | 'right' | 'justify';
  bullet: { type: 'character'; text: string } | { type: 'number'; text: string } | null;
  marginLeftEmu: number;
  /** A negative indent hangs the bullet. */
  indentEmu: number;
  lineSpacingPercent: number;
  /** Hundredths of a point. */
  spaceBefore: number;
  spaceAfter: number;
  runs: SlideRun[];
}

export interface TextBody {
  paragraphs: SlideParagraph[];
  anchor: 'top' | 'middle' | 'bottom';
  /** Left, top, right, bottom, in EMU. */
  insetsEmu: [number, number, number, number];
  wrap: boolean;
}

export interface SlideTable {
  columnWidthsEmu: number[];
  rows: {
    heightEmu: number;
    cells: {
      body: TextBody;
      fill: string | null;
      colSpan: number;
      rowSpan: number;
      /** Covered by a merge from a cell before it, and not drawn. */
      covered: boolean;
    }[];
  }[];
}

export type ShapeContent =
  | { type: 'none' }
  | ({ type: 'text' } & TextBody)
  /**
   * `crop` cuts the image's left, top, right and bottom, in thousandths of a percent; the picture
   * can be mirrored; `alt` describes it for accessibility.
   */
  | {
      type: 'picture';
      media: number;
      crop?: [number, number, number, number];
      flipHorizontal?: boolean;
      flipVertical?: boolean;
      alt?: string;
    }
  | ({ type: 'table' } & SlideTable);

export interface SlideShape {
  /** The shape's id on its slide, kept when the slide is written; leave it out on a new shape. */
  id?: number;
  /** Drawn from the slide's layout or master: an editor shows it locked. */
  inherited?: boolean;
  frame: Frame;
  /** Clockwise, in degrees. */
  rotation: number;
  geometry: ShapeGeometry;
  fill: Paint | null;
  line: { colour: string; widthEmu: number } | null;
  content: ShapeContent;
}

/** How a slide comes in. `effect` is a PresentationML name: `fade`, `push`, `wipe`, `split`, ... */
export interface Transition {
  effect: string;
  /** `l`, `r`, `u`, `d`, `horz`, `vert`, `in`, `out`, as the effect takes it. */
  direction?: string;
  durationMs?: number;
  advanceOnClick: boolean;
  advanceAfterMs?: number;
}

/** An effect on one shape, by the preset number of PowerPoint's gallery. */
export interface Animation {
  /** The index of the shape in `shapes`. */
  shape: number;
  class: 'entrance' | 'emphasis' | 'exit' | 'path';
  /** Entrance and exit: 1 appear, 2 fly, 10 fade, 22 wipe, 53 zoom; emphasis: 6 grow, 8 spin. */
  preset: number;
  presetSubtype: number;
  trigger: 'onClick' | 'withPrevious' | 'afterPrevious';
  delayMs: number;
  durationMs: number;
  /** For a path: PowerPoint's path language over fractions of the slide, `M 0 0 L 0.25 0 E`. */
  motionPath?: string;
}

export interface Slide {
  background?: Paint | null;
  /** In drawing order, the first at the back. */
  shapes?: SlideShape[];
  /** The speaker notes. */
  notes?: TextBody | null;
  /** Skipped when the show plays. */
  hidden?: boolean;
  transition?: Transition | null;
  animations?: Animation[];
}

export interface Presentation {
  /** The slide size in EMU. */
  widthEmu: number;
  heightEmu: number;
  slides: Slide[];
  /** The images the shapes and fills name by index. */
  media: MediaItem[];
  /** The file held more than the limits let through. */
  truncated: boolean;
  /** The file holds macros: kept in `macroProject` for a pptm, left out of a ppt; never run. */
  holdsMacros?: boolean;
  /** The macros of a pptm, an opaque value `writePptx` writes back as they were. */
  macroProject?: Uint8Array;
}

/** Slides to write as a pptx; `media` holds the bytes, or the items `readPresentation` gave. */
export interface PptxInput {
  widthEmu: number;
  heightEmu: number;
  slides: Slide[];
  media?: (DocumentBytes | MediaItem)[];
  /** The macros `readPresentation` gave; the file written is then a pptm. */
  macroProject?: Uint8Array;
}

/** How a cell's number is shown. */
export type CellFormat =
  | { type: 'general' }
  | { type: 'date' }
  | { type: 'dateTime' }
  | { type: 'percent' }
  | { type: 'decimals'; decimals: number }
  /** An Excel number format code, `#,##0.00 "€"`, `dd mmmm yyyy`. */
  | { type: 'code'; code: string };

/** A border edge: its line, its width in eighths of a point and its colour as `RRGGBB`. */
export interface Border {
  style: 'none' | 'single' | 'double' | 'dotted' | 'dashed';
  widthEighths: number;
  colour?: string | null;
}

/** How a cell looks; `stylesJson` lists them and every cell names one by index. */
export interface CellStyle {
  font: {
    family?: string | null;
    /** In tenths of a point. */
    sizeTenths?: number | null;
    /** `RRGGBB`; unset is automatic. */
    colour?: string | null;
    bold: boolean;
    italic: boolean;
    underline: boolean;
    strike: boolean;
  };
  /** `RRGGBB`. */
  fill?: string | null;
  borders: { top?: Border | null; right?: Border | null; bottom?: Border | null; left?: Border | null };
  horizontal?: 'left' | 'center' | 'right' | 'justify' | null;
  vertical?: 'top' | 'center' | 'bottom' | null;
  wrap: boolean;
  /** The indent from the text's edge, in Excel's steps (10 points each); 0 when none. */
  indent?: number;
  /** An Excel number format code; unset is General. */
  numberFormat?: string | null;
}

/**
 * A change to the look of cells: what is set changes, the rest stays. Colours are `RRGGBB` or
 * `#RRGGBB`; an empty text, a size of 0, `general` or `bottom` go back to the default.
 */
export interface StylePatch {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  fontFamily?: string;
  /** In points. */
  fontSize?: number;
  fontColour?: string;
  fill?: string;
  horizontal?: 'general' | 'left' | 'center' | 'right' | 'justify';
  vertical?: 'bottom' | 'center' | 'top';
  wrap?: boolean;
  /** Steps of indent, 0 to 250; 0 removes it. */
  indent?: number;
  /** An Excel number format code, `#,##0.00 "€"`; empty is General. */
  numberFormat?: string;
}

/** Which edges of a window a border goes on. */
export type BorderPlacement = 'all' | 'outline' | 'inside' | 'top' | 'bottom' | 'left' | 'right';

/**
 * A rectangle of a sheet as it was, from `region`, for `restoreRegion` to put back: what a
 * collaborative editor undoes with. Inputs are typed in English whatever the document's locale.
 */
export interface SheetRegion {
  area: CellRange;
  cells: { row: number; column: number; input: string; format: unknown; style: CellStyle | null }[];
  merges: CellRange[];
  comments: {
    row: number;
    column: number;
    author: string;
    text: string;
    date?: string | null;
    threaded?: boolean;
    resolved?: boolean;
    replies?: { author: string; text: string; date?: string | null }[];
  }[];
}

/** A merged range, zero-based and inclusive; its top-left cell shows the content. */
export interface CellRange {
  firstRow: number;
  firstColumn: number;
  lastRow: number;
  lastColumn: number;
}

/** A name the workbook defines, `Aliquota` or a `LAMBDA` a formula calls by name. */
export interface DefinedName {
  name: string;
  /** The sheet the name belongs to; absent for the whole workbook. */
  sheet?: number;
  /** What the name refers to, with its `=`, as the document's locale writes it. */
  formula: string;
  /** Whether the file hid the name from its list. */
  hidden: boolean;
}

/** The kinds of chart a sheet makes. */
export type ChartType = 'column' | 'bar' | 'line' | 'area' | 'pie' | 'doughnut' | 'scatter';

/** One series of a chart: the formula of the cell naming it and of the range of its values. */
export interface ChartSeries {
  name?: string | null;
  values: string;
}

/** A chart its editor can change, its ranges as formulas, `'Vendite'!$B$2:$B$7`. */
export interface ChartDefinition {
  chartType: ChartType;
  /** Bars, lines or areas stacked on one another. */
  stacked: boolean;
  title?: string | null;
  legend: boolean;
  /** The labels of the categories, or the x values of a scatter chart. */
  categories?: string | null;
  series: ChartSeries[];
}

/** Where a chart sits, in EMU (914,400 an inch): the cell of its corner, how far into it, its size. */
export interface ChartPlacement {
  row: number;
  column: number;
  offsetX?: number;
  offsetY?: number;
  width: number;
  height: number;
}

/** A chart of a sheet; `spec` is null for one drawn from a file that the editor cannot change. */
export interface SheetChart {
  index: number;
  spec: ChartDefinition | null;
  placement: Required<ChartPlacement>;
}

/** The comment on a cell. */
export interface CellComment {
  row: number;
  column: number;
  author: string;
  /** The text, lines separated by `\n`. */
  text: string;
  /** When it was written, ISO 8601, when the file says. */
  date?: string;
  /** A thread of Excel 365, with replies and a resolved state, rather than a note. */
  threaded: boolean;
  resolved: boolean;
  replies: CommentReply[];
}

/** A reply in a comment thread. */
export interface CommentReply {
  author: string;
  text: string;
  date?: string;
}

/** How a value field of a pivot table summarises the records of a cell. */
export type PivotFunction =
  | 'sum'
  | 'count'
  | 'average'
  | 'max'
  | 'min'
  | 'product'
  | 'countNumbers'
  | 'stdDev'
  | 'stdDevP'
  | 'var'
  | 'varP';

/** A source column placed on a pivot table's rows, columns or filters, by its position. */
export interface PivotFieldPlacement {
  field: number;
  /** The labels of the items left out: a number as a formula writes it, `TRUE`, or `""` for blanks. */
  hidden?: string[];
}

/** A source column a pivot table summarises. */
export interface PivotValueField {
  field: number;
  /** `sum` when left out. */
  function?: PivotFunction;
  /** The caption over its column; `Sum of Amount` when left out. */
  name?: string;
}

/** A pivot table to make or change: a source with a header row, and where its cells start. */
export interface PivotTableDefinition {
  name?: string;
  /** The sheet of the source, by position. */
  sourceSheet: number;
  source: CellWindow;
  /** The top-left cell of the table on its sheet: the filters, a blank row, then the table. */
  anchor: { row: number; column: number };
  rows?: PivotFieldPlacement[];
  columns?: PivotFieldPlacement[];
  values?: PivotValueField[];
  filters?: PivotFieldPlacement[];
  /** Both shown when left out. */
  rowGrandTotals?: boolean;
  columnGrandTotals?: boolean;
  /** Excel's forms: `compact` (the default) indents the row fields in one column, `outline` and `tabular` give each its own. */
  layout?: PivotLayout;
  /** Where the total of each group of an outer field shows; `top` when left out. */
  subtotals?: PivotSubtotals;
  /** Every row shows the labels of its groups, in the outline and tabular forms. */
  repeatLabels?: boolean;
  /** The axis several values lay along, Excel's `Σ Values`: `columns` (the default) or `rows`. */
  valuesAxis?: PivotValuesAxis;
  /** Where `Σ Values` sits among the fields of its axis, from 0 for the outermost; after the last when left out. */
  valuesPosition?: number | null;
}

/** The axis a pivot table lays several values along. */
export type PivotValuesAxis = 'columns' | 'rows';

/** How a pivot table lays out its row labels. */
export type PivotLayout = 'compact' | 'outline' | 'tabular';

/** Where a pivot table shows a group's total: on its row, below it, or not at all. The tabular form shows it below. */
export type PivotSubtotals = 'top' | 'bottom' | 'none';

/** A pivot table of a sheet, with the names of its source's fields. */
export interface SheetPivotTable {
  index: number;
  name: string;
  /** The sheet of the source by position; null when it is gone. */
  sourceSheet: number | null;
  sourceSheetName: string;
  source: CellWindow;
  anchor: { row: number; column: number };
  /** The cells it filled when last computed. */
  area?: CellWindow;
  rows: Required<PivotFieldPlacement>[];
  columns: Required<PivotFieldPlacement>[];
  values: PivotValueField[];
  filters: Required<PivotFieldPlacement>[];
  rowGrandTotals: boolean;
  columnGrandTotals: boolean;
  layout: PivotLayout;
  subtotals: PivotSubtotals;
  repeatLabels: boolean;
  valuesAxis: PivotValuesAxis;
  valuesPosition: number | null;
  fields: string[];
}

/** A column of a source a pivot table could read: its header and its items' labels, in order. */
export interface PivotSourceField {
  name: string;
  items: string[];
}

/** A zero-based, inclusive rectangle of cells. */
export interface CellWindow {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export interface SheetSummary {
  name: string;
  /** The used area from A1: one past the last row and column with content. */
  rows: number;
  columns: number;
  /** `[column, width in characters]` for the columns not of the default width. */
  columnWidths: [number, number][];
  /** `[row, height in points]` for the rows that set one; 0 is hidden. */
  rowHeights: [number, number][];
  /** The pivot tables the sheet carries from its file; `save` writes them back unchanged. */
  pivotTables: number;
  /** The rows and columns frozen at the top and the left. */
  frozenRows: number;
  frozenColumns: number;
  autoFilter: AutoFilterSummary | null;
  /** How many pictures and charts `pictures` lists. */
  pictures: number;
  /** Whether the sheet's tab is hidden; a workbook keeps at least one sheet shown. */
  hidden: boolean;
  /** The colour of the sheet's tab as `#RRGGBB`; absent for the default. */
  tabColor?: string;
}

/** The filter buttons of a sheet, on the first row of their window. */
export interface AutoFilterSummary {
  top: number;
  left: number;
  bottom: number;
  right: number;
  /** The filtered columns, counted from `left`, and the keys of the values each shows. */
  columns: { column: number; shown: string[] }[];
  /** The rows the filter hides. */
  hiddenRows: number[];
}

/** A value a filter column can show: its key, and how the document's locale shows it. */
export interface FilterChoice {
  /** The value as a file stores it; an empty key stands for the blank cells. */
  key: string;
  label: string;
}

/** A column a sort orders by, counted on the sheet. */
export interface SortKey {
  column: number;
  descending?: boolean;
}

/** A picture or a chart of the file, anchored at a cell; sizes in EMU, 9525 to a pixel. */
export interface SheetPicture {
  row: number;
  column: number;
  offsetXEmu: number;
  offsetYEmu: number;
  widthEmu: number;
  heightEmu: number;
  /** A chart is `image/svg+xml`, drawn from the values the file held when it was opened. */
  contentType: string;
  description: string | null;
  /** The crop, rotation and mirroring of a picture, when it has any. */
  picture?: PictureLook;
}

export type ComparisonOperator =
  | 'between'
  | 'notBetween'
  | 'equal'
  | 'notEqual'
  | 'greater'
  | 'less'
  | 'greaterOrEqual'
  | 'lessOrEqual';

/** A point of a colour scale, a data bar or an icon set, in the values of its ranges. */
export type ScaleValue =
  | { kind: 'min' }
  | { kind: 'max' }
  | { kind: 'number' | 'percent' | 'percentile' | 'formula'; value: string };

/** When a rule holds; formulas are in Excel notation, without `=`, for the first cell. */
export type Condition =
  | { kind: 'cellIs'; operator: ComparisonOperator; formulas: string[] }
  | { kind: 'expression'; formula: string }
  | { kind: 'colorScale'; points: { value: ScaleValue; colour: string }[] }
  | { kind: 'dataBar'; min: ScaleValue; max: ScaleValue; colour: string; showValue: boolean }
  | { kind: 'iconSet'; icons: string; thresholds: ScaleValue[]; reverse: boolean; showValue: boolean }
  | { kind: 'top'; rank: number; percent: boolean; bottom: boolean }
  | { kind: 'average'; below: boolean; orEqual: boolean; deviations: number | null }
  | { kind: 'text'; operator: 'contains' | 'notContains' | 'beginsWith' | 'endsWith'; text: string }
  | { kind: 'duplicates'; unique: boolean }
  | { kind: 'blanks'; blank: boolean }
  | { kind: 'errors'; error: boolean }
  /** `today`, `yesterday`, `tomorrow`, `last7Days`, `thisWeek`, `lastWeek`, `nextWeek`, `thisMonth`, `lastMonth`, `nextMonth`. */
  | { kind: 'timePeriod'; period: string };

/** What a rule changes in the look of a cell; unset keeps the cell's own. */
export interface DifferentialLook {
  fill?: string | null;
  fontColour?: string | null;
  bold?: boolean | null;
  italic?: boolean | null;
  underline?: boolean | null;
  strike?: boolean | null;
  numberFormat?: string | null;
}

export interface ConditionalRule {
  condition: Condition;
  look?: DifferentialLook | null;
  /** Lower first; 0 is unset, after every rule that sets one. */
  priority?: number;
  stopIfTrue?: boolean;
}

export interface ConditionalFormat {
  ranges: CellRange[];
  rules: ConditionalRule[];
}

export interface DataValidation {
  ranges: CellRange[];
  kind: 'any' | 'whole' | 'decimal' | 'list' | 'date' | 'time' | 'textLength' | 'custom';
  operator?: ComparisonOperator;
  /** One formula, or two for `between`; a list's items as `"a,b,c"` or a range. */
  formulas?: string[];
  allowBlank?: boolean;
  /** Whether a list offers its items in the cell. */
  dropdown?: boolean;
  errorStyle?: 'stop' | 'warning' | 'information';
  showError?: boolean;
  errorTitle?: string | null;
  error?: string | null;
  showPrompt?: boolean;
  promptTitle?: string | null;
  prompt?: string | null;
}

/** The look the conditional formats give one cell. */
export interface ConditionalLook {
  row: number;
  column: number;
  fill: string | null;
  fontColour: string | null;
  bold: boolean | null;
  italic: boolean | null;
  underline: boolean | null;
  strike: boolean | null;
  numberFormat: string | null;
  /** `length` is the share of the cell the bar fills, 0.1 to 0.9. */
  bar: { length: number; colour: string; showValue: boolean } | null;
  /** `index` counts the icons of the set from the lowest. */
  icon: { set: string; index: number; showValue: boolean } | null;
}

export interface CellValidation {
  validation: DataValidation | null;
  /** Whether the value passes; an empty cell always does. */
  valid: boolean;
  /** The items a list offers. */
  items: string[];
}

export interface SheetCell {
  row: number;
  column: number;
  /** What was typed, as a formula bar shows it: `=SUM(A1:A3)`. */
  input: string;
  /** What the cell shows, in the document's locale. */
  display: string;
  kind: 'number' | 'text' | 'bool' | 'error' | 'empty';
  format: CellFormat;
  /** The index of the cell's look in `styles()`, 0 for the default. */
  style: number;
}

export interface SheetOptions {
  /** How numbers are typed and shown: `it` (1.234,5, default) or `en` (1,234.5). */
  locale?: 'it' | 'en';
}

/**
 * An editable workbook. Every edit recalculates the formulas; sheets, rows and columns are
 * zero-based. Call `free` when done: the workbook lives in WebAssembly memory.
 */
export interface SheetDocument {
  sheets(): SheetSummary[];
  /** The cells with content or a look of their own in a window, at most 250,000 cells. */
  cells(sheet: number, window: CellWindow): SheetCell[];
  /**
   * What was typed into a cell, as the document's locale writes it: in Italian
   * `=SOMMA(A1;0,5)`, `1234,5`, `VERO`. Typed back with `setInput`, it gives the same cell.
   */
  input(sheet: number, row: number, column: number): string;
  /** Type into a cell: `=` starts a formula; an empty text clears the cell. */
  setInput(sheet: number, row: number, column: number, text: string): void;
  /** Several cells in one recalculation, all or none: `[[row, column, text], ...]`. */
  setInputs(sheet: number, inputs: [number, number, string][]): void;
  setFormat(sheet: number, row: number, column: number, format: CellFormat): void;
  /** A width in characters; null restores the default. */
  setColumnWidth(sheet: number, column: number, width: number | null): void;
  /** Empty a window; its look stays. */
  clearRange(sheet: number, window: CellWindow): void;
  /** Change the look of a window, at most 1,000,000 cells. */
  setStyle(sheet: number, window: CellWindow, patch: StylePatch): void;
  /** Put a border on the edges of a window a placement names, or take it off with null. */
  setBorders(sheet: number, window: CellWindow, placement: BorderPlacement, border: Border | null): void;
  clearStyles(sheet: number, window: CellWindow): void;
  /** The looks the cells name by index; the first is the default. */
  styles(): CellStyle[];
  merges(sheet: number): CellRange[];
  /** The names the workbook defines, the workbook's and each sheet's. */
  definedNames(): DefinedName[];
  /**
   * Define a name or change what it refers to: `formula` typed as in a cell, in the document's
   * locale; `sheet` keeps it to one sheet. Throws `INVALID_NAME` for a name Excel refuses.
   */
  setDefinedName(name: string, formula: string, sheet?: number): void;
  /** Remove a name; false when there is none. Formulas that read it show `#NAME?`. */
  removeDefinedName(name: string, sheet?: number): boolean;
  /** The charts of a sheet, in the order its drawing lists them. */
  charts(sheet: number): SheetChart[];
  /** Add a chart; the index it gets. Throws `INVALID_CHART` for ranges the workbook does not have. */
  addChart(sheet: number, chart: ChartDefinition, placement: ChartPlacement): number;
  /** Change what a chart shows, where it sits, or both. */
  setChart(sheet: number, index: number, change: { chart?: ChartDefinition; placement?: ChartPlacement }): void;
  removeChart(sheet: number, index: number): void;
  /**
   * The chart a window makes: a series for each column, or each row of a window wider than
   * tall, a first row of text naming them and a first column of text giving the categories;
   * null when it holds no numbers.
   */
  chartForRange(sheet: number, window: CellWindow, type: ChartType): ChartDefinition | null;
  /** The comments of a sheet's cells, row by row. */
  comments(sheet: number): CellComment[];
  /** Write the comment on a cell, a thread keeping its author and replies; an empty text removes it. */
  setComment(sheet: number, row: number, column: number, text: string, author?: string): void;
  /** Open a thread on a cell in place of any comment it had; `date` is ISO 8601. */
  startCommentThread(sheet: number, row: number, column: number, text: string, author?: string, date?: string): void;
  /** Answer the comment of a cell; a note answered becomes a thread. */
  replyToComment(sheet: number, row: number, column: number, text: string, author?: string, date?: string): void;
  /** The pivot tables of a sheet. */
  pivotTables(sheet: number): SheetPivotTable[];
  /** The fields of a range a pivot table could read: its header row's names and each column's items. */
  pivotSourceFields(sheet: number, window: CellWindow): PivotSourceField[];
  /** Add a pivot table to a sheet and compute it into its cells; the index it gets. */
  addPivotTable(sheet: number, definition: PivotTableDefinition): number;
  /** Change a pivot table and compute it again; its old cells are cleared. */
  setPivotTable(sheet: number, index: number, definition: PivotTableDefinition): void;
  /** Compute a pivot table again from its source, as Excel's refresh does. */
  refreshPivotTable(sheet: number, index: number): void;
  /** Compute every pivot table again; how many were. */
  refreshPivotTables(): number;
  /** Remove a pivot table and the cells it filled. */
  removePivotTable(sheet: number, index: number): void;
  /** Mark the thread of a cell resolved, or open again. */
  setCommentResolved(sheet: number, row: number, column: number, resolved: boolean): void;
  /** Remove a reply of the thread of a cell, by its position. */
  removeCommentReply(sheet: number, row: number, column: number, reply: number): void;
  /** Merge a window into one cell, keeping the content of its top-left cell. */
  mergeCells(sheet: number, window: CellWindow): void;
  /** Split the merged ranges a window overlaps. */
  unmergeCells(sheet: number, window: CellWindow): void;
  /** A height in points, 0 hiding the row; null lets it fit its content. */
  setRowHeight(sheet: number, row: number, height: number | null): void;
  /** Copy a window so its top-left lands on (row, column); relative references move with it. */
  copyRange(sheet: number, window: CellWindow, targetSheet: number, row: number, column: number): void;
  /**
   * Move a window so its top-left lands on (row, column), as a cut and paste does: the formulas keep
   * the cells they name, the cells keep their look, and the source cells the target does not cover
   * are left empty. One step of the undo history.
   */
  moveRange(sheet: number, window: CellWindow, targetSheet: number, row: number, column: number): void;
  insertRows(sheet: number, at: number, count?: number): void;
  deleteRows(sheet: number, at: number, count?: number): void;
  insertColumns(sheet: number, at: number, count?: number): void;
  deleteColumns(sheet: number, at: number, count?: number): void;
  /**
   * Move `count` rows from `from` so they land before the row `to` has now, as dragging row
   * headers does; the formulas follow the cells they name. Refused when it would split a merge.
   */
  moveRows(sheet: number, from: number, count: number, to: number): void;
  /** Move `count` columns from `from` so they land before the column `to` has now. */
  moveColumns(sheet: number, from: number, count: number, to: number): void;
  /** Hide `count` rows from `at` (height 0), or show the hidden ones among them again, fitting their content. */
  setRowsHidden(sheet: number, at: number, count: number, hidden: boolean): void;
  /** Hide `count` columns from `at` (width 0), or show the hidden ones among them again at the default width. */
  setColumnsHidden(sheet: number, at: number, count: number, hidden: boolean): void;
  /** The height of `count` rows from `at` in points, in one step; null lets them fit their content. */
  setRowHeights(sheet: number, at: number, count: number, height: number | null): void;
  /** The width of `count` columns from `at` in characters, in one step; null gives them the default. */
  setColumnWidths(sheet: number, at: number, count: number, width: number | null): void;
  /**
   * Give a target window the look of a source window, the format painter: each cell's style and
   * number format, never its content. The source repeats over a larger target.
   */
  copyStyles(sheet: number, source: CellWindow, targetSheet: number, target: CellWindow): void;
  /** Add a sheet at the end and return its index. */
  addSheet(name: string): number;
  renameSheet(sheet: number, name: string): void;
  removeSheet(sheet: number): void;
  /**
   * Copy a sheet, named `name`, just after it, and return the copy's index: cells, looks, sizes,
   * merges, rules, validations, comments, filter, frozen panes, tab colour, pictures, charts,
   * pivot tables and the names of the sheet. The copy is shown even when the sheet is hidden.
   */
  duplicateSheet(sheet: number, name: string): number;
  /** Move the sheet at `from` so it ends at index `to`; formulas follow, as they name sheets by name. */
  moveSheet(from: number, to: number): void;
  /** Hide or show a sheet's tab; hiding the only sheet shown throws `LAST_SHEET`. */
  setSheetHidden(sheet: number, hidden: boolean): void;
  /** Give a sheet's tab a colour, `#RRGGBB`, or take it away with `null`; another form throws `INVALID_STYLE`. */
  setSheetTabColor(sheet: number, color: string | null): void;
  conditionalFormats(sheet: number): ConditionalFormat[];
  /** Replace the conditional formats of a sheet; their formulas must parse. */
  setConditionalFormats(sheet: number, formats: ConditionalFormat[]): void;
  validations(sheet: number): DataValidation[];
  setValidations(sheet: number, validations: DataValidation[]): void;
  /** The cells the conditional formats change, with their look, from the current values. */
  conditionalLooks(sheet: number): ConditionalLook[];
  /** The validation of a cell; an editor sets an input, asks, and takes it back on `stop`. */
  validation(sheet: number, row: number, column: number): CellValidation;
  /** `[row, column]` of the cells their validation refuses. */
  invalidCells(sheet: number): [number, number][];
  /**
   * Continue a window over a target that holds it and reaches past it on one side, as the fill
   * handle does: numbers follow their trend, a date counts days, a text ending in a number
   * counts on, month and weekday names follow the calendar, formulas move, the rest repeats.
   */
  fillRange(sheet: number, source: CellWindow, target: CellWindow): void;
  /** Freeze the first rows and columns so they stay in view; 0 and 0 unfreezes. */
  setFrozen(sheet: number, rows: number, columns: number): void;
  /**
   * Sort the rows of a window by its columns, the first key first; with `hasHeader` the first
   * row stays. Numbers come before text, text before booleans; blank cells go last.
   */
  sortRange(sheet: number, window: CellWindow, keys: SortKey[], hasHeader: boolean): void;
  /** Put filter buttons on the first row of a window; null takes them off, showing every row. */
  setAutoFilter(sheet: number, window: CellWindow | null): void;
  /**
   * Choose the values a filter column, counted from the filter's first, shows, by the keys of
   * `filterChoices`; null shows the whole column. The rows are filtered again.
   */
  setFilterColumn(sheet: number, column: number, shown: string[] | null): void;
  /** The values a filter column can show, in sort order. */
  filterChoices(sheet: number, column: number): FilterChoice[];
  /** The pictures and charts of the file; `pictureBytes` gives each one's bytes. */
  pictures(sheet: number): SheetPicture[];
  pictureBytes(sheet: number, index: number): Uint8Array;
  /** The functions a formula can call, as the document's locale names them, sorted. */
  functionNames(): string[];
  /**
   * Today's date for TODAY() and NOW(), which WebAssembly cannot read; null unsets it. A number
   * counts days since 30 December 1899, also in a workbook in the 1904 system.
   */
  setToday(today: Date | number | null): void;
  /** How a typed text would be read, without typing it. */
  previewInput(text: string): 'number' | 'text' | 'bool' | 'formula' | 'empty' | 'invalid';
  /** The workbook as xlsx, each formula with its computed value. */
  save(): Uint8Array;
  /** The workbook as ods, its pivot tables as data pilot tables; pivot tables an xlsx carried unread are kept by `save` only. */
  saveOds(): Uint8Array;
  /**
   * One sheet as csv: each cell as it shows in the document's locale, a formula as its result,
   * UTF-8 with a byte order mark and CRLF line ends. The separator is `separator`, else the one
   * of the file read (`delimiter`), else the locale's: `;` in Italian, `,` in English.
   */
  saveCsv(sheet: number, separator?: string): Uint8Array;
  /** The separator of the csv or tsv the document was read from; null for any other file. */
  delimiter(): string | null;
  /**
   * Whether the workbook counts its dates in the 1904 system, from 1 January 1904, as the file
   * read says (`date1904` in an xlsx, the 1904 record of an xls, the null date of an ods). The
   * serial numbers stay as the file holds them; dates are shown and computed from that day, and
   * `save` and `saveOds` keep it. Read-only.
   */
  date1904(): boolean;
  /**
   * The macros of the file read, never run: `kept` for an xlsm, whose `save` writes them back
   * as an xlsm, `dropped` for an xls, `none` otherwise.
   */
  macros(): 'none' | 'kept' | 'dropped';
  /**
   * Put back the workbook as it was before the last edit; false when there is none. Every call
   * that changes the workbook is a step, up to 100 steps and 2,000,000 cells held together.
   */
  undo(): boolean;
  /** Put back the edit the last `undo` took away; false when there is none. */
  redo(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  /** A rectangle of a sheet as it is now, cells, looks, merges and comments. */
  region(sheet: number, window: CellWindow): SheetRegion;
  /** Put back a rectangle as `region` gave it: everything in it goes, then what it held returns. */
  restoreRegion(sheet: number, region: SheetRegion): void;
  /**
   * A whole sheet as it is, for `restoreSheet`: what undoing its removal needs. An opaque text,
   * the sheet alone written as an xlsx in base64 with the looks of its cells, 16 MB at most.
   */
  sheetSnapshot(sheet: number): string;
  /**
   * Put a sheet back at `index` as `sheetSnapshot` took it; the sheets from `index` on move one
   * place right. Parts of its drawing another sheet took the names of since get new names.
   */
  restoreSheet(index: number, snapshot: string): void;
  /** Keep the workbook as it is for `rollback`: a collaborative editor keeps what the room agreed. */
  checkpoint(): void;
  /** Return to the last checkpoint, which is used up; false when there is none. */
  rollback(): boolean;
  discardCheckpoint(): void;
  hasCheckpoint(): boolean;
  /** Turn the undo history on or off; off forgets it. */
  setHistoryEnabled(enabled: boolean): void;
  /** How many cells have content, over every sheet: what the editable limit counts. */
  cellCount(): number;
  /** The most cells with content an edit may grow the workbook to; undefined for no limit. */
  editableCellLimit(): number | undefined;
  /**
   * Refuse with `WORKBOOK_TOO_LARGE_TO_EDIT` every edit that would grow the workbook past
   * `limit` cells with content (typing into empty cells, pasting, filling, restoring); an edit
   * that adds no cells is allowed even above it. `null` lifts it. The engine's own cap of
   * 2,000,000 cells stays either way. Reading, rendering and saving never look at it.
   */
  setEditableCellLimit(limit: number | null): void;
  /** The locale inputs are typed and shown in. */
  locale(): 'it' | 'en';
  /** Type and show in another locale from now on. */
  setLocale(locale: 'it' | 'en'): void;
  free(): void;
}

// Boards: the Rely Board format (docs/board-format.md). A board crosses as its board.json.

/** A point on a board, `[x, y]` in board units (1 unit is 1 CSS px at 100% zoom). */
export type BoardPoint = [number, number];

/** A rectangle on a board, in board units. */
export interface BoardBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The palette: colours are keys, never free values. */
export type BoardPaletteColor =
  | 'yellow'
  | 'orange'
  | 'pink'
  | 'purple'
  | 'blue'
  | 'lightBlue'
  | 'green'
  | 'gray'
  | 'black';

export type BoardFontFamily = 'sans' | 'serif' | 'mono';
export type BoardShapeGeometry = 'rectangle' | 'roundedRectangle' | 'ellipse' | 'diamond' | 'triangle';
export type BoardAnchor = 'top' | 'right' | 'bottom' | 'left' | 'center';
export type BoardRoute = 'straight' | 'elbow' | 'curved';
export type BoardMarker = 'none' | 'arrow';
export type BoardStrokeStyle = 'solid' | 'dashed' | 'dotted';

export interface BoardStroke {
  color?: BoardPaletteColor;
  /** From 1 to 16 units. Default 2. */
  width?: number;
  style?: BoardStrokeStyle;
}

/** One end of a connector: attached to an object's anchor, or a free point. */
export type BoardEndpoint = { objectId: string; anchor?: BoardAnchor } | { point: BoardPoint };

export interface BoardObjectBase {
  /** Unique in the board: 1 to 64 characters among `A-Z a-z 0-9 . _ -`. */
  id: string;
  /** The frame the object belongs to. */
  frameId?: string | null;
}

export interface BoardBoxed extends BoardObjectBase, BoardBounds {}

export interface BoardNote extends BoardBoxed {
  type: 'note';
  rotation?: number;
  text?: string;
  color?: BoardPaletteColor;
  /** The largest size the text is set at; the shared geometry sets it smaller to fit. */
  fontSize?: number;
  textAlign?: 'left' | 'center' | 'right';
}

export interface BoardShape extends BoardBoxed {
  type: 'shape';
  rotation?: number;
  geometry?: BoardShapeGeometry;
  fill?: BoardPaletteColor | 'none';
  stroke?: BoardStroke;
  text?: string;
  fontSize?: number;
}

export interface BoardText extends BoardBoxed {
  type: 'text';
  rotation?: number;
  text?: string;
  fontFamily?: BoardFontFamily;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  color?: BoardPaletteColor;
}

export interface BoardConnector extends BoardObjectBase {
  type: 'connector';
  from: BoardEndpoint;
  to: BoardEndpoint;
  route?: BoardRoute;
  /** The route as the shared geometry laid it out; four points for a curved route. */
  points?: BoardPoint[];
  startMarker?: BoardMarker;
  endMarker?: BoardMarker;
  stroke?: BoardStroke;
  label?: string;
}

export interface BoardInk extends BoardBoxed {
  type: 'ink';
  points: BoardPoint[];
  color?: BoardPaletteColor;
  /** The width of the stroke, from 1 to 32 units. */
  strokeWidth?: number;
}

export interface BoardImage extends BoardBoxed {
  type: 'image';
  rotation?: number;
  /** The member the bytes are in, `media/<sha256>.<png|jpg|gif|webp>`. */
  media: string;
  altText?: string;
}

export interface BoardFrame extends BoardBoxed {
  type: 'frame';
  title?: string;
  fill?: BoardPaletteColor | 'none';
}

export type BoardObject =
  | BoardNote
  | BoardShape
  | BoardText
  | BoardConnector
  | BoardInk
  | BoardImage
  | BoardFrame;

/** The result of an ended vote; who voted is never kept. */
export interface BoardVoteSession {
  id: string;
  /** RFC 3339. */
  endedAt: string;
  endedAutomatically?: boolean;
  votesPerPerson: number;
  frameId?: string | null;
  totals?: { objectId: string; count: number }[];
}

/** A board's `board.json`. */
export interface BoardJson {
  /** `major.minor`; this library writes `1.0`. */
  formatVersion: string;
  canvas?: { background?: 'dots' | 'squares' | 'plain' };
  /** In drawing order, the first at the back; a frame is drawn below every other object. */
  objects?: BoardObject[];
  votes?: BoardVoteSession[];
}

/** An image of a board, under the path its image objects name. */
export interface BoardMediaFile {
  path: string;
  bytes: Uint8Array;
}

/** A board read from a `.rboard`. */
export interface ReadBoardResult {
  board: BoardJson;
  /** The version the file declared: a later minor is opened read only by an editor. */
  formatVersion: string;
  media: BoardMediaFile[];
}

/** One change a normalising write made. */
export interface BoardIssue {
  objectId: string | null;
  action: 'dropped' | 'adjusted';
  reason: string;
}

export interface BoardReport {
  issues: BoardIssue[];
}

/** A board written to a `.rboard`. */
export interface WrittenBoard {
  bytes: Uint8Array;
  report: BoardReport;
}

/** One line of laid out text, in the object's own units before rotation. */
export interface BoardTextLine {
  text: string;
  x: number;
  /** The top of the line's box. */
  y: number;
  baseline: number;
  width: number;
}

/** A text broken into lines and set at the size that fits: draw each line where it says. */
export interface BoardTextLayout {
  fontFamily: BoardFontFamily;
  /** The bundled font: Liberation Sans, Liberation Serif or Liberation Mono. */
  fontName: string;
  /** A CSS font-family with the bundled font first. */
  cssFontFamily: string;
  bold: boolean;
  italic: boolean;
  fontSize: number;
  lineHeight: number;
  lines: BoardTextLine[];
  /** The text does not fit even at the smallest step and runs past its area. */
  overflows: boolean;
}

/** The constants of the shared geometry and the limits of the format. */
export interface BoardGeometryConstants {
  lineHeight: number;
  notePadding: number;
  shapePadding: number;
  fontSizeStep: number;
  connectorStub: number;
  connectorLabelFontSize: number;
  frameTitleFontSize: number;
  frameTitleGap: number;
  inkTolerance: number;
  maxObjects: number;
  maxFrames: number;
  maxObjectTextChars: number;
  maxBoardTextChars: number;
  maxLabelChars: number;
  maxAltTextChars: number;
  maxCoordinate: number;
  minSide: number;
  maxSide: number;
  maxInkPoints: number;
  maxConnectorPoints: number;
  minFontSize: number;
  maxFontSize: number;
  maxVotesPerPerson: number;
  maxImageBytes: number;
  maxImages: number;
  maxTotalImageBytes: number;
  maxFileBytes: number;
}

/** The text style a text object is measured in. */
export interface BoardTextStyle {
  fontFamily?: BoardFontFamily;
  bold?: boolean;
  italic?: boolean;
  fontSize?: number;
}

/** How `renderBoard` draws a board. */
export interface BoardRenderOptions {
  /** The whole board on one page (default), one frame, or every frame on a page of its own. */
  scope?: 'board' | 'frame' | 'framesAsPages';
  /** The frame of the `frame` scope. */
  frameId?: string;
  /** Default true. */
  pdf?: boolean;
  /** A PNG of each page. Default false. */
  png?: boolean;
  /** An SVG of each page, text drawn as outlines. Default false. */
  svg?: boolean;
  /** PNG pixels per board unit, default 2, lowered so no side passes 8,192 pixels. */
  pixelsPerUnit?: number;
}

/** A board drawn by `renderBoard`. */
export interface RenderedBoard {
  pageCount: number;
  pdf: Uint8Array | null;
  png: Uint8Array[];
  svg: string[];
}

/** The board calls, the same in the backend and the frontend package. */
export interface BoardApi {
  /** A `.rboard` read strictly: `INVALID_BOARD`, `UNSUPPORTED_VERSION`, `TOO_LARGE`. */
  readBoard(bytes: DocumentBytes, limits?: Limits): ReadBoardResult;
  /** A `.rboard` written from a live room's board, normalised, with what was changed. */
  writeBoard(board: BoardJson, media?: BoardMediaFile[]): WrittenBoard;
  /** A live room's board normalised as a write would, its images left aside. */
  normaliseBoard(board: BoardJson): { board: BoardJson; report: BoardReport };
  /** The text of a board in reading order, one entry per object. */
  boardText(board: BoardJson): string[];
  /** The text of a note, shape or text object laid out; null for other objects. */
  layoutBoardText(object: BoardObject): BoardTextLayout | null;
  /** A connector's route from the objects its ends name; null when one is missing. */
  routeBoardConnector(connector: BoardConnector, ends: BoardObject[]): BoardPoint[] | null;
  /** Every connector of a board routed again, and the ids of those that changed. */
  rerouteBoard(board: BoardJson): { board: BoardJson; changed: string[] };
  /** Where an anchor of an object lies on the board; null for an object without bounds. */
  boardAnchorPoint(object: BoardObject, anchor: BoardAnchor): BoardPoint | null;
  /** The side anchor nearest to a point: where a dropped connector end snaps. */
  nearestBoardAnchor(object: BoardObject, point: BoardPoint): BoardAnchor;
  /** A freehand stroke simplified to at most 2,000 points. */
  simplifyBoardStroke(points: BoardPoint[], tolerance?: number): BoardPoint[];
  /** The bounds of a stroke drawn with a line `width` wide; null for no point. */
  boardStrokeBounds(points: BoardPoint[], width: number): BoardBounds | null;
  /** How tall a text object `width` wide must be to hold its text unshrunk. */
  boardTextHeight(text: string, style: BoardTextStyle, width: number): number;
  /** The box an object covers, rotation, route, label and title included. */
  boardObjectExtent(object: BoardObject): BoardBounds | null;
  /** The box every object of a board covers; null for an empty board. */
  boardExtent(board: BoardJson): BoardBounds | null;
  /** The constants of the shared geometry and the format's limits. */
  boardGeometry(): BoardGeometryConstants;
}
