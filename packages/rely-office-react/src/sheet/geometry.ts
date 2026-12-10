// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import type { CellRange, CellWindow } from '../model.js';

/** A cell of the grid, zero-based. */
export interface CellPosition {
  row: number;
  column: number;
}

/** The letters of a column: 0 is A, 25 is Z, 26 is AA. */
export function columnName(column: number): string {
  let name = '';
  let rest = column + 1;
  while (rest > 0) {
    const digit = (rest - 1) % 26;
    name = String.fromCharCode(65 + digit) + name;
    rest = Math.floor((rest - 1) / 26);
  }
  return name;
}

/** A cell's name as a formula writes it: B3 for row 2, column 1. */
export function cellName({ row, column }: CellPosition): string {
  return `${columnName(column)}${row + 1}`;
}

/** The cell a name like `B3` or `aa10` names, or null. */
export function parseCellName(name: string): CellPosition | null {
  const match = /^\s*([A-Za-z]{1,3})(\d{1,7})\s*$/.exec(name);
  if (!match) return null;
  const column = [...match[1].toUpperCase()].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0) - 1;
  const row = Number(match[2]) - 1;
  return row < 0 ? null : { row, column };
}

/** The window two corners span, whatever order they are in. */
export function windowBetween(anchor: CellPosition, focus: CellPosition): CellWindow {
  return {
    top: Math.min(anchor.row, focus.row),
    bottom: Math.max(anchor.row, focus.row),
    left: Math.min(anchor.column, focus.column),
    right: Math.max(anchor.column, focus.column),
  };
}

/** A window grown to cover every merge it touches, as a spreadsheet selects. */
export function coverMerges(window: CellWindow, merges: CellRange[]): CellWindow {
  let current = { ...window };
  let grown = true;
  while (grown) {
    grown = false;
    for (const merge of merges) {
      const touches =
        merge.firstRow <= current.bottom &&
        merge.lastRow >= current.top &&
        merge.firstColumn <= current.right &&
        merge.lastColumn >= current.left;
      if (!touches) continue;
      const next = {
        top: Math.min(current.top, merge.firstRow),
        bottom: Math.max(current.bottom, merge.lastRow),
        left: Math.min(current.left, merge.firstColumn),
        right: Math.max(current.right, merge.lastColumn),
      };
      if (next.top !== current.top || next.bottom !== current.bottom || next.left !== current.left || next.right !== current.right) {
        current = next;
        grown = true;
      }
    }
  }
  return current;
}

/**
 * Where dragging the fill handle of a source to a cell fills: the source grown towards the
 * cell along the side the pointer went furthest past, as a spreadsheet's fill handle does.
 */
export function fillTarget(source: CellWindow, { row, column }: CellPosition): CellWindow {
  const down = row - source.bottom;
  const up = source.top - row;
  const right = column - source.right;
  const left = source.left - column;
  const vertical = Math.max(down, up);
  const horizontal = Math.max(right, left);
  if (vertical <= 0 && horizontal <= 0) return source;
  if (vertical >= horizontal) return down > 0 ? { ...source, bottom: row } : { ...source, top: row };
  return right > 0 ? { ...source, right: column } : { ...source, left: column };
}

/** A width in pixels as Excel's characters, the inverse of `columnWidthPixels`. */
export function columnWidthCharacters(pixels: number): number {
  return Math.max(0, Math.round(((pixels - 5) / 7) * 100) / 100);
}

/** A height in pixels as points, the inverse of `rowHeightPixels`. */
export function rowHeightPoints(pixels: number): number {
  return Math.max(0, Math.round(((pixels * 72) / 96) * 100) / 100);
}

/** Excel's column width in characters as pixels, for its default font. */
export function columnWidthPixels(characters: number): number {
  return Math.round(characters * 7 + 5);
}

/** A row height in points as pixels. */
export function rowHeightPixels(points: number): number {
  return Math.round((points * 96) / 72);
}

/**
 * One axis of the grid: rows or columns of a default size, some of a size of their own.
 * Offsets are sums of sizes from the first; the overrides are few, so they are summed directly.
 */
export class GridAxis {
  /** The indexes of a size of their own, in order. */
  private readonly indexes: number[];
  /** The sizes of their own, by index. */
  private readonly sizes: Map<number, number>;
  /** `deltas[k]`: what the first `k` overrides add to the default sizes before them. */
  private readonly deltas: number[];
  private readonly smallest: number;

  constructor(
    readonly defaultSize: number,
    sizes: Iterable<[number, number]>,
  ) {
    const overrides = [...new Map(sizes)].filter(([, size]) => size !== defaultSize).sort((a, b) => a[0] - b[0]);
    // Offsets are asked for every cell drawn: a workbook from Excel often gives every row a
    // height of its own, so they come from running sums found by a binary search, not a scan.
    this.indexes = overrides.map(([at]) => at);
    this.sizes = new Map(overrides);
    this.deltas = [0];
    for (const [, size] of overrides) this.deltas.push(this.deltas[this.deltas.length - 1]! + size - defaultSize);
    this.smallest = overrides.reduce((smallest, [, size]) => (size > 0 ? Math.min(smallest, size) : smallest), defaultSize);
  }

  size(index: number): number {
    return this.sizes.get(index) ?? this.defaultSize;
  }

  /** Where an index starts. */
  offset(index: number): number {
    // How many overrides come before `index`.
    let low = 0;
    let high = this.indexes.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.indexes[middle]! < index) low = middle + 1;
      else high = middle;
    }
    return index * this.defaultSize + this.deltas[low]!;
  }

  /** The index at an offset; past the end, the index the offset would reach. */
  indexAt(offset: number): number {
    let low = 0;
    let high = Math.max(1, Math.ceil(offset / Math.max(1, this.smallest)) + 1);
    while (this.offset(high) <= offset) high *= 2;
    while (low < high) {
      const middle = Math.floor((low + high + 1) / 2);
      if (this.offset(middle) <= offset) low = middle;
      else high = middle - 1;
    }
    return low;
  }
}

/** Cells as tab separated text, as spreadsheets put them on the clipboard. */
export function toTabSeparated(rows: string[][]): string {
  const quote = (value: string): string =>
    /[\t\n"]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  return rows.map((row) => row.map(quote).join('\t')).join('\n');
}

/**
 * Whether the quote at `start` opens a field quoted as a whole: its closing quote ends the
 * field. A quote that does not wrap the whole field, or is never closed, is plain text.
 */
function opensQuotedField(text: string, start: number): boolean {
  for (let index = start + 1; index < text.length; index += 1) {
    if (text[index] !== '"') continue;
    if (text[index + 1] === '"') {
      index += 1;
      continue;
    }
    const next = text[index + 1];
    return next === undefined || next === '\t' || next === '\n';
  }
  return false;
}

/** Tab separated text from the clipboard as rows of cells, quoted fields included. */
export function parseTabSeparated(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const normalised = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  for (let index = 0; index < normalised.length; index += 1) {
    const character = normalised[index];
    if (quoted) {
      if (character === '"' && normalised[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"' && field.length === 0 && opensQuotedField(normalised, index)) {
      quoted = true;
    } else if (character === '\t') {
      row.push(field);
      field = '';
    } else if (character === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }
  row.push(field);
  rows.push(row);
  return rows;
}

/** The window a name like `B2`, `b2:c4` or `C4:B2` names, as the name box takes it, or null. */
export function parseRangeName(name: string): CellWindow | null {
  const [first, second, ...rest] = name.split(':');
  if (first === undefined || rest.length > 0) return null;
  const from = parseCellName(first);
  const to = second === undefined ? from : parseCellName(second);
  if (!from || !to) return null;
  return windowBetween(from, to);
}

/**
 * The cells of the first table of an HTML clipboard, as rows of their text: what a page or a
 * spreadsheet that puts no plain text on the clipboard gives. Null when there is no table.
 */
export function htmlTableRows(html: string): string[][] | null {
  if (typeof DOMParser === 'undefined') return null;
  const table = new DOMParser().parseFromString(html, 'text/html').querySelector('table');
  if (!table) return null;
  const rows = [...table.querySelectorAll('tr')].map((row) =>
    [...row.querySelectorAll('td, th')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim()),
  );
  const filled = rows.filter((row) => row.length > 0);
  return filled.length > 0 ? filled : null;
}

/**
 * A formula written `rows` rows and `columns` columns away, its relative references moved as a
 * paste or Ctrl+Enter moves them: `$` keeps a row or a column, a reference moved off the sheet
 * becomes `#REF!`, and what stands in quotes is left alone.
 */
export function shiftFormula(formula: string, rows: number, columns: number): string {
  if (!formula.startsWith('=') || (rows === 0 && columns === 0)) return formula;
  const reference = /(^|[^A-Za-z0-9_.$])(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![A-Za-z0-9_(])/g;
  const shift = (part: string) =>
    part.replace(reference, (_whole: string, before: string, fixedColumn: string, letters: string, fixedRow: string, digits: string) => {
      const column = [...letters.toUpperCase()].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0) - 1;
      const row = Number(digits) - 1;
      const movedColumn = fixedColumn ? column : column + columns;
      const movedRow = fixedRow ? row : row + rows;
      if (movedColumn < 0 || movedRow < 0) return `${before}#REF!`;
      return `${before}${fixedColumn}${columnName(movedColumn)}${fixedRow}${movedRow + 1}`;
    });
  // Texts in double quotes and sheet names in single quotes are kept as they are.
  return formula
    .split(/("(?:[^"]|"")*"|'(?:[^']|'')*')/)
    .map((part, index) => (index % 2 === 1 ? part : shift(part)))
    .join('');
}
