// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Undo and redo of a document edited together: the collaboration extension's undo manager must
// take back what this client typed, and only that, also through a real room and its sessions.

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { documentCollaborationExtensions } from '../src/collab/document-extensions.js';
import type { CollabRoomState } from '../src/collab/room.js';
import type { CollabSession } from '../src/collab/session.js';
import { CollabNetwork } from './collab-network.js';
import { DocumentEditor, documentTreeToEditor, type DocumentEditorHandle } from '../src/index.js';
import type { Block, DocumentTree } from '../src/model.js';
import { loadWasm } from './wasm.js';

beforeAll(loadWasm);

// The undo manager joins changes made within half a second into one step. A loaded test runner
// can take longer than that between two typed characters, so the clock stands still here.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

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

const session = (doc: Y.Doc) => ({ doc, awareness: new Awareness(doc) }) as unknown as CollabSession;

function tree(blocks: Block[] = [{ type: 'paragraph', content: [{ type: 'text', text: 'Verbale condiviso' }] }]): DocumentTree {
  return {
    blocks,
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

/** One editor on a shared document it seeds itself. */
async function alone() {
  const doc = new Y.Doc();
  const ref = createRef<DocumentEditorHandle>();
  const seeded = vi.fn();
  render(
    <DocumentEditor
      ref={ref}
      document={documentTreeToEditor(tree()).document}
      collaboration={{ doc, extensions: documentCollaborationExtensions(session(doc), { name: 'Ada', color: '#2563eb' }), slot: 0, seed: true, onSeeded: seeded }}
    />,
  );
  await waitFor(() => expect(seeded).toHaveBeenCalled());
  await waitFor(() => expect(ref.current!.editor!.getText()).toBe('Verbale condiviso'));
  const editor = ref.current!.editor!;
  return { ref, editor, doc, surface: editor.view.dom as HTMLElement };
}

/** Type as the keyboard does: one character per transaction, at the caret. */
function typeChars(editor: NonNullable<DocumentEditorHandle['editor']>, value: string): void {
  for (const character of value) {
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText(character));
    });
  }
}

describe('undo in a shared document', () => {
  test('undo right after the seed keeps the document', async () => {
    const { editor } = await alone();
    act(() => {
      editor.commands.undo();
    });
    expect(editor.getText()).toBe('Verbale condiviso');
  });

  test('inserted text is taken back by undo and put back by redo', async () => {
    const { editor } = await alone();
    act(() => {
      editor.chain().focus('end').insertContent(' e approvato').run();
    });
    expect(editor.getText()).toBe('Verbale condiviso e approvato');
    act(() => {
      editor.commands.undo();
    });
    expect(editor.getText()).toBe('Verbale condiviso');
    act(() => {
      editor.commands.redo();
    });
    expect(editor.getText()).toBe('Verbale condiviso e approvato');
  });

  test('text typed a character at a time is taken back by undo', async () => {
    const { editor } = await alone();
    act(() => {
      editor.commands.focus('end');
    });
    typeChars(editor, ' firmato');
    expect(editor.getText()).toBe('Verbale condiviso firmato');
    act(() => {
      editor.commands.undo();
    });
    expect(editor.getText()).toBe('Verbale condiviso');
  });

  test('the Undo button is enabled after typing and takes the typing back', async () => {
    const { editor } = await alone();
    act(() => {
      editor.commands.focus('end');
    });
    typeChars(editor, '!!');
    const undo = screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement;
    await waitFor(() => expect(undo.disabled).toBe(false));
    fireEvent.click(undo);
    expect(editor.getText()).toBe('Verbale condiviso');
    const redo = screen.getByRole('button', { name: 'Redo' }) as HTMLButtonElement;
    await waitFor(() => expect(redo.disabled).toBe(false));
    fireEvent.click(redo);
    expect(editor.getText()).toBe('Verbale condiviso!!');
  });

  test('the Undo button is disabled before anything is typed', async () => {
    await alone();
    const undo = screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement;
    expect(undo.disabled).toBe(true);
  });

  test('Ctrl+Z and Ctrl+Shift+Z undo and redo typing', async () => {
    const { editor, surface } = await alone();
    act(() => {
      editor.commands.focus('end');
    });
    typeChars(editor, ' ok');
    fireEvent.keyDown(surface, { key: 'z', ctrlKey: true });
    expect(editor.getText()).toBe('Verbale condiviso');
    fireEvent.keyDown(surface, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(editor.getText()).toBe('Verbale condiviso ok');
    fireEvent.keyDown(surface, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(surface, { key: 'y', ctrlKey: true });
    expect(editor.getText()).toBe('Verbale condiviso ok');
  });

  test('bold is taken back by undo', async () => {
    const { editor, ref } = await alone();
    act(() => {
      editor.commands.setTextSelection({ from: 1, to: 8 });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
    expect(JSON.stringify(ref.current!.getTree().blocks)).toContain('"bold"');
    act(() => {
      editor.commands.undo();
    });
    expect(JSON.stringify(ref.current!.getTree().blocks)).not.toContain('"bold"');
  });

  test('a deletion is put back by undo', async () => {
    const { editor } = await alone();
    act(() => {
      editor.view.dispatch(editor.state.tr.delete(8, 18));
    });
    expect(editor.getText()).toBe('Verbale');
    act(() => {
      editor.commands.undo();
    });
    expect(editor.getText()).toBe('Verbale condiviso');
  });

  test('a new paragraph (Enter) and its text are taken back', async () => {
    const { editor, surface } = await alone();
    act(() => {
      editor.commands.focus('end');
    });
    fireEvent.keyDown(surface, { key: 'Enter' });
    typeChars(editor, 'Seconda riga');
    expect(editor.state.doc.childCount).toBeGreaterThanOrEqual(2);
    act(() => {
      editor.commands.undo();
    });
    act(() => {
      editor.commands.undo();
    });
    expect(editor.getText()).toBe('Verbale condiviso');
  });

  test("undo takes back this client's typing and leaves the other's", async () => {
    const [left, right] = linked();
    const first = createRef<DocumentEditorHandle>();
    const second = createRef<DocumentEditorHandle>();
    render(
      <>
        <DocumentEditor
          ref={first}
          document={documentTreeToEditor(tree()).document}
          collaboration={{ doc: left, extensions: documentCollaborationExtensions(session(left), { name: 'Ada', color: '#2563eb' }), slot: 0, seed: true }}
        />
        <DocumentEditor
          ref={second}
          document={documentTreeToEditor(tree([])).document}
          collaboration={{ doc: right, extensions: documentCollaborationExtensions(session(right), { name: 'Bea', color: '#15803d' }), slot: 1, seed: false }}
        />
      </>,
    );
    await waitFor(() => expect(second.current?.editor?.getText()).toBe('Verbale condiviso'));
    const ada = first.current!.editor!;
    const bea = second.current!.editor!;
    act(() => {
      ada.commands.focus('end');
    });
    typeChars(ada, ' A');
    act(() => {
      bea.commands.setTextSelection(1);
    });
    typeChars(bea, 'B ');
    await waitFor(() => expect(ada.getText()).toBe('B Verbale condiviso A'));
    act(() => {
      ada.commands.undo();
    });
    await waitFor(() => expect(bea.getText()).toBe('B Verbale condiviso'));
    expect(ada.getText()).toBe('B Verbale condiviso');
    // The second client cannot undo the first's text, only its own.
    act(() => {
      bea.commands.undo();
    });
    await waitFor(() => expect(ada.getText()).toBe('Verbale condiviso'));
    // A remote change never empties the undo of the one who did not make it.
    act(() => {
      bea.commands.undo();
    });
    expect(bea.getText()).toBe('Verbale condiviso');
  });

  test('the joining client cannot undo the seed it received', async () => {
    const [left, right] = linked();
    const first = createRef<DocumentEditorHandle>();
    const second = createRef<DocumentEditorHandle>();
    render(
      <>
        <DocumentEditor
          ref={first}
          document={documentTreeToEditor(tree()).document}
          collaboration={{ doc: left, extensions: documentCollaborationExtensions(session(left), { name: 'Ada', color: '#2563eb' }), slot: 0, seed: true }}
        />
        <DocumentEditor
          ref={second}
          document={documentTreeToEditor(tree([])).document}
          collaboration={{ doc: right, extensions: documentCollaborationExtensions(session(right), { name: 'Bea', color: '#15803d' }), slot: 1, seed: false }}
        />
      </>,
    );
    await waitFor(() => expect(second.current?.editor?.getText()).toBe('Verbale condiviso'));
    act(() => {
      second.current!.editor!.commands.undo();
    });
    expect(first.current!.editor!.getText()).toBe('Verbale condiviso');
  });
});

describe('undo in a shared document under React conditions hosts meet', () => {
  test('in StrictMode (mounted twice), typing then undo takes the typing back', async () => {
    const { StrictMode } = await import('react');
    const doc = new Y.Doc();
    const ref = createRef<DocumentEditorHandle>();
    const extensions = documentCollaborationExtensions(session(doc), { name: 'Ada', color: '#2563eb' });
    render(
      <StrictMode>
        <DocumentEditor ref={ref} document={documentTreeToEditor(tree()).document} collaboration={{ doc, extensions, slot: 0, seed: true }} />
      </StrictMode>,
    );
    await waitFor(() => expect(ref.current?.editor?.getText()).toBe('Verbale condiviso'));
    const editor = ref.current!.editor!;
    act(() => {
      editor.commands.focus('end');
    });
    typeChars(editor, ' X');
    expect(editor.getText()).toBe('Verbale condiviso X');
    act(() => {
      editor.commands.undo();
    });
    expect(editor.getText()).toBe('Verbale condiviso');
  });

  test('a host that re-renders with new collaboration extensions still undoes typing', async () => {
    const { useState } = await import('react');
    const doc = new Y.Doc();
    const awareness = session(doc);
    const ref = createRef<DocumentEditorHandle>();
    let bump: () => void = () => undefined;
    function Host() {
      const [count, setCount] = useState(0);
      bump = () => setCount((value) => value + 1);
      return (
        <div data-count={count}>
          <DocumentEditor
            ref={ref}
            document={documentTreeToEditor(tree()).document}
            collaboration={{ doc, extensions: documentCollaborationExtensions(awareness, { name: 'Ada', color: '#2563eb' }), slot: 0, seed: true }}
          />
        </div>
      );
    }
    render(<Host />);
    await waitFor(() => expect(ref.current?.editor?.getText()).toBe('Verbale condiviso'));
    act(() => bump());
    await waitFor(() => expect(ref.current?.editor?.getText()).toBe('Verbale condiviso'));
    const editor = ref.current!.editor!;
    act(() => {
      editor.commands.focus('end');
    });
    typeChars(editor, ' Y');
    expect(editor.getText()).toBe('Verbale condiviso Y');
    act(() => {
      editor.commands.undo();
    });
    expect(ref.current!.editor!.getText()).toBe('Verbale condiviso');
  });
});

describe('undo in a document shared through a room', () => {
  const room = (): CollabRoomState => ({
    kind: 'document', baseVersionId: 'v1', baseSequence: -1, sequence: -1, seeded: false, dirty: false, operations: [],
  });

  test('both clients undo their own typing across the network, and a save between keeps it', async () => {
    const network = new CollabNetwork(room());
    const adaSession = network.session('document', { name: 'Ada', color: '#2563eb' });
    await network.flush();
    const first = createRef<DocumentEditorHandle>();
    render(
      <DocumentEditor
        ref={first}
        document={documentTreeToEditor(tree()).document}
        collaboration={{
          doc: adaSession.doc,
          extensions: documentCollaborationExtensions(adaSession, { name: 'Ada', color: '#2563eb' }),
          slot: adaSession.welcome!.slot,
          seed: adaSession.welcome!.seed,
          onSeeded: () => adaSession.markSeeded(),
        }}
      />,
    );
    await waitFor(() => expect(first.current?.editor?.getText()).toBe('Verbale condiviso'));
    await act(() => network.flush());
    const beaSession = network.session('document', { name: 'Bea', color: '#15803d' });
    await act(() => network.flush());
    const second = createRef<DocumentEditorHandle>();
    render(
      <DocumentEditor
        ref={second}
        document={documentTreeToEditor(tree([])).document}
        collaboration={{
          doc: beaSession.doc,
          extensions: documentCollaborationExtensions(beaSession, { name: 'Bea', color: '#15803d' }),
          slot: beaSession.welcome!.slot,
          seed: beaSession.welcome!.seed,
        }}
      />,
    );
    await waitFor(() => expect(second.current?.editor?.getText()).toBe('Verbale condiviso'));
    const ada = first.current!.editor!;
    const bea = second.current!.editor!;
    act(() => {
      ada.commands.focus('end');
    });
    typeChars(ada, ' A');
    await act(() => network.flush());
    // The room saves and tells everyone: the undo history stays.
    network.room.markSaved({ versionId: 'v2', stateVector: Y.encodeStateVector(adaSession.doc), by: 'Ada' });
    await act(() => network.flush());
    act(() => {
      bea.commands.setTextSelection(1);
    });
    typeChars(bea, 'B ');
    await act(() => network.flush());
    expect(ada.getText()).toBe('B Verbale condiviso A');
    const [adaUndo, beaUndo] = screen.getAllByRole('button', { name: 'Undo' }) as HTMLButtonElement[];
    expect(adaUndo!.disabled).toBe(false);
    expect(beaUndo!.disabled).toBe(false);
    fireEvent.keyDown(ada.view.dom, { key: 'z', ctrlKey: true });
    await act(() => network.flush());
    expect(bea.getText()).toBe('B Verbale condiviso');
    fireEvent.click(beaUndo!);
    await act(() => network.flush());
    expect(ada.getText()).toBe('Verbale condiviso');
    expect(bea.getText()).toBe('Verbale condiviso');
    adaSession.destroy();
    beaSession.destroy();
  });
});
