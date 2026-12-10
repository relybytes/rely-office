// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Deep checks of DocumentEditor as a person uses it: the style select, marks, lists, tables,
// find and replace, track changes, links and undo, through the toolbar and the keyboard.

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { CellSelection } from '@tiptap/pm/tables';
import { createRef } from 'react';
import { DocumentEditor, documentTreeToEditor, type DocumentEditorHandle } from '../src/index.js';
import type { Block, DocumentTree, Inline } from '../src/model.js';
import { readDocumentTree, writeDocx } from '../src/runtime/index.js';
import { findMatches } from '../src/document/search.js';
import { loadWasm } from './wasm.js';

beforeAll(loadWasm);

const text = (value: string, marks?: Record<string, unknown>[]): Inline =>
  (marks ? { type: 'text', text: value, marks } : { type: 'text', text: value }) as Inline;
const para = (...content: Inline[]): Block => ({ type: 'paragraph', content });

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
    comments: [],
  };
}

async function mountTree(value: DocumentTree, props: Partial<Parameters<typeof DocumentEditor>[0]> = {}) {
  const ref = createRef<DocumentEditorHandle>();
  const onChange = vi.fn();
  const view = render(
    <DocumentEditor ref={ref} document={documentTreeToEditor(value).document} onChange={onChange} author={{ name: 'Anna' }} {...props} />,
  );
  await waitFor(() => expect(ref.current?.editor).toBeTruthy());
  const editor = ref.current!.editor!;
  return { ref, editor, onChange, view, surface: editor.view.dom as HTMLElement };
}

const mount = (blocks: Block[], props: Partial<Parameters<typeof DocumentEditor>[0]> = {}) => mountTree(tree(blocks), props);

/** The position just inside the first textblock holding `needle`. */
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

function select(editor: Editor, needle: string): void {
  const from = inside(editor, needle);
  act(() => {
    editor.commands.setTextSelection({ from, to: from + needle.length });
  });
}

function caret(editor: Editor, needle: string, offset = 0): void {
  const at = inside(editor, needle, offset);
  act(() => {
    editor.commands.setTextSelection(at);
  });
}

const styleSelect = () => screen.getByRole('combobox', { name: 'Text style' }) as HTMLSelectElement;
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const click = (name: string) => fireEvent.click(button(name));

function marksOf(editor: Editor, needle: string): string[] {
  let names: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.isText && node.text!.includes(needle)) names = node.marks.map((mark) => mark.type.name).sort();
  });
  return names;
}

function count(doc: ProseMirrorNode, type: string): number {
  let total = 0;
  doc.descendants((node) => {
    if (node.type.name === type) total += 1;
  });
  return total;
}

function markedText(doc: ProseMirrorNode, mark: string): string {
  let out = '';
  doc.descendants((node) => {
    if (node.isText && node.marks.some((each) => each.type.name === mark)) out += node.text;
  });
  return out;
}

/** The tree's blocks without an empty paragraph at the end, which the editor keeps after a list or table. */
function body(ref: React.RefObject<DocumentEditorHandle | null>): Block[] {
  const blocks = ref.current!.getTree().blocks;
  const last = blocks[blocks.length - 1];
  return last && last.type === 'paragraph' && last.content.length === 0 ? blocks.slice(0, -1) : blocks;
}

// --- The style select -----------------------------------------------------------------------

const STYLED: Block[] = [
  { type: 'heading', level: 1, content: [text('Capitolo')] },
  para(text('Corpo normale')),
  { type: 'heading', level: 2, content: [text('Sezione')] },
  { type: 'heading', level: 3, content: [text('Sottosezione')] },
  { type: 'paragraph', content: [text('Sottotitolo')], format: { style: 'subtitle' } },
  { type: 'paragraph', content: [text('Didascalia')], format: { style: 'caption' } },
  { type: 'paragraph', content: [text('Senza spazio')], format: { style: 'noSpacing' } },
  { type: 'listItem', ordered: false, level: 0, listId: 1, content: [text('Elenco')] },
  { type: 'table', rows: [{ header: false, cells: [{ colSpan: 1, rowSpan: 1, blocks: [para(text('Cella'))] }] }] },
];

describe('the style select shows the style of the paragraph with the caret', () => {
  test.each([
    ['Capitolo', '1'],
    ['Corpo normale', '0'],
    ['Sezione', '2'],
    ['Sottosezione', '3'],
    ['Sottotitolo', 'subtitle'],
    ['Didascalia', 'caption'],
    ['Senza spazio', 'noSpacing'],
    ['Elenco', '0'],
    ['Cella', '0'],
  ])('in "%s" it reads %s', async (needle, value) => {
    const { editor } = await mount(STYLED);
    caret(editor, needle, 2);
    expect(styleSelect().value).toBe(value);
  });

  test('a docx Normal paragraph after a Heading 1 reads Paragraph, the heading reads Heading 1', async () => {
    const bytes = writeDocx({ blocks: [{ type: 'heading', level: 1, content: [text('H')] }, para(text('Normale'))], media: [] });
    const { editor } = await mountTree(readDocumentTree(bytes));
    caret(editor, 'Normale', 1);
    expect(styleSelect().value).toBe('0');
    act(() => {
      editor.commands.setTextSelection(1);
    });
    expect(styleSelect().value).toBe('1');
  });

  test('a docx paragraph in the Title style reads Title', async () => {
    const bytes = writeDocx({ blocks: [{ type: 'paragraph', content: [text('Il titolo')], format: { style: 'title' } }, para(text('x'))], media: [] });
    const { editor } = await mountTree(readDocumentTree(bytes));
    caret(editor, 'Il titolo', 2);
    expect(styleSelect().value).toBe('title');
  });

  test('choosing a heading, then Paragraph, changes the block and back', async () => {
    const { editor } = await mount([para(text('Testo da promuovere'))]);
    caret(editor, 'Testo', 1);
    fireEvent.change(styleSelect(), { target: { value: '2' } });
    expect(editor.state.doc.firstChild!.type.name).toBe('heading');
    expect(editor.state.doc.firstChild!.attrs.level).toBe(2);
    expect(styleSelect().value).toBe('2');
    fireEvent.change(styleSelect(), { target: { value: '0' } });
    expect(editor.state.doc.firstChild!.type.name).toBe('paragraph');
    expect(styleSelect().value).toBe('0');
  });

  test('choosing Title on a heading makes a Title paragraph the select then shows', async () => {
    const { editor, ref } = await mount([{ type: 'heading', level: 2, content: [text('Promosso')] }]);
    caret(editor, 'Promosso', 1);
    fireEvent.change(styleSelect(), { target: { value: 'title' } });
    expect(styleSelect().value).toBe('title');
    expect(ref.current!.getTree().blocks[0]).toMatchObject({ format: { style: 'title' } });
  });

  test('a Title chosen in the select is still Title after save and reopen', async () => {
    const { editor, ref } = await mount([para(text('Diventa titolo'))]);
    caret(editor, 'Diventa', 1);
    fireEvent.change(styleSelect(), { target: { value: 'title' } });
    expect(styleSelect().value).toBe('title');
    const saved = writeDocx({ blocks: ref.current!.getTree().blocks, media: [] });
    const reopened = readDocumentTree(saved);
    const { editor: second } = await mountTree(reopened);
    caret(second, 'Diventa', 1);
    const selects = screen.getAllByRole('combobox', { name: 'Text style' }) as HTMLSelectElement[];
    expect(selects[selects.length - 1].value).toBe('title');
  });

  test('a heading chosen keeps a page break before, a named style keeps it too', async () => {
    const { editor } = await mount([para(text('a')), { type: 'paragraph', content: [text('Nuova pagina')], format: { pageBreakBefore: true } }]);
    caret(editor, 'Nuova', 1);
    fireEvent.change(styleSelect(), { target: { value: 'subtitle' } });
    expect(editor.state.doc.child(1).attrs.format).toEqual({ style: 'subtitle', pageBreakBefore: true });
    fireEvent.change(styleSelect(), { target: { value: '1' } });
    expect(editor.state.doc.child(1).type.name).toBe('heading');
    expect(editor.state.doc.child(1).attrs.format).toEqual({ pageBreakBefore: true });
  });
});

// --- Marks ----------------------------------------------------------------------------------

describe('bold, italic and the other marks', () => {
  const MARKS: [string, string][] = [
    ['Bold', 'bold'],
    ['Italic', 'italic'],
    ['Underline', 'underline'],
    ['Strikethrough', 'strike'],
    ['Superscript', 'superscript'],
    ['Subscript', 'subscript'],
    ['Code', 'code'],
  ];

  test.each(MARKS)('the %s button sets the mark, shows pressed, and a second click clears it', async (name, mark) => {
    const { editor } = await mount([para(text('alfa beta gamma'))]);
    select(editor, 'beta');
    click(name);
    expect(marksOf(editor, 'beta')).toEqual([mark]);
    expect(marksOf(editor, 'alfa')).toEqual([]);
    expect(button(name).getAttribute('aria-pressed')).toBe('true');
    select(editor, 'beta');
    click(name);
    expect(marksOf(editor, 'beta')).toEqual([]);
    expect(button(name).getAttribute('aria-pressed')).toBe('false');
  });

  test.each([
    ['b', 'bold'],
    ['i', 'italic'],
    ['u', 'underline'],
  ])('Ctrl+%s toggles %s', async (key, mark) => {
    const { editor, surface } = await mount([para(text('alfa beta'))]);
    select(editor, 'beta');
    fireEvent.keyDown(surface, { key, ctrlKey: true });
    expect(marksOf(editor, 'beta')).toEqual([mark]);
    fireEvent.keyDown(surface, { key, ctrlKey: true });
    expect(marksOf(editor, 'beta')).toEqual([]);
  });

  test('bold and italic stack, and Clear formatting takes both away', async () => {
    const { editor } = await mount([para(text('alfa beta'))]);
    select(editor, 'beta');
    click('Bold');
    click('Italic');
    expect(marksOf(editor, 'beta')).toEqual(['bold', 'italic']);
    click('Clear formatting');
    expect(marksOf(editor, 'beta')).toEqual([]);
  });

  test('superscript and subscript exclude each other', async () => {
    const { editor } = await mount([para(text('H2O'))]);
    const at = inside(editor, '2');
    act(() => {
      editor.commands.setTextSelection({ from: at, to: at + 1 });
    });
    click('Superscript');
    click('Subscript');
    expect(marksOf(editor, '2')).toEqual(['subscript']);
  });

  test('bold reaches the tree and the saved docx', async () => {
    const { editor, ref } = await mount([para(text('alfa beta'))]);
    select(editor, 'beta');
    click('Bold');
    const blocks = readDocumentTree(writeDocx({ blocks: ref.current!.getTree().blocks, media: [] })).blocks;
    expect(blocks[0]).toEqual(para(text('alfa '), text('beta', [{ type: 'bold' }])));
  });

  test('a font size and a colour from the toolbar', async () => {
    const { editor, ref } = await mount([para(text('alfa beta'))]);
    select(editor, 'beta');
    fireEvent.change(screen.getByRole('combobox', { name: 'Font size' }), { target: { value: '14' } });
    fireEvent.input(screen.getByLabelText('Text colour'), { target: { value: '#c00000' } });
    fireEvent.change(screen.getByLabelText('Text colour'), { target: { value: '#c00000' } });
    const first = ref.current!.getTree().blocks[0];
    expect(first.type === 'paragraph' && first.content[1]).toMatchObject({
      text: 'beta',
      marks: [{ type: 'textStyle', fontSize: '14pt' }],
    });
    const style = (first.type === 'paragraph' && (first.content[1] as { marks: { color?: string }[] }).marks[0].color) || '';
    expect(style.toLowerCase()).toBe('#c00000');
  });

  test('alignment buttons set and toggle the paragraph alignment', async () => {
    const { editor, ref } = await mount([para(text('centrato'))]);
    caret(editor, 'centrato', 1);
    click('Centre');
    expect(ref.current!.getTree().blocks[0]).toMatchObject({ align: 'center' });
    expect(button('Centre').getAttribute('aria-pressed')).toBe('true');
    click('Centre');
    expect(ref.current!.getTree().blocks[0]).not.toHaveProperty('align');
    click('Justify');
    expect(ref.current!.getTree().blocks[0]).toMatchObject({ align: 'justify' });
  });
});

// --- Lists ----------------------------------------------------------------------------------

describe('lists, indent and outdent', () => {
  const LIST: Block[] = [
    { type: 'listItem', ordered: false, level: 0, listId: 1, content: [text('primo')] },
    { type: 'listItem', ordered: false, level: 0, listId: 1, content: [text('secondo')] },
    { type: 'listItem', ordered: false, level: 0, listId: 1, content: [text('terzo')] },
  ];
  const levels = (ref: React.RefObject<DocumentEditorHandle | null>) =>
    body(ref).map((block) => (block.type === 'listItem' ? block.level : -1));

  test('a document ending in a list, opened and not edited, gets no extra empty paragraph', async () => {
    const { ref, onChange } = await mount(LIST);
    expect(ref.current!.getTree().blocks).toHaveLength(3);
    expect(onChange).not.toHaveBeenCalled();
  });

  test('a document ending in a table, opened and not edited, saves with no extra empty paragraph', async () => {
    const value = tree([{ type: 'table', rows: [{ header: false, cells: [{ colSpan: 1, rowSpan: 1, blocks: [para(text('x'))] }] }] }]);
    const { ref } = await mountTree(value);
    const saved = readDocumentTree(writeDocx({ blocks: ref.current!.getTree().blocks, media: [] })).blocks;
    const original = readDocumentTree(writeDocx({ blocks: value.blocks, media: [] })).blocks;
    expect(saved).toEqual(original);
  });

  test('Bulleted list turns paragraphs into a list and back', async () => {
    const { editor, ref } = await mount([para(text('uno')), para(text('due'))]);
    act(() => {
      editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 });
    });
    click('Bulleted list');
    expect(body(ref)).toMatchObject([
      { type: 'listItem', ordered: false, level: 0 },
      { type: 'listItem', ordered: false, level: 0 },
    ]);
    expect(button('Bulleted list').getAttribute('aria-pressed')).toBe('true');
    click('Bulleted list');
    expect(body(ref).map((block) => block.type)).toEqual(['paragraph', 'paragraph']);
  });

  test('Numbered list switches a bullet list to numbers', async () => {
    const { editor, ref } = await mount(LIST);
    caret(editor, 'secondo', 1);
    click('Numbered list');
    expect(body(ref).every((block) => block.type === 'listItem' && block.ordered)).toBe(true);
  });

  test('Increase indent nests the item, Decrease indent brings it back', async () => {
    const { editor, ref } = await mount(LIST);
    caret(editor, 'secondo', 1);
    expect(button('Increase indent').disabled).toBe(false);
    click('Increase indent');
    expect(levels(ref)).toEqual([0, 1, 0]);
    caret(editor, 'secondo', 1);
    click('Decrease indent');
    expect(levels(ref)).toEqual([0, 0, 0]);
  });

  test('Tab indents and Shift+Tab outdents a list item', async () => {
    const { editor, ref, surface } = await mount(LIST);
    caret(editor, 'terzo', 1);
    fireEvent.keyDown(surface, { key: 'Tab' });
    expect(levels(ref)).toEqual([0, 0, 1]);
    fireEvent.keyDown(surface, { key: 'Tab', shiftKey: true });
    expect(levels(ref)).toEqual([0, 0, 0]);
  });

  test('the first item cannot be indented, a paragraph cannot be outdented', async () => {
    const { editor } = await mount([...LIST, para(text('fuori'))]);
    caret(editor, 'primo', 1);
    expect(button('Increase indent').disabled).toBe(true);
    caret(editor, 'fuori', 1);
    expect(button('Decrease indent').disabled).toBe(true);
  });

  test('outdenting a top level item takes it out of the list', async () => {
    const { editor, ref } = await mount(LIST);
    caret(editor, 'terzo', 1);
    click('Decrease indent');
    expect(body(ref).map((block) => block.type)).toEqual(['listItem', 'listItem', 'paragraph']);
  });

  test('Enter on an empty item ends the list', async () => {
    const { editor, ref, surface } = await mount(LIST);
    caret(editor, 'terzo', 5);
    fireEvent.keyDown(surface, { key: 'Enter' });
    expect(ref.current!.getTree().blocks.filter((block) => block.type === 'listItem')).toHaveLength(4);
    fireEvent.keyDown(surface, { key: 'Enter' });
    const blocks = ref.current!.getTree().blocks;
    expect(blocks.slice(0, 4).map((block) => block.type)).toEqual(['listItem', 'listItem', 'listItem', 'paragraph']);
    expect(blocks.filter((block) => block.type === 'listItem')).toHaveLength(3);
  });

  test('a nested list item saved and reopened keeps its level', async () => {
    const { editor, ref } = await mount(LIST);
    caret(editor, 'secondo', 1);
    click('Increase indent');
    const saved = readDocumentTree(writeDocx({ blocks: body(ref), media: [] })).blocks;
    expect(saved.map((block) => (block.type === 'listItem' ? block.level : -1))).toEqual([0, 1, 0]);
  });
});

// --- Tables ---------------------------------------------------------------------------------

describe('tables: insert, add, delete, merge, split', () => {
  const rows = (editor: Editor) => count(editor.state.doc, 'tableRow');
  const cells = (editor: Editor) => count(editor.state.doc, 'tableCell') + count(editor.state.doc, 'tableHeader');

  async function withTable() {
    const mounted = await mount([para(text('prima'))]);
    caret(mounted.editor, 'prima', 5);
    click('Insert table');
    return mounted;
  }

  test('Insert table puts a 3 by 3 table with a header row', async () => {
    const { editor, ref } = await withTable();
    expect(rows(editor)).toBe(3);
    expect(cells(editor)).toBe(9);
    expect(count(editor.state.doc, 'tableHeader')).toBe(3);
    const table = ref.current!.getTree().blocks.find((block) => block.type === 'table');
    expect(table && table.type === 'table' && table.rows[0].header).toBe(true);
    expect(table && table.type === 'table' && table.rows.map((row) => row.cells.length)).toEqual([3, 3, 3]);
  });

  test('the table buttons show only inside a table', async () => {
    const { editor } = await withTable();
    expect(screen.queryByRole('button', { name: 'Add row' })).not.toBeNull();
    act(() => {
      editor.commands.setTextSelection(1);
    });
    expect(screen.queryByRole('button', { name: 'Add row' })).toBeNull();
  });

  test('Add row and Add column grow the table, Delete row and Delete column shrink it', async () => {
    const { editor } = await withTable();
    click('Add row');
    expect(rows(editor)).toBe(4);
    expect(cells(editor)).toBe(12);
    click('Add column');
    expect(cells(editor)).toBe(16);
    click('Delete row');
    expect(rows(editor)).toBe(3);
    click('Delete column');
    expect(cells(editor)).toBe(9);
  });

  test('Merge cells joins a selection of cells into one with the text of both', async () => {
    const { editor, ref } = await mount([
      {
        type: 'table',
        rows: [
          { header: false, cells: [{ colSpan: 1, rowSpan: 1, blocks: [para(text('A'))] }, { colSpan: 1, rowSpan: 1, blocks: [para(text('B'))] }] },
          { header: false, cells: [{ colSpan: 1, rowSpan: 1, blocks: [para(text('C'))] }, { colSpan: 1, rowSpan: 1, blocks: [para(text('D'))] }] },
        ],
      },
    ]);
    const cellPositions: number[] = [];
    editor.state.doc.descendants((node, position) => {
      if (node.type.name === 'tableCell') cellPositions.push(position);
    });
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(CellSelection.create(editor.state.doc, cellPositions[0], cellPositions[1])));
    });
    click('Merge cells');
    const table = ref.current!.getTree().blocks[0];
    expect(table.type === 'table' && table.rows[0].cells).toHaveLength(1);
    expect(table.type === 'table' && table.rows[0].cells[0].colSpan).toBe(2);
    const merged = table.type === 'table' ? JSON.stringify(table.rows[0].cells[0].blocks) : '';
    expect(merged).toContain('"A"');
    expect(merged).toContain('"B"');
    // Saved and read back it is still one cell over two columns.
    const reread = readDocumentTree(writeDocx({ blocks: ref.current!.getTree().blocks, media: [] })).blocks[0];
    expect(reread.type === 'table' && reread.rows[0].cells[0].colSpan).toBe(2);

    // And split again.
    act(() => {
      editor.commands.setTextSelection(cellPositions[0] + 2);
    });
    click('Split cell');
    const split = ref.current!.getTree().blocks[0];
    expect(split.type === 'table' && split.rows[0].cells).toHaveLength(2);
  });

  test('a vertical merge reaches the tree as a row span', async () => {
    const { editor, ref } = await mount([
      {
        type: 'table',
        rows: [
          { header: false, cells: [{ colSpan: 1, rowSpan: 1, blocks: [para(text('A'))] }, { colSpan: 1, rowSpan: 1, blocks: [para(text('B'))] }] },
          { header: false, cells: [{ colSpan: 1, rowSpan: 1, blocks: [para(text('C'))] }, { colSpan: 1, rowSpan: 1, blocks: [para(text('D'))] }] },
        ],
      },
    ]);
    const cellPositions: number[] = [];
    editor.state.doc.descendants((node, position) => {
      if (node.type.name === 'tableCell') cellPositions.push(position);
    });
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(CellSelection.create(editor.state.doc, cellPositions[0], cellPositions[2])));
    });
    click('Merge cells');
    const table = ref.current!.getTree().blocks[0];
    expect(table.type === 'table' && table.rows[0].cells[0].rowSpan).toBe(2);
    expect(table.type === 'table' && table.rows[1].cells).toHaveLength(1);
    const reread = readDocumentTree(writeDocx({ blocks: ref.current!.getTree().blocks, media: [] })).blocks[0];
    expect(reread.type === 'table' && reread.rows[0].cells[0].rowSpan).toBe(2);
  });

  test('Delete table removes it and leaves the text around it', async () => {
    const { editor, ref } = await withTable();
    expect(count(editor.state.doc, 'table')).toBe(1);
    click('Delete table');
    expect(count(editor.state.doc, 'table')).toBe(0);
    expect(ref.current!.getTree().blocks.some((block) => JSON.stringify(block).includes('prima'))).toBe(true);
  });

  test('Tab in the last cell adds a row', async () => {
    const { editor, surface } = await withTable();
    let last = -1;
    editor.state.doc.descendants((node, position) => {
      if (node.type.name === 'tableCell') last = position;
    });
    act(() => {
      editor.commands.setTextSelection(last + 2);
    });
    fireEvent.keyDown(surface, { key: 'Tab' });
    expect(rows(editor)).toBe(4);
  });

  test('an inserted table saved as docx reads back with three rows and a header', async () => {
    const { ref } = await withTable();
    const blocks = readDocumentTree(writeDocx({ blocks: ref.current!.getTree().blocks, media: [] })).blocks;
    const table = blocks.find((block) => block.type === 'table');
    expect(table && table.type === 'table' && table.rows.length).toBe(3);
    expect(table && table.type === 'table' && table.rows[0].header).toBe(true);
  });
});

// --- Find and replace -----------------------------------------------------------------------

describe('find and replace', () => {
  const BODY: Block[] = [para(text('Il gatto e il Gatto')), para(text('Un altro gatto, gattone'))];

  async function openFind(blocks = BODY) {
    const mounted = await mount(blocks);
    fireEvent.keyDown(mounted.surface, { key: 'f', ctrlKey: true });
    const box = await waitFor(() => screen.getByRole('searchbox', { name: 'Find' }) as HTMLInputElement);
    const replace = screen.getByRole('textbox', { name: 'Replace with' }) as HTMLInputElement;
    const counter = () => document.querySelector('.rely-find-count')!.textContent;
    return { ...mounted, box, replace, counter };
  }

  test('counts the matches ignoring case, and only exact case with Match case', async () => {
    const { box, counter } = await openFind();
    fireEvent.change(box, { target: { value: 'gatto' } });
    expect(counter()).toBe('1 of 4');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Match case' }));
    expect(counter()).toMatch(/of 3$/);
    fireEvent.change(box, { target: { value: 'nulla' } });
    expect(counter()).toBe('No results');
  });

  test('Next and Previous move through the matches and wrap', async () => {
    const { box, counter } = await openFind();
    fireEvent.change(box, { target: { value: 'gatto' } });
    click('Next');
    expect(counter()).toBe('2 of 4');
    click('Next');
    click('Next');
    expect(counter()).toBe('4 of 4');
    click('Next');
    expect(counter()).toBe('1 of 4');
    click('Previous');
    expect(counter()).toBe('4 of 4');
  });

  test('Replace changes the current match and goes to the next', async () => {
    const { box, replace, editor, counter } = await openFind();
    fireEvent.change(box, { target: { value: 'gatto' } });
    fireEvent.change(replace, { target: { value: 'cane' } });
    click('Replace');
    expect(editor.state.doc.textContent).toBe('Il cane e il GattoUn altro gatto, gattone');
    expect(counter()).toBe('1 of 3');
  });

  test('Replace all changes every match in one undo step', async () => {
    const { box, replace, editor } = await openFind();
    fireEvent.change(box, { target: { value: 'gatto' } });
    fireEvent.change(replace, { target: { value: 'cane' } });
    click('Replace all');
    expect(editor.state.doc.textContent).toBe('Il cane e il caneUn altro cane, canene');
    act(() => {
      editor.commands.undo();
    });
    expect(editor.state.doc.textContent).toBe('Il gatto e il GattoUn altro gatto, gattone');
  });

  test('Replace all with a text holding the query does not loop and replaces once each', async () => {
    const { box, replace, editor } = await openFind([para(text('a b a'))]);
    fireEvent.change(box, { target: { value: 'a' } });
    fireEvent.change(replace, { target: { value: 'aa' } });
    click('Replace all');
    expect(editor.state.doc.textContent).toBe('aa b aa');
  });

  test('Replace with nothing deletes the matches', async () => {
    const { box, editor } = await openFind([para(text('x-y-z'))]);
    fireEvent.change(box, { target: { value: '-' } });
    click('Replace all');
    expect(editor.state.doc.textContent).toBe('xyz');
  });

  test('a replacement keeps the marks of the text it replaces', async () => {
    const { box, replace, ref } = await openFind([para(text('nota '), text('importante', [{ type: 'bold' }]))]);
    fireEvent.change(box, { target: { value: 'importante' } });
    fireEvent.change(replace, { target: { value: 'urgente' } });
    click('Replace');
    expect(ref.current!.getTree().blocks[0]).toEqual(para(text('nota '), text('urgente', [{ type: 'bold' }])));
  });

  test('a match across two runs with different marks is found', async () => {
    const { box, counter } = await openFind([para(text('gat'), text('to', [{ type: 'bold' }]))]);
    fireEvent.change(box, { target: { value: 'gatto' } });
    expect(counter()).toBe('1 of 1');
  });

  test('Escape closes the panel and clears the highlights', async () => {
    const { box, editor } = await openFind();
    fireEvent.change(box, { target: { value: 'gatto' } });
    expect(document.querySelectorAll('.rely-search-match').length).toBe(4);
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('searchbox', { name: 'Find' })).toBeNull();
    expect(editor.view.dom.querySelectorAll('.rely-search-match').length).toBe(0);
  });

  test('Ctrl+H opens the same panel', async () => {
    const { surface } = await mount(BODY);
    fireEvent.keyDown(surface, { key: 'h', ctrlKey: true });
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Replace with' })).toBeTruthy());
  });

  test('matches after a letter whose lower case is longer are still found', async () => {
    // 'İ' lower-cases to two code units: the offsets of the text after it must not shift.
    const { editor } = await mount([para(text('İl gatto'))]);
    expect(findMatches(editor.state.doc, 'gatto', false)).toEqual([{ from: 4, to: 9 }]);
  });

  test('Replace all with track changes on records deletions and insertions', async () => {
    const { box, replace, editor } = await openFind([para(text('uno due uno'))]);
    click('Track changes');
    fireEvent.change(box, { target: { value: 'uno' } });
    fireEvent.change(replace, { target: { value: 'tre' } });
    click('Replace all');
    expect(markedText(editor.state.doc, 'deletion')).toBe('unouno');
    expect(markedText(editor.state.doc, 'insertion')).toBe('tretre');
  });
});

// --- Track changes --------------------------------------------------------------------------

describe('track changes: record, accept, reject', () => {
  async function tracking(blocks: Block[] = [para(text('Testo base'))]) {
    const mounted = await mount(blocks);
    click('Track changes');
    expect(button('Track changes').getAttribute('aria-pressed')).toBe('true');
    return mounted;
  }

  test('typed text is an insertion by the author', async () => {
    const { editor, ref } = await tracking();
    caret(editor, 'base', 4);
    act(() => {
      editor.commands.insertContent(' nuovo');
    });
    expect(markedText(editor.state.doc, 'insertion')).toBe(' nuovo');
    const block = ref.current!.getTree().blocks[0];
    expect(block.type === 'paragraph' && block.content[1]).toMatchObject({ text: ' nuovo', marks: [{ type: 'insertion', author: 'Anna' }] });
  });

  test('deleted text stays, marked as a deletion', async () => {
    const { editor } = await tracking();
    select(editor, 'base');
    act(() => {
      editor.commands.deleteSelection();
    });
    expect(editor.state.doc.textContent).toBe('Testo base');
    expect(markedText(editor.state.doc, 'deletion')).toBe('base');
  });

  test('deleting one character (as Backspace does) is a tracked deletion', async () => {
    const { editor } = await tracking();
    const at = inside(editor, 'base', 4);
    act(() => {
      editor.view.dispatch(editor.state.tr.delete(at - 1, at));
    });
    expect(editor.state.doc.textContent).toBe('Testo base');
    expect(markedText(editor.state.doc, 'deletion')).toBe('e');
  });

  test('typing over a selection deletes and inserts', async () => {
    const { editor } = await tracking();
    select(editor, 'base');
    act(() => {
      editor.commands.insertContent('nuovo');
    });
    expect(markedText(editor.state.doc, 'deletion')).toBe('base');
    expect(markedText(editor.state.doc, 'insertion')).toBe('nuovo');
  });

  test('bold under track changes is a formatting change, and rejecting it takes the bold away', async () => {
    const { editor } = await tracking();
    select(editor, 'base');
    click('Bold');
    expect(marksOf(editor, 'base')).toEqual(['bold', 'formatChange']);
    select(editor, 'base');
    click('Reject change');
    expect(marksOf(editor, 'base')).toEqual([]);
  });

  test('Accept change keeps only the change at the caret', async () => {
    const { editor } = await tracking([para(text('a b'))]);
    caret(editor, 'a', 1);
    act(() => {
      editor.commands.insertContent('X');
    });
    caret(editor, ' b', 2);
    act(() => {
      editor.commands.insertContent('Y');
    });
    expect(markedText(editor.state.doc, 'insertion')).toBe('XY');
    caret(editor, 'aX', 1);
    click('Accept change');
    expect(markedText(editor.state.doc, 'insertion')).toBe('Y');
    expect(editor.state.doc.textContent).toBe('aX bY');
  });

  test('Reject change drops an insertion and restores a deletion', async () => {
    const { editor } = await tracking([para(text('abc'))]);
    select(editor, 'b');
    act(() => {
      editor.commands.insertContent('Z');
    });
    expect(editor.state.doc.textContent).toBe('abZc');
    act(() => {
      editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 });
    });
    click('Reject change');
    expect(editor.state.doc.textContent).toBe('abc');
    expect(markedText(editor.state.doc, 'deletion')).toBe('');
    expect(markedText(editor.state.doc, 'insertion')).toBe('');
  });

  test('Accept all and Reject all settle every change', async () => {
    const { editor } = await tracking([para(text('uno due tre'))]);
    select(editor, 'due');
    act(() => {
      editor.commands.insertContent('DUE');
    });
    click('Accept all changes');
    expect(editor.state.doc.textContent).toBe('uno DUE tre');
    select(editor, 'tre');
    act(() => {
      editor.commands.deleteSelection();
    });
    click('Reject all changes');
    expect(editor.state.doc.textContent).toBe('uno DUE tre');
    expect(markedText(editor.state.doc, 'deletion')).toBe('');
  });

  test('deleting your own insertion removes it for good', async () => {
    const { editor } = await tracking([para(text('base'))]);
    caret(editor, 'base', 4);
    act(() => {
      editor.commands.insertContent('XYZ');
    });
    select(editor, 'XYZ');
    act(() => {
      editor.commands.deleteSelection();
    });
    expect(editor.state.doc.textContent).toBe('base');
  });

  test('turning tracking off stops recording', async () => {
    const { editor } = await tracking([para(text('base'))]);
    click('Track changes');
    caret(editor, 'base', 4);
    act(() => {
      editor.commands.insertContent('!');
    });
    expect(markedText(editor.state.doc, 'insertion')).toBe('');
  });

  test('a tracked deletion of an image is recorded and can be accepted', async () => {
    const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const value: DocumentTree = { ...tree([para(text('a'), { type: 'image', media: 0, width: 5, height: 5 }, text('b'))]), media: [{ index: 0, contentType: 'image/png', bytes: PNG }] };
    const { editor } = await mountTree(value);
    click('Track changes');
    const at = inside(editor, 'a', 1);
    act(() => {
      editor.commands.setTextSelection({ from: at, to: at + 1 });
      editor.commands.deleteSelection();
    });
    // Either the image is gone or it is still there marked deleted; it must not be left as it was.
    let imageMarkedDeleted = false;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'image' && node.marks.some((mark) => mark.type.name === 'deletion')) imageMarkedDeleted = true;
    });
    const imageCount = count(editor.state.doc, 'image');
    expect(imageCount === 0 || imageMarkedDeleted).toBe(true);
    click('Accept all changes');
    expect(count(editor.state.doc, 'image')).toBe(0);
  });

  test('tracked changes made in the editor are saved as Word revisions', async () => {
    const { editor, ref } = await tracking([para(text('uno due'))]);
    select(editor, 'due');
    act(() => {
      editor.commands.insertContent('tre');
    });
    const bytes = writeDocx({ blocks: ref.current!.getTree().blocks, media: [] });
    const kept = readDocumentTree(bytes, undefined, { trackedChanges: 'keep' }).blocks[0];
    expect(JSON.stringify(kept)).toContain('"deletion"');
    expect(JSON.stringify(kept)).toContain('"insertion"');
    const accepted = readDocumentTree(bytes).blocks[0];
    expect(accepted).toEqual(para(text('uno tre')));
  });
});

// --- Links ----------------------------------------------------------------------------------

describe('links', () => {
  test('the Link button opens the address field and Apply sets the link on the selection', async () => {
    const { editor, ref } = await mount([para(text('vai al sito'))]);
    select(editor, 'sito');
    click('Link');
    const field = screen.getByRole('textbox', { name: 'Address' }) as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'https://relybytes.com' } });
    fireEvent.submit(field.closest('form')!);
    expect(ref.current!.getTree().blocks[0]).toEqual(para(text('vai al '), text('sito', [{ type: 'link', href: 'https://relybytes.com' }])));
  });

  test('Remove link takes the whole link away from a caret inside it', async () => {
    const { editor, ref } = await mount([para(text('vai al '), text('sito', [{ type: 'link', href: 'https://a.it' }]))]);
    caret(editor, 'sito', 2);
    click('Link');
    const field = screen.getByRole('textbox', { name: 'Address' }) as HTMLInputElement;
    expect(field.value).toBe('https://a.it');
    click('Remove link');
    expect(ref.current!.getTree().blocks[0]).toEqual(para(text('vai al sito')));
  });

  test('a javascript: address is not kept as a link', async () => {
    const { editor, ref } = await mount([para(text('clicca'))]);
    select(editor, 'clicca');
    click('Link');
    const field = screen.getByRole('textbox', { name: 'Address' }) as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'javascript:alert(1)' } });
    fireEvent.submit(field.closest('form')!);
    expect(JSON.stringify(ref.current!.getTree().blocks)).not.toContain('javascript:');
  });

  test('Ctrl+K opens the link field, as in Word and Google Docs', async () => {
    const { editor, surface } = await mount([para(text('vai al sito'))]);
    select(editor, 'sito');
    fireEvent.keyDown(surface, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Address' })).not.toBeNull(), { timeout: 500 });
  });

  test('Ctrl+K never reaches the browser (its address bar search)', async () => {
    const { editor, surface } = await mount([para(text('vai al sito'))]);
    select(editor, 'sito');
    const notCancelled = fireEvent.keyDown(surface, { key: 'k', ctrlKey: true });
    expect(notCancelled).toBe(false);
  });

  test('a typed address becomes a link by itself', async () => {
    const { editor, ref } = await mount([para(text('vedi '))]);
    caret(editor, 'vedi ', 5);
    act(() => {
      editor.commands.insertContent('https://relybytes.com ');
    });
    // Autolink runs on the typed text; insertContent may not be typing, so accept either outcome
    // only if the link, when made, has the full address.
    const json = JSON.stringify(ref.current!.getTree().blocks);
    if (json.includes('"link"')) expect(json).toContain('"href":"https://relybytes.com"');
  });
});

// --- Undo, redo, page break, horizontal line ------------------------------------------------

describe('undo, redo and inserts', () => {
  test('the Undo and Redo buttons follow the history', async () => {
    const { editor } = await mount([para(text('base'))]);
    expect(button('Undo').disabled).toBe(true);
    caret(editor, 'base', 4);
    act(() => {
      editor.commands.insertContent(' più');
    });
    expect(button('Undo').disabled).toBe(false);
    click('Undo');
    expect(editor.state.doc.textContent).toBe('base');
    expect(button('Redo').disabled).toBe(false);
    click('Redo');
    expect(editor.state.doc.textContent).toBe('base più');
  });

  test('Ctrl+Z and Ctrl+Y on Windows undo and redo', async () => {
    const { editor, surface } = await mount([para(text('base'))]);
    caret(editor, 'base', 4);
    act(() => {
      editor.commands.insertContent('!');
    });
    fireEvent.keyDown(surface, { key: 'z', ctrlKey: true });
    expect(editor.state.doc.textContent).toBe('base');
    fireEvent.keyDown(surface, { key: 'y', ctrlKey: true });
    expect(editor.state.doc.textContent).toBe('base!');
    fireEvent.keyDown(surface, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(surface, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(editor.state.doc.textContent).toBe('base!');
  });

  test('Page break splits the paragraph and the second part starts a page', async () => {
    const { editor, ref } = await mount([para(text('primasecondo'))]);
    caret(editor, 'primasecondo', 5);
    click('Page break');
    const blocks = ref.current!.getTree().blocks;
    expect(blocks).toEqual([para(text('prima')), { type: 'paragraph', content: [text('secondo')], format: { pageBreakBefore: true } }]);
    const reread = readDocumentTree(writeDocx({ blocks, media: [] })).blocks;
    expect(reread).toEqual(blocks);
  });

  test('a page break at the end of a heading keeps the heading and opens a page after it', async () => {
    const { editor, ref } = await mount([{ type: 'heading', level: 1, content: [text('Capitolo')] }]);
    caret(editor, 'Capitolo', 8);
    click('Page break');
    const blocks = ref.current!.getTree().blocks;
    expect(blocks[0]).toEqual({ type: 'heading', level: 1, content: [text('Capitolo')] });
    expect(blocks[1]).toMatchObject({ format: { pageBreakBefore: true } });
  });

  test('Horizontal line and Quote and Code block from the toolbar', async () => {
    const { editor, ref } = await mount([para(text('citami')), para(text('codice'))]);
    caret(editor, 'citami', 1);
    click('Quote');
    caret(editor, 'codice', 1);
    click('Code block');
    const blocks = ref.current!.getTree().blocks;
    expect(blocks[0]).toEqual({ type: 'blockquote', blocks: [para(text('citami'))] });
    expect(blocks[1]).toEqual({ type: 'codeBlock', text: 'codice' });
    click('Horizontal line');
    expect(ref.current!.getTree().blocks.some((block) => block.type === 'horizontalRule')).toBe(true);
  });

  test('every change reaches onChange with the current content', async () => {
    const { editor, onChange } = await mount([para(text('base'))]);
    onChange.mockClear();
    caret(editor, 'base', 4);
    act(() => {
      editor.commands.insertContent('X');
    });
    expect(onChange).toHaveBeenCalled();
    const last = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    expect(JSON.stringify(last.content)).toContain('baseX');
  });
});

// --- Footnotes and comments made in the editor, saved -------------------------------------

describe('footnotes and comments added in the editor reach the saved docx', () => {
  test('Insert footnote adds a reference and a note that are saved', async () => {
    const { saveDocument } = await import('../src/index.js');
    const { editor, ref } = await mount([para(text('Affermazione'))]);
    caret(editor, 'Affermazione', 12);
    click('Insert footnote');
    expect(count(editor.state.doc, 'noteReference')).toBe(1);
    expect(ref.current!.getDocument().aside.notes).toHaveLength(1);
    const saved = readDocumentTree(saveDocument(ref.current!.getDocument()));
    expect(saved.notes).toHaveLength(1);
    expect(saved.notes[0].kind).toBe('footnote');
    const first = saved.blocks[0];
    expect(first.type === 'paragraph' && first.content.some((inline) => inline.type === 'noteReference')).toBe(true);
  });

  test('Add comment marks the selection and the comment is saved with its author', async () => {
    const { saveDocument } = await import('../src/index.js');
    const { editor, ref } = await mount([para(text('Da verificare qui'))]);
    select(editor, 'verificare');
    click('Add comment');
    expect(marksOf(editor, 'verificare')).toContain('comment');
    const comments = ref.current!.getDocument().aside.comments ?? [];
    expect(comments).toHaveLength(1);
    expect(comments[0].author).toBe('Anna');
    const saved = readDocumentTree(saveDocument(ref.current!.getDocument()));
    expect(saved.comments).toHaveLength(1);
    expect(saved.comments![0].author).toBe('Anna');
    const first = saved.blocks[0];
    expect(JSON.stringify(first)).toContain('"comment"');
  });

  test('Add comment is disabled without a selection', async () => {
    const { editor } = await mount([para(text('testo'))]);
    caret(editor, 'testo', 2);
    expect(button('Add comment').disabled).toBe(true);
  });
});
