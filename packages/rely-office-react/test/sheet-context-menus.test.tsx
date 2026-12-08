// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ITALIAN_SHEET_GRID_LABELS, SheetGrid } from '../src/index.js';
import { createSheet, type SheetDocument } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

beforeAll(loadWasm);

let sheet: SheetDocument;

beforeEach(async () => {
  sheet = await createSheet({ locale: 'en' });
  sheet.setInputs(0, [
    [0, 0, '10'],
    [1, 0, '20'],
    [2, 0, '=SUM(A1:A2)'],
    [0, 1, 'Total'],
  ]);
});

afterEach(() => sheet.free());

function mount(props: Partial<Parameters<typeof SheetGrid>[0]> = {}) {
  const view = render(<SheetGrid sheet={sheet} {...props} />);
  const grid = screen.getByRole('grid');
  const cell = (name: string) => within(grid).getByRole('gridcell', { name });
  const tab = (name: string) => screen.getByRole('tab', { name });
  return { view, grid, cell, tab };
}

const actions = (menu: HTMLElement) => [...menu.querySelectorAll('[role^="menuitem"]')].map((item) => item.getAttribute('data-action'));
const entry = (menu: HTMLElement, name: string | RegExp) => within(menu).getByRole('menuitem', { name });

function cellMenu(cell: HTMLElement): HTMLElement {
  fireEvent.mouseDown(cell);
  fireEvent.mouseUp(window);
  fireEvent.contextMenu(cell);
  return screen.getByRole('menu', { name: 'Cell actions' });
}

describe('the cell menu', () => {
  test('offers the clipboard, the cell actions and the format painter', () => {
    const { cell } = mount();
    const menu = cellMenu(cell('A1'));
    expect(actions(menu)).toEqual([
      'cut',
      'copy',
      'paste',
      'pasteValues',
      'pasteFormats',
      'insertAbove-row',
      'insertBelow-row',
      'insertLeft-column',
      'insertRight-column',
      'delete-row',
      'delete-column',
      'clearContents',
      'clearFormatting',
      'merge',
      'unmerge',
      'sortRangeAscending',
      'sortRangeDescending',
      'filter',
      'comment',
      'chart',
      'name',
      'paint',
    ]);
    // Nothing copied here and no clipboard the page may read: Paste points to Ctrl+V.
    const paste = entry(menu, 'Paste');
    expect(paste.getAttribute('aria-disabled')).toBe('true');
    expect(paste.getAttribute('aria-describedby')).toBeTruthy();
    expect(entry(menu, 'Paste formats only').getAttribute('aria-disabled')).toBe('true');
    // One cell: nothing to merge, nothing merged.
    expect(entry(menu, 'Merge cells').getAttribute('aria-disabled')).toBe('true');
    expect(entry(menu, 'Unmerge cells').getAttribute('aria-disabled')).toBe('true');
  });

  test('copies and pastes everything, the values alone or the formats alone', () => {
    const { cell } = mount();
    sheet.setStyle(0, { top: 2, left: 0, bottom: 2, right: 0 }, { bold: true });
    fireEvent.click(entry(cellMenu(cell('A3')), 'Copy'));

    fireEvent.click(entry(cellMenu(cell('C3')), 'Paste values only'));
    expect(sheet.input(0, 2, 2)).toBe('30');

    fireEvent.click(entry(cellMenu(cell('D3')), 'Paste'));
    expect(sheet.input(0, 2, 3)).toBe('=SUM(D1:D2)');
  });

  test('pastes the formats alone of cells copied here', () => {
    const { cell } = mount();
    sheet.setStyle(0, { top: 2, left: 0, bottom: 2, right: 0 }, { bold: true });
    fireEvent.click(entry(cellMenu(cell('A3')), 'Copy'));
    fireEvent.click(entry(cellMenu(cell('E1')), 'Paste formats only'));
    expect(sheet.input(0, 0, 4)).toBe('');
    const look = sheet.cells(0, { top: 0, left: 4, bottom: 0, right: 4 })[0]!;
    expect(sheet.styles()[look.style]!.font.bold).toBe(true);
  });

  test('a cut from the menu moves the cells on the paste', () => {
    const { cell } = mount();
    fireEvent.click(entry(cellMenu(cell('B1')), 'Cut'));
    fireEvent.click(entry(cellMenu(cell('C5')), 'Paste'));
    expect(sheet.input(0, 0, 1)).toBe('');
    expect(sheet.input(0, 4, 2)).toBe('Total');
  });

  test('pastes the system clipboard when the browser lets the page read it', async () => {
    const readText = vi.fn(async () => '7\t8');
    Object.defineProperty(navigator, 'clipboard', { value: { readText }, configurable: true });
    try {
      const { cell } = mount();
      const menu = cellMenu(cell('A5'));
      expect(entry(menu, 'Paste').getAttribute('aria-disabled')).toBeNull();
      await act(async () => {
        fireEvent.click(entry(menu, 'Paste'));
      });
      expect(readText).toHaveBeenCalled();
      expect(sheet.input(0, 4, 0)).toBe('7');
      expect(sheet.input(0, 4, 1)).toBe('8');
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  test('clears the formatting, sorts the range, merges and unmerges', () => {
    const { cell } = mount();
    sheet.setStyle(0, { top: 0, left: 0, bottom: 0, right: 0 }, { bold: true });
    fireEvent.click(entry(cellMenu(cell('A1')), 'Clear formatting'));
    expect(sheet.cells(0, { top: 0, left: 0, bottom: 0, right: 0 })[0]!.style).toBe(0);

    fireEvent.mouseDown(cell('A1'));
    fireEvent.mouseDown(cell('A2'), { shiftKey: true });
    fireEvent.mouseUp(window);
    fireEvent.contextMenu(cell('A2'));
    fireEvent.click(entry(screen.getByRole('menu'), 'Sort range Z to A'));
    expect([sheet.input(0, 0, 0), sheet.input(0, 1, 0)]).toEqual(['20', '10']);

    fireEvent.contextMenu(cell('A2'));
    fireEvent.click(entry(screen.getByRole('menu'), 'Merge cells'));
    expect(sheet.merges(0)).toHaveLength(1);
    fireEvent.contextMenu(cell('A1'));
    fireEvent.click(entry(screen.getByRole('menu'), 'Unmerge cells'));
    expect(sheet.merges(0)).toHaveLength(0);
  });

  test('creates and removes a filter and clears contents', () => {
    const { cell } = mount();
    fireEvent.click(entry(cellMenu(cell('B1')), 'Create a filter'));
    expect(sheet.sheets()[0]!.autoFilter).not.toBeNull();
    expect(within(cellMenu(cell('B1'))).getByRole('menuitem', { name: 'Remove the filter' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });

    fireEvent.click(entry(cellMenu(cell('C1')), 'Clear contents'));
    fireEvent.click(entry(cellMenu(cell('B1')), 'Clear contents'));
    expect(sheet.input(0, 0, 1)).toBe('');
  });

  test('opens the comments and names panels', () => {
    const { cell } = mount();
    fireEvent.click(entry(cellMenu(cell('A1')), 'Insert comment'));
    expect(screen.getByRole('complementary', { name: 'Comments' })).toBeTruthy();
    fireEvent.click(entry(cellMenu(cell('A1')), 'Define named range'));
    expect(screen.getByRole('complementary', { name: 'Names' })).toBeTruthy();
  });

  test('inserts a chart of the cells chosen', () => {
    const { cell } = mount();
    fireEvent.mouseDown(cell('A1'));
    fireEvent.mouseDown(cell('A3'), { shiftKey: true });
    fireEvent.mouseUp(window);
    fireEvent.contextMenu(cell('A2'));
    fireEvent.click(entry(screen.getByRole('menu'), 'Insert chart'));
    expect(sheet.charts(0)).toHaveLength(1);
  });

  test('names the delete key as the keyboard prints it', () => {
    const { cell } = mount({ labels: ITALIAN_SHEET_GRID_LABELS });
    fireEvent.mouseDown(cell('A1'));
    fireEvent.mouseUp(window);
    fireEvent.contextMenu(cell('A1'));
    const menu = screen.getByRole('menu');
    expect(menu.querySelector('[data-action="clearContents"] kbd')?.textContent).toBe('Canc');
    expect(menu.querySelector('[data-action="copy"] kbd')?.textContent).toBe('Ctrl+C');
  });

  test('a grid that cannot be changed offers only Copy and Select all', () => {
    const { cell, tab } = mount({ editable: false });
    const menu = cellMenu(cell('A1'));
    expect(actions(menu)).toEqual(['copy', 'selectAll']);
    fireEvent.click(entry(menu, 'Select all'));
    fireEvent.contextMenu(screen.getAllByRole('columnheader').find((header) => header.textContent === 'A')!);
    expect(actions(screen.getByRole('menu', { name: 'Column actions' }))).toEqual(['copy', 'selectAll']);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    // No tab menu without editing.
    fireEvent.contextMenu(tab('Foglio1'));
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('the row and column menus', () => {
  test('start with Cut, Copy and Paste, and the column menu creates a filter', () => {
    mount();
    const header = screen.getAllByRole('columnheader').find((element) => element.textContent === 'A')!;
    fireEvent.mouseDown(header);
    fireEvent.mouseUp(window);
    fireEvent.contextMenu(header);
    const menu = screen.getByRole('menu', { name: 'Column actions' });
    expect(actions(menu).slice(0, 3)).toEqual(['cut', 'copy', 'paste']);
    expect(actions(menu).at(-1)).toBe('filter');
    fireEvent.click(entry(menu, 'Create a filter'));
    expect(sheet.sheets()[0]!.autoFilter).not.toBeNull();

    const row = screen.getAllByRole('rowheader').find((element) => element.textContent === '2')!;
    fireEvent.mouseDown(row);
    fireEvent.mouseUp(window);
    fireEvent.contextMenu(row);
    const rows = screen.getByRole('menu', { name: 'Row actions' });
    fireEvent.click(entry(rows, 'Copy'));
    fireEvent.contextMenu(row);
    expect(entry(screen.getByRole('menu', { name: 'Row actions' }), 'Paste').getAttribute('aria-disabled')).toBeNull();
  });
});

describe('the sheet tab menu', () => {
  const tabMenu = (tab: HTMLElement) => {
    fireEvent.contextMenu(tab);
    return screen.getByRole('menu', { name: 'Sheet actions' });
  };

  test('duplicates, moves, hides, shows and colours sheets', () => {
    const { tab } = mount();
    const menu = tabMenu(tab('Foglio1'));
    expect(actions(menu)).toEqual(['rename', 'insert', 'duplicate', 'delete', 'left', 'right', 'hide', 'unhide', 'colour']);
    // One sheet: it cannot go, move or hide, and none is hidden.
    for (const name of ['Delete', 'Move left', 'Move right', 'Hide sheet', 'Unhide sheet']) {
      expect(entry(menu, name).getAttribute('aria-disabled')).toBe('true');
    }
    fireEvent.click(entry(menu, 'Duplicate'));
    expect(sheet.sheets().map((each) => each.name)).toEqual(['Foglio1', 'Copy of Foglio1']);
    expect(sheet.input(1, 2, 0)).toBe('=SUM(A1:A2)');
    expect(tab('Copy of Foglio1').getAttribute('aria-selected')).toBe('true');

    fireEvent.click(entry(tabMenu(tab('Copy of Foglio1')), 'Move left'));
    expect(sheet.sheets().map((each) => each.name)).toEqual(['Copy of Foglio1', 'Foglio1']);
    fireEvent.click(entry(tabMenu(tab('Copy of Foglio1')), 'Move right'));
    expect(sheet.sheets().map((each) => each.name)).toEqual(['Foglio1', 'Copy of Foglio1']);

    fireEvent.click(entry(tabMenu(tab('Foglio1')), 'Hide sheet'));
    expect(sheet.sheets()[0]!.hidden).toBe(true);
    expect(screen.queryByRole('tab', { name: 'Foglio1' })).toBeNull();
    const shown = tabMenu(tab('Copy of Foglio1'));
    expect(entry(shown, 'Hide sheet').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(entry(shown, 'Unhide sheet'));
    fireEvent.click(within(screen.getByRole('menu', { name: 'Unhide sheet' })).getByRole('menuitem', { name: 'Foglio1' }));
    expect(sheet.sheets()[0]!.hidden).toBe(false);

    fireEvent.click(entry(tabMenu(tab('Foglio1')), 'Tab colour'));
    const colours = screen.getByRole('menu', { name: 'Tab colour' });
    expect(within(colours).getByRole('menuitemcheckbox', { name: 'No colour' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(within(colours).getByRole('menuitemcheckbox', { name: 'Blue' }));
    expect(sheet.sheets()[0]!.tabColor).toBe('#1A73E8');
    fireEvent.click(entry(tabMenu(tab('Foglio1')), 'Tab colour'));
    expect(within(screen.getByRole('menu', { name: 'Tab colour' })).getByRole('menuitemcheckbox', { name: 'Blue' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  test('renames, inserts and deletes, and opens from the keyboard', () => {
    const { tab } = mount({ labels: ITALIAN_SHEET_GRID_LABELS });
    tab('Foglio1').focus();
    fireEvent.keyDown(tab('Foglio1'), { key: 'F10', shiftKey: true });
    const menu = screen.getByRole('menu', { name: 'Azioni sul foglio' });
    expect(document.activeElement).toBe(entry(menu, 'Rinomina'));
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(document.activeElement).toBe(tab('Foglio1'));

    fireEvent.keyDown(tab('Foglio1'), { key: 'ContextMenu' });
    fireEvent.click(entry(screen.getByRole('menu'), 'Inserisci un foglio'));
    expect(sheet.sheets().map((each) => each.name)).toEqual(['Foglio1', 'Foglio2']);

    fireEvent.contextMenu(tab('Foglio2'));
    fireEvent.click(entry(screen.getByRole('menu'), 'Rinomina'));
    const name = screen.getByRole('textbox', { name: 'Nome del foglio' });
    fireEvent.change(name, { target: { value: 'Riepilogo' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(sheet.sheets()[1]!.name).toBe('Riepilogo');

    fireEvent.contextMenu(tab('Riepilogo'));
    fireEvent.click(entry(screen.getByRole('menu'), 'Elimina'));
    expect(sheet.sheets().map((each) => each.name)).toEqual(['Foglio1']);
    // AltGr+F10 (Ctrl+Alt) is no menu key.
    fireEvent.keyDown(tab('Foglio1'), { key: 'F10', shiftKey: true, ctrlKey: true, altKey: true });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  test('keeps the focus on the tab of the sheet a keyboard action leaves active', () => {
    sheet.addSheet('Dati');
    sheet.addSheet('Note');
    const { tab } = mount();
    const fromKeyboard = (name: string, action: string) => {
      tab(name).focus();
      fireEvent.keyDown(tab(name), { key: 'F10', shiftKey: true });
      fireEvent.click(entry(screen.getByRole('menu', { name: 'Sheet actions' }), action));
    };
    const focused = () => (document.activeElement as HTMLElement).textContent;
    const names = () => sheet.sheets().map((each) => each.name);

    // The moved sheet keeps the focus, so a second move moves it again.
    fromKeyboard('Note', 'Move left');
    expect(names()).toEqual(['Foglio1', 'Note', 'Dati']);
    expect(focused()).toBe('Note');
    expect(tab('Note').getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(document.activeElement!, { key: 'F10', shiftKey: true });
    fireEvent.click(entry(screen.getByRole('menu'), 'Move left'));
    expect(names()).toEqual(['Note', 'Foglio1', 'Dati']);
    expect(focused()).toBe('Note');

    fromKeyboard('Foglio1', 'Duplicate');
    expect(focused()).toBe('Copy of Foglio1');

    // A hidden or deleted tab hands the focus to the sheet now active, not to the page.
    fromKeyboard('Copy of Foglio1', 'Hide sheet');
    expect(document.activeElement).toBe(tab(focused()!));
    expect(document.activeElement?.getAttribute('aria-selected')).toBe('true');
    fromKeyboard('Dati', 'Delete');
    expect(names()).not.toContain('Dati');
    expect(document.activeElement?.getAttribute('role')).toBe('tab');
    expect(document.activeElement?.getAttribute('aria-selected')).toBe('true');
  });

  test('names a copy so that no sheet has its name, within 31 characters', () => {
    sheet.renameSheet(0, 'A sheet with a very long name!');
    sheet.addSheet('Copy of A sheet with a very lo');
    const { tab } = mount();
    fireEvent.click(entry(tabMenu(tab('A sheet with a very long name!')), 'Duplicate'));
    const names = sheet.sheets().map((each) => each.name);
    expect(names).toHaveLength(3);
    expect(names[1]!.length).toBeLessThanOrEqual(31);
    expect(new Set(names.map((each) => each.toLowerCase())).size).toBe(3);
  });
});

describe('the chart menu', () => {
  test('edits or deletes the chart, from a right click or Shift+F10', () => {
    const chart = sheet.chartForRange(0, { top: 0, left: 0, bottom: 2, right: 0 }, 'column')!;
    sheet.addChart(0, chart, { row: 1, column: 3, offsetX: 0, offsetY: 0, width: 3_000_000, height: 2_000_000 });
    const { grid } = mount();
    const frame = document.querySelector<HTMLElement>('.rely-sheet-chart-frame')!;
    fireEvent.contextMenu(frame);
    const menu = screen.getByRole('menu', { name: 'Chart actions' });
    expect(actions(menu)).toEqual(['edit', 'delete']);
    fireEvent.click(entry(menu, 'Edit chart'));
    expect(screen.getByRole('complementary', { name: 'Charts' })).toBeTruthy();

    fireEvent.keyDown(grid, { key: 'F10', shiftKey: true });
    fireEvent.click(entry(screen.getByRole('menu', { name: 'Chart actions' }), 'Delete chart'));
    expect(sheet.charts(0)).toHaveLength(0);
  });
});
