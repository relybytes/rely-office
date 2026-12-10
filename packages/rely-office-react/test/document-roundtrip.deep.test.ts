// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Deep round-trip checks of the document editor's files: docx opened in the editor and saved
// unchanged, every block and inline kind, Markdown and HTML, and a docx made by python-docx.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Editor } from '@tiptap/core';
import {
  createRelyDocumentExtensions,
  documentTreeToEditor,
  editorToDocumentTree,
  openDocument,
  saveDocument,
  saveDocumentAs,
} from '../src/index.js';
import type { Block, DocumentTree, Inline } from '../src/model.js';
import { readDocumentTree, writeDocx, type DocxInput } from '../src/runtime/index.js';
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

const text = (value: string, marks?: Record<string, unknown>[]): Inline =>
  (marks ? { type: 'text', text: value, marks } : { type: 'text', text: value }) as Inline;
const para = (...content: Inline[]): Block => ({ type: 'paragraph', content });
const cell = (value: string, colSpan = 1, rowSpan = 1) => ({ colSpan, rowSpan, blocks: [para(text(value))] });

/** Open a docx, load it in a real editor, read the editor back and save it. */
function throughEditor(bytes: Uint8Array): { saved: Uint8Array; document: EditorDocument } {
  const { document } = openDocument(bytes);
  const editor = new Editor({ extensions: createRelyDocumentExtensions(), content: document.content });
  const edited: EditorDocument = { ...document, content: editor.getJSON() };
  editor.destroy();
  return { saved: saveDocument(edited), document: edited };
}

function docx(input: Partial<DocxInput> & { blocks: Block[] }): Uint8Array {
  return writeDocx({ media: [], ...input } as DocxInput);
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

describe('docx through the editor: each block kind survives unchanged', () => {
  const cases: [string, Block[]][] = [
    ['six heading levels', ([1, 2, 3, 4, 5, 6] as const).map((level) => ({ type: 'heading', level, content: [text(`H${level}`)] }) as Block)],
    ['a plain paragraph', [para(text('Testo semplice'))]],
    ['aligned paragraphs', (['left', 'center', 'right', 'justify'] as const).map((align) => ({ type: 'paragraph', align, content: [text(align)] }) as Block)],
    [
      'every simple mark',
      [
        para(
          text('b', [{ type: 'bold' }]),
          text('i', [{ type: 'italic' }]),
          text('u', [{ type: 'underline' }]),
          text('s', [{ type: 'strike' }]),
          text('sup', [{ type: 'superscript' }]),
          text('sub', [{ type: 'subscript' }]),
          text('code', [{ type: 'code' }]),
        ),
      ],
    ],
    ['bold and italic together', [para(text('bi', [{ type: 'bold' }, { type: 'italic' }]))]],
    ['font, size and colour', [para(text('styled', [{ type: 'textStyle', fontFamily: 'Arial', fontSize: '14pt', color: '#1F3864' }]))]],
    ['highlight', [para(text('hl', [{ type: 'highlight', color: '#FFFF00' }]))]],
    ['an http link', [para(text('Sito', [{ type: 'link', href: 'https://relybytes.com/' }]))]],
    ['a mailto link', [para(text('Scrivi', [{ type: 'link', href: 'mailto:info@relybytes.com' }]))]],
    ['a hard break', [para(text('riga 1'), { type: 'hardBreak' }, text('riga 2'))]],
    [
      'a bullet list with three levels',
      [
        { type: 'listItem', ordered: false, level: 0, listId: 1, content: [text('a')] },
        { type: 'listItem', ordered: false, level: 1, listId: 1, content: [text('b')] },
        { type: 'listItem', ordered: false, level: 2, listId: 1, content: [text('c')] },
        { type: 'listItem', ordered: false, level: 0, listId: 1, content: [text('d')] },
      ],
    ],
    [
      'an ordered list with two levels',
      [
        { type: 'listItem', ordered: true, level: 0, listId: 1, content: [text('uno')] },
        { type: 'listItem', ordered: true, level: 1, listId: 1, content: [text('uno.a')] },
        { type: 'listItem', ordered: true, level: 0, listId: 1, content: [text('due')] },
      ],
    ],
    [
      'two separate lists',
      [
        { type: 'listItem', ordered: true, level: 0, listId: 1, content: [text('A')] },
        para(text('tra')),
        { type: 'listItem', ordered: false, level: 0, listId: 2, content: [text('B')] },
      ],
    ],
    [
      'an ordered list continued after a paragraph',
      [
        { type: 'listItem', ordered: true, level: 0, listId: 1, content: [text('primo')] },
        para(text('in mezzo')),
        { type: 'listItem', ordered: true, level: 0, listId: 1, content: [text('secondo')] },
      ],
    ],
    [
      'an ordered list interrupted by another list and resumed',
      [
        { type: 'listItem', ordered: true, level: 0, listId: 1, content: [text('uno')] },
        { type: 'listItem', ordered: false, level: 0, listId: 2, content: [text('punto')] },
        { type: 'listItem', ordered: true, level: 0, listId: 1, content: [text('due')] },
      ],
    ],
    ['a quote', [{ type: 'blockquote', blocks: [para(text('Citazione'))] }]],
    ['a code block', [{ type: 'codeBlock', text: 'const a = 1;\nconst b = 2;' }]],
    ['a horizontal rule', [para(text('sopra')), { type: 'horizontalRule' }, para(text('sotto'))]],
    [
      'a table with a header row',
      [{ type: 'table', rows: [{ header: true, cells: [cell('H1'), cell('H2')] }, { header: false, cells: [cell('a'), cell('b')] }] }],
    ],
    [
      'a table with a column span',
      [{ type: 'table', rows: [{ header: false, cells: [cell('ab', 2)] }, { header: false, cells: [cell('a'), cell('b')] }] }],
    ],
    [
      'a table with a row span',
      [{ type: 'table', rows: [{ header: false, cells: [cell('a', 1, 2), cell('b')] }, { header: false, cells: [cell('c')] }] }],
    ],
    [
      'a table with a 2x2 merge',
      [
        {
          type: 'table',
          rows: [
            { header: false, cells: [cell('big', 2, 2), cell('x')] },
            { header: false, cells: [cell('y')] },
            { header: false, cells: [cell('p'), cell('q'), cell('r')] },
          ],
        },
      ],
    ],
    [
      'a nested table',
      [
        {
          type: 'table',
          rows: [
            {
              header: false,
              cells: [{ colSpan: 1, rowSpan: 1, blocks: [{ type: 'table', rows: [{ header: false, cells: [cell('in')] }] }] }, cell('out')],
            },
          ],
        },
      ],
    ],
    ['a page break before', [para(text('p1')), { type: 'paragraph', content: [text('p2')], format: { pageBreakBefore: true } }]],
    [
      'paragraph spacing and indents',
      [
        {
          type: 'paragraph',
          content: [text('rientro')],
          format: { spaceBeforeTwips: 240, spaceAfterTwips: 120, indentLeftTwips: 720, indentFirstLineTwips: 360, lineSpacing: { rule: 'auto', value: 360 } },
        },
      ],
    ],
    ['the named styles', (['title', 'subtitle', 'caption', 'noSpacing'] as const).map((style) => ({ type: 'paragraph', content: [text(style)], format: { style } }) as Block)],
    ['an equation', [para(text('E = '), { type: 'math', latex: 'mc^2', display: false })]],
  ];

  test.each(cases)('%s', (_name, blocks) => {
    const original = docx({ blocks });
    const expected = readDocumentTree(original).blocks;
    const { saved } = throughEditor(original);
    expect(readDocumentTree(saved).blocks).toEqual(expected);
  });
});

describe('docx through the editor: what rides beside the text', () => {
  test('an image keeps its bytes, size and alt text', () => {
    const original = docx({ blocks: [para(text('logo: '), { type: 'image', media: 0, width: 40, height: 20, alt: 'Logo' })], media: [PNG] });
    const { saved } = throughEditor(original);
    const tree = readDocumentTree(saved);
    expect(tree.blocks).toEqual(readDocumentTree(original).blocks);
    expect(tree.media).toHaveLength(1);
    expect(tree.media[0].bytes).toEqual(PNG);
    expect(tree.media[0].contentType).toBe('image/png');
  });

  test('two references to one image stay two images of one media item or two equal items', () => {
    const original = docx({
      blocks: [para({ type: 'image', media: 0, width: 10, height: 10 }), para({ type: 'image', media: 0, width: 20, height: 20 })],
      media: [PNG],
    });
    const { saved } = throughEditor(original);
    const tree = readDocumentTree(saved);
    const images = tree.blocks.flatMap((block) => (block.type === 'paragraph' ? block.content.filter((inline) => inline.type === 'image') : []));
    expect(images).toHaveLength(2);
    for (const image of images) expect(tree.media[(image as { media: number }).media].bytes).toEqual(PNG);
  });

  test('footnotes and endnotes keep their text and their place', () => {
    const original = docx({
      blocks: [para(text('Nota'), { type: 'noteReference', note: 0 }, text(' e fine'), { type: 'noteReference', note: 1 })],
      notes: [
        { kind: 'footnote', blocks: [para(text('Testo della nota'))] },
        { kind: 'endnote', blocks: [para(text('Nota di chiusura'))] },
      ],
    });
    const { saved } = throughEditor(original);
    const before = readDocumentTree(original);
    const after = readDocumentTree(saved);
    expect(after.blocks).toEqual(before.blocks);
    expect(after.notes).toEqual(before.notes);
    expect(after.notes.map((note) => note.kind)).toEqual(['footnote', 'endnote']);
  });

  test('comments keep their author, text, range and reply', () => {
    const original = docx({
      blocks: [para(text('Prima '), text('commentato', [{ type: 'comment', comment: 0 }, { type: 'comment', comment: 1 }]), text(' dopo'))],
      comments: [
        { author: 'Marco Rossi', initials: 'MR', date: '2026-10-01T10:00:00Z', blocks: [para(text('Da rivedere'))], resolved: false },
        { author: 'Anna', date: '2026-10-02T10:00:00Z', blocks: [para(text('Fatto'))], parent: 0, resolved: true },
      ],
    });
    const { saved } = throughEditor(original);
    const before = readDocumentTree(original);
    const after = readDocumentTree(saved);
    expect(after.blocks).toEqual(before.blocks);
    expect(after.comments).toEqual(before.comments);
  });

  test('a comment on a point keeps its anchor', () => {
    const original = docx({
      blocks: [para(text('Qui'), { type: 'commentAnchor', comment: 0 }, text(' altro'))],
      comments: [{ author: 'Marco', blocks: [para(text('Punto'))], resolved: false }],
    });
    const { saved } = throughEditor(original);
    expect(readDocumentTree(saved).blocks).toEqual(readDocumentTree(original).blocks);
  });

  test('headers and footers with page fields, first page and even pages', () => {
    const original = docx({
      blocks: [para(text('Corpo'))],
      headersFooters: {
        header: [para(text('Intestazione'))],
        footer: [para(text('Pagina '), { type: 'text', text: '1', field: 'page' }, text(' di '), { type: 'text', text: '3', field: 'pages' })],
        firstHeader: [para(text('Prima pagina'))],
        firstFooter: [para(text('Piede prima'))],
        evenHeader: [para(text('Pari'))],
        evenFooter: [para(text('Piede pari'))],
      },
    });
    const { saved } = throughEditor(original);
    expect(readDocumentTree(saved).headersFooters).toEqual(readDocumentTree(original).headersFooters);
  });

  test('page size and margins', () => {
    const page = { widthTwips: 16838, heightTwips: 11906, marginsTwips: [720, 1080, 720, 1080] as [number, number, number, number] };
    const original = docx({ blocks: [para(text('Orizzontale'))], page });
    const { saved } = throughEditor(original);
    expect(readDocumentTree(saved).page).toEqual(page);
  });

  test('tracked changes opened with keep come back as tracked changes', () => {
    const original = docx({
      blocks: [para(text('base '), text('inserito', [{ type: 'insertion', author: 'Anna', date: '2026-10-01T10:00:00Z' }]), text(' tolto', [{ type: 'deletion', author: 'Anna', date: '2026-10-01T10:00:00Z' }]))],
    });
    const { document } = openDocument(original, { trackedChanges: 'keep' });
    const editor = new Editor({ extensions: createRelyDocumentExtensions(), content: document.content });
    const saved = saveDocument({ ...document, content: editor.getJSON() });
    editor.destroy();
    expect(readDocumentTree(saved, undefined, { trackedChanges: 'keep' }).blocks).toEqual(
      readDocumentTree(original, undefined, { trackedChanges: 'keep' }).blocks,
    );
    // Read accepting: the deletion is gone, the insertion stays.
    const accepted = readDocumentTree(saved).blocks[0];
    expect(accepted.type === 'paragraph' && accepted.content.map((inline) => (inline.type === 'text' ? inline.text : '')).join('')).toBe('base inserito');
  });

  test('saving twice gives the same tree (idempotent)', () => {
    const original = docx({
      blocks: [
        { type: 'heading', level: 1, content: [text('Titolo')] },
        para(text('a', [{ type: 'bold' }]), text(' b')),
        { type: 'listItem', ordered: true, level: 0, listId: 1, content: [text('x')] },
        { type: 'table', rows: [{ header: false, cells: [cell('1'), cell('2')] }] },
      ],
    });
    const once = throughEditor(original).saved;
    const twice = throughEditor(once).saved;
    expect(readDocumentTree(twice).blocks).toEqual(readDocumentTree(once).blocks);
  });
});

describe('tree to editor and back without a file', () => {
  test('editorToDocumentTree inverts documentTreeToEditor for a mixed document', () => {
    const tree: DocumentTree = readDocumentTree(
      docx({
        blocks: [
          { type: 'heading', level: 2, content: [text('Sezione')] },
          para(text('Grassetto', [{ type: 'bold' }]), text(' normale')),
          { type: 'listItem', ordered: false, level: 0, listId: 3, content: [text('punto')] },
          { type: 'listItem', ordered: false, level: 1, listId: 3, content: [text('sottopunto')] },
          { type: 'blockquote', blocks: [para(text('citazione'))] },
          { type: 'codeBlock', text: 'x' },
          { type: 'horizontalRule' },
        ],
      }),
    );
    const { document, report } = documentTreeToEditor(tree);
    expect(report).toEqual({ marksDropped: 0, imagesLeftOut: 0 });
    expect(editorToDocumentTree(document).blocks).toEqual(tree.blocks);
  });

  test('an image whose media is missing is counted and left out', () => {
    const tree = readDocumentTree(docx({ blocks: [para(text('a'))] }));
    const broken: DocumentTree = { ...tree, blocks: [para(text('x'), { type: 'image', media: 7 })] };
    const { report } = documentTreeToEditor(broken);
    expect(report.imagesLeftOut).toBe(1);
  });

  test('a mark on code text is counted as dropped', () => {
    const tree = readDocumentTree(docx({ blocks: [para(text('a'))] }));
    const marked: DocumentTree = { ...tree, blocks: [para(text('x', [{ type: 'code' }, { type: 'bold' }]))] };
    expect(documentTreeToEditor(marked).report.marksDropped).toBeGreaterThan(0);
  });
});

describe('Markdown round trips', () => {
  const roundTrips: [string, string][] = [
    ['headings', '# Uno\n\n## Due\n\n### Tre\n'],
    ['emphasis', 'Un **grassetto**, un *corsivo* e `codice`.\n'],
    ['strike', 'Testo ~~barrato~~.\n'],
    ['a link', 'Vai a [Rely](https://relybytes.com).\n'],
    ['a bullet list', '- uno\n- due\n- tre\n'],
    ['an ordered list', '1. uno\n2. due\n'],
    ['a nested list', '- uno\n  - dentro\n- due\n'],
    ['a quote', '> Citazione\n'],
    ['a code block', '```\nconst a = 1;\n```\n'],
    ['a table', '| A | B |\n| --- | --- |\n| 1 | 2 |\n'],
    ['a rule', 'sopra\n\n---\n\nsotto\n'],
  ];

  test.each(roundTrips)('%s comes back as written', (_name, markdown) => {
    const opened = openDocument(new TextEncoder().encode(markdown), { fileName: 'nota.md' });
    const editor = new Editor({ extensions: createRelyDocumentExtensions(), content: opened.document.content });
    const saved = new TextDecoder().decode(saveDocumentAs({ ...opened.document, content: editor.getJSON() }, 'markdown'));
    editor.destroy();
    expect(saved).toBe(markdown);
  });

  test('Markdown to docx keeps the blocks', () => {
    const opened = openDocument(new TextEncoder().encode('# T\n\n**b** e *i*\n\n- a\n- b\n'), { fileName: 'n.md' });
    const blocks = readDocumentTree(saveDocument(opened.document)).blocks;
    expect(blocks[0]).toEqual({ type: 'heading', level: 1, content: [text('T')] });
    expect(blocks[1]).toEqual(para(text('b', [{ type: 'bold' }]), text(' e '), text('i', [{ type: 'italic' }])));
    expect(blocks.slice(2).map((block) => block.type)).toEqual(['listItem', 'listItem']);
  });

  test('characters Markdown uses are escaped and come back as text', () => {
    const tree = readDocumentTree(docx({ blocks: [para(text('2 * 3 = 6 e _non_ corsivo [x](y) # no'))] }));
    const { document } = documentTreeToEditor(tree);
    const markdown = saveDocumentAs(document, 'markdown');
    const again = openDocument(markdown, { fileName: 'x.md' });
    expect(editorToDocumentTree(again.document).blocks).toEqual(tree.blocks);
  });
});

describe('HTML round trips', () => {
  test('an HTML page keeps headings, marks, lists, tables and links', () => {
    const tree = readDocumentTree(
      docx({
        blocks: [
          { type: 'heading', level: 1, content: [text('Titolo')] },
          para(text('b', [{ type: 'bold' }]), text(' i', [{ type: 'italic' }]), text(' u', [{ type: 'underline' }]), text(' link', [{ type: 'link', href: 'https://relybytes.com/' }])),
          { type: 'listItem', ordered: true, level: 0, listId: 1, content: [text('uno')] },
          { type: 'listItem', ordered: true, level: 0, listId: 1, content: [text('due')] },
          { type: 'table', rows: [{ header: true, cells: [cell('A'), cell('B')] }, { header: false, cells: [cell('ab', 2)] }] },
          { type: 'blockquote', blocks: [para(text('cit'))] },
        ],
      }),
    );
    const { document } = documentTreeToEditor(tree);
    const html = new TextDecoder().decode(saveDocumentAs(document, 'html', 'Pagina'));
    expect(html).toContain('<title>Pagina</title>');
    expect(html).toContain('<h1>Titolo</h1>');
    expect(html).toContain('<strong>b</strong>');
    expect(html).toContain('href="https://relybytes.com/"');
    expect(html).toContain('colspan="2"');
    const again = openDocument(new TextEncoder().encode(html), { fileName: 'p.html' });
    expect(editorToDocumentTree(again.document).blocks.map((block) => block.type)).toEqual(tree.blocks.map((block) => block.type));
    const reread = editorToDocumentTree(again.document).blocks;
    expect(reread[0]).toEqual(tree.blocks[0]);
    expect(reread[1]).toEqual(tree.blocks[1]);
  });

  test('a title with HTML characters is escaped', () => {
    const tree = readDocumentTree(docx({ blocks: [para(text('<script>alert(1)</script> & co'))] }));
    const html = new TextDecoder().decode(saveDocumentAs(documentTreeToEditor(tree).document, 'html', '<b>T</b> & "x"'));
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<title><b>');
    expect(html).toContain('&lt;script&gt;');
  });

  test('an HTML image keeps its bytes as a data URL', () => {
    const tree = readDocumentTree(docx({ blocks: [para({ type: 'image', media: 0, width: 5, height: 5, alt: 'pt' })], media: [PNG] }));
    const html = new TextDecoder().decode(saveDocumentAs(documentTreeToEditor(tree).document, 'html', 'img'));
    expect(html).toMatch(/<img[^>]+src="data:image\/png;base64,/);
    const again = openDocument(new TextEncoder().encode(html), { fileName: 'p.html' });
    expect(again.document.media).toHaveLength(1);
    expect(again.document.media[0].bytes).toEqual(PNG);
  });
});

describe('odt round trip', () => {
  test('a document saved as odt opens with the same blocks', () => {
    const tree = readDocumentTree(
      docx({
        blocks: [
          { type: 'heading', level: 2, content: [text('Sezione')] },
          para(text('bold', [{ type: 'bold' }]), text(' plain')),
          { type: 'listItem', ordered: false, level: 0, listId: 1, content: [text('uno')] },
          { type: 'table', rows: [{ header: false, cells: [cell('a'), cell('b')] }] },
        ],
      }),
    );
    const odt = saveDocumentAs(documentTreeToEditor(tree).document, 'odt');
    const blocks = readDocumentTree(odt).blocks;
    expect(blocks[0]).toEqual(tree.blocks[0]);
    expect(blocks[1]).toEqual(tree.blocks[1]);
    expect(blocks[2]).toMatchObject({ type: 'listItem', ordered: false, level: 0, content: [text('uno')] });
    expect(blocks[3]).toMatchObject({ type: 'table' });
  });
});

// A docx made by python-docx, as a third party writes it: styles by name, numbering from the
// template, a header and footer, a run page break.
const PYTHON_DOCX = String.raw`
import sys
from docx import Document
from docx.enum.text import WD_BREAK
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
d = Document()
d.add_heading('Heading one', level=1)
d.add_paragraph('Normal paragraph.')
d.add_heading('Heading two', level=2)
p = d.add_paragraph('')
r = p.add_run('bold'); r.bold = True
p.add_run(' ')
r = p.add_run('italic'); r.italic = True
p.add_run(' ')
r = p.add_run('under'); r.underline = True
d.add_heading('Heading three', level=3)
d.add_paragraph('Bullet one', style='List Bullet')
d.add_paragraph('Bullet nested', style='List Bullet 2')
d.add_paragraph('Bullet two', style='List Bullet')
d.add_paragraph('Number one', style='List Number')
d.add_paragraph('Number two', style='List Number')
d.add_paragraph('A title', style='Title')
d.add_paragraph('A subtitle', style='Subtitle')
d.add_paragraph('A caption', style='Caption')
d.add_paragraph('No spacing', style='No Spacing')
t = d.add_table(rows=2, cols=3)
t.style = 'Table Grid'
for i in range(2):
    for j in range(3):
        t.cell(i, j).text = 'r%dc%d' % (i, j)
t.cell(0, 0).merge(t.cell(0, 1))
p = d.add_paragraph('Link: ')
part = d.part
rid = part.relate_to('https://relybytes.com/', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink', is_external=True)
h = OxmlElement('w:hyperlink'); h.set(qn('r:id'), rid)
nr = OxmlElement('w:r'); tt = OxmlElement('w:t'); tt.text = 'Relybytes'; nr.append(tt); h.append(nr)
p._p.append(h)
p = d.add_paragraph('Before break')
p.add_run().add_break(WD_BREAK.PAGE)
d.add_paragraph('After break')
d.add_picture(sys.argv[2])
s = d.sections[0]
s.header.paragraphs[0].text = 'Header text'
s.footer.paragraphs[0].text = 'Footer text'
d.save(sys.argv[1])
`;

function pythonDocx(): Uint8Array | null {
  try {
    const folder = mkdtempSync(join(tmpdir(), 'rely-deep-'));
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
// Python with python-docx is optional (CI does not install it): without it the suite is skipped, not failed.
if (!made) console.warn('Skipping "a docx made by python-docx": python or python-docx is not available.');
const describeMade = made ? describe : describe.skip;

describeMade('a docx made by python-docx', () => {
  const tree = () => readDocumentTree(made!);
  const find = (needle: string) =>
    tree().blocks.find((block) => JSON.stringify(block).includes(`"${needle}"`)) as Block | undefined;

  test('Normal paragraphs are paragraphs and Heading N are headings of level N', () => {
    expect(find('Normal paragraph.')).toEqual(para(text('Normal paragraph.')));
    expect(find('Heading one')).toMatchObject({ type: 'heading', level: 1 });
    expect(find('Heading two')).toMatchObject({ type: 'heading', level: 2 });
    expect(find('Heading three')).toMatchObject({ type: 'heading', level: 3 });
  });

  test('bold, italic and underline runs', () => {
    expect(find('bold')).toEqual(para(text('bold', [{ type: 'bold' }]), text(' '), text('italic', [{ type: 'italic' }]), text(' '), text('under', [{ type: 'underline' }])));
  });

  test('List Bullet, List Bullet 2 and List Number', () => {
    expect(find('Bullet one')).toMatchObject({ type: 'listItem', ordered: false, level: 0 });
    expect(find('Bullet nested')).toMatchObject({ type: 'listItem', ordered: false });
    expect(find('Number one')).toMatchObject({ type: 'listItem', ordered: true, level: 0 });
  });

  test('Title, Subtitle, Caption and No Spacing are named styles', () => {
    expect(find('A title')).toMatchObject({ format: { style: 'title' } });
    expect(find('A subtitle')).toMatchObject({ type: 'paragraph', format: { style: 'subtitle' } });
    expect(find('A caption')).toMatchObject({ type: 'paragraph', format: { style: 'caption' } });
    expect(find('No spacing')).toMatchObject({ type: 'paragraph', format: { style: 'noSpacing' } });
  });

  test('a Title paragraph reads as a top heading that keeps the title style', () => {
    // By design the reader gives Word's Title the outline place of a Heading 1 and keeps its style.
    expect(find('A title')).toMatchObject({ type: 'heading', level: 1, format: { style: 'title' } });
  });

  test('the merged cell and the hyperlink', () => {
    const table = tree().blocks.find((block) => block.type === 'table');
    expect(table).toBeTruthy();
    expect(table!.type === 'table' && table!.rows[0].cells[0].colSpan).toBe(2);
    expect(table!.type === 'table' && table!.rows[0].cells).toHaveLength(2);
    expect(find('Relybytes')).toEqual(para(text('Link: '), text('Relybytes', [{ type: 'link', href: 'https://relybytes.com/' }])));
  });

  test('the run page break starts the next paragraph on a new page', () => {
    expect(find('After break')).toMatchObject({ format: { pageBreakBefore: true } });
  });

  test('the picture, the header and the footer', () => {
    const read = tree();
    expect(read.media).toHaveLength(1);
    expect(read.media[0].bytes).toEqual(PNG);
    expect(read.headersFooters.header).toEqual([para(text('Header text'))]);
    expect(read.headersFooters.footer).toEqual([para(text('Footer text'))]);
  });

  test('opened in the editor and saved, it reads back the same', () => {
    const { saved } = throughEditor(made!);
    const after = readDocumentTree(saved);
    const before = tree();
    // The writer gives each list a new w:numId in order of first use: which items form one list is what counts.
    expect(sameLists(after.blocks)).toEqual(sameLists(before.blocks));
    expect(after.headersFooters).toEqual(before.headersFooters);
    expect(after.media.map((item) => item.bytes)).toEqual(before.media.map((item) => item.bytes));
  });
});
