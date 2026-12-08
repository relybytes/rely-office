// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef } from 'react';
import { DocumentEditor, type DocumentEditorHandle } from './document-editor.js';
import type { EditorDocument } from './editor-document.js';
import { ITALIAN_DOCUMENT_EDITOR_LABELS } from './labels.js';
import { mediaDataUrl } from './media.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const LOGO = { index: 0, contentType: 'image/png', bytes: PNG };

function document(content: unknown[]): EditorDocument {
  return {
    content: { type: 'doc', content },
    media: [LOGO],
    aside: {
      notes: [],
      comments: [],
      headersFooters: { header: [], footer: [] },
      page: { widthTwips: 11906, heightTwips: 16838, marginsTwips: [1440, 1440, 1440, 1440] },
    },
  } as unknown as EditorDocument;
}

const paragraph = (text: string, marks?: unknown[]) => ({ type: 'paragraph', content: [{ type: 'text', text, ...(marks ? { marks } : {}) }] });

const cell = (text: string) => ({ type: 'tableCell', content: [paragraph(text)] });
const table = {
  type: 'table',
  content: [
    { type: 'tableRow', content: [cell('a'), cell('b')] },
    { type: 'tableRow', content: [cell('c'), cell('d')] },
  ],
};

async function mount(content: unknown[], props: Partial<Parameters<typeof DocumentEditor>[0]> = {}) {
  const ref = createRef<DocumentEditorHandle>();
  render(
    <DocumentEditor
      ref={ref}
      document={document(content)}
      onImageFile={(file) => file.arrayBuffer().then((buffer) => new Uint8Array(buffer))}
      {...props}
    />,
  );
  await waitFor(() => expect(ref.current?.editor).toBeTruthy());
  const editor = ref.current!.editor!;
  return { editor, surface: editor.view.dom as HTMLElement };
}

const actions = (menu: HTMLElement) => [...menu.querySelectorAll('[role^="menuitem"]')].map((item) => item.getAttribute('data-action'));

function openMenu(surface: HTMLElement): HTMLElement {
  fireEvent.keyDown(surface, { key: 'F10', shiftKey: true });
  return screen.getByRole('menu');
}

// jsdom has no ClipboardEvent, which the editor's paste of a text makes.
beforeAll(() => {
  if (typeof globalThis.ClipboardEvent === 'undefined') {
    Object.defineProperty(globalThis, 'ClipboardEvent', { value: class extends Event {}, configurable: true });
  }
});

afterEach(() => Reflect.deleteProperty(navigator, 'clipboard'));

describe('the document context menu', () => {
  test('wraps the page without a second content box, in either view', async () => {
    for (const pageView of [false, true]) {
      const { surface } = await mount([paragraph('Verbale')], { pageView });
      // Only the editable element carries the content class: its padding and its page margins
      // apply once, so the lines wrap as the document's page does.
      expect(surface.classList.contains('rely-document-content')).toBe(true);
      expect(globalThis.document.querySelectorAll('.rely-document-content')).toHaveLength(1);
      expect(surface.closest('.rely-document-surface')).not.toBeNull();
      cleanup();
    }
  });

  test('offers the clipboard, the painter, a link and a comment on the text', async () => {
    const { editor, surface } = await mount([paragraph('Verbale della riunione')]);
    act(() => void editor.commands.setTextSelection({ from: 1, to: 8 }));
    const menu = openMenu(surface);
    expect(menu.getAttribute('aria-label')).toBe('Document actions');
    expect(actions(menu)).toEqual(['cut', 'copy', 'paste', 'pastePlainText', 'selectAll', 'formatPainter', 'clearFormatting', 'insertLink', 'addComment']);
    // jsdom has no clipboard the page may read: Paste points to Ctrl+V.
    expect(within(menu).getByRole('menuitem', { name: 'Paste' }).getAttribute('aria-disabled')).toBe('true');

    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Add comment' }));
    expect(screen.queryByRole('menu')).toBeNull();
    let commented = false;
    editor.state.doc.descendants((node) => {
      if (node.marks.some((mark) => mark.type.name === 'comment')) commented = true;
    });
    expect(commented).toBe(true);
  });

  test('Insert link opens the toolbar field, and the caret in a link offers open, copy, edit and remove', async () => {
    const { editor, surface } = await mount([paragraph('Sito', [{ type: 'link', attrs: { href: 'https://relybytes.com' } }])]);
    act(() => void editor.commands.setTextSelection(2));
    const menu = openMenu(surface);
    expect(actions(menu)).toEqual(expect.arrayContaining(['openLink', 'copyLinkAddress', 'editLink', 'removeLink']));
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Open link' }));
    expect(open).toHaveBeenCalledWith('https://relybytes.com', '_blank', 'noopener,noreferrer');
    open.mockRestore();

    fireEvent.click(within(openMenu(surface)).getByRole('menuitem', { name: 'Edit link' }));
    expect((screen.getByRole('textbox', { name: 'Address' }) as HTMLInputElement).value).toBe('https://relybytes.com');

    fireEvent.click(within(openMenu(surface)).getByRole('menuitem', { name: 'Remove link' }));
    expect(editor.isActive('link')).toBe(false);
  });

  test('copies the selection and pastes the clipboard, as it is or as plain text', async () => {
    const writeText = vi.fn(async () => undefined);
    const readText = vi.fn(async () => 'incollato');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText, readText }, configurable: true });
    const { editor, surface } = await mount([paragraph('Verbale')]);
    act(() => void editor.commands.setTextSelection({ from: 1, to: 4 }));
    fireEvent.click(within(openMenu(surface)).getByRole('menuitem', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('Ver');

    fireEvent.click(within(openMenu(surface)).getByRole('menuitem', { name: 'Cut' }));
    expect(editor.state.doc.textContent).toBe('bale');

    act(() => void editor.commands.setTextSelection(5));
    const pasteMenu = openMenu(surface);
    await act(async () => {
      fireEvent.click(within(pasteMenu).getByRole('menuitem', { name: 'Paste as plain text' }));
    });
    expect(editor.state.doc.textContent).toBe('baleincollato');

    fireEvent.click(within(openMenu(surface)).getByRole('menuitem', { name: 'Select all' }));
    expect(editor.state.selection.from).toBe(0);
    expect(editor.state.selection.to).toBe(editor.state.doc.content.size);
  });

  test('a table offers rows, columns, merge, split and delete', async () => {
    const { editor, surface } = await mount([table]);
    act(() => void editor.commands.setTextSelection(4));
    const menu = openMenu(surface);
    expect(actions(menu)).toEqual(
      expect.arrayContaining([
        'insertRowAbove',
        'insertRowBelow',
        'insertColumnLeft',
        'insertColumnRight',
        'deleteRow',
        'deleteColumn',
        'mergeCells',
        'splitCell',
        'deleteTable',
      ]),
    );
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Insert row above' }));
    let rows = 0;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'tableRow') rows += 1;
    });
    expect(rows).toBe(3);
    fireEvent.click(within(openMenu(surface)).getByRole('menuitem', { name: 'Insert column right' }));
    expect(editor.state.doc.firstChild!.firstChild!.childCount).toBe(3);
    fireEvent.click(within(openMenu(surface)).getByRole('menuitem', { name: 'Delete table' }));
    let tables = 0;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'table') tables += 1;
    });
    expect(tables).toBe(0);
  });

  test('an image offers cut, copy, alt text and delete', async () => {
    const { editor, surface } = await mount([
      { type: 'paragraph', content: [{ type: 'image', attrs: { src: mediaDataUrl(LOGO), alt: 'logo', media: 0 } }] },
    ]);
    act(() => void editor.commands.setNodeSelection(1));
    const menu = openMenu(surface);
    expect(actions(menu)).toEqual(['cut', 'copy', 'altText', 'deleteImage']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Edit alt text' }));
    const field = screen.getByRole('textbox', { name: 'Alt text' });
    expect((field as HTMLInputElement).value).toBe('logo');
    fireEvent.change(field, { target: { value: 'Logo di Relybytes' } });

    fireEvent.submit(field.closest('form')!);
    let alt: unknown;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'image') alt = node.attrs.alt;
    });
    expect(alt).toBe('Logo di Relybytes');

    act(() => void editor.commands.setNodeSelection(1));
    fireEvent.click(within(openMenu(surface)).getByRole('menuitem', { name: 'Delete image' }));
    let images = 0;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'image') images += 1;
    });
    expect(images).toBe(0);
  });

  test('a document that cannot be changed offers Copy and Select all, in Italian too', async () => {
    const { editor, surface } = await mount([paragraph('Sola lettura')], { editable: false, labels: ITALIAN_DOCUMENT_EDITOR_LABELS });
    act(() => void editor.commands.setTextSelection({ from: 1, to: 5 }));
    const menu = openMenu(surface);
    expect(menu.getAttribute('aria-label')).toBe('Azioni sul documento');
    expect(actions(menu)).toEqual(['copy', 'selectAll']);
  });

  test('a right click opens it and Ctrl or Shift with it keeps the browser menu for spelling', async () => {
    const { surface } = await mount([paragraph('Testo')]);
    // A right click on the page puts the focus there, as a press does.
    surface.focus();
    expect(fireEvent.contextMenu(surface, { ctrlKey: true })).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(fireEvent.contextMenu(surface, { shiftKey: true })).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(fireEvent.contextMenu(surface, { clientX: 10, clientY: 10 })).toBe(false);
    const menu = screen.getByRole('menu');
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(window.document.activeElement).toBe(surface);
    // The Menu key opens it too; AltGr+F10 does not.
    fireEvent.keyDown(surface, { key: 'F10', shiftKey: true, ctrlKey: true, altKey: true });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.keyDown(surface, { key: 'ContextMenu' });
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  test('a field of the page, such as the link field, keeps its own keys', async () => {
    const { editor, surface } = await mount([paragraph('Sito')]);
    act(() => void editor.commands.setTextSelection({ from: 1, to: 3 }));
    fireEvent.click(within(openMenu(surface)).getByRole('menuitem', { name: 'Insert link' }));
    const field = screen.getByRole('textbox', { name: 'Address' });
    fireEvent.keyDown(field, { key: 'F10', shiftKey: true });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
