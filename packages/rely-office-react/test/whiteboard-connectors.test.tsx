// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// The whiteboard's connectors, hit areas, hover, text objects and navigation, driven through the
// pointer and the keyboard as a person would.

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { Profiler, createRef } from 'react';
import * as Y from 'yjs';
import { SharedBoard } from '../src/collab/index.js';
import { ENGLISH_WHITEBOARD_EDITOR_LABELS, ITALIAN_WHITEBOARD_EDITOR_LABELS, WhiteboardEditor, type WhiteboardEditorHandle } from '../src/index.js';
import { connectTargetAt, hits, objectAt, reversed } from '../src/board/board-model.js';
import type { BoardConnector, BoardJson, BoardNote, BoardObject, BoardPoint, BoardShape, BoardText } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';
import { expectWithinFrame } from './perf.js';

const L = ITALIAN_WHITEBOARD_EDITOR_LABELS;

/** The box text is typed in over the canvas (the properties may hold a field of the same name). */
function canvasEditor(): HTMLTextAreaElement | null {
  return document.querySelector('textarea.rely-board-text-editor');
}

// jsdom lays nothing out: the canvas sits at the page's top left, 1024 by 640, its view starting
// 40 units above and left of the board's origin at 100%.
const ORIGIN = 40;

function note(id: string, x: number, y: number, frameId?: string): BoardNote {
  return { id, type: 'note', x, y, width: 200, height: 200, text: id, color: 'yellow', ...(frameId ? { frameId } : {}) };
}

function connector(id: string, from: BoardConnector['from'], to: BoardConnector['to'], points: BoardPoint[], extra: Partial<BoardConnector> = {}): BoardConnector {
  return { id, type: 'connector', from, to, route: 'straight', endMarker: 'arrow', points, ...extra };
}

function open(board: BoardJson, extra: Partial<Parameters<typeof WhiteboardEditor>[0]> = {}) {
  const ref = createRef<WhiteboardEditorHandle>();
  const view = render(<WhiteboardEditor ref={ref} board={{ board }} viewMode="edit" {...extra} />);
  const root = view.container.querySelector('.rely-whiteboard-editor') as HTMLElement;
  const svg = view.container.querySelector('svg.rely-board-canvas') as SVGSVGElement;
  return { ref, view, root, svg };
}

/** Where board point `point` is on the screen at 100%. */
function screenAt(point: BoardPoint): { clientX: number; clientY: number } {
  return { clientX: point[0] + ORIGIN, clientY: point[1] + ORIGIN };
}

function press(target: Element, point: BoardPoint, extra: Record<string, unknown> = {}) {
  fireEvent.pointerDown(target, { ...screenAt(point), button: 0, pointerId: 1, ...extra });
}

function release(target: Element, point: BoardPoint) {
  fireEvent.pointerUp(target, { ...screenAt(point), button: 0, pointerId: 1 });
}

function click(target: Element, point: BoardPoint) {
  press(target, point);
  release(target, point);
}

function drag(target: Element, from: BoardPoint, to: BoardPoint) {
  press(target, from);
  release(target, to);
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

/** One animation frame: pointer moves are applied on the next frame. */
async function nextFrame() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
}

beforeAll(loadWasm);

const FRAMED: BoardJson = {
  formatVersion: '1.0',
  objects: [
    { id: 'f', type: 'frame', x: 0, y: 0, width: 800, height: 400, title: 'Idee' },
    note('a', 20, 40, 'f'),
    note('b', 500, 40, 'f'),
    note('c', 300, 600),
  ],
};

describe('connector bugs (P0.1)', () => {
  it('leaves the start free when a connector starts in empty space inside a frame', () => {
    const { ref, root, svg } = open(FRAMED);
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    drag(svg, [350, 300], [600, 140]);
    const [made] = connectors(ref);
    expect(made).toBeDefined();
    expect('objectId' in made!.from).toBe(false);
    expect(made!.to).toMatchObject({ objectId: 'b' });
  });

  it('binds to a frame on its outline or its title only', () => {
    const frame = FRAMED.objects![0]!;
    const reach = 8;
    expect(connectTargetAt(FRAMED.objects!, [350, 300], 4, reach)).toBeNull();
    expect(connectTargetAt(FRAMED.objects!, [3, 300], 4, reach)?.id).toBe(frame.id);
    expect(connectTargetAt(FRAMED.objects!, [350, 396], 4, reach)?.id).toBe(frame.id);
    expect(connectTargetAt(FRAMED.objects!, [10, -10], 4, reach)?.id).toBe(frame.id);
    expect(connectTargetAt(FRAMED.objects!, [100, 100], 4, reach)?.id).toBe('a');
    expect(connectTargetAt(FRAMED.objects!, [100, 100], 4, reach, new Set(['a']))).toBeNull();
  });

  const LINKED: BoardJson = {
    formatVersion: '1.0',
    objects: [...FRAMED.objects!, connector('k', { objectId: 'a', anchor: 'bottom' }, { objectId: 'c', anchor: 'top' }, [[120, 240], [400, 600]])],
  };

  function selectConnector(svg: Element) {
    // A press on the line selects the connector alone.
    click(svg, [260, 420]);
  }

  it('drops an endpoint in empty space inside a frame as a free end', () => {
    const { ref, svg, view } = open(LINKED);
    selectConnector(svg);
    expect(ref.current!.selection()).toEqual(['k']);
    const handle = view.container.querySelector('circle.rely-board-handle[data-endpoint="to"]')!;
    press(handle, [400, 600]);
    release(svg, [350, 300]);
    expect(find<BoardConnector>(ref, 'k').to).toEqual({ point: [350, 300] });
  });

  it('never drops an endpoint on the object at the other end', () => {
    const { ref, svg, view } = open(LINKED);
    selectConnector(svg);
    const handle = view.container.querySelector('circle.rely-board-handle[data-endpoint="to"]')!;
    press(handle, [400, 600]);
    release(svg, [120, 140]);
    const moved = find<BoardConnector>(ref, 'k');
    expect(moved.to).toEqual({ point: [120, 140] });
    expect(moved.from).toMatchObject({ objectId: 'a' });
  });

  it('lets go of bound ends when the connector is dragged alone, as one step', () => {
    const { ref, root, svg } = open(LINKED);
    selectConnector(svg);
    drag(svg, [260, 420], [310, 470]);
    const moved = find<BoardConnector>(ref, 'k');
    expect(moved.from).toEqual({ point: [170, 290] });
    expect(moved.to).toEqual({ point: [450, 650] });
    expect(moved.points).toEqual([
      [170, 290],
      [450, 650],
    ]);
    fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    expect(find<BoardConnector>(ref, 'k').from).toMatchObject({ objectId: 'a' });
    expect(find<BoardConnector>(ref, 'k').to).toMatchObject({ objectId: 'c' });
  });

  it('lets go of bound ends when the connector is nudged with the keys', () => {
    const { ref, root, svg } = open(LINKED);
    selectConnector(svg);
    fireEvent.keyDown(root, { key: 'ArrowRight' });
    expect(find<BoardConnector>(ref, 'k').from).toEqual({ point: [121, 240] });
  });

  it('keeps the ends bound when their objects move with the connector', () => {
    const { ref, root } = open(LINKED);
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(root, { key: 'ArrowRight' });
    const moved = find<BoardConnector>(ref, 'k');
    expect(moved.from).toMatchObject({ objectId: 'a' });
    expect(moved.to).toMatchObject({ objectId: 'c' });
  });

  for (const route of ['straight', 'elbow', 'curved'] as const) {
    it(`centres the label editor on the drawn label of a ${route} connector`, () => {
      const points: BoardPoint[] =
        route === 'straight'
          ? [
              [100, 100],
              [500, 100],
            ]
          : route === 'elbow'
            ? [
                [100, 100],
                [300, 100],
                [300, 400],
                [500, 400],
              ]
            : [
                [100, 100],
                [100, 400],
                [500, 100],
                [500, 400],
              ];
      const { view, svg } = open({ formatVersion: '1.0', objects: [connector('k', { point: points[0]! }, { point: points.at(-1)! }, points, { route, label: 'Etichetta' })] });
      fireEvent.doubleClick(svg, screenAt([101, 101]));
      const editor = canvasEditor()!;
      expect(editor.getAttribute('aria-label')).toBe(L.label);
      const centre = [Number.parseFloat(editor.style.left) + Number.parseFloat(editor.style.width) / 2 - ORIGIN, Number.parseFloat(editor.style.top) + Number.parseFloat(editor.style.height) / 2 - ORIGIN];
      const box = view.container.querySelector('svg.rely-board-canvas g > g > rect[fill="#FFFFFF"]')!;
      const label = [Number(box.getAttribute('x')) + Number(box.getAttribute('width')) / 2, Number(box.getAttribute('y')) + Number(box.getAttribute('height')) / 2];
      expect(Math.abs(centre[0]! - label[0]!)).toBeLessThanOrEqual(2);
      expect(Math.abs(centre[1]! - label[1]!)).toBeLessThanOrEqual(2);
    });
  }

  const THREE: BoardJson = {
    formatVersion: '1.0',
    objects: [
      connector('k1', { point: [0, 0] }, { point: [300, 0] }, [[0, 0], [300, 0]], { stroke: { width: 1 } }),
      connector('k2', { point: [0, 100] }, { point: [300, 100] }, [[0, 100], [300, 100]], { stroke: { width: 4, style: 'dashed' }, startMarker: 'arrow' }),
      connector('k3', { point: [0, 200] }, { point: [300, 200] }, [[0, 200], [300, 200]], { stroke: { width: 8 } }),
    ],
  };

  it('changes the colour of several connectors and keeps each width', () => {
    const { ref, root } = open(THREE);
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    fireEvent.click(within(screen.getByRole('group', { name: L.stroke })).getByRole('button', { name: L.colors.orange }));
    expect(connectors(ref).map((item) => item.stroke)).toEqual([
      { width: 1, color: 'orange' },
      { width: 4, style: 'dashed', color: 'orange' },
      { width: 8, color: 'orange' },
    ]);
  });

  it('turns an arrow on for all unless all have it', () => {
    const { ref, root } = open(THREE);
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    const start = screen.getByRole('button', { name: L.startArrow });
    expect(start.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(start);
    expect(connectors(ref).map((item) => item.startMarker)).toEqual(['arrow', 'arrow', 'arrow']);
    fireEvent.click(screen.getByRole('button', { name: L.startArrow }));
    expect(connectors(ref).map((item) => item.startMarker)).toEqual(['none', 'none', 'none']);
  });

  it('makes a change of route a step of its own', () => {
    const { ref, root } = open(THREE);
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    fireEvent.click(screen.getByRole('button', { name: L.routes.curved }));
    fireEvent.click(within(screen.getByRole('group', { name: L.stroke })).getByRole('button', { name: L.colors.green }));
    fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    expect(connectors(ref).map((item) => item.route)).toEqual(['curved', 'curved', 'curved']);
    expect(connectors(ref).map((item) => item.stroke?.color)).toEqual([undefined, undefined, undefined]);
    fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    expect(connectors(ref).map((item) => item.route)).toEqual(['straight', 'straight', 'straight']);
  });
});

describe('hit areas, hover and cursors (P0.2)', () => {
  const THIN: BoardJson = {
    formatVersion: '1.0',
    objects: [connector('k', { point: [0, 500] }, { point: [400, 500] }, [[0, 500], [400, 500]], { stroke: { width: 1 } })],
  };

  it('takes a thin connector within 6 pixels of its line at 100%', () => {
    const { ref, svg } = open(THIN);
    click(svg, [200, 506]);
    expect(ref.current!.selection()).toEqual(['k']);
    click(svg, [200, 520]);
    expect(ref.current!.selection()).toEqual([]);
    fireEvent.doubleClick(svg, screenAt([200, 494.5]));
    expect(canvasEditor()?.getAttribute('aria-label')).toBe(L.label);
  });

  it('takes a thin connector within 6 pixels of its line at 50%', () => {
    const { ref, svg } = open(THIN);
    fireEvent.change(screen.getByRole('combobox', { name: L.zoom }), { target: { value: '0.5' } });
    // Zoomed about the middle of the canvas (512, 320): the view now starts at (-552, -360).
    const at = (point: BoardPoint) => ({ clientX: (point[0] + 552) * 0.5, clientY: (point[1] + 360) * 0.5 });
    fireEvent.pointerDown(svg, { ...at([200, 511]), button: 0, pointerId: 1 });
    fireEvent.pointerUp(svg, { ...at([200, 511]), button: 0, pointerId: 1 });
    expect(ref.current!.selection()).toEqual(['k']);
    fireEvent.pointerDown(svg, { ...at([100, 516]), button: 0, pointerId: 1 });
    fireEvent.pointerUp(svg, { ...at([100, 516]), button: 0, pointerId: 1 });
    expect(ref.current!.selection()).toEqual([]);
    fireEvent.doubleClick(svg, at([300, 489]));
    expect(canvasEditor()?.getAttribute('aria-label')).toBe(L.label);
  });

  it('takes an ellipse, a diamond and a triangle by their outline, not their box', () => {
    const shape = (geometry: BoardShape['geometry']): BoardShape => ({ id: 's', type: 'shape', x: 0, y: 0, width: 200, height: 100, geometry });
    expect(hits(shape('ellipse'), [5, 5], 2)).toBe(false);
    expect(hits(shape('ellipse'), [100, 50], 2)).toBe(true);
    expect(hits(shape('ellipse'), [1, 50], 2)).toBe(true);
    expect(hits(shape('diamond'), [10, 10], 2)).toBe(false);
    expect(hits(shape('diamond'), [100, 2], 2)).toBe(true);
    expect(hits(shape('triangle'), [5, 5], 2)).toBe(false);
    expect(hits(shape('triangle'), [100, 90], 2)).toBe(true);
    expect(hits(shape('rectangle'), [5, 5], 2)).toBe(true);
    const { ref, svg } = open({ formatVersion: '1.0', objects: [shape('ellipse')] });
    click(svg, [5, 5]);
    expect(ref.current!.selection()).toEqual([]);
    click(svg, [100, 50]);
    expect(ref.current!.selection()).toEqual(['s']);
  });

  it('outlines the object under the pointer and sets the cursor', async () => {
    const { svg, view } = open({ ...THIN, objects: [...THIN.objects!, note('n', 0, 0)] });
    fireEvent.pointerMove(svg, screenAt([100, 100]));
    await nextFrame();
    expect(view.container.querySelectorAll('.rely-board-hover')).toHaveLength(1);
    expect(svg.style.cursor).toBe('');
    fireEvent.pointerMove(svg, screenAt([200, 503]));
    await nextFrame();
    expect(view.container.querySelector('polyline.rely-board-hover')).not.toBeNull();
    expect(svg.style.cursor).toBe('pointer');
    click(svg, [100, 100]);
    fireEvent.pointerMove(svg, screenAt([110, 110]));
    await nextFrame();
    // The selection has its own outline: no hover on it, and a press there moves it.
    expect(view.container.querySelector('.rely-board-hover')).toBeNull();
    expect(svg.style.cursor).toBe('move');
    fireEvent.pointerMove(svg, screenAt([700, 300]));
    await nextFrame();
    expect(svg.style.cursor).toBe('');
  });

  it('draws the hover alone, fast, on a board of a thousand objects', async () => {
    const many: BoardObject[] = Array.from({ length: 1000 }, (_, index) => note(`n${index}`, (index % 40) * 220, Math.floor(index / 40) * 220));
    const started = performance.now();
    expect(objectAt(many, [5, 5], 4)?.id).toBe('n0');
    expectWithinFrame(performance.now() - started);
    const commits: { phase: string; duration: number }[] = [];
    const view = render(
      <Profiler id="board" onRender={(_, phase, duration) => commits.push({ phase, duration })}>
        <WhiteboardEditor board={{ board: { formatVersion: '1.0', objects: many } }} viewMode="edit" />
      </Profiler>,
    );
    const svg = view.container.querySelector('svg.rely-board-canvas')!;
    fireEvent.pointerMove(svg, screenAt([300, 300]));
    await nextFrame();
    commits.length = 0;
    fireEvent.pointerMove(svg, screenAt([520, 300]));
    await nextFrame();
    expect(view.container.querySelectorAll('.rely-board-hover')).toHaveLength(1);
    expect(commits).toHaveLength(1);
    expectWithinFrame(commits[0]!.duration);
  });

  it('draws handles of 10 pixels, with larger targets on a finger', () => {
    const { view, svg } = open({ formatVersion: '1.0', objects: [note('n', 0, 0)] });
    click(svg, [100, 100]);
    expect(view.container.querySelector('rect.rely-board-handle[data-handle="se"]')!.getAttribute('width')).toBe('10');
    expect(view.container.querySelector('circle.rely-board-handle[data-handle="rotate"]')!.getAttribute('r')).toBe('7');
    expect(view.container.querySelector('.rely-board-hit-target')).toBeNull();
    view.unmount();
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query === '(pointer: coarse)', media: query })) as unknown as typeof window.matchMedia;
    try {
      const touch = open({ formatVersion: '1.0', objects: [note('n', 0, 0)] });
      click(touch.svg, [100, 100]);
      expect(touch.view.container.querySelector('rect.rely-board-hit-target[data-handle="se"]')!.getAttribute('width')).toBe('20');
    } finally {
      window.matchMedia = original;
    }
  });
});

describe('the connector tool (P0.6)', () => {
  const NOTES: BoardJson = { formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 400, 0), note('c', 0, 400), note('d', 400, 400)] };

  it('connects two objects with two clicks and stays on', () => {
    const { ref, root, svg } = open(NOTES);
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    click(svg, [100, 100]);
    expect(connectors(ref)).toHaveLength(0);
    fireEvent.pointerMove(svg, screenAt([300, 100]));
    click(svg, [500, 100]);
    const [made] = connectors(ref);
    expect(made!.from).toMatchObject({ objectId: 'a' });
    expect(made!.to).toMatchObject({ objectId: 'b' });
    expect(screen.getByRole('button', { name: L.tools.connector }).getAttribute('aria-pressed')).toBe('true');
    click(svg, [100, 500]);
    click(svg, [500, 500]);
    expect(connectors(ref)).toHaveLength(2);
    expect(connectors(ref)[1]!.from).toMatchObject({ objectId: 'c' });
    expect(connectors(ref)[1]!.to).toMatchObject({ objectId: 'd' });
  });

  it('still connects with a drag', () => {
    const { ref, root, svg } = open(NOTES);
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    drag(svg, [100, 100], [500, 500]);
    expect(connectors(ref)[0]!.to).toMatchObject({ objectId: 'd' });
    expect(screen.getByRole('button', { name: L.tools.connector }).getAttribute('aria-pressed')).toBe('true');
  });

  it('ends on empty space with a free end', () => {
    const { ref, root, svg } = open(NOTES);
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    click(svg, [100, 100]);
    click(svg, [300, 900]);
    expect(connectors(ref)[0]!.to).toEqual({ point: [300, 900] });
  });

  it('leaves nothing behind after Esc or a right click', () => {
    const { ref, root, svg } = open(NOTES);
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    click(svg, [100, 100]);
    fireEvent.keyDown(root, { key: 'Escape' });
    expect(screen.getByRole('button', { name: L.tools.connector }).getAttribute('aria-pressed')).toBe('true');
    click(svg, [500, 100]);
    fireEvent.pointerDown(svg, { ...screenAt([500, 500]), button: 2, pointerId: 1 });
    click(svg, [100, 500]);
    fireEvent.keyDown(root, { key: 'Escape' });
    expect(connectors(ref)).toHaveLength(0);
    expect(ref.current!.shared.canUndo()).toBe(false);
    fireEvent.keyDown(root, { key: 'Escape' });
    expect(screen.getByRole('button', { name: L.tools.select }).getAttribute('aria-pressed')).toBe('true');
  });

  it('goes through the routes with C', () => {
    const { ref, root, svg, view } = open(NOTES);
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    expect(view.container.querySelector('.rely-board-hint')!.textContent).toContain(L.routes.elbow);
    fireEvent.keyDown(root, { key: 'c' });
    expect(view.container.querySelector('.rely-board-hint')!.textContent).toContain(L.routes.straight);
    drag(svg, [100, 100], [500, 100]);
    expect(connectors(ref)[0]!.route).toBe('straight');
    fireEvent.keyDown(root, { key: 'c' });
    expect(view.container.querySelector('.rely-board-hint')!.textContent).toContain(L.routes.curved);
  });

  it('shows a peer the connector whole, in one change', () => {
    const first = new Y.Doc();
    const second = new Y.Doc();
    first.on('update', (update: Uint8Array, origin: unknown) => origin !== 'remote' && Y.applyUpdate(second, update, 'remote'));
    const mine = new SharedBoard(first);
    const theirs = new SharedBoard(second);
    mine.seed(NOTES);
    const seen: number[] = [];
    theirs.observe(() => seen.push((theirs.read().objects ?? []).filter((object) => object.type === 'connector').length));
    const ref = createRef<WhiteboardEditorHandle>();
    const view = render(<WhiteboardEditor ref={ref} collaboration={{ shared: mine }} viewMode="edit" />);
    const root = view.container.querySelector('.rely-whiteboard-editor') as HTMLElement;
    const svg = view.container.querySelector('svg.rely-board-canvas')!;
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    seen.length = 0;
    click(svg, [100, 100]);
    click(svg, [500, 100]);
    expect(seen).toEqual([1]);
    const made = (theirs.read().objects ?? []).find((object) => object.type === 'connector') as BoardConnector;
    expect(made.from).toMatchObject({ objectId: 'a' });
    expect(made.to).toMatchObject({ objectId: 'b' });
    expect(made.points!.length).toBeGreaterThanOrEqual(2);
  });
});

describe('connector style and properties (P0.7)', () => {
  const PAIR: BoardJson = {
    formatVersion: '1.0',
    objects: [note('a', 0, 0), note('b', 400, 0), note('c', 0, 400), note('d', 400, 400), connector('k', { objectId: 'a', anchor: 'right' }, { objectId: 'b', anchor: 'left' }, [[200, 100], [400, 100]])],
  };

  it('gives the next connector the style last chosen', () => {
    const { ref, root, svg } = open(PAIR);
    click(svg, [300, 100]);
    expect(ref.current!.selection()).toEqual(['k']);
    fireEvent.click(screen.getByRole('button', { name: L.routes.curved }));
    fireEvent.change(screen.getByRole('combobox', { name: L.strokeStyle }), { target: { value: 'dashed' } });
    fireEvent.click(within(screen.getByRole('group', { name: L.stroke })).getByRole('button', { name: L.colors.pink }));
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    drag(svg, [100, 500], [500, 500]);
    const made = connectors(ref).find((item) => item.id !== 'k')!;
    expect(made.route).toBe('curved');
    expect(made.stroke).toMatchObject({ style: 'dashed', color: 'pink' });
    expect(made.endMarker).toBe('arrow');
  });

  it('starts as an elbow with an arrow', () => {
    const { ref, root, svg } = open(PAIR);
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    drag(svg, [100, 500], [500, 500]);
    const made = connectors(ref).find((item) => item.id !== 'k')!;
    expect(made.route).toBe('elbow');
    expect(made.endMarker).toBe('arrow');
    expect(made.stroke).toBeUndefined();
  });

  it('reverses a connector: its arrow moves to the other end', () => {
    const { ref, svg, view } = open(PAIR);
    click(svg, [300, 100]);
    fireEvent.click(screen.getByRole('button', { name: L.reverse }));
    const turned = find<BoardConnector>(ref, 'k');
    expect(turned.from).toMatchObject({ objectId: 'b' });
    expect(turned.to).toMatchObject({ objectId: 'a' });
    expect(turned.endMarker).toBe('arrow');
    const tip = view.container.querySelector('polygon')!.getAttribute('points')!.split(' ')[0]!.split(',').map(Number);
    expect(tip[0]).toBeCloseTo(turned.points!.at(-1)![0]);
    expect(tip[0]).toBeLessThan(300);
    expect(reversed(turned).from).toEqual(turned.to);
  });

  it('types a label in the properties, drawn on the line and kept by undo and redo', () => {
    const { ref, root, svg, view } = open(PAIR);
    click(svg, [300, 100]);
    const field = screen.getByRole('textbox', { name: L.label }) as HTMLInputElement;
    expect(field.maxLength).toBe(200);
    fireEvent.change(field, { target: { value: 'Approva' } });
    fireEvent.blur(field);
    expect(find<BoardConnector>(ref, 'k').label).toBe('Approva');
    expect([...view.container.querySelectorAll('svg text')].some((text) => text.textContent === 'Approva')).toBe(true);
    root.focus();
    fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    expect(find<BoardConnector>(ref, 'k').label ?? '').toBe('');
    fireEvent.keyDown(root, { key: 'y', ctrlKey: true });
    expect(find<BoardConnector>(ref, 'k').label).toBe('Approva');
  });
});

describe('text objects (P1.11)', () => {
  it('leaves nothing when a text is created and left empty', () => {
    const { ref, root, svg } = open({ formatVersion: '1.0' });
    root.focus();
    fireEvent.keyDown(root, { key: 't' });
    click(svg, [100, 100]);
    expect(screen.getByRole('textbox', { name: L.tools.text })).toBeDefined();
    expect(objectsOf(ref)).toHaveLength(0);
    click(svg, [600, 400]);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(objectsOf(ref)).toHaveLength(0);
    expect(ref.current!.shared.canUndo()).toBe(false);
  });

  it('adds the text with its first character and removes it when emptied', () => {
    const { ref, root, svg } = open({ formatVersion: '1.0' });
    root.focus();
    fireEvent.keyDown(root, { key: 't' });
    click(svg, [100, 100]);
    fireEvent.change(screen.getByRole('textbox', { name: L.tools.text }), { target: { value: 'C' } });
    expect((objectsOf(ref)[0] as BoardText).text).toBe('C');
    fireEvent.change(screen.getByRole('textbox', { name: L.tools.text }), { target: { value: '' } });
    fireEvent.keyDown(screen.getByRole('textbox', { name: L.tools.text }), { key: 'Escape' });
    expect(objectsOf(ref)).toHaveLength(0);
  });

  it('keeps a dragged text box at least as tall as the drag, growing with its text', () => {
    const { ref, root, svg } = open({ formatVersion: '1.0' });
    root.focus();
    fireEvent.keyDown(root, { key: 't' });
    drag(svg, [100, 100], [400, 300]);
    const editor = () => screen.getByRole('textbox', { name: L.tools.text });
    fireEvent.change(editor(), { target: { value: 'Breve' } });
    expect((objectsOf(ref)[0] as BoardText).height).toBe(200);
    fireEvent.change(editor(), { target: { value: Array.from({ length: 12 }, (_, index) => `riga ${index}`).join('\n') } });
    expect((objectsOf(ref)[0] as BoardText).height).toBeGreaterThan(200);
  });
});

describe('navigation and input (P2.5)', () => {
  const ONE: BoardJson = { formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 1000, 1000)] };

  it('zooms the board, never the page, with Ctrl and the wheel', () => {
    const { svg } = open(ONE);
    const zoom = screen.getByRole('combobox', { name: L.zoom }) as HTMLSelectElement;
    expect(zoom.value).toBe('1');
    const wheel = new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, cancelable: true, bubbles: true, clientX: 100, clientY: 100 });
    act(() => {
      svg.dispatchEvent(wheel);
    });
    expect(wheel.defaultPrevented).toBe(true);
    expect(Number(zoom.value)).toBeGreaterThan(1);
    // The current zoom is the menu's label, an entry like the others.
    const shown = zoom.selectedOptions[0]!;
    expect(shown.textContent).toBe(`${Math.round(Number(zoom.value) * 100)}%`);
    expect(shown.disabled).toBe(false);
    const scroll = new WheelEvent('wheel', { deltaY: 50, cancelable: true, bubbles: true });
    act(() => {
      svg.dispatchEvent(scroll);
    });
    expect(scroll.defaultPrevented).toBe(true);
  });

  it('zooms to the selection with Shift+2 and from the menu', () => {
    const { ref, root, svg } = open(ONE, { labels: ENGLISH_WHITEBOARD_EDITOR_LABELS });
    click(svg, [100, 100]);
    root.focus();
    fireEvent.keyDown(root, { key: '"', code: 'Digit2', shiftKey: true });
    const zoom = screen.getByRole('combobox', { name: ENGLISH_WHITEBOARD_EDITOR_LABELS.zoom }) as HTMLSelectElement;
    // 640 high less 80, over a note 200 high.
    expect(Number(zoom.value)).toBeCloseTo(2.8);
    fireEvent.change(zoom, { target: { value: '1' } });
    expect(within(zoom).getByText(ENGLISH_WHITEBOARD_EDITOR_LABELS.zoomToSelection)).toBeDefined();
    fireEvent.change(zoom, { target: { value: 'selection' } });
    expect(Number(zoom.value)).toBeCloseTo(2.8);
    act(() => ref.current!.fitView());
    act(() => ref.current!.zoomToSelection());
    expect(Number(zoom.value)).toBeCloseTo(2.8);
  });

  it('lets go of Space when the page loses the keyboard', () => {
    const { root, svg } = open(ONE);
    root.focus();
    fireEvent.keyDown(root, { key: ' ' });
    expect(svg.getAttribute('class')).toContain('rely-board-tool-hand');
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(svg.getAttribute('class')).not.toContain('rely-board-tool-hand');
  });

  it('chooses the note tool with N and adds nothing', () => {
    const { ref, root } = open(ONE);
    root.focus();
    fireEvent.keyDown(root, { key: 'n' });
    expect(objectsOf(ref)).toHaveLength(2);
    expect(screen.getByRole('button', { name: L.tools.note }).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('review fixes: the click of click-click mode on the screen', () => {
  /** A press at one point of the screen and a release `dx` pixels to its right, with the connector tool. */
  function clickAcross(svg: Element, dx: number) {
    fireEvent.pointerDown(svg, { clientX: 300, clientY: 300, button: 0, pointerId: 1 });
    fireEvent.pointerUp(svg, { clientX: 300 + dx, clientY: 300, button: 0, pointerId: 1 });
  }

  it('measures the click in screen pixels: a jitter arms at 25%, a drag of 20 pixels draws at 400%', () => {
    const { ref, root, svg, view } = open({ formatVersion: '1.0' });
    const zoom = screen.getByRole('combobox', { name: L.zoom });
    const connectors = () => (ref.current!.board().objects ?? []).filter((object) => object.type === 'connector');
    fireEvent.click(screen.getByRole('button', { name: L.tools.connector }));
    fireEvent.change(zoom, { target: { value: '0.25' } });
    // 1.5 pixels are 6 units at 25%: still a click, which arms the connector.
    clickAcross(svg, 1.5);
    expect(connectors()).toHaveLength(0);
    expect(view.container.querySelector('.rely-board-hint')!.textContent).toBe(L.connectorModifiers);
    root.focus();
    fireEvent.keyDown(root, { key: 'Escape' });
    fireEvent.change(zoom, { target: { value: '4' } });
    // 20 pixels are 5 units at 400%: a drag, which draws the connector.
    clickAcross(svg, 20);
    expect(connectors()).toHaveLength(1);
  });
});
