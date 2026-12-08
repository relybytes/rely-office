// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Speed and polish on the whiteboard: snapping and guides, aspect lock and angle snap, Alt-drag
// duplicate, resizing several objects, align and distribute, the drawing order, the context menu,
// the floating toolbar, icons, hints and the welcome, and the accessibility pass, driven as a
// person would.

import { act, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import * as Y from 'yjs';
import { SharedBoard } from '../src/collab/index.js';
import { ENGLISH_WHITEBOARD_EDITOR_LABELS, ITALIAN_WHITEBOARD_EDITOR_LABELS, WhiteboardEditor, alignOffsets, distributeOffsets, snapAngle, snapMove, steppedOrder, type WhiteboardEditorHandle } from '../src/index.js';
import type { BoardConnector, BoardImage, BoardInk, BoardJson, BoardNote, BoardObject, BoardPoint, BoardShape } from '../src/runtime/index.js';
import { snapLinesOf } from '../src/board/board-snap.js';
import { loadWasm } from './wasm.js';
import { expectWithinFrame } from './perf.js';

const L = ITALIAN_WHITEBOARD_EDITOR_LABELS;
const ORIGIN = 40;

function note(id: string, x: number, y: number, extra: Partial<BoardNote> = {}): BoardNote {
  return { id, type: 'note', x, y, width: 200, height: 200, text: id, color: 'yellow', ...extra };
}

function shape(id: string, x: number, y: number, extra: Partial<BoardShape> = {}): BoardShape {
  return { id, type: 'shape', x, y, width: 160, height: 100, geometry: 'rectangle', fill: 'gray', stroke: { color: 'blue', width: 2, style: 'solid' }, text: id, ...extra };
}

function link(id: string, from: string, to: string, points: BoardPoint[]): BoardConnector {
  return { id, type: 'connector', from: { objectId: from, anchor: 'right' }, to: { objectId: to, anchor: 'left' }, route: 'straight', endMarker: 'arrow', points };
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

function press(target: Element, point: BoardPoint, extra: Record<string, unknown> = {}) {
  fireEvent.pointerDown(target, { ...screenAt(point), button: 0, pointerId: 1, ...extra });
}

function move(target: Element, point: BoardPoint, extra: Record<string, unknown> = {}) {
  fireEvent.pointerMove(target, { ...screenAt(point), pointerId: 1, ...extra });
}

function release(target: Element, point: BoardPoint, extra: Record<string, unknown> = {}) {
  fireEvent.pointerUp(target, { ...screenAt(point), button: 0, pointerId: 1, ...extra });
}

function click(target: Element, point: BoardPoint, extra: Record<string, unknown> = {}) {
  press(target, point, extra);
  release(target, point, extra);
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

async function dragTo(svg: Element, from: Element | BoardPoint, at: BoardPoint, to: BoardPoint, extra: Record<string, unknown> = {}) {
  if (Array.isArray(from)) press(svg, from, extra);
  else press(from, at, extra);
  move(svg, to, extra);
  await nextFrame();
  release(svg, to, extra);
}

function objectsOf(ref: React.RefObject<WhiteboardEditorHandle | null>): BoardObject[] {
  return ref.current!.board().objects ?? [];
}

function find<T extends BoardObject>(ref: React.RefObject<WhiteboardEditorHandle | null>, id: string): T {
  return objectsOf(ref).find((object) => object.id === id) as T;
}

function rightClick(svg: Element, point: BoardPoint) {
  fireEvent.pointerDown(svg, { ...screenAt(point), button: 2, pointerId: 1 });
  fireEvent.contextMenu(svg, screenAt(point));
}

function menuItem(name: string): HTMLElement {
  return within(screen.getByRole('menu')).getByRole('menuitem', { name: new RegExp(`^${name}`) });
}

function twoPeers() {
  const first = new Y.Doc();
  const second = new Y.Doc();
  let updates = 0;
  first.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === 'remote') return;
    updates += 1;
    Y.applyUpdate(second, update, 'remote');
  });
  return { mine: new SharedBoard(first), theirs: new SharedBoard(second), updates: () => updates };
}

beforeAll(loadWasm);
beforeEach(() => {
  try {
    localStorage.clear();
  } catch {
    // No storage: the preferences start empty anyway.
  }
});

const PAIR: BoardJson = { formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 400, 0)] };

describe('snapping, guides, aspect lock and angle snap (P2.1)', () => {
  it('lines a dragged note up with the one next to it and draws the guides', async () => {
    const { ref, svg, view } = open(PAIR);
    press(svg, [500, 100]);
    move(svg, [530, 104]);
    await nextFrame();
    expect(find<BoardNote>(ref, 'b')).toMatchObject({ x: 430, y: 0 });
    const guides = view.container.querySelectorAll('.rely-board-guides line');
    expect(guides.length).toBeGreaterThan(0);
    expect([...guides].map((line) => Number(line.getAttribute('y1')))).toContain(0);
    release(svg, [530, 104]);
    expect(find<BoardNote>(ref, 'b')).toMatchObject({ x: 430, y: 0 });
    expect(view.container.querySelector('.rely-board-guides')).toBeNull();
  });

  it('does not snap with Alt held, and not to objects out of view', async () => {
    const { ref, svg } = open({ formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 400, 0), note('far', 5000, 3)] });
    // Alt held from the press duplicates; Alt pressed after it only stops the snapping.
    press(svg, [500, 100]);
    move(svg, [530, 104], { altKey: true });
    await nextFrame();
    release(svg, [530, 104], { altKey: true });
    expect(find<BoardNote>(ref, 'b')).toMatchObject({ x: 430, y: 4 });
    expect(objectsOf(ref)).toHaveLength(3);
  });

  it('keeps an image’s proportions, a note’s with Shift, and snaps a resized edge', async () => {
    const image: BoardImage = { id: 'i', type: 'image', x: 0, y: 0, width: 100, height: 50, media: `media/${'0'.repeat(64)}.png` };
    const { ref, svg, view } = open({ formatVersion: '1.0', objects: [image, note('n', 0, 300), shape('s', 600, 300)] });
    click(svg, [50, 25]);
    let handle = view.container.querySelector('rect.rely-board-handle[data-handle="se"]')!;
    await dragTo(svg, handle, [100, 50], [200, 60], { shiftKey: true });
    expect(find<BoardImage>(ref, 'i')).toMatchObject({ width: 200, height: 100 });
    await dragTo(svg, view.container.querySelector('rect.rely-board-handle[data-handle="se"]')!, [200, 100], [300, 110]);
    expect(find<BoardImage>(ref, 'i')).toMatchObject({ width: 300, height: 150 });

    click(svg, [100, 400]);
    handle = view.container.querySelector('rect.rely-board-handle[data-handle="se"]')!;
    await dragTo(svg, handle, [200, 500], [400, 450], { shiftKey: true });
    expect(find<BoardNote>(ref, 'n')).toMatchObject({ width: 400, height: 400 });
    // Without Shift the right edge snaps to the shape's left edge, 4 units away.
    handle = view.container.querySelector('rect.rely-board-handle[data-handle="e"]')!;
    await dragTo(svg, handle, [400, 500], [596, 500]);
    expect(find<BoardNote>(ref, 'n')).toMatchObject({ x: 0, width: 600, height: 400 });
  });

  it('turns by whole degrees, and in steps of 15 with Shift', async () => {
    const { ref, svg, view } = open({ formatVersion: '1.0', objects: [note('a', 0, 0)] });
    click(svg, [100, 100]);
    const at: BoardPoint = [100 + 100 * Math.sin((37 * Math.PI) / 180), 100 - 100 * Math.cos((37 * Math.PI) / 180)];
    await dragTo(svg, view.container.querySelector('circle.rely-board-handle[data-handle="rotate"]')!, [100, -36], at);
    expect(find<BoardNote>(ref, 'a').rotation).toBe(37);
    await dragTo(svg, view.container.querySelector('circle.rely-board-handle[data-handle="rotate"]')!, [100, -36], at, { shiftKey: true });
    expect(find<BoardNote>(ref, 'a').rotation).toBe(30);
    expect(snapAngle(352)).toBe(345);
    expect(snapAngle(358)).toBe(0);
  });

  it('snaps to the grid when the viewer turns it on, and remembers the choice', async () => {
    const lone: BoardJson = { formatVersion: '1.0', objects: [note('a', 0, 0)] };
    const first = open(lone);
    fireEvent.click(screen.getByRole('button', { name: L.snapToGrid }));
    expect(screen.getByRole('button', { name: L.snapToGrid }).getAttribute('aria-pressed')).toBe('true');
    await dragTo(first.svg, [100, 100], [100, 100], [120, 100]);
    expect(find<BoardNote>(first.ref, 'a').x).toBe(24);
    first.view.unmount();
    open(lone);
    expect(screen.getByRole('button', { name: L.snapToGrid }).getAttribute('aria-pressed')).toBe('true');
  });

  it('gathers the lines from the objects in view only, quickly, on a board of a thousand objects', () => {
    const many: BoardObject[] = Array.from({ length: 1000 }, (_, index) => note(`n${index}`, (index % 40) * 220, Math.floor(index / 40) * 220));
    const started = performance.now();
    const lines = snapLinesOf(many, new Set(['n0']), { x: 0, y: 0, width: 1000, height: 600 });
    expectWithinFrame(performance.now() - started);
    // Five columns by three rows are in view, less the note being moved: three lines each way apiece.
    expect(lines.vertical).toHaveLength(14 * 3);
    expect(lines.horizontal).toHaveLength(14 * 3);
  });

  it('snaps a box by its edges and centre within the threshold', () => {
    const lines = { vertical: [0, 100, 200], horizontal: [] };
    expect(snapMove({ x: 104, y: 0, width: 50, height: 50 }, lines, 6)).toMatchObject({ dx: -4, dy: 0 });
    expect(snapMove({ x: 78, y: 0, width: 40, height: 50 }, lines, 6)).toMatchObject({ dx: 2 });
    expect(snapMove({ x: 120, y: 0, width: 40, height: 50 }, lines, 6)).toMatchObject({ dx: 0, guides: { vertical: [] } });
  });
});

describe('Alt-drag duplicate, several objects resized, align and distribute (P2.2)', () => {
  const CHAIN: BoardJson = { formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 400, 100), link('k', 'a', 'b', [[200, 100], [400, 200]])] };

  it('moves a copy with Alt, the connector between the copies kept, as one step', async () => {
    const { ref, root, svg } = open(CHAIN);
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    await dragTo(svg, [100, 100], [100, 100], [100, 700], { altKey: true });
    const objects = objectsOf(ref);
    expect(objects).toHaveLength(6);
    expect(find<BoardNote>(ref, 'a')).toMatchObject({ x: 0, y: 0 });
    const copies = objects.slice(3);
    const copyA = copies.find((object) => object.type === 'note' && object.x === 0) as BoardNote;
    const copyLink = copies.find((object) => object.type === 'connector') as BoardConnector;
    expect(copyA.y).toBe(600);
    expect(copyLink.from).toMatchObject({ objectId: copyA.id });
    expect(ref.current!.selection().sort()).toEqual(copies.map((object) => object.id).sort());
    ref.current!.shared.undo();
    expect(objectsOf(ref)).toHaveLength(3);
  });

  it('resizes several selected objects together by the box around them, connectors routed again', async () => {
    const { ref, root, svg, view } = open(CHAIN);
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    const before = find<BoardConnector>(ref, 'k').points;
    const corner = view.container.querySelector('rect.rely-board-handle[data-group-handle="se"]')!;
    expect(corner).not.toBeNull();
    // The box spans 0..600 by 0..300; dragged to 1200 by 600 it doubles.
    await dragTo(svg, corner, [604, 304], [1204, 604]);
    expect(find<BoardNote>(ref, 'a')).toMatchObject({ x: 0, y: 0, width: 400, height: 400 });
    expect(find<BoardNote>(ref, 'b')).toMatchObject({ x: 800, y: 200, width: 400, height: 400 });
    expect(find<BoardConnector>(ref, 'k').points).not.toEqual(before);
    ref.current!.shared.undo();
    expect(find<BoardNote>(ref, 'b')).toMatchObject({ x: 400, y: 100, width: 200 });
  });

  it('aligns and distributes from the toolbar and the keys, each one step, the connector routed again', () => {
    const { ref, root } = open({ formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 300, 100), note('c', 1000, 50), link('k', 'a', 'b', [[200, 100], [300, 200]])] });
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    const before = find<BoardConnector>(ref, 'k').points;
    fireEvent.click(screen.getByRole('button', { name: L.alignments.top }));
    expect(['a', 'b', 'c'].map((id) => find<BoardNote>(ref, id).y)).toEqual([0, 0, 0]);
    expect(find<BoardConnector>(ref, 'k').points).not.toEqual(before);
    fireEvent.click(screen.getByRole('button', { name: L.distributions.horizontal }));
    expect(['a', 'b', 'c'].map((id) => find<BoardNote>(ref, id).x)).toEqual([0, 500, 1000]);
    fireEvent.keyDown(root, { key: 'ArrowRight', ctrlKey: true, shiftKey: true });
    expect(['a', 'b', 'c'].map((id) => find<BoardNote>(ref, id).x)).toEqual([1000, 1000, 1000]);
    ref.current!.shared.undo();
    expect(['a', 'b', 'c'].map((id) => find<BoardNote>(ref, id).x)).toEqual([0, 500, 1000]);
    ref.current!.shared.undo();
    expect(['a', 'b', 'c'].map((id) => find<BoardNote>(ref, id).x)).toEqual([0, 300, 1000]);
  });

  it('shows a peer an alignment whole, in one change', () => {
    const { mine, theirs, updates } = twoPeers();
    mine.seed({ formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 300, 100), link('k', 'a', 'b', [[200, 100], [300, 200]])] });
    const ref = createRef<WhiteboardEditorHandle>();
    render(<WhiteboardEditor ref={ref} collaboration={{ shared: mine }} viewMode="edit" />);
    const root = document.querySelector('.rely-whiteboard-editor') as HTMLElement;
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    const seen = updates();
    act(() => ref.current!.align('left'));
    expect(updates()).toBe(seen + 1);
    expect((theirs.object('b') as BoardNote).x).toBe(0);
    expect((theirs.object('k') as BoardConnector).points).toEqual((mine.object('k') as BoardConnector).points);
  });

  it('computes offsets that line objects up and spread them evenly', () => {
    const objects = [note('a', 0, 0), note('b', 300, 40, { width: 100 }), note('c', 900, 10)];
    expect([...alignOffsets(objects, 'right')]).toEqual([['a', [900, 0]], ['b', [700, 0]]]);
    expect([...alignOffsets(objects, 'middle')]).toEqual([['a', [0, 20]], ['b', [0, -20]], ['c', [0, 10]]]);
    expect([...distributeOffsets(objects, 'horizontal')]).toEqual([['b', [200, 0]]]);
    expect(distributeOffsets(objects.slice(0, 2), 'horizontal').size).toBe(0);
  });
});

describe('the drawing order', () => {
  it('steps objects one place, keeping their own order', () => {
    expect(steppedOrder(['a', 'b', 'c', 'd'], new Set(['a']), 'forward')).toEqual(['b', 'a', 'c', 'd']);
    expect(steppedOrder(['a', 'b', 'c', 'd'], new Set(['a', 'b']), 'forward')).toEqual(['c', 'a', 'b', 'd']);
    expect(steppedOrder(['a', 'b', 'c', 'd'], new Set(['d']), 'backward')).toEqual(['a', 'b', 'd', 'c']);
    expect(steppedOrder(['a', 'b', 'c', 'd'], new Set(['d']), 'forward')).toEqual(['a', 'b', 'c', 'd']);
    expect(steppedOrder(['a', 'b', 'c', 'd'], new Set(['b']), 'back')).toEqual(['b', 'a', 'c', 'd']);
  });

  it('brings forward and sends backward with Ctrl+] and Ctrl+[, and merges with a peer', () => {
    const { mine, theirs } = twoPeers();
    mine.seed({ formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 50, 50), note('c', 100, 100)] });
    render(<WhiteboardEditor collaboration={{ shared: mine }} viewMode="edit" />);
    const root = document.querySelector('.rely-whiteboard-editor') as HTMLElement;
    const svg = document.querySelector('svg.rely-board-canvas')!;
    click(svg, [20, 20]);
    root.focus();
    fireEvent.keyDown(root, { key: ']', code: 'BracketRight', ctrlKey: true });
    expect((theirs.read().objects ?? []).map((object) => object.id)).toEqual(['b', 'a', 'c']);
    fireEvent.keyDown(root, { key: '}', code: 'BracketRight', ctrlKey: true, shiftKey: true });
    expect((theirs.read().objects ?? []).map((object) => object.id)).toEqual(['b', 'c', 'a']);
    fireEvent.keyDown(root, { key: '[', code: 'BracketLeft', ctrlKey: true });
    expect((theirs.read().objects ?? []).map((object) => object.id)).toEqual(['b', 'a', 'c']);
    mine.undo();
    expect((theirs.read().objects ?? []).map((object) => object.id)).toEqual(['b', 'c', 'a']);
  });
});

describe('the context menu (P2.3)', () => {
  it('opens on an object with its actions and their shortcuts, operable by the keys', () => {
    const { ref, root, svg } = open(PAIR);
    rightClick(svg, [100, 100]);
    const menu = screen.getByRole('menu', { name: L.contextMenu });
    expect(ref.current!.selection()).toEqual(['a']);
    const names = within(menu).getAllByRole('menuitem').map((item) => item.getAttribute('data-action'));
    expect(names).toEqual(['cut', 'copy', 'paste', 'duplicate', 'forward', 'backward', 'front', 'back', 'edit', 'delete']);
    expect(menuItem(L.duplicate).textContent).toContain('Ctrl+D');
    expect(document.activeElement).toBe(menuItem(L.cut));
    // Nothing copied and no clipboard the page may read: Paste is off, says why, and is skipped.
    expect(menuItem(L.paste).getAttribute('aria-disabled')).toBe('true');
    expect(menuItem(L.paste).getAttribute('aria-describedby')).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(menuItem(L.duplicate));
    fireEvent.click(document.activeElement!);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(objectsOf(ref)).toHaveLength(3);
    expect(document.activeElement).toBe(root);
    rightClick(svg, [100, 100]);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(root);
  });

  it('offers connect for two objects and paste, add a note, select all and fit on the canvas', () => {
    const { ref, root, svg } = open(PAIR);
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    rightClick(svg, [500, 100]);
    fireEvent.click(menuItem(L.copy));
    rightClick(svg, [300, 700]);
    expect(ref.current!.selection()).toEqual([]);
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((item) => item.getAttribute('data-action'))).toEqual(['paste', 'note', 'insert', 'selectAll', 'fit']);
    fireEvent.click(menuItem(L.pasteHere));
    const pasted = objectsOf(ref).slice(2) as BoardNote[];
    expect(pasted.map((object) => [object.x, object.y])).toEqual([[300, 700], [700, 700]]);
    rightClick(svg, [300, 1200]);
    fireEvent.click(menuItem(L.addNoteHere));
    expect(objectsOf(ref).at(-1)).toMatchObject({ type: 'note', x: 200, y: 1100 });
    fireEvent.keyDown(document.querySelector('textarea')!, { key: 'Escape' });
    click(svg, [100, 100]);
    click(svg, [500, 100], { shiftKey: true });
    rightClick(svg, [500, 100]);
    fireEvent.click(menuItem(L.connect));
    expect(objectsOf(ref).filter((object) => object.type === 'connector')).toHaveLength(1);
  });

  it('matches the shortcuts: bring forward, send to back, delete, edit', () => {
    const { ref, svg } = open({ formatVersion: '1.0', objects: [note('a', 0, 0), note('b', 50, 50), note('c', 600, 0)] });
    rightClick(svg, [20, 20]);
    fireEvent.click(menuItem(L.bringForward));
    expect(objectsOf(ref).map((object) => object.id)).toEqual(['b', 'a', 'c']);
    rightClick(svg, [700, 100]);
    fireEvent.click(menuItem(L.sendToBack));
    expect(objectsOf(ref).map((object) => object.id)).toEqual(['c', 'b', 'a']);
    rightClick(svg, [700, 100]);
    fireEvent.click(menuItem(L.editText));
    expect(document.querySelector('textarea.rely-board-text-editor')).not.toBeNull();
    fireEvent.keyDown(document.querySelector('textarea')!, { key: 'Escape' });
    rightClick(svg, [700, 100]);
    fireEvent.click(menuItem(L.delete));
    expect(objectsOf(ref).map((object) => object.id)).toEqual(['b', 'a']);
  });

  it('opens from Shift+F10 and the Menu key at the selection, and for an image offers its alternative text', () => {
    const image: BoardImage = { id: 'i', type: 'image', x: 0, y: 0, width: 100, height: 50, media: `media/${'0'.repeat(64)}.png` };
    const { root, svg } = open({ formatVersion: '1.0', objects: [image] });
    click(svg, [50, 25]);
    root.focus();
    fireEvent.keyDown(root, { key: 'F10', shiftKey: true });
    const menu = screen.getByRole('menu');
    expect(menu.style.left).toBe('90px');
    fireEvent.click(menuItem(L.editAltText));
    expect(document.activeElement).toBe(document.querySelector('[data-field="alt-text"]'));
    root.focus();
    fireEvent.keyDown(root, { key: 'ContextMenu' });
    expect(screen.getByRole('menu')).toBeDefined();
  });

  it('opens on a long press of a finger, instead of the drag it began', async () => {
    const { ref, svg } = open(PAIR);
    const down = createEvent.pointerDown(svg, { ...screenAt([100, 100]), button: 0, pointerId: 7 });
    Object.defineProperty(down, 'pointerType', { value: 'touch' });
    fireEvent(svg, down);
    await wait(550);
    expect(screen.getByRole('menu')).toBeDefined();
    expect(ref.current!.selection()).toEqual(['a']);
    fireEvent.pointerUp(svg, { ...screenAt([100, 100]), pointerId: 7 });
    expect(find<BoardNote>(ref, 'a')).toMatchObject({ x: 0, y: 0 });
  });

  it('inserts a shape, a text or a frame where the canvas menu opened', () => {
    const { ref, svg } = open({ formatVersion: '1.0', objects: [] });
    rightClick(svg, [300, 300]);
    fireEvent.click(menuItem(L.insertHere));
    const insert = screen.getByRole('menu', { name: L.insertHere });
    expect(within(insert).getAllByRole('menuitem').map((item) => item.getAttribute('data-action'))).toEqual(['insertShape', 'insertText', 'insertFrame']);
    fireEvent.click(within(insert).getByRole('menuitem', { name: L.tools.shape }));
    expect(objectsOf(ref).at(-1)).toMatchObject({ type: 'shape', x: 220, y: 250 });
    rightClick(svg, [1500, 300]);
    fireEvent.click(menuItem(L.insertHere));
    fireEvent.click(within(screen.getByRole('menu', { name: L.insertHere })).getByRole('menuitem', { name: L.tools.frame }));
    expect(objectsOf(ref).at(-1)).toMatchObject({ type: 'frame', x: 1200, y: 100 });
  });

  it('a board that cannot be changed offers Copy, Select all and Fit', () => {
    const { svg } = open(PAIR, { viewMode: 'view' });
    rightClick(svg, [100, 100]);
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((item) => item.getAttribute('data-action'))).toEqual(['copy']);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    rightClick(svg, [300, 700]);
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((item) => item.getAttribute('data-action'))).toEqual(['selectAll', 'fit']);
  });

  it('opens nothing on the right click that drops a connector being drawn', () => {
    const { ref, root, svg } = open(PAIR);
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    click(svg, [100, 100]);
    rightClick(svg, [300, 300]);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(objectsOf(ref).filter((object) => object.type === 'connector')).toHaveLength(0);
  });
});

describe('the floating toolbar (P2.4)', () => {
  it('floats above the selection, clear of its dots and its rotation handle', () => {
    const { svg, view } = open({ formatVersion: '1.0', objects: [note('a', 300, 300)] });
    click(svg, [400, 400]);
    const toolbar = screen.getByRole('toolbar', { name: L.selectionToolbar });
    expect(toolbar.getAttribute('data-placement')).toBe('above');
    // The note's top is at 340 on the screen; its top dot reaches 19 above, the rotation handle 43.
    const bottom = Number.parseFloat(toolbar.style.top) + 40;
    expect(340 - bottom).toBeGreaterThanOrEqual(43);
    expect(view.container.querySelector('.rely-board-stage')!.contains(toolbar)).toBe(true);
  });

  it('goes below a selection near the top edge and hides during a drag', async () => {
    const { svg } = open({ formatVersion: '1.0', objects: [note('a', 0, 0)] });
    click(svg, [100, 100]);
    expect(screen.getByRole('toolbar', { name: L.selectionToolbar }).getAttribute('data-placement')).toBe('below');
    press(svg, [100, 100]);
    move(svg, [150, 300]);
    await nextFrame();
    expect(screen.queryByRole('toolbar', { name: L.selectionToolbar })).toBeNull();
    release(svg, [150, 300]);
    expect(screen.getByRole('toolbar', { name: L.selectionToolbar })).toBeDefined();
  });

  it('is reached with Alt+F10 and left with Esc, Enter working its buttons', () => {
    const { ref, root, svg } = open(PAIR);
    click(svg, [100, 100]);
    root.focus();
    fireEvent.keyDown(root, { key: 'F10', altKey: true });
    const toolbar = screen.getByRole('toolbar', { name: L.selectionToolbar });
    expect(toolbar.contains(document.activeElement)).toBe(true);
    // Enter on a button of the toolbar is the button's, not the canvas's "edit the text".
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    expect(document.querySelector('textarea.rely-board-text-editor')).toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(root);
    expect(ref.current!.selection()).toEqual(['a']);
  });

  it('offers the common outline colour for shapes and connectors together, and a width for strokes', () => {
    const ink: BoardInk = { id: 'p', type: 'ink', x: 0, y: 600, width: 100, height: 10, points: [[0, 600], [100, 610]], color: 'black', strokeWidth: 3 };
    const { ref, root, svg } = open({ formatVersion: '1.0', objects: [shape('s', 0, 0), shape('t', 400, 0), link('k', 's', 't', [[160, 50], [400, 50]]), ink] });
    root.focus();
    click(svg, [80, 50]);
    click(svg, [480, 50], { shiftKey: true });
    click(svg, [280, 50], { shiftKey: true });
    const outline = within(screen.getByRole('toolbar', { name: L.selectionToolbar })).getByRole('group', { name: L.stroke });
    fireEvent.click(within(outline).getByRole('button', { name: L.colors.green }));
    expect(['s', 't', 'k'].map((id) => (find<BoardShape>(ref, id).stroke as { color?: string }).color)).toEqual(['green', 'green', 'green']);
    expect(find<BoardShape>(ref, 's').stroke!.width).toBe(2);
    click(svg, [50, 605]);
    fireEvent.change(screen.getByRole('combobox', { name: L.strokeWidth }), { target: { value: '24' } });
    expect(find<BoardInk>(ref, 'p').strokeWidth).toBe(24);
  });
});

describe('icons, hints and the welcome (P2.6)', () => {
  it('draws the tools with bundled SVG icons, not characters', () => {
    open(PAIR);
    const toolbar = screen.getByRole('toolbar', { name: L.toolbar });
    for (const name of [L.tools.select, L.tools.note, L.tools.connector, L.undo, L.zoomIn, L.shortcuts]) {
      const button = within(toolbar).getByRole('button', { name });
      expect(button.querySelector('svg.rely-board-icon')).not.toBeNull();
      expect(button.textContent).toBe('');
    }
  });

  it('shows a hint for the active tool, in both languages, that the viewer can hide for good', () => {
    const first = open(PAIR);
    first.root.focus();
    fireEvent.keyDown(first.root, { key: 'n' });
    expect(first.view.container.querySelector('.rely-board-hint')!.textContent).toBe(L.toolHints.note);
    fireEvent.click(screen.getByRole('button', { name: L.hideHints }));
    expect(first.view.container.querySelector('.rely-board-hint')).toBeNull();
    first.view.unmount();
    const second = open(PAIR, { labels: ENGLISH_WHITEBOARD_EDITOR_LABELS });
    expect(second.view.container.querySelector('.rely-board-hint')).toBeNull();
    second.view.unmount();
    localStorage.clear();
    const third = open(PAIR, { labels: ENGLISH_WHITEBOARD_EDITOR_LABELS });
    expect(third.view.container.querySelector('.rely-board-hint')!.textContent).toBe(ENGLISH_WHITEBOARD_EDITOR_LABELS.toolHints.select);
  });

  it('welcomes on an empty board with the first actions, never when viewing', () => {
    const { ref, view } = open({ formatVersion: '1.0' });
    expect(screen.getByText(L.welcomeTitle)).toBeDefined();
    expect(screen.getByText(L.emptyHint)).toBeDefined();
    fireEvent.click(within(view.container.querySelector('.rely-board-empty') as HTMLElement).getByRole('button', { name: L.addNote }));
    expect(objectsOf(ref)).toHaveLength(1);
    expect(view.container.querySelector('.rely-board-empty')).toBeNull();
    view.unmount();
    const reader = open({ formatVersion: '1.0' }, { editable: false });
    expect(reader.view.container.querySelector('.rely-board-empty')).toBeNull();
    reader.view.unmount();
    const phone = open({ formatVersion: '1.0' }, { viewMode: 'view' });
    expect(phone.view.container.querySelector('.rely-board-empty')).toBeNull();
  });
});

describe('accessibility (P2.7)', () => {
  const CHAIN: BoardJson = {
    formatVersion: '1.0',
    // Narrow enough to stay in view, so walking never scrolls it.
    objects: [note('a', 0, 0), note('b', 300, 0), note('c', 600, 0), link('k', 'a', 'b', [[200, 100], [300, 100]]), link('l', 'b', 'c', [[500, 100], [600, 100]])],
  };

  it('announces the selected object, its place and what it is connected to', () => {
    const { root, svg, view } = open(CHAIN);
    const live = view.container.querySelector('.rely-board-live')!;
    expect(live.getAttribute('aria-live')).toBe('polite');
    click(svg, [400, 100]);
    expect(live.textContent).toBe(`${L.tools.note}: b, 2 di 5, ${L.connectedTo(['a', 'c'])}`);
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    expect(live.textContent).toBe(L.announceMany(5));
  });

  it('walks the connectors with Tab, or leaves them out when the viewer asks, and from a connector to its ends', () => {
    const { ref, root, svg } = open(CHAIN);
    root.focus();
    const walk = () => {
      fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
      // A selection's floating toolbar is one stop on the way: Tab there walks on.
      if (document.activeElement !== root) fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
      expect(document.activeElement).toBe(root);
      return ref.current!.selection()[0];
    };
    // Reading order: top to bottom, then left to right; a connector by its start.
    expect([walk(), walk(), walk(), walk(), walk()]).toEqual(['a', 'b', 'c', 'k', 'l']);
    fireEvent.keyDown(root, { key: '?' });
    fireEvent.click(screen.getByRole('checkbox', { name: L.connectorsInTabOrder }));
    fireEvent.click(screen.getByRole('button', { name: L.close }));
    fireEvent.keyDown(root, { key: 'Escape' });
    expect([walk(), walk(), walk()]).toEqual(['a', 'b', 'c']);
    click(svg, [250, 100]);
    expect(ref.current!.selection()).toEqual(['k']);
    root.focus();
    fireEvent.keyDown(root, { key: 'ArrowRight', altKey: true });
    expect(ref.current!.selection()).toEqual(['b']);
    click(svg, [250, 100]);
    fireEvent.keyDown(root, { key: 'ArrowLeft', altKey: true });
    expect(ref.current!.selection()).toEqual(['a']);
  });

  it('turns the single-key shortcuts off from the shortcuts dialog', () => {
    const { root } = open(PAIR);
    root.focus();
    fireEvent.keyDown(root, { key: '?' });
    fireEvent.click(screen.getByRole('checkbox', { name: L.singleKeyShortcutsOption }));
    fireEvent.click(screen.getByRole('button', { name: L.close }));
    root.focus();
    fireEvent.keyDown(root, { key: 'n' });
    expect(screen.getByRole('button', { name: L.tools.select }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(root, { key: '?' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('draws a focus ring on the selection, shown while the canvas has the keyboard', () => {
    const { svg, view } = open(PAIR);
    click(svg, [100, 100]);
    expect(view.container.querySelector('rect.rely-board-focus-ring')).not.toBeNull();
  });

  it('builds a labelled chain of three connected notes with the keyboard alone', () => {
    const { ref, root } = open({ formatVersion: '1.0' });
    // Every key goes where the keyboard is, as it would for a person: a focus lost on the way fails.
    const key = (init: Record<string, unknown>) => fireEvent.keyDown(document.activeElement!, init);
    const editor = () => document.querySelector('textarea.rely-board-text-editor') as HTMLTextAreaElement;
    const type = (value: string) => {
      expect(document.activeElement).toBe(editor());
      fireEvent.change(editor(), { target: { value } });
      key({ key: 'Escape' });
      expect(document.activeElement).toBe(root);
    };
    root.focus();
    key({ key: '/', code: 'Slash', ctrlKey: true });
    const search = screen.getByPlaceholderText(L.quickInsertPlaceholder);
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: L.noteOf(L.colors.yellow) } });
    key({ key: 'Enter' });
    type('Uno');
    key({ key: 'ArrowRight', ctrlKey: true });
    key({ key: 'Enter' });
    type('Due');
    key({ key: 'ArrowRight', ctrlKey: true });
    key({ key: 'Enter' });
    type('Tre');
    // Tab walks the notes, then the connectors, a stop at each selection's toolbar on the way: the
    // first connector gets a label.
    key({ key: 'Escape' });
    const walk = () => {
      key({ key: 'Tab' });
      if (document.activeElement !== root) {
        expect(document.activeElement?.closest('.rely-board-properties')).not.toBeNull();
        key({ key: 'Tab' });
      }
      expect(document.activeElement).toBe(root);
    };
    for (let step = 0; step < 4; step += 1) walk();
    const connector = find<BoardConnector>(ref, ref.current!.selection()[0]!);
    expect(connector.type).toBe('connector');
    key({ key: 'Enter' });
    type('poi');
    const notes = objectsOf(ref).filter((object): object is BoardNote => object.type === 'note');
    const connectors = objectsOf(ref).filter((object): object is BoardConnector => object.type === 'connector');
    expect(notes.map((item) => item.text)).toEqual(['Uno', 'Due', 'Tre']);
    expect(connectors).toHaveLength(2);
    expect(connectors.map((item) => [item.from, item.to].map((end) => ('objectId' in end ? end.objectId : null)))).toEqual([
      [notes[0]!.id, notes[1]!.id],
      [notes[1]!.id, notes[2]!.id],
    ]);
    expect(connectors[0]!.label).toBe('poi');
  });
});

describe('full screen (P1.8)', () => {
  it('hands the host its outermost element, with the host buttons inside it', () => {
    const { ref, root } = open(PAIR, { toolbarEnd: <button type="button">Esporta</button> });
    expect(ref.current!.element()).toBe(root);
    expect(root.contains(screen.getByRole('button', { name: 'Esporta' }))).toBe(true);
  });
});

describe('review fixes: keys, focus, clipboard and announcements', () => {
  function withClipboard(read: () => string, run: () => Promise<void>) {
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: async () => read(), writeText: async () => undefined } });
    return run().finally(() => {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    });
  }

  it('reaches the floating toolbar with Tab from the selection, moves in it with the arrows and leaves it with Shift+Tab or Esc', () => {
    const { ref, root, svg } = open(PAIR);
    click(svg, [100, 100]);
    root.focus();
    fireEvent.keyDown(root, { key: 'Tab' });
    const toolbar = screen.getByRole('toolbar', { name: L.selectionToolbar });
    const controls = [...toolbar.querySelectorAll<HTMLElement>('button, select, input')];
    expect(document.activeElement).toBe(controls[0]);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(controls[1]);
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(document.activeElement).toBe(controls[controls.length - 1]);
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(root);
    expect(ref.current!.selection()).toEqual(['a']);
    fireEvent.keyDown(root, { key: 'Tab' });
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(root);
    expect(ref.current!.selection()).toEqual(['a']);
  });

  it('pastes from the menu what Ctrl+V would: text copied elsewhere since, else the board’s own copy', async () => {
    const { ref, root, svg } = open(PAIR);
    click(svg, [100, 100]);
    root.focus();
    fireEvent.copy(root, { clipboardData: { setData: () => undefined } });
    let system = 'altro';
    await withClipboard(
      () => system,
      async () => {
        rightClick(svg, [300, 450]);
        await act(async () => {
          fireEvent.click(menuItem(L.pasteHere));
        });
        expect(objectsOf(ref).map((object) => (object as BoardNote).text)).toEqual(['a', 'b', 'altro']);
        system = 'a';
        rightClick(svg, [300, 700]);
        await act(async () => {
          fireEvent.click(menuItem(L.pasteHere));
        });
        const pasted = objectsOf(ref)[3] as BoardNote;
        expect([pasted.type, pasted.text, pasted.color]).toEqual(['note', 'a', 'yellow']);
        expect(pasted.id).not.toBe('a');
      },
    );
  });

  it('keeps each editor’s copy to itself', () => {
    const first = open(PAIR);
    click(first.svg, [100, 100]);
    first.root.focus();
    fireEvent.copy(first.root, { clipboardData: { setData: () => undefined } });
    const second = open({ formatVersion: '1.0' });
    rightClick(second.svg, [300, 300]);
    fireEvent.click(within(second.view.container).getByRole('menuitem', { name: new RegExp(`^${L.pasteHere}`) }));
    expect(objectsOf(second.ref)).toHaveLength(0);
  });

  it('leaves Ctrl with the minus and plus keys of the Italian layout to the browser’s zoom', () => {
    const { ref, root, svg } = open(PAIR);
    click(svg, [100, 100]);
    root.focus();
    // On the Italian layout the Slash key types "-" and BracketRight types "+".
    expect(fireEvent.keyDown(root, { key: '-', code: 'Slash', ctrlKey: true })).toBe(true);
    expect(screen.queryByRole('combobox', { name: L.quickInsert })).toBeNull();
    expect(fireEvent.keyDown(root, { key: '+', code: 'BracketRight', ctrlKey: true })).toBe(true);
    expect(objectsOf(ref).map((object) => object.id)).toEqual(['a', 'b']);
    // Ctrl+Shift+] types "}" on a US layout; a layout with no ASCII there goes by the key's place.
    expect(fireEvent.keyDown(root, { key: '}', code: 'BracketRight', ctrlKey: true, shiftKey: true })).toBe(false);
    expect(objectsOf(ref).map((object) => object.id)).toEqual(['b', 'a']);
    fireEvent.keyDown(root, { key: 'х', code: 'BracketLeft', ctrlKey: true });
    expect(objectsOf(ref).map((object) => object.id)).toEqual(['a', 'b']);
  });

  it('announces a selection once, not again for each character typed in it', () => {
    const { root, svg, view } = open(PAIR);
    const live = view.container.querySelector('.rely-board-live')!;
    click(svg, [100, 100]);
    const said = live.textContent;
    expect(said).toBe(`${L.tools.note}: a, 1 di 2`);
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    const editor = document.querySelector('textarea.rely-board-text-editor') as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: 'ci' } });
    fireEvent.change(editor, { target: { value: 'cia' } });
    expect(live.textContent).toBe(said);
  });

  it('closes the shortcuts dialog with Esc from its options, keeps Tab inside it and gives the keyboard back to the canvas', () => {
    const { root } = open(PAIR);
    root.focus();
    fireEvent.keyDown(root, { key: '?' });
    const option = screen.getByRole('checkbox', { name: L.singleKeyShortcutsOption });
    act(() => option.focus());
    fireEvent.keyDown(option, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(root);
    fireEvent.keyDown(root, { key: '?' });
    const close = screen.getByRole('button', { name: L.close });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: L.singleKeyShortcutsOption }));
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(close);
    fireEvent.click(close);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(root);
  });

  it('types nothing into the selection and zooms nothing with Shift+1 when the single-key shortcuts are off', () => {
    const { ref, root, svg } = open(PAIR, { singleKeyShortcuts: false });
    click(svg, [100, 100]);
    root.focus();
    const centre = ref.current!.viewportCenter();
    fireEvent.keyDown(root, { key: 'x' });
    fireEvent.keyDown(root, { key: '!', code: 'Digit1', shiftKey: true });
    expect(find<BoardNote>(ref, 'a').text).toBe('a');
    expect(document.querySelector('textarea.rely-board-text-editor')).toBeNull();
    expect(ref.current!.viewportCenter()).toEqual(centre);
    fireEvent.keyDown(root, { key: 'Enter' });
    expect(document.querySelector('textarea.rely-board-text-editor')).not.toBeNull();
  });

  it('keeps C and Q for the tools while a creation or the connector tool is on, the selection’s text untouched', () => {
    const { ref, root, svg, view } = open(PAIR);
    click(svg, [100, 100]);
    fireEvent.click(screen.getByRole('button', { name: L.tools.connector }));
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    expect(find<BoardNote>(ref, 'a').text).toBe('a');
    expect(view.container.querySelector('.rely-board-hint')!.textContent).toContain(L.routes.straight);
    fireEvent.keyDown(root, { key: 'Escape' });
    fireEvent.keyDown(root, { key: 'n' });
    fireEvent.keyDown(root, { key: 'q' });
    click(svg, [300, 600]);
    const made = objectsOf(ref)[2] as BoardNote;
    expect(ref.current!.selection()).toEqual([made.id]);
    fireEvent.keyDown(root, { key: 'q' });
    expect(screen.getByRole('button', { name: L.lockTool }).getAttribute('aria-pressed')).toBe('false');
    expect(find<BoardNote>(ref, made.id).text).toBe('');
  });
});
