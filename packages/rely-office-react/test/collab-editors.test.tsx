// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { act, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { documentCollaborationExtensions } from '../src/collab/document-extensions.js';
import { SharedPresentation } from '../src/collab/slides-collab.js';
import type { CollabSession } from '../src/collab/session.js';
import {
  DocumentEditor,
  SheetGrid,
  SlideEditor,
  documentTreeToEditor,
  newTextShape,
  textBodyText,
  type DocumentEditorHandle,
  type SheetGridCollaboration,
  type SlideEditorHandle,
} from '../src/index.js';
import type { DocumentTree, Presentation } from '../src/model.js';
import { createSheet, readDocumentTree } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

beforeAll(loadWasm);

/** Two Yjs documents that hear each other at once. */
function linked(): [Y.Doc, Y.Doc] {
  const left = new Y.Doc();
  const right = new Y.Doc();
  left.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') Y.applyUpdate(right, update, 'remote');
  });
  right.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') Y.applyUpdate(left, update, 'remote');
  });
  return [left, right];
}

/** The part of a session the document extensions read. */
function fakeSession(doc: Y.Doc): CollabSession {
  return { doc, awareness: new Awareness(doc) } as unknown as CollabSession;
}

function tree(): DocumentTree {
  return {
    blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'Verbale condiviso' }] }],
    media: [],
    report: {
      truncated: false, textBoxes: 0, footnotes: 0, endnotes: 0, comments: 0, headersAndFooters: 0,
      fieldsKeptAsText: 0, charts: 0, smartArt: 0, equations: 0, shapes: 0, embeddedObjects: 0,
      unsupportedLinks: 0, oversizedImages: 0, imagesOverLimit: 0, missingImages: 0,
      trackedInsertions: 0, trackedDeletions: 0, hiddenRuns: 0,
    },
    notes: [],
    headersFooters: { header: [], footer: [] },
    page: { widthTwips: 11906, heightTwips: 16838, marginsTwips: [1440, 1440, 1440, 1440] },
    comments: [],
  };
}

describe('a document edited together', () => {
  it('seeds the shared document once and shows each change on both sides', async () => {
    const [left, right] = linked();
    const document = documentTreeToEditor(tree()).document;
    const empty = documentTreeToEditor({ ...tree(), blocks: [] }).document;
    const first = createRef<DocumentEditorHandle>();
    const second = createRef<DocumentEditorHandle>();
    const seeded = vi.fn();
    render(
      <>
        <DocumentEditor
          ref={first}
          document={document}
          collaboration={{ doc: left, extensions: documentCollaborationExtensions(fakeSession(left), { name: 'Ada', color: '#2563eb' }), slot: 0, seed: true, onSeeded: seeded }}
        />
        <DocumentEditor
          ref={second}
          document={empty}
          collaboration={{ doc: right, extensions: documentCollaborationExtensions(fakeSession(right), { name: 'Bea', color: '#15803d' }), slot: 1, seed: false }}
        />
      </>,
    );
    await waitFor(() => expect(seeded).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(second.current?.editor?.getText()).toBe('Verbale condiviso'));
    act(() => {
      second.current!.editor!.chain().focus('end').insertContent(' e approvato').run();
    });
    await waitFor(() => expect(first.current!.editor!.getText()).toBe('Verbale condiviso e approvato'));
    expect(first.current!.getTree().blocks).toEqual(second.current!.getTree().blocks);
    act(() => {
      first.current!.editor!.commands.undo();
    });
    expect(second.current!.editor!.getText()).toBe('Verbale condiviso e approvato');
  });

  it('with track changes on, neither an undo nor the others changes become new tracked changes', async () => {
    const [left, right] = linked();
    const first = createRef<DocumentEditorHandle>();
    const second = createRef<DocumentEditorHandle>();
    render(
      <>
        <DocumentEditor
          ref={first}
          document={documentTreeToEditor(tree()).document}
          trackChanges
          author={{ name: 'Ada' }}
          collaboration={{ doc: left, extensions: documentCollaborationExtensions(fakeSession(left), { name: 'Ada', color: '#2563eb' }), slot: 0, seed: true }}
        />
        <DocumentEditor
          ref={second}
          document={documentTreeToEditor({ ...tree(), blocks: [] }).document}
          trackChanges
          author={{ name: 'Bea' }}
          collaboration={{ doc: right, extensions: documentCollaborationExtensions(fakeSession(right), { name: 'Bea', color: '#15803d' }), slot: 1, seed: false }}
        />
      </>,
    );
    await waitFor(() => expect(second.current?.editor?.getText()).toBe('Verbale condiviso'));
    const authors = (handle: DocumentEditorHandle, mark: 'insertion' | 'deletion') => {
      const found: string[] = [];
      handle.editor!.state.doc.descendants((node) => {
        const tracked = node.marks.find((each) => each.type.name === mark);
        if (node.isText && tracked) found.push(`${tracked.attrs.author as string}:${node.text}`);
      });
      return found;
    };
    act(() => {
      second.current!.editor!.chain().focus('end').insertContent(' ok').run();
    });
    await waitFor(() => expect(first.current!.editor!.getText()).toBe('Verbale condiviso ok'));
    // Bea's text is hers on both sides; Ada's editor records nothing of its own for it.
    expect(authors(first.current!, 'insertion')).toEqual(['Bea: ok']);
    expect(authors(second.current!, 'insertion')).toEqual(['Bea: ok']);
    act(() => {
      second.current!.editor!.commands.undo();
    });
    await waitFor(() => expect(first.current!.editor!.getText()).toBe('Verbale condiviso'));
    // The undo takes the text away: it is not kept as a tracked deletion.
    expect(authors(second.current!, 'deletion')).toEqual([]);
    expect(authors(first.current!, 'deletion')).toEqual([]);
    expect(second.current!.editor!.getText()).toBe('Verbale condiviso');
  });

  it('carries a painted format to the others and takes it back in one undo', async () => {
    const [left, right] = linked();
    const bold = { ...tree(), blocks: [{ type: 'paragraph' as const, align: 'center' as const, content: [{ type: 'text' as const, text: 'Titolo', marks: [{ type: 'bold' as const }] }] }, ...tree().blocks] };
    const first = createRef<DocumentEditorHandle>();
    const second = createRef<DocumentEditorHandle>();
    render(
      <>
        <DocumentEditor
          ref={first}
          document={documentTreeToEditor(bold).document}
          collaboration={{ doc: left, extensions: documentCollaborationExtensions(fakeSession(left), { name: 'Ada', color: '#2563eb' }), slot: 0, seed: true }}
        />
        <DocumentEditor
          ref={second}
          document={documentTreeToEditor({ ...tree(), blocks: [] }).document}
          collaboration={{ doc: right, extensions: documentCollaborationExtensions(fakeSession(right), { name: 'Bea', color: '#15803d' }), slot: 1, seed: false }}
        />
      </>,
    );
    await waitFor(() => expect(second.current?.editor?.getText()).toContain('Verbale condiviso'));
    const before = second.current!.getTree().blocks;
    act(() => {
      // The whole first paragraph is copied, then painted on the whole second one.
      first.current!.editor!.chain().setTextSelection({ from: 1, to: 7 }).copyFormat().run();
      first.current!.editor!.chain().setTextSelection({ from: 9, to: 26 }).pasteFormat().run();
    });
    await waitFor(() =>
      expect(second.current!.getTree().blocks[1]).toMatchObject({
        align: 'center',
        content: [{ text: 'Verbale condiviso', marks: [{ type: 'bold' }] }],
      }),
    );
    act(() => {
      first.current!.editor!.commands.undo();
    });
    await waitFor(() => expect(second.current!.getTree().blocks).toEqual(before));
  });

  it('never shares the external source of a pasted image, only its bytes', async () => {
    const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0]);
    vi.stubGlobal('fetch', (url: string) =>
      url === 'https://example.com/a.gif'
        ? Promise.resolve(new Response(GIF.slice()))
        : Promise.reject(new TypeError('Failed to fetch')),
    );
    try {
      const [left, right] = linked();
      const shared: string[] = [];
      left.on('update', () => shared.push(left.getXmlFragment('content').toString()));
      const first = createRef<DocumentEditorHandle>();
      const second = createRef<DocumentEditorHandle>();
      const seeded = vi.fn();
      render(
        <>
          <DocumentEditor
            ref={first}
            document={documentTreeToEditor(tree()).document}
            collaboration={{ doc: left, extensions: documentCollaborationExtensions(fakeSession(left), { name: 'Ada', color: '#2563eb' }), slot: 0, seed: true, onSeeded: seeded }}
          />
          <DocumentEditor
            ref={second}
            document={documentTreeToEditor({ ...tree(), blocks: [] }).document}
            collaboration={{ doc: right, extensions: documentCollaborationExtensions(fakeSession(right), { name: 'Bea', color: '#15803d' }), slot: 1, seed: false }}
          />
        </>,
      );
      await waitFor(() => expect(second.current?.editor?.getText()).toBe('Verbale condiviso'));
      act(() => {
        second.current!.editor!.chain().focus('end').insertContent('<img src="https://example.com/a.gif" alt="logo"><img src="https://tracker.example.com/p.gif" alt="">').run();
      });
      await waitFor(() => expect(JSON.stringify(first.current!.editor!.getJSON())).toContain('data:image/gif;base64,'));
      expect(shared.join(' ')).not.toContain('example.com');
      const image = first.current!.getTree().blocks.flatMap((block) => ('content' in block ? block.content : [])).find((inline) => inline.type === 'image');
      expect(image).toMatchObject({ type: 'image', alt: 'logo' });
      expect(first.current!.getDocument().media.map((item) => item.contentType)).toEqual(['image/gif']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a collaborator who joins while the seed arrives saves every picture it shows', async () => {
    const PNG = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
      0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0,
      0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
      0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const withPicture: DocumentTree = {
      ...tree(),
      blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'Logo ' }, { type: 'image', media: 0, width: 5, height: 5 }] }],
      media: [{ index: 0, contentType: 'image/png', bytes: PNG }],
    };
    const [left, right] = linked();
    const first = createRef<DocumentEditorHandle>();
    const second = createRef<DocumentEditorHandle>();
    render(
      <>
        <DocumentEditor
          ref={first}
          document={documentTreeToEditor(withPicture).document}
          collaboration={{ doc: left, extensions: documentCollaborationExtensions(fakeSession(left), { name: 'Ada', color: '#2563eb' }), slot: 0, seed: true }}
        />
        <DocumentEditor
          ref={second}
          document={documentTreeToEditor({ ...tree(), blocks: [] }).document}
          collaboration={{ doc: right, extensions: documentCollaborationExtensions(fakeSession(right), { name: 'Bea', color: '#15803d' }), slot: 1, seed: false }}
        />
      </>,
    );
    await waitFor(() => expect(second.current?.editor?.getText()).toBe('Logo '));
    await waitFor(() => expect(second.current!.getDocument().media).toHaveLength(1));
    const saved = readDocumentTree(second.current!.saveDocx());
    expect(saved.media.map((item) => item.bytes)).toEqual([PNG]);
    expect(JSON.stringify(saved.blocks)).toContain('"image"');
  });
});

describe('a grid edited together', () => {
  it('redraws on the others changes and shows where they are', async () => {
    const sheet = await createSheet({ locale: 'it' });
    const listeners = new Set<() => void>();
    const presence = new Set<() => void>();
    const selections: { sheet: number; window: { top: number; left: number; bottom: number; right: number } }[] = [];
    let others = [{ client: 7, name: 'Bea', color: '#15803d', sheet: 0, window: { top: 2, left: 1, bottom: 2, right: 1 } }];
    const collaboration: SheetGridCollaboration = {
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      setSelection: (selection) => {
        if (selection) selections.push(selection);
      },
      remoteSelections: () => others,
      onPresence: (listener) => {
        presence.add(listener);
        return () => presence.delete(listener);
      },
    };
    const onChange = vi.fn();
    render(<SheetGrid sheet={sheet} collaboration={collaboration} onChange={onChange} />);
    expect(screen.getAllByTitle('Bea').length).toBeGreaterThan(0);
    expect(selections.at(-1)).toEqual({ sheet: 0, window: { top: 0, left: 0, bottom: 0, right: 0 } });
    act(() => {
      sheet.setInput(0, 0, 0, 'dagli altri');
      for (const listener of listeners) listener();
    });
    expect(screen.getAllByText('dagli altri').length).toBeGreaterThan(0);
    expect(onChange).toHaveBeenCalled();
    act(() => {
      others = [];
      for (const listener of presence) listener();
    });
    expect(screen.queryAllByTitle('Bea')).toEqual([]);
    sheet.free();
  });
});

describe('slides edited together', () => {
  const WIDTH = 12_192_000;
  const HEIGHT = 6_858_000;
  const deck = (): Presentation => ({
    widthEmu: WIDTH,
    heightEmu: HEIGHT,
    truncated: false,
    media: [],
    slides: [{ shapes: [newTextShape({ x: 0, y: 0, width: 3_000_000, height: 800_000 }, 'Titolo')] }],
  });

  it('seeds once, takes in the others changes and undoes its own', async () => {
    const [left, right] = linked();
    const first = new SharedPresentation(left, 0);
    const second = new SharedPresentation(right, 1);
    const editor = createRef<SlideEditorHandle>();
    const seeded = vi.fn();
    render(<SlideEditor ref={editor} presentation={deck()} collaboration={{ shared: first, seed: true, onSeeded: seeded }} />);
    await waitFor(() => expect(seeded).toHaveBeenCalledTimes(1));
    expect(second.read().slides.length).toBe(1);

    act(() => {
      const theirs = second.read();
      second.write({ ...theirs, slides: [...theirs.slides, { shapes: [newTextShape({ x: 0, y: 0, width: 100, height: 100 }, 'Nuova')] }] });
    });
    await waitFor(() => expect(editor.current!.getPresentation().slides.length).toBe(2));
    const lastShape = editor.current!.getPresentation().slides[1]!.shapes![0]!;
    expect(lastShape.content.type === 'text' ? textBodyText(lastShape.content) : '').toBe('Nuova');
    expect(first.canUndo()).toBe(false);
  });
});
