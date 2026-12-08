// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ITALIAN_TEXT_EDITOR_LABELS } from './labels.js';
import { TextEditor } from './text-editor.js';
import type { TextFile } from './text-files.js';

const file: TextFile = { text: 'one two three', encoding: 'utf-8', byteOrderMark: false, lineEnding: '\n' };

const actions = (menu: HTMLElement) => [...menu.querySelectorAll('[role^="menuitem"]')].map((item) => item.getAttribute('data-action'));

afterEach(() => Reflect.deleteProperty(navigator, 'clipboard'));

describe('the text editor context menu', () => {
  test('cuts, copies, pastes and chooses everything, as steps of its own undo', async () => {
    const writeText = vi.fn(async () => undefined);
    const readText = vi.fn(async () => 'TWO');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText, readText }, configurable: true });
    render(<TextEditor file={file} />);
    const area = screen.getByLabelText('Text') as HTMLTextAreaElement;
    area.focus();
    area.setSelectionRange(4, 7);
    fireEvent.contextMenu(area);
    const menu = screen.getByRole('menu', { name: 'Text actions' });
    expect(actions(menu)).toEqual(['cut', 'copy', 'paste', 'selectAll']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('two');
    expect(document.activeElement).toBe(area);

    area.setSelectionRange(4, 7);
    fireEvent.contextMenu(area);
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Cut' }));
    expect(area.value).toBe('one  three');

    area.setSelectionRange(4, 4);
    fireEvent.contextMenu(area);
    const paste = screen.getByRole('menu');
    await act(async () => {
      fireEvent.click(within(paste).getByRole('menuitem', { name: 'Paste' }));
    });
    expect(area.value).toBe('one TWO three');

    // Ctrl+Z takes the paste back, then the cut.
    fireEvent.keyDown(area, { key: 'z', ctrlKey: true });
    expect(area.value).toBe('one  three');
    fireEvent.keyDown(area, { key: 'z', ctrlKey: true });
    expect(area.value).toBe('one two three');

    fireEvent.keyDown(area, { key: 'F10', shiftKey: true });
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Select all' }));
    expect([area.selectionStart, area.selectionEnd]).toEqual([0, 13]);
  });

  test('with nothing chosen Cut and Copy are off, and without a clipboard to read Paste points to Ctrl+V', () => {
    render(<TextEditor file={file} labels={ITALIAN_TEXT_EDITOR_LABELS} />);
    const area = screen.getByLabelText('Testo') as HTMLTextAreaElement;
    area.focus();
    area.setSelectionRange(2, 2);
    fireEvent.keyDown(area, { key: 'ContextMenu' });
    const menu = screen.getByRole('menu', { name: 'Azioni sul testo' });
    expect(within(menu).getByRole('menuitem', { name: 'Taglia' }).getAttribute('aria-disabled')).toBe('true');
    expect(within(menu).getByRole('menuitem', { name: 'Copia' }).getAttribute('aria-disabled')).toBe('true');
    expect(within(menu).getByRole('menuitem', { name: 'Incolla' }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(document.activeElement).toBe(area);
  });

  test('a text that cannot be changed offers Copy and Select all; Ctrl or Shift keeps the browser menu', () => {
    render(<TextEditor file={file} editable={false} />);
    const area = screen.getByLabelText('Text') as HTMLTextAreaElement;
    expect(fireEvent.contextMenu(area, { shiftKey: true })).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.contextMenu(area);
    expect(actions(screen.getByRole('menu'))).toEqual(['copy', 'selectAll']);
  });
});
