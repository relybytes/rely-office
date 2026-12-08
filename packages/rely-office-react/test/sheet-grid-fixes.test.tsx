// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// SheetGrid regressions: a read-only filter menu, a pending cut after other edits, hidden rows
// and columns, tab menu actions, whole selections, the filter menu's focus and tab renaming.

import { fireEvent, render, screen, within } from '@testing-library/react';
import { SheetGrid } from '../src/index.js';
import { createSheet, type SheetDocument } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

beforeAll(loadWasm);

let sheet: SheetDocument;

beforeEach(async () => {
  sheet = await createSheet({ locale: 'en' });
  sheet.renameSheet(0, 'Sheet1');
});

afterEach(() => sheet.free());

function mount(props: Partial<Parameters<typeof SheetGrid>[0]> = {}) {
  const view = render(<SheetGrid sheet={sheet} {...props} />);
  const grid = screen.getByRole('grid');
  const cell = (name: string) => within(grid).getByRole('gridcell', { name });
  const tab = (name: string) => screen.getByRole('tab', { name });
  const nameBox = () => screen.getByRole('textbox', { name: 'Cell' }) as HTMLInputElement;
  return { view, grid, cell, tab, nameBox };
}

function clipboard() {
  const data = new Map<string, string>();
  return { setData: (type: string, value: string) => data.set(type, value), getData: (type: string) => data.get(type) ?? '' };
}

function activeTabName(): string | null {
  return screen.getAllByRole('tab').find((each) => each.getAttribute('aria-selected') === 'true')?.textContent ?? null;
}

describe('SheetGrid', () => {
  test('read-only: the filter menu must not sort the data', () => {
    sheet.setInputs(0, [
      [0, 0, 'Name'],
      [1, 0, 'a'],
      [2, 0, 'b'],
    ]);
    sheet.setAutoFilter(0, { top: 0, left: 0, bottom: 2, right: 0 });
    mount({ editable: false });

    fireEvent.click(screen.getByRole('button', { name: 'Filter column A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sort Z to A' }));

    // A grid that cannot be changed leaves the workbook as it is.
    expect(sheet.input(0, 1, 0)).toBe('a');
  });

  test('read-only: the filter menu must not filter the rows', () => {
    sheet.setInputs(0, [
      [0, 0, 'Name'],
      [1, 0, 'a'],
      [2, 0, 'b'],
    ]);
    sheet.setAutoFilter(0, { top: 0, left: 0, bottom: 2, right: 0 });
    const onChange = vi.fn();
    mount({ editable: false, onChange });

    fireEvent.click(screen.getByRole('button', { name: 'Filter column A' }));
    const dialog = screen.getByRole('dialog', { name: 'Filter column' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'a' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));

    expect(onChange).not.toHaveBeenCalled();
    expect(sheet.sheets()[0]!.autoFilter?.columns ?? []).toEqual([]);
  });

  test('cut, then move the sheet, then paste: the cut cells move, not the other sheet\'s', () => {
    sheet.setInput(0, 0, 0, 'mine');
    sheet.addSheet('Sheet2');
    sheet.setInput(1, 0, 0, 'other');
    const { grid, cell, tab } = mount();

    fireEvent.mouseDown(cell('A1'));
    const data = clipboard();
    fireEvent.cut(grid, { clipboardData: data });

    // Move Sheet1 to the right from its tab menu: it becomes the second sheet, still active.
    fireEvent.contextMenu(tab('Sheet1'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move right' }));
    expect(sheet.sheets().map((each) => each.name)).toEqual(['Sheet2', 'Sheet1']);

    fireEvent.mouseDown(screen.getByRole('gridcell', { name: 'C1' }));
    fireEvent.paste(screen.getByRole('grid'), { clipboardData: data });

    // Sheet2's A1 must be left alone; Sheet1's A1 moves to C1.
    expect(sheet.input(0, 0, 0)).toBe('other');
    expect(sheet.input(1, 0, 2)).toBe('mine');
  });

  test('cut, then insert a row above it, then paste: the cut cells move, not the ones now in their place', () => {
    sheet.setInputs(0, [
      [0, 0, 'first'],
      [1, 0, 'cut me'],
    ]);
    const { grid, cell } = mount();

    fireEvent.mouseDown(cell('A2'));
    const data = clipboard();
    fireEvent.cut(grid, { clipboardData: data });
    fireEvent.mouseDown(cell('A1'));
    fireEvent.click(screen.getByRole('button', { name: 'Insert row above' }));
    // 'first' is now in A2, 'cut me' in A3.
    expect(sheet.input(0, 1, 0)).toBe('first');

    fireEvent.mouseDown(cell('C1'));
    fireEvent.paste(grid, { clipboardData: data });

    // Either the cut is called off (Excel) or the cut cells follow their rows; never 'first'.
    expect(sheet.input(0, 0, 2)).not.toBe('first');
    expect(sheet.input(0, 1, 0)).toBe('first');
  });

  test('ArrowDown skips a hidden row', () => {
    sheet.setInputs(0, [
      [0, 0, '1'],
      [1, 0, '2'],
      [2, 0, '3'],
    ]);
    sheet.setRowsHidden(0, 1, 1, true);
    const { grid, cell, nameBox } = mount();

    fireEvent.mouseDown(cell('A1'));
    fireEvent.keyDown(grid, { key: 'ArrowDown' });

    // The active cell passes over the hidden A2.
    expect(nameBox().value).toBe('A3');
  });

  test('ArrowRight skips a hidden column', () => {
    sheet.setColumnsHidden(0, 1, 1, true);
    const { grid, cell, nameBox } = mount();

    fireEvent.mouseDown(cell('A1'));
    fireEvent.keyDown(grid, { key: 'ArrowRight' });

    expect(nameBox().value).toBe('C1');
  });

  test('hiding another sheet from its tab keeps the active sheet', () => {
    sheet.addSheet('Sheet2');
    sheet.addSheet('Sheet3');
    const { tab } = mount();
    expect(activeTabName()).toBe('Sheet1');

    fireEvent.contextMenu(tab('Sheet3'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Hide sheet' }));

    expect(activeTabName()).toBe('Sheet1');
  });

  test('deleting another sheet from its tab keeps the active sheet', () => {
    sheet.addSheet('Sheet2');
    sheet.addSheet('Sheet3');
    const { tab } = mount();
    fireEvent.click(tab('Sheet3'));
    expect(activeTabName()).toBe('Sheet3');

    fireEvent.contextMenu(tab('Sheet1'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));

    expect(sheet.sheets().map((each) => each.name)).toEqual(['Sheet2', 'Sheet3']);
    // Sheet3 stays open, now at index 1.
    expect(activeTabName()).toBe('Sheet3');
  });

  test('choosing whole columns again and again does not keep growing the grid', () => {
    const { grid, cell } = mount();
    fireEvent.mouseDown(cell('A1'));
    fireEvent.keyDown(grid, { key: ' ', ctrlKey: true });
    const first = Number(grid.getAttribute('aria-rowcount'));
    fireEvent.keyDown(grid, { key: ' ', ctrlKey: true });
    fireEvent.keyDown(grid, { key: ' ', ctrlKey: true });
    fireEvent.keyDown(grid, { key: ' ', ctrlKey: true });

    expect(Number(grid.getAttribute('aria-rowcount'))).toBe(first);
  });
  test('closing the filter menu with Escape gives the keyboard back to the grid', () => {
    sheet.setInputs(0, [
      [0, 0, 'Name'],
      [1, 0, 'a'],
    ]);
    sheet.setAutoFilter(0, { top: 0, left: 0, bottom: 1, right: 0 });
    const { grid, cell, nameBox } = mount();
    fireEvent.mouseDown(cell('A1'));

    fireEvent.click(screen.getByRole('button', { name: 'Filter column A' }));
    const search = screen.getByRole('textbox', { name: 'Search' });
    search.focus();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Filter column' })).toBeNull();

    // The grid has the keyboard again.
    expect(document.activeElement).toBe(grid);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(nameBox().value).toBe('A2');
  });

  test('a sheet name typed into its tab is kept when the focus leaves the tab', () => {
    const { tab, cell } = mount();
    fireEvent.doubleClick(tab('Sheet1'));
    const input = screen.getByRole('textbox', { name: 'Sheet name' });
    fireEvent.change(input, { target: { value: 'Budget' } });
    fireEvent.blur(input);
    fireEvent.mouseDown(cell('A1'));

    expect(sheet.sheets()[0]!.name).toBe('Budget');
  });
});
