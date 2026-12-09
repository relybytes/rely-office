// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Editor, type JSONContent } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { createRef } from 'react';
import type { Block, DocumentTree } from '../model.js';
import { DocumentEditor, type DocumentEditorHandle } from './document-editor.js';
import { documentMenuItems } from './document-menu.js';
import { editorToDocumentTree } from './editor-to-tree.js';
import { createRelyDocumentExtensions } from './extensions.js';
import { ENGLISH_DOCUMENT_EDITOR_LABELS, ITALIAN_DOCUMENT_EDITOR_LABELS } from './labels.js';
import { documentTreeToEditor } from './tree-to-editor.js';

function tree(blocks: Block[]): DocumentTree {
  return {
    blocks,
    media: [],
    report: {
      truncated: false, textBoxes: 0, footnotes: 0, endnotes: 0, comments: 0, headersAndFooters: 0,
      fieldsKeptAsText: 0, charts: 0, smartArt: 0, equations: 0, shapes: 0, embeddedObjects: 0,
      unsupportedLinks: 0, oversizedImages: 0, imagesOverLimit: 0, missingImages: 0,
      trackedInsertions: 0, trackedDeletions: 0, hiddenRuns: 0,
    },
    notes: [],
    headersFooters: { header: [], footer: [] },
    page: { widthTwips: 11906, heightTwips: 16838, marginsTwips: [1440, 1440, 1440, 1440] },
  };
}

const item = (text: string, level = 0, ordered = false): Block => ({
  type: 'listItem',
  ordered,
  level,
  listId: 1,
  content: [{ type: 'text', text }],
});

/** A checklist with a nested done task, then a plain item and a task of the same list. */
const TASKS: Block[] = [item('☐ Comprare il pane'), item('☑ Farina', 1), item('Nota'), item('☐ Pagare')];

function roundTrip(blocks: Block[]): { content: JSONContent; back: Block[] } {
  const { document } = documentTreeToEditor(tree(blocks));
  const editor = new Editor({ extensions: createRelyDocumentExtensions(), content: document.content });
  try {
    const content = editor.getJSON();
    return { content, back: editorToDocumentTree({ ...document, content }).blocks };
  } finally {
    editor.destroy();
  }
}

/** Type text as the keyboard does, through the editor's input rules. */
function typeText(editor: Editor, text: string): void {
  for (const character of text) {
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp('handleTextInput', (handler) =>
      handler(editor.view, from, to, character, () => editor.state.tr.insertText(character, from, to)),
    );
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(character, from, to));
  }
}

describe('task lists', () => {
  it('open a list item starting with a ballot box as a task item and give it back the same', () => {
    const { content, back } = roundTrip(TASKS);
    const [first, second, third] = content.content!;
    expect(first.type).toBe('taskList');
    expect(first.attrs?.listId).toBe(1);
    const task = first.content![0];
    expect(task.type).toBe('taskItem');
    expect(task.attrs?.checked).toBe(false);
    expect(task.content![0].content).toEqual([{ type: 'text', text: 'Comprare il pane' }]);
    const nested = task.content![1];
    expect(nested.type).toBe('taskList');
    expect(nested.content![0].attrs?.checked).toBe(true);
    expect(nested.content![0].content![0].content).toEqual([{ type: 'text', text: 'Farina' }]);
    // A plain item between tasks makes the list go on as a bulleted list, then a checklist again.
    expect(second.type).toBe('bulletList');
    expect(second.attrs?.listId).toBe(1);
    expect(third.type).toBe('taskList');
    expect(third.attrs?.listId).toBe(1);
    expect(back).toEqual(TASKS);
  });

  it('leave a numbered item with a ballot box and a box elsewhere in the text as text', () => {
    const numbered = [item('☐ primo', 0, true), item('☑ secondo', 0, true)];
    const bulleted = [item('non ☐ compito'), item('☐')];
    for (const [blocks, list] of [[numbered, 'orderedList'], [bulleted, 'bulletList']] as const) {
      const { content, back } = roundTrip(blocks);
      expect(content.content!.map((node) => node.type)).toEqual([list]);
      expect(JSON.stringify(content)).not.toContain('taskItem');
      expect(back).toEqual(blocks);
    }
  });

  it('write an empty task and a task starting with a mark with the box in front', () => {
    const editor = new Editor({
      extensions: createRelyDocumentExtensions(),
      content: {
        type: 'doc',
        content: [
          {
            type: 'taskList',
            content: [
              {
                type: 'taskItem',
                attrs: { checked: true },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'fatto', marks: [{ type: 'bold' }] }] }],
              },
              { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph' }] },
            ],
          },
        ],
      },
    });
    try {
      const { document } = documentTreeToEditor(tree([]));
      const blocks = editorToDocumentTree({ ...document, content: editor.getJSON() }).blocks;
      expect(blocks).toEqual([
        {
          type: 'listItem',
          ordered: false,
          level: 0,
          listId: 1,
          content: [
            { type: 'text', text: '☑ ' },
            { type: 'text', text: 'fatto', marks: [{ type: 'bold' }] },
          ],
        },
        { type: 'listItem', ordered: false, level: 0, listId: 1, content: [{ type: 'text', text: '☐ ' }] },
      ]);
    } finally {
      editor.destroy();
    }
  });

  it('are left to the host when it brings its own TaskList and TaskItem', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const hostItem = TaskItem.configure({ nested: false });
      const extensions = createRelyDocumentExtensions({ extensions: [TaskList, hostItem] });
      expect(extensions.filter((extension) => extension.name === 'taskList')).toEqual([TaskList]);
      expect(extensions.filter((extension) => extension.name === 'taskItem')).toEqual([hostItem]);
      const editor = new Editor({ extensions, content: '<p></p>' });
      editor.destroy();
      expect(warn.mock.calls.map((call) => String(call[0])).filter((text) => text.includes('Duplicate'))).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });

  it('come from typing "[ ] " or "[x] " at the start of a paragraph', () => {
    for (const [typed, checked] of [['[ ] ', false], ['[x] ', true]] as const) {
      const editor = new Editor({ extensions: createRelyDocumentExtensions(), content: '<p></p>' });
      try {
        editor.commands.focus('end');
        typeText(editor, typed);
        expect(editor.getJSON().content![0]).toMatchObject({
          type: 'taskList',
          content: [{ type: 'taskItem', attrs: { checked } }],
        });
      } finally {
        editor.destroy();
      }
    }
  });

  it('are made by the toolbar button and ticked from the context menu, in English and Italian', async () => {
    const ref = createRef<DocumentEditorHandle>();
    const opened = documentTreeToEditor(tree([{ type: 'paragraph', content: [{ type: 'text', text: 'Comprare' }] }]));
    render(<DocumentEditor ref={ref} document={opened.document} />);
    await waitFor(() => expect(ref.current?.editor).toBeTruthy());
    const editor = ref.current!.editor!;
    editor.commands.setTextSelection(2);
    fireEvent.click(screen.getByRole('button', { name: 'Checklist' }));
    expect(editor.isActive('taskItem')).toBe(true);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Checklist' }).getAttribute('aria-pressed')).toBe('true'));

    const entry = (labels = ENGLISH_DOCUMENT_EDITOR_LABELS) =>
      documentMenuItems({ editor, labels, editable: true }).find((candidate) => candidate.id === 'toggleTask');
    expect(entry()?.label).toBe('Mark as done');
    expect(entry(ITALIAN_DOCUMENT_EDITOR_LABELS)?.label).toBe('Segna come completato');
    entry()?.run?.();
    expect(editor.getAttributes('taskItem').checked).toBe(true);
    expect(entry()?.label).toBe('Mark as not done');
    expect(ref.current!.getTree().blocks).toEqual([
      { type: 'listItem', ordered: false, level: 0, listId: 1, content: [{ type: 'text', text: '☑ Comprare' }] },
    ]);
    expect(ITALIAN_DOCUMENT_EDITOR_LABELS.taskList).toBe('Elenco di controllo');
  });
});
