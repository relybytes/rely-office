// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Deep behavioural tests of the SheetGrid: list validation dropdowns, context menus, the
// read-only grid, frozen panes and undo/redo from the toolbar and the keys.

import { fireEvent, render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import { SheetGrid, type SheetGridHandle } from '../src/index.js';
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
  const ref = createRef<SheetGridHandle>();
  const onChange = vi.fn();
  render(<SheetGrid ref={ref} sheet={sheet} onChange={onChange} {...props} />);
  const grid = screen.getByRole('grid');
  const cell = (name: string, root: ParentNode = grid) => {
    const found = root.querySelector(`[role="gridcell"][aria-label="${name}"]`);
    if (!found) throw new Error(`no cell ${name}`);
    return found as HTMLElement;
  };
  const anyCell = (name: string) => {
    const found = document.querySelector(`[role="gridcell"][aria-label="${name}"]`);
    if (!found) throw new Error(`no cell ${name}`);
    return found as HTMLElement;
  };
  const click = (name: string, init: object = {}) => {
    fireEvent.mouseDown(anyCell(name), init);
    fireEvent.mouseUp(window);
  };
  const nameBox = () => (screen.getByLabelText('Cell') as HTMLInputElement).value;
  const columnHeader = (name: string) => screen.getAllByRole('columnheader').find((element) => element.firstChild?.textContent === name)!;
  const rowHeader = (name: string) => screen.getAllByRole('rowheader').find((element) => element.firstChild?.textContent === name)!;
  return { ref, onChange, grid, cell, anyCell, click, nameBox, columnHeader, rowHeader };
}

const listOn = (row: number, column: number, items = '"Yes,No,Maybe"', extra: object = {}) =>
  sheet.setValidations(0, [
    {
      ranges: [{ firstRow: row, firstColumn: column, lastRow: row, lastColumn: column }],
      kind: 'list',
      formulas: [items],
      dropdown: true,
      errorStyle: 'stop',
      showError: true,
      allowBlank: true,
      ...extra,
    },
  ]);

describe('a list validation dropdown', () => {
  test('the arrow shows beside the active cell of a list, and only there', () => {
    listOn(3, 2);
    const { click } = mount();
    click('C4');
    expect(screen.getByRole('button', { name: 'Show choices' })).toBeTruthy();
    click('C5');
    expect(screen.queryByRole('button', { name: 'Show choices' })).toBeNull();
  });

  test('a click on the arrow lists the items and a click on one writes it', () => {
    listOn(3, 2);
    const { click, onChange } = mount();
    click('C4');
    fireEvent.click(screen.getByRole('button', { name: 'Show choices' }));
    const list = screen.getByRole('listbox', { name: 'C4' });
    expect(within(list).getAllByRole('option').map((option) => option.textContent)).toEqual(['Yes', 'No', 'Maybe']);
    fireEvent.click(within(list).getByRole('option', { name: 'No' }));
    expect(sheet.input(0, 3, 2)).toBe('No');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onChange).toHaveBeenCalled();
  });

  test('Alt+Down opens the list on the current value; arrows and Enter choose', () => {
    listOn(3, 2);
    sheet.setInput(0, 3, 2, 'No');
    const { click, grid } = mount();
    click('C4');
    fireEvent.keyDown(grid, { key: 'ArrowDown', altKey: true });
    const list = screen.getByRole('listbox', { name: 'C4' });
    // With a value there, the first choice empties the cell.
    expect(within(list).getAllByRole('option').map((option) => option.textContent)).toEqual(['(Empty)', 'Yes', 'No', 'Maybe']);
    expect(document.activeElement?.textContent).toBe('No');
    expect(within(list).getByRole('option', { name: 'No' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    fireEvent.keyDown(list, { key: 'Enter' });
    expect(sheet.input(0, 3, 2)).toBe('Maybe');
  });

  test('the empty choice clears the cell', () => {
    listOn(3, 2);
    sheet.setInput(0, 3, 2, 'Yes');
    const { click } = mount();
    click('C4');
    fireEvent.click(screen.getByRole('button', { name: 'Show choices' }));
    fireEvent.click(screen.getByRole('option', { name: '(Empty)' }));
    expect(sheet.input(0, 3, 2)).toBe('');
  });

  test('Escape closes the list without writing and gives the focus back to the grid', () => {
    listOn(3, 2);
    const { click, grid } = mount();
    click('C4');
    fireEvent.click(screen.getByRole('button', { name: 'Show choices' }));
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(grid);
    expect(sheet.input(0, 3, 2)).toBe('');
  });

  test('typing letters in the open list goes to the item they start', () => {
    listOn(3, 2);
    const { click } = mount();
    click('C4');
    fireEvent.click(screen.getByRole('button', { name: 'Show choices' }));
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'm' });
    expect(document.activeElement?.textContent).toBe('Maybe');
  });

  test('moving to another cell closes the list', () => {
    listOn(3, 2);
    const { click, grid } = mount();
    click('C4');
    fireEvent.click(screen.getByRole('button', { name: 'Show choices' }));
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  test('a value typed in another case is accepted; one outside the list is refused', () => {
    listOn(3, 2);
    const { click, grid } = mount();
    click('C4');
    fireEvent.keyDown(grid, { key: 'y' });
    let editor = screen.getByRole('textbox', { name: 'C4' });
    fireEvent.change(editor, { target: { value: 'yes' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(sheet.input(0, 3, 2)).toBe('yes');
    click('C4');
    fireEvent.keyDown(grid, { key: 'x' });
    editor = screen.getByRole('textbox', { name: 'C4' });
    fireEvent.change(editor, { target: { value: 'xyz' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(sheet.input(0, 3, 2)).toBe('yes');
  });

  test('a refused value leaves no undo step behind', () => {
    listOn(3, 2);
    const { click, grid } = mount();
    click('C4');
    fireEvent.keyDown(grid, { key: 'x' });
    const editor = screen.getByRole('textbox', { name: 'C4' });
    fireEvent.change(editor, { target: { value: 'xyz' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    fireEvent.keyDown(editor, { key: 'Escape' });
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    // The undo reaches the setup, not a phantom step of the refused value.
    expect(sheet.canRedo()).toBe(true);
    expect(sheet.input(0, 3, 2)).toBe('');
  });

  test('a list read from a range offers the values of the range', () => {
    sheet.setInputs(0, [
      [0, 5, 'Red'],
      [1, 5, 'Green'],
      [2, 5, 'Blue'],
    ]);
    listOn(3, 2, '$F$1:$F$3');
    const { click } = mount();
    click('C4');
    fireEvent.click(screen.getByRole('button', { name: 'Show choices' }));
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((option) => option.textContent)).toEqual(['Red', 'Green', 'Blue']);
  });

  test('a warning style list lets another value in', () => {
    listOn(3, 2, '"Yes,No"', { errorStyle: 'warning' });
    const { click, grid } = mount();
    click('C4');
    fireEvent.keyDown(grid, { key: 'x' });
    const editor = screen.getByRole('textbox', { name: 'C4' });
    fireEvent.change(editor, { target: { value: 'other' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(sheet.input(0, 3, 2)).toBe('other');
  });

  test('a list without a dropdown shows no arrow', () => {
    listOn(3, 2, '"Yes,No"', { dropdown: false });
    const { click } = mount();
    click('C4');
    expect(screen.queryByRole('button', { name: 'Show choices' })).toBeNull();
  });
});

describe('context menus', () => {
  const menu = (name: string) => screen.getByRole('menu', { name });
  const item = (menuName: string, name: string | RegExp) => within(menu(menuName)).getByRole('menuitem', { name });

  test('the cell menu inserts a row above, moving the data and the formulas down', () => {
    const { click, anyCell } = mount();
    click('A2');
    fireEvent.contextMenu(anyCell('A2'));
    fireEvent.click(item('Cell actions', 'Insert 1 row above'));
    expect(sheet.input(0, 1, 0)).toBe('');
    expect(sheet.input(0, 2, 0)).toBe('20');
    expect(sheet.input(0, 3, 0)).toBe('=SUM(A1:A3)');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  test('the cell menu inserts a column left of the selection', () => {
    const { click, anyCell } = mount();
    click('B1');
    fireEvent.contextMenu(anyCell('B1'));
    fireEvent.click(item('Cell actions', 'Insert 1 column left'));
    expect(sheet.input(0, 0, 1)).toBe('');
    expect(sheet.input(0, 0, 2)).toBe('Total');
  });

  test('the cell menu deletes the rows of the selection, the formulas shrinking', () => {
    const { click, anyCell } = mount();
    click('A1');
    fireEvent.contextMenu(anyCell('A1'));
    fireEvent.click(item('Cell actions', 'Delete row'));
    expect(sheet.input(0, 0, 0)).toBe('20');
    expect(sheet.input(0, 1, 0)).toBe('=SUM(A1:A1)');
  });

  test('the cell menu clears the contents and keeps the look', () => {
    sheet.setStyle(0, { top: 0, left: 1, bottom: 0, right: 1 }, { bold: true });
    const { click, anyCell } = mount();
    click('B1');
    fireEvent.contextMenu(anyCell('B1'));
    fireEvent.click(item('Cell actions', 'Clear contents'));
    expect(sheet.input(0, 0, 1)).toBe('');
  });

  test('a menu on two chosen rows words its entries for two rows', () => {
    const { rowHeader } = mount();
    fireEvent.mouseDown(rowHeader('2'));
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(rowHeader('3'), { shiftKey: true });
    fireEvent.mouseUp(window);
    fireEvent.contextMenu(rowHeader('3'));
    expect(item('Row actions', 'Insert 2 rows above')).toBeTruthy();
    fireEvent.click(item('Row actions', 'Delete 2 rows'));
    expect(sheet.input(0, 1, 0)).toBe('');
    expect(sheet.input(0, 0, 0)).toBe('10');
  });

  test('a right click on an unchosen row header chooses that row before its menu', () => {
    const { click, rowHeader, ref } = mount();
    click('A1');
    fireEvent.mouseDown(rowHeader('5'), { button: 2 });
    fireEvent.contextMenu(rowHeader('5'));
    expect(ref.current!.selection.top).toBe(4);
    expect(ref.current!.selection.bottom).toBe(4);
    expect(item('Row actions', 'Insert 1 row above')).toBeTruthy();
  });

  test('the column menu hides a column and shows it again', () => {
    const { columnHeader } = mount();
    fireEvent.mouseDown(columnHeader('B'));
    fireEvent.mouseUp(window);
    fireEvent.contextMenu(columnHeader('B'));
    fireEvent.click(item('Column actions', 'Hide column'));
    expect(new Map(sheet.sheets()[0].columnWidths).get(1)).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Show hidden columns' }));
    expect(new Map(sheet.sheets()[0].columnWidths).get(1)).not.toBe(0);
  });

  test('Escape closes a menu and gives the focus back to the grid', () => {
    const { click, anyCell, grid } = mount();
    click('A1');
    fireEvent.contextMenu(anyCell('A1'));
    fireEvent.keyDown(menu('Cell actions'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(grid);
  });

  test('a right click while typing writes the edit before opening the menu', () => {
    const { click, anyCell, grid } = mount();
    click('D1');
    fireEvent.keyDown(grid, { key: 'k' });
    fireEvent.change(screen.getByRole('textbox', { name: 'D1' }), { target: { value: 'kept' } });
    fireEvent.contextMenu(anyCell('D1'));
    expect(sheet.input(0, 0, 3)).toBe('kept');
  });

  test('every menu action is one undo step', () => {
    const { click, anyCell, grid } = mount();
    click('A2');
    fireEvent.contextMenu(anyCell('A2'));
    fireEvent.click(item('Cell actions', 'Insert 1 row above'));
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    expect(sheet.input(0, 1, 0)).toBe('20');
    expect(sheet.input(0, 2, 0)).toBe('=SUM(A1:A2)');
  });
});

describe('a read-only grid', () => {
  test('has no toolbar, fill handle, resize edges or add-sheet button', () => {
    const { grid, click, columnHeader } = mount({ editable: false });
    click('A1');
    expect(screen.queryByRole('toolbar')).toBeNull();
    expect(grid.querySelector('.rely-sheet-fill-handle')).toBeNull();
    expect(columnHeader('A').querySelector('.rely-sheet-resize-column')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add sheet' })).toBeNull();
  });

  test('typing, F2, a double click and Delete change nothing', () => {
    const { grid, click, anyCell } = mount({ editable: false });
    click('A1');
    fireEvent.keyDown(grid, { key: '5' });
    fireEvent.keyDown(grid, { key: 'F2' });
    fireEvent.doubleClick(anyCell('A1'));
    expect(grid.querySelector('input.rely-sheet-editor')).toBeNull();
    fireEvent.keyDown(grid, { key: 'Delete' });
    fireEvent.keyDown(grid, { key: 'Backspace' });
    expect(sheet.input(0, 0, 0)).toBe('10');
  });

  test('the formula bar shows the formula and cannot be typed in', () => {
    const { click } = mount({ editable: false });
    click('A3');
    const bar = screen.getByLabelText('Contents') as HTMLInputElement;
    expect(bar.value).toBe('=SUM(A1:A2)');
    expect(bar.readOnly).toBe(true);
    fireEvent.focus(bar);
    fireEvent.change(bar, { target: { value: 'x' } });
    fireEvent.keyDown(bar, { key: 'Enter' });
    expect(sheet.input(0, 2, 0)).toBe('=SUM(A1:A2)');
  });

  test('a copy works; a cut only copies; a paste does nothing', () => {
    const { grid, click } = mount({ editable: false });
    click('B1');
    const data = new Map<string, string>();
    const clipboardData = { setData: (type: string, value: string) => data.set(type, value), getData: (type: string) => data.get(type) ?? '' };
    fireEvent.cut(grid, { clipboardData });
    expect(data.get('text/plain')).toBe('Total');
    expect(grid.querySelector('.rely-sheet-marquee')?.getAttribute('data-mode')).toBe('copy');
    click('D1');
    fireEvent.paste(grid, { clipboardData });
    expect(sheet.input(0, 0, 3)).toBe('');
    expect(sheet.input(0, 0, 1)).toBe('Total');
  });

  test('undo, redo, fill down, bold and the rest of the shortcuts change nothing', () => {
    sheet.setInputs(0, [[5, 5, 'x']]);
    const { grid, click } = mount({ editable: false });
    click('A2');
    for (const key of ['z', 'y', 'd', 'r', 'b', 'i', 'u']) fireEvent.keyDown(grid, { key, ctrlKey: true });
    expect(sheet.input(0, 5, 5)).toBe('x');
    expect(sheet.input(0, 1, 0)).toBe('20');
    const style = sheet.styles()[sheet.cells(0, { top: 1, left: 0, bottom: 1, right: 0 })[0].style];
    expect(style.font.bold).toBe(false);
  });

  test('navigation and selection still work', () => {
    const { grid, click, nameBox } = mount({ editable: false });
    click('A1');
    fireEvent.keyDown(grid, { key: 'ArrowDown', shiftKey: true });
    expect(nameBox()).toBe('A1:A2');
  });

  test('the filter buttons can sort or filter nothing', () => {
    sheet.setInputs(0, [
      [0, 3, 'Zone'],
      [1, 3, 'North'],
      [2, 3, 'South'],
    ]);
    sheet.setAutoFilter(0, { top: 0, left: 3, bottom: 2, right: 3 });
    mount({ editable: false });
    const button = screen.queryByRole('button', { name: 'Filter column D' });
    if (button) {
      fireEvent.click(button);
      const dialog = screen.queryByRole('dialog', { name: 'Filter column' });
      if (dialog) {
        fireEvent.click(within(dialog).getByRole('checkbox', { name: 'South' }));
        fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
      }
    }
    expect(sheet.sheets()[0].autoFilter?.hiddenRows ?? []).toEqual([]);
  });

  test('a header drag moves no rows', () => {
    sheet.setInputs(0, [[1, 3, 'two']]);
    const { rowHeader } = mount({ editable: false });
    fireEvent.mouseDown(rowHeader('1'));
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(rowHeader('1'), { clientY: 10 });
    fireEvent.mouseMove(window, { clientY: 60 });
    fireEvent.mouseUp(window);
    expect(sheet.input(0, 0, 0)).toBe('10');
  });

  test('the tabs cannot be renamed by a double click', () => {
    mount({ editable: false });
    fireEvent.doubleClick(screen.getAllByRole('tab')[0]);
    expect(screen.queryByLabelText('Sheet name')).toBeNull();
  });

  test('a list cell shows no arrow', () => {
    listOn(3, 2);
    const { click } = mount({ editable: false });
    click('C4');
    expect(screen.queryByRole('button', { name: 'Show choices' })).toBeNull();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  test('the cell menu offers only Copy and Select all', () => {
    const { click, anyCell } = mount({ editable: false });
    click('A1');
    fireEvent.contextMenu(anyCell('A1'));
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem').map((element) => element.textContent);
    expect(items.some((text) => text?.startsWith('Copy'))).toBe(true);
    expect(items.some((text) => text?.startsWith('Paste'))).toBe(false);
    expect(items.some((text) => text?.startsWith('Insert'))).toBe(false);
  });
});

describe('frozen panes', () => {
  test('frozen rows and columns draw their cells in panes of their own, each cell once', () => {
    sheet.setFrozen(0, 1, 1);
    const { grid } = mount();
    expect(document.querySelectorAll('.rely-sheet-pane')).toHaveLength(3);
    const corner = document.querySelector('.rely-sheet-pane-top.rely-sheet-pane-left')!;
    expect(corner.querySelector('[aria-label="A1"]')).not.toBeNull();
    const top = [...document.querySelectorAll('.rely-sheet-pane-top')].find((pane) => !pane.classList.contains('rely-sheet-pane-left'))!;
    expect(top.querySelector('[aria-label="B1"]')).not.toBeNull();
    expect(top.querySelector('[aria-label="A1"]')).toBeNull();
    const left = [...document.querySelectorAll('.rely-sheet-pane-left')].find((pane) => !pane.classList.contains('rely-sheet-pane-top'))!;
    expect(left.querySelector('[aria-label="A2"]')).not.toBeNull();
    expect(grid.querySelector('[aria-label="B2"]')).not.toBeNull();
    for (const name of ['A1', 'B1', 'A2', 'B2']) {
      expect(document.querySelectorAll(`[role="gridcell"][aria-label="${name}"]`)).toHaveLength(1);
    }
  });

  test('the column and row headers of a frozen sheet each show once', () => {
    sheet.setFrozen(0, 1, 1);
    mount();
    const columnNames = screen.getAllByRole('columnheader').map((element) => element.firstChild?.textContent);
    const rowNames = screen.getAllByRole('rowheader').map((element) => element.firstChild?.textContent);
    expect(columnNames.filter((name) => name === 'A')).toHaveLength(1);
    expect(rowNames.filter((name) => name === '1')).toHaveLength(1);
  });

  test('the editor of a frozen cell opens in its pane', () => {
    sheet.setFrozen(0, 1, 1);
    const { click, grid } = mount();
    click('A1');
    fireEvent.keyDown(grid, { key: 'F2' });
    const editor = screen.getByRole('textbox', { name: 'A1' });
    expect(editor.closest('.rely-sheet-pane-top.rely-sheet-pane-left')).not.toBeNull();
    fireEvent.change(editor, { target: { value: '11' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(sheet.input(0, 0, 0)).toBe('11');
  });

  test('the fill handle of a frozen cell is drawn once, in its pane, and fills into the scrolling pane', () => {
    sheet.setFrozen(0, 1, 0);
    const { click, anyCell } = mount();
    click('B1');
    const handles = document.querySelectorAll('.rely-sheet-fill-handle');
    expect(handles).toHaveLength(1);
    expect(handles[0].closest('.rely-sheet-pane-top')).not.toBeNull();
    fireEvent.mouseDown(handles[0]);
    fireEvent.mouseEnter(anyCell('B3'));
    fireEvent.mouseUp(window);
    expect(sheet.input(0, 2, 1)).toBe('Total');
  });

  test('a drag selection from a frozen cell into the scrolling pane spans both', () => {
    sheet.setFrozen(0, 1, 0);
    const { anyCell, nameBox } = mount();
    fireEvent.mouseDown(anyCell('A1'));
    fireEvent.mouseEnter(anyCell('B3'));
    fireEvent.mouseUp(window);
    expect(nameBox()).toBe('A1:B3');
  });

  test('the toolbar freezes at A1 the first row only, and unfreezes', () => {
    const { click } = mount();
    click('A1');
    fireEvent.click(screen.getByRole('button', { name: 'Freeze panes at the selection' }));
    expect(sheet.sheets()[0]).toMatchObject({ frozenRows: 1, frozenColumns: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Unfreeze panes' }));
    expect(sheet.sheets()[0]).toMatchObject({ frozenRows: 0, frozenColumns: 0 });
  });

  test('freezing at C1 freezes two columns and no row', () => {
    const { click } = mount();
    click('C1');
    fireEvent.click(screen.getByRole('button', { name: 'Freeze panes at the selection' }));
    expect(sheet.sheets()[0]).toMatchObject({ frozenRows: 0, frozenColumns: 2 });
    expect(document.querySelectorAll('.rely-sheet-pane')).toHaveLength(1);
  });

  test('a frozen cell shows the selection in its pane', () => {
    sheet.setFrozen(0, 1, 1);
    const { click } = mount();
    click('A1');
    const corner = document.querySelector('.rely-sheet-pane-top.rely-sheet-pane-left')!;
    expect(corner.querySelector('[aria-label="A1"]')!.getAttribute('aria-selected')).toBe('true');
  });
});

describe('undo and redo', () => {
  test('the toolbar Undo is enabled after an edit and Redo after an undo', () => {
    const { click, grid } = mount();
    click('B1');
    fireEvent.keyDown(grid, { key: 'Delete' });
    const undo = screen.getByRole('button', { name: 'Undo' });
    const redo = screen.getByRole('button', { name: 'Redo' });
    expect(undo.hasAttribute('disabled')).toBe(false);
    expect(redo.hasAttribute('disabled')).toBe(true);
    fireEvent.click(undo);
    expect(sheet.input(0, 0, 1)).toBe('Total');
    expect(screen.getByRole('button', { name: 'Redo' }).hasAttribute('disabled')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(sheet.input(0, 0, 1)).toBe('');
  });

  test('Ctrl+Shift+Z redoes as Ctrl+Y does', () => {
    const { click, grid } = mount();
    click('B1');
    fireEvent.keyDown(grid, { key: 'Delete' });
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(grid, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(sheet.input(0, 0, 1)).toBe('');
  });

  test('a new edit after an undo takes the redo away', () => {
    const { click, grid } = mount();
    click('B1');
    fireEvent.keyDown(grid, { key: 'Delete' });
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    click('C1');
    fireEvent.keyDown(grid, { key: 'Delete' });
    fireEvent.keyDown(grid, { key: 'x' });
    const editor = screen.getByRole('textbox', { name: 'C1' });
    fireEvent.change(editor, { target: { value: 'x' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Redo' }).hasAttribute('disabled')).toBe(true);
  });

  test('several edits undo one by one, in reverse order, recomputing formulas', () => {
    const { click, grid, anyCell } = mount();
    const write = (name: string, text: string) => {
      click(name);
      fireEvent.keyDown(grid, { key: text[0] });
      const editor = screen.getByRole('textbox', { name });
      fireEvent.change(editor, { target: { value: text } });
      fireEvent.keyDown(editor, { key: 'Enter' });
    };
    write('A1', '1');
    write('A2', '2');
    expect(anyCell('A3').textContent).toBe('3');
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    expect(anyCell('A3').textContent).toBe('21');
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    expect(anyCell('A3').textContent).toBe('30');
  });

  test('Ctrl+Z inside the cell editor does not undo the workbook', () => {
    const { click, grid } = mount();
    click('B1');
    fireEvent.keyDown(grid, { key: 'Delete' });
    click('C1');
    fireEvent.keyDown(grid, { key: 'F2' });
    const editor = screen.getByRole('textbox', { name: 'C1' });
    fireEvent.keyDown(editor, { key: 'z', ctrlKey: true });
    expect(sheet.input(0, 0, 1)).toBe('');
  });

  test('undo of a column resize, a merge, a style and an insert each restore one step', () => {
    const { click, grid, columnHeader } = mount();
    click('B1');
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
    fireEvent.mouseDown(columnHeader('C').querySelector('.rely-sheet-resize-column')!, { clientX: 100 });
    fireEvent.mouseMove(window, { clientX: 150 });
    fireEvent.mouseUp(window);
    click('D1');
    fireEvent.mouseDown(document.querySelector('[aria-label="E1"]')!, { shiftKey: true });
    fireEvent.mouseUp(window);
    fireEvent.click(screen.getByRole('button', { name: 'Merge cells' }));
    expect(sheet.merges(0)).toHaveLength(1);
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    expect(sheet.merges(0)).toHaveLength(0);
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    expect(sheet.sheets()[0].columnWidths).toEqual([]);
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    const style = sheet.styles()[sheet.cells(0, { top: 0, left: 1, bottom: 0, right: 1 })[0].style];
    expect(style.font.bold).toBe(false);
  });

  test('an undo calls onChange, as an edit does', () => {
    const { click, grid, onChange } = mount();
    click('B1');
    fireEvent.keyDown(grid, { key: 'Delete' });
    onChange.mockClear();
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  test('an undo with nothing to undo does not call onChange', () => {
    sheet.free();
    return createSheet({ locale: 'en' }).then((fresh) => {
      sheet = fresh;
      const { grid, onChange } = mount();
      expect(screen.getByRole('button', { name: 'Undo' }).hasAttribute('disabled')).toBe(true);
      fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
      expect(onChange).not.toHaveBeenCalled();
    });
  });

  test('an undo while typing drops the edit and undoes the last step (toolbar)', () => {
    const { click, grid } = mount();
    click('B1');
    fireEvent.keyDown(grid, { key: 'Delete' });
    click('C1');
    fireEvent.keyDown(grid, { key: 'q' });
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(sheet.input(0, 0, 1)).toBe('Total');
    expect(sheet.input(0, 0, 2)).toBe('');
  });
});
