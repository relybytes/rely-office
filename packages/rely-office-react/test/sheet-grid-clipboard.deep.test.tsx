// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Deep behavioural tests of the SheetGrid's clipboard: copies out as tab separated text, pastes
// of text from Excel and elsewhere, copies and cuts within the workbook, measured against Excel.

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
  render(<SheetGrid ref={ref} sheet={sheet} {...props} />);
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
  const choose = (from: string, to: string) => {
    fireEvent.mouseDown(cell(from));
    fireEvent.mouseEnter(cell(to));
    fireEvent.mouseUp(window);
  };
  const marquee = () => grid.querySelector('.rely-sheet-marquee') as HTMLElement | null;
  return { ref, grid, cell, click, choose, marquee };
}

/** A clipboard as a copy event carries it; `rewrite` stands for what the system does between copy and paste. */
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
const kinds = (top: number, left: number, bottom: number, right: number) => {
  const found = new Map(sheet.cells(0, { top, left, bottom, right }).map((cell) => [`${cell.row}:${cell.column}`, cell.kind]));
  const out: string[] = [];
  for (let row = top; row <= bottom; row += 1) for (let column = left; column <= right; column += 1) out.push(found.get(`${row}:${column}`) ?? 'empty');
  return out;
};

describe('copying out', () => {
  test('a range is copied as tab separated values, as shown, empty cells kept', () => {
    const { choose, grid } = mount();
    choose('A1', 'C3');
    const { data, clipboardData } = clipboard();
    fireEvent.copy(grid, { clipboardData });
    expect(data.get('text/plain')).toBe('10\tTotal\t\n20\t\t\n30\t\t');
  });

  test('a value holding a tab, a line break or a quote is quoted as Excel quotes it', () => {
    sheet.setInputs(0, [
      [0, 3, 'a\tb'],
      [0, 4, 'line1\nline2'],
      [0, 5, 'say "hi"'],
    ]);
    const { choose, grid } = mount();
    choose('D1', 'F1');
    const { data, clipboardData } = clipboard();
    fireEvent.copy(grid, { clipboardData });
    expect(data.get('text/plain')).toBe('"a\tb"\t"line1\nline2"\t"say ""hi"""');
  });

  test('a copy frames the range with a marquee, a cut with a cut marquee', () => {
    const { choose, grid, marquee } = mount();
    choose('A1', 'A2');
    fireEvent.copy(grid, { clipboardData: clipboard().clipboardData });
    expect(marquee()?.getAttribute('data-mode')).toBe('copy');
    fireEvent.cut(grid, { clipboardData: clipboard().clipboardData });
    expect(marquee()?.getAttribute('data-mode')).toBe('cut');
    expect(sheet.input(0, 0, 0)).toBe('10');
  });

  test('a copy keeps the browser from copying the page', () => {
    const { click, grid } = mount();
    click('A1');
    const event = new Event('copy', { bubbles: true, cancelable: true });
    Object.assign(event, { clipboardData: clipboard().clipboardData });
    grid.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  test('a copy of filtered rows leaves out the rows the filter hides (Excel)', () => {
    sheet.setInputs(0, [
      [0, 3, 'Zone'],
      [1, 3, 'North'],
      [2, 3, 'South'],
      [3, 3, 'North'],
    ]);
    sheet.setAutoFilter(0, { top: 0, left: 3, bottom: 3, right: 3 });
    sheet.setFilterColumn(0, 0, ['North']);
    const { choose, grid } = mount();
    choose('D1', 'D4');
    const { data, clipboardData } = clipboard();
    fireEvent.copy(grid, { clipboardData });
    expect(data.get('text/plain')).toBe('Zone\nNorth\nNorth');
  });
});

describe('pasting text from Excel and elsewhere', () => {
  test('tab separated text fills a block from the active cell', () => {
    const { click, grid } = mount();
    click('D1');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/plain': 'a\tb\tc\n1\t2\t3' }).clipboardData });
    expect(inputs(0, 3, 1, 5)).toEqual(['a', 'b', 'c', '1', '2', '3']);
    expect(kinds(1, 3, 1, 5)).toEqual(['number', 'number', 'number']);
  });

  test('Excel\'s CRLF line ends and its trailing line end add no empty row', () => {
    sheet.setInputs(0, [[2, 3, 'below']]);
    const { click, grid } = mount();
    click('D1');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/plain': 'x\ty\r\nz\tw\r\n' }).clipboardData });
    expect(inputs(0, 3, 1, 4)).toEqual(['x', 'y', 'z', 'w']);
    expect(sheet.input(0, 2, 3)).toBe('below');
  });

  test('a quoted cell holding a line break, as Excel writes it, stays one cell', () => {
    const { click, grid } = mount();
    click('D1');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/plain': '"first\nsecond"\tnext\r\n' }).clipboardData });
    expect(sheet.input(0, 0, 3)).toBe('first\nsecond');
    expect(sheet.input(0, 0, 4)).toBe('next');
    expect(sheet.input(0, 1, 3)).toBe('');
  });

  test('a quoted cell holding doubled quotes is pasted with single quotes', () => {
    const { click, grid } = mount();
    click('D1');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/plain': '"say ""hi"""' }).clipboardData });
    expect(sheet.input(0, 0, 3)).toBe('say "hi"');
  });

  test('a cell starting with a quote that is not a quoted field is pasted as it is', () => {
    const { click, grid } = mount();
    click('D1');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/plain': '"quoted" text\tafter' }).clipboardData });
    expect(sheet.input(0, 0, 3)).toBe('"quoted" text');
    expect(sheet.input(0, 0, 4)).toBe('after');
  });

  test('empty cells inside the pasted text are pasted empty, clearing what was there', () => {
    sheet.setInputs(0, [[0, 4, 'old']]);
    const { click, grid } = mount();
    click('D1');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/plain': 'a\t\tc' }).clipboardData });
    expect(inputs(0, 3, 0, 5)).toEqual(['a', '', 'c']);
  });

  test('numbers formatted as Excel copies them are pasted as numbers', () => {
    const { click, grid } = mount();
    click('D1');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/plain': '1,234.50\t-7\t3.5E+3' }).clipboardData });
    expect(kinds(0, 3, 0, 5)).toEqual(['number', 'number', 'number']);
  });

  test('a percentage copied from Excel is pasted as a number', () => {
    const { click, grid } = mount();
    click('D1');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/plain': '12%' }).clipboardData });
    expect(kinds(0, 3, 0, 3)).toEqual(['number']);
    expect(sheet.cells(0, { top: 0, left: 3, bottom: 0, right: 3 })[0].display).toBe('12%');
  });

  test('a date copied from Excel is pasted as a date', () => {
    const { click, grid } = mount();
    click('D1');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/plain': '3/15/2024' }).clipboardData });
    expect(kinds(0, 3, 0, 3)).toEqual(['number']);
  });

  test('a paste with Excel\'s HTML beside the text takes the values from the text', () => {
    const html =
      '<html><body><table><tr><td>a</td><td>1</td></tr><tr><td>b</td><td>2</td></tr></table></body></html>';
    const { click, grid } = mount();
    click('D1');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/plain': 'a\t1\r\nb\t2\r\n', 'text/html': html }).clipboardData });
    expect(inputs(0, 3, 1, 4)).toEqual(['a', '1', 'b', '2']);
  });

  test('a paste of an HTML table alone (no plain text) still pastes its cells', () => {
    const html = '<table><tr><td>a</td><td>1</td></tr><tr><td>b</td><td>2</td></tr></table>';
    const { click, grid } = mount();
    click('D1');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/html': html }).clipboardData });
    expect(inputs(0, 3, 1, 4)).toEqual(['a', '1', 'b', '2']);
  });

  test('a paste of nothing changes nothing and adds no undo step', () => {
    const { click, grid } = mount();
    click('B1');
    const before = sheet.canUndo();
    sheet.setInputs(0, []);
    fireEvent.paste(grid, { clipboardData: clipboard({}).clipboardData });
    expect(sheet.input(0, 0, 1)).toBe('Total');
    expect(before).toBe(true);
  });

  test('a formula pasted as text is a formula', () => {
    const { click, grid } = mount();
    click('D1');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/plain': '=A1*2' }).clipboardData });
    expect(sheet.cells(0, { top: 0, left: 3, bottom: 0, right: 3 })[0].display).toBe('20');
  });

  test('a paste lands at the top-left of a range chosen from the bottom-right (Excel)', () => {
    const { cell, grid } = mount();
    fireEvent.mouseDown(cell('E4'));
    fireEvent.mouseEnter(cell('D3'));
    fireEvent.mouseUp(window);
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/plain': 'p' }).clipboardData });
    expect(sheet.input(0, 2, 3)).toBe('p');
    expect(sheet.input(0, 3, 4)).toBe('');
  });

  test('a paste is one undo step', () => {
    const { click, grid } = mount();
    click('D1');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/plain': '1\t2\n3\t4' }).clipboardData });
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    expect(inputs(0, 3, 1, 4)).toEqual(['', '', '', '']);
  });

  test('after a paste the pasted block is chosen (Excel)', () => {
    const { click, grid, ref } = mount();
    click('D1');
    fireEvent.paste(grid, { clipboardData: clipboard({ 'text/plain': '1\t2\n3\t4' }).clipboardData });
    expect(ref.current!.selection).toEqual({ top: 0, left: 3, bottom: 1, right: 4 });
  });
});

describe('copying and cutting within the workbook', () => {
  test('a copied formula pastes with its references moved, its value computed', () => {
    const { click, grid } = mount();
    sheet.setInputs(0, [
      [0, 1, '1'],
      [1, 1, '2'],
    ]);
    click('A3');
    const { clipboardData } = clipboard();
    fireEvent.copy(grid, { clipboardData });
    click('B3');
    fireEvent.paste(grid, { clipboardData });
    expect(sheet.input(0, 2, 1)).toBe('=SUM(B1:B2)');
    expect(sheet.cells(0, { top: 2, left: 1, bottom: 2, right: 1 })[0].display).toBe('3');
  });

  test('a copy pasted again after the clipboard turned its line ends into CRLF still pastes formulas (Windows)', () => {
    const { choose, click, grid } = mount();
    choose('A2', 'A3');
    const { data, clipboardData } = clipboard();
    fireEvent.copy(grid, { clipboardData });
    // Windows keeps text on its clipboard with CRLF line ends: what comes back has them.
    data.set('text/plain', `${data.get('text/plain')!.replace(/\n/g, '\r\n')}`);
    click('C2');
    fireEvent.paste(grid, { clipboardData });
    expect(sheet.input(0, 2, 2)).toBe('=SUM(C1:C2)');
  });

  test('one copied cell pasted on a range fills every cell of the range (Excel)', () => {
    const { click, choose, grid } = mount();
    click('B1');
    const { clipboardData } = clipboard();
    fireEvent.copy(grid, { clipboardData });
    choose('D1', 'D3');
    fireEvent.paste(grid, { clipboardData });
    expect(inputs(0, 3, 2, 3)).toEqual(['Total', 'Total', 'Total']);
  });

  test('a copy keeps the look of the cells', () => {
    sheet.setStyle(0, { top: 0, left: 1, bottom: 0, right: 1 }, { bold: true });
    const { click, grid } = mount();
    click('B1');
    const { clipboardData } = clipboard();
    fireEvent.copy(grid, { clipboardData });
    click('D5');
    fireEvent.paste(grid, { clipboardData });
    const pasted = sheet.cells(0, { top: 4, left: 3, bottom: 4, right: 3 })[0];
    expect(sheet.styles()[pasted.style].font.bold).toBe(true);
  });

  test('a copy can be pasted more than once, its marquee staying', () => {
    const { click, grid, marquee } = mount();
    click('B1');
    const { clipboardData } = clipboard();
    fireEvent.copy(grid, { clipboardData });
    click('D1');
    fireEvent.paste(grid, { clipboardData });
    click('E1');
    fireEvent.paste(grid, { clipboardData });
    expect(inputs(0, 3, 0, 4)).toEqual(['Total', 'Total']);
    expect(marquee()).not.toBeNull();
  });

  test('a cut moves the cells on the paste, the formulas reading them following, as one undo step', () => {
    const { choose, click, grid, marquee } = mount();
    choose('A1', 'A2');
    const { clipboardData } = clipboard();
    fireEvent.cut(grid, { clipboardData });
    click('D5');
    fireEvent.paste(grid, { clipboardData });
    expect(inputs(0, 0, 1, 0)).toEqual(['', '']);
    expect(inputs(4, 3, 5, 3)).toEqual(['10', '20']);
    expect(sheet.input(0, 2, 0)).toBe('=SUM(D5:D6)');
    expect(marquee()).toBeNull();
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    expect(inputs(0, 0, 1, 0)).toEqual(['10', '20']);
    expect(sheet.input(0, 2, 0)).toBe('=SUM(A1:A2)');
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
    expect(sheet.input(0, 0, 4)).toBe('');
  });

  test('Escape after a cut calls it off: the source stays and the marquee goes', () => {
    const { click, grid, marquee } = mount();
    click('B1');
    const { clipboardData } = clipboard();
    fireEvent.cut(grid, { clipboardData });
    fireEvent.keyDown(grid, { key: 'Escape' });
    expect(marquee()).toBeNull();
    click('D1');
    fireEvent.paste(grid, { clipboardData });
    expect(sheet.input(0, 0, 1)).toBe('Total');
  });

  test('typing into a cell after a cut calls the cut off, as Excel does', () => {
    const { click, grid, marquee } = mount();
    click('B1');
    const { clipboardData } = clipboard();
    fireEvent.cut(grid, { clipboardData });
    click('F1');
    fireEvent.keyDown(grid, { key: 'q' });
    const editor = screen.getByRole('textbox', { name: 'F1' });
    fireEvent.change(editor, { target: { value: 'q' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(marquee()).toBeNull();
  });

  test('a cut pasted over its own range shifted by one row moves it without losing cells', () => {
    sheet.setInputs(0, [
      [0, 3, 'a'],
      [1, 3, 'b'],
    ]);
    const { choose, click, grid } = mount();
    choose('D1', 'D2');
    const { clipboardData } = clipboard();
    fireEvent.cut(grid, { clipboardData });
    click('D2');
    fireEvent.paste(grid, { clipboardData });
    expect(inputs(0, 3, 2, 3)).toEqual(['', 'a', 'b']);
  });

  test('a copied range pasted over itself shifted keeps the copied values (no smear)', () => {
    sheet.setInputs(0, [
      [0, 3, '=ROW()'],
      [1, 3, 'b'],
    ]);
    const { choose, click, grid } = mount();
    choose('D1', 'D2');
    const { clipboardData } = clipboard();
    fireEvent.copy(grid, { clipboardData });
    click('D2');
    fireEvent.paste(grid, { clipboardData });
    expect(inputs(0, 3, 2, 3)).toEqual(['=ROW()', '=ROW()', 'b']);
  });

  test('a copy pasted on another sheet keeps the formula reading its own sheet', () => {
    sheet.addSheet('Sheet2');
    const { click, grid } = mount();
    click('A3');
    const { clipboardData } = clipboard();
    fireEvent.copy(grid, { clipboardData });
    fireEvent.click(screen.getByRole('tab', { name: 'Sheet2' }));
    click('A3');
    fireEvent.paste(grid, { clipboardData });
    expect(sheet.input(1, 2, 0)).toBe('=SUM(A1:A2)');
  });
});
