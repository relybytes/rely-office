// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// A shared text: the local caret under remote edits, and undo under React StrictMode.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import * as Y from 'yjs';
import { TextEditor } from './text-editor.js';
import type { TextFile } from './text-files.js';

const file: TextFile = { text: '', encoding: 'utf-8', byteOrderMark: false, lineEnding: '\n' };

describe('a shared text', () => {
  test('a remote edit arriving outside a React event keeps the local caret where it was', async () => {
    const doc = new Y.Doc();
    const shared = doc.getText('text');
    shared.insert(0, 'hello world');
    render(<TextEditor file={file} collaboration={{ text: shared }} />);
    const area = screen.getByLabelText('Text') as HTMLTextAreaElement;
    area.focus();
    area.setSelectionRange(5, 5);
    // A peer's update, as a websocket message delivers it: no act, no React event.
    shared.insert(0, '> ');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(area.value).toBe('> hello world');
    // The caret follows its text: 5 + 2, not the end of the text.
    expect(area.selectionStart).toBe(7);
  });

  test('a shared text still undoes under React StrictMode', () => {
    const doc = new Y.Doc();
    const shared = doc.getText('text');
    render(
      <StrictMode>
        <TextEditor file={file} collaboration={{ text: shared }} />
      </StrictMode>,
    );
    const area = screen.getByLabelText('Text') as HTMLTextAreaElement;
    fireEvent.change(area, { target: { value: 'typed' } });
    expect(shared.toString()).toBe('typed');
    fireEvent.keyDown(area, { key: 'z', ctrlKey: true });
    // The effect replay of StrictMode leaves a live undo manager.
    expect(shared.toString()).toBe('');
  });

  test('two remote edits before a render both shift the caret', async () => {
    const doc = new Y.Doc();
    const shared = doc.getText('text');
    shared.insert(0, 'hello world');
    render(<TextEditor file={file} collaboration={{ text: shared }} />);
    const area = screen.getByLabelText('Text') as HTMLTextAreaElement;
    area.focus();
    area.setSelectionRange(6, 11);
    shared.insert(0, '> ');
    shared.insert(0, '# ');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect([area.selectionStart, area.selectionEnd]).toEqual([10, 15]);
  });
});
