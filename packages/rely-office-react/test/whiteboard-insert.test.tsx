// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Starting arrows and inserting on the whiteboard: connection dots, the live connector preview,
// quick create, the shape menu, the tool lock, typing to edit, frames as containers, drops and the
// insertion API, the quick insert palette and emoji stickers, driven as a person would.

import { act, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { Profiler, createRef } from 'react';
import * as Y from 'yjs';
import { SharedBoard } from '../src/collab/index.js';
import { ENGLISH_WHITEBOARD_EDITOR_LABELS, ITALIAN_WHITEBOARD_EDITOR_LABELS, WhiteboardEditor, type WhiteboardEditorHandle } from '../src/index.js';
import { neighbourInDirection, placeConnectedClone, searchScore } from '../src/board/board-model.js';
import { SHAPE_DRAG_TYPE } from '../src/board/board-insert.js';
import type { BoardConnector, BoardFrame, BoardImage, BoardJson, BoardMediaFile, BoardNote, BoardObject, BoardPoint, BoardShape, BoardText } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';
import { expectWithinFrame } from './perf.js';

// jsdom cannot decode images: the preparation keeps the bytes and gives a fixed size.
vi.mock('../src/board/board-images.js', async (original) => {
  const actual = await original<typeof import('../src/board/board-images.js')>();
  return {
    ...actual,
    prepareBoardImage: vi.fn(async (bytes: Uint8Array) => {
      if (actual.sniffBoardImage(bytes) !== 'png') throw new actual.BoardImageError('type');
      return { path: `media/${await actual.sha256Hex(bytes)}.png`, bytes, width: 100, height: 50 };
    }),
  };
});

const L = ITALIAN_WHITEBOARD_EDITOR_LABELS;
const ORIGIN = 40;

function note(id: string, x: number, y: number, extra: Partial<BoardNote> = {}): BoardNote {
  return { id, type: 'note', x, y, width: 200, height: 200, text: id, color: 'yellow', ...extra };
}

function shape(id: string, x: number, y: number, extra: Partial<BoardShape> = {}): BoardShape {
  return { id, type: 'shape', x, y, width: 160, height: 100, geometry: 'rectangle', fill: 'gray', stroke: { color: 'blue', width: 2, style: 'solid' }, text: id, ...extra };
}

function open(board: BoardJson, extra: Partial<Parameters<typeof WhiteboardEditor>[0]> = {}) {
  const ref = createRef<WhiteboardEditorHandle>();
  const view = render(<WhiteboardEditor ref={ref} board={{ board }} viewMode="edit" {...extra} />);
  const root = view.container.querySelector('.rely-whiteboard-editor') as HTMLElement;
  const svg = view.container.querySelector('svg.rely-board-canvas') as SVGSVGElement;
  const stage = view.container.querySelector('.rely-board-stage') as HTMLElement;
  return { ref, view, root, svg, stage };
}

function screenAt(point: BoardPoint): { clientX: number; clientY: number } {
  return { clientX: point[0] + ORIGIN, clientY: point[1] + ORIGIN };
}

function press(target: Element, point: BoardPoint, extra: Record<string, unknown> = {}) {
  fireEvent.pointerDown(target, { ...screenAt(point), button: 0, pointerId: 1, ...extra });
}

function release(target: Element, point: BoardPoint, extra: Record<string, unknown> = {}) {
  fireEvent.pointerUp(target, { ...screenAt(point), button: 0, pointerId: 1, ...extra });
}

function click(target: Element, point: BoardPoint) {
  press(target, point);
  release(target, point);
}

async function nextFrame() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
}

async function wait(ms: number) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

/** A press on `from`, a move to `to` (applied on the next frame), a release there. */
async function dragTo(svg: Element, from: Element | BoardPoint, at: BoardPoint, to: BoardPoint, extra: Record<string, unknown> = {}) {
  if (Array.isArray(from)) press(svg, from, extra);
  else press(from, at, extra);
  fireEvent.pointerMove(svg, { ...screenAt(to), pointerId: 1, ...extra });
  await nextFrame();
  release(svg, to, extra);
}

function objectsOf(ref: React.RefObject<WhiteboardEditorHandle | null>): BoardObject[] {
  return ref.current!.board().objects ?? [];
}

function find<T extends BoardObject>(ref: React.RefObject<WhiteboardEditorHandle | null>, id: string): T {
  return objectsOf(ref).find((object) => object.id === id) as T;
}

function connectors(ref: React.RefObject<WhiteboardEditorHandle | null>): BoardConnector[] {
  return objectsOf(ref).filter((object): object is BoardConnector => object.type === 'connector');
}

function ofType<T extends BoardObject>(ref: React.RefObject<WhiteboardEditorHandle | null>, type: T['type']): T[] {
  return objectsOf(ref).filter((object) => object.type === type) as T[];
}

/** A connection dot on the screen and the board point it sits on. */
function dotOf(container: Element, side: string): { element: Element; at: BoardPoint } {
  const element = container.querySelector(`circle.rely-board-dot[data-dot="${side}"]`)!;
  return { element, at: [Number(element.getAttribute('cx')), Number(element.getAttribute('cy'))] };
}

function canvasEditor(): HTMLTextAreaElement | null {
  return document.querySelector('textarea.rely-board-text-editor');
}

const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
function png(seed: number): Uint8Array {
  return Uint8Array.from([...PNG_HEADER, seed, seed + 1, seed + 2]);
}

/** A file as a drop carries it: what the editor reads of it. */
function droppedFile(bytes: Uint8Array, name = 'image.png') {
  return { name, type: 'image/png', arrayBuffer: async () => bytes.slice().buffer };
}

function dataTransfer(data: { files?: unknown[]; values?: Record<string, string> }) {
  const values = data.values ?? {};
  return {
    files: data.files ?? [],
    types: [...(data.files?.length ? ['Files'] : []), ...Object.keys(values)],
    getData: (type: string) => values[type] ?? '',
    dropEffect: 'none',
  };
}

/** A drag event at a board point: jsdom has no DragEvent, so the position is set by hand. */
function dragEvent(kind: 'dragOver' | 'drop', target: Element, point: BoardPoint, transfer: ReturnType<typeof dataTransfer>) {
  const event = createEvent[kind](target, { dataTransfer: transfer });
  const { clientX, clientY } = screenAt(point);
  Object.defineProperty(event, 'clientX', { value: clientX });
  Object.defineProperty(event, 'clientY', { value: clientY });
  fireEvent(target, event);
}

function twoPeers() {
  const first = new Y.Doc();
  const second = new Y.Doc();
  first.on('update', (update: Uint8Array, origin: unknown) => origin !== 'remote' && Y.applyUpdate(second, update, 'remote'));
  return { mine: new SharedBoard(first), theirs: new SharedBoard(second) };
}

beforeAll(loadWasm);

const PAIR: BoardJson = { formatVersion: '1.0', objects: [note('a', 0, 0), shape('b', 500, 50)] };

describe('connection dots (P0.3)', () => {
  it('shows four dots outside a selected note, 14 pixels from its sides', () => {
    const { svg, view } = open(PAIR);
    click(svg, [100, 100]);
    expect(view.container.querySelectorAll('circle.rely-board-dot')).toHaveLength(4);
    expect(dotOf(view.container, 'right').at).toEqual([214, 100]);
    expect(dotOf(view.container, 'top').at).toEqual([100, -14]);
  });

  it('connects a note to a shape by a drag from a dot, as one step, the tool staying select', async () => {
    const { ref, svg, view } = open(PAIR);
    click(svg, [100, 100]);
    const right = dotOf(view.container, 'right');
    await dragTo(svg, right.element, right.at, [580, 100]);
    const [made] = connectors(ref);
    expect(made!.from).toEqual({ objectId: 'a', anchor: 'right' });
    expect(made!.to).toMatchObject({ objectId: 'b' });
    expect(screen.getByRole('button', { name: L.tools.select }).getAttribute('aria-pressed')).toBe('true');
    expect(ref.current!.selection()).toEqual(['b']);
    ref.current!.shared.undo();
    expect(connectors(ref)).toHaveLength(0);
    expect(ref.current!.shared.canUndo()).toBe(false);
  });

  it('shows the dots of an unselected object after the pointer rests on it, and makes nothing', async () => {
    const { ref, svg, view } = open(PAIR);
    fireEvent.pointerMove(svg, screenAt([100, 100]));
    await nextFrame();
    expect(view.container.querySelector('circle.rely-board-dot')).toBeNull();
    await wait(450);
    expect(view.container.querySelectorAll('circle.rely-board-dot')).toHaveLength(4);
    // The dots stay while the pointer is on them, and resting there adds nothing.
    fireEvent.pointerMove(svg, screenAt([214, 100]));
    await wait(450);
    expect(view.container.querySelectorAll('circle.rely-board-dot')).toHaveLength(4);
    expect(objectsOf(ref)).toHaveLength(2);
    fireEvent.pointerMove(svg, screenAt([350, 500]));
    await nextFrame();
    expect(view.container.querySelector('circle.rely-board-dot')).toBeNull();
    expect(objectsOf(ref)).toHaveLength(2);
  });

  it('draws the dots of a rested-on object alone, fast, on a board of a thousand objects', async () => {
    const many: BoardObject[] = Array.from({ length: 1000 }, (_, index) => note(`n${index}`, (index % 40) * 220, Math.floor(index / 40) * 220));
    const commits: { duration: number }[] = [];
    const view = render(
      <Profiler id="board" onRender={(_, __, duration) => commits.push({ duration })}>
        <WhiteboardEditor board={{ board: { formatVersion: '1.0', objects: many } }} viewMode="edit" />
      </Profiler>,
    );
    const svg = view.container.querySelector('svg.rely-board-canvas')!;
    fireEvent.pointerMove(svg, screenAt([100, 100]));
    await nextFrame();
    commits.length = 0;
    await wait(450);
    expect(view.container.querySelectorAll('circle.rely-board-dot')).toHaveLength(4);
    expect(commits).toHaveLength(1);
    expectWithinFrame(commits[0]!.duration);
  });

  it('hides the dots when viewing, on a phone and on small objects', () => {
    const viewing = open(PAIR, { editable: false });
    click(viewing.svg, [100, 100]);
    expect(viewing.view.container.querySelector('circle.rely-board-dot')).toBeNull();
    viewing.view.unmount();
    const phone = open(PAIR, { viewMode: 'view' });
    click(phone.svg, [100, 100]);
    expect(phone.view.container.querySelector('circle.rely-board-dot')).toBeNull();
    phone.view.unmount();
    const small = open({ formatVersion: '1.0', objects: [note('s', 0, 0, { width: 30, height: 30 })] });
    click(small.svg, [15, 15]);
    expect(small.ref.current!.selection()).toEqual(['s']);
    expect(small.view.container.querySelector('circle.rely-board-dot')).toBeNull();
  });

  it('drops a connector being dragged from a dot on Esc', async () => {
    const { ref, root, svg, view } = open(PAIR);
    click(svg, [100, 100]);
    const right = dotOf(view.container, 'right');
    press(right.element, right.at);
    fireEvent.pointerMove(svg, { ...screenAt([580, 100]), pointerId: 1 });
    await nextFrame();
    fireEvent.keyDown(root, { key: 'Escape' });
    release(svg, [580, 100]);
    expect(objectsOf(ref)).toHaveLength(2);
  });
});

describe('connector preview, target and anchors (P0.4)', () => {
  it('previews the very route the connector gets, and lights the target with its sides', async () => {
    const { ref, root, svg, view } = open(PAIR);
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    press(svg, [100, 100]);
    fireEvent.pointerMove(svg, { ...screenAt([580, 100]), pointerId: 1 });
    await nextFrame();
    const preview = view.container.querySelector('.rely-board-connector-preview')!;
    expect(preview).not.toBeNull();
    expect(view.container.querySelectorAll('.rely-board-connect-target circle[data-anchor]')).toHaveLength(4);
    expect(view.container.querySelector('.rely-board-hint')!.textContent).toBe(L.connectorModifiers);
    const shown = JSON.parse(preview.getAttribute('data-points')!) as BoardPoint[];
    release(svg, [580, 100]);
    const made = connectors(ref)[0]!;
    expect(made.points).toHaveLength(shown.length);
    made.points!.forEach((point, index) => {
      expect(Math.abs(point[0] - shown[index]![0])).toBeLessThanOrEqual(0.5);
      expect(Math.abs(point[1] - shown[index]![1])).toBeLessThanOrEqual(0.5);
    });
  });

  it('binds both ends by their centre when pressed and dropped on the bodies', async () => {
    const { ref, root, svg } = open(PAIR);
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    await dragTo(svg, [100, 100], [100, 100], [580, 100]);
    const made = connectors(ref)[0]!;
    expect(made.from).toEqual({ objectId: 'a', anchor: 'center' });
    expect(made.to).toEqual({ objectId: 'b', anchor: 'center' });
    // Moved anywhere, the shape is reached from the side facing it.
    fireEvent.keyDown(root, { key: 'Escape' });
    fireEvent.keyDown(root, { key: 'Escape' });
    click(svg, [580, 100]);
    for (let step = 0; step < 100; step += 1) fireEvent.keyDown(root, { key: 'ArrowLeft', shiftKey: true });
    const moved = connectors(ref)[0]!;
    const last = moved.points![moved.points!.length - 1]!;
    const first = moved.points![0]!;
    const b = find<BoardShape>(ref, 'b');
    expect(b.x).toBe(-500);
    expect(first[0]).toBeLessThanOrEqual(0.5);
    expect(last[0]).toBeGreaterThanOrEqual(b.x + b.width - 0.5);
  });

  it('snaps to a side within 12 pixels of it, and to the nearest side with Alt', async () => {
    const { ref, root, svg } = open(PAIR);
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    await dragTo(svg, [100, 100], [100, 100], [580, 58]);
    expect(connectors(ref)[0]!.to).toEqual({ objectId: 'b', anchor: 'top' });
    await dragTo(svg, [100, 100], [100, 100], [650, 100], { altKey: true });
    expect(connectors(ref)[1]!.to).toEqual({ objectId: 'b', anchor: 'right' });
  });

  it('leaves both ends free with Ctrl held', async () => {
    const { ref, root, svg } = open(PAIR);
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    await dragTo(svg, [100, 100], [100, 100], [580, 100], { ctrlKey: true });
    const made = connectors(ref)[0]!;
    expect(made.from).toEqual({ point: [100, 100] });
    expect(made.to).toEqual({ point: [580, 100] });
  });

  it('lets an endpoint snap to a side when it is dragged to another object', async () => {
    const board: BoardJson = {
      formatVersion: '1.0',
      objects: [...PAIR.objects!, note('c', 0, 500), { id: 'k', type: 'connector', from: { objectId: 'a', anchor: 'right' }, to: { objectId: 'b', anchor: 'left' }, route: 'straight', endMarker: 'arrow', points: [[200, 100], [500, 100]] }],
    };
    const { ref, svg, view } = open(board);
    click(svg, [350, 100]);
    expect(ref.current!.selection()).toEqual(['k']);
    const handle = view.container.querySelector('circle.rely-board-handle[data-endpoint="to"]')!;
    press(handle, [500, 100]);
    fireEvent.pointerMove(svg, { ...screenAt([100, 505]), pointerId: 1 });
    await nextFrame();
    expect(view.container.querySelector('.rely-board-connect-target circle[data-anchor="top"]')!.getAttribute('fill')).not.toBe('#FFFFFF');
    release(svg, [100, 505]);
    expect(find<BoardConnector>(ref, 'k').to).toEqual({ objectId: 'c', anchor: 'top' });
  });
});

describe('quick create (P0.5)', () => {
  const ONE: BoardJson = { formatVersion: '1.0', objects: [shape('s', 0, 0)] };

  it('builds an evenly spaced chain of six with five clicks on the right dot, each a bound arrow', () => {
    const { ref, svg, view } = open(ONE);
    click(svg, [80, 50]);
    for (let index = 0; index < 5; index += 1) {
      const right = dotOf(view.container, 'right');
      click(right.element, right.at);
      expect(canvasEditor()).not.toBeNull();
    }
    const shapes = ofType<BoardShape>(ref, 'shape');
    expect(shapes).toHaveLength(6);
    expect(shapes.map((item) => item.x)).toEqual([0, 240, 480, 720, 960, 1200]);
    expect(new Set(shapes.map((item) => item.y))).toEqual(new Set([0]));
    expect(shapes.slice(1).every((item) => item.text === '' && item.fill === 'gray' && item.geometry === 'rectangle')).toBe(true);
    const links = connectors(ref);
    expect(links).toHaveLength(5);
    links.forEach((link, index) => {
      expect(link.from).toEqual({ objectId: shapes[index]!.id, anchor: 'right' });
      expect(link.to).toEqual({ objectId: shapes[index + 1]!.id, anchor: 'left' });
      expect(link.route).toBe('elbow');
      expect(link.endMarker).toBe('arrow');
      expect(link.stroke?.color).toBe('blue');
    });
  });

  it('takes back only the last node and its arrow on undo', () => {
    const { ref, root, svg, view } = open(ONE);
    click(svg, [80, 50]);
    for (let index = 0; index < 2; index += 1) {
      const right = dotOf(view.container, 'right');
      click(right.element, right.at);
    }
    fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    expect(ofType(ref, 'shape')).toHaveLength(2);
    expect(connectors(ref)).toHaveLength(1);
  });

  it('steps past an object in the way', () => {
    const source = shape('s', 0, 0);
    const blocker = shape('n', 240, 0);
    const placed = placeConnectedClone([source, blocker], source, 'right');
    expect([placed.x, placed.y]).toEqual([240, 140]);
    const crowded = [source, blocker, shape('m', 240, 140), shape('o', 240, -140), shape('p', 240, 280), shape('q', 240, -280)];
    expect([placeConnectedClone(crowded, source, 'right').x, placeConnectedClone(crowded, source, 'right').y]).toEqual([240, 0]);
  });

  it('does the same from the keyboard with Ctrl+Arrow, without opening the editor, and walks back with Alt+Arrow', () => {
    const { ref, root, svg } = open(ONE);
    click(svg, [80, 50]);
    root.focus();
    for (let index = 0; index < 3; index += 1) fireEvent.keyDown(root, { key: 'ArrowRight', ctrlKey: true });
    expect(canvasEditor()).toBeNull();
    const shapes = ofType<BoardShape>(ref, 'shape');
    expect(shapes.map((item) => item.x)).toEqual([0, 240, 480, 720]);
    expect(connectors(ref)).toHaveLength(3);
    expect(ref.current!.selection()).toEqual([shapes[3]!.id]);
    const walk = new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true });
    act(() => {
      root.dispatchEvent(walk);
    });
    expect(walk.defaultPrevented).toBe(true);
    expect(ref.current!.selection()).toEqual([shapes[2]!.id]);
    fireEvent.keyDown(root, { key: 'ArrowLeft', altKey: true });
    fireEvent.keyDown(root, { key: 'ArrowLeft', altKey: true });
    expect(ref.current!.selection()).toEqual(['s']);
    expect(neighbourInDirection(objectsOf(ref), find(ref, 's'), 'left')).toBeNull();
  });

  it('adds a note alone on a click, and a connected copy where a dot is dragged to empty space', async () => {
    const { ref, svg, view } = open({ formatVersion: '1.0', objects: [note('a', 0, 0, { color: 'green' })] });
    click(svg, [100, 100]);
    const right = dotOf(view.container, 'right');
    click(right.element, right.at);
    expect(ofType<BoardNote>(ref, 'note')).toHaveLength(2);
    expect(ofType<BoardNote>(ref, 'note')[1]!.color).toBe('green');
    expect(connectors(ref)).toHaveLength(0);
    fireEvent.keyDown(canvasEditor()!, { key: 'Escape' });
    click(svg, [100, 100]);
    const below = dotOf(view.container, 'bottom');
    press(below.element, below.at);
    fireEvent.pointerMove(svg, { ...screenAt([100, 700]), pointerId: 1 });
    await nextFrame();
    expect(view.container.querySelector('.rely-board-ghost')).not.toBeNull();
    release(svg, [100, 700]);
    const notes = ofType<BoardNote>(ref, 'note');
    expect(notes).toHaveLength(3);
    expect([notes[2]!.x, notes[2]!.y]).toEqual([0, 600]);
    expect(connectors(ref)[0]!.from).toEqual({ objectId: 'a', anchor: 'bottom' });
    expect(connectors(ref)[0]!.to).toEqual({ objectId: notes[2]!.id, anchor: 'top' });
  });

  it('shows a peer each node and its arrow together', () => {
    const { mine, theirs } = twoPeers();
    mine.seed(ONE);
    const seen: number[] = [];
    theirs.observe(() => seen.push((theirs.read().objects ?? []).length));
    const ref = createRef<WhiteboardEditorHandle>();
    const view = render(<WhiteboardEditor ref={ref} collaboration={{ shared: mine }} viewMode="edit" />);
    const root = view.container.querySelector('.rely-whiteboard-editor') as HTMLElement;
    const svg = view.container.querySelector('svg.rely-board-canvas')!;
    click(svg, [80, 50]);
    root.focus();
    seen.length = 0;
    fireEvent.keyDown(root, { key: 'ArrowRight', ctrlKey: true });
    fireEvent.keyDown(root, { key: 'ArrowRight', ctrlKey: true });
    expect(seen).toEqual([3, 5]);
  });
});

describe('the shape menu (P1.1)', () => {
  it('inserts any geometry in two clicks and remembers it', () => {
    const { ref, view } = open({ formatVersion: '1.0' });
    fireEvent.click(screen.getByRole('button', { name: L.shapeMenu }));
    const menu = screen.getByRole('menu', { name: L.shapeMenu });
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: L.geometries.diamond }));
    const [made] = ofType<BoardShape>(ref, 'shape');
    expect(made!.geometry).toBe('diamond');
    expect(made!.fill).toBe('gray');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('button', { name: L.tools.shape }).getAttribute('title')).toContain(L.geometries.diamond);
    // The geometry is no longer a menu of the toolbar shown only with the tool.
    expect(view.container.querySelector('.rely-toolbar-wrap > .rely-toolbar:first-child select[aria-label="Forma"]')).toBeNull();
  });

  it('chooses the rectangle with R and the ellipse with O', () => {
    const { ref, root, svg } = open({ formatVersion: '1.0' });
    root.focus();
    fireEvent.keyDown(root, { key: 'o' });
    expect(screen.getByRole('button', { name: L.tools.shape }).getAttribute('aria-pressed')).toBe('true');
    click(svg, [300, 300]);
    fireEvent.keyDown(canvasEditor()!, { key: 'Escape' });
    // With the new shape still selected an r would be typed into it: Esc lets go of it first.
    fireEvent.keyDown(root, { key: 'Escape' });
    fireEvent.keyDown(root, { key: 'r' });
    click(svg, [700, 300]);
    expect(ofType<BoardShape>(ref, 'shape').map((item) => item.geometry)).toEqual(['ellipse', 'rectangle']);
  });

  it('places a shape dragged from the menu where it is dropped', () => {
    const { ref, stage } = open({ formatVersion: '1.0' });
    fireEvent.click(screen.getByRole('button', { name: L.shapeMenu }));
    const item = within(screen.getByRole('menu')).getByRole('menuitemradio', { name: L.geometries.triangle });
    expect(item.getAttribute('draggable')).toBe('true');
    const transfer = dataTransfer({ values: { [SHAPE_DRAG_TYPE]: 'triangle' } });
    dragEvent('dragOver', stage, [400, 300], transfer);
    expect(screen.getByText(L.dropHint)).toBeDefined();
    dragEvent('drop', stage, [400, 300], transfer);
    const [made] = ofType<BoardShape>(ref, 'shape');
    expect(made!.geometry).toBe('triangle');
    expect([made!.x + made!.width / 2, made!.y + made!.height / 2]).toEqual([400, 300]);
    expect(screen.queryByText(L.dropHint)).toBeNull();
  });
});

describe('the tool lock (P1.2)', () => {
  it('keeps the locked note tool through five clicks, without opening the editor, until Esc', () => {
    const { ref, root, svg } = open({ formatVersion: '1.0' });
    root.focus();
    fireEvent.keyDown(root, { key: 'n' });
    fireEvent.keyDown(root, { key: 'q' });
    expect(screen.getByRole('button', { name: L.lockTool }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('status').textContent).toBe(L.toolLockedHint(L.tools.note));
    for (let index = 0; index < 5; index += 1) click(svg, [index * 250 + 100, 300]);
    expect(ofType(ref, 'note')).toHaveLength(5);
    expect(canvasEditor()).toBeNull();
    expect(screen.getByRole('button', { name: L.tools.note }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(root, { key: 'Escape' });
    expect(screen.getByRole('button', { name: L.tools.select }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: L.lockTool }).getAttribute('aria-pressed')).toBe('false');
  });

  it('locks a tool with a double click on its button', () => {
    const { ref, svg } = open({ formatVersion: '1.0' });
    fireEvent.doubleClick(screen.getByRole('button', { name: L.tools.frame }));
    click(svg, [400, 300]);
    expect(screen.getByRole('button', { name: L.tools.frame }).getAttribute('aria-pressed')).toBe('true');
    expect(ofType(ref, 'frame')).toHaveLength(1);
  });
});

describe('typing and the next item (P1.3)', () => {
  it('starts editing a selected note with the first character typed', () => {
    const { ref, root, svg } = open({ formatVersion: '1.0', objects: [note('a', 0, 0)] });
    click(svg, [100, 100]);
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    expect(find<BoardNote>(ref, 'a').text).toBe('c');
    const editor = canvasEditor()!;
    expect(editor.value).toBe('c');
    fireEvent.change(editor, { target: { value: 'ciao' } });
    expect(find<BoardNote>(ref, 'a').text).toBe('ciao');
  });

  it('types an n into a selected note instead of choosing the note tool', () => {
    const { ref, root, svg } = open({ formatVersion: '1.0', objects: [note('a', 0, 0)] });
    click(svg, [100, 100]);
    root.focus();
    fireEvent.keyDown(root, { key: 'n' });
    expect(find<BoardNote>(ref, 'a').text).toBe('n');
    expect(screen.getByRole('button', { name: L.tools.select }).getAttribute('aria-pressed')).toBe('true');
  });

  it('makes three aligned notes with Tab while typing', () => {
    const { ref, svg } = open({ formatVersion: '1.0', objects: [note('a', 0, 0, { color: 'pink' })] });
    fireEvent.doubleClick(svg, screenAt([100, 100]));
    for (let index = 0; index < 3; index += 1) fireEvent.keyDown(canvasEditor()!, { key: 'Tab' });
    const notes = ofType<BoardNote>(ref, 'note');
    expect(notes.map((item) => [item.x, item.y, item.color])).toEqual([
      [0, 0, 'pink'],
      [220, 0, 'pink'],
      [440, 0, 'pink'],
      [660, 0, 'pink'],
    ]);
    expect(ref.current!.selection()).toEqual([notes[3]!.id]);
  });

  it('makes the next connected shape with Ctrl+Enter while typing, its editor open', () => {
    const { ref, svg } = open({ formatVersion: '1.0', objects: [shape('s', 0, 0)] });
    fireEvent.doubleClick(svg, screenAt([80, 50]));
    fireEvent.keyDown(canvasEditor()!, { key: 'Enter', ctrlKey: true });
    expect(ofType(ref, 'shape')).toHaveLength(2);
    expect(connectors(ref)).toHaveLength(1);
    expect(canvasEditor()).not.toBeNull();
  });

  it('pastes at the pointer without a room', async () => {
    const { ref, root, svg } = open({ formatVersion: '1.0' });
    fireEvent.pointerMove(svg, screenAt([600, 400]));
    await nextFrame();
    root.focus();
    fireEvent.paste(root, { clipboardData: { getData: (type: string) => (type === 'text/plain' ? 'Idea' : ''), files: [] } });
    const [made] = ofType<BoardNote>(ref, 'note');
    expect([made!.x, made!.y]).toEqual([500, 300]);
  });

  it('turns single-key shortcuts off', () => {
    const { root } = open({ formatVersion: '1.0' }, { singleKeyShortcuts: false });
    root.focus();
    fireEvent.keyDown(root, { key: 'n' });
    fireEvent.keyDown(root, { key: '?' });
    expect(screen.getByRole('button', { name: L.tools.select }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('frames as containers (P1.4)', () => {
  const NOTES: BoardJson = { formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 250, 0), note('c', 500, 0)] };

  it('takes in the objects a new frame is drawn around, which then move with it', async () => {
    const { ref, root, svg } = open(NOTES);
    root.focus();
    fireEvent.keyDown(root, { key: 'f' });
    press(svg, [-50, -50]);
    release(svg, [750, 250]);
    const [frame] = ofType<BoardFrame>(ref, 'frame');
    expect(['a', 'b', 'c'].map((id) => find<BoardNote>(ref, id).frameId)).toEqual([frame!.id, frame!.id, frame!.id]);
    // One step: the undo takes the frame and the membership away together.
    ref.current!.shared.undo();
    expect(ofType(ref, 'frame')).toHaveLength(0);
    expect(find<BoardNote>(ref, 'a').frameId ?? null).toBeNull();
    ref.current!.shared.redo();
    // Dragged by its title, the frame carries its notes.
    await dragTo(svg, [0, -60], [0, -60], [100, -60]);
    expect(find<BoardNote>(ref, 'a').x).toBe(100);
    expect(find<BoardNote>(ref, 'c').x).toBe(600);
  });

  it('takes a press inside a frame as empty space: a double click adds a member, a marquee selects what it covers', () => {
    const board: BoardJson = { formatVersion: '1.0', objects: [{ id: 'f', type: 'frame', x: 0, y: 0, width: 800, height: 600, title: 'Idee' }, note('a', 50, 50, { frameId: 'f' }), note('b', 500, 300, { frameId: 'f' })] };
    const { ref, svg } = open(board);
    click(svg, [400, 250]);
    expect(ref.current!.selection()).toEqual([]);
    press(svg, [20, 20]);
    release(svg, [300, 300]);
    expect(ref.current!.selection()).toEqual(['a']);
    fireEvent.doubleClick(svg, screenAt([400, 200]));
    const created = ofType<BoardNote>(ref, 'note').find((item) => !['a', 'b'].includes(item.id))!;
    expect(created.frameId).toBe('f');
    // The frame itself is taken by its outline.
    click(svg, [2, 300]);
    expect(ref.current!.selection()).toEqual(['f']);
  });

  it('lights up the frame a dragged object would drop into, and lets a resized frame take objects in', async () => {
    const board: BoardJson = { formatVersion: '1.0', objects: [{ id: 'f', type: 'frame', x: 0, y: 0, width: 400, height: 400, title: 'Idee' }, note('a', 600, 0)] };
    const { ref, svg, view } = open(board);
    press(svg, [700, 100]);
    fireEvent.pointerMove(svg, { ...screenAt([200, 200]), pointerId: 1 });
    await nextFrame();
    expect(view.container.querySelector('.rely-board-drop-target')).not.toBeNull();
    release(svg, [700, 100]);
    expect(view.container.querySelector('.rely-board-drop-target')).toBeNull();
    expect(find<BoardNote>(ref, 'a').frameId ?? null).toBeNull();
    click(svg, [2, 200]);
    const handle = view.container.querySelector('rect.rely-board-handle[data-handle="e"]')!;
    press(handle, [400, 200]);
    fireEvent.pointerMove(svg, { ...screenAt([900, 200]), pointerId: 1 });
    await nextFrame();
    release(svg, [900, 200]);
    expect(find<BoardNote>(ref, 'a').frameId).toBe('f');
  });
});

describe('drops and the insertion API (P1.5)', () => {
  it('places two dropped images at the drop point, 24 apart', async () => {
    const { ref, stage } = open({ formatVersion: '1.0' });
    const transfer = dataTransfer({ files: [droppedFile(png(1)), droppedFile(png(2))] });
    dragEvent('dragOver', stage, [300, 300], transfer);
    dragEvent('drop', stage, [300, 300], transfer);
    await wait(50);
    const images = ofType<BoardImage>(ref, 'image');
    expect(images.map((image) => [image.x + image.width / 2, image.y + image.height / 2])).toEqual([
      [300, 300],
      [324, 324],
    ]);
    expect(ref.current!.media()).toHaveLength(2);
  });

  it('refuses a drop past the limit of 100 images with the notice', async () => {
    const media: BoardMediaFile[] = Array.from({ length: 100 }, (_, index) => ({ path: `media/${index.toString(16).padStart(64, '0')}.png`, bytes: png(index) }));
    const objects: BoardImage[] = media.map((item, index) => ({ id: `i${index}`, type: 'image', x: index * 10, y: 0, width: 10, height: 10, media: item.path }));
    const ref = createRef<WhiteboardEditorHandle>();
    const view = render(<WhiteboardEditor ref={ref} board={{ board: { formatVersion: '1.0', objects }, media }} viewMode="edit" />);
    const stage = view.container.querySelector('.rely-board-stage')!;
    dragEvent('drop', stage, [300, 300], dataTransfer({ files: [droppedFile(png(200))] }));
    await wait(50);
    expect(screen.getByRole('alert').textContent).toBe(L.imageLimit);
    expect(objectsOf(ref)).toHaveLength(100);
  });

  it('images deleted from the board do not count against the image limit', async () => {
    // The bytes of 100 images the board no longer shows, kept for an undo.
    const media: BoardMediaFile[] = Array.from({ length: 100 }, (_, index) => ({ path: `media/${index.toString(16).padStart(64, '0')}.png`, bytes: png(index) }));
    const ref = createRef<WhiteboardEditorHandle>();
    render(<WhiteboardEditor ref={ref} board={{ board: { formatVersion: '1.0' }, media }} viewMode="edit" />);
    let result: Awaited<ReturnType<WhiteboardEditorHandle['insertImage']>> | undefined;
    await act(async () => {
      result = await ref.current!.insertImage(png(200));
    });
    expect(result!.ok).toBe(true);
    expect(ofType<BoardImage>(ref, 'image')).toHaveLength(1);
  });

  it('drops text as notes, and lets the host claim a drop first', () => {
    const claimed: BoardPoint[] = [];
    const { ref, stage } = open({ formatVersion: '1.0' }, { onExternalDrop: (event, at) => (event.dataTransfer.getData('text/plain') === 'drive' ? (claimed.push(at), true) : false) });
    dragEvent('drop', stage, [300, 300], dataTransfer({ values: { 'text/plain': 'Uno\nDue' } }));
    expect(ofType<BoardNote>(ref, 'note').map((item) => item.text)).toEqual(['Uno', 'Due']);
    dragEvent('drop', stage, [100, 50], dataTransfer({ values: { 'text/plain': 'drive' } }));
    expect(claimed).toEqual([[100, 50]]);
    expect(ofType(ref, 'note')).toHaveLength(2);
  });

  it('inserts an image for the host, synced to a peer with its bytes in one change', async () => {
    const { mine, theirs } = twoPeers();
    mine.seed({ formatVersion: '1.0' });
    const seen: number[] = [];
    theirs.observe(() => seen.push(theirs.mediaFiles().length));
    const ref = createRef<WhiteboardEditorHandle>();
    render(<WhiteboardEditor ref={ref} collaboration={{ shared: mine }} viewMode="edit" />);
    let result: Awaited<ReturnType<WhiteboardEditorHandle['insertImage']>> | undefined;
    await act(async () => {
      result = await ref.current!.insertImage(png(7), { at: [50, 60], altText: 'Logo' });
    });
    expect(result!.ok).toBe(true);
    const image = (theirs.read().objects ?? [])[0] as BoardImage;
    expect(image.altText).toBe('Logo');
    expect([image.x + image.width / 2, image.y + image.height / 2]).toEqual([50, 60]);
    expect(seen).toEqual([1]);
    let refused: Awaited<ReturnType<WhiteboardEditorHandle['insertImage']>> | undefined;
    await act(async () => {
      refused = await ref.current!.insertImage(Uint8Array.from([1, 2, 3]));
    });
    expect(refused).toEqual({ ok: false, reason: 'imageType' });
  });

  it('inserts objects for the host by the middle of their box, connectors kept, as one step', () => {
    const { ref } = open({ formatVersion: '1.0', objects: [note('x', 0, 0)] });
    let result!: ReturnType<WhiteboardEditorHandle['insertObjects']>;
    act(() => {
      result = ref.current!.insertObjects(
      [note('p', 0, 0), note('q', 300, 0), { id: 'k', type: 'connector', from: { objectId: 'p', anchor: 'right' }, to: { objectId: 'q', anchor: 'left' }, route: 'straight', points: [[200, 100], [300, 100]] }],
        { at: [1250, 1100] },
      );
    });
    expect(result.ok).toBe(true);
    const ids = result.ok ? result.ids : [];
    expect(ids).toHaveLength(3);
    expect(ids).not.toContain('p');
    const [p, q, k] = ids.map((id) => find<BoardObject>(ref, id)) as [BoardNote, BoardNote, BoardConnector];
    expect([p.x, p.y, q.x]).toEqual([1000, 1000, 1300]);
    expect(k.from).toMatchObject({ objectId: p.id });
    expect(ref.current!.selection()).toEqual(ids);
    act(() => {
      ref.current!.shared.undo();
    });
    expect(objectsOf(ref).map((object) => object.id)).toEqual(['x']);
    expect(ref.current!.insertObjects([])).toEqual({ ok: false, reason: 'invalid' });
  });

  it('tells the host the middle of the view and the pointer', async () => {
    const { ref, svg } = open({ formatVersion: '1.0' });
    const centre = ref.current!.viewportCenter();
    expect(centre.every(Number.isFinite)).toBe(true);
    expect(ref.current!.pointer()).toBeNull();
    fireEvent.pointerMove(svg, screenAt([120, 80]));
    await nextFrame();
    expect(ref.current!.pointer()).toEqual([120, 80]);
  });
});

describe('the quick insert palette (P1.6) and emoji (P1.10)', () => {
  async function openPalette(svg: Element, root: HTMLElement, at: BoardPoint = [400, 300]) {
    fireEvent.pointerMove(svg, screenAt(at));
    await nextFrame();
    root.focus();
    fireEvent.keyDown(root, { key: '/', ctrlKey: true });
    return screen.getByRole('combobox', { name: L.quickInsert }) as HTMLInputElement;
  }

  it('inserts a diamond at the pointer from "rombo" and Enter', async () => {
    const { ref, root, svg } = open({ formatVersion: '1.0' });
    const input = await openPalette(svg, root);
    fireEvent.change(input, { target: { value: 'rombo' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const [made] = ofType<BoardShape>(ref, 'shape');
    expect(made!.geometry).toBe('diamond');
    expect([made!.x + made!.width / 2, made!.y + made!.height / 2]).toEqual([400, 300]);
    expect(screen.queryByRole('combobox', { name: /Inserimento rapido|Quick insert/ })).toBeNull();
  });

  it('finds entries in English with Italian labels, and in Italian with English ones', () => {
    expect(searchScore('diamond', [L.geometries.diamond, ITALIAN_WHITEBOARD_EDITOR_LABELS.geometries.diamond, ENGLISH_WHITEBOARD_EDITOR_LABELS.geometries.diamond])).not.toBeNull();
    expect(searchScore('nota gialla', ['Nota gialla'])).not.toBeNull();
    expect(searchScore('xyz', ['Nota gialla'])).toBeNull();
    expect(searchScore('cornice', ['Riquadro', 'cornice'])).not.toBeNull();
  });

  it('is a combobox over a listbox, moved through with the arrows and closed with Esc', async () => {
    const { root, svg } = open({ formatVersion: '1.0' }, { labels: ENGLISH_WHITEBOARD_EDITOR_LABELS });
    fireEvent.pointerMove(svg, screenAt([400, 300]));
    await nextFrame();
    root.focus();
    fireEvent.keyDown(root, { key: '/', ctrlKey: true });
    const input = screen.getByRole('combobox', { name: ENGLISH_WHITEBOARD_EDITOR_LABELS.quickInsert });
    const list = screen.getByRole('listbox');
    expect(input.getAttribute('aria-controls')).toBe(list.id);
    const options = within(list).getAllByRole('option');
    expect(input.getAttribute('aria-activedescendant')).toBe(options[0]!.id);
    expect(options[0]!.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input.getAttribute('aria-activedescendant')).toBe(options[1]!.id);
    fireEvent.change(input, { target: { value: 'rombo' } });
    expect(within(screen.getByRole('listbox')).getAllByRole('option')[0]!.textContent).toContain(ENGLISH_WHITEBOARD_EDITOR_LABELS.geometries.diamond);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('combobox', { name: /Inserimento rapido|Quick insert/ })).toBeNull();
  });

  it('lists and runs the host entries, and puts the last used first', async () => {
    const runs: { at: BoardPoint; hasHandle: boolean }[] = [];
    const { root, svg } = open(
      { formatVersion: '1.0' },
      { insertItems: [{ id: 'drive', label: 'Immagine da Drive', keywords: ['drive', 'file'], run: ({ at, handle }) => runs.push({ at, hasHandle: typeof handle.insertImage === 'function' }) }] },
    );
    let input = await openPalette(svg, root, [250, 150]);
    fireEvent.change(input, { target: { value: 'drive' } });
    expect(within(screen.getByRole('listbox')).getAllByRole('option')[0]!.textContent).toContain('Immagine da Drive');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(runs).toEqual([{ at: [250, 150], hasHandle: true }]);
    input = await openPalette(svg, root, [250, 150]);
    expect(within(screen.getByRole('listbox')).getAllByRole('option')[0]!.textContent).toContain('Immagine da Drive');
    fireEvent.click(within(screen.getByRole('listbox')).getAllByRole('option')[0]!);
    expect(runs).toHaveLength(2);
  });

  it('inserts an emoji sticker from its grid, or straight from a search', async () => {
    const { ref, root, svg, view } = open({ formatVersion: '1.0' });
    let input = await openPalette(svg, root);
    fireEvent.change(input, { target: { value: 'emoji' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('combobox', { name: L.emoji })).toBeDefined();
    const heart = within(screen.getByRole('listbox')).getByRole('option', { name: L.emojiNames.heart });
    fireEvent.click(heart);
    const [sticker] = ofType<BoardText>(ref, 'text');
    expect(sticker!.text).toBe('❤️');
    expect(sticker!.fontSize).toBe(64);
    expect([sticker!.x + sticker!.width / 2, sticker!.y + sticker!.height / 2]).toEqual([400, 300]);
    expect([...view.container.querySelectorAll('svg text')].some((text) => text.textContent?.includes('❤️'))).toBe(true);
    input = await openPalette(svg, root, [100, 100]);
    fireEvent.change(input, { target: { value: 'razzo' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(ofType<BoardText>(ref, 'text').map((item) => item.text)).toEqual(['❤️', '🚀']);
  });
});

describe('review fixes: quick create, insertion point, drops and menus', () => {
  function text(id: string, x: number, y: number, value: string): BoardText {
    return { id, type: 'text', x, y, width: 240, height: 60, text: value, fontFamily: 'sans', fontSize: 24, color: 'black' };
  }

  it('adds nothing for a quick create from a text left empty, and the copy with its arrow with the first character', () => {
    const { ref, root, svg, view } = open({ formatVersion: '1.0', objects: [text('t', 0, 0, 'Ciao')] });
    click(svg, [100, 30]);
    let right = dotOf(view.container, 'right');
    click(right.element, right.at);
    expect(canvasEditor()).not.toBeNull();
    // Waiting for its first character, the copy and its arrow are not on the board yet.
    expect(objectsOf(ref).map((object) => object.id)).toEqual(['t']);
    expect(view.container.querySelector('.rely-board-draft')).not.toBeNull();
    fireEvent.keyDown(canvasEditor()!, { key: 'Escape' });
    expect(objectsOf(ref).map((object) => object.id)).toEqual(['t']);
    expect(view.container.querySelector('.rely-board-draft')).toBeNull();
    // Typed in, the copy and its arrow arrive together, as one step.
    click(svg, [100, 30]);
    right = dotOf(view.container, 'right');
    click(right.element, right.at);
    fireEvent.change(canvasEditor()!, { target: { value: 'D' } });
    const copy = ofType<BoardText>(ref, 'text')[1]!;
    expect(copy.text).toBe('D');
    expect(connectors(ref)).toHaveLength(1);
    expect(connectors(ref)[0]!.to).toEqual({ objectId: copy.id, anchor: 'left' });
    expect(connectors(ref)[0]!.points!.length).toBeGreaterThan(1);
    fireEvent.keyDown(canvasEditor()!, { key: 'Escape' });
    root.focus();
    fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    expect(objectsOf(ref).map((object) => object.id)).toEqual(['t']);
  });

  it('brings back the text an emptied text had on one undo, never an empty object', async () => {
    const { ref, root, svg } = open({ formatVersion: '1.0', objects: [text('t', 0, 0, 'a')] });
    fireEvent.doubleClick(svg, screenAt([100, 30]));
    fireEvent.change(canvasEditor()!, { target: { value: '' } });
    // A pause: the emptying is a step of its own.
    await wait(400);
    fireEvent.keyDown(canvasEditor()!, { key: 'Escape' });
    expect(objectsOf(ref)).toHaveLength(0);
    root.focus();
    fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    expect(objectsOf(ref).map((object) => [object.id, (object as BoardText).text])).toEqual([['t', 'a']]);
    fireEvent.keyDown(root, { key: 'y', ctrlKey: true });
    expect(objectsOf(ref)).toHaveLength(0);
  });

  it('ignores the double click of a click on a dot: one note, no stray one in the gap', () => {
    const { ref, svg, view } = open({ formatVersion: '1.0', objects: [note('a', 0, 0)] });
    click(svg, [100, 100]);
    const right = dotOf(view.container, 'right');
    click(right.element, right.at);
    // The second press lands on the canvas, the dot gone from under it, then the double click.
    click(svg, right.at);
    fireEvent.doubleClick(svg, screenAt(right.at));
    const notes = ofType<BoardNote>(ref, 'note');
    expect(notes).toHaveLength(2);
    expect(ref.current!.selection()).toEqual([notes[1]!.id]);
    expect(canvasEditor()).not.toBeNull();
  });

  it('forgets the pointer when it leaves the board: the toolbar palette inserts in the middle of the view', async () => {
    const { ref, svg } = open({ formatVersion: '1.0', objects: [note('a', 0, 0)] });
    fireEvent.pointerMove(svg, screenAt([120, 80]));
    await nextFrame();
    expect(ref.current!.pointer()).toEqual([120, 80]);
    fireEvent.pointerLeave(svg, screenAt([120, -40]));
    expect(ref.current!.pointer()).toBeNull();
    const centre = ref.current!.viewportCenter();
    fireEvent.click(screen.getByRole('button', { name: L.quickInsert }));
    const input = screen.getByRole('combobox', { name: L.quickInsert });
    fireEvent.change(input, { target: { value: 'rombo' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const [made] = ofType<BoardShape>(ref, 'shape');
    expect(made!.x + made!.width / 2).toBeCloseTo(centre[0], 0);
    expect(made!.y + made!.height / 2).toBeCloseTo(centre[1], 0);
  });

  it('keeps the limit of a thousand objects for images dropped together', async () => {
    const many = Array.from({ length: 998 }, (_, index) => note(`n${index}`, (index % 40) * 220, Math.floor(index / 40) * 220));
    const { ref, stage } = open({ formatVersion: '1.0', objects: many });
    dragEvent('drop', stage, [300, 300], dataTransfer({ files: [1, 2, 3, 4, 5].map((seed) => droppedFile(png(seed * 10))) }));
    await wait(100);
    expect(objectsOf(ref)).toHaveLength(1000);
    expect(ref.current!.media()).toHaveLength(2);
    expect(screen.getByRole('alert').textContent).toBe(L.objectLimit);
  });

  it('gives the keyboard back to the shape menu’s button on Esc and Tab, and to the canvas after a pick', () => {
    const { root } = open({ formatVersion: '1.0' });
    const caret = screen.getByRole('button', { name: L.shapeMenu });
    fireEvent.click(caret);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(caret);
    fireEvent.click(caret);
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(caret);
    fireEvent.click(caret);
    fireEvent.click(screen.getByRole('menuitemradio', { name: L.geometries.ellipse }));
    // The new shape's editor has the keyboard, and gives it to the canvas when it closes.
    expect(document.activeElement).toBe(canvasEditor());
    fireEvent.keyDown(canvasEditor()!, { key: 'Escape' });
    expect(document.activeElement).toBe(root);
  });

  it('lets the keyboard go where the person moved it when the palette loses it', () => {
    const outside = document.createElement('input');
    document.body.appendChild(outside);
    try {
      const { root } = open({ formatVersion: '1.0', objects: [note('a', 0, 0)] });
      root.focus();
      fireEvent.keyDown(root, { key: '/', ctrlKey: true });
      const input = screen.getByRole('combobox', { name: L.quickInsert });
      expect(document.activeElement).toBe(input);
      act(() => outside.focus());
      expect(screen.queryByRole('combobox', { name: L.quickInsert })).toBeNull();
      expect(document.activeElement).toBe(outside);
      // Closed with Esc, it gives the keyboard back to the canvas.
      root.focus();
      fireEvent.keyDown(root, { key: '/', ctrlKey: true });
      fireEvent.keyDown(screen.getByRole('combobox', { name: L.quickInsert }), { key: 'Escape' });
      expect(document.activeElement).toBe(root);
    } finally {
      outside.remove();
    }
  });
});

describe('the shortcuts every editor shares', () => {
  it('F2 edits the selected object as Enter does, and AltGr types into it', () => {
    const { ref, root, svg } = open({ formatVersion: '1.0', objects: [note('a', 0, 0, { text: 'uno' }), note('b', 400, 0)] });
    click(svg, [100, 100]);
    root.focus();
    fireEvent.keyDown(root, { key: 'F2' });
    expect(canvasEditor()?.value).toBe('uno');
    fireEvent.keyDown(canvasEditor()!, { key: 'Escape' });
    expect(canvasEditor()).toBeNull();

    // AltGr arrives as Ctrl+Alt: the character it types starts the text, it is no command.
    click(svg, [500, 100]);
    root.focus();
    fireEvent.keyDown(root, { key: '@', ctrlKey: true, altKey: true });
    expect(find<BoardNote>(ref, 'b').text).toBe('@');
  });

  it('Ctrl+S calls the host, from the canvas and from a text being written; reload never reaches the browser', () => {
    const onSaveShortcut = vi.fn();
    const { root, svg } = open({ formatVersion: '1.0', objects: [note('a', 0, 0)] }, { onSaveShortcut });
    root.focus();
    expect(fireEvent.keyDown(root, { key: 's', ctrlKey: true })).toBe(false);
    click(svg, [100, 100]);
    fireEvent.keyDown(root, { key: 'Enter' });
    expect(fireEvent.keyDown(canvasEditor()!, { key: 's', metaKey: true })).toBe(false);
    expect(onSaveShortcut).toHaveBeenCalledTimes(2);
    expect(fireEvent.keyDown(canvasEditor()!, { key: 'd', ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(root, { key: 'r', ctrlKey: true })).toBe(false);
  });

  it('Ctrl+C without a copy event (Safari) still copies, and Ctrl+V pastes the objects', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    try {
      const { ref, root, svg } = open({ formatVersion: '1.0', objects: [note('a', 0, 0, { text: 'idea' })] });
      click(svg, [100, 100]);
      root.focus();
      expect(fireEvent.keyDown(root, { key: 'c', metaKey: true })).toBe(true);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      expect(writeText).toHaveBeenCalledWith('idea');
      // The clipboard holds the text alone: being the last copy's, the objects are pasted.
      fireEvent.paste(root, { clipboardData: { getData: (type: string) => (type === 'text/plain' ? 'idea' : ''), files: [] } });
      const notes = ofType<BoardNote>(ref, 'note');
      expect(notes).toHaveLength(2);
      expect(notes.map((each) => each.color)).toEqual([notes[0]!.color, notes[0]!.color]);

      // Cut the same way: the selection goes once the copy is made.
      writeText.mockClear();
      fireEvent.keyDown(root, { key: 'x', ctrlKey: true });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      expect(writeText).toHaveBeenCalledWith('idea');
      expect(ofType<BoardNote>(ref, 'note')).toHaveLength(1);
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });
});
