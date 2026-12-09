// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// A docx opened in the editor and saved with no edit reads back as it went in: lists that go on
// counting after an interruption, and a docx made by python-docx with styles, lists and a picture.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Editor } from '@tiptap/core';
import { createRelyDocumentExtensions, openDocument, saveDocument } from '../src/index.js';
import type { Block, Inline } from '../src/model.js';
import { readDocumentTree, writeDocx } from '../src/runtime/index.js';
import type { EditorDocument } from '../src/document/editor-document.js';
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

/** Open a docx, load it in a real editor, read the editor back and save it. */
function throughEditor(bytes: Uint8Array): Uint8Array {
  const { document } = openDocument(bytes);
  const editor = new Editor({ extensions: createRelyDocumentExtensions(), content: document.content });
  const edited: EditorDocument = { ...document, content: editor.getJSON() };
  editor.destroy();
  return saveDocument(edited);
}

/** The blocks with list ids numbered in order of first use: which items form one list is what counts. */
function sameLists(blocks: Block[]): Block[] {
  const ids = new Map<number, number>();
  return blocks.map((block) => {
    if (block.type !== 'listItem') return block;
    if (!ids.has(block.listId)) ids.set(block.listId, ids.size + 1);
    return { ...block, listId: ids.get(block.listId)! };
  });
}

describe('an ordered list that goes on counting after an interruption', () => {
  test.each<[string, Block[]]>([
    [
      'a paragraph',
      [
        { type: 'listItem', ordered: true, level: 0, listId: 1, content: [text('primo')] },
        para(text('in mezzo')),
        { type: 'listItem', ordered: true, level: 0, listId: 1, content: [text('secondo')] },
      ],
    ],
    [
      'another list',
      [
        { type: 'listItem', ordered: true, level: 0, listId: 1, content: [text('uno')] },
        { type: 'listItem', ordered: false, level: 0, listId: 2, content: [text('punto')] },
        { type: 'listItem', ordered: true, level: 0, listId: 1, content: [text('due')] },
      ],
    ],
  ])('keeps one numbering across %s after open and save', (_name, blocks) => {
    const original = writeDocx({ blocks, media: [] });
    const after = readDocumentTree(throughEditor(original)).blocks;
    expect(after).toEqual(readDocumentTree(original).blocks);
  });
});

// A docx made by python-docx, as a third party writes it: styles by name, numbering from the
// template, a table, a link and a picture.
const PYTHON_DOCX = String.raw`
import sys
from docx import Document
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
d = Document()
d.add_heading('Titolo del documento', 0)
d.add_paragraph('Paragrafo normale.')
d.add_heading('Sezione', level=1)
p = d.add_paragraph('')
r = p.add_run('Etichetta:'); r.bold = True
p.add_run(' valore')
d.add_paragraph('Punto uno', style='List Bullet')
d.add_paragraph('Punto due', style='List Bullet')
d.add_paragraph('Numero uno', style='List Number')
d.add_paragraph('In mezzo')
d.add_paragraph('Numero due', style='List Number')
t = d.add_table(rows=2, cols=2)
t.style = 'Table Grid'
for i in range(2):
    for j in range(2):
        t.cell(i, j).text = 'r%dc%d' % (i, j)
p = d.add_paragraph('Link: ')
rid = d.part.relate_to('https://relybytes.com/', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink', is_external=True)
h = OxmlElement('w:hyperlink'); h.set(qn('r:id'), rid)
nr = OxmlElement('w:r'); tt = OxmlElement('w:t'); tt.text = 'Relybytes'; nr.append(tt); h.append(nr)
p._p.append(h)
d.add_picture(sys.argv[2])
d.save(sys.argv[1])
`;

function pythonDocx(): Uint8Array | null {
  try {
    const folder = mkdtempSync(join(tmpdir(), 'rely-python-docx-'));
    const script = join(folder, 'make.py');
    const picture = join(folder, 'dot.png');
    const out = join(folder, 'made.docx');
    writeFileSync(script, PYTHON_DOCX);
    writeFileSync(picture, PNG);
    execFileSync('python', [script, out, picture], { stdio: 'pipe' });
    return new Uint8Array(readFileSync(out));
  } catch {
    return null;
  }
}

const made = pythonDocx();

// Runs where python-docx is installed; skipped elsewhere.
(made ? describe : describe.skip)('a docx made by python-docx', () => {
  const blocks = () => readDocumentTree(made!).blocks;
  const find = (needle: string) => blocks().find((block) => JSON.stringify(block).includes(needle));

  test('a Normal paragraph is a plain paragraph, not bold, and the Title keeps its style', () => {
    expect(find('Paragrafo normale.')).toEqual(para(text('Paragrafo normale.')));
    expect(find('Titolo del documento')).toMatchObject({ format: { style: 'title' } });
  });

  test('the numbered list goes on counting after the paragraph in the middle', () => {
    const first = find('Numero uno');
    const second = find('Numero due');
    expect(first?.type === 'listItem' && second?.type === 'listItem' && first.listId === second.listId).toBe(true);
  });

  test('opened in the editor and saved, it reads back the same, picture included', () => {
    const before = readDocumentTree(made!);
    const after = readDocumentTree(throughEditor(made!));
    expect(sameLists(after.blocks)).toEqual(sameLists(before.blocks));
    expect(after.media.map((item) => item.bytes)).toEqual(before.media.map((item) => item.bytes));
  });
});
