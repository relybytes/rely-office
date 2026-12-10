// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Deep checks of the whiteboard editor: drags, frames, connectors, clipboard, undo, export, read only.

import { act, fireEvent, render } from '@testing-library/react';
import { createRef } from 'react';
import { WhiteboardEditor, copiesOf, type WhiteboardEditorHandle } from '../src/index.js';
import {
  alignOffsets,
  distributeOffsets,
  scaledPatch,
  shiftedPatch,
  steppedOrder,
} from '../src/board/board-arrange.js';
import {
  extentOf,
  frameAt,
  hits,
  nextZoom,
  formatTimer,
  objectsInside,
  placeConnectedClone,
  pastedText,
  readingIds,
  reversed,
  routeMiddle,
  searchScore,
  turn,
  BOARD_CLIPBOARD_TYPE,
} from '../src/board/board-model.js';
import { snapAngle, snapEdge, snapMove } from '../src/board/board-snap.js';
import { boardAnchorPoint, readBoard, writeBoard, type BoardConnector, type BoardFrame, type BoardJson, type BoardNote, type BoardObject, type BoardPoint, type BoardShape } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

const ORIGIN = 40;

const note = (id: string, x: number, y: number, extra: Partial<BoardNote> = {}): BoardNote => ({ id, type: 'note', x, y, width: 200, height: 200, text: id, color: 'yellow', ...extra });
const shape = (id: string, x: number, y: number, extra: Partial<BoardShape> = {}): BoardShape => ({
  id,
  type: 'shape',
  x,
  y,
  width: 160,
  height: 100,
  geometry: 'rectangle',
  fill: 'gray',
  stroke: { color: 'blue', width: 2, style: 'solid' },
  text: id,
  ...extra,
});
const frame = (id: string, x: number, y: number, width: number, height: number, title = id): BoardFrame => ({ id, type: 'frame', x, y, width, height, title });
const link = (id: string, from: string, to: string, points: BoardPoint[]): BoardConnector => ({
  id,
  type: 'connector',
  from: { objectId: from, anchor: 'right' },
  to: { objectId: to, anchor: 'left' },
  route: 'straight',
  endMarker: 'arrow',
  points,
});

function open(board: BoardJson, extra: Partial<Parameters<typeof WhiteboardEditor>[0]> = {}) {
  const ref = createRef<WhiteboardEditorHandle>();
  const onChange = vi.fn();
  const view = render(<WhiteboardEditor ref={ref} board={{ board }} viewMode="edit" onChange={onChange} {...extra} />);
  const root = view.container.querySelector('.rely-whiteboard-editor') as HTMLElement;
  const svg = view.container.querySelector('svg.rely-board-canvas') as SVGSVGElement;
  return { ref, view, root, svg, onChange };
}

const at = (p: BoardPoint, extra: Record<string, unknown> = {}) => ({ clientX: p[0] + ORIGIN, clientY: p[1] + ORIGIN, button: 0, pointerId: 1, ...extra });
const nextFrame = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
  });

/** A drag from `from` to `to` that rests `pause` ms halfway, as a hand does. */
async function dragTo(svg: Element, from: BoardPoint, to: BoardPoint, extra: Record<string, unknown> = {}, target: Element = svg, pause = 40) {
  fireEvent.pointerDown(target, at(from, extra));
  fireEvent.pointerMove(svg, at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], extra));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, pause));
  });
  fireEvent.pointerMove(svg, at(to, extra));
  await nextFrame();
  fireEvent.pointerUp(svg, at(to, extra));
}

function click(svg: Element, p: BoardPoint, extra: Record<string, unknown> = {}) {
  fireEvent.pointerDown(svg, at(p, extra));
  fireEvent.pointerUp(svg, at(p, extra));
}

const objectsOf = (ref: React.RefObject<WhiteboardEditorHandle | null>) => ref.current!.board().objects ?? [];
const find = <T extends BoardObject>(ref: React.RefObject<WhiteboardEditorHandle | null>, id: string) => objectsOf(ref).find((o) => o.id === id) as T;

function clipboard() {
  const data = new Map<string, string>();
  return {
    data,
    event: { clipboardData: { setData: (t: string, v: string) => data.set(t, v), getData: (t: string) => data.get(t) ?? '', files: [] as File[] } },
  };
}

beforeAll(loadWasm);
beforeEach(() => {
  try {
    localStorage.clear();
  } catch {
    /* none */
  }
});

describe('board helpers', () => {
  test('turn and extent of a rotated box', () => {
    const [x, y] = turn([10, 0], [0, 0], 90);
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(10);
    const e = extentOf(note('n', 0, 0, { rotation: 45 }))!;
    expect(e.width).toBeCloseTo(200 * Math.SQRT2);
    expect(e.x).toBeCloseTo(100 - 100 * Math.SQRT2);
  });

  test('hits takes a rotated note by its turned box', () => {
    const n = note('n', 0, 0, { rotation: 45 });
    expect(hits(n, [100, -30], 0)).toBe(true);
    expect(hits(n, [2, 2], 0)).toBe(false);
  });

  test('frameAt picks the frontmost frame and objectsInside wants whole objects', () => {
    const objects: BoardObject[] = [frame('back', 0, 0, 1000, 1000), frame('front', 100, 100, 300, 300), note('n', 150, 150)];
    expect(frameAt(objects, [200, 200])?.id).toBe('front');
    expect(frameAt(objects, [800, 800])?.id).toBe('back');
    expect(frameAt(objects, [200, 200], 'front')?.id).toBe('back');
    expect(objectsInside(objects, { x: 140, y: 140, width: 300, height: 300 })).toEqual(['n']);
    expect(objectsInside(objects, { x: 160, y: 140, width: 300, height: 300 })).toEqual([]);
  });

  test('copies keep connectors between copies and free the others', () => {
    let n = 0;
    const out = copiesOf([frame('f', 0, 0, 500, 500), note('a', 10, 10, { frameId: 'f' }), link('k', 'a', 'z', [[210, 110], [400, 110]])], [5, 5], () => `c${(n += 1)}`);
    expect(out[1]).toMatchObject({ id: 'c2', frameId: 'c1', x: 15 });
    expect((out[2] as BoardConnector).from).toEqual({ objectId: 'c2', anchor: 'right' });
    expect((out[2] as BoardConnector).to).toEqual({ point: [405, 115] });
  });

  test('ink copies move once', () => {
    const ink: BoardObject = { id: 'i', type: 'ink', x: 0, y: 0, width: 10, height: 10, points: [[0, 0], [10, 10]] };
    const [copy] = copiesOf([ink], [100, 0], () => 'x');
    expect(copy).toMatchObject({ x: 100, points: [[100, 0], [110, 10]] });
  });

  test('shiftedPatch frees ends on objects that stay', () => {
    const k = link('k', 'a', 'b', [[0, 0], [100, 0]]);
    const p = shiftedPatch(k, 10, 0, (id) => id === 'a') as Partial<BoardConnector>;
    expect(p.from).toBeUndefined();
    expect(p.to).toEqual({ point: [110, 0] });
  });

  test('align, distribute and order', () => {
    const objs = [note('a', 0, 0), note('b', 300, 50), note('c', 1000, 20)];
    expect([...alignOffsets(objs, 'top')]).toEqual([['b', [0, -50]], ['c', [0, -20]]]);
    expect(alignOffsets([objs[0]], 'left').size).toBe(0);
    const d = distributeOffsets(objs, 'horizontal');
    expect(d.get('b')).toEqual([200, 0]);
    expect(distributeOffsets(objs.slice(0, 2), 'horizontal').size).toBe(0);
    expect(steppedOrder(['a', 'b', 'c', 'd'], new Set(['a', 'b']), 'forward')).toEqual(['c', 'a', 'b', 'd']);
    expect(steppedOrder(['a', 'b', 'c', 'd'], new Set(['d']), 'back')).toEqual(['d', 'a', 'b', 'c']);
    expect(steppedOrder(['a', 'b', 'c', 'd'], new Set(['a']), 'backward')).toEqual(['a', 'b', 'c', 'd']);
  });

  test('scaledPatch doubles a box', () => {
    expect(scaledPatch(note('a', 0, 0), { x: 0, y: 0, width: 200, height: 200 }, { x: 0, y: 0, width: 400, height: 400 })).toEqual({ x: 0, y: 0, width: 400, height: 400 });
  });

  test('snapping helpers', () => {
    expect(snapEdge(103, [100], 6)).toEqual({ edge: 100, guide: 100 });
    expect(snapEdge(110, [100], 6).guide).toBeNull();
    expect(snapEdge(44, [], 6, 24).edge).toBe(48);
    // Since 0.19.1 snap to grid always lands on the nearest grid step, however far from it.
    expect(snapEdge(37, [], 6, 24).edge).toBe(48);
    expect(snapEdge(35, [], 6, 24).edge).toBe(24);
    expect(snapEdge(37, [], 6, 24).guide).toBeNull();
    expect(snapMove({ x: 37, y: 0, width: 10, height: 10 }, { vertical: [], horizontal: [] }, 6, 24)).toMatchObject({ dx: 11, dy: 0 });
    expect(snapAngle(7)).toBe(0);
    expect(snapAngle(8)).toBe(15);
    expect(snapMove({ x: 0, y: 0, width: 10, height: 10 }, { vertical: [], horizontal: [] }, 6)).toMatchObject({ dx: 0, dy: 0 });
  });

  test('routes, reverses, zoom steps, timer and search', () => {
    const k = link('k', 'a', 'b', [[0, 0], [100, 0], [100, 100]]);
    expect(routeMiddle(k)).toEqual([100, 0]);
    expect(reversed(k).points).toEqual([[100, 100], [100, 0], [0, 0]]);
    expect(reversed(k).from).toEqual(k.to);
    expect(nextZoom(1, 1)).toBe(1.25);
    expect(nextZoom(1, -1)).toBe(0.75);
    expect(nextZoom(4, 1)).toBe(4);
    expect(nextZoom(0.01, -1)).toBe(0.01);
    expect(formatTimer(0)).toBe('0:00');
    expect(formatTimer(61_001)).toBe('1:02');
    expect(searchScore('cafe', ['Caffè'])).toBe(1);
    expect(searchScore('caffe', ['Caffè latte'])).toBe(4);
    expect(searchScore('lat', ['Caffè latte'])).toBe(3);
    expect(searchScore('zzz', ['abc'])).toBeNull();
  });

  test('pasted text: one note per line, many lines one text', () => {
    expect(pastedText('a\r\nb\rc', [0, 0]).map((o) => (o as BoardNote).text)).toEqual(['a', 'b', 'c']);
    expect(pastedText('   \n  ', [0, 0])).toEqual([]);
  });

  test('quick create places the clone clear of an object in the way', () => {
    const objects = [note('s', 0, 0), note('block', 280, 0)];
    const clone = placeConnectedClone(objects, objects[0] as BoardNote, 'right', 80, () => 'q');
    expect(clone.x).toBe(280);
    expect(clone.y).toBe(240);
    expect(clone.text).toBe('');
  });

  test('anchor points of a rotated object turn with it', () => {
    const p = boardAnchorPoint(note('n', 0, 0, { rotation: 90 }), 'right');
    expect(p![0]).toBeCloseTo(100);
    expect(p![1]).toBeCloseTo(200);
  });

  test('reading order', () => {
    expect(readingIds([note('z', 0, 500), frame('f', 0, 0, 400, 400), note('m', 10, 10, { frameId: 'f' })])).toEqual(['f', 'm', 'z']);
  });
});

describe('WhiteboardEditor drags', () => {
  test('a dragged note moves by the pointer and is one undo step', async () => {
    const { ref, svg } = open({ formatVersion: '1.0', objects: [note('a', 0, 0)] });
    // A drag held still longer than the 300 ms capture time is still one undo step.
    await dragTo(svg, [100, 100], [237, 163], { altKey: false }, svg, 350);
    expect(find<BoardNote>(ref, 'a')).toMatchObject({ x: 137, y: 63 });
    ref.current!.shared.undo();
    expect(find<BoardNote>(ref, 'a')).toMatchObject({ x: 0, y: 0 });
    ref.current!.shared.redo();
    expect(find<BoardNote>(ref, 'a')).toMatchObject({ x: 137, y: 63 });
  });

  test('a bound connector follows its object when the object is dragged', async () => {
    const { ref, svg } = open({ formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 600, 0), link('k', 'a', 'b', [[200, 100], [600, 100]])] });
    // A drag held still longer than the 300 ms capture time is still one undo step.
    await dragTo(svg, [100, 100], [100, 400], {}, svg, 350);
    const k = find<BoardConnector>(ref, 'k');
    expect(k.from).toEqual({ objectId: 'a', anchor: 'right' });
    expect(k.points![0]).toEqual([200, 400]);
    expect(k.points!.at(-1)).toEqual([600, 100]);
    ref.current!.shared.undo();
    expect(find<BoardConnector>(ref, 'k').points![0]).toEqual([200, 100]);
  });

  test('a bound connector follows a resize of its object', async () => {
    const { ref, svg, view } = open({ formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 600, 0), link('k', 'a', 'b', [[200, 100], [600, 100]])] });
    click(svg, [100, 100]);
    const handle = view.container.querySelector('rect.rely-board-handle[data-handle="e"]')!;
    await dragTo(svg, [200, 100], [300, 100], {}, handle);
    expect(find<BoardNote>(ref, 'a').width).toBe(300);
    expect(find<BoardConnector>(ref, 'k').points![0][0]).toBe(300);
  });

  test('a bound connector follows a rotation of its object', async () => {
    const { ref, svg, view } = open({ formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 600, 0), link('k', 'a', 'b', [[200, 100], [600, 100]])] });
    click(svg, [100, 100]);
    const handle = view.container.querySelector('circle.rely-board-handle[data-handle="rotate"]')!;
    await dragTo(svg, [100, -36], [300, 100], {}, handle);
    expect(find<BoardNote>(ref, 'a').rotation).toBe(90);
    const start = find<BoardConnector>(ref, 'k').points![0];
    expect(start[0]).toBeCloseTo(100, 0);
    expect(start[1]).toBeCloseTo(200, 0);
  });

  test('a note dragged into a frame joins it and out of it leaves', async () => {
    const { ref, svg } = open({ formatVersion: '1.0', objects: [frame('f', 0, 0, 800, 600), note('a', 1000, 0)] });
    await dragTo(svg, [1100, 100], [400, 300]);
    expect(find<BoardNote>(ref, 'a').frameId).toBe('f');
    await dragTo(svg, [400, 300], [1400, 300]);
    expect(find<BoardNote>(ref, 'a').frameId ?? null).toBeNull();
  });

  test('dragging a frame carries its members and not others, connectors follow', async () => {
    const { ref, svg } = open({
      formatVersion: '1.0',
      objects: [frame('f', 0, 0, 800, 600), note('a', 50, 50, { frameId: 'f' }), note('out', 1000, 50), link('k', 'a', 'out', [[250, 150], [1000, 150]])],
    });
    await dragTo(svg, [400, -10], [400, 290]);
    expect(find<BoardFrame>(ref, 'f').y).toBe(300);
    expect(find<BoardNote>(ref, 'a')).toMatchObject({ x: 50, y: 350, frameId: 'f' });
    expect(find<BoardNote>(ref, 'out')).toMatchObject({ x: 1000, y: 50 });
    expect(find<BoardConnector>(ref, 'k').points![0]).toEqual([250, 450]);
  });

  test('a frame resized around a note takes it in', async () => {
    const { ref, svg, view } = open({ formatVersion: '1.0', objects: [frame('f', 0, 0, 400, 400), note('a', 600, 100)] });
    click(svg, [200, -10]);
    const handle = view.container.querySelector('rect.rely-board-handle[data-handle="e"]')!;
    await dragTo(svg, [400, 200], [1000, 200], {}, handle);
    expect(find<BoardFrame>(ref, 'f').width).toBe(1000);
    expect(find<BoardNote>(ref, 'a').frameId).toBe('f');
  });

  test('a marquee selects whole objects only', async () => {
    const { ref, svg } = open({ formatVersion: '1.0', objects: [note('a', 100, 100), note('b', 400, 100)] });
    await dragTo(svg, [50, 50], [450, 350]);
    expect(ref.current!.selection()).toEqual(['a']);
  });

  test('a shift click adds to the selection and the pair drags together', async () => {
    const { ref, svg } = open({ formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 400, 0)] });
    click(svg, [100, 100]);
    click(svg, [500, 100], { shiftKey: true });
    expect(ref.current!.selection().sort()).toEqual(['a', 'b']);
    await dragTo(svg, [100, 100], [100, 437]);
    expect(find<BoardNote>(ref, 'a').y).toBe(337);
    expect(find<BoardNote>(ref, 'b').y).toBe(337);
  });

  test('a resize keeps a minimum size and never flips', async () => {
    const { ref, svg, view } = open({ formatVersion: '1.0', objects: [shape('s', 0, 0)] });
    click(svg, [80, 50]);
    const handle = view.container.querySelector('rect.rely-board-handle[data-handle="se"]')!;
    await dragTo(svg, [160, 100], [-300, -300], {}, handle);
    const s = find<BoardShape>(ref, 's');
    expect(s.width).toBeGreaterThan(0);
    expect(s.height).toBeGreaterThan(0);
    expect(s.x).toBeGreaterThanOrEqual(-300);
  });
});

describe('WhiteboardEditor keyboard and clipboard', () => {
  test('Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z go through the history', () => {
    const { ref, root } = open({ formatVersion: '1.0', objects: [note('a', 0, 0)] });
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(root, { key: 'ArrowRight', shiftKey: true });
    expect(find<BoardNote>(ref, 'a').x).toBe(10);
    fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    expect(find<BoardNote>(ref, 'a').x).toBe(0);
    fireEvent.keyDown(root, { key: 'y', ctrlKey: true });
    expect(find<BoardNote>(ref, 'a').x).toBe(10);
    fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(root, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(find<BoardNote>(ref, 'a').x).toBe(10);
  });

  test('Ctrl+D duplicates with an offset and new ids', () => {
    const { ref, root } = open({ formatVersion: '1.0', objects: [note('a', 0, 0)] });
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(root, { key: 'd', ctrlKey: true });
    const all = objectsOf(ref);
    expect(all).toHaveLength(2);
    expect(all[1]).toMatchObject({ type: 'note', x: 24, y: 24, text: 'a' });
    expect(all[1].id).not.toBe('a');
    expect(ref.current!.selection()).toEqual([all[1].id]);
  });

  test('duplicating a frame duplicates its content', () => {
    const { ref, root, svg } = open({ formatVersion: '1.0', objects: [frame('f', 0, 0, 800, 600), note('a', 50, 50, { frameId: 'f' })] });
    root.focus();
    click(svg, [400, -10]);
    expect(ref.current!.selection()).toEqual(['f']);
    fireEvent.keyDown(root, { key: 'd', ctrlKey: true });
    const notes = objectsOf(ref).filter((o) => o.type === 'note');
    expect(notes).toHaveLength(2);
  });

  test('copy and paste of two connected notes keeps the connector on the copies', () => {
    const { ref, root } = open({ formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 600, 0), link('k', 'a', 'b', [[200, 100], [600, 100]])] });
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    const clip = clipboard();
    fireEvent.copy(root, clip.event);
    expect(clip.data.get(BOARD_CLIPBOARD_TYPE)).toBeTruthy();
    expect(clip.data.get('text/plain')).toBe('a\nb');
    fireEvent.paste(root, clip.event);
    const all = objectsOf(ref);
    expect(all).toHaveLength(6);
    const copies = all.slice(3);
    const conn = copies.find((o) => o.type === 'connector') as BoardConnector;
    const ids = new Set(copies.map((o) => o.id));
    expect('objectId' in conn.from && ids.has(conn.from.objectId)).toBe(true);
    expect('objectId' in conn.to && ids.has(conn.to.objectId)).toBe(true);
    ref.current!.shared.undo();
    expect(objectsOf(ref)).toHaveLength(3);
  });

  test('cut removes and paste puts back', () => {
    const { ref, root } = open({ formatVersion: '1.0', objects: [note('a', 0, 0)] });
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    const clip = clipboard();
    fireEvent.cut(root, clip.event);
    expect(objectsOf(ref)).toHaveLength(0);
    fireEvent.paste(root, clip.event);
    expect(objectsOf(ref)).toHaveLength(1);
    expect((objectsOf(ref)[0] as BoardNote).text).toBe('a');
  });

  test('a frame copied and pasted brings its content', () => {
    const { ref, root, svg } = open({ formatVersion: '1.0', objects: [frame('f', 0, 0, 800, 600), note('a', 50, 50, { frameId: 'f' })] });
    root.focus();
    click(svg, [400, -10]);
    const clip = clipboard();
    fireEvent.copy(root, clip.event);
    fireEvent.paste(root, clip.event);
    expect(objectsOf(ref).filter((o) => o.type === 'note')).toHaveLength(2);
  });

  test('a note pasted inside a frame belongs to it', () => {
    const { ref, root } = open({ formatVersion: '1.0', objects: [frame('f', -2000, -2000, 6000, 6000)] });
    root.focus();
    const clip = clipboard();
    clip.data.set('text/plain', 'idea');
    fireEvent.paste(root, clip.event);
    const pasted = objectsOf(ref).find((o) => o.type === 'note') as BoardNote;
    expect(pasted).toBeDefined();
    expect(pasted.frameId).toBe('f');
  });

  test('delete of a connected note frees the connector end where it was', () => {
    const { ref, root, svg } = open({ formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 600, 0), link('k', 'a', 'b', [[200, 100], [600, 100]])] });
    root.focus();
    click(svg, [100, 100]);
    fireEvent.keyDown(root, { key: 'Delete' });
    const k = find<BoardConnector>(ref, 'k');
    expect(k.from).toEqual({ point: [200, 100] });
    expect(k.to).toEqual({ objectId: 'b', anchor: 'left' });
  });
});

describe('WhiteboardEditor read only and export', () => {
  test('read only: no drag, no delete, no paste, no undo', async () => {
    const board: BoardJson = { formatVersion: '1.0', objects: [note('a', 0, 0)] };
    const { ref, root, svg, onChange } = open(board, { editable: false });
    onChange.mockClear();
    await dragTo(svg, [100, 100], [400, 400]);
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(root, { key: 'Delete' });
    const clip = clipboard();
    clip.data.set('text/plain', 'x');
    fireEvent.paste(root, clip.event);
    fireEvent.keyDown(root, { key: 'd', ctrlKey: true });
    expect(objectsOf(ref)).toEqual(board.objects);
    expect(onChange).not.toHaveBeenCalled();
  });

  test.each([true, false])('opening a board (editable %s) reports no change', (editable) => {
    const { onChange } = open({ formatVersion: '1.0', objects: [note('a', 0, 0)] }, { editable });
    expect(onChange).not.toHaveBeenCalled();
  });

  test('read only still copies', () => {
    const { root } = open({ formatVersion: '1.0', objects: [note('a', 0, 0)] }, { editable: false });
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    const clip = clipboard();
    fireEvent.copy(root, clip.event);
    expect(clip.data.get('text/plain')).toBe('a');
  });

  test('the edited board writes and reads back the same objects', async () => {
    const { ref, svg } = open({ formatVersion: '1.0', objects: [frame('f', 0, 0, 800, 600), note('a', 50, 50, { frameId: 'f', rotation: 15 }), note('b', 1000, 50), link('k', 'a', 'b', [[250, 150], [1000, 150]])] });
    await dragTo(svg, [1100, 150], [1100, 450]);
    const written = writeBoard(ref.current!.board(), ref.current!.media());
    const objects = readBoard(written.bytes).board.objects;
    expect(objects?.map((o: BoardObject) => o.id)).toEqual(['f', 'a', 'b', 'k']);
    expect((objects?.find((o: BoardObject) => o.id === 'b') as BoardNote).y).toBe(350);
    expect((objects?.find((o: BoardObject) => o.id === 'a') as BoardNote).rotation).toBe(15);
    expect((objects?.find((o: BoardObject) => o.id === 'a') as BoardNote).frameId).toBe('f');
  });
});
