// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import type { JSONContent } from '@tiptap/core';
import type {
  Alignment,
  Block,
  DocumentTree,
  HeadersFooters,
  ImageAnchor,
  ListNumbering,
  PictureLook,
  Inline,
  Mark,
  MediaItem,
  Section,
  TableRow,
} from '../model.js';
import type { EditorDocument } from './editor-document.js';
import { cleanFormat } from './formatting.js';
import { mapBlockImages } from './media.js';
import { compactComments, compactNotes } from './references.js';
import { cellLooks, cleanCellMargins, cleanTableBorders } from './table-looks.js';

const ALIGNMENTS: ReadonlySet<string> = new Set(['left', 'center', 'right', 'justify']);
const SAFE_LINK = /^(https?:|mailto:)/i;
/** The order the tree lists the marks of a run in, whatever order the editor holds them in. */
const MARK_ORDER = [
  'bold',
  'italic',
  'underline',
  'strike',
  'code',
  'superscript',
  'subscript',
  'textStyle',
  'highlight',
  'link',
  'comment',
  'insertion',
  'deletion',
  'formatChange',
];
const SIMPLE_MARKS: ReadonlySet<string> = new Set([
  'bold',
  'italic',
  'underline',
  'strike',
  'code',
  'superscript',
  'subscript',
]);

interface WalkContext {
  /** Blocks written at the top level so far: where a section break falls. */
  sectionEnds: { section: number; endBlock: number }[];
  nextListId: number;
}

/**
 * The editor's content back as a document tree `writeDocx` writes: the blocks from the content,
 * the rest from `aside`, and only the images something still shows, numbered again from 0. An
 * image the host keeps (a `ref` and no `media`, see `ExternalImages`) has no bytes in the tree:
 * it becomes its alternative text, or nothing when it has none. A host that needs those images
 * in a saved file puts their bytes in `media` first, or keeps the editor's JSON.
 */
export function editorToDocumentTree(document: EditorDocument): DocumentTree {
  const context: WalkContext = {
    sectionEnds: [],
    nextListId: firstFreeListId(document.content),
  };
  const blocks: Block[] = [];
  for (const node of withoutTrailingParagraph(document.content.content ?? [])) {
    if (node.type === 'sectionBreak') {
      context.sectionEnds.push({ section: Number(node.attrs?.section ?? -1), endBlock: blocks.length });
      continue;
    }
    blocks.push(...mapNode(node, context));
  }

  const { aside } = document;
  const sections = buildSections(aside.sections, context.sectionEnds, blocks.length, aside.headersFooters);
  const tree: DocumentTree = {
    blocks,
    media: document.media,
    report: aside.report,
    notes: aside.notes,
    headersFooters: aside.headersFooters,
    page: aside.page,
    ...(sections === undefined ? {} : { sections }),
    ...(aside.comments === undefined ? {} : { comments: aside.comments }),
    ...(aside.objects === undefined ? {} : { objects: aside.objects }),
    ...(aside.macroProject === undefined ? {} : { macroProject: aside.macroProject }),
    ...(aside.fonts === undefined ? {} : { fonts: aside.fonts }),
    ...(aside.fontFiles === undefined ? {} : { fontFiles: aside.fontFiles }),
    ...(aside.defaultFont === undefined ? {} : { defaultFont: aside.defaultFont }),
  };
  return compactMedia(compactComments(compactNotes(tree)));
}

/**
 * The content without the empty paragraph the editor keeps after a last block that is not a
 * paragraph (a list, a table, a heading), so there is always a line to type on below it. That
 * paragraph is the editor's, not the document's: opening a file and saving it adds nothing.
 */
function withoutTrailingParagraph(nodes: JSONContent[]): JSONContent[] {
  const last = nodes[nodes.length - 1];
  const before = nodes[nodes.length - 2];
  const empty =
    last?.type === 'paragraph' &&
    (last.content ?? []).length === 0 &&
    last.attrs?.align == null &&
    cleanFormat(last.attrs?.format as Record<string, unknown> | null | undefined) === null;
  return empty && before !== undefined && before.type !== 'paragraph' && before.type !== 'sectionBreak'
    ? nodes.slice(0, -1)
    : nodes;
}

/** The content of an editor of blocks outside the body (a header, a note, a comment) as blocks. */
export function editorContentToBlocks(content: JSONContent): Block[] {
  const context: WalkContext = { sectionEnds: [], nextListId: firstFreeListId(content) };
  return mapNodes(content.content, context);
}

/** The sections whose break is still in the text, each ending where its break now is. */
function buildSections(
  original: Section[] | undefined,
  ends: { section: number; endBlock: number }[],
  total: number,
  lastHeadersFooters: HeadersFooters,
): Section[] | undefined {
  if (original === undefined || original.length === 0) return undefined;
  const kept: Section[] = [];
  for (const end of ends) {
    const section = original[end.section];
    if (section !== undefined && end.endBlock > (kept[kept.length - 1]?.endBlock ?? 0)) {
      kept.push({ ...section, endBlock: end.endBlock });
    }
  }
  // The last section's headers are the document's, which the editor changes.
  kept.push({ ...original[original.length - 1], endBlock: total, headersFooters: lastHeadersFooters });
  return kept.length > 1 ? kept : undefined;
}

function firstFreeListId(node: JSONContent): number {
  let highest = 0;
  const visit = (current: JSONContent): void => {
    const listId = current.attrs?.listId;
    if (typeof listId === 'number' && listId > highest) highest = listId;
    current.content?.forEach(visit);
  };
  visit(node);
  return highest + 1;
}

function mapNodes(nodes: JSONContent[] | undefined, context: WalkContext): Block[] {
  return (nodes ?? []).flatMap((node) => mapNode(node, context));
}

function mapNode(node: JSONContent, context: WalkContext): Block[] {
  switch (node.type) {
    case 'paragraph':
      return [withAlign({ type: 'paragraph', content: mapInlines(node.content) }, node)];
    case 'heading': {
      const level = Math.min(Math.max(Math.round(Number(node.attrs?.level ?? 1)), 1), 6);
      return [
        withAlign(
          { type: 'heading', level: level as 1 | 2 | 3 | 4 | 5 | 6, content: mapInlines(node.content) },
          node,
        ),
      ];
    }
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return flattenList(node, 0, allocateListId(node, context), []);
    case 'blockquote':
      return [{ type: 'blockquote', blocks: mapNodes(node.content, context) }];
    case 'codeBlock': {
      const language = node.attrs?.language;
      return [
        {
          type: 'codeBlock',
          text: plainText(node),
          ...(typeof language === 'string' && language.trim() !== '' ? { language: language.trim() } : {}),
        },
      ];
    }
    case 'horizontalRule':
      return [{ type: 'horizontalRule' }];
    case 'table': {
      const columnWidthsTwips = tableWidths(node);
      const borders = cleanTableBorders(node.attrs?.borders);
      const cellMarginsTwips = cleanCellMargins(node.attrs?.cellMarginsTwips);
      return [
        {
          type: 'table',
          rows: (node.content ?? []).map((row) => mapRow(row, context)),
          ...(columnWidthsTwips === null ? {} : { columnWidthsTwips }),
          ...(borders === null ? {} : { borders }),
          ...(cellMarginsTwips === null ? {} : { cellMarginsTwips }),
        },
      ];
    }
    case 'image':
      return [{ type: 'paragraph', content: mapInlines([node]) }];
    case 'sectionBreak':
      return [];
    default: {
      // A node of the host's own: its text blocks, or its text in a paragraph.
      const children = node.content ?? [];
      if (children.some((child) => child.type !== 'text' && child.type !== 'hardBreak')) {
        return mapNodes(children, context);
      }
      return children.length === 0 ? [] : [{ type: 'paragraph', content: mapInlines(children) }];
    }
  }
}

type AlignedBlock = Extract<Block, { type: 'paragraph' | 'heading' }>;

function withAlign(block: AlignedBlock, node: JSONContent): AlignedBlock {
  const align = node.attrs?.align;
  const format = cleanFormat(node.attrs?.format as Record<string, unknown> | null | undefined);
  return {
    ...block,
    ...(typeof align === 'string' && ALIGNMENTS.has(align) ? { align: align as Alignment } : {}),
    ...(format === null ? {} : { format }),
  };
}

/** The widths of a table's columns in twips, from its first row, when every cell has one. */
function tableWidths(table: JSONContent): number[] | null {
  const cells = table.content?.[0]?.content ?? [];
  const widths: number[] = [];
  for (const cell of cells) {
    const colwidth = cell.attrs?.colwidth as unknown;
    const span = Math.max(1, Math.round(Number(cell.attrs?.colspan ?? 1)));
    if (!Array.isArray(colwidth) || colwidth.length !== span) return null;
    for (const pixels of colwidth) {
      const value = Number(pixels);
      if (!Number.isFinite(value) || value <= 0) return null;
      widths.push(Math.round(value * 15));
    }
  }
  return widths.length > 0 ? widths : null;
}

/**
 * A list keeps the `listId` it came with, so lists apart in the text with the same id stay one
 * list that goes on counting, as paragraphs of one `w:numId` do in Word; a list without one
 * gets a new id.
 */
function allocateListId(node: JSONContent, context: WalkContext): number {
  const listId = node.attrs?.listId;
  if (typeof listId === 'number') return listId;
  const allocated = context.nextListId;
  context.nextListId += 1;
  return allocated;
}

/** The numbering a list item came with, when it is well formed. */
function listNumbering(value: unknown): ListNumbering | null {
  if (typeof value !== 'object' || value === null) return null;
  const { format, text, start, font } = value as Record<string, unknown>;
  if (typeof format !== 'string' || typeof text !== 'string') return null;
  if (typeof start !== 'number' || !Number.isInteger(start) || start < 0) return null;
  return { format, text, start, ...(typeof font === 'string' ? { font } : {}) };
}

const LIST_TYPES: ReadonlySet<string> = new Set(['bulletList', 'orderedList', 'taskList']);

/**
 * The text a task item's content starts with in the tree, "☐ " or "☑ ", joined to its first run
 * when that run has no marks, as the Markdown reader gives `- [ ] text`.
 */
function withTaskGlyph(content: Inline[], checked: boolean): Inline[] {
  const glyph = checked ? '☑ ' : '☐ ';
  const first = content[0];
  if (first?.type === 'text' && (first.marks ?? []).length === 0 && first.field === undefined) {
    return [{ ...first, text: glyph + first.text }, ...content.slice(1)];
  }
  return [{ type: 'text', text: glyph }, ...content];
}

/**
 * Nested lists as the flat items of one list. An item's first paragraph is the item; the
 * paragraphs after it join it on a new line, since a list item of the tree holds one paragraph.
 * A task item is a bulleted item whose text starts with "☐ " (open) or "☑ " (done).
 */
function flattenList(list: JSONContent, level: number, listId: number, out: Block[]): Block[] {
  const ordered = list.type === 'orderedList';
  const tasks = list.type === 'taskList';
  for (const item of list.content ?? []) {
    const content: Inline[] = [];
    const nested: JSONContent[] = [];
    let started = false;
    let format: ReturnType<typeof cleanFormat> = null;
    for (const child of item.content ?? []) {
      if (child.type !== undefined && LIST_TYPES.has(child.type)) {
        nested.push(child);
        continue;
      }
      if (started) content.push({ type: 'hardBreak' });
      else format = cleanFormat(child.attrs?.format as Record<string, unknown> | null | undefined);
      content.push(...mapInlines(child.type === 'paragraph' || child.type === 'heading' ? child.content : [{ type: 'text', text: plainText(child) }]));
      started = true;
    }
    const numbering = listNumbering(item.attrs?.numbering);
    out.push({
      type: 'listItem',
      ordered,
      level,
      listId,
      content: tasks && item.type === 'taskItem' ? withTaskGlyph(content, item.attrs?.checked === true) : content,
      ...(numbering === null ? {} : { numbering }),
      ...(format === null ? {} : { format }),
    });
    for (const child of nested) flattenList(child, level + 1, listId, out);
  }
  return out;
}

function mapRow(row: JSONContent, context: WalkContext): TableRow {
  const cells = row.content ?? [];
  return {
    header: cells.length > 0 && cells.every((cell) => cell.type === 'tableHeader'),
    cells: cells.map((cell) => ({
      colSpan: Math.max(1, Math.round(Number(cell.attrs?.colspan ?? 1))),
      rowSpan: Math.max(1, Math.round(Number(cell.attrs?.rowspan ?? 1))),
      blocks: mapNodes(cell.content, context),
      ...cellLooks(cell.attrs),
    })),
  };
}

function plainText(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  return (node.content ?? []).map(plainText).join('');
}

function mapInlines(nodes: JSONContent[] | undefined): Inline[] {
  const inlines: Inline[] = [];
  for (const node of nodes ?? []) {
    const attrs = node.attrs ?? {};
    switch (node.type) {
      case 'text': {
        if (!node.text) break;
        const marks = mapMarks(node.marks);
        inlines.push(marks.length > 0 ? { type: 'text', text: node.text, marks } : { type: 'text', text: node.text });
        break;
      }
      case 'hardBreak':
        inlines.push({ type: 'hardBreak' });
        break;
      case 'image': {
        if (typeof attrs.media !== 'number') {
          // An image the host keeps (`ref`, no bytes) has nothing the tree can hold: a file written
          // from the tree gets its alternative text in its place, or nothing.
          if (typeof attrs.ref === 'string' && typeof attrs.alt === 'string' && attrs.alt.trim().length > 0) {
            inlines.push({ type: 'text', text: attrs.alt });
          }
          break;
        }
        const size = (value: unknown): number | undefined => {
          const number = Number(value);
          return value !== null && Number.isFinite(number) && number > 0 ? Math.round(number) : undefined;
        };
        const width = size(attrs.width);
        const height = size(attrs.height);
        const anchor = floatingAnchor(attrs.anchor, width, height);
        const picture = pictureLook(attrs.picture);
        // A picture keeps only the tracked change it belongs to: it has no formatting.
        const marks = mapMarks(node.marks).filter((mark) => mark.type === 'insertion' || mark.type === 'deletion');
        inlines.push({
          type: 'image',
          media: attrs.media,
          ...(typeof attrs.alt === 'string' && attrs.alt.length > 0 ? { alt: attrs.alt } : {}),
          ...(width === undefined ? {} : { width }),
          ...(height === undefined ? {} : { height }),
          ...(anchor === null ? {} : { anchor }),
          ...(picture === null ? {} : { picture }),
          ...(marks.length > 0 ? { marks } : {}),
        });
        break;
      }
      case 'noteReference':
        if (typeof attrs.note === 'number') inlines.push({ type: 'noteReference', note: attrs.note });
        break;
      case 'commentAnchor':
        if (typeof attrs.comment === 'number') inlines.push({ type: 'commentAnchor', comment: attrs.comment });
        break;
      case 'math':
        inlines.push({ type: 'math', latex: String(attrs.latex ?? ''), display: attrs.display === true });
        break;
      default:
        if (node.content !== undefined) inlines.push(...mapInlines(node.content));
        else if (node.text) inlines.push({ type: 'text', text: node.text });
    }
  }
  return inlines;
}

function mapMarks(marks: JSONContent['marks']): Mark[] {
  const mapped: Mark[] = [];
  for (const mark of marks ?? []) {
    const attrs = mark.attrs ?? {};
    const text = (value: unknown): string | undefined =>
      typeof value === 'string' && value.length > 0 ? value : undefined;
    if (SIMPLE_MARKS.has(mark.type)) {
      mapped.push({ type: mark.type } as Mark);
    } else if (mark.type === 'link') {
      const href = text(attrs.href);
      if (href !== undefined && SAFE_LINK.test(href)) mapped.push({ type: 'link', href });
    } else if (mark.type === 'textStyle') {
      const style = {
        ...(text(attrs.fontFamily) === undefined ? {} : { fontFamily: text(attrs.fontFamily) }),
        ...(text(attrs.fontSize) === undefined ? {} : { fontSize: text(attrs.fontSize) }),
        ...(text(attrs.color) === undefined ? {} : { color: text(attrs.color) }),
      };
      if (Object.keys(style).length > 0) mapped.push({ type: 'textStyle', ...style });
    } else if (mark.type === 'highlight') {
      const color = text(attrs.color);
      if (color !== undefined) mapped.push({ type: 'highlight', color });
    } else if (mark.type === 'comment') {
      if (typeof attrs.comment === 'number') mapped.push({ type: 'comment', comment: attrs.comment });
    } else if (mark.type === 'insertion' || mark.type === 'deletion') {
      const date = text(attrs.date);
      mapped.push({
        type: mark.type,
        author: String(attrs.author ?? ''),
        ...(date === undefined ? {} : { date }),
      });
    } else if (mark.type === 'formatChange') {
      const date = text(attrs.date);
      mapped.push({
        type: 'formatChange',
        author: String(attrs.author ?? ''),
        ...(date === undefined ? {} : { date }),
        previous: mapMarks(Array.isArray(attrs.previous) ? (attrs.previous as JSONContent['marks']) : []),
      });
    }
  }
  return mapped.sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type));
}

/** Keep the images something still shows, numbered again from 0 in the order they were added. */
function compactMedia(tree: DocumentTree): DocumentTree {
  const used = new Set<number>();
  const collect = (blocks: Block[]): void => {
    mapBlockImages(blocks, (image) => {
      used.add(image.media);
      return image;
    });
  };
  forEachBlockList(tree, collect);
  tree.objects?.forEach((object) => used.add(object.media));

  const byIndex = new Map(tree.media.map((item) => [item.index, item]));
  const renumbered = new Map<number, number>();
  const media: MediaItem[] = [];
  for (const index of [...used].sort((a, b) => a - b)) {
    const item = byIndex.get(index);
    if (item === undefined) continue;
    renumbered.set(index, media.length);
    media.push({ ...item, index: media.length });
  }
  const remap = (blocks: Block[]): Block[] =>
    mapBlockImages(blocks, (image) => {
      const index = renumbered.get(image.media);
      return index === undefined ? null : { ...image, media: index };
    });
  const remapHeaders = (headers: HeadersFooters): HeadersFooters =>
    Object.fromEntries(
      Object.entries(headers).map(([key, blocks]) => [key, remap(blocks as Block[])]),
    ) as unknown as HeadersFooters;

  return {
    ...tree,
    blocks: remap(tree.blocks),
    media,
    notes: tree.notes.map((note) => ({ ...note, blocks: remap(note.blocks) })),
    headersFooters: remapHeaders(tree.headersFooters),
    ...(tree.sections === undefined
      ? {}
      : { sections: tree.sections.map((section) => ({ ...section, headersFooters: remapHeaders(section.headersFooters) })) }),
    ...(tree.comments === undefined
      ? {}
      : { comments: tree.comments.map((comment) => ({ ...comment, blocks: remap(comment.blocks) })) }),
    ...(tree.objects === undefined
      ? {}
      : {
          objects: tree.objects
            .filter((object) => renumbered.has(object.media))
            .map((object) => ({ ...object, media: renumbered.get(object.media)! })),
        }),
  };
}

function forEachBlockList(tree: DocumentTree, visit: (blocks: Block[]) => void): void {
  visit(tree.blocks);
  tree.notes.forEach((note) => visit(note.blocks));
  const headers = (value: HeadersFooters): void =>
    Object.values(value).forEach((blocks) => visit((blocks as Block[] | undefined) ?? []));
  headers(tree.headersFooters);
  tree.sections?.forEach((section) => headers(section.headersFooters));
  tree.comments?.forEach((comment) => visit(comment.blocks));
}

/** The EMU of a CSS pixel. */
const EMU_PER_PIXEL = 9_525;

/** The anchor of a floating image as the editor left it, its size the one the image was given. */
function floatingAnchor(value: unknown, width: number | undefined, height: number | undefined): ImageAnchor | null {
  if (value === null || typeof value !== 'object') return null;
  const anchor = value as ImageAnchor;
  if (typeof anchor.wrap?.type !== 'string' || typeof anchor.horizontal?.base !== 'string') return null;
  // The size in EMU the file gave stays while the size in pixels is still its own, so a
  // picture that was not resized keeps its exact size.
  const sized = (pixels: number | undefined, emu: number | undefined): number | undefined =>
    pixels === undefined || (typeof emu === 'number' && Math.round(emu / EMU_PER_PIXEL) === pixels)
      ? undefined
      : pixels * EMU_PER_PIXEL;
  const widthEmu = sized(width, anchor.widthEmu);
  const heightEmu = sized(height, anchor.heightEmu);
  return {
    ...anchor,
    ...(widthEmu === undefined ? {} : { widthEmu }),
    ...(heightEmu === undefined ? {} : { heightEmu }),
  };
}

/** The crop, rotation and mirroring a picture came with, when well formed. */
function pictureLook(value: unknown): PictureLook | null {
  if (value === null || typeof value !== 'object') return null;
  const look = value as Record<string, unknown>;
  const integer = (item: unknown): item is number => typeof item === 'number' && Number.isInteger(item);
  const crop = Array.isArray(look.crop) && look.crop.length === 4 && look.crop.every(integer) ? (look.crop as PictureLook['crop']) : undefined;
  const extentEmu =
    Array.isArray(look.extentEmu) && look.extentEmu.length === 2 && look.extentEmu.every(integer) ? (look.extentEmu as PictureLook['extentEmu']) : undefined;
  const picture: PictureLook = {
    ...(crop === undefined ? {} : { crop }),
    ...(integer(look.rotation) && look.rotation !== 0 ? { rotation: look.rotation } : {}),
    ...(look.flipHorizontal === true ? { flipHorizontal: true } : {}),
    ...(look.flipVertical === true ? { flipVertical: true } : {}),
    ...(extentEmu === undefined ? {} : { extentEmu }),
  };
  return Object.keys(picture).length > 0 ? picture : null;
}
