// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Cut, Copy, Paste and Select all from a menu, on a field the user types in: a text area, an
// input or an editable element. The browser's own commands run first, inside the click that
// asked for them; where they do not run, the field is changed by hand, so its own undo and
// input events still follow.

import { readClipboard, writeClipboardText } from './clipboard.js';

/** A text area or an input, whose selection is a pair of offsets. */
type TextField = HTMLTextAreaElement | HTMLInputElement;

function isTextField(element: Element): element is TextField {
  return element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement;
}

function browserCommand(name: 'copy' | 'cut' | 'insertText' | 'delete', value?: string): boolean {
  try {
    return typeof document !== 'undefined' && typeof document.execCommand === 'function' && document.execCommand(name, false, value);
  } catch {
    return false;
  }
}

/** The text chosen in a field, or in the page's selection inside an editable element. */
export function chosenText(element: Element): string {
  if (isTextField(element)) return element.value.slice(element.selectionStart ?? 0, element.selectionEnd ?? 0);
  const selection = typeof window === 'undefined' ? null : window.getSelection();
  if (!selection || selection.rangeCount === 0 || !element.contains(selection.anchorNode)) return '';
  return selection.toString();
}

/** Put `text` in place of the field's selection, as typing it would, and announce the change. */
function replaceSelection(element: Element, text: string): void {
  if (element instanceof HTMLElement) element.focus();
  if (browserCommand('insertText', text)) return;
  if (isTextField(element)) {
    element.setRangeText(text, element.selectionStart ?? element.value.length, element.selectionEnd ?? element.value.length, 'end');
  } else {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const node = document.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Copy the field's selection. */
export function copyText(element: Element): void {
  if (element instanceof HTMLElement) element.focus();
  if (!browserCommand('copy')) writeClipboardText(chosenText(element));
}

/** Cut the field's selection. */
export function cutText(element: Element): void {
  if (element instanceof HTMLElement) element.focus();
  if (browserCommand('cut')) return;
  const text = chosenText(element);
  if (text === '') return;
  writeClipboardText(text);
  replaceSelection(element, '');
}

/** Paste the system clipboard's text into the field; nothing when the browser does not let the page read it. */
export async function pasteText(element: Element): Promise<void> {
  const read = await readClipboard();
  if (!read || !element.isConnected) return;
  replaceSelection(element, read.text);
}

/** Choose the whole text of the field. */
export function selectAllText(element: Element): void {
  if (element instanceof HTMLElement) element.focus();
  if (isTextField(element)) {
    element.select();
    return;
  }
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(element);
  selection.removeAllRanges();
  selection.addRange(range);
}
