// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Word documents opened, edited and saved as Word keeps them: list numbering, section columns,
// colours and lists pasted from Word or Google Docs.

import { render, waitFor } from '@testing-library/react';
import { Editor, type JSONContent } from '@tiptap/core';
import { createRef } from 'react';
import { DocumentEditor, createRelyDocumentExtensions, documentTreeToEditor, type DocumentEditorHandle } from '../src/index.js';
import type { DocumentTree, Inline } from '../src/model.js';
import { readDocumentTree, writeDocx } from '../src/runtime/index.js';
import { transformWordLists } from '../src/document/word-paste.js';
import { loadWasm } from './wasm.js';

beforeAll(loadWasm);

const text = (value: string): Inline => ({ type: 'text', text: value });

async function throughEditor(value: DocumentTree): Promise<{ saved: DocumentTree; editor: Editor }> {
  const ref = createRef<DocumentEditorHandle>();
  render(<DocumentEditor ref={ref} document={documentTreeToEditor(value).document} />);
  await waitFor(() => expect(ref.current?.editor).toBeTruthy());
  return { saved: readDocumentTree(ref.current!.saveDocx()), editor: ref.current!.editor! };
}

function find(json: JSONContent, type: string): JSONContent[] {
  const found: JSONContent[] = json.type === type ? [json] : [];
  for (const child of json.content ?? []) found.push(...find(child, type));
  return found;
}

describe('lists', () => {
  it('a list that starts at 5 and labels its sub items a) keeps both through the editor', async () => {
    const file = writeDocx({
      blocks: [
        { type: 'listItem', ordered: true, level: 0, listId: 72, content: [text('Parte da cinque')], numbering: { format: 'decimal', text: '%1.', start: 5 } },
        { type: 'listItem', ordered: true, level: 0, listId: 72, content: [text('Sei')], numbering: { format: 'decimal', text: '%1.', start: 6 } },
        { type: 'listItem', ordered: true, level: 1, listId: 72, content: [text('Uno a')], numbering: { format: 'lowerLetter', text: '%2)', start: 1 } },
      ],
      media: [],
    });
    const { saved, editor } = await throughEditor(readDocumentTree(file));
    expect(find(editor.getJSON(), 'orderedList')[0].attrs?.start).toBe(5);
    const numbering = saved.blocks.map((block) => (block.type === 'listItem' ? block.numbering : undefined));
    expect(numbering).toEqual([
      { format: 'decimal', text: '%1.', start: 5 },
      { format: 'decimal', text: '%1.', start: 6 },
      { format: 'lowerLetter', text: '%2)', start: 1 },
    ]);
  });
});

describe('page setup', () => {
  it('a section of two columns and its header and footer distances survive the editor', async () => {
    const file = writeDocx({
      blocks: [{ type: 'paragraph', content: [text('Prima sezione')] }, { type: 'paragraph', content: [text('Seconda sezione')] }],
      media: [],
      sections: [
        { endBlock: 1, page: { widthTwips: 11906, heightTwips: 16838, marginsTwips: [1440, 1440, 1440, 1440] }, headersFooters: { header: [], footer: [] } },
        {
          endBlock: 2,
          continuous: true,
          page: { widthTwips: 11906, heightTwips: 16838, marginsTwips: [1440, 1440, 1440, 1440], columns: 2, columnGapTwips: 720, headerDistanceTwips: 500, footerDistanceTwips: 400 },
          headersFooters: { header: [], footer: [] },
        },
      ],
    } as Parameters<typeof writeDocx>[0]);
    const read = readDocumentTree(file);
    expect(read.sections?.[1].page).toMatchObject({ columns: 2, columnGapTwips: 720, headerDistanceTwips: 500, footerDistanceTwips: 400 });
    const { saved } = await throughEditor(read);
    expect(saved.sections?.[1].page).toMatchObject({ columns: 2, columnGapTwips: 720, headerDistanceTwips: 500, footerDistanceTwips: 400 });
    expect(saved.sections?.[0].page.columns).toBeUndefined();
  });
});

describe('colours', () => {
  it.each(['#FF0000', '#f00', 'red', 'rgb(255, 0, 0)', 'rgba(255, 0, 0, 0.5)', 'hsl(0, 100%, 50%)'])(
    'text coloured %s is saved red',
    (color) => {
      const saved = readDocumentTree(
        writeDocx({
          blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'rosso', marks: [{ type: 'textStyle', color }, { type: 'highlight', color: 'yellow' }] }] }],
          media: [],
        }),
      );
      const marks = (saved.blocks[0] as { content: { marks?: unknown[] }[] }).content[0].marks;
      expect(marks).toContainEqual({ type: 'textStyle', color: '#FF0000' });
      expect(marks).toContainEqual({ type: 'highlight', color: '#FFFF00' });
    },
  );
});

describe('pasting from Word and Google Docs', () => {
  const editor = () => new Editor({ extensions: createRelyDocumentExtensions() });
  const label = (glyph: string) =>
    `<![if !supportLists]><span style='font-family:Symbol'>${glyph}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span><![endif]>`;

  it('a bulleted list from Word comes in as a list, without its bullet glyphs', () => {
    const html = [
      `<p class=MsoListParagraphCxSpFirst style='text-indent:-18pt;mso-list:l0 level1 lfo1'>${label('·')}Primo punto</p>`,
      `<p class=MsoListParagraphCxSpMiddle style='margin-left:72pt;text-indent:-18pt;mso-list:l0 level2 lfo1'>${label('o')}Sotto punto</p>`,
      `<p class=MsoListParagraphCxSpLast style='text-indent:-18pt;mso-list:l0 level1 lfo1'>${label('·')}Secondo punto</p>`,
    ].join('\n');
    const pasted = editor();
    pasted.commands.setContent(transformWordLists(html));
    const json = pasted.getJSON();
    expect(find(json, 'bulletList')).toHaveLength(2);
    expect(find(json, 'listItem')).toHaveLength(3);
    expect(pasted.getText()).not.toContain('·');
    expect(pasted.getText()).toContain('Primo punto');
    pasted.destroy();
  });

  it('the HTML Word puts on the clipboard, pasted, gives a list', () => {
    const stubbed = typeof ClipboardEvent === 'undefined';
    if (stubbed) vi.stubGlobal('ClipboardEvent', class extends Event {});
    try {
      const pasted = editor();
      pasted.view.pasteHTML(`<p style='mso-list:l0 level1 lfo1'>${label('·')}Primo</p><p style='mso-list:l0 level1 lfo1'>${label('·')}Secondo</p>`);
      expect(find(pasted.getJSON(), 'listItem')).toHaveLength(2);
      expect(pasted.getText()).not.toContain('·');
      pasted.destroy();
    } finally {
      if (stubbed) vi.unstubAllGlobals();
    }
  });

  it('a numbered list from Word comes in as an ordered list', () => {
    const html = [1, 2]
      .map((number) => `<p style='mso-list:l1 level1 lfo2'><![if !supportLists]><span>${number}.<span>&nbsp;&nbsp; </span></span><![endif]>Voce ${number}</p>`)
      .join('');
    const pasted = editor();
    pasted.commands.setContent(transformWordLists(html));
    expect(find(pasted.getJSON(), 'orderedList')).toHaveLength(1);
    expect(pasted.getText()).not.toMatch(/1\./);
    pasted.destroy();
  });

  it('text highlighted in Word or Google Docs keeps its highlight and its colour', () => {
    const pasted = editor();
    pasted.commands.setContent(
      `<p><span style='background:yellow;mso-highlight:yellow'>evidenziato</span> e <span style="color:#ff0000;background-color:#00ff00">verde</span> e <span style="background-color:transparent">niente</span></p>`,
    );
    const nodes = find(pasted.getJSON(), 'text');
    const marksOf = (value: string) => nodes.find((node) => node.text === value)?.marks ?? [];
    expect(marksOf('evidenziato')).toContainEqual({ type: 'highlight', attrs: { color: 'yellow' } });
    expect(marksOf('verde').map((mark) => mark.type).sort()).toEqual(['highlight', 'textStyle']);
    expect(marksOf('niente').map((mark) => mark.type)).not.toContain('highlight');
    pasted.destroy();
  });
});
