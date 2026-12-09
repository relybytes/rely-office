// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// What the SheetGrid makes of a value typed or pasted, against what Excel does: dates, times,
// percentages, currencies and numbers in the notations Excel copies.

import { fireEvent, render, screen } from '@testing-library/react';
import { SheetGrid } from '../src/index.js';
import { createSheet, type SheetDocument } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

beforeAll(loadWasm);

let sheet: SheetDocument;

beforeEach(async () => {
  sheet = await createSheet({ locale: 'en' });
});

afterEach(() => sheet.free());

function mount() {
  render(<SheetGrid sheet={sheet} />);
  const grid = screen.getByRole('grid');
  const click = (name: string) => {
    const found = grid.querySelector(`[role="gridcell"][aria-label="${name}"]`);
    if (!found) throw new Error(`no cell ${name}`);
    fireEvent.mouseDown(found);
    fireEvent.mouseUp(window);
  };
  /** Type into the active cell as a user does: the first key opens the editor. */
  const typeInto = (name: string, text: string) => {
    fireEvent.keyDown(grid, { key: text[0] });
    const input = screen.getByRole('textbox', { name }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: text, selectionStart: text.length } });
    fireEvent.keyDown(input, { key: 'Enter' });
  };
  const paste = (text: string) => {
    fireEvent.paste(grid, {
      clipboardData: { getData: (type: string) => (type === 'text/plain' ? text : ''), types: ['text/plain'], files: [] },
    });
  };
  return { click, typeInto, paste };
}

const shown = (row: number, column: number) =>
  sheet.cells(0, { top: row, left: column, bottom: row, right: column })[0]?.display ?? '';
const kinds = (row: number, left: number, right: number) => {
  const found = new Map(sheet.cells(0, { top: row, left, bottom: row, right }).map((cell) => [cell.column, cell.kind]));
  const out: string[] = [];
  for (let column = left; column <= right; column += 1) out.push(found.get(column) ?? 'empty');
  return out;
};

describe('typing into cells', () => {
  test('a percentage typed keeps showing as a percentage', () => {
    const { click, typeInto } = mount();
    click('D1');
    typeInto('D1', '50%');
    expect(kinds(0, 3, 3)).toEqual(['number']);
    expect(shown(0, 3)).toBe('50%');
  });

  test('a date typed in the order of the locale is a date value, not text', () => {
    const { click, typeInto } = mount();
    click('D1');
    typeInto('D1', '1/2/2024');
    expect(kinds(0, 3, 3)).toEqual(['number']);
    expect(shown(0, 3)).toBe('01/02/2024');
    expect(sheet.input(0, 0, 3)).toBe('45293');
  });

  test('a currency amount typed with its symbol is a number in a currency format', () => {
    const { click, typeInto } = mount();
    click('D1');
    typeInto('D1', '$5');
    expect(kinds(0, 3, 3)).toEqual(['number']);
    expect(shown(0, 3)).toBe('$5');
  });
});

describe('pasting text from Excel and elsewhere', () => {
  test('numbers formatted as Excel copies them are pasted as numbers', () => {
    const { click, paste } = mount();
    click('D1');
    paste('1,234.50\t-7\t3.5E+3\t(5)');
    expect(kinds(0, 3, 6)).toEqual(['number', 'number', 'number', 'number']);
    expect(shown(0, 5)).toBe('3500');
    expect(shown(0, 6)).toBe('-5');
  });

  test('a percentage copied from Excel is pasted as a percentage', () => {
    const { click, paste } = mount();
    click('D1');
    paste('12%');
    expect(kinds(0, 3, 3)).toEqual(['number']);
    expect(shown(0, 3)).toBe('12%');
  });

  test('dates and times copied from Excel are pasted as dates and times', () => {
    const { click, paste } = mount();
    click('D1');
    paste('3/15/2024\t2024-01-15\t12:30');
    expect(kinds(0, 3, 5)).toEqual(['number', 'number', 'number']);
    expect(shown(0, 4)).toBe('01/15/2024');
    expect(shown(0, 5)).toBe('12:30');
  });
});

describe('a new workbook', () => {
  test('names its first sheet in its locale', async () => {
    expect(sheet.sheets()[0].name).toBe('Sheet1');
    const italian = await createSheet({ locale: 'it' });
    expect(italian.sheets()[0].name).toBe('Foglio1');
    italian.free();
  });
});
