// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Deep behavioural tests of the SheetGrid: typing, navigation, the formula bar, the name box,
// selection by mouse and keyboard, measured against what Excel does.

import { fireEvent, render, screen } from '@testing-library/react';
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
  const cell = (name: string) => {
    const found = grid.querySelector(`[role="gridcell"][aria-label="${name}"]`);
    if (!found) throw new Error(`no cell ${name}`);
    return found as HTMLElement;
  };
  const click = (name: string, init: object = {}) => {
    fireEvent.mouseDown(cell(name), init);
    fireEvent.mouseUp(window);
  };
  const nameBox = () => (screen.getByLabelText('Cell') as HTMLInputElement).value;
  const bar = () => screen.getByLabelText('Contents') as HTMLInputElement;
  const editor = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;
  const chosen = () =>
    [...grid.querySelectorAll('[role="gridcell"][aria-selected="true"]')].map((element) => element.getAttribute('aria-label'));
  /** Type into the active cell as a user does: the first key opens the editor, the rest change it. */
  const typeInto = (name: string, text: string, finish: string | null = 'Enter', init: object = {}) => {
    fireEvent.keyDown(grid, { key: text[0] });
    const input = editor(name);
    fireEvent.change(input, { target: { value: text, selectionStart: text.length } });
    if (finish) fireEvent.keyDown(input, { key: finish, ...init });
    return input;
  };
  return { ref, onChange, grid, cell, click, nameBox, bar, editor, chosen, typeInto };
}

const value = (row: number, column: number) => sheet.cells(0, { top: row, left: column, bottom: row, right: column })[0]?.display ?? '';
const kind = (row: number, column: number) => sheet.cells(0, { top: row, left: column, bottom: row, right: column })[0]?.kind ?? 'empty';

describe('typing into cells', () => {
  test('a key typed on a cell opens its editor holding that key alone, replacing what was there', () => {
    const { grid, click, editor } = mount();
    click('A1');
    fireEvent.keyDown(grid, { key: '7' });
    expect(editor('A1').value).toBe('7');
  });

  test('Enter writes the text, recalculates and moves one row down', () => {
    const { click, typeInto, nameBox, cell, onChange } = mount();
    click('A2');
    typeInto('A2', '5');
    expect(sheet.input(0, 1, 0)).toBe('5');
    expect(cell('A3').textContent).toBe('15');
    expect(nameBox()).toBe('A3');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  test('Tab writes and moves right, Shift+Tab writes and moves left, Shift+Enter moves up', () => {
    const { click, typeInto, nameBox } = mount();
    click('C2');
    typeInto('C2', 'a', 'Tab');
    expect(sheet.input(0, 1, 2)).toBe('a');
    expect(nameBox()).toBe('D2');
    typeInto('D2', 'b', 'Tab', { shiftKey: true });
    expect(sheet.input(0, 1, 3)).toBe('b');
    expect(nameBox()).toBe('C2');
    typeInto('C2', 'c', 'Enter', { shiftKey: true });
    expect(sheet.input(0, 1, 2)).toBe('c');
    expect(nameBox()).toBe('C1');
  });

  test('Escape drops what was typed and leaves the cell as it was', () => {
    const { click, typeInto, grid, nameBox } = mount();
    click('A1');
    const input = typeInto('A1', '999', null);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(sheet.input(0, 0, 0)).toBe('10');
    expect(grid.querySelector('input.rely-sheet-editor')).toBeNull();
    expect(nameBox()).toBe('A1');
  });

  test('F2 opens the editor on the formula, not on the value shown', () => {
    const { click, grid, editor } = mount();
    click('A3');
    fireEvent.keyDown(grid, { key: 'F2' });
    expect(editor('A3').value).toBe('=SUM(A1:A2)');
  });

  test('a double click opens the editor on what was typed', () => {
    const { cell, editor } = mount();
    fireEvent.mouseDown(cell('B1'));
    fireEvent.mouseUp(window);
    fireEvent.doubleClick(cell('B1'));
    expect(editor('B1').value).toBe('Total');
  });

  test('numbers typed with a thousands separator, negatives and booleans are values, not text', () => {
    const { click, typeInto } = mount();
    click('D1');
    typeInto('D1', '1,234.5');
    typeInto('D2', 'TRUE');
    typeInto('D3', '-3.25');
    expect(kind(0, 3)).toBe('number');
    expect(sheet.input(0, 0, 3)).toBe('1234.5');
    expect(kind(1, 3)).toBe('bool');
    expect(kind(2, 3)).toBe('number');
  });

  test('a percentage typed keeps showing as a percentage (Excel applies the 0% format)', () => {
    const { click, typeInto } = mount();
    click('D1');
    typeInto('D1', '50%');
    expect(kind(0, 3)).toBe('number');
    expect(value(0, 3)).toBe('50%');
  });

  test('a date typed in the order of the locale is a date value, not text (Excel)', () => {
    const { click, typeInto } = mount();
    click('D1');
    typeInto('D1', '1/2/2024');
    expect(kind(0, 3)).toBe('number');
  });

  test('a currency amount typed with its symbol is a number (Excel)', () => {
    const { click, typeInto } = mount();
    click('D1');
    typeInto('D1', '$5');
    expect(kind(0, 3)).toBe('number');
  });

  test('a lone "=" typed and entered is kept as text, as the engine reads it', () => {
    const { click, typeInto } = mount();
    click('D1');
    typeInto('D1', '=');
    expect(kind(0, 3)).toBe('text');
    expect(value(0, 3)).toBe('=');
  });

  test('a text starting with an apostrophe stays text, the apostrophe hidden', () => {
    const { click, typeInto } = mount();
    click('D1');
    typeInto('D1', "'123");
    expect(kind(0, 3)).toBe('text');
    expect(value(0, 3)).toBe('123');
  });

  test('a formula typed in lower case is written in upper case and computed', () => {
    const { click, typeInto, bar } = mount();
    click('C1');
    typeInto('C1', '=sum(a1:a3)*2');
    expect(value(0, 2)).toBe('120');
    click('C1');
    expect(bar().value).toBe('=SUM(A1:A3)*2');
  });

  test('changing a cell a formula reads updates the formula at once', () => {
    const { click, typeInto, cell } = mount();
    click('A1');
    typeInto('A1', '100');
    expect(cell('A3').textContent).toBe('120');
  });

  test('typing into a range writes only the active cell and keeps the rest', () => {
    const { click, grid, typeInto } = mount();
    click('D1');
    fireEvent.keyDown(grid, { key: 'ArrowDown', shiftKey: true });
    typeInto('D1', 'x');
    expect(sheet.input(0, 0, 3)).toBe('x');
    expect(sheet.input(0, 1, 3)).toBe('');
  });

  test('an invalid formula is refused with a message and the editor stays open', () => {
    const { click, typeInto, editor } = mount();
    click('C1');
    typeInto('C1', '=SUM(');
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(editor('C1').value).toBe('=SUM(');
    expect(sheet.input(0, 0, 2)).toBe('');
  });

  test('a division by zero is written and shows #DIV/0!', () => {
    const { click, typeInto } = mount();
    click('C1');
    typeInto('C1', '=1/0');
    expect(value(0, 2)).toBe('#DIV/0!');
    expect(kind(0, 2)).toBe('error');
  });

  test('a circular reference is either refused or shown as an error, never a hang', () => {
    const { click, typeInto } = mount();
    click('C1');
    typeInto('C1', '=C1+1');
    const written = sheet.input(0, 0, 2);
    if (written !== '') expect(kind(0, 2)).toBe('error');
  });

  test('an arrow key typed after starting a cell by typing commits and moves (Excel "Enter" mode)', () => {
    const { click, typeInto, nameBox } = mount();
    click('D1');
    typeInto('D1', '5', 'ArrowDown');
    expect(sheet.input(0, 0, 3)).toBe('5');
    expect(nameBox()).toBe('D2');
  });

  test('Ctrl+Enter writes the text into every selected cell (Excel)', () => {
    const { click, grid, typeInto } = mount();
    click('D1');
    fireEvent.keyDown(grid, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(grid, { key: 'ArrowDown', shiftKey: true });
    typeInto('D1', 'same', 'Enter', { ctrlKey: true });
    expect([0, 1, 2].map((row) => sheet.input(0, row, 3))).toEqual(['same', 'same', 'same']);
  });

  test('Enter inside a selected range moves the active cell within the range and keeps the range (Excel)', () => {
    const { click, cell, grid, ref } = mount();
    click('D1');
    fireEvent.mouseDown(cell('E2'), { shiftKey: true });
    fireEvent.mouseUp(window);
    fireEvent.keyDown(grid, { key: 'Enter' });
    expect(ref.current!.selection).toEqual({ top: 0, left: 3, bottom: 1, right: 4 });
  });

  test('Tab, Tab, Enter returns to the column the row was started in (Excel)', () => {
    const { click, typeInto, nameBox } = mount();
    click('D5');
    typeInto('D5', 'a', 'Tab');
    typeInto('E5', 'b', 'Tab');
    typeInto('F5', 'c', 'Enter');
    expect(nameBox()).toBe('D6');
  });

  test('clicking a cell while writing a formula after an operator inserts its reference (point mode)', () => {
    const { click, cell, grid, editor } = mount();
    click('C1');
    fireEvent.keyDown(grid, { key: '=' });
    fireEvent.change(editor('C1'), { target: { value: '=', selectionStart: 1 } });
    fireEvent.mouseDown(cell('A1'));
    fireEvent.mouseUp(window);
    expect(screen.queryByRole('textbox', { name: 'C1' })).not.toBeNull();
    expect(editor('C1').value).toBe('=A1');
  });

  test('a click on another cell while typing writes the edit and moves there', () => {
    const { click, typeInto, nameBox } = mount();
    click('D1');
    typeInto('D1', 'kept', null);
    click('F4');
    expect(sheet.input(0, 0, 3)).toBe('kept');
    expect(nameBox()).toBe('F4');
  });

  test('Delete clears the whole selection as one undo step', () => {
    const { click, cell, grid } = mount();
    click('A1');
    fireEvent.mouseDown(cell('B2'), { shiftKey: true });
    fireEvent.mouseUp(window);
    fireEvent.keyDown(grid, { key: 'Delete' });
    expect(sheet.input(0, 0, 0)).toBe('');
    expect(sheet.input(0, 0, 1)).toBe('');
    expect(sheet.input(0, 1, 0)).toBe('');
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    expect(sheet.input(0, 0, 0)).toBe('10');
    expect(sheet.input(0, 0, 1)).toBe('Total');
    expect(sheet.input(0, 1, 0)).toBe('20');
  });

  test('Backspace clears the active cell', () => {
    const { click, grid } = mount();
    click('B1');
    fireEvent.keyDown(grid, { key: 'Backspace' });
    expect(sheet.input(0, 0, 1)).toBe('');
  });
});

describe('the formula bar and the name box', () => {
  test('shows the formula of the active cell and the name of the cell', () => {
    const { click, bar, nameBox } = mount();
    click('A3');
    expect(bar().value).toBe('=SUM(A1:A2)');
    expect(nameBox()).toBe('A3');
    click('B1');
    expect(bar().value).toBe('Total');
    click('J20');
    expect(bar().value).toBe('');
    expect(nameBox()).toBe('J20');
  });

  test('typing in the bar and pressing Enter writes the active cell and moves down', () => {
    const { click, bar, nameBox } = mount();
    click('C2');
    fireEvent.focus(bar());
    fireEvent.change(bar(), { target: { value: '=A1*3' } });
    fireEvent.keyDown(bar(), { key: 'Enter' });
    expect(sheet.input(0, 1, 2)).toBe('=A1*3');
    expect(value(1, 2)).toBe('30');
    expect(nameBox()).toBe('C3');
  });

  test('Escape in the bar drops the change', () => {
    const { click, bar } = mount();
    click('B1');
    fireEvent.focus(bar());
    fireEvent.change(bar(), { target: { value: 'nope' } });
    fireEvent.keyDown(bar(), { key: 'Escape' });
    expect(sheet.input(0, 0, 1)).toBe('Total');
    expect(bar().value).toBe('Total');
  });

  test('the bar shows what is typed in the cell as it is typed', () => {
    const { click, typeInto, bar } = mount();
    click('D1');
    typeInto('D1', 'hello', null);
    expect(bar().value).toBe('hello');
  });

  test('a range is named by its corners in the name box', () => {
    const { click, cell, nameBox } = mount();
    click('B2');
    fireEvent.mouseDown(cell('D5'), { shiftKey: true });
    fireEvent.mouseUp(window);
    expect(nameBox()).toBe('B2:D5');
  });

  test('a cell typed in the name box is chosen, in any case', () => {
    const { nameBox } = mount();
    const box = screen.getByLabelText('Cell') as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'c7' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(nameBox()).toBe('C7');
  });

  test('a range typed in the name box is chosen (Excel)', () => {
    const { ref } = mount();
    const box = screen.getByLabelText('Cell') as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'B2:C4' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(ref.current!.selection).toEqual({ top: 1, left: 1, bottom: 3, right: 2 });
  });

  test('nonsense typed in the name box changes nothing', () => {
    const { click, nameBox } = mount();
    click('B2');
    const box = screen.getByLabelText('Cell') as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'not a cell' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(nameBox()).toBe('B2');
  });
});

describe('keyboard navigation', () => {
  test('arrows move one cell and stop at the first row and column', () => {
    const { click, grid, nameBox } = mount();
    click('B2');
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    expect(nameBox()).toBe('C2');
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    expect(nameBox()).toBe('C3');
    fireEvent.keyDown(grid, { key: 'ArrowLeft' });
    fireEvent.keyDown(grid, { key: 'ArrowLeft' });
    fireEvent.keyDown(grid, { key: 'ArrowLeft' });
    expect(nameBox()).toBe('A3');
    fireEvent.keyDown(grid, { key: 'ArrowUp' });
    fireEvent.keyDown(grid, { key: 'ArrowUp' });
    fireEvent.keyDown(grid, { key: 'ArrowUp' });
    expect(nameBox()).toBe('A1');
  });

  test('Tab and Enter move without editing, Shift goes back', () => {
    const { click, grid, nameBox } = mount();
    click('B2');
    fireEvent.keyDown(grid, { key: 'Tab' });
    expect(nameBox()).toBe('C2');
    fireEvent.keyDown(grid, { key: 'Tab', shiftKey: true });
    expect(nameBox()).toBe('B2');
    fireEvent.keyDown(grid, { key: 'Enter' });
    expect(nameBox()).toBe('B3');
    fireEvent.keyDown(grid, { key: 'Enter', shiftKey: true });
    expect(nameBox()).toBe('B2');
    expect(sheet.input(0, 1, 1)).toBe('');
  });

  test('Shift+arrows grow and shrink the selection from the anchor', () => {
    const { click, grid, nameBox, chosen } = mount();
    click('B2');
    fireEvent.keyDown(grid, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(grid, { key: 'ArrowDown', shiftKey: true });
    expect(nameBox()).toBe('B2:C3');
    expect(chosen().sort()).toEqual(['B2', 'B3', 'C2', 'C3']);
    fireEvent.keyDown(grid, { key: 'ArrowLeft', shiftKey: true });
    expect(nameBox()).toBe('B2:B3');
    fireEvent.keyDown(grid, { key: 'ArrowLeft', shiftKey: true });
    expect(nameBox()).toBe('A2:B3');
  });

  test('an arrow after a range collapses it', () => {
    const { click, grid, chosen } = mount();
    click('B2');
    fireEvent.keyDown(grid, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    expect(chosen()).toEqual(['C2']);
  });

  test('ArrowRight out of a merged cell lands on the cell past the merge', () => {
    sheet.mergeCells(0, { top: 4, left: 1, bottom: 4, right: 2 });
    const { click, grid, nameBox } = mount();
    click('B5');
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    expect(nameBox()).toBe('D5');
  });

  test('ArrowDown out of a merged cell lands on the row past the merge', () => {
    sheet.mergeCells(0, { top: 4, left: 1, bottom: 5, right: 1 });
    const { click, grid, nameBox } = mount();
    click('B5');
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    expect(nameBox()).toBe('B7');
  });

  test('Enter out of a merged cell lands on the row past the merge', () => {
    sheet.mergeCells(0, { top: 4, left: 1, bottom: 5, right: 1 });
    const { click, grid, nameBox } = mount();
    click('B5');
    fireEvent.keyDown(grid, { key: 'Enter' });
    expect(nameBox()).toBe('B7');
  });

  test('clicking any part of a merged cell chooses the whole merge', () => {
    sheet.mergeCells(0, { top: 4, left: 1, bottom: 5, right: 2 });
    const { click, nameBox } = mount();
    click('B5');
    expect(nameBox()).toBe('B5:C6');
  });

  test('Home goes to the first column of the row, Ctrl+Home to A1', () => {
    const { click, grid, nameBox } = mount();
    click('D4');
    fireEvent.keyDown(grid, { key: 'Home' });
    expect(nameBox()).toBe('A4');
    click('D4');
    fireEvent.keyDown(grid, { key: 'Home', ctrlKey: true });
    expect(nameBox()).toBe('A1');
  });

  test('Ctrl+Shift+Down chooses down to the end of the data', () => {
    const { click, grid, nameBox } = mount();
    click('A1');
    fireEvent.keyDown(grid, { key: 'ArrowDown', ctrlKey: true, shiftKey: true });
    expect(nameBox()).toBe('A1:A3');
  });

  test('Cmd works as Ctrl for undo on a Mac', () => {
    const { click, grid } = mount();
    click('B1');
    fireEvent.keyDown(grid, { key: 'Delete' });
    fireEvent.keyDown(grid, { key: 'z', metaKey: true });
    expect(sheet.input(0, 0, 1)).toBe('Total');
  });
});

describe('choosing with the mouse', () => {
  test('a drag from one cell to another chooses the rectangle between them', () => {
    const { cell, nameBox, chosen } = mount();
    fireEvent.mouseDown(cell('B2'));
    fireEvent.mouseEnter(cell('C3'));
    fireEvent.mouseEnter(cell('D4'));
    fireEvent.mouseUp(window);
    expect(nameBox()).toBe('B2:D4');
    expect(chosen()).toHaveLength(9);
  });

  test('a drag up and left names the range from its top-left corner', () => {
    const { cell, nameBox } = mount();
    fireEvent.mouseDown(cell('D4'));
    fireEvent.mouseEnter(cell('B2'));
    fireEvent.mouseUp(window);
    expect(nameBox()).toBe('B2:D4');
  });

  test('after the button is up, passing over cells chooses nothing more', () => {
    const { cell, nameBox } = mount();
    fireEvent.mouseDown(cell('B2'));
    fireEvent.mouseEnter(cell('C3'));
    fireEvent.mouseUp(window);
    fireEvent.mouseEnter(cell('E6'));
    expect(nameBox()).toBe('B2:C3');
  });

  test('Shift+click grows the range from the active cell, both ways', () => {
    const { click, nameBox, ref } = mount();
    click('C3');
    click('E5', { shiftKey: true });
    expect(nameBox()).toBe('C3:E5');
    click('A1', { shiftKey: true });
    expect(ref.current!.selection).toEqual({ top: 0, left: 0, bottom: 2, right: 2 });
    expect((screen.getByLabelText('Contents') as HTMLInputElement).value).toBe('');
  });

  test('a right click on a cell outside the selection moves to it; inside keeps the selection', () => {
    const { click, cell, nameBox } = mount();
    click('A1');
    click('B2', { shiftKey: true });
    fireEvent.contextMenu(cell('B1'));
    expect(nameBox()).toBe('A1:B2');
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    fireEvent.contextMenu(cell('E5'));
    expect(nameBox()).toBe('E5');
  });

  test('a right button press does not move the selection by itself', () => {
    const { click, cell, nameBox } = mount();
    click('A1');
    fireEvent.mouseDown(cell('C3'), { button: 2 });
    expect(nameBox()).toBe('A1');
  });
});
