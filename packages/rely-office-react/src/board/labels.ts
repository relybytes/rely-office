// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import type { BoardPaletteColor, BoardShapeGeometry } from '../model.js';
import { ENGLISH_CONTEXT_MENU_LABELS, ITALIAN_CONTEXT_MENU_LABELS } from '../menu/labels.js';
import type { BoardAlignment, BoardDistribution } from './board-arrange.js';

/** The reactions anybody in a room can send. */
export type BoardReaction = 'like' | 'heart' | 'laugh' | 'party' | 'doubt' | 'applause';

export const BOARD_REACTIONS: readonly BoardReaction[] = ['like', 'heart', 'laugh', 'party', 'doubt', 'applause'];

/** The emoji the quick insert offers as stickers, by name. */
export const BOARD_EMOJI = {
  thumbsUp: '👍',
  thumbsDown: '👎',
  heart: '❤️',
  star: '⭐',
  fire: '🔥',
  idea: '💡',
  check: '✅',
  cross: '❌',
  warning: '⚠️',
  question: '❓',
  exclamation: '❗',
  rocket: '🚀',
  target: '🎯',
  party: '🎉',
  smile: '😀',
  laugh: '😂',
  thinking: '🤔',
  eyes: '👀',
  clap: '👏',
  hundred: '💯',
  pin: '📌',
  calendar: '📅',
  flag: '🚩',
  lock: '🔒',
} as const;

export type BoardEmojiName = keyof typeof BOARD_EMOJI;

/** The words of the whiteboard editor; a host passes its own language. */
export interface WhiteboardEditorLabels {
  toolbar: string;
  tools: {
    select: string;
    hand: string;
    note: string;
    shape: string;
    text: string;
    connector: string;
    pen: string;
    eraser: string;
    image: string;
    frame: string;
  };
  colors: Record<BoardPaletteColor, string>;
  geometries: Record<BoardShapeGeometry, string>;
  noFill: string;
  undo: string;
  redo: string;
  zoomIn: string;
  zoomOut: string;
  zoom: string;
  fitView: string;
  /** The zoom menu's entry that fits the selection in the view (Shift+2). */
  zoomToSelection: string;
  background: string;
  backgrounds: { dots: string; squares: string; plain: string };
  color: string;
  fill: string;
  stroke: string;
  /** The menu of a line's style: solid, dashed or dotted. */
  strokeStyle: string;
  strokeStyles: { solid: string; dashed: string; dotted: string };
  strokeWidth: string;
  fontSize: string;
  fontFamily: string;
  fontFamilies: { sans: string; serif: string; mono: string };
  bold: string;
  italic: string;
  alignLeft: string;
  alignCenter: string;
  alignRight: string;
  route: string;
  routes: { straight: string; elbow: string; curved: string };
  startArrow: string;
  endArrow: string;
  /** Swaps a connector's ends, so its arrow points the other way. */
  reverse: string;
  /** The hint under the toolbar while the connector tool is on, with the route of the next connector. */
  connectorHint: (route: string) => string;
  label: string;
  title: string;
  altText: string;
  connect: string;
  duplicate: string;
  delete: string;
  bringToFront: string;
  sendToBack: string;
  contents: string;
  contentsEmpty: string;
  imageWithoutDescription: string;
  untitledFrame: string;
  shortcuts: string;
  close: string;
  readOnly: string;
  newerVersion: string;
  phoneBanner: string;
  emptyHint: string;
  objectLimit: string;
  textLimit: string;
  svgRefused: string;
  imageTypeRefused: string;
  imageUnreadable: string;
  imageLimit: string;
  deleteFrameTitle: string;
  deleteFrameOnly: string;
  deleteFrameAndContent: (count: number) => string;
  cancel: string;
  vote: string;
  startVote: string;
  endVote: string;
  voteScope: string;
  wholeBoard: string;
  votesPerPerson: string;
  votesLeft: (count: number) => string;
  noVotesLeft: string;
  endVoteConfirm: string;
  voteResults: string;
  voteEndedAutomatically: string;
  votes: (count: number) => string;
  timer: string;
  timerStart: string;
  timerPause: string;
  timerResume: string;
  timerReset: string;
  timerMinutes: string;
  timerSeconds: string;
  timeUp: string;
  sound: string;
  reactions: string;
  reactionNames: Record<BoardReaction, string>;
  shortcutList: [string, string][];
  canvas: string;
  /** The four sides of an object, for its connection dots. */
  sides: { top: string; right: string; bottom: string; left: string };
  /** A connection dot: a drag connects, a click adds the next object on that side. */
  connectionDot: (side: string) => string;
  /** The hint while a connector is drawn: what Ctrl and Alt do. */
  connectorModifiers: string;
  /** The menu of shapes next to the shape tool. */
  shapeMenu: string;
  /** The toggle that keeps the current tool after each object (Q). */
  lockTool: string;
  /** The hint while a tool is locked, with the tool's name. */
  toolLockedHint: (tool: string) => string;
  /** Over the canvas while files, text or a shape are dragged onto it. */
  dropHint: string;
  /** The quick insert palette (Ctrl+/). */
  quickInsert: string;
  quickInsertPlaceholder: string;
  quickInsertEmpty: string;
  /** A palette entry: a note of a colour, given the colour's name. */
  noteOf: (color: string) => string;
  /** A palette entry: an image from the computer. */
  imageFromComputer: string;
  /** The palette entry and the grid of emoji stickers. */
  emoji: string;
  emojiNames: Record<BoardEmojiName, string>;
  /** The toggle that snaps moved and resized objects to the grid as well as to the other objects. */
  snapToGrid: string;
  /** The group of alignment buttons, and each alignment. */
  align: string;
  alignments: Record<BoardAlignment, string>;
  /** Spreading three or more objects evenly. */
  distributions: Record<BoardDistribution, string>;
  bringForward: string;
  sendBackward: string;
  /** The context menu and its entries. */
  contextMenu: string;
  cut: string;
  copy: string;
  paste: string;
  pasteHere: string;
  /** Why Paste is off: nothing copied on this board and the browser does not let the page read the clipboard. */
  pasteUnavailable: (keys: string) => string;
  addNoteHere: string;
  /** The submenu of the empty canvas that inserts a shape, a text or a frame where it opened. */
  insertHere: string;
  selectAll: string;
  editText: string;
  editAltText: string;
  /** The floating toolbar of the selection. */
  selectionToolbar: string;
  /** A one-line hint per tool, under the toolbar. */
  toolHints: Record<BoardToolName, string>;
  /** The button that hides the tool hints for this viewer. */
  hideHints: string;
  /** The welcome on an empty board and its first actions. */
  welcomeTitle: string;
  addNote: string;
  /** What the live region says of a selected object: its kind, text, place in reading order. */
  announceObject: (kind: string, text: string, position: number, total: number) => string;
  /** The objects a selected object is connected to, by name. */
  connectedTo: (names: readonly string[]) => string;
  /** A selection of several objects. */
  announceMany: (count: number) => string;
  /** A connector, from what to what. */
  connectorBetween: (from: string, to: string) => string;
  /** A free end of a connector. */
  freeEnd: string;
  /** The preferences in the shortcuts dialog. */
  preferences: string;
  singleKeyShortcutsOption: string;
  connectorsInTabOrder: string;
  toolHintsOption: string;
  /** The names of keys in the shortcuts the context menu shows. */
  keys: { shift: string; enter: string; delete: string };
}

/** The tools of the whiteboard, by name. */
export type BoardToolName = keyof WhiteboardEditorLabels['tools'];

const SHORTCUTS_IT: [string, string][] = [
  ['V', 'Selezione'],
  ['H', 'Mano'],
  ['N', 'Nota'],
  ['S', 'Forma (l’ultima usata)'],
  ['R / O', 'Rettangolo, ellisse'],
  ['T', 'Testo'],
  ['C', 'Connettore (di nuovo: cambia il percorso)'],
  ['P', 'Penna'],
  ['E', 'Gomma'],
  ['I', 'Immagine'],
  ['F', 'Riquadro'],
  ['L', 'Collega i due oggetti selezionati'],
  ['Q', 'Blocca lo strumento: resta attivo dopo ogni oggetto'],
  ['Ctrl+/', 'Inserimento rapido'],
  ['Lettera o cifra', 'Con lo strumento Selezione e una nota, una forma o un testo selezionato: inizia a scrivere'],
  ['Ctrl+Frecce', 'Crea l’oggetto successivo, collegato, in quella direzione'],
  ['Alt+Frecce', 'Seleziona l’oggetto collegato in quella direzione'],
  ['Tab (scrivendo una nota)', 'Nota successiva a destra'],
  ['Ctrl+Invio (scrivendo)', 'Forma successiva, collegata'],
  ['Tab', 'Con una selezione: vai alla sua barra; di nuovo: oggetto successivo, in ordine di lettura'],
  ['Maiusc+Tab', 'Oggetto precedente; dalla barra della selezione: torna alla lavagna'],
  ['Invio / F2', 'Modifica il testo'],
  ['Esc', 'Esci dalla modifica, dalla selezione o dallo strumento; annulla la freccia in corso'],
  ['Frecce', 'Sposta di 1 (con Maiusc di 10)'],
  ['Canc', 'Elimina'],
  ['Ctrl+D', 'Duplica'],
  ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copia, taglia, incolla'],
  ['Ctrl+Z', 'Annulla'],
  ['Ctrl+Y / Ctrl+Maiusc+Z', 'Ripeti'],
  ['Ctrl+A', 'Seleziona tutto'],
  ['Ctrl+S', 'Salva, quando l’applicazione lo prevede'],
  ['+ / -', 'Ingrandisci, riduci'],
  ['Maiusc+1', 'Adatta alla vista'],
  ['Maiusc+2', 'Zoom sulla selezione'],
  ['Spazio + trascina', 'Sposta la vista'],
  ['Alt + trascina', 'Duplica la selezione e sposta la copia'],
  ['Alt (trascinando)', 'Senza aggancio alle guide'],
  ['Maiusc (ridimensionando)', 'Mantieni le proporzioni'],
  ['Maiusc (ruotando)', 'Ruota a scatti di 15°'],
  ['Ctrl+Maiusc+Frecce', 'Allinea a sinistra, a destra, in alto, in basso'],
  ['Ctrl+] / Ctrl+[', 'Porta avanti, porta indietro'],
  ['Ctrl+Maiusc+] / Ctrl+Maiusc+[', 'Porta in primo piano, porta sullo sfondo'],
  ['Maiusc+F10 / Menu', 'Menu contestuale'],
  ['Alt+F10', 'Vai alla barra della selezione (frecce per i comandi, Esc per tornare alla lavagna)'],
  ['Alt+Frecce (su un connettore)', 'Seleziona l’oggetto all’inizio o alla fine'],
  ['?', 'Scorciatoie da tastiera'],
];

const SHORTCUTS_EN: [string, string][] = [
  ['V', 'Select'],
  ['H', 'Hand'],
  ['N', 'Note'],
  ['S', 'Shape (the last one used)'],
  ['R / O', 'Rectangle, ellipse'],
  ['T', 'Text'],
  ['C', 'Connector (again: change the route)'],
  ['P', 'Pen'],
  ['E', 'Eraser'],
  ['I', 'Image'],
  ['F', 'Frame'],
  ['L', 'Connect the two selected objects'],
  ['Q', 'Lock the tool: it stays on after each object'],
  ['Ctrl+/', 'Quick insert'],
  ['Letter or digit', 'With the select tool and a note, a shape or a text selected: start typing'],
  ['Ctrl+Arrows', 'Add the next object, connected, in that direction'],
  ['Alt+Arrows', 'Select the connected object in that direction'],
  ['Tab (typing in a note)', 'Next note to the right'],
  ['Ctrl+Enter (typing)', 'Next shape, connected'],
  ['Tab', 'With a selection: go to its toolbar; again: next object, in reading order'],
  ['Shift+Tab', 'Previous object; from the selection toolbar: back to the whiteboard'],
  ['Enter / F2', 'Edit the text'],
  ['Esc', 'Leave editing, the selection or the tool; drop the connector being drawn'],
  ['Arrows', 'Move by 1 (10 with Shift)'],
  ['Delete', 'Delete'],
  ['Ctrl+D', 'Duplicate'],
  ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copy, cut, paste'],
  ['Ctrl+Z', 'Undo'],
  ['Ctrl+Y / Ctrl+Shift+Z', 'Redo'],
  ['Ctrl+A', 'Select all'],
  ['Ctrl+S', 'Save, when the application offers it'],
  ['+ / -', 'Zoom in, zoom out'],
  ['Shift+1', 'Fit to view'],
  ['Shift+2', 'Zoom to selection'],
  ['Space + drag', 'Move the view'],
  ['Alt + drag', 'Duplicate the selection and move the copy'],
  ['Alt (while dragging)', 'No snapping to guides'],
  ['Shift (while resizing)', 'Keep the proportions'],
  ['Shift (while rotating)', 'Rotate in steps of 15°'],
  ['Ctrl+Shift+Arrows', 'Align left, right, top, bottom'],
  ['Ctrl+] / Ctrl+[', 'Bring forward, send backward'],
  ['Ctrl+Shift+] / Ctrl+Shift+[', 'Bring to front, send to back'],
  ['Shift+F10 / Menu', 'Context menu'],
  ['Alt+F10', 'Go to the selection toolbar (arrows for its controls, Esc to go back to the whiteboard)'],
  ['Alt+Arrows (on a connector)', 'Select the object at its start or end'],
  ['?', 'Keyboard shortcuts'],
];

export const ITALIAN_WHITEBOARD_EDITOR_LABELS: WhiteboardEditorLabels = {
  toolbar: 'Strumenti della lavagna',
  tools: {
    select: 'Selezione',
    hand: 'Mano',
    note: 'Nota',
    shape: 'Forma',
    text: 'Testo',
    connector: 'Connettore',
    pen: 'Penna',
    eraser: 'Gomma',
    image: 'Immagine',
    frame: 'Riquadro',
  },
  colors: {
    yellow: 'Giallo',
    orange: 'Arancione',
    pink: 'Rosa',
    purple: 'Viola',
    blue: 'Blu',
    lightBlue: 'Azzurro',
    green: 'Verde',
    gray: 'Grigio',
    black: 'Nero',
  },
  geometries: {
    rectangle: 'Rettangolo',
    roundedRectangle: 'Rettangolo arrotondato',
    ellipse: 'Ellisse',
    diamond: 'Rombo',
    triangle: 'Triangolo',
  },
  noFill: 'Nessun riempimento',
  undo: 'Annulla',
  redo: 'Ripeti',
  zoomIn: 'Ingrandisci',
  zoomOut: 'Riduci',
  zoom: 'Zoom',
  fitView: 'Adatta alla vista',
  zoomToSelection: 'Zoom sulla selezione',
  background: 'Sfondo',
  backgrounds: { dots: 'Puntini', squares: 'Quadretti', plain: 'Liscio' },
  color: 'Colore',
  fill: 'Riempimento',
  stroke: 'Bordo',
  strokeStyle: 'Stile del bordo',
  strokeStyles: { solid: 'Continuo', dashed: 'Tratteggiato', dotted: 'Puntinato' },
  strokeWidth: 'Spessore',
  fontSize: 'Dimensione del testo',
  fontFamily: 'Carattere',
  fontFamilies: { sans: 'Senza grazie', serif: 'Con grazie', mono: 'Monospazio' },
  bold: 'Grassetto',
  italic: 'Corsivo',
  alignLeft: 'Allinea a sinistra',
  alignCenter: 'Centra',
  alignRight: 'Allinea a destra',
  route: 'Percorso',
  routes: { straight: 'Dritto', elbow: 'A gomito', curved: 'Curvo' },
  startArrow: 'Freccia all’inizio',
  endArrow: 'Freccia alla fine',
  reverse: 'Inverti direzione',
  connectorHint: (route) => `Trascina da un oggetto all’altro, oppure fai clic sul primo e poi sul secondo · C cambia il percorso (${route}) · Esc per uscire`,
  label: 'Etichetta',
  title: 'Titolo',
  altText: 'Testo alternativo',
  connect: 'Collega',
  duplicate: 'Duplica',
  delete: 'Elimina',
  bringToFront: 'Porta in primo piano',
  sendToBack: 'Porta sullo sfondo',
  contents: 'Elenco contenuti',
  contentsEmpty: 'La lavagna è vuota',
  imageWithoutDescription: 'Immagine senza descrizione',
  untitledFrame: 'Riquadro senza titolo',
  shortcuts: 'Scorciatoie da tastiera',
  close: 'Chiudi',
  readOnly: 'Sola lettura',
  newerVersion: 'Questa lavagna è stata salvata da una versione più recente di Rely: ricarica la pagina.',
  phoneBanner: 'Per modificare la lavagna aprila da un computer o da un tablet.',
  emptyHint: 'Doppio clic per una nota · Ctrl+/ per inserire · ? per le scorciatoie',
  objectLimit: 'La lavagna ha raggiunto il limite di 1.000 elementi.',
  textLimit: 'Il testo ha raggiunto il limite di caratteri.',
  svgRefused: 'Le immagini SVG non sono supportate.',
  imageTypeRefused: 'Questo tipo di immagine non è supportato: usa PNG, JPEG, GIF o WebP.',
  imageUnreadable: 'Impossibile leggere l’immagine.',
  imageLimit: 'La lavagna ha raggiunto il limite di 20 MB di immagini.',
  deleteFrameTitle: 'Eliminare il riquadro?',
  deleteFrameOnly: 'Elimina solo il riquadro',
  deleteFrameAndContent: (count) => `Elimina il riquadro e il suo contenuto (${count} ${count === 1 ? 'elemento' : 'elementi'})`,
  cancel: 'Annulla',
  vote: 'Votazione',
  startVote: 'Avvia votazione',
  endVote: 'Termina votazione',
  voteScope: 'Ambito',
  wholeBoard: 'Tutta la lavagna',
  votesPerPerson: 'Voti per persona',
  votesLeft: (count) => (count === 1 ? 'Hai ancora 1 voto' : `Hai ancora ${count} voti`),
  noVotesLeft: 'Hai usato tutti i tuoi voti',
  endVoteConfirm: 'Terminare la votazione e mostrare i risultati a tutti?',
  voteResults: 'Risultati della votazione',
  voteEndedAutomatically: 'Votazione chiusa automaticamente: tutti hanno lasciato la lavagna.',
  votes: (count) => (count === 1 ? '1 voto' : `${count} voti`),
  timer: 'Timer',
  timerStart: 'Avvia',
  timerPause: 'Pausa',
  timerResume: 'Riprendi',
  timerReset: 'Azzera',
  timerMinutes: 'Minuti',
  timerSeconds: 'Secondi',
  timeUp: 'Tempo scaduto',
  sound: 'Suono',
  reactions: 'Reazioni',
  reactionNames: {
    like: 'Mi piace',
    heart: 'Cuore',
    laugh: 'Risata',
    party: 'Festa',
    doubt: 'Dubbio',
    applause: 'Applauso',
  },
  shortcutList: SHORTCUTS_IT,
  canvas: 'Lavagna',
  sides: { top: 'sopra', right: 'a destra', bottom: 'sotto', left: 'a sinistra' },
  connectionDot: (side) => `Trascina per collegare, fai clic per aggiungere ${side}`,
  connectorModifiers: 'Ctrl per non agganciare · Alt per fissare il lato',
  shapeMenu: 'Scegli la forma',
  lockTool: 'Blocca lo strumento (Q)',
  toolLockedHint: (tool) => `${tool} bloccato: resta attivo dopo ogni oggetto · Esc per sbloccare`,
  dropHint: 'Rilascia per inserire',
  quickInsert: 'Inserimento rapido',
  quickInsertPlaceholder: 'Cosa vuoi inserire? Nota, rombo, riquadro…',
  quickInsertEmpty: 'Nessun risultato',
  noteOf: (color) => `Nota ${color.toLowerCase()}`,
  imageFromComputer: 'Immagine dal computer',
  emoji: 'Emoji e adesivi',
  emojiNames: {
    thumbsUp: 'Pollice in su',
    thumbsDown: 'Pollice in giù',
    heart: 'Cuore',
    star: 'Stella',
    fire: 'Fuoco',
    idea: 'Idea',
    check: 'Fatto',
    cross: 'No',
    warning: 'Attenzione',
    question: 'Domanda',
    exclamation: 'Importante',
    rocket: 'Razzo',
    target: 'Obiettivo',
    party: 'Festa',
    smile: 'Sorriso',
    laugh: 'Risata',
    thinking: 'Dubbio',
    eyes: 'Occhi',
    clap: 'Applauso',
    hundred: 'Cento',
    pin: 'Puntina',
    calendar: 'Calendario',
    flag: 'Bandiera',
    lock: 'Lucchetto',
  },
  snapToGrid: 'Aggancia alla griglia',
  align: 'Allinea',
  alignments: {
    left: 'Allinea gli oggetti a sinistra',
    center: 'Centra gli oggetti in orizzontale',
    right: 'Allinea gli oggetti a destra',
    top: 'Allinea gli oggetti in alto',
    middle: 'Centra gli oggetti in verticale',
    bottom: 'Allinea gli oggetti in basso',
  },
  distributions: { horizontal: 'Distribuisci in orizzontale', vertical: 'Distribuisci in verticale' },
  bringForward: 'Porta avanti',
  sendBackward: 'Porta indietro',
  contextMenu: 'Menu contestuale',
  cut: 'Taglia',
  copy: 'Copia',
  paste: 'Incolla',
  pasteHere: 'Incolla qui',
  pasteUnavailable: ITALIAN_CONTEXT_MENU_LABELS.pasteUnavailable,
  addNoteHere: 'Aggiungi una nota qui',
  insertHere: 'Inserisci qui',
  selectAll: 'Seleziona tutto',
  editText: 'Modifica il testo',
  editAltText: 'Modifica il testo alternativo',
  selectionToolbar: 'Proprietà della selezione',
  toolHints: {
    select: 'Clic per selezionare, trascina per spostare · Alt+trascina duplica · Maiusc mantiene le proporzioni',
    hand: 'Trascina per spostare la vista · Ctrl+rotellina per lo zoom',
    note: 'Clic per una nota, trascina per dimensionarla',
    shape: 'Clic per una forma, trascina per dimensionarla · R rettangolo, O ellisse',
    text: 'Clic per un testo, trascina per la larghezza del riquadro',
    connector: 'Trascina da un oggetto all’altro, oppure fai clic sul primo e poi sul secondo',
    pen: 'Trascina per disegnare a mano libera',
    eraser: 'Trascina sui tratti a mano libera per cancellarli',
    image: 'Scegli un’immagine dal computer o trascinala sulla lavagna',
    frame: 'Trascina per un riquadro: prende gli oggetti che racchiude',
  },
  hideHints: 'Nascondi i suggerimenti',
  welcomeTitle: 'La lavagna è vuota',
  addNote: 'Aggiungi una nota',
  announceObject: (kind, text, position, total) => `${kind}${text ? `: ${text}` : ''}, ${position} di ${total}`,
  connectedTo: (names) => `collegato a: ${names.join(', ')}`,
  announceMany: (count) => `${count} oggetti selezionati`,
  connectorBetween: (from, to) => `da ${from} a ${to}`,
  freeEnd: 'punto libero',
  preferences: 'Preferenze',
  singleKeyShortcutsOption: 'Scorciatoie a un solo tasto (V, N, ?, +, -, Maiusc+1) e scrittura diretta sulla selezione',
  connectorsInTabOrder: 'Includi i connettori nella navigazione con Tab',
  toolHintsOption: 'Suggerimenti sotto la barra degli strumenti',
  keys: { shift: 'Maiusc', enter: 'Invio', delete: 'Canc' },
};

export const ENGLISH_WHITEBOARD_EDITOR_LABELS: WhiteboardEditorLabels = {
  toolbar: 'Whiteboard tools',
  tools: {
    select: 'Select',
    hand: 'Hand',
    note: 'Note',
    shape: 'Shape',
    text: 'Text',
    connector: 'Connector',
    pen: 'Pen',
    eraser: 'Eraser',
    image: 'Image',
    frame: 'Frame',
  },
  colors: {
    yellow: 'Yellow',
    orange: 'Orange',
    pink: 'Pink',
    purple: 'Purple',
    blue: 'Blue',
    lightBlue: 'Light blue',
    green: 'Green',
    gray: 'Grey',
    black: 'Black',
  },
  geometries: {
    rectangle: 'Rectangle',
    roundedRectangle: 'Rounded rectangle',
    ellipse: 'Ellipse',
    diamond: 'Diamond',
    triangle: 'Triangle',
  },
  noFill: 'No fill',
  undo: 'Undo',
  redo: 'Redo',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  zoom: 'Zoom',
  fitView: 'Fit to view',
  zoomToSelection: 'Zoom to selection',
  background: 'Background',
  backgrounds: { dots: 'Dots', squares: 'Squares', plain: 'Plain' },
  color: 'Colour',
  fill: 'Fill',
  stroke: 'Outline',
  strokeStyle: 'Outline style',
  strokeStyles: { solid: 'Solid', dashed: 'Dashed', dotted: 'Dotted' },
  strokeWidth: 'Width',
  fontSize: 'Text size',
  fontFamily: 'Font',
  fontFamilies: { sans: 'Sans serif', serif: 'Serif', mono: 'Monospace' },
  bold: 'Bold',
  italic: 'Italic',
  alignLeft: 'Align left',
  alignCenter: 'Centre',
  alignRight: 'Align right',
  route: 'Route',
  routes: { straight: 'Straight', elbow: 'Elbow', curved: 'Curved' },
  startArrow: 'Arrow at the start',
  endArrow: 'Arrow at the end',
  reverse: 'Reverse direction',
  connectorHint: (route) => `Drag from one object to another, or click the first and then the second · C changes the route (${route}) · Esc to leave`,
  label: 'Label',
  title: 'Title',
  altText: 'Alternative text',
  connect: 'Connect',
  duplicate: 'Duplicate',
  delete: 'Delete',
  bringToFront: 'Bring to front',
  sendToBack: 'Send to back',
  contents: 'Contents',
  contentsEmpty: 'The whiteboard is empty',
  imageWithoutDescription: 'Image without a description',
  untitledFrame: 'Untitled frame',
  shortcuts: 'Keyboard shortcuts',
  close: 'Close',
  readOnly: 'Read only',
  newerVersion: 'This whiteboard was saved by a newer version of Rely: reload the page.',
  phoneBanner: 'To edit the whiteboard, open it on a computer or a tablet.',
  emptyHint: 'Double-click for a note · Ctrl+/ to insert · ? for the shortcuts',
  objectLimit: 'The whiteboard has reached the limit of 1,000 items.',
  textLimit: 'The text has reached its character limit.',
  svgRefused: 'SVG images are not supported.',
  imageTypeRefused: 'This type of image is not supported: use PNG, JPEG, GIF or WebP.',
  imageUnreadable: 'The image cannot be read.',
  imageLimit: 'The whiteboard has reached the limit of 20 MB of images.',
  deleteFrameTitle: 'Delete the frame?',
  deleteFrameOnly: 'Delete only the frame',
  deleteFrameAndContent: (count) => `Delete the frame and its content (${count} ${count === 1 ? 'item' : 'items'})`,
  cancel: 'Cancel',
  vote: 'Vote',
  startVote: 'Start a vote',
  endVote: 'End the vote',
  voteScope: 'Scope',
  wholeBoard: 'Whole whiteboard',
  votesPerPerson: 'Votes per person',
  votesLeft: (count) => (count === 1 ? 'You have 1 vote left' : `You have ${count} votes left`),
  noVotesLeft: 'You have used all your votes',
  endVoteConfirm: 'End the vote and show the results to everybody?',
  voteResults: 'Vote results',
  voteEndedAutomatically: 'Vote closed automatically: everybody left the whiteboard.',
  votes: (count) => (count === 1 ? '1 vote' : `${count} votes`),
  timer: 'Timer',
  timerStart: 'Start',
  timerPause: 'Pause',
  timerResume: 'Resume',
  timerReset: 'Reset',
  timerMinutes: 'Minutes',
  timerSeconds: 'Seconds',
  timeUp: 'Time is up',
  sound: 'Sound',
  reactions: 'Reactions',
  reactionNames: {
    like: 'Like',
    heart: 'Heart',
    laugh: 'Laugh',
    party: 'Party',
    doubt: 'Doubt',
    applause: 'Applause',
  },
  shortcutList: SHORTCUTS_EN,
  canvas: 'Whiteboard',
  sides: { top: 'above', right: 'to the right', bottom: 'below', left: 'to the left' },
  connectionDot: (side) => `Drag to connect, click to add ${side}`,
  connectorModifiers: 'Ctrl to leave unattached · Alt to fix the side',
  shapeMenu: 'Choose the shape',
  lockTool: 'Lock the tool (Q)',
  toolLockedHint: (tool) => `${tool} locked: it stays on after each object · Esc to unlock`,
  dropHint: 'Drop to insert',
  quickInsert: 'Quick insert',
  quickInsertPlaceholder: 'What do you want to insert? Note, diamond, frame…',
  quickInsertEmpty: 'No results',
  noteOf: (color) => `${color} note`,
  imageFromComputer: 'Image from the computer',
  emoji: 'Emoji and stickers',
  emojiNames: {
    thumbsUp: 'Thumbs up',
    thumbsDown: 'Thumbs down',
    heart: 'Heart',
    star: 'Star',
    fire: 'Fire',
    idea: 'Idea',
    check: 'Done',
    cross: 'No',
    warning: 'Warning',
    question: 'Question',
    exclamation: 'Important',
    rocket: 'Rocket',
    target: 'Target',
    party: 'Party',
    smile: 'Smile',
    laugh: 'Laugh',
    thinking: 'Thinking',
    eyes: 'Eyes',
    clap: 'Applause',
    hundred: 'Hundred',
    pin: 'Pin',
    calendar: 'Calendar',
    flag: 'Flag',
    lock: 'Lock',
  },
  snapToGrid: 'Snap to grid',
  align: 'Align',
  alignments: {
    left: 'Align objects left',
    center: 'Centre objects horizontally',
    right: 'Align objects right',
    top: 'Align objects top',
    middle: 'Centre objects vertically',
    bottom: 'Align objects bottom',
  },
  distributions: { horizontal: 'Distribute horizontally', vertical: 'Distribute vertically' },
  bringForward: 'Bring forward',
  sendBackward: 'Send backward',
  contextMenu: 'Context menu',
  cut: 'Cut',
  copy: 'Copy',
  paste: 'Paste',
  pasteHere: 'Paste here',
  pasteUnavailable: ENGLISH_CONTEXT_MENU_LABELS.pasteUnavailable,
  addNoteHere: 'Add a note here',
  insertHere: 'Insert here',
  selectAll: 'Select all',
  editText: 'Edit the text',
  editAltText: 'Edit the alternative text',
  selectionToolbar: 'Selection properties',
  toolHints: {
    select: 'Click to select, drag to move · Alt+drag duplicates · Shift keeps the proportions',
    hand: 'Drag to move the view · Ctrl+wheel to zoom',
    note: 'Click for a note, drag to size it',
    shape: 'Click for a shape, drag to size it · R rectangle, O ellipse',
    text: 'Click for a text, drag for the width of its box',
    connector: 'Drag from one object to another, or click the first and then the second',
    pen: 'Drag to draw freehand',
    eraser: 'Drag over freehand strokes to erase them',
    image: 'Choose an image from the computer or drag it onto the whiteboard',
    frame: 'Drag for a frame: it takes in the objects it surrounds',
  },
  hideHints: 'Hide the hints',
  welcomeTitle: 'The whiteboard is empty',
  addNote: 'Add a note',
  announceObject: (kind, text, position, total) => `${kind}${text ? `: ${text}` : ''}, ${position} of ${total}`,
  connectedTo: (names) => `connected to: ${names.join(', ')}`,
  announceMany: (count) => `${count} objects selected`,
  connectorBetween: (from, to) => `from ${from} to ${to}`,
  freeEnd: 'free point',
  preferences: 'Preferences',
  singleKeyShortcutsOption: 'Single-key shortcuts (V, N, ?, +, -, Shift+1) and typing straight into the selection',
  connectorsInTabOrder: 'Include connectors in Tab navigation',
  toolHintsOption: 'Hints under the toolbar',
  keys: { shift: 'Shift', enter: 'Enter', delete: 'Delete' },
};
