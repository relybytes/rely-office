// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Whiteboard regressions: a frame duplicated or copied carries its content, objects pasted in a
// frame join it, and opening a board reports no change.

import { fireEvent, render } from '@testing-library/react';
import { StrictMode, createRef } from 'react';
import { WhiteboardEditor, type WhiteboardEditorHandle } from '../src/index.js';
import { BOARD_CLIPBOARD_TYPE } from '../src/board/board-model.js';
import type { BoardFrame, BoardJson, BoardNote, BoardObject, BoardPoint } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

const ORIGIN = 40;

const note = (id: string, x: number, y: number, extra: Partial<BoardNote> = {}): BoardNote => ({ id, type: 'note', x, y, width: 200, height: 200, text: id, color: 'yellow', ...extra });
const frame = (id: string, x: number, y: number, width: number, height: number): BoardFrame => ({ id, type: 'frame', x, y, width, height, title: id });

function open(board: BoardJson, extra: Partial<Parameters<typeof WhiteboardEditor>[0]> = {}) {
  const ref = createRef<WhiteboardEditorHandle>();
  const onChange = vi.fn();
  const view = render(<WhiteboardEditor ref={ref} board={{ board }} viewMode="edit" onChange={onChange} {...extra} />);
  const root = view.container.querySelector('.rely-whiteboard-editor') as HTMLElement;
  const svg = view.container.querySelector('svg.rely-board-canvas') as SVGSVGElement;
  return { ref, root, svg, onChange };
}

function click(svg: Element, p: BoardPoint) {
  const at = { clientX: p[0] + ORIGIN, clientY: p[1] + ORIGIN, button: 0, pointerId: 1 };
  fireEvent.pointerDown(svg, at);
  fireEvent.pointerUp(svg, at);
}

const objectsOf = (ref: React.RefObject<WhiteboardEditorHandle | null>): BoardObject[] => ref.current!.board().objects ?? [];

function clipboard() {
  const data = new Map<string, string>();
  return {
    data,
    event: { clipboardData: { setData: (t: string, v: string) => data.set(t, v), getData: (t: string) => data.get(t) ?? '', files: [] as File[] } },
  };
}

const framed = (): BoardJson => ({ formatVersion: '1.0', objects: [frame('f', 0, 0, 800, 600), note('a', 50, 50, { frameId: 'f' })] });

beforeAll(loadWasm);
beforeEach(() => {
  try {
    localStorage.clear();
  } catch {
    // No storage.
  }
});

describe('whiteboard frames and the clipboard', () => {
  test('duplicating a frame duplicates its content, which belongs to the copy', () => {
    const { ref, root, svg } = open(framed());
    root.focus();
    click(svg, [400, -10]);
    expect(ref.current!.selection()).toEqual(['f']);
    fireEvent.keyDown(root, { key: 'd', ctrlKey: true });
    const all = objectsOf(ref);
    const copy = all.find((o) => o.type === 'frame' && o.id !== 'f')!;
    const notes = all.filter((o) => o.type === 'note') as BoardNote[];
    expect(notes).toHaveLength(2);
    expect(notes.find((n) => n.id !== 'a')).toMatchObject({ x: 74, y: 74, frameId: copy.id });
    expect(notes.find((n) => n.id === 'a')!.frameId).toBe('f');
  });

  test('a frame copied and pasted brings its content', () => {
    const { ref, root, svg } = open(framed());
    root.focus();
    click(svg, [400, -10]);
    const clip = clipboard();
    fireEvent.copy(root, clip.event);
    expect(JSON.parse(clip.data.get(BOARD_CLIPBOARD_TYPE)!).objects.map((o: BoardObject) => o.id)).toEqual(['f', 'a']);
    fireEvent.paste(root, clip.event);
    const all = objectsOf(ref);
    const copy = all.find((o) => o.type === 'frame' && o.id !== 'f')!;
    const notes = all.filter((o) => o.type === 'note');
    expect(notes).toHaveLength(2);
    expect(notes.find((n) => n.id !== 'a')!.frameId).toBe(copy.id);
  });

  test('a note pasted inside a frame belongs to it', () => {
    const { ref, root } = open({ formatVersion: '1.0', objects: [frame('f', -2000, -2000, 6000, 6000)] });
    root.focus();
    const clip = clipboard();
    clip.data.set('text/plain', 'idea');
    fireEvent.paste(root, clip.event);
    const pasted = objectsOf(ref).find((o) => o.type === 'note') as BoardNote;
    expect(pasted.frameId).toBe('f');
  });

  test('a note copied out of a board and pasted inside a frame joins it', () => {
    const { ref, root } = open({ formatVersion: '1.0', objects: [frame('f', -2000, -2000, 6000, 6000)] });
    root.focus();
    const clip = clipboard();
    clip.data.set(BOARD_CLIPBOARD_TYPE, JSON.stringify({ format: 'rely-board', objects: [note('x', 9000, 9000)], media: [] }));
    fireEvent.paste(root, clip.event);
    const pasted = objectsOf(ref).find((o) => o.type === 'note') as BoardNote;
    expect(pasted.frameId).toBe('f');
  });

  test('the pasted content of a frame is one undo step', () => {
    const { ref, root, svg } = open(framed());
    root.focus();
    click(svg, [400, -10]);
    fireEvent.keyDown(root, { key: 'd', ctrlKey: true });
    expect(objectsOf(ref)).toHaveLength(4);
    ref.current!.shared.undo();
    expect(objectsOf(ref).map((o) => o.id)).toEqual(['f', 'a']);
  });
});

describe('whiteboard onChange', () => {
  test.each([true, false])('opening a board (editable %s) reports no change', (editable) => {
    const { onChange } = open({ formatVersion: '1.0', objects: [note('a', 0, 0)] }, { editable });
    expect(onChange).not.toHaveBeenCalled();
  });

  test('opening a board under StrictMode reports no change, an edit reports one', () => {
    const ref = createRef<WhiteboardEditorHandle>();
    const onChange = vi.fn();
    const view = render(
      <StrictMode>
        <WhiteboardEditor ref={ref} board={{ board: { formatVersion: '1.0', objects: [note('a', 0, 0)] } }} viewMode="edit" onChange={onChange} />
      </StrictMode>,
    );
    expect(onChange).not.toHaveBeenCalled();
    const root = view.container.querySelector('.rely-whiteboard-editor') as HTMLElement;
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(root, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalled();
    expect(((onChange.mock.lastCall![0] as BoardJson).objects![0] as BoardNote).x).toBeGreaterThan(0);
  });
});

describe('images copied between boards', () => {
  test('an image over 2 MB, under the limit of a board image, is copied with its bytes', () => {
    const big = new Uint8Array(3 * 1024 * 1024);
    big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const path = `media/${'a'.repeat(64)}.png`;
    const board: BoardJson = { formatVersion: '1.0', objects: [{ id: 'p', type: 'image', x: 0, y: 0, width: 200, height: 100, media: path }] };
    const ref = createRef<WhiteboardEditorHandle>();
    const view = render(<WhiteboardEditor ref={ref} board={{ board, media: [{ path, bytes: big }] }} viewMode="edit" />);
    const root = view.container.querySelector('.rely-whiteboard-editor') as HTMLElement;
    const svg = view.container.querySelector('svg.rely-board-canvas') as SVGSVGElement;
    root.focus();
    click(svg, [100, 50]);
    const clip = clipboard();
    fireEvent.copy(root, clip.event);
    const copied = JSON.parse(clip.data.get(BOARD_CLIPBOARD_TYPE)!) as { media: { path: string }[] };
    expect(copied.media.map((item) => item.path)).toEqual([path]);
    view.unmount();

    const other = open({ formatVersion: '1.0' });
    other.root.focus();
    fireEvent.paste(other.root, clip.event);
    expect(other.ref.current!.media().map((item) => item.bytes.length)).toEqual([big.length]);
  });
});
