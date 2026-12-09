// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Structural edits of a shared workbook: each one applied by one client must reach the other the
// same, and its undo and redo must put the workbook back as it was, merges and filters included.

import type { CollabRoomState } from '../src/collab/room.js';
import { SheetCollaboration } from '../src/collab/sheet-collab.js';
import { transformSheetOperation, type SheetOperation } from '../src/collab/sheet-operations.js';
import { createSheet, type SheetDocument } from '../src/runtime/index.js';
import { CollabNetwork } from './collab-network.js';
import { loadWasm } from './wasm.js';

beforeAll(loadWasm);

const ada = { name: 'Ada', color: '#2563eb' };
const bea = { name: 'Bea', color: '#15803d' };

function sheetRoom(): CollabRoomState<SheetOperation> {
  return { kind: 'spreadsheet', baseVersionId: 'v1', baseSequence: -1, sequence: -1, seeded: true, dirty: false, operations: [] };
}

async function client(network: CollabNetwork<SheetOperation>, user = ada) {
  const session = network.session('spreadsheet', user);
  await network.flush();
  const sheet = await createSheet({ locale: 'en' });
  const binding = new SheetCollaboration(session, sheet);
  await network.flush();
  return { session, sheet, binding, grid: binding.document };
}

async function pair() {
  const network = new CollabNetwork<SheetOperation>(sheetRoom(), { transform: transformSheetOperation });
  const a = await client(network);
  const b = await client(network, bea);
  return { network, a, b };
}

function at(address: string): [number, number] {
  const match = /^([A-Z])(\d+)$/.exec(address)!;
  return [Number(match[2]) - 1, match[1]!.charCodeAt(0) - 65];
}

function input(sheet: SheetDocument, address: string): string {
  const [row, column] = at(address);
  return sheet.input(0, row, column);
}

function type(grid: SheetDocument, cells: Record<string, string>): void {
  grid.setInputs(
    0,
    Object.entries(cells).map(([address, text]) => [...at(address), text] as [number, number, string]),
  );
}

/** Everything a client sees of a workbook, to compare two clients and a before and after. */
function picture(sheet: SheetDocument): unknown {
  return sheet.sheets().map((summary, index) => ({
    summary,
    cells: sheet.cells(index, { top: 0, left: 0, bottom: 20, right: 10 }).map((cell) => [cell.row, cell.column, cell.input, cell.display]),
    merges: sheet.merges(index),
  }));
}

function hiddenRows(sheet: SheetDocument): number[] {
  return sheet.sheets()[0]!.rowHeights.filter(([, height]) => height === 0).map(([row]) => row);
}

/** Apply an edit on Ada's grid, check both clients agree, undo, check both are back, redo. */
async function roundTrip(
  setup: (grid: SheetDocument) => void,
  edit: (grid: SheetDocument) => void,
  check: (sheet: SheetDocument) => void,
) {
  const { network, a, b } = await pair();
  setup(a.grid);
  await network.flush();
  const before = picture(a.sheet);
  expect(picture(b.sheet)).toEqual(before);
  edit(a.grid);
  await network.flush();
  const after = picture(a.sheet);
  check(a.sheet);
  check(b.sheet);
  expect(picture(b.sheet)).toEqual(after);
  expect(a.grid.undo()).toBe(true);
  await network.flush();
  expect(picture(a.sheet)).toEqual(before);
  expect(picture(b.sheet)).toEqual(before);
  expect(a.grid.redo()).toBe(true);
  await network.flush();
  expect(picture(a.sheet)).toEqual(after);
  expect(picture(b.sheet)).toEqual(after);
  return { network, a, b };
}

const square = { top: 0, left: 0, bottom: 1, right: 1 };
const merged = (firstRow: number, firstColumn: number, lastRow: number, lastColumn: number) => ({ firstRow, firstColumn, lastRow, lastColumn });

describe('undo of edits of merged cells, shared', () => {
  it('undoes an unmerge made through part of a merge', async () => {
    await roundTrip(
      (grid) => grid.mergeCells(0, square),
      (grid) => grid.unmergeCells(0, { top: 0, left: 0, bottom: 0, right: 0 }),
      (sheet) => expect(sheet.merges(0)).toEqual([]),
    );
  });

  it('undoes a merge that replaced an overlapping merge', async () => {
    await roundTrip(
      (grid) => grid.mergeCells(0, { top: 1, left: 1, bottom: 2, right: 2 }),
      (grid) => grid.mergeCells(0, square),
      (sheet) => expect(sheet.merges(0)).toEqual([merged(0, 0, 1, 1)]),
    );
  });

  it('undoes typing into a merged cell without unmerging it', async () => {
    await roundTrip(
      (grid) => {
        type(grid, { A1: 'title' });
        grid.mergeCells(0, { top: 0, left: 0, bottom: 0, right: 2 });
      },
      (grid) => grid.setInput(0, 0, 0, 'new title'),
      (sheet) => {
        expect(input(sheet, 'A1')).toBe('new title');
        expect(sheet.merges(0)).toEqual([merged(0, 0, 0, 2)]);
      },
    );
  });

  it('undoes clearing a cell inside a merge without unmerging it', async () => {
    await roundTrip(
      (grid) => {
        type(grid, { A1: 'title' });
        grid.mergeCells(0, square);
      },
      (grid) => grid.clearRange(0, { top: 0, left: 0, bottom: 0, right: 0 }),
      (sheet) => expect(input(sheet, 'A1')).toBe(''),
    );
  });

  it('undoes a paste that brought merges and undid the one it landed on', async () => {
    await roundTrip(
      (grid) => {
        type(grid, { A1: 'title' });
        grid.mergeCells(0, { top: 0, left: 0, bottom: 0, right: 1 });
        grid.mergeCells(0, { top: 4, left: 1, bottom: 5, right: 1 });
      },
      (grid) => grid.copyRange(0, { top: 0, left: 0, bottom: 0, right: 1 }, 0, 4, 0),
      (sheet) => expect(sheet.merges(0)).toEqual([merged(0, 0, 0, 1), merged(4, 0, 4, 1)]),
    );
  });

  it('keeps both clients on one merge when one types in it while the other inserts rows above', async () => {
    const { network, a, b } = await pair();
    type(a.grid, { A2: 'title' });
    a.grid.mergeCells(0, { top: 1, left: 0, bottom: 1, right: 2 });
    await network.flush();
    a.grid.setInput(0, 1, 0, 'new title');
    b.grid.insertRows(0, 0, 1);
    await network.flush();
    expect(picture(b.sheet)).toEqual(picture(a.sheet));
    expect(a.grid.undo()).toBe(true);
    await network.flush();
    expect(input(a.sheet, 'A3')).toBe('title');
    expect(a.sheet.merges(0)).toEqual([merged(2, 0, 2, 2)]);
    expect(picture(b.sheet)).toEqual(picture(a.sheet));
  });
});

describe('undo of the filter, shared', () => {
  const data = (grid: SheetDocument) => type(grid, { A1: 'k', A2: 'a', A3: 'b', A4: 'a' });
  const window = { top: 0, left: 0, bottom: 3, right: 0 };

  it('undoes choosing the values a filter column shows, keeping the filter', async () => {
    const { a } = await roundTrip(
      (grid) => {
        data(grid);
        grid.setAutoFilter(0, window);
      },
      (grid) => grid.setFilterColumn(0, 0, ['a']),
      (sheet) => expect(hiddenRows(sheet)).toEqual([2]),
    );
    a.grid.undo();
    expect(a.sheet.sheets()[0]!.autoFilter).toMatchObject({ ...window, columns: [], hiddenRows: [] });
  });

  it('undoes removing a filter that hid rows, filtering them again', async () => {
    const { a } = await roundTrip(
      (grid) => {
        data(grid);
        grid.setAutoFilter(0, window);
        grid.setFilterColumn(0, 0, ['b']);
      },
      (grid) => grid.setAutoFilter(0, null),
      (sheet) => {
        expect(sheet.sheets()[0]!.autoFilter).toBeNull();
        expect(hiddenRows(sheet)).toEqual([]);
      },
    );
    a.grid.undo();
    expect(a.sheet.sheets()[0]!.autoFilter).toMatchObject({ columns: [{ column: 0, shown: ['b'] }], hiddenRows: [1, 3] });
    expect(hiddenRows(a.sheet)).toEqual([1, 3]);
  });

  it('undoes a filter choice on both clients after the other typed in the filtered column', async () => {
    const { network, a, b } = await pair();
    data(a.grid);
    a.grid.setAutoFilter(0, window);
    await network.flush();
    a.grid.setFilterColumn(0, 0, ['a']);
    b.grid.setInput(0, 4, 1, 'beside');
    await network.flush();
    expect(hiddenRows(b.sheet)).toEqual([2]);
    expect(a.grid.undo()).toBe(true);
    await network.flush();
    expect(hiddenRows(a.sheet)).toEqual([]);
    expect(a.sheet.sheets()[0]!.autoFilter).toMatchObject(window);
    expect(picture(b.sheet)).toEqual(picture(a.sheet));
  });
});

describe('conditional formats past deleted rows, shared', () => {
  it('keeps a rule relative to its first cell when the other deletes that row at the same time', async () => {
    const { network, a, b } = await pair();
    type(a.grid, { A1: '1', A2: '9', A3: '2' });
    await network.flush();
    a.grid.setConditionalFormats(0, [
      {
        ranges: [{ firstRow: 0, firstColumn: 0, lastRow: 2, lastColumn: 0 }],
        rules: [{ condition: { kind: 'expression', formula: 'A1>5' }, look: { fill: '#FF0000' }, priority: 1, stopIfTrue: false }],
      },
    ]);
    b.grid.deleteRows(0, 0, 1);
    await network.flush();
    for (const sheet of [a.sheet, b.sheet]) {
      const [format] = sheet.conditionalFormats(0);
      expect(format!.ranges).toEqual([{ firstRow: 0, firstColumn: 0, lastRow: 1, lastColumn: 0 }]);
      expect(format!.rules[0]!.condition).toEqual({ kind: 'expression', formula: 'A1>5' });
    }
    expect(b.sheet.conditionalFormats(0)).toEqual(a.sheet.conditionalFormats(0));
  });
});
