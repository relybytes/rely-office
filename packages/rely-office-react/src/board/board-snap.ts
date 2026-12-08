// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Snapping on the whiteboard: a box moved or resized near the edges or the centre of another
// object lines up with it, and the guides it lined up with are drawn. Rotation snaps by 15°.

import type { BoardBounds, BoardObject } from '../model.js';
import { extentOf, intersects } from './board-model.js';

/** The lines a box can snap to: x of vertical lines, y of horizontal ones. */
export interface SnapLines {
  vertical: number[];
  horizontal: number[];
}

/** Where a snapped box went, and the guides it touches. */
export interface SnapResult {
  dx: number;
  dy: number;
  guides: SnapLines;
}

/** How near a box comes to a line before it snaps, in screen pixels. */
export const SNAP_THRESHOLD = 6;
/** The step of the grid a box snaps to when the grid is on, in board units. */
export const GRID_STEP = 24;
/** The step rotation snaps to with Shift held, in degrees. */
export const ROTATION_STEP = 15;

/**
 * The edges and centres of the objects other than `except` whose box meets `area` (the view):
 * only what can be seen is snapped to, so a board of a thousand objects stays quick. Connectors
 * and strokes are left out; they line up with nothing a person aims at.
 */
export function snapLinesOf(objects: readonly BoardObject[], except: ReadonlySet<string>, area: BoardBounds): SnapLines {
  const vertical: number[] = [];
  const horizontal: number[] = [];
  for (const object of objects) {
    if (except.has(object.id) || object.type === 'connector' || object.type === 'ink') continue;
    const box = extentOf(object);
    if (!box || !intersects(box, area)) continue;
    vertical.push(box.x, box.x + box.width / 2, box.x + box.width);
    horizontal.push(box.y, box.y + box.height / 2, box.y + box.height);
  }
  return { vertical, horizontal };
}

/** The nearest line to any of `edges` within `threshold`: the shift to it, or null. */
function nearest(edges: readonly number[], lines: readonly number[], threshold: number): number | null {
  let best: number | null = null;
  for (const edge of edges) {
    for (const line of lines) {
      const shift = line - edge;
      if (Math.abs(shift) <= threshold && (best === null || Math.abs(shift) < Math.abs(best))) best = shift;
    }
  }
  return best;
}

/** The lines among `lines` that `edges` lie on, within a hundredth of a unit. */
function touching(edges: readonly number[], lines: readonly number[]): number[] {
  return [...new Set(lines.filter((line) => edges.some((edge) => Math.abs(edge - line) < 0.01)))];
}

/**
 * A moved box snapped to `lines` when one of its edges or its centre comes within `threshold`
 * units of one, each axis on its own; on a grid of `grid` units its corner snaps to the grid
 * instead when no line is nearer.
 */
export function snapMove(box: BoardBounds, lines: SnapLines, threshold: number, grid?: number): SnapResult {
  const axis = (start: number, size: number, candidates: readonly number[]) => {
    const edges = [start, start + size / 2, start + size];
    let shift = nearest(edges, candidates, threshold);
    if (shift === null && grid) {
      const onGrid = Math.round(start / grid) * grid - start;
      if (Math.abs(onGrid) <= threshold) shift = onGrid;
    }
    const moved = start + (shift ?? 0);
    return { shift: shift ?? 0, guides: shift === null ? [] : touching([moved, moved + size / 2, moved + size], candidates) };
  };
  const x = axis(box.x, box.width, lines.vertical);
  const y = axis(box.y, box.height, lines.horizontal);
  return { dx: x.shift, dy: y.shift, guides: { vertical: x.guides, horizontal: y.guides } };
}

/**
 * One edge of a box being resized, snapped to the nearest line (or grid step) within `threshold`;
 * the edge and the guide it touches.
 */
export function snapEdge(edge: number, lines: readonly number[], threshold: number, grid?: number): { edge: number; guide: number | null } {
  const shift = nearest([edge], lines, threshold);
  if (shift !== null) return { edge: edge + shift, guide: edge + shift };
  if (grid) {
    const onGrid = Math.round(edge / grid) * grid;
    if (Math.abs(onGrid - edge) <= threshold) return { edge: onGrid, guide: null };
  }
  return { edge, guide: null };
}

/** `degrees` snapped to the nearest multiple of `step`, within [0, 360). */
export function snapAngle(degrees: number, step: number = ROTATION_STEP): number {
  const snapped = Math.round(degrees / step) * step;
  return ((snapped % 360) + 360) % 360;
}
