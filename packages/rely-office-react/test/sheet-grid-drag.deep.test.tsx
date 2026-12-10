// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Deep behavioural tests of the SheetGrid's drags: the fill handle, the edges of the headers and
// the headers themselves, measured against what Excel does.

import { fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { SheetGrid, type SheetGridHandle } from '../src/index.js';
import { createSheet, type SheetDocument } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

beforeAll(loadWasm);

let sheet: SheetDocument;

beforeEach(async () => {
  sheet = await createSheet({ locale: 'en' });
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
  const handle = () => grid.querySelector('.rely-sheet-fill-handle') as HTMLElement | null;
  /** Drag the fill handle of the selection over the cells named, letting go on the last. */
  const fill = (...over: string[]) => {
    fireEvent.mouseDown(handle()!);
    for (const name of over) fireEvent.mouseEnter(cell(name));
    fireEvent.mouseUp(window);
  };
  const nameBox = () => (screen.getByLabelText('Cell') as HTMLInputElement).value;
  const columnHeader = (name: string) => screen.getAllByRole('columnheader').find((element) => element.firstChild?.textContent === name)!;
  const rowHeader = (name: string) => screen.getAllByRole('rowheader').find((element) => element.firstChild?.textContent === name)!;
  return { ref, grid, cell, click, choose, handle, fill, nameBox, columnHeader, rowHeader };
}

const inputs = (top: number, left: number, bottom: number, right: number) => {
  const out: string[] = [];
  for (let row = top; row <= bottom; row += 1) for (let column = left; column <= right; column += 1) out.push(sheet.input(0, row, column));
  return out;
};
const shown = (top: number, left: number, bottom: number, right: number) => {
  const found = new Map(sheet.cells(0, { top, left, bottom, right }).map((cell) => [`${cell.row}:${cell.column}`, cell.display]));
  const out: string[] = [];
  for (let row = top; row <= bottom; row += 1) for (let column = left; column <= right; column += 1) out.push(found.get(`${row}:${column}`) ?? '');
  return out;
};

describe('the fill handle', () => {
  test('a single number dragged down is copied, as Excel does without Ctrl', () => {
    sheet.setInputs(0, [[0, 0, '10']]);
    const { click, fill } = mount();
    click('A1');
    fill('A2', 'A3', 'A4');
    expect(inputs(0, 0, 3, 0)).toEqual(['10', '10', '10', '10']);
  });

  test('two numbers continue as a series of their step', () => {
    sheet.setInputs(0, [
      [0, 0, '1'],
      [1, 0, '3'],
    ]);
    const { choose, fill, nameBox } = mount();
    choose('A1', 'A2');
    fill('A5');
    expect(inputs(0, 0, 4, 0)).toEqual(['1', '3', '5', '7', '9']);
    expect(nameBox()).toBe('A1:A5');
  });

  test('a decreasing series keeps decreasing', () => {
    sheet.setInputs(0, [
      [0, 0, '10'],
      [1, 0, '8'],
    ]);
    const { choose, fill } = mount();
    choose('A1', 'A2');
    fill('A4');
    expect(inputs(2, 0, 3, 0)).toEqual(['6', '4']);
  });

  test('a decimal step stays exact', () => {
    sheet.setInputs(0, [
      [0, 0, '0.1'],
      [1, 0, '0.2'],
    ]);
    const { choose, fill } = mount();
    choose('A1', 'A2');
    fill('A4');
    expect(shown(2, 0, 3, 0)).toEqual(['0.3', '0.4']);
  });

  test('a text ending in a number counts on', () => {
    sheet.setInputs(0, [[0, 0, 'Item1']]);
    const { click, fill } = mount();
    click('A1');
    fill('A3');
    expect(inputs(1, 0, 2, 0)).toEqual(['Item2', 'Item3']);
  });

  test('plain text is copied', () => {
    sheet.setInputs(0, [[0, 0, 'Total']]);
    const { click, fill } = mount();
    click('A1');
    fill('A3');
    expect(inputs(1, 0, 2, 0)).toEqual(['Total', 'Total']);
  });

  test('a day of the week continues the week, wrapping round', () => {
    sheet.setInputs(0, [[0, 0, 'Sat']]);
    const { click, fill } = mount();
    click('A1');
    fill('A3');
    expect(inputs(1, 0, 2, 0)).toEqual(['Sun', 'Mon']);
  });

  test('a month name continues the months', () => {
    sheet.setInputs(0, [[0, 0, 'January']]);
    const { click, fill } = mount();
    click('A1');
    fill('A3');
    expect(inputs(1, 0, 2, 0)).toEqual(['February', 'March']);
  });

  test('a formula dragged down moves its relative references and keeps the absolute ones', () => {
    sheet.setInputs(0, [
      [0, 0, '1'],
      [1, 0, '2'],
      [2, 0, '3'],
      [0, 1, '=A1*$A$1+A$1'],
    ]);
    const { click, fill } = mount();
    click('B1');
    fill('B3');
    expect(inputs(1, 1, 2, 1)).toEqual(['=A2*$A$1+A$1', '=A3*$A$1+A$1']);
    expect(shown(0, 1, 2, 1)).toEqual(['2', '3', '4']);
  });

  test('a formula dragged right moves its column references', () => {
    sheet.setInputs(0, [
      [0, 0, '1'],
      [0, 1, '2'],
      [0, 2, '3'],
      [1, 0, '=A1*2'],
    ]);
    const { click, fill } = mount();
    click('A2');
    fill('C2');
    expect(inputs(1, 1, 1, 2)).toEqual(['=B1*2', '=C1*2']);
    expect(shown(1, 0, 1, 2)).toEqual(['2', '4', '6']);
  });

  test('a drag up continues the series backwards', () => {
    sheet.setInputs(0, [
      [2, 0, '3'],
      [3, 0, '4'],
    ]);
    const { choose, fill } = mount();
    choose('A3', 'A4');
    fill('A1');
    expect(inputs(0, 0, 1, 0)).toEqual(['1', '2']);
  });

  test('a drag left continues the series backwards', () => {
    sheet.setInputs(0, [
      [0, 2, '3'],
      [0, 3, '4'],
    ]);
    const { choose, fill } = mount();
    choose('C1', 'D1');
    fill('A1');
    expect(inputs(0, 0, 0, 1)).toEqual(['1', '2']);
  });

  test('a row of values dragged down copies each column', () => {
    sheet.setInputs(0, [
      [0, 0, '1'],
      [0, 1, 'x'],
    ]);
    const { choose, fill } = mount();
    choose('A1', 'B1');
    fill('B3');
    expect(inputs(1, 0, 2, 1)).toEqual(['1', 'x', '1', 'x']);
  });

  test('a diagonal drag fills along the side the pointer went furthest', () => {
    sheet.setInputs(0, [[0, 0, '5']]);
    const { click, fill } = mount();
    click('A1');
    fill('B4');
    expect(inputs(0, 0, 3, 0)).toEqual(['5', '5', '5', '5']);
    expect(sheet.input(0, 3, 1)).toBe('');
  });

  test('the look of the source is filled too', () => {
    sheet.setInputs(0, [[0, 0, '5']]);
    sheet.setStyle(0, { top: 0, left: 0, bottom: 0, right: 0 }, { bold: true });
    const { click, fill } = mount();
    click('A1');
    fill('A3');
    const styles = sheet.styles();
    expect(sheet.cells(0, { top: 1, left: 0, bottom: 2, right: 0 }).map((cell) => styles[cell.style].font.bold)).toEqual([true, true]);
  });

  test('a fill is one undo step, and the redo puts it back', () => {
    sheet.setInputs(0, [
      [0, 0, '1'],
      [1, 0, '2'],
    ]);
    const { choose, fill, grid } = mount();
    choose('A1', 'A2');
    fill('A6');
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    expect(inputs(2, 0, 5, 0)).toEqual(['', '', '', '']);
    fireEvent.keyDown(grid, { key: 'y', ctrlKey: true });
    expect(inputs(2, 0, 5, 0)).toEqual(['3', '4', '5', '6']);
  });

  test('while dragging, the target is framed; letting go inside the source changes nothing', () => {
    sheet.setInputs(0, [[0, 0, '1']]);
    const { click, handle, cell, grid } = mount();
    click('A1');
    const before = sheet.canUndo();
    fireEvent.mouseDown(handle()!);
    fireEvent.mouseEnter(cell('A4'));
    expect(grid.querySelector('.rely-sheet-fill-target')).not.toBeNull();
    fireEvent.mouseEnter(cell('A1'));
    fireEvent.mouseUp(window);
    expect(grid.querySelector('.rely-sheet-fill-target')).toBeNull();
    expect(inputs(1, 0, 3, 0)).toEqual(['', '', '']);
    expect(sheet.canUndo()).toBe(before);
  });

  test('the selection drag does not start from the fill handle', () => {
    sheet.setInputs(0, [[0, 0, '1']]);
    const { click, fill, nameBox } = mount();
    click('A1');
    fill('A3');
    expect(nameBox()).toBe('A1:A3');
  });

  test('the handle is hidden while a cell is being typed into', () => {
    const { click, grid, handle } = mount();
    click('A1');
    expect(handle()).not.toBeNull();
    fireEvent.keyDown(grid, { key: 'F2' });
    expect(handle()).toBeNull();
  });

  test('the handle sits at the bottom-right corner of the selection', () => {
    const { choose, handle } = mount();
    choose('B2', 'C3');
    const style = handle()!.style;
    // Columns of 64 px and rows of 20 px by default: the corner of C3 is at (192, 60).
    expect(Number.parseFloat(style.left) + 4).toBe(3 * 64);
    expect(Number.parseFloat(style.top) + 4).toBe(3 * 20);
  });

  test('Ctrl+D with one cell chosen copies the cell above; Ctrl+R the cell to the left', () => {
    sheet.setInputs(0, [
      [0, 0, '=1+1'],
      [1, 1, 'left'],
    ]);
    const { click, grid } = mount();
    click('A2');
    fireEvent.keyDown(grid, { key: 'd', ctrlKey: true });
    expect(sheet.input(0, 1, 0)).toBe('=1+1');
    click('C2');
    fireEvent.keyDown(grid, { key: 'r', ctrlKey: true });
    expect(sheet.input(0, 1, 2)).toBe('left');
  });
});

describe('resizing columns and rows', () => {
  test('a drag of a column edge sets its width and is one undo step', () => {
    const { columnHeader, grid } = mount();
    const edge = columnHeader('C').querySelector('.rely-sheet-resize-column')!;
    fireEvent.mouseDown(edge, { clientX: 200 });
    fireEvent.mouseMove(window, { clientX: 236 });
    fireEvent.mouseUp(window);
    // 64 + 36 = 100 px, (100 - 5) / 7 = 13.57 characters.
    expect(sheet.sheets()[0].columnWidths).toEqual([[2, 13.57]]);
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    expect(sheet.sheets()[0].columnWidths).toEqual([]);
  });

  test('while the edge is dragged the header shows the new width before it is let go', () => {
    const { columnHeader } = mount();
    const header = columnHeader('C');
    fireEvent.mouseDown(header.querySelector('.rely-sheet-resize-column')!, { clientX: 200 });
    fireEvent.mouseMove(window, { clientX: 250 });
    expect(columnHeader('C').style.width).toBe('114px');
    fireEvent.mouseUp(window);
  });

  test('a column dragged narrower than nothing stops at the smallest size, not hidden', () => {
    const { columnHeader } = mount();
    fireEvent.mouseDown(columnHeader('B').querySelector('.rely-sheet-resize-column')!, { clientX: 200 });
    fireEvent.mouseMove(window, { clientX: -500 });
    fireEvent.mouseUp(window);
    const width = sheet.sheets()[0].columnWidths[0]?.[1];
    expect(width).toBeGreaterThan(0);
    expect(columnHeader('B')).toBeTruthy();
  });

  test('pressing a column edge without moving changes nothing and adds no undo step', () => {
    const { columnHeader } = mount();
    const before = sheet.canUndo();
    const edge = columnHeader('B').querySelector('.rely-sheet-resize-column')!;
    fireEvent.mouseDown(edge, { clientX: 200 });
    fireEvent.mouseUp(window);
    expect(sheet.sheets()[0].columnWidths).toEqual([]);
    expect(sheet.canUndo()).toBe(before);
  });

  test('pressing a column edge does not choose the column', () => {
    const { click, columnHeader, nameBox } = mount();
    click('A1');
    const edge = columnHeader('C').querySelector('.rely-sheet-resize-column')!;
    fireEvent.mouseDown(edge, { clientX: 200 });
    fireEvent.mouseMove(window, { clientX: 220 });
    fireEvent.mouseUp(window);
    expect(nameBox()).toBe('A1');
  });

  test('a double click on a column edge fits the widest text, an empty column goes back to default', () => {
    sheet.setInputs(0, [[0, 1, 'a rather long piece of text in B1']]);
    sheet.setColumnWidth(0, 2, 30);
    const { columnHeader } = mount();
    fireEvent.doubleClick(columnHeader('B').querySelector('.rely-sheet-resize-column')!);
    const widths = new Map(sheet.sheets()[0].columnWidths);
    expect(widths.get(1)).toBeGreaterThan(20);
    fireEvent.doubleClick(columnHeader('C').querySelector('.rely-sheet-resize-column')!);
    expect(new Map(sheet.sheets()[0].columnWidths).has(2)).toBe(false);
  });

  test('a drag of a row edge sets its height; a double click restores it', () => {
    const { rowHeader } = mount();
    fireEvent.mouseDown(rowHeader('3').querySelector('.rely-sheet-resize-row')!, { clientY: 100 });
    fireEvent.mouseMove(window, { clientY: 120 });
    fireEvent.mouseUp(window);
    expect(sheet.sheets()[0].rowHeights).toEqual([[2, 30]]);
    fireEvent.doubleClick(rowHeader('3').querySelector('.rely-sheet-resize-row')!);
    expect(sheet.sheets()[0].rowHeights).toEqual([]);
  });

  test('a wider column moves the cells right of it', () => {
    const { columnHeader, cell } = mount();
    fireEvent.mouseDown(columnHeader('A').querySelector('.rely-sheet-resize-column')!, { clientX: 64 });
    fireEvent.mouseMove(window, { clientX: 100 });
    fireEvent.mouseUp(window);
    expect(cell('B1').style.left).toBe('100px');
  });

  test('a row hidden from its menu is drawn no more and its marker shows it again', () => {
    sheet.setInputs(0, [[1, 0, 'two']]);
    const { rowHeader, grid } = mount();
    fireEvent.mouseDown(rowHeader('2'));
    fireEvent.mouseUp(window);
    fireEvent.contextMenu(rowHeader('2'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Hide row' }));
    expect(grid.querySelector('[role="gridcell"][aria-label="A2"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show hidden rows' }));
    expect(grid.querySelector('[role="gridcell"][aria-label="A2"]')).not.toBeNull();
  });
});

describe('choosing rows and columns from their headers', () => {
  test('a click on a column header chooses the whole column', () => {
    sheet.setInputs(0, [[3, 1, 'x']]);
    const { columnHeader, ref } = mount();
    fireEvent.mouseDown(columnHeader('B'));
    fireEvent.mouseUp(window);
    const window_ = ref.current!.selection;
    expect(window_.left).toBe(1);
    expect(window_.right).toBe(1);
    expect(window_.top).toBe(0);
    expect(window_.bottom).toBeGreaterThan(50);
    expect(columnHeader('B').className).toContain('rely-sheet-header-whole');
  });

  test('a click on a row header chooses the whole row', () => {
    const { rowHeader, ref } = mount();
    fireEvent.mouseDown(rowHeader('4'));
    fireEvent.mouseUp(window);
    const chosen = ref.current!.selection;
    expect(chosen.top).toBe(3);
    expect(chosen.bottom).toBe(3);
    expect(chosen.left).toBe(0);
    expect(chosen.right).toBeGreaterThan(10);
  });

  test('Shift+click on another column header chooses the columns between', () => {
    const { columnHeader, ref } = mount();
    fireEvent.mouseDown(columnHeader('B'));
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(columnHeader('D'), { shiftKey: true });
    fireEvent.mouseUp(window);
    expect(ref.current!.selection.left).toBe(1);
    expect(ref.current!.selection.right).toBe(3);
  });

  test('Shift+click on a column header from a single cell chooses the columns from that cell (Excel)', () => {
    const { click, columnHeader, ref } = mount();
    click('B3');
    fireEvent.mouseDown(columnHeader('D'), { shiftKey: true });
    fireEvent.mouseUp(window);
    expect(ref.current!.selection.left).toBe(1);
    expect(ref.current!.selection.right).toBe(3);
  });

  test('a drag across column headers chooses the columns passed over (Excel)', () => {
    const { columnHeader, ref } = mount();
    fireEvent.mouseDown(columnHeader('A'), { clientX: 30 });
    fireEvent.mouseEnter(columnHeader('C'));
    fireEvent.mouseMove(window, { clientX: 160 });
    fireEvent.mouseUp(window);
    expect(ref.current!.selection.left).toBe(0);
    expect(ref.current!.selection.right).toBe(2);
  });

  test('a drag across row headers chooses the rows passed over (Excel)', () => {
    const { rowHeader, ref } = mount();
    fireEvent.mouseDown(rowHeader('2'), { clientY: 30 });
    fireEvent.mouseEnter(rowHeader('5'));
    fireEvent.mouseMove(window, { clientY: 90 });
    fireEvent.mouseUp(window);
    expect(ref.current!.selection.top).toBe(1);
    expect(ref.current!.selection.bottom).toBe(4);
  });

  test('a click on the corner chooses the whole sheet (Excel)', () => {
    const { ref } = mount();
    const corner = document.querySelector('.rely-sheet-corner')!;
    fireEvent.mouseDown(corner);
    fireEvent.click(corner);
    expect(ref.current!.selection.top).toBe(0);
    expect(ref.current!.selection.left).toBe(0);
    expect(ref.current!.selection.bottom).toBeGreaterThan(10);
    expect(ref.current!.selection.right).toBeGreaterThan(5);
  });

  test('Delete on a chosen column clears the column', () => {
    sheet.setInputs(0, [
      [0, 1, 'a'],
      [9, 1, 'b'],
      [0, 0, 'keep'],
    ]);
    const { columnHeader, grid } = mount();
    fireEvent.mouseDown(columnHeader('B'));
    fireEvent.mouseUp(window);
    fireEvent.keyDown(grid, { key: 'Delete' });
    expect(sheet.input(0, 0, 1)).toBe('');
    expect(sheet.input(0, 9, 1)).toBe('');
    expect(sheet.input(0, 0, 0)).toBe('keep');
  });

  test('typing after choosing a column writes its first cell', () => {
    const { columnHeader, grid } = mount();
    fireEvent.mouseDown(columnHeader('C'));
    fireEvent.mouseUp(window);
    fireEvent.keyDown(grid, { key: 'q' });
    const editor = screen.getByRole('textbox', { name: 'C1' }) as HTMLInputElement;
    fireEvent.change(editor, { target: { value: 'q' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(sheet.input(0, 0, 2)).toBe('q');
  });

  test('a chosen row header dragged lower moves the row there', () => {
    sheet.setInputs(0, [
      [0, 0, 'one'],
      [1, 0, 'two'],
      [2, 0, 'three'],
    ]);
    const { rowHeader } = mount();
    fireEvent.mouseDown(rowHeader('1'));
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(rowHeader('1'), { clientY: 10 });
    fireEvent.mouseMove(window, { clientY: 60 });
    fireEvent.mouseUp(window);
    expect(inputs(0, 0, 2, 0)).toEqual(['two', 'three', 'one']);
  });

  test('Shift+Space chooses the rows and Ctrl+Space the columns of the selection', () => {
    const { click, grid, ref } = mount();
    click('B2');
    fireEvent.keyDown(grid, { key: ' ', shiftKey: true });
    expect(ref.current!.selection.top).toBe(1);
    expect(ref.current!.selection.left).toBe(0);
    click('C3');
    fireEvent.keyDown(grid, { key: ' ', ctrlKey: true });
    expect(ref.current!.selection.left).toBe(2);
    expect(ref.current!.selection.top).toBe(0);
  });
});
