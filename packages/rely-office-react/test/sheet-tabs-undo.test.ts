// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Shared sheet tab operations: moves past removals, undoing a removal after others moved, renamed
// or removed sheets, rows put back past a restored sheet, and the sheet a removal had to show.

import type { CollabRoomState } from '../src/collab/room.js';
import { SheetCollaboration } from '../src/collab/sheet-collab.js';
import { transformSheetOperation, type SheetOperation } from '../src/collab/sheet-operations.js';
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

describe('moveSheet past a concurrent removeSheet', () => {
  it('keeps the destination inside the workbook when the removed sheet was the destination', () => {
    // [A, B, C]: Ada moves A to the end (to = 2), Bea removes C (index 2) first.
    // After the removal there are 2 sheets; a destination of 2 is refused by the engine.
    const moved = transformSheetOperation(op('moveSheet', 0, 2), op('removeSheet', 2));
    expect(moved!.args).toEqual([0, 1]);
  });

  it('still moves the sheet in a shared workbook', async () => {
    const network = new CollabNetwork<SheetOperation>(sheetRoom(), { transform: transformSheetOperation });
    const a = await client(network);
    const b = await client(network, bea);
    a.grid.addSheet('B');
    a.grid.addSheet('C');
    await network.flush();
    expect(names(a.sheet)).toEqual(['Foglio1', 'B', 'C']);
    b.grid.removeSheet(2);
    a.grid.moveSheet(0, 2);
    await network.flush();
    expect(names(b.sheet)).toEqual(names(a.sheet));
    // Ada's move holds on every client.
    expect(names(a.sheet)).toEqual(['B', 'Foglio1']);
  });

  it('undoes a move after another client removed the last sheet', async () => {
    const network = new CollabNetwork<SheetOperation>(sheetRoom(), { transform: transformSheetOperation });
    const a = await client(network);
    const b = await client(network, bea);
    a.grid.addSheet('B');
    a.grid.addSheet('C');
    await network.flush();
    // Ada moves C to the front: [C, Foglio1, B]; its undo is moveSheet(0, 2).
    a.grid.moveSheet(2, 0);
    await network.flush();
    // Bea removes B, the last sheet: [C, Foglio1].
    b.grid.removeSheet(2);
    await network.flush();
    a.grid.undo();
    await network.flush();
    // The undo should put C back at the end, after Foglio1.
    expect(names(a.sheet)).toEqual(['Foglio1', 'C']);
  });
});

describe('removing a sheet and undoing it', () => {
  it('brings back a hidden sheet hidden and with its tab colour', async () => {
    const network = new CollabNetwork<SheetOperation>(sheetRoom(), { transform: transformSheetOperation });
    const a = await client(network);
    a.grid.addSheet('B');
    a.grid.addSheet('C');
    a.grid.setSheetTabColor(1, '#C00000');
    a.grid.setSheetHidden(1, true);
    await network.flush();
    a.grid.removeSheet(1);
    await network.flush();
    a.grid.undo();
    await network.flush();
    expect(names(a.sheet)).toEqual(['Foglio1', 'B', 'C']);
    expect(a.sheet.sheets()[1]!.tabColor).toBe('#C00000');
    expect(a.sheet.sheets()[1]!.hidden).toBe(true);
  });
});


describe('undoing a sheet removal after another client moved a sheet', () => {
  it('lifts the move the same way the restored sheet is placed (pure transform)', () => {
    // Without the restored sheet: [A, B]; with it, X goes back at place 0: [X, A, B].
    // Bea moved B to the front: [B, A]. The restore lands X at place 1: [B, X, A].
    const restore = transformSheetOperation(op('restoreSheet', 0, 'snapshot'), op('moveSheet', 1, 0));
    expect(restore!.args[0]).toBe(1);
    // The formulas of B (index 2 in [X, A, B]) that the undo puts back must land on B, index 0 of [B, X, A].
    const restored: SheetOperation = { ...op('setInputs', 2, [[0, 0, '=X!A1']]), restoredSheet: 0 };
    const moved = transformSheetOperation(restored, op('moveSheet', 1, 0));
    expect(moved!.restoredSheet).toBe(1);
    expect(moved!.args[0]).toBe(0);
  });

  it('a no-op move leaves the place of the restored sheet alone', () => {
    const restored: SheetOperation = { ...op('setInputs', 0, [[0, 0, '=X!A1']]), restoredSheet: 2 };
    const moved = transformSheetOperation(restored, op('moveSheet', 0, 0));
    expect(moved!.restoredSheet).toBe(2);
  });

  it('puts the formulas back on the sheet that held them, not on the restored sheet', async () => {
    const network = new CollabNetwork<SheetOperation>(sheetRoom(), { transform: transformSheetOperation });
    const a = await client(network);
    const b = await client(network, bea);
    // [X, A, B]: X holds a value, B a formula that reads it.
    a.grid.renameSheet(0, 'X');
    a.grid.addSheet('A');
    a.grid.addSheet('B');
    a.grid.setInput(0, 0, 0, '42');
    a.grid.setInput(2, 0, 0, '=X!A1');
    await network.flush();
    a.grid.removeSheet(0);
    await network.flush();
    expect(names(b.sheet)).toEqual(['A', 'B']);
    // Bea moves B to the front: [B, A].
    b.grid.moveSheet(1, 0);
    await network.flush();
    a.grid.undo();
    await network.flush();
    expect(names(a.sheet)).toEqual(names(b.sheet));
    const at = (sheet: SheetDocument, name: string) => {
      const index = names(sheet).indexOf(name);
      return sheet.cells(index, { top: 0, left: 0, bottom: 0, right: 0 })[0]?.input;
    };
    expect(at(a.sheet, 'X')).toBe('42');
    expect(at(a.sheet, 'B')).toBe('=X!A1');
  });
});

describe('rows an undo puts back, past a sheet another client put back', () => {
  it('moves the band with its sheet past a restored sheet (pure transform)', () => {
    const band = { sheet: 1, axis: 'row' as const, at: 1, count: 2 };
    const restored: SheetOperation = { ...op('setInputs', 1, [[1, 0, 'x']]), follows: band };
    const moved = transformSheetOperation(restored, op('restoreSheet', 0, 'snapshot'));
    expect(moved!.args[0]).toBe(2);
    // The band names the sheet the rows go back to: it must follow it like args[0] does.
    expect(moved!.follows!.sheet).toBe(2);
  });

  it('keeps the rows an undo puts back when another client removed and restored a sheet before them', async () => {
    const network = new CollabNetwork<SheetOperation>(sheetRoom(), { transform: transformSheetOperation });
    const a = await client(network);
    const b = await client(network, bea);
    a.grid.addSheet('B');
    a.grid.setInputs(1, [0, 1, 2, 3, 4].map((row) => [row, 0, `r${row}`] as [number, number, string]));
    await network.flush();
    // Ada deletes r1 and r2 of B: r0, r3, r4.
    a.grid.deleteRows(1, 1, 2);
    await network.flush();
    // Bea removes Foglio1 and takes it back (B is index 1 again), then deletes r3 (row 1 now).
    b.grid.removeSheet(0);
    await network.flush();
    b.grid.undo();
    await network.flush();
    expect(names(b.sheet)).toEqual(['Foglio1', 'B']);
    b.grid.deleteRows(1, 1, 1);
    await network.flush();
    // Ada undoes her deletion: r1 and r2 come back where they were.
    a.grid.undo();
    await network.flush();
    const column = (sheet: SheetDocument) => sheet.cells(1, { top: 0, left: 0, bottom: 5, right: 0 }).map((cell) => cell.input);
    expect(column(a.sheet)).toEqual(column(b.sheet));
    expect(column(a.sheet)).toEqual(['r0', 'r1', 'r2', 'r4']);
  });
});

describe('undoing a sheet removal after another client renamed the sheet its formulas read', () => {
  it('keeps the formulas of the restored sheet reading the renamed sheet', async () => {
    const network = new CollabNetwork<SheetOperation>(sheetRoom(), { transform: transformSheetOperation });
    const a = await client(network);
    const b = await client(network, bea);
    a.grid.addSheet('Calc');
    a.grid.setInput(0, 0, 0, '7');
    a.grid.setInput(1, 0, 0, '=Foglio1!A1*2');
    await network.flush();
    // Ada removes Calc, Bea renames Foglio1 to Dati, Ada takes Calc back.
    a.grid.removeSheet(1);
    await network.flush();
    b.grid.renameSheet(0, 'Dati');
    await network.flush();
    a.grid.undo();
    await network.flush();
    expect(names(a.sheet)).toEqual(['Dati', 'Calc']);
    const cell = a.sheet.cells(1, { top: 0, left: 0, bottom: 0, right: 0 })[0]!;
    expect(cell.input).toBe('=Dati!A1*2');
  });
});

describe('undoing the removal of the only sheet shown', () => {
  it('hides again the sheet the removal had to show', async () => {
    const network = new CollabNetwork<SheetOperation>(sheetRoom(), { transform: transformSheetOperation });
    const a = await client(network);
    a.grid.addSheet('B');
    a.grid.setSheetHidden(0, true);
    await network.flush();
    // B is the only sheet shown; removing it shows Foglio1.
    a.grid.removeSheet(1);
    await network.flush();
    expect(a.sheet.sheets()[0]!.hidden).toBe(false);
    a.grid.undo();
    await network.flush();
    expect(names(a.sheet)).toEqual(['Foglio1', 'B']);
    expect(a.sheet.sheets().map((each) => each.hidden)).toEqual([true, false]);
  });
});

describe('sheet moves against the tabs as both clients see them', () => {
  const list = (count: number) => Array.from({ length: count }, (_, index) => `S${index}`);
  const moved = (names: string[], from: number, to: number) => {
    const next = [...names];
    const [sheet] = next.splice(from, 1);
    next.splice(to, 0, sheet!);
    return next;
  };

  it('a move past a removal ends as the removal after the move, for every pair', () => {
    for (let count = 2; count <= 5; count += 1) {
      for (let from = 0; from < count; from += 1) {
        for (let to = 0; to < count; to += 1) {
          for (let removed = 0; removed < count; removed += 1) {
            if (removed === from) continue;
            const names = list(count);
            const gone = names[removed]!;
            const expected = moved(names, from, to).filter((name) => name !== gone);
            const after = names.filter((name) => name !== gone);
            const move = transformSheetOperation(op('moveSheet', from, to), op('removeSheet', removed));
            expect([count, from, to, removed, moved(after, move!.args[0] as number, move!.args[1] as number)]).toEqual([count, from, to, removed, expected]);
          }
        }
      }
    }
  });

  it('an operation that follows a restored sheet names the sheet the restore puts where it does', () => {
    for (let count = 1; count <= 4; count += 1) {
      for (let at = 0; at <= count; at += 1) {
        for (let from = 0; from < count; from += 1) {
          for (let to = 0; to < count; to += 1) {
            const without = list(count);
            const withSheet = [...without.slice(0, at), 'X', ...without.slice(at)];
            const after = moved(without, from, to);
            const place = transformSheetOperation(op('restoreSheet', at, 'snapshot'), op('moveSheet', from, to))!.args[0] as number;
            const final = [...after.slice(0, place), 'X', ...after.slice(place)];
            for (let index = 0; index < withSheet.length; index += 1) {
              const follower: SheetOperation = { ...op('setInputs', index, []), restoredSheet: at };
              const past = transformSheetOperation(follower, op('moveSheet', from, to))!;
              expect([count, at, from, to, index, final[past.args[0] as number], past.restoredSheet]).toEqual([count, at, from, to, index, withSheet[index], place]);
            }
          }
        }
      }
    }
  });
});
