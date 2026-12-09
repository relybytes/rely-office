// @vitest-environment node
// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import {
  DEFAULT_MAX_EDITABLE_CELLS,
  RelyOfficeError,
  WorkbookTooLargeToEditError,
  convertToDocx,
  createSheet,
  detectFormat,
  extractText,
  openSheet,
  readDocumentTree,
  readPresentation,
  readSheets,
  writeDocx,
  writePptx,
  type Block,
  type Slide,
} from '../src/runtime/index.js';
import { readFileSync } from 'node:fs';
import { loadWasm } from './wasm.js';

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0,
  0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
  0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

const BLOCKS: Block[] = [
  { type: 'heading', level: 1, content: [{ type: 'text', text: 'Verbale' }] },
  {
    type: 'paragraph',
    content: [
      { type: 'text', text: 'Presenti: ' },
      { type: 'text', text: 'tutti', marks: [{ type: 'bold' }] },
      { type: 'image', media: 0, alt: 'logo', width: 32, height: 32 },
    ],
  },
  { type: 'listItem', ordered: true, level: 0, listId: 1, content: [{ type: 'text', text: 'uno' }] },
];

beforeAll(loadWasm);

describe('documents', () => {
  test('a tree written as a docx reads back to the same blocks and image', () => {
    const docx = writeDocx({ blocks: BLOCKS, media: [PNG] });

    expect(detectFormat(docx)).toBe('docx');
    expect(extractText(docx).text).toContain('Verbale');
    const tree = readDocumentTree(docx);
    expect(tree.blocks.map((block) => block.type)).toEqual(['heading', 'paragraph', 'listItem']);
    expect(tree.media).toHaveLength(1);
    expect(tree.media[0].contentType).toBe('image/png');
    expect(tree.media[0].bytes).toEqual(PNG);
    expect(readDocumentTree(convertToDocx(docx)).blocks).toHaveLength(3);
  });

  test('a file that is not a document fails with the code of rely-office', () => {
    expect(() => readDocumentTree(new TextEncoder().encode('not a document'))).toThrow(
      RelyOfficeError,
    );
    try {
      readDocumentTree(new Uint8Array([1, 2, 3]));
    } catch (error) {
      expect((error as RelyOfficeError).code).toBe('UNSUPPORTED_FORMAT');
    }
  });
});

describe('presentations', () => {
  test('slides written as a pptx read back with their text and picture', () => {
    const slide: Slide = {
      shapes: [
        {
          frame: { x: 914400, y: 914400, width: 4572000, height: 914400 },
          rotation: 0,
          geometry: { type: 'rectangle' },
          fill: { type: 'solid', colour: 'DDEEFF' },
          line: null,
          content: {
            type: 'text',
            anchor: 'top',
            insetsEmu: [91440, 45720, 91440, 45720],
            wrap: true,
            paragraphs: [
              {
                level: 0,
                align: 'left',
                bullet: null,
                marginLeftEmu: 0,
                indentEmu: 0,
                lineSpacingPercent: 100,
                spaceBefore: 0,
                spaceAfter: 0,
                runs: [
                  {
                    text: 'Ordine del giorno',
                    size: 2400,
                    bold: true,
                    italic: false,
                    underline: false,
                    strike: false,
                    colour: '000000',
                    family: 'Calibri',
                    lineBreak: false,
                  },
                ],
              },
            ],
          },
        },
        {
          frame: { x: 914400, y: 2743200, width: 914400, height: 914400 },
          rotation: 0,
          geometry: { type: 'rectangle' },
          fill: null,
          line: null,
          content: { type: 'picture', media: 0 },
        },
      ],
    };
    const pptx = writePptx({ widthEmu: 12192000, heightEmu: 6858000, slides: [slide], media: [PNG] });

    expect(detectFormat(pptx)).toBe('pptx');
    const presentation = readPresentation(pptx);
    expect(presentation.slides).toHaveLength(1);
    const own = (presentation.slides[0].shapes ?? []).filter((shape) => !shape.inherited);
    expect(own.map((shape) => shape.content.type)).toEqual(['text', 'picture']);
    expect(presentation.media[0].bytes).toEqual(PNG);
  });
});

describe('sheets', () => {
  test('a workbook recalculates, saves and opens again', async () => {
    const sheet = await createSheet({ locale: 'it' });
    sheet.setInputs(0, [
      [0, 0, '10'],
      [0, 1, '=A1*3'],
    ]);
    expect(sheet.cells(0, { top: 0, left: 0, bottom: 0, right: 1 })[1].display).toBe('30');
    expect(() => sheet.removeSheet(0)).toThrow(RelyOfficeError);

    const xlsx = sheet.save();
    sheet.free();
    expect(readSheets(xlsx, 'conti.xlsx').sheets[0].rows[0]).toEqual(['10', '30']);
    const reopened = await openSheet(xlsx, 'conti.xlsx');
    expect(reopened.input(0, 0, 1)).toBe('=A1*3');
    expect(reopened.date1904()).toBe(false);
    reopened.free();
  });

  test('a workbook in the 1904 date system shows its dates from 1904 and keeps the system', async () => {
    const ods = storedZip([
      ['mimetype', 'application/vnd.oasis.opendocument.spreadsheet'],
      [
        'META-INF/manifest.xml',
        '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">' +
          '<manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/>' +
          '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>',
      ],
      [
        'content.xml',
        '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
          'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">' +
          '<office:body><office:spreadsheet><table:calculation-settings><table:null-date table:date-value="1904-01-01"/></table:calculation-settings>' +
          '<table:table table:name="Foglio1"><table:table-row><table:table-cell office:value-type="date" office:date-value="2026-10-27">' +
          '<text:p>27/10/2026</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>',
      ],
    ]);
    expect(readSheets(ods, 'mac.ods').date1904).toBe(true);
    const sheet = await openSheet(ods, 'mac.ods', { locale: 'it' });
    expect(sheet.date1904()).toBe(true);
    // 27 October 2026 is 44860 from 1 January 1904, not 46322.
    expect(sheet.input(0, 0, 0)).toBe('44860');
    expect(sheet.cells(0, { top: 0, left: 0, bottom: 0, right: 0 })[0].display).toBe('27/10/2026');
    sheet.setInput(0, 0, 1, '=ANNO(A1)');
    expect(sheet.cells(0, { top: 0, left: 1, bottom: 0, right: 1 })[0].display).toBe('2026');
    const xlsx = sheet.save();
    sheet.free();
    expect(readSheets(xlsx, 'mac.xlsx').date1904).toBe(true);
  });

  test('an Excel 2003 XML workbook reads, computes and saves as xlsx', async () => {
    const xml = new Uint8Array(
      readFileSync(new URL('../../../corpus/sources/budget-trimestrale.xml', import.meta.url)),
    );
    expect(detectFormat(xml, 'budget.xls')).toBe('xmlss');
    const shown = readSheets(xml, 'budget.xls');
    expect(shown.format).toBe('xmlss');
    expect(shown.sheets[0].name).toBe('Budget');
    expect(shown.sheets[0].rows[3].slice(0, 5)).toEqual(['Ricavi', '48,500.00', '51,200.00', '55,750.00', '155,450.00']);
    const sheet = await openSheet(xml, 'budget.xls', { locale: 'it' });
    expect(sheet.input(0, 3, 4)).toBe('=SOMMA(B4:D4)');
    sheet.setInput(0, 3, 1, '50000');
    expect(sheet.cells(0, { top: 3, left: 4, bottom: 3, right: 4 })[0].display).toBe('156.950,00');
    const xlsx = sheet.save();
    sheet.free();
    expect(detectFormat(xlsx)).toBe('xlsx');
    expect(readSheets(xlsx, 'budget.xlsx').sheets[0].rows[3][4]).toBe('156,950.00');
  });
});

/** A zip of stored members, enough for a small OpenDocument package. */
function storedZip(members: [string, string][]): Uint8Array {
  const encoder = new TextEncoder();
  const crc32 = (bytes: Uint8Array): number => {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) {
        crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
      }
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const parts: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of members) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(text);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, data.length, true);
    central.setUint32(24, data.length, true);
    central.setUint16(28, nameBytes.length, true);
    central.setUint32(42, offset, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, data);
    centrals.push(new Uint8Array(central.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const centralLength = centrals.reduce((total, part) => total + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, members.length, true);
  end.setUint16(10, members.length, true);
  end.setUint32(12, centralLength, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...centrals, new Uint8Array(end.buffer)];
  const zip = new Uint8Array(all.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of all) {
    zip.set(part, at);
    at += part.length;
  }
  return zip;
}

/** A CSV of one column with `cells` values. */
function column(cells: number): Uint8Array {
  return new TextEncoder().encode('1\n'.repeat(cells));
}

describe('the editable limit of a workbook', () => {
  test('opens a workbook at the limit and refuses one just past it, which still reads', async () => {
    expect(DEFAULT_MAX_EDITABLE_CELLS).toBe(1_000_000);
    const at = await openSheet(column(DEFAULT_MAX_EDITABLE_CELLS), 'grande.csv');
    expect(at.cellCount()).toBe(1_000_000);
    expect(at.editableCellLimit()).toBe(1_000_000);
    at.setInput(0, 0, 0, '2');
    expect(() => at.setInput(0, 0, 1, 'x')).toThrow(WorkbookTooLargeToEditError);
    at.free();

    const past = column(DEFAULT_MAX_EDITABLE_CELLS + 1);
    const refusal = await openSheet(past, 'grande.csv').then(
      () => null,
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(WorkbookTooLargeToEditError);
    expect(refusal).toBeInstanceOf(RelyOfficeError);
    expect(refusal).toMatchObject({ code: 'WORKBOOK_TOO_LARGE_TO_EDIT', cellCount: 1_000_001, limit: 1_000_000 });

    // What reads a workbook for a preview or an index has no editable limit.
    expect(extractText(past, 'grande.csv', { maxTextChars: 100 }).truncated).toBe(true);
    expect(readSheets(past, 'grande.csv', { maxRows: 10 }).sheets[0].rows.length).toBe(10);
    const unlimited = await openSheet(past, 'grande.csv', { maxEditableCells: null });
    expect(unlimited.cellCount()).toBe(1_000_001);
    expect(unlimited.editableCellLimit()).toBeUndefined();
    unlimited.free();
  });

  test('refuses edits that would grow a workbook past it, and allows the others', async () => {
    const sheet = await openSheet(column(3), 'piccolo.csv', { maxEditableCells: 4 });
    sheet.setInput(0, 3, 0, '4');
    sheet.setInput(0, 0, 0, '10');
    let refused: unknown = null;
    try {
      sheet.setInputs(0, [
        [0, 1, 'a'],
        [1, 1, 'b'],
      ]);
    } catch (error) {
      refused = error;
    }
    expect(refused).toMatchObject({ code: 'WORKBOOK_TOO_LARGE_TO_EDIT', cellCount: 5, limit: 4 });
    expect(() => sheet.copyRange(0, { top: 0, left: 0, bottom: 1, right: 0 }, 0, 0, 2)).toThrow(WorkbookTooLargeToEditError);
    sheet.clearRange(0, { top: 3, left: 0, bottom: 3, right: 0 });
    sheet.setInput(0, 0, 1, 'ok');
    expect(sheet.cellCount()).toBe(4);
    sheet.setEditableCellLimit(null);
    sheet.setInput(0, 0, 2, 'free');
    expect(sheet.cellCount()).toBe(5);
    sheet.free();

    const created = await createSheet({ maxEditableCells: 1 });
    created.setInput(0, 0, 0, '1');
    expect(() => created.setInput(0, 1, 0, '2')).toThrow(WorkbookTooLargeToEditError);
    created.free();
    await expect(openSheet(column(3), 'piccolo.csv', { maxEditableCells: -1 })).rejects.toThrow(RangeError);
  });
});
