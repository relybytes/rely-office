// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Deep tests of the structural edits of a shared workbook: each one applied by one client must
// reach the other the same, and its undo and redo must put the workbook back as it was.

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

function col(letter: string): number {
  return letter.charCodeAt(0) - 65;
}

function at(address: string): [number, number] {
  const match = /^([A-Z])(\d+)$/.exec(address)!;
  return [Number(match[2]) - 1, col(match[1]!)];
}

function input(sheet: SheetDocument, address: string, index = 0): string {
  const [row, column] = at(address);
  return sheet.input(index, row, column);
}

function shown(sheet: SheetDocument, address: string, index = 0): string {
  const [row, column] = at(address);
  return sheet.cells(index, { top: row, left: column, bottom: row, right: column })[0]?.display ?? '';
}

function type(grid: SheetDocument, cells: Record<string, string>, index = 0): void {
  grid.setInputs(
    index,
    Object.entries(cells).map(([address, text]) => [...at(address), text] as [number, number, string]),
  );
}

/** Everything a client sees of a workbook, to compare two clients and a before and after. */
function picture(sheet: SheetDocument): unknown {
  return sheet.sheets().map((summary, index) => ({
    summary,
    cells: sheet.cells(index, { top: 0, left: 0, bottom: 20, right: 10 }).map((cell) => [cell.row, cell.column, cell.input, cell.display, cell.style]),
    merges: sheet.merges(index),
    formats: sheet.conditionalFormats(index),
    validations: sheet.validations(index),
    charts: sheet.charts(index).map((chart) => chart.spec),
  }));
}

function hiddenRows(sheet: SheetDocument, index = 0): number[] {
  return sheet.sheets()[index]!.rowHeights.filter(([, height]) => height === 0).map(([row]) => row);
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

const numbers = (grid: SheetDocument) =>
  type(grid, { A1: '1', A2: '2', A3: '3', A4: '4', A5: '5', B1: '=SUM(A1:A5)', C1: '=A3', D1: '=$A$4' });

describe('structural edits through the collaboration layer, with undo and redo', () => {
  it('inserts rows', async () => {
    await roundTrip(numbers, (grid) => grid.insertRows(0, 2, 2), (sheet) => {
      expect(input(sheet, 'B1')).toBe('=SUM(A1:A7)');
      expect(input(sheet, 'C1')).toBe('=A5');
      expect(input(sheet, 'D1')).toBe('=$A$6');
      expect(shown(sheet, 'B1')).toBe('15');
    });
  });

  it('deletes rows and brings back the formulas they broke', async () => {
    await roundTrip(numbers, (grid) => grid.deleteRows(0, 1, 3), (sheet) => {
      expect(input(sheet, 'B1')).toBe('=SUM(A1:A2)');
      expect(input(sheet, 'C1')).toBe('=#REF!');
      expect(input(sheet, 'D1')).toBe('=#REF!');
      expect(shown(sheet, 'B1')).toBe('6');
    });
  });

  it('inserts and deletes columns', async () => {
    const setup = (grid: SheetDocument) => type(grid, { A1: '1', B1: '2', C1: '3', A2: '=SUM(A1:C1)', B2: '=B1*2' });
    await roundTrip(setup, (grid) => grid.insertColumns(0, 1, 1), (sheet) => {
      expect(input(sheet, 'A2')).toBe('=SUM(A1:D1)');
      expect(input(sheet, 'C2')).toBe('=C1*2');
    });
    await roundTrip(setup, (grid) => grid.deleteColumns(0, 1, 1), (sheet) => {
      expect(input(sheet, 'A2')).toBe('=SUM(A1:B1)');
      expect(shown(sheet, 'A2')).toBe('4');
    });
  });

  it('deletes rows holding a merge, a validation and a conditional format, and puts them back', async () => {
    await roundTrip(
      (grid) => {
        type(grid, { A2: 'x', B5: '3' });
        grid.mergeCells(0, { top: 1, left: 0, bottom: 2, right: 1 });
        grid.setValidations(0, [
          { ranges: [{ firstRow: 4, firstColumn: 1, lastRow: 6, lastColumn: 1 }], kind: 'whole', operator: 'between', formulas: ['1', '9'] } as never,
        ]);
        grid.setConditionalFormats(0, [
          {
            ranges: [{ firstRow: 4, firstColumn: 1, lastRow: 6, lastColumn: 1 }],
            rules: [{ condition: { kind: 'expression', formula: 'B5>2' }, priority: 1, stopIfTrue: false }],
          } as never,
        ]);
      },
      (grid) => grid.deleteRows(0, 0, 8),
      (sheet) => {
        expect(sheet.merges(0)).toEqual([]);
        expect(sheet.validations(0)).toEqual([]);
        expect(sheet.conditionalFormats(0)).toEqual([]);
      },
    );
  });

  it('moves rows and columns', async () => {
    await roundTrip(
      (grid) => type(grid, { A1: 'a', A2: 'b', A3: 'c', C5: '=A1' }),
      (grid) => grid.moveRows(0, 0, 1, 3),
      (sheet) => {
        expect([input(sheet, 'A1'), input(sheet, 'A2'), input(sheet, 'A3')]).toEqual(['b', 'c', 'a']);
        expect(input(sheet, 'C5')).toBe('=A3');
      },
    );
    await roundTrip(
      (grid) => type(grid, { A1: 'a', B1: 'b', C1: 'c', A3: '=C1' }),
      (grid) => grid.moveColumns(0, 2, 1, 0),
      (sheet) => {
        expect([input(sheet, 'A1'), input(sheet, 'B1'), input(sheet, 'C1')]).toEqual(['c', 'a', 'b']);
        expect(input(sheet, 'B3')).toBe('=A1');
      },
    );
  });

  it('copies a range with relative and absolute references', async () => {
    await roundTrip(
      (grid) => type(grid, { A1: '=B1+$C$1', B1: '2', C1: '10', E5: 'old' }),
      (grid) => grid.copyRange(0, { top: 0, left: 0, bottom: 0, right: 0 }, 0, 4, 4),
      (sheet) => {
        expect(input(sheet, 'E5')).toBe('=F5+$C$1');
        expect(shown(sheet, 'E5')).toBe('10');
      },
    );
  });

  it('moves a range and the references that follow it', async () => {
    await roundTrip(
      (grid) => type(grid, { A1: '1', A2: '2', D1: '=SUM(A1:A2)', D2: '=A2' }),
      (grid) => grid.moveRange(0, { top: 0, left: 0, bottom: 1, right: 0 }, 0, 4, 1),
      (sheet) => {
        expect(input(sheet, 'D1')).toBe('=SUM(B5:B6)');
        expect(input(sheet, 'D2')).toBe('=B6');
        expect(input(sheet, 'A1')).toBe('');
      },
    );
  });

  it('fills a series', async () => {
    await roundTrip(
      (grid) => type(grid, { A1: '1', A2: '2', B1: 'gennaio', C1: 'Item 1', D1: '=A1*2' }),
      (grid) => grid.fillRange(0, { top: 0, left: 0, bottom: 0, right: 3 }, { top: 0, left: 0, bottom: 4, right: 3 }),
      (sheet) => {
        // A1 alone is the source of column A here: a single number repeats.
        expect(input(sheet, 'A5')).toBe('1');
        expect(input(sheet, 'B3')).toBe('marzo');
        expect(input(sheet, 'C5')).toBe('Item 5');
        expect(input(sheet, 'D4')).toBe('=A4*2');
      },
    );
  });

  it('sorts a range by two keys', async () => {
    await roundTrip(
      (grid) => type(grid, { A1: 'città', B1: 'n', A2: 'Roma', B2: '1', A3: 'Bari', B3: '7', A4: 'Roma', B4: '3' }),
      (grid) => grid.sortRange(0, { top: 0, left: 0, bottom: 3, right: 1 }, [{ column: 0 }, { column: 1, descending: true }], true),
      (sheet) => {
        expect([input(sheet, 'A2'), input(sheet, 'A3'), input(sheet, 'A4')]).toEqual(['Bari', 'Roma', 'Roma']);
        expect([input(sheet, 'B2'), input(sheet, 'B3'), input(sheet, 'B4')]).toEqual(['7', '3', '1']);
      },
    );
  });

  it('merges and unmerges', async () => {
    await roundTrip(
      (grid) => type(grid, { A1: 'keep', B1: 'gone' }),
      (grid) => grid.mergeCells(0, { top: 0, left: 0, bottom: 1, right: 1 }),
      (sheet) => {
        expect(sheet.merges(0)).toEqual([{ firstRow: 0, firstColumn: 0, lastRow: 1, lastColumn: 1 }]);
        expect(input(sheet, 'B1')).toBe('');
      },
    );
    await roundTrip(
      (grid) => grid.mergeCells(0, { top: 0, left: 0, bottom: 1, right: 1 }),
      (grid) => grid.unmergeCells(0, { top: 0, left: 0, bottom: 0, right: 0 }),
      (sheet) => expect(sheet.merges(0)).toEqual([]),
    );
  });

  it('undoes a merge that replaced an overlapping merge', async () => {
    await roundTrip(
      (grid) => grid.mergeCells(0, { top: 1, left: 1, bottom: 2, right: 2 }),
      (grid) => grid.mergeCells(0, { top: 0, left: 0, bottom: 1, right: 1 }),
      (sheet) => expect(sheet.merges(0)).toEqual([{ firstRow: 0, firstColumn: 0, lastRow: 1, lastColumn: 1 }]),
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
        expect(sheet.merges(0)).toHaveLength(1);
      },
    );
  });

  it('undoes clearing a cell inside a merge without unmerging it', async () => {
    await roundTrip(
      (grid) => {
        type(grid, { A1: 'title' });
        grid.mergeCells(0, { top: 0, left: 0, bottom: 1, right: 1 });
      },
      (grid) => grid.clearRange(0, { top: 0, left: 0, bottom: 0, right: 0 }),
      (sheet) => expect(input(sheet, 'A1')).toBe(''),
    );
  });

  it('freezes panes', async () => {
    await roundTrip(
      () => undefined,
      (grid) => grid.setFrozen(0, 2, 1),
      (sheet) => {
        expect(sheet.sheets()[0]!.frozenRows).toBe(2);
        expect(sheet.sheets()[0]!.frozenColumns).toBe(1);
      },
    );
  });

  it('hides rows and columns', async () => {
    await roundTrip(
      (grid) => grid.setRowHeight(0, 3, 40),
      (grid) => grid.setRowsHidden(0, 2, 3, true),
      (sheet) => expect(hiddenRows(sheet)).toEqual([2, 3, 4]),
    );
    await roundTrip(
      (grid) => grid.setColumnsHidden(0, 1, 1, true),
      (grid) => grid.setColumnsHidden(0, 1, 1, false),
      (sheet) => expect(sheet.sheets()[0]!.columnWidths).toEqual([]),
    );
  });

  it('sets and removes the filter', async () => {
    const data = (grid: SheetDocument) => type(grid, { A1: 'k', A2: 'a', A3: 'b', A4: 'a' });
    await roundTrip(data, (grid) => grid.setAutoFilter(0, { top: 0, left: 0, bottom: 3, right: 0 }), (sheet) => {
      expect(sheet.sheets()[0]!.autoFilter).toMatchObject({ top: 0, left: 0, bottom: 3, right: 0 });
    });
  });

  it('undoes choosing the values a filter column shows', async () => {
    await roundTrip(
      (grid) => {
        type(grid, { A1: 'k', A2: 'a', A3: 'b', A4: 'a' });
        grid.setAutoFilter(0, { top: 0, left: 0, bottom: 3, right: 0 });
      },
      (grid) => grid.setFilterColumn(0, 0, ['a']),
      (sheet) => expect(hiddenRows(sheet)).toEqual([2]),
    );
  });

  it('undoes removing a filter that hid rows, filtering them again', async () => {
    await roundTrip(
      (grid) => {
        type(grid, { A1: 'k', A2: 'a', A3: 'b', A4: 'a' });
        grid.setAutoFilter(0, { top: 0, left: 0, bottom: 3, right: 0 });
        grid.setFilterColumn(0, 0, ['b']);
      },
      (grid) => grid.setAutoFilter(0, null),
      (sheet) => {
        expect(sheet.sheets()[0]!.autoFilter).toBeNull();
        expect(hiddenRows(sheet)).toEqual([]);
      },
    );
  });

  it('duplicates, moves, hides and colours sheets', async () => {
    const setup = (grid: SheetDocument) => {
      grid.addSheet('Due');
      type(grid, { A1: '5', A2: '=A1*2' });
    };
    await roundTrip(setup, (grid) => grid.duplicateSheet(0, 'Copia'), (sheet) => {
      expect(sheet.sheets().map((each) => each.name)).toEqual(['Sheet1', 'Copia', 'Due']);
      expect(shown(sheet, 'A2', 1)).toBe('10');
    });
    await roundTrip(setup, (grid) => grid.moveSheet(0, 1), (sheet) => {
      expect(sheet.sheets().map((each) => each.name)).toEqual(['Due', 'Sheet1']);
    });
    await roundTrip(setup, (grid) => grid.setSheetHidden(1, true), (sheet) => {
      expect(sheet.sheets()[1]!.hidden).toBe(true);
    });
    await roundTrip(setup, (grid) => grid.setSheetTabColor(1, '00aa55'), (sheet) => {
      expect(sheet.sheets()[1]!.tabColor).toBe('#00AA55');
    });
  });

  it('undoes a duplicate whose copy another client edited since', async () => {
    const { network, a, b } = await pair();
    type(a.grid, { A1: '1' });
    await network.flush();
    a.grid.duplicateSheet(0, 'Copia');
    await network.flush();
    b.grid.setInput(1, 0, 0, 'bea');
    await network.flush();
    a.grid.undo();
    await network.flush();
    expect(a.sheet.sheets().map((each) => each.name)).toEqual(['Sheet1']);
    expect(picture(b.sheet)).toEqual(picture(a.sheet));
  });
});

describe('structural edits made at the same time by two clients', () => {
  it('an input typed below rows another inserts lands on the same cell everywhere', async () => {
    const { network, a, b } = await pair();
    type(a.grid, { A1: 'h', A5: 'x' });
    await network.flush();
    a.grid.insertRows(0, 0, 2);
    b.grid.setInput(0, 4, 1, 'next to x');
    await network.flush();
    expect(input(a.sheet, 'A7')).toBe('x');
    expect(input(a.sheet, 'B7')).toBe('next to x');
    expect(picture(b.sheet)).toEqual(picture(a.sheet));
  });

  it('a formula typed while another deletes the rows it names', async () => {
    const { network, a, b } = await pair();
    type(a.grid, { A1: '1', A2: '2', A3: '3' });
    await network.flush();
    a.grid.deleteRows(0, 0, 1);
    b.grid.setInput(0, 4, 0, '=SUM(A1:A3)');
    await network.flush();
    expect(input(a.sheet, 'A4')).toBe('=SUM(A1:A2)');
    expect(shown(a.sheet, 'A4')).toBe('5');
    expect(picture(b.sheet)).toEqual(picture(a.sheet));
  });

  it('a sort while another types inside the range', async () => {
    const { network, a, b } = await pair();
    type(a.grid, { A1: '3', A2: '1', A3: '2' });
    await network.flush();
    a.grid.sortRange(0, { top: 0, left: 0, bottom: 2, right: 0 }, [{ column: 0 }], false);
    b.grid.setInput(0, 3, 0, '0');
    await network.flush();
    expect(picture(b.sheet)).toEqual(picture(a.sheet));
  });

  it('a fill while another inserts columns before it', async () => {
    const { network, a, b } = await pair();
    type(a.grid, { B1: '1', B2: '2' });
    await network.flush();
    a.grid.fillRange(0, { top: 0, left: 1, bottom: 1, right: 1 }, { top: 0, left: 1, bottom: 3, right: 1 });
    b.grid.insertColumns(0, 0, 1);
    await network.flush();
    expect([input(a.sheet, 'C3'), input(a.sheet, 'C4')]).toEqual(['3', '4']);
    expect(picture(b.sheet)).toEqual(picture(a.sheet));
  });

  it('a merge while another inserts rows through it', async () => {
    const { network, a, b } = await pair();
    a.grid.mergeCells(0, { top: 0, left: 0, bottom: 2, right: 0 });
    b.grid.insertRows(0, 1, 1);
    await network.flush();
    expect(a.sheet.merges(0)).toEqual([{ firstRow: 0, firstColumn: 0, lastRow: 3, lastColumn: 0 }]);
    expect(picture(b.sheet)).toEqual(picture(a.sheet));
  });

  it('an undo of an insertion after another typed in the inserted rows', async () => {
    const { network, a, b } = await pair();
    type(a.grid, { A1: '1', A2: '2', B5: '=SUM(A1:A2)' });
    await network.flush();
    a.grid.insertRows(0, 1, 1);
    await network.flush();
    b.grid.setInput(0, 1, 0, '10');
    await network.flush();
    expect(shown(a.sheet, 'B6')).toBe('13');
    a.grid.undo();
    await network.flush();
    expect(picture(b.sheet)).toEqual(picture(a.sheet));
    expect(input(a.sheet, 'B5')).toBe('=SUM(A1:A2)');
  });

  it('a duplicate while another moves sheets', async () => {
    const { network, a, b } = await pair();
    a.grid.addSheet('Due');
    a.grid.addSheet('Tre');
    await network.flush();
    a.grid.duplicateSheet(0, 'Copia');
    b.grid.moveSheet(2, 0);
    await network.flush();
    expect(picture(b.sheet)).toEqual(picture(a.sheet));
    expect(a.sheet.sheets().map((each) => each.name)).toContain('Copia');
  });
});
