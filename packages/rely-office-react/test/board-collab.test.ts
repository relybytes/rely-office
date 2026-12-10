// @vitest-environment node
// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import * as Y from 'yjs';
import { SharedBoard, replaceSharedText } from '../src/collab/index.js';
import type { BoardJson, BoardNote, BoardObject } from '../src/model.js';

function note(id: string, x: number, text = '', frameId?: string): BoardNote {
  return { id, type: 'note', x, y: 0, width: 100, height: 100, text, ...(frameId ? { frameId } : {}) };
}

/** Two documents that see each other's changes as soon as they are made. */
function pair(): [SharedBoard, SharedBoard] {
  const first = new Y.Doc();
  const second = new Y.Doc();
  first.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') Y.applyUpdate(second, update, 'remote');
  });
  second.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') Y.applyUpdate(first, update, 'remote');
  });
  return [new SharedBoard(first), new SharedBoard(second)];
}

/** Two documents that exchange their changes only when told to. */
function offline(): { a: SharedBoard; b: SharedBoard; sync: () => void } {
  const first = new Y.Doc();
  const second = new Y.Doc();
  const sync = () => {
    Y.applyUpdate(second, Y.encodeStateAsUpdate(first, Y.encodeStateVector(second)), 'remote');
    Y.applyUpdate(first, Y.encodeStateAsUpdate(second, Y.encodeStateVector(first)), 'remote');
  };
  return { a: new SharedBoard(first), b: new SharedBoard(second), sync };
}

const BOARD: BoardJson = {
  formatVersion: '1.0',
  canvas: { background: 'squares' },
  objects: [
    { id: 'f', type: 'frame', x: 0, y: 0, width: 500, height: 500, title: 'Idee' },
    note('n1', 10, 'uno', 'f'),
    note('n2', 200, 'due', 'f'),
  ],
  votes: [{ id: 'v0', endedAt: '2026-11-05T10:30:00Z', votesPerPerson: 3, totals: [] }],
};

describe('SharedBoard', () => {
  it('seeds a board and reads it back', () => {
    const [a, b] = pair();
    expect(a.isEmpty()).toBe(true);
    a.seed(BOARD, [{ path: 'media/x.png', bytes: new Uint8Array([1, 2]) }]);
    expect(b.isEmpty()).toBe(false);
    expect(b.read()).toEqual(BOARD);
    expect(b.mediaFiles()).toEqual([{ path: 'media/x.png', bytes: new Uint8Array([1, 2]) }]);
    // The seed is nobody's undo.
    expect(a.canUndo()).toBe(false);
  });

  it('keeps the identity of objects that did not change', () => {
    const [a] = pair();
    a.seed(BOARD);
    const before = a.read();
    a.updateObject('n1', { x: 50 });
    const after = a.read();
    expect(after.objects![1]).not.toBe(before.objects![1]);
    expect(after.objects![2]).toBe(before.objects![2]);
    expect((after.objects![1] as BoardNote).x).toBe(50);
  });

  it('merges text typed in the same note by two people', () => {
    const { a, b, sync } = offline();
    a.seed({ formatVersion: '1.0', objects: [note('n', 0, 'idea')] });
    sync();
    a.updateObject('n', { text: 'big idea' });
    b.updateObject('n', { text: 'idea now' });
    sync();
    expect((a.object('n') as BoardNote).text).toBe('big idea now');
    expect((b.object('n') as BoardNote).text).toBe('big idea now');
  });

  it('converges when two people move the same note', () => {
    const { a, b, sync } = offline();
    a.seed({ formatVersion: '1.0', objects: [note('n', 0)] });
    sync();
    a.updateObject('n', { x: 100, y: 10 });
    b.updateObject('n', { x: 300, y: 30 });
    sync();
    expect(a.read()).toEqual(b.read());
    expect(a.read().objects).toHaveLength(1);
  });

  it('lets a delete win over an edit, and the deleter undo it', () => {
    const { a, b, sync } = offline();
    a.seed({ formatVersion: '1.0', objects: [note('n', 0, 'x')] });
    sync();
    a.removeObjects(['n']);
    b.updateObject('n', { x: 99 });
    sync();
    expect(a.read().objects).toEqual([]);
    expect(b.read().objects).toEqual([]);
    a.undo();
    sync();
    expect(b.object('n')).toBeDefined();
  });

  it('undoes only this client’s changes', () => {
    const [a, b] = pair();
    a.seed({ formatVersion: '1.0', objects: [note('n', 0)] });
    a.updateObject('n', { x: 10 });
    a.stopCapturing();
    b.updateObject('n', { x: 20 });
    a.undo();
    // A's move was overwritten by B's: undoing it leaves B's place.
    expect((a.object('n') as BoardNote).x).toBe(20);

    a.addObjects([note('a1', 1)]);
    a.stopCapturing();
    a.addObjects([note('a2', 2)]);
    a.stopCapturing();
    b.addObjects([note('b1', 3)]);
    a.undo();
    a.undo();
    expect(a.read().objects!.map((object) => object.id)).toEqual(['n', 'b1']);
    expect(a.redo()).toBe(true);
  });

  it('keeps a held step open however long it lasts, and closes it on stopCapturing', async () => {
    // Yjs reads the clock through its own reference to Date.now: a real pause past the 300 ms
    // capture time is the only way to cross it.
    const pause = () => new Promise((resolve) => setTimeout(resolve, 350));
    const [a] = pair();
    a.seed({ formatVersion: '1.0', objects: [note('n', 0)] });
    a.holdCapturing();
    a.updateObject('n', { x: 10 });
    await pause();
    a.updateObject('n', { x: 20 });
    a.stopCapturing();
    a.updateObject('n', { x: 30 });
    a.undo();
    expect((a.object('n') as BoardNote).x).toBe(20);
    // The held changes are one step, even a pause apart.
    a.undo();
    expect((a.object('n') as BoardNote).x).toBe(0);
    expect(a.canUndo()).toBe(false);
    // Released, loose changes a pause apart are steps of their own again.
    a.updateObject('n', { x: 40 });
    await pause();
    a.updateObject('n', { x: 50 });
    a.undo();
    expect((a.object('n') as BoardNote).x).toBe(40);
  });

  it('brings to the front and sends to the back', () => {
    const [a] = pair();
    a.seed({ formatVersion: '1.0', objects: [note('a', 0), note('b', 1), note('c', 2)] });
    a.reorder(['a'], 'front');
    expect(a.read().objects!.map((object) => object.id)).toEqual(['b', 'c', 'a']);
    a.reorder(['c', 'a'], 'back');
    expect(a.read().objects!.map((object) => object.id)).toEqual(['c', 'a', 'b']);
  });

  it('tells its observers whether a change was its own', () => {
    const [a, b] = pair();
    const seen: boolean[] = [];
    const stop = b.observe((local) => seen.push(local));
    a.seed(BOARD);
    b.updateObject('n1', { color: 'pink' });
    stop();
    a.updateObject('n1', { x: 1 });
    expect(seen).toEqual([false, true]);
  });

  it('runs a vote and keeps only its totals', () => {
    const [a, b] = pair();
    a.seed(BOARD);
    expect(a.startVote('f', 3, 1_000)).toBe(true);
    expect(b.startVote(null, 3, 1_000)).toBe(false);
    expect(b.castVote('B', 'n1')).toBe(true);
    expect(b.castVote('B', 'n1')).toBe(true);
    expect(b.castVote('B', 'n2')).toBe(true);
    expect(b.castVote('B', 'n2')).toBe(false);
    expect(a.castVote('A', 'f')).toBe(false);
    expect(a.castVote('A', 'n2')).toBe(true);
    expect(b.retractVote('B', 'n2')).toBe(true);
    expect(a.ballot('B')).toEqual(['n1', 'n1']);
    const session = b.endVote(false, new Date('2026-12-06T10:00:00.123Z'))!;
    expect(session).toEqual({
      id: session.id,
      endedAt: '2026-12-06T10:00:00Z',
      endedAutomatically: false,
      votesPerPerson: 3,
      frameId: 'f',
      totals: [
        { objectId: 'n1', count: 2 },
        { objectId: 'n2', count: 1 },
      ],
    });
    expect(a.runningVote()).toBeNull();
    expect(a.ballot('B')).toEqual([]);
    expect(a.read().votes).toHaveLength(2);
    expect(JSON.stringify(a.read())).not.toContain('"B"');
    // Votes are no one's undo.
    expect(b.canUndo()).toBe(false);
  });

  it('runs a timer on the server clock', () => {
    const [a, b] = pair();
    a.startTimer(5 * 60_000, 10_000);
    expect(b.timerRemaining(70_000)).toBe(240_000);
    b.pauseTimer(70_000);
    expect(a.timerRemaining(999_999)).toBe(240_000);
    a.resumeTimer(100_000);
    expect(b.timerRemaining(100_000)).toBe(240_000);
    expect(b.timerRemaining(400_000)).toBe(0);
    b.resetTimer();
    expect(a.timer().status).toBe('idle');
    a.startTimer(10 * 3_600_000, 0);
    expect(a.timer().durationMs).toBe((99 * 60 + 59) * 1000);
  });

  it('replaces text by its changed middle', () => {
    const doc = new Y.Doc();
    const text = doc.getText('t');
    text.insert(0, 'abcdef');
    replaceSharedText(text, 'abXYef');
    expect(text.toString()).toBe('abXYef');
    replaceSharedText(text, '');
    expect(text.toString()).toBe('');
  });

  it('skips an object whose id is taken', () => {
    const [a] = pair();
    a.seed({ formatVersion: '1.0', objects: [note('n', 0)] });
    a.addObjects([note('n', 50) as BoardObject, note('m', 60)]);
    expect(a.read().objects!.map((object) => [object.id, (object as BoardNote).x])).toEqual([
      ['n', 0],
      ['m', 60],
    ]);
  });
});
