// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// The spreadsheet in the browser: the same SheetDocument as the backend package, over the
// WebAssembly module built for the web. `initSheets` loads the module once.

import init, { SheetDocument as WasmSheetDocument } from '../../wasm/rely_office_sheet_wasm.js';
import type {
  Border,
  BorderPlacement,
  CellComment,
  PivotSourceField,
  PivotTableDefinition,
  SheetPivotTable,
  CellFormat,
  CellRange,
  CellStyle,
  CellValidation,
  CellWindow,
  ChartDefinition,
  ChartPlacement,
  ChartType,
  ConditionalFormat,
  ConditionalLook,
  DataValidation,
  DefinedName,
  DocumentBytes,
  FilterChoice,
  SheetCell,
  SheetChart,
  SheetDocument,
  SheetOptions,
  SheetPicture,
  SheetRegion,
  SheetSummary,
  SortKey,
  StylePatch,
} from '../model.js';
import {
  SheetEngineError,
  WorkbookTooLargeToEditError,
  call,
  toBytes,
  toFileName,
  toSheetEngineError,
  type WasmSource,
} from './shared.js';

/**
 * The most cells with content a workbook may hold to be opened for editing, by default: a larger
 * one stays stored, downloadable and previewable, but the editor does not open it.
 */
export const DEFAULT_MAX_EDITABLE_CELLS = 1_000_000;

/** How a workbook is opened for editing in the browser. */
export interface EditableSheetOptions extends SheetOptions {
  /**
   * The most cells with content the workbook may hold to be opened, and that edits may grow it
   * to; `DEFAULT_MAX_EDITABLE_CELLS` by default, `null` for the engine's own cap (2,000,000).
   */
  maxEditableCells?: number | null;
}

function editableLimit(options: EditableSheetOptions | undefined): number | null {
  const limit = options?.maxEditableCells;
  if (limit === null) return null;
  if (limit === undefined) return DEFAULT_MAX_EDITABLE_CELLS;
  if (!Number.isFinite(limit) || limit < 0) {
    throw new RangeError('rely-office: maxEditableCells must be a finite number of cells, or null');
  }
  return Math.floor(limit);
}

let loading: Promise<void> | null = null;

/** Load the module once; `wasm` is a URL, a Response, bytes or a compiled module. */
export function initSheets(wasm?: WasmSource): Promise<void> {
  if (loading === null) {
    loading = init(wasm === undefined ? undefined : { module_or_path: wasm }).then(() => undefined);
    loading.catch(() => {
      loading = null;
    });
  }
  return loading;
}

/** Days since 30 December 1899, as spreadsheets count dates; -1 for none. */
function toSerial(today: Date | number | null): number {
  if (today === null || today === undefined) {
    return -1;
  }
  if (today instanceof Date) {
    const midnight = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    const local = today.getHours() / 24 + today.getMinutes() / 1440 + today.getSeconds() / 86400;
    return (midnight - Date.UTC(1899, 11, 30)) / 86400000 + local;
  }
  return Number(today);
}

function parse<T>(json: () => string): T {
  return JSON.parse(call(json)) as T;
}

/**
 * A workbook being edited in the browser; its methods mirror the editor's actions.
 *
 * A call that traps the engine (a Rust panic) leaves the wasm object borrowed for good: the call
 * and every later one throw a `SheetEngineError` instead of the engine's own errors, and `free`
 * does nothing, since a trapped object cannot be freed (its memory stays taken until the page reloads).
 */
class BrowserSheetDocument implements SheetDocument {
  private readonly document: WasmSheetDocument;
  private state: 'live' | 'failed' | 'freed' = 'live';

  constructor(private readonly raw: WasmSheetDocument) {
    this.document = new Proxy(raw, {
      get: (target, property) => {
        const value = Reflect.get(target, property, target) as unknown;
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => this.guarded(() => (value as (...args: unknown[]) => unknown).apply(target, args));
      },
    });
  }

  /** Whether a call trapped the engine: the workbook cannot be used any more. */
  get failed(): boolean {
    return this.state === 'failed';
  }

  private guarded<T>(operation: () => T): T {
    if (this.state === 'failed') throw new SheetEngineError();
    try {
      return operation();
    } catch (error) {
      const failure = toSheetEngineError(error);
      if (!failure) throw error;
      this.state = 'failed';
      throw failure;
    }
  }

  sheets(): SheetSummary[] {
    return parse(() => this.document.sheetsJson());
  }

  cells(sheet: number, { top, left, bottom, right }: CellWindow): SheetCell[] {
    return parse(() => this.document.cellsJson(sheet, top, left, bottom, right));
  }

  input(sheet: number, row: number, column: number): string {
    return this.document.input(sheet, row, column);
  }

  setInput(sheet: number, row: number, column: number, text: string): void {
    call(() => this.document.setInput(sheet, row, column, String(text)));
  }

  setInputs(sheet: number, inputs: [number, number, string][]): void {
    call(() => this.document.setInputs(sheet, JSON.stringify(inputs)));
  }

  setFormat(sheet: number, row: number, column: number, format: CellFormat): void {
    call(() => this.document.setFormat(sheet, row, column, JSON.stringify(format)));
  }

  setColumnWidth(sheet: number, column: number, width: number | null): void {
    call(() => this.document.setColumnWidth(sheet, column, width ?? -1));
  }

  clearRange(sheet: number, { top, left, bottom, right }: CellWindow): void {
    call(() => this.document.clearRange(sheet, top, left, bottom, right));
  }

  setStyle(sheet: number, { top, left, bottom, right }: CellWindow, patch: StylePatch): void {
    call(() => this.document.setStyle(sheet, top, left, bottom, right, JSON.stringify(patch ?? {})));
  }

  setBorders(
    sheet: number,
    { top, left, bottom, right }: CellWindow,
    placement: BorderPlacement,
    border: Border | null,
  ): void {
    call(() =>
      this.document.setBorders(
        sheet,
        top,
        left,
        bottom,
        right,
        String(placement),
        JSON.stringify(border ?? null),
      ),
    );
  }

  clearStyles(sheet: number, { top, left, bottom, right }: CellWindow): void {
    call(() => this.document.clearStyles(sheet, top, left, bottom, right));
  }

  styles(): CellStyle[] {
    return parse(() => this.document.stylesJson());
  }

  merges(sheet: number): CellRange[] {
    return parse(() => this.document.mergesJson(sheet));
  }

  definedNames(): DefinedName[] {
    return parse<(DefinedName & { sheet?: number | null })[]>(() => this.document.definedNamesJson()).map(
      ({ sheet, ...name }) => (sheet === null || sheet === undefined ? name : { ...name, sheet }),
    );
  }

  setDefinedName(name: string, formula: string, sheet?: number): void {
    call(() => this.document.setDefinedName(name, sheet ?? undefined, formula));
  }

  removeDefinedName(name: string, sheet?: number): boolean {
    return this.document.removeDefinedName(name, sheet ?? undefined);
  }

  charts(sheet: number): SheetChart[] {
    return parse(() => this.document.chartsJson(sheet));
  }

  addChart(sheet: number, chart: ChartDefinition, placement: ChartPlacement): number {
    return call(() => this.document.addChart(sheet, JSON.stringify(chart), JSON.stringify(placement)));
  }

  setChart(sheet: number, index: number, { chart, placement }: { chart?: ChartDefinition; placement?: ChartPlacement } = {}): void {
    call(() =>
      this.document.setChart(
        sheet,
        index,
        chart === undefined ? undefined : JSON.stringify(chart),
        placement === undefined ? undefined : JSON.stringify(placement),
      ),
    );
  }

  removeChart(sheet: number, index: number): void {
    call(() => this.document.removeChart(sheet, index));
  }

  chartForRange(sheet: number, { top, left, bottom, right }: CellWindow, type: ChartType): ChartDefinition | null {
    return parse(() => this.document.chartForRangeJson(sheet, top, left, bottom, right, type));
  }

  comments(sheet: number): CellComment[] {
    return parse(() => this.document.commentsJson(sheet));
  }

  setComment(sheet: number, row: number, column: number, text: string, author = ''): void {
    call(() => this.document.setComment(sheet, row, column, author, text));
  }

  startCommentThread(sheet: number, row: number, column: number, text: string, author = '', date = ''): void {
    call(() => this.document.startCommentThread(sheet, row, column, author, text, date));
  }

  replyToComment(sheet: number, row: number, column: number, text: string, author = '', date = ''): void {
    call(() => this.document.replyToComment(sheet, row, column, author, text, date));
  }

  pivotTables(sheet: number): SheetPivotTable[] {
    return parse(() => this.document.pivotTablesJson(sheet));
  }

  pivotSourceFields(sheet: number, { top, left, bottom, right }: CellWindow): PivotSourceField[] {
    return parse(() => this.document.pivotSourceFieldsJson(sheet, top, left, bottom, right));
  }

  addPivotTable(sheet: number, definition: PivotTableDefinition): number {
    return call(() => this.document.addPivotTable(sheet, JSON.stringify(definition)));
  }

  setPivotTable(sheet: number, index: number, definition: PivotTableDefinition): void {
    call(() => this.document.setPivotTable(sheet, index, JSON.stringify(definition)));
  }

  refreshPivotTable(sheet: number, index: number): void {
    call(() => this.document.refreshPivotTable(sheet, index));
  }

  refreshPivotTables(): number {
    return this.document.refreshPivotTables();
  }

  removePivotTable(sheet: number, index: number): void {
    call(() => this.document.removePivotTable(sheet, index));
  }

  setCommentResolved(sheet: number, row: number, column: number, resolved: boolean): void {
    call(() => this.document.setCommentResolved(sheet, row, column, resolved));
  }

  removeCommentReply(sheet: number, row: number, column: number, reply: number): void {
    call(() => this.document.removeCommentReply(sheet, row, column, reply));
  }

  mergeCells(sheet: number, { top, left, bottom, right }: CellWindow): void {
    call(() => this.document.mergeCells(sheet, top, left, bottom, right));
  }

  unmergeCells(sheet: number, { top, left, bottom, right }: CellWindow): void {
    call(() => this.document.unmergeCells(sheet, top, left, bottom, right));
  }

  setRowHeight(sheet: number, row: number, height: number | null): void {
    call(() => this.document.setRowHeight(sheet, row, height ?? -1));
  }

  copyRange(
    sheet: number,
    { top, left, bottom, right }: CellWindow,
    targetSheet: number,
    row: number,
    column: number,
  ): void {
    call(() => this.document.copyRange(sheet, top, left, bottom, right, targetSheet, row, column));
  }

  moveRange(
    sheet: number,
    { top, left, bottom, right }: CellWindow,
    targetSheet: number,
    row: number,
    column: number,
  ): void {
    call(() => this.document.moveRange(sheet, top, left, bottom, right, targetSheet, row, column));
  }

  insertRows(sheet: number, at: number, count = 1): void {
    call(() => this.document.insertRows(sheet, at, count));
  }

  deleteRows(sheet: number, at: number, count = 1): void {
    call(() => this.document.deleteRows(sheet, at, count));
  }

  insertColumns(sheet: number, at: number, count = 1): void {
    call(() => this.document.insertColumns(sheet, at, count));
  }

  deleteColumns(sheet: number, at: number, count = 1): void {
    call(() => this.document.deleteColumns(sheet, at, count));
  }

  moveRows(sheet: number, from: number, count: number, to: number): void {
    call(() => this.document.moveRows(sheet, from, count, to));
  }

  moveColumns(sheet: number, from: number, count: number, to: number): void {
    call(() => this.document.moveColumns(sheet, from, count, to));
  }

  setRowsHidden(sheet: number, at: number, count: number, hidden: boolean): void {
    call(() => this.document.setRowsHidden(sheet, at, count, Boolean(hidden)));
  }

  setColumnsHidden(sheet: number, at: number, count: number, hidden: boolean): void {
    call(() => this.document.setColumnsHidden(sheet, at, count, Boolean(hidden)));
  }

  setRowHeights(sheet: number, at: number, count: number, height: number | null): void {
    call(() => this.document.setRowHeights(sheet, at, count, height ?? -1));
  }

  setColumnWidths(sheet: number, at: number, count: number, width: number | null): void {
    call(() => this.document.setColumnWidths(sheet, at, count, width ?? -1));
  }

  copyStyles(sheet: number, source: CellWindow, targetSheet: number, target: CellWindow): void {
    call(() =>
      this.document.copyStyles(
        sheet,
        source.top,
        source.left,
        source.bottom,
        source.right,
        targetSheet,
        target.top,
        target.left,
        target.bottom,
        target.right,
      ),
    );
  }

  addSheet(name: string): number {
    return call(() => this.document.addSheet(String(name)));
  }

  renameSheet(sheet: number, name: string): void {
    call(() => this.document.renameSheet(sheet, String(name)));
  }

  removeSheet(sheet: number): void {
    call(() => this.document.removeSheet(sheet));
  }

  duplicateSheet(sheet: number, name: string): number {
    return call(() => this.document.duplicateSheet(sheet, String(name)));
  }

  moveSheet(from: number, to: number): void {
    call(() => this.document.moveSheet(from, to));
  }

  setSheetHidden(sheet: number, hidden: boolean): void {
    call(() => this.document.setSheetHidden(sheet, Boolean(hidden)));
  }

  setSheetTabColor(sheet: number, color: string | null): void {
    call(() => this.document.setSheetTabColor(sheet, color === null || color === undefined ? undefined : String(color)));
  }

  conditionalFormats(sheet: number): ConditionalFormat[] {
    return parse(() => this.document.conditionalFormatsJson(sheet));
  }

  setConditionalFormats(sheet: number, formats: ConditionalFormat[]): void {
    call(() => this.document.setConditionalFormats(sheet, JSON.stringify(formats ?? [])));
  }

  validations(sheet: number): DataValidation[] {
    return parse(() => this.document.validationsJson(sheet));
  }

  setValidations(sheet: number, validations: DataValidation[]): void {
    call(() => this.document.setValidations(sheet, JSON.stringify(validations ?? [])));
  }

  conditionalLooks(sheet: number): ConditionalLook[] {
    return parse(() => this.document.conditionalLooksJson(sheet));
  }

  validation(sheet: number, row: number, column: number): CellValidation {
    return parse(() => this.document.validationJson(sheet, row, column));
  }

  invalidCells(sheet: number): [number, number][] {
    return parse(() => this.document.invalidCellsJson(sheet));
  }

  fillRange(sheet: number, source: CellWindow, target: CellWindow): void {
    call(() =>
      this.document.fillRange(
        sheet,
        source.top,
        source.left,
        source.bottom,
        source.right,
        target.top,
        target.left,
        target.bottom,
        target.right,
      ),
    );
  }

  setFrozen(sheet: number, rows: number, columns: number): void {
    call(() => this.document.setFrozen(sheet, rows, columns));
  }

  sortRange(sheet: number, { top, left, bottom, right }: CellWindow, keys: SortKey[], hasHeader: boolean): void {
    call(() => this.document.sortRange(sheet, top, left, bottom, right, JSON.stringify(keys ?? []), Boolean(hasHeader)));
  }

  setAutoFilter(sheet: number, window: CellWindow | null): void {
    if (window === null || window === undefined) {
      call(() => this.document.clearAutoFilter(sheet));
      return;
    }
    const { top, left, bottom, right } = window;
    call(() => this.document.setAutoFilter(sheet, top, left, bottom, right));
  }

  setFilterColumn(sheet: number, column: number, shown: string[] | null): void {
    call(() => this.document.setFilterColumn(sheet, column, JSON.stringify(shown ?? null)));
  }

  filterChoices(sheet: number, column: number): FilterChoice[] {
    return parse(() => this.document.filterChoicesJson(sheet, column));
  }

  pictures(sheet: number): SheetPicture[] {
    return parse(() => this.document.picturesJson(sheet));
  }

  pictureBytes(sheet: number, index: number): Uint8Array {
    return this.document.pictureBytes(sheet, index);
  }

  functionNames(): string[] {
    return JSON.parse(this.document.functionNamesJson()) as string[];
  }

  setToday(today: Date | number | null): void {
    this.document.setToday(toSerial(today));
  }

  previewInput(text: string): 'number' | 'text' | 'bool' | 'formula' | 'empty' | 'invalid' {
    return this.document.previewInput(String(text)) as
      | 'number'
      | 'text'
      | 'bool'
      | 'formula'
      | 'empty'
      | 'invalid';
  }

  save(): Uint8Array {
    return call(() => this.document.save());
  }

  saveOds(): Uint8Array {
    return call(() => this.document.saveOds());
  }

  saveCsv(sheet: number, separator?: string): Uint8Array {
    return call(() => this.document.saveCsv(sheet, separator === undefined ? undefined : String(separator)));
  }

  delimiter(): string | null {
    return this.document.delimiter() ?? null;
  }

  date1904(): boolean {
    return this.document.date1904();
  }

  macros(): 'none' | 'kept' | 'dropped' {
    return this.document.macros() as 'none' | 'kept' | 'dropped';
  }

  undo(): boolean {
    return this.document.undo();
  }

  redo(): boolean {
    return this.document.redo();
  }

  canUndo(): boolean {
    return this.document.canUndo();
  }

  canRedo(): boolean {
    return this.document.canRedo();
  }

  region(sheet: number, { top, left, bottom, right }: CellWindow): SheetRegion {
    return parse(() => this.document.regionJson(sheet, top, left, bottom, right));
  }

  sheetSnapshot(sheet: number): string {
    return call(() => this.document.sheetSnapshotJson(sheet));
  }

  restoreSheet(index: number, snapshot: string): void {
    call(() => this.document.restoreSheet(index, snapshot));
  }

  restoreRegion(sheet: number, region: SheetRegion): void {
    call(() => this.document.restoreRegion(sheet, JSON.stringify(region)));
  }

  checkpoint(): void {
    this.document.checkpoint();
  }

  rollback(): boolean {
    return this.document.rollback();
  }

  discardCheckpoint(): void {
    this.document.discardCheckpoint();
  }

  hasCheckpoint(): boolean {
    return this.document.hasCheckpoint();
  }

  setHistoryEnabled(enabled: boolean): void {
    this.document.setHistoryEnabled(Boolean(enabled));
  }

  cellCount(): number {
    return this.document.cellCount();
  }

  editableCellLimit(): number | undefined {
    return this.document.editableCellLimit();
  }

  setEditableCellLimit(limit: number | null): void {
    this.document.setEditableCellLimit(limit === null || limit === undefined ? undefined : Number(limit));
  }

  locale(): 'it' | 'en' {
    return this.document.locale() as 'it' | 'en';
  }

  setLocale(locale: 'it' | 'en'): void {
    call(() => this.document.setLocale(String(locale)));
  }

  free(): void {
    const state = this.state;
    this.state = 'freed';
    // A trapped object is borrowed for good and its free would throw: it is left as it is, and its
    // memory stays taken in the engine's heap until the page reloads.
    if (state !== 'live') return;
    try {
      this.raw.free();
    } catch {
      // Freeing never fails a host's cleanup.
    }
  }
}

/**
 * A new workbook with one empty sheet, Foglio1 in Italian and Sheet1 in English, once the module
 * is loaded; edits may grow it to `maxEditableCells` cells with content.
 */
export async function createSheet(options?: EditableSheetOptions): Promise<SheetDocument> {
  await initSheets();
  const limit = editableLimit(options);
  const locale = options?.locale ?? 'it';
  const sheet = new BrowserSheetDocument(call(() => new WasmSheetDocument(locale)));
  sheet.setEditableCellLimit(limit);
  return sheet;
}

/**
 * A workbook opened for editing from xlsx, xls, Excel 2003 XML, ods, csv or tsv, once the module
 * is loaded. Excel 2003 XML is read only: `save` writes it as an xlsx.
 *
 * A workbook with more than `maxEditableCells` cells with content (1,000,000 by default) is not
 * opened: the call throws a `WorkbookTooLargeToEditError` (code `WORKBOOK_TOO_LARGE_TO_EDIT`,
 * with `cellCount` and `limit`), so the host offers the download and the PDF preview instead.
 * An opened workbook refuses edits that would grow it past the limit with the same error.
 */
export async function openSheet(
  bytes: DocumentBytes,
  fileName?: string,
  options?: EditableSheetOptions,
): Promise<SheetDocument> {
  await initSheets();
  const limit = editableLimit(options);
  const locale = options?.locale ?? 'it';
  const sheet = new BrowserSheetDocument(
    call(() => WasmSheetDocument.open(toBytes(bytes), toFileName(fileName), locale)),
  );
  const cells = sheet.cellCount();
  if (limit !== null && cells > limit) {
    sheet.free();
    throw new WorkbookTooLargeToEditError(cells, limit);
  }
  sheet.setEditableCellLimit(limit);
  return sheet;
}
