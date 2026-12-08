// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { SharedBoard } from '../src/collab/index.js';
import {
  BOARD_PALETTE,
  CANVAS_COLOR,
  ENGLISH_WHITEBOARD_EDITOR_LABELS,
  ITALIAN_WHITEBOARD_EDITOR_LABELS,
  NOTE_COLORS,
  SELECTION_COLOR,
  WhiteboardEditor,
  contrast,
  copiesOf,
  pastedText,
  readingIds,
  sniffBoardImage,
  type WhiteboardEditorHandle,
} from '../src/index.js';
import type { BoardJson, BoardNote, BoardObject } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

const L = ITALIAN_WHITEBOARD_EDITOR_LABELS;

function note(id: string, x: number, y: number, text: string, frameId?: string): BoardNote {
  return { id, type: 'note', x, y, width: 200, height: 200, text, color: 'yellow', ...(frameId ? { frameId } : {}) };
}

const BOARD: BoardJson = {
  formatVersion: '1.0',
  objects: [
    { id: 'f', type: 'frame', x: 0, y: 0, width: 800, height: 400, title: 'Idee' },
    note('a', 20, 40, 'Newsletter mensile', 'f'),
    note('b', 300, 40, 'Webinar', 'f'),
    note('c', 300, 600, 'Fuori dal riquadro'),
    { id: 'i', type: 'image', x: 900, y: 0, width: 100, height: 100, media: `media/${'0'.repeat(64)}.png` },
  ],
};

function open(board: BoardJson = BOARD, extra: Partial<Parameters<typeof WhiteboardEditor>[0]> = {}) {
  const ref = createRef<WhiteboardEditorHandle>();
  const view = render(<WhiteboardEditor ref={ref} board={{ board }} viewMode="edit" {...extra} />);
  const root = view.container.querySelector('.rely-whiteboard-editor') as HTMLElement;
  return { ref, view, root };
}

function ids(ref: React.RefObject<WhiteboardEditorHandle | null>): string[] {
  return (ref.current!.board().objects ?? []).map((object) => object.id);
}

beforeAll(loadWasm);

describe('WhiteboardEditor', () => {
  it('draws every note with the text the shared geometry laid out', () => {
    const { view } = open();
    const texts = [...view.container.querySelectorAll('svg text')].map((text) => text.textContent);
    expect(texts).toContain('Newsletter');
    expect(texts).toContain('Idee');
    expect(view.container.querySelector('.rely-powered-by')).not.toBeNull();
  });

  it('creates a note with a double click and types into it', () => {
    const changes: BoardJson[] = [];
    const { ref, view } = open({ formatVersion: '1.0' }, { onChange: (board) => changes.push(board) });
    expect(screen.getByText(L.emptyHint)).toBeDefined();
    const svg = view.container.querySelector('svg.rely-board-canvas')!;
    fireEvent.doubleClick(svg, { clientX: 300, clientY: 300 });
    const editor = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: 'Idea nuova' } });
    const created = ref.current!.board().objects![0] as BoardNote;
    expect(created.type).toBe('note');
    expect(created.text).toBe('Idea nuova');
    expect(changes.at(-1)?.objects).toHaveLength(1);
  });

  it('moves the selection with the keys, deletes it and undoes', () => {
    const { ref, root } = open();
    root.focus();
    // Tab follows the reading order: the frame, then its notes.
    fireEvent.keyDown(root, { key: 'Tab' });
    expect(ref.current!.selection()).toEqual(['f']);
    // With a selection, Tab stops at its floating toolbar first, then walks on to the next object.
    fireEvent.keyDown(root, { key: 'Tab' });
    expect(document.activeElement?.closest('.rely-board-properties')).not.toBeNull();
    expect(ref.current!.selection()).toEqual(['f']);
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(document.activeElement).toBe(root);
    expect(ref.current!.selection()).toEqual(['a']);
    fireEvent.keyDown(root, { key: 'ArrowRight' });
    fireEvent.keyDown(root, { key: 'ArrowDown', shiftKey: true });
    const moved = ref.current!.board().objects!.find((object) => object.id === 'a') as BoardNote;
    expect([moved.x, moved.y]).toEqual([21, 50]);
    fireEvent.keyDown(root, { key: 'Delete' });
    expect(ids(ref)).not.toContain('a');
    fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    expect(ids(ref)).toContain('a');
  });

  it('moving a frame moves its members', () => {
    const { ref, root } = open();
    root.focus();
    fireEvent.keyDown(root, { key: 'Tab' });
    fireEvent.keyDown(root, { key: 'ArrowRight', shiftKey: true });
    const board = ref.current!.board();
    const a = board.objects!.find((object) => object.id === 'a') as BoardNote;
    const c = board.objects!.find((object) => object.id === 'c') as BoardNote;
    expect(a.x).toBe(30);
    expect(c.x).toBe(300);
  });

  it('asks before deleting a frame with content', () => {
    const { ref, root } = open();
    root.focus();
    fireEvent.keyDown(root, { key: 'Tab' });
    fireEvent.keyDown(root, { key: 'Delete' });
    const dialog = screen.getByRole('dialog', { name: L.deleteFrameTitle });
    expect(within(dialog).getByText(L.deleteFrameAndContent(2))).toBeDefined();
    fireEvent.click(within(dialog).getByText(L.deleteFrameOnly));
    expect(ids(ref)).toEqual(['a', 'b', 'c', 'i']);
    expect((ref.current!.board().objects![0] as BoardNote).frameId ?? null).toBeNull();
  });

  it('deletes a frame and its content when asked', () => {
    const { ref, root } = open();
    root.focus();
    fireEvent.keyDown(root, { key: 'Tab' });
    fireEvent.keyDown(root, { key: 'Delete' });
    fireEvent.click(screen.getByText(L.deleteFrameAndContent(2)));
    expect(ids(ref)).toEqual(['c', 'i']);
  });

  it('pastes lines of text as notes and objects with new ids', () => {
    const { ref, root } = open({ formatVersion: '1.0' });
    root.focus();
    const data = new Map<string, string>([['text/plain', 'uno\n\ndue\ntre\nquattro\ncinque']]);
    fireEvent.paste(root, { clipboardData: { getData: (type: string) => data.get(type) ?? '', files: [] } });
    const notes = ref.current!.board().objects!;
    expect(notes.map((object) => (object as BoardNote).text)).toEqual(['uno', 'due', 'tre', 'quattro', 'cinque']);
    expect(pastedText(Array.from({ length: 51 }, (_, index) => `riga ${index}`).join('\n'), [0, 0])).toHaveLength(1);
  });

  it('lists the contents in reading order with labels', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: L.contents }));
    const panel = screen.getByRole('complementary', { name: L.contents });
    const entries = within(panel).getAllByRole('button').map((button) => button.textContent);
    expect(entries[0]).toContain('Idee');
    expect(entries.some((entry) => entry?.includes('Newsletter mensile'))).toBe(true);
    expect(entries.at(-2)).toContain(L.imageWithoutDescription);
    expect(entries.at(-1)).toContain('Fuori dal riquadro');
  });

  it('shows a reader the board with no editing tools', () => {
    open(BOARD, { editable: false });
    expect(screen.getByText(L.readOnly)).toBeDefined();
    expect(screen.queryByRole('button', { name: L.tools.note })).toBeNull();
    expect(screen.getByRole('button', { name: L.tools.hand })).toBeDefined();
  });

  it('opens a board of a later minor read only', () => {
    open({ ...BOARD, formatVersion: '1.1' });
    expect(screen.getByText(L.newerVersion)).toBeDefined();
    expect(screen.queryByRole('button', { name: L.tools.note })).toBeNull();
  });

  it('opens to view on a phone', () => {
    open(BOARD, { viewMode: 'view' });
    expect(screen.getByText(L.phoneBanner)).toBeDefined();
  });

  it('lists every shortcut', () => {
    const { root } = open(BOARD, { labels: ENGLISH_WHITEBOARD_EDITOR_LABELS });
    root.focus();
    fireEvent.keyDown(root, { key: '?' });
    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(dialog).getByText('Fit to view')).toBeDefined();
  });

  it('shows another person’s change and pointer', () => {
    const first = new Y.Doc();
    const second = new Y.Doc();
    first.on('update', (update: Uint8Array, origin: unknown) => origin !== 'remote' && Y.applyUpdate(second, update, 'remote'));
    second.on('update', (update: Uint8Array, origin: unknown) => origin !== 'remote' && Y.applyUpdate(first, update, 'remote'));
    const mine = new SharedBoard(first);
    const theirs = new SharedBoard(second);
    mine.seed(BOARD);
    const awareness = new Awareness(first);
    const ref = createRef<WhiteboardEditorHandle>();
    render(<WhiteboardEditor ref={ref} collaboration={{ shared: mine, awareness, voter: 'me' }} viewMode="edit" />);
    act(() => theirs.addObjects([note('z', 0, 900, 'Da un collega')]));
    expect(ids(ref)).toContain('z');
    expect(screen.getByRole('button', { name: L.vote })).toBeDefined();
    expect(screen.getByRole('button', { name: L.reactionNames.party })).toBeDefined();
  });
});

describe('the board palette and helpers', () => {
  it('keeps text readable on every note colour and the selection visible', () => {
    for (const color of NOTE_COLORS) {
      expect(contrast(BOARD_PALETTE[color].hex, BOARD_PALETTE[color].text)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(SELECTION_COLOR, CANVAS_COLOR)).toBeGreaterThanOrEqual(3);
    expect(contrast(SELECTION_COLOR, '#FFFFFF')).toBeGreaterThanOrEqual(3);
  });

  it('copies objects with new ids and keeps connectors on the copies', () => {
    const objects: BoardObject[] = [
      note('a', 0, 0, 'A'),
      note('b', 300, 0, 'B'),
      { id: 'c', type: 'connector', from: { objectId: 'a', anchor: 'right' }, to: { objectId: 'gone' }, points: [[200, 100], [300, 100]] },
    ];
    let counter = 0;
    const copies = copiesOf(objects, [10, 10], () => `n${(counter += 1)}`);
    expect(copies.map((object) => object.id)).toEqual(['n1', 'n2', 'n3']);
    const connector = copies[2] as Extract<BoardObject, { type: 'connector' }>;
    expect(connector.from).toEqual({ objectId: 'n1', anchor: 'right' });
    expect(connector.to).toEqual({ point: [310, 110] });
  });

  it('reads frames first, then their members, then the rest', () => {
    expect(readingIds(BOARD.objects!)).toEqual(['f', 'a', 'b', 'i', 'c']);
  });

  it('recognises images by their bytes and refuses SVG', () => {
    expect(sniffBoardImage(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('png');
    expect(sniffBoardImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg');
    expect(sniffBoardImage(new TextEncoder().encode('<?xml version="1.0"?><svg/>'))).toBe('svg');
    expect(sniffBoardImage(new TextEncoder().encode('hello'))).toBeNull();
  });
});

// P2.8: the gestures the other suites leave out, each checked for its result and its undo step.
describe('editor coverage (P2.8)', () => {
  const at = (x: number, y: number) => ({ clientX: x + 40, clientY: y + 40, button: 0, pointerId: 1 });
  const PAIR: BoardJson = {
    formatVersion: '1.0',
    objects: [note('a', 0, 0, 'a'), note('b', 400, 0, 'b'), note('c', 0, 400, 'c')],
  };

  it('colours several selected notes at once, as one step', () => {
    const { ref, root } = open(PAIR);
    root.focus();
    fireEvent.keyDown(root, { key: 'a', ctrlKey: true });
    const colours = screen.getByRole('group', { name: L.color });
    fireEvent.click(within(colours).getByRole('button', { name: L.colors.green }));
    const notes = ref.current!.board().objects as BoardNote[];
    expect(notes.map((item) => item.color)).toEqual(['green', 'green', 'green']);
    ref.current!.shared.undo();
    expect((ref.current!.board().objects as BoardNote[]).map((item) => item.color)).toEqual(['yellow', 'yellow', 'yellow']);
  });

  it('re-attaches a connector end to another object, and undo puts it back', async () => {
    const board: BoardJson = {
      formatVersion: '1.0',
      objects: [...PAIR.objects!, { id: 'k', type: 'connector', from: { objectId: 'a', anchor: 'right' }, to: { objectId: 'b', anchor: 'left' }, route: 'straight', points: [[200, 100], [400, 100]] }],
    };
    const { ref, view } = open(board);
    const svg = view.container.querySelector('svg.rely-board-canvas')!;
    fireEvent.pointerDown(svg, at(300, 100));
    fireEvent.pointerUp(svg, at(300, 100));
    const handle = view.container.querySelector('circle.rely-board-handle[data-endpoint="to"]')!;
    fireEvent.pointerDown(handle, at(400, 100));
    fireEvent.pointerMove(svg, { ...at(100, 500) });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    fireEvent.pointerUp(svg, at(100, 500));
    const moved = () => ref.current!.board().objects!.find((object) => object.id === 'k') as Extract<BoardObject, { type: 'connector' }>;
    expect(moved().to).toEqual({ objectId: 'c', anchor: 'center' });
    ref.current!.shared.undo();
    expect(moved().to).toEqual({ objectId: 'b', anchor: 'left' });
  });

  it('leaves a connector end free with Ctrl, from the tool and from an endpoint', async () => {
    const { ref, root, view } = open(PAIR);
    const svg = view.container.querySelector('svg.rely-board-canvas')!;
    root.focus();
    fireEvent.keyDown(root, { key: 'c' });
    fireEvent.pointerDown(svg, at(100, 100));
    fireEvent.pointerMove(svg, { ...at(500, 100), ctrlKey: true });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    fireEvent.pointerUp(svg, { ...at(500, 100), ctrlKey: true });
    const made = ref.current!.board().objects!.find((object) => object.type === 'connector') as Extract<BoardObject, { type: 'connector' }>;
    expect(made.from).toEqual({ objectId: 'a', anchor: 'center' });
    expect(made.to).toEqual({ point: [500, 100] });
    // One step: undo takes the whole connector back.
    ref.current!.shared.undo();
    expect(ref.current!.board().objects!.some((object) => object.type === 'connector')).toBe(false);
  });
});
