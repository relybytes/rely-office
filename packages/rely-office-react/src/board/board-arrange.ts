// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Arranging several objects at once: moving each by its own offset, aligning, distributing,
// scaling a selection inside its box, and stepping objects forward or backward in the drawing
// order. Pure functions: the editor turns their result into one `SharedBoard` change.

import type { BoardBounds, BoardConnector, BoardEndpoint, BoardObject, BoardPoint } from '../model.js';
import { extentOf, unionOf } from './board-model.js';

/** How a selection lines up: by an edge or a centre of the box around it. */
export type BoardAlignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

export const BOARD_ALIGNMENTS: readonly BoardAlignment[] = ['left', 'center', 'right', 'top', 'middle', 'bottom'];

/** Which way objects are spread evenly. */
export type BoardDistribution = 'horizontal' | 'vertical';

/** A step through the drawing order: one place, or all the way. */
export type BoardOrderStep = 'forward' | 'backward' | 'front' | 'back';

/**
 * The fields that move `original` by (`dx`, `dy`). A connector end bound to an object that does
 * not move (`moving` says which do) lets go where the line now ends, so the line never shows away
 * from an object it still claims to be bound to.
 */
export function shiftedPatch(original: BoardObject, dx: number, dy: number, moving: (id: string) => boolean): Partial<BoardObject> {
  const shift = (point: BoardPoint): BoardPoint => [point[0] + dx, point[1] + dy];
  if (original.type === 'connector') {
    const points = original.points ?? [];
    const patch: Partial<BoardConnector> = { points: points.map(shift) };
    const freed = (end: BoardEndpoint, fallback: BoardPoint | undefined): BoardEndpoint | null => {
      if ('point' in end) return { point: shift(end.point) };
      if (moving(end.objectId) || !fallback) return null;
      return { point: shift(fallback) };
    };
    const from = freed(original.from, points[0]);
    const to = freed(original.to, points[points.length - 1]);
    if (from) patch.from = from;
    if (to) patch.to = to;
    return patch;
  }
  if (original.type === 'ink') return { x: original.x + dx, y: original.y + dy, points: original.points.map(shift) } as Partial<BoardObject>;
  return { x: original.x + dx, y: original.y + dy };
}

function boxesOf(objects: readonly BoardObject[]): { object: BoardObject; box: BoardBounds }[] {
  return objects.flatMap((object) => {
    if (object.type === 'connector') return [];
    const box = extentOf(object);
    return box ? [{ object, box }] : [];
  });
}

/**
 * The offset of each object (connectors aside, they follow their ends) that lines the selection
 * up by `alignment` of the box around it; objects already in line are left out.
 */
export function alignOffsets(objects: readonly BoardObject[], alignment: BoardAlignment): Map<string, BoardPoint> {
  const items = boxesOf(objects);
  const offsets = new Map<string, BoardPoint>();
  const around = unionOf(items.map((item) => item.box));
  if (!around || items.length < 2) return offsets;
  for (const { object, box } of items) {
    let dx = 0;
    let dy = 0;
    if (alignment === 'left') dx = around.x - box.x;
    else if (alignment === 'center') dx = around.x + around.width / 2 - (box.x + box.width / 2);
    else if (alignment === 'right') dx = around.x + around.width - (box.x + box.width);
    else if (alignment === 'top') dy = around.y - box.y;
    else if (alignment === 'middle') dy = around.y + around.height / 2 - (box.y + box.height / 2);
    else dy = around.y + around.height - (box.y + box.height);
    dx = Math.round(dx);
    dy = Math.round(dy);
    if (dx !== 0 || dy !== 0) offsets.set(object.id, [dx, dy]);
  }
  return offsets;
}

/**
 * The offset of each object that spreads three or more of them evenly along `distribution`: the
 * first and the last stay, the others move so the gaps between neighbours are equal.
 */
export function distributeOffsets(objects: readonly BoardObject[], distribution: BoardDistribution): Map<string, BoardPoint> {
  const items = boxesOf(objects);
  const offsets = new Map<string, BoardPoint>();
  if (items.length < 3) return offsets;
  const horizontal = distribution === 'horizontal';
  const start = (box: BoardBounds) => (horizontal ? box.x : box.y);
  const size = (box: BoardBounds) => (horizontal ? box.width : box.height);
  const ordered = [...items].sort((left, right) => start(left.box) + size(left.box) / 2 - (start(right.box) + size(right.box) / 2));
  const first = ordered[0]!.box;
  const last = ordered[ordered.length - 1]!.box;
  const span = start(last) + size(last) - start(first);
  const occupied = ordered.reduce((sum, item) => sum + size(item.box), 0);
  const gap = (span - occupied) / (ordered.length - 1);
  let at = start(first);
  for (const { object, box } of ordered) {
    const shift = Math.round(at - start(box));
    if (shift !== 0) offsets.set(object.id, horizontal ? [shift, 0] : [0, shift]);
    at += size(box) + gap;
  }
  return offsets;
}

/**
 * The fields that carry `original` from the box `from` to the box `to`, scaling its place and size
 * with the box: a selection resized as a whole. A turned object keeps its angle and its centre
 * follows the box; a stroke's points and a connector's route scale with it, a free end too.
 */
export function scaledPatch(original: BoardObject, from: BoardBounds, to: BoardBounds): Partial<BoardObject> {
  const sx = from.width > 0 ? to.width / from.width : 1;
  const sy = from.height > 0 ? to.height / from.height : 1;
  const map = (point: BoardPoint): BoardPoint => [Math.round((to.x + (point[0] - from.x) * sx) * 100) / 100, Math.round((to.y + (point[1] - from.y) * sy) * 100) / 100];
  if (original.type === 'connector') {
    const patch: Partial<BoardConnector> = { points: (original.points ?? []).map(map) };
    if ('point' in original.from) patch.from = { point: map(original.from.point) };
    if ('point' in original.to) patch.to = { point: map(original.to.point) };
    return patch;
  }
  const width = Math.max(1, Math.round(original.width * sx));
  const height = Math.max(1, Math.round(original.height * sy));
  const [cx, cy] = map([original.x + original.width / 2, original.y + original.height / 2]);
  const patch: Record<string, unknown> = { x: Math.round(cx - width / 2), y: Math.round(cy - height / 2), width, height };
  if (original.type === 'ink') patch.points = original.points.map(map);
  return patch as Partial<BoardObject>;
}

/**
 * The drawing order with `moved` stepped by `step`: one place past the next object that does not
 * move (forward, backward), or all the way (front, back); the moved keep their order among
 * themselves.
 */
export function steppedOrder(order: readonly string[], moved: ReadonlySet<string>, step: BoardOrderStep): string[] {
  if (step === 'front') return [...order.filter((id) => !moved.has(id)), ...order.filter((id) => moved.has(id))];
  if (step === 'back') return [...order.filter((id) => moved.has(id)), ...order.filter((id) => !moved.has(id))];
  const next = [...order];
  if (step === 'forward') {
    for (let index = next.length - 2; index >= 0; index -= 1) {
      if (moved.has(next[index]!) && !moved.has(next[index + 1]!)) [next[index], next[index + 1]] = [next[index + 1]!, next[index]!];
    }
  } else {
    for (let index = 1; index < next.length; index += 1) {
      if (moved.has(next[index]!) && !moved.has(next[index - 1]!)) [next[index], next[index - 1]] = [next[index - 1]!, next[index]!];
    }
  }
  return next;
}
