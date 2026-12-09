// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// DocumentEditor as a person uses it on Word files: the style select on a Title, a document that
// ends in a list or a table, and pictures deleted or kept while editing.

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createRef } from 'react';
import { DocumentEditor, documentTreeToEditor, type DocumentEditorHandle } from '../src/index.js';
import type { Block, DocumentTree, Inline } from '../src/model.js';
import { readDocumentTree, writeDocx } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

beforeAll(loadWasm);

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0,
  0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
  0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

const text = (value: string): Inline => ({ type: 'text', text: value });
const para = (...content: Inline[]): Block => ({ type: 'paragraph', content });
const picture: Inline = { type: 'image', media: 0, width: 5, height: 5 };

function tree(blocks: Block[], withPicture = false): DocumentTree {
  return {
    blocks,
    media: withPicture ? [{ index: 0, contentType: 'image/png', bytes: PNG }] : [],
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

async function mount(value: DocumentTree) {
  const ref = createRef<DocumentEditorHandle>();
  const onChange = vi.fn();
  render(<DocumentEditor ref={ref} document={documentTreeToEditor(value).document} onChange={onChange} author={{ name: 'Anna' }} />);
  await waitFor(() => expect(ref.current?.editor).toBeTruthy());
  return { ref, editor: ref.current!.editor!, onChange };
}

/** The position `offset` characters into the first textblock holding `needle`. */
function inside(editor: Editor, needle: string, offset = 0): number {
  let found = -1;
  editor.state.doc.descendants((node, position) => {
    if (found >= 0) return false;
    if (node.isTextblock && node.textContent.includes(needle)) {
      found = position + 1 + node.textContent.indexOf(needle) + offset;
      return false;
    }
    return true;
  });
  if (found < 0) throw new Error(`no ${needle}`);
  return found;
}

function caret(editor: Editor, needle: string, offset = 0): void {
  const at = inside(editor, needle, offset);
  act(() => {
    editor.commands.setTextSelection(at);
  });
}

function count(doc: ProseMirrorNode, type: string): number {
  let total = 0;
  doc.descendants((node) => {
    if (node.type.name === type) total += 1;
  });
  return total;
}

const styleSelects = () => screen.getAllByRole('combobox', { name: 'Text style' }) as HTMLSelectElement[];
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('the style select on a Word Title', () => {
  test('a docx paragraph in the Title style reads Title, not Heading 1', async () => {
    const bytes = writeDocx({ blocks: [{ type: 'paragraph', content: [text('Il titolo')], format: { style: 'title' } }, para(text('Normale'))], media: [] });
    const { editor } = await mount(readDocumentTree(bytes));
    caret(editor, 'Il titolo', 2);
    expect(styleSelects()[0]!.value).toBe('title');
    caret(editor, 'Normale', 2);
    expect(styleSelects()[0]!.value).toBe('0');
  });

  test('a Title chosen in the select is still Title after save and reopen', async () => {
    const { editor, ref } = await mount(tree([para(text('Diventa titolo'))]));
    caret(editor, 'Diventa', 1);
    fireEvent.change(styleSelects()[0]!, { target: { value: 'title' } });
    expect(styleSelects()[0]!.value).toBe('title');
    const reopened = readDocumentTree(writeDocx({ blocks: ref.current!.getTree().blocks, media: [] }));
    const { editor: second } = await mount(reopened);
    caret(second, 'Diventa', 1);
    expect(styleSelects()[1]!.value).toBe('title');
  });

  test('Heading 1 chosen on a Title makes it a Heading 1', async () => {
    const bytes = writeDocx({ blocks: [{ type: 'paragraph', content: [text('Il titolo')], format: { style: 'title' } }], media: [] });
    const { editor, ref } = await mount(readDocumentTree(bytes));
    caret(editor, 'Il titolo', 2);
    fireEvent.change(styleSelects()[0]!, { target: { value: '1' } });
    expect(styleSelects()[0]!.value).toBe('1');
    expect(ref.current!.getTree().blocks[0]).toEqual({ type: 'heading', level: 1, content: [text('Il titolo')] });
  });
});

describe('a document that ends in a list or a table', () => {
  const LIST: Block[] = [
    { type: 'listItem', ordered: false, level: 0, listId: 1, content: [text('primo')] },
    { type: 'listItem', ordered: false, level: 0, listId: 1, content: [text('secondo')] },
    { type: 'listItem', ordered: false, level: 0, listId: 1, content: [text('terzo')] },
  ];
  const TABLE: Block = { type: 'table', rows: [{ header: false, cells: [{ colSpan: 1, rowSpan: 1, blocks: [para(text('x'))] }] }] };

  test('opened and not edited, it gets no extra empty paragraph and reports no change', async () => {
    const { ref, onChange } = await mount(tree(LIST));
    expect(ref.current!.getTree().blocks).toEqual(LIST);
    expect(onChange).not.toHaveBeenCalled();
  });

  test('ending in a table, it saves as the original did', async () => {
    const { ref } = await mount(tree([TABLE]));
    const saved = readDocumentTree(writeDocx({ blocks: ref.current!.getTree().blocks, media: [] })).blocks;
    expect(saved).toEqual(readDocumentTree(writeDocx({ blocks: [TABLE], media: [] })).blocks);
  });

  test('there is still a line to type on below the last table, and what is typed there is kept', async () => {
    const { editor, ref } = await mount(tree([TABLE]));
    expect(editor.state.doc.lastChild!.type.name).toBe('paragraph');
    act(() => {
      editor.chain().focus('end').insertContent('sotto').run();
    });
    expect(ref.current!.getTree().blocks).toEqual([TABLE, para(text('sotto'))]);
  });
});

describe('pictures while editing', () => {
  test('a picture deleted while changes are tracked stays marked deleted, and goes once accepted', async () => {
    const { editor, ref } = await mount(tree([para(text('a'), picture, text('b'))], true));
    click('Track changes');
    const at = inside(editor, 'a', 1);
    act(() => {
      editor.commands.setTextSelection({ from: at, to: at + 1 });
      editor.commands.deleteSelection();
    });
    expect(count(editor.state.doc, 'image')).toBe(1);
    const tracked = readDocumentTree(
      writeDocx({ blocks: ref.current!.getTree().blocks, media: ref.current!.getTree().media.map((item) => item.bytes) }),
      undefined,
      { trackedChanges: 'accept' },
    );
    expect(JSON.stringify(tracked.blocks)).not.toContain('"image"');
    click('Accept all changes');
    expect(count(editor.state.doc, 'image')).toBe(0);
    const saved = readDocumentTree(writeDocx({ blocks: ref.current!.getTree().blocks, media: ref.current!.getTree().media.map((item) => item.bytes) }));
    expect(JSON.stringify(saved.blocks)).not.toContain('"image"');
  });

  test('text deleted around a picture while tracked is marked deleted, the picture with it', async () => {
    const { editor } = await mount(tree([para(text('prima'), picture, text('dopo'))], true));
    click('Track changes');
    const from = inside(editor, 'prima', 3);
    const to = inside(editor, 'dopo', 2) + 1;
    act(() => {
      editor.commands.setTextSelection({ from, to });
      editor.commands.deleteSelection();
    });
    expect(editor.state.doc.textContent).toBe('primadopo');
    let deleted = '';
    editor.state.doc.descendants((node) => {
      if (node.isText && node.marks.some((mark) => mark.type.name === 'deletion')) deleted += node.text;
    });
    expect(deleted).toBe('mado');
    let pictures = 0;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'image' && node.marks.some((mark) => mark.type.name === 'deletion')) pictures += 1;
    });
    expect(pictures).toBe(1);
  });

  test('a docx with a picture, edited and saved, keeps the picture and its bytes', async () => {
    const bytes = writeDocx({ blocks: [para(text('Didascalia'), picture)], media: [PNG] });
    const { editor, ref } = await mount(readDocumentTree(bytes));
    caret(editor, 'Didascalia', 10);
    act(() => {
      editor.commands.insertContent(' nuova');
    });
    const out = ref.current!.getTree();
    const saved = readDocumentTree(writeDocx({ blocks: out.blocks, media: out.media.map((item) => item.bytes) }));
    expect(JSON.stringify(saved.blocks)).toContain('Didascalia nuova');
    expect(JSON.stringify(saved.blocks)).toContain('"image"');
    expect(saved.media.map((item) => item.bytes)).toEqual([PNG]);
  });
});
