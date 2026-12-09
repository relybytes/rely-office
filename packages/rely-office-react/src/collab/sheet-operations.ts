// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// The operations of a shared spreadsheet and how one moves past another. A room orders them,
// and every client applies the same ones in the same order to the same file; `transformSheetOperation`
// is what makes an operation made before another apply where its author meant it to.

import type {
  CellRange,
  CellWindow,
  ChartDefinition,
  ChartPlacement,
  Condition,
  ConditionalFormat,
  DataValidation,
  PivotTableDefinition,
  ScaleValue,
  SheetRegion,
} from '../model.js';
import { movedIndex, offsetFormula, removeFormulaSheet, renameFormulaSheet, shiftFormula } from './formula-references.js';

/** The calls of a `SheetDocument` that change it, and so travel between clients. */
export const SHEET_MUTATORS = [
  'setInput',
  'setInputs',
  'setFormat',
  'setColumnWidth',
  'clearRange',
  'setStyle',
  'setBorders',
  'clearStyles',
  'setDefinedName',
  'removeDefinedName',
  'addChart',
  'setChart',
  'removeChart',
  'setComment',
  'mergeCells',
  'unmergeCells',
  'setRowHeight',
  'copyRange',
  'moveRange',
  'insertRows',
  'deleteRows',
  'insertColumns',
  'deleteColumns',
  'moveRows',
  'moveColumns',
  'setRowsHidden',
  'setColumnsHidden',
  'setRowHeights',
  'setColumnWidths',
  'copyStyles',
  'addSheet',
  'renameSheet',
  'removeSheet',
  'setConditionalFormats',
  'setValidations',
  'fillRange',
  'setFrozen',
  'sortRange',
  'setAutoFilter',
  'setFilterColumn',
  'restoreRegion',
  'startCommentThread',
  'replyToComment',
  'setCommentResolved',
  'removeCommentReply',
  'addPivotTable',
  'setPivotTable',
  'refreshPivotTable',
  'refreshPivotTables',
  'removePivotTable',
  'restoreSheet',
  'duplicateSheet',
  'moveSheet',
  'setSheetHidden',
  'setSheetTabColor',
] as const;

export type SheetMutator = (typeof SHEET_MUTATORS)[number];

/** One change to a shared workbook: the call, its arguments and the locale its text was typed in. */
export interface SheetOperation {
  method: SheetMutator;
  args: unknown[];
  locale: 'it' | 'en';
  /**
   * The name the sheet of a row or column insertion or deletion, a rename or a removal had when
   * the change was made, so the formulas of the others that name that sheet move with it.
   */
  sheetName?: string;
  /**
   * What an undo puts back over the others: an input, a rule list, a name or a chart that another
   * client changed after it was taken is left as they made it.
   */
  guarded?: boolean;
  /**
   * The rows or columns an undo puts back just before this operation, which its positions
   * already count: the others' changes are moved around them before this one moves past them.
   */
  follows?: RestoredBand;
  /**
   * The place of the sheet an undo puts back just before this operation, which its sheet indexes
   * already count: the others' changes, made without that sheet, are moved past it first.
   */
  restoredSheet?: number;
  /**
   * For a `restoreSheet`: the sheets the others renamed (`[from, to]`) or removed (`[name, null]`)
   * after its snapshot was taken, in order. Its snapshot is opaque, so the formulas of the sheet
   * put back are renamed (or broken to `#REF!`) after it is restored, as the workbook did to every
   * other formula.
   */
  sheetRenames?: [string, string | null][];
}

/** Rows or columns an undo inserts again, as the operations after it in the same undo see them. */
export interface RestoredBand {
  sheet: number;
  axis: 'row' | 'column';
  at: number;
  count: number;
}

/** The calls whose sheet the formulas of others may name, and so carry its name. */
export const SHEET_NAMED_MUTATORS: ReadonlySet<SheetMutator> = new Set<SheetMutator>([
  'insertRows',
  'deleteRows',
  'insertColumns',
  'deleteColumns',
  'moveRows',
  'moveColumns',
  'renameSheet',
  'removeSheet',
]);

const MUTATOR_SET: ReadonlySet<string> = new Set(SHEET_MUTATORS);

/** Whether a name is a call that changes a workbook. */
export function isSheetMutator(name: string | symbol): name is SheetMutator {
  return typeof name === 'string' && MUTATOR_SET.has(name);
}

type Axis = 'row' | 'column';

/**
 * A structural change: rows or columns inserted or deleted on a sheet, or, with `to`, the
 * `count` rows or columns from `at` moved before the one `to` names (`inserted` is then false).
 */
interface Shift {
  sheet: number;
  sheetName?: string;
  axis: Axis;
  at: number;
  count: number;
  inserted: boolean;
  to?: number;
}

/** What a shift moves an index or a span by. */
type IndexShift = Pick<Shift, 'at' | 'count' | 'inserted' | 'to'>;

function structural(operation: SheetOperation): Shift | null {
  const [sheet, at, count = 1, to] = operation.args as [number, number, number | undefined, number | undefined];
  const named = operation.sheetName === undefined ? {} : { sheetName: operation.sheetName };
  switch (operation.method) {
    case 'moveRows':
      return { sheet, ...named, axis: 'row', at, count, inserted: false, to: to ?? at };
    case 'moveColumns':
      return { sheet, ...named, axis: 'column', at, count, inserted: false, to: to ?? at };
    case 'insertRows':
      return { sheet, ...named, axis: 'row', at, count, inserted: true };
    case 'deleteRows':
      return { sheet, ...named, axis: 'row', at, count, inserted: false };
    case 'insertColumns':
      return { sheet, ...named, axis: 'column', at, count, inserted: true };
    case 'deleteColumns':
      return { sheet, ...named, axis: 'column', at, count, inserted: false };
    default:
      return null;
  }
}

/** A row or column moved past a shift; null when it was deleted. */
export function shiftIndex(index: number, shift: IndexShift): number | null {
  if (shift.to !== undefined) return movedIndex(index, shift.at, shift.count, shift.to);
  if (shift.inserted) return index >= shift.at ? index + shift.count : index;
  if (index < shift.at) return index;
  if (index < shift.at + shift.count) return null;
  return index - shift.count;
}

/**
 * A span of rows or columns moved past a shift; null when every one of them was deleted. Past a
 * move each end follows its own row or column, and ends that cross are put back in order.
 */
export function shiftSpan(first: number, last: number, shift: IndexShift): [number, number] | null {
  if (shift.to !== undefined) {
    const start = movedIndex(first, shift.at, shift.count, shift.to);
    const end = movedIndex(last, shift.at, shift.count, shift.to);
    return [Math.min(start, end), Math.max(start, end)];
  }
  if (shift.inserted) {
    return [first >= shift.at ? first + shift.count : first, last >= shift.at ? last + shift.count : last];
  }
  const end = shift.at + shift.count - 1;
  if (first >= shift.at && last <= end) return null;
  const newFirst = first < shift.at ? first : first > end ? first - shift.count : shift.at;
  const newLast = last < shift.at ? last : last > end ? last - shift.count : shift.at - 1;
  return newLast < newFirst ? null : [newFirst, newLast];
}

/**
 * Where the place before an index lands past a shift: after rows inserted at it, at the edge of a
 * deletion it falls in, and past a move after the row or column that was before it.
 */
function shiftBoundary(boundary: number, shift: IndexShift): number {
  if (shift.to !== undefined) return boundary === 0 ? 0 : movedIndex(boundary - 1, shift.at, shift.count, shift.to) + 1;
  if (shift.inserted) return boundary >= shift.at ? boundary + shift.count : boundary;
  return boundary <= shift.at ? boundary : Math.max(shift.at, boundary - shift.count);
}

function shiftWindow(window: CellWindow, shift: Shift): CellWindow | null {
  if (shift.axis === 'row') {
    const span = shiftSpan(window.top, window.bottom, shift);
    return span ? { ...window, top: span[0], bottom: span[1] } : null;
  }
  const span = shiftSpan(window.left, window.right, shift);
  return span ? { ...window, left: span[0], right: span[1] } : null;
}

function shiftPoint(row: number, column: number, shift: Shift): [number, number] | null {
  if (shift.axis === 'row') {
    const moved = shiftIndex(row, shift);
    return moved === null ? null : [moved, column];
  }
  const moved = shiftIndex(column, shift);
  return moved === null ? null : [row, moved];
}

function shiftRegion(region: SheetRegion, shift: Shift): SheetRegion | null {
  const area = shiftWindow(
    { top: region.area.firstRow, left: region.area.firstColumn, bottom: region.area.lastRow, right: region.area.lastColumn },
    shift,
  );
  if (!area) return null;
  const move = <T extends { row: number; column: number }>(items: T[]): T[] =>
    items.flatMap((item) => {
      const point = shiftPoint(item.row, item.column, shift);
      return point ? [{ ...item, row: point[0], column: point[1] }] : [];
    });
  const merges = region.merges.flatMap((merge: CellRange) => {
    const moved = shiftWindow(
      { top: merge.firstRow, left: merge.firstColumn, bottom: merge.lastRow, right: merge.lastColumn },
      shift,
    );
    return moved ? [{ firstRow: moved.top, firstColumn: moved.left, lastRow: moved.bottom, lastColumn: moved.right }] : [];
  });
  return {
    area: { firstRow: area.top, firstColumn: area.left, lastRow: area.bottom, lastColumn: area.right },
    cells: move(region.cells),
    merges,
    comments: move(region.comments),
  };
}

function shiftRanges(ranges: CellRange[], shift: Shift): CellRange[] {
  return ranges.flatMap((range) => {
    const moved = shiftWindow(
      { top: range.firstRow, left: range.firstColumn, bottom: range.lastRow, right: range.lastColumn },
      shift,
    );
    return moved ? [{ firstRow: moved.top, firstColumn: moved.left, lastRow: moved.bottom, lastColumn: moved.right }] : [];
  });
}

/**
 * The index of the span `first..last` that lands first once it moves, as the workbook finds it:
 * the first one not deleted, or past a move whichever end comes first.
 */
function firstKept(first: number, last: number, shift: Shift): number | null {
  if (shift.to !== undefined) {
    return movedIndex(first, shift.at, shift.count, shift.to) <= movedIndex(last, shift.at, shift.count, shift.to) ? first : last;
  }
  if (shift.inserted) return first;
  const kept = first >= shift.at && first < shift.at + shift.count ? shift.at + shift.count : first;
  return kept <= last ? kept : null;
}

/**
 * The offset from the first cell of a rule's ranges to the cell that becomes their first once
 * they move, by rows and columns; null when no range is left.
 */
function anchorOffset(ranges: CellRange[], shift: Shift): [number, number] | null {
  const anchor = ranges[0];
  if (!anchor) return null;
  for (const range of ranges) {
    if (shift.axis === 'row') {
      const row = firstKept(range.firstRow, range.lastRow, shift);
      if (row !== null) return [row - anchor.firstRow, range.firstColumn - anchor.firstColumn];
    } else {
      const column = firstKept(range.firstColumn, range.lastColumn, shift);
      if (column !== null) return [range.firstRow - anchor.firstRow, column - anchor.firstColumn];
    }
  }
  return null;
}

/**
 * A rule's formulas written again for the cell that becomes the first of its ranges, as the
 * workbook keeps a rule's relative references counted from that cell.
 */
function reanchored<T extends { ranges: CellRange[] }>(item: T, shift: Shift): T {
  const offset = anchorOffset(item.ranges, shift);
  if (!offset || (offset[0] === 0 && offset[1] === 0)) return item;
  const map = (formula: string) => offsetFormula(formula, offset[0], offset[1]);
  const rule = item as unknown as Partial<ConditionalFormat & DataValidation>;
  if (rule.rules) {
    return { ...item, rules: rule.rules.map((each) => ({ ...each, condition: mapCondition(each.condition, map) })) };
  }
  return rule.formulas ? { ...item, formulas: rule.formulas.map(map) } : item;
}

/**
 * Conditional formats or validations moved past a shift; those left with no cells go, and the
 * formulas of the others are written for their new first cell.
 */
function shiftRuleRanges<T extends { ranges: CellRange[] }>(items: T[], shift: Shift): T[] {
  return items.flatMap((item) => {
    const ranges = shiftRanges(item.ranges, shift);
    return ranges.length === 0 ? [] : [{ ...reanchored(item, shift), ranges }];
  });
}

/** The cells of a sheet along each axis. */
const GRID_SIZE: Record<Axis, number> = { row: 1_048_576, column: 16_384 };

/**
 * Where a chart lands, as the workbook moves the corner of one it placed: pushed down or right by
 * an insertion at or before its cell, kept on the grid, and on a deleted row or column moved to
 * the edge of the deletion with no offset into it.
 */
function shiftPlacement(placement: ChartPlacement, shift: Shift): ChartPlacement {
  const index = shift.axis === 'row' ? placement.row : placement.column;
  let moved = index;
  let toEdge = false;
  if (shift.to !== undefined) {
    moved = movedIndex(index, shift.at, shift.count, shift.to);
  } else if (shift.inserted) {
    if (index >= shift.at) moved = Math.min(index + shift.count, GRID_SIZE[shift.axis] - 1);
  } else if (index >= shift.at + shift.count) {
    moved = index - shift.count;
  } else if (index >= shift.at) {
    moved = shift.at;
    toEdge = true;
  }
  if (shift.axis === 'row') return { ...placement, row: moved, ...(toEdge ? { offsetY: 0 } : {}) };
  return { ...placement, column: moved, ...(toEdge ? { offsetX: 0 } : {}) };
}

/** The operation moved past rows or columns another one inserted or deleted: its cells, then its formulas. */
function pastShift(operation: SheetOperation, shift: Shift): SheetOperation | null {
  const moved = positionsPastShift(operation, shift);
  if (!moved) return null;
  const target = shift.sheetName === undefined ? {} : { sheetName: shift.sheetName };
  return mapFormulas(moved, (formula, home) =>
    shiftFormula(formula, shift, { ...target, ownSheet: home === shift.sheet }),
  );
}

/** The cells, ranges, rows and columns an operation names, moved past a shift on the same sheet. */
function positionsPastShift(operation: SheetOperation, shift: Shift): SheetOperation | null {
  const args = operation.args;
  const sheet = args[0] as number;
  const same = (index: number) => index === shift.sheet;
  const window = (value: unknown) => shiftWindow(value as CellWindow, shift);
  const replace = (index: number, value: unknown): SheetOperation => {
    const next = [...args];
    next[index] = value;
    return { ...operation, args: next };
  };
  switch (operation.method) {
    case 'setInput':
    case 'setFormat':
    case 'setComment':
    case 'startCommentThread':
    case 'replyToComment':
    case 'setCommentResolved':
    case 'removeCommentReply': {
      if (!same(sheet)) return operation;
      const point = shiftPoint(args[1] as number, args[2] as number, shift);
      if (!point) return null;
      const next = [...args];
      next[1] = point[0];
      next[2] = point[1];
      return { ...operation, args: next };
    }
    case 'setInputs': {
      if (!same(sheet)) return operation;
      const inputs = (args[1] as [number, number, string][]).flatMap(([row, column, text]) => {
        const point = shiftPoint(row, column, shift);
        return point ? [[point[0], point[1], text] as [number, number, string]] : [];
      });
      return inputs.length === 0 ? null : replace(1, inputs);
    }
    case 'clearRange':
    case 'setStyle':
    case 'setBorders':
    case 'clearStyles':
    case 'mergeCells':
    case 'unmergeCells':
    case 'sortRange': {
      if (!same(sheet)) return operation;
      const moved = window(args[1]);
      return moved ? replace(1, moved) : null;
    }
    case 'setAutoFilter': {
      if (!same(sheet) || args[1] === null || args[1] === undefined) return operation;
      const moved = window(args[1]);
      return moved ? replace(1, moved) : replace(1, null);
    }
    case 'fillRange': {
      if (!same(sheet)) return operation;
      const source = window(args[1]);
      const target = window(args[2]);
      if (!source || !target) return null;
      return { ...operation, args: [sheet, source, target] };
    }
    case 'copyRange':
    case 'moveRange': {
      let next = [...args];
      if (same(sheet)) {
        const moved = window(args[1]);
        if (!moved) return null;
        next[1] = moved;
      }
      if (same(args[2] as number)) {
        const point = shiftPoint(args[3] as number, args[4] as number, shift);
        if (!point) return null;
        next = [next[0], next[1], next[2], point[0], point[1]];
      }
      return { ...operation, args: next };
    }
    case 'copyStyles': {
      const next = [...args];
      if (same(sheet)) {
        const moved = window(args[1]);
        if (!moved) return null;
        next[1] = moved;
      }
      if (same(args[2] as number)) {
        const moved = window(args[3]);
        if (!moved) return null;
        next[3] = moved;
      }
      return { ...operation, args: next };
    }
    case 'setRowsHidden':
    case 'setRowHeights':
    case 'setColumnsHidden':
    case 'setColumnWidths': {
      const axis: Axis = operation.method === 'setRowsHidden' || operation.method === 'setRowHeights' ? 'row' : 'column';
      if (!same(sheet) || shift.axis !== axis) return operation;
      const at = args[1] as number;
      const span = shiftSpan(at, at + (args[2] as number) - 1, shift);
      if (!span) return null;
      const next = [...args];
      next[1] = span[0];
      next[2] = span[1] - span[0] + 1;
      return { ...operation, args: next };
    }
    case 'setColumnWidth':
    case 'setFilterColumn': {
      if (!same(sheet) || shift.axis !== 'column') return operation;
      const moved = shiftIndex(args[1] as number, shift);
      return moved === null ? null : replace(1, moved);
    }
    case 'setRowHeight': {
      if (!same(sheet) || shift.axis !== 'row') return operation;
      const moved = shiftIndex(args[1] as number, shift);
      return moved === null ? null : replace(1, moved);
    }
    case 'addChart': {
      if (!same(sheet)) return operation;
      return replace(2, shiftPlacement(args[2] as ChartPlacement, shift));
    }
    case 'setChart': {
      const change = (args[2] ?? {}) as { placement?: ChartPlacement };
      if (!same(sheet) || !change.placement) return operation;
      return replace(2, { ...change, placement: shiftPlacement(change.placement, shift) });
    }
    case 'restoreRegion': {
      if (!same(sheet)) return operation;
      const moved = shiftRegion(args[1] as SheetRegion, shift);
      return moved ? replace(1, moved) : null;
    }
    case 'addPivotTable':
    case 'setPivotTable': {
      const position = operation.method === 'addPivotTable' ? 1 : 2;
      const moved = pivotPastShift(args[position] as PivotTableDefinition, sheet, shift);
      return moved ? replace(position, moved) : null;
    }
    case 'setConditionalFormats':
    case 'setValidations': {
      if (!same(sheet)) return operation;
      return replace(1, shiftRuleRanges(args[1] as { ranges: CellRange[] }[], shift));
    }
    case 'insertRows':
    case 'deleteRows':
    case 'insertColumns':
    case 'deleteColumns':
    case 'moveRows':
    case 'moveColumns': {
      const own = structural(operation)!;
      if (!same(sheet) || own.axis !== shift.axis) return operation;
      if (own.to !== undefined) {
        // The block keeps its rows, as far as they stay together, and its place its neighbours.
        const span = shiftSpan(own.at, own.at + own.count - 1, shift);
        if (!span) return null;
        return { ...operation, args: [sheet, span[0], span[1] - span[0] + 1, shiftBoundary(own.to, shift)] };
      }
      if (own.inserted) return { ...operation, args: [sheet, shiftBoundary(own.at, shift), own.count] };
      if (shift.to !== undefined) {
        const span = shiftSpan(own.at, own.at + own.count - 1, shift);
        return span ? { ...operation, args: [sheet, span[0], span[1] - span[0] + 1] } : null;
      }
      if (shift.inserted) {
        if (shift.at >= own.at + own.count) return operation;
        if (shift.at <= own.at) return { ...operation, args: [sheet, own.at + shift.count, own.count] };
        return { ...operation, args: [sheet, own.at, own.count + shift.count] };
      }
      const span = shiftSpan(own.at, own.at + own.count - 1, shift);
      return span ? { ...operation, args: [sheet, span[0], span[1] - span[0] + 1] } : null;
    }
    default:
      return operation;
  }
}

/** A pivot table definition moved past rows or columns: its anchor on its sheet, its source on the source's. */
function pivotPastShift(definition: PivotTableDefinition, sheet: number, shift: Shift): PivotTableDefinition | null {
  let next = definition;
  if (sheet === shift.sheet) {
    const anchor = shiftPoint(definition.anchor.row, definition.anchor.column, shift);
    if (!anchor) return null;
    next = { ...next, anchor: { row: anchor[0], column: anchor[1] } };
  }
  if (definition.sourceSheet === shift.sheet) {
    const source = shiftWindow(definition.source, shift);
    if (!source) return null;
    next = { ...next, source };
  }
  return next;
}

/**
 * The operation moved past the removal of a sheet: later sheets move up, the removed one's
 * operations go, and references to it in formulas become `#REF!`.
 */
function pastRemovedSheet(operation: SheetOperation, removed: number, name: string | undefined): SheetOperation | null {
  const moved = indexesPastRemovedSheet(operation, removed);
  if (!moved || name === undefined) return moved;
  if (moved.method === 'restoreSheet') return { ...moved, sheetRenames: [...(moved.sheetRenames ?? []), [name, null]] };
  return mapFormulas(moved, (formula) => removeFormulaSheet(formula, name));
}

function indexesPastRemovedSheet(operation: SheetOperation, removed: number): SheetOperation | null {
  const move = (index: number): number | null => (index === removed ? null : index > removed ? index - 1 : index);
  const args = [...operation.args];
  switch (operation.method) {
    case 'moveSheet': {
      const original = args[0] as number;
      const from = move(original);
      if (from === null) return null;
      const to = args[1] as number;
      args[0] = from;
      // A sheet moved right lands after the sheet at `to`: when that one is removed, it lands one
      // place earlier, so a move to the end stays inside the workbook.
      args[1] = (original < to ? to >= removed : to > removed) ? to - 1 : to;
      return { ...operation, args };
    }
    case 'addSheet':
    case 'refreshPivotTables':
      return operation;
    case 'restoreSheet': {
      // A place between sheets: one removed before it moves it left, one at it leaves it.
      const at = args[0] as number;
      args[0] = at > removed ? at - 1 : at;
      return { ...operation, args };
    }
    case 'addPivotTable':
    case 'setPivotTable': {
      const position = operation.method === 'addPivotTable' ? 1 : 2;
      const definition = args[position] as PivotTableDefinition;
      const sheet = move(args[0] as number);
      const source = move(definition.sourceSheet);
      if (sheet === null || source === null) return null;
      args[0] = sheet;
      args[position] = { ...definition, sourceSheet: source };
      return { ...operation, args };
    }
    case 'setDefinedName':
    case 'removeDefinedName': {
      const position = operation.method === 'setDefinedName' ? 2 : 1;
      const sheet = args[position];
      if (typeof sheet !== 'number') return operation;
      const moved = move(sheet);
      if (moved === null) return null;
      args[position] = moved;
      return { ...operation, args };
    }
    case 'copyRange':
    case 'moveRange':
    case 'copyStyles': {
      const source = move(args[0] as number);
      const target = move(args[2] as number);
      if (source === null || target === null) return null;
      args[0] = source;
      args[2] = target;
      return { ...operation, args };
    }
    default: {
      if (typeof args[0] !== 'number') return operation;
      const moved = move(args[0]);
      if (moved === null) return null;
      args[0] = moved;
      return { ...operation, args };
    }
  }
}

/**
 * The operation moved past a sheet's rename: its formulas name the sheet by its new name, and a
 * change to that sheet's rows, name or place carries the new name, so the formulas written after
 * the rename still move with it.
 */
function pastRenamedSheet(operation: SheetOperation, rename: SheetOperation): SheetOperation {
  const to = rename.args[1] as string;
  const from = rename.sheetName;
  if (operation.method === 'restoreSheet') {
    return from === undefined ? operation : { ...operation, sheetRenames: [...(operation.sheetRenames ?? []), [from, to]] };
  }
  const renamed = from === undefined ? operation : mapFormulas(operation, (formula) => renameFormulaSheet(formula, from, to));
  const carriesName =
    renamed.sheetName !== undefined && SHEET_NAMED_MUTATORS.has(renamed.method) && renamed.args[0] === rename.args[0];
  return carriesName ? { ...renamed, sheetName: to } : renamed;
}

/** The operation moved past a pivot table removed from the same sheet. */
function pastRemovedPivot(operation: SheetOperation, sheet: number, index: number): SheetOperation | null {
  const indexed = ['setPivotTable', 'refreshPivotTable', 'removePivotTable'];
  if (!indexed.includes(operation.method) || operation.args[0] !== sheet) return operation;
  const own = operation.args[1] as number;
  if (own === index) return null;
  if (own < index) return operation;
  const args = [...operation.args];
  args[1] = own - 1;
  return { ...operation, args };
}

/** The operation moved past a chart removed from the same sheet. */
function pastRemovedChart(operation: SheetOperation, sheet: number, index: number): SheetOperation | null {
  if (operation.method !== 'setChart' && operation.method !== 'removeChart') return operation;
  if (operation.args[0] !== sheet) return operation;
  const own = operation.args[1] as number;
  if (own === index) return null;
  if (own < index) return operation;
  const args = [...operation.args];
  args[1] = own - 1;
  return { ...operation, args };
}

/** A cell's input with its references moved, when it is a formula; other text as it is. */
function mapInput(input: string, map: (formula: string) => string): string {
  return input.startsWith('=') ? map(input) : input;
}

function mapScaleValue(value: ScaleValue, map: (formula: string) => string): ScaleValue {
  return value.kind === 'formula' ? { ...value, value: map(value.value) } : value;
}

function mapCondition(condition: Condition, map: (formula: string) => string): Condition {
  switch (condition.kind) {
    case 'cellIs':
      return { ...condition, formulas: condition.formulas.map(map) };
    case 'expression':
      return { ...condition, formula: map(condition.formula) };
    case 'colorScale':
      return { ...condition, points: condition.points.map((point) => ({ ...point, value: mapScaleValue(point.value, map) })) };
    case 'dataBar':
      return { ...condition, min: mapScaleValue(condition.min, map), max: mapScaleValue(condition.max, map) };
    case 'iconSet':
      return { ...condition, thresholds: condition.thresholds.map((threshold) => mapScaleValue(threshold, map)) };
    default:
      return condition;
  }
}

/** A chart's ranges passed through `map`. */
function mapChart(chart: ChartDefinition, map: (formula: string) => string): ChartDefinition {
  return {
    ...chart,
    ...(typeof chart.categories === 'string' ? { categories: map(chart.categories) } : {}),
    series: chart.series.map((series) => ({
      ...series,
      values: map(series.values),
      ...(typeof series.name === 'string' ? { name: map(series.name) } : {}),
    })),
  };
}

/**
 * The operation with every formula it carries passed through `map`, given the sheet the formula
 * belongs to: cell inputs, a region put back, the rules of conditional formats and validations,
 * a defined name and the ranges of a chart. The same operation when none changes.
 */
function mapFormulas(operation: SheetOperation, map: (formula: string, home: number) => string): SheetOperation {
  const args = operation.args;
  const sheet = args[0] as number;
  const own = (formula: string) => map(formula, sheet);
  let changed: unknown[] | null = null;
  const replace = (index: number, value: unknown) => {
    if (JSON.stringify(value) === JSON.stringify(args[index])) return;
    changed ??= [...args];
    changed[index] = value;
  };
  switch (operation.method) {
    case 'setInput':
      if (typeof args[3] === 'string') replace(3, mapInput(args[3], own));
      break;
    case 'setInputs':
      replace(
        1,
        (args[1] as [number, number, string][]).map(([row, column, text]) => [row, column, mapInput(text, own)]),
      );
      break;
    case 'restoreRegion': {
      const region = args[1] as SheetRegion;
      replace(1, { ...region, cells: region.cells.map((cell) => ({ ...cell, input: mapInput(cell.input, own) })) });
      break;
    }
    case 'setConditionalFormats':
      replace(
        1,
        (args[1] as ConditionalFormat[]).map((format) => ({
          ...format,
          rules: format.rules.map((rule) => ({ ...rule, condition: mapCondition(rule.condition, own) })),
        })),
      );
      break;
    case 'setValidations':
      replace(
        1,
        (args[1] as DataValidation[]).map((validation) =>
          validation.formulas ? { ...validation, formulas: validation.formulas.map(own) } : validation,
        ),
      );
      break;
    case 'setDefinedName': {
      // A name without a sheet writes its unqualified references on the first sheet.
      const home = typeof args[2] === 'number' ? args[2] : 0;
      if (typeof args[1] === 'string') replace(1, map(args[1], home));
      break;
    }
    case 'addChart':
      replace(1, mapChart(args[1] as ChartDefinition, own));
      break;
    case 'setChart': {
      const change = args[2] as { chart?: ChartDefinition; placement?: ChartPlacement } | undefined;
      if (change?.chart) replace(2, { ...change, chart: mapChart(change.chart, own) });
      break;
    }
    default:
      break;
  }
  return changed ? { ...operation, args: changed } : operation;
}

/** The cells an operation writes, on one sheet; null when it writes none. */
function cellsWritten(operation: SheetOperation): { sheet: number; holds: (row: number, column: number) => boolean } | null {
  const args = operation.args;
  const inside = (window: CellWindow) => (row: number, column: number) =>
    row >= window.top && row <= window.bottom && column >= window.left && column <= window.right;
  switch (operation.method) {
    case 'setInput': {
      const [sheet, row, column] = args as [number, number, number];
      return { sheet, holds: (r, c) => r === row && c === column };
    }
    case 'setInputs': {
      const cells = new Set((args[1] as [number, number, string][]).map(([row, column]) => `${row}:${column}`));
      return { sheet: args[0] as number, holds: (row, column) => cells.has(`${row}:${column}`) };
    }
    case 'clearRange':
    case 'sortRange':
      return { sheet: args[0] as number, holds: inside(args[1] as CellWindow) };
    case 'fillRange':
      return { sheet: args[0] as number, holds: inside(args[2] as CellWindow) };
    case 'copyRange': {
      const source = args[1] as CellWindow;
      const row = args[3] as number;
      const column = args[4] as number;
      return {
        sheet: args[2] as number,
        holds: inside({ top: row, left: column, bottom: row + source.bottom - source.top, right: column + source.right - source.left }),
      };
    }
    case 'moveRange': {
      // The target fills and, on the same sheet, the source empties.
      const source = args[1] as CellWindow;
      const row = args[3] as number;
      const column = args[4] as number;
      const target = inside({ top: row, left: column, bottom: row + source.bottom - source.top, right: column + source.right - source.left });
      const emptied = args[0] === args[2] ? inside(source) : () => false;
      return { sheet: args[2] as number, holds: (r, c) => target(r, c) || emptied(r, c) };
    }
    case 'restoreRegion': {
      const area = (args[1] as SheetRegion).area;
      return {
        sheet: args[0] as number,
        holds: inside({ top: area.firstRow, left: area.firstColumn, bottom: area.lastRow, right: area.lastColumn }),
      };
    }
    default:
      return null;
  }
}

/** What an undo puts back, without what another client changed since it was taken. */
function pastGuarded(operation: SheetOperation, earlier: SheetOperation): SheetOperation | null {
  const args = operation.args;
  switch (operation.method) {
    case 'setInputs': {
      const written = cellsWritten(earlier);
      if (!written || written.sheet !== args[0]) return operation;
      const inputs = args[1] as [number, number, string][];
      const band = operation.follows;
      // Where a cell was before the undo put its rows back, as the others' change names it.
      const before = (row: number, column: number): [number, number] | null => {
        if (!band || band.sheet !== args[0]) return [row, column];
        const index = band.axis === 'row' ? row : column;
        if (index >= band.at && index < band.at + band.count) return null;
        const moved = index >= band.at + band.count ? index - band.count : index;
        return band.axis === 'row' ? [moved, column] : [row, moved];
      };
      const kept = inputs.filter(([row, column]) => {
        const cell = before(row, column);
        return cell === null || !written.holds(cell[0], cell[1]);
      });
      if (kept.length === inputs.length) return operation;
      return kept.length === 0 ? null : { ...operation, args: [args[0], kept] };
    }
    case 'setConditionalFormats':
    case 'setValidations':
      return earlier.method === operation.method && earlier.args[0] === args[0] ? null : operation;
    case 'setDefinedName': {
      if (earlier.method !== 'setDefinedName' && earlier.method !== 'removeDefinedName') return operation;
      const scope = earlier.method === 'setDefinedName' ? earlier.args[2] : earlier.args[1];
      const sameName = (earlier.args[0] as string).toLowerCase() === (args[0] as string).toLowerCase();
      return sameName && (scope ?? null) === (args[2] ?? null) ? null : operation;
    }
    case 'setChart':
      return (earlier.method === 'setChart' || earlier.method === 'removeChart') &&
        earlier.args[0] === args[0] &&
        earlier.args[1] === args[1]
        ? null
        : operation;
    default:
      return operation;
  }
}

/**
 * An operation moved past one the room ordered before it: rows, columns, sheets and charts
 * shifted by insertions and removals, the references of its formulas moved and renamed the way
 * the workbook moves those it holds, and null when what it changes no longer exists. Every
 * other pair is left as it is, the later one winning where both change the same cell.
 */
export function transformSheetOperation(operation: SheetOperation, earlier: SheetOperation): SheetOperation | null {
  if (operation.restoredSheet !== undefined) return pastAroundSheet(operation, earlier, operation.restoredSheet);
  if (operation.follows) return pastAroundBand(operation, earlier, operation.follows);
  const moved = movedPast(operation, earlier);
  return moved?.guarded ? pastGuarded(moved, earlier) : moved;
}

/**
 * An operation that follows a sheet its undo puts back at `at`, moved past another client's
 * change made without that sheet: the change is first moved to where it falls once the sheet is
 * back, then the operation moves past it, and the sheet's place moves as the change moves it.
 */
function pastAroundSheet(operation: SheetOperation, earlier: SheetOperation, at: number): SheetOperation | null {
  const lifted =
    earlier.method === 'restoreSheet'
      ? (earlier.args[0] as number) > at
        ? { ...earlier, args: [(earlier.args[0] as number) + 1, ...earlier.args.slice(1)] }
        : earlier
      : earlier.method === 'moveSheet'
        ? liftedMove(earlier, at)
        : (indexesPastInsertedSheet(earlier, at) ?? earlier);
  const { restoredSheet: _at, ...plain } = operation;
  const passed = plain.follows ? pastAroundBand(plain, lifted, plain.follows) : movedPast(plain, lifted);
  const moved = passed?.guarded && !plain.follows ? pastGuarded(passed, lifted) : passed;
  if (!moved) return null;
  let place = at;
  if (earlier.method === 'removeSheet' && (earlier.args[0] as number) < at) place -= 1;
  if (earlier.method === 'restoreSheet' && (earlier.args[0] as number) <= at) place += 1;
  if (earlier.method === 'duplicateSheet' && (earlier.args[0] as number) < at) place += 1;
  if (earlier.method === 'moveSheet') place = placePastMovedSheet(place, earlier.args[0] as number, earlier.args[1] as number);
  return { ...moved, restoredSheet: place };
}

/**
 * A move made without the sheet put back at `at`, as it falls once that sheet is back: the moved
 * sheet ends where it ended, next to the same sheets, and the sheet put back where
 * `placePastMovedSheet` places it, so both transforms agree on the order of the tabs.
 */
function liftedMove(move: SheetOperation, at: number): SheetOperation {
  const from = move.args[0] as number;
  const to = move.args[1] as number;
  if (from === to) return move;
  const place = placePastMovedSheet(at, from, to);
  return { ...move, args: [from >= at ? from + 1 : from, to >= place ? to + 1 : to, ...move.args.slice(2)] };
}

/**
 * The operation moved past a sheet put back at `inserted`: the sheets from there on are one
 * place further right, a sheet put back at the same place included.
 */
function indexesPastInsertedSheet(operation: SheetOperation, inserted: number): SheetOperation | null {
  const move = (index: number): number => (index >= inserted ? index + 1 : index);
  const args = [...operation.args];
  let moved: SheetOperation;
  switch (operation.method) {
    case 'moveSheet':
      args[0] = move(args[0] as number);
      args[1] = move(args[1] as number);
      moved = { ...operation, args };
      break;
    case 'addSheet':
    case 'refreshPivotTables':
      moved = operation;
      break;
    case 'addPivotTable':
    case 'setPivotTable': {
      const position = operation.method === 'addPivotTable' ? 1 : 2;
      const definition = args[position] as PivotTableDefinition;
      args[0] = move(args[0] as number);
      args[position] = { ...definition, sourceSheet: move(definition.sourceSheet) };
      moved = { ...operation, args };
      break;
    }
    case 'setDefinedName':
    case 'removeDefinedName': {
      const position = operation.method === 'setDefinedName' ? 2 : 1;
      if (typeof args[position] === 'number') args[position] = move(args[position] as number);
      moved = { ...operation, args };
      break;
    }
    case 'copyRange':
    case 'moveRange':
    case 'copyStyles':
      args[0] = move(args[0] as number);
      args[2] = move(args[2] as number);
      moved = { ...operation, args };
      break;
    default:
      if (typeof args[0] === 'number') args[0] = move(args[0]);
      moved = { ...operation, args };
  }
  if (moved.follows) moved = { ...moved, follows: { ...moved.follows, sheet: move(moved.follows.sheet) } };
  if (moved.restoredSheet !== undefined) moved = { ...moved, restoredSheet: move(moved.restoredSheet) };
  return moved;
}

/** Where the sheet at `index` is once the sheet at `from` moved to end at `to`. */
export function movedSheetIndex(index: number, from: number, to: number): number {
  if (index === from) return to;
  if (from < to && index > from && index <= to) return index - 1;
  if (to < from && index >= to && index < from) return index + 1;
  return index;
}

/**
 * A place between sheets (where a sheet is put back) once the sheet at `from` moved to `to`: the
 * move is the sheet taken out, then put in at `to`.
 */
function placePastMovedSheet(place: number, from: number, to: number): number {
  if (from === to) return place;
  const taken = place > from ? place - 1 : place;
  return taken >= to ? taken + 1 : taken;
}

/**
 * The operation moved past a sheet moved from `from` to `to`: every sheet index follows its
 * sheet. A move of the same sheet starts from where that move left it.
 */
function indexesPastMovedSheet(operation: SheetOperation, from: number, to: number): SheetOperation {
  if (from === to) return operation;
  const move = (index: number): number => movedSheetIndex(index, from, to);
  const args = [...operation.args];
  let moved: SheetOperation;
  switch (operation.method) {
    case 'addSheet':
    case 'refreshPivotTables':
      moved = operation;
      break;
    case 'restoreSheet':
      args[0] = placePastMovedSheet(args[0] as number, from, to);
      moved = { ...operation, args };
      break;
    case 'addPivotTable':
    case 'setPivotTable': {
      const position = operation.method === 'addPivotTable' ? 1 : 2;
      const definition = args[position] as PivotTableDefinition;
      args[0] = move(args[0] as number);
      args[position] = { ...definition, sourceSheet: move(definition.sourceSheet) };
      moved = { ...operation, args };
      break;
    }
    case 'setDefinedName':
    case 'removeDefinedName': {
      const position = operation.method === 'setDefinedName' ? 2 : 1;
      if (typeof args[position] === 'number') args[position] = move(args[position] as number);
      moved = { ...operation, args };
      break;
    }
    case 'copyRange':
    case 'moveRange':
    case 'copyStyles':
      args[0] = move(args[0] as number);
      args[2] = move(args[2] as number);
      moved = { ...operation, args };
      break;
    case 'moveSheet':
      // The destination is a place in the tab bar, which the other move does not change.
      args[0] = move(args[0] as number);
      moved = { ...operation, args };
      break;
    default:
      if (typeof args[0] === 'number') args[0] = move(args[0]);
      moved = { ...operation, args };
  }
  if (moved.follows) moved = { ...moved, follows: { ...moved.follows, sheet: move(moved.follows.sheet) } };
  if (moved.restoredSheet !== undefined) moved = { ...moved, restoredSheet: placePastMovedSheet(moved.restoredSheet, from, to) };
  return moved;
}

/**
 * An operation that follows rows or columns its undo puts back, moved past another client's
 * change made without them: a change to the same rows is first moved around the band, so a
 * position after it moves as it would have before the undo, and the band moves with it.
 */
function pastAroundBand(operation: SheetOperation, earlier: SheetOperation, band: RestoredBand): SheetOperation | null {
  const shift = structural(earlier);
  if (shift && shift.sheet === band.sheet && shift.axis === band.axis) {
    let moved: SheetOperation | null = operation;
    for (const piece of shiftsAroundBand(shift, band)) {
      if (moved === null) break;
      moved = pastShift(moved, piece);
    }
    if (moved && (moved.method === 'addChart' || moved.method === 'setChart')) moved = withBrokenRanges(moved);
    return moved && { ...moved, follows: { ...band, at: bandPastShift(band, shift) } };
  }
  const moved = movedPast(operation, earlier);
  if (moved === null) return null;
  let follows: RestoredBand | undefined = band;
  if (earlier.method === 'removeSheet') {
    const removed = earlier.args[0] as number;
    follows = band.sheet === removed ? undefined : band.sheet > removed ? { ...band, sheet: band.sheet - 1 } : band;
  }
  if (earlier.method === 'duplicateSheet' && band.sheet > (earlier.args[0] as number)) follows = { ...band, sheet: band.sheet + 1 };
  // A sheet put back at or before the band's sheet moves it right, as indexesPastInsertedSheet does.
  if (earlier.method === 'restoreSheet' && band.sheet >= (earlier.args[0] as number)) follows = { ...band, sheet: band.sheet + 1 };
  if (earlier.method === 'moveSheet') {
    follows = { ...band, sheet: movedSheetIndex(band.sheet, earlier.args[0] as number, earlier.args[1] as number) };
  }
  const { follows: _band, ...rest } = moved;
  const placed: SheetOperation = follows ? { ...rest, follows } : rest;
  return placed.guarded ? pastGuarded(placed, earlier) : placed;
}

/** Another client's rows or columns, made without the band, as they fall once the band is back. */
function shiftsAroundBand(shift: Shift, band: RestoredBand): Shift[] {
  if (shift.to !== undefined) {
    const lift = (index: number) => (index > band.at ? index + band.count : index);
    return [{ ...shift, at: lift(shift.at), to: lift(shift.to) }];
  }
  if (shift.inserted) return [{ ...shift, at: shift.at > band.at ? shift.at + band.count : shift.at }];
  const last = shift.at + shift.count - 1;
  if (last < band.at) return [shift];
  if (shift.at >= band.at) return [{ ...shift, at: shift.at + band.count }];
  // A deletion across the place the band goes back to: the part after it, then the part before.
  return [
    { ...shift, at: band.at + band.count, count: last - band.at + 1 },
    { ...shift, at: shift.at, count: band.at - shift.at },
  ];
}

/** Where the band goes back once another client's rows or columns moved it, as its insertion moves. */
function bandPastShift(band: RestoredBand, shift: Shift): number {
  return shiftBoundary(band.at, shift);
}

function movedPast(operation: SheetOperation, earlier: SheetOperation): SheetOperation | null {
  const moved = movedPastAny(operation, earlier);
  return moved && (moved.method === 'addChart' || moved.method === 'setChart') ? withBrokenRanges(moved) : moved;
}

/**
 * A chart operation whose ranges another client's deletion broke, each such range written
 * `#REF!` as the workbook keeps it for a chart it holds: the series stays, drawn empty, so an
 * undo of the deletion can put its range back.
 */
function withBrokenRanges(operation: SheetOperation): SheetOperation {
  const position = operation.method === 'addChart' ? 1 : 2;
  const change = operation.args[position] as ChartDefinition | { chart?: ChartDefinition; placement?: ChartPlacement };
  const chart = operation.method === 'addChart' ? (change as ChartDefinition) : (change as { chart?: ChartDefinition }).chart;
  if (!chart) return operation;
  const broken = (formula: string) => formula.includes('#REF!');
  const whole = (formula: string | null | undefined) => (typeof formula === 'string' && broken(formula) ? '#REF!' : formula);
  const kept: ChartDefinition = {
    ...chart,
    ...(chart.categories === undefined ? {} : { categories: whole(chart.categories) }),
    series: chart.series.map((each) => ({
      ...each,
      values: whole(each.values) as string,
      ...(each.name === undefined ? {} : { name: whole(each.name) }),
    })),
  };
  const same =
    kept.categories === chart.categories &&
    kept.series.every((each, index) => each.values === chart.series[index]!.values && each.name === chart.series[index]!.name);
  if (same) return operation;
  const args = [...operation.args];
  args[position] = operation.method === 'addChart' ? kept : { ...(change as object), chart: kept };
  return { ...operation, args };
}

function movedPastAny(operation: SheetOperation, earlier: SheetOperation): SheetOperation | null {
  const shift = structural(earlier);
  if (shift) return pastShift(operation, shift);
  if (earlier.method === 'removeSheet') {
    if (operation.method === 'removeSheet' && operation.args[0] === earlier.args[0]) return null;
    return pastRemovedSheet(operation, earlier.args[0] as number, earlier.sheetName);
  }
  if (earlier.method === 'renameSheet') return pastRenamedSheet(operation, earlier);
  if (earlier.method === 'restoreSheet') return indexesPastInsertedSheet(operation, earlier.args[0] as number);
  if (earlier.method === 'duplicateSheet') return indexesPastInsertedSheet(operation, (earlier.args[0] as number) + 1);
  if (earlier.method === 'moveSheet') return indexesPastMovedSheet(operation, earlier.args[0] as number, earlier.args[1] as number);
  if (earlier.method === 'removeChart') {
    return pastRemovedChart(operation, earlier.args[0] as number, earlier.args[1] as number);
  }
  if (earlier.method === 'removePivotTable') {
    return pastRemovedPivot(operation, earlier.args[0] as number, earlier.args[1] as number);
  }
  return operation;
}
