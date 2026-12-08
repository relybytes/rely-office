// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Regression tests for the document editor: browser keys with the context menu open, Clear
// formatting, find and replace with tracked changes, structural tracked deletions, Ctrl+K,
// Ctrl+F, the toolbar's aria-pressed and Ctrl+Shift+V after the format painter.

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createRef } from 'react';
import { DocumentEditor, type DocumentEditorHandle } from './document-editor.js';
import type { EditorDocument } from './editor-document.js';
import { createRelyDocumentExtensions } from './extensions.js';
import { findMatches, searchKey } from './search.js';

function document(content: unknown[]): EditorDocument {
  return {
    content: { type: 'doc', content },
    media: [],
    aside: {
      notes: [],
      comments: [{ author: 'Anna', date: '', blocks: [], resolved: false }],
      headersFooters: { header: [], footer: [] },
      page: { widthTwips: 11906, heightTwips: 16838, marginsTwips: [1440, 1440, 1440, 1440] },
    },
  } as unknown as EditorDocument;
}

const text = (value: string, marks?: unknown[]) => ({ type: 'text', text: value, ...(marks ? { marks } : {}) });
const paragraph = (...content: unknown[]) => ({ type: 'paragraph', content });

async function mount(content: unknown[], props: Partial<Parameters<typeof DocumentEditor>[0]> = {}) {
  const ref = createRef<DocumentEditorHandle>();
  const view = render(<DocumentEditor ref={ref} document={document(content)} author={{ name: 'Anna' }} {...props} />);
  await waitFor(() => expect(ref.current?.editor).toBeTruthy());
  const editor = ref.current!.editor!;
  return { ref, editor, surface: editor.view.dom as HTMLElement, root: view.container.querySelector('.rely-document-editor') as HTMLElement };
}

function openMenu(surface: HTMLElement): HTMLElement {
  fireEvent.keyDown(surface, { key: 'F10', shiftKey: true });
  return screen.getByRole('menu');
}

function marked(doc: ProseMirrorNode, mark: string): string {
  let found = '';
  doc.descendants((node) => {
    if (node.isText && node.marks.some((each) => each.type.name === mark)) found += node.text;
  });
  return found;
}

beforeAll(() => {
  if (typeof globalThis.ClipboardEvent === 'undefined') {
    Object.defineProperty(globalThis, 'ClipboardEvent', { value: class extends Event {}, configurable: true });
  }
});

describe('browser keys with the context menu open', () => {
  test('Ctrl+R, Ctrl+D and Ctrl+S never reach the browser while the menu has the focus', async () => {
    const onSaveShortcut = vi.fn();
    const { surface } = await mount([paragraph(text('Verbale'))], { onSaveShortcut });
    const menu = openMenu(surface);
    const item = within(menu).getAllByRole('menuitem')[0]!;
    // fireEvent returns false when the default was prevented.
    expect(fireEvent.keyDown(item, { key: 'r', ctrlKey: true })).toBe(false); // reload: the unsaved document is lost
    expect(fireEvent.keyDown(item, { key: 'd', ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(item, { key: 's', ctrlKey: true })).toBe(false);
    expect(onSaveShortcut).toHaveBeenCalledTimes(1);
  });
});

describe('Clear formatting', () => {
  test('keeps tracked changes, comments and links', async () => {
    const { editor, surface } = await mount([
      paragraph(
        text('Il '),
        text('gatto', [{ type: 'deletion', attrs: { author: 'Anna', date: null } }]),
        text(' e ', [{ type: 'comment', attrs: { comment: 0 } }]),
        text('sito', [{ type: 'link', attrs: { href: 'https://relybytes.com' } }]),
      ),
    ]);
    act(() => void editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 }));
    fireEvent.click(within(openMenu(surface)).getByRole('menuitem', { name: 'Clear formatting' }));
    // Only formatting goes: the tracked deletion, the comment's range and the link stay.
    expect(marked(editor.state.doc, 'deletion')).toBe('gatto');
    expect(marked(editor.state.doc, 'comment')).toBe(' e ');
    expect(marked(editor.state.doc, 'link')).toBe('sito');
  });
});

describe('find and replace with track changes on', () => {
  test('a replaced match is no match any more, and Replace does not insert the text again', async () => {
    const { editor } = await mount([paragraph(text('il gatto dorme'))], { trackChanges: true });
    act(() => void editor.commands.setSearch('gatto'));
    act(() => void editor.commands.replaceMatch('cane'));
    expect(marked(editor.state.doc, 'insertion')).toBe('cane');
    // The deleted "gatto" is no match any more.
    expect(searchKey.getState(editor.state)!.matches).toHaveLength(0);
    act(() => void editor.commands.replaceMatch('cane'));
    act(() => void editor.commands.replaceMatch('cane'));
    expect(marked(editor.state.doc, 'insertion')).toBe('cane');
  });

  test('Replace all twice does not grow the document', async () => {
    const { editor } = await mount([paragraph(text('gatto e gatto'))], { trackChanges: true });
    act(() => void editor.commands.setSearch('gatto'));
    act(() => void editor.commands.replaceAllMatches('cane'));
    const once = editor.state.doc.textContent;
    act(() => void editor.commands.replaceAllMatches('cane'));
    expect(editor.state.doc.textContent).toBe(once);
  });
});

describe('Ctrl+K', () => {
  test('opens the link field the context menu advertises with Ctrl+K', async () => {
    const { editor, surface } = await mount([paragraph(text('Verbale'))]);
    act(() => void editor.commands.setTextSelection({ from: 1, to: 4 }));
    const menu = openMenu(surface);
    const insertLink = within(menu).getByRole('menuitem', { name: 'Insert link' });
    expect(insertLink.textContent).toContain('Ctrl+K');
    fireEvent.keyDown(menu, { key: 'Escape' });
    // The key opens the link field, and never reaches the browser (Chrome's address bar).
    expect(fireEvent.keyDown(surface, { key: 'k', ctrlKey: true })).toBe(false);
    expect(screen.queryByRole('textbox', { name: 'Address' })).not.toBeNull();
  });
});

describe('toolbar aria', () => {
  test('only toggle buttons carry aria-pressed', async () => {
    await mount([paragraph(text('Verbale'))]);
    // Undo, Redo, Insert table, Image, Find... are announced as toggle buttons "not pressed".
    for (const name of ['Undo', 'Insert image', 'Insert table', 'Insert footnote', 'Accept all changes']) {
      const button = screen.queryByRole('button', { name });
      if (button) expect([name, button.getAttribute('aria-pressed')]).toEqual([name, null]);
    }
    expect(screen.getByRole('button', { name: 'Bold' }).getAttribute('aria-pressed')).toBe('false');
  });
});

describe('link field opened from the menu over the find panel', () => {
  test('the find highlights go when the find panel closes', async () => {
    const { editor, surface } = await mount([paragraph(text('Sito', [{ type: 'link', attrs: { href: 'https://relybytes.com' } }]), text(' sito'))]);
    fireEvent.click(screen.getByRole('button', { name: 'Find and replace' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find' }), { target: { value: 'sito' } });
    expect(searchKey.getState(editor.state)!.matches).toHaveLength(2);
    act(() => void editor.commands.setTextSelection(2));
    fireEvent.click(within(openMenu(surface)).getByRole('menuitem', { name: 'Edit link' }));
    expect(screen.queryByRole('searchbox', { name: 'Find' })).toBeNull();
    // The find panel is gone, and its highlights with it.
    expect(searchKey.getState(editor.state)!.matches).toHaveLength(0);
  });
});

describe('Ctrl+Shift+V after the format painter', () => {
  test('pastes as plain text, as the context menu hint says', async () => {
    const { editor, surface } = await mount([paragraph(text('Verbale', [{ type: 'bold' }]), text(' firmato'))]);
    act(() => void editor.commands.setTextSelection({ from: 1, to: 4 }));
    fireEvent.click(within(openMenu(surface)).getByRole('menuitem', { name: 'Paint format' }));
    act(() => void editor.commands.setTextSelection({ from: 9, to: 12 }));
    act(() => void editor.commands.pasteFormat());
    const menu = openMenu(surface);
    expect(within(menu).getByRole('menuitem', { name: 'Paste as plain text' }).textContent).toContain('Ctrl+Shift+V');
    fireEvent.keyDown(menu, { key: 'Escape' });
    // Default not prevented: the browser pastes as plain text instead of the format being painted again.
    expect(fireEvent.keyDown(surface, { key: 'V', code: 'KeyV', keyCode: 86, ctrlKey: true, shiftKey: true })).toBe(true);
  });
});

describe('search with letters whose lower case is longer', () => {
  test('finds a word after a Turkish dotted I', () => {
    const editor = new Editor({ extensions: createRelyDocumentExtensions(), content: '<p>İstanbul e Roma</p>' });
    // "İ".toLocaleLowerCase() is two code units: the offsets of the rest of the line shift by one.
    expect(findMatches(editor.state.doc, 'roma', false)).toEqual([{ from: 12, to: 16 }]);
    editor.destroy();
  });
});

describe('Ctrl+F with the find panel already open', () => {
  test('moves the focus back to the find box', async () => {
    const { surface } = await mount([paragraph(text('il gatto dorme'))]);
    fireEvent.keyDown(surface, { key: 'f', ctrlKey: true });
    const box = await screen.findByRole('searchbox', { name: 'Find' });
    act(() => surface.focus());
    expect(globalThis.document.activeElement).not.toBe(box);
    // The browser's find is blocked, and the open find box takes the focus back.
    expect(fireEvent.keyDown(surface, { key: 'f', ctrlKey: true })).toBe(false);
    expect(globalThis.document.activeElement).toBe(box);
  });
});

describe('a table deleted while changes are tracked', () => {
  test('is gone once the change is accepted, not left as an empty grid', () => {
    const editor = new Editor({
      extensions: createRelyDocumentExtensions({ author: () => 'Anna' }),
      content: '<table><tr><td><p>a</p></td><td><p>b</p></td></tr><tr><td><p>c</p></td><td><p>d</p></td></tr></table><p>x</p>',
    });
    editor.commands.setTrackChanges(true);
    // Delete table (context menu or toolbar), then Accept all changes.
    editor.chain().setTextSelection(3).deleteTable().run();
    editor.commands.acceptAllChanges();
    const types: string[] = [];
    editor.state.doc.descendants((node) => {
      types.push(node.type.name);
      return true;
    });
    // No empty grid is left behind.
    expect(types).not.toContain('table');
    editor.destroy();
  });
});

describe('accepting tracked deletions across blocks', () => {
  const types = (editor: Editor) => {
    const found: string[] = [];
    editor.state.doc.descendants((node) => {
      found.push(node.type.name);
      return true;
    });
    return found;
  };

  test('a deleted row goes once the change is accepted, the other rows stay', () => {
    const editor = new Editor({
      extensions: createRelyDocumentExtensions({ author: () => 'Anna' }),
      content: '<table><tr><td><p>a</p></td><td><p>b</p></td></tr><tr><td><p>c</p></td><td><p>d</p></td></tr></table><p>x</p>',
    });
    editor.commands.setTrackChanges(true);
    editor.chain().setTextSelection(3).deleteRow().run();
    editor.commands.acceptAllChanges();
    expect(types(editor).filter((type) => type === 'tableRow')).toHaveLength(1);
    expect(editor.state.doc.textContent).toBe('cdx');
    editor.destroy();
  });

  test('rejecting the deletion of a table keeps it whole', () => {
    const editor = new Editor({
      extensions: createRelyDocumentExtensions({ author: () => 'Anna' }),
      content: '<table><tr><td><p>a</p></td><td><p>b</p></td></tr></table><p>x</p>',
    });
    editor.commands.setTrackChanges(true);
    editor.chain().setTextSelection(3).deleteTable().run();
    editor.commands.rejectAllChanges();
    expect(types(editor)).toContain('table');
    expect(editor.state.doc.textContent).toBe('abx');
    editor.destroy();
  });

  test('paragraphs that held only deleted text go, an empty paragraph from before stays', () => {
    const editor = new Editor({
      extensions: createRelyDocumentExtensions({ author: () => 'Anna' }),
      content: '<p>uno</p><p>due</p><p></p><p>tre</p>',
    });
    editor.commands.setTrackChanges(true);
    // From after "un" to the end of "due".
    editor.chain().setTextSelection({ from: 3, to: 9 }).deleteSelection().run();
    editor.commands.acceptAllChanges();
    const paragraphs: string[] = [];
    editor.state.doc.forEach((node) => paragraphs.push(node.textContent));
    expect(paragraphs).toEqual(['un', '', 'tre']);
    editor.destroy();
  });
});
