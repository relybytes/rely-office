// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Images the host keeps outside the document: the image node names them by `ref`, a string only
// the host understands, and the host turns it into an address to show when the image is drawn.

/** What `resolve` is asked for. */
export interface ExternalImageResolveOptions {
  /**
   * True on the second try, after the address the first one gave failed to load (an expired
   * signed URL): the host makes a fresh one instead of handing back a cached one.
   */
  refresh: boolean;
}

/** The words an image held by the host shows while it has no picture. */
export interface ExternalImageLabels {
  /** While `resolve` runs; "Loading image" by default. */
  loading?: string;
  /** When it gave nothing or the address did not load twice; "Image unavailable" by default. */
  unavailable?: string;
}

/**
 * Images the host stores itself, named in the document by a `ref` instead of bytes in
 * `document.media`: an upload id, a Drive file id, a path. The editor never reads a `ref`; it
 * hands it to `resolve` and shows what comes back.
 */
export interface ExternalImages {
  /**
   * The address an image of `ref` is shown from (an https, blob or data URL), or null when the
   * host has no such image or the viewer may not see it. A `ref` can come from pasted HTML
   * (`data-ref`), so the host checks that it is one of its own before answering.
   */
  resolve(ref: string, options: ExternalImageResolveOptions): Promise<string | null>;
  /**
   * Store an image file chosen, pasted or dropped, or fetched from pasted HTML, and give its
   * `ref`; null inserts nothing. Without it images go into `document.media` as bytes.
   */
  upload?(file: File): Promise<string | null>;
  labels?: ExternalImageLabels;
}

export const DEFAULT_EXTERNAL_IMAGE_LABELS: Required<ExternalImageLabels> = {
  loading: 'Loading image',
  unavailable: 'Image unavailable',
};

/** The longest `ref` kept, in characters: a longer `data-ref` from pasted HTML is dropped. */
export const MAX_IMAGE_REF_LENGTH = 2048;

/** A `ref` as the image keeps it: a non-empty string of at most `MAX_IMAGE_REF_LENGTH`; null otherwise. */
export function cleanImageRef(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const ref = value.trim();
  return ref.length > 0 && ref.length <= MAX_IMAGE_REF_LENGTH ? ref : null;
}
