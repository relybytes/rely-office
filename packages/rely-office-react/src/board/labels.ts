// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import type { BoardPaletteColor, BoardShapeGeometry } from '../model.js';

/** The reactions anybody in a room can send. */
export type BoardReaction = 'like' | 'heart' | 'laugh' | 'party' | 'doubt' | 'applause';

export const BOARD_REACTIONS: readonly BoardReaction[] = ['like', 'heart', 'laugh', 'party', 'doubt', 'applause'];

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
}

const SHORTCUTS_IT: [string, string][] = [
  ['V', 'Selezione'],
  ['H', 'Mano'],
  ['N', 'Nota'],
  ['S', 'Forma'],
  ['T', 'Testo'],
  ['C', 'Connettore (di nuovo: cambia il percorso)'],
  ['P', 'Penna'],
  ['E', 'Gomma'],
  ['I', 'Immagine'],
  ['F', 'Riquadro'],
  ['L', 'Collega i due oggetti selezionati'],
  ['Tab / Maiusc+Tab', 'Oggetto successivo o precedente, in ordine di lettura'],
  ['Invio', 'Modifica il testo'],
  ['Esc', 'Esci dalla modifica, dalla selezione o dallo strumento; annulla la freccia in corso'],
  ['Frecce', 'Sposta di 1 (con Maiusc di 10)'],
  ['Canc', 'Elimina'],
  ['Ctrl+D', 'Duplica'],
  ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copia, taglia, incolla'],
  ['Ctrl+Z', 'Annulla'],
  ['Ctrl+Y / Ctrl+Maiusc+Z', 'Ripeti'],
  ['Ctrl+A', 'Seleziona tutto'],
  ['+ / -', 'Ingrandisci, riduci'],
  ['Maiusc+1', 'Adatta alla vista'],
  ['Maiusc+2', 'Zoom sulla selezione'],
  ['Spazio + trascina', 'Sposta la vista'],
  ['?', 'Scorciatoie da tastiera'],
];

const SHORTCUTS_EN: [string, string][] = [
  ['V', 'Select'],
  ['H', 'Hand'],
  ['N', 'Note'],
  ['S', 'Shape'],
  ['T', 'Text'],
  ['C', 'Connector (again: change the route)'],
  ['P', 'Pen'],
  ['E', 'Eraser'],
  ['I', 'Image'],
  ['F', 'Frame'],
  ['L', 'Connect the two selected objects'],
  ['Tab / Shift+Tab', 'Next or previous object, in reading order'],
  ['Enter', 'Edit the text'],
  ['Esc', 'Leave editing, the selection or the tool; drop the connector being drawn'],
  ['Arrows', 'Move by 1 (10 with Shift)'],
  ['Delete', 'Delete'],
  ['Ctrl+D', 'Duplicate'],
  ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copy, cut, paste'],
  ['Ctrl+Z', 'Undo'],
  ['Ctrl+Y / Ctrl+Shift+Z', 'Redo'],
  ['Ctrl+A', 'Select all'],
  ['+ / -', 'Zoom in, zoom out'],
  ['Shift+1', 'Fit to view'],
  ['Shift+2', 'Zoom to selection'],
  ['Space + drag', 'Move the view'],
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
  emptyHint: 'Fai doppio clic per aggiungere una nota',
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
  emptyHint: 'Double-click to add a note',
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
};
