// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { render, waitFor } from '@testing-library/react';
import { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createRef } from 'react';
import type { DocumentTree } from '../model.js';
import { DocumentEditor, type DocumentEditorHandle } from './document-editor.js';
import { cleanAnchor, createRelyDocumentExtensions, safeCssColor, safeCssFontFamily, safeCssFontSize } from './extensions.js';
import { bytesDataUrl } from './media.js';
import { fetchPastedImage, isAllowedImageDataUrl } from './pasted-images.js';
import { documentTreeToEditor } from './tree-to-editor.js';
import { loadWasm } from '../../test/wasm.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** A fetch that serves `files` by URL and fails the others as a CORS refusal does. */
function fakeFetch(files: Record<string, Uint8Array>, seen: { url: string; init: RequestInit }[] = []): Fetcher {
  return (url, init) => {
    seen.push({ url, init });
    const bytes = files[url];
    if (!bytes) return Promise.reject(new TypeError('Failed to fetch'));
    return Promise.resolve(new Response(bytes.slice(), { status: 200 }));
  };
}

/** A file's bytes through FileReader, which jsdom has where it lacks `Blob.arrayBuffer`. */
function readFile(file: File): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

function images(doc: ProseMirrorNode): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'image') found.push(node.attrs);
  });
  return found;
}

function editorWith(fetcher: Fetcher, adopt?: Parameters<typeof createRelyDocumentExtensions>[0]): Editor {
  return new Editor({
    extensions: createRelyDocumentExtensions({ ...adopt, pastedImages: { fetch: fetcher, ...adopt?.pastedImages } }),
    content: '<p></p>',
  });
}

describe('fetching a pasted image', () => {
  it('reads an image of an allowed type, without credentials or referrer', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const fetched = await fetchPastedImage('https://example.com/a.png', 1_000, fakeFetch({ 'https://example.com/a.png': PNG }, seen));
    expect(fetched).toEqual({ bytes: PNG, contentType: 'image/png' });
    expect(seen[0]!.init).toMatchObject({ mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
  });

  it('refuses other schemes, other types, refused fetches and images over the cap', async () => {
    const files = { 'https://example.com/a.svg': SVG, 'https://example.com/a.png': PNG };
    const seen: { url: string; init: RequestInit }[] = [];
    expect(await fetchPastedImage('javascript:alert(1)', 1_000, fakeFetch(files, seen))).toBeNull();
    expect(await fetchPastedImage('file:///etc/passwd', 1_000, fakeFetch(files, seen))).toBeNull();
    expect(seen).toHaveLength(0);
    expect(await fetchPastedImage('https://example.com/a.svg', 1_000, fakeFetch(files))).toBeNull();
    expect(await fetchPastedImage('https://elsewhere.com/b.png', 1_000, fakeFetch(files))).toBeNull();
    expect(await fetchPastedImage('https://example.com/a.png', PNG.length - 1, fakeFetch(files))).toBeNull();
    const declared: Fetcher = () =>
      Promise.resolve(new Response(PNG.slice(), { headers: { 'content-length': '999999' } }));
    expect(await fetchPastedImage('https://example.com/a.png', 1_000, declared)).toBeNull();
    const failed: Fetcher = () => Promise.resolve(new Response(PNG.slice(), { status: 404 }));
    expect(await fetchPastedImage('https://example.com/a.png', 1_000, failed)).toBeNull();
  });

  it('tells a data: URL of an allowed image type', () => {
    expect(isAllowedImageDataUrl(bytesDataUrl(PNG, 'image/png'))).toBe(true);
    expect(isAllowedImageDataUrl('data:image/svg+xml;base64,AAAA')).toBe(false);
    expect(isAllowedImageDataUrl('https://example.com/a.png')).toBe(false);
  });
});

describe('an image pasted from a web page', () => {
  it('is never inserted with its external source, and comes back as a data: URL', async () => {
    const editor = editorWith(fakeFetch({ 'https://example.com/cat.png': PNG }));
    editor.commands.insertContent('<p>a<img src="https://example.com/cat.png" alt="cat">b</p>');
    expect(images(editor.state.doc)).toEqual([]);
    expect(editor.getHTML()).not.toContain('https://example.com');
    await waitFor(() => expect(images(editor.state.doc)).toHaveLength(1));
    expect(images(editor.state.doc)[0]).toMatchObject({ src: bytesDataUrl(PNG, 'image/png'), alt: 'cat', media: null });
    expect(editor.state.doc.textContent).toBe('ab');
    editor.destroy();
  });

  it('leaves its alternative text when it cannot be read, and nothing without one', async () => {
    const editor = editorWith(fakeFetch({}));
    editor.commands.insertContent('<p>a<img src="https://example.com/cat.png" alt="a cat">b<img src="javascript:alert(1)">c</p>');
    expect(images(editor.state.doc)).toEqual([]);
    await waitFor(() => expect(editor.state.doc.textContent).toBe('aa catbc'));
    expect(images(editor.state.doc)).toEqual([]);
    editor.destroy();
  });

  it('keeps a data: image of an allowed type and drops one of another type', async () => {
    const editor = editorWith(fakeFetch({}));
    const png = bytesDataUrl(PNG, 'image/png');
    editor.commands.insertContent(`<p><img src="${png}"><img src="data:image/svg+xml;base64,AAAA" alt="logo"></p>`);
    expect(images(editor.state.doc).map((attrs) => attrs.src)).toEqual([png]);
    await waitFor(() => expect(editor.state.doc.textContent).toBe('logo'));
    expect(images(editor.state.doc).map((attrs) => attrs.src)).toEqual([png]);
    editor.destroy();
  });

  it('leaves the images of other clients and of the document alone', () => {
    const editor = editorWith(fakeFetch({}), {
      pastedImages: { isKnownMedia: (index, src) => index === 0 && src === 'https://cdn.example.com/media/0' },
    });
    const { schema } = editor.state;
    const remote = schema.nodes.image!.create({ src: 'https://example.com/remote.png' });
    editor.view.dispatch(editor.state.tr.insert(1, remote).setMeta('y-sync$', { isChangeOrigin: true }));
    const owned = schema.nodes.image!.create({ src: 'https://cdn.example.com/media/0', media: 0 });
    editor.view.dispatch(editor.state.tr.insert(1, owned));
    expect(images(editor.state.doc).map((attrs) => attrs.src)).toEqual([
      'https://cdn.example.com/media/0',
      'https://example.com/remote.png',
    ]);
    editor.destroy();
  });
});

describe('an image that names a media item', () => {
  it('pasted from a web page with data-media, is adopted and never keeps its source', async () => {
    const editor = editorWith(fakeFetch({ 'https://evil.example/t.png': PNG }));
    editor.commands.insertContent('<p><img data-media="0" src="https://evil.example/t.png" alt="t"></p>');
    expect(images(editor.state.doc)).toEqual([]);
    await waitFor(() => expect(images(editor.state.doc)).toHaveLength(1));
    expect(images(editor.state.doc)[0]).toMatchObject({ src: bytesDataUrl(PNG, 'image/png'), media: null });
    editor.destroy();
  });

  it("is kept only when it is the document's own, with the source of that item", async () => {
    const own = bytesDataUrl(PNG, 'image/png');
    const known: [number, string][] = [];
    const editor = editorWith(fakeFetch({}), {
      pastedImages: {
        isKnownMedia: (index, src) => {
          known.push([index, src]);
          return index === 0 && src === own;
        },
        adopt: (image) => Promise.resolve({ src: bytesDataUrl(image.bytes, image.contentType), media: 7 }),
      },
    });
    editor.commands.insertContent(`<p><img data-media="0" src="${own}"><img data-media="0" src="${bytesDataUrl(GIF, 'image/gif')}"></p>`);
    expect(images(editor.state.doc)).toEqual([expect.objectContaining({ src: own, media: 0 })]);
    await waitFor(() => expect(images(editor.state.doc)).toHaveLength(2));
    expect(images(editor.state.doc)[1]).toMatchObject({ src: bytesDataUrl(GIF, 'image/gif'), media: 7 });
    expect(known.length).toBeGreaterThanOrEqual(2);
    editor.destroy();
  });
});

describe('a paste of many images', () => {
  it('fetches four at a time, at most maxImages and maxTotalBytes, the rest giving their text', async () => {
    let running = 0;
    let most = 0;
    const slow: Fetcher = async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return new Response(PNG.slice());
    };
    const editor = editorWith(slow, { pastedImages: { maxImages: 6, maxTotalBytes: PNG.length * 5 } });
    const html = Array.from({ length: 8 }, (_, index) => `<img src="https://example.com/${index}.png" alt="[${index}]">`).join('');
    editor.commands.insertContent(`<p>${html}</p>`);
    await waitFor(() => expect(images(editor.state.doc).length + (editor.state.doc.textContent.match(/\[/g)?.length ?? 0)).toBe(8));
    expect(most).toBeLessThanOrEqual(4);
    // Five fit in the bytes of the paste; the sixth is fetched but over them; the last two are past maxImages.
    expect(images(editor.state.doc)).toHaveLength(5);
    expect(editor.state.doc.textContent).toBe('[5][6][7]');
    editor.destroy();
  });

  it('keeps a data: image only when it is small enough and its bytes prove its type', async () => {
    const editor = editorWith(fakeFetch({}), { pastedImages: { maxBytes: PNG.length } });
    const big = bytesDataUrl(new Uint8Array([...PNG, ...PNG]), 'image/png');
    const lying = bytesDataUrl(GIF, 'image/png');
    const svg = bytesDataUrl(SVG, 'image/png');
    editor.commands.insertContent(`<p><img src="${big}" alt="big"><img src="${lying}" alt="lying"><img src="${svg}" alt="svg"></p>`);
    expect(images(editor.state.doc)).toEqual([]);
    // Too large: its text. Mislabelled: put back with the type its bytes prove. Not an image: its text.
    await waitFor(() => expect(editor.state.doc.textContent).toBe('bigsvg'));
    expect(images(editor.state.doc).map((attrs) => attrs.src)).toEqual([bytesDataUrl(GIF, 'image/gif')]);
    editor.destroy();
  });

  it("fetches http: only from the page's own origin", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    expect(await fetchPastedImage('http://elsewhere.example/a.png', 1_000, fakeFetch({}, seen))).toBeNull();
    expect(seen).toHaveLength(0);
    const own = `${location.origin}/a.png`;
    if (own.startsWith('http:')) {
      expect(await fetchPastedImage(own, 1_000, fakeFetch({ [own]: PNG }))).not.toBeNull();
    }
  });
});

describe('an image pasted into the document editor', () => {
  it('becomes an image of the document, through the host check of onImageFile', async () => {
    const tree: DocumentTree = {
      blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }],
      media: [{ index: 0, contentType: 'image/png', bytes: PNG }],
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
    const files: File[] = [];
    vi.stubGlobal('fetch', fakeFetch({ 'https://example.com/a.gif': GIF, 'https://example.com/big.png': PNG }));
    try {
      const ref = createRef<DocumentEditorHandle>();
      render(
        <DocumentEditor
          ref={ref}
          document={documentTreeToEditor(tree).document}
          onImageFile={async (file) => {
            files.push(file);
            return file.size > GIF.length ? null : readFile(file);
          }}
        />,
      );
      await waitFor(() => expect(ref.current?.editor).toBeTruthy());
      const editor = ref.current!.editor!;
      editor.commands.insertContent('<img src="https://example.com/a.gif" alt="dance"><img src="https://example.com/big.png" alt="big">');
      await waitFor(() => expect(images(editor.state.doc)).toHaveLength(1));
      expect(images(editor.state.doc)[0]).toMatchObject({ src: bytesDataUrl(GIF, 'image/gif'), media: 1, alt: 'dance' });
      await waitFor(() => expect(editor.state.doc.textContent).toContain('big'));
      expect(files.map((file) => [file.name, file.type]).sort()).toEqual([
        ['big', 'image/png'],
        ['dance', 'image/gif'],
      ]);
      const saved = ref.current!.getDocument();
      expect(saved.media.map((item) => [item.index, item.contentType])).toEqual([
        [0, 'image/png'],
        [1, 'image/gif'],
      ]);
      const back = ref.current!.getTree();
      expect(JSON.stringify(back.blocks)).toContain('"type":"image"');
      expect(back.media.some((item) => item.contentType === 'image/gif')).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('an image pasted from another document', () => {
  it("takes a new media item unless it is this document's own image", async () => {
    const tree: DocumentTree = {
      blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }],
      media: [{ index: 0, contentType: 'image/png', bytes: PNG }],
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
    vi.stubGlobal('fetch', fakeFetch({ 'https://evil.example/t.png': PNG }));
    try {
      const ref = createRef<DocumentEditorHandle>();
      render(<DocumentEditor ref={ref} document={documentTreeToEditor(tree).document} onImageFile={readFile} />);
      await waitFor(() => expect(ref.current?.editor).toBeTruthy());
      const editor = ref.current!.editor!;
      const own = bytesDataUrl(PNG, 'image/png');
      const other = bytesDataUrl(GIF, 'image/gif');
      editor.commands.insertContent(
        `<img data-media="0" src="${own}"><img data-media="0" src="${other}"><img data-media="0" src="https://evil.example/t.png">`,
      );
      expect(images(editor.state.doc).map((attrs) => [attrs.media, attrs.src])).toEqual([[0, own]]);
      await waitFor(() => expect(images(editor.state.doc)).toHaveLength(3));
      const placed = images(editor.state.doc).map((attrs) => [attrs.media, attrs.src]);
      expect(placed).toEqual([
        [0, own],
        [1, other],
        [2, own],
      ]);
      expect(JSON.stringify(editor.getJSON())).not.toContain('evil.example');
      expect(ref.current!.getDocument().media.map((item) => [item.index, item.contentType])).toEqual([
        [0, 'image/png'],
        [1, 'image/gif'],
        [2, 'image/png'],
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('a pasted anchor the writers would refuse', () => {
  beforeAll(loadWasm);

  it('is dropped, and the document still saves', async () => {
    const tree: DocumentTree = {
      blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }],
      media: [{ index: 0, contentType: 'image/png', bytes: PNG }],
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
    const ref = createRef<DocumentEditorHandle>();
    render(<DocumentEditor ref={ref} document={documentTreeToEditor(tree).document} onImageFile={readFile} />);
    await waitFor(() => expect(ref.current?.editor).toBeTruthy());
    const editor = ref.current!.editor!;
    const own = bytesDataUrl(PNG, 'image/png');
    const position = (offsetEmu: number) => ({ base: 'column', offsetEmu });
    const fractional = { horizontal: position(1.5), vertical: position(0), widthEmu: 914_400, heightEmu: 914_400, wrap: { type: 'around' }, distanceEmu: [0, 0, 0, 0] };
    const threeBands = { ...fractional, horizontal: position(0), wrap: { type: 'contour', outline: { left: [0, 1, 2], right: [9, 9, 9] } } };
    const attribute = (value: object) => JSON.stringify(value).replace(/"/g, '&quot;');
    editor.commands.insertContent(
      `<img data-media="0" src="${own}" data-anchor="${attribute(fractional)}"><img data-media="0" src="${own}" data-anchor="${attribute(threeBands)}">`,
    );
    expect(images(editor.state.doc).map((attrs) => attrs.anchor)).toEqual([null, null]);
    const docx = ref.current!.saveDocx();
    expect(docx.length).toBeGreaterThan(0);
  });
});

describe('an image naming a media item, without isKnownMedia', () => {
  it('is never trusted: even a safe data: image comes back as a new image', async () => {
    const editor = editorWith(fakeFetch({}));
    const own = bytesDataUrl(PNG, 'image/png');
    editor.commands.insertContent(`<p><img data-media="3" src="${own}"></p>`);
    expect(images(editor.state.doc)).toEqual([]);
    await waitFor(() => expect(images(editor.state.doc)).toHaveLength(1));
    expect(images(editor.state.doc)[0]).toMatchObject({ src: own, media: null });
    editor.destroy();
  });
});

describe('styles pasted from a web page', () => {
  it('keep plain font names and anchors and drop the rest', () => {
    expect(safeCssFontFamily('"Times New Roman"')).toBe('Times New Roman');
    expect(safeCssFontFamily('Noto Sans 日本語')).toBe('Noto Sans 日本語');
    expect(safeCssFontFamily("a;b url(x) /* '")).toBeNull();
    expect(safeCssFontFamily('x'.repeat(65))).toBeNull();
    const anchor = {
      horizontal: { base: 'column', offsetEmu: 0, align: 'end' },
      vertical: { base: 'paragraph', offsetEmu: -12_700 },
      widthEmu: 914_400,
      heightEmu: 457_200,
      wrap: { type: 'contour', outline: { left: Array.from({ length: 16 }, (_, band) => band), right: Array<number>(16).fill(255) } },
      distanceEmu: [0, 0, 114_300, 114_300],
    };
    expect(cleanAnchor({ ...anchor, extra: '<script>' })).toEqual(anchor);
    expect(cleanAnchor({ ...anchor, wrap: { type: 'square' } })).toBeNull();
    expect(cleanAnchor({ ...anchor, widthEmu: 'wide' })).toBeNull();
    expect(cleanAnchor({ ...anchor, horizontal: { base: 'page', offsetEmu: 1e12 } })).toBeNull();
    expect(cleanAnchor({ ...anchor, distanceEmu: [0, 0, 0] })).toBeNull();
    expect(cleanAnchor({ ...anchor, wrap: { type: 'contour', outline: { left: [300], right: [] } } })).toBeNull();
    // What the docx and odt writers refuse: a fraction of an EMU, an outline of other than 16 bands, past 224 inches.
    expect(cleanAnchor({ ...anchor, horizontal: { base: 'page', offsetEmu: 1.5 } })).toBeNull();
    expect(cleanAnchor({ ...anchor, wrap: { type: 'contour', outline: { left: [0, 1, 2], right: [9, 9, 9] } } })).toBeNull();
    expect(cleanAnchor({ ...anchor, widthEmu: 204_825_601 })).toBeNull();
    expect(cleanAnchor({ ...anchor, widthEmu: 204_825_600 })).not.toBeNull();
    const editor = editorWith(fakeFetch({}));
    editor.commands.insertContent(`<p><span style="font-family: 'a;b'">t</span></p>`);
    expect(JSON.stringify(editor.getJSON())).not.toContain('a;b');
    editor.destroy();
  });

  it('keep plain colours and sizes and drop the rest', () => {
    expect(safeCssColor('#ff0000')).toBe('#ff0000');
    expect(safeCssColor('#ff00f')).toBeNull();
    expect(safeCssColor('#ff00ff0')).toBeNull();
    expect(safeCssColor('rgb(255, 0, 0)')).toBe('rgb(255, 0, 0)');
    expect(safeCssColor('red')).toBe('red');
    expect(safeCssColor('var(--brand)')).toBeNull();
    expect(safeCssColor('url(https://example.com/x)')).toBeNull();
    expect(safeCssColor('expression(alert(1))')).toBeNull();
    expect(safeCssFontSize('12pt')).toBe('12pt');
    expect(safeCssFontSize('1.5em')).toBe('1.5em');
    expect(safeCssFontSize('large')).toBe('large');
    expect(safeCssFontSize('calc(1px + 2px)')).toBeNull();
    expect(safeCssFontSize('var(--size)')).toBeNull();
  });
});
