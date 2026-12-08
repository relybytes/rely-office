// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Whiteboard regressions: text editing of images and strokes, connector endpoints, images under
// StrictMode, frame titles, keys on panel buttons and snap to grid.

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode, createRef } from 'react';
import { ITALIAN_WHITEBOARD_EDITOR_LABELS, WhiteboardEditor, type WhiteboardEditorHandle } from '../src/index.js';
import type { BoardImage, BoardInk, BoardJson, BoardNote, BoardObject, BoardPoint } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

const L = ITALIAN_WHITEBOARD_EDITOR_LABELS;
const ORIGIN = 40;

function note(id: string, x: number, y: number, extra: Partial<BoardNote> = {}): BoardNote {
  return { id, type: 'note', x, y, width: 200, height: 200, text: id, color: 'yellow', ...extra };
}

function open(board: BoardJson, extra: Partial<Parameters<typeof WhiteboardEditor>[0]> = {}) {
  const ref = createRef<WhiteboardEditorHandle>();
  const view = render(<WhiteboardEditor ref={ref} board={{ board }} viewMode="edit" {...extra} />);
  const root = view.container.querySelector('.rely-whiteboard-editor') as HTMLElement;
  const svg = view.container.querySelector('svg.rely-board-canvas') as SVGSVGElement;
  return { ref, view, root, svg };
}

function screenAt(point: BoardPoint): { clientX: number; clientY: number } {
  return { clientX: point[0] + ORIGIN, clientY: point[1] + ORIGIN };
}

function click(target: Element, point: BoardPoint, extra: Record<string, unknown> = {}) {
  fireEvent.pointerDown(target, { ...screenAt(point), button: 0, pointerId: 1, ...extra });
  fireEvent.pointerUp(target, { ...screenAt(point), button: 0, pointerId: 1, ...extra });
}

function rightClick(svg: Element, point: BoardPoint) {
  fireEvent.pointerDown(svg, { ...screenAt(point), button: 2, pointerId: 1 });
  fireEvent.contextMenu(svg, screenAt(point));
}

function objectsOf(ref: React.RefObject<WhiteboardEditorHandle | null>): BoardObject[] {
  return ref.current!.board().objects ?? [];
}

function canvasEditor(): HTMLTextAreaElement | null {
  return document.querySelector('textarea.rely-board-text-editor');
}

beforeAll(loadWasm);
beforeEach(() => {
  try {
    localStorage.clear();
  } catch {
    // No storage.
  }
});

describe('whiteboard editing', () => {
  test('F2 (or Enter) on a selected image opens no text editor and never writes a text into the image', () => {
    const image: BoardImage = { id: 'i', type: 'image', x: 0, y: 0, width: 100, height: 50, media: `media/${'0'.repeat(64)}.png`, altText: 'logo' };
    const { ref, root, svg } = open({ formatVersion: '1.0', objects: [image] });
    click(svg, [50, 25]);
    root.focus();
    fireEvent.keyDown(root, { key: 'F2' });
    const editor = canvasEditor();
    if (editor) fireEvent.change(editor, { target: { value: 'typed' } });
    const after = objectsOf(ref)[0] as BoardImage & { text?: string };
    // No text box opens over the image, and nothing writes a `text` into it.
    expect(editor).toBeNull();
    expect(after.text).toBeUndefined();
    expect(after.altText).toBe('logo');
  });

  test('Enter on a selected pen stroke opens no text editor', () => {
    const ink: BoardInk = { id: 'k', type: 'ink', x: 0, y: 0, width: 100, height: 100, points: [[0, 0], [100, 100]], color: 'black', strokeWidth: 3 };
    const { ref, root } = open({ formatVersion: '1.0', objects: [ink, note('a', 400, 0)] });
    act(() => {
      // Select the stroke from the keyboard: Tab walks to the first object.
      root.focus();
    });
    fireEvent.keyDown(root, { key: 'Tab' });
    expect(ref.current!.selection()).toEqual(['k']);
    fireEvent.keyDown(root, { key: 'Enter' });
    const editor = canvasEditor();
    if (editor) fireEvent.change(editor, { target: { value: 'x' } });
    expect(editor).toBeNull();
    expect((objectsOf(ref)[0] as BoardInk & { text?: string }).text).toBeUndefined();
  });

  test('the context menu of an image offers no text edit', () => {
    const image: BoardImage = { id: 'i', type: 'image', x: 0, y: 0, width: 100, height: 50, media: `media/${'0'.repeat(64)}.png` };
    const { svg } = open({ formatVersion: '1.0', objects: [image] });
    rightClick(svg, [50, 25]);
    const actions = within(screen.getByRole('menu', { name: L.contextMenu }))
      .getAllByRole('menuitem')
      .map((item) => item.getAttribute('data-action'));
    expect(actions).not.toContain('edit');
  });
  test('a click on a connector endpoint, without moving it, leaves the connector as it was', () => {
    const board: BoardJson = {
      formatVersion: '1.0',
      objects: [note('a', 0, 0), note('b', 400, 0), { id: 'k', type: 'connector', from: { objectId: 'a', anchor: 'center' }, to: { objectId: 'b', anchor: 'center' }, route: 'straight', points: [[200, 100], [400, 100]] }],
    };
    const { ref, view, svg } = open(board);
    click(svg, [300, 100]);
    expect(ref.current!.selection()).toEqual(['k']);
    const handle = view.container.querySelector('circle.rely-board-handle[data-endpoint="to"]')!;
    fireEvent.pointerDown(handle, { ...screenAt([400, 100]), button: 0, pointerId: 1 });
    fireEvent.pointerUp(svg, { ...screenAt([400, 100]), button: 0, pointerId: 1 });
    const after = objectsOf(ref).find((object) => object.id === 'k') as Extract<BoardObject, { type: 'connector' }>;
    // A click alone neither rewires the connector to a side nor adds an undo step.
    expect(after.to).toEqual({ objectId: 'b', anchor: 'center' });
    expect(ref.current!.shared.canUndo()).toBe(false);
  });
  test('under React StrictMode the images keep a live address (none is revoked while shown)', () => {
    const revoked = new Set<string>();
    let next = 0;
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${(next += 1)}`);
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
      revoked.add(url);
    });
    try {
      const path = `media/${'1'.repeat(64)}.png`;
      const image: BoardImage = { id: 'i', type: 'image', x: 0, y: 0, width: 100, height: 50, media: path };
      const view = render(
        <StrictMode>
          <WhiteboardEditor board={{ board: { formatVersion: '1.0', objects: [image] }, media: [{ path, bytes: new Uint8Array([137, 80, 78, 71]) }] }} viewMode="edit" />
        </StrictMode>,
      );
      const href = view.container.querySelector('image')?.getAttribute('href');
      expect(href).toBeTruthy();
      // The effect replay of StrictMode revokes the addresses: new ones are made for the image.
      expect(revoked.has(href!)).toBe(false);
    } finally {
      create.mockRestore();
      revoke.mockRestore();
    }
  });

  test('Enter in a frame title being written finishes it instead of adding a space', () => {
    const { ref, root, svg } = open({ formatVersion: '1.0', objects: [{ id: 'f', type: 'frame', x: 0, y: 0, width: 600, height: 400, title: 'Ideas' }] });
    // The frame is taken by its title, above its top edge.
    click(svg, [2, 2]);
    expect(ref.current!.selection()).toEqual(['f']);
    root.focus();
    fireEvent.keyDown(root, { key: 'F2' });
    const editor = canvasEditor()!;
    expect(editor.value).toBe('Ideas');
    // The browser would insert a line break unless Enter is taken.
    const notTaken = fireEvent.keyDown(editor, { key: 'Enter' });
    if (notTaken) fireEvent.change(editor, { target: { value: 'Ideas\n' } });
    const frame = objectsOf(ref)[0] as Extract<BoardObject, { type: 'frame' }>;
    expect(frame.title).toBe('Ideas');
    expect(canvasEditor()).toBeNull();
  });

  test('Enter, Space and Delete on a button of the contents panel belong to the button, not the canvas', () => {
    const { ref, root, svg } = open({ formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 400, 0)] });
    click(svg, [100, 100]);
    expect(ref.current!.selection()).toEqual(['a']);
    fireEvent.click(screen.getByRole('button', { name: L.contents }));
    const panel = screen.getByRole('complementary', { name: L.contents });
    const entry = within(panel).getAllByRole('button')[1]!;
    entry.focus();
    // Enter on a focused button: the browser clicks it unless the keydown is cancelled.
    const enterKept = fireEvent.keyDown(entry, { key: 'Enter' });
    expect.soft(enterKept).toBe(true);
    expect.soft(canvasEditor()).toBeNull();
    // Space on a focused button presses it; Delete never removes the canvas selection from here.
    expect.soft(fireEvent.keyDown(entry, { key: ' ' })).toBe(true);
    fireEvent.keyDown(entry, { key: 'Delete' });
    expect.soft(objectsOf(ref).map((object) => object.id)).toEqual(['a', 'b']);
    void root;
  });
});


describe('whiteboard grid', () => {
  test('with snap to grid on, a dragged object always lands on the grid', async () => {
    const { ref, svg } = open({ formatVersion: '1.0', objects: [note('a', 0, 0)] });
    fireEvent.click(screen.getByRole('button', { name: L.snapToGrid }));
    fireEvent.pointerDown(svg, { ...screenAt([100, 100]), button: 0, pointerId: 1 });
    fireEvent.pointerMove(svg, { ...screenAt([112, 110]), pointerId: 1 });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    fireEvent.pointerUp(svg, { ...screenAt([112, 110]), button: 0, pointerId: 1 });
    const moved = objectsOf(ref)[0] as BoardNote;
    // A move of 12 lands on the 24 grid, not 12 off it.
    expect(moved.x % 24).toBe(0);
    expect(moved.y % 24).toBe(0);
  });
});
