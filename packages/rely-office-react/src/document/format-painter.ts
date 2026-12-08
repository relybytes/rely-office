// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { Extension } from '@tiptap/core';
import type { Mark, Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { Alignment, ParagraphFormat } from '../model.js';
import { cleanFormat } from './formatting.js';
import { FORMATTING_MARKS, TRACK_SKIP } from './track-changes.js';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    relyFormatPainter: {
      /**
       * Copy the formatting at the selection: its text marks and the format of its paragraph.
       * `once` arms the painter for the next selection, `sticky` until it is stopped, `off`
       * (the default, as Ctrl+Shift+C) only keeps it for `pasteFormat`.
       */
      copyFormat: (mode?: FormatPainterMode) => ReturnType;
      /** Give the selection the copied formatting; a painter armed `once` turns off and forgets it. */
      pasteFormat: () => ReturnType;
      /** Turn the painter off and forget the formatting the paintbrush copied. */
      stopFormatPainter: () => ReturnType;
    };
  }
}

/** Whether the painter waits for a selection: not at all, for the next one, or until stopped. */
export type FormatPainterMode = 'off' | 'once' | 'sticky';

/** The paragraph formatting the painter copied. */
export interface PaintedParagraph {
  type: 'paragraph' | 'heading';
  level: number | null;
  align: Alignment | null;
  format: ParagraphFormat | null;
}

/** The formatting the painter copied. */
export interface PaintedFormat {
  /** The formatting marks of the source (`FORMATTING_MARKS`), as JSON. */
  marks: { type: string; attrs?: Record<string, unknown> }[];
  /** The source's paragraph, or null when it was not in a paragraph or a heading. */
  paragraph: PaintedParagraph | null;
  /** The source selection held a whole paragraph, so its paragraph formatting goes with it. */
  wholeParagraph: boolean;
}

export interface FormatPainterState {
  format: PaintedFormat | null;
  mode: FormatPainterMode;
}

export const formatPainterKey = new PluginKey<FormatPainterState>('relyFormatPainter');

/** The class the editable element takes while the painter is armed. */
export const FORMAT_PAINTING_CLASS = 'rely-format-painting';

const PAINTED_BLOCKS = new Set(['paragraph', 'heading']);

/** The painter's state of an editor state; off with nothing copied when the extension is missing. */
export function formatPainterState(state: EditorState): FormatPainterState {
  return formatPainterKey.getState(state) ?? { format: null, mode: 'off' };
}

/** Whether a selection holds a whole paragraph: it crosses into another one or covers one end to end. */
function coversParagraph(state: EditorState | Transaction): boolean {
  const { selection } = state;
  if (selection.empty) return false;
  const { $from, $to } = selection;
  if (!$from.sameParent($to)) return true;
  return $from.parent.isTextblock && $from.parentOffset === 0 && $to.parentOffset === $to.parent.content.size;
}

/** The formatting at the selection: the marks of its first text, or at the cursor, and its paragraph. */
export function readFormat(state: EditorState): PaintedFormat {
  const { selection } = state;
  let marks: readonly Mark[] | null = null;
  if (selection.empty) {
    marks = state.storedMarks ?? selection.$from.marks();
  } else {
    state.doc.nodesBetween(selection.from, selection.to, (node) => {
      if (marks !== null) return false;
      if (node.isText) {
        marks = node.marks;
        return false;
      }
      return true;
    });
  }
  const chosen: readonly Mark[] = marks ?? selection.$from.marks();
  const block = selection.$from.parent;
  let paragraph: PaintedParagraph | null = null;
  if (PAINTED_BLOCKS.has(block.type.name)) {
    const format = (block.attrs.format ?? null) as ParagraphFormat | null;
    paragraph = {
      type: block.type.name as 'paragraph' | 'heading',
      level: block.type.name === 'heading' ? Number(block.attrs.level) : null,
      align: (block.attrs.align ?? null) as Alignment | null,
      // A page break belongs to where the paragraph is, not to its look.
      format: cleanFormat({ ...(format ?? {}), pageBreakBefore: null }),
    };
  }
  return {
    marks: chosen
      .filter((mark) => FORMATTING_MARKS.has(mark.type.name))
      .map((mark) => mark.toJSON() as { type: string; attrs?: Record<string, unknown> }),
    paragraph,
    wholeParagraph: coversParagraph(state),
  };
}

/** Give one paragraph or heading the copied paragraph formatting, keeping its own page break. */
function paintBlock(tr: Transaction, node: ProseMirrorNode, position: number, paragraph: PaintedParagraph): void {
  const schema = tr.doc.type.schema;
  let type = schema.nodes[paragraph.type] ?? node.type;
  if (type !== node.type) {
    const $position = tr.doc.resolve(position);
    const index = $position.index();
    // A list item starts with a paragraph: the type changes only where the parent allows it.
    if (!$position.parent.canReplaceWith(index, index + 1, type)) type = node.type;
  }
  const own = (node.attrs.format ?? null) as ParagraphFormat | null;
  const attrs: Record<string, unknown> = {
    ...node.attrs,
    align: paragraph.align,
    format: cleanFormat({ ...(paragraph.format ?? {}), pageBreakBefore: own?.pageBreakBefore ?? null }),
  };
  // A heading kept as one (its parent allows no paragraph there) keeps its level.
  if (type.name === 'heading') attrs.level = paragraph.type === 'heading' ? paragraph.level : node.attrs.level;
  else delete attrs.level;
  tr.setNodeMarkup(position, type, attrs);
}

/**
 * Put a copied formatting on the selection of `tr`: its formatting marks are cleared and the
 * copied ones set (links, comments and tracked changes are left alone), and the paragraph
 * formatting goes on every paragraph the selection touches when the source held a whole
 * paragraph or the selection does. At the cursor the marks become the ones typed next.
 */
export function applyFormat(tr: Transaction, format: PaintedFormat): void {
  const schema = tr.doc.type.schema;
  const marks = format.marks.flatMap((json) => {
    const type = schema.marks[json.type];
    return type ? [type.create(json.attrs ?? {})] : [];
  });
  const { selection } = tr;
  const { from, to, empty, $from } = selection;
  if (empty) {
    tr.setStoredMarks([...$from.marks().filter((mark) => !FORMATTING_MARKS.has(mark.type.name)), ...marks]);
  } else {
    for (const name of FORMATTING_MARKS) {
      const type = schema.marks[name];
      if (type) tr.removeMark(from, to, type);
    }
    for (const mark of marks) tr.addMark(from, to, mark);
  }
  const paragraph = format.paragraph;
  if (!paragraph || !(format.wholeParagraph || coversParagraph(tr))) return;
  const blocks: [ProseMirrorNode, number][] = [];
  if (empty) {
    if ($from.depth > 0 && PAINTED_BLOCKS.has($from.parent.type.name)) blocks.push([$from.parent, $from.before()]);
  } else {
    tr.doc.nodesBetween(from, to, (node, position) => {
      if (!node.isTextblock) return true;
      if (PAINTED_BLOCKS.has(node.type.name)) blocks.push([node, position]);
      return false;
    });
  }
  for (const [node, position] of blocks) paintBlock(tr, node, position, paragraph);
}

/**
 * The painter once the paintbrush is done: off, and with nothing copied, so Ctrl+Shift+V goes
 * back to the browser's paste as plain text. Only Ctrl+Shift+C keeps a format for Ctrl+Shift+V.
 */
const PAINTER_DONE: FormatPainterState = { format: null, mode: 'off' };

/** A transaction that only changes the painter's state: not undone, not recorded as a change. */
function painterMeta(tr: Transaction, next: Partial<FormatPainterState>): Transaction {
  return tr.setMeta(formatPainterKey, next).setMeta('addToHistory', false).setMeta(TRACK_SKIP, true);
}

/** Paint the selection of a view with the copied formatting, as one step of undo. */
function paint(view: EditorView): boolean {
  const { format, mode } = formatPainterState(view.state);
  if (!format) return false;
  const tr = view.state.tr;
  applyFormat(tr, format);
  if (mode === 'once') tr.setMeta(formatPainterKey, PAINTER_DONE);
  view.dispatch(tr);
  return true;
}

/**
 * The format painter, as Word's: copy the formatting of the selection, then paint it on the
 * next selection made with the mouse or the keyboard (Shift released), once or until Escape.
 * Ctrl+Shift+C copies and Ctrl+Shift+V pastes the formatting, as in Word; Ctrl+Shift+V with
 * nothing copied is left to the browser (paste as plain text). The paintbrush forgets its
 * format when it is done, so it never takes Ctrl+Shift+V away from the paste as plain text the
 * menu offers with it. Painting is an ordinary
 * transaction, so undo takes it back in one step and a shared document carries it.
 */
export const RelyFormatPainter = Extension.create({
  name: 'relyFormatPainter',
  addCommands() {
    return {
      copyFormat:
        (mode = 'off') =>
        ({ state, tr, dispatch }) => {
          if (dispatch) painterMeta(tr, { format: readFormat(state), mode });
          return true;
        },
      pasteFormat:
        () =>
        ({ state, tr, dispatch }) => {
          const { format, mode } = formatPainterState(state);
          if (!format) return false;
          if (dispatch) {
            applyFormat(tr, format);
            if (mode === 'once') tr.setMeta(formatPainterKey, PAINTER_DONE);
          }
          return true;
        },
      stopFormatPainter:
        () =>
        ({ state, tr, dispatch }) => {
          if (formatPainterState(state).mode === 'off') return false;
          if (dispatch) painterMeta(tr, PAINTER_DONE);
          return true;
        },
    };
  },
  addKeyboardShortcuts() {
    return {
      'Mod-Shift-c': () => this.editor.commands.copyFormat('off'),
      'Mod-Shift-v': () => formatPainterState(this.editor.state).format !== null && this.editor.commands.pasteFormat(),
    };
  },
  addProseMirrorPlugins() {
    let pointerDown = false;
    return [
      new Plugin<FormatPainterState>({
        key: formatPainterKey,
        state: {
          init: () => ({ format: null, mode: 'off' }),
          apply: (tr, value) => {
            const next = tr.getMeta(formatPainterKey) as Partial<FormatPainterState> | undefined;
            return next ? { ...value, ...next } : value;
          },
        },
        props: {
          attributes: (state): Record<string, string> =>
            formatPainterState(state).mode === 'off' ? {} : { class: FORMAT_PAINTING_CLASS },
          handleKeyDown: (view, event) => {
            if (event.key !== 'Escape' || formatPainterState(view.state).mode === 'off') return false;
            view.dispatch(painterMeta(view.state.tr, { mode: 'off' }));
            return true;
          },
          handleDOMEvents: {
            mousedown: (view) => {
              pointerDown = formatPainterState(view.state).mode !== 'off';
              return false;
            },
            keyup: (view, event) => {
              // A selection made with Shift and the arrows ends when Shift is let go.
              if (event.key !== 'Shift') return false;
              if (formatPainterState(view.state).mode === 'off' || view.state.selection.empty) return false;
              paint(view);
              return false;
            },
          },
        },
        view: (view) => {
          const owner = view.dom.ownerDocument;
          let timer: ReturnType<typeof setTimeout> | null = null;
          // The selection a drag makes is settled after the mouse is let go, wherever it is.
          const onMouseUp = () => {
            if (!pointerDown) return;
            pointerDown = false;
            if (timer !== null) clearTimeout(timer);
            timer = setTimeout(() => {
              timer = null;
              if (view.isDestroyed) return;
              if (formatPainterState(view.state).mode === 'off' || view.state.selection.empty) return;
              paint(view);
            }, 0);
          };
          owner.addEventListener('mouseup', onMouseUp);
          return {
            destroy: () => {
              owner.removeEventListener('mouseup', onMouseUp);
              if (timer !== null) clearTimeout(timer);
            },
          };
        },
      }),
    ];
  },
});
