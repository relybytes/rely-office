// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import {
  Component,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import type {
  Border,
  CellComment,
  CellRange,
  CellStyle,
  CellWindow,
  ChartType,
  ConditionalLook,
  FilterChoice,
  SheetCell,
  SheetChart,
  SheetDocument,
  SheetPicture,
  SortKey,
  StylePatch,
} from '../model.js';
import { pictureStyle } from '../document/image-view.js';
import { acceptFunction, functionTokenAt, suggestFunctions, type FunctionToken } from './formula-hints.js';
import {
  GridAxis,
  cellName,
  columnName,
  columnWidthCharacters,
  columnWidthPixels,
  coverMerges,
  fillTarget,
  htmlTableRows,
  parseRangeName,
  parseTabSeparated,
  rowHeightPixels,
  rowHeightPoints,
  shiftFormula,
  toTabSeparated,
  windowBetween,
  type CellPosition,
} from './geometry.js';
import { ENGLISH_SHEET_GRID_LABELS, type SheetGridLabels } from './labels.js';
import { PoweredBy } from '../powered-by.js';
import { PivotPanel } from './pivot-panel.js';
import { usePictureUrls } from './picture-urls.js';
import {
  BorderMenu,
  ChartPanel,
  CommentPanel,
  ConditionalFormatPanel,
  FilterMenu,
  NamesPanel,
  ValidationPanel,
} from './sheet-panels.js';
import {
  SheetContextMenu,
  SizePanel,
  ValidationListMenu,
  type MenuPosition,
  type SheetMenuItem,
  type ValidationAnchor,
  type ValidationChoice,
} from './sheet-menus.js';
import { RelyOfficeError, SheetEngineError, WorkbookTooLargeToEditError, toSheetEngineError } from '../runtime/shared.js';
import { deleteKeyHint, isCommand, isTypingTarget, keepBrowserKeys, typesCharacter } from '../keyboard.js';
import { pasteMenuItem, readClipboard, writeClipboardText } from '../menu/clipboard.js';
import { isContextMenuKey } from '../menu/use-context-menu.js';
import { Icon } from '../icons.js';

const DEFAULT_ROW_HEIGHT = rowHeightPixels(15);
const DEFAULT_COLUMN_WIDTH = columnWidthPixels(8.43);
const HEADER_HEIGHT = 24;
const HEADER_WIDTH = 48;
const EXTRA_ROWS = 50;
const EXTRA_COLUMNS = 10;
const MINIMUM_ROWS = 100;
const MINIMUM_COLUMNS = 26;
/** The smallest a dragged row or column gets; a size of its own hides it only from the menu. */
const MINIMUM_DRAGGED_SIZE = 6;
/** How far, in pixels, the pointer goes from where it pressed the fill handle before it drags. */
const FILL_DRAG_THRESHOLD = 3;
/** The rows an automatic column width looks at. */
const FIT_ROWS = 2_000;
const EMU_PER_PIXEL = 9_525;

const NUMBER_FORMATS: [keyof SheetGridLabels, string][] = [
  ['formatGeneral', ''],
  ['formatNumber', '#,##0.00'],
  ['formatPercent', '0%'],
  ['formatDate', 'dd/mm/yyyy'],
  ['formatCurrency', '#,##0.00 "€"'],
];

const ICON_COLOURS = ['#c92a2a', '#f08c00', '#2f9e44', '#1971c2', '#6741d9'];

interface Selection {
  anchor: CellPosition;
  focus: CellPosition;
  /**
   * Set when whole rows or columns were chosen by their headers, or by Shift+Space and Ctrl+Space,
   * and `all` when Ctrl+A chose the whole sheet.
   */
  whole?: 'rows' | 'columns' | 'all';
  /**
   * The active cell when Enter or Tab moved it inside the selected range, which stays chosen,
   * as in Excel; the anchor otherwise.
   */
  active?: CellPosition;
}

type Axis = 'row' | 'column';

/** Selected row or column headers being dragged to another place. */
interface HeaderDrag {
  axis: Axis;
  from: number;
  count: number;
  /** The header pressed, chosen alone when the pointer is let go without moving the band. */
  pressed: number;
  /** Where the band would land, before this index; null while that would leave it where it is. */
  to: number | null;
}

/** The format painter: the look of `source` goes on the next selection, or on every one while `sticky`. */
interface Painter {
  sheet: number;
  source: CellWindow;
  sticky: boolean;
}

/** The cells a formula being typed points at, and where their reference stands in its text. */
interface Pointed {
  start: number;
  end: number;
  anchor: CellPosition;
  focus: CellPosition;
}

interface Editing extends CellPosition {
  text: string;
  source: 'cell' | 'bar';
  /**
   * `enter` when the edit started from a key typed on the cell: the arrows then write it and
   * move, or point at cells in a formula, as Excel's Enter mode; `edit` (F2, a double click, the
   * bar) leaves the arrows to the caret.
   */
  mode: 'enter' | 'edit';
  /** The reference the last click or arrow put in the formula, replaced by the next one. */
  point?: Pointed;
}

interface Resizing {
  axis: 'row' | 'column';
  index: number;
  origin: number;
  base: number;
  size: number;
}

interface FunctionHints {
  token: FunctionToken;
  names: string[];
  active: number;
}

type Panel = 'conditional' | 'validation' | 'comments' | 'names' | 'charts' | 'pivots' | null;

/** A chart being dragged by its frame or its corner, and how far the pointer went. */
interface ChartDrag {
  index: number;
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  dx: number;
  dy: number;
}

/** A new chart's size: 4.8 by 2.9 inches, as Excel makes one. */
const NEW_CHART_EMU = { width: 4_389_120, height: 2_651_760 };

/** The choices of a cell with a list validation, opened from its arrow. */
interface ListMenu extends CellPosition {
  anchor: ValidationAnchor;
  choices: ValidationChoice[];
  current: string;
  start: number;
}

interface OpenFilter {
  column: number;
  choices: FilterChoice[];
  shown: string[] | null;
  position: { top: number; left: number };
}

/** What a host can ask of a mounted grid. */
export interface SheetGridHandle {
  activeSheet: number;
  /** The selected window of the active sheet. */
  selection: CellWindow;
  /** Draw the workbook again, after the host changed it itself. */
  refresh: () => void;
  focus: () => void;
}

/** A workbook edited together: a `SheetCollaboration`, whose `document` the grid is given as `sheet`. */
export interface SheetGridCollaboration {
  /** Called after another client changed the workbook. */
  subscribe: (listener: () => void) => () => void;
  /** Share the selection of this grid. */
  setSelection: (selection: { sheet: number; window: CellWindow } | null) => void;
  /** Where the others' selections are. */
  remoteSelections: () => { client: number; name: string; color: string; sheet: number; window: CellWindow }[];
  /** Called when the others' presence changes. */
  onPresence: (listener: () => void) => () => void;
}

export interface SheetGridProps {
  /** The workbook to edit; the grid changes it in place. */
  sheet: SheetDocument;
  /** Called after every change to the workbook. */
  onChange?: () => void;
  /** False shows the workbook without letting it change. */
  editable?: boolean;
  /** The words of the grid, in the host's language; English by default. */
  labels?: Partial<SheetGridLabels>;
  /** Who writes the comments added in the grid. */
  author?: string;
  /** Edit together: the grid redraws on the others' changes and shows where they are. */
  collaboration?: SheetGridCollaboration;
  /** False hides the "Powered by RelyBytes S.r.l." line, which needs RelyBytes S.r.l.'s written permission. */
  poweredBy?: boolean;
  className?: string;
  /**
   * Called once when the spreadsheet engine traps on this `sheet` (a bug of the engine, never a
   * refused edit): the grid then shows `labels.engineFailed` in place of the workbook, which
   * cannot be used or freed any more, and the host opens the workbook again and passes the new
   * `SheetDocument`. In a shared workbook `SheetCollaboration` calls its `onReload` too.
   */
  onEngineError?: (error: SheetEngineError) => void;
  /**
   * Called on Ctrl+S (Cmd+S on a Mac) anywhere in the grid, for the host to save. The browser's
   * "Save page as" never opens from the grid, with or without this callback.
   */
  onSaveShortcut?: () => void;
}

/** The context menus of the grid: a row or column header, the cells, a sheet tab, a chart. */
type MenuKind = 'row' | 'column' | 'cell' | 'tab' | 'chart';

/** What a paste from a menu takes: everything, the values alone, or the looks alone. */
type PasteMode = 'all' | 'values' | 'formats';

/** The sheet the grid shows for `index`: itself, else the next sheet shown, else the one before. */
function shownSheet(sheets: readonly { hidden?: boolean }[], index: number): number {
  if (!sheets[index]?.hidden) return index;
  for (let next = index + 1; next < sheets.length; next += 1) if (!sheets[next]!.hidden) return next;
  for (let previous = index - 1; previous >= 0; previous -= 1) if (!sheets[previous]!.hidden) return previous;
  return index;
}

/** The longest name a sheet takes. */
const MAX_SHEET_NAME = 31;

/** A range copied or cut in the grid, for a paste in the same workbook. */
interface CopiedRange {
  /** The text put on the clipboard with it: a paste of other text is not this copy. */
  text: string;
  sheet: number;
  /** The name of the sheet, to tell when another sheet now stands at `sheet`. */
  sheetName: string;
  window: CellWindow;
  /** A cut moves the cells on its paste, once; a copy copies them, formulas following. */
  mode: 'copy' | 'cut';
  /** The rows of `window` the copy took, when a filter hid some of them: they paste one under another. */
  rows?: number[];
}

/** Clipboard text compared without its line ends, which Windows turns into CRLF. */
function clipboardKey(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
}

/** Whether a formula's caret stands where a reference can go: after `=`, an operator, `(` or a separator. */
function pointable(text: string, caret: number): boolean {
  if (!text.startsWith('=') || caret < 1) return false;
  const before = text.slice(0, caret).trimEnd();
  const after = text.slice(caret);
  return /[=(,;+\-*/^&<>:]$/.test(before) && !/^[A-Za-z0-9_$.!]/.test(after);
}

/**
 * The next cell of a chosen range after `from`: Enter goes down the columns, Tab along the
 * rows, Shift backwards, wrapping round at the ends, as Excel moves the active cell in a range.
 */
function advanceInRange(window: CellWindow, from: CellPosition, key: 'Enter' | 'Tab', backwards: boolean): CellPosition {
  const step = backwards ? -1 : 1;
  let { row, column } = from;
  if (key === 'Enter') {
    row += step;
    if (row > window.bottom || row < window.top) {
      row = backwards ? window.bottom : window.top;
      column += step;
      if (column > window.right || column < window.left) column = backwards ? window.right : window.left;
    }
  } else {
    column += step;
    if (column > window.right || column < window.left) {
      column = backwards ? window.right : window.left;
      row += step;
      if (row > window.bottom || row < window.top) row = backwards ? window.bottom : window.top;
    }
  }
  return { row, column };
}

interface SheetGridViewProps extends SheetGridProps {
  /** Tell the grid around that the engine trapped; true when the error was a trap. */
  reportEngineFailure: (error: unknown) => boolean;
}

function borderCss(border: Border | null | undefined): string | undefined {
  if (!border || border.style === 'none') return undefined;
  const width = Math.max(1, Math.round(((border.widthEighths / 8) * 96) / 72));
  const style = border.style === 'single' ? 'solid' : border.style;
  return `${border.style === 'double' ? Math.max(3, width) : width}px ${style} #${border.colour ?? '000000'}`;
}

function cellCss(cell: SheetCell | undefined, style: CellStyle | undefined, look: ConditionalLook | undefined): CSSProperties {
  const css: CSSProperties = {};
  if (style) {
    if (style.font.family) css.fontFamily = style.font.family;
    if (style.font.sizeTenths) css.fontSize = `${style.font.sizeTenths / 10}pt`;
    if (style.font.colour) css.color = `#${style.font.colour}`;
    if (style.font.bold) css.fontWeight = 700;
    if (style.font.italic) css.fontStyle = 'italic';
    const decorations = [style.font.underline ? 'underline' : '', style.font.strike ? 'line-through' : ''].filter(Boolean);
    if (decorations.length > 0) css.textDecoration = decorations.join(' ');
    if (style.fill) css.background = `#${style.fill}`;
    css.borderTop = borderCss(style.borders.top);
    css.borderRight = borderCss(style.borders.right);
    css.borderBottom = borderCss(style.borders.bottom);
    css.borderLeft = borderCss(style.borders.left);
    if (style.wrap) css.whiteSpace = 'normal';
    if (style.indent) css.paddingLeft = `calc(${style.indent * 10}pt + 4px)`;
    if (style.vertical) css.alignItems = style.vertical === 'top' ? 'flex-start' : style.vertical === 'center' ? 'center' : 'flex-end';
  }
  const horizontal =
    style?.horizontal ??
    (cell?.kind === 'number' ? 'right' : cell?.kind === 'bool' || cell?.kind === 'error' ? 'center' : null);
  if (horizontal) css.justifyContent = horizontal === 'center' ? 'center' : horizontal === 'right' ? 'flex-end' : 'flex-start';
  if (horizontal) css.textAlign = horizontal;
  if (look) {
    if (look.fill) css.background = `#${look.fill}`;
    if (look.fontColour) css.color = `#${look.fontColour}`;
    if (look.bold !== null) css.fontWeight = look.bold ? 700 : 400;
    if (look.italic !== null) css.fontStyle = look.italic ? 'italic' : 'normal';
  }
  return css;
}

function contains(window: CellWindow, { row, column }: CellPosition): boolean {
  return row >= window.top && row <= window.bottom && column >= window.left && column <= window.right;
}

let measuring: CanvasRenderingContext2D | null | undefined;

/** The width a text takes in the grid's font, measured when the browser can, else estimated. */
function textWidth(text: string): number {
  if (measuring === undefined) {
    try {
      measuring = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    } catch {
      measuring = null;
    }
    if (measuring) measuring.font = '13px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif';
  }
  return measuring ? measuring.measureText(text).width : text.length * 7;
}

/** The grid itself; `SheetGrid` wraps it to survive a trap of the engine. */
const SheetGridView = forwardRef(function SheetGridView(
  {
    sheet,
    onChange,
    editable = true,
    labels,
    author,
    collaboration,
    poweredBy = true,
    className,
    reportEngineFailure,
    onSaveShortcut,
  }: SheetGridViewProps,
  ref: Ref<SheetGridHandle>,
): ReactElement {
  const words = useMemo(() => ({ ...ENGLISH_SHEET_GRID_LABELS, ...labels }), [labels]);
  const [activeSheet, setActiveSheet] = useState(0);
  const [revision, refresh] = useReducer((value: number) => value + 1, 0);
  const [selection, setSelection] = useState<Selection>({ anchor: { row: 0, column: 0 }, focus: { row: 0, column: 0 } });
  const [presence, refreshPresence] = useReducer((value: number) => value + 1, 0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [scroll, setScroll] = useState({ top: 0, left: 0 });
  const [viewportSize, setViewportSize] = useState({ width: 960, height: 480 });
  const [renaming, setRenaming] = useState<{ index: number; name: string } | null>(null);
  const [resizing, setResizing] = useState<Resizing | null>(null);
  const [filling, setFilling] = useState<{ source: CellWindow; target: CellWindow } | null>(null);
  const [hints, setHints] = useState<FunctionHints | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [bordersOpen, setBordersOpen] = useState(false);
  const [openFilter, setOpenFilter] = useState<OpenFilter | null>(null);
  const [listMenu, setListMenu] = useState<ListMenu | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [chosenChart, setChosenChart] = useState<number | null>(null);
  const [chartError, setChartError] = useState<string | null>(null);
  const [pivotError, setPivotError] = useState<string | null>(null);
  const [chartDrag, setChartDrag] = useState<ChartDrag | null>(null);
  const [menu, setMenu] = useState<{ kind: MenuKind; position: MenuPosition; tab?: number } | null>(null);
  const [sizing, setSizing] = useState<{ axis: Axis; position: MenuPosition } | null>(null);
  const [headerDrag, setHeaderDrag] = useState<HeaderDrag | null>(null);
  const [painter, setPainter] = useState<Painter | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const rowHeaders = useRef<HTMLDivElement>(null);
  const columnHeaders = useRef<HTMLDivElement>(null);
  const cellEditor = useRef<HTMLInputElement>(null);
  const barEditor = useRef<HTMLInputElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const dragging = useRef(false);
  const copied = useRef<CopiedRange | null>(null);
  // The range drawn with a dashed frame while its copy or cut waits for a paste.
  const [marquee, setMarquee] = useState<CopiedRange | null>(null);
  // A Ctrl+C or Ctrl+X whose copy or cut event has not come yet (Safari may not send one).
  const pendingCopy = useRef<'copy' | 'cut' | null>(null);
  // Set while an edit is being closed on purpose, so the blur that follows does not commit it.
  const closing = useRef(false);
  // The text of a cut already pasted: Excel empties the clipboard then, so it pastes nothing more.
  const pastedCut = useRef<string | null>(null);
  // The column a run of Tabs started from, where the Enter that ends the row goes back to.
  const tabStart = useRef<number | null>(null);
  // Set while the mouse drags over cells to point a formula at a range.
  const pointing = useRef(false);
  // A press on a row or column header not yet let go: passing over others chooses them too.
  const headerSelecting = useRef<{ axis: Axis; from: number } | null>(null);

  // The sheet shown at the last render, by name: what `settleAfterChange` keeps open.
  const openSheet = useRef({ name: '', index: 0 });
  const workbook = useMemo(() => {
    const sheets = sheet.sheets();
    const index = shownSheet(sheets, Math.min(activeSheet, sheets.length - 1));
    const looks = new Map<string, ConditionalLook>();
    for (const look of sheet.conditionalLooks(index)) looks.set(`${look.row}:${look.column}`, look);
    return {
      sheets,
      index,
      summary: sheets[index],
      styles: sheet.styles(),
      merges: sheet.merges(index),
      looks,
      invalid: new Set(sheet.invalidCells(index).map(([row, column]) => `${row}:${column}`)),
      comments: sheet.comments(index),
      charts: sheet.charts(index),
      commented: new Map(sheet.comments(index).map((comment) => [`${comment.row}:${comment.column}`, comment])),
    };
    // `revision` stands for every edit of the workbook, which changes in place.
  }, [sheet, activeSheet, revision]);
  openSheet.current = { name: workbook.summary?.name ?? '', index: workbook.index };

  /**
   * After the workbook changed (an edit here, an undo, another client's operation): the open sheet
   * stays open when sheets were inserted, moved or removed before it, a pending cut is called off,
   * as in Excel, and a copy whose sheet moved is forgotten, so a paste never takes the cells now at
   * its old place.
   */
  const settleAfterChange = useCallback(() => {
    const names = sheet.sheets().map((summary) => summary.name);
    const open = openSheet.current;
    if (names[open.index] !== open.name) {
      const found = names.indexOf(open.name);
      if (found >= 0) {
        setActiveSheet(found);
        openSheet.current = { name: open.name, index: found };
      }
    }
    const own = copied.current;
    if (own && (own.mode === 'cut' || names[own.sheet] !== own.sheetName)) {
      copied.current = null;
      setMarquee(null);
    }
  }, [sheet]);

  const functionNames = useMemo(() => sheet.functionNames(), [sheet]);
  const frozenRows = workbook.summary.frozenRows ?? 0;
  const frozenColumns = workbook.summary.frozenColumns ?? 0;
  const filter = workbook.summary.autoFilter ?? null;

  const rows = useMemo(() => {
    const sizes: [number, number][] = workbook.summary.rowHeights.map(([row, points]) => [row, rowHeightPixels(points)]);
    if (resizing?.axis === 'row') sizes.push([resizing.index, resizing.size]);
    return new GridAxis(DEFAULT_ROW_HEIGHT, new Map(sizes));
  }, [workbook, resizing]);
  const columns = useMemo(() => {
    // A width of 0 hides the column, where the pixels of a width would leave a sliver of it.
    const sizes: [number, number][] = workbook.summary.columnWidths.map(([column, width]) => [
      column,
      width === 0 ? 0 : columnWidthPixels(width),
    ]);
    if (resizing?.axis === 'column') sizes.push([resizing.index, resizing.size]);
    return new GridAxis(DEFAULT_COLUMN_WIDTH, new Map(sizes));
  }, [workbook, resizing]);
  const frozenHeight = rows.offset(frozenRows);
  const frozenWidth = columns.offset(frozenColumns);

  // Rows and columns of size 0 are hidden; the rows a filter hides are its own business.
  const hiddenRows = useMemo(() => {
    const filtered = new Set(filter?.hiddenRows ?? []);
    return new Set(workbook.summary.rowHeights.filter(([row, height]) => height === 0 && !filtered.has(row)).map(([row]) => row));
  }, [workbook, filter]);
  const hiddenColumns = useMemo(
    () => new Set(workbook.summary.columnWidths.filter(([, width]) => width === 0).map(([column]) => column)),
    [workbook],
  );

  const selected = useMemo(
    () => coverMerges(windowBetween(selection.anchor, selection.focus), workbook.merges),
    [selection, workbook.merges],
  );
  // The active cell: where typing writes and Enter or Tab moves from.
  const active = selection.active ?? selection.anchor;
  // Read by the window's mouseup, which outlives a render.
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const painterRef = useRef(painter);
  painterRef.current = painter;
  // Read by the window's mouseup, which may come before the render of the last drag move.
  const fillingRef = useRef(filling);
  fillingRef.current = filling;

  useEffect(() => {
    if (!collaboration) return;
    const stopChanges = collaboration.subscribe(() => {
      settleAfterChange();
      refresh();
      onChangeRef.current?.();
    });
    const stopPresence = collaboration.onPresence(refreshPresence);
    return () => {
      stopChanges();
      stopPresence();
    };
  }, [collaboration, settleAfterChange]);

  useEffect(() => {
    collaboration?.setSelection({ sheet: workbook.index, window: selected });
  }, [collaboration, workbook.index, selected]);

  const others = useMemo(
    () => (collaboration ? collaboration.remoteSelections().filter((other) => other.sheet === workbook.index) : []),
    // `presence` stands for every change of the others' selections.
    [collaboration, workbook.index, presence],
  );
  // The grid reaches past the data and the selection; a selection of whole columns (or of the
  // whole sheet) ends at the last row drawn, so it keeps the rows without adding more each time
  // it is made, and the same for whole rows and the columns.
  const allRows = selection.whole === 'columns' || selection.whole === 'all';
  const allColumns = selection.whole === 'rows' || selection.whole === 'all';
  const rowCount = Math.max(MINIMUM_ROWS, workbook.summary.rows + EXTRA_ROWS, selected.bottom + 1 + (allRows ? 0 : EXTRA_ROWS));
  const columnCount = Math.max(MINIMUM_COLUMNS, workbook.summary.columns + EXTRA_COLUMNS, selected.right + 1 + (allColumns ? 0 : EXTRA_COLUMNS));

  const visible: CellWindow = useMemo(() => {
    const top = Math.min(rows.indexAt(scroll.top + frozenHeight), rowCount - 1);
    const left = Math.min(columns.indexAt(scroll.left + frozenWidth), columnCount - 1);
    return {
      top: Math.max(top, frozenRows),
      left: Math.max(left, frozenColumns),
      bottom: Math.min(rowCount - 1, rows.indexAt(scroll.top + viewportSize.height) + 1),
      right: Math.min(columnCount - 1, columns.indexAt(scroll.left + viewportSize.width) + 1),
    };
  }, [rows, columns, scroll, viewportSize, rowCount, columnCount, frozenHeight, frozenWidth, frozenRows, frozenColumns]);

  const cells = useMemo(() => {
    const map = new Map<string, SheetCell>();
    const windows: CellWindow[] = [visible];
    if (frozenRows > 0) windows.push({ top: 0, bottom: frozenRows - 1, left: visible.left, right: visible.right });
    if (frozenColumns > 0) windows.push({ top: visible.top, bottom: visible.bottom, left: 0, right: frozenColumns - 1 });
    if (frozenRows > 0 && frozenColumns > 0) windows.push({ top: 0, bottom: frozenRows - 1, left: 0, right: frozenColumns - 1 });
    for (const window of windows) {
      for (const cell of sheet.cells(workbook.index, window)) map.set(`${cell.row}:${cell.column}`, cell);
    }
    return map;
  }, [sheet, workbook, visible, frozenRows, frozenColumns]);

  const cellAt = useCallback(
    ({ row, column }: CellPosition): SheetCell | undefined =>
      cells.get(`${row}:${column}`) ?? sheet.cells(workbook.index, { top: row, left: column, bottom: row, right: column })[0],
    [cells, sheet, workbook.index],
  );

  // A new `workbook` follows every edit, and a chart is drawn again from the values it changed.
  const pictures = useMemo(() => sheet.pictures(workbook.index), [sheet, workbook]);
  const pictureUrls = usePictureUrls(pictures, (position) => sheet.pictureBytes(workbook.index, position));
  // A chart is listed among the pictures, drawn, and among the charts, where it is named.
  const pictureName = (picture: SheetPicture): string => {
    const chart = workbook.charts.find(
      ({ placement }) =>
        placement.row === picture.row &&
        placement.column === picture.column &&
        placement.offsetX === picture.offsetXEmu &&
        placement.offsetY === picture.offsetYEmu &&
        placement.width === picture.widthEmu &&
        placement.height === picture.heightEmu,
    );
    if (!chart) return picture.description ?? '';
    return `${words.chartLabel} ${chart.spec?.title || picture.description || chart.index + 1}`;
  };

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => {
      if (element.clientWidth > 0 && element.clientHeight > 0) {
        setViewportSize({ width: element.clientWidth, height: element.clientHeight });
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (pendingCaret.current === null) return;
    const input = editing?.source === 'bar' ? barEditor.current : cellEditor.current;
    input?.setSelectionRange(pendingCaret.current, pendingCaret.current);
    pendingCaret.current = null;
  });

  /** Why rely-office refused an edit, in the grid's words when it has its own. */
  const refusal = useCallback(
    (error: unknown): string => {
      if (reportEngineFailure(error)) return words.engineFailed;
      if (error instanceof WorkbookTooLargeToEditError) return words.tooLargeToEdit(error.limit);
      if (error instanceof RelyOfficeError && error.code === 'INVALID_FORMULA') {
        const found = /^invalid formula at character (\d+): (.+)$/.exec(error.message);
        if (found) return words.invalidFormula(Number(found[1]), words.formulaErrors[found[2]!] ?? found[2]!);
      }
      return error instanceof Error ? error.message : String(error);
    },
    [words, reportEngineFailure],
  );

  /** Run an edit of the workbook; a refusal of rely-office is shown and changes nothing. */
  const mutate = useCallback(
    (edit: () => void): boolean => {
      // A grid that cannot be changed changes nothing, whatever control asks.
      if (!editable) return false;
      try {
        edit();
        setMessage(null);
        settleAfterChange();
        refresh();
        onChange?.();
        return true;
      } catch (error) {
        setMessage(refusal(error));
        return false;
      }
    },
    [editable, onChange, refusal, settleAfterChange],
  );

  /** Put the painter's look on a target: a single cell takes the whole source from there. */
  const paint = useCallback(
    (target: CellWindow) => {
      const current = painterRef.current;
      if (!current) return;
      const { source } = current;
      const one = target.top === target.bottom && target.left === target.right;
      const window = one
        ? { top: target.top, left: target.left, bottom: target.top + source.bottom - source.top, right: target.left + source.right - source.left }
        : target;
      mutate(() => sheet.copyStyles(current.sheet, source, workbook.index, window));
      if (!current.sticky) setPainter(null);
    },
    [mutate, sheet, workbook.index],
  );

  /**
   * End a drag of the fill handle: `apply` fills the target, else the drag is dropped. It runs
   * here, not in a state updater, which React may call twice; the second of a pointerup and the
   * mouseup that follows it finds nothing left to do.
   */
  const endFill = useCallback(
    (apply: boolean) => {
      const current = fillingRef.current;
      if (!current) return;
      fillingRef.current = null;
      setFilling(null);
      if (!apply) return;
      const { source, target } = current;
      const grew =
        source.top !== target.top || source.left !== target.left || source.bottom !== target.bottom || source.right !== target.right;
      if (grew && mutate(() => sheet.fillRange(workbook.index, source, target))) {
        setSelection({ anchor: { row: target.top, column: target.left }, focus: { row: target.bottom, column: target.right } });
      }
    },
    [mutate, sheet, workbook.index],
  );
  const endFillRef = useRef(endFill);
  endFillRef.current = endFill;

  /** Aim the fill at a cell: the target changes, and the grid draws again, only when it moved. */
  const aimFill = useCallback((cell: CellPosition) => {
    const fill = fillingRef.current;
    if (!fill) return;
    const target = fillTarget(fill.source, cell);
    const same =
      target.top === fill.target.top && target.left === fill.target.left && target.bottom === fill.target.bottom && target.right === fill.target.right;
    if (same) return;
    const next = { ...fill, target };
    fillingRef.current = next;
    setFilling(next);
  }, []);

  useEffect(() => {
    const release = () => {
      const selecting = dragging.current;
      dragging.current = false;
      pointing.current = false;
      headerSelecting.current = null;
      if (selecting && painterRef.current) paint(selectedRef.current);
      endFill(true);
    };
    window.addEventListener('mouseup', release);
    return () => window.removeEventListener('mouseup', release);
  }, [endFill, paint]);

  /** The cell under a point of the window, over whichever pane it is; past the grid, its nearest. */
  const cellAtPoint = (x: number, y: number): CellPosition => {
    const element = viewport.current;
    const box = element?.getBoundingClientRect();
    const localX = x - (box?.left ?? 0);
    const localY = y - (box?.top ?? 0);
    const canvasX = localX < frozenWidth ? localX : localX + (element?.scrollLeft ?? 0);
    const canvasY = localY < frozenHeight ? localY : localY + (element?.scrollTop ?? 0);
    return {
      row: Math.min(rowCount - 1, rows.indexAt(Math.max(0, canvasY))),
      column: Math.min(columnCount - 1, columns.indexAt(Math.max(0, canvasX))),
    };
  };
  const cellAtPointRef = useRef(cellAtPoint);
  cellAtPointRef.current = cellAtPoint;

  // A drag of the fill handle by a pointer: the target follows at most once a frame, however
  // many moves come, and the release fills the cell under the point where it happens, even when
  // no move came before it; a cancelled pointer or a window losing the focus drops the drag. The
  // window listeners go on in the pointerdown handler itself, so a release that comes before React
  // has drawn the drag is still seen.
  const fillListeners = useRef<(() => void) | null>(null);
  const stopFillListeners = useCallback(() => {
    fillListeners.current?.();
    fillListeners.current = null;
  }, []);
  const startFillListeners = useCallback((startX: number, startY: number) => {
    stopFillListeners();
    let frame: number | null = null;
    let last: { x: number; y: number } | null = null;
    // A press that moves no further than a few pixels is a click: half of the square and its
    // margin lie over the next row and column, and a click there must not fill them, as in Excel.
    let dragged = false;
    const away = (event: PointerEvent) =>
      Math.abs(event.clientX - startX) > FILL_DRAG_THRESHOLD || Math.abs(event.clientY - startY) > FILL_DRAG_THRESHOLD;
    const aim = () => {
      frame = null;
      if (last) aimFill(cellAtPointRef.current(last.x, last.y));
    };
    const schedule = (run: () => void): number =>
      typeof requestAnimationFrame === 'function' ? requestAnimationFrame(run) : (setTimeout(run, 16) as unknown as number);
    const unschedule = (id: number) =>
      typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id);
    const move = (event: PointerEvent) => {
      if (!dragged && !away(event)) return;
      dragged = true;
      last = { x: event.clientX, y: event.clientY };
      if (frame === null) frame = schedule(aim);
    };
    const up = (event: PointerEvent) => {
      stopFillListeners();
      // A fast drag may reach the release with no move: the release point aims the fill.
      if (dragged || away(event)) {
        last = { x: event.clientX, y: event.clientY };
        aim();
      }
      endFillRef.current(true);
    };
    const drop = () => {
      stopFillListeners();
      endFillRef.current(false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', drop);
    window.addEventListener('blur', drop);
    fillListeners.current = () => {
      if (frame !== null) unschedule(frame);
      frame = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', drop);
      window.removeEventListener('blur', drop);
    };
  }, [aimFill, stopFillListeners]);
  // A drag ended another way (Escape, a mouse release) or a grid going away takes the listeners off.
  const fillActive = filling !== null;
  useEffect(() => {
    if (!fillActive) stopFillListeners();
  }, [fillActive, stopFillListeners]);
  useEffect(() => stopFillListeners, [stopFillListeners]);

  useEffect(() => {
    if (!resizing) return;
    const move = (event: MouseEvent) => {
      const pointer = resizing.axis === 'column' ? event.clientX : event.clientY;
      setResizing((current) =>
        current ? { ...current, size: Math.max(MINIMUM_DRAGGED_SIZE, current.base + pointer - current.origin) } : current,
      );
    };
    const finish = () => {
      const { axis, index, size, base } = resizing;
      setResizing(null);
      if (size === base) return;
      mutate(() =>
        axis === 'column'
          ? sheet.setColumnWidth(workbook.index, index, columnWidthCharacters(size))
          : sheet.setRowHeight(workbook.index, index, rowHeightPoints(size)),
      );
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', finish);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', finish);
    };
  }, [resizing, mutate, sheet, workbook.index]);

  const scrollIntoView = useCallback(
    ({ row, column }: CellPosition) => {
      const element = viewport.current;
      if (!element) return;
      if (row >= frozenRows) {
        const top = rows.offset(row);
        const bottom = top + rows.size(row);
        if (top < element.scrollTop + frozenHeight) element.scrollTop = top - frozenHeight;
        else if (bottom > element.scrollTop + viewportSize.height) element.scrollTop = bottom - viewportSize.height;
      }
      if (column >= frozenColumns) {
        const left = columns.offset(column);
        const right = left + columns.size(column);
        if (left < element.scrollLeft + frozenWidth) element.scrollLeft = left - frozenWidth;
        else if (right > element.scrollLeft + viewportSize.width) element.scrollLeft = right - viewportSize.width;
      }
    },
    [rows, columns, viewportSize, frozenRows, frozenColumns, frozenHeight, frozenWidth],
  );

  const moveTo = useCallback(
    (position: CellPosition, extend = false) => {
      const target = { row: Math.max(0, position.row), column: Math.max(0, position.column) };
      // Any move but a Tab, which sets it again after, ends the row a run of Tabs typed.
      tabStart.current = null;
      setSelection((current) => (extend ? { anchor: current.anchor, focus: target } : { anchor: target, focus: target }));
      scrollIntoView(target);
    },
    [scrollIntoView],
  );

  /**
   * The cell `rowStep` rows and `columnStep` columns from `from`, passing over hidden rows and
   * columns (size 0, hidden or filtered out) as every spreadsheet does; where only hidden ones are
   * left before the sheet's edge, the cell stays where it was on that axis.
   */
  const shownStep = useCallback(
    (from: CellPosition, rowStep: number, columnStep: number): CellPosition => {
      const along = (start: number, delta: number, size: (index: number) => number) => {
        if (delta === 0) return start;
        const direction = Math.sign(delta);
        let index = start + delta;
        // Hidden runs are finite: a cap keeps a broken size function from looping.
        for (let guard = 0; index >= 0 && size(index) === 0 && guard < 1_048_576; guard += 1) index += direction;
        return index < 0 ? (size(0) === 0 ? start : 0) : index;
      };
      return {
        row: along(from.row, rowStep, (index) => rows.size(index)),
        column: along(from.column, columnStep, (index) => columns.size(index)),
      };
    },
    [rows, columns],
  );

  /** The cell `rowStep` rows and `columnStep` columns on, from the far side of a merge `from` is in. */
  const stepOut = (from: CellPosition, rowStep: number, columnStep: number): CellPosition => {
    const merge = workbook.merges.find(
      (each) => from.row >= each.firstRow && from.row <= each.lastRow && from.column >= each.firstColumn && from.column <= each.lastColumn,
    );
    const base = merge
      ? {
          row: rowStep > 0 ? merge.lastRow : rowStep < 0 ? merge.firstRow : from.row,
          column: columnStep > 0 ? merge.lastColumn : columnStep < 0 ? merge.firstColumn : from.column,
        }
      : from;
    return shownStep(base, rowStep, columnStep);
  };

  /** Whether the selection is a range of cells, more than the cell (or merge) at `cell`, not whole rows or columns. */
  const choosesMore = (window: CellWindow, cell: CellPosition): boolean => {
    if (selection.whole !== undefined) return false;
    const own = coverMerges(windowBetween(cell, cell), workbook.merges);
    return own.top !== window.top || own.left !== window.left || own.bottom !== window.bottom || own.right !== window.right;
  };

  /** Move the active cell inside the chosen range, which stays chosen. */
  const moveActive = (position: CellPosition) => {
    setSelection((current) => ({ ...current, active: position }));
    scrollIntoView(position);
  };

  /**
   * Where Enter (down) or Tab (right) goes from `from`, Shift going back: within a chosen range
   * the active cell moves inside it, wrapping round; an Enter that ends a run of Tabs goes back
   * to the column the run started from, as Excel does.
   */
  const follow = (from: CellPosition, key: 'Enter' | 'Tab', backwards: boolean) => {
    const window = selectedRef.current;
    if (choosesMore(window, from)) {
      moveActive(advanceInRange(window, from, key, backwards));
      return;
    }
    if (key === 'Tab') {
      const origin = tabStart.current ?? from.column;
      moveTo(stepOut(from, 0, backwards ? -1 : 1));
      tabStart.current = origin;
      return;
    }
    const origin = tabStart.current;
    const next = stepOut(from, backwards ? -1 : 1, 0);
    moveTo(origin !== null && !backwards ? { row: next.row, column: origin } : next);
  };

  const focusGrid = () => viewport.current?.focus();

  /**
   * Close the choices of a list for a reason other than a press: the focus goes back to the grid
   * when it was in the list, as the list is about to go and the focus would fall to the page.
   */
  const dropListMenu = useCallback(() => {
    const focused = typeof document === 'undefined' ? null : document.activeElement;
    if (focused?.closest?.('.rely-sheet-validation-menu')) viewport.current?.focus();
    setListMenu(null);
  }, []);

  // The choices of a list belong to the cell they opened from: moving away, or to another sheet, closes them.
  useEffect(() => {
    dropListMenu();
  }, [dropListMenu, workbook.index, active.row, active.column]);

  const updateHints = (text: string, caret: number | null) => {
    const token = caret === null ? null : functionTokenAt(text, caret);
    const names = token ? suggestFunctions(functionNames, token.prefix) : [];
    setHints(token && names.length > 0 ? { token, names, active: 0 } : null);
  };

  const typeInto = (text: string, caret: number | null) => {
    // Typing ends pointing: the next click or arrow puts a new reference in.
    setEditing((current) => (current ? { ...current, text, point: undefined } : current));
    updateHints(text, caret);
  };

  /** Write what was typed, or chosen from a list, into a cell; a value its validation stops is refused. */
  const writeInput = useCallback(
    (row: number, column: number, text: string): boolean =>
      mutate(() => {
        sheet.setInput(workbook.index, row, column, text);
        const check = sheet.validation(workbook.index, row, column);
        const rule = check.validation;
        if (!check.valid && rule && rule.showError !== false && (rule.errorStyle ?? 'stop') === 'stop') {
          // Undo rather than type the old value back, so the refused value is no step of the history.
          sheet.undo();
          throw new Error(rule.error ?? words.invalidValue);
        }
      }),
    [sheet, workbook.index, mutate, words.invalidValue],
  );

  /**
   * Write the edit and close it, then move as Enter or Tab asked; `all` (Ctrl+Enter) writes it in
   * every chosen cell, a formula's references moving with each. False when the edit was refused:
   * it stays open, with the reason shown.
   */
  const commit = (move?: { key: 'Enter' | 'Tab'; backwards: boolean }, all = false): boolean => {
    if (!editing) return true;
    const { row, column, text } = editing;
    const window = selectedRef.current;
    let done: boolean;
    if (all && choosesMore(window, { row, column })) {
      const inputs: [number, number, string][] = [];
      for (let target = window.top; target <= window.bottom; target += 1) {
        for (let side = window.left; side <= window.right; side += 1) {
          inputs.push([target, side, shiftFormula(text, target - row, side - column)]);
        }
      }
      done = mutate(() => sheet.setInputs(workbook.index, inputs));
    } else {
      done = writeInput(row, column, text);
    }
    if (!done) return false;
    closing.current = true;
    setEditing(null);
    setHints(null);
    if (move && !all) follow({ row, column }, move.key, move.backwards);
    focusGrid();
    return true;
  };

  /** Drop the edit under way, the cell keeping what it held. */
  const cancelEditing = () => {
    closing.current = true;
    setEditing(null);
    setHints(null);
    setMessage(null);
    pointing.current = false;
    focusGrid();
  };

  const startEditing = (text?: string) => {
    if (!editable) return;
    closing.current = false;
    const initial = text ?? sheet.input(workbook.index, active.row, active.column);
    setEditing({ ...active, text: initial, source: 'cell', mode: text === undefined ? 'edit' : 'enter' });
    updateHints(initial, text === undefined ? null : initial.length);
  };

  /** The field the edit is typed in: the cell's editor or the formula bar. */
  const editorInput = (): HTMLInputElement | null => (editing?.source === 'bar' ? barEditor.current : cellEditor.current);

  /**
   * Point the formula being typed at the cells from `anchor` to `focus`: their reference goes in
   * at the caret, or takes the place of the one pointed at last.
   */
  const pointAt = (anchor: CellPosition, focus: CellPosition, drag: boolean) => {
    if (!editing) return;
    const caret = editorInput()?.selectionStart ?? editing.text.length;
    const replace = editing.point !== undefined && (drag || caret === editing.point.end);
    const [start, end] = replace && editing.point ? [editing.point.start, editing.point.end] : [caret, caret];
    const window = coverMerges(windowBetween(anchor, focus), workbook.merges);
    const one = coverMerges(windowBetween(anchor, anchor), workbook.merges);
    const same = window.top === one.top && window.left === one.left && window.bottom === one.bottom && window.right === one.right;
    const reference = same
      ? cellName({ row: window.top, column: window.left })
      : `${cellName({ row: window.top, column: window.left })}:${cellName({ row: window.bottom, column: window.right })}`;
    const text = `${editing.text.slice(0, start)}${reference}${editing.text.slice(end)}`;
    pendingCaret.current = start + reference.length;
    setEditing({ ...editing, text, point: { start, end: start + reference.length, anchor, focus } });
    setHints(null);
  };

  /** Whether a click or an arrow now points the formula being typed at a cell. */
  const canPoint = (): boolean => {
    if (!editing || !editing.text.startsWith('=')) return false;
    const caret = editorInput()?.selectionStart ?? editing.text.length;
    if (editing.point && caret === editing.point.end) return true;
    return pointable(editing.text, caret);
  };

  const step = (direction: 'undo' | 'redo') => {
    if (!editable) return;
    let moved: boolean;
    try {
      moved = direction === 'undo' ? sheet.undo() : sheet.redo();
    } catch (error) {
      setMessage(refusal(error));
      return;
    }
    if (!moved) return;
    setEditing(null);
    setMessage(null);
    settleAfterChange();
    refresh();
    onChange?.();
  };

  const activeStyle = workbook.styles[cellAt(active)?.style ?? 0] ?? workbook.styles[0];
  const toggle = (key: 'bold' | 'italic' | 'underline' | 'strike') =>
    mutate(() => sheet.setStyle(workbook.index, selected, { [key]: !(activeStyle?.font[key] ?? false) }));
  const applyStyle = (patch: StylePatch) => mutate(() => sheet.setStyle(workbook.index, selected, patch));

  const filterWindow: CellWindow | null = filter ? { top: filter.top, left: filter.left, bottom: filter.bottom, right: filter.right } : null;
  const usedWindow: CellWindow = {
    top: 0,
    left: 0,
    bottom: Math.max(0, workbook.summary.rows - 1),
    right: Math.max(0, workbook.summary.columns - 1),
  };
  const single = selected.top === selected.bottom && selected.left === selected.right;

  /** Whether the first row of a window reads as its heading: text over other values, or bold. */
  const hasHeading = (window: CellWindow, column: number): boolean => {
    if (window.bottom <= window.top) return false;
    const heading = sheet.cells(workbook.index, { ...window, bottom: window.top });
    if (heading.length === 0 || heading.some((cell) => cell.kind !== 'text')) return false;
    if (heading.some((cell) => workbook.styles[cell.style]?.font.bold)) return true;
    const below = sheet.cells(workbook.index, { top: window.top + 1, bottom: window.bottom, left: column, right: column });
    return below.some((cell) => cell.kind !== 'text');
  };

  const sort = (descending: boolean, column = selection.anchor.column) => {
    const inFilter = filterWindow && contains(filterWindow, { row: selection.anchor.row, column });
    const window = inFilter ? filterWindow : single ? usedWindow : selected;
    const key: SortKey = { column: Math.min(Math.max(column, window.left), window.right), descending };
    mutate(() => sheet.sortRange(workbook.index, window, [key], inFilter ? true : hasHeading(window, key.column)));
  };

  const toggleFilter = () =>
    mutate(() => sheet.setAutoFilter(workbook.index, filter ? null : single ? usedWindow : selected));

  const toggleFreeze = () =>
    mutate(() => {
      if (frozenRows > 0 || frozenColumns > 0) sheet.setFrozen(workbook.index, 0, 0);
      else if (selection.anchor.row === 0 && selection.anchor.column === 0) sheet.setFrozen(workbook.index, 1, 0);
      else sheet.setFrozen(workbook.index, selection.anchor.row, selection.anchor.column);
    });

  const fitColumn = (column: number) => {
    const last = Math.min(Math.max(0, workbook.summary.rows - 1), FIT_ROWS);
    const found = sheet.cells(workbook.index, { top: 0, bottom: last, left: column, right: column });
    if (found.length === 0) {
      mutate(() => sheet.setColumnWidth(workbook.index, column, null));
      return;
    }
    const widest = Math.max(...found.map((cell) => textWidth(cell.display)));
    mutate(() => sheet.setColumnWidth(workbook.index, column, columnWidthCharacters(Math.ceil(widest) + 12)));
  };

  /** Choose whole rows, from `from` to `to`, keeping the active cell's column as the anchor's. */
  const selectRows = (from: number, to: number) =>
    setSelection({ anchor: { row: from, column: 0 }, focus: { row: to, column: columnCount - 1 }, whole: 'rows' });
  const selectColumns = (from: number, to: number) =>
    setSelection({ anchor: { row: 0, column: from }, focus: { row: rowCount - 1, column: to }, whole: 'columns' });

  /** The hidden rows or columns inside a band or right beside it, as one run to show again. */
  const hiddenAround = (hidden: Set<number>, first: number, last: number): [number, number] | null => {
    let start = first;
    let end = last;
    while (start > 0 && hidden.has(start - 1)) start -= 1;
    while (hidden.has(end + 1)) end += 1;
    for (let index = start; index <= end; index += 1) if (hidden.has(index)) return [start, end];
    return null;
  };

  /** Move a band of rows or columns before `to`, the selection following it. */
  const moveBand = (axis: Axis, from: number, count: number, to: number) => {
    if (to >= from && to <= from + count) return;
    const moved = mutate(() =>
      axis === 'row' ? sheet.moveRows(workbook.index, from, count, to) : sheet.moveColumns(workbook.index, from, count, to),
    );
    if (!moved) return;
    const delta = (to > from ? to - count : to) - from;
    setSelection((current) => {
      const shift = ({ row, column }: CellPosition): CellPosition =>
        axis === 'row' ? { row: row + delta, column } : { row, column: column + delta };
      return { ...current, anchor: shift(current.anchor), focus: shift(current.focus) };
    });
  };

  /** Sort the sheet's data by a column, as Google Sheets does: the frozen rows, or a heading, stay on top. */
  const sortSheetBy = (column: number, descending: boolean) => {
    if (filterWindow && column >= filterWindow.left && column <= filterWindow.right) {
      mutate(() => sheet.sortRange(workbook.index, filterWindow, [{ column, descending }], true));
      return;
    }
    const window = { ...usedWindow, top: Math.min(frozenRows, usedWindow.bottom), right: Math.max(usedWindow.right, column) };
    const heading = frozenRows > 0 ? false : hasHeading(window, column);
    mutate(() => sheet.sortRange(workbook.index, window, [{ column, descending }], heading));
  };

  const closeMenu = useCallback(() => {
    const current = menuRef.current;
    setMenu(null);
    // A tab's menu gives the focus back to its tab, the others to the grid.
    const tab = current?.kind === 'tab' ? tabsRef.current?.querySelector<HTMLElement>(`[data-sheet="${current.tab}"]`) : null;
    (tab ?? viewport.current)?.focus();
  }, []);

  // The tabs are keyed by place: once a tab action adds, removes, moves or hides one, the tab the
  // menu gave the focus back to may show another sheet or be gone, so the focus goes to the tab of
  // the sheet now active.
  const focusActiveTab = useRef(false);
  useEffect(() => {
    if (!focusActiveTab.current) return;
    focusActiveTab.current = false;
    tabsRef.current?.querySelector<HTMLElement>(`[data-sheet="${workbook.index}"]`)?.focus();
  });

  /** Where a menu opened from the keyboard goes: by the selection's top-left cell. */
  const menuNearSelection = (): MenuPosition => {
    const box = viewport.current?.getBoundingClientRect();
    const x = columns.offset(selected.left) - (selected.left >= frozenColumns ? scroll.left : 0);
    const y = rows.offset(selected.top) + rows.size(selected.top) - (selected.top >= frozenRows ? scroll.top : 0);
    return { x: (box?.left ?? 0) + Math.max(0, x) + 4, y: (box?.top ?? 0) + Math.max(0, y) + 2 };
  };

  const rowItems = (): SheetMenuItem[] => {
    const { top, bottom } = selected;
    const count = bottom - top + 1;
    const lastColumn = Math.max(workbook.summary.columns - 1, selected.right, 0);
    const shown = hiddenAround(hiddenRows, top, bottom);
    return [
      ...clipboardItems(false),
      { key: 'insertAbove', separator: true, label: words.insertRowsAbove(count), onSelect: () => mutate(() => sheet.insertRows(workbook.index, top, count)) },
      { key: 'insertBelow', label: words.insertRowsBelow(count), onSelect: () => mutate(() => sheet.insertRows(workbook.index, bottom + 1, count)) },
      { key: 'delete', separator: true, label: words.deleteRows(count), onSelect: () => mutate(() => sheet.deleteRows(workbook.index, top, count)) },
      {
        key: 'clear',
        label: words.clearRows(count),
        onSelect: () => mutate(() => sheet.clearRange(workbook.index, { top, bottom, left: 0, right: lastColumn })),
      },
      { key: 'hide', separator: true, label: words.hideRows(count), onSelect: () => mutate(() => sheet.setRowsHidden(workbook.index, top, count, true)) },
      {
        key: 'show',
        label: words.showRows,
        disabled: shown === null,
        onSelect: () => shown && mutate(() => sheet.setRowsHidden(workbook.index, shown[0], shown[1] - shown[0] + 1, false)),
      },
      { key: 'resize', label: words.resizeRows(count), onSelect: () => setSizing({ axis: 'row', position: menu?.position ?? menuNearSelection() }) },
      { key: 'up', separator: true, label: words.moveRowsUp(count), disabled: top === 0, onSelect: () => moveBand('row', top, count, top - 1) },
      { key: 'down', label: words.moveRowsDown(count), onSelect: () => moveBand('row', top, count, bottom + 2) },
      {
        key: 'freeze',
        separator: true,
        label: words.freezeToRow(bottom + 1),
        onSelect: () => mutate(() => sheet.setFrozen(workbook.index, bottom + 1, frozenColumns)),
      },
      ...(frozenRows > 0
        ? [{ key: 'unfreeze', label: words.unfreezeRows, onSelect: () => mutate(() => sheet.setFrozen(workbook.index, 0, frozenColumns)) }]
        : []),
    ];
  };

  const columnItems = (): SheetMenuItem[] => {
    const { left, right } = selected;
    const count = right - left + 1;
    const lastRow = Math.max(workbook.summary.rows - 1, 0);
    const shown = hiddenAround(hiddenColumns, left, right);
    const name = columnName(left);
    return [
      ...clipboardItems(false),
      {
        key: 'insertLeft',
        separator: true,
        label: words.insertColumnsLeft(count),
        onSelect: () => mutate(() => sheet.insertColumns(workbook.index, left, count)),
      },
      {
        key: 'insertRight',
        label: words.insertColumnsRight(count),
        onSelect: () => mutate(() => sheet.insertColumns(workbook.index, right + 1, count)),
      },
      {
        key: 'delete',
        separator: true,
        label: words.deleteColumns(count),
        onSelect: () => mutate(() => sheet.deleteColumns(workbook.index, left, count)),
      },
      {
        key: 'clear',
        label: words.clearColumns(count),
        onSelect: () => mutate(() => sheet.clearRange(workbook.index, { top: 0, bottom: lastRow, left, right })),
      },
      {
        key: 'hide',
        separator: true,
        label: words.hideColumns(count),
        onSelect: () => mutate(() => sheet.setColumnsHidden(workbook.index, left, count, true)),
      },
      {
        key: 'show',
        label: words.showColumns,
        disabled: shown === null,
        onSelect: () => shown && mutate(() => sheet.setColumnsHidden(workbook.index, shown[0], shown[1] - shown[0] + 1, false)),
      },
      {
        key: 'resize',
        label: words.resizeColumns(count),
        onSelect: () => setSizing({ axis: 'column', position: menu?.position ?? menuNearSelection() }),
      },
      { key: 'left', separator: true, label: words.moveColumnsLeft(count), disabled: left === 0, onSelect: () => moveBand('column', left, count, left - 1) },
      { key: 'right', label: words.moveColumnsRight(count), onSelect: () => moveBand('column', left, count, right + 2) },
      {
        key: 'freeze',
        separator: true,
        label: words.freezeToColumn(columnName(right)),
        onSelect: () => mutate(() => sheet.setFrozen(workbook.index, frozenRows, right + 1)),
      },
      ...(frozenColumns > 0
        ? [{ key: 'unfreeze', label: words.unfreezeColumns, onSelect: () => mutate(() => sheet.setFrozen(workbook.index, frozenRows, 0)) }]
        : []),
      { key: 'sortAscending', separator: true, label: words.sortSheetAscending(name), onSelect: () => sortSheetBy(left, false) },
      { key: 'sortDescending', label: words.sortSheetDescending(name), onSelect: () => sortSheetBy(left, true) },
      filterItem(),
    ];
  };

  /** Cut, Copy and Paste; the cell menu adds Paste values only and Paste formats only. */
  const clipboardItems = (cells: boolean): SheetMenuItem[] => {
    const own = copied.current !== null;
    const paste = pasteMenuItem(words, { internal: own, run: () => void pasteFromMenu('all') });
    const items: SheetMenuItem[] = [
      { key: 'cut', label: words.cut, shortcut: 'Ctrl+X', onSelect: () => copyFromMenu('cut') },
      { key: 'copy', label: words.copy, shortcut: 'Ctrl+C', onSelect: () => copyFromMenu('copy') },
      { key: 'paste', label: paste.label, shortcut: paste.shortcut, disabled: paste.disabled, hint: paste.hint, onSelect: paste.run },
    ];
    if (!cells) return items;
    return [
      ...items,
      {
        key: 'pasteValues',
        label: words.pasteValuesOnly,
        disabled: paste.disabled,
        hint: paste.hint,
        onSelect: () => void pasteFromMenu('values'),
      },
      {
        key: 'pasteFormats',
        label: words.pasteFormatsOnly,
        disabled: !own,
        hint: own ? undefined : words.pasteFormatsUnavailable,
        onSelect: () => void pasteFromMenu('formats'),
      },
    ];
  };

  const filterItem = (): SheetMenuItem => ({
    key: 'filter',
    separator: true,
    label: filter ? words.removeFilter : words.createFilter,
    onSelect: toggleFilter,
  });

  /** What a menu offers in a grid that cannot be changed: copying and choosing. */
  const readOnlyItems = (): SheetMenuItem[] => [
    { key: 'copy', label: words.copy, shortcut: 'Ctrl+C', onSelect: () => copyFromMenu('copy') },
    { key: 'selectAll', label: words.selectAll, shortcut: 'Ctrl+A', onSelect: selectAll },
  ];

  const cellItems = (): SheetMenuItem[] => {
    const from = (items: SheetMenuItem[], axis: string) => (key: string): SheetMenuItem => ({
      ...items.find((item) => item.key === key)!,
      key: `${key}-${axis}`,
      separator: false,
    });
    const row = from(rowItems(), 'row');
    const column = from(columnItems(), 'column');
    const merged = workbook.merges.some(
      (merge) =>
        merge.firstRow <= selected.bottom && merge.lastRow >= selected.top && merge.firstColumn <= selected.right && merge.lastColumn >= selected.left,
    );
    return [
      ...clipboardItems(true),
      { ...row('insertAbove'), separator: true },
      row('insertBelow'),
      column('insertLeft'),
      column('insertRight'),
      row('delete'),
      column('delete'),
      {
        key: 'clearContents',
        separator: true,
        label: words.clearContents,
        shortcut: deleteKeyHint(words.deleteKey),
        onSelect: () => mutate(() => sheet.clearRange(workbook.index, selected)),
      },
      { key: 'clearFormatting', label: words.clearFormatting, onSelect: () => mutate(() => sheet.clearStyles(workbook.index, selected)) },
      { key: 'merge', separator: true, label: words.merge, disabled: single, onSelect: () => mutate(() => sheet.mergeCells(workbook.index, selected)) },
      { key: 'unmerge', label: words.unmerge, disabled: !merged, onSelect: () => mutate(() => sheet.unmergeCells(workbook.index, selected)) },
      { key: 'sortRangeAscending', separator: true, label: words.sortRangeAscending, onSelect: () => sort(false) },
      { key: 'sortRangeDescending', label: words.sortRangeDescending, onSelect: () => sort(true) },
      { ...filterItem(), separator: false },
      { key: 'comment', separator: true, label: words.insertComment, onSelect: () => setPanel('comments') },
      {
        key: 'chart',
        label: words.insertChart,
        onSelect: () => {
          setPanel('charts');
          insertChart('column');
        },
      },
      { key: 'name', label: words.defineNamedRange, onSelect: () => setPanel('names') },
      {
        key: 'paint',
        separator: true,
        label: words.paintFormat,
        onSelect: () => setPainter({ sheet: workbook.index, source: selected, sticky: false }),
      },
    ];
  };

  /** A name for a copy of a sheet that no other sheet has, cut to the longest a name takes. */
  const copyName = (name: string): string => {
    const taken = new Set(workbook.sheets.map((summary) => summary.name.toLowerCase()));
    for (let number = 2; number < 1000; number += 1) {
      const full = words.copyOfSheet(name, number);
      const over = full.length - MAX_SHEET_NAME;
      const fitted = over > 0 ? words.copyOfSheet(name.slice(0, Math.max(1, name.length - over)), number) : full;
      if (!taken.has(fitted.toLowerCase())) return fitted;
    }
    return words.newSheetName(workbook.sheets.length + 1);
  };

  // Set by Escape in a tab's name field, so the blur that follows does not keep the name.
  const renameCancelled = useRef(false);
  /** Rename sheet `index` to `name` when it changed; the field closes unless the name is refused. */
  const commitRename = (index: number, name: string): boolean => {
    const trimmed = name.trim();
    if (trimmed === '' || trimmed === workbook.sheets[index]?.name) {
      setRenaming(null);
      return true;
    }
    if (!mutate(() => sheet.renameSheet(index, trimmed))) return false;
    setRenaming(null);
    return true;
  };

  const addSheet = () => {
    const names = new Set(workbook.sheets.map((summary) => summary.name));
    let number = workbook.sheets.length + 1;
    while (names.has(words.newSheetName(number))) number += 1;
    let added = -1;
    if (mutate(() => (added = sheet.addSheet(words.newSheetName(number))))) setActiveSheet(added);
  };

  /** The menu of the tab of sheet `tab`. */
  const tabItems = (tab: number): SheetMenuItem[] => {
    const sheets = workbook.sheets;
    const summary = sheets[tab];
    if (!summary) return [];
    const shownIndexes = sheets.flatMap((each, index) => (each.hidden ? [] : [index]));
    const before = shownIndexes.filter((index) => index < tab);
    const after = shownIndexes.filter((index) => index > tab);
    const hidden = sheets.flatMap((each, index) => (each.hidden ? [{ name: each.name, index }] : []));
    const colour = summary.tabColor?.toUpperCase();
    // Deleting or hiding the open sheet's tab moves the view on; deleting or hiding another tab
    // keeps the open sheet open (`settleAfterChange` follows it to its new place). A moved sheet
    // becomes the open one, as the tab acted on, so a second Move moves it again.
    const open = tab === workbook.index;
    const changedTabs = (active: number) => {
      setActiveSheet(active);
      focusActiveTab.current = true;
    };
    const keptTabs = (active: number) => {
      if (open) changedTabs(active);
      else focusActiveTab.current = true;
    };
    const move = (to: number) => {
      if (mutate(() => sheet.moveSheet(tab, to))) changedTabs(to);
    };
    return [
      { key: 'rename', label: words.renameSheetEntry, onSelect: () => setRenaming({ index: tab, name: summary.name }) },
      {
        key: 'insert',
        label: words.insertSheet,
        onSelect: () => {
          focusActiveTab.current = true;
          addSheet();
        },
      },
      {
        key: 'duplicate',
        label: words.duplicateSheet,
        onSelect: () => {
          let made = -1;
          if (mutate(() => (made = sheet.duplicateSheet(tab, copyName(summary.name))))) changedTabs(made);
        },
      },
      {
        key: 'delete',
        label: words.deleteSheet,
        destructive: true,
        disabled: sheets.length < 2,
        onSelect: () => {
          if (mutate(() => sheet.removeSheet(tab))) keptTabs(Math.max(0, tab - 1));
        },
      },
      {
        key: 'left',
        separator: true,
        label: words.moveSheetLeft,
        disabled: before.length === 0,
        onSelect: () => move(before[before.length - 1]!),
      },
      { key: 'right', label: words.moveSheetRight, disabled: after.length === 0, onSelect: () => move(after[0]!) },
      {
        key: 'hide',
        separator: true,
        label: words.hideSheet,
        disabled: shownIndexes.length < 2,
        onSelect: () => {
          if (mutate(() => sheet.setSheetHidden(tab, true))) keptTabs(shownSheet(sheet.sheets(), tab));
        },
      },
      {
        key: 'unhide',
        label: words.unhideSheet,
        disabled: hidden.length === 0,
        onSelect: () => undefined,
        submenu: hidden.map(({ name, index }) => ({
          id: `unhide-${index}`,
          label: name,
          run: () => {
            if (mutate(() => sheet.setSheetHidden(index, false))) changedTabs(index);
          },
        })),
      },
      {
        key: 'colour',
        label: words.tabColour,
        onSelect: () => undefined,
        submenu: [
          {
            id: 'colour-none',
            label: words.noTabColour,
            swatch: 'none',
            checked: colour === undefined,
            run: () => void mutate(() => sheet.setSheetTabColor(tab, null)),
          },
          ...Object.entries(words.tabColours).map(([value, name]) => ({
            id: `colour-${value.slice(1).toLowerCase()}`,
            label: name,
            swatch: value,
            checked: colour === value.toUpperCase(),
            run: () => void mutate(() => sheet.setSheetTabColor(tab, value)),
          })),
        ],
      },
    ];
  };

  /** The menu of the chosen chart. */
  const chartItems = (): SheetMenuItem[] => {
    const index = chosenChart;
    if (index === null) return [];
    return [
      { key: 'edit', label: words.editChart, onSelect: () => setPanel('charts') },
      {
        key: 'delete',
        label: words.deleteChart,
        shortcut: deleteKeyHint(words.deleteKey),
        destructive: true,
        onSelect: () => {
          setChosenChart(null);
          mutate(() => sheet.removeChart(workbook.index, index));
        },
      },
    ];
  };

  const menuItems = (kind: MenuKind, tab?: number): SheetMenuItem[] => {
    if (!editable) return readOnlyItems();
    if (kind === 'row') return rowItems();
    if (kind === 'column') return columnItems();
    if (kind === 'tab') return tabItems(tab ?? workbook.index);
    if (kind === 'chart') return chartItems();
    return cellItems();
  };

  const menuLabel = (kind: MenuKind): string =>
    ({ row: words.rowMenu, column: words.columnMenu, cell: words.cellMenu, tab: words.sheetMenu, chart: words.chartMenu })[kind];

  const openMenu = (kind: MenuKind, position: MenuPosition, tab?: number) => {
    // A grid that cannot be changed has no menu for its tabs and charts.
    if (!editable && (kind === 'tab' || kind === 'chart')) return;
    if (editing) commit();
    setSizing(null);
    setMenu({ kind, position, tab });
  };

  /** Copy or cut the selection from a menu, which no copy event comes with. */
  const copyFromMenu = (mode: 'copy' | 'cut') => {
    const text = selectionText();
    writeClipboardText(text);
    remember(text, mode === 'cut' && editable ? 'cut' : 'copy');
  };

  /**
   * Paste from a menu: this workbook's own copy or cut first, which needs no permission, else
   * the system clipboard when the browser lets the page read it.
   */
  const pasteFromMenu = async (mode: PasteMode) => {
    const own = copied.current;
    if (own) {
      pasteText(own.text, mode);
      return;
    }
    if (mode === 'formats') return;
    const read = await readClipboard();
    if (read) pasteText(read.text, mode);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (editing) {
      // An edit whose field lost the focus (a refused formula, then a click elsewhere) still
      // ends with Escape; the editor's own Escape has done its work already.
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        cancelEditing();
      }
      return;
    }
    if (event.key === 'Escape' && fillingRef.current) {
      event.preventDefault();
      endFill(false);
      return;
    }
    const { focus } = selection;
    const from = event.shiftKey ? focus : active;
    const command = isCommand(event);
    const steps: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    const key = event.key.toLowerCase();
    if (command && (key === 'c' || key === 'x') && !event.shiftKey && !event.altKey) {
      // The copy or cut event does the work; should it not come (Safari on a grid with no text
      // selected), the clipboard is written from here.
      const mode = key === 'x' && editable ? 'cut' : 'copy';
      pendingCopy.current = mode;
      setTimeout(() => {
        if (pendingCopy.current !== mode) return;
        pendingCopy.current = null;
        const text = selectionText();
        remember(text, mode);
        void Promise.resolve()
          .then(() => globalThis.navigator?.clipboard?.writeText?.(text))
          .catch(() => undefined);
      }, 0);
      return;
    } else if (command && key === 'z' && !event.shiftKey) {
      step('undo');
    } else if (command && (key === 'y' || (key === 'z' && event.shiftKey))) {
      step('redo');
    } else if (command && key === 'a') {
      selectAll();
    } else if (command && key === 'd' && editable && (selected.bottom > selected.top || selected.top > 0)) {
      // A band fills from its first row; a single row from the row above it, as Excel does.
      const source = selected.bottom > selected.top ? { ...selected, bottom: selected.top } : { ...selected, top: selected.top - 1, bottom: selected.top - 1 };
      mutate(() => sheet.fillRange(workbook.index, source, { ...selected, top: source.top }));
    } else if (command && key === 'r' && editable && (selected.right > selected.left || selected.left > 0)) {
      const source = selected.right > selected.left ? { ...selected, right: selected.left } : { ...selected, left: selected.left - 1, right: selected.left - 1 };
      mutate(() => sheet.fillRange(workbook.index, source, { ...selected, left: source.left }));
    } else if (isContextMenuKey(event)) {
      if (chosenChart !== null && editable) {
        const frame = viewport.current?.querySelector<HTMLElement>('.rely-sheet-chart-chosen')?.getBoundingClientRect();
        openMenu('chart', frame ? { x: frame.left + 8, y: frame.top + 8 } : menuNearSelection());
      } else {
        const kind = selection.whole === 'rows' ? 'row' : selection.whole === 'columns' ? 'column' : 'cell';
        openMenu(kind, menuNearSelection());
      }
    } else if (event.key === ' ' && event.shiftKey && !command) {
      selectRows(selected.top, selected.bottom);
    } else if (event.key === ' ' && command) {
      selectColumns(selected.left, selected.right);
    } else if (event.key === 'ArrowDown' && event.altKey && !command && activeList) {
      openListMenu();
    } else if (event.key in steps && command) {
      // Ctrl+Arrow jumps to the edge of the data, as in every spreadsheet.
      const [rowStep, columnStep] = steps[event.key];
      moveTo(dataEdge(from, rowStep, columnStep), event.shiftKey);
    } else if (event.key in steps) {
      const [rowStep, columnStep] = steps[event.key];
      moveTo(event.shiftKey ? shownStep(from, rowStep, columnStep) : stepOut(from, rowStep, columnStep), event.shiftKey);
    } else if (event.key === 'Home') {
      moveTo(command ? { row: 0, column: 0 } : { row: from.row, column: 0 }, event.shiftKey);
    } else if (event.key === 'End' && command) {
      moveTo({ row: usedWindow.bottom, column: usedWindow.right }, event.shiftKey);
    } else if (event.key === 'PageDown' || event.key === 'PageUp') {
      const page = Math.max(1, visible.bottom - visible.top - 1);
      moveTo(shownStep(from, Math.max(-from.row, event.key === 'PageDown' ? page : -page), 0), event.shiftKey);
    } else if (event.key === 'Tab' || event.key === 'Enter') {
      follow(active, event.key, event.shiftKey);
    } else if (event.key === 'F2') {
      startEditing();
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && editable && chosenChart !== null) {
      const index = chosenChart;
      setChosenChart(null);
      mutate(() => sheet.removeChart(workbook.index, index));
    } else if (event.key === 'Escape' && listMenu) {
      // The choices of a list close first, should the focus have stayed on the grid; the
      // copy frame and the selection wait for the next Escape.
      closeListMenu(true);
    } else if (event.key === 'Escape' && chosenChart !== null) {
      setChosenChart(null);
    } else if (event.key === 'Escape' && painter) {
      setPainter(null);
    } else if (event.key === 'Escape') {
      // The copy's frame goes, a cut waiting for its paste is called off, the selection shrinks
      // to its active cell.
      if (copied.current?.mode === 'cut') copied.current = null;
      setMarquee(null);
      setSelection({ anchor: active, focus: active });
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && editable) {
      mutate(() => sheet.clearRange(workbook.index, selected));
    } else if (command && ['b', 'i', 'u'].includes(key) && editable) {
      toggle(({ b: 'bold', i: 'italic', u: 'underline' } as const)[key as 'b' | 'i' | 'u']);
    } else if (typesCharacter(event)) {
      startEditing(event.key);
    } else {
      return;
    }
    event.preventDefault();
  };

  /** Run a change to the pivot tables, keeping why it was refused for the pivot panel. */
  const changePivot = (change: () => void) => {
    try {
      change();
    } catch (error) {
      setPivotError(refusal(error));
      return;
    }
    setPivotError(null);
    refresh();
    onChange?.();
  };

  /** Run a change to the charts, keeping why it was refused for the chart panel. */
  const changeChart = (change: () => void): boolean => {
    try {
      change();
    } catch (error) {
      setChartError(refusal(error));
      return false;
    }
    setChartError(null);
    refresh();
    onChange?.();
    return true;
  };

  const insertChart = (type: ChartType) => {
    const made = sheet.chartForRange(workbook.index, selected, type);
    if (!made) {
      setChartError(words.chartNothingToPlot);
      return;
    }
    const placement = { row: selected.top, column: selected.right + 2, offsetX: 0, offsetY: 0, ...NEW_CHART_EMU };
    let index = -1;
    if (changeChart(() => (index = sheet.addChart(workbook.index, made, placement)))) setChosenChart(index);
  };

  const startChartDrag = (event: ReactPointerEvent<HTMLElement>, index: number, mode: ChartDrag['mode']) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    if (editing) commit();
    setChosenChart(index);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setChartDrag({ index, mode, startX: event.clientX, startY: event.clientY, dx: 0, dy: 0 });
  };

  const moveChartDrag = (event: ReactPointerEvent<HTMLElement>) => {
    setChartDrag((current) =>
      current ? { ...current, dx: event.clientX - current.startX, dy: event.clientY - current.startY } : current,
    );
  };

  const endChartDrag = (event: ReactPointerEvent<HTMLElement>, chart: SheetChart) => {
    const drag = chartDrag;
    setChartDrag(null);
    if (!drag || drag.index !== chart.index || (Math.abs(drag.dx) < 3 && Math.abs(drag.dy) < 3)) return;
    event.stopPropagation();
    const { placement } = chart;
    if (drag.mode === 'resize') {
      const width = Math.max(16, placement.width / EMU_PER_PIXEL + drag.dx);
      const height = Math.max(16, placement.height / EMU_PER_PIXEL + drag.dy);
      changeChart(() =>
        sheet.setChart(workbook.index, chart.index, {
          placement: { ...placement, width: Math.round(width * EMU_PER_PIXEL), height: Math.round(height * EMU_PER_PIXEL) },
        }),
      );
      return;
    }
    const left = Math.max(0, columns.offset(placement.column) + placement.offsetX / EMU_PER_PIXEL + drag.dx);
    const top = Math.max(0, rows.offset(placement.row) + placement.offsetY / EMU_PER_PIXEL + drag.dy);
    const column = columns.indexAt(left);
    const row = rows.indexAt(top);
    changeChart(() =>
      sheet.setChart(workbook.index, chart.index, {
        placement: {
          ...placement,
          row,
          column,
          offsetX: Math.round((left - columns.offset(column)) * EMU_PER_PIXEL),
          offsetY: Math.round((top - rows.offset(row)) * EMU_PER_PIXEL),
        },
      }),
    );
  };

  /** The rows of the selection a copy takes: those a filter hides are left out, as Excel leaves them. */
  const copiedRows = (): number[] => {
    const filtered = new Set(filter?.hiddenRows ?? []);
    const rows: number[] = [];
    for (let row = selected.top; row <= selected.bottom; row += 1) if (!filtered.has(row)) rows.push(row);
    return rows;
  };

  /** The selected cells as they show, tab separated, as the clipboard gets them. */
  const selectionText = (): string => {
    const grid: string[][] = [];
    const found = new Map(sheet.cells(workbook.index, selected).map((cell) => [`${cell.row}:${cell.column}`, cell.display]));
    for (const row of copiedRows()) {
      const line: string[] = [];
      for (let column = selected.left; column <= selected.right; column += 1) line.push(found.get(`${row}:${column}`) ?? '');
      grid.push(line);
    }
    return toTabSeparated(grid);
  };

  /** Keep a copy or a cut of the selection for a paste in this workbook, and frame it. */
  const remember = (text: string, mode: 'copy' | 'cut') => {
    const rows = copiedRows();
    const range: CopiedRange = { text, sheet: workbook.index, sheetName: workbook.summary.name, window: selected, mode };
    if (rows.length < selected.bottom - selected.top + 1) range.rows = rows;
    copied.current = range;
    pastedCut.current = null;
    setMarquee(range);
  };

  /**
   * Copy or cut the selection. A cut takes nothing away yet: the cells move on the paste, as in
   * Excel, so a cut and paste keeps their formulas and look. From the cell editor or another
   * field the browser copies the text chosen there.
   */
  const copySelection = (event: ClipboardEvent<HTMLDivElement>, mode: 'copy' | 'cut') => {
    pendingCopy.current = null;
    if (editing || isTypingTarget(event.target)) return;
    const text = selectionText();
    event.clipboardData.setData('text/plain', text);
    remember(text, mode === 'cut' && editable ? 'cut' : 'copy');
    event.preventDefault();
  };

  /**
   * Where Ctrl+Arrow lands from `from`: the last filled cell of the run it stands in, the next
   * filled cell past a gap, or the edge of the data (the first row or column going back).
   */
  const dataEdge = (from: CellPosition, rowStep: number, columnStep: number): CellPosition => {
    const vertical = rowStep !== 0;
    const step = rowStep + columnStep > 0 ? 1 : -1;
    const index = vertical ? from.row : from.column;
    const limit = Math.max(vertical ? usedWindow.bottom : usedWindow.right, index);
    const end = step > 0 ? limit : 0;
    const at = (position: number): CellPosition => (vertical ? { row: position, column: from.column } : { row: from.row, column: position });
    const line: CellWindow = vertical
      ? { top: 0, bottom: limit, left: from.column, right: from.column }
      : { top: from.row, bottom: from.row, left: 0, right: limit };
    let filled: Set<number>;
    try {
      filled = new Set(
        sheet
          .cells(workbook.index, line)
          .filter((cell) => cell.input !== '' || cell.kind !== 'empty')
          .map((cell) => (vertical ? cell.row : cell.column)),
      );
    } catch {
      return at(end);
    }
    let position = index;
    if (position === end) return at(position);
    if (filled.has(position) && filled.has(position + step)) {
      while (position !== end && filled.has(position + step)) position += step;
      return at(position);
    }
    position += step;
    while (position !== end && !filled.has(position)) position += step;
    return at(position);
  };

  /** Choose the used range, or the whole sheet when the used range is already chosen. */
  const selectAll = () => {
    const used = usedWindow;
    const chosen = selected.top === used.top && selected.left === used.left && selected.bottom === used.bottom && selected.right === used.right;
    if (!chosen) {
      setSelection({ anchor: { row: used.top, column: used.left }, focus: { row: used.bottom, column: used.right } });
      return;
    }
    setSelection({ anchor: { row: 0, column: 0 }, focus: { row: rowCount - 1, column: columnCount - 1 }, whole: 'all' });
  };

  const paste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!editable || editing || isTypingTarget(event.target)) return;
    let text = event.clipboardData.getData('text/plain');
    event.preventDefault();
    if (text === '') {
      // No plain text: a table in HTML alone still pastes its cells; a picture, files or
      // nothing at all change nothing, unless it is this workbook's copy of empty cells.
      const table = htmlTableRows(event.clipboardData.getData('text/html'));
      if (table) text = toTabSeparated(table);
      else if (copied.current?.text !== '') return;
    }
    pasteText(text, 'all');
  };

  /**
   * Paste text at the top-left cell of the selection. This workbook's own copy pastes its cells,
   * formulas following (a cut moves them, once), repeated over a larger selection that holds it
   * a whole number of times, as Excel pastes; other text is split on tabs and lines. The cells
   * pasted are chosen after. `values` pastes what the cells show, never their formulas
   * or looks; `formats` pastes the looks of a copy of this workbook alone.
   */
  const pasteText = (text: string, mode: PasteMode) => {
    if (!editable) return;
    const key = clipboardKey(text);
    const own = copied.current !== null && clipboardKey(copied.current.text) === key ? copied.current : null;
    // A cut is pasted once: its text, still on the system clipboard, brings nothing back.
    if (own === null && (text === '' || pastedCut.current === key)) return;
    const at = { row: selected.top, column: selected.left };
    const targetHeight = selected.bottom - selected.top + 1;
    const targetWidth = selected.right - selected.left + 1;
    const repeats = (height: number, width: number) =>
      selection.whole === undefined && targetHeight % height === 0 && targetWidth % width === 0
        ? { down: targetHeight / height, across: targetWidth / width }
        : { down: 1, across: 1 };
    const choose = (height: number, width: number) =>
      setSelection({ anchor: at, focus: { row: at.row + height - 1, column: at.column + width - 1 } });
    if (own !== null && mode === 'formats') {
      const height = own.window.bottom - own.window.top;
      const width = own.window.right - own.window.left;
      const target = {
        top: at.row,
        left: at.column,
        bottom: Math.max(selected.bottom, at.row + height),
        right: Math.max(selected.right, at.column + width),
      };
      mutate(() => sheet.copyStyles(own.sheet, own.window, workbook.index, target));
      return;
    }
    if (mode === 'formats') return;
    const ownRows = own === null ? [] : (own.rows ?? Array.from({ length: own.window.bottom - own.window.top + 1 }, (_, index) => own.window.top + index));
    if (own !== null && mode === 'values') {
      // What the cells show, typed again: no formula, no look.
      const shown = new Map(sheet.cells(own.sheet, own.window).map((cell) => [`${cell.row}:${cell.column}`, cell]));
      const inputs: [number, number, string][] = [];
      ownRows.forEach((row, offset) => {
        for (let column = own.window.left; column <= own.window.right; column += 1) {
          const cell = shown.get(`${row}:${column}`);
          const value = cell === undefined ? '' : cell.input.startsWith('=') ? cell.display : cell.input;
          inputs.push([at.row + offset, at.column + column - own.window.left, value]);
        }
      });
      if (mutate(() => sheet.setInputs(workbook.index, inputs))) choose(ownRows.length, own.window.right - own.window.left + 1);
      return;
    }
    if (own !== null && own.mode === 'cut') {
      // A cut from this workbook moves its cells, once.
      const { window } = own;
      const moved = mutate(() => sheet.moveRange(own.sheet, window, workbook.index, at.row, at.column));
      if (!moved) return;
      copied.current = null;
      pastedCut.current = key;
      setMarquee(null);
      choose(window.bottom - window.top + 1, window.right - window.left + 1);
      return;
    }
    if (own !== null) {
      // From this workbook: the formulas move with their relative references, as a spreadsheet does.
      const { window } = own;
      const height = window.bottom - window.top + 1;
      const width = window.right - window.left + 1;
      if (own.rows) {
        // A copy of filtered rows: each run of rows it took lands under the last.
        const runs: [number, number][] = [];
        for (const row of own.rows) {
          const last = runs[runs.length - 1];
          if (last && last[1] === row - 1) last[1] = row;
          else runs.push([row, row]);
        }
        const done = mutate(() => {
          let target = at.row;
          for (const [top, bottom] of runs) {
            sheet.copyRange(own.sheet, { ...window, top, bottom }, workbook.index, target, at.column);
            target += bottom - top + 1;
          }
        });
        if (done) choose(own.rows.length, width);
        return;
      }
      const { down, across } = repeats(height, width);
      if (down * across === 1) {
        if (mutate(() => sheet.copyRange(own.sheet, window, workbook.index, at.row, at.column))) choose(height, width);
        return;
      }
      const sources = new Map(sheet.cells(own.sheet, window).map((cell) => [`${cell.row}:${cell.column}`, cell.input]));
      const inputs: [number, number, string][] = [];
      for (let tileRow = 0; tileRow < down; tileRow += 1) {
        for (let tileColumn = 0; tileColumn < across; tileColumn += 1) {
          for (let row = window.top; row <= window.bottom; row += 1) {
            for (let column = window.left; column <= window.right; column += 1) {
              const targetRow = at.row + tileRow * height + row - window.top;
              const targetColumn = at.column + tileColumn * width + column - window.left;
              const input = sources.get(`${row}:${column}`) ?? '';
              inputs.push([targetRow, targetColumn, shiftFormula(input, targetRow - row, targetColumn - column)]);
            }
          }
        }
      }
      const done = mutate(() => {
        sheet.copyStyles(own.sheet, window, workbook.index, selected);
        sheet.setInputs(workbook.index, inputs);
      });
      if (done) choose(targetHeight, targetWidth);
      return;
    }
    // Text from elsewhere lands once, from the top-left cell, as Excel pastes it.
    const lines = parseTabSeparated(text);
    const inputs: [number, number, string][] = [];
    lines.forEach((line, rowOffset) =>
      line.forEach((value, columnOffset) => inputs.push([at.row + rowOffset, at.column + columnOffset, value])),
    );
    if (mutate(() => sheet.setInputs(workbook.index, inputs))) choose(lines.length, Math.max(1, ...lines.map((line) => line.length)));
  };

  useImperativeHandle(
    ref,
    () => ({ activeSheet: workbook.index, selection: selected, refresh, focus: focusGrid }),
    [workbook.index, selected],
  );

  // Kept from one drawing to the next: a drag redraws the grid on every cell it passes.
  const coveredBy = useMemo(() => {
    const map = new Map<string, CellRange>();
    for (const merge of workbook.merges) {
      for (let row = merge.firstRow; row <= merge.lastRow; row += 1) {
        for (let column = merge.firstColumn; column <= merge.lastColumn; column += 1) {
          map.set(`${row}:${column}`, merge);
        }
      }
    }
    return map;
  }, [workbook.merges]);

  /**
   * Text too long for its cell runs on over the empty cells to its right, as in Excel: a text
   * aligned left or not aligned, not wrapped, out of any merge. `widths` gives such a cell the
   * width its text takes; `open` holds the cells whose right gridline the text runs over.
   */
  const overflow = useMemo(() => {
    const widths = new Map<string, number>();
    const open = new Set<string>();
    for (const cell of cells.values()) {
      if (cell.kind !== 'text' || cell.display === '') continue;
      const key = `${cell.row}:${cell.column}`;
      const style = workbook.styles[cell.style];
      if (style?.wrap || (style?.horizontal && style.horizontal !== 'left')) continue;
      const look = workbook.looks.get(key);
      if (look?.bar || look?.icon || coveredBy.has(key)) continue;
      const needed = textWidth(cell.display) + 8 + (style?.indent ?? 0) * 13;
      let width = columns.size(cell.column);
      if (width >= needed) continue;
      const covered: number[] = [];
      for (let next = cell.column + 1; width < needed && next < columnCount; next += 1) {
        const neighbour = cells.get(`${cell.row}:${next}`);
        if ((neighbour && (neighbour.display !== '' || neighbour.input !== '')) || coveredBy.has(`${cell.row}:${next}`)) break;
        covered.push(next - 1);
        width += columns.size(next);
      }
      if (covered.length === 0) continue;
      widths.set(key, width);
      for (const column of covered) open.add(`${cell.row}:${column}`);
    }
    return { widths, open };
  }, [cells, workbook, coveredBy, columns, columnCount]);

  const rectangle = (window: CellWindow): CSSProperties => ({
    top: rows.offset(window.top),
    left: columns.offset(window.left),
    height: rows.offset(window.bottom + 1) - rows.offset(window.top),
    width: columns.offset(window.right + 1) - columns.offset(window.left),
  });

  const openFilterMenu = (event: ReactMouseEvent, column: number) => {
    event.stopPropagation();
    if (!filter) return;
    const offset = column - filter.left;
    const shown = filter.columns.find((entry) => entry.column === offset)?.shown ?? null;
    let choices: FilterChoice[] = [];
    try {
      choices = sheet.filterChoices(workbook.index, offset);
    } catch (error) {
      setMessage(refusal(error));
      return;
    }
    const left = HEADER_WIDTH + columns.offset(column) - (column >= frozenColumns ? scroll.left : 0);
    const top = HEADER_HEIGHT + rows.offset(filter.top + 1) - (filter.top >= frozenRows ? scroll.top : 0);
    setOpenFilter({ column, choices, shown, position: { top, left: Math.max(0, left) } });
  };

  const renderCell = (row: number, column: number, span?: CellRange): ReactElement => {
    const key = `${row}:${column}`;
    const cell = cells.get(key) ?? (span ? cellAt({ row, column }) : undefined);
    const style = cell ? workbook.styles[cell.style] : undefined;
    const look = workbook.looks.get(key);
    const area = span
      ? rectangle({ top: span.firstRow, left: span.firstColumn, bottom: span.lastRow, right: span.lastColumn })
      : rectangle({ top: row, left: column, bottom: row, right: column });
    const showValue = !look?.bar && !look?.icon ? true : (look.bar?.showValue ?? look.icon?.showValue ?? true);
    const filterButton = filter !== null && row === filter.top && column >= filter.left && column <= filter.right;
    const filtered = filterButton && filter.columns.some((entry) => entry.column === column - filter.left);
    const comment = workbook.commented.get(key);
    const runsOn = span || filterButton ? undefined : overflow.widths.get(key);
    const css = cellCss(cell, style, look);
    if (runsOn !== undefined) css.overflow = 'visible';
    // The gridline under a text running on is not drawn, a border of the cell's own still is.
    if (overflow.open.has(key) && !style?.borders.right) css.borderRightColor = 'transparent';
    return (
      <div
        key={key}
        role="gridcell"
        aria-label={cellName({ row, column })}
        aria-selected={contains(selected, { row, column })}
        aria-description={comment ? comment.text : undefined}
        title={comment ? commentTitle(comment) : undefined}
        className={[
          'rely-sheet-cell',
          workbook.invalid.has(key) ? 'rely-sheet-invalid' : '',
          comment ? 'rely-sheet-commented' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        style={{ ...area, ...css }}
        onMouseDown={(event) => {
          if (event.button !== 0) return;
          const here = { row, column };
          if (editing && canPoint()) {
            // Point mode: the formula being typed takes the cell's reference, a drag a range;
            // the edit stays open and keeps the focus.
            event.preventDefault();
            pointing.current = true;
            pointAt(event.shiftKey && editing.point ? editing.point.anchor : here, here, false);
            return;
          }
          if (editing && !commit()) {
            // A refused edit stays open where it is, with the reason shown, as Excel keeps it.
            event.preventDefault();
            editorInput()?.focus();
            return;
          }
          moveTo(here, event.shiftKey);
          dragging.current = true;
          focusGrid();
        }}
        onMouseEnter={() => {
          if (fillingRef.current) aimFill({ row, column });
          else if (pointing.current && editing?.point) pointAt(editing.point.anchor, { row, column }, true);
          else if (dragging.current) {
            setSelection((current) =>
              current.focus.row === row && current.focus.column === column && current.active === undefined
                ? current
                : { anchor: current.anchor, focus: { row, column } },
            );
          }
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          if (!contains(selected, { row, column })) moveTo({ row, column });
          openMenu('cell', { x: event.clientX, y: event.clientY });
        }}
        onDoubleClick={() => startEditing()}
      >
        {look?.bar ? (
          <span className="rely-sheet-bar" style={{ width: `${look.bar.length * 100}%`, background: `#${look.bar.colour}` }} />
        ) : null}
        {look?.icon ? (
          <span className="rely-sheet-icon" style={{ color: ICON_COLOURS[look.icon.index % ICON_COLOURS.length] }}>
            {'●'}
          </span>
        ) : null}
        {showValue ? (
          <span className="rely-sheet-value" style={runsOn === undefined ? undefined : { flex: 'none', width: runsOn - 8 }}>
            {cell?.display ?? ''}
          </span>
        ) : null}
        {filterButton ? (
          <button
            type="button"
            className="rely-sheet-filter-button"
            aria-label={`${words.filterColumn} ${columnName(column)}`}
            aria-pressed={filtered}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => openFilterMenu(event, column)}
          >
            <Icon name={filtered ? 'filter' : 'chevronDown'} />
          </button>
        ) : null}
      </div>
    );
  };

  /** The cells of a window, merges drawn once from their top-left cell. */
  const renderCells = (window: CellWindow): ReactElement[] => {
    const drawn: ReactElement[] = [];
    for (let row = window.top; row <= window.bottom; row += 1) {
      if (rows.size(row) === 0) continue;
      for (let column = window.left; column <= window.right; column += 1) {
        if (coveredBy.has(`${row}:${column}`) || columns.size(column) === 0) continue;
        drawn.push(renderCell(row, column));
      }
    }
    for (const merge of workbook.merges) {
      const overlaps =
        merge.firstRow <= window.bottom && merge.lastRow >= window.top && merge.firstColumn <= window.right && merge.lastColumn >= window.left;
      if (overlaps) drawn.push(renderCell(merge.firstRow, merge.firstColumn, merge));
    }
    return drawn;
  };

  const editingCell = editing && editing.source === 'cell' ? editing : null;
  const editingArea = editingCell
    ? (() => {
        const merge = coveredBy.get(`${editingCell.row}:${editingCell.column}`);
        return merge
          ? rectangle({ top: merge.firstRow, left: merge.firstColumn, bottom: merge.lastRow, right: merge.lastColumn })
          : rectangle({ top: editingCell.row, left: editingCell.column, bottom: editingCell.row, right: editingCell.column });
      })()
    : null;
  const anchorName = cellName(selection.anchor);
  const rangeName =
    single ? anchorName : `${cellName({ row: selected.top, column: selected.left })}:${cellName({ row: selected.bottom, column: selected.right })}`;

  const acceptHint = (name: string) => {
    if (!editing || !hints) return;
    const accepted = acceptFunction(editing.text, hints.token, name);
    pendingCaret.current = accepted.caret;
    setEditing({ ...editing, text: accepted.text });
    setHints(null);
  };

  const editorKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    const command = isCommand(event);
    if (hints && !command) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        setHints({ ...hints, active: (hints.active + delta + hints.names.length) % hints.names.length });
        return;
      }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
        event.preventDefault();
        acceptHint(hints.names[hints.active]);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setHints(null);
        return;
      }
    }
    const arrows: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    if (event.key === 'ArrowDown' && event.altKey && activeList) {
      event.preventDefault();
      openListMenu();
    } else if (event.key === 'Enter' && command) {
      // Ctrl+Enter: the entry goes into every chosen cell, the selection staying.
      event.preventDefault();
      commit(undefined, true);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      commit({ key: 'Enter', backwards: event.shiftKey });
    } else if (event.key === 'Tab') {
      event.preventDefault();
      commit({ key: 'Tab', backwards: event.shiftKey });
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelEditing();
    } else if (editing?.mode === 'enter' && event.key in arrows && !command && !event.altKey) {
      // Excel's Enter mode: in a formula where a reference can go the arrows point at cells
      // (Shift grows the range), elsewhere they write the entry and move.
      event.preventDefault();
      const [rowStep, columnStep] = arrows[event.key]!;
      if (canPoint()) {
        const from = editing.point?.focus ?? { row: editing.row, column: editing.column };
        const next = shownStep(from, rowStep, columnStep);
        pointAt(event.shiftKey && editing.point ? editing.point.anchor : next, next, true);
      } else if (commit()) {
        moveTo(stepOut({ row: editing.row, column: editing.column }, rowStep, columnStep));
      }
    }
  };

  const hintList = (style: CSSProperties) =>
    hints ? (
      <ul className="rely-sheet-hints" role="listbox" aria-label={words.functions} style={style}>
        {hints.names.map((name, position) => (
          <li
            key={name}
            role="option"
            aria-selected={position === hints.active}
            onMouseDown={(event) => {
              event.preventDefault();
              acceptHint(name);
            }}
          >
            {name}
          </li>
        ))}
      </ul>
    ) : null;

  const activeArea = (() => {
    const merge = coveredBy.get(`${active.row}:${active.column}`);
    return merge
      ? { top: merge.firstRow, left: merge.firstColumn, bottom: merge.lastRow, right: merge.lastColumn }
      : { top: active.row, left: active.column, bottom: active.row, right: active.column };
  })();

  /**
   * The list validation of the active cell, when its arrow is offered: the grid is editable, the
   * rule is a list that shows its choices in the cell and has some.
   */
  const activeList = (() => {
    if (!editable) return null;
    const { row, column } = active;
    const check = sheet.validation(workbook.index, row, column);
    const rule = check.validation;
    if (!rule || rule.kind !== 'list' || rule.dropdown === false || check.items.length === 0) return null;
    return { row, column, items: check.items, allowBlank: rule.allowBlank !== false };
  })();

  /**
   * Open the choices of the active cell under it, as its arrow or Alt+Down does. An edit under way
   * is dropped: what was typed only picks the choice the list starts on.
   */
  const openListMenu = () => {
    if (!activeList) return;
    const { row, column } = activeList;
    const typed = editing ? editing.text.trim().toLowerCase() : '';
    if (editing) {
      closing.current = true;
      setEditing(null);
      setHints(null);
    }
    setMessage(null);
    const current = sheet.input(workbook.index, row, column);
    const choices: ValidationChoice[] = [
      ...(activeList.allowBlank && current !== '' ? [{ value: '', label: words.validationClear }] : []),
      ...activeList.items.map((item) => ({ value: item, label: item })),
    ];
    const typedAt = typed === '' ? -1 : choices.findIndex((choice) => choice.value.toLowerCase().startsWith(typed));
    // The engine accepts the items whatever their case, so 'assente' checks 'Assente'.
    const checkedAt = choices.findIndex((choice) => choice.value.toLowerCase() === current.toLowerCase());
    const box = viewport.current?.getBoundingClientRect();
    const area = activeArea;
    const x = columns.offset(area.left) - (area.left >= frozenColumns ? scroll.left : 0);
    const y = rows.offset(area.top) - (area.top >= frozenRows ? scroll.top : 0);
    const height = rows.offset(area.bottom + 1) - rows.offset(area.top);
    const left = (box?.left ?? 0) + Math.max(0, x);
    const top = (box?.top ?? 0) + Math.max(0, y);
    setListMenu({
      row,
      column,
      choices,
      current,
      start: typedAt >= 0 ? typedAt : Math.max(0, checkedAt),
      anchor: { left, top, bottom: top + height, width: columns.offset(area.right + 1) - columns.offset(area.left) },
    });
  };

  const closeListMenu = useCallback((refocus: boolean) => {
    setListMenu(null);
    if (refocus) viewport.current?.focus();
  }, []);

  const chooseFromList = (value: string) => {
    if (!listMenu) return;
    setListMenu(null);
    writeInput(listMenu.row, listMenu.column, value);
    viewport.current?.focus();
  };

  /** What every pane draws over its cells: the selection, the fill handle and the editor. */
  // The pictures and charts drawn over the cells, those `shown` picks: the whole sheet in the
  // scrolling canvas, the ones anchored in frozen rows or columns again in their pane, which
  // covers the canvas there. A cropped, turned or mirrored picture is drawn as Excel draws it.
  const renderPictures = (shown: (picture: SheetPicture) => boolean): ReactElement[] =>
    pictures.flatMap((picture, position) => {
      if (!shown(picture)) return [];
      const top = rows.offset(picture.row) + picture.offsetYEmu / EMU_PER_PIXEL;
      const left = columns.offset(picture.column) + picture.offsetXEmu / EMU_PER_PIXEL;
      const width = picture.widthEmu / EMU_PER_PIXEL;
      const height = picture.heightEmu / EMU_PER_PIXEL;
      const source = pictureUrls[position] || undefined;
      if (!picture.picture) {
        return [<img key={position} className="rely-sheet-picture" alt={pictureName(picture)} src={source} style={{ top, left, width, height }} />];
      }
      const style = pictureStyle(picture.picture, width, height);
      return [
        <span key={position} className="rely-sheet-picture rely-sheet-picture-frame" style={{ top, left, ...style.frame }}>
          <img alt={pictureName(picture)} src={source} style={{ display: 'block', maxWidth: 'none', ...style.image }} />
        </span>,
      ];
    });

  const overlays = (pane: 'main' | 'top' | 'left' | 'corner'): ReactElement => {
    const paneOf = ({ row, column }: CellPosition) =>
      row < frozenRows ? (column < frozenColumns ? 'corner' : 'top') : column < frozenColumns ? 'left' : 'main';
    const selectionRectangle = rectangle(selected);
    const handleHere = editable && !editing && paneOf({ row: selected.bottom, column: selected.right }) === pane;
    // The arrow sits inside the cell, against its right edge and left of a filter button, so it
    // never covers the next column; it hides while the cell is typed into, under its editor.
    const arrowOverFilter =
      filter !== null && activeArea.top === filter.top && activeArea.right >= filter.left && activeArea.right <= filter.right;
    const arrowHere = activeList !== null && !editing && paneOf({ row: activeArea.top, column: activeArea.right }) === pane;
    const point = editing?.point ? coverMerges(windowBetween(editing.point.anchor, editing.point.focus), workbook.merges) : null;
    return (
      <>
        {others.map((other) => (
          <div
            key={other.client}
            className="rely-sheet-remote"
            style={{ ...rectangle(other.window), borderColor: other.color }}
            title={other.name}
          >
            <span className="rely-sheet-remote-name" style={{ background: other.color }}>
              {other.name}
            </span>
          </div>
        ))}
        <div className="rely-sheet-selection" style={selectionRectangle} />
        {marquee && marquee.sheet === workbook.index ? (
          <div
            className={`rely-sheet-marquee rely-sheet-marquee-${marquee.mode}`}
            data-mode={marquee.mode}
            style={rectangle(marquee.window)}
          />
        ) : null}
        {pane === 'main' && headerDrag?.to !== null && headerDrag?.to !== undefined ? (
          <div
            className="rely-sheet-drop-line"
            style={
              headerDrag.axis === 'row'
                ? { top: rows.offset(headerDrag.to) - 1, left: 0, width: columns.offset(columnCount), height: 3 }
                : { top: 0, left: columns.offset(headerDrag.to) - 1, width: 3, height: rows.offset(rowCount) }
            }
          />
        ) : null}
        <div className="rely-sheet-active" style={rectangle(activeArea)} />
        {point ? <div className="rely-sheet-point" style={rectangle(point)} /> : null}
        {filling ? <div className="rely-sheet-fill-target" style={rectangle(filling.target)} /> : null}
        {arrowHere ? (
          <button
            type="button"
            className="rely-sheet-validation-arrow"
            tabIndex={-1}
            aria-label={words.validationChoices}
            title={words.validationChoices}
            aria-haspopup="listbox"
            aria-expanded={listMenu !== null}
            style={{
              top: rows.offset(activeArea.top) + 2,
              left: columns.offset(activeArea.right + 1) - 20 - (arrowOverFilter ? 20 : 0),
              height: Math.max(8, rows.offset(activeArea.bottom + 1) - rows.offset(activeArea.top) - 4),
            }}
            onMouseDown={(event) => {
              // Keeps the focus, and an edit under way, where it is until the click opens the list.
              event.preventDefault();
              if (event.button === 0) event.stopPropagation();
            }}
            onContextMenu={(event) => {
              // The arrow is part of the cell: a right click opens the cell's menu, not the browser's.
              event.preventDefault();
              event.stopPropagation();
              setListMenu(null);
              openMenu('cell', { x: event.clientX, y: event.clientY });
            }}
            onClick={(event) => {
              event.stopPropagation();
              if (listMenu) closeListMenu(true);
              else openListMenu();
            }}
          >
            <Icon name="chevronDown" />
          </button>
        ) : null}
        {handleHere ? (
          <div
            className="rely-sheet-fill-handle"
            title={words.fillHandle}
            style={{
              top: rows.offset(selected.bottom + 1) - 4,
              left: columns.offset(selected.right + 1) - 4,
            }}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              // The pointer is captured, so its moves and its release reach the grid wherever
              // they happen, over another pane or outside the page; no mouse events follow.
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.setPointerCapture?.(event.pointerId);
              fillingRef.current = { source: selected, target: selected };
              setFilling(fillingRef.current);
              startFillListeners(event.clientX, event.clientY);
            }}
            onMouseDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (fillingRef.current) return;
              fillingRef.current = { source: selected, target: selected };
              setFilling(fillingRef.current);
            }}
          />
        ) : null}
        {editingCell && editingArea && paneOf(editingCell) === pane ? (
          <>
            <input
              ref={cellEditor}
              className="rely-sheet-editor"
              aria-label={cellName(editingCell)}
              style={editingArea}
              value={editingCell.text}
              autoFocus
              onChange={(event) => typeInto(event.target.value, event.target.selectionStart)}
              onSelect={(event) => updateHints(event.currentTarget.value, event.currentTarget.selectionStart)}
              onKeyDown={editorKeys}
              onBlur={() => {
                setHints(null);
                if (closing.current) closing.current = false;
                else commit();
              }}
            />
            {hintList({
              top: Number(editingArea.top) + Number(editingArea.height),
              left: editingArea.left,
            })}
          </>
        ) : null}
      </>
    );
  };

  const canvasSize = { width: columns.offset(columnCount), height: rows.offset(rowCount) };

  /** Where the pointer is along the row or column headers, in the coordinates of the canvas. */
  const headerOffset = (axis: Axis, event: { clientX: number; clientY: number }): number => {
    const box = (axis === 'row' ? rowHeaders : columnHeaders).current?.getBoundingClientRect();
    const local = axis === 'row' ? event.clientY - (box?.top ?? 0) : event.clientX - (box?.left ?? 0);
    const frozenSize = axis === 'row' ? frozenHeight : frozenWidth;
    return local < frozenSize ? local : local + (axis === 'row' ? scroll.top : scroll.left);
  };

  // A drag of selected headers: the band lands before the row or column the pointer is nearest.
  useEffect(() => {
    if (!headerDrag) return;
    const axis = headerDrag.axis === 'row' ? rows : columns;
    const move = (event: MouseEvent) => {
      const offset = Math.max(0, headerOffset(headerDrag.axis, event));
      const index = axis.indexAt(offset);
      const before = offset - axis.offset(index) < axis.size(index) / 2 ? index : index + 1;
      const to = before >= headerDrag.from && before <= headerDrag.from + headerDrag.count ? null : before;
      setHeaderDrag((current) => (current && current.to !== to ? { ...current, to } : current));
    };
    const finish = () => {
      const { axis: dragged, from, count, pressed, to } = headerDrag;
      setHeaderDrag(null);
      if (to !== null) moveBand(dragged, from, count, to);
      else if (dragged === 'row') selectRows(pressed, pressed);
      else selectColumns(pressed, pressed);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', finish);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', finish);
    };
  });

  /** Press a row or column header: a selected band starts a drag, another header is chosen. */
  const pressHeader = (axis: Axis, index: number, event: ReactMouseEvent) => {
    const whole = axis === 'row' ? 'rows' : 'columns';
    const [first, last] = axis === 'row' ? [selected.top, selected.bottom] : [selected.left, selected.right];
    const inside = selection.whole === whole && index >= first && index <= last;
    if (editing) commit();
    if (event.button === 2) {
      if (!inside) (axis === 'row' ? selectRows : selectColumns)(index, index);
      return;
    }
    if (event.button !== 0) return;
    focusGrid();
    if (inside && editable && !event.shiftKey) {
      event.preventDefault();
      setHeaderDrag({ axis, from: first, count: last - first + 1, pressed: index, to: null });
      return;
    }
    // Shift+click reaches from the active cell's row or column, as Excel does; a drag goes on
    // choosing the headers it passes over until the button is let go.
    const from = event.shiftKey ? (axis === 'row' ? selection.anchor.row : selection.anchor.column) : index;
    (axis === 'row' ? selectRows : selectColumns)(from, index);
    headerSelecting.current = { axis, from };
  };

  /** The pointer passing over a header while one is pressed chooses every header from the first. */
  const passHeader = (axis: Axis, index: number) => {
    const pressed = headerSelecting.current;
    if (!pressed || pressed.axis !== axis) return;
    (axis === 'row' ? selectRows : selectColumns)(pressed.from, index);
  };

  /** The arrows beside a run of hidden rows or columns, from its first: a click shows the run. */
  const hiddenMarker = (axis: Axis, index: number): ReactElement | null => {
    const hidden = axis === 'row' ? hiddenRows : hiddenColumns;
    if (!editable || !hidden.has(index) || hidden.has(index - 1)) return null;
    let last = index;
    while (hidden.has(last + 1)) last += 1;
    const label = axis === 'row' ? words.showHiddenRows : words.showHiddenColumns;
    const place = axis === 'row' ? rows.offset(index) : columns.offset(index);
    return (
      <button
        key={`hidden-${index}`}
        type="button"
        className="rely-sheet-hidden-marker"
        aria-label={label}
        title={label}
        style={axis === 'row' ? { top: place - 7, left: HEADER_WIDTH - 16 } : { left: place - 7, top: HEADER_HEIGHT - 16 }}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={() =>
          mutate(() =>
            axis === 'row'
              ? sheet.setRowsHidden(workbook.index, index, last - index + 1, false)
              : sheet.setColumnsHidden(workbook.index, index, last - index + 1, false),
          )
        }
      >
        <Icon name={axis === 'row' ? 'expandVertical' : 'expandHorizontal'} />
      </button>
    );
  };

  const headerClass = (selectedHere: boolean, whole: boolean) =>
    ['rely-sheet-header', selectedHere ? 'rely-sheet-header-selected' : '', selectedHere && whole ? 'rely-sheet-header-whole' : '']
      .filter(Boolean)
      .join(' ');

  const columnHeader = (column: number) =>
    columns.size(column) === 0 ? (
      hiddenMarker('column', column)
    ) : (
      <div
        key={column}
        role="columnheader"
        className={headerClass(column >= selected.left && column <= selected.right, selection.whole === 'columns')}
        style={{ left: columns.offset(column), width: columns.size(column), height: HEADER_HEIGHT }}
        onMouseDown={(event) => pressHeader('column', column, event)}
        onMouseEnter={() => passHeader('column', column)}
        onContextMenu={(event) => {
          event.preventDefault();
          openMenu('column', { x: event.clientX, y: event.clientY });
        }}
      >
        {columnName(column)}
        {editable ? (
          <span
            className="rely-sheet-resize-column"
            title={words.resizeColumn}
            onMouseDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              const size = columns.size(column);
              setResizing({ axis: 'column', index: column, origin: event.clientX, base: size, size });
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
              fitColumn(column);
            }}
          />
        ) : null}
      </div>
    );

  const rowHeader = (row: number) =>
    rows.size(row) === 0 ? (
      hiddenMarker('row', row)
    ) : (
      <div
        key={row}
        role="rowheader"
        className={headerClass(row >= selected.top && row <= selected.bottom, selection.whole === 'rows')}
        style={{ top: rows.offset(row), height: rows.size(row), width: HEADER_WIDTH }}
        onMouseDown={(event) => pressHeader('row', row, event)}
        onMouseEnter={() => passHeader('row', row)}
        onContextMenu={(event) => {
          event.preventDefault();
          openMenu('row', { x: event.clientX, y: event.clientY });
        }}
      >
        {row + 1}
        {editable ? (
          <span
            className="rely-sheet-resize-row"
            title={words.resizeRow}
            onMouseDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              const size = rows.size(row);
              setResizing({ axis: 'row', index: row, origin: event.clientY, base: size, size });
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
              mutate(() => sheet.setRowHeight(workbook.index, row, null));
            }}
          />
        ) : null}
      </div>
    );

  const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, offset) => from + offset);
  const frozen = frozenRows > 0 || frozenColumns > 0;

  return (
    <div
      className={['rely-sheet-grid', painter ? 'rely-sheet-painting' : '', headerDrag ? 'rely-sheet-header-dragging' : '', className]
        .filter(Boolean)
        .join(' ')}
      onKeyDown={(event) => keepBrowserKeys(event, onSaveShortcut)}
    >
      {editable ? (
        <div className="rely-toolbar" role="toolbar" aria-label={words.toolbar}>
          <div className="rely-tool-group">
            <button
              type="button"
              className="rely-tool"
              aria-label={words.undo}
              title={words.undo}
              disabled={!sheet.canUndo()}
              onClick={() => step('undo')}
            >
              <Icon name="undo" />
            </button>
            <button
              type="button"
              className="rely-tool"
              aria-label={words.redo}
              title={words.redo}
              disabled={!sheet.canRedo()}
              onClick={() => step('redo')}
            >
              <Icon name="redo" />
            </button>
            <button
              type="button"
              className="rely-tool"
              aria-label={words.paintFormat}
              title={words.paintFormat}
              aria-pressed={painter !== null}
              onClick={() =>
                setPainter((current) => (current ? null : { sheet: workbook.index, source: selected, sticky: false }))
              }
              onDoubleClick={() => setPainter({ sheet: workbook.index, source: selected, sticky: true })}
            >
              <Icon name="formatPainter" />
            </button>
          </div>
          <div className="rely-tool-group">
            {(['bold', 'italic', 'underline', 'strike'] as const).map((key) => (
              <button
                key={key}
                type="button"
                className="rely-tool"
                aria-label={words[key]}
                title={words[key]}
                aria-pressed={activeStyle?.font[key] ?? false}
                onClick={() => toggle(key)}
              >
                <Icon name={key === 'strike' ? 'strikethrough' : key} />
              </button>
            ))}
            <label className="rely-tool rely-tool-colour" title={words.fontColour}>
              <Icon name="textColour" />
              <input type="color" aria-label={words.fontColour} onChange={(event) => applyStyle({ fontColour: event.target.value })} />
            </label>
            <label className="rely-tool rely-tool-colour" title={words.fill}>
              <Icon name="fillColour" />
              <input type="color" aria-label={words.fill} onChange={(event) => applyStyle({ fill: event.target.value })} />
            </label>
            <span className="rely-sheet-menu-anchor">
              <button
                type="button"
                className="rely-tool"
                aria-label={words.borders}
                title={words.borders}
                aria-expanded={bordersOpen}
                onClick={() => setBordersOpen((open) => !open)}
              >
                <Icon name="borders" />
              </button>
              {bordersOpen ? (
                <BorderMenu
                  words={words}
                  onApply={(placement, border) => {
                    mutate(() => sheet.setBorders(workbook.index, selected, placement, border));
                    setBordersOpen(false);
                  }}
                  onClose={() => setBordersOpen(false)}
                />
              ) : null}
            </span>
          </div>
          <div className="rely-tool-group">
            {(
              [
                ['left', 'alignLeft'],
                ['center', 'alignCenter'],
                ['right', 'alignRight'],
              ] as const
            ).map(([align, key]) => (
              <button
                key={align}
                type="button"
                className="rely-tool"
                aria-label={words[key]}
                title={words[key]}
                aria-pressed={activeStyle?.horizontal === align}
                onClick={() => applyStyle({ horizontal: activeStyle?.horizontal === align ? 'general' : align })}
              >
                <Icon name={key} />
              </button>
            ))}
            <button
              type="button"
              className="rely-tool"
              aria-label={words.wrap}
              title={words.wrap}
              aria-pressed={activeStyle?.wrap ?? false}
              onClick={() => applyStyle({ wrap: !(activeStyle?.wrap ?? false) })}
            >
              <Icon name="wrapText" />
            </button>
            <select
              className="rely-tool-select"
              aria-label={words.numberFormat}
              value={NUMBER_FORMATS.find(([, code]) => code === (activeStyle?.numberFormat ?? ''))?.[1] ?? ''}
              onChange={(event) => applyStyle({ numberFormat: event.target.value })}
            >
              {NUMBER_FORMATS.map(([key, code]) => (
                <option key={key} value={code}>
                  {words[key] as string}
                </option>
              ))}
            </select>
          </div>
          <div className="rely-tool-group">
            <button type="button" className="rely-tool" aria-label={words.sortAscending} title={words.sortAscending} onClick={() => sort(false)}>
              <Icon name="sortAscending" />
            </button>
            <button type="button" className="rely-tool" aria-label={words.sortDescending} title={words.sortDescending} onClick={() => sort(true)}>
              <Icon name="sortDescending" />
            </button>
            <button
              type="button"
              className="rely-tool"
              aria-label={words.filter}
              title={words.filter}
              aria-pressed={filter !== null}
              onClick={toggleFilter}
            >
              <Icon name="filter" />
            </button>
            <button
              type="button"
              className="rely-tool"
              aria-label={frozen ? words.unfreeze : words.freeze}
              title={frozen ? words.unfreeze : words.freeze}
              aria-pressed={frozen}
              onClick={toggleFreeze}
            >
              <Icon name="freeze" />
            </button>
            <button
              type="button"
              className="rely-tool"
              aria-label={words.conditionalFormats}
              title={words.conditionalFormats}
              aria-pressed={panel === 'conditional'}
              onClick={() => setPanel((current) => (current === 'conditional' ? null : 'conditional'))}
            >
              <Icon name="conditionalFormat" />
            </button>
            <button
              type="button"
              className="rely-tool"
              aria-label={words.validation}
              title={words.validation}
              aria-pressed={panel === 'validation'}
              onClick={() => setPanel((current) => (current === 'validation' ? null : 'validation'))}
            >
              <Icon name="validation" />
            </button>
            <button
              type="button"
              className="rely-tool"
              aria-label={words.comments}
              title={words.comments}
              aria-pressed={panel === 'comments'}
              onClick={() => setPanel((current) => (current === 'comments' ? null : 'comments'))}
            >
              <Icon name="comment" />
            </button>
            <button
              type="button"
              className="rely-tool"
              aria-label={words.charts}
              title={words.charts}
              aria-pressed={panel === 'charts'}
              onClick={() => {
                setChartError(null);
                setPanel((current) => (current === 'charts' ? null : 'charts'));
              }}
            >
              <Icon name="chart" />
            </button>
            <button
              type="button"
              className="rely-tool"
              aria-label={words.pivotTables}
              title={words.pivotTables}
              aria-pressed={panel === 'pivots'}
              onClick={() => {
                setPivotError(null);
                setPanel((current) => (current === 'pivots' ? null : 'pivots'));
              }}
            >
              <Icon name="pivotTable" />
            </button>
            <button
              type="button"
              className="rely-tool"
              aria-label={words.definedNames}
              title={words.definedNames}
              aria-pressed={panel === 'names'}
              onClick={() => {
                setNameError(null);
                setPanel((current) => (current === 'names' ? null : 'names'));
              }}
            >
              <Icon name="name" />
            </button>
          </div>
          <div className="rely-tool-group">
            <button type="button" className="rely-tool" aria-label={words.merge} title={words.merge} onClick={() => mutate(() => sheet.mergeCells(workbook.index, selected))}>
              <Icon name="mergeCells" />
            </button>
            <button type="button" className="rely-tool" aria-label={words.unmerge} title={words.unmerge} onClick={() => mutate(() => sheet.unmergeCells(workbook.index, selected))}>
              <Icon name="splitCell" />
            </button>
            <button type="button" className="rely-tool" aria-label={words.insertRow} title={words.insertRow} onClick={() => mutate(() => sheet.insertRows(workbook.index, selected.top, selected.bottom - selected.top + 1))}>
              <Icon name="insertRow" />
            </button>
            <button type="button" className="rely-tool" aria-label={words.deleteRow} title={words.deleteRow} onClick={() => mutate(() => sheet.deleteRows(workbook.index, selected.top, selected.bottom - selected.top + 1))}>
              <Icon name="deleteRow" />
            </button>
            <button type="button" className="rely-tool" aria-label={words.insertColumn} title={words.insertColumn} onClick={() => mutate(() => sheet.insertColumns(workbook.index, selected.left, selected.right - selected.left + 1))}>
              <Icon name="insertColumn" />
            </button>
            <button type="button" className="rely-tool" aria-label={words.deleteColumn} title={words.deleteColumn} onClick={() => mutate(() => sheet.deleteColumns(workbook.index, selected.left, selected.right - selected.left + 1))}>
              <Icon name="deleteColumn" />
            </button>
            <button type="button" className="rely-tool" aria-label={words.clear} title={words.clear} onClick={() => mutate(() => sheet.clearRange(workbook.index, selected))}>
              <Icon name="eraser" />
            </button>
          </div>
        </div>
      ) : null}

      <div className="rely-sheet-formula-bar">
        <input
          className="rely-sheet-name"
          aria-label={words.cellName}
          key={rangeName}
          defaultValue={rangeName}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.currentTarget.value = rangeName;
              focusGrid();
              return;
            }
            if (event.key !== 'Enter') return;
            const target = parseRangeName(event.currentTarget.value);
            // What names no cell changes nothing, and the box shows the selection again.
            event.currentTarget.value = rangeName;
            if (target) {
              const from = { row: target.top, column: target.left };
              moveTo(from);
              setSelection({ anchor: from, focus: { row: target.bottom, column: target.right } });
            }
            focusGrid();
          }}
          onBlur={(event) => {
            event.currentTarget.value = rangeName;
          }}
        />
        <span className="rely-sheet-formula-wrap">
          <input
            ref={barEditor}
            className="rely-sheet-formula"
            aria-label={words.formula}
            readOnly={!editable}
            value={
              // The bar shows the edit of the active cell, and nothing typed for a cell left behind.
              editing && editing.row === active.row && editing.column === active.column
                ? editing.text
                : sheet.input(workbook.index, active.row, active.column)
            }
            onFocus={() => {
              if (editable && !editing) {
                closing.current = false;
                setEditing({ ...active, text: sheet.input(workbook.index, active.row, active.column), source: 'bar', mode: 'edit' });
              }
            }}
            onChange={(event) => typeInto(event.target.value, event.target.selectionStart)}
            onSelect={(event) => {
              if (editing?.source === 'bar') updateHints(event.currentTarget.value, event.currentTarget.selectionStart);
            }}
            onBlur={() => {
              if (editing?.source === 'bar') setHints(null);
            }}
            onKeyDown={editorKeys}
          />
          {editing?.source === 'bar' ? hintList({ top: '100%', left: 0 }) : null}
        </span>
        {message ? (
          <div className="rely-sheet-message rely-sheet-message-floating" role="alert">
            {message}
          </div>
        ) : null}
      </div>

      <div className="rely-sheet-body">
        <div className="rely-sheet-frame">
          <div
            className="rely-sheet-corner"
            role="button"
            aria-label={words.selectAll}
            title={words.selectAll}
            style={{ width: HEADER_WIDTH, height: HEADER_HEIGHT }}
            onMouseDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              if (editing && !commit()) return;
              setSelection({ anchor: { row: 0, column: 0 }, focus: { row: rowCount - 1, column: columnCount - 1 }, whole: 'all' });
              focusGrid();
            }}
          />
          <div ref={columnHeaders} className="rely-sheet-column-headers" style={{ left: HEADER_WIDTH, height: HEADER_HEIGHT }}>
            <div style={{ transform: `translateX(${-scroll.left}px)` }}>
              {range(Math.max(frozenColumns, visible.left - 1), visible.right).map(columnHeader)}
              {headerDrag?.axis === 'column' && headerDrag.to !== null ? (
                <div className="rely-sheet-drop-line" style={{ top: 0, left: columns.offset(headerDrag.to) - 1, width: 3, height: HEADER_HEIGHT }} />
              ) : null}
            </div>
            {frozenColumns > 0 ? (
              <div className="rely-sheet-frozen-headers" style={{ width: frozenWidth, height: HEADER_HEIGHT }}>
                {range(0, frozenColumns - 1).map(columnHeader)}
              </div>
            ) : null}
          </div>
          <div ref={rowHeaders} className="rely-sheet-row-headers" style={{ top: HEADER_HEIGHT, width: HEADER_WIDTH }}>
            <div style={{ transform: `translateY(${-scroll.top}px)` }}>
              {range(Math.max(frozenRows, visible.top - 1), visible.bottom).map(rowHeader)}
              {headerDrag?.axis === 'row' && headerDrag.to !== null ? (
                <div className="rely-sheet-drop-line" style={{ top: rows.offset(headerDrag.to) - 1, left: 0, width: HEADER_WIDTH, height: 3 }} />
              ) : null}
            </div>
            {frozenRows > 0 ? (
              <div className="rely-sheet-frozen-headers" style={{ width: HEADER_WIDTH, height: frozenHeight }}>
                {range(0, frozenRows - 1).map(rowHeader)}
              </div>
            ) : null}
          </div>
          <div
            ref={viewport}
            className="rely-sheet-viewport"
            role="grid"
            aria-label={words.grid}
            aria-rowcount={rowCount}
            aria-colcount={columnCount}
            tabIndex={0}
            style={{ top: HEADER_HEIGHT, left: HEADER_WIDTH }}
            onScroll={(event) => {
              setScroll({ top: event.currentTarget.scrollTop, left: event.currentTarget.scrollLeft });
              setOpenFilter(null);
              dropListMenu();
            }}
            onKeyDown={onKeyDown}
            onCopy={(event) => copySelection(event, 'copy')}
            onCut={(event) => copySelection(event, 'cut')}
            onPaste={paste}
          >
            <div className="rely-sheet-canvas" style={canvasSize}>
              {renderCells(visible)}
              {renderPictures(() => true)}
              {editable
                ? workbook.charts.map((chart) => {
                    const moving = chartDrag?.index === chart.index ? chartDrag : null;
                    const width = chart.placement.width / EMU_PER_PIXEL;
                    const height = chart.placement.height / EMU_PER_PIXEL;
                    return (
                      <div
                        key={chart.index}
                        role="button"
                        tabIndex={-1}
                        aria-label={`${words.chartLabel} ${chart.spec?.title || chart.index + 1}`}
                        aria-pressed={chosenChart === chart.index}
                        className={['rely-sheet-chart-frame', chosenChart === chart.index ? 'rely-sheet-chart-chosen' : '']
                          .filter(Boolean)
                          .join(' ')}
                        style={{
                          top: rows.offset(chart.placement.row) + chart.placement.offsetY / EMU_PER_PIXEL + (moving?.mode === 'move' ? moving.dy : 0),
                          left:
                            columns.offset(chart.placement.column) +
                            chart.placement.offsetX / EMU_PER_PIXEL +
                            (moving?.mode === 'move' ? moving.dx : 0),
                          width: Math.max(16, width + (moving?.mode === 'resize' ? moving.dx : 0)),
                          height: Math.max(16, height + (moving?.mode === 'resize' ? moving.dy : 0)),
                        }}
                        onPointerDown={(event) => startChartDrag(event, chart.index, 'move')}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          setChosenChart(chart.index);
                          openMenu('chart', { x: event.clientX, y: event.clientY });
                        }}
                        onPointerMove={moveChartDrag}
                        onPointerUp={(event) => endChartDrag(event, chart)}
                        onDoubleClick={() => {
                          setChosenChart(chart.index);
                          setPanel('charts');
                        }}
                      >
                        {chosenChart === chart.index ? (
                          <span
                            className="rely-sheet-chart-resize"
                            aria-label={words.resizeChart}
                            title={words.resizeChart}
                            onPointerDown={(event) => startChartDrag(event, chart.index, 'resize')}
                          />
                        ) : null}
                      </div>
                    );
                  })
                : null}
              {overlays('main')}
            </div>
          </div>
          {frozenRows > 0 ? (
            <div
              className="rely-sheet-pane rely-sheet-pane-top"
              style={{ top: HEADER_HEIGHT, left: HEADER_WIDTH, width: viewportSize.width, height: frozenHeight }}
            >
              <div className="rely-sheet-canvas" style={{ ...canvasSize, transform: `translateX(${-scroll.left}px)` }}>
                {renderCells({ top: 0, bottom: frozenRows - 1, left: visible.left, right: visible.right })}
                {renderPictures((picture) => picture.row < frozenRows)}
                {overlays('top')}
              </div>
            </div>
          ) : null}
          {frozenColumns > 0 ? (
            <div
              className="rely-sheet-pane rely-sheet-pane-left"
              style={{ top: HEADER_HEIGHT, left: HEADER_WIDTH, width: frozenWidth, height: viewportSize.height }}
            >
              <div className="rely-sheet-canvas" style={{ ...canvasSize, transform: `translateY(${-scroll.top}px)` }}>
                {renderCells({ top: visible.top, bottom: visible.bottom, left: 0, right: frozenColumns - 1 })}
                {renderPictures((picture) => picture.column < frozenColumns)}
                {overlays('left')}
              </div>
            </div>
          ) : null}
          {frozenRows > 0 && frozenColumns > 0 ? (
            <div
              className="rely-sheet-pane rely-sheet-pane-top rely-sheet-pane-left"
              style={{ top: HEADER_HEIGHT, left: HEADER_WIDTH, width: frozenWidth, height: frozenHeight }}
            >
              <div className="rely-sheet-canvas" style={canvasSize}>
                {renderCells({ top: 0, bottom: frozenRows - 1, left: 0, right: frozenColumns - 1 })}
                {renderPictures((picture) => picture.row < frozenRows || picture.column < frozenColumns)}
                {overlays('corner')}
              </div>
            </div>
          ) : null}
          {listMenu ? (
            <ValidationListMenu
              key={`${listMenu.row}:${listMenu.column}`}
              label={cellName(listMenu)}
              choices={listMenu.choices}
              current={listMenu.current}
              start={listMenu.start}
              anchor={listMenu.anchor}
              onChoose={chooseFromList}
              onClose={closeListMenu}
            />
          ) : null}
          {openFilter ? (
            <FilterMenu
              key={openFilter.column}
              words={words}
              choices={openFilter.choices}
              shown={openFilter.shown}
              position={openFilter.position}
              onClose={() => {
                setOpenFilter(null);
                focusGrid();
              }}
              onApply={(shown) => {
                if (filter && editable) mutate(() => sheet.setFilterColumn(workbook.index, openFilter.column - filter.left, shown));
                setOpenFilter(null);
                focusGrid();
              }}
              onSort={(descending) => {
                if (filterWindow && editable) {
                  mutate(() => sheet.sortRange(workbook.index, filterWindow, [{ column: openFilter.column, descending }], true));
                }
                setOpenFilter(null);
                focusGrid();
              }}
            />
          ) : null}
        </div>
        {panel === 'conditional' ? (
          <ConditionalFormatPanel
            words={words}
            selection={selected}
            formats={sheet.conditionalFormats(workbook.index)}
            onChange={(formats) => mutate(() => sheet.setConditionalFormats(workbook.index, formats))}
            onClose={() => setPanel(null)}
          />
        ) : null}
        {panel === 'validation' ? (
          <ValidationPanel
            words={words}
            selection={selected}
            validations={sheet.validations(workbook.index)}
            onChange={(validations) => mutate(() => sheet.setValidations(workbook.index, validations))}
            onClose={() => setPanel(null)}
          />
        ) : null}
        {panel === 'comments' ? (
          <CommentPanel
            words={words}
            selection={selected}
            comments={workbook.comments}
            onChange={(row, column, text) => mutate(() => sheet.setComment(workbook.index, row, column, text, author ?? ''))}
            onStart={(row, column, text) =>
              mutate(() =>
                sheet.startCommentThread(workbook.index, row, column, text, author ?? '', new Date().toISOString()),
              )
            }
            onReply={(row, column, text) =>
              mutate(() =>
                sheet.replyToComment(workbook.index, row, column, text, author ?? '', new Date().toISOString()),
              )
            }
            onResolve={(row, column, resolved) =>
              mutate(() => sheet.setCommentResolved(workbook.index, row, column, resolved))
            }
            onRemoveReply={(row, column, reply) =>
              mutate(() => sheet.removeCommentReply(workbook.index, row, column, reply))
            }
            onSelect={(row, column) => moveTo({ row, column }, false)}
            onClose={() => setPanel(null)}
          />
        ) : null}
        {panel === 'charts' ? (
          <ChartPanel
            words={words}
            charts={workbook.charts}
            chosen={chosenChart !== null && chosenChart < workbook.charts.length ? chosenChart : null}
            error={chartError}
            onChoose={setChosenChart}
            onInsert={insertChart}
            onChange={(index, chart) => changeChart(() => sheet.setChart(workbook.index, index, { chart }))}
            onUseSelection={(index) => {
              const current = workbook.charts[index]?.spec;
              const made = sheet.chartForRange(workbook.index, selected, current?.chartType ?? 'column');
              if (!made) {
                setChartError(words.chartNothingToPlot);
                return;
              }
              changeChart(() =>
                sheet.setChart(workbook.index, index, {
                  chart: { ...made, title: current?.title ?? null, legend: current?.legend ?? made.legend, stacked: current?.stacked ?? false },
                }),
              );
            }}
            onRemove={(index) => {
              setChosenChart(null);
              changeChart(() => sheet.removeChart(workbook.index, index));
            }}
            onClose={() => setPanel(null)}
          />
        ) : null}
        {panel === 'pivots' ? (
          <PivotPanel
            words={words}
            selection={selected}
            sheetIndex={workbook.index}
            tables={sheet.pivotTables(workbook.index)}
            fieldsOf={(source, window) => {
              if (window.bottom <= window.top) return null;
              try {
                return sheet.pivotSourceFields(source, window);
              } catch {
                return null;
              }
            }}
            error={pivotError}
            onCreate={(definition) => changePivot(() => sheet.addPivotTable(workbook.index, definition))}
            onChange={(index, definition) => changePivot(() => sheet.setPivotTable(workbook.index, index, definition))}
            onRefresh={(index) => changePivot(() => sheet.refreshPivotTable(workbook.index, index))}
            onRefreshAll={() => changePivot(() => sheet.refreshPivotTables())}
            onRemove={(index) => changePivot(() => sheet.removePivotTable(workbook.index, index))}
            onSelect={(row, column) => moveTo({ row, column }, false)}
            onClose={() => setPanel(null)}
          />
        ) : null}
        {panel === 'names' ? (
          <NamesPanel
            words={words}
            sheets={workbook.sheets.map((summary) => summary.name)}
            names={sheet.definedNames()}
            error={nameError}
            onDefine={(name, formula, scope) => {
              try {
                sheet.setDefinedName(name, formula, scope);
                setNameError(null);
              } catch (error) {
                if (error instanceof RelyOfficeError && error.code === 'INVALID_NAME') setNameError(words.invalidName);
                else setNameError(refusal(error));
                return;
              }
              refresh();
              onChange?.();
            }}
            onRemove={(name, scope) => mutate(() => sheet.removeDefinedName(name, scope))}
            onClose={() => setPanel(null)}
          />
        ) : null}
      </div>

      <div ref={tabsRef} className="rely-sheet-tabs" role="tablist" aria-label={words.sheets}>
        {workbook.sheets.map((summary, index) =>
          summary.hidden && renaming?.index !== index ? null : renaming?.index === index ? (
            <input
              key={index}
              className="rely-sheet-tab-name"
              aria-label={words.renameSheet}
              value={renaming.name}
              autoFocus
              onChange={(event) => setRenaming({ index, name: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  // Escape cancels: the blur that follows keeps the old name.
                  renameCancelled.current = true;
                  setRenaming(null);
                  focusActiveTab.current = true;
                  return;
                }
                if (event.key !== 'Enter') return;
                if (commitRename(index, renaming.name)) focusActiveTab.current = true;
              }}
              onBlur={() => {
                // As in Excel, LibreOffice and Google Sheets, leaving the field keeps the name typed.
                if (!renameCancelled.current) commitRename(index, renaming.name);
                renameCancelled.current = false;
                setRenaming(null);
              }}
            />
          ) : (
            <button
              key={index}
              type="button"
              role="tab"
              aria-selected={index === workbook.index}
              aria-haspopup={editable ? 'menu' : undefined}
              data-sheet={index}
              className="rely-sheet-tab"
              style={summary.tabColor ? { boxShadow: `inset 0 -3px 0 ${summary.tabColor}` } : undefined}
              onContextMenu={(event) => {
                if (!editable) return;
                event.preventDefault();
                openMenu('tab', { x: event.clientX, y: event.clientY }, index);
              }}
              onKeyDown={(event) => {
                if (!editable || !isContextMenuKey(event)) return;
                event.preventDefault();
                const box = event.currentTarget.getBoundingClientRect();
                openMenu('tab', { x: box.left, y: box.top }, index);
              }}
              onClick={() => {
                setActiveSheet(index);
                setSelection({ anchor: { row: 0, column: 0 }, focus: { row: 0, column: 0 } });
                setEditing(null);
                setOpenFilter(null);
              }}
              onDoubleClick={() => editable && setRenaming({ index, name: summary.name })}
            >
              {summary.name}
            </button>
          ),
        )}
        {editable ? (
          <>
            <button type="button" className="rely-tool" aria-label={words.addSheet} title={words.addSheet} onClick={addSheet}>
              <Icon name="plus" />
            </button>
            {workbook.sheets.length > 1 ? (
              <button
                type="button"
                className="rely-tool"
                aria-label={words.removeSheet}
                title={words.removeSheet}
                onClick={() => {
                  if (mutate(() => sheet.removeSheet(workbook.index))) setActiveSheet(Math.max(0, workbook.index - 1));
                }}
              >
                <Icon name="minus" />
              </button>
            ) : null}
          </>
        ) : null}
      </div>
      {menu ? (
        <SheetContextMenu label={menuLabel(menu.kind)} items={menuItems(menu.kind, menu.tab)} position={menu.position} onClose={closeMenu} />
      ) : null}
      {sizing ? (
        <SizePanel
          key={`${sizing.axis}:${selected.top}:${selected.left}`}
          words={words}
          axis={sizing.axis}
          title={
            sizing.axis === 'row'
              ? words.resizeRows(selected.bottom - selected.top + 1)
              : words.resizeColumns(selected.right - selected.left + 1)
          }
          initial={sizing.axis === 'row' ? rows.size(selected.top) : columns.size(selected.left)}
          position={sizing.position}
          onClose={() => {
            setSizing(null);
            focusGrid();
          }}
          onApply={(pixels) => {
            setSizing(null);
            if (sizing.axis === 'row') {
              const count = selected.bottom - selected.top + 1;
              mutate(() => sheet.setRowHeights(workbook.index, selected.top, count, pixels === null ? null : rowHeightPoints(pixels)));
            } else {
              const count = selected.right - selected.left + 1;
              mutate(() =>
                sheet.setColumnWidths(workbook.index, selected.left, count, pixels === null ? null : columnWidthCharacters(pixels)),
              );
            }
            focusGrid();
          }}
        />
      ) : null}
      {poweredBy ? <PoweredBy /> : null}
    </div>
  );
});

/** What pointing at a commented cell shows: the comment and each reply under its author. */
function commentTitle(comment: CellComment): string {
  return [comment, ...comment.replies]
    .map((entry) => (entry.author ? `${entry.author}: ${entry.text}` : entry.text))
    .join('\n');
}

interface EngineBoundaryProps {
  report: (error: unknown) => boolean;
  children: ReactNode;
}

/** A number per workbook, so the engine boundary starts afresh for each `sheet` it is given. */
const workbookKeys = new WeakMap<object, number>();
let nextWorkbookKey = 0;
function workbookKey(sheet: object): number {
  let key = workbookKeys.get(sheet);
  if (key === undefined) {
    key = nextWorkbookKey++;
    workbookKeys.set(sheet, key);
  }
  return key;
}

/**
 * Catches an engine trap thrown while the grid draws, so it reaches `SheetGrid` instead of the
 * host's error boundary; any other error goes on up.
 */
class EngineBoundary extends Component<EngineBoundaryProps, { error: unknown }> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown): { error: unknown } {
    return { error };
  }

  override componentDidCatch(error: unknown): void {
    this.props.report(error);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children;
    if (toSheetEngineError(error)) return null;
    throw error;
  }
}

/**
 * A spreadsheet grid over a `SheetDocument`: the sheets as tabs, a formula bar that suggests
 * functions, cells drawn with their styles, merges, conditional formats, validation and
 * pictures, frozen panes, filters, and the editing a spreadsheet user expects, from typing into
 * a cell to dragging its fill handle or the edge of a column.
 *
 * Should the engine trap (`SheetEngineError`), the grid shows `labels.engineFailed` in place of
 * the workbook and calls `onEngineError`, instead of throwing to the host's error boundary.
 */
export const SheetGrid = forwardRef(function SheetGrid(props: SheetGridProps, ref: Ref<SheetGridHandle>): ReactElement {
  const { sheet, labels, className, onEngineError } = props;
  const [failed, setFailed] = useState<SheetDocument | null>(null);
  const reported = useRef<SheetDocument | null>(null);
  const onEngineErrorRef = useRef(onEngineError);
  onEngineErrorRef.current = onEngineError;

  const report = useCallback(
    (error: unknown): boolean => {
      const failure = toSheetEngineError(error);
      if (!failure) return false;
      setFailed(sheet);
      if (reported.current !== sheet) {
        reported.current = sheet;
        onEngineErrorRef.current?.(failure);
      }
      return true;
    },
    [sheet],
  );

  if (failed === sheet) {
    const words = { ...ENGLISH_SHEET_GRID_LABELS, ...labels };
    return (
      <div className={['rely-sheet-grid', 'rely-sheet-failed', className].filter(Boolean).join(' ')}>
        <div className="rely-sheet-message" role="alert">
          {words.engineFailed}
        </div>
      </div>
    );
  }
  return (
    <EngineBoundary key={workbookKey(sheet)} report={report}>
      <SheetGridView {...props} ref={ref} reportEngineFailure={report} />
    </EngineBoundary>
  );
});
