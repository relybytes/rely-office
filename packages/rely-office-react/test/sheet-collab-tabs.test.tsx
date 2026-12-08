// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// SheetGrid in a shared workbook: the open sheet stays open when another client changes the tabs.

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { CollabRoomState } from '../src/collab/room.js';
import { SheetCollaboration } from '../src/collab/sheet-collab.js';
import { transformSheetOperation, type SheetOperation } from '../src/collab/sheet-operations.js';
import { SheetGrid } from '../src/index.js';
import { createSheet } from '../src/runtime/index.js';
import { CollabNetwork } from './collab-network.js';
import { loadWasm } from './wasm.js';

beforeAll(loadWasm);

const ada = { name: 'Ada', color: '#2563eb' };
const bea = { name: 'Bea', color: '#15803d' };

function sheetRoom(): CollabRoomState<SheetOperation> {
  return { kind: 'spreadsheet', baseVersionId: 'v1', baseSequence: -1, sequence: -1, seeded: true, dirty: false, operations: [] };
}

async function client(network: CollabNetwork<SheetOperation>, user: typeof ada) {
  const session = network.session('spreadsheet', user);
  await network.flush();
  const sheet = await createSheet({ locale: 'en' });
  const binding = new SheetCollaboration(session, sheet);
  await network.flush();
  return { sheet, binding, grid: binding.document };
}

function activeTabName(): string | null {
  return screen.getAllByRole('tab').find((each) => each.getAttribute('aria-selected') === 'true')?.textContent ?? null;
}

describe('SheetGrid in a shared workbook', () => {
  test('a sheet another client inserts or moves before the open one keeps the open sheet open', async () => {
    const network = new CollabNetwork<SheetOperation>(sheetRoom(), { transform: transformSheetOperation });
    const a = await client(network, ada);
    const b = await client(network, bea);
    a.grid.renameSheet(0, 'One');
    a.grid.addSheet('Two');
    await network.flush();

    render(<SheetGrid sheet={a.grid} collaboration={a.binding} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Two' }));
    expect(activeTabName()).toBe('Two');

    // Bea duplicates One: the copy lands at index 1, where Two was.
    await act(async () => {
      b.grid.duplicateSheet(0, 'Copy of One');
      await network.flush();
    });
    expect(a.sheet.sheets().map((each) => each.name)).toEqual(['One', 'Copy of One', 'Two']);

    // Ada stays on Two, and what she types goes there, not into Bea's copy.
    expect(activeTabName()).toBe('Two');
    const grid = screen.getByRole('grid');
    fireEvent.mouseDown(within(grid).getByRole('gridcell', { name: 'A1' }));
    fireEvent.keyDown(grid, { key: 'x' });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'A1' }), { key: 'Enter' });
    expect(a.sheet.input(2, 0, 0)).toBe('x');
  });

  test('a sheet another client removes before the open one keeps the open sheet open', async () => {
    const network = new CollabNetwork<SheetOperation>(sheetRoom(), { transform: transformSheetOperation });
    const a = await client(network, ada);
    const b = await client(network, bea);
    a.grid.renameSheet(0, 'One');
    a.grid.addSheet('Two');
    a.grid.addSheet('Three');
    await network.flush();

    render(<SheetGrid sheet={a.grid} collaboration={a.binding} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Three' }));
    await act(async () => {
      b.grid.removeSheet(0);
      await network.flush();
    });
    expect(a.sheet.sheets().map((each) => each.name)).toEqual(['Two', 'Three']);
    expect(activeTabName()).toBe('Three');
  });
});
