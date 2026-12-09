// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// The SheetGrid measured against Excel: clipboard, typing and pointing in formulas, moving
// through ranges and merges, the name box, the headers, frozen panes, the fill handle driven by
// a pointer, text running on over empty cells and the grid's messages and menus.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import { ITALIAN_SHEET_GRID_LABELS, SheetGrid, type SheetGridHandle } from '../src/index.js';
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
  render(<SheetGrid ref={ref} sheet={sheet} {...props} />);
  const grid = screen.getByRole('grid');
  const cell = (name: string) => {
    const found = document.querySelector(`[role="gridcell"][aria-label="${name}"]`);
    if (!found) throw new Error(`no cell ${name}`);
    return found as HTMLElement;
  };
  const click = (name: string, init: object = {}) => {
    fireEvent.mouseDown(cell(name), init);
    fireEvent.mouseUp(window);
  };
  const choose = (from: string, to: string) => {
    fireEvent.mouseDown(cell(from));
    fireEvent.mouseEnter(cell(to));
    fireEvent.mouseUp(window);
  };
  const nameBox = () => screen.getByLabelText('Cell') as HTMLInputElement;
  const bar = () => screen.getByLabelText('Contents') as HTMLInputElement;
  const editor = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;
  /** Type into the active cell as a user does: the first key opens the editor, the rest change it. */
  const typeInto = (name: string, text: string, finish: string | null = 'Enter', init: object = {}) => {
    fireEvent.keyDown(grid, { key: text[0] });
    const input = editor(name);
    fireEvent.change(input, { target: { value: text, selectionStart: text.length } });
    if (finish) fireEvent.keyDown(input, { key: finish, ...init });
    return input;
  };
  const columnHeader = (name: string) => screen.getAllByRole('columnheader').find((element) => element.firstChild?.textContent === name)!;
  const rowHeader = (name: string) => screen.getAllByRole('rowheader').find((element) => element.firstChild?.textContent === name)!;
  return { ref, grid, cell, click, choose, nameBox, bar, editor, typeInto, columnHeader, rowHeader };
}

/** A clipboard as a copy event carries it. */
function clipboard(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    clipboardData: {
      setData: (type: string, value: string) => data.set(type, value),
      getData: (type: string) => data.get(type) ?? '',
      types: [...data.keys()],
      files: [],
    },
  };
}

const inputs = (top: number, left: number, bottom: number, right: number) => {
  const out: string[] = [];
  for (let row = top; row <= bottom; row += 1) for (let column = left; column <= right; column += 1) out.push(sheet.input(0, row, column));
  return out;
};

describe('the clipboard', () => {
  test('a copy of filtered rows leaves out the rows the filter hides', () => {
    sheet.setInputs(0, [
      [0, 3, 'Zone'],
      [1, 3, 'North'],
      [2, 3, 'South'],
      [3, 3, 'North'],
    ]);
    sheet.setAutoFilter(0, { top: 0, left: 3, bottom: 3, right: 3 });
    sheet.setFilterColumn(0, 0, ['North']);
    const { choose, click, grid } = mount();
    choose('D1', 'D4');
    const { data, clipboardData } = clipboard();
    fireEvent.copy(grid, { clipboardData });
    expect(data.get('text/plain')).toBe('Zone\nNorth\nNorth');
    // Pasted in the workbook, the rows it took land one under another.
    click('F1');
    fireEvent.paste(grid, { clipboardData });
    expect(inputs(0, 5, 3, 5)).toEqual(['Zone', 'North', 'North', '']);
  });

  test('a paste of nothing changes nothing', () => {
    const { click, grid } = mount();
    click('B1');
    fireEvent.paste(grid, { clipboardData: clipboard({}).clipboardData });
    expect(sheet.input(0, 0, 1)).toBe('Total');
  });

  test('a paste of an HTML table alone (no plain text) pastes its cells', () => {
    const html = '<table><tr><td>a</td><td>1</td></tr><tr><td>b</td><td>2</td></tr></table>';
    const { click, grid } = mount();
    click('D1');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/html': html }).clipboardData });
    expect(inputs(0, 3, 1, 4)).toEqual(['a', '1', 'b', '2']);
  });

  test('a paste lands at the top-left of a range chosen from the bottom-right', () => {
    const { choose, grid } = mount();
    choose('E4', 'D3');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/plain': 'p' }).clipboardData });
    expect(sheet.input(0, 2, 3)).toBe('p');
    expect(sheet.input(0, 3, 4)).toBe('');
  });

  test('after a paste the pasted block is chosen', () => {
    const { click, grid, ref } = mount();
    click('D1');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/plain': '1\t2\n3\t4' }).clipboardData });
    expect(ref.current!.selection).toEqual({ top: 0, left: 3, bottom: 1, right: 4 });
  });

  test('one copied cell pasted on a range fills every cell of the range', () => {
    const { click, choose, grid, ref } = mount();
    click('B1');
    const { clipboardData } = clipboard();
    fireEvent.copy(grid, { clipboardData });
    choose('D1', 'D3');
    fireEvent.paste(grid, { clipboardData });
    expect(inputs(0, 3, 2, 3)).toEqual(['Total', 'Total', 'Total']);
    expect(ref.current!.selection).toEqual({ top: 0, left: 3, bottom: 2, right: 3 });
  });

  test('a copied formula repeated over a range moves its references in each cell', () => {
    const { click, choose, grid } = mount();
    click('A3');
    const { clipboardData } = clipboard();
    fireEvent.copy(grid, { clipboardData });
    choose('B3', 'C3');
    fireEvent.paste(grid, { clipboardData });
    expect(inputs(2, 1, 2, 2)).toEqual(['=SUM(B1:B2)', '=SUM(C1:C2)']);
  });

  test('a copy pasted after the clipboard turned its line ends into CRLF still pastes formulas', () => {
    const { choose, click, grid } = mount();
    choose('A2', 'A3');
    const { data, clipboardData } = clipboard();
    fireEvent.copy(grid, { clipboardData });
    data.set('text/plain', `${data.get('text/plain')!.replace(/\n/g, '\r\n')}\r\n`);
    click('C2');
    fireEvent.paste(grid, { clipboardData });
    expect(sheet.input(0, 2, 2)).toBe('=SUM(C1:C2)');
  });

  test('a cut is pasted once: a second paste brings nothing back from the moved cells', () => {
    const { click, grid } = mount();
    click('B1');
    const { clipboardData } = clipboard();
    fireEvent.cut(grid, { clipboardData });
    click('D1');
    fireEvent.paste(grid, { clipboardData });
    click('E1');
    fireEvent.paste(grid, { clipboardData });
    expect(sheet.input(0, 0, 3)).toBe('Total');
    expect(sheet.input(0, 0, 4)).toBe('');
  });

  test('typing into a cell after a cut calls the cut off', () => {
    const { click, grid, typeInto } = mount();
    click('B1');
    const { clipboardData } = clipboard();
    fireEvent.cut(grid, { clipboardData });
    click('F1');
    typeInto('F1', 'q');
    expect(grid.querySelector('.rely-sheet-marquee')).toBeNull();
    click('D1');
    fireEvent.paste(grid, { clipboardData });
    expect(sheet.input(0, 0, 1)).toBe('Total');
  });
});

describe('typing into cells', () => {
  test('an arrow key after starting a cell by typing writes it and moves (Enter mode)', () => {
    const { click, typeInto, nameBox } = mount();
    click('D1');
    typeInto('D1', '5', 'ArrowDown');
    expect(sheet.input(0, 0, 3)).toBe('5');
    expect(nameBox().value).toBe('D2');
  });

  test('in an edit opened with F2 the arrows move the caret, not the cell', () => {
    const { click, grid, editor, nameBox } = mount();
    click('B1');
    fireEvent.keyDown(grid, { key: 'F2' });
    fireEvent.keyDown(editor('B1'), { key: 'ArrowLeft' });
    expect(screen.queryByRole('textbox', { name: 'B1' })).not.toBeNull();
    expect(nameBox().value).toBe('B1');
  });

  test('Ctrl+Enter writes the entry into every selected cell, formulas following', () => {
    const { click, grid, typeInto, ref } = mount();
    click('D1');
    fireEvent.keyDown(grid, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(grid, { key: 'ArrowDown', shiftKey: true });
    typeInto('D1', 'same', 'Enter', { ctrlKey: true });
    expect(inputs(0, 3, 2, 3)).toEqual(['same', 'same', 'same']);
    expect(ref.current!.selection).toEqual({ top: 0, left: 3, bottom: 2, right: 3 });
    typeInto('D1', '=A1*2', 'Enter', { ctrlKey: true });
    expect(inputs(0, 3, 2, 3)).toEqual(['=A1*2', '=A2*2', '=A3*2']);
  });

  test('Enter inside a selected range moves the active cell within it and keeps the range', () => {
    const { click, cell, grid, ref, bar } = mount();
    click('D1');
    fireEvent.mouseDown(cell('E2'), { shiftKey: true });
    fireEvent.mouseUp(window);
    fireEvent.keyDown(grid, { key: 'Enter' });
    expect(ref.current!.selection).toEqual({ top: 0, left: 3, bottom: 1, right: 4 });
    fireEvent.keyDown(grid, { key: 'Enter' });
    // Past the bottom the active cell wraps to the top of the next column.
    fireEvent.keyDown(grid, { key: 'q' });
    expect(screen.getByRole('textbox', { name: 'E1' })).toBeTruthy();
    expect(bar().value).toBe('q');
  });

  test('Tab, Tab, Enter returns to the column the row was started in', () => {
    const { click, typeInto, nameBox } = mount();
    click('D5');
    typeInto('D5', 'a', 'Tab');
    typeInto('E5', 'b', 'Tab');
    typeInto('F5', 'c', 'Enter');
    expect(nameBox().value).toBe('D6');
  });

  test('an invalid formula keeps its edit open where it is; Escape drops it and the bar follows the active cell', () => {
    const { click, cell, grid, typeInto, editor, bar, nameBox } = mount();
    click('C1');
    typeInto('C1', '=SUM(1');
    expect(screen.getByRole('alert')).toBeTruthy();
    // A click elsewhere does not leave the refused edit behind on the cell.
    fireEvent.mouseDown(cell('A1'));
    fireEvent.mouseUp(window);
    expect(editor('C1').value).toBe('=SUM(1');
    expect(nameBox().value).toBe('C1');
    fireEvent.keyDown(editor('C1'), { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'C1' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(sheet.input(0, 0, 2)).toBe('');
    click('A1');
    expect(bar().value).toBe('10');
    // An edit whose field lost the focus still ends with Escape on the grid.
    click('C1');
    typeInto('C1', '=SUM(1');
    fireEvent.keyDown(grid, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'C1' })).toBeNull();
  });

  test('a formula refused is explained in the grid language', async () => {
    sheet.free();
    sheet = await createSheet({ locale: 'it' });
    const { click, typeInto } = mount({ labels: ITALIAN_SHEET_GRID_LABELS });
    click('C1');
    typeInto('C1', '=SOMMA(');
    expect(screen.getByRole('alert').textContent).toMatch(/^Formula non valida al carattere \d+: la formula finisce troppo presto$/);
  });

  test('a refused edit floats over the grid instead of pushing it down', () => {
    const { click, typeInto } = mount();
    click('C1');
    typeInto('C1', '=SUM(1');
    const alert = screen.getByRole('alert');
    expect(alert.classList.contains('rely-sheet-message-floating')).toBe(true);
    expect(alert.closest('.rely-sheet-formula-bar')).not.toBeNull();
  });
});

describe('pointing at cells while writing a formula', () => {
  test('a click after an operator inserts the cell, a second click replaces it', () => {
    const { click, cell, grid, editor } = mount();
    click('C1');
    fireEvent.keyDown(grid, { key: '=' });
    fireEvent.change(editor('C1'), { target: { value: '=', selectionStart: 1 } });
    fireEvent.mouseDown(cell('A1'));
    fireEvent.mouseUp(window);
    expect(editor('C1').value).toBe('=A1');
    fireEvent.mouseDown(cell('A2'));
    fireEvent.mouseUp(window);
    expect(editor('C1').value).toBe('=A2');
    fireEvent.keyDown(editor('C1'), { key: 'Enter' });
    expect(sheet.input(0, 0, 2)).toBe('=A2');
  });

  test('a drag inserts a range', () => {
    const { click, cell, grid, editor } = mount();
    click('C1');
    fireEvent.keyDown(grid, { key: '=' });
    fireEvent.change(editor('C1'), { target: { value: '=SUM(', selectionStart: 5 } });
    fireEvent.mouseDown(cell('A1'));
    fireEvent.mouseEnter(cell('A3'));
    fireEvent.mouseUp(window);
    expect(editor('C1').value).toBe('=SUM(A1:A3');
  });

  test('arrows point from the cell being typed, Shift grows the range', () => {
    const { click, grid, editor } = mount();
    click('B4');
    fireEvent.keyDown(grid, { key: '=' });
    fireEvent.change(editor('B4'), { target: { value: '=', selectionStart: 1 } });
    fireEvent.keyDown(editor('B4'), { key: 'ArrowUp' });
    expect(editor('B4').value).toBe('=B3');
    fireEvent.keyDown(editor('B4'), { key: 'ArrowLeft' });
    expect(editor('B4').value).toBe('=A3');
    fireEvent.keyDown(editor('B4'), { key: 'ArrowUp', shiftKey: true });
    expect(editor('B4').value).toBe('=A2:A3');
  });

  test('after a value a click writes the edit and moves there', () => {
    const { click, typeInto, nameBox } = mount();
    click('D1');
    typeInto('D1', '=1+2', null);
    click('F4');
    expect(sheet.input(0, 0, 3)).toBe('=1+2');
    expect(nameBox().value).toBe('F4');
  });
});

describe('moving and choosing', () => {
  test('ArrowRight out of a merged cell lands on the cell past the merge', () => {
    sheet.mergeCells(0, { top: 4, left: 1, bottom: 4, right: 2 });
    const { click, grid, nameBox } = mount();
    click('B5');
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    expect(nameBox().value).toBe('D5');
  });

  test('ArrowDown and Enter out of a merged cell land on the row past the merge', () => {
    sheet.mergeCells(0, { top: 4, left: 1, bottom: 5, right: 1 });
    const { click, grid, nameBox } = mount();
    click('B5');
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    expect(nameBox().value).toBe('B7');
    click('B5');
    fireEvent.keyDown(grid, { key: 'Enter' });
    expect(nameBox().value).toBe('B7');
  });

  test('a range typed in the name box is chosen; nonsense changes nothing', () => {
    const { ref, nameBox, click } = mount();
    fireEvent.change(nameBox(), { target: { value: 'B2:C4' } });
    fireEvent.keyDown(nameBox(), { key: 'Enter' });
    expect(ref.current!.selection).toEqual({ top: 1, left: 1, bottom: 3, right: 2 });
    click('B2');
    fireEvent.change(nameBox(), { target: { value: 'not a cell' } });
    fireEvent.keyDown(nameBox(), { key: 'Enter' });
    expect(nameBox().value).toBe('B2');
    expect(ref.current!.selection).toEqual({ top: 1, left: 1, bottom: 1, right: 1 });
  });

  test('Shift+click on a column header from a single cell chooses the columns from that cell', () => {
    const { click, columnHeader, ref } = mount();
    click('B3');
    fireEvent.mouseDown(columnHeader('D'), { shiftKey: true });
    fireEvent.mouseUp(window);
    expect(ref.current!.selection.left).toBe(1);
    expect(ref.current!.selection.right).toBe(3);
  });

  test('a drag across column or row headers chooses those passed over', () => {
    const { columnHeader, rowHeader, ref } = mount();
    fireEvent.mouseDown(columnHeader('A'));
    fireEvent.mouseEnter(columnHeader('C'));
    fireEvent.mouseUp(window);
    expect([ref.current!.selection.left, ref.current!.selection.right]).toEqual([0, 2]);
    fireEvent.mouseDown(rowHeader('2'));
    fireEvent.mouseEnter(rowHeader('5'));
    fireEvent.mouseUp(window);
    expect([ref.current!.selection.top, ref.current!.selection.bottom]).toEqual([1, 4]);
    // Once let go, passing over headers chooses nothing more.
    fireEvent.mouseEnter(rowHeader('8'));
    expect(ref.current!.selection.bottom).toBe(4);
  });

  test('a click on the corner chooses the whole sheet', () => {
    const { ref } = mount();
    fireEvent.mouseDown(document.querySelector('.rely-sheet-corner')!);
    expect(ref.current!.selection.top).toBe(0);
    expect(ref.current!.selection.left).toBe(0);
    expect(ref.current!.selection.bottom).toBeGreaterThan(10);
    expect(ref.current!.selection.right).toBeGreaterThan(5);
  });
});

describe('frozen panes and a read-only grid', () => {
  test('the column and row headers of a frozen sheet each show once', () => {
    sheet.setFrozen(0, 1, 1);
    mount();
    const columnNames = screen.getAllByRole('columnheader').map((element) => element.firstChild?.textContent);
    const rowNames = screen.getAllByRole('rowheader').map((element) => element.firstChild?.textContent);
    expect(columnNames.filter((name) => name === 'A')).toHaveLength(1);
    expect(rowNames.filter((name) => name === '1')).toHaveLength(1);
  });

  test('the filter buttons of a read-only grid change no filter', () => {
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
});

describe('the fill handle driven by a pointer', () => {
  test('many moves and a release outside the grid fill once, without redrawing on every move', () => {
    sheet.setInputs(0, [[0, 3, '1']]);
    const { click } = mount();
    click('D1');
    const handle = document.querySelector('.rely-sheet-fill-handle')!;
    const drawn = vi.spyOn(sheet, 'validation');
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 250, clientY: 15 });
    for (let step = 0; step < 300; step += 1) {
      fireEvent.pointerMove(handle, { pointerId: 1, clientX: 250, clientY: 15 + step / 4 });
    }
    expect(drawn.mock.calls.length).toBeLessThan(10);
    // Let go over the page, outside the grid: rows of 20 pixels put y 90 on row 5.
    fireEvent.pointerUp(document.body, { pointerId: 1, clientX: 250, clientY: 90 });
    fireEvent.mouseUp(window);
    expect(inputs(0, 3, 5, 3)).toEqual(['1', '1', '1', '1', '1', '']);
    drawn.mockRestore();
  });

  test('a fast drag with no move before the release fills down to the release cell', () => {
    sheet.setInputs(0, [[0, 3, '1']]);
    const { click } = mount();
    click('D1');
    const handle = document.querySelector('.rely-sheet-fill-handle')!;
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 250, clientY: 15 });
    // Rows of 20 pixels put y 75 on row 4: the release alone aims the fill.
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 250, clientY: 75 });
    fireEvent.mouseUp(window);
    expect(inputs(0, 3, 4, 3)).toEqual(['1', '1', '1', '1', '']);
    expect(document.querySelector('.rely-sheet-fill-target')).toBeNull();
  });

  test('a click on the fill handle, with no drag, fills nothing, even over the next row or column', () => {
    sheet.setInputs(0, [
      [0, 3, '1'],
      [1, 3, 'kept below'],
      [0, 4, 'kept right'],
    ]);
    const { click, ref } = mount();
    const handle = () => document.querySelector('.rely-sheet-fill-handle')!;
    // Rows of 20 pixels and columns of 64: y 22 is on row 2 and x 258 on column E, where half of
    // the square and its margin lie.
    for (const [downX, downY, upX, upY] of [
      [250, 22, 250, 22],
      [250, 19, 250, 22],
      [250, 15, 252, 17],
      [258, 15, 258, 15],
      [258, 22, 260, 24],
    ]) {
      click('D1');
      fireEvent.pointerDown(handle(), { button: 0, pointerId: 1, clientX: downX, clientY: downY });
      fireEvent.pointerUp(window, { pointerId: 1, clientX: upX, clientY: upY });
      fireEvent.mouseUp(window);
      expect(inputs(0, 3, 1, 4)).toEqual(['1', 'kept right', 'kept below', '']);
      expect(document.querySelector('.rely-sheet-fill-target')).toBeNull();
      expect(ref.current!.selection).toMatchObject({ top: 0, left: 3, bottom: 0, right: 3 });
    }
  });

  test('the stylesheet gives the fill handle a hit area wider than its square', () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'styles.css'), 'utf8');
    expect(css).toMatch(/\.rely-sheet-fill-handle::before\s*\{[^}]*inset:\s*-4px/);
    expect(css).toMatch(/@media \(pointer: coarse\)\s*\{\s*\.rely-sheet-fill-handle::before\s*\{[^}]*inset:\s*-7px/);
  });

  test('a cancelled pointer fills nothing', () => {
    sheet.setInputs(0, [[0, 3, '1']]);
    const { click } = mount();
    click('D1');
    const handle = document.querySelector('.rely-sheet-fill-handle')!;
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 250, clientY: 15 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 250, clientY: 90 });
    fireEvent.pointerCancel(handle, { pointerId: 1 });
    fireEvent.mouseUp(window);
    expect(inputs(1, 3, 4, 3)).toEqual(['', '', '', '']);
    expect(document.querySelector('.rely-sheet-fill-target')).toBeNull();
  });
});

describe('how cells look', () => {
  const long = 'A heading far too long for its column';

  test('a long text runs on over the empty cells to its right', () => {
    sheet.setInputs(0, [[5, 0, long]]);
    const { cell } = mount();
    const value = cell('A6').querySelector('.rely-sheet-value') as HTMLElement;
    expect(cell('A6').style.overflow).toBe('visible');
    expect(parseFloat(value.style.width)).toBeGreaterThan(parseFloat(cell('A6').style.width));
    expect(cell('A6').style.borderRightColor).toBe('transparent');
  });

  test('a formula adding days to a date shows a date, as Excel infers its format', () => {
    sheet.setInputs(0, [
      [1, 5, '10/27/2026'],
      [1, 6, '=F2+1'],
    ]);
    const { cell } = mount();
    expect(cell('G2').textContent).toBe('10/28/2026');
  });

  test('a long text stops at a filled neighbour, and a wrapped text or a number never runs on', () => {
    sheet.setInputs(0, [
      [5, 0, long],
      [5, 1, 'x'],
      [6, 0, long],
      [7, 0, '12345678901234567890123'],
    ]);
    sheet.setStyle(0, { top: 6, left: 0, bottom: 6, right: 0 }, { wrap: true });
    const { cell } = mount();
    expect(cell('A6').style.overflow).toBe('');
    expect(cell('A7').style.overflow).toBe('');
    expect(cell('A8').style.overflow).toBe('');
  });

  test('the list arrow of a cell is drawn inside its right edge', () => {
    sheet.setValidations(0, [
      {
        ranges: [{ firstRow: 4, firstColumn: 0, lastRow: 4, lastColumn: 0 }],
        kind: 'list',
        formulas: ['"Yes,No"'],
        dropdown: true,
      } as never,
    ]);
    const { click, cell } = mount();
    click('A5');
    const arrow = screen.getByRole('button', { name: 'Show choices' });
    const right = parseFloat(cell('A5').style.left) + parseFloat(cell('A5').style.width);
    expect(parseFloat(arrow.style.left) + 18).toBeLessThanOrEqual(right);
  });

  test('the tab colour entries show their colour', () => {
    mount();
    fireEvent.contextMenu(screen.getByRole('tab', { name: sheet.sheets()[0]!.name }));
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Tab colour' }));
    const colours = screen.getByRole('menu', { name: 'Tab colour' });
    const blue = within(colours).getByRole('menuitemcheckbox', { name: 'Blue' });
    expect((blue.querySelector('.rely-context-menu-swatch') as HTMLElement).style.background).toBe('rgb(26, 115, 232)');
    expect(within(colours).getByRole('menuitemcheckbox', { name: 'No colour' }).querySelector('.rely-context-menu-swatch-none')).not.toBeNull();
  });

  test('the edges of the headers are grabbed over 8 pixels', () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'styles.css'), 'utf8');
    expect(css).toMatch(/\.rely-sheet-resize-column \{[^}]*width: 8px;/);
    expect(css).toMatch(/\.rely-sheet-resize-row \{[^}]*height: 8px;/);
  });
});
