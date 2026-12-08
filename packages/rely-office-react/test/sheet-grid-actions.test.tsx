// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { fireEvent, render, screen, within } from '@testing-library/react';
import { ITALIAN_SHEET_GRID_LABELS, SheetGrid } from '../src/index.js';
import { createSheet, type SheetDocument } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

beforeAll(loadWasm);

let sheet: SheetDocument;

beforeEach(async () => {
  sheet = await createSheet({ locale: 'it' });
  sheet.setInputs(0, [
    [0, 0, '10'],
    [1, 0, '20'],
    [2, 0, '=SOMMA(A1:A2)'],
    [0, 1, 'Totale'],
  ]);
});

afterEach(() => sheet.free());

function mount(props: Partial<Parameters<typeof SheetGrid>[0]> = {}) {
  render(<SheetGrid sheet={sheet} {...props} />);
  const grid = screen.getByRole('grid');
  const cell = (name: string) => within(grid).getByRole('gridcell', { name });
  const rowHeader = (name: string) => screen.getAllByRole('rowheader').find((element) => element.textContent === name)!;
  const columnHeader = (name: string) => screen.getAllByRole('columnheader').find((element) => element.textContent === name)!;
  return { grid, cell, rowHeader, columnHeader };
}

describe('SheetGrid row and column actions', () => {
  test('a right click on a row header opens its menu, worded for the rows chosen', () => {
    const { grid, rowHeader } = mount({ labels: ITALIAN_SHEET_GRID_LABELS });
    fireEvent.mouseDown(rowHeader('2'), { button: 2 });
    fireEvent.contextMenu(rowHeader('2'));

    const menu = screen.getByRole('menu', { name: 'Azioni sulle righe' });
    const items = within(menu).getAllByRole('menuitem');
    expect(document.activeElement).toBe(items[0]);
    // Cut, Copy and Paste first, then the rows' own actions.
    expect(items.slice(0, 3).map((item) => item.getAttribute('data-action'))).toEqual(['cut', 'copy', 'paste']);
    expect(within(menu).getByRole('menuitem', { name: 'Inserisci 1 riga sopra' })).toBeTruthy();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Inserisci 1 riga sotto' }));

    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(grid);
    expect(sheet.input(0, 3, 0)).toBe('=SOMMA(A1:A2)');

    // Two rows chosen, from their headers.
    fireEvent.mouseDown(rowHeader('1'));
    fireEvent.mouseDown(rowHeader('2'), { shiftKey: true });
    fireEvent.contextMenu(rowHeader('2'));
    expect(screen.getByRole('menuitem', { name: 'Elimina 2 righe' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Inserisci 2 righe sopra' }));
    expect(sheet.input(0, 2, 0)).toBe('10');
  });

  test('the keyboard reaches the menus: Shift+Space, Shift+F10, arrows and Escape', () => {
    const { grid, cell } = mount();
    fireEvent.mouseDown(cell('A1'));
    fireEvent.keyDown(grid, { key: 'F10', shiftKey: true });
    const cells = screen.getByRole('menu', { name: 'Cell actions' });
    fireEvent.keyDown(cells, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(grid);

    fireEvent.keyDown(grid, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(grid, { key: ' ', shiftKey: true });
    fireEvent.keyDown(grid, { key: 'ContextMenu' });
    const menu = screen.getByRole('menu', { name: 'Row actions' });
    const items = within(menu).getAllByRole('menuitem');
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[items.length - 1]);
    fireEvent.keyDown(menu, { key: 'Home' });
    expect(document.activeElement).toBe(items[0]);
    // Moving up is not possible from the first row: the arrows pass over it.
    expect(within(menu).getByRole('menuitem', { name: 'Move 2 rows up' }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Move 2 rows down' }));

    // The formula's row went up by two and its references followed the rows they read.
    expect(sheet.input(0, 0, 0)).toBe('=SOMMA(A2:A3)');
    expect(sheet.input(0, 1, 0)).toBe('10');
    expect(cell('A1').textContent).toBe('30');
    // One step of the history.
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    expect(sheet.input(0, 0, 0)).toBe('10');
  });

  test('selected row headers dragged elsewhere move the rows there', () => {
    const { rowHeader } = mount();
    fireEvent.mouseDown(rowHeader('1'));
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(rowHeader('1'));
    // Rows are 20 pixels tall: past the middle of the fourth row, the row lands below it.
    fireEvent.mouseMove(window, { clientY: 71 });
    expect(document.querySelectorAll('.rely-sheet-drop-line').length).toBeGreaterThan(0);
    fireEvent.mouseUp(window);

    // The first row lands fourth; the range that read it follows it and stays in order.
    expect([0, 1, 2, 3].map((row) => sheet.input(0, row, 0))).toEqual(['20', '=SOMMA(A1:A4)', '', '10']);
    expect(sheet.input(0, 3, 0)).toBe('10');
    expect(sheet.input(0, 0, 1)).toBe('');
    expect(sheet.input(0, 3, 1)).toBe('Totale');
  });

  test('hidden columns are marked on the headers and shown again from the marker or the menu', () => {
    const { columnHeader } = mount();
    fireEvent.mouseDown(columnHeader('B'), { button: 2 });
    fireEvent.contextMenu(columnHeader('B'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Hide column' }));

    expect(sheet.sheets()[0]!.columnWidths).toEqual([[1, 0]]);
    expect(screen.getAllByRole('columnheader').some((element) => element.textContent === 'B')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Show hidden columns' }));
    expect(sheet.sheets()[0]!.columnWidths).toEqual([]);

    // Hidden again, then shown from the menu of the column beside them.
    sheet.setColumnsHidden(0, 1, 2, true);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    fireEvent.mouseDown(columnHeader('D'), { button: 2 });
    fireEvent.contextMenu(columnHeader('D'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show hidden columns' }));
    expect(sheet.sheets()[0]!.columnWidths).toEqual([]);
  });

  test('the size panel sets the width of the chosen columns, or fits them to the data', () => {
    const { columnHeader } = mount();
    fireEvent.mouseDown(columnHeader('A'));
    fireEvent.mouseDown(columnHeader('B'), { shiftKey: true });
    fireEvent.contextMenu(columnHeader('B'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Resize 2 columns' }));

    const panel = screen.getByRole('dialog', { name: 'Resize 2 columns' });
    fireEvent.change(within(panel).getByRole('spinbutton', { name: 'Column width in pixels' }), { target: { value: '120' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'OK' }));
    const widths = sheet.sheets()[0]!.columnWidths;
    expect(widths.map(([column]) => column)).toEqual([0, 1]);
    expect(widths[0]![1]).toBe(widths[1]![1]);

    fireEvent.contextMenu(columnHeader('B'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Resize 2 columns' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Fit to data' }));
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(sheet.sheets()[0]!.columnWidths).toEqual([]);
  });

  test('a row menu freezes the rows down to the chosen one, and a column menu sorts the sheet', () => {
    sheet.setInputs(0, [
      [0, 3, 'Nome'],
      [1, 3, 'Verdi'],
      [2, 3, 'Bianchi'],
      [3, 3, 'Rossi'],
    ]);
    const { rowHeader, columnHeader } = mount();
    fireEvent.mouseDown(rowHeader('2'), { button: 2 });
    fireEvent.contextMenu(rowHeader('2'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Freeze up to row 2' }));
    expect(sheet.sheets()[0]).toMatchObject({ frozenRows: 2, frozenColumns: 0 });

    // The frozen rows stay on top; the rest is sorted by column D.
    fireEvent.mouseDown(columnHeader('D'), { button: 2 });
    fireEvent.contextMenu(columnHeader('D'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sort sheet by column D, Z to A' }));
    expect([0, 1, 2, 3].map((row) => sheet.input(0, row, 3))).toEqual(['Nome', 'Verdi', 'Rossi', 'Bianchi']);
  });

  test('the format painter puts the look of the selection on the next one, and stays on after a double click', () => {
    sheet.setStyle(0, { top: 0, left: 0, bottom: 0, right: 0 }, { bold: true, fill: 'FFFF00' });
    const { cell, grid } = mount({ labels: ITALIAN_SHEET_GRID_LABELS });
    const brush = screen.getByRole('button', { name: 'Copia formato' });
    const bold = (row: number, column: number) => {
      const found = sheet.cells(0, { top: row, left: column, bottom: row, right: column })[0];
      return found ? (sheet.styles()[found.style]?.font.bold ?? false) : false;
    };

    fireEvent.mouseDown(cell('A1'));
    fireEvent.mouseUp(window);
    fireEvent.click(brush);
    expect(brush.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('.rely-sheet-painting')).not.toBeNull();
    fireEvent.mouseDown(cell('A3'));
    fireEvent.mouseUp(window);

    expect(bold(2, 0)).toBe(true);
    expect(sheet.input(0, 2, 0)).toBe('=SOMMA(A1:A2)');
    expect(brush.getAttribute('aria-pressed')).toBe('false');

    // A double click keeps it on until Escape.
    fireEvent.mouseDown(cell('A1'));
    fireEvent.mouseUp(window);
    fireEvent.click(brush);
    fireEvent.click(brush);
    fireEvent.doubleClick(brush);
    fireEvent.mouseDown(cell('B1'));
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(cell('B2'));
    fireEvent.mouseUp(window);
    expect(bold(0, 1)).toBe(true);
    expect(brush.getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(grid, { key: 'Escape' });
    expect(brush.getAttribute('aria-pressed')).toBe('false');

    // Each application is one step of the history.
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    expect(bold(0, 1)).toBe(false);
  });
});
