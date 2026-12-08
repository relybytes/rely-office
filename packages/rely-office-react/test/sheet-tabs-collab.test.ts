// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import type { CollabRoomState } from '../src/collab/room.js';
import { SheetCollaboration } from '../src/collab/sheet-collab.js';
import { SHEET_MUTATORS, movedSheetIndex, transformSheetOperation, type SheetOperation } from '../src/collab/sheet-operations.js';
import { createSheet, type SheetDocument } from '../src/runtime/index.js';
import { CollabNetwork } from './collab-network.js';
import { loadWasm } from './wasm.js';

beforeAll(loadWasm);

const ada = { name: 'Ada', color: '#2563eb' };
const bea = { name: 'Bea', color: '#15803d' };

const op = (method: SheetOperation['method'], ...args: unknown[]): SheetOperation => ({ method, args, locale: 'en' });

function names(sheet: SheetDocument): string[] {
  return sheet.sheets().map((each) => each.name);
}

describe('the sheet tab operations', () => {
  it('are shared mutators', () => {
    for (const method of ['duplicateSheet', 'moveSheet', 'setSheetHidden', 'setSheetTabColor']) {
      expect(SHEET_MUTATORS).toContain(method);
    }
  });

  it('work on the workbook', async () => {
    const sheet = await createSheet({ locale: 'it' });
    sheet.renameSheet(0, 'Uno');
    sheet.addSheet('Due');
    sheet.setInput(0, 0, 0, '5');
    expect(sheet.duplicateSheet(0, 'Uno (2)')).toBe(1);
    expect(names(sheet)).toEqual(['Uno', 'Uno (2)', 'Due']);
    expect(sheet.cells(1, { top: 0, left: 0, bottom: 0, right: 0 })[0]!.input).toBe('5');
    sheet.moveSheet(2, 0);
    expect(names(sheet)).toEqual(['Due', 'Uno', 'Uno (2)']);
    sheet.setSheetHidden(1, true);
    expect(sheet.sheets()[1]!.hidden).toBe(true);
    expect(sheet.sheets()[0]!.hidden).toBe(false);
    sheet.setSheetTabColor(0, '#1a73e8');
    expect(sheet.sheets()[0]!.tabColor).toBe('#1A73E8');
    sheet.setSheetTabColor(0, null);
    expect(sheet.sheets()[0]!.tabColor).toBeUndefined();
    sheet.setSheetHidden(2, true);
    expect(() => sheet.setSheetHidden(0, true)).toThrow(expect.objectContaining({ code: 'LAST_SHEET' }));
    expect(() => sheet.setSheetTabColor(0, 'blue')).toThrow(expect.objectContaining({ code: 'INVALID_STYLE' }));
    sheet.free();
  });

  it('move the sheet indexes of the others', () => {
    expect(movedSheetIndex(0, 0, 2)).toBe(2);
    expect(movedSheetIndex(1, 0, 2)).toBe(0);
    expect(movedSheetIndex(3, 0, 2)).toBe(3);
    expect(movedSheetIndex(0, 2, 0)).toBe(1);
    // A sheet moved: an edit on it follows it, one on a sheet between moves back by one.
    expect(transformSheetOperation(op('setInput', 0, 1, 1, 'x'), op('moveSheet', 0, 2))!.args[0]).toBe(2);
    expect(transformSheetOperation(op('setInput', 2, 1, 1, 'x'), op('moveSheet', 0, 2))!.args[0]).toBe(1);
    expect(transformSheetOperation(op('copyRange', 0, {}, 2, 0, 0), op('moveSheet', 2, 0))!.args).toEqual([1, {}, 0, 0, 0]);
    // A duplicate inserts a sheet just after its source.
    expect(transformSheetOperation(op('setInput', 1, 0, 0, 'x'), op('duplicateSheet', 0, 'Copia'))!.args[0]).toBe(2);
    expect(transformSheetOperation(op('setInput', 0, 0, 0, 'x'), op('duplicateSheet', 0, 'Copia'))!.args[0]).toBe(0);
    expect(transformSheetOperation(op('moveSheet', 2, 0), op('duplicateSheet', 0, 'Copia'))!.args).toEqual([3, 0]);
    // A removal: a move of the removed sheet goes, another moves with the places.
    expect(transformSheetOperation(op('moveSheet', 1, 0), op('removeSheet', 1))).toBeNull();
    expect(transformSheetOperation(op('moveSheet', 2, 3), op('removeSheet', 0))!.args).toEqual([1, 2]);
    // Hiding and colouring change no index.
    expect(transformSheetOperation(op('setInput', 2, 0, 0, 'x'), op('setSheetHidden', 0, true))!.args[0]).toBe(2);
    expect(transformSheetOperation(op('setSheetTabColor', 1, '#FF0000'), op('removeSheet', 0))!.args).toEqual([0, '#FF0000']);
    expect(transformSheetOperation(op('setSheetHidden', 2, true), op('moveSheet', 2, 0))!.args).toEqual([0, true]);
  });
});

describe('the sheet tab operations in a shared workbook', () => {
  function sheetRoom(): CollabRoomState<SheetOperation> {
    return { kind: 'spreadsheet', baseVersionId: 'v1', baseSequence: -1, sequence: -1, seeded: true, dirty: false, operations: [] };
  }

  async function client(network: CollabNetwork<SheetOperation>, user = ada) {
    const session = network.session('spreadsheet', user);
    await network.flush();
    const sheet = await createSheet({ locale: 'it' });
    const binding = new SheetCollaboration(session, sheet);
    await network.flush();
    return { session, sheet, binding, grid: binding.document };
  }

  it('applies them everywhere in the same order', async () => {
    const network = new CollabNetwork<SheetOperation>(sheetRoom(), { transform: transformSheetOperation });
    const a = await client(network);
    const b = await client(network, bea);
    a.grid.addSheet('Due');
    a.grid.addSheet('Tre');
    await network.flush();
    a.grid.moveSheet(0, 2);
    b.grid.setInput(0, 0, 0, 'primo');
    b.grid.setSheetTabColor(1, '#00AA55');
    await network.flush();
    expect(names(a.sheet)).toEqual(['Due', 'Tre', 'Foglio1']);
    expect(names(b.sheet)).toEqual(names(a.sheet));
    // Bea typed on Foglio1, which moved to the end, and coloured Due, now first.
    expect(b.sheet.cells(2, { top: 0, left: 0, bottom: 0, right: 0 })[0]!.input).toBe('primo');
    expect(a.sheet.cells(2, { top: 0, left: 0, bottom: 0, right: 0 })[0]!.input).toBe('primo');
    expect(a.sheet.sheets()[0]!.tabColor).toBe('#00AA55');
    expect(b.sheet.sheets()[0]!.tabColor).toBe('#00AA55');
    a.grid.duplicateSheet(2, 'Foglio1 (2)');
    b.grid.setSheetHidden(0, true);
    await network.flush();
    expect(names(a.sheet)).toEqual(['Due', 'Tre', 'Foglio1', 'Foglio1 (2)']);
    expect(names(b.sheet)).toEqual(names(a.sheet));
    expect(a.sheet.sheets().map((each) => each.hidden)).toEqual([true, false, false, false]);
    expect(b.sheet.sheets().map((each) => each.hidden)).toEqual([true, false, false, false]);
    expect(b.sheet.cells(3, { top: 0, left: 0, bottom: 0, right: 0 })[0]!.input).toBe('primo');
  });

  it('undoes and redoes each of them', async () => {
    const network = new CollabNetwork<SheetOperation>(sheetRoom(), { transform: transformSheetOperation });
    const a = await client(network);
    const b = await client(network, bea);
    a.grid.addSheet('Due');
    await network.flush();
    a.grid.duplicateSheet(0, 'Copia');
    a.grid.moveSheet(2, 0);
    a.grid.setSheetHidden(1, true);
    a.grid.setSheetTabColor(0, '#C00000');
    await network.flush();
    expect(names(b.sheet)).toEqual(['Due', 'Foglio1', 'Copia']);
    expect(b.sheet.sheets()[1]!.hidden).toBe(true);
    expect(b.sheet.sheets()[0]!.tabColor).toBe('#C00000');
    a.grid.undo();
    await network.flush();
    expect(b.sheet.sheets()[0]!.tabColor).toBeUndefined();
    a.grid.undo();
    await network.flush();
    expect(b.sheet.sheets()[1]!.hidden).toBe(false);
    a.grid.undo();
    await network.flush();
    expect(names(b.sheet)).toEqual(['Foglio1', 'Copia', 'Due']);
    a.grid.undo();
    await network.flush();
    expect(names(b.sheet)).toEqual(['Foglio1', 'Due']);
    a.grid.redo();
    await network.flush();
    expect(names(b.sheet)).toEqual(['Foglio1', 'Copia', 'Due']);
    a.grid.redo();
    await network.flush();
    expect(names(a.sheet)).toEqual(['Due', 'Foglio1', 'Copia']);
    expect(names(b.sheet)).toEqual(names(a.sheet));
  });
});
