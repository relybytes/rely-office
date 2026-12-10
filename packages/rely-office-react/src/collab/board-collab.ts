// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import * as Y from 'yjs';
import type { BoardJson, BoardMediaFile, BoardObject, BoardVoteSession } from '../model.js';
import { steppedOrder } from '../board/board-arrange.js';

/**
 * The names of the shared types a board lives in, so a server that checks what a room holds
 * knows them: the board's own fields, the drawing order, the objects, the images, the ended
 * votes, the workshop (running vote and timer) and the ballots of the running vote.
 */
export const BOARD_SHARED_TYPES = {
  board: 'board',
  order: 'boardOrder',
  objects: 'boardObjects',
  media: 'boardMedia',
  votes: 'boardVotes',
  workshop: 'workshop',
  ballots: 'ballots',
} as const;

/** The object types whose `text` is a shared text, merged character by character. */
const SHARED_TEXT_TYPES = new Set(['note', 'shape', 'text']);

/** The pause after which loose changes (typing, nudges) start a new undo step. */
const CAPTURE_MS = 300;

/** A vote that runs: who voted what is in the ballots until it ends, never in the file. */
export interface RunningVote {
  id: string;
  /** The frame the vote covers; null for the whole board. */
  frameId: string | null;
  votesPerPerson: number;
  /** When it started, in server milliseconds. */
  startedAt: number;
}

/** The shared countdown. Times are the server's milliseconds. */
export interface BoardTimer {
  status: 'idle' | 'running' | 'paused';
  /** The length it was started with. */
  durationMs: number;
  /** When a running timer reaches zero. */
  endsAt?: number;
  /** What a paused timer has left. */
  remainingMs?: number;
}

/** The longest timer: 99 minutes 59 seconds. */
export const MAX_TIMER_MS = (99 * 60 + 59) * 1000;

/** One change to an object: the fields to set, `undefined` removing one. */
export interface BoardObjectPatch {
  id: string;
  patch: Record<string, unknown>;
}

function randomId(prefix: string): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return `${prefix}${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** Change a shared text to `next` by its common start and end: two people typing keep both. */
export function replaceSharedText(text: Y.Text, next: string): void {
  const current = text.toString();
  if (current === next) return;
  let start = 0;
  const shorter = Math.min(current.length, next.length);
  while (start < shorter && current.charCodeAt(start) === next.charCodeAt(start)) start += 1;
  let end = 0;
  while (
    end < shorter - start &&
    current.charCodeAt(current.length - 1 - end) === next.charCodeAt(next.length - 1 - end)
  ) {
    end += 1;
  }
  const removed = current.length - start - end;
  if (removed > 0) text.delete(start, removed);
  const inserted = next.slice(start, next.length - end);
  if (inserted.length > 0) text.insert(start, inserted);
}

function sameValue(left: unknown, right: unknown): boolean {
  return left === right || JSON.stringify(left) === JSON.stringify(right);
}

/**
 * A board edited together (docs/board-format.md): each object a map of its fields, the last
 * writer winning per field; the text of a note, shape or text object a shared text, merged by
 * character; the drawing order a shared list of ids; images by path. A vote and the timer live
 * here too, but only the totals of an ended vote reach the file. Undo takes back this client's
 * changes to the board only.
 *
 * It needs no browser and no React: a server seeds a room with it, reads a room into the board a
 * version is written from, and applies changes to a live room.
 */
export class SharedBoard {
  readonly doc: Y.Doc;
  private readonly root: Y.Map<unknown>;
  private readonly order: Y.Array<string>;
  private readonly objects: Y.Map<Y.Map<unknown>>;
  private readonly media: Y.Map<Uint8Array>;
  private readonly votes: Y.Array<BoardVoteSession>;
  private readonly workshop: Y.Map<unknown>;
  private readonly ballots: Y.Map<string[]>;
  private readonly origin = {};
  private readonly undoManager: Y.UndoManager;
  private readonly cache = new Map<string, BoardObject>();

  constructor(doc: Y.Doc) {
    this.doc = doc;
    this.root = doc.getMap(BOARD_SHARED_TYPES.board);
    this.order = doc.getArray<string>(BOARD_SHARED_TYPES.order);
    this.objects = doc.getMap<Y.Map<unknown>>(BOARD_SHARED_TYPES.objects);
    this.media = doc.getMap<Uint8Array>(BOARD_SHARED_TYPES.media);
    this.votes = doc.getArray<BoardVoteSession>(BOARD_SHARED_TYPES.votes);
    this.workshop = doc.getMap(BOARD_SHARED_TYPES.workshop);
    this.ballots = doc.getMap<string[]>(BOARD_SHARED_TYPES.ballots);
    this.undoManager = new Y.UndoManager([this.root, this.order, this.objects, this.media], {
      trackedOrigins: new Set([this.origin]),
      captureTimeout: CAPTURE_MS,
    });
    this.objects.observeDeep((events) => {
      for (const event of events) {
        if (event.target === this.objects) {
          for (const key of (event as Y.YMapEvent<unknown>).keysChanged) this.cache.delete(key);
        } else {
          const id = event.path[0];
          if (typeof id === 'string') this.cache.delete(id);
        }
      }
    });
  }

  /** Whether nothing was put into the shared document yet. */
  isEmpty(): boolean {
    return this.root.size === 0;
  }

  /** Put a whole board in: what the server does once, from the current version. */
  seed(board: BoardJson, media: readonly BoardMediaFile[] = []): void {
    this.doc.transact(() => {
      this.root.set('formatVersion', board.formatVersion);
      this.root.set('background', board.canvas?.background ?? 'dots');
      for (const item of media) this.media.set(item.path, item.bytes);
      this.insertObjects(board.objects ?? [], this.order.length);
      if (board.votes?.length) this.votes.push(board.votes);
    }, 'seed');
  }

  /** The version the board was saved by; a later minor opens read only. */
  formatVersion(): string {
    return (this.root.get('formatVersion') as string | undefined) ?? '1.0';
  }

  /** The board as the shared document holds it now; an unchanged object keeps its identity. */
  read(): BoardJson {
    const seen = new Set<string>();
    const objects: BoardObject[] = [];
    for (const id of this.order.toArray()) {
      if (seen.has(id)) continue;
      seen.add(id);
      const object = this.object(id);
      if (object) objects.push(object);
    }
    return {
      formatVersion: this.formatVersion(),
      canvas: { background: (this.root.get('background') as 'dots' | 'squares' | 'plain' | undefined) ?? 'dots' },
      objects,
      votes: this.votes.toArray(),
    };
  }

  /** One object as it is now; undefined when there is none. */
  object(id: string): BoardObject | undefined {
    const cached = this.cache.get(id);
    if (cached) return cached;
    const shared = this.objects.get(id);
    if (!shared) return undefined;
    const object: Record<string, unknown> = { id };
    for (const [field, value] of shared.entries()) {
      object[field] = value instanceof Y.Text ? value.toString() : value;
    }
    const typed = object as unknown as BoardObject;
    this.cache.set(id, typed);
    return typed;
  }

  /** The images of the board, for a write or an export. */
  mediaFiles(): BoardMediaFile[] {
    return [...this.media.entries()].map(([path, bytes]) => ({ path, bytes }));
  }

  /** The bytes of one image. */
  mediaBytes(path: string): Uint8Array | undefined {
    return this.media.get(path);
  }

  /** Run `change` as one step of this client's undo. */
  transact(change: () => void): void {
    this.doc.transact(change, this.origin);
  }

  /** Add objects at `index` of the drawing order, at the front by default. */
  addObjects(objects: readonly BoardObject[], index?: number): void {
    this.transact(() => this.insertObjects(objects, index ?? this.order.length));
  }

  /** Change fields of objects; a field set to `undefined` is removed, `text` merged by character. */
  updateObjects(patches: readonly BoardObjectPatch[]): void {
    this.transact(() => {
      for (const { id, patch } of patches) {
        const shared = this.objects.get(id);
        if (!shared) continue;
        for (const [field, value] of Object.entries(patch)) {
          if (field === 'id' || field === 'type') continue;
          const current = shared.get(field);
          if (current instanceof Y.Text) {
            replaceSharedText(current, typeof value === 'string' ? value : '');
          } else if (value === undefined) {
            if (shared.has(field)) shared.delete(field);
          } else if (!sameValue(current, value)) {
            shared.set(field, value);
          }
        }
      }
    });
  }

  /** Change one object's fields. */
  updateObject(id: string, patch: Record<string, unknown>): void {
    this.updateObjects([{ id, patch }]);
  }

  /** Remove objects. */
  removeObjects(ids: readonly string[]): void {
    const gone = new Set(ids);
    this.transact(() => {
      for (let index = this.order.length - 1; index >= 0; index -= 1) {
        if (gone.has(this.order.get(index))) this.order.delete(index, 1);
      }
      for (const id of gone) this.objects.delete(id);
    });
  }

  /**
   * Bring objects to the front or send them to the back, or one place forward or backward past
   * the next object that does not move, keeping their order among themselves. One change.
   */
  reorder(ids: readonly string[], to: 'front' | 'back' | 'forward' | 'backward'): void {
    const moved = new Set(ids);
    this.transact(() => {
      const order = this.order.toArray();
      if (to === 'front' || to === 'back') {
        const kept = order.filter((id) => moved.has(id));
        for (let index = this.order.length - 1; index >= 0; index -= 1) {
          if (moved.has(this.order.get(index))) this.order.delete(index, 1);
        }
        if (to === 'front') this.order.push(kept);
        else this.order.insert(0, kept);
        return;
      }
      const next = steppedOrder(order, moved, to);
      if (next.every((id, index) => id === order[index])) return;
      // Out with the moved ones, then each back in at its new place, from the first: the objects
      // that stay keep their places in the shared array, so a peer's concurrent change merges.
      for (let index = this.order.length - 1; index >= 0; index -= 1) {
        if (moved.has(this.order.get(index))) this.order.delete(index, 1);
      }
      next.forEach((id, index) => {
        if (moved.has(id)) this.order.insert(index, [id]);
      });
    });
  }

  /** Add an image's bytes under the path its image object names. */
  addMedia(path: string, bytes: Uint8Array): void {
    this.transact(() => {
      if (!this.media.has(path)) this.media.set(path, bytes);
    });
  }

  setBackground(background: 'dots' | 'squares' | 'plain'): void {
    this.transact(() => this.root.set('background', background));
  }

  canUndo(): boolean {
    return this.undoManager.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.undoManager.redoStack.length > 0;
  }

  /** Take back this client's last change; false when there is none. */
  undo(): boolean {
    return this.undoManager.undo() !== null;
  }

  /** Put back what the last undo took away; false when there is none. */
  redo(): boolean {
    return this.undoManager.redo() !== null;
  }

  /** End the current undo step, so the next change is a step of its own. */
  stopCapturing(): void {
    this.undoManager.captureTimeout = CAPTURE_MS;
    this.undoManager.stopCapturing();
  }

  /**
   * Start an undo step that takes every change until the next `stopCapturing`, however long it
   * lasts: a drag is one step even when the pointer rests longer than the capture time.
   */
  holdCapturing(): void {
    this.undoManager.stopCapturing();
    this.undoManager.captureTimeout = Number.POSITIVE_INFINITY;
  }

  /**
   * Called after every change, with whether this client made it (an undo or redo counts as this
   * client's).
   */
  observe(listener: (local: boolean) => void): () => void {
    const handler = (transaction: Y.Transaction) => {
      if (transaction.changed.size === 0) return;
      const local = transaction.origin === this.origin || transaction.origin === this.undoManager;
      listener(local);
    };
    this.doc.on('afterTransaction', handler);
    return () => this.doc.off('afterTransaction', handler);
  }

  /** The vote that runs, or null. */
  runningVote(): RunningVote | null {
    return (this.workshop.get('vote') as RunningVote | undefined) ?? null;
  }

  /** Start a vote; false when one already runs. */
  startVote(frameId: string | null, votesPerPerson: number, now: number): boolean {
    if (this.runningVote()) return false;
    const allowance = Math.min(20, Math.max(1, Math.round(votesPerPerson)));
    this.doc.transact(() => {
      if (this.workshop.get('vote')) return;
      this.workshop.set('vote', { id: randomId('v'), frameId, votesPerPerson: allowance, startedAt: now });
      for (const key of [...this.ballots.keys()]) this.ballots.delete(key);
    });
    return this.runningVote()?.votesPerPerson === allowance;
  }

  /** The notes a voter put votes on, once per vote. */
  ballot(voter: string): string[] {
    return this.ballots.get(voter) ?? [];
  }

  /** Put a vote on a note; false when no vote runs, the note is out of scope or none are left. */
  castVote(voter: string, noteId: string): boolean {
    const vote = this.runningVote();
    if (!vote || !this.inScope(vote, noteId)) return false;
    const mine = this.ballot(voter);
    if (mine.length >= vote.votesPerPerson) return false;
    this.doc.transact(() => this.ballots.set(voter, [...mine, noteId]));
    return true;
  }

  /** Take back one of one's votes on a note; false when there is none. */
  retractVote(voter: string, noteId: string): boolean {
    const mine = this.ballot(voter);
    const at = mine.lastIndexOf(noteId);
    if (at < 0) return false;
    this.doc.transact(() => this.ballots.set(voter, [...mine.slice(0, at), ...mine.slice(at + 1)]));
    return true;
  }

  /**
   * End the running vote: its totals per note go into the board, who voted goes. Null when none
   * runs. `automatically` when it ends because the last person left.
   */
  endVote(automatically: boolean, endedAt: Date = new Date()): BoardVoteSession | null {
    const vote = this.runningVote();
    if (!vote) return null;
    const counts = new Map<string, number>();
    for (const notes of this.ballots.values()) {
      for (const noteId of notes.slice(0, vote.votesPerPerson)) {
        if (this.inScope(vote, noteId)) counts.set(noteId, (counts.get(noteId) ?? 0) + 1);
      }
    }
    const session: BoardVoteSession = {
      id: vote.id,
      endedAt: endedAt.toISOString().replace(/\.\d{3}Z$/, 'Z'),
      endedAutomatically: automatically,
      votesPerPerson: vote.votesPerPerson,
      frameId: vote.frameId,
      totals: [...counts.entries()]
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .map(([objectId, count]) => ({ objectId, count })),
    };
    this.doc.transact(() => {
      this.workshop.delete('vote');
      for (const key of [...this.ballots.keys()]) this.ballots.delete(key);
      this.votes.push([session]);
    });
    return session;
  }

  /** The vote counts so far: the interface hides them while the vote runs. */
  voteCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const notes of this.ballots.values()) {
      for (const noteId of notes) counts.set(noteId, (counts.get(noteId) ?? 0) + 1);
    }
    return counts;
  }

  timer(): BoardTimer {
    return (this.workshop.get('timer') as BoardTimer | undefined) ?? { status: 'idle', durationMs: 0 };
  }

  /** What the timer has left at `now` (server milliseconds). */
  timerRemaining(now: number): number {
    const timer = this.timer();
    if (timer.status === 'running') return Math.max(0, (timer.endsAt ?? now) - now);
    if (timer.status === 'paused') return timer.remainingMs ?? 0;
    return 0;
  }

  /** Start the timer for `durationMs`, from 1 second to 99 minutes 59 seconds. */
  startTimer(durationMs: number, now: number): void {
    const duration = Math.min(MAX_TIMER_MS, Math.max(1000, Math.round(durationMs)));
    this.doc.transact(() =>
      this.workshop.set('timer', { status: 'running', durationMs: duration, endsAt: now + duration }),
    );
  }

  pauseTimer(now: number): void {
    const timer = this.timer();
    if (timer.status !== 'running') return;
    this.doc.transact(() =>
      this.workshop.set('timer', {
        status: 'paused',
        durationMs: timer.durationMs,
        remainingMs: Math.max(0, (timer.endsAt ?? now) - now),
      }),
    );
  }

  resumeTimer(now: number): void {
    const timer = this.timer();
    if (timer.status !== 'paused') return;
    this.doc.transact(() =>
      this.workshop.set('timer', {
        status: 'running',
        durationMs: timer.durationMs,
        endsAt: now + (timer.remainingMs ?? 0),
      }),
    );
  }

  resetTimer(): void {
    this.doc.transact(() => this.workshop.set('timer', { status: 'idle', durationMs: this.timer().durationMs }));
  }

  /** Stop tracking undo; the shared document stays the session's. */
  destroy(): void {
    this.undoManager.destroy();
  }

  private inScope(vote: RunningVote, noteId: string): boolean {
    const note = this.object(noteId);
    return note?.type === 'note' && (vote.frameId === null || note.frameId === vote.frameId);
  }

  private insertObjects(objects: readonly BoardObject[], index: number): void {
    const ids: string[] = [];
    for (const object of objects) {
      if (this.objects.has(object.id)) continue;
      // A map not yet in the document answers `has` with false: the fields are kept apart.
      const shared = new Y.Map<unknown>();
      const sharedText = SHARED_TEXT_TYPES.has(object.type);
      for (const [field, value] of Object.entries(object)) {
        if (field === 'id' || field === 'text' || value === undefined) continue;
        shared.set(field, value);
      }
      const text = (object as { text?: unknown }).text;
      if (sharedText) shared.set('text', new Y.Text(typeof text === 'string' ? text : ''));
      else if (text !== undefined) shared.set('text', text);
      this.objects.set(object.id, shared);
      ids.push(object.id);
    }
    this.order.insert(Math.min(Math.max(0, index), this.order.length), ids);
  }
}
