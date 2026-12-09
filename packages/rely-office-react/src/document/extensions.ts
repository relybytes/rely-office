// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { Extension, Mark, Node, mergeAttributes, type AnyExtension } from '@tiptap/core';
import Image, { type ImageOptions } from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import StarterKit from '@tiptap/starter-kit';
import type { Alignment, AnchorBase, AnchorPosition, ImageAnchor, ImageWrap } from '../model.js';
import { cleanImageRef, type ExternalImages } from './external-images.js';
import type { DocumentFeatures } from './features.js';
import { RelyFormatPainter } from './format-painter.js';
import { RelyParagraphFormat } from './formatting.js';
import { imageNodeView } from './image-view.js';
import { RelyPagination } from './pagination.js';
import { RelyPastedImages, type PastedImagesOptions } from './pasted-images.js';
import { RelySearch } from './search.js';
import { RelyTableLooks, RelyTableView } from './table-looks.js';
import { RelyTrackRecording, TRACK_SKIP, deleteTrackedRanges, restoreFormatting } from './track-changes.js';
import { RelyWordPaste } from './word-paste.js';
import { fontStack, stackFamily } from './fonts.js';
import { isApplePlatform } from '../keyboard.js';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    relyAlignment: {
      /** Set where the lines of the selected paragraphs and headings sit; null for the start. */
      setAlignment: (align: Alignment | null) => ReturnType;
    };
    relyScript: {
      toggleSuperscript: () => ReturnType;
      toggleSubscript: () => ReturnType;
    };
    relyTextStyle: {
      /** Set or clear (null) the font, size or colour of the selected text. */
      setTextStyle: (style: { fontFamily?: string | null; fontSize?: string | null; color?: string | null }) => ReturnType;
    };
    relyHighlight: {
      setHighlight: (color: string) => ReturnType;
      unsetHighlight: () => ReturnType;
    };
    relyMath: {
      insertMath: (latex: string, display?: boolean) => ReturnType;
    };
    relyNoteReference: {
      /** Insert a reference to the note of an index of the document's notes. */
      insertNoteReference: (note: number) => ReturnType;
    };
    relyReferences: {
      /** Take out the marks and anchors of the comments of these indexes. */
      removeComments: (comments: number[]) => ReturnType;
      /** Take out the references to the notes of these indexes. */
      removeNoteReferences: (notes: number[]) => ReturnType;
    };
    relyTrackedChanges: {
      /** Keep every tracked insertion and drop every tracked deletion. */
      acceptAllChanges: () => ReturnType;
      /** Drop every tracked insertion and keep every tracked deletion. */
      rejectAllChanges: () => ReturnType;
    };
  }
}

const ALIGNABLE = ['paragraph', 'heading'];

/** The `align` of a paragraph or heading, as the tree names it. */
export const RelyAlignment = Extension.create({
  name: 'relyAlignment',
  addGlobalAttributes() {
    return [
      {
        types: ALIGNABLE,
        attributes: {
          align: {
            default: null,
            parseHTML: (element) => {
              const align = element.style.textAlign;
              return ['left', 'center', 'right', 'justify'].includes(align) ? align : null;
            },
            renderHTML: (attributes) =>
              attributes.align ? { style: `text-align: ${attributes.align}` } : {},
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setAlignment:
        (align) =>
        ({ commands }) =>
          ALIGNABLE.map((type) => commands.updateAttributes(type, { align })).some(Boolean),
    };
  },
});

/** The `listId` of a list: lists apart in the text with the same id number as one. */
export const RelyListIdentity = Extension.create({
  name: 'relyListIdentity',
  addGlobalAttributes() {
    return [
      {
        types: ['bulletList', 'orderedList', 'taskList'],
        attributes: {
          listId: {
            default: null,
            parseHTML: (element) => {
              const value = Number(element.getAttribute('data-list-id'));
              return Number.isInteger(value) && value > 0 ? value : null;
            },
            renderHTML: (attributes) =>
              attributes.listId === null ? {} : { 'data-list-id': String(attributes.listId) },
          },
        },
      },
      {
        // How the item's level numbers its items in the file it came from, kept for the save.
        types: ['listItem', 'taskItem'],
        attributes: {
          numbering: { default: null, parseHTML: () => null, renderHTML: () => ({}) },
        },
      },
    ];
  },
});

/** The options of the document's image. */
export interface RelyImageOptions extends ImageOptions {
  /** Where an image named by `ref` and not by `media` gets the address it is shown from. */
  externalImages: ExternalImages | null;
}

/**
 * An image inside a line, as Word places them, naming its item of the document's media, or, with
 * `ref` and no `media`, an image the host keeps (`ExternalImages`), drawn from what the host's
 * `resolve` gives. `ref` is written to HTML as `data-ref` and read back from it.
 */
export const RelyImage = Image.extend<RelyImageOptions>({
  addOptions() {
    return { ...(this.parent?.() as ImageOptions), externalImages: null };
  },
  parseHTML() {
    // An image of the host's has no source to parse it by.
    return [...(this.parent?.() ?? []), { tag: 'img[data-ref]:not([src])' }];
  },
  addAttributes() {
    return {
      ...this.parent?.(),
      width: { default: null },
      height: { default: null },
      anchor: {
        default: null,
        parseHTML: (element) => {
          const value = element.getAttribute('data-anchor');
          if (!value) return null;
          try {
            return cleanAnchor(JSON.parse(value) as unknown);
          } catch {
            return null;
          }
        },
        renderHTML: (attributes) =>
          attributes.anchor ? { 'data-anchor': JSON.stringify(attributes.anchor) } : {},
      },
      // The crop, rotation and mirroring the picture came with; kept, not edited.
      picture: {
        default: null,
        parseHTML: () => null,
        renderHTML: () => ({}),
      },
      media: {
        default: null,
        parseHTML: (element) => {
          const text = element.getAttribute('data-media');
          if (text === null || text.trim() === '') return null;
          const value = Number(text);
          return Number.isInteger(value) && value >= 0 ? value : null;
        },
        renderHTML: (attributes) =>
          attributes.media === null ? {} : { 'data-media': String(attributes.media) },
      },
      ref: {
        default: null,
        parseHTML: (element) => cleanImageRef(element.getAttribute('data-ref')),
        renderHTML: (attributes) => {
          const ref = cleanImageRef(attributes.ref);
          return ref === null ? {} : { 'data-ref': ref };
        },
      },
    };
  },
  addNodeView() {
    return imageNodeView;
  },
}).configure({ inline: true, allowBase64: true });

/**
 * The image of the Markdown profile: in the line only, so it has no floating anchor nor the crop
 * and turn of a picture from Word, and pasted HTML cannot bring them.
 */
export const RelyMarkdownImage = RelyImage.extend({
  addAttributes() {
    const { anchor: _anchor, picture: _picture, ...rest } = (this.parent?.() ?? {}) as Record<string, unknown>;
    return rest;
  },
});

export const RelySuperscript = Mark.create({
  name: 'superscript',
  excludes: 'subscript',
  parseHTML: () => [{ tag: 'sup' }],
  renderHTML: ({ HTMLAttributes }) => ['sup', HTMLAttributes, 0],
  addCommands() {
    return { toggleSuperscript: () => ({ commands }) => commands.toggleMark(this.name) };
  },
});

export const RelySubscript = Mark.create({
  name: 'subscript',
  excludes: 'superscript',
  parseHTML: () => [{ tag: 'sub' }],
  renderHTML: ({ HTMLAttributes }) => ['sub', HTMLAttributes, 0],
  addCommands() {
    return { toggleSubscript: () => ({ commands }) => commands.toggleMark(this.name) };
  },
});

/**
 * A colour read from pasted HTML, when it is a plain one: a hex colour, `rgb()`, `rgba()`,
 * `hsl()` or `hsla()` of numbers, or a named colour. Anything else (`var()`, `url()`, `calc()`,
 * an expression) is dropped, so a run never carries a CSS value a shared room refuses.
 */
export function safeCssColor(value: string | null | undefined): string | null {
  const text = (value ?? '').trim();
  if (/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(text)) return text;
  if (/^(rgba?|hsla?)\(\s*[-0-9.%,\s/]+\)$/i.test(text)) return text;
  if (/^[a-z]{3,32}$/i.test(text)) return text;
  return null;
}

/**
 * A font family read from pasted HTML, when it is a plain name: letters of any script, digits,
 * spaces, `-`, `_`, `.` and `,`, at most 64 characters, outer quotes taken off. Anything else
 * (`;`, `/*`, `url(`, a quote inside the name) is dropped.
 */
export function safeCssFontFamily(value: string | null | undefined): string | null {
  const text = (value ?? '').trim().replace(/^(['"])(.*)\1$/u, '$2').trim();
  if (text.length === 0 || text.length > 64) return null;
  return /^[\p{L}\p{N} ._,-]+$/u.test(text) ? text : null;
}

const ANCHOR_BASES = new Set(['page', 'margin', 'column', 'paragraph', 'line']);
const ANCHOR_ALIGNS = new Set(['start', 'center', 'end']);
const ANCHOR_WRAPS = new Set(['around', 'contour', 'topAndBottom', 'inFront', 'behind']);
/** The largest EMU a floating image's offset, size or distance may take, as the writers accept: 224 inches. */
const MAX_ANCHOR_EMU = 204_825_600;
/** How many bands down an image a tight wrap's outline measures, as the writers expect. */
const OUTLINE_BANDS = 16;

function emu(value: unknown, signed: boolean): number | null {
  return typeof value === 'number' && Number.isInteger(value) && Math.abs(value) <= MAX_ANCHOR_EMU && (signed || value >= 0)
    ? value
    : null;
}

/**
 * The anchor of a floating image read from a `data-anchor` attribute, rebuilt from the fields an
 * `ImageAnchor` has and checked as the docx and odt writers check them (whole EMU within 224
 * inches, an outline of 16 bands a side); null for anything else, so a pasted anchor can never
 * make the document unsavable.
 */
export function cleanAnchor(value: unknown): ImageAnchor | null {
  if (value === null || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const position = (side: unknown): AnchorPosition | null => {
    if (side === null || typeof side !== 'object') return null;
    const { base, offsetEmu, align } = side as Record<string, unknown>;
    const offset = emu(offsetEmu, true);
    if (typeof base !== 'string' || !ANCHOR_BASES.has(base) || offset === null) return null;
    if (align !== undefined && (typeof align !== 'string' || !ANCHOR_ALIGNS.has(align))) return null;
    return { base: base as AnchorBase, offsetEmu: offset, ...(align === undefined ? {} : { align: align as 'start' | 'center' | 'end' }) };
  };
  const horizontal = position(raw.horizontal);
  const vertical = position(raw.vertical);
  const widthEmu = emu(raw.widthEmu, false);
  const heightEmu = emu(raw.heightEmu, false);
  const distances = Array.isArray(raw.distanceEmu) && raw.distanceEmu.length === 4 ? raw.distanceEmu.map((item) => emu(item, false)) : null;
  const wrapValue = raw.wrap as Record<string, unknown> | null | undefined;
  const wrapType = wrapValue && typeof wrapValue === 'object' ? wrapValue.type : undefined;
  if (!horizontal || !vertical || widthEmu === null || heightEmu === null || !distances || distances.some((item) => item === null)) return null;
  if (typeof wrapType !== 'string' || !ANCHOR_WRAPS.has(wrapType)) return null;
  let wrap: ImageWrap;
  if (wrapType === 'contour') {
    const outline = wrapValue!.outline as Record<string, unknown> | null | undefined;
    const band = (list: unknown): number[] | null =>
      Array.isArray(list) && list.length === OUTLINE_BANDS && list.every((item) => Number.isInteger(item) && item >= 0 && item <= 255)
        ? (list as number[])
        : null;
    const left = band(outline?.left);
    const right = band(outline?.right);
    if (!left || !right) return null;
    wrap = { type: 'contour', outline: { left: [...left], right: [...right] } };
  } else {
    wrap = { type: wrapType } as ImageWrap;
  }
  return { horizontal, vertical, widthEmu, heightEmu, wrap, distanceEmu: distances as [number, number, number, number] };
}

/** A font size read from pasted HTML, when it is a number with a unit or a size keyword. */
export function safeCssFontSize(value: string | null | undefined): string | null {
  const text = (value ?? '').trim();
  if (/^\d+(\.\d+)?(pt|px|em|rem|%)$/i.test(text)) return text;
  if (/^(xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger)$/i.test(text)) return text;
  return null;
}

/** The font, size and colour a run sets itself, as CSS values. */
export const RelyTextStyle = Mark.create({
  name: 'textStyle',
  addAttributes() {
    const style = (property: string, safe: (value: string) => string | null) => ({
      default: null,
      parseHTML: (element: HTMLElement) => safe(element.style.getPropertyValue(property)),
    });
    return {
      fontFamily: {
        default: null,
        parseHTML: (element: HTMLElement) => safeCssFontFamily(stackFamily(element.style.getPropertyValue('font-family'))),
      },
      fontSize: style('font-size', safeCssFontSize),
      color: style('color', safeCssColor),
    };
  },
  parseHTML: () => [{ tag: 'span[style]' }],
  renderHTML: ({ mark, HTMLAttributes }) => {
    const { fontFamily, fontSize, color } = mark.attrs as Record<string, string | null>;
    const style = [
      fontFamily ? `font-family: ${fontStack(fontFamily)}` : '',
      fontSize ? `font-size: ${fontSize}` : '',
      color ? `color: ${color}` : '',
    ]
      .filter(Boolean)
      .join('; ');
    return ['span', mergeAttributes(HTMLAttributes, style ? { style } : {}), 0];
  },
  addCommands() {
    return {
      setTextStyle:
        (style) =>
        ({ editor, commands }) => {
          const merged = { ...editor.getAttributes(this.name), ...style };
          const empty = Object.values(merged).every((value) => value === null || value === undefined);
          return empty ? commands.unsetMark(this.name) : commands.setMark(this.name, merged);
        },
    };
  },
});

/**
 * The highlight a pasted span carries: Word's `mso-highlight` or a background colour, as Word and
 * Google Docs give it; none for a white or transparent background.
 */
export function spanHighlight(element: HTMLElement): string | null {
  const style = element.getAttribute('style') ?? '';
  const word = /mso-highlight\s*:\s*([a-z]+)/i.exec(style)?.[1];
  const color = safeCssColor(word ?? element.style.backgroundColor);
  if (color === null) return null;
  const plain = color.toLowerCase().replace(/\s+/g, '');
  const none = ['transparent', 'white', 'none', 'initial', 'inherit', 'auto', '#fff', '#ffffff', 'rgb(255,255,255)', 'rgba(0,0,0,0)'];
  return none.includes(plain) ? null : color;
}

export const RelyHighlight = Mark.create({
  name: 'highlight',
  addAttributes() {
    return {
      color: {
        default: '#ffff00',
        parseHTML: (element: HTMLElement) =>
          (element.tagName === 'SPAN' ? spanHighlight(element) : safeCssColor(element.style.backgroundColor)) ?? '#ffff00',
      },
    };
  },
  parseHTML: () => [
    { tag: 'mark' },
    // Text pasted highlighted from Word or Google Docs comes as a span with a background; the
    // span keeps its other styles for the text style mark.
    {
      tag: 'span[style]',
      priority: 60,
      consuming: false,
      getAttrs: (element) => (spanHighlight(element as HTMLElement) === null ? false : null),
    },
  ],
  renderHTML: ({ mark, HTMLAttributes }) => [
    'mark',
    mergeAttributes(HTMLAttributes, { style: `background-color: ${String(mark.attrs.color)}` }),
    0,
  ],
  addCommands() {
    return {
      setHighlight: (color) => ({ commands }) => commands.setMark(this.name, { color }),
      unsetHighlight: () => ({ commands }) => commands.unsetMark(this.name),
    };
  },
});

/** Text a comment of the document is on. */
export const RelyComment = Mark.create({
  name: 'comment',
  inclusive: false,
  excludes: '',
  addAttributes() {
    return {
      comment: {
        default: null,
        parseHTML: (element: HTMLElement) => Number(element.getAttribute('data-comment')),
      },
    };
  },
  parseHTML: () => [{ tag: 'span[data-comment]' }],
  renderHTML: ({ mark, HTMLAttributes }) => [
    'span',
    mergeAttributes(HTMLAttributes, { class: 'rely-comment', 'data-comment': String(mark.attrs.comment) }),
    0,
  ],
});

function trackedChange(name: 'insertion' | 'deletion', tag: 'ins' | 'del') {
  return Mark.create({
    name,
    inclusive: false,
    excludes: name === 'insertion' ? 'deletion' : 'insertion',
    addAttributes() {
      return {
        author: { default: '', parseHTML: (element: HTMLElement) => element.getAttribute('data-author') ?? '' },
        date: { default: null, parseHTML: (element: HTMLElement) => element.getAttribute('datetime') },
      };
    },
    parseHTML: () => [{ tag }],
    renderHTML: ({ mark, HTMLAttributes }) => [
      tag,
      mergeAttributes(HTMLAttributes, {
        class: `rely-${name}`,
        'data-author': String(mark.attrs.author ?? ''),
        title: String(mark.attrs.author ?? ''),
        ...(mark.attrs.date ? { datetime: String(mark.attrs.date) } : {}),
      }),
      0,
    ],
  });
}

export const RelyInsertion = trackedChange('insertion', 'ins');
export const RelyDeletion = trackedChange('deletion', 'del');

/** Text whose formatting changed while changes were tracked, with the marks it had before. */
export const RelyFormatChange = Mark.create({
  name: 'formatChange',
  inclusive: false,
  addAttributes() {
    return {
      author: { default: '', parseHTML: (element: HTMLElement) => element.getAttribute('data-author') ?? '' },
      date: { default: null, parseHTML: (element: HTMLElement) => element.getAttribute('data-date') },
      previous: { default: [], rendered: false },
    };
  },
  parseHTML: () => [{ tag: 'span[data-format-change]' }],
  renderHTML: ({ mark, HTMLAttributes }) => [
    'span',
    mergeAttributes(HTMLAttributes, {
      class: 'rely-format-change',
      'data-format-change': '',
      'data-author': String(mark.attrs.author ?? ''),
      title: String(mark.attrs.author ?? ''),
      ...(mark.attrs.date ? { 'data-date': String(mark.attrs.date) } : {}),
    }),
    0,
  ],
});


/** Accept or reject every tracked change of the document at once. */
export const RelyTrackedChanges = Extension.create({
  name: 'relyTrackedChanges',
  addCommands() {
    const settle =
      (keep: 'insertion' | 'deletion') =>
      () =>
      ({ tr, state, dispatch }: { tr: Transaction; state: EditorState; dispatch?: (tr: Transaction) => void }) => {
        const drop = keep === 'insertion' ? 'deletion' : 'insertion';
        const keepType = state.schema.marks[keep];
        const dropType = state.schema.marks[drop];
        if (!keepType || !dropType) return false;
        const removals: [number, number][] = [];
        const formatChange = state.schema.marks.formatChange;
        state.doc.descendants((node: ProseMirrorNode, position: number) => {
          // A picture is tracked as text is.
          if (!node.isText && node.type.name !== 'image') return;
          if (dropType.isInSet(node.marks)) removals.push([position, position + node.nodeSize]);
          if (keep === 'deletion' && formatChange?.isInSet(node.marks)) {
            restoreFormatting(tr, node, position, position + node.nodeSize);
          }
        });
        if (dispatch) {
          tr.removeMark(0, state.doc.content.size, keepType);
          if (formatChange) tr.removeMark(0, state.doc.content.size, formatChange);
          deleteTrackedRanges(tr, removals);
          tr.setMeta(TRACK_SKIP, true);
          dispatch(tr);
        }
        return true;
      };
    return { acceptAllChanges: settle('insertion'), rejectAllChanges: settle('deletion') };
  },
});

/** Remove what refers to a comment or a note, for a comment or a note the person deletes. */
export const RelyReferences = Extension.create({
  name: 'relyReferences',
  addCommands() {
    const remove =
      (kind: 'comment' | 'note') =>
      (indexes: number[]) =>
      ({ tr, state, dispatch }: { tr: Transaction; state: EditorState; dispatch?: (tr: Transaction) => void }) => {
        const wanted = new Set(indexes);
        const deletions: [number, number][] = [];
        state.doc.descendants((node: ProseMirrorNode, position: number) => {
          if (kind === 'comment') {
            if (node.type.name === 'commentAnchor' && wanted.has(Number(node.attrs.comment))) {
              deletions.push([position, position + node.nodeSize]);
            }
            for (const mark of node.marks) {
              if (mark.type.name === 'comment' && wanted.has(Number(mark.attrs.comment))) {
                tr.removeMark(position, position + node.nodeSize, mark);
              }
            }
          } else if (node.type.name === 'noteReference' && wanted.has(Number(node.attrs.note))) {
            deletions.push([position, position + node.nodeSize]);
          }
        });
        if (dispatch) {
          for (const [from, to] of deletions.reverse()) tr.delete(from, to);
          tr.setMeta(TRACK_SKIP, true);
          dispatch(tr);
        }
        return true;
      };
    return { removeComments: remove('comment'), removeNoteReferences: remove('note') };
  },
});

/** A footnote or endnote reference, shown with its number. */
export const RelyNoteReference = Node.create({
  name: 'noteReference',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      note: {
        default: 0,
        parseHTML: (element: HTMLElement) => Number(element.getAttribute('data-note')),
      },
    };
  },
  parseHTML: () => [{ tag: 'sup[data-note]' }],
  renderHTML: ({ node, HTMLAttributes }) => [
    'sup',
    mergeAttributes(HTMLAttributes, { class: 'rely-note-reference', 'data-note': String(node.attrs.note) }),
    String(Number(node.attrs.note) + 1),
  ],
  renderText: ({ node }) => `[${Number(node.attrs.note) + 1}]`,
  addProseMirrorPlugins() {
    // Notes are numbered in the order the text refers to them, as Word numbers them.
    const renumber = (view: EditorView) => {
      const order = new Map<number, number>();
      view.state.doc.descendants((node, position) => {
        if (node.type.name !== this.name) return;
        const note = Number(node.attrs.note);
        if (!order.has(note)) order.set(note, order.size + 1);
        const dom = view.nodeDOM(position);
        const number = String(order.get(note));
        if (dom instanceof HTMLElement && dom.textContent !== number) dom.textContent = number;
      });
    };
    return [
      new Plugin({
        key: new PluginKey('relyNoteNumbers'),
        view: (view) => {
          renumber(view);
          return { update: renumber };
        },
      }),
    ];
  },
  addCommands() {
    return {
      insertNoteReference:
        (note) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: { note } }),
    };
  },
});

/** A comment on a point of the text rather than on a stretch of it. */
export const RelyCommentAnchor = Node.create({
  name: 'commentAnchor',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() {
    return {
      comment: {
        default: 0,
        parseHTML: (element: HTMLElement) => Number(element.getAttribute('data-comment-anchor')),
      },
    };
  },
  parseHTML: () => [{ tag: 'span[data-comment-anchor]' }],
  renderHTML: ({ node, HTMLAttributes }) => [
    'span',
    mergeAttributes(HTMLAttributes, {
      class: 'rely-comment-anchor',
      'data-comment-anchor': String(node.attrs.comment),
    }),
  ],
  renderText: () => '',
});

/** An equation, kept as its LaTeX and shown as it. */
export const RelyMath = Node.create({
  name: 'math',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      latex: { default: '', parseHTML: (element: HTMLElement) => element.getAttribute('data-latex') ?? '' },
      display: { default: false, parseHTML: (element: HTMLElement) => element.hasAttribute('data-display') },
    };
  },
  parseHTML: () => [{ tag: 'span[data-latex]' }],
  renderHTML: ({ node, HTMLAttributes }) => [
    'span',
    mergeAttributes(HTMLAttributes, {
      class: node.attrs.display ? 'rely-math rely-math-display' : 'rely-math',
      'data-latex': String(node.attrs.latex),
      ...(node.attrs.display ? { 'data-display': '' } : {}),
    }),
    String(node.attrs.latex),
  ],
  renderText: ({ node }) => `$${String(node.attrs.latex)}$`,
  addCommands() {
    return {
      insertMath:
        (latex, display = false) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: { latex, display } }),
    };
  },
});

/** Where a section of the document ends, and the next starts on a page of its own. */
export const RelySectionBreak = Node.create({
  name: 'sectionBreak',
  group: 'block',
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      section: {
        default: 0,
        parseHTML: (element: HTMLElement) => Number(element.getAttribute('data-section')),
      },
    };
  },
  parseHTML: () => [{ tag: 'div[data-section]' }],
  renderHTML: ({ node, HTMLAttributes }) => [
    'div',
    mergeAttributes(HTMLAttributes, { class: 'rely-section-break', 'data-section': String(node.attrs.section) }),
  ],
});

/**
 * Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z on a Mac as well, where TipTap binds undo and redo to Cmd only:
 * every editor of this package takes Ctrl and Cmd alike. Elsewhere Ctrl is the command key already.
 * The undo is the one of the history or, in a shared document, of the collaboration extension.
 */
export const RelyCtrlHistoryKeys = Extension.create({
  name: 'relyCtrlHistoryKeys',
  addKeyboardShortcuts() {
    const keys: Record<string, () => boolean> = {};
    if (!isApplePlatform()) return keys;
    const run = (name: 'undo' | 'redo') => () => {
      const command = (this.editor.commands as unknown as Record<string, (() => boolean) | undefined>)[name];
      return command ? command() : false;
    };
    return { 'Ctrl-z': run('undo'), 'Ctrl-y': run('redo'), 'Ctrl-Shift-z': run('redo') };
  },
});

/** Set on the transaction that adds the empty paragraph after a last list, table or heading. */
export const TRAILING_PARAGRAPH = 'relyTrailingParagraph';

/**
 * Keeps an empty paragraph after a last block that is not a paragraph, so there is a line to
 * type on below a list, a table or a heading that ends the document. The paragraph is the
 * editor's: `editorToDocumentTree` leaves it out, and the transaction that adds it is marked
 * with {@link TRAILING_PARAGRAPH} so opening a document is not reported as a change. A remote
 * change never adds one: the client that made the last block does.
 */
export const RelyTrailingParagraph = Extension.create({
  name: 'relyTrailingParagraph',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('relyTrailingParagraph'),
        appendTransaction: (transactions, _oldState, state) => {
          if (transactions.some((transaction) => transaction.getMeta('y-sync$') || transaction.getMeta('skipTrailingNode'))) {
            return null;
          }
          const last = state.doc.lastChild;
          const paragraph = state.schema.nodes.paragraph;
          if (!last || !paragraph || last.type === paragraph || last.type.name === 'sectionBreak') return null;
          return state.tr
            .insert(state.doc.content.size, paragraph.create())
            .setMeta(TRAILING_PARAGRAPH, true)
            .setMeta(TRACK_SKIP, true);
        },
      }),
    ];
  },
});

/** What the document editor is made of. */
export interface RelyDocumentExtensionOptions {
  /** The extensions of the host, added after these. */
  extensions?: AnyExtension[];
  /** Who the changes recorded while tracking is on are by. */
  author?: () => string;
  /** False leaves undo to a collaboration extension, which takes back this client's changes only. */
  history?: boolean;
  /**
   * What happens to an image pasted, dropped or inserted from HTML that names no media item:
   * `adopt` stores its fetched bytes, `maxBytes` caps them. Its source is never kept unless it
   * is a `data:` URL of a PNG, JPEG, GIF or WebP.
   */
  pastedImages?: Partial<PastedImagesOptions>;
  /**
   * `markdown` registers only what Markdown can hold (see `DocumentFeatures`): fonts, sizes,
   * colours, highlight, alignment, paragraph formats and named styles, superscript and
   * subscript, equations, comments, notes, tracked changes, section breaks, the page view's
   * pagination, the format painter, floating images and the looks of tables have no node, mark or
   * attribute, so pasted HTML cannot bring them in. `full` by default.
   */
  features?: DocumentFeatures;
  /**
   * Images the host keeps: an image with a `ref` and no `media` is drawn from what `resolve`
   * gives, and a pasted image that names a `ref` is kept by it, without its `src` (`pastedImages.keepRefs`).
   */
  externalImages?: ExternalImages;
}

/**
 * Every extension the document tree needs, so a tree loads into the editor and comes back as it
 * went in. A host building its own editor UI uses these with `documentTreeToEditor`.
 */
export function createRelyDocumentExtensions(options: RelyDocumentExtensionOptions = {}): AnyExtension[] {
  const markdown = options.features === 'markdown';
  const externalImages = options.externalImages ?? null;
  const image = (markdown ? RelyMarkdownImage : RelyImage).configure({ inline: true, allowBase64: true, externalImages });
  const pastedImages = RelyPastedImages.configure({ keepRefs: externalImages !== null, ...options.pastedImages });
  const starterKit = StarterKit.configure({
    ...(options.history === false ? { undoRedo: false as const } : {}),
    link: {
      openOnClick: false,
      autolink: true,
      protocols: ['http', 'https', 'mailto'],
      isAllowedUri: (url) => /^(https?:|mailto:)/i.test(url),
    },
    trailingNode: false,
  });
  // A host that already brings its own `taskList` or `taskItem` keeps it: registering both would
  // give TipTap two extensions of one name, the winner depending on their order.
  const hostNames = new Set((options.extensions ?? []).map((extension) => extension.name));
  const lists = [
    RelyListIdentity,
    // A checklist: `taskList` of `taskItem`s with a boolean `checked`, nested allowed. "[ ] " or
    // "[x] " at the start of a paragraph makes one. The tree has no task item: it is a list item
    // whose text starts with "☐ " or "☑ ", as the Markdown reader writes `- [ ]` and `- [x]`.
    ...(hostNames.has('taskList') ? [] : [TaskList]),
    ...(hostNames.has('taskItem') ? [] : [TaskItem.configure({ nested: true })]),
  ];
  if (markdown) {
    return [
      starterKit,
      RelyTrailingParagraph,
      ...lists,
      image,
      pastedImages,
      RelyWordPaste,
      // Column widths and the looks of a table are not Markdown's: the table is not resized.
      TableKit.configure({ table: { resizable: false } }),
      RelySearch,
      RelyCtrlHistoryKeys,
      ...(options.extensions ?? []),
    ];
  }
  return [
    starterKit,
    RelyTrailingParagraph,
    RelyAlignment,
    ...lists,
    image,
    pastedImages,
    RelyWordPaste,
    TableKit.configure({ table: { resizable: true, cellMinWidth: 30, View: RelyTableView } }),
    RelyTableLooks,
    RelySuperscript,
    RelySubscript,
    RelyTextStyle,
    RelyHighlight,
    RelyComment,
    RelyInsertion,
    RelyDeletion,
    RelyFormatChange,
    RelyTrackedChanges,
    RelyReferences,
    RelyNoteReference,
    RelyCommentAnchor,
    RelyMath,
    RelySectionBreak,
    RelyParagraphFormat,
    RelySearch,
    RelyFormatPainter,
    RelyTrackRecording.configure({ author: options.author ?? (() => '') }),
    RelyPagination,
    RelyCtrlHistoryKeys,
    ...(options.extensions ?? []),
  ];
}

