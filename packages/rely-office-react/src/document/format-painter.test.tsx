// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { createRef } from 'react';
import type { Block, DocumentTree } from '../model.js';
import { DocumentEditor, type DocumentEditorHandle } from './document-editor.js';
import { FORMAT_PAINTING_CLASS, formatPainterState } from './format-painter.js';
import { ITALIAN_DOCUMENT_EDITOR_LABELS } from './labels.js';
import { documentTreeToEditor } from './tree-to-editor.js';

function tree(blocks: Block[]): DocumentTree {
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
  };
}

// "Titolo" is 1 to 7, "gatto" 12 to 17, "Un altro Gatto" 29 to 43.
const TEXT: Block[] = [
  {
    type: 'heading',
    level: 2,
    align: 'center',
    format: { spaceAfterTwips: 0, lineSpacing: { rule: 'auto', value: 360 } },
    content: [{ type: 'text', text: 'Titolo', marks: [{ type: 'bold' }, { type: 'textStyle', color: '#ff0000', fontSize: '14pt' }] }],
  },
  {
    type: 'paragraph',
    content: [
      { type: 'text', text: 'Il ' },
      { type: 'text', text: 'gatto', marks: [{ type: 'italic' }, { type: 'link', href: 'https://example.com' }] },
      { type: 'text', text: ' e il cane' },
    ],
  },
  { type: 'paragraph', format: { pageBreakBefore: true }, content: [{ type: 'text', text: 'Un altro Gatto' }] },
];

async function mount(props: Partial<Parameters<typeof DocumentEditor>[0]> = {}) {
  const ref = createRef<DocumentEditorHandle>();
  render(<DocumentEditor ref={ref} document={documentTreeToEditor(tree(TEXT)).document} sidePanel={false} {...props} />);
  await waitFor(() => expect(ref.current?.editor).toBeTruthy());
  return { ref, editor: ref.current!.editor! };
}

function marksAt(editor: Editor, position: number): Record<string, unknown> {
  const node = editor.state.doc.nodeAt(position)!;
  return Object.fromEntries(node.marks.map((mark) => [mark.type.name, mark.attrs]));
}

function blockAt(editor: Editor, index: number) {
  const node = editor.state.doc.child(index);
  return { type: node.type.name, level: node.attrs.level as unknown, align: node.attrs.align as unknown, format: node.attrs.format as unknown };
}

const painter = () => screen.getByRole('button', { name: 'Paint format' });

describe('format painter', () => {
  it('replaces the formatting marks of the selection and leaves links alone', async () => {
    const { editor } = await mount();
    editor.chain().setTextSelection({ from: 2, to: 4 }).copyFormat().run();
    editor.chain().setTextSelection({ from: 12, to: 17 }).pasteFormat().run();
    const marks = marksAt(editor, 12);
    expect(Object.keys(marks).sort()).toEqual(['bold', 'link', 'textStyle']);
    expect(marks.textStyle).toMatchObject({ color: '#ff0000', fontSize: '14pt' });
    // Part of a paragraph onto part of a paragraph: the paragraph keeps its own formatting.
    expect(blockAt(editor, 1)).toMatchObject({ type: 'paragraph', align: null, format: null });
    expect(marksAt(editor, 9)).toEqual({});
  });

  it('carries the paragraph formatting when the source is a whole paragraph', async () => {
    const { ref, editor } = await mount();
    editor.chain().setTextSelection({ from: 1, to: 7 }).copyFormat().run();
    editor.chain().setTextSelection({ from: 12, to: 17 }).pasteFormat().run();
    expect(blockAt(editor, 1)).toMatchObject({
      type: 'heading',
      level: 2,
      align: 'center',
      format: { spaceAfterTwips: 0, lineSpacing: { rule: 'auto', value: 360 } },
    });
    expect(ref.current!.getTree().blocks[1]).toMatchObject({ type: 'heading', level: 2, align: 'center' });
  });

  it('carries the paragraph formatting to every paragraph a selection spans, keeping page breaks', async () => {
    const { editor } = await mount();
    editor.chain().setTextSelection({ from: 2, to: 4 }).copyFormat().run();
    editor.chain().setTextSelection({ from: 12, to: 35 }).pasteFormat().run();
    expect(blockAt(editor, 1)).toMatchObject({ type: 'heading', level: 2, align: 'center' });
    expect(blockAt(editor, 2)).toMatchObject({
      type: 'heading',
      format: { spaceAfterTwips: 0, lineSpacing: { rule: 'auto', value: 360 }, pageBreakBefore: true },
    });
    expect(Object.keys(marksAt(editor, 29)).sort()).toEqual(['bold', 'textStyle']);
    expect(marksAt(editor, 36)).toEqual({});
  });

  it('is undone in one step', async () => {
    const { editor } = await mount();
    const before = editor.getJSON();
    editor.chain().setTextSelection({ from: 1, to: 7 }).copyFormat().run();
    editor.chain().setTextSelection({ from: 12, to: 35 }).pasteFormat().run();
    expect(editor.getJSON()).not.toEqual(before);
    editor.commands.undo();
    expect(editor.getJSON()).toEqual(before);
  });

  it('paints the next mouse selection once from the toolbar, then turns off', async () => {
    const { editor } = await mount({ labels: undefined });
    editor.commands.setTextSelection({ from: 2, to: 4 });
    fireEvent.click(painter(), { detail: 1 });
    expect(painter().getAttribute('aria-pressed')).toBe('true');
    expect(editor.view.dom.classList.contains(FORMAT_PAINTING_CLASS)).toBe(true);

    fireEvent.mouseDown(editor.view.dom);
    editor.commands.setTextSelection({ from: 12, to: 17 });
    fireEvent.mouseUp(editor.view.dom.ownerDocument);
    await waitFor(() => expect(Object.keys(marksAt(editor, 12)).sort()).toEqual(['bold', 'link', 'textStyle']));
    expect(painter().getAttribute('aria-pressed')).toBe('false');
    expect(editor.view.dom.classList.contains(FORMAT_PAINTING_CLASS)).toBe(false);

    // Off now: the next selection keeps its formatting.
    fireEvent.mouseDown(editor.view.dom);
    editor.commands.setTextSelection({ from: 29, to: 31 });
    fireEvent.mouseUp(editor.view.dom.ownerDocument);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(marksAt(editor, 29)).toEqual({});
  });

  it('a second click turns the painter off without painting', async () => {
    const { editor } = await mount();
    editor.commands.setTextSelection({ from: 2, to: 4 });
    fireEvent.click(painter(), { detail: 1 });
    fireEvent.click(painter(), { detail: 1 });
    expect(painter().getAttribute('aria-pressed')).toBe('false');
    expect(formatPainterState(editor.state).mode).toBe('off');
  });

  it('stays on after a double click until Escape, painting keyboard selections too', async () => {
    const { editor } = await mount();
    editor.commands.setTextSelection({ from: 2, to: 4 });
    fireEvent.click(painter(), { detail: 1 });
    fireEvent.click(painter(), { detail: 2 });
    expect(formatPainterState(editor.state).mode).toBe('sticky');

    fireEvent.mouseDown(editor.view.dom);
    editor.commands.setTextSelection({ from: 12, to: 17 });
    fireEvent.mouseUp(editor.view.dom.ownerDocument);
    await waitFor(() => expect(marksAt(editor, 12)).toHaveProperty('bold'));
    expect(painter().getAttribute('aria-pressed')).toBe('true');

    // A selection made with Shift and the arrows is painted when Shift is let go.
    editor.commands.setTextSelection({ from: 29, to: 31 });
    fireEvent.keyUp(editor.view.dom, { key: 'Shift' });
    expect(marksAt(editor, 29)).toHaveProperty('bold');
    expect(painter().getAttribute('aria-pressed')).toBe('true');

    fireEvent.keyDown(editor.view.dom, { key: 'Escape' });
    expect(painter().getAttribute('aria-pressed')).toBe('false');
    expect(formatPainterState(editor.state).format).not.toBeNull();
  });

  it('copies with Ctrl+Shift+C and pastes with Ctrl+Shift+V, leaving the paste to the browser with nothing copied', async () => {
    const { editor } = await mount();
    const key = (letter: string) => ({ key: letter.toUpperCase(), code: `Key${letter.toUpperCase()}`, keyCode: letter.toUpperCase().charCodeAt(0), ctrlKey: true, shiftKey: true });
    editor.commands.setTextSelection({ from: 12, to: 17 });
    // Nothing copied yet: the key is not taken, so the browser pastes as plain text.
    expect(fireEvent.keyDown(editor.view.dom, key('v'))).toBe(true);

    editor.commands.setTextSelection({ from: 2, to: 4 });
    expect(fireEvent.keyDown(editor.view.dom, key('c'))).toBe(false);
    expect(formatPainterState(editor.state).mode).toBe('off');
    editor.commands.setTextSelection({ from: 29, to: 43 });
    expect(fireEvent.keyDown(editor.view.dom, key('v'))).toBe(false);
    expect(Object.keys(marksAt(editor, 29)).sort()).toEqual(['bold', 'textStyle']);
    // The whole paragraph was the target, so it takes the heading's paragraph formatting.
    expect(blockAt(editor, 2)).toMatchObject({ type: 'heading', level: 2, align: 'center' });
  });

  it('is recorded as a formatting change while changes are tracked', async () => {
    const { editor } = await mount({ trackChanges: true });
    editor.chain().setTextSelection({ from: 2, to: 4 }).copyFormat().run();
    editor.chain().setTextSelection({ from: 29, to: 31 }).pasteFormat().run();
    expect(marksAt(editor, 29)).toHaveProperty('formatChange');
  });

  it('has an Italian label', async () => {
    await mount({ labels: ITALIAN_DOCUMENT_EDITOR_LABELS });
    expect(screen.getByRole('button', { name: 'Copia formato' }).getAttribute('aria-pressed')).toBe('false');
  });
});
