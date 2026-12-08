// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// A trap of the spreadsheet engine (a Rust panic) must never take the host page down: the
// workbook object it happened on is given up, the grid says so and the host opens it again.

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { Component, useState, type ReactNode } from 'react';
import { SheetDocument as WasmSheetDocument } from '../wasm/rely_office_sheet_wasm.js';
import { SheetCollaboration } from '../src/collab/sheet-collab.js';
import { transformSheetOperation, type SheetOperation } from '../src/collab/sheet-operations.js';
import type { CollabRoomState } from '../src/collab/room.js';
import { ENGLISH_SHEET_GRID_LABELS, ITALIAN_SHEET_GRID_LABELS, SheetGrid } from '../src/index.js';
import { SheetEngineError, createSheet, toSheetEngineError, type SheetDocument } from '../src/runtime/index.js';
import { CollabNetwork } from './collab-network.js';
import { loadWasm } from './wasm.js';

beforeAll(loadWasm);

afterEach(() => vi.restoreAllMocks());

const CELL = { top: 1, left: 7, bottom: 1, right: 7 };
const DOWN = { top: 1, left: 7, bottom: 3, right: 7 };

function trap(): never {
  throw new WebAssembly.RuntimeError('unreachable');
}

/**
 * A workbook whose `method` traps once `armed`, after which every call fails as wasm-bindgen
 * fails on an object a trap left borrowed: what a `SheetDocument` without the runtime's guard does.
 */
function trapping(sheet: SheetDocument, method: keyof SheetDocument) {
  const state = { armed: false, trapped: false };
  const document = new Proxy(sheet, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown;
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        if (state.trapped) throw new Error('recursive use of an object detected which would lead to unsafe aliasing in rust');
        if (state.armed && property === method) {
          state.trapped = true;
          trap();
        }
        return (value as (...args: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { document, state };
}

describe('the spreadsheet runtime', () => {
  test('a fill counts on after a multi-byte character instead of trapping', async () => {
    const sheet = await createSheet({ locale: 'it' });
    sheet.setInputs(0, [
      [1, 7, 'Tavolo n°3'],
      [1, 8, 'Tavolo 3'],
    ]);
    sheet.fillRange(0, { ...CELL, right: 8 }, { ...DOWN, right: 8 });
    expect([sheet.input(0, 2, 7), sheet.input(0, 3, 7), sheet.input(0, 3, 8)]).toEqual([
      'Tavolo n°4',
      'Tavolo n°5',
      'Tavolo 5',
    ]);
    sheet.free();
  });

  test('a trap turns into a SheetEngineError, later calls fail the same way and free does not throw', async () => {
    const sheet = await createSheet({ locale: 'it' });
    sheet.setInputs(0, [[1, 7, 'Ospite']]);
    vi.spyOn(WasmSheetDocument.prototype, 'fillRange').mockImplementation(trap);
    const free = vi.spyOn(WasmSheetDocument.prototype, 'free');

    let thrown: unknown;
    try {
      sheet.fillRange(0, CELL, DOWN);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(SheetEngineError);
    expect((thrown as SheetEngineError).code).toBe('ENGINE_FAILURE');
    expect((thrown as Error).cause).toBeInstanceOf(WebAssembly.RuntimeError);
    expect(() => sheet.sheets()).toThrow(SheetEngineError);
    expect(() => sheet.free()).not.toThrow();
    expect(() => sheet.free()).not.toThrow();
    // A trapped object is left to the garbage collector: its free would throw.
    expect(free).not.toHaveBeenCalled();
  });

  test('free swallows the error wasm-bindgen throws on a borrowed object', async () => {
    const sheet = await createSheet({ locale: 'it' });
    vi.spyOn(WasmSheetDocument.prototype, 'free').mockImplementation(() => {
      throw new Error('attempted to take ownership of Rust value while it was borrowed');
    });
    expect(() => sheet.free()).not.toThrow();
  });

  test('toSheetEngineError knows a trap and the borrow errors it leaves, and nothing else', () => {
    expect(toSheetEngineError(new WebAssembly.RuntimeError('unreachable'))).toBeInstanceOf(SheetEngineError);
    expect(toSheetEngineError(new Error('attempted to take ownership of Rust value while it was borrowed'))).not.toBeNull();
    expect(toSheetEngineError(new Error('OUT_OF_BOUNDS: no'))).toBeNull();
    expect(toSheetEngineError('unreachable')).toBeNull();
  });
});

class HostBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override render() {
    return this.state.error ? <p>host boundary</p> : this.props.children;
  }
}

describe('SheetGrid after a trap', () => {
  async function workbook() {
    const sheet = await createSheet({ locale: 'it' });
    sheet.setInputs(0, [[0, 0, 'Tavolo 1']]);
    return sheet;
  }

  function drag(grid: HTMLElement) {
    const cell = (name: string) => within(grid).getByRole('gridcell', { name });
    fireEvent.mouseDown(cell('A1'));
    fireEvent.mouseDown(grid.querySelector('.rely-sheet-fill-handle')!);
    fireEvent.mouseEnter(cell('A4'));
    fireEvent.mouseUp(window);
  }

  test('a trap while filling shows the failure, calls onEngineError once and spares the host', async () => {
    const sheet = await workbook();
    const { document, state } = trapping(sheet, 'fillRange');
    const onEngineError = vi.fn();
    const { rerender } = render(
      <HostBoundary>
        <SheetGrid sheet={document} labels={ITALIAN_SHEET_GRID_LABELS} onEngineError={onEngineError} />
      </HostBoundary>,
    );
    state.armed = true;
    drag(screen.getByRole('grid'));

    expect(screen.getByRole('alert').textContent).toBe(ITALIAN_SHEET_GRID_LABELS.engineFailed);
    expect(screen.queryByText('host boundary')).toBeNull();
    expect(screen.queryByRole('grid')).toBeNull();
    expect(onEngineError).toHaveBeenCalledTimes(1);
    expect(onEngineError.mock.calls[0]![0]).toBeInstanceOf(SheetEngineError);

    // The host opens the workbook again and hands the grid the new one.
    const reopened = await workbook();
    rerender(
      <HostBoundary>
        <SheetGrid sheet={reopened} labels={ITALIAN_SHEET_GRID_LABELS} onEngineError={onEngineError} />
      </HostBoundary>,
    );
    expect(within(screen.getByRole('grid')).getByRole('gridcell', { name: 'A1' }).textContent).toBe('Tavolo 1');
    drag(screen.getByRole('grid'));
    expect(reopened.input(0, 3, 0)).toBe('Tavolo 4');
    expect(onEngineError).toHaveBeenCalledTimes(1);
    reopened.free();
    sheet.free();
  });

  test('a trap while the grid draws is caught by the grid, not by the host', async () => {
    const sheet = await workbook();
    const { document, state } = trapping(sheet, 'cells');
    const onEngineError = vi.fn();
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <HostBoundary>
        <SheetGrid sheet={document} onEngineError={onEngineError} />
      </HostBoundary>,
    );
    state.armed = true;
    // Clearing a cell works, and the redraw after it reads the cells again, which traps.
    const grid = screen.getByRole('grid');
    fireEvent.mouseDown(within(grid).getByRole('gridcell', { name: 'A1' }));
    fireEvent.keyDown(grid, { key: 'Delete' });
    await act(async () => {});
    quiet.mockRestore();

    expect(state.trapped).toBe(true);
    expect(screen.getByRole('alert').textContent).toBe(ENGLISH_SHEET_GRID_LABELS.engineFailed);
    expect(screen.queryByText('host boundary')).toBeNull();
    expect(onEngineError).toHaveBeenCalledTimes(1);
    sheet.free();
  });

  test('an error that is not a trap still reaches the host', async () => {
    const sheet = await workbook();
    const broken = new Proxy(sheet, {
      get(target, property) {
        if (property === 'sheets') return () => {
          throw new Error('a host bug');
        };
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
      },
    });
    const onEngineError = vi.fn();
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <HostBoundary>
        <SheetGrid sheet={broken} onEngineError={onEngineError} />
      </HostBoundary>,
    );
    quiet.mockRestore();
    expect(screen.getByText('host boundary')).toBeTruthy();
    expect(onEngineError).not.toHaveBeenCalled();
    sheet.free();
  });
});

describe('a shared workbook after a trap', () => {
  const ada = { name: 'Ada', color: '#2563eb' };
  const bea = { name: 'Bea', color: '#15803d' };

  function sheetRoom(): CollabRoomState<SheetOperation> {
    return { kind: 'spreadsheet', baseVersionId: 'v1', baseSequence: -1, sequence: -1, seeded: true, dirty: false, operations: [] };
  }

  async function client(network: CollabNetwork<SheetOperation>, user: typeof ada, method: keyof SheetDocument) {
    const session = network.session('spreadsheet', user);
    await network.flush();
    const sheet = await createSheet({ locale: 'it' });
    const { document, state } = trapping(sheet, method);
    const onReload = vi.fn();
    const binding = new SheetCollaboration(session, document, { onReload });
    await network.flush();
    return { sheet, binding, grid: binding.document, state, onReload };
  }

  test('a trap in an edit of this client asks for a reload and sends nothing', async () => {
    const network = new CollabNetwork<SheetOperation>(sheetRoom(), { transform: transformSheetOperation });
    const a = await client(network, ada, 'fillRange');
    const b = await client(network, bea, 'fillRange');
    a.grid.setInput(0, 1, 7, 'Tavolo 3');
    await network.flush();
    a.state.armed = true;

    expect(() => a.grid.fillRange(0, CELL, DOWN)).toThrow(SheetEngineError);
    expect(a.onReload).toHaveBeenCalledTimes(1);
    expect(a.binding.failure).toBeInstanceOf(SheetEngineError);
    expect(a.binding.waiting).toBe(0);
    expect(() => a.grid.setInput(0, 0, 0, 'x')).toThrow(SheetEngineError);
    expect(() => a.grid.undo()).toThrow(SheetEngineError);

    // The others never get the edit that trapped, and their edits no longer reach the trapped copy.
    b.grid.setInput(0, 5, 5, 'Bea');
    await network.flush();
    expect(b.sheet.input(0, 2, 7)).toBe('');
    expect(b.binding.failure).toBeNull();
    expect(a.onReload).toHaveBeenCalledTimes(1);
    b.sheet.free();
    a.sheet.free();
  });

  test('a trap applying an edit of another client asks for a reload without throwing', async () => {
    const network = new CollabNetwork<SheetOperation>(sheetRoom(), { transform: transformSheetOperation });
    const a = await client(network, ada, 'setInput');
    const b = await client(network, bea, 'setInput');
    const changed = vi.fn();
    a.binding.subscribe(changed);
    a.state.armed = true;

    b.grid.setInput(0, 0, 0, 'Bea');
    await network.flush();

    expect(a.onReload).toHaveBeenCalledTimes(1);
    expect(a.binding.failure).toBeInstanceOf(SheetEngineError);
    expect(changed).toHaveBeenCalled();
    expect(b.binding.failure).toBeNull();
    b.sheet.free();
    a.sheet.free();
  });
});

test('a host that swaps the workbook at once after a trap while drawing shows the new one', async () => {
  const first = await createSheet({ locale: 'it' });
  first.setInputs(0, [[0, 0, 'uno']]);
  const second = await createSheet({ locale: 'it' });
  second.setInputs(0, [[0, 0, 'due']]);
  let armed = false;
  const cells = first.cells.bind(first);
  (first as unknown as { cells: unknown }).cells = (...args: Parameters<SheetDocument['cells']>) => {
    if (armed) trap();
    return cells(...args);
  };
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  function Host() {
    const [sheet, setSheet] = useState<SheetDocument>(first);
    return <SheetGrid sheet={sheet} onEngineError={() => setSheet(second)} />;
  }
  render(<Host />);
  armed = true;
  const grid = screen.getByRole('grid');
  fireEvent.mouseDown(within(grid).getByRole('gridcell', { name: 'A1' }));
  fireEvent.mouseUp(window);
  fireEvent.keyDown(grid, { key: 'Delete' });
  await act(async () => {});
  expect(screen.queryByRole('grid')).not.toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});
