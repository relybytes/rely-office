// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Paste from a context menu. A menu entry is no paste event: the page has to read the clipboard
// itself, which browsers allow only through the asynchronous Clipboard API (with a permission
// prompt in Chrome, partly in Firefox and Safari). An editor's own last copy needs none of it.

import { shortcutHint } from '../keyboard.js';
import type { ContextMenuItem } from './context-menu.js';
import type { ContextMenuLabels } from './labels.js';

/** What a menu's Paste reads from the system clipboard. */
export interface ClipboardContent {
  text: string;
  /** The HTML version, when the clipboard has one and the browser hands it over. */
  html?: string;
}

function clipboardApi(): Clipboard | undefined {
  try {
    if (typeof window !== 'undefined' && window.isSecureContext === false) return undefined;
    return globalThis.navigator?.clipboard;
  } catch {
    return undefined;
  }
}

/**
 * Put `text` on the system clipboard from a button or a menu entry, which no copy event comes
 * with. The browser's copy command runs first, synchronously, inside the click that asked for
 * it, and a listener of this function's own writes the text there (no permission needed); where
 * that command does not run, the asynchronous Clipboard API is tried. True when the copy command
 * wrote it, false when only the Clipboard API was left (which may still succeed, or be refused).
 */
export function writeClipboardText(text: string): boolean {
  let written = false;
  if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
    const listener = (event: ClipboardEvent) => {
      if (!event.clipboardData) return;
      event.clipboardData.setData('text/plain', text);
      event.preventDefault();
      // The copy is this one, not the one the focused editor would make.
      event.stopImmediatePropagation();
      written = true;
    };
    document.addEventListener('copy', listener, true);
    try {
      document.execCommand('copy');
    } catch {
      written = false;
    } finally {
      document.removeEventListener('copy', listener, true);
    }
  }
  if (!written) {
    const api = clipboardApi();
    if (typeof api?.writeText === 'function') void api.writeText(text).catch(() => undefined);
  }
  return written;
}

/** Whether the page may try to read the system clipboard (the browser may still ask, or refuse). */
export function canReadClipboard(): boolean {
  const api = clipboardApi();
  return typeof api?.read === 'function' || typeof api?.readText === 'function';
}

/**
 * The system clipboard's text (and HTML when `html` is asked and offered), or null when the
 * browser cannot read it or the user refuses. `navigator.clipboard.read` is tried first for the
 * HTML, `readText` for the text alone.
 */
export async function readClipboard(options: { html?: boolean } = {}): Promise<ClipboardContent | null> {
  const api = clipboardApi();
  if (!api) return null;
  if (options.html && typeof api.read === 'function') {
    try {
      const items = await api.read();
      let text = '';
      let html: string | undefined;
      for (const item of items) {
        if (html === undefined && item.types.includes('text/html')) html = await (await item.getType('text/html')).text();
        if (!text && item.types.includes('text/plain')) text = await (await item.getType('text/plain')).text();
      }
      if (text || html !== undefined) return html === undefined ? { text } : { text, html };
    } catch {
      // Refused or not supported for these types: the text alone may still be read.
    }
  }
  if (typeof api.readText !== 'function') return null;
  try {
    return { text: await api.readText() };
  } catch {
    return null;
  }
}

/**
 * The Paste entry of a context menu: on when the editor holds a copy of its own (`internal`) or
 * the browser may read the clipboard; otherwise off, with a hint pointing to Ctrl+V (Cmd+V on a
 * Mac).
 */
export function pasteMenuItem(
  labels: Pick<ContextMenuLabels, 'paste' | 'pasteUnavailable'>,
  options: { internal: boolean; run: () => void; id?: string; label?: string; shortcut?: string; separator?: boolean },
): ContextMenuItem & { run: () => void } {
  const available = options.internal || canReadClipboard();
  return {
    id: options.id ?? 'paste',
    label: options.label ?? labels.paste,
    shortcut: options.shortcut ?? 'Ctrl+V',
    separator: options.separator,
    disabled: !available,
    hint: available ? undefined : labels.pasteUnavailable(shortcutHint('Ctrl+V')),
    run: options.run,
  };
}
