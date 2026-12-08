// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createRef } from 'react';
import { DocumentEditor, imageFilesOf, type DocumentEditorHandle } from './document-editor.js';
import type { EditorDocument } from './editor-document.js';
import { createRelyDocumentExtensions } from './extensions.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function images(doc: ProseMirrorNode): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'image') found.push(node.attrs);
  });
  return found;
}

function marked(doc: ProseMirrorNode, mark: string): string {
  let text = '';
  doc.descendants((node) => {
    if (node.isText && node.marks.some((each) => each.type.name === mark)) text += node.text;
  });
  return text;
}

function document(): EditorDocument {
  return {
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Verbale' }] }] },
    media: [],
    aside: {
      notes: [],
      comments: [],
      headersFooters: { header: [], footer: [] },
      page: { widthTwips: 11906, heightTwips: 16838, marginsTwips: [1440, 1440, 1440, 1440] },
    },
  } as unknown as EditorDocument;
}

async function mount(props: Partial<Parameters<typeof DocumentEditor>[0]> = {}) {
  const ref = createRef<DocumentEditorHandle>();
  const view = render(
    <DocumentEditor ref={ref} document={document()} onImageFile={(file) => file.arrayBuffer().then((buffer) => new Uint8Array(buffer))} {...props} />,
  );
  await waitFor(() => expect(ref.current?.editor).toBeTruthy());
  const root = view.container.querySelector('.rely-document-editor') as HTMLElement;
  const editor = ref.current!.editor!;
  return { ref, editor, root, surface: editor.view.dom as HTMLElement };
}

function pngFile(name = 'screenshot.png'): File {
  const file = new File([PNG], name, { type: 'image/png' });
  // jsdom's Blob lacks arrayBuffer.
  Object.defineProperty(file, 'arrayBuffer', { value: () => Promise.resolve(PNG.slice().buffer) });
  return file;
}

describe('DocumentEditor keyboard shortcuts', () => {
  test('Ctrl+S calls the host, and Save, bookmark and reload never reach the browser', async () => {
    const onSaveShortcut = vi.fn();
    const { root, surface } = await mount({ onSaveShortcut });
    expect(fireEvent.keyDown(surface, { key: 's', ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(surface, { key: 's', metaKey: true })).toBe(false);
    expect(onSaveShortcut).toHaveBeenCalledTimes(2);
    expect(fireEvent.keyDown(surface, { key: 'd', ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(root, { key: 'r', metaKey: true })).toBe(false);
    // AltGr+S types a character on some layouts: it is no save.
    fireEvent.keyDown(surface, { key: 'ś', ctrlKey: true, altKey: true });
    expect(onSaveShortcut).toHaveBeenCalledTimes(2);
  });

  test('Ctrl+F opens find, where Shift+Enter goes to the previous match', async () => {
    const { surface } = await mount();
    fireEvent.keyDown(surface, { key: 'f', ctrlKey: true });
    const box = await waitFor(() => {
      const found = window.document.querySelector('.rely-find-panel input[type="search"]');
      expect(found).not.toBeNull();
      return found as HTMLInputElement;
    });
    const count = () => window.document.querySelector('.rely-find-count')?.textContent;
    fireEvent.change(box, { target: { value: 'e' } });
    expect(count()).toBe('1 of 2');
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(count()).toBe('2 of 2');
  });

  test('a pasted image file goes in as an image of the document, taken away by one undo', async () => {
    const { ref, editor, surface } = await mount();
    act(() => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    });
    fireEvent.paste(surface, {
      clipboardData: { files: [pngFile()], types: ['Files'], getData: () => '' },
    });
    await waitFor(() => expect(images(editor.state.doc)).toHaveLength(1));
    expect(images(editor.state.doc)[0]).toMatchObject({ media: 0, alt: 'screenshot.png' });
    expect(ref.current!.getDocument().media.map((item) => item.contentType)).toEqual(['image/png']);
    act(() => {
      editor.commands.undo();
    });
    expect(images(editor.state.doc)).toHaveLength(0);
    expect(editor.state.doc.textContent).toBe('Verbale');
  });

  test('an image that comes with HTML is left to the HTML paste', () => {
    const data = (types: string[], html: string) =>
      ({ files: [pngFile()], types, getData: (type: string) => (type === 'text/html' ? html : '') }) as unknown as DataTransfer;
    expect(imageFilesOf(data(['Files'], ''))).toHaveLength(1);
    expect(imageFilesOf(data(['text/html', 'Files'], '<img src="https://example.com/a.png">'))).toHaveLength(0);
    expect(imageFilesOf(null)).toHaveLength(0);
    const svg = { files: [new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' })], types: ['Files'], getData: () => '' };
    expect(imageFilesOf(svg as unknown as DataTransfer)).toHaveLength(0);
  });
});

describe('undo of what the editor did by itself', () => {
  test('an image pasted from a page comes back in the paste step, however long its fetch took', async () => {
    let serve: (() => void) | null = null;
    const fetch = () =>
      new Promise<Response>((resolve) => {
        serve = () => resolve(new Response(PNG.slice(), { status: 200 }));
      });
    const editor = new Editor({
      extensions: createRelyDocumentExtensions({ pastedImages: { fetch } }),
      content: '<p>Verbale</p>',
    });
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.commands.insertContent('<p>a<img src="https://example.com/cat.png" alt="cat">b</p>');
    await waitFor(() => expect(serve).not.toBeNull());
    // Well past the history's grouping delay.
    const later = Date.now() + 5_000;
    const now = vi.spyOn(Date, 'now').mockReturnValue(later);
    try {
      serve!();
      await waitFor(() => expect(images(editor.state.doc)).toHaveLength(1));
      editor.commands.undo();
      expect(images(editor.state.doc)).toHaveLength(0);
      expect(editor.state.doc.textContent).toBe('Verbale');
    } finally {
      now.mockRestore();
      editor.destroy();
    }
  });

  test('track changes records the image fetched for a paste', async () => {
    const editor = new Editor({
      extensions: createRelyDocumentExtensions({
        author: () => 'Anna',
        pastedImages: { fetch: () => Promise.resolve(new Response(PNG.slice(), { status: 200 })) },
      }),
      content: '<p>Verbale</p>',
    });
    editor.commands.setTrackChanges(true);
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.commands.insertContent('x<img src="https://example.com/cat.png" alt="cat">');
    await waitFor(() => expect(images(editor.state.doc)).toHaveLength(1));
    let tracked = false;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'image' && node.marks.some((mark) => mark.type.name === 'insertion')) tracked = true;
    });
    expect(tracked).toBe(true);
    editor.destroy();
  });

  test('track changes does not record the changes of the other clients, nor a shared undo', () => {
    const editor = new Editor({ extensions: createRelyDocumentExtensions({ author: () => 'Anna' }), content: '<p>Verbale</p>' });
    editor.commands.setTrackChanges(true);
    editor.view.dispatch(editor.state.tr.insertText('remote ', 1).setMeta('y-sync$', { isChangeOrigin: true }));
    expect(editor.state.doc.textContent).toBe('remote Verbale');
    expect(marked(editor.state.doc, 'insertion')).toBe('');
    editor.view.dispatch(editor.state.tr.delete(1, 8).setMeta('y-sync$', { isChangeOrigin: true, isUndoRedoOperation: true }));
    expect(editor.state.doc.textContent).toBe('Verbale');
    expect(marked(editor.state.doc, 'deletion')).toBe('');
    // A change of this author is still recorded.
    editor.view.dispatch(editor.state.tr.insertText('mine ', 1));
    expect(marked(editor.state.doc, 'insertion')).toBe('mine ');
    editor.destroy();
  });
});

describe('Ctrl as the command key on a Mac', () => {
  test('Ctrl+Z and Ctrl+Y undo and redo as Cmd+Z and Cmd+Y do', () => {
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    try {
      const editor = new Editor({ extensions: createRelyDocumentExtensions(), content: '<p>Verbale</p>' });
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent(' firmato');
      expect(editor.state.doc.textContent).toBe('Verbale firmato');
      fireEvent.keyDown(editor.view.dom, { key: 'z', ctrlKey: true });
      expect(editor.state.doc.textContent).toBe('Verbale');
      fireEvent.keyDown(editor.view.dom, { key: 'y', ctrlKey: true });
      expect(editor.state.doc.textContent).toBe('Verbale firmato');
      editor.destroy();
    } finally {
      platform.mockRestore();
    }
  });
});
