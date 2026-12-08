// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { act, fireEvent, render, screen } from '@testing-library/react';
import * as Y from 'yjs';
import { TEXT_UNDO_GROUP_MS, TextEditor, joinedEdit } from './text-editor.js';
import type { TextFile } from './text-files.js';

const file: TextFile = { text: 'one', encoding: 'utf-8', byteOrderMark: false, lineEnding: '\n' };

/** Type `value` as the browser would: the new text, the caret after it. */
function type(area: HTMLTextAreaElement, value: string) {
  fireEvent.change(area, { target: { value } });
  area.setSelectionRange(value.length, value.length);
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe('TextEditor shortcuts', () => {
  test('typing without a pause joins one undo step; a pause, a new line or a deletion starts another', () => {
    const at = (time: number) => ({ at: 3, removed: '', inserted: 'a', time });
    expect(joinedEdit(at(0), { ...at(10), at: 4 })).toMatchObject({ at: 3, inserted: 'aa' });
    expect(joinedEdit(at(0), { ...at(TEXT_UNDO_GROUP_MS + 1), at: 4 })).toBeNull();
    expect(joinedEdit(at(0), { at: 4, removed: '', inserted: '\n', time: 1 })).toBeNull();
    expect(joinedEdit(at(0), { at: 3, removed: 'a', inserted: '', time: 1 })).toBeNull();
    const backspace = (position: number, time: number) => ({ at: position, removed: 'x', inserted: '', time });
    expect(joinedEdit(backspace(5, 0), backspace(4, 1))).toMatchObject({ at: 4, removed: 'xx' });
    expect(joinedEdit(backspace(5, 0), backspace(5, 1))).toMatchObject({ at: 5, removed: 'xx' });
    expect(joinedEdit(undefined, backspace(5, 1))).toBeNull();
  });

  test('Ctrl+Z and Ctrl+Y undo and redo the typing and the tabs, which the browser would lose', async () => {
    const now = vi.spyOn(Date, 'now');
    try {
      render(<TextEditor file={file} />);
      const area = screen.getByLabelText('Text') as HTMLTextAreaElement;
      now.mockReturnValue(1_000);
      type(area, 'one t');
      now.mockReturnValue(1_100);
      type(area, 'one tw');
      area.setSelectionRange(6, 6);
      now.mockReturnValue(5_000);
      fireEvent.keyDown(area, { key: 'Tab' });
      expect(area.value).toBe('one tw\t');
      await settle();
      expect(area.selectionStart).toBe(7);

      expect(fireEvent.keyDown(area, { key: 'z', ctrlKey: true })).toBe(false);
      expect(area.value).toBe('one tw');
      fireEvent.keyDown(area, { key: 'z', metaKey: true });
      expect(area.value).toBe('one');
      fireEvent.keyDown(area, { key: 'z', ctrlKey: true });
      expect(area.value).toBe('one');
      fireEvent.keyDown(area, { key: 'y', ctrlKey: true });
      expect(area.value).toBe('one tw');
      fireEvent.keyDown(area, { key: 'z', metaKey: true, shiftKey: true });
      expect(area.value).toBe('one tw\t');

      // The browser's Edit menu sends input events, which go through the same history.
      const undo = new Event('beforeinput', { bubbles: true, cancelable: true });
      Object.defineProperty(undo, 'inputType', { value: 'historyUndo' });
      act(() => {
        area.dispatchEvent(undo);
      });
      expect(undo.defaultPrevented).toBe(true);
      expect(area.value).toBe('one tw');
      // A new edit drops what could be redone.
      now.mockReturnValue(9_000);
      type(area, 'one two');
      fireEvent.keyDown(area, { key: 'y', ctrlKey: true });
      expect(area.value).toBe('one two');
    } finally {
      now.mockRestore();
    }
  });

  test('a shared text undoes only this client\'s edits, the tabs included', () => {
    const local = new Y.Doc();
    const remote = new Y.Doc();
    local.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== 'remote') Y.applyUpdate(remote, update, 'local');
    });
    remote.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== 'local') Y.applyUpdate(local, update, 'remote');
    });
    remote.getText('text').insert(0, 'shared');
    render(<TextEditor file={file} collaboration={{ text: local.getText('text') }} />);
    const area = screen.getByLabelText('Text') as HTMLTextAreaElement;
    type(area, 'shared mine');
    act(() => {
      remote.getText('text').insert(0, '> ');
    });
    expect(area.value).toBe('> shared mine');
    area.setSelectionRange(0, 0);
    fireEvent.keyDown(area, { key: 'Tab' });
    expect(remote.getText('text').toString()).toBe('\t> shared mine');

    fireEvent.keyDown(area, { key: 'z', ctrlKey: true });
    expect(area.value).toBe('> shared');
    expect(remote.getText('text').toString()).toBe('> shared');
    fireEvent.keyDown(area, { key: 'z', ctrlKey: true });
    expect(area.value).toBe('> shared');
    fireEvent.keyDown(area, { key: 'y', ctrlKey: true });
    expect(remote.getText('text').toString()).toContain('mine');
  });

  test('Escape lets the next Tab leave the editor', () => {
    render(<TextEditor file={file} />);
    const area = screen.getByLabelText('Text') as HTMLTextAreaElement;
    area.setSelectionRange(3, 3);
    fireEvent.keyDown(area, { key: 'Escape' });
    fireEvent.keyDown(area, { key: 'Shift' });
    expect(fireEvent.keyDown(area, { key: 'Tab', shiftKey: true })).toBe(true);
    expect(area.value).toBe('one');
    // Only the next one: the Tab after writes a tab again.
    expect(fireEvent.keyDown(area, { key: 'Tab' })).toBe(false);
    expect(area.value).toBe('one\t');
  });

  test('Ctrl+S calls the host; Save, bookmark and reload never reach the browser', () => {
    const onSaveShortcut = vi.fn();
    render(<TextEditor file={file} onSaveShortcut={onSaveShortcut} />);
    const area = screen.getByLabelText('Text');
    expect(fireEvent.keyDown(area, { key: 's', ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(area, { key: 's', metaKey: true })).toBe(false);
    expect(onSaveShortcut).toHaveBeenCalledTimes(2);
    expect(fireEvent.keyDown(area, { key: 'd', ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(area, { key: 'r', ctrlKey: true })).toBe(false);
    // AltGr is no command.
    fireEvent.keyDown(area, { key: 'z', ctrlKey: true, altKey: true });
    expect((area as HTMLTextAreaElement).value).toBe('one');
  });

  test('a read-only text changes with no shortcut', () => {
    render(<TextEditor file={file} editable={false} />);
    const area = screen.getByLabelText('Text') as HTMLTextAreaElement;
    fireEvent.keyDown(area, { key: 'Tab' });
    fireEvent.keyDown(area, { key: 'z', ctrlKey: true });
    expect(area.value).toBe('one');
  });
});
