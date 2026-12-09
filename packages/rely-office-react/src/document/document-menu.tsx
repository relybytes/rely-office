// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// The context menu of the document editor: what the text, a link, a table or an image under the
// pointer or the caret offers, built from the editor's own commands.

import type { Editor } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { deleteKeyHint } from '../keyboard.js';
import type { ContextMenuItem } from '../menu/context-menu.js';
import { pasteMenuItem, readClipboard, writeClipboardText } from '../menu/clipboard.js';
import type { DocumentFeatures } from './features.js';
import type { DocumentEditorLabels } from './labels.js';
import { removeFormattingMarks } from './track-changes.js';

/** What the menu needs of the editor around it. */
export interface DocumentMenuContext {
  editor: Editor;
  labels: DocumentEditorLabels;
  editable: boolean;
  /** Open the toolbar's link field, for a new link or the one at the caret; absent without a toolbar. */
  onLink?: () => void;
  /** Comment the selection; absent where comments cannot be added. */
  onComment?: () => void;
  /** Ask for the alternative text of the chosen image. */
  onAltText?: () => void;
  /** `markdown` leaves out the format painter and merging and splitting table cells. */
  features?: DocumentFeatures;
}

/** Run the browser's own copy or cut on the editor's selection; false where it does not run. */
function browserCommand(name: 'copy' | 'cut'): boolean {
  try {
    return typeof document !== 'undefined' && typeof document.execCommand === 'function' && document.execCommand(name);
  } catch {
    return false;
  }
}

function selectedText(editor: Editor): string {
  const { from, to } = editor.state.selection;
  return editor.state.doc.textBetween(from, to, '\n', ' ');
}

/**
 * Copy the selection: the browser's copy command, so the editor puts its own HTML and text on
 * the clipboard; where it does not run, the plain text.
 */
export function copySelection(editor: Editor): void {
  editor.commands.focus();
  if (!browserCommand('copy')) writeClipboardText(selectedText(editor));
}

/** Cut the selection, as `copySelection` copies it, then take it out. */
export function cutSelection(editor: Editor): void {
  editor.commands.focus();
  if (browserCommand('cut')) return;
  writeClipboardText(selectedText(editor));
  editor.chain().focus().deleteSelection().run();
}

/**
 * Paste the system clipboard at the selection, through the editor's own paste handling (images
 * adopted, styles mapped); `plain` pastes its text alone. Nothing happens when the browser does
 * not let the page read the clipboard.
 */
export async function pasteClipboard(editor: Editor, plain: boolean): Promise<void> {
  const read = await readClipboard({ html: !plain });
  if (!read || editor.isDestroyed) return;
  editor.commands.focus();
  if (!plain && read.html) editor.view.pasteHTML(read.html);
  else editor.view.pasteText(read.text);
}

/**
 * Put the selection where a right click landed: an image is chosen whole, a click inside the
 * selection keeps it, anywhere else moves the caret there. Without a layout to ask (no
 * coordinates), the selection stays.
 */
export function selectAtPoint(editor: Editor, x: number, y: number): void {
  const { view, state } = editor;
  let found: { pos: number; inside: number } | null = null;
  try {
    found = view.posAtCoords({ left: x, top: y });
  } catch {
    found = null;
  }
  if (!found) return;
  const inside = found.inside >= 0 ? state.doc.nodeAt(found.inside) : null;
  if (inside?.type.name === 'image') {
    view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, found.inside)));
    return;
  }
  const { from, to } = state.selection;
  if (found.pos >= from && found.pos <= to && from !== to) return;
  view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, found.pos)));
}

/** The entries of the menu for where the selection is. */
export function documentMenuItems(context: DocumentMenuContext): ContextMenuItem[] {
  const { editor, labels, editable, onLink, onComment, onAltText } = context;
  const full = context.features !== 'markdown';
  const { selection } = editor.state;
  const empty = selection.empty;
  const image = selection instanceof NodeSelection && selection.node.type.name === 'image';
  const copy: ContextMenuItem = { id: 'copy', label: labels.copy, shortcut: 'Ctrl+C', disabled: empty, run: () => copySelection(editor) };
  const selectAll: ContextMenuItem = { id: 'selectAll', label: labels.selectAll, shortcut: 'Ctrl+A', run: () => editor.chain().focus().selectAll().run() };
  if (!editable) return [copy, selectAll];

  const chain = () => editor.chain().focus();
  if (image) {
    return [
      { id: 'cut', label: labels.cut, shortcut: 'Ctrl+X', run: () => cutSelection(editor) },
      copy,
      ...(onAltText ? [{ id: 'altText', label: labels.editAltText, run: onAltText }] : []),
      { id: 'deleteImage', label: labels.deleteImage, shortcut: deleteKeyHint(labels.deleteKey), destructive: true, separator: true, run: () => chain().deleteSelection().run() },
    ];
  }

  const paste = pasteMenuItem(labels, { internal: false, run: () => void pasteClipboard(editor, false) });
  const items: ContextMenuItem[] = [
    { id: 'cut', label: labels.cut, shortcut: 'Ctrl+X', disabled: empty, run: () => cutSelection(editor) },
    copy,
    paste,
    { ...paste, id: 'pastePlainText', label: labels.pastePlainText, shortcut: 'Ctrl+Shift+V', run: () => void pasteClipboard(editor, true) },
    selectAll,
    ...(full ? [{ id: 'formatPainter', label: labels.formatPainter, separator: true, run: () => chain().copyFormat('once').run() }] : []),
    {
      id: 'clearFormatting',
      label: labels.clearFormatting,
      separator: !full,
      run: () => chain().command(removeFormattingMarks).clearNodes().run(),
    },
  ];

  const link = editor.isActive('link');
  if (link) {
    const href = (editor.getAttributes('link').href as string | undefined) ?? '';
    items.push(
      {
        id: 'openLink',
        label: labels.openLink,
        separator: true,
        disabled: href === '',
        run: () => {
          if (typeof window !== 'undefined') window.open(href, '_blank', 'noopener,noreferrer');
        },
      },
      { id: 'copyLinkAddress', label: labels.copyLinkAddress, disabled: href === '', run: () => void writeClipboardText(href) },
      ...(onLink ? [{ id: 'editLink', label: labels.editLink, run: onLink }] : []),
      { id: 'removeLink', label: labels.removeLink, run: () => chain().extendMarkRange('link').unsetLink().run() },
    );
  } else if (onLink) {
    items.push({ id: 'insertLink', label: labels.insertLink, shortcut: 'Ctrl+K', separator: true, run: onLink });
  }
  if (onComment) {
    items.push({ id: 'addComment', label: labels.addComment, separator: !onLink && !link, disabled: empty, run: onComment });
  }

  if (editor.isActive('taskItem')) {
    const done = editor.getAttributes('taskItem').checked === true;
    items.push({
      id: 'toggleTask',
      label: done ? labels.markTaskNotDone : labels.markTaskDone,
      separator: true,
      run: () => chain().updateAttributes('taskItem', { checked: !done }).run(),
    });
  }

  if (editor.isActive('table')) {
    const can = editor.can();
    items.push(
      { id: 'insertRowAbove', label: labels.insertRowAbove, separator: true, run: () => chain().addRowBefore().run() },
      { id: 'insertRowBelow', label: labels.insertRowBelow, run: () => chain().addRowAfter().run() },
      { id: 'insertColumnLeft', label: labels.insertColumnLeft, run: () => chain().addColumnBefore().run() },
      { id: 'insertColumnRight', label: labels.insertColumnRight, run: () => chain().addColumnAfter().run() },
      { id: 'deleteRow', label: labels.deleteRow, separator: true, run: () => chain().deleteRow().run() },
      { id: 'deleteColumn', label: labels.deleteColumn, run: () => chain().deleteColumn().run() },
      // A Markdown table has no merged cells.
      ...(full
        ? [
            { id: 'mergeCells', label: labels.mergeCells, disabled: !can.mergeCells(), run: () => chain().mergeCells().run() },
            { id: 'splitCell', label: labels.splitCell, disabled: !can.splitCell(), run: () => chain().splitCell().run() },
          ]
        : []),
      { id: 'deleteTable', label: labels.deleteTable, destructive: true, run: () => chain().deleteTable().run() },
    );
  }
  return items;
}

/** The small form that sets the alternative text of the chosen image. */
export function AltTextDialog({
  labels,
  initial,
  x,
  y,
  onApply,
  onClose,
}: Readonly<{
  labels: DocumentEditorLabels;
  initial: string;
  x: number;
  y: number;
  onApply: (alt: string) => void;
  onClose: () => void;
}>): ReactElement {
  const [alt, setAlt] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.select(), []);
  return (
    <form
      className="rely-toolbar-panel rely-document-alt-text"
      role="dialog"
      aria-label={labels.editAltText}
      style={{ position: 'fixed', left: x, top: y }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        onApply(alt.trim());
      }}
    >
      <input ref={input} type="text" aria-label={labels.altText} value={alt} onChange={(event) => setAlt(event.target.value)} />
      <button type="submit">{labels.apply}</button>
      <button type="button" onClick={onClose}>
        {labels.cancel}
      </button>
    </form>
  );
}
