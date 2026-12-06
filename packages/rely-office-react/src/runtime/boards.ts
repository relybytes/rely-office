// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Boards in the browser (docs/board-format.md), through the reading and writing module that
// `initDocuments` loads: the same calls as the backend package, so the editor and the server lay
// a board out alike.

import {
  BoardWriter,
  boardAnchorPoint as wasmAnchorPoint,
  boardExtentJson,
  boardGeometryConstants,
  boardObjectExtent as wasmObjectExtent,
  boardStrokeBounds as wasmStrokeBounds,
  boardTextHeight as wasmTextHeight,
  boardTextJson,
  layoutBoardObjectText,
  nearestBoardAnchor as wasmNearestAnchor,
  normaliseBoardJson,
  readBoardHandle,
  rerouteBoardJson,
  routeBoardConnector as wasmRouteConnector,
  simplifyBoardStroke as wasmSimplifyStroke,
} from '../../wasm/rely_office_wasm.js';
import type {
  BoardAnchor,
  BoardApi,
  BoardBounds,
  BoardConnector,
  BoardGeometryConstants,
  BoardJson,
  BoardMediaFile,
  BoardObject,
  BoardPoint,
  BoardReport,
  BoardTextLayout,
  BoardTextStyle,
  DocumentBytes,
  Limits,
  ReadBoardResult,
  WrittenBoard,
} from '../model.js';
import { documentsLoaded } from './documents.js';
import { call, toBytes, toLimitsJson } from './shared.js';

function ready(): void {
  if (!documentsLoaded()) {
    throw new Error('rely-office: call initDocuments() before reading, writing or laying out a board');
  }
}

/** A `.rboard` read strictly: `INVALID_BOARD`, `UNSUPPORTED_VERSION`, `TOO_LARGE`. */
export function readBoard(bytes: DocumentBytes, limits?: Limits): ReadBoardResult {
  ready();
  const handle = call(() => readBoardHandle(toBytes(bytes), toLimitsJson(limits)));
  try {
    const parsed = JSON.parse(handle.json) as {
      board: BoardJson;
      formatVersion: string;
      media: { index: number; path: string }[];
    };
    const media = parsed.media.map((item) => ({
      path: item.path,
      bytes: handle.takeMediaBytes(item.index) ?? new Uint8Array(),
    }));
    return { board: parsed.board, formatVersion: parsed.formatVersion, media };
  } finally {
    handle.free();
  }
}

/** A `.rboard` written from a live room's board, normalised, with the report of what changed. */
export function writeBoard(board: BoardJson, media: BoardMediaFile[] = []): WrittenBoard {
  ready();
  const writer = new BoardWriter();
  try {
    for (const item of media) {
      writer.addMedia(String(item.path), toBytes(item.bytes));
    }
    const bytes = call(() => writer.write(JSON.stringify(board)));
    return { bytes, report: JSON.parse(writer.report) as BoardReport };
  } finally {
    writer.free();
  }
}

/** A live room's board normalised as a write would, its images left aside. */
export function normaliseBoard(board: BoardJson): { board: BoardJson; report: BoardReport } {
  ready();
  return JSON.parse(call(() => normaliseBoardJson(JSON.stringify(board)))) as {
    board: BoardJson;
    report: BoardReport;
  };
}

/** The text of a board in reading order, one entry per object. */
export function boardText(board: BoardJson): string[] {
  ready();
  return JSON.parse(call(() => boardTextJson(JSON.stringify(board)))) as string[];
}

/** The text of a note, shape or text object laid out by the shared geometry. */
export function layoutBoardText(object: BoardObject): BoardTextLayout | null {
  ready();
  return JSON.parse(call(() => layoutBoardObjectText(JSON.stringify(object)))) as BoardTextLayout | null;
}

/** A connector's route from the objects its ends name; null when one is missing. */
export function routeBoardConnector(connector: BoardConnector, ends: BoardObject[]): BoardPoint[] | null {
  ready();
  return JSON.parse(
    call(() => wasmRouteConnector(JSON.stringify(connector), JSON.stringify(ends))),
  ) as BoardPoint[] | null;
}

/** Every connector of a board routed again, and the ids of those that changed. */
export function rerouteBoard(board: BoardJson): { board: BoardJson; changed: string[] } {
  ready();
  return JSON.parse(call(() => rerouteBoardJson(JSON.stringify(board)))) as {
    board: BoardJson;
    changed: string[];
  };
}

/** Where an anchor of an object lies on the board; null for an object without bounds. */
export function boardAnchorPoint(object: BoardObject, anchor: BoardAnchor): BoardPoint | null {
  ready();
  return JSON.parse(call(() => wasmAnchorPoint(JSON.stringify(object), anchor))) as BoardPoint | null;
}

/** The side anchor nearest to a point: where a dropped connector end snaps. */
export function nearestBoardAnchor(object: BoardObject, point: BoardPoint): BoardAnchor {
  ready();
  return call(() => wasmNearestAnchor(JSON.stringify(object), point[0], point[1])) as BoardAnchor;
}

function flatten(points: BoardPoint[]): Float64Array {
  const flat = new Float64Array(points.length * 2);
  points.forEach((point, index) => {
    flat[index * 2] = point[0];
    flat[index * 2 + 1] = point[1];
  });
  return flat;
}

/** A freehand stroke simplified to at most 2,000 points. */
export function simplifyBoardStroke(points: BoardPoint[], tolerance?: number): BoardPoint[] {
  ready();
  const flat = wasmSimplifyStroke(flatten(points), tolerance ?? boardGeometry().inkTolerance);
  const simplified: BoardPoint[] = [];
  for (let index = 0; index + 1 < flat.length; index += 2) {
    simplified.push([flat[index]!, flat[index + 1]!]);
  }
  return simplified;
}

/** The bounds of a stroke drawn with a line `width` wide; null for no point. */
export function boardStrokeBounds(points: BoardPoint[], width: number): BoardBounds | null {
  ready();
  return JSON.parse(wasmStrokeBounds(flatten(points), width)) as BoardBounds | null;
}

/** How tall a text object `width` wide must be to hold its text unshrunk. */
export function boardTextHeight(text: string, style: BoardTextStyle, width: number): number {
  ready();
  return wasmTextHeight(
    String(text),
    style.fontFamily ?? 'sans',
    Boolean(style.bold),
    Boolean(style.italic),
    style.fontSize ?? 24,
    width,
  );
}

/** The box an object covers, rotation, route, label and title included. */
export function boardObjectExtent(object: BoardObject): BoardBounds | null {
  ready();
  return JSON.parse(call(() => wasmObjectExtent(JSON.stringify(object)))) as BoardBounds | null;
}

/** The box every object of a board covers; null for an empty board. */
export function boardExtent(board: BoardJson): BoardBounds | null {
  ready();
  return JSON.parse(call(() => boardExtentJson(JSON.stringify(board)))) as BoardBounds | null;
}

let constants: BoardGeometryConstants | null = null;

/** The constants of the shared geometry and the format's limits. */
export function boardGeometry(): BoardGeometryConstants {
  ready();
  constants ??= Object.freeze(JSON.parse(boardGeometryConstants()) as BoardGeometryConstants);
  return constants;
}

/** Every board call, for code that takes them as one value (the collaboration binding). */
export const boards: BoardApi = {
  readBoard,
  writeBoard,
  normaliseBoard,
  boardText,
  layoutBoardText,
  routeBoardConnector,
  rerouteBoard,
  boardAnchorPoint,
  nearestBoardAnchor,
  simplifyBoardStroke,
  boardStrokeBounds,
  boardTextHeight,
  boardObjectExtent,
  boardExtent,
  boardGeometry,
};
