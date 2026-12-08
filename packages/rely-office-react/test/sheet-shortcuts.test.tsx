// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { act, fireEvent, render, screen } from '@testing-library/react';
import { SheetGrid } from '../src/index.js';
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

afterEach(() => {
  sheet.free();
  vi.useRealTimers();
});

function mount(props: Partial<Parameters<typeof SheetGrid>[0]> = {}) {
  render(<SheetGrid sheet={sheet} {...props} />);
  const grid = screen.getByRole('grid');
  const cell = (name: string) => {
    const found = grid.querySelector(`[role="gridcell"][aria-label="${name}"]`);
    if (!found) throw new Error(`no cell ${name}`);
    return found as HTMLElement;
  };
  // A query by selector: a query by role over hundreds of cells is slow in jsdom.
  const chosen = () =>
    [...grid.querySelectorAll('[role="gridcell"][aria-selected="true"]')].map((element) => element.getAttribute('aria-label'));
  return { grid, cell, chosen };
}

function clipboard() {
  const data = new Map<string, string>();
  return {
    data,
    clipboardData: {
      setData: (type: string, value: string) => data.set(type, value),
      getData: (type: string) => data.get(type) ?? '',
      files: [],
    },
  };
}

describe('SheetGrid keyboard shortcuts', () => {
  test('a cut and a paste in the workbook move the cells, the formulas following them, as one undo step', () => {
    const { grid, cell } = mount();
    fireEvent.mouseDown(cell('A1'));
    fireEvent.mouseDown(cell('A3'), { shiftKey: true });
    const { data, clipboardData } = clipboard();

    fireEvent.cut(grid, { clipboardData });
    expect(data.get('text/plain')).toBe('10\n20\n30');
    // Nothing goes before the paste, and the range is framed.
    expect(sheet.input(0, 0, 0)).toBe('10');
    expect(grid.querySelector('.rely-sheet-marquee[data-mode="cut"]')).not.toBeNull();

    fireEvent.mouseDown(cell('C2'));
    fireEvent.paste(grid, { clipboardData });
    expect(sheet.input(0, 1, 2)).toBe('10');
    // The sum was cut with the cells it adds, so it adds them where they went, as in Excel.
    expect(sheet.input(0, 3, 2)).toBe('=SOMMA(C2:C3)');
    expect(sheet.input(0, 0, 0)).toBe('');
    expect(sheet.input(0, 2, 0)).toBe('');
    expect(grid.querySelector('.rely-sheet-marquee')).toBeNull();

    // A cut pastes once: a second paste of the same text writes it as typed values.
    fireEvent.mouseDown(cell('E1'));
    fireEvent.paste(grid, { clipboardData });
    expect(sheet.input(0, 0, 4)).toBe('10');
    expect(sheet.input(0, 3, 2)).toBe('=SOMMA(C2:C3)');

    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true });
    expect(sheet.input(0, 0, 0)).toBe('10');
    expect(sheet.input(0, 2, 0)).toBe('=SOMMA(A1:A2)');
    expect(sheet.input(0, 1, 2)).toBe('');
  });

  test('Escape takes the copy frame away, calls off a cut and shrinks the selection', () => {
    const { grid, cell, chosen } = mount();
    fireEvent.mouseDown(cell('A1'));
    fireEvent.mouseDown(cell('A2'), { shiftKey: true });
    const { clipboardData } = clipboard();
    fireEvent.cut(grid, { clipboardData });
    expect(grid.querySelector('.rely-sheet-marquee')).not.toBeNull();

    fireEvent.keyDown(grid, { key: 'Escape' });
    expect(grid.querySelector('.rely-sheet-marquee')).toBeNull();
    expect(chosen()).toEqual(['A1']);

    // The cut was called off: its paste no longer moves anything.
    fireEvent.mouseDown(cell('D1'));
    fireEvent.paste(grid, { clipboardData });
    expect(sheet.input(0, 0, 0)).toBe('10');
    expect(sheet.input(0, 0, 3)).toBe('10');

    fireEvent.copy(grid, { clipboardData });
    expect(grid.querySelector('.rely-sheet-marquee[data-mode="copy"]')).not.toBeNull();
  });

  test('Ctrl+A chooses the used range, then the whole sheet', () => {
    const { grid, cell, chosen } = mount();
    fireEvent.mouseDown(cell('A1'));
    const event = fireEvent.keyDown(grid, { key: 'a', ctrlKey: true });
    expect(event).toBe(false);
    expect(chosen().sort()).toEqual(['A1', 'A2', 'A3', 'B1', 'B2', 'B3']);
    fireEvent.keyDown(grid, { key: 'a', metaKey: true });
    expect(chosen().length).toBeGreaterThan(6);
    expect(chosen()).toContain('E9');
  });

  test('AltGr types a character into the cell, Ctrl+Alt is no command', () => {
    const { grid, cell } = mount();
    fireEvent.mouseDown(cell('C1'));
    fireEvent.keyDown(grid, { key: '@', ctrlKey: true, altKey: true });
    const editor = screen.getByRole('textbox', { name: 'C1' }) as HTMLInputElement;
    expect(editor.value).toBe('@');
    fireEvent.keyDown(editor, { key: 'Escape' });

    // AltGr+Z writes a z, it does not undo.
    sheet.setInput(0, 4, 4, '1');
    fireEvent.keyDown(grid, { key: 'z', ctrlKey: true, altKey: true });
    expect(sheet.input(0, 4, 4)).toBe('1');
  });

  test('a copy or a cut from the cell editor copies the text chosen there', () => {
    const { grid, cell } = mount();
    fireEvent.mouseDown(cell('B1'));
    fireEvent.keyDown(grid, { key: 'F2' });
    const editor = screen.getByRole('textbox', { name: 'B1' }) as HTMLInputElement;
    const { data, clipboardData } = clipboard();

    const copy = fireEvent.copy(editor, { clipboardData });
    expect(copy).toBe(true);
    expect(data.size).toBe(0);
    const cut = fireEvent.cut(editor, { clipboardData });
    expect(cut).toBe(true);
    expect(sheet.input(0, 0, 1)).toBe('Totale');
    expect(grid.querySelector('.rely-sheet-marquee')).toBeNull();
  });

  test('Ctrl+C without a copy event writes the clipboard itself (Safari)', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    const navigator = globalThis.navigator as Navigator & { clipboard?: unknown };
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    try {
      const { grid, cell } = mount();
      fireEvent.mouseDown(cell('A1'));
      fireEvent.mouseDown(cell('A2'), { shiftKey: true });
      const pressed = fireEvent.keyDown(grid, { key: 'c', metaKey: true });
      // The key is left to the browser, whose copy event would come first.
      expect(pressed).toBe(true);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      expect(writeText).toHaveBeenCalledWith('10\n20');
      expect(grid.querySelector('.rely-sheet-marquee[data-mode="copy"]')).not.toBeNull();

      // When the copy event comes, it does the work and the fallback stays quiet.
      writeText.mockClear();
      fireEvent.keyDown(grid, { key: 'c', ctrlKey: true });
      fireEvent.copy(grid, { clipboardData: clipboard().clipboardData });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      expect(writeText).not.toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  test('Ctrl+S calls the host and never reaches the browser; Ctrl+D and Ctrl+R never do either', () => {
    const onSaveShortcut = vi.fn();
    const { grid, cell } = mount({ onSaveShortcut });
    fireEvent.mouseDown(cell('A1'));
    expect(fireEvent.keyDown(grid, { key: 's', ctrlKey: true })).toBe(false);
    expect(onSaveShortcut).toHaveBeenCalledTimes(1);
    // From the formula bar too.
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Contents' }), { key: 'S', metaKey: true });
    expect(onSaveShortcut).toHaveBeenCalledTimes(2);

    // Ctrl+D on one cell fills it from the cell above; on the first row it does nothing.
    expect(fireEvent.keyDown(grid, { key: 'd', ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(grid, { key: 'r', ctrlKey: true })).toBe(false);
    fireEvent.mouseDown(cell('B2'));
    fireEvent.keyDown(grid, { key: 'd', ctrlKey: true });
    expect(sheet.input(0, 1, 1)).toBe('Totale');
    fireEvent.mouseDown(cell('C1'));
    fireEvent.keyDown(grid, { key: 'r', ctrlKey: true });
    expect(sheet.input(0, 0, 2)).toBe('Totale');
  });

  test('Ctrl+Arrow jumps to the edge of the data, Ctrl+End to the last used cell', () => {
    sheet.setInput(0, 0, 4, 'x');
    const { grid, cell, chosen } = mount();
    fireEvent.mouseDown(cell('A1'));
    fireEvent.keyDown(grid, { key: 'ArrowDown', ctrlKey: true });
    expect(chosen()).toEqual(['A3']);
    fireEvent.keyDown(grid, { key: 'ArrowDown', ctrlKey: true });
    expect(chosen()).toEqual(['A3']);
    fireEvent.keyDown(grid, { key: 'ArrowUp', metaKey: true, shiftKey: true });
    expect(chosen()).toEqual(['A1', 'A2', 'A3']);
    fireEvent.mouseDown(cell('A1'));
    fireEvent.keyDown(grid, { key: 'ArrowRight', ctrlKey: true });
    expect(chosen()).toEqual(['B1']);
    // Past a gap, the next filled cell.
    fireEvent.keyDown(grid, { key: 'ArrowRight', ctrlKey: true });
    expect(chosen()).toEqual(['E1']);
    fireEvent.keyDown(grid, { key: 'ArrowLeft', ctrlKey: true });
    expect(chosen()).toEqual(['B1']);
    fireEvent.keyDown(grid, { key: 'End', ctrlKey: true });
    expect(chosen()).toEqual(['E3']);
  });

  test('Home, Ctrl+Home and the page keys move', () => {
    const { grid, cell, chosen } = mount();
    fireEvent.mouseDown(cell('E3'));
    fireEvent.keyDown(grid, { key: 'Home' });
    expect(chosen()).toEqual(['A3']);
    fireEvent.mouseDown(cell('C2'));
    fireEvent.keyDown(grid, { key: 'Home', ctrlKey: true });
    expect(chosen()).toEqual(['A1']);
    fireEvent.keyDown(grid, { key: 'PageDown' });
    expect(chosen()).not.toEqual(['A1']);
    fireEvent.keyDown(grid, { key: 'PageUp' });
    expect(chosen()).toEqual(['A1']);
  });

  test('a read-only grid still keeps Ctrl+S and Ctrl+R from the browser', () => {
    const { grid } = mount({ editable: false });
    expect(fireEvent.keyDown(grid, { key: 's', ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(grid, { key: 'r', ctrlKey: true })).toBe(false);
  });
});
