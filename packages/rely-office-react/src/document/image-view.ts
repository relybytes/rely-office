// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import type { NodeViewRenderer } from '@tiptap/core';

import type { ImageAnchor, PictureLook } from '../model.js';
import { DEFAULT_EXTERNAL_IMAGE_LABELS, cleanImageRef, type ExternalImages } from './external-images.js';

/** The smallest an image is dragged to, in CSS pixels. */
export const MINIMUM_IMAGE_SIZE = 16;

/** How far from the left a floating image placed by an offset sits before it goes right. */
const RIGHT_HALF_EMU = 2_743_200;

/**
 * Where a floating image goes in the editor's flowing text: beside the text on its left or its
 * right, or on a line of its own; `inline` for an image in the line.
 */
export function floatingSide(anchor: ImageAnchor | null | undefined): 'inline' | 'left' | 'right' | 'center' {
  if (!anchor) return 'inline';
  const { align, offsetEmu } = anchor.horizontal;
  if (align === 'end') return 'right';
  if (align === 'center') return 'center';
  if (align === 'start') return 'left';
  return offsetEmu > RIGHT_HALF_EMU ? 'right' : 'left';
}

/** The size an image takes when dragged by its corner, its proportions kept. */
export function resizedImage(
  start: { width: number; height: number },
  deltaX: number,
  maximumWidth: number,
): { width: number; height: number } {
  const ratio = start.width > 0 ? start.height / start.width : 1;
  const width = Math.round(Math.min(Math.max(MINIMUM_IMAGE_SIZE, start.width + deltaX), Math.max(MINIMUM_IMAGE_SIZE, maximumWidth)));
  return { width, height: Math.max(1, Math.round(width * ratio)) };
}

/**
 * How a picture of `width` by `height` pixels is drawn as Word draws it: the whole image
 * stretched so the part its crop keeps fills the frame, then turned and mirrored.
 */
export function pictureStyle(
  picture: PictureLook | null | undefined,
  width: number,
  height: number,
): { frame: { width: string; height: string; transform: string }; image: { width: string; height: string; marginLeft: string; marginTop: string } } {
  const [left, top, right, bottom] = (picture?.crop ?? [0, 0, 0, 0]).map((side) => side / 100_000);
  const keptWidth = Math.max(0.01, 1 - left - right);
  const keptHeight = Math.max(0.01, 1 - top - bottom);
  const wholeWidth = width / keptWidth;
  const wholeHeight = height / keptHeight;
  const turns: string[] = [];
  if (picture?.rotation) turns.push(`rotate(${picture.rotation / 60_000}deg)`);
  if (picture?.flipHorizontal || picture?.flipVertical) {
    turns.push(`scale(${picture.flipHorizontal ? -1 : 1}, ${picture.flipVertical ? -1 : 1})`);
  }
  const pixels = (value: number) => `${Math.round(value * 100) / 100}px`;
  return {
    frame: { width: pixels(width), height: pixels(height), transform: turns.join(' ') },
    image: {
      width: pixels(wholeWidth),
      height: pixels(wholeHeight),
      marginLeft: pixels(-left * wholeWidth),
      marginTop: pixels(-top * wholeHeight),
    },
  };
}

/**
 * An image with a handle at its corner that resizes it, proportions kept, as Word does. An image
 * named by `ref` and not by `media` is the host's: it shows a placeholder while
 * `externalImages.resolve` runs, then the address it gives; when that fails to load it asks once
 * more with `refresh: true`, and shows the unavailable placeholder after a second failure, a
 * null answer or a rejected promise, or when the editor has no `externalImages`.
 */
export const imageNodeView: NodeViewRenderer = ({ node: initial, getPos, editor, extension }) => {
  let node = initial;
  const external = ((extension.options as { externalImages?: ExternalImages | null }).externalImages ?? null);
  const wrapper = document.createElement('span');
  wrapper.className = 'rely-image';
  const image = document.createElement('img');
  // A cropped, turned or mirrored picture is drawn in a frame of its own size.
  const frame = document.createElement('span');
  frame.className = 'rely-image-frame';
  const handle = document.createElement('span');
  handle.className = 'rely-image-handle';
  handle.setAttribute('aria-hidden', 'true');
  wrapper.append(image, handle);
  const placeholder = document.createElement('span');
  placeholder.className = 'rely-image-placeholder';
  placeholder.setAttribute('role', 'img');

  // The `ref` shown, the request whose answer counts, and whether the refresh was asked already.
  let shownRef: string | null = null;
  let request = 0;
  let refreshed = false;
  const showState = (state: 'loading' | 'unavailable' | null) => {
    if (state === null) {
      delete wrapper.dataset.state;
      placeholder.remove();
      image.hidden = false;
      return;
    }
    const labels = { ...DEFAULT_EXTERNAL_IMAGE_LABELS, ...external?.labels };
    const text = state === 'loading' ? labels.loading : labels.unavailable;
    wrapper.dataset.state = state;
    placeholder.textContent = text;
    const alt = node.attrs.alt as string | null;
    placeholder.setAttribute('aria-label', alt ? `${alt}: ${text}` : text);
    image.hidden = true;
    if (placeholder.parentElement !== wrapper) wrapper.insertBefore(placeholder, handle);
  };
  const resolveRef = (ref: string, refresh: boolean) => {
    request += 1;
    const asked = request;
    if (!external) {
      showState('unavailable');
      return;
    }
    if (!refresh) showState('loading');
    let answer: Promise<string | null>;
    try {
      answer = Promise.resolve(external.resolve(ref, { refresh }));
    } catch {
      answer = Promise.resolve(null);
    }
    void answer
      .catch(() => null)
      .then((url) => {
        if (asked !== request) return;
        if (typeof url !== 'string' || url.length === 0) {
          showState('unavailable');
          return;
        }
        image.src = url;
        showState(null);
      });
  };
  image.addEventListener('error', () => {
    if (shownRef === null) return;
    if (refreshed) {
      showState('unavailable');
      return;
    }
    refreshed = true;
    resolveRef(shownRef, true);
  });
  const sized = (width: number | null, height: number | null) => {
    const picture = node.attrs.picture as PictureLook | null;
    const framed = picture !== null && picture !== undefined && width !== null && height !== null;
    if (!framed) {
      if (image.parentElement === frame) wrapper.replaceChild(image, frame);
      frame.style.cssText = '';
      image.style.marginLeft = '';
      image.style.marginTop = '';
      image.style.width = width ? `${width}px` : '';
      image.style.height = height ? `${height}px` : '';
      return;
    }
    if (image.parentElement !== frame) {
      wrapper.replaceChild(frame, image);
      frame.append(image);
    }
    const style = pictureStyle(picture, width, height);
    Object.assign(frame.style, { display: 'inline-block', overflow: 'hidden', verticalAlign: 'bottom', ...style.frame });
    Object.assign(image.style, { maxWidth: 'none', ...style.image });
  };

  const draw = () => {
    const { src, alt, title, width, height } = node.attrs as Record<string, string | number | null>;
    const ref = node.attrs.media === null || node.attrs.media === undefined ? cleanImageRef(node.attrs.ref) : null;
    if (ref === null) {
      if (shownRef !== null) {
        shownRef = null;
        request += 1;
        showState(null);
      }
      image.src = String(src ?? '');
    } else if (ref !== shownRef) {
      shownRef = ref;
      refreshed = false;
      image.removeAttribute('src');
      resolveRef(ref, false);
    }
    if (alt) image.alt = String(alt);
    else image.removeAttribute('alt');
    if (title) image.title = String(title);
    else image.removeAttribute('title');
    sized(width ? Number(width) : null, height ? Number(height) : null);
    const anchor = node.attrs.anchor as ImageAnchor | null;
    wrapper.dataset.float = floatingSide(anchor);
    wrapper.dataset.wrap = anchor?.wrap.type ?? 'inline';
    if (node.attrs.media !== null && node.attrs.media !== undefined) image.dataset.media = String(node.attrs.media);
    if (ref === null) delete image.dataset.ref;
    else image.dataset.ref = ref;
  };
  draw();

  handle.addEventListener('mousedown', (event) => {
    if (!editor.isEditable) return;
    event.preventDefault();
    event.stopPropagation();
    const box = (image.parentElement === frame ? frame : image).getBoundingClientRect();
    const start = {
      width: box.width || Number(node.attrs.width) || image.naturalWidth || 100,
      height: box.height || Number(node.attrs.height) || image.naturalHeight || 100,
    };
    const maximum = (editor.view.dom as HTMLElement).clientWidth || Number.POSITIVE_INFINITY;
    const origin = event.clientX;
    let size = start;
    const move = (moved: MouseEvent) => {
      size = resizedImage(start, moved.clientX - origin, maximum);
      sized(size.width, size.height);
    };
    const finish = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', finish);
      const position = typeof getPos === 'function' ? getPos() : undefined;
      if (position === undefined) return;
      const anchor = node.attrs.anchor as ImageAnchor | null;
      const anchored = anchor ? { anchor: { ...anchor, widthEmu: size.width * 9_525, heightEmu: size.height * 9_525 } } : {};
      editor.view.dispatch(editor.view.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, ...size, ...anchored }));
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', finish);
  });

  return {
    dom: wrapper,
    update: (updated) => {
      if (updated.type !== node.type) return false;
      node = updated;
      draw();
      return true;
    },
    selectNode: () => wrapper.classList.add('ProseMirror-selectednode'),
    deselectNode: () => wrapper.classList.remove('ProseMirror-selectednode'),
    stopEvent: (event) => event.target === handle,
    ignoreMutation: () => true,
    destroy: () => {
      // An answer that comes after the image is gone is not drawn.
      request += 1;
    },
  };
};
