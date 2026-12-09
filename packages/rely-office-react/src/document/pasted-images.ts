// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { cleanImageRef } from './external-images.js';
import { bytesDataUrl, sniffImageType } from './media.js';
import { TRACK_RECORD } from './track-changes.js';

/** The image types a pasted image may have: those every browser shows and Word reads. */
export const PASTED_IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

/** The largest image fetched for a paste, in bytes, unless the editor is told otherwise. */
export const MAX_PASTED_IMAGE_BYTES = 10 * 1024 * 1024;

/** The most bytes all the images of one paste may take together, unless the editor is told otherwise. */
export const MAX_PASTED_TOTAL_BYTES = 40 * 1024 * 1024;

/** The most images of one paste that are fetched; the others leave their alternative text. */
export const MAX_PASTED_IMAGES = 50;

/** How many pasted images are fetched at the same time. */
export const PASTED_IMAGE_CONCURRENCY = 4;

/** How long fetching a pasted image may take before it is given up, in milliseconds. */
const FETCH_TIMEOUT_MS = 15_000;

/** The bytes of a pasted image, proven to be one of `PASTED_IMAGE_TYPES`. */
export interface PastedImage {
  bytes: Uint8Array;
  contentType: string;
  /** The image's alternative text, or an empty string. */
  alt: string;
}

/**
 * What a pasted image is inserted as: the source it shows with and the media item it names, if
 * any; or, with `ref`, an image the host keeps, drawn from what `ExternalImages.resolve` gives.
 */
export interface AdoptedImage {
  src: string;
  media: number | null;
  ref?: string | null;
}

export interface PastedImagesOptions {
  /**
   * Make a pasted image part of the document: store its bytes and say what it shows with. Null
   * refuses it. By default it is inserted as a `data:` URL that names no media item.
   */
  adopt: ((image: PastedImage) => Promise<AdoptedImage | null>) | null;
  /**
   * Whether an image naming media item `index` with source `src` is this document's own: the
   * item exists and is shown with that source. An image that is not (pasted from a web page or
   * from another document with a `data-media` attribute) is adopted like any pasted image.
   * Without it no index is trusted: every image that names one is adopted as a new image (or
   * leaves its alternative text), so a host whose content names media items passes it.
   */
  isKnownMedia: ((index: number, src: string) => boolean) | null;
  /**
   * Keep a pasted image that names a `ref` and no media item: the host resolves it (see
   * `ExternalImages`), and checks the `ref` is one of its own. Its `src` is dropped, so no address
   * from outside the document stays in it, whatever the HTML gave. False by default, when such an
   * image is adopted from its source like any other; `createRelyDocumentExtensions` sets it when
   * it is given `externalImages`.
   */
  keepRefs: boolean;
  /** The largest image fetched, in bytes. */
  maxBytes: number;
  /** The most bytes all the images of one paste may take together. */
  maxTotalBytes: number;
  /** The most images of one paste that are fetched. */
  maxImages: number;
  /** Fetches an image; the browser's `fetch` by default. */
  fetch: ((url: string, init: RequestInit) => Promise<Response>) | null;
}

interface PendingImage {
  id: number;
  pos: number;
}

interface PastedImagesMeta {
  add?: PendingImage[];
  remove?: number;
}

/** Set on the transactions this plugin makes, which it does not look at again. */
export const pastedImagesKey = new PluginKey<DecorationSet>('relyPastedImages');

/** The meta of the transactions y-prosemirror applies for the other clients. */
const REMOTE_META = 'y-sync$';

const DATA_URL = /^data:([^;,]*)((?:;[^;,]*)*),/i;

/** Whether `src` is a `data:` URL of an image type a pasted image may have. */
export function isAllowedImageDataUrl(src: string): boolean {
  const match = DATA_URL.exec(src);
  return match !== null && PASTED_IMAGE_TYPES.includes((match[1] ?? '').toLowerCase());
}

/**
 * Whether a `data:` URL can be kept as it is: base64 of an allowed type, at most `maxBytes`, and
 * its first bytes proving the type it declares.
 */
function isTrustedDataUrl(src: string, maxBytes: number): boolean {
  const match = DATA_URL.exec(src);
  if (!match || !PASTED_IMAGE_TYPES.includes((match[1] ?? '').toLowerCase())) return false;
  if (!/;base64$/i.test(match[2] ?? '')) return false;
  const payload = src.slice(match[0].length);
  if (Math.floor((payload.length * 3) / 4) > maxBytes) return false;
  try {
    const head = atob(payload.slice(0, 16).replace(/[^A-Za-z0-9+/]/g, ''));
    const bytes = Uint8Array.from(head, (character) => character.charCodeAt(0));
    return sniffImageType(bytes) === (match[1] ?? '').toLowerCase();
  } catch {
    return false;
  }
}

/** Whether a source may be fetched: https, blob and data anywhere, http only from the page's own origin. */
function isFetchable(src: string): boolean {
  if (/^(https:|blob:|data:)/i.test(src)) return true;
  if (!/^http:/i.test(src)) return false;
  const origin = (globalThis as { location?: { origin?: string } }).location?.origin;
  if (!origin || origin === 'null') return false;
  try {
    return new URL(src).origin === origin;
  } catch {
    return false;
  }
}

/** The bytes of a base64 `data:` URL, decoded here rather than fetched, when they fit and prove an allowed type. */
function decodeDataUrl(src: string, maxBytes: number): { bytes: Uint8Array; contentType: string } | null {
  const match = DATA_URL.exec(src);
  if (!match || !/;base64$/i.test(match[2] ?? '')) return null;
  const payload = src.slice(match[0].length).replace(/\s/g, '');
  if (Math.floor((payload.length * 3) / 4) > maxBytes + 2) return null;
  let binary: string;
  try {
    binary = atob(payload);
  } catch {
    return null;
  }
  if (binary.length === 0 || binary.length > maxBytes) return null;
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const contentType = sniffImageType(bytes);
  return PASTED_IMAGE_TYPES.includes(contentType) ? { bytes, contentType } : null;
}

/** Read a response's body, giving up past `maxBytes`. */
async function readBounded(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  const reader = response.body?.getReader();
  if (!reader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length > maxBytes ? null : bytes;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/**
 * The bytes of the image at `src`, when the page may read them (CORS), they are one of
 * `PASTED_IMAGE_TYPES` and they fit in `maxBytes`; null otherwise. Only `https:`, `blob:` and
 * `data:` sources are fetched, and `http:` ones of the page's own origin, with no credentials
 * and no referrer.
 */
export async function fetchPastedImage(
  src: string,
  maxBytes: number,
  fetcher: (url: string, init: RequestInit) => Promise<Response> = (url, init) => globalThis.fetch(url, init),
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const url = src.trim();
  if (!isFetchable(url) || maxBytes <= 0) return null;
  if (/^data:/i.test(url)) return decodeDataUrl(url, maxBytes);
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS) : null;
  try {
    const response = await fetcher(url, {
      mode: 'cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'follow',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response.ok) return null;
    const bytes = await readBounded(response, maxBytes);
    if (!bytes || bytes.length === 0) return null;
    const contentType = sniffImageType(bytes);
    return PASTED_IMAGE_TYPES.includes(contentType) ? { bytes, contentType } : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** The ranges of the final document the transactions changed. */
function changedRanges(transactions: readonly Transaction[]): { from: number; to: number }[] {
  let ranges: { from: number; to: number }[] = [];
  for (const transaction of transactions) {
    ranges = ranges.map(({ from, to }) => ({ from: transaction.mapping.map(from, -1), to: transaction.mapping.map(to, 1) }));
    transaction.mapping.maps.forEach((map, index) => {
      const later = transaction.mapping.slice(index + 1);
      map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
        if (newEnd > newStart) ranges.push({ from: later.map(newStart, -1), to: later.map(newEnd, 1) });
      });
    });
  }
  return ranges;
}

function placeholder(): HTMLElement {
  const element = document.createElement('span');
  element.className = 'rely-image-pending';
  element.setAttribute('aria-busy', 'true');
  return element;
}

function findPending(state: EditorState, id: number): number | null {
  const found = pastedImagesKey.getState(state)?.find(undefined, undefined, (spec) => spec.id === id);
  return found && found.length > 0 ? found[0]!.from : null;
}

/** The part of a Yjs `UndoManager` that decides whether a change joins the last undo step. */
interface UndoCapture {
  lastChange: number;
}

/**
 * Make `tr`, which puts back a pasted image once its bytes are fetched, part of the paste's undo
 * step, so one Ctrl+Z takes the whole paste away however long the fetch took. ProseMirror's
 * history adds a transaction marked `appendedTransaction` to its last step; a Yjs undo manager
 * (in a shared document) adds a change to its last step while it is within its capture time.
 * Track changes still records the image, as it did the paste.
 */
function joinLastUndoStep(tr: Transaction, state: EditorState): void {
  tr.setMeta('appendedTransaction', tr).setMeta(TRACK_RECORD, true);
  const yUndo = state.plugins.find((plugin) => (plugin as unknown as { key: string }).key === 'y-undo$');
  const manager = (yUndo?.getState(state) as { undoManager?: UndoCapture } | undefined)?.undoManager;
  if (manager && manager.lastChange > 0) manager.lastChange = Date.now();
}

/** Runs tasks with at most `limit` at a time. */
function taskQueue(limit: number): (task: () => Promise<void>) => void {
  const waiting: (() => Promise<void>)[] = [];
  let running = 0;
  const next = (): void => {
    while (running < limit && waiting.length > 0) {
      const task = waiting.shift()!;
      running += 1;
      void task()
        .catch(() => undefined)
        .finally(() => {
          running -= 1;
          next();
        });
    }
  };
  return (task) => {
    waiting.push(task);
    next();
  };
}

function textAttr(node: ProseMirrorNode, name: string): string {
  const value: unknown = node.attrs[name];
  return typeof value === 'string' ? value : '';
}

/**
 * Keeps images that point outside the document out of it. An image pasted, dropped or inserted
 * from HTML that is not one of the document's own (`isKnownMedia`) and whose source is not a
 * trusted `data:` URL is taken out at once; its bytes are fetched (when CORS lets the page read
 * them, within `maxBytes`, at most `maxImages` images and `maxTotalBytes` per paste, four at a
 * time) and put back as an image of the document, or, when they cannot be, its alternative text
 * is left in its place. An external source is never kept, so a shared document never holds one
 * the server would delete.
 */
export const RelyPastedImages = Extension.create<PastedImagesOptions>({
  name: 'relyPastedImages',
  addOptions() {
    return {
      adopt: null,
      isKnownMedia: null,
      keepRefs: false,
      maxBytes: MAX_PASTED_IMAGE_BYTES,
      maxTotalBytes: MAX_PASTED_TOTAL_BYTES,
      maxImages: MAX_PASTED_IMAGES,
      fetch: null,
    };
  },
  addProseMirrorPlugins() {
    const options = this.options;
    const enqueue = taskQueue(PASTED_IMAGE_CONCURRENCY);
    let nextId = 1;
    let view: EditorView | null = null;

    /** An image kept by its `ref` (`keepRefs`), which the host draws: its `src` is never kept. */
    const keptByRef = (node: ProseMirrorNode): boolean =>
      node.type.name === 'image' &&
      options.keepRefs &&
      typeof node.attrs.media !== 'number' &&
      cleanImageRef(node.attrs.ref) !== null;

    const needsWork = (node: ProseMirrorNode): boolean => {
      if (node.type.name !== 'image') return false;
      const src = textAttr(node, 'src');
      const media: unknown = node.attrs.media;
      if (typeof media === 'number') return !options.isKnownMedia?.(media, src);
      if (keptByRef(node)) return false;
      return options.adopt !== null || !isTrustedDataUrl(src, options.maxBytes);
    };

    /** Put back what a pending image became: the adopted image, its alternative text or nothing. */
    const finish = (id: number, node: ProseMirrorNode, adopted: AdoptedImage | null): void => {
      if (!view || view.isDestroyed) return;
      const pos = findPending(view.state, id);
      const tr = view.state.tr.setMeta(pastedImagesKey, { remove: id } satisfies PastedImagesMeta);
      if (pos !== null) {
        const alt = textAttr(node, 'alt');
        const ref = cleanImageRef(adopted?.ref);
        if (adopted && ref !== null && adopted.media === null && 'ref' in node.type.spec.attrs!) {
          tr.insert(pos, node.type.create({ ...node.attrs, src: null, media: null, ref }));
        } else if (adopted && (adopted.media !== null || isAllowedImageDataUrl(adopted.src))) {
          tr.insert(pos, node.type.create({ ...node.attrs, src: adopted.src, media: adopted.media, ...('ref' in node.type.spec.attrs! ? { ref: null } : {}) }));
        } else if (alt.trim().length > 0) {
          tr.insertText(alt, pos);
        }
      }
      if (tr.docChanged) joinLastUndoStep(tr, view.state);
      view.dispatch(tr);
    };

    /**
     * The images of one paste, put back in the order of the document: images pasted side by side
     * share a placeholder position, and each one's content goes after the ones before it.
     */
    interface Batch {
      items: { id: number; node: ProseMirrorNode; done: boolean; adopted: AdoptedImage | null }[];
      next: number;
      bytes: number;
    }

    const ready = (batch: Batch, index: number, adopted: AdoptedImage | null): void => {
      const item = batch.items[index]!;
      item.done = true;
      item.adopted = adopted;
      while (batch.next < batch.items.length && batch.items[batch.next]!.done) {
        const { id, node, adopted: result } = batch.items[batch.next]!;
        batch.next += 1;
        finish(id, node, result);
      }
    };

    const settle = async (batch: Batch, index: number): Promise<void> => {
      const { node } = batch.items[index]!;
      const budget = batch;
      let adopted: AdoptedImage | null = null;
      try {
        const limit = Math.min(options.maxBytes, budget.bytes);
        const fetched = await fetchPastedImage(textAttr(node, 'src'), limit, options.fetch ?? undefined);
        if (fetched && fetched.bytes.length <= budget.bytes) {
          budget.bytes -= fetched.bytes.length;
          adopted = options.adopt
            ? await options.adopt({ ...fetched, alt: textAttr(node, 'alt') })
            : { src: bytesDataUrl(fetched.bytes, fetched.contentType), media: null };
        }
      } catch {
        adopted = null;
      }
      ready(batch, index, adopted);
    };

    return [
      new Plugin<DecorationSet>({
        key: pastedImagesKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            let next = set.map(tr.mapping, tr.doc);
            const meta = tr.getMeta(pastedImagesKey) as PastedImagesMeta | undefined;
            if (meta?.add) {
              next = next.add(
                tr.doc,
                meta.add.map(({ id, pos }) => Decoration.widget(pos, placeholder, { id, side: 1 })),
              );
            }
            if (meta?.remove !== undefined) {
              next = next.remove(next.find(undefined, undefined, (spec) => spec.id === meta.remove));
            }
            return next;
          },
        },
        props: {
          decorations: (state) => pastedImagesKey.getState(state),
        },
        view(editorView) {
          view = editorView;
          return {
            destroy() {
              view = null;
            },
          };
        },
        appendTransaction(transactions, _oldState, newState) {
          const local = transactions.filter(
            (transaction) =>
              transaction.docChanged && !transaction.getMeta(pastedImagesKey) && !transaction.getMeta(REMOTE_META),
          );
          if (local.length === 0) return null;
          const found = new Map<number, ProseMirrorNode>();
          const unsourced = new Map<number, ProseMirrorNode>();
          for (const { from, to } of changedRanges(local)) {
            newState.doc.nodesBetween(Math.max(0, from), Math.min(to, newState.doc.content.size), (node, pos) => {
              if (needsWork(node)) found.set(pos, node);
              else if (keptByRef(node) && textAttr(node, 'src') !== '') unsourced.set(pos, node);
              return true;
            });
          }
          if (found.size === 0 && unsourced.size === 0) return null;
          const tr = newState.tr;
          // An image kept by its `ref` loses the address it came with; the size of the document
          // does not change, so the positions found stay valid for the deletions below.
          for (const [pos, node] of unsourced) tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: null });
          if (found.size === 0) return tr;
          const removed: { id: number; node: ProseMirrorNode; pos: number; step: number }[] = [];
          for (const pos of [...found.keys()].sort((first, second) => second - first)) {
            const node = found.get(pos)!;
            tr.delete(pos, pos + node.nodeSize);
            removed.push({ id: nextId++, node, pos, step: tr.steps.length });
          }
          const add = removed.map(({ id, pos, step }) => ({ id, pos: tr.mapping.slice(step).map(pos, -1) }));
          tr.setMeta(pastedImagesKey, { add } satisfies PastedImagesMeta);
          // In the order of the document: the first `maxImages` are fetched, the others give their text.
          const batch: Batch = {
            items: [...removed].reverse().map(({ id, node }) => ({ id, node, done: false, adopted: null })),
            next: 0,
            bytes: options.maxTotalBytes,
          };
          queueMicrotask(() => {
            batch.items.forEach((_item, index) => {
              if (index < options.maxImages) enqueue(() => settle(batch, index));
              else ready(batch, index, null);
            });
          });
          return tr;
        },
      }),
    ];
  },
});
