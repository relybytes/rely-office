// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

/**
 * The words every context menu shares, whatever the editor. Each editor keeps its own labels for
 * the actions only it has; these are the generic ones, so the same action reads the same
 * everywhere.
 */
export interface ContextMenuLabels {
  /** The name of a context menu when its editor gives none. */
  contextMenu: string;
  cut: string;
  copy: string;
  paste: string;
  /** Paste without formatting. */
  pastePlainText: string;
  /** Why Paste is off: nothing was copied here and the browser does not let the page read the clipboard. */
  pasteUnavailable: string;
  delete: string;
  duplicate: string;
  selectAll: string;
  undo: string;
  redo: string;
  rename: string;
}

export const ENGLISH_CONTEXT_MENU_LABELS: ContextMenuLabels = {
  contextMenu: 'Context menu',
  cut: 'Cut',
  copy: 'Copy',
  paste: 'Paste',
  pastePlainText: 'Paste as plain text',
  pasteUnavailable: 'Use Ctrl+V to paste: this browser does not let the page read the clipboard',
  delete: 'Delete',
  duplicate: 'Duplicate',
  selectAll: 'Select all',
  undo: 'Undo',
  redo: 'Redo',
  rename: 'Rename',
};

export const ITALIAN_CONTEXT_MENU_LABELS: ContextMenuLabels = {
  contextMenu: 'Menu contestuale',
  cut: 'Taglia',
  copy: 'Copia',
  paste: 'Incolla',
  pastePlainText: 'Incolla come testo normale',
  pasteUnavailable: 'Usa Ctrl+V per incollare: questo browser non permette alla pagina di leggere gli appunti',
  delete: 'Elimina',
  duplicate: 'Duplica',
  selectAll: 'Seleziona tutto',
  undo: 'Annulla',
  redo: 'Ripeti',
  rename: 'Rinomina',
};
