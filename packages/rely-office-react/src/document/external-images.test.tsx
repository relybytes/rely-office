// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createRef } from 'react';
import type { DocumentTree } from '../model.js';
import { DocumentEditor, type DocumentEditorHandle } from './document-editor.js';
import { editorToDocumentTree } from './editor-to-tree.js';
import { createRelyDocumentExtensions } from './extensions.js';
import type { ExternalImages } from './external-images.js';
import { documentTreeToEditor } from './tree-to-editor.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function emptyTree(): DocumentTree {
  return {
    blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'Testo' }] }],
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

const withImage = (attrs: Record<string, unknown>): JSONContent => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }, { type: 'image', attrs }, { type: 'text', text: 'b' }] }],
});

function images(doc: ProseMirrorNode): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'image') found.push(node.attrs);
  });
  return found;
}

/** An editor drawn in the page, so its node views run. */
function mountEditor(content: JSONContent, externalImages?: ExternalImages): { editor: Editor; element: HTMLElement } {
  const element = document.createElement('div');
  document.body.appendChild(element);
  const editor = new Editor({ element, extensions: createRelyDocumentExtensions({ externalImages }), content });
  return { editor, element };
}

describe('images the host keeps', () => {
  it('are drawn from what resolve gives, asked again with refresh after a failed load, then shown unavailable', async () => {
    const calls: [string, boolean][] = [];
    const resolve = (ref: string, { refresh }: { refresh: boolean }) => {
      calls.push([ref, refresh]);
      return Promise.resolve(refresh ? `https://cdn.example/${ref}?fresh` : `https://cdn.example/${ref}`);
    };
    const { editor, element } = mountEditor(withImage({ ref: 'foto-1', alt: 'Foto' }), { resolve });
    try {
      const wrapper = element.querySelector('.rely-image') as HTMLElement;
      expect(wrapper.dataset.state).toBe('loading');
      expect(wrapper.querySelector('.rely-image-placeholder')?.textContent).toBe('Loading image');
      const image = wrapper.querySelector('img')!;
      await waitFor(() => expect(image.getAttribute('src')).toBe('https://cdn.example/foto-1'));
      expect(wrapper.dataset.state).toBeUndefined();
      expect(image.hidden).toBe(false);
      expect(image.dataset.ref).toBe('foto-1');

      image.dispatchEvent(new Event('error'));
      await waitFor(() => expect(image.getAttribute('src')).toBe('https://cdn.example/foto-1?fresh'));
      expect(calls).toEqual([
        ['foto-1', false],
        ['foto-1', true],
      ]);

      image.dispatchEvent(new Event('error'));
      expect(wrapper.dataset.state).toBe('unavailable');
      expect(wrapper.querySelector('.rely-image-placeholder')?.textContent).toBe('Image unavailable');
      expect(wrapper.querySelector('.rely-image-placeholder')?.getAttribute('aria-label')).toBe('Foto: Image unavailable');
      expect(calls).toHaveLength(2);
    } finally {
      editor.destroy();
      element.remove();
    }
  });

  it('show the unavailable placeholder, in the host words, when resolve gives nothing or fails', async () => {
    for (const resolve of [() => Promise.resolve(null), () => Promise.reject(new Error('403'))]) {
      const { editor, element } = mountEditor(withImage({ ref: 'x' }), {
        resolve,
        labels: { loading: 'Caricamento', unavailable: 'Immagine non disponibile' },
      });
      try {
        const wrapper = element.querySelector('.rely-image') as HTMLElement;
        expect(wrapper.textContent).toBe('Caricamento');
        await waitFor(() => expect(wrapper.dataset.state).toBe('unavailable'));
        expect(wrapper.textContent).toBe('Immagine non disponibile');
      } finally {
        editor.destroy();
        element.remove();
      }
    }
    // Without externalImages there is no one to ask.
    const { editor, element } = mountEditor(withImage({ ref: 'x' }));
    try {
      expect((element.querySelector('.rely-image') as HTMLElement).dataset.state).toBe('unavailable');
    } finally {
      editor.destroy();
      element.remove();
    }
  });

  it('keep their ref through HTML, as data-ref, and a pasted one is kept only with externalImages', async () => {
    const resolve = () => Promise.resolve('https://cdn.example/a');
    const first = new Editor({ extensions: createRelyDocumentExtensions({ externalImages: { resolve } }), content: withImage({ ref: 'r-1', alt: 'A' }) });
    const html = first.getHTML();
    first.destroy();
    expect(html).toContain('data-ref="r-1"');
    expect(html).not.toContain('src=');

    const kept = new Editor({ extensions: createRelyDocumentExtensions({ externalImages: { resolve } }), content: '<p></p>' });
    try {
      kept.commands.insertContent(html);
      await new Promise((done) => setTimeout(done, 0));
      expect(images(kept.state.doc)).toMatchObject([{ ref: 'r-1', media: null, alt: 'A' }]);
    } finally {
      kept.destroy();
    }

    // An editor that resolves no ref does not keep one pasted: the image leaves its text.
    const plain = new Editor({ extensions: createRelyDocumentExtensions(), content: '<p></p>' });
    try {
      plain.commands.insertContent(html);
      await waitFor(() => expect(plain.state.doc.textContent).toBe('aAb'));
      expect(images(plain.state.doc)).toEqual([]);
    } finally {
      plain.destroy();
    }
  });

  it('lose the address a pasted one comes with, keeping only the ref', async () => {
    const resolve = () => Promise.resolve('https://cdn.example/a');
    const fetch = vi.fn();
    const editor = new Editor({
      extensions: createRelyDocumentExtensions({ externalImages: { resolve }, pastedImages: { fetch } }),
      content: '<p></p>',
    });
    try {
      editor.commands.insertContent('<p><img src="https://evil.example/t.png" data-ref="r1" alt="x"></p>');
      await new Promise((done) => setTimeout(done, 0));
      expect(images(editor.state.doc)).toMatchObject([{ ref: 'r1', src: null, media: null, alt: 'x' }]);
      expect(editor.getHTML()).not.toContain('evil.example');
      expect(editor.getHTML()).toContain('data-ref="r1"');
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      editor.destroy();
    }
  });

  it('come from pasted HTML through the fetch and the host upload', async () => {
    const editor = new Editor({
      extensions: createRelyDocumentExtensions({
        externalImages: { resolve: () => Promise.resolve(null) },
        pastedImages: {
          fetch: () => Promise.resolve(new Response(PNG.slice(), { status: 200 })),
          adopt: (image) => Promise.resolve(image.alt === 'no' ? null : { src: '', media: null, ref: `up-${image.alt}` }),
        },
      }),
      content: '<p></p>',
    });
    try {
      editor.commands.insertContent('<p><img src="https://example.com/cat.png" alt="cat"><img src="https://example.com/x.png" alt="no"></p>');
      await waitFor(() => expect(images(editor.state.doc)).toHaveLength(1));
      expect(images(editor.state.doc)[0]).toMatchObject({ ref: 'up-cat', media: null, src: null });
      await waitFor(() => expect(editor.state.doc.textContent).toBe('no'));
    } finally {
      editor.destroy();
    }
  });

  it('become their alternative text in the document tree, or nothing', () => {
    const { document } = documentTreeToEditor(emptyTree());
    const tree = (attrs: Record<string, unknown>) => editorToDocumentTree({ ...document, content: withImage(attrs) }).blocks;
    expect(tree({ ref: 'r', alt: 'Logo' })).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'Logo' }, { type: 'text', text: 'b' }] },
    ]);
    expect(tree({ ref: 'r', alt: null })).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] },
    ]);
  });

  it('are uploaded by the host when an image file is inserted, with no bytes in the document', async () => {
    const uploaded: File[] = [];
    let answer: string | null = 'drive-42';
    const ref = createRef<DocumentEditorHandle>();
    render(
      <DocumentEditor
        ref={ref}
        document={documentTreeToEditor(emptyTree()).document}
        externalImages={{
          resolve: (id) => Promise.resolve(`https://cdn.example/${id}`),
          upload: (file) => {
            uploaded.push(file);
            return Promise.resolve(answer);
          },
        }}
      />,
    );
    await waitFor(() => expect(ref.current?.editor).toBeTruthy());
    const editor = ref.current!.editor!;
    editor.commands.setTextSelection(1);
    const input = screen.getByTestId('rely-image-input');
    fireEvent.change(input, { target: { files: [new File([PNG], 'foto.png', { type: 'image/png' })] } });
    await waitFor(() => expect(images(editor.state.doc)).toHaveLength(1));
    expect(uploaded.map((file) => file.name)).toEqual(['foto.png']);
    expect(images(editor.state.doc)[0]).toMatchObject({ ref: 'drive-42', media: null, alt: 'foto.png' });
    expect(ref.current!.getDocument().media).toEqual([]);
    await waitFor(() => expect(document.querySelector('img[data-ref="drive-42"]')?.getAttribute('src')).toBe('https://cdn.example/drive-42'));

    answer = null;
    fireEvent.change(input, { target: { files: [new File([PNG], 'altra.png', { type: 'image/png' })] } });
    await waitFor(() => expect(uploaded).toHaveLength(2));
    await new Promise((done) => setTimeout(done, 0));
    expect(images(editor.state.doc)).toHaveLength(1);
  });
});
