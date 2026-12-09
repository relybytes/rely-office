// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { ENGLISH_CONTEXT_MENU_LABELS, ITALIAN_CONTEXT_MENU_LABELS } from '../menu/labels.js';

/** The words of the spreadsheet grid; a host passes its own language. */
export interface SheetGridLabels {
  toolbar: string;
  undo: string;
  redo: string;
  grid: string;
  sheets: string;
  cellName: string;
  formula: string;
  bold: string;
  italic: string;
  underline: string;
  strike: string;
  fontColour: string;
  fill: string;
  alignLeft: string;
  alignCenter: string;
  alignRight: string;
  wrap: string;
  numberFormat: string;
  formatGeneral: string;
  formatNumber: string;
  formatPercent: string;
  formatDate: string;
  formatCurrency: string;
  merge: string;
  unmerge: string;
  insertRow: string;
  deleteRow: string;
  insertColumn: string;
  deleteColumn: string;
  clear: string;
  addSheet: string;
  removeSheet: string;
  renameSheet: string;
  /** The name a new sheet gets, from its number. */
  newSheetName: (number: number) => string;
  invalidValue: string;
  /** A formula the engine cannot read: where it stopped (from 1) and why, in `formulaErrors`' words. */
  invalidFormula: (position: number, reason: string) => string;
  /**
   * The reasons the engine gives for a formula it cannot read, by its English text, in the
   * grid's language; a reason missing here is shown as the engine gives it.
   */
  formulaErrors: Record<string, string>;
  /** The button on a cell with a list validation that opens its choices. */
  validationChoices: string;
  /** The choice of that list that empties the cell. */
  validationClear: string;
  sortAscending: string;
  sortDescending: string;
  filter: string;
  filterColumn: string;
  filterSearch: string;
  filterSelectAll: string;
  filterBlank: string;
  apply: string;
  cancel: string;
  freeze: string;
  unfreeze: string;
  borders: string;
  borderAll: string;
  borderOutline: string;
  borderInside: string;
  borderTop: string;
  borderBottom: string;
  borderLeft: string;
  borderRight: string;
  borderNone: string;
  borderLine: string;
  borderColour: string;
  lineThin: string;
  lineMedium: string;
  lineThick: string;
  lineDashed: string;
  lineDotted: string;
  lineDouble: string;
  conditionalFormats: string;
  validation: string;
  close: string;
  remove: string;
  addRule: string;
  appliesTo: string;
  noRules: string;
  ruleKind: string;
  ruleGreater: string;
  ruleLess: string;
  ruleBetween: string;
  ruleEqual: string;
  ruleTextContains: string;
  ruleDuplicates: string;
  ruleTop: string;
  ruleBlanks: string;
  ruleColorScale: string;
  ruleDataBar: string;
  ruleExpression: string;
  value: string;
  secondValue: string;
  lowColour: string;
  highColour: string;
  ruleIncomplete: string;
  validationKind: string;
  validationAny: string;
  validationList: string;
  validationWhole: string;
  validationDecimal: string;
  validationDate: string;
  validationTextLength: string;
  validationCustom: string;
  validationItems: string;
  operator: string;
  operatorBetween: string;
  operatorNotBetween: string;
  operatorEqual: string;
  operatorNotEqual: string;
  operatorGreater: string;
  operatorLess: string;
  operatorGreaterOrEqual: string;
  operatorLessOrEqual: string;
  allowBlank: string;
  errorStyle: string;
  errorStop: string;
  errorWarning: string;
  errorInformation: string;
  errorMessage: string;
  promptMessage: string;
  saveValidation: string;
  comments: string;
  commentOn: string;
  commentPlaceholder: string;
  saveComment: string;
  noComments: string;
  reply: string;
  replyPlaceholder: string;
  resolve: string;
  reopen: string;
  resolved: string;
  removeReply: string;
  pivotTables: string;
  noPivotTables: string;
  pivotLayout: string;
  pivotLayoutCompact: string;
  pivotLayoutOutline: string;
  pivotLayoutTabular: string;
  pivotSubtotals: string;
  pivotSubtotalsTop: string;
  pivotSubtotalsBottom: string;
  pivotSubtotalsNone: string;
  pivotRepeatLabels: string;
  pivotValuesAxis: string;
  pivotValuesInColumns: string;
  pivotValuesInRows: string;
  pivotRefresh: string;
  pivotRefreshAll: string;
  pivotNew: string;
  pivotSelectSource: string;
  pivotSource: string;
  pivotAnchor: string;
  pivotField: string;
  pivotRole: string;
  pivotFunction: string;
  pivotRoleNone: string;
  pivotRoleRows: string;
  pivotRoleColumns: string;
  pivotRoleValues: string;
  pivotRoleFilters: string;
  pivotSum: string;
  pivotCount: string;
  pivotAverage: string;
  pivotMax: string;
  pivotMin: string;
  pivotProduct: string;
  pivotCountNumbers: string;
  pivotStdDev: string;
  pivotStdDevP: string;
  pivotVar: string;
  pivotVarP: string;
  pivotRowTotals: string;
  pivotColumnTotals: string;
  pivotBadAnchor: string;
  pivotCreate: string;
  pivotApply: string;
  definedNames: string;
  noNames: string;
  name: string;
  nameRefersTo: string;
  nameScope: string;
  wholeWorkbook: string;
  addName: string;
  invalidName: string;
  /** An edit refused because it would grow the workbook past the cells it may hold to be edited. */
  tooLargeToEdit: (limit: number) => string;
  /** Shown in place of the workbook once the spreadsheet engine stopped on an internal error. */
  engineFailed: string;
  charts: string;
  chartLabel: string;
  insertChart: string;
  chartType: string;
  chartTitle: string;
  chartLegend: string;
  chartStacked: string;
  chartUseSelection: string;
  removeChart: string;
  noCharts: string;
  chartNothingToPlot: string;
  chartFromFile: string;
  resizeChart: string;
  chartColumn: string;
  chartBar: string;
  chartLine: string;
  chartArea: string;
  chartPie: string;
  chartDoughnut: string;
  chartScatter: string;
  functions: string;
  resizeColumn: string;
  resizeRow: string;
  fillHandle: string;
  /** The format painter: the next selection takes the look of the selected cells. */
  paintFormat: string;
  /** The menus of a row header, a column header and the cells, opened by a right click or Shift+F10. */
  rowMenu: string;
  columnMenu: string;
  cellMenu: string;
  /** The entries of those menus, worded for how many rows or columns they act on. */
  insertRowsAbove: (count: number) => string;
  insertRowsBelow: (count: number) => string;
  insertColumnsLeft: (count: number) => string;
  insertColumnsRight: (count: number) => string;
  deleteRows: (count: number) => string;
  deleteColumns: (count: number) => string;
  clearRows: (count: number) => string;
  clearColumns: (count: number) => string;
  hideRows: (count: number) => string;
  hideColumns: (count: number) => string;
  showRows: string;
  showColumns: string;
  resizeRows: (count: number) => string;
  resizeColumns: (count: number) => string;
  moveRowsUp: (count: number) => string;
  moveRowsDown: (count: number) => string;
  moveColumnsLeft: (count: number) => string;
  moveColumnsRight: (count: number) => string;
  /** Freeze the rows down to this one, by its number, or the columns up to this one, by its letters. */
  freezeToRow: (row: number) => string;
  freezeToColumn: (column: string) => string;
  unfreezeRows: string;
  unfreezeColumns: string;
  /** Sort the sheet by a column, named by its letters. */
  sortSheetAscending: (column: string) => string;
  sortSheetDescending: (column: string) => string;
  /** The panel that sizes rows or columns. */
  rowHeightPixels: string;
  columnWidthPixels: string;
  fitToData: string;
  /** The markers on the headers next to hidden rows or columns, which show them again. */
  showHiddenRows: string;
  showHiddenColumns: string;
  /** The clipboard entries of the menus. */
  cut: string;
  copy: string;
  paste: string;
  pasteValuesOnly: string;
  pasteFormatsOnly: string;
  /** Why Paste is off: nothing copied here and no clipboard the page may read. */
  pasteUnavailable: (keys: string) => string;
  /** The name of the key that deletes, shown as the shortcut of a delete entry; a Mac shows `⌫`. */
  deleteKey: string;
  /** Why Paste formats only is off: formats come only from cells copied in this workbook. */
  pasteFormatsUnavailable: string;
  selectAll: string;
  /** More entries of the cell menu. */
  clearContents: string;
  clearFormatting: string;
  sortRangeAscending: string;
  sortRangeDescending: string;
  createFilter: string;
  removeFilter: string;
  insertComment: string;
  defineNamedRange: string;
  /** The menu of a sheet tab and its entries. */
  sheetMenu: string;
  renameSheetEntry: string;
  insertSheet: string;
  duplicateSheet: string;
  deleteSheet: string;
  moveSheetLeft: string;
  moveSheetRight: string;
  hideSheet: string;
  /** The submenu of the hidden sheets, each shown again by its name. */
  unhideSheet: string;
  tabColour: string;
  noTabColour: string;
  /** The colours a tab can take, by `#RRGGBB`. */
  tabColours: Record<string, string>;
  /** The name of a copy of a sheet; `number` is 2 for the first copy, then 3, ... */
  copyOfSheet: (name: string, number: number) => string;
  /** The menu of a chart on the grid. */
  chartMenu: string;
  editChart: string;
  deleteChart: string;
}

export const ENGLISH_SHEET_GRID_LABELS: SheetGridLabels = {
  toolbar: 'Formatting',
  undo: 'Undo',
  redo: 'Redo',
  grid: 'Sheet',
  sheets: 'Sheets',
  cellName: 'Cell',
  formula: 'Contents',
  bold: 'Bold',
  italic: 'Italic',
  underline: 'Underline',
  strike: 'Strikethrough',
  fontColour: 'Text colour',
  fill: 'Fill colour',
  alignLeft: 'Align left',
  alignCenter: 'Centre',
  alignRight: 'Align right',
  wrap: 'Wrap text',
  numberFormat: 'Number format',
  formatGeneral: 'General',
  formatNumber: 'Number',
  formatPercent: 'Percentage',
  formatDate: 'Date',
  formatCurrency: 'Currency',
  merge: 'Merge cells',
  unmerge: 'Unmerge cells',
  insertRow: 'Insert row above',
  deleteRow: 'Delete row',
  insertColumn: 'Insert column left',
  deleteColumn: 'Delete column',
  clear: 'Clear',
  addSheet: 'Add sheet',
  removeSheet: 'Remove sheet',
  renameSheet: 'Sheet name',
  newSheetName: (number) => `Sheet${number}`,
  invalidValue: 'This value is not accepted',
  invalidFormula: (position, reason) => `Invalid formula at character ${position}: ${reason}`,
  formulaErrors: {},
  validationChoices: 'Show choices',
  validationClear: '(Empty)',
  sortAscending: 'Sort A to Z',
  sortDescending: 'Sort Z to A',
  filter: 'Filter',
  filterColumn: 'Filter column',
  filterSearch: 'Search',
  filterSelectAll: 'Select all',
  filterBlank: '(Blanks)',
  apply: 'OK',
  cancel: 'Cancel',
  freeze: 'Freeze panes at the selection',
  unfreeze: 'Unfreeze panes',
  borders: 'Borders',
  borderAll: 'All borders',
  borderOutline: 'Outside borders',
  borderInside: 'Inside borders',
  borderTop: 'Top border',
  borderBottom: 'Bottom border',
  borderLeft: 'Left border',
  borderRight: 'Right border',
  borderNone: 'No border',
  borderLine: 'Line',
  borderColour: 'Border colour',
  lineThin: 'Thin',
  lineMedium: 'Medium',
  lineThick: 'Thick',
  lineDashed: 'Dashed',
  lineDotted: 'Dotted',
  lineDouble: 'Double',
  conditionalFormats: 'Conditional formatting',
  validation: 'Data validation',
  close: 'Close',
  remove: 'Remove',
  addRule: 'Add rule',
  appliesTo: 'Applies to',
  noRules: 'No rules on this sheet',
  ruleKind: 'Format cells that',
  ruleGreater: 'are greater than',
  ruleLess: 'are less than',
  ruleBetween: 'are between',
  ruleEqual: 'are equal to',
  ruleTextContains: 'contain the text',
  ruleDuplicates: 'are duplicated',
  ruleTop: 'are in the top',
  ruleBlanks: 'are blank',
  ruleColorScale: 'get a colour scale',
  ruleDataBar: 'get a data bar',
  ruleExpression: 'make a formula true',
  value: 'Value',
  secondValue: 'and',
  lowColour: 'Lowest',
  highColour: 'Highest',
  ruleIncomplete: 'Fill in the values of the rule',
  validationKind: 'Allow',
  validationAny: 'Any value',
  validationList: 'List',
  validationWhole: 'Whole number',
  validationDecimal: 'Decimal',
  validationDate: 'Date',
  validationTextLength: 'Text length',
  validationCustom: 'Custom formula',
  validationItems: 'Items, separated by a semicolon',
  operator: 'Data',
  operatorBetween: 'between',
  operatorNotBetween: 'not between',
  operatorEqual: 'equal to',
  operatorNotEqual: 'not equal to',
  operatorGreater: 'greater than',
  operatorLess: 'less than',
  operatorGreaterOrEqual: 'greater than or equal to',
  operatorLessOrEqual: 'less than or equal to',
  allowBlank: 'Ignore blank cells',
  errorStyle: 'When the value is not valid',
  errorStop: 'Refuse it',
  errorWarning: 'Warn',
  errorInformation: 'Inform',
  errorMessage: 'Error message',
  promptMessage: 'Input message',
  saveValidation: 'Apply to the selection',
  comments: 'Comments',
  commentOn: 'Comment on',
  commentPlaceholder: 'Write a comment',
  saveComment: 'Save comment',
  noComments: 'No comments on this sheet',
  reply: 'Reply',
  replyPlaceholder: 'Write a reply',
  resolve: 'Resolve',
  reopen: 'Reopen',
  resolved: 'Resolved',
  removeReply: 'Remove reply',
  pivotTables: 'Pivot tables',
  noPivotTables: 'No pivot tables on this sheet',
  pivotLayout: 'Layout',
  pivotLayoutCompact: 'Compact',
  pivotLayoutOutline: 'Outline',
  pivotLayoutTabular: 'Tabular',
  pivotSubtotals: 'Subtotals',
  pivotSubtotalsTop: 'At the top of each group',
  pivotSubtotalsBottom: 'At the bottom of each group',
  pivotSubtotalsNone: 'None',
  pivotRepeatLabels: 'Repeat item labels',
  pivotValuesAxis: 'Values',
  pivotValuesInColumns: 'In columns',
  pivotValuesInRows: 'In rows',
  pivotRefresh: 'Refresh',
  pivotRefreshAll: 'Refresh all',
  pivotNew: 'New from the selection',
  pivotSelectSource: 'Select a range with a header row to summarise',
  pivotSource: 'Source',
  pivotAnchor: 'Starts at cell',
  pivotField: 'Column',
  pivotRole: 'Place',
  pivotFunction: 'Summarise by',
  pivotRoleNone: 'Not used',
  pivotRoleRows: 'Rows',
  pivotRoleColumns: 'Columns',
  pivotRoleValues: 'Values',
  pivotRoleFilters: 'Filters',
  pivotSum: 'Sum',
  pivotCount: 'Count',
  pivotAverage: 'Average',
  pivotMax: 'Max',
  pivotMin: 'Min',
  pivotProduct: 'Product',
  pivotCountNumbers: 'Count numbers',
  pivotStdDev: 'Standard deviation',
  pivotStdDevP: 'Standard deviation (population)',
  pivotVar: 'Variance',
  pivotVarP: 'Variance (population)',
  pivotRowTotals: 'Grand total row',
  pivotColumnTotals: 'Grand total column',
  pivotBadAnchor: 'Write the starting cell as A1',
  pivotCreate: 'Create pivot table',
  pivotApply: 'Apply',
  definedNames: 'Names',
  noNames: 'The workbook defines no names',
  name: 'Name',
  nameRefersTo: 'Refers to',
  nameScope: 'Scope',
  wholeWorkbook: 'Workbook',
  addName: 'Define name',
  invalidName: 'A name starts with a letter and holds letters, digits, dots and underscores; it cannot look like a cell',
  tooLargeToEdit: (limit) => `The workbook would hold more than ${limit.toLocaleString('en-US')} cells with content, the most that can be edited here`,
  engineFailed: 'The spreadsheet stopped on an internal error and the last change was not kept. Open the workbook again to go on editing.',
  charts: 'Charts',
  chartLabel: 'Chart',
  insertChart: 'Insert chart',
  chartType: 'Type',
  chartTitle: 'Title',
  chartLegend: 'Legend',
  chartStacked: 'Stacked',
  chartUseSelection: 'Use the selection as data',
  removeChart: 'Remove chart',
  noCharts: 'No charts on this sheet',
  chartNothingToPlot: 'The selection holds no numbers to plot',
  chartFromFile: 'This chart came from the file: it can be moved, resized or removed',
  resizeChart: 'Resize chart',
  chartColumn: 'Column',
  chartBar: 'Bar',
  chartLine: 'Line',
  chartArea: 'Area',
  chartPie: 'Pie',
  chartDoughnut: 'Doughnut',
  chartScatter: 'Scatter',
  functions: 'Functions',
  resizeColumn: 'Resize column; double click fits it',
  resizeRow: 'Resize row; double click fits it',
  fillHandle: 'Drag to fill',
  paintFormat: 'Paint format',
  rowMenu: 'Row actions',
  columnMenu: 'Column actions',
  cellMenu: 'Cell actions',
  insertRowsAbove: (count) => (count === 1 ? 'Insert 1 row above' : `Insert ${count} rows above`),
  insertRowsBelow: (count) => (count === 1 ? 'Insert 1 row below' : `Insert ${count} rows below`),
  insertColumnsLeft: (count) => (count === 1 ? 'Insert 1 column left' : `Insert ${count} columns left`),
  insertColumnsRight: (count) => (count === 1 ? 'Insert 1 column right' : `Insert ${count} columns right`),
  deleteRows: (count) => (count === 1 ? 'Delete row' : `Delete ${count} rows`),
  deleteColumns: (count) => (count === 1 ? 'Delete column' : `Delete ${count} columns`),
  clearRows: (count) => (count === 1 ? 'Clear row' : `Clear ${count} rows`),
  clearColumns: (count) => (count === 1 ? 'Clear column' : `Clear ${count} columns`),
  hideRows: (count) => (count === 1 ? 'Hide row' : `Hide ${count} rows`),
  hideColumns: (count) => (count === 1 ? 'Hide column' : `Hide ${count} columns`),
  showRows: 'Show hidden rows',
  showColumns: 'Show hidden columns',
  resizeRows: (count) => (count === 1 ? 'Resize row' : `Resize ${count} rows`),
  resizeColumns: (count) => (count === 1 ? 'Resize column' : `Resize ${count} columns`),
  moveRowsUp: (count) => (count === 1 ? 'Move row up' : `Move ${count} rows up`),
  moveRowsDown: (count) => (count === 1 ? 'Move row down' : `Move ${count} rows down`),
  moveColumnsLeft: (count) => (count === 1 ? 'Move column left' : `Move ${count} columns left`),
  moveColumnsRight: (count) => (count === 1 ? 'Move column right' : `Move ${count} columns right`),
  freezeToRow: (row) => (row === 1 ? 'Freeze 1 row' : `Freeze up to row ${row}`),
  freezeToColumn: (column) => (column === 'A' ? 'Freeze 1 column' : `Freeze up to column ${column}`),
  unfreezeRows: 'Unfreeze rows',
  unfreezeColumns: 'Unfreeze columns',
  sortSheetAscending: (column) => `Sort sheet by column ${column}, A to Z`,
  sortSheetDescending: (column) => `Sort sheet by column ${column}, Z to A`,
  rowHeightPixels: 'Row height in pixels',
  columnWidthPixels: 'Column width in pixels',
  fitToData: 'Fit to data',
  showHiddenRows: 'Show hidden rows',
  showHiddenColumns: 'Show hidden columns',
  cut: ENGLISH_CONTEXT_MENU_LABELS.cut,
  copy: ENGLISH_CONTEXT_MENU_LABELS.copy,
  paste: ENGLISH_CONTEXT_MENU_LABELS.paste,
  pasteValuesOnly: 'Paste values only',
  pasteFormatsOnly: 'Paste formats only',
  pasteUnavailable: ENGLISH_CONTEXT_MENU_LABELS.pasteUnavailable,
  deleteKey: ENGLISH_CONTEXT_MENU_LABELS.deleteKey,
  pasteFormatsUnavailable: 'Copy cells of this workbook first',
  selectAll: ENGLISH_CONTEXT_MENU_LABELS.selectAll,
  clearContents: 'Clear contents',
  clearFormatting: 'Clear formatting',
  sortRangeAscending: 'Sort range A to Z',
  sortRangeDescending: 'Sort range Z to A',
  createFilter: 'Create a filter',
  removeFilter: 'Remove the filter',
  insertComment: 'Insert comment',
  defineNamedRange: 'Define named range',
  sheetMenu: 'Sheet actions',
  renameSheetEntry: ENGLISH_CONTEXT_MENU_LABELS.rename,
  insertSheet: 'Insert sheet',
  duplicateSheet: ENGLISH_CONTEXT_MENU_LABELS.duplicate,
  deleteSheet: ENGLISH_CONTEXT_MENU_LABELS.delete,
  moveSheetLeft: 'Move left',
  moveSheetRight: 'Move right',
  hideSheet: 'Hide sheet',
  unhideSheet: 'Unhide sheet',
  tabColour: 'Tab colour',
  noTabColour: 'No colour',
  tabColours: {
    '#D93025': 'Red',
    '#F29900': 'Orange',
    '#F9CB00': 'Yellow',
    '#1E8E3E': 'Green',
    '#12B5CB': 'Cyan',
    '#1A73E8': 'Blue',
    '#9334E6': 'Purple',
    '#80868B': 'Grey',
  },
  copyOfSheet: (name, number) => `Copy of ${name}${number > 2 ? ` (${number - 1})` : ''}`,
  chartMenu: 'Chart actions',
  editChart: 'Edit chart',
  deleteChart: 'Delete chart',
};

export const ITALIAN_SHEET_GRID_LABELS: SheetGridLabels = {
  toolbar: 'Formattazione',
  undo: 'Annulla',
  redo: 'Ripeti',
  grid: 'Foglio',
  sheets: 'Fogli',
  cellName: 'Cella',
  formula: 'Contenuto',
  bold: 'Grassetto',
  italic: 'Corsivo',
  underline: 'Sottolineato',
  strike: 'Barrato',
  fontColour: 'Colore del testo',
  fill: 'Colore di riempimento',
  alignLeft: 'Allinea a sinistra',
  alignCenter: 'Centra',
  alignRight: 'Allinea a destra',
  wrap: 'Testo a capo',
  numberFormat: 'Formato numero',
  formatGeneral: 'Generale',
  formatNumber: 'Numero',
  formatPercent: 'Percentuale',
  formatDate: 'Data',
  formatCurrency: 'Valuta',
  merge: 'Unisci celle',
  unmerge: 'Separa celle',
  insertRow: 'Inserisci riga sopra',
  deleteRow: 'Elimina riga',
  insertColumn: 'Inserisci colonna a sinistra',
  deleteColumn: 'Elimina colonna',
  clear: 'Cancella',
  addSheet: 'Aggiungi foglio',
  removeSheet: 'Elimina foglio',
  renameSheet: 'Nome del foglio',
  newSheetName: (number) => `Foglio${number}`,
  invalidValue: 'Questo valore non è accettato',
  invalidFormula: (position, reason) => `Formula non valida al carattere ${position}: ${reason}`,
  formulaErrors: {
    'the formula is too long': 'la formula è troppo lunga',
    'unexpected text after the formula': 'testo inatteso dopo la formula',
    'a text is not closed': 'un testo non è chiuso',
    'a sheet name is not closed': 'il nome di un foglio non è chiuso',
    'a quoted sheet name must be followed by !': 'il nome di un foglio tra apici deve essere seguito da !',
    'unknown error value': 'valore di errore sconosciuto',
    'a number cannot be followed by letters': 'un numero non può essere seguito da lettere',
    'invalid number': 'numero non valido',
    'unexpected character': 'carattere inatteso',
    'the formula is nested too deeply': 'la formula ha troppi livelli annidati',
    'the formula ends too early': 'la formula finisce troppo presto',
    'a parenthesis is not closed': 'una parentesi non è chiusa',
    'a sheet name must be followed by a cell': 'il nome di un foglio deve essere seguito da una cella',
    'expected a value': 'manca un valore',
    'an array holds only constants': 'una matrice contiene solo costanti',
    'an array is not closed': 'una matrice non è chiusa',
    'the rows of an array differ in length': 'le righe di una matrice hanno lunghezze diverse',
    'expected arguments': 'mancano gli argomenti',
    'expected , or ) in the arguments': 'manca un separatore o una ) tra gli argomenti',
    'a range must end with a cell': 'un intervallo deve finire con una cella',
    'not a range of cells': 'non è un intervallo di celle',
    'not a cell': 'non è una cella',
  },
  validationChoices: 'Mostra le scelte',
  validationClear: '(Vuoto)',
  sortAscending: 'Ordina dalla A alla Z',
  sortDescending: 'Ordina dalla Z alla A',
  filter: 'Filtro',
  filterColumn: 'Filtra colonna',
  filterSearch: 'Cerca',
  filterSelectAll: 'Seleziona tutto',
  filterBlank: '(Vuote)',
  apply: 'OK',
  cancel: 'Annulla',
  freeze: 'Blocca riquadri alla selezione',
  unfreeze: 'Sblocca riquadri',
  borders: 'Bordi',
  borderAll: 'Tutti i bordi',
  borderOutline: 'Bordi esterni',
  borderInside: 'Bordi interni',
  borderTop: 'Bordo superiore',
  borderBottom: 'Bordo inferiore',
  borderLeft: 'Bordo sinistro',
  borderRight: 'Bordo destro',
  borderNone: 'Nessun bordo',
  borderLine: 'Linea',
  borderColour: 'Colore del bordo',
  lineThin: 'Sottile',
  lineMedium: 'Media',
  lineThick: 'Spessa',
  lineDashed: 'Tratteggiata',
  lineDotted: 'Punteggiata',
  lineDouble: 'Doppia',
  conditionalFormats: 'Formattazione condizionale',
  validation: 'Convalida dati',
  close: 'Chiudi',
  remove: 'Rimuovi',
  addRule: 'Aggiungi regola',
  appliesTo: 'Si applica a',
  noRules: 'Nessuna regola in questo foglio',
  ruleKind: 'Formatta le celle che',
  ruleGreater: 'sono maggiori di',
  ruleLess: 'sono minori di',
  ruleBetween: 'sono comprese fra',
  ruleEqual: 'sono uguali a',
  ruleTextContains: 'contengono il testo',
  ruleDuplicates: 'sono duplicate',
  ruleTop: 'sono fra i primi',
  ruleBlanks: 'sono vuote',
  ruleColorScale: 'hanno una scala di colori',
  ruleDataBar: 'hanno una barra dei dati',
  ruleExpression: 'rendono vera una formula',
  value: 'Valore',
  secondValue: 'e',
  lowColour: 'Minimo',
  highColour: 'Massimo',
  ruleIncomplete: 'Completa i valori della regola',
  validationKind: 'Consenti',
  validationAny: 'Qualsiasi valore',
  validationList: 'Elenco',
  validationWhole: 'Numero intero',
  validationDecimal: 'Decimale',
  validationDate: 'Data',
  validationTextLength: 'Lunghezza testo',
  validationCustom: 'Formula personalizzata',
  validationItems: 'Voci, separate da punto e virgola',
  operator: 'Dati',
  operatorBetween: 'compreso fra',
  operatorNotBetween: 'non compreso fra',
  operatorEqual: 'uguale a',
  operatorNotEqual: 'diverso da',
  operatorGreater: 'maggiore di',
  operatorLess: 'minore di',
  operatorGreaterOrEqual: 'maggiore o uguale a',
  operatorLessOrEqual: 'minore o uguale a',
  allowBlank: 'Ignora celle vuote',
  errorStyle: 'Quando il valore non è valido',
  errorStop: 'Rifiutalo',
  errorWarning: 'Avvisa',
  errorInformation: 'Informa',
  errorMessage: 'Messaggio di errore',
  promptMessage: 'Messaggio di input',
  saveValidation: 'Applica alla selezione',
  comments: 'Commenti',
  commentOn: 'Commento su',
  commentPlaceholder: 'Scrivi un commento',
  saveComment: 'Salva commento',
  noComments: 'Nessun commento in questo foglio',
  reply: 'Rispondi',
  replyPlaceholder: 'Scrivi una risposta',
  resolve: 'Risolvi',
  reopen: 'Riapri',
  resolved: 'Risolto',
  removeReply: 'Elimina risposta',
  pivotTables: 'Tabelle pivot',
  noPivotTables: 'Nessuna tabella pivot in questo foglio',
  pivotLayout: 'Layout',
  pivotLayoutCompact: 'Compatto',
  pivotLayoutOutline: 'Struttura',
  pivotLayoutTabular: 'Tabulare',
  pivotSubtotals: 'Subtotali',
  pivotSubtotalsTop: 'In cima a ogni gruppo',
  pivotSubtotalsBottom: 'In fondo a ogni gruppo',
  pivotSubtotalsNone: 'Nessuno',
  pivotRepeatLabels: 'Ripeti le etichette',
  pivotValuesAxis: 'Valori',
  pivotValuesInColumns: 'In colonna',
  pivotValuesInRows: 'In riga',
  pivotRefresh: 'Aggiorna',
  pivotRefreshAll: 'Aggiorna tutte',
  pivotNew: 'Nuova dalla selezione',
  pivotSelectSource: 'Seleziona un intervallo con una riga di intestazione da riepilogare',
  pivotSource: 'Origine',
  pivotAnchor: 'Inizia dalla cella',
  pivotField: 'Colonna',
  pivotRole: 'Posizione',
  pivotFunction: 'Riepiloga per',
  pivotRoleNone: 'Non usato',
  pivotRoleRows: 'Righe',
  pivotRoleColumns: 'Colonne',
  pivotRoleValues: 'Valori',
  pivotRoleFilters: 'Filtri',
  pivotSum: 'Somma',
  pivotCount: 'Conteggio',
  pivotAverage: 'Media',
  pivotMax: 'Massimo',
  pivotMin: 'Minimo',
  pivotProduct: 'Prodotto',
  pivotCountNumbers: 'Conta numeri',
  pivotStdDev: 'Deviazione standard',
  pivotStdDevP: 'Deviazione standard (popolazione)',
  pivotVar: 'Varianza',
  pivotVarP: 'Varianza (popolazione)',
  pivotRowTotals: 'Riga del totale complessivo',
  pivotColumnTotals: 'Colonna del totale complessivo',
  pivotBadAnchor: 'Scrivi la cella di partenza come A1',
  pivotCreate: 'Crea tabella pivot',
  pivotApply: 'Applica',
  definedNames: 'Nomi',
  noNames: 'La cartella non definisce nomi',
  name: 'Nome',
  nameRefersTo: 'Riferito a',
  nameScope: 'Ambito',
  wholeWorkbook: 'Cartella di lavoro',
  addName: 'Definisci nome',
  invalidName: 'Un nome inizia con una lettera e contiene lettere, cifre, punti e trattini bassi; non può sembrare una cella',
  tooLargeToEdit: (limit) => `La cartella supererebbe ${limit.toLocaleString('it-IT')} celle con contenuto, il massimo modificabile qui`,
  engineFailed: "Il foglio si è fermato per un errore interno e l'ultima modifica non è stata tenuta. Riapri la cartella per continuare a modificarla.",
  charts: 'Grafici',
  chartLabel: 'Grafico',
  insertChart: 'Inserisci grafico',
  chartType: 'Tipo',
  chartTitle: 'Titolo',
  chartLegend: 'Legenda',
  chartStacked: 'In pila',
  chartUseSelection: 'Usa la selezione come dati',
  removeChart: 'Rimuovi grafico',
  noCharts: 'Nessun grafico in questo foglio',
  chartNothingToPlot: 'La selezione non contiene numeri da rappresentare',
  chartFromFile: 'Questo grafico viene dal file: si può spostare, ridimensionare o rimuovere',
  resizeChart: 'Ridimensiona grafico',
  chartColumn: 'Istogramma',
  chartBar: 'Barre',
  chartLine: 'Linee',
  chartArea: 'Area',
  chartPie: 'Torta',
  chartDoughnut: 'Anello',
  chartScatter: 'Dispersione',
  functions: 'Funzioni',
  resizeColumn: 'Ridimensiona colonna; doppio clic per adattarla',
  resizeRow: 'Ridimensiona riga; doppio clic per adattarla',
  fillHandle: 'Trascina per riempire',
  paintFormat: 'Copia formato',
  rowMenu: 'Azioni sulle righe',
  columnMenu: 'Azioni sulle colonne',
  cellMenu: 'Azioni sulle celle',
  insertRowsAbove: (count) => (count === 1 ? 'Inserisci 1 riga sopra' : `Inserisci ${count} righe sopra`),
  insertRowsBelow: (count) => (count === 1 ? 'Inserisci 1 riga sotto' : `Inserisci ${count} righe sotto`),
  insertColumnsLeft: (count) => (count === 1 ? 'Inserisci 1 colonna a sinistra' : `Inserisci ${count} colonne a sinistra`),
  insertColumnsRight: (count) => (count === 1 ? 'Inserisci 1 colonna a destra' : `Inserisci ${count} colonne a destra`),
  deleteRows: (count) => (count === 1 ? 'Elimina riga' : `Elimina ${count} righe`),
  deleteColumns: (count) => (count === 1 ? 'Elimina colonna' : `Elimina ${count} colonne`),
  clearRows: (count) => (count === 1 ? 'Cancella riga' : `Cancella ${count} righe`),
  clearColumns: (count) => (count === 1 ? 'Cancella colonna' : `Cancella ${count} colonne`),
  hideRows: (count) => (count === 1 ? 'Nascondi riga' : `Nascondi ${count} righe`),
  hideColumns: (count) => (count === 1 ? 'Nascondi colonna' : `Nascondi ${count} colonne`),
  showRows: 'Mostra righe nascoste',
  showColumns: 'Mostra colonne nascoste',
  resizeRows: (count) => (count === 1 ? 'Ridimensiona riga' : `Ridimensiona ${count} righe`),
  resizeColumns: (count) => (count === 1 ? 'Ridimensiona colonna' : `Ridimensiona ${count} colonne`),
  moveRowsUp: (count) => (count === 1 ? 'Sposta riga su' : `Sposta ${count} righe su`),
  moveRowsDown: (count) => (count === 1 ? 'Sposta riga giù' : `Sposta ${count} righe giù`),
  moveColumnsLeft: (count) => (count === 1 ? 'Sposta colonna a sinistra' : `Sposta ${count} colonne a sinistra`),
  moveColumnsRight: (count) => (count === 1 ? 'Sposta colonna a destra' : `Sposta ${count} colonne a destra`),
  freezeToRow: (row) => (row === 1 ? 'Blocca 1 riga' : `Blocca fino alla riga ${row}`),
  freezeToColumn: (column) => (column === 'A' ? 'Blocca 1 colonna' : `Blocca fino alla colonna ${column}`),
  unfreezeRows: 'Sblocca righe',
  unfreezeColumns: 'Sblocca colonne',
  sortSheetAscending: (column) => `Ordina il foglio per la colonna ${column}, dalla A alla Z`,
  sortSheetDescending: (column) => `Ordina il foglio per la colonna ${column}, dalla Z alla A`,
  rowHeightPixels: 'Altezza della riga in pixel',
  columnWidthPixels: 'Larghezza della colonna in pixel',
  fitToData: 'Adatta ai dati',
  showHiddenRows: 'Mostra righe nascoste',
  showHiddenColumns: 'Mostra colonne nascoste',
  cut: ITALIAN_CONTEXT_MENU_LABELS.cut,
  copy: ITALIAN_CONTEXT_MENU_LABELS.copy,
  paste: ITALIAN_CONTEXT_MENU_LABELS.paste,
  pasteValuesOnly: 'Incolla solo i valori',
  pasteFormatsOnly: 'Incolla solo il formato',
  pasteUnavailable: ITALIAN_CONTEXT_MENU_LABELS.pasteUnavailable,
  deleteKey: ITALIAN_CONTEXT_MENU_LABELS.deleteKey,
  pasteFormatsUnavailable: 'Copia prima delle celle di questa cartella',
  selectAll: ITALIAN_CONTEXT_MENU_LABELS.selectAll,
  clearContents: 'Cancella i contenuti',
  clearFormatting: 'Cancella la formattazione',
  sortRangeAscending: "Ordina l'intervallo dalla A alla Z",
  sortRangeDescending: "Ordina l'intervallo dalla Z alla A",
  createFilter: 'Crea un filtro',
  removeFilter: 'Rimuovi il filtro',
  insertComment: 'Inserisci un commento',
  defineNamedRange: 'Definisci un intervallo denominato',
  sheetMenu: 'Azioni sul foglio',
  renameSheetEntry: ITALIAN_CONTEXT_MENU_LABELS.rename,
  insertSheet: 'Inserisci un foglio',
  duplicateSheet: ITALIAN_CONTEXT_MENU_LABELS.duplicate,
  deleteSheet: ITALIAN_CONTEXT_MENU_LABELS.delete,
  moveSheetLeft: 'Sposta a sinistra',
  moveSheetRight: 'Sposta a destra',
  hideSheet: 'Nascondi il foglio',
  unhideSheet: 'Mostra il foglio',
  tabColour: 'Colore della scheda',
  noTabColour: 'Nessun colore',
  tabColours: {
    '#D93025': 'Rosso',
    '#F29900': 'Arancione',
    '#F9CB00': 'Giallo',
    '#1E8E3E': 'Verde',
    '#12B5CB': 'Ciano',
    '#1A73E8': 'Blu',
    '#9334E6': 'Viola',
    '#80868B': 'Grigio',
  },
  copyOfSheet: (name, number) => `Copia di ${name}${number > 2 ? ` (${number - 1})` : ''}`,
  chartMenu: 'Azioni sul grafico',
  editChart: 'Modifica il grafico',
  deleteChart: 'Elimina il grafico',
};
