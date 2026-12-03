// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { bytesDataUrl, sniffImageType } from './media.js';

/** The image types a pasted image may have: those every browser shows and Word reads. */
export const PASTED_IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

/** The largest image fetched for a paste, in bytes, unless the editor is told otherwise. */
export const MAX_PASTED_IMAGE_BYTES = 10 * 1024 * 1024;

/** How long fetching a pasted image may take before it is given up, in milliseconds. */
const FETCH_TIMEOUT_MS = 15_000;

/** The bytes of a pasted image, proven to be one of `PASTED_IMAGE_TYPES`. */
export interface PastedImage {
  bytes: Uint8Array;
  contentType: string;
  /** The image's alternative text, or an empty string. */
  alt: string;
}

/** What a pasted image is inserted as: the source it shows with and the media item it names, if any. */
export interface AdoptedImage {
  src: string;
  media: number | null;
}

export interface PastedImagesOptions {
  /**
   * Make a pasted image part of the document: store its bytes and say what it shows with. Null
   * refuses it. By default it is inserted as a `data:` URL that names no media item.
   */
  adopt: ((image: PastedImage) => Promise<AdoptedImage | null>) | null;
  /** The largest image fetched, in bytes. */
  maxBytes: number;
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

const DATA_URL = /^data:([^;,]*)(;[^,]*)?,/i;

/** Whether `src` is a `data:` URL of an image type a pasted image may have. */
export function isAllowedImageDataUrl(src: string): boolean {
  const match = DATA_URL.exec(src);
  return match !== null && PASTED_IMAGE_TYPES.includes((match[1] ?? '').toLowerCase());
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
 * `PASTED_IMAGE_TYPES` and they fit in `maxBytes`; null otherwise. Only `http:`, `https:`,
 * `blob:` and `data:` sources are fetched, with no credentials and no referrer.
 */
export async function fetchPastedImage(
  src: string,
  maxBytes: number,
  fetcher: (url: string, init: RequestInit) => Promise<Response> = (url, init) => globalThis.fetch(url, init),
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  if (!/^(https?:|blob:|data:)/i.test(src.trim())) return null;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS) : null;
  try {
    const response = await fetcher(src.trim(), {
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

/**
 * Keeps images that point outside the document out of it. An image pasted, dropped or inserted
 * from HTML with a source that is not a `data:` URL of `PASTED_IMAGE_TYPES` is taken out at once;
 * its bytes are fetched (when CORS lets the page read them, within `maxBytes`) and put back as a
 * `data:` URL, or, when they cannot be, its alternative text is left in its place. An external
 * source is never kept, so a shared document never holds one the server would delete.
 */
export const RelyPastedImages = Extension.create<PastedImagesOptions>({
  name: 'relyPastedImages',
  addOptions() {
    return { adopt: null, maxBytes: MAX_PASTED_IMAGE_BYTES, fetch: null };
  },
  addProseMirrorPlugins() {
    const options = this.options;
    let nextId = 1;
    let view: EditorView | null = null;

    const needsWork = (node: ProseMirrorNode): boolean => {
      if (node.type.name !== 'image' || node.attrs.media !== null) return false;
      const src = typeof node.attrs.src === 'string' ? node.attrs.src : '';
      return options.adopt !== null || !isAllowedImageDataUrl(src);
    };

    const settle = async (id: number, node: ProseMirrorNode): Promise<void> => {
      const src = typeof node.attrs.src === 'string' ? node.attrs.src : '';
      const alt = typeof node.attrs.alt === 'string' ? node.attrs.alt : '';
      let adopted: AdoptedImage | null = null;
      try {
        const fetched = await fetchPastedImage(src, options.maxBytes, options.fetch ?? undefined);
        if (fetched) {
          adopted = options.adopt
            ? await options.adopt({ ...fetched, alt })
            : { src: bytesDataUrl(fetched.bytes, fetched.contentType), media: null };
        }
      } catch {
        adopted = null;
      }
      if (!view || view.isDestroyed) return;
      const pos = findPending(view.state, id);
      const tr = view.state.tr.setMeta(pastedImagesKey, { remove: id } satisfies PastedImagesMeta);
      if (pos !== null) {
        if (adopted && (adopted.media !== null || isAllowedImageDataUrl(adopted.src))) {
          tr.insert(pos, node.type.create({ ...node.attrs, src: adopted.src, media: adopted.media }));
        } else if (alt.trim().length > 0) {
          tr.insertText(alt, pos);
        }
      }
      view.dispatch(tr);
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
                meta.add.map(({ id, pos }) => Decoration.widget(pos, placeholder, { id, side: -1 })),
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
          for (const { from, to } of changedRanges(local)) {
            newState.doc.nodesBetween(Math.max(0, from), Math.min(to, newState.doc.content.size), (node, pos) => {
              if (needsWork(node)) found.set(pos, node);
              return true;
            });
          }
          if (found.size === 0) return null;
          const tr = newState.tr;
          const removed: { id: number; node: ProseMirrorNode; pos: number; step: number }[] = [];
          for (const pos of [...found.keys()].sort((first, second) => second - first)) {
            const node = found.get(pos)!;
            tr.delete(pos, pos + node.nodeSize);
            removed.push({ id: nextId++, node, pos, step: tr.steps.length });
          }
          const add = removed.map(({ id, pos, step }) => ({ id, pos: tr.mapping.slice(step).map(pos, -1) }));
          tr.setMeta(pastedImagesKey, { add } satisfies PastedImagesMeta);
          queueMicrotask(() => {
            for (const { id, node } of removed) void settle(id, node);
          });
          return tr;
        },
      }),
    ];
  },
});
