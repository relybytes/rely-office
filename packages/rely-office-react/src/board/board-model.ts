// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// What the whiteboard editor computes without a browser: the palette, new objects, hit tests,
// reading order, moving and resizing, pasting and copying. The shapes themselves (text layout,
// routes, anchors) come from the core's shared geometry through the runtime.

import type {
  BoardBounds,
  BoardConnector,
  BoardEndpoint,
  BoardFrame,
  BoardJson,
  BoardNote,
  BoardObject,
  BoardPaletteColor,
  BoardPoint,
  BoardShapeGeometry,
  BoardText,
} from '../model.js';

/** The palette of the format: each colour and the colour of text on it. */
export const BOARD_PALETTE: Readonly<Record<BoardPaletteColor, { hex: string; text: string }>> = {
  yellow: { hex: '#FFE27A', text: '#1F2328' },
  orange: { hex: '#FFC08A', text: '#1F2328' },
  pink: { hex: '#FFB3CF', text: '#1F2328' },
  purple: { hex: '#D7BDFF', text: '#1F2328' },
  blue: { hex: '#2F6FDB', text: '#FFFFFF' },
  lightBlue: { hex: '#A8DBFF', text: '#1F2328' },
  green: { hex: '#B5E8B0', text: '#1F2328' },
  gray: { hex: '#DDE1E6', text: '#1F2328' },
  black: { hex: '#1F2328', text: '#FFFFFF' },
};

/** The note colours, in the order the picker lists them. */
export const NOTE_COLORS: readonly BoardPaletteColor[] = [
  'yellow',
  'orange',
  'pink',
  'purple',
  'blue',
  'lightBlue',
  'green',
  'gray',
];

/** Every palette colour, the note colours then black. */
export const PALETTE_COLORS: readonly BoardPaletteColor[] = [...NOTE_COLORS, 'black'];

export const SHAPE_GEOMETRIES: readonly BoardShapeGeometry[] = [
  'rectangle',
  'roundedRectangle',
  'ellipse',
  'diamond',
  'triangle',
];

/** The outline of a selection: a contrast of at least 3:1 on the canvas and on white. */
export const SELECTION_COLOR = '#2563EB';
/** The background of the canvas around the objects. */
export const CANVAS_COLOR = '#F6F7F9';
/** A frame's outline and title, as the renderer draws them. */
export const FRAME_OUTLINE = '#C9CED6';
export const INK = '#1F2328';
export const FRAME_FILL_OPACITY = 0.3;
export const FRAME_TITLE_FONT_SIZE = 16;
export const FRAME_TITLE_GAP = 6;
export const CONNECTOR_LABEL_FONT_SIZE = 14;
export const LINE_HEIGHT = 1.25;
/** Liberation Sans's ascent and descent per em, for lines the editor sets on its own. */
export const SANS_ASCENT = 1854 / 2048;
export const SANS_DESCENT = 434 / 2048;

export const MIN_ZOOM = 0.01;
export const MAX_ZOOM = 4;
/** The zoom steps the menu and the keys go through. */
export const ZOOM_STEPS = [0.01, 0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

/** WCAG relative luminance of `#rrggbb`. */
export function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.039_28 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG contrast ratio of two `#rrggbb` colours. */
export function contrast(first: string, second: string): number {
  const [light, dark] = [luminance(first), luminance(second)].sort((left, right) => right - left) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** A new id, unique in practice: `o` and 12 hexadecimal digits. */
export function newObjectId(): string {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return `o${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** Whether an object has bounds of its own (all but a connector). */
export function isBoxed(object: BoardObject): object is Exclude<BoardObject, BoardConnector> {
  return object.type !== 'connector';
}

/** Whether an object turns. */
export function rotates(object: BoardObject): boolean {
  return object.type === 'note' || object.type === 'shape' || object.type === 'text' || object.type === 'image';
}

export function rotationOf(object: BoardObject): number {
  return rotates(object) ? ((object as { rotation?: number }).rotation ?? 0) : 0;
}

export function boundsOf(object: BoardObject): BoardBounds | null {
  if (!isBoxed(object)) return null;
  return { x: object.x, y: object.y, width: object.width, height: object.height };
}

export function centreOf(bounds: BoardBounds): BoardPoint {
  return [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2];
}

/** `point` turned by `degrees` clockwise about `about`. */
export function turn(point: BoardPoint, about: BoardPoint, degrees: number): BoardPoint {
  if (degrees === 0) return point;
  const radians = (degrees * Math.PI) / 180;
  const [dx, dy] = [point[0] - about[0], point[1] - about[1]];
  return [
    about[0] + dx * Math.cos(radians) - dy * Math.sin(radians),
    about[1] + dx * Math.sin(radians) + dy * Math.cos(radians),
  ];
}

function distanceToSegment(point: BoardPoint, start: BoardPoint, end: BoardPoint): number {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const length = dx * dx + dy * dy;
  const share = length === 0 ? 0 : Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / length));
  return Math.hypot(point[0] - (start[0] + share * dx), point[1] - (start[1] + share * dy));
}

/** The points a route is drawn through: a curved route sampled along its curve. */
export function routePolyline(connector: BoardConnector): BoardPoint[] {
  const points = connector.points ?? [];
  if (connector.route !== 'curved' || points.length !== 4) return points;
  const [start, first, second, end] = points as [BoardPoint, BoardPoint, BoardPoint, BoardPoint];
  const sampled: BoardPoint[] = [];
  for (let step = 0; step <= 24; step += 1) {
    const t = step / 24;
    const u = 1 - t;
    sampled.push([
      u * u * u * start[0] + 3 * u * u * t * first[0] + 3 * u * t * t * second[0] + t * t * t * end[0],
      u * u * u * start[1] + 3 * u * u * t * first[1] + 3 * u * t * t * second[1] + t * t * t * end[1],
    ]);
  }
  return sampled;
}

/** The middle of a route, where its label sits: along its length, or the middle of its curve. */
export function routeMiddle(connector: BoardConnector): BoardPoint | null {
  const points = routePolyline(connector);
  if (points.length === 0) return null;
  if (connector.route === 'curved' && points.length > 2) return points[12] ?? points[0]!;
  let total = 0;
  for (let index = 1; index < points.length; index += 1) total += Math.hypot(points[index]![0] - points[index - 1]![0], points[index]![1] - points[index - 1]![1]);
  let left = total / 2;
  for (let index = 1; index < points.length; index += 1) {
    const [start, end] = [points[index - 1]!, points[index]!];
    const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
    if (length >= left && length > 0) return [start[0] + ((end[0] - start[0]) * left) / length, start[1] + ((end[1] - start[1]) * left) / length];
    left -= length;
  }
  return points[points.length - 1]!;
}

/** Half the width of the band around a connector that takes a press, in screen pixels. */
export const CONNECTOR_HIT_REACH = 6;
/** How far from a frame's outline a connector end still binds to the frame, in screen pixels. */
export const FRAME_EDGE_REACH = 8;

function insidePolygon(point: BoardPoint, polygon: readonly BoardPoint[]): boolean {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const [xi, yi] = polygon[index]!;
    const [xj, yj] = polygon[previous]!;
    if (yi > point[1] !== yj > point[1] && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function nearPolygon(point: BoardPoint, polygon: readonly BoardPoint[], slack: number): boolean {
  if (insidePolygon(point, polygon)) return true;
  for (let index = 0; index < polygon.length; index += 1) {
    if (distanceToSegment(point, polygon[index]!, polygon[(index + 1) % polygon.length]!) <= slack) return true;
  }
  return false;
}

/** Whether `local` (unturned) is on a shape's own outline or inside it, `slack` units around it included. */
function onShape(geometry: BoardShapeGeometry, bounds: BoardBounds, local: BoardPoint, slack: number): boolean {
  const [cx, cy] = centreOf(bounds);
  const { x, y, width, height } = bounds;
  switch (geometry) {
    case 'ellipse': {
      const rx = width / 2 + slack;
      const ry = height / 2 + slack;
      if (rx <= 0 || ry <= 0) return false;
      return ((local[0] - cx) / rx) ** 2 + ((local[1] - cy) / ry) ** 2 <= 1;
    }
    case 'diamond':
      return nearPolygon(local, [[cx, y], [x + width, cy], [cx, y + height], [x, cy]], slack);
    case 'triangle':
      return nearPolygon(local, [[cx, y], [x + width, y + height], [x, y + height]], slack);
    default:
      return local[0] >= x - slack && local[0] <= x + width + slack && local[1] >= y - slack && local[1] <= y + height + slack;
  }
}

function frameTitleHit(frame: BoardFrame, point: BoardPoint): boolean {
  const titleTop = frame.y - FRAME_TITLE_GAP - FRAME_TITLE_FONT_SIZE * LINE_HEIGHT;
  return point[0] >= frame.x && point[0] <= frame.x + Math.max(120, frame.width / 2) && point[1] >= titleTop && point[1] < frame.y;
}

/**
 * Whether `point` is on `object`: `slack` units around a box or an outline, `lineSlack` units
 * around a connector or a stroke (beyond half its width). Ellipses, diamonds and triangles are
 * taken by their own outline, not by their box. A frame is a container: it is taken only by its
 * title strip and within `frameReach` units of its outline, never by the empty space inside it.
 */
export function hits(object: BoardObject, point: BoardPoint, slack: number, lineSlack: number = slack, frameReach: number = slack * 2): boolean {
  if (object.type === 'connector') {
    const points = routePolyline(object);
    for (let index = 1; index < points.length; index += 1) {
      if (distanceToSegment(point, points[index - 1]!, points[index]!) <= lineSlack + (object.stroke?.width ?? 2) / 2) return true;
    }
    return false;
  }
  if (object.type === 'ink') {
    const reach = slack + (object.strokeWidth ?? 3) / 2;
    if (object.points.length === 1) return Math.hypot(point[0] - object.points[0]![0], point[1] - object.points[0]![1]) <= reach;
    for (let index = 1; index < object.points.length; index += 1) {
      if (distanceToSegment(point, object.points[index - 1]!, object.points[index]!) <= reach) return true;
    }
    return false;
  }
  const bounds = boundsOf(object)!;
  const local = turn(point, centreOf(bounds), -rotationOf(object));
  if (object.type === 'frame') return onFrameEdge(object, local, frameReach);
  if (object.type === 'shape') return onShape(object.geometry ?? 'rectangle', bounds, local, slack);
  return onShape('rectangle', bounds, local, slack);
}

/**
 * The frontmost object at `point`: frames (by their title strip or outline) only when no other
 * object is there.
 */
export function objectAt(objects: readonly BoardObject[], point: BoardPoint, slack: number, lineSlack: number = slack, frameReach: number = slack * 2): BoardObject | null {
  for (let index = objects.length - 1; index >= 0; index -= 1) {
    const object = objects[index]!;
    if (object.type !== 'frame' && hits(object, point, slack, lineSlack)) return object;
  }
  for (let index = objects.length - 1; index >= 0; index -= 1) {
    const object = objects[index]!;
    if (object.type === 'frame' && hits(object, point, slack, lineSlack, frameReach)) return object;
  }
  return null;
}

/** Whether `point` is on a frame's title strip or within `reach` units of its outline. */
export function onFrameEdge(frame: BoardFrame, point: BoardPoint, reach: number): boolean {
  if (frameTitleHit(frame, point)) return true;
  const { x, y, width, height } = frame;
  const outside = point[0] < x - reach || point[0] > x + width + reach || point[1] < y - reach || point[1] > y + height + reach;
  if (outside) return false;
  const inside = point[0] > x + reach && point[0] < x + width - reach && point[1] > y + reach && point[1] < y + height - reach;
  return !inside;
}

/**
 * What a connector end at `point` binds to: the frontmost object there other than a connector,
 * a frame only by its title strip or within `frameReach` units of its outline (empty space inside
 * a frame leaves the end free), never one of `except`.
 */
export function connectTargetAt(
  objects: readonly BoardObject[],
  point: BoardPoint,
  slack: number,
  frameReach: number,
  except: ReadonlySet<string> = new Set(),
): Exclude<BoardObject, BoardConnector> | null {
  for (let index = objects.length - 1; index >= 0; index -= 1) {
    const object = objects[index]!;
    if (object.type === 'connector' || object.type === 'frame' || except.has(object.id)) continue;
    if (hits(object, point, slack)) return object;
  }
  for (let index = objects.length - 1; index >= 0; index -= 1) {
    const object = objects[index]!;
    if (object.type === 'frame' && !except.has(object.id) && onFrameEdge(object, point, frameReach)) return object;
  }
  return null;
}

/** A connector with its ends swapped and its route walked the other way: its arrow points back. */
export function reversed(connector: BoardConnector): BoardConnector {
  return { ...connector, from: connector.to, to: connector.from, points: connector.points ? [...connector.points].reverse() : connector.points };
}

/** The axis-aligned box an object covers, its rotation included; a connector's route. */
export function extentOf(object: BoardObject): BoardBounds | null {
  if (object.type === 'connector') {
    const points = object.points ?? [];
    if (points.length === 0) return null;
    return boxOf(points);
  }
  const bounds = boundsOf(object)!;
  const rotation = rotationOf(object);
  if (rotation === 0) return bounds;
  const centre = centreOf(bounds);
  return boxOf(
    [
      [bounds.x, bounds.y],
      [bounds.x + bounds.width, bounds.y],
      [bounds.x + bounds.width, bounds.y + bounds.height],
      [bounds.x, bounds.y + bounds.height],
    ].map((corner) => turn(corner as BoardPoint, centre, rotation)),
  );
}

export function boxOf(points: readonly BoardPoint[]): BoardBounds {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function unionOf(boxes: readonly BoardBounds[]): BoardBounds | null {
  if (boxes.length === 0) return null;
  return boxOf(boxes.flatMap((box) => [[box.x, box.y] as BoardPoint, [box.x + box.width, box.y + box.height] as BoardPoint]));
}

export function intersects(first: BoardBounds, second: BoardBounds): boolean {
  return first.x <= second.x + second.width && second.x <= first.x + first.width && first.y <= second.y + second.height && second.y <= first.y + first.height;
}

export function contains(outer: BoardBounds, inner: BoardBounds): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

/** The objects a marquee holds whole. */
export function objectsInside(objects: readonly BoardObject[], marquee: BoardBounds): string[] {
  return objects.filter((object) => {
    const extent = extentOf(object);
    return extent !== null && contains(marquee, extent);
  }).map((object) => object.id);
}

/** The frontmost frame holding `point`, other than `except`. */
export function frameAt(objects: readonly BoardObject[], point: BoardPoint, except?: string): BoardFrame | null {
  for (let index = objects.length - 1; index >= 0; index -= 1) {
    const object = objects[index]!;
    if (object.type !== 'frame' || object.id === except) continue;
    if (point[0] >= object.x && point[0] <= object.x + object.width && point[1] >= object.y && point[1] <= object.y + object.height) return object;
  }
  return null;
}

function position(object: BoardObject): [number, number] {
  if (object.type === 'connector') {
    const first = object.points?.[0] ?? ('point' in object.from ? object.from.point : null);
    return first ? [first[1], first[0]] : [0, 0];
  }
  return [object.y, object.x];
}

function sorted(objects: BoardObject[]): BoardObject[] {
  return objects.sort((left, right) => {
    const [leftY, leftX] = position(left);
    const [rightY, rightX] = position(right);
    return leftY - rightY || leftX - rightX;
  });
}

/**
 * The reading order of a board: each frame from top to bottom then left to right, with its
 * members in the same order, then the objects outside any frame.
 */
export function readingOrder(objects: readonly BoardObject[]): { frame: BoardFrame | null; members: BoardObject[] }[] {
  const frames = sorted(objects.filter((object) => object.type === 'frame')) as BoardFrame[];
  const frameIds = new Set(frames.map((frame) => frame.id));
  const groups = frames.map((frame) => ({
    frame: frame as BoardFrame | null,
    members: sorted(objects.filter((object) => object.type !== 'frame' && object.frameId === frame.id)),
  }));
  const loose = sorted(objects.filter((object) => object.type !== 'frame' && !(object.frameId && frameIds.has(object.frameId))));
  return [...groups, { frame: null, members: loose }];
}

/** The ids of a board in reading order, frames included before their members. */
export function readingIds(objects: readonly BoardObject[]): string[] {
  return readingOrder(objects).flatMap((group) => [...(group.frame ? [group.frame.id] : []), ...group.members.map((object) => object.id)]);
}

/** The visible text of an object, for the contents list and the clipboard. */
export function textOf(object: BoardObject): string {
  switch (object.type) {
    case 'note':
    case 'shape':
    case 'text':
      return object.text ?? '';
    case 'connector':
      return object.label ?? '';
    case 'image':
      return object.altText ?? '';
    case 'frame':
      return object.title ?? '';
    default:
      return '';
  }
}

/** A new note centred on `at`. */
export function newNote(at: BoardPoint, color: BoardPaletteColor = 'yellow', text = ''): BoardNote {
  return { id: newObjectId(), type: 'note', x: Math.round(at[0] - 100), y: Math.round(at[1] - 100), width: 200, height: 200, color, text, fontSize: 24, textAlign: 'center' };
}

/** The notes or text object plain text pastes as: one note per line up to 50 lines, else one text. */
export function pastedText(text: string, at: BoardPoint): BoardObject[] {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) return [];
  if (lines.length <= 50) {
    return lines.map((line, index) => {
      const note = newNote([at[0], at[1] + index * 220], 'yellow', line.slice(0, 5000));
      return note;
    });
  }
  const object: BoardText = {
    id: newObjectId(),
    type: 'text',
    x: Math.round(at[0]),
    y: Math.round(at[1]),
    width: 600,
    height: 400,
    text: text.replace(/\r\n?/g, '\n').slice(0, 5000),
    fontFamily: 'sans',
    fontSize: 18,
    color: 'black',
  };
  return [object];
}

/** The text of HTML, for a paste of rich text. */
export function htmlText(html: string): string {
  if (typeof DOMParser === 'undefined') return html.replace(/<[^>]*>/g, ' ');
  const document = new DOMParser().parseFromString(html, 'text/html');
  for (const block of document.querySelectorAll('p, div, li, br, h1, h2, h3, h4, h5, h6, tr')) {
    block.append('\n');
  }
  return document.body.textContent ?? '';
}

/** The MIME type a copy of board objects travels under. */
export const BOARD_CLIPBOARD_TYPE = 'application/x-rely-board';

/**
 * Objects copied from a board, given new ids and moved by `offset`: connectors between copies
 * stay attached to the copies, an end on an object left behind becomes a free point, and a
 * member whose frame was not copied leaves it.
 */
export function copiesOf(objects: readonly BoardObject[], offset: BoardPoint, newId: () => string = newObjectId): BoardObject[] {
  const ids = new Map(objects.map((object) => [object.id, newId()]));
  const move = (point: BoardPoint): BoardPoint => [point[0] + offset[0], point[1] + offset[1]];
  const endpoint = (end: BoardEndpoint, fallback: BoardPoint | undefined): BoardEndpoint => {
    if ('point' in end) return { point: move(end.point) };
    const copy = ids.get(end.objectId);
    if (copy) return { objectId: copy, ...(end.anchor ? { anchor: end.anchor } : {}) };
    return { point: move(fallback ?? [0, 0]) };
  };
  return objects.map((object) => {
    const frameId = object.frameId ? ids.get(object.frameId) : undefined;
    const base = { ...object, id: ids.get(object.id)!, frameId: frameId ?? null } as BoardObject;
    if (base.type === 'connector') {
      const points = base.points ?? [];
      return {
        ...base,
        from: endpoint(base.from, points[0]),
        to: endpoint(base.to, points[points.length - 1]),
        points: points.map(move),
      };
    }
    if (base.type === 'ink') {
      return { ...base, x: base.x + offset[0], y: base.y + offset[1], points: base.points.map(move) };
    }
    return { ...base, x: base.x + offset[0], y: base.y + offset[1] } as BoardObject;
  });
}

/** A copy of objects for the clipboard, with the images they show. */
export interface BoardClipboard {
  format: 'rely-board';
  objects: BoardObject[];
  media: { path: string; base64: string }[];
}

export function parseClipboard(text: string): BoardClipboard | null {
  try {
    const value = JSON.parse(text) as BoardClipboard;
    if (value?.format !== 'rely-board' || !Array.isArray(value.objects)) return null;
    return { format: 'rely-board', objects: value.objects, media: Array.isArray(value.media) ? value.media : [] };
  } catch {
    return null;
  }
}

/** The connectors attached to any of `ids`. */
export function connectorsOf(objects: readonly BoardObject[], ids: ReadonlySet<string>): BoardConnector[] {
  return objects.filter(
    (object): object is BoardConnector =>
      object.type === 'connector' &&
      (('objectId' in object.from && ids.has(object.from.objectId)) || ('objectId' in object.to && ids.has(object.to.objectId))),
  );
}

/** The ends of a connector as objects, for routing. */
export function connectorEnds(connector: BoardConnector, byId: ReadonlyMap<string, BoardObject>): BoardObject[] {
  const ends: BoardObject[] = [];
  for (const end of [connector.from, connector.to]) {
    if ('objectId' in end) {
      const object = byId.get(end.objectId);
      if (object) ends.push(object);
    }
  }
  return ends;
}

/** A board's objects by id. */
export function indexObjects(board: BoardJson): Map<string, BoardObject> {
  return new Map((board.objects ?? []).map((object) => [object.id, object]));
}

/** `value` within [`low`, `high`]. */
export function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** A zoom step above or below `zoom`. */
export function nextZoom(zoom: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find((step) => step > zoom + 1e-9) ?? MAX_ZOOM;
  return [...ZOOM_STEPS].reverse().find((step) => step < zoom - 1e-9) ?? MIN_ZOOM;
}

/** `m:ss` of milliseconds, rounded up to the second. */
export function formatTimer(milliseconds: number): string {
  const seconds = Math.ceil(Math.max(0, milliseconds) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

// Quick create, neighbours and search ------------------------------------------------------------

/** A direction on the board, for quick create and for walking along connectors. */
export type BoardDirection = 'up' | 'right' | 'down' | 'left';

/** A side anchor of an object: where a connection dot sits. */
export type BoardSide = 'top' | 'right' | 'bottom' | 'left';

export const BOARD_SIDES: readonly BoardSide[] = ['top', 'right', 'bottom', 'left'];

/** The side an object is left from in a direction. */
export const SIDE_OF: Readonly<Record<BoardDirection, BoardSide>> = { up: 'top', right: 'right', down: 'bottom', left: 'left' };

/** The direction a side faces. */
export const DIRECTION_OF: Readonly<Record<BoardSide, BoardDirection>> = { top: 'up', right: 'right', bottom: 'down', left: 'left' };

export const OPPOSITE_SIDE: Readonly<Record<BoardSide, BoardSide>> = { top: 'bottom', right: 'left', bottom: 'top', left: 'right' };

const VECTOR: Readonly<Record<BoardDirection, BoardPoint>> = { up: [0, -1], right: [1, 0], down: [0, 1], left: [-1, 0] };

/** The direction of an arrow key, or null for any other key. */
export function arrowDirection(key: string): BoardDirection | null {
  return key === 'ArrowUp' ? 'up' : key === 'ArrowRight' ? 'right' : key === 'ArrowDown' ? 'down' : key === 'ArrowLeft' ? 'left' : null;
}

/** The space quick create leaves between a node and the next one, in board units. */
export const QUICK_CREATE_GAP = 80;
/** How far sideways quick create steps past an object in the way, beyond the node's own size. */
export const QUICK_CREATE_STEP = 40;

/** What quick create and the connection dots work on: notes, shapes, text and images. */
export type BoardNode = Extract<BoardObject, { type: 'note' | 'shape' | 'text' | 'image' }>;

export function isNode(object: BoardObject | undefined | null): object is BoardNode {
  return !!object && (object.type === 'note' || object.type === 'shape' || object.type === 'text' || object.type === 'image');
}

/** Whether an object holds text a person types: a note, a shape or a text object. */
export function holdsText(object: BoardObject | undefined | null): object is Extract<BoardObject, { type: 'note' | 'shape' | 'text' }> {
  return !!object && (object.type === 'note' || object.type === 'shape' || object.type === 'text');
}

/** Whether an object has a text to edit in place: one it holds, a frame's title or a connector's label. */
export function editsText(object: BoardObject | undefined | null): boolean {
  return holdsText(object) || object?.type === 'frame' || object?.type === 'connector';
}

/** A copy of a node with a new id and no text: same geometry, size, colours, outline and font. */
export function blankCopy<T extends BoardNode>(source: T, newId: () => string = newObjectId): T {
  const copy = { ...source, id: newId() } as T & { frameId?: string | null; text?: string };
  delete copy.frameId;
  if (source.type !== 'image') copy.text = '';
  return copy;
}

function overlaps(first: BoardBounds, second: BoardBounds): boolean {
  return first.x < second.x + second.width && second.x < first.x + first.width && first.y < second.y + second.height && second.y < first.y + first.height;
}

/** Whether a box is clear of every object but frames and connectors (a node may sit in a frame). */
export function isFree(objects: readonly BoardObject[], box: BoardBounds, except: ReadonlySet<string> = new Set()): boolean {
  return objects.every((object) => {
    if (object.type === 'frame' || object.type === 'connector' || except.has(object.id)) return true;
    const extent = extentOf(object);
    return !extent || !overlaps(extent, box);
  });
}

/**
 * The copy of `source` quick create adds in `direction`: `gap` units away or, when an object is
 * in the way, stepped sideways by the node's size and 40 until the spot is free (five tries,
 * alternating sides); the first spot when none is free.
 */
export function placeConnectedClone<T extends BoardNode>(objects: readonly BoardObject[], source: T, direction: BoardDirection, gap: number = QUICK_CREATE_GAP, newId?: () => string): T {
  const clone = blankCopy(source, newId);
  const [vx, vy] = VECTOR[direction];
  const x = source.x + vx * (source.width + gap);
  const y = source.y + vy * (source.height + gap);
  const stepX = vy !== 0 ? source.width + QUICK_CREATE_STEP : 0;
  const stepY = vx !== 0 ? source.height + QUICK_CREATE_STEP : 0;
  for (const offset of [0, 1, -1, 2, -2]) {
    const box = { x: x + offset * stepX, y: y + offset * stepY, width: source.width, height: source.height };
    if (isFree(objects, box, new Set([source.id]))) return { ...clone, x: Math.round(box.x), y: Math.round(box.y) };
  }
  return { ...clone, x: Math.round(x), y: Math.round(y) };
}

/**
 * The object connected to `source` that lies in `direction` from it (its centre within 45° of the
 * direction), the nearest one; null when there is none.
 */
export function neighbourInDirection(objects: readonly BoardObject[], source: BoardObject, direction: BoardDirection): BoardObject | null {
  const bounds = boundsOf(source);
  if (!bounds) return null;
  const centre = centreOf(bounds);
  const byId = new Map(objects.map((object) => [object.id, object]));
  const [vx, vy] = VECTOR[direction];
  let best: BoardObject | null = null;
  let bestDistance = Infinity;
  for (const connector of connectorsOf(objects, new Set([source.id]))) {
    for (const end of [connector.from, connector.to]) {
      if (!('objectId' in end) || end.objectId === source.id) continue;
      const other = byId.get(end.objectId);
      const box = other ? boundsOf(other) : null;
      if (!other || !box) continue;
      const [ox, oy] = centreOf(box);
      const along = (ox - centre[0]) * vx + (oy - centre[1]) * vy;
      const across = Math.abs((ox - centre[0]) * vy - (oy - centre[1]) * vx);
      if (along <= 0 || across > along) continue;
      const distance = Math.hypot(ox - centre[0], oy - centre[1]);
      if (distance < bestDistance) {
        best = other;
        bestDistance = distance;
      }
    }
  }
  return best;
}

/** An emoji as a sticker: a text object of size 64 centred on `at`. */
export function newEmoji(emoji: string, at: BoardPoint): BoardText {
  return { id: newObjectId(), type: 'text', x: Math.round(at[0] - 48), y: Math.round(at[1] - 40), width: 96, height: 80, text: emoji, fontFamily: 'sans', fontSize: 64, color: 'black' };
}

/** Text folded for a search: lower case, without accents. */
export function foldForSearch(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function spelledThrough(needle: string, haystack: string): boolean {
  let at = 0;
  for (const character of haystack) {
    if (character === needle[at]) at += 1;
    if (at === needle.length) return true;
  }
  return needle.length === 0;
}

/**
 * How well `query` matches an entry named by `texts` (its label and keywords): every word of the
 * query must start one of them, start a word of one, appear in one or be spelt in order through
 * one. Null when a word matches nothing; higher is better.
 */
export function searchScore(query: string, texts: readonly string[]): number | null {
  const words = foldForSearch(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;
  const folded = texts.map(foldForSearch);
  let total = 0;
  for (const word of words) {
    let best = 0;
    for (const text of folded) {
      if (text.startsWith(word)) best = Math.max(best, 4);
      else if (text.split(/[\s\-_/]+/).some((part) => part.startsWith(word))) best = Math.max(best, 3);
      else if (text.includes(word)) best = Math.max(best, 2);
      else if (word.length > 2 && spelledThrough(word, text)) best = Math.max(best, 1);
    }
    if (best === 0) return null;
    total += best;
  }
  return total;
}
