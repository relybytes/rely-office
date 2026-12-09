// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Pictures in Word documents as Word keeps them: in a header, when inserted, under tracked
// changes, cropped or rotated, and sized to the EMU.

import { act, render, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { createRef } from 'react';
import { BlocksEditor, DocumentEditor, documentTreeToEditor, mediaDataUrl, type DocumentEditorHandle } from '../src/index.js';
import type { Block, DocumentTree, Inline, MediaItem } from '../src/model.js';
import { readDocumentTree, writeDocx } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

beforeAll(loadWasm);

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0,
  0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
  0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

/** A PNG header that says the picture is `width` by `height` pixels. */
function pngOfSize(width: number, height: number): Uint8Array {
  const bytes = PNG.slice();
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

const text = (value: string): Inline => ({ type: 'text', text: value });
const para = (...content: Inline[]): Block => ({ type: 'paragraph', content });
const MEDIA: MediaItem[] = [{ index: 0, contentType: 'image/png', bytes: PNG }];

function count(editor: Editor, type: string): number {
  let found = 0;
  editor.state.doc.descendants((node) => {
    if (node.type.name === type) found += 1;
  });
  return found;
}

function imageAt(editor: Editor): number {
  let at = -1;
  editor.state.doc.descendants((node, position) => {
    if (at < 0 && node.type.name === 'image') at = position;
  });
  return at;
}

async function mount(value: DocumentTree, trackChanges = false) {
  const ref = createRef<DocumentEditorHandle>();
  render(<DocumentEditor ref={ref} document={documentTreeToEditor(value).document} trackChanges={trackChanges} author={{ name: 'Anna' }} />);
  await waitFor(() => expect(ref.current?.editor).toBeTruthy());
  return { ref, editor: ref.current!.editor! };
}

function tree(blocks: Block[], media: MediaItem[] = MEDIA): DocumentTree {
  return {
    blocks,
    media,
    report: {
      truncated: false, textBoxes: 0, footnotes: 0, endnotes: 0, comments: 0, headersAndFooters: 0,
      fieldsKeptAsText: 0, charts: 0, smartArt: 0, equations: 0, shapes: 0, embeddedObjects: 0,
      unsupportedLinks: 0, oversizedImages: 0, imagesOverLimit: 0, missingImages: 0,
      trackedInsertions: 0, trackedDeletions: 0, hiddenRuns: 0,
    },
    notes: [],
    headersFooters: { header: [], footer: [] },
    page: { widthTwips: 11906, heightTwips: 16838, marginsTwips: [1440, 1440, 1440, 1440] },
    comments: [],
  };
}

type ImageInline = Extract<Inline, { type: 'image' }>;

function images(value: DocumentTree): ImageInline[] {
  return value.blocks
    .flatMap((block) => ('content' in block && Array.isArray(block.content) ? (block.content as Inline[]) : []))
    .filter((inline): inline is ImageInline => inline.type === 'image');
}

const save = (handle: DocumentEditorHandle, options?: { trackedChanges: 'accept' | 'keep' }) =>
  readDocumentTree(handle.saveDocx(), undefined, options);

describe('a picture in a header', () => {
  it('comes back when its deletion is undone', async () => {
    const onChange = vi.fn();
    const header = [para(text('Intestazione '), { type: 'image', media: 0, width: 5, height: 5 })];
    let editor: Editor | null = null;
    render(<BlocksEditor blocks={header} media={MEDIA} label="Header" onChange={onChange} />);
    await waitFor(() => {
      const found = document.querySelector('.rely-blocks-content') as (HTMLElement & { editor?: Editor }) | null;
      expect(found?.editor).toBeTruthy();
      editor = found!.editor!;
    });
    const live = editor as unknown as Editor;
    act(() => {
      const at = imageAt(live);
      live.view.dispatch(live.state.tr.setSelection(NodeSelection.create(live.state.doc, at)));
      live.commands.deleteSelection();
    });
    expect(count(live, 'image')).toBe(0);
    act(() => {
      live.commands.undo();
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(count(live, 'image')).toBe(1);
    const last = onChange.mock.calls.at(-1)![0] as Block[];
    expect(JSON.stringify(last)).toContain('"media":0');
  });
});

describe('a picture inserted with no size', () => {
  it('is saved at its natural size, keeping its proportions', () => {
    const tall = pngOfSize(30, 90);
    const saved = readDocumentTree(writeDocx({ blocks: [para({ type: 'image', media: 0 })], media: [tall] }));
    const image = (saved.blocks[0] as { content: Inline[] }).content[0] as { width: number; height: number };
    expect(image.width).toBe(30);
    expect(image.height).toBe(90);
  });

  it('wider than the text is cut to the text width with its proportions kept', () => {
    const wide = pngOfSize(2000, 1000);
    const saved = readDocumentTree(writeDocx({ blocks: [para({ type: 'image', media: 0 })], media: [wide] }));
    const image = (saved.blocks[0] as { content: Inline[] }).content[0] as { width: number; height: number };
    expect(image.width).toBeLessThan(2000);
    expect(Math.abs(image.width / image.height - 2)).toBeLessThan(0.02);
  });
});

describe('a cropped, turned or mirrored picture', () => {
  it('keeps its crop, rotation and mirroring through the editor', async () => {
    const file = writeDocx({
      blocks: [
        para(
          { type: 'image', media: 0, width: 40, height: 30, picture: { crop: [10000, 20000, 15000, 5000] } },
          { type: 'image', media: 0, width: 40, height: 30, picture: { rotation: 5_400_000, flipHorizontal: true } },
        ),
      ],
      media: [PNG],
    });
    const read = readDocumentTree(file);
    expect(images(read).map((image) => image.picture)).toEqual([
      { crop: [10000, 20000, 15000, 5000] },
      { rotation: 5_400_000, flipHorizontal: true },
    ]);
    const { ref, editor } = await mount(read);
    // The cropped picture is drawn with the whole image stretched past its frame.
    const frame = editor.view.dom.querySelector('.rely-image-frame') as HTMLElement;
    expect(frame.style.width).toBe('40px');
    expect((frame.firstElementChild as HTMLElement).style.width).toBe('53.33px');
    expect(images(save(ref.current!)).map((image) => image.picture)).toEqual(images(read).map((image) => image.picture));
  });
});

describe('the exact size of a picture', () => {
  it('a picture that is not resized keeps its size to the EMU, inline and floating', async () => {
    const anchor = {
      wrap: { type: 'around' },
      horizontal: { base: 'column', offsetEmu: 0 },
      vertical: { base: 'paragraph', offsetEmu: 0 },
      widthEmu: 609480,
      heightEmu: 1028880,
      distanceEmu: [0, 0, 114300, 114300],
    };
    const value = tree([
      para(
        { type: 'image', media: 0, width: 76, height: 76, picture: { extentEmu: [720000, 720000] } },
        { type: 'image', media: 0, width: 64, height: 108, anchor } as unknown as Inline,
      ),
    ]);
    const { ref } = await mount(value);
    const saved = images(save(ref.current!));
    expect(saved[0].picture?.extentEmu).toEqual([720000, 720000]);
    expect(saved[1].anchor).toMatchObject({ widthEmu: 609480, heightEmu: 1028880 });
  });
});

describe('pictures under tracked changes', () => {
  const tracked = (kind: 'insertion' | 'deletion', author: string): Inline => ({
    type: 'image',
    media: 0,
    width: 5,
    height: 5,
    marks: [{ type: kind, author, date: '2026-12-01T10:00:00Z' }],
  });

  it('a picture inserted or deleted in a tracked change is read and written in it', () => {
    const file = writeDocx({
      blocks: [para(text('Immagine inserita '), tracked('insertion', 'Mario')), para(text('Immagine cancellata '), tracked('deletion', 'Lucia'))],
      media: [PNG],
    });
    const kept = readDocumentTree(file, undefined, { trackedChanges: 'keep' });
    expect(images(kept).map((image) => image.marks?.[0])).toMatchObject([
      { type: 'insertion', author: 'Mario' },
      { type: 'deletion', author: 'Lucia' },
    ]);
    const accepted = readDocumentTree(writeDocx({ blocks: kept.blocks, media: [PNG] }), undefined, { trackedChanges: 'accept' });
    expect(images(accepted)).toHaveLength(1);
  });

  it('kept through the editor, the deleted picture stays deleted and can be rejected', async () => {
    const file = writeDocx({ blocks: [para(text('Cancellata '), tracked('deletion', 'Lucia'))], media: [PNG] });
    const { ref, editor } = await mount(readDocumentTree(file, undefined, { trackedChanges: 'keep' }));
    expect(images(save(ref.current!, { trackedChanges: 'accept' }))).toHaveLength(0);
    expect(images(save(ref.current!, { trackedChanges: 'keep' }))[0].marks?.[0]).toMatchObject({ type: 'deletion' });
    act(() => {
      editor.commands.rejectAllChanges();
    });
    expect(images(save(ref.current!, { trackedChanges: 'accept' }))).toHaveLength(1);
  });

  it('with track changes on, a deleted picture is kept marked deleted and a reject brings it back', async () => {
    const { ref, editor } = await mount(tree([para(text('Ritagliata: '), { type: 'image', media: 0, width: 5, height: 5 })]), true);
    act(() => {
      const at = imageAt(editor);
      editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)));
      editor.commands.deleteSelection();
    });
    expect(count(editor, 'image')).toBe(1);
    expect(images(save(ref.current!, { trackedChanges: 'accept' }))).toHaveLength(0);
    act(() => {
      editor.commands.rejectAllChanges();
    });
    expect(images(save(ref.current!, { trackedChanges: 'accept' }))).toHaveLength(1);
  });

  it('with track changes on, an inserted picture is saved as a tracked insertion', async () => {
    const { ref, editor } = await mount(tree([para(text('Testo '))]), true);
    act(() => {
      editor
        .chain()
        .focus('end')
        .insertContent({ type: 'image', attrs: { src: mediaDataUrl(MEDIA[0]), media: 0, width: 5, height: 5 } })
        .run();
    });
    const kept = save(ref.current!, { trackedChanges: 'keep' });
    expect(images(kept)[0].marks?.[0]).toMatchObject({ type: 'insertion', author: 'Anna' });
    act(() => {
      editor.commands.rejectAllChanges();
    });
    expect(images(save(ref.current!))).toHaveLength(0);
  });
});
