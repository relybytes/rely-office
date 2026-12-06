// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Images put on a board: recognised by their bytes, never their name; SVG refused; every image
// drawn again on a canvas so it carries no EXIF or GPS data, its long side at most 4,096 pixels.

/** The longest side of an image on a board, in pixels. */
export const MAX_IMAGE_SIDE = 4096;
/** The most bytes of one image after it is encoded again. */
export const MAX_BOARD_IMAGE_BYTES = 5 * 1024 * 1024;

export type BoardImageType = 'png' | 'jpg' | 'gif' | 'webp';

/** Why an image was refused. */
export type BoardImageRefusal = 'svg' | 'type' | 'unreadable' | 'tooLarge';

export class BoardImageError extends Error {
  constructor(readonly reason: BoardImageRefusal) {
    super(`image refused: ${reason}`);
  }
}

/** What the first bytes of a file prove it is; `svg` for an SVG document, null for anything else. */
export function sniffBoardImage(bytes: Uint8Array): BoardImageType | 'svg' | null {
  const starts = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (starts(0xff, 0xd8, 0xff)) return 'jpg';
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'gif';
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'webp';
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'svg';
  return null;
}

/** The SHA-256 of bytes in lower-case hexadecimal. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** An image ready for a board: its member path, bytes and size in pixels. */
export interface PreparedBoardImage {
  path: string;
  bytes: Uint8Array;
  width: number;
  height: number;
}

const MIME: Record<BoardImageType, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

async function canvasBytes(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Uint8Array | null> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}

/**
 * Check an image and encode it again: refused when it is SVG, not PNG, JPEG, GIF or WebP by its
 * bytes, or cannot be decoded. A photo is written as JPEG and anything else as PNG, the long side
 * brought to 4,096 pixels and the quality lowered until it fits 5 MB.
 */
export async function prepareBoardImage(bytes: Uint8Array): Promise<PreparedBoardImage> {
  const type = sniffBoardImage(bytes);
  if (type === 'svg') throw new BoardImageError('svg');
  if (type === null) throw new BoardImageError('type');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: MIME[type] }));
  } catch {
    throw new BoardImageError('unreadable');
  }
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new BoardImageError('unreadable');
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const photo = type === 'jpg';
  let encoded: Uint8Array | null = null;
  let extension: BoardImageType = photo ? 'jpg' : 'png';
  if (photo) {
    for (const quality of [0.9, 0.8, 0.7, 0.6, 0.5]) {
      encoded = await canvasBytes(canvas, 'image/jpeg', quality);
      if (encoded && encoded.length <= MAX_BOARD_IMAGE_BYTES) break;
    }
  } else {
    encoded = await canvasBytes(canvas, 'image/png');
    if (encoded && encoded.length > MAX_BOARD_IMAGE_BYTES) {
      extension = 'jpg';
      encoded = await canvasBytes(canvas, 'image/jpeg', 0.8);
    }
  }
  if (!encoded || sniffBoardImage(encoded) === null) throw new BoardImageError('unreadable');
  if (encoded.length > MAX_BOARD_IMAGE_BYTES) throw new BoardImageError('tooLarge');
  return { path: `media/${await sha256Hex(encoded)}.${extension}`, bytes: encoded, width, height };
}

/** A `blob:` address of an image's bytes, for an `<image>`; revoke it when done. */
export function imageUrl(path: string, bytes: Uint8Array): string {
  const extension = path.slice(path.lastIndexOf('.') + 1) as BoardImageType;
  return URL.createObjectURL(new Blob([bytes as BlobPart], { type: MIME[extension] ?? 'application/octet-stream' }));
}
