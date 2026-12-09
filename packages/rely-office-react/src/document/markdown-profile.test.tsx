// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { render, screen, waitFor } from '@testing-library/react';
import { Editor, getSchema } from '@tiptap/core';
import { createRef } from 'react';
import type { Block, DocumentTree } from '../model.js';
import { DocumentEditor, type DocumentEditorHandle } from './document-editor.js';
import { documentMenuItems } from './document-menu.js';
import { createRelyDocumentExtensions } from './extensions.js';
import { fitContentToSchema } from './features.js';
import { ENGLISH_DOCUMENT_EDITOR_LABELS } from './labels.js';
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
    notes: [{ kind: 'footnote', blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nota' }] }] }],
    headersFooters: { header: [{ type: 'paragraph', content: [{ type: 'text', text: 'Riservato' }] }], footer: [] },
    page: { widthTwips: 11906, heightTwips: 16838, marginsTwips: [1440, 1440, 1440, 1440] },
  };
}

/** A paragraph with what a docx has and Markdown has not, around plain bold text. */
const WORD: Block[] = [
  {
    type: 'paragraph',
    align: 'center',
    format: { style: 'title', lineSpacing: { rule: 'auto', value: 360 } },
    content: [
      { type: 'text', text: 'Rosso', marks: [{ type: 'textStyle', color: '#C00000', fontSize: '14pt' }, { type: 'bold' }] },
      { type: 'text', text: ' evidenziato', marks: [{ type: 'highlight', color: '#ffff00' }] },
      { type: 'text', text: ' x', marks: [{ type: 'superscript' }] },
      { type: 'noteReference', note: 0 },
      { type: 'math', latex: 'x^2', display: false },
    ],
  },
];

const MARKDOWN_ONLY = new Set([
  'doc', 'paragraph', 'text', 'heading', 'blockquote', 'codeBlock', 'horizontalRule', 'hardBreak',
  'bulletList', 'orderedList', 'listItem', 'taskList', 'taskItem', 'image',
  'table', 'tableRow', 'tableCell', 'tableHeader',
]);

// jsdom has no ClipboardEvent, which the editor's paste of HTML makes.
beforeAll(() => {
  if (typeof globalThis.ClipboardEvent === 'undefined') {
    Object.defineProperty(globalThis, 'ClipboardEvent', { value: class extends Event {}, configurable: true });
  }
});

describe('the Markdown profile', () => {
  it('has a schema of what Markdown holds and nothing else', () => {
    const schema = getSchema(createRelyDocumentExtensions({ features: 'markdown' }));
    expect(new Set(Object.keys(schema.nodes))).toEqual(MARKDOWN_ONLY);
    expect(Object.keys(schema.marks).sort()).toEqual(['bold', 'code', 'italic', 'link', 'strike', 'underline']);
    expect(Object.keys(schema.nodes.paragraph!.spec.attrs ?? {})).toEqual([]);
    expect(Object.keys(schema.nodes.image!.spec.attrs ?? {})).not.toContain('anchor');
    expect(Object.keys(schema.nodes.taskItem!.spec.attrs ?? {})).toContain('checked');
    // The full editor keeps everything.
    const full = getSchema(createRelyDocumentExtensions());
    expect(Object.keys(full.marks)).toEqual(expect.arrayContaining(['textStyle', 'highlight', 'superscript', 'comment', 'insertion']));
  });

  it('drops pasted colours, fonts, highlight, alignment and superscript and keeps the rest', () => {
    const editor = new Editor({ extensions: createRelyDocumentExtensions({ features: 'markdown' }), content: '<p></p>' });
    try {
      editor.commands.focus('end');
      editor.view.pasteHTML(
        '<h2 style="text-align:center">Titolo</h2>' +
          '<p style="text-align:right; line-height:2"><span style="color:red;font-family:Arial;font-size:20pt">rosso</span> ' +
          '<mark>giallo</mark> <sup>2</sup> <strong>forte</strong> <u>sotto</u> <a href="https://relybytes.com">link</a></p>' +
          '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>fatto</p></li></ul>',
      );
      const json = JSON.stringify(editor.getJSON());
      for (const absent of ['textStyle', 'highlight', 'superscript', 'align', 'format', 'color', 'Arial']) {
        expect(json).not.toContain(absent);
      }
      expect(editor.getText()).toContain('rosso giallo 2 forte sotto link');
      expect(json).toContain('"type":"bold"');
      expect(json).toContain('"type":"underline"');
      expect(json).toContain('"type":"link"');
      expect(json).toContain('"type":"heading"');
      expect(json).toContain('"checked":true');
    } finally {
      editor.destroy();
    }
  });

  it('fits content made for the full editor, keeping its text', () => {
    const { document } = documentTreeToEditor(tree(WORD));
    const schema = getSchema(createRelyDocumentExtensions({ features: 'markdown' }));
    const fitted = fitContentToSchema(document.content, schema);
    expect(() => schema.nodeFromJSON(fitted).check()).not.toThrow();
    expect(schema.nodeFromJSON(fitted).textContent).toBe('Rosso evidenziato xx^2');
  });

  it('shows only what Markdown holds in the toolbar and the context menu, and opens a docx tree without losing its text', async () => {
    const ref = createRef<DocumentEditorHandle>();
    render(<DocumentEditor ref={ref} features="markdown" pageView trackChanges document={documentTreeToEditor(tree(WORD)).document} />);
    await waitFor(() => expect(ref.current?.editor).toBeTruthy());
    const editor = ref.current!.editor!;
    expect(editor.getText()).toBe('Rosso evidenziato xx^2');

    for (const present of ['Bold', 'Italic', 'Underline', 'Strikethrough', 'Code', 'Bulleted list', 'Numbered list', 'Checklist', 'Insert table', 'Image', 'Link']) {
      expect(screen.queryByRole('button', { name: present }), present).not.toBeNull();
    }
    const labels = ENGLISH_DOCUMENT_EDITOR_LABELS;
    for (const absent of [
      labels.superscript, labels.subscript, labels.highlight, labels.alignCenter, labels.formatPainter, labels.equation,
      labels.pageBreak, labels.addComment, labels.insertFootnote, labels.trackChanges, labels.pageView,
    ]) {
      expect(screen.queryByRole('button', { name: absent }), absent).toBeNull();
    }
    expect(screen.queryByRole('combobox', { name: labels.fontFamily })).toBeNull();
    expect(screen.queryByRole('combobox', { name: labels.fontSize })).toBeNull();
    const styles = screen.getByRole('combobox', { name: labels.textStyle }) as HTMLSelectElement;
    expect([...styles.options].map((option) => option.value)).toEqual(['0', '1', '2', '3', '4', '5', '6']);
    // No side panel, no page view, no tracked changes.
    expect(document.querySelector('.rely-page-view')).toBeNull();
    expect(document.querySelector('.rely-side-rail')).toBeNull();
    expect(screen.queryByText('Riservato')).toBeNull();

    const ids = documentMenuItems({ editor, labels, editable: true, features: 'markdown' }).map((item) => item.id);
    expect(ids).not.toContain('formatPainter');
    expect(ids).toContain('clearFormatting');
    editor.chain().insertTable({ rows: 2, cols: 2 }).run();
    const tableIds = documentMenuItems({ editor, labels, editable: true, features: 'markdown' }).map((item) => item.id);
    expect(tableIds).toContain('insertRowBelow');
    expect(tableIds).not.toContain('mergeCells');

    // Typing is not recorded as a tracked change: there are no tracked changes.
    editor.commands.insertContent('nuovo');
    expect(JSON.stringify(editor.getJSON())).not.toContain('insertion');
  });
});
