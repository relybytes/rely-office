// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// The whiteboard editor: an infinite canvas of notes, shapes, text, connectors, freehand strokes,
// images and frames, edited alone or together through a `SharedBoard`.

import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import type { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { SharedBoard } from '../collab/board-collab.js';
import type {
  BoardAnchor,
  BoardBounds,
  BoardConnector,
  BoardEndpoint,
  BoardFrame,
  BoardInk,
  BoardJson,
  BoardMarker,
  BoardMediaFile,
  BoardNote,
  BoardObject,
  BoardPaletteColor,
  BoardPoint,
  BoardRoute,
  BoardShapeGeometry,
  BoardStroke,
} from '../model.js';
import { PoweredBy } from '../powered-by.js';
import {
  boardAnchorPoint,
  boardExtent,
  boardTextHeight,
  nearestBoardAnchor,
  normaliseBoard,
  routeBoardConnector,
  simplifyBoardStroke,
  boardStrokeBounds,
} from '../runtime/boards.js';
import { alignOffsets, distributeOffsets, scaledPatch, shiftedPatch, type BoardAlignment, type BoardDistribution, type BoardOrderStep } from './board-arrange.js';
import { BoardIcon, type BoardIconName } from './board-icons.js';
import { Icon } from '../icons.js';
import { BoardImageError, MAX_BOARD_IMAGE_BYTES, imageUrl, prepareBoardImage } from './board-images.js';
import { BoardContextMenu, type BoardMenuItem } from './board-menu.js';
import { pasteMenuItem } from '../menu/clipboard.js';
import { deleteKeyHint, isCommand, keepBrowserKeys, typesCharacter } from '../keyboard.js';
import { GRID_STEP, SNAP_THRESHOLD, snapAngle, snapEdge, snapLinesOf, snapMove, type SnapLines } from './board-snap.js';
import { GeometryIcon, QuickInsertPalette, SHAPE_DRAG_TYPE, ShapeMenu, type InsertEntry } from './board-insert.js';
import {
  BOARD_CLIPBOARD_TYPE,
  BOARD_PALETTE,
  BOARD_SIDES,
  DIRECTION_OF,
  OPPOSITE_SIDE,
  SIDE_OF,
  arrowDirection,
  editsText,
  holdsText,
  isNode,
  neighbourInDirection,
  newEmoji,
  placeConnectedClone,
  type BoardDirection,
  type BoardNode,
  type BoardSide,
  CANVAS_COLOR,
  CONNECTOR_HIT_REACH,
  FRAME_EDGE_REACH,
  MAX_ZOOM,
  MIN_ZOOM,
  NOTE_COLORS,
  PALETTE_COLORS,
  SELECTION_COLOR,
  SHAPE_GEOMETRIES,
  boundsOf,
  centreOf,
  clamp,
  connectTargetAt,
  connectorEnds,
  connectorsOf,
  copiesOf,
  extentOf,
  frameAt,
  htmlText,
  isBoxed,
  newNote,
  newObjectId,
  nextZoom,
  objectAt,
  objectsInside,
  parseClipboard,
  pastedText,
  readingIds,
  readingOrder,
  reversed,
  rotates,
  rotationOf,
  routeMiddle,
  routePolyline,
  textOf,
  turn,
  unionOf,
  type BoardClipboard,
} from './board-model.js';
import { BoardObjectView, textLayout } from './board-view.js';
import { BOARD_EMOJI, ENGLISH_WHITEBOARD_EDITOR_LABELS, ITALIAN_WHITEBOARD_EDITOR_LABELS, type BoardEmojiName, type BoardReaction, type WhiteboardEditorLabels } from './labels.js';
import { REACTION_EMOJI, ReactionPicker, TimerControl, VotePanel } from './workshop.js';

/** The tools of the toolbar. */
export type WhiteboardTool = 'select' | 'hand' | 'note' | 'shape' | 'text' | 'connector' | 'pen' | 'eraser' | 'image' | 'frame';

const TOOL_KEYS: Record<string, WhiteboardTool> = {
  v: 'select',
  h: 'hand',
  n: 'note',
  s: 'shape',
  t: 'text',
  c: 'connector',
  p: 'pen',
  e: 'eraser',
  i: 'image',
  f: 'frame',
};

/** Keys that choose the shape tool with a geometry of their own. */
const GEOMETRY_KEYS: Record<string, BoardShapeGeometry> = { r: 'rectangle', o: 'ellipse' };

/** The tools a lock keeps after each object; the others stay on anyway. */
const CREATION_TOOLS: readonly WhiteboardTool[] = ['note', 'shape', 'text', 'frame'];

/** The icon of each tool; the shape tool shows its current geometry instead. */
const TOOL_ICONS: Record<Exclude<WhiteboardTool, 'shape'>, BoardIconName> = {
  select: 'select',
  hand: 'hand',
  note: 'note',
  text: 'text',
  connector: 'connector',
  pen: 'pen',
  eraser: 'eraser',
  image: 'image',
  frame: 'frame',
};

/** The colour of the snapping guides: apart from the selection's blue, at 3:1 on the canvas. */
const GUIDE_COLOR = '#D6246E';

/** How long a finger rests without moving before the context menu opens. */
const LONG_PRESS_MS = 500;
/** How far outside a selection the floating toolbar stays: clear of its dots and rotation handle, in pixels. */
const TOOLBAR_GAP = 48;
/** The widths a freehand stroke can take, within the format's 1 to 32. */
const INK_WIDTHS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32];

/** The preferences a viewer keeps on this device: hints, snapping to the grid, keyboard options. */
interface ViewerPreferences {
  hideHints?: boolean;
  snapToGrid?: boolean;
  singleKeyShortcuts?: boolean;
  connectorsInTabOrder?: boolean;
}

const PREFERENCES_KEY = 'rely-board-preferences';

/** The viewer's preferences; none when the browser keeps no storage for the page. */
function readPreferences(): ViewerPreferences {
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(PREFERENCES_KEY) ?? '{}') as ViewerPreferences;
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

function writePreferences(preferences: ViewerPreferences): void {
  try {
    globalThis.localStorage?.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
  } catch {
    // A private window or blocked storage: the choice lasts for this page only.
  }
}

/** Whether an event comes from a field, a menu or a dialog of the editor, which handle their own keys and clipboard. */
function insideControls(target: EventTarget | null): boolean {
  return Boolean((target as Element | null)?.closest?.('input, textarea, select, [contenteditable="true"], [role="menu"], [role="dialog"]'));
}

/** How long a reaction shows at its sender's pointer. */
const REACTION_MS = 3000;
/** Below this width a board opens to view, not to edit. */
const PHONE_WIDTH = 768;
const MAX_OBJECTS = 1000;

/** What a board shares with the room beyond its content: the pointer, the selection, a reaction. */
interface BoardPresence {
  pointer?: BoardPoint | null;
  selection?: string[];
  reaction?: { kind: BoardReaction; at: number; point: BoardPoint } | null;
}

export interface WhiteboardCollaboration {
  /** The shared board of the session's document. */
  shared: SharedBoard;
  /** The session's presence: pointers, selections and reactions travel there. */
  awareness?: Awareness;
  /** Who this page votes as: the session key, kept across reconnections. */
  voter?: string;
  /** The server's clock less this computer's, in milliseconds, for the timer. */
  serverOffset?: number;
}

export interface WhiteboardEditorProps {
  /** The board to open alone (no collaboration): what `readBoard` gave. */
  board?: { board: BoardJson; media?: BoardMediaFile[] };
  /** Edit together: the board comes from the room. */
  collaboration?: WhiteboardCollaboration;
  /** False shows the board without letting it change. */
  editable?: boolean;
  /** Whether this person votes and runs the timer; writers by default. */
  canVote?: boolean;
  /** The vote, the timer and reactions; on when editing together. */
  workshop?: boolean;
  /** `view` opens to read on any screen; `auto` (default) does so below 768 pixels of width. */
  viewMode?: 'auto' | 'edit' | 'view';
  labels?: WhiteboardEditorLabels;
  /** Called after every change with the board as it is now. */
  onChange?: (board: BoardJson) => void;
  onSelectionChange?: (ids: string[]) => void;
  /**
   * The host's own buttons at the end of the toolbar: export, save a version, Rely. They live in
   * the editor's element, so they stay at hand when the host puts `element()` in full screen.
   */
  toolbarEnd?: ReactNode;
  /** False hides the "Powered by RelyBytes S.r.l." line, which needs RelyBytes S.r.l.'s written permission. */
  poweredBy?: boolean;
  className?: string;
  /**
   * False turns off every shortcut of a single character (tools, Q, L, ?, + and -), for people
   * whose assistive technology types characters; shortcuts with Ctrl, Alt or Shift stay. True by
   * default.
   */
  singleKeyShortcuts?: boolean;
  /** The host's own entries of the quick insert palette (Ctrl+/), after the built-in ones. */
  insertItems?: readonly WhiteboardInsertItem[];
  /**
   * A drop on the canvas, before the editor looks at it: true claims it (the editor does nothing
   * more), so a host can take its own rows, such as files from its drive.
   */
  onExternalDrop?: (event: ReactDragEvent<HTMLElement>, at: BoardPoint) => boolean;
  /**
   * Called on Ctrl+S (Cmd+S on a Mac) anywhere in the editor, for the host to save or keep a
   * version. The browser's "Save page as" never opens from the editor, with or without it.
   */
  onSaveShortcut?: () => void;
}

/** What an entry of the host in the quick insert palette gets when it runs. */
export interface WhiteboardInsertContext {
  /** Where to insert: the pointer, else next to the selection, else the middle of the view. */
  at: BoardPoint;
  handle: WhiteboardEditorHandle;
}

/** An entry the host adds to the quick insert palette. */
export interface WhiteboardInsertItem {
  id: string;
  label: string;
  /** Other words the entry is found by, in any language. */
  keywords?: readonly string[];
  icon?: ReactNode;
  run: (context: WhiteboardInsertContext) => void;
}

/** Why an insertion added nothing. */
export type WhiteboardInsertRefusal = 'readOnly' | 'objectLimit' | 'imageLimit' | 'svg' | 'imageType' | 'unreadable' | 'invalid';

/** The objects an insertion added, by id, or why it added nothing. */
export type WhiteboardInsertResult = { ok: true; ids: string[] } | { ok: false; reason: WhiteboardInsertRefusal };

export interface WhiteboardInsertOptions {
  /** Where the middle of what is inserted goes; by default the pointer, next to the selection or the middle of the view. */
  at?: BoardPoint;
  /** Select what was inserted (true by default). */
  select?: boolean;
}

export interface WhiteboardEditorHandle {
  /** The board as it is now. */
  board(): BoardJson;
  /** The images the board holds, for `writeBoard`. */
  media(): BoardMediaFile[];
  selection(): string[];
  /** The frame selected alone, for an export of it. */
  selectedFrame(): BoardFrame | null;
  fitView(): void;
  /** Zoom so the selection fills the view (Shift+2); nothing when nothing is selected. */
  zoomToSelection(): void;
  /**
   * Add an image (PNG, JPEG, GIF or WebP bytes) as one step of the undo, within the board's limits;
   * a refusal also shows the editor's notice.
   */
  insertImage(bytes: Uint8Array, options?: WhiteboardInsertOptions & { altText?: string }): Promise<WhiteboardInsertResult>;
  /**
   * Add objects as one step of the undo, with new ids, placed by the middle of their box:
   * connectors between them stay attached, and what does not hold as a board is dropped.
   */
  insertObjects(objects: readonly BoardObject[], options?: WhiteboardInsertOptions): WhiteboardInsertResult;
  /** The board point in the middle of the view. */
  viewportCenter(): BoardPoint;
  /** The board point under the pointer; null when the pointer is not over the board. */
  pointer(): BoardPoint | null;
  /** Open the quick insert palette (Ctrl+/). */
  openQuickInsert(): void;
  /**
   * The editor's outermost element: the element to put in full screen, so the toolbar, with the
   * host's `toolbarEnd` buttons, and the editor's menus and dialogs come along, and the element
   * a host portals its own panels into while the editor is in full screen.
   */
  element(): HTMLElement | null;
  /** Align the selection by an edge or a centre of the box around it, as one step. */
  align(alignment: BoardAlignment): void;
  /** Spread three or more selected objects evenly, as one step. */
  distribute(distribution: BoardDistribution): void;
  /** Move the selection through the drawing order, as one step. */
  reorder(step: BoardOrderStep): void;
  /** The shared board the editor works on. */
  shared: SharedBoard;
}

interface Camera {
  x: number;
  y: number;
  zoom: number;
}

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
const HANDLES: Record<Handle, [number, number]> = {
  nw: [-1, -1],
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
};

type Drag =
  | { kind: 'pan'; start: [number, number]; camera: Camera }
  // `duplicate`: Alt was held at the press, so the first movement copies what is moved and moves the copy.
  | { kind: 'move'; start: BoardPoint; originals: Map<string, BoardObject>; moved: boolean; duplicate?: boolean }
  // Several objects resized together by the box around them.
  | { kind: 'groupResize'; handle: Handle; originals: Map<string, BoardObject>; box: BoardBounds; start: BoardPoint }
  // A press on a connection dot: a click adds the next object, a drag becomes a connector.
  | { kind: 'dot'; fromId: string; side: BoardSide; start: BoardPoint }
  | { kind: 'marquee'; start: BoardPoint; current: BoardPoint; additive: boolean }
  | { kind: 'resize'; id: string; handle: Handle; original: BoardObject }
  | { kind: 'rotate'; id: string; original: BoardObject }
  | { kind: 'create'; tool: 'note' | 'shape' | 'text' | 'frame'; start: BoardPoint; current: BoardPoint }
  // `armed`: a click (not a drag) started the connector; the next click ends it. `dot`: it was
  // dragged out of a connection dot, so a drop on empty space adds a copy of the object there.
  | { kind: 'connector'; start: BoardPoint; from: BoardEndpoint; current: BoardPoint; armed: boolean; keys: EndKeys; dot?: boolean }
  | { kind: 'endpoint'; id: string; end: 'from' | 'to'; start: BoardPoint; current: BoardPoint; keys: EndKeys }
  | { kind: 'ink'; points: BoardPoint[] }
  | { kind: 'erase' };

/** The keys held while a connector end moves: Ctrl (or Cmd) leaves it free, Alt fixes the side. */
interface EndKeys {
  free: boolean;
  side: boolean;
}

function keysOf(event: { ctrlKey: boolean; metaKey: boolean; altKey: boolean }): EndKeys {
  return { free: event.ctrlKey || event.metaKey, side: event.altKey };
}

/** The keys held while an object moves, is resized or turns: Alt stops snapping, Shift keeps proportions and steps the angle. */
interface DragKeys {
  alt: boolean;
  shift: boolean;
}

function dragKeysOf(event: { altKey: boolean; shiftKey: boolean }): DragKeys {
  return { alt: event.altKey, shift: event.shiftKey };
}

/** How far outside an object's edge its connection dots sit, and their radius, in screen pixels. */
const DOT_OFFSET = 14;
const DOT_RADIUS = 5;
/** Over a target, a connector end within this many screen pixels of a side snaps to it. */
const SNAP_REACH = 12;
/** The connection dots of an object smaller than this on screen are hidden. */
const DOT_MIN_SIZE = 40;
/** How long the pointer rests on an object before its connection dots show. */
const DOT_DWELL_MS = 400;
/** A new shape's fill: light, so it is readable and takes a press anywhere inside. */
const SHAPE_FILL: BoardPaletteColor = 'gray';

/** Where a side anchor of an object lies; the middle of its box's side when the runtime is not there. */
function anchorPoint(object: BoardObject, side: BoardSide): BoardPoint {
  try {
    const point = boardAnchorPoint(object, side);
    if (point) return point;
  } catch {
    // Computed below.
  }
  const bounds = boundsOf(object)!;
  const centre = centreOf(bounds);
  const local: BoardPoint =
    side === 'top' ? [centre[0], bounds.y] : side === 'bottom' ? [centre[0], bounds.y + bounds.height] : side === 'left' ? [bounds.x, centre[1]] : [bounds.x + bounds.width, centre[1]];
  return turn(local, centre, rotationOf(object));
}

/** Where a connection dot of an object is drawn: `offset` units outside its side, turned with it. */
function dotPoint(object: BoardObject, side: BoardSide, offset: number): BoardPoint {
  const bounds = boundsOf(object)!;
  const centre = centreOf(bounds);
  const [dx, dy] = side === 'top' ? [0, -1] : side === 'bottom' ? [0, 1] : side === 'left' ? [-1, 0] : [1, 0];
  const normal = turn([centre[0] + dx, centre[1] + dy], centre, rotationOf(object));
  const anchor = anchorPoint(object, side);
  return [anchor[0] + (normal[0] - centre[0]) * offset, anchor[1] + (normal[1] - centre[1]) * offset];
}

/** Whether an object shows connection dots at `zoom`: a node at least 40 pixels on screen. */
function showsDots(object: BoardObject | undefined, zoom: number): object is BoardNode {
  return isNode(object) && Math.min(object.width, object.height) * zoom >= DOT_MIN_SIZE;
}

/** The four connection dots of an object, in the overlay layer. */
const ConnectionDots = memo(function ConnectionDots({ object, zoom, coarse, labels }: Readonly<{ object: BoardNode; zoom: number; coarse: boolean; labels: WhiteboardEditorLabels }>) {
  return (
    <g className="rely-board-dots">
      {BOARD_SIDES.map((side) => {
        const [x, y] = dotPoint(object, side, DOT_OFFSET / zoom);
        return (
          <g key={side}>
            {coarse && <circle data-dot={side} data-dot-object={object.id} className="rely-board-hit-target" cx={x} cy={y} r={10 / zoom} fill="transparent" />}
            <circle data-dot={side} data-dot-object={object.id} className="rely-board-dot" cx={x} cy={y} r={DOT_RADIUS / zoom} fill="#FFFFFF" stroke={SELECTION_COLOR} strokeWidth={1.5 / zoom}>
              <title>{labels.connectionDot(labels.sides[side])}</title>
            </circle>
          </g>
        );
      })}
    </g>
  );
});

function newShared(initial: WhiteboardEditorProps['board']): SharedBoard {
  const shared = new SharedBoard(new Y.Doc());
  shared.seed(initial?.board ?? { formatVersion: '1.0' }, initial?.media ?? []);
  return shared;
}

/** The ids of objects that belong to no frame and could join one: not frames, not connectors. */
function looseIds(objects: readonly BoardObject[]): string[] {
  return objects.filter((object) => !object.frameId && object.type !== 'frame' && object.type !== 'connector').map((object) => object.id);
}

function laterMinor(version: string): boolean {
  const [major, minor] = version.split('.').map(Number);
  return major === 1 && (minor ?? 0) > 0;
}

function anchorOf(object: BoardObject, point: BoardPoint): BoardAnchor {
  try {
    return nearestBoardAnchor(object, point);
  } catch {
    return 'center';
  }
}

/** A connector's route from the objects of `byId`; its stored points when it cannot be routed. */
function routed(connector: BoardConnector, byId: ReadonlyMap<string, BoardObject>): BoardPoint[] {
  try {
    return routeBoardConnector(connector, connectorEnds(connector, byId)) ?? connector.points ?? [];
  } catch {
    return connector.points ?? [];
  }
}

/** What a new connector looks like: the last route, outline and arrows chosen in the properties. */
interface ConnectorStyle {
  route: BoardRoute;
  stroke?: BoardStroke;
  startMarker: BoardMarker;
  endMarker: BoardMarker;
}

const DEFAULT_CONNECTOR_STYLE: ConnectorStyle = { route: 'elbow', startMarker: 'none', endMarker: 'arrow' };

/** The routes in the order the C key goes through them. */
const ROUTES: readonly BoardRoute[] = ['elbow', 'straight', 'curved'];

const ROUTE_ICONS: Record<BoardRoute, string> = {
  straight: 'M3 13 L13 3',
  elbow: 'M3 13 L3 8 L13 8 L13 3',
  curved: 'M3 13 C3 5 13 11 13 3',
};

/**
 * Whether a key press types one of `chars`; else, on a layout whose key at that place types no
 * ASCII character (Cyrillic, Greek, a dead key), whether it is the key at `code`. A key that types
 * an ASCII character of its own is never taken by its place: on the Italian layout the `Slash` key
 * types "-" and `BracketRight` types "+", and Ctrl with those zooms the page.
 */
function keyIs(event: { key: string; code?: string }, chars: readonly string[], code: string): boolean {
  if (chars.includes(event.key)) return true;
  return event.code === code && !/^[\x20-\x7e]$/.test(event.key);
}

/** Two presses within this many milliseconds make a double click, at most, on any system. */
const DOUBLE_CLICK_MS = 500;

/** Whether `object` is a text object holding nothing but blanks. */
function isEmptyText(object: BoardObject | undefined): boolean {
  return object?.type === 'text' && !(object.text ?? '').trim();
}

/** A press moving less than this, in screen pixels (board units times the zoom), is a click. */
const CLICK_DISTANCE = 6;

/**
 * The object under the pointer, kept out of React state: a change draws the hover outline alone,
 * never the board, so it stays cheap on a board of a thousand objects.
 */
class HoverState {
  private id: string | null = null;
  private readonly listeners = new Set<() => void>();

  readonly get = (): string | null => this.id;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  set(id: string | null): void {
    if (id === this.id) return;
    this.id = id;
    this.listeners.forEach((listener) => listener());
  }
}

/** The outline of the object under the pointer, in a layer of its own. */
const HoverOutline = memo(function HoverOutline({
  hover,
  byId,
  zoom,
  selection,
}: Readonly<{ hover: HoverState; byId: ReadonlyMap<string, BoardObject>; zoom: number; selection: readonly string[] }>) {
  const id = useSyncExternalStore(hover.subscribe, hover.get, hover.get);
  const object = id ? byId.get(id) : undefined;
  if (!object || selection.includes(object.id)) return null;
  const width = 1.5 / zoom;
  if (object.type === 'connector') {
    const points = routePolyline(object);
    if (points.length < 2) return null;
    return (
      <polyline
        className="rely-board-hover"
        points={points.map((point) => `${point[0]},${point[1]}`).join(' ')}
        fill="none"
        stroke={SELECTION_COLOR}
        strokeWidth={Math.max(width, (object.stroke?.width ?? 2) + 2 / zoom)}
        strokeOpacity={0.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        pointerEvents="none"
      />
    );
  }
  const extent = extentOf(object);
  if (!extent) return null;
  const rotation = rotationOf(object);
  const box = rotation !== 0 ? boundsOf(object)! : extent;
  const gap = 2 / zoom;
  return (
    <rect
      className="rely-board-hover"
      x={box.x - gap}
      y={box.y - gap}
      width={box.width + 2 * gap}
      height={box.height + 2 * gap}
      transform={rotation !== 0 ? `rotate(${rotation} ${box.x + box.width / 2} ${box.y + box.height / 2})` : undefined}
      fill="none"
      stroke={SELECTION_COLOR}
      strokeWidth={width}
      pointerEvents="none"
    />
  );
});

/** The dots of the object the pointer rested on, in a layer of its own like the hover outline. */
const DwellDots = memo(function DwellDots({
  dwell,
  byId,
  zoom,
  coarse,
  labels,
  selection,
}: Readonly<{ dwell: HoverState; byId: ReadonlyMap<string, BoardObject>; zoom: number; coarse: boolean; labels: WhiteboardEditorLabels; selection: readonly string[] }>) {
  const id = useSyncExternalStore(dwell.subscribe, dwell.get, dwell.get);
  const object = id ? byId.get(id) : undefined;
  if (!showsDots(object, zoom) || selection.includes(object.id)) return null;
  return <ConnectionDots object={object} zoom={zoom} coarse={coarse} labels={labels} />;
});

/** A small padlock, open or shut, for the tool lock. */
function LockIcon({ shut }: Readonly<{ shut: boolean }>) {
  return (
    <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
      <rect x={3} y={7} width={10} height={7} rx={1.5} />
      <path d={shut ? 'M5 7 V5 a3 3 0 0 1 6 0 V7' : 'M5 7 V5 a3 3 0 0 1 5.8 -1'} />
    </svg>
  );
}

/** Whether the main pointer is a finger: handles then get a larger invisible target. */
function coarsePointer(): boolean {
  try {
    return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/**
 * The whiteboard editor. Alone it edits a board of its own; given a `collaboration` it edits the
 * room's, shows the others' pointers and selections, and offers the vote, the timer and reactions.
 */
export const WhiteboardEditor = forwardRef<WhiteboardEditorHandle, WhiteboardEditorProps>(function WhiteboardEditor(props, ref) {
  const labels = props.labels ?? ITALIAN_WHITEBOARD_EDITOR_LABELS;
  const local = useRef<SharedBoard | null>(null);
  if (!props.collaboration && !local.current) local.current = newShared(props.board);
  const shared = props.collaboration?.shared ?? local.current!;
  const awareness = props.collaboration?.awareness;
  const voter = props.collaboration?.voter ?? 'local';
  const serverOffset = props.collaboration?.serverOffset ?? 0;
  const now = useCallback(() => Date.now() + serverOffset, [serverOffset]);

  const [revision, setRevision] = useState(0);
  useEffect(() => shared.observe(() => setRevision((value) => value + 1)), [shared]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the revision is what changes the board
  const board = useMemo(() => shared.read(), [shared, revision]);
  const objects = board.objects ?? [];
  const byId = useMemo(() => new Map(objects.map((object) => [object.id, object])), [objects]);

  const rootRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [size, setSize] = useState({ width: 1024, height: 640, measured: false });
  const [camera, setCamera] = useState<Camera>({ x: -40, y: -40, zoom: 1 });
  const [tool, setTool] = useState<WhiteboardTool>('select');
  const [geometry, setGeometry] = useState<BoardShapeGeometry>('rectangle');
  const [penColor, setPenColor] = useState<BoardPaletteColor>('black');
  const [selection, setSelection] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [drag, setDragState] = useState<Drag | null>(null);
  // Pointer events can come faster than renders: the handlers read the drag from here.
  const dragRef = useRef<Drag | null>(null);
  const setDrag = useCallback((next: Drag | null) => {
    dragRef.current = next;
    setDragState(next);
  }, []);
  // A move, resize or rotation holds its undo step open until it ends; however the drag ends
  // (a pointer up, Escape, a long press, a refused copy), the step is closed here.
  useEffect(() => {
    if (drag === null) shared.stopCapturing();
  }, [drag, shared]);
  const [notice, setNotice] = useState<string | null>(null);
  const [panel, setPanel] = useState<'contents' | 'vote' | 'timer' | null>(null);
  const [shortcuts, setShortcuts] = useState(false);
  const [frameDelete, setFrameDelete] = useState<{ ids: string[]; members: string[] } | null>(null);
  const [shownText, setShownText] = useState<string | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [connectorStyle, setConnectorStyle] = useState<ConnectorStyle>(DEFAULT_CONNECTOR_STYLE);
  // The tool lock (Q): a creation tool stays on after each object.
  const [locked, setLocked] = useState(false);
  const [shapeMenu, setShapeMenu] = useState(false);
  // The quick insert palette: where it inserts, and whether it shows the emoji.
  const [palette, setPalette] = useState<{ at: BoardPoint; emoji: boolean } | null>(null);
  const [recentInserts, setRecentInserts] = useState<string[]>([]);
  const [dropping, setDropping] = useState(false);
  // Where the pointer is over the board, on the screen: pastes and the palette insert there. It is
  // kept in screen coordinates, so a scroll or a zoom under a still pointer moves the point with
  // the view, and it is forgotten when the pointer leaves the board or the window loses focus.
  const lastClient = useRef<[number, number] | null>(null);
  // The last copy this editor made and the text it put on the system clipboard with it: the context
  // menu's Paste, which cannot read the board's own data type there, uses it while that text is
  // still what the system clipboard holds.
  const lastCopy = useRef<{ copy: BoardClipboard; text: string } | null>(null);
  // A Ctrl+C or Ctrl+X whose copy or cut event has not come yet (Safari may not send one).
  const pendingCopy = useRef<'copy' | 'cut' | null>(null);
  // Where an image chosen from the palette goes once its file is picked.
  const pendingImageAt = useRef<BoardPoint | null>(null);
  // The object whose connection dots show after the pointer rested on it, and the timer for it.
  const dwell = useRef(new HoverState()).current;
  const dwellTimer = useRef<{ id: string; timeout: ReturnType<typeof setTimeout> } | null>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  // What this viewer chose on this device; the props give the starting choice.
  const [preferences, setPreferences] = useState<ViewerPreferences>(readPreferences);
  const prefer = (patch: ViewerPreferences) =>
    setPreferences((current) => {
      const next = { ...current, ...patch };
      writePreferences(next);
      return next;
    });
  const singleKeys = preferences.singleKeyShortcuts ?? props.singleKeyShortcuts !== false;
  const tabConnectors = preferences.connectorsInTabOrder ?? true;
  const snapGrid = preferences.snapToGrid ?? false;
  // The guides a moved or resized object lines up with, drawn while it is dragged.
  const [guides, setGuides] = useState<SnapLines | null>(null);
  // The lines a drag snaps to, gathered from the view once at its first movement.
  const snapLines = useRef<SnapLines | null>(null);
  // The context menu: where it shows on the stage, and the board point it acts at.
  const [menu, setMenu] = useState<{ x: number; y: number; at: BoardPoint; onObject: boolean } | null>(null);
  const rightClickDropped = useRef(false);
  // When and where the last press on a connection dot was: the second press of a double click
  // there, and the double click itself, belong to that click and do nothing more.
  const dotPress = useRef<{ time: number; client: [number, number] } | null>(null);
  const longPress = useRef<{ timeout: ReturnType<typeof setTimeout>; client: [number, number] } | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const shapeCaretRef = useRef<HTMLButtonElement>(null);
  const [toolbarSize, setToolbarSize] = useState({ width: 0, height: 0 });
  // Asks the floating toolbar to put the focus in its alternative text field.
  const [altFocus, setAltFocus] = useState(0);
  // A text object being typed that holds nothing yet: it reaches the board with its first character.
  const [draft, setDraft] = useState<BoardObject | null>(null);
  // What reaches the board with the draft's first character: the arrow of a quick create from a text.
  const [draftWith, setDraftWith] = useState<BoardObject[]>([]);
  // Texts removed because their editing ended empty: an undo that brings one back empty goes one
  // step further, to the text it had.
  const emptiedTexts = useRef(new Set<string>());
  // The height a text object was dragged to: its box grows with the text but never below it.
  const minHeights = useRef(new Map<string, number>());
  const hover = useRef(new HoverState()).current;
  const coarse = useMemo(coarsePointer, []);
  const [, setPresenceRevision] = useState(0);
  const pointers = useRef(new Map<number, [number, number]>());
  const pinch = useRef<{ distance: number; centre: [number, number]; camera: Camera } | null>(null);

  const newer = laterMinor(board.formatVersion);
  const phone = props.viewMode === 'view' || (props.viewMode !== 'edit' && size.width < PHONE_WIDTH);
  const canEdit = props.editable !== false && !newer && !phone;
  const canVote = (props.canVote ?? props.editable !== false) && !newer;
  const workshop = props.workshop ?? Boolean(props.collaboration);
  const running = workshop ? shared.runningVote() : null;
  const selected = selection.map((id) => byId.get(id)).filter((object): object is BoardObject => object !== undefined);
  const selectedFrame = selected.length === 1 && selected[0]!.type === 'frame' ? (selected[0] as BoardFrame) : null;

  // The board as it was opened is not a change: only a later board is reported.
  const reportedBoard = useRef(board);
  useEffect(() => {
    if (reportedBoard.current === board) return;
    reportedBoard.current = board;
    props.onChange?.(board);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new board is news
  }, [board]);
  useEffect(() => {
    props.onSelectionChange?.(selection);
    awareness?.setLocalStateField('board', { ...(awareness.getLocalState()?.board as BoardPresence | undefined), selection });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new selection is news
  }, [selection]);
  useEffect(() => {
    // A selected object another person removed leaves the selection.
    setSelection((current) => (current.every((id) => byId.has(id)) ? current : current.filter((id) => byId.has(id))));
    if (editing && !byId.has(editing) && draft?.id !== editing) setEditing(null);
  }, [byId, draft, editing]);

  useEffect(() => {
    const element = stageRef.current;
    if (!element) return undefined;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0) setSize({ width: rect.width, height: Math.max(200, rect.height), measured: true });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!awareness) return undefined;
    const changed = () => setPresenceRevision((value) => value + 1);
    awareness.on('change', changed);
    const interval = setInterval(changed, 1000);
    return () => {
      awareness.off('change', changed);
      clearInterval(interval);
    };
  }, [awareness]);

  useEffect(() => {
    if (!notice) return undefined;
    const timeout = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timeout);
  }, [notice]);

  // Images: one blob address per member, revoked when it goes.
  const urls = useRef(new Map<string, string>());
  // Bumped when an unmount revoked the addresses and the editor mounts again (React StrictMode
  // replays the effects), so the memo makes new ones instead of handing out revoked ones.
  const [urlEpoch, setUrlEpoch] = useState(0);
  const urlsRevoked = useRef(false);
  const imageUrls = useMemo(() => {
    const wanted = new Set(objects.filter((object) => object.type === 'image').map((object) => (object as { media: string }).media));
    for (const [path, url] of urls.current) {
      if (!wanted.has(path)) {
        URL.revokeObjectURL?.(url);
        urls.current.delete(path);
      }
    }
    for (const path of wanted) {
      if (urls.current.has(path)) continue;
      const bytes = shared.mediaBytes(path);
      if (bytes && typeof URL.createObjectURL === 'function') urls.current.set(path, imageUrl(path, bytes));
    }
    return new Map(urls.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- urlEpoch only asks for new addresses
  }, [objects, shared, urlEpoch]);
  useEffect(() => {
    if (urlsRevoked.current) {
      urlsRevoked.current = false;
      setUrlEpoch((epoch) => epoch + 1);
    }
    const made = urls.current;
    return () => {
      made.forEach((url) => URL.revokeObjectURL?.(url));
      made.clear();
      urlsRevoked.current = true;
    };
  }, []);

  const toBoard = useCallback(
    (clientX: number, clientY: number): BoardPoint => {
      const rect = svgRef.current?.getBoundingClientRect();
      return [(clientX - (rect?.left ?? 0)) / camera.zoom + camera.x, (clientY - (rect?.top ?? 0)) / camera.zoom + camera.y];
    },
    [camera],
  );

  /** The board point under the pointer; null when the pointer is not over the board. */
  const pointerPoint = (): BoardPoint | null => (lastClient.current ? toBoard(lastClient.current[0], lastClient.current[1]) : null);

  /** Zoom and scroll so `extent` fills the view, 40 pixels inside its edges. */
  const fitBox = useCallback(
    (extent: BoardBounds) => {
      const zoom = clamp(Math.min((size.width - 80) / Math.max(1, extent.width), (size.height - 80) / Math.max(1, extent.height)), MIN_ZOOM, MAX_ZOOM);
      setCamera({ x: extent.x + extent.width / 2 - size.width / 2 / zoom, y: extent.y + extent.height / 2 - size.height / 2 / zoom, zoom });
    },
    [size],
  );

  const fitView = useCallback(() => {
    let extent: BoardBounds | null = null;
    try {
      extent = boardExtent(board);
    } catch {
      extent = unionOf(objects.map(extentOf).filter((box): box is BoardBounds => box !== null));
    }
    if (!extent) {
      setCamera({ x: -size.width / 2, y: -size.height / 2, zoom: 1 });
      return;
    }
    fitBox(extent);
  }, [board, fitBox, objects, size]);

  const selectionExtent = (ids: readonly string[]): BoardBounds | null =>
    unionOf(ids.map((id) => byId.get(id)).filter((object): object is BoardObject => object !== undefined).map(extentOf).filter((box): box is BoardBounds => box !== null));

  const zoomToSelection = () => {
    const extent = selectionExtent(selection);
    if (extent) fitBox(extent);
  };

  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !size.measured) return;
    fitted.current = true;
    fitView();
  }, [fitView, size]);

  const zoomAt = useCallback((zoom: number, at?: [number, number]) => {
    setCamera((current) => {
      const next = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
      const [sx, sy] = at ?? [size.width / 2, size.height / 2];
      const bx = sx / current.zoom + current.x;
      const by = sy / current.zoom + current.y;
      return { zoom: next, x: bx - sx / next, y: by - sy / next };
    });
  }, [size]);

  const bringIntoView = useCallback(
    (object: BoardObject) => {
      const extent = extentOf(object);
      if (!extent) return;
      setCamera((current) => {
        const visible = { x: current.x, y: current.y, width: size.width / current.zoom, height: size.height / current.zoom };
        if (extent.x >= visible.x && extent.y >= visible.y && extent.x + extent.width <= visible.x + visible.width && extent.y + extent.height <= visible.y + visible.height) return current;
        return { ...current, x: extent.x + extent.width / 2 - visible.width / 2, y: extent.y + extent.height / 2 - visible.height / 2 };
      });
    },
    [size],
  );

  /** Add objects, refusing past the limit; selects them. */
  const add = useCallback(
    (added: BoardObject[], select = true, alongside?: () => void): boolean => {
      // The limit is checked against the room as it is now, not as this render saw it: images
      // dropped together, or inserted by the host one after another, each count the ones before.
      if ((shared.read().objects ?? []).length + added.length > MAX_OBJECTS) {
        setNotice(labels.objectLimit);
        return false;
      }
      // One step of the undo and one change for the peers, whatever goes with the objects.
      shared.stopCapturing();
      shared.transact(() => {
        shared.addObjects(added);
        alongside?.();
      });
      shared.stopCapturing();
      if (select) setSelection(added.map((object) => object.id));
      return true;
    },
    [labels, shared],
  );

  /** Patches for objects moved to their new places, with the connectors on them routed again. */
  const withRoutes = useCallback(
    (patches: Map<string, Partial<BoardObject>>): { id: string; patch: Record<string, unknown> }[] => {
      const next = new Map(byId);
      for (const [id, patch] of patches) {
        const object = next.get(id);
        if (object) next.set(id, { ...object, ...patch } as BoardObject);
      }
      for (const connector of connectorsOf([...next.values()], new Set(patches.keys()))) {
        const current = next.get(connector.id) as BoardConnector;
        const points = routed(current, next);
        patches.set(connector.id, { ...(patches.get(connector.id) ?? {}), points } as Partial<BoardObject>);
      }
      return [...patches].map(([id, patch]) => ({ id, patch: patch as Record<string, unknown> }));
    },
    [byId],
  );

  const moveBy = useCallback(
    (originals: Map<string, BoardObject>, dx: number, dy: number) => {
      const patches = new Map<string, Partial<BoardObject>>();
      // An end bound to an object that stays behind lets go where the line now ends.
      for (const original of originals.values()) patches.set(original.id, shiftedPatch(original, dx, dy, (id) => originals.has(id)));
      shared.updateObjects(withRoutes(patches));
    },
    [shared, withRoutes],
  );

  /** What a move of the selection carries: a frame's members come with it. */
  const moveSet = useCallback(
    (ids: readonly string[]): Map<string, BoardObject> => {
      const set = new Map<string, BoardObject>();
      for (const id of ids) {
        const object = byId.get(id);
        if (!object) continue;
        set.set(id, object);
        if (object.type === 'frame') {
          for (const member of objects) if (member.frameId === id) set.set(member.id, member);
        }
      }
      return set;
    },
    [byId, objects],
  );

  /** Objects with the members of the frames among them, in board order: what a copy carries. */
  const withMembers = useCallback(
    (chosen: readonly BoardObject[]): BoardObject[] => {
      const carried = moveSet(chosen.map((object) => object.id));
      return objects.filter((object) => carried.has(object.id));
    },
    [moveSet, objects],
  );

  /** After a drop: an object whose centre is inside a frame belongs to it, outside to none. */
  const settleFrames = useCallback(
    (ids: Iterable<string>, carried: ReadonlySet<string>) => {
      const board = shared.read();
      const current = board.objects ?? [];
      const patches: { id: string; patch: Record<string, unknown> }[] = [];
      for (const id of ids) {
        const object = shared.object(id);
        if (!object || object.type === 'frame' || object.type === 'connector' || carried.has(id)) continue;
        const frame = frameAt(current, centreOf(boundsOf(object)!));
        const frameId = frame?.id ?? null;
        if ((object.frameId ?? null) !== frameId) patches.push({ id, patch: { frameId: frameId ?? undefined } });
      }
      if (patches.length) shared.updateObjects(patches);
    },
    [shared],
  );

  const removeIds = useCallback(
    (ids: readonly string[]) => {
      const gone = new Set(ids);
      shared.transact(() => {
        // An end on a removed object becomes a free point where the route ended.
        const patches: { id: string; patch: Record<string, unknown> }[] = [];
        for (const connector of connectorsOf(objects, gone)) {
          if (gone.has(connector.id)) continue;
          const points = connector.points ?? [];
          const patch: Record<string, unknown> = {};
          if ('objectId' in connector.from && gone.has(connector.from.objectId)) {
            if (points.length === 0) {
              gone.add(connector.id);
              continue;
            }
            patch.from = { point: points[0] };
          }
          if ('objectId' in connector.to && gone.has(connector.to.objectId)) {
            if (points.length === 0) {
              gone.add(connector.id);
              continue;
            }
            patch.to = { point: points[points.length - 1] };
          }
          patches.push({ id: connector.id, patch });
        }
        // A member of a removed frame stays, outside any frame.
        for (const object of objects) {
          if (object.frameId && gone.has(object.frameId) && !gone.has(object.id)) patches.push({ id: object.id, patch: { frameId: undefined } });
        }
        shared.updateObjects(patches);
        shared.removeObjects([...gone]);
      });
      shared.stopCapturing();
      setSelection([]);
    },
    [objects, shared],
  );

  const deleteSelection = useCallback(() => {
    if (!canEdit || selection.length === 0) return;
    const chosen = new Set(selection);
    const members = objects.filter((object) => object.frameId && chosen.has(object.frameId) && !chosen.has(object.id)).map((object) => object.id);
    if (members.length > 0) {
      setFrameDelete({ ids: selection, members });
      return;
    }
    removeIds(selection);
  }, [canEdit, objects, removeIds, selection]);

  const duplicate = useCallback(() => {
    if (!canEdit || selected.length === 0) return;
    // A frame is duplicated with its content; a copy that lands in a frame joins it.
    const copies = copiesOf(withMembers(selected), [24, 24]);
    add(copies, true, () => settleFrames(looseIds(copies), new Set()));
  }, [add, canEdit, selected, settleFrames, withMembers]);

  /**
   * Objects moved each by its own offset, a frame's members with it, the connectors on them routed
   * again and frames settled, as one step of the undo and one change for the peers.
   */
  const arrange = (offsets: ReadonlyMap<string, BoardPoint>) => {
    if (!canEdit || offsets.size === 0) return;
    const deltas = new Map(offsets);
    for (const [id, offset] of offsets) {
      if (byId.get(id)?.type !== 'frame') continue;
      for (const member of objects) if (member.frameId === id && !offsets.has(member.id)) deltas.set(member.id, offset);
    }
    const patches = new Map<string, Partial<BoardObject>>();
    for (const [id, [dx, dy]] of deltas) {
      const object = byId.get(id);
      if (object) patches.set(id, shiftedPatch(object, dx, dy, (other) => deltas.has(other)));
    }
    const carried = new Set([...deltas.keys()].filter((id) => !offsets.has(id)));
    shared.stopCapturing();
    shared.transact(() => {
      shared.updateObjects(withRoutes(patches));
      settleFrames(offsets.keys(), carried);
    });
    shared.stopCapturing();
  };

  const alignSelection = (alignment: BoardAlignment) => arrange(alignOffsets(selected, alignment));
  const distributeSelection = (distribution: BoardDistribution) => arrange(distributeOffsets(selected, distribution));

  /** The selection one place forward or backward, or to the front or the back, as one step. */
  const restack = (step: BoardOrderStep) => {
    if (!canEdit || selection.length === 0) return;
    shared.stopCapturing();
    shared.reorder(selection, step);
    shared.stopCapturing();
  };

  /** A connector in the style the properties last chose. */
  const newConnector = useCallback(
    (from: BoardConnector['from'], to: BoardConnector['to']): BoardConnector => ({
      id: newObjectId(),
      type: 'connector',
      from,
      to,
      route: connectorStyle.route,
      ...(connectorStyle.startMarker !== 'none' ? { startMarker: connectorStyle.startMarker } : {}),
      endMarker: connectorStyle.endMarker,
      ...(connectorStyle.stroke ? { stroke: { ...connectorStyle.stroke } } : {}),
    }),
    [connectorStyle],
  );

  const connectSelected = useCallback(() => {
    if (!canEdit) return;
    const boxed = selected.filter(isBoxed);
    if (boxed.length !== 2) return;
    const [first, second] = boxed as [BoardObject, BoardObject];
    const connector = newConnector(
      { objectId: first.id, anchor: anchorOf(first, centreOf(boundsOf(second)!)) },
      { objectId: second.id, anchor: anchorOf(second, centreOf(boundsOf(first)!)) },
    );
    connector.points = routed(connector, byId);
    add([connector]);
  }, [add, byId, canEdit, newConnector, selected]);

  /** The board point in the middle of the view. */
  const viewportCentre = (): BoardPoint => [camera.x + size.width / 2 / camera.zoom, camera.y + size.height / 2 / camera.zoom];

  /** Where something of `width` by `height` goes without a point: right of the selection, else the middle of the view. */
  const besideSelection = (width: number, height: number): BoardPoint => {
    const extent = selectionExtent(selection);
    if (extent) return [Math.round(extent.x + extent.width + 40 + width / 2), Math.round(extent.y + height / 2)];
    return viewportCentre();
  };

  /** Where the palette and the keyboard insert: the pointer, else next to the selection, else the middle of the view. */
  const insertionPoint = (): BoardPoint => pointerPoint() ?? besideSelection(200, 200);

  /** An object joins the frame its centre falls in. */
  const framed = <T extends BoardObject>(object: T): T => {
    const bounds = boundsOf(object);
    const frame = bounds ? frameAt(objects, centreOf(bounds)) : null;
    return frame ? { ...object, frameId: frame.id } : object;
  };

  const insertImage = async (bytes: Uint8Array, at?: BoardPoint, altText = '', select = true): Promise<WhiteboardInsertResult> => {
    if (!canEdit) return { ok: false, reason: 'readOnly' };
    try {
      const image = await prepareBoardImage(bytes);
      // Only the images the board still shows count: the bytes of a deleted one stay for its
      // undo, but a save writes only the images objects name.
      const shown = new Set((shared.read().objects ?? []).flatMap((object) => (object.type === 'image' ? [object.media] : [])));
      const kept = shared.mediaFiles().filter((item) => shown.has(item.path) && item.path !== image.path);
      const total = kept.reduce((sum, item) => sum + item.bytes.length, 0);
      if (kept.length >= 100 || total + image.bytes.length > 20 * 1024 * 1024) {
        setNotice(labels.imageLimit);
        return { ok: false, reason: 'imageLimit' };
      }
      const scale = Math.min(1, 400 / Math.max(image.width, image.height));
      const width = Math.max(1, Math.round(image.width * scale));
      const height = Math.max(1, Math.round(image.height * scale));
      const centre = at ?? besideSelection(width, height);
      const object = framed<BoardObject>({ id: newObjectId(), type: 'image', x: Math.round(centre[0] - width / 2), y: Math.round(centre[1] - height / 2), width, height, media: image.path, altText: altText.slice(0, 500) });
      // The bytes and the object travel in one change: a peer never sees an image without its bytes.
      if (!add([object], select, () => shared.addMedia(image.path, image.bytes))) return { ok: false, reason: 'objectLimit' };
      return { ok: true, ids: [object.id] };
    } catch (error) {
      const reason = error instanceof BoardImageError ? error.reason : 'unreadable';
      setNotice(reason === 'svg' ? labels.svgRefused : reason === 'type' ? labels.imageTypeRefused : reason === 'tooLarge' ? labels.imageLimit : labels.imageUnreadable);
      return { ok: false, reason: reason === 'svg' ? 'svg' : reason === 'type' ? 'imageType' : reason === 'tooLarge' ? 'imageLimit' : 'unreadable' };
    }
  };

  /** Objects from the host, with new ids, the middle of their box at `at`, as one step. */
  const insertObjects = (input: readonly BoardObject[], options: WhiteboardInsertOptions = {}): WhiteboardInsertResult => {
    if (!canEdit) return { ok: false, reason: 'readOnly' };
    let clean: BoardObject[];
    try {
      clean = normaliseBoard({ formatVersion: '1.0', objects: [...input] }).board.objects ?? [];
    } catch {
      return { ok: false, reason: 'invalid' };
    }
    if (clean.length === 0) return { ok: false, reason: 'invalid' };
    const box = unionOf(clean.map(extentOf).filter((extent): extent is BoardBounds => extent !== null));
    const at = options.at ?? besideSelection(box?.width ?? 0, box?.height ?? 0);
    const offset: BoardPoint = box ? [Math.round(at[0] - box.x - box.width / 2), Math.round(at[1] - box.y - box.height / 2)] : [0, 0];
    const placed = copiesOf(clean, offset).map((object) => {
      if (object.frameId) return object;
      const { frameId: _none, ...rest } = object;
      return rest as BoardObject;
    });
    const loose = looseIds(placed);
    if (!add(placed, options.select !== false, () => settleFrames(loose, new Set()))) return { ok: false, reason: 'objectLimit' };
    return { ok: true, ids: placed.map((object) => object.id) };
  };

  const setPresence = useCallback(
    (patch: Partial<BoardPresence>) => {
      if (!awareness) return;
      awareness.setLocalStateField('board', { ...(awareness.getLocalState()?.board as BoardPresence | undefined), ...patch });
    },
    [awareness],
  );

  const react = useCallback(
    (kind: BoardReaction) => {
      const state = awareness?.getLocalState()?.board as BoardPresence | undefined;
      const point = state?.pointer ?? [camera.x + size.width / 2 / camera.zoom, camera.y + size.height / 2 / camera.zoom];
      setPresence({ reaction: { kind, at: Date.now(), point } });
    },
    [awareness, camera, setPresence, size],
  );

  // Pointer interaction ---------------------------------------------------------------------

  const slack = 4 / camera.zoom;
  /** A connector takes a press within 6 screen pixels of its line, at any zoom. */
  const lineSlack = CONNECTOR_HIT_REACH / camera.zoom;
  const frameReach = FRAME_EDGE_REACH / camera.zoom;

  const resetDwell = () => {
    if (dwellTimer.current) clearTimeout(dwellTimer.current.timeout);
    dwellTimer.current = null;
    dwell.set(null);
  };
  useEffect(() => () => {
    if (dwellTimer.current) clearTimeout(dwellTimer.current.timeout);
  }, []);

  /**
   * The connection dots of an unselected object show after the pointer rests on it for 400 ms, and
   * stay while the pointer is on them; a press is needed to make anything.
   */
  const updateDwell = (hit: BoardObject | null, point: BoardPoint) => {
    if (hit && showsDots(hit, camera.zoom) && !selection.includes(hit.id)) {
      if (dwell.get() === hit.id || dwellTimer.current?.id === hit.id) return;
      resetDwell();
      const id = hit.id;
      dwellTimer.current = {
        id,
        timeout: setTimeout(() => {
          dwellTimer.current = null;
          dwell.set(id);
        }, DOT_DWELL_MS),
      };
      return;
    }
    const shown = dwell.get();
    const object = shown ? byId.get(shown) : undefined;
    const extent = object ? extentOf(object) : null;
    const reach = (DOT_OFFSET + SNAP_REACH) / camera.zoom;
    const near = !hit && extent && point[0] >= extent.x - reach && point[0] <= extent.x + extent.width + reach && point[1] >= extent.y - reach && point[1] <= extent.y + extent.height + reach;
    if (!near) resetDwell();
  };

  /** The outline under the pointer and the cursor that tells what a press there does. */
  const updateHover = (point: BoardPoint | null) => {
    const svg = svgRef.current;
    if (!point || tool !== 'select' || spaceDown || editing) {
      hover.set(null);
      resetDwell();
      if (svg) svg.style.cursor = '';
      return;
    }
    const hit = objectAt(objects, point, slack, lineSlack, frameReach);
    hover.set(hit?.id ?? null);
    if (canEdit) updateDwell(hit, point);
    if (svg) svg.style.cursor = !hit ? '' : selection.includes(hit.id) && canEdit ? 'move' : hit.type === 'connector' ? 'pointer' : '';
  };

  /**
   * What a connector end at `point` binds to, the same for the preview and the drop: nothing with
   * Ctrl (or Cmd) held; else the target's side when within 12 pixels of it, the nearest side with
   * Alt held, otherwise its centre (the line then leaves where it crosses the outline). A frame,
   * taken by its edge, binds by its nearest side.
   */
  const resolveEnd = (point: BoardPoint, keys: EndKeys, except: ReadonlySet<string>): { end: BoardEndpoint; target: Exclude<BoardObject, BoardConnector> | null } => {
    const free = { end: { point: [Math.round(point[0]), Math.round(point[1])] as BoardPoint }, target: null };
    if (keys.free) return free;
    const target = connectTargetAt(objects, point, slack, frameReach, except);
    if (!target) return free;
    if (target.type === 'frame') return { end: { objectId: target.id, anchor: anchorOf(target, point) }, target };
    const reach = SNAP_REACH / camera.zoom;
    const snapped = BOARD_SIDES.find((side) => {
      const at = anchorPoint(target, side);
      return Math.hypot(at[0] - point[0], at[1] - point[1]) <= reach;
    });
    const anchor: BoardAnchor = snapped ?? (keys.side ? anchorOf(target, point) : 'center');
    return { end: { objectId: target.id, anchor }, target };
  };

  /** The connector a connector drag would make now, routed as it will be, and what its end binds to. */
  const tentative = (current: Extract<Drag, { kind: 'connector' }>): { connector: BoardConnector; target: Exclude<BoardObject, BoardConnector> | null } => {
    const except = new Set('objectId' in current.from ? [current.from.objectId] : []);
    const { end, target } = resolveEnd(current.current, current.keys, except);
    const connector = newConnector(current.from, end);
    connector.points = routed(connector, byId);
    if (connector.points.length === 0) connector.points = [current.start, current.current];
    return { connector, target };
  };

  /** A connector dragged out of the dot on `side` of `source`. */
  const dotConnector = (source: BoardNode, side: BoardSide, current: BoardPoint, keys: EndKeys): Extract<Drag, { kind: 'connector' }> => ({
    kind: 'connector',
    start: anchorPoint(source, side),
    from: { objectId: source.id, anchor: side },
    current,
    armed: false,
    keys,
    dot: true,
  });

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    setShapeMenu(false);
    if (event.button === 2) {
      // A right click lets go of a connector waiting for its second click, and opens no menu.
      rightClickDropped.current = dragRef.current?.kind === 'connector';
      if (rightClickDropped.current) setDrag(null);
      return;
    }
    if (!(event.target as Element).getAttribute?.('data-dot') && secondPressOnDot(event.clientX, event.clientY)) {
      // The second press of a double click on a dot, which is gone from under it: it belongs to
      // that click, and the editor the click opened keeps the keyboard.
      event.preventDefault();
      return;
    }
    rootRef.current?.focus({ preventScroll: true });
    svgRef.current?.setPointerCapture?.(event.pointerId);
    pointers.current.set(event.pointerId, [event.clientX, event.clientY]);
    if (pointers.current.size === 2) {
      const [first, second] = [...pointers.current.values()] as [[number, number], [number, number]];
      pinch.current = {
        distance: Math.hypot(second[0] - first[0], second[1] - first[1]),
        centre: [(first[0] + second[0]) / 2, (first[1] + second[1]) / 2],
        camera,
      };
      setDrag(null);
      return;
    }
    const point = toBoard(event.clientX, event.clientY);
    lastClient.current = [event.clientX, event.clientY];
    snapLines.current = null;
    setMenu(null);
    if (event.pointerType === 'touch') startLongPress(event.clientX, event.clientY);
    const target = event.target as Element;
    const handle = target.getAttribute?.('data-handle');
    const groupHandle = target.getAttribute?.('data-group-handle') as Handle | null;
    const endpoint = target.getAttribute?.('data-endpoint');
    const dot = target.getAttribute?.('data-dot') as BoardSide | null;
    const dotSource = dot ? byId.get(target.getAttribute('data-dot-object') ?? '') : undefined;
    if (editing) setEditing(null);
    hover.set(null);
    if (!dot) resetDwell();
    const waiting = dragRef.current;
    if (waiting?.kind === 'connector' && waiting.armed) {
      // The second click of a connector: it ends where the button comes up.
      setDrag({ ...waiting, current: point, keys: keysOf(event) });
      return;
    }

    if (event.button === 1 || tool === 'hand' || spaceDown || (!canEdit && tool !== 'select')) {
      setDrag({ kind: 'pan', start: [event.clientX, event.clientY], camera });
      return;
    }
    if (running && canVote) {
      const voteFor = target.getAttribute?.('data-vote');
      if (voteFor) {
        shared.retractVote(voter, voteFor);
        return;
      }
      const hit = objectAt(objects, point, slack, lineSlack);
      if (hit?.type === 'note' && (running.frameId === null || hit.frameId === running.frameId)) {
        if (!shared.castVote(voter, hit.id)) setNotice(labels.noVotesLeft);
        return;
      }
    }
    if (!canEdit) {
      const hit = objectAt(objects, point, slack, lineSlack);
      if (hit && phone && (hit.type === 'note' || hit.type === 'shape' || hit.type === 'text')) setShownText(textOf(hit));
      setSelection(hit ? [hit.id] : []);
      if (!hit) setDrag({ kind: 'pan', start: [event.clientX, event.clientY], camera });
      return;
    }
    if (dot && isNode(dotSource)) {
      dotPress.current = { time: Date.now(), client: [event.clientX, event.clientY] };
      setDrag({ kind: 'dot', fromId: dotSource.id, side: dot, start: point });
      return;
    }
    if (groupHandle && selected.length > 1) {
      const box = selectionExtent(selection);
      if (box) {
        shared.holdCapturing();
        setDrag({ kind: 'groupResize', handle: groupHandle, originals: moveSet(selection), box, start: point });
      }
      return;
    }
    if (handle === 'rotate' && selected.length === 1) {
      shared.holdCapturing();
      setDrag({ kind: 'rotate', id: selected[0]!.id, original: selected[0]! });
      return;
    }
    if (handle && selected.length === 1) {
      shared.holdCapturing();
      setDrag({ kind: 'resize', id: selected[0]!.id, handle: handle as Handle, original: selected[0]! });
      return;
    }
    if (endpoint && selected.length === 1 && selected[0]!.type === 'connector') {
      setDrag({ kind: 'endpoint', id: selected[0]!.id, end: endpoint as 'from' | 'to', start: point, current: point, keys: keysOf(event) });
      return;
    }
    switch (tool) {
      case 'note':
      case 'shape':
      case 'text':
      case 'frame':
        setDrag({ kind: 'create', tool, start: point, current: point });
        return;
      case 'connector': {
        // A press on an object's body starts from its centre, near a side from that side.
        const keys = keysOf(event);
        const { end } = resolveEnd(point, keys, new Set());
        setDrag({ kind: 'connector', start: point, from: end, current: point, armed: false, keys });
        return;
      }
      case 'pen':
        setDrag({ kind: 'ink', points: [point] });
        return;
      case 'eraser':
        setDrag({ kind: 'erase' });
        eraseAt(point);
        return;
      default:
        break;
    }
    // Empty space inside a frame is empty space: a marquee starts there.
    const hit = objectAt(objects, point, slack, lineSlack, frameReach);
    if (!hit) {
      if (!event.shiftKey) setSelection([]);
      setDrag({ kind: 'marquee', start: point, current: point, additive: event.shiftKey });
      return;
    }
    let ids = selection;
    if (event.shiftKey) {
      ids = selection.includes(hit.id) ? selection.filter((id) => id !== hit.id) : [...selection, hit.id];
    } else if (!selection.includes(hit.id)) {
      ids = [hit.id];
    }
    setSelection(ids);
    shared.holdCapturing();
    // Alt and a drag: the copies move, the originals stay.
    setDrag({ kind: 'move', start: point, originals: moveSet(ids), moved: false, duplicate: event.altKey && ids.length > 0 });
  };

  const eraseAt = (point: BoardPoint) => {
    const hit = [...objects].reverse().find((object) => object.type === 'ink' && objectAt([object], point, 6 / camera.zoom));
    if (hit) removeIds([hit.id]);
  };

  const frame = useRef<number | null>(null);
  const pending = useRef<{ clientX: number; clientY: number; keys: EndKeys; held: DragKeys } | null>(null);

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, [event.clientX, event.clientY]);
    if (pinch.current && pointers.current.size === 2) {
      const [first, second] = [...pointers.current.values()] as [[number, number], [number, number]];
      const distance = Math.hypot(second[0] - first[0], second[1] - first[1]);
      const centre: [number, number] = [(first[0] + second[0]) / 2, (first[1] + second[1]) / 2];
      const start = pinch.current;
      const zoom = clamp((start.camera.zoom * distance) / Math.max(1, start.distance), MIN_ZOOM, MAX_ZOOM);
      const rect = svgRef.current?.getBoundingClientRect();
      const [sx, sy] = [start.centre[0] - (rect?.left ?? 0), start.centre[1] - (rect?.top ?? 0)];
      const bx = sx / start.camera.zoom + start.camera.x;
      const by = sy / start.camera.zoom + start.camera.y;
      const [cx, cy] = [centre[0] - (rect?.left ?? 0), centre[1] - (rect?.top ?? 0)];
      setCamera({ zoom, x: bx - cx / zoom, y: by - cy / zoom });
      return;
    }
    if (longPress.current && Math.hypot(event.clientX - longPress.current.client[0], event.clientY - longPress.current.client[1]) > 8) cancelLongPress();
    pending.current = { clientX: event.clientX, clientY: event.clientY, keys: keysOf(event), held: dragKeysOf(event) };
    if (frame.current !== null) return;
    const schedule = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (callback: () => void) => setTimeout(callback, 0) as unknown as number;
    frame.current = schedule(() => {
      frame.current = null;
      const latest = pending.current;
      pending.current = null;
      if (latest) handleMove(latest.clientX, latest.clientY, latest.keys, latest.held);
    });
  };

  const handleMove = (clientX: number, clientY: number, keys: EndKeys, held: DragKeys) => {
    const point = toBoard(clientX, clientY);
    lastClient.current = [clientX, clientY];
    setPresence({ pointer: point });
    const drag = dragRef.current;
    if (!drag) {
      updateHover(point);
      return;
    }
    hover.set(null);
    if (drag.kind === 'pan' && svgRef.current) svgRef.current.style.cursor = '';
    switch (drag.kind) {
      case 'pan':
        setCamera({ ...drag.camera, x: drag.camera.x - (clientX - drag.start[0]) / drag.camera.zoom, y: drag.camera.y - (clientY - drag.start[1]) / drag.camera.zoom });
        return;
      case 'move': {
        if (!drag.moved && Math.hypot(point[0] - drag.start[0], point[1] - drag.start[1]) < 2) return;
        const moving = drag.duplicate && !drag.moved ? duplicateForMove(drag) : drag;
        if (!moving) return;
        const { dx, dy } = snappedMove(moving, point, held.alt);
        moveBy(moving.originals, dx, dy);
        if (!drag.moved) setDrag({ ...moving, moved: true });
        return;
      }
      case 'groupResize':
        resizeGroup(drag, point, held);
        return;
      case 'marquee':
      case 'create':
        setDrag({ ...drag, current: point });
        return;
      case 'connector':
      case 'endpoint':
        // The preview follows at most once a frame: moves are applied on the next animation frame.
        setDrag({ ...drag, current: point, keys });
        return;
      case 'dot': {
        // Six pixels of movement turn a press on a dot into a connector.
        if (Math.hypot(point[0] - drag.start[0], point[1] - drag.start[1]) * camera.zoom < CLICK_DISTANCE) return;
        const source = byId.get(drag.fromId);
        setDrag(isNode(source) ? dotConnector(source, drag.side, point, keys) : null);
        return;
      }
      case 'ink':
        setDrag({ kind: 'ink', points: [...drag.points, point] });
        return;
      case 'erase':
        eraseAt(point);
        return;
      case 'resize':
        resize(drag, point, held);
        return;
      case 'rotate':
        rotate(drag, point, held);
        return;
      default:
        break;
    }
  };

  /** The visible part of the board, where snapping looks for lines. */
  const visibleBoard = (): BoardBounds => ({ x: camera.x, y: camera.y, width: size.width / camera.zoom, height: size.height / camera.zoom });

  /** The lines a drag of `moving` snaps to: the objects in view that do not move, gathered once per drag. */
  const linesFor = (moving: ReadonlySet<string>): SnapLines => {
    snapLines.current ??= snapLinesOf(objects, moving, visibleBoard());
    return snapLines.current;
  };

  const showGuides = (found: SnapLines) => setGuides(found.vertical.length > 0 || found.horizontal.length > 0 ? found : null);

  /**
   * The offset a move of the selection takes to `point`: lined up with the edges and centres of
   * the objects in view within 6 screen pixels (and with the grid when it is on), unless Alt is
   * held. The guides it lines up with are drawn.
   */
  const snappedMove = (current: Extract<Drag, { kind: 'move' }>, point: BoardPoint, alt: boolean): { dx: number; dy: number } => {
    const dx = Math.round(point[0] - current.start[0]);
    const dy = Math.round(point[1] - current.start[1]);
    const box = unionOf([...current.originals.values()].filter((object) => object.type !== 'connector').map(extentOf).filter((extent): extent is BoardBounds => extent !== null));
    if (alt || !box) {
      setGuides(null);
      return { dx, dy };
    }
    const snapped = snapMove({ ...box, x: box.x + dx, y: box.y + dy }, linesFor(new Set(current.originals.keys())), SNAP_THRESHOLD / camera.zoom, snapGrid ? GRID_STEP : undefined);
    showGuides(snapped.guides);
    return { dx: Math.round(dx + snapped.dx), dy: Math.round(dy + snapped.dy) };
  };

  /**
   * Alt and a drag: copies of what is moved (connectors between them kept on the copies) are added
   * and become the selection and what the drag moves; the originals stay. The copies and the move
   * are one step of the undo.
   */
  const duplicateForMove = (current: Extract<Drag, { kind: 'move' }>): Extract<Drag, { kind: 'move' }> | null => {
    const originals = [...current.originals.values()];
    if (objects.length + originals.length > MAX_OBJECTS) {
      setNotice(labels.objectLimit);
      setDrag(null);
      return null;
    }
    const copies = copiesOf(originals, [0, 0]);
    const ids = new Map(originals.map((object, index) => [object.id, copies[index]!.id]));
    shared.holdCapturing();
    // No step ends here: the moves that follow belong to the same step as the copies.
    shared.transact(() => shared.addObjects(copies));
    setSelection(selection.map((id) => ids.get(id)).filter((id): id is string => id !== undefined));
    snapLines.current = null;
    return { ...current, originals: new Map(copies.map((copy) => [copy.id, copy])), duplicate: false };
  };

  /**
   * A box resized by `handle` to `local` (a point in the box's own unturned space): at least 8
   * units each way; with `lock` its proportions kept; its moving edges snapped to `lines` when
   * given. The guides an edge snapped to come back with it.
   */
  const resizedBox = (bounds: BoardBounds, handle: Handle, local: BoardPoint, lock: boolean, lines: SnapLines | null) => {
    const [hx, hy] = HANDLES[handle];
    let [left, top, right, bottom] = [bounds.x, bounds.y, bounds.x + bounds.width, bounds.y + bounds.height];
    const found: SnapLines = { vertical: [], horizontal: [] };
    const threshold = SNAP_THRESHOLD / camera.zoom;
    const grid = snapGrid ? GRID_STEP : undefined;
    const edge = (value: number, axis: 'vertical' | 'horizontal') => {
      if (!lines) return value;
      const snapped = snapEdge(value, lines[axis], threshold, grid);
      if (snapped.guide !== null) found[axis].push(snapped.guide);
      return snapped.edge;
    };
    if (hx < 0) left = Math.min(edge(local[0], 'vertical'), right - 8);
    if (hx > 0) right = Math.max(edge(local[0], 'vertical'), left + 8);
    if (hy < 0) top = Math.min(edge(local[1], 'horizontal'), bottom - 8);
    if (hy > 0) bottom = Math.max(edge(local[1], 'horizontal'), top + 8);
    if (lock && bounds.width > 0 && bounds.height > 0) {
      const ratio = bounds.width / bounds.height;
      if (hx !== 0 && hy !== 0) {
        // A corner: the side pulled further leads, the other follows.
        let width = right - left;
        let height = bottom - top;
        if (width / bounds.width >= height / bounds.height) height = width / ratio;
        else width = height * ratio;
        if (hx < 0) left = right - width;
        else right = left + width;
        if (hy < 0) top = bottom - height;
        else bottom = top + height;
      } else if (hx !== 0) {
        const height = (right - left) / ratio;
        const middle = (top + bottom) / 2;
        [top, bottom] = [middle - height / 2, middle + height / 2];
      } else {
        const width = (bottom - top) * ratio;
        const middle = (left + right) / 2;
        [left, right] = [middle - width / 2, middle + width / 2];
      }
    }
    return { left, top, right, bottom, guides: found };
  };

  /**
   * Several objects resized together by a handle of the box around them: each keeps its place and
   * size within the box; Shift keeps the box's proportions; connectors on them are routed again.
   */
  const resizeGroup = (current: Extract<Drag, { kind: 'groupResize' }>, point: BoardPoint, held: DragKeys) => {
    const lines = held.alt ? null : linesFor(new Set(current.originals.keys()));
    // The handles sit a little outside the box: the edges follow the pointer's movement, not the pointer.
    const [hx, hy] = HANDLES[current.handle];
    const { box } = current;
    const edge: BoardPoint = [box.x + ((hx + 1) / 2) * box.width + point[0] - current.start[0], box.y + ((hy + 1) / 2) * box.height + point[1] - current.start[1]];
    const { left, top, right, bottom, guides: found } = resizedBox(box, current.handle, edge, held.shift, lines);
    showGuides(found);
    const to = { x: left, y: top, width: right - left, height: bottom - top };
    const patches = new Map<string, Partial<BoardObject>>();
    for (const original of current.originals.values()) patches.set(original.id, scaledPatch(original, current.box, to));
    shared.updateObjects(withRoutes(patches));
  };

  /** The rotation handle dragged to `point`: whole degrees, or steps of 15 with Shift. */
  const rotate = (current: Extract<Drag, { kind: 'rotate' }>, point: BoardPoint, held: DragKeys) => {
    const centre = centreOf(boundsOf(current.original)!);
    const raw = (Math.atan2(point[1] - centre[1], point[0] - centre[0]) * 180) / Math.PI + 90;
    const degrees = held.shift ? snapAngle(raw) : ((Math.round(raw) % 360) + 360) % 360;
    shared.updateObjects(withRoutes(new Map([[current.id, { rotation: degrees } as Partial<BoardObject>]])));
  };

  const cancelLongPress = () => {
    if (longPress.current) clearTimeout(longPress.current.timeout);
    longPress.current = null;
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only the timer left at unmount
  useEffect(() => cancelLongPress, []);

  /** A finger resting 500 ms without moving opens the context menu there, instead of the drag it began. */
  const startLongPress = (clientX: number, clientY: number) => {
    cancelLongPress();
    longPress.current = {
      client: [clientX, clientY],
      timeout: setTimeout(() => {
        longPress.current = null;
        if (pointers.current.size > 1) return;
        const current = dragRef.current;
        if (current?.kind === 'move' && current.moved) return;
        // What the press began is taken back: the menu replaces it.
        setDrag(null);
        pointers.current.clear();
        openMenuAt(clientX, clientY);
      }, LONG_PRESS_MS),
    };
  };

  /**
   * One object resized by a handle: Shift keeps its proportions (an image always keeps them), and
   * an unturned object's moving edges snap to the objects in view unless Alt is held.
   */
  const resize = (current: Extract<Drag, { kind: 'resize' }>, point: BoardPoint, held: DragKeys) => {
    const original = current.original;
    const bounds = boundsOf(original);
    if (!bounds) return;
    const rotation = rotationOf(original);
    const centre = centreOf(bounds);
    const local = turn(point, centre, -rotation);
    const lines = held.alt || rotation !== 0 ? null : linesFor(new Set([current.id]));
    const { left, top, right, bottom, guides: found } = resizedBox(bounds, current.handle, local, held.shift || original.type === 'image', lines);
    showGuides(found);
    const width = Math.round(right - left);
    const height = Math.round(bottom - top);
    const newCentre = turn([(left + right) / 2, (top + bottom) / 2], centre, rotation);
    const patch: Record<string, unknown> = { x: Math.round(newCentre[0] - width / 2), y: Math.round(newCentre[1] - height / 2), width, height };
    if (original.type === 'ink') {
      const sx = width / bounds.width;
      const sy = height / bounds.height;
      patch.points = original.points.map((p) => [Math.round(((p[0] - bounds.x) * sx + (patch.x as number)) * 100) / 100, Math.round(((p[1] - bounds.y) * sy + (patch.y as number)) * 100) / 100]);
    }
    shared.updateObjects(withRoutes(new Map([[current.id, patch as Partial<BoardObject>]])));
  };

  const onPointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    const point = toBoard(event.clientX, event.clientY);
    let current = dragRef.current;
    cancelLongPress();
    setDrag(null);
    setGuides(null);
    if (!current) return;
    const keys = keysOf(event);
    const held = dragKeysOf(event);
    // The last move may still wait for its frame: it is applied before the drop.
    pending.current = null;
    let moved = false;
    if (current.kind === 'move') {
      moved = current.moved || Math.hypot(point[0] - current.start[0], point[1] - current.start[1]) >= 2;
      const moving = moved && current.duplicate && !current.moved ? duplicateForMove(current) : current;
      if (!moving) return;
      current = moving;
      if (moved) {
        const { dx, dy } = snappedMove(moving, point, held.alt);
        setGuides(null);
        moveBy(moving.originals, dx, dy);
      }
    } else if (current.kind === 'resize') {
      resize(current, point, held);
      setGuides(null);
    } else if (current.kind === 'groupResize') {
      resizeGroup(current, point, held);
      setGuides(null);
    } else if (current.kind === 'ink') {
      current.points.push(point);
    }
    switch (current.kind) {
      case 'move': {
        if (moved) {
          const carried = new Set([...current.originals.values()].filter((object) => object.frameId && current.originals.has(object.frameId)).map((object) => object.id));
          settleFrames(current.originals.keys(), carried);
          // A frame dropped over objects takes them in.
          for (const id of current.originals.keys()) {
            const frame = shared.object(id);
            if (frame?.type === 'frame') settleInto(frame, carried);
          }
        }
        shared.stopCapturing();
        return;
      }
      case 'marquee': {
        const box = { x: Math.min(current.start[0], point[0]), y: Math.min(current.start[1], point[1]), width: Math.abs(point[0] - current.start[0]), height: Math.abs(point[1] - current.start[1]) };
        if (box.width < 2 && box.height < 2) return;
        const inside = objectsInside(objects, box);
        setSelection(current.additive ? [...new Set([...selection, ...inside])] : inside);
        return;
      }
      case 'create':
        create(current.tool, current.start, point, { viaTool: true });
        return;
      case 'dot': {
        // A click on a dot adds the next object on that side: a note alone, anything else connected.
        const source = byId.get(current.fromId);
        resetDwell();
        if (isNode(source)) quickCreate(source, DIRECTION_OF[current.side], { edit: true, connect: source.type !== 'note' });
        return;
      }
      case 'connector': {
        // Measured on the screen, as for the dots: the same hand makes a click at any zoom.
        const click = Math.hypot(point[0] - current.start[0], point[1] - current.start[1]) * camera.zoom < CLICK_DISTANCE;
        // A click arms the connector: a line follows the pointer to the next click.
        if (current.dot) {
          resetDwell();
          finishConnector({ ...current, current: point, keys });
        } else if (click && !current.armed) setDrag({ ...current, current: point, armed: true });
        else if (!click) finishConnector({ ...current, current: point, keys });
        return;
      }
      case 'endpoint': {
        // A click on the handle, without moving it, leaves the end bound as it was.
        if (Math.hypot(point[0] - current.start[0], point[1] - current.start[1]) * camera.zoom < CLICK_DISTANCE) return;
        const next = movedEnd({ ...current, current: point, keys });
        if (!next) return;
        shared.updateObject(current.id, { [current.end]: next[current.end], points: next.points });
        shared.stopCapturing();
        return;
      }
      case 'ink':
        finishInk(current.points);
        return;
      case 'groupResize': {
        const carried = new Set([...current.originals.values()].filter((object) => object.frameId && current!.originals.has(object.frameId)).map((object) => object.id));
        settleFrames(current.originals.keys(), carried);
        shared.stopCapturing();
        return;
      }
      case 'resize':
      case 'rotate': {
        settleFrames([current.id], new Set());
        // A frame resized over objects takes them in, and lets go of those left outside.
        const frame = shared.object(current.id);
        if (frame?.type === 'frame') settleInto(frame, new Set());
        shared.stopCapturing();
        return;
      }
      default:
        shared.stopCapturing();
    }
  };

  /**
   * A note, shape, text or frame from `start` to `end` (centred on `start` at its default size for
   * a click). Made with a tool, the tool goes back to select and the text editor opens, unless the
   * tool is locked; made from a menu or the palette, the editor always opens.
   */
  const create = (kind: 'note' | 'shape' | 'text' | 'frame', start: BoardPoint, end: BoardPoint, options: { geometry?: BoardShapeGeometry; viaTool?: boolean } = {}) => {
    const keep = Boolean(options.viaTool && locked);
    const dragged = Math.abs(end[0] - start[0]) > 8 && Math.abs(end[1] - start[1]) > 8;
    const sizes = { note: [200, 200], shape: [160, 100], text: [240, 30], frame: [600, 400] } as const;
    const [defaultWidth, defaultHeight] = sizes[kind];
    const box = dragged
      ? { x: Math.min(start[0], end[0]), y: Math.min(start[1], end[1]), width: Math.abs(end[0] - start[0]), height: Math.abs(end[1] - start[1]) }
      : { x: start[0] - defaultWidth / 2, y: start[1] - defaultHeight / 2, width: defaultWidth, height: defaultHeight };
    const base = { id: newObjectId(), x: Math.round(box.x), y: Math.round(box.y), width: Math.round(Math.max(8, box.width)), height: Math.round(Math.max(8, box.height)) };
    let object: BoardObject;
    if (kind === 'note') object = { ...base, type: 'note', color: 'yellow', text: '', fontSize: 24, textAlign: 'center' };
    else if (kind === 'shape') object = { ...base, type: 'shape', geometry: options.geometry ?? geometry, fill: SHAPE_FILL, stroke: { color: 'black', width: 2, style: 'solid' }, text: '', fontSize: 24 };
    else if (kind === 'text') object = { ...base, type: 'text', text: '', fontFamily: 'sans', fontSize: 24, color: 'black', height: dragged ? base.height : Math.round(24 * 1.25) };
    else object = { ...base, type: 'frame', title: '', fill: 'none' };
    if (kind !== 'frame') {
      const frame = frameAt(objects, centreOf(base));
      if (frame) object.frameId = frame.id;
    }
    if (kind === 'text') {
      // Text reaches the board with its first character: left empty, it leaves nothing behind.
      if (dragged) minHeights.current.set(object.id, object.height);
      setDraft(object);
      setDraftWith([]);
      setSelection([]);
      if (options.viaTool && !keep) setTool('select');
      setEditing(object.id);
      return;
    }
    // A frame drawn around objects takes them in, in the same step.
    if (!add([object], true, kind === 'frame' ? () => settleInto(object as BoardFrame, new Set()) : undefined)) return;
    if (options.viaTool && !keep) setTool('select');
    if (kind !== 'frame' && !keep) setEditing(object.id);
  };

  /**
   * Objects whose centre lies in `frame` or that belong to it settle into the frontmost frame at
   * their centre: a frame drawn, resized or dropped around objects takes them in.
   */
  const settleInto = (frame: BoardFrame, carried: ReadonlySet<string>) => {
    const inside = (point: BoardPoint) => point[0] >= frame.x && point[0] <= frame.x + frame.width && point[1] >= frame.y && point[1] <= frame.y + frame.height;
    const ids = (shared.read().objects ?? [])
      .filter((object) => object.type !== 'frame' && object.type !== 'connector' && (object.frameId === frame.id || inside(centreOf(boundsOf(object)!))))
      .map((object) => object.id);
    settleFrames(ids, carried);
  };

  /**
   * The connector a drag ends with: on an object, bound; on empty space, a free end, or from a
   * connection dot a copy of its object there, connected. The connector tool stays on, and a
   * drag from a dot leaves the tool as it was.
   */
  const finishConnector = (current: Extract<Drag, { kind: 'connector' }>) => {
    if (Math.hypot(current.current[0] - current.start[0], current.current[1] - current.start[1]) * camera.zoom < CLICK_DISTANCE) return;
    const { connector, target } = tentative(current);
    if (current.dot && !target && !current.keys.free && 'objectId' in current.from) {
      const source = byId.get(current.from.objectId);
      if (isNode(source)) {
        quickCreate(source, DIRECTION_OF[current.from.anchor as BoardSide] ?? 'right', { edit: true, connect: true, at: current.current, fromSide: current.from.anchor as BoardSide });
        return;
      }
    }
    if (!add([connector], !current.dot)) return;
    // From a dot the object reached is selected, so its own dots carry the diagram on.
    if (current.dot) setSelection([target?.id ?? connector.id]);
  };

  /** The connector an endpoint drag makes: the end resolved as for a new connector, routed again. */
  const movedEnd = (current: Extract<Drag, { kind: 'endpoint' }>): BoardConnector | null => {
    const connector = byId.get(current.id) as BoardConnector | undefined;
    if (!connector) return null;
    // The end never lands on the object the other end is bound to: no loop onto itself.
    const other = current.end === 'from' ? connector.to : connector.from;
    const except = new Set([current.id, ...('objectId' in other ? [other.objectId] : [])]);
    const { end } = resolveEnd(current.current, current.keys, except);
    const next = { ...connector, [current.end]: end } as BoardConnector;
    return { ...next, points: routed(next, byId) };
  };

  /**
   * Quick create: a blank copy of `source` in `direction` (or centred on `at`), joined to it by an
   * elbow arrow in the source's outline colour when `connect`, added with the arrow as one step and
   * selected; its text editor opens when `edit`.
   */
  const quickCreate = (source: BoardNode, direction: BoardDirection, options: { edit: boolean; connect: boolean; at?: BoardPoint; fromSide?: BoardSide }) => {
    if (!canEdit) return;
    let clone: BoardNode = placeConnectedClone(objects, source, direction);
    if (options.at) clone = { ...clone, x: Math.round(options.at[0] - clone.width / 2), y: Math.round(options.at[1] - clone.height / 2) };
    clone = framed(clone);
    const added: BoardObject[] = [clone];
    if (options.connect) {
      const fromSide = options.fromSide ?? SIDE_OF[direction];
      const toSide = options.at ? anchorOf(clone, anchorPoint(source, fromSide)) : OPPOSITE_SIDE[SIDE_OF[direction]];
      const color = source.type === 'shape' ? source.stroke?.color : undefined;
      const connector: BoardConnector = {
        id: newObjectId(),
        type: 'connector',
        from: { objectId: source.id, anchor: fromSide },
        to: { objectId: clone.id, anchor: toSide },
        route: 'elbow',
        endMarker: 'arrow',
        ...(color ? { stroke: { color } } : {}),
      };
      connector.points = routed(connector, new Map([...byId, [clone.id, clone]]));
      added.push(connector);
    }
    if (clone.type === 'text') {
      // An empty text never reaches the board: the copy and its arrow are added with its first
      // character, as one step, and leave nothing behind when the editing ends empty.
      setDraft(clone);
      setDraftWith(added.slice(1));
      setSelection([]);
      bringIntoView(clone);
      setEditing(clone.id);
      return;
    }
    if (!add(added, false)) return;
    setSelection([clone.id]);
    bringIntoView(clone);
    if (options.edit && holdsText(clone)) setEditing(clone.id);
  };

  /** A shape of `geometry` centred on `at`, or beside the selection; remembered as the last geometry. */
  const insertShape = (chosen: BoardShapeGeometry, at?: BoardPoint) => {
    setGeometry(chosen);
    const centre = at ?? besideSelection(160, 100);
    create('shape', centre, centre, { geometry: chosen });
  };

  const insertNote = (color: BoardPaletteColor, at: BoardPoint) => {
    const note = framed(newNote(at, color));
    if (add([note])) setEditing(note.id);
  };

  /** The next note while typing in one (Tab): to its right, of its colour and size, being typed in. */
  const nextNote = (note: BoardNote) => {
    const next = framed<BoardNote>({ ...newNote([0, 0], note.color ?? 'yellow'), x: note.x + note.width + 20, y: note.y, width: note.width, height: note.height, fontSize: note.fontSize ?? 24, textAlign: note.textAlign ?? 'center' });
    if (!add([next])) return;
    setEditing(next.id);
    bringIntoView(next);
  };

  const finishInk = (points: BoardPoint[]) => {
    let simplified = points;
    try {
      simplified = simplifyBoardStroke(points);
    } catch {
      simplified = points.slice(0, 2000);
    }
    const width = 3;
    let bounds: BoardBounds | null = null;
    try {
      bounds = boardStrokeBounds(simplified, width);
    } catch {
      bounds = null;
    }
    if (!bounds) return;
    const ink: BoardInk = { id: newObjectId(), type: 'ink', x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, points: simplified, color: penColor, strokeWidth: width };
    add([ink], false);
  };

  /**
   * Whether a press at this point of the screen is the second of a double click on a connection
   * dot: the first click already made the next object, and the dot is gone from under the pointer.
   */
  const secondPressOnDot = (clientX: number, clientY: number): boolean => {
    const last = dotPress.current;
    return last !== null && Date.now() - last.time < DOUBLE_CLICK_MS && Math.hypot(clientX - last.client[0], clientY - last.client[1]) < 8;
  };

  const onDoubleClick = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (!canEdit) return;
    // A double click on a dot is its click: no note in the gap, no label editor on the new arrow.
    if (secondPressOnDot(event.clientX, event.clientY)) return;
    const point = toBoard(event.clientX, event.clientY);
    // Inside a frame away from its edge nothing is hit: the note joins the frame.
    const hit = objectAt(objects, point, slack, lineSlack, frameReach);
    if (!hit) {
      const note = newNote(point);
      const frame = frameAt(objects, point);
      if (frame) note.frameId = frame.id;
      if (add([note])) setEditing(note.id);
      return;
    }
    if (hit.type === 'note' || hit.type === 'shape' || hit.type === 'text' || hit.type === 'frame' || hit.type === 'connector') {
      setSelection([hit.id]);
      setEditing(hit.id);
    }
  };

  // The wheel is listened to natively, not passively, so Ctrl and the wheel (and a trackpad pinch,
  // which arrives as one) zoom the board and never the page around it.
  const latest = useRef({ camera, zoomAt });
  latest.current = { camera, zoomAt };
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return undefined;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      const { camera: current, zoomAt: zoom } = latest.current;
      if (event.ctrlKey || event.metaKey) {
        zoom(current.zoom * Math.exp(-event.deltaY * 0.002), [event.clientX - rect.left, event.clientY - rect.top]);
      } else {
        setCamera((now) => ({ ...now, x: now.x + event.deltaX / now.zoom, y: now.y + event.deltaY / now.zoom }));
      }
    };
    // Safari pinches with gesture events of its own; they zoom the board too.
    let gestureZoom = 1;
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      gestureZoom = latest.current.camera.zoom;
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      const gesture = event as Event & { scale?: number; clientX?: number; clientY?: number };
      const rect = svg.getBoundingClientRect();
      const at: [number, number] | undefined = gesture.clientX === undefined ? undefined : [gesture.clientX - rect.left, (gesture.clientY ?? 0) - rect.top];
      latest.current.zoomAt(gestureZoom * (gesture.scale ?? 1), at);
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    svg.addEventListener('gesturestart', onGestureStart);
    svg.addEventListener('gesturechange', onGestureChange);
    return () => {
      svg.removeEventListener('wheel', onWheel);
      svg.removeEventListener('gesturestart', onGestureStart);
      svg.removeEventListener('gesturechange', onGestureChange);
    };
  }, []);

  // Space held for panning is let go of when the page loses the keyboard, so panning never sticks;
  // the pointer is forgotten too, so nothing is inserted where it last crossed the board.
  useEffect(() => {
    const release = () => {
      setSpaceDown(false);
      lastClient.current = null;
    };
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') release();
    };
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // A connector waiting for its second click is dropped when another tool is chosen.
  useEffect(() => {
    if (tool !== 'connector' && dragRef.current?.kind === 'connector') setDrag(null);
    if (tool !== 'select') {
      hover.set(null);
      if (svgRef.current) svgRef.current.style.cursor = '';
    }
  }, [hover, setDrag, tool]);

  // A text object left empty when its editing ends is removed; a draft that never got a
  // character is dropped without ever reaching the board.
  const previousEditing = useRef<string | null>(null);
  useEffect(() => {
    const left = previousEditing.current;
    previousEditing.current = editing;
    if (!left || left === editing) return;
    minHeights.current.delete(left);
    if (draft?.id === left) {
      setDraft(null);
      setDraftWith([]);
      return;
    }
    const object = shared.object(left);
    if (object?.type === 'text' && !(object.text ?? '').trim()) {
      emptiedTexts.current.add(left);
      removeIds([left]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the end of an editing matters
  }, [editing]);

  /**
   * One step back. A text removed because its editing ended empty comes back empty from that
   * step: one more step brings back the text it had, so an undo never leaves an invisible text.
   */
  const undo = () => {
    const gone = [...emptiedTexts.current].filter((id) => !shared.object(id));
    if (!shared.undo()) return;
    if (gone.some((id) => isEmptyText(shared.object(id)))) shared.undo();
  };

  /** One step forward; past the emptying of a text, on to its removal. */
  const redo = () => {
    const written = [...emptiedTexts.current].filter((id) => {
      const object = shared.object(id);
      return object !== undefined && !isEmptyText(object);
    });
    if (!shared.redo()) return;
    if (written.some((id) => isEmptyText(shared.object(id)))) shared.redo();
  };

  // Keyboard and clipboard ------------------------------------------------------------------

  const order = useMemo(() => readingIds(objects), [objects]);
  // What Tab walks through: connectors too, unless the viewer left them out.
  const tabOrder = useMemo(() => (tabConnectors ? order : order.filter((id) => byId.get(id)?.type !== 'connector')), [byId, order, tabConnectors]);

  /** The next object in the Tab order (the previous one when `backward`), selected and brought into view. */
  const walk = (backward: boolean) => {
    if (tabOrder.length === 0) return;
    const at = selection.length === 1 ? tabOrder.indexOf(selection[0]!) : -1;
    const next = tabOrder[(at + (backward ? -1 : 1) + tabOrder.length) % tabOrder.length]!;
    setSelection([next]);
    const object = byId.get(next);
    if (object) bringIntoView(object);
  };

  /**
   * The keys of the floating toolbar, one stop of the Tab order between the selection and the next
   * object: the arrows (and Home, End) move between its controls, Tab walks on to the next object,
   * Shift+Tab and Esc go back to the canvas. Up and Down keep working a menu's value, and Left and
   * Right a text field's caret until it reaches the field's end. True when the key was used.
   */
  const toolbarKey = (event: ReactKeyboardEvent<HTMLDivElement>, toolbar: HTMLElement, target: HTMLElement): boolean => {
    const key = event.key;
    if (key === 'Tab') {
      event.preventDefault();
      rootRef.current?.focus({ preventScroll: true });
      if (!event.shiftKey) walk(false);
      return true;
    }
    if (key === 'Escape') {
      event.preventDefault();
      rootRef.current?.focus({ preventScroll: true });
      return true;
    }
    if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return false;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      const start = target.selectionStart ?? 0;
      const end = target.selectionEnd ?? 0;
      const atStart = start === 0 && end === 0;
      const atEnd = start === target.value.length && end === target.value.length;
      if ((key === 'ArrowLeft' || key === 'Home') && !atStart) return false;
      if ((key === 'ArrowRight' || key === 'End') && !atEnd) return false;
    }
    const controls = [...toolbar.querySelectorAll<HTMLElement>('button, select, input, textarea')].filter((control) => !(control as HTMLButtonElement).disabled);
    const at = controls.indexOf(target);
    if (controls.length === 0 || at < 0) return false;
    const next = key === 'Home' ? 0 : key === 'End' ? controls.length - 1 : (at + (key === 'ArrowRight' ? 1 : -1) + controls.length) % controls.length;
    event.preventDefault();
    controls[next]?.focus();
    return true;
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const floating = toolbarRef.current;
    if (floating && target !== rootRef.current && floating.contains(target) && toolbarKey(event, floating, target)) return;
    if (target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    // AltGr arrives as Ctrl and Alt: the character it types is no command.
    const command = isCommand(event);
    const key = event.key;
    if (target !== rootRef.current && target.closest?.('[role="toolbar"], [role="dialog"]')) {
      // In the main toolbar or a dialog Enter, Space, Tab and the arrows work its controls; Esc goes
      // back to the canvas (and closes a dialog); the commands with Ctrl still apply.
      if (key === 'Escape' && target.closest('[role="toolbar"]')) {
        event.preventDefault();
        rootRef.current?.focus({ preventScroll: true });
        return;
      }
      if (key !== 'Escape' && !command) return;
    }
    if (target !== rootRef.current && !command && key !== 'Escape' && target.closest?.('button, a[href], [role="button"]')) {
      // A button or a link of a panel (the contents, a vote, the timer, a hint) keeps its own
      // Enter, Space and Delete: they click it, and never act on the canvas selection.
      return;
    }
    if ((key === 'F10' && event.shiftKey) || key === 'ContextMenu') {
      // The context menu from the keyboard, at the selection.
      event.preventDefault();
      openMenuForSelection();
      return;
    }
    if (key === 'F10' && event.altKey) {
      // The floating toolbar of the selection, from the keyboard.
      event.preventDefault();
      toolbarRef.current?.querySelector<HTMLElement>('button, select, input')?.focus();
      return;
    }
    const held = dragRef.current;
    if ((key === 'Control' || key === 'Meta' || key === 'Alt') && (held?.kind === 'connector' || held?.kind === 'endpoint')) {
      // Ctrl and Alt change a connector end being drawn even when the pointer stands still.
      event.preventDefault();
      setDrag({ ...held, keys: keysOf(event) });
      return;
    }
    if (key === ' ') {
      setSpaceDown(true);
      event.preventDefault();
      return;
    }
    if (command && !event.shiftKey && !event.altKey && (key.toLowerCase() === 'c' || key.toLowerCase() === 'x')) {
      // The copy or cut event does the work; should it not come (Safari on a canvas with no text
      // selected), the copy is made from here, its text put on the clipboard when the browser allows.
      if (editing || selected.length === 0) return;
      const mode = key.toLowerCase() === 'x' && canEdit ? 'cut' : 'copy';
      pendingCopy.current = mode;
      setTimeout(() => {
        if (pendingCopy.current !== mode) return;
        pendingCopy.current = null;
        copyFromMenu();
        if (mode === 'cut') removeIds(selection);
      }, 0);
      return;
    }
    if (command && key.toLowerCase() === 'z') {
      event.preventDefault();
      if (!canEdit) return;
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if (command && key.toLowerCase() === 'y') {
      event.preventDefault();
      if (canEdit) redo();
      return;
    }
    if (command && key.toLowerCase() === 'd') {
      event.preventDefault();
      duplicate();
      return;
    }
    if (command && key.toLowerCase() === 'a') {
      event.preventDefault();
      setSelection(objects.map((object) => object.id));
      return;
    }
    if (command && keyIs(event, ['/'], 'Slash')) {
      event.preventDefault();
      openPalette();
      return;
    }
    const up = keyIs(event, [']', '}'], 'BracketRight');
    if (command && (up || keyIs(event, ['[', '{'], 'BracketLeft'))) {
      // Ctrl+] and Ctrl+[ step through the drawing order; with Shift, all the way.
      event.preventDefault();
      restack(event.shiftKey ? (up ? 'front' : 'back') : up ? 'forward' : 'backward');
      return;
    }
    const direction = arrowDirection(key);
    const only = selected.length === 1 ? selected[0] : undefined;
    if (command && event.shiftKey && direction) {
      // Ctrl+Shift+Arrow lines the selection up by that edge.
      event.preventDefault();
      alignSelection(direction === 'left' ? 'left' : direction === 'right' ? 'right' : direction === 'up' ? 'top' : 'bottom');
      return;
    }
    if (command && direction) {
      // Ctrl+Arrow: the next object in that direction, connected; pressed again, a chain.
      event.preventDefault();
      if (canEdit && isNode(only)) quickCreate(only, direction, { edit: false, connect: true });
      return;
    }
    if (command) return;
    if (event.altKey && direction) {
      // Alt+Arrow walks along the connectors; never the browser's history.
      event.preventDefault();
      // On a connector: left or up goes to the object at its start, right or down to the one at its end.
      const end = only?.type === 'connector' ? (direction === 'left' || direction === 'up' ? only.from : only.to) : null;
      const next = end ? ('objectId' in end ? (byId.get(end.objectId) ?? null) : null) : only ? neighbourInDirection(objects, only, direction) : null;
      if (next) {
        setSelection([next.id]);
        bringIntoView(next);
      }
      return;
    }
    if (key === 'Tab') {
      // With a selection, Tab goes to its floating toolbar first; Tab there walks on (see toolbarKey).
      const first = !event.shiftKey && target === rootRef.current ? toolbarRef.current?.querySelector<HTMLElement>('button:not(:disabled), select, input, textarea') : null;
      if (first) {
        event.preventDefault();
        first.focus();
        return;
      }
      if (tabOrder.length === 0) return;
      event.preventDefault();
      walk(event.shiftKey);
      return;
    }
    if (key === 'Escape' && (held?.kind === 'connector' || held?.kind === 'dot' || held?.kind === 'endpoint')) {
      // Esc drops the connector being drawn and keeps the tool for the next one.
      setDrag(null);
      resetDwell();
      return;
    }
    if (key === 'Escape') {
      setMenu(null);
      setEditing(null);
      setSelection([]);
      setShortcuts(false);
      setFrameDelete(null);
      setShapeMenu(false);
      setLocked(false);
      setTool('select');
      return;
    }
    if ((key === 'Enter' || key === 'F2') && selected.length === 1 && canEdit && editsText(selected[0])) {
      // Enter, or F2 as in a file manager, edits the text of the selected object: a note, a shape,
      // a text, a frame's title or a connector's label (an image or a pen stroke has none).
      event.preventDefault();
      setEditing(selected[0]!.id);
      return;
    }
    if ((key === 'Delete' || key === 'Backspace') && canEdit) {
      event.preventDefault();
      deleteSelection();
      return;
    }
    if (key.startsWith('Arrow') && selected.length > 0 && canEdit) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
      const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
      moveBy(moveSet(selection), dx, dy);
      return;
    }
    // Every key below types a character: with the single-key shortcuts off none of them acts, and
    // Enter is the way into a text.
    if (!singleKeys) return;
    if (event.shiftKey && (event.code === 'Digit1' || event.code === 'Digit2')) {
      if (event.code === 'Digit1') fitView();
      else zoomToSelection();
      return;
    }
    if (canEdit && tool === 'select' && holdsText(only) && key !== ' ' && typesCharacter(event)) {
      // Typing on a selected note, shape or text starts editing it: the character replaces its text.
      // Only with the select tool: with a creation or the connector tool on, C, Q and the tool keys
      // keep their meaning, and Enter edits the selected object.
      event.preventDefault();
      shared.stopCapturing();
      writeText(only, key);
      setEditing(only.id);
      return;
    }
    if (key === '?') {
      setShortcuts(true);
      return;
    }
    if (key === '+' || key === '=') {
      zoomAt(nextZoom(camera.zoom, 1));
      return;
    }
    if (key === '-') {
      zoomAt(nextZoom(camera.zoom, -1));
      return;
    }
    if (key === '!') {
      fitView();
      return;
    }
    if (key === '@') {
      zoomToSelection();
      return;
    }
    const lower = key.toLowerCase();
    if (lower === 'c' && tool === 'connector' && canEdit) {
      // C again goes through the routes of the next connectors.
      setConnectorStyle((style) => ({ ...style, route: ROUTES[(ROUTES.indexOf(style.route) + 1) % ROUTES.length]! }));
      return;
    }
    if (lower === 'l') {
      connectSelected();
      return;
    }
    if (lower === 'q' && canEdit) {
      setLocked((value) => !value);
      return;
    }
    const shapeKey = GEOMETRY_KEYS[lower];
    if (shapeKey && canEdit) {
      setGeometry(shapeKey);
      setTool('shape');
      return;
    }
    const chosen = TOOL_KEYS[lower];
    if (chosen && (canEdit || chosen === 'select' || chosen === 'hand')) {
      if (chosen === 'image') fileRef.current?.click();
      else setTool(chosen);
    }
  };

  /** The quick insert palette, inserting at the pointer, beside the selection or in the middle of the view. */
  const openPalette = (emoji = false) => {
    if (!canEdit) return;
    setShapeMenu(false);
    setPalette({ at: insertionPoint(), emoji });
  };

  /** The palette closed: the canvas takes the keyboard back, unless the person moved it elsewhere. */
  const closePalette = (refocus: boolean) => {
    setPalette(null);
    if (refocus) rootRef.current?.focus({ preventScroll: true });
  };

  /** The shortcuts dialog closed, by its button, Esc or a key: the canvas takes the keyboard back. */
  const closeShortcuts = () => {
    setShortcuts(false);
    rootRef.current?.focus({ preventScroll: true });
  };

  /** Esc closes the shortcuts dialog from any of its controls; Tab and Shift+Tab stay inside it. */
  const onShortcutsKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeShortcuts();
      return;
    }
    if (event.key !== 'Tab') return;
    const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')];
    if (controls.length === 0) return;
    const at = controls.indexOf(document.activeElement as HTMLElement);
    const next = event.shiftKey ? (at <= 0 ? controls.length - 1 : at - 1) : at === controls.length - 1 ? 0 : at + 1;
    event.preventDefault();
    event.stopPropagation();
    controls[next]?.focus();
  };

  // Context menu --------------------------------------------------------------------------------

  /** The context menu at a point of the screen: on an object it acts on the selection (the object joins it), elsewhere on the canvas. */
  const openMenuAt = (clientX: number, clientY: number) => {
    const point = toBoard(clientX, clientY);
    const hit = objectAt(objects, point, slack, lineSlack, frameReach);
    if (hit && !selection.includes(hit.id)) setSelection([hit.id]);
    if (!hit) setSelection([]);
    if (editing) setEditing(null);
    setShapeMenu(false);
    setMenu({ x: clientX, y: clientY, at: point, onObject: hit !== null });
  };

  /** The context menu from the keyboard: at the middle of the selection, else of the view. */
  const openMenuForSelection = () => {
    // The menu takes coordinates of the window: the canvas's corner is added to its own.
    const rect = svgRef.current?.getBoundingClientRect();
    const [left, top] = [rect?.left ?? 0, rect?.top ?? 0];
    const extent = selectionExtent(selection);
    if (!extent) {
      setMenu({ x: left + size.width / 2, y: top + size.height / 2, at: viewportCentre(), onObject: false });
      return;
    }
    const centre = centreOf(extent);
    setMenu({ x: left + (centre[0] - camera.x) * camera.zoom, y: top + (centre[1] - camera.y) * camera.zoom, at: centre, onObject: true });
  };

  const closeMenu = useCallback((refocus: boolean) => {
    setMenu(null);
    if (refocus) rootRef.current?.focus({ preventScroll: true });
  }, []);

  const onContextMenu = (event: ReactMouseEvent<SVGSVGElement>) => {
    event.preventDefault();
    cancelLongPress();
    if (rightClickDropped.current || dragRef.current?.kind === 'connector') {
      // A right click lets go of a connector being drawn, and opens nothing.
      rightClickDropped.current = false;
      setDrag(null);
      return;
    }
    // A touch browser's own long press: the drag the press began gives way to the menu.
    if (dragRef.current) {
      setDrag(null);
      pointers.current.clear();
    }
    openMenuAt(event.clientX, event.clientY);
  };

  /** The entries of the context menu: what acts on the selection, or on the canvas at the menu's point. */
  const menuItems = (at: BoardPoint, onObject: boolean): BoardMenuItem[] => {
    const keys = labels.keys;
    if (!onObject || selected.length === 0) {
      return [
        ...(canEdit
          ? [
              pasteMenuItem(labels, { internal: lastCopy.current !== null, label: labels.pasteHere, run: () => pasteFromMenu(at) }),
              { id: 'note', label: labels.addNoteHere, run: () => insertNote('yellow', at) },
              {
                id: 'insert',
                label: labels.insertHere,
                // The entry opens its submenu; it runs nothing itself.
                run: () => undefined,
                submenu: [
                  { id: 'insertShape', label: labels.tools.shape, run: () => insertShape(geometry, at) },
                  { id: 'insertText', label: labels.tools.text, run: () => create('text', at, at) },
                  { id: 'insertFrame', label: labels.tools.frame, run: () => create('frame', at, at) },
                ],
              },
            ]
          : []),
        { id: 'selectAll', label: labels.selectAll, shortcut: 'Ctrl+A', separator: canEdit, run: () => setSelection(objects.map((object) => object.id)) },
        { id: 'fit', label: labels.fitView, shortcut: `${keys.shift}+1`, run: fitView },
      ];
    }
    const only = selected.length === 1 ? selected[0]! : null;
    const items: BoardMenuItem[] = [];
    if (canEdit) {
      items.push({
        id: 'cut',
        label: labels.cut,
        shortcut: 'Ctrl+X',
        run: () => {
          copyFromMenu();
          removeIds(selection);
        },
      });
    }
    items.push({ id: 'copy', label: labels.copy, shortcut: 'Ctrl+C', run: copyFromMenu });
    if (!canEdit) return items;
    items.push(
      pasteMenuItem(labels, { internal: lastCopy.current !== null, run: () => pasteFromMenu(pointerPoint() ?? at) }),
      { id: 'duplicate', label: labels.duplicate, shortcut: 'Ctrl+D', run: duplicate },
      { id: 'forward', label: labels.bringForward, shortcut: 'Ctrl+]', separator: true, run: () => restack('forward') },
      { id: 'backward', label: labels.sendBackward, shortcut: 'Ctrl+[', run: () => restack('backward') },
      { id: 'front', label: labels.bringToFront, shortcut: `Ctrl+${keys.shift}+]`, run: () => restack('front') },
      { id: 'back', label: labels.sendToBack, shortcut: `Ctrl+${keys.shift}+[`, run: () => restack('back') },
    );
    const extras: BoardMenuItem[] = [];
    if (selected.filter(isBoxed).length === 2) extras.push({ id: 'connect', label: labels.connect, shortcut: 'L', run: connectSelected });
    if (only && (holdsText(only) || only.type === 'frame' || only.type === 'connector')) extras.push({ id: 'edit', label: labels.editText, shortcut: keys.enter, run: () => setEditing(only.id) });
    if (only?.type === 'image') extras.push({ id: 'altText', label: labels.editAltText, run: () => setAltFocus((value) => value + 1) });
    if (extras[0]) extras[0].separator = true;
    items.push(...extras, { id: 'delete', label: labels.delete, shortcut: deleteKeyHint(keys.delete), separator: true, run: deleteSelection });
    return items;
  };

  const onKeyUp = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === ' ') setSpaceDown(false);
    const held = dragRef.current;
    if ((event.key === 'Control' || event.key === 'Meta' || event.key === 'Alt') && (held?.kind === 'connector' || held?.kind === 'endpoint')) {
      event.preventDefault();
      setDrag({ ...held, keys: keysOf(event) });
    }
  };

  const clipboardOf = (chosen: BoardObject[]): BoardClipboard => {
    const paths = new Set(chosen.filter((object) => object.type === 'image').map((object) => (object as { media: string }).media));
    const media = [...paths].flatMap((path) => {
      const bytes = shared.mediaBytes(path);
      // Every image a board takes is copied with its bytes, so it pastes whole into another board.
      if (!bytes || bytes.length > MAX_BOARD_IMAGE_BYTES) return [];
      let binary = '';
      bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
      return [{ path, base64: btoa(binary) }];
    });
    return { format: 'rely-board', objects: chosen, media };
  };

  const onCopy = (event: ReactClipboardEvent<HTMLDivElement>) => {
    pendingCopy.current = null;
    if (editing || selected.length === 0 || insideControls(event.target)) return;
    event.preventDefault();
    const chosen = withMembers(selected);
    const copy = clipboardOf(chosen);
    const text = chosen.map(textOf).filter(Boolean).join('\n');
    lastCopy.current = { copy, text };
    event.clipboardData.setData(BOARD_CLIPBOARD_TYPE, JSON.stringify(copy));
    event.clipboardData.setData('text/plain', text);
  };

  /** A copy for the context menu: kept for its Paste, its text put on the system clipboard when the browser allows. */
  const copyFromMenu = () => {
    if (selected.length === 0) return;
    const chosen = withMembers(selected);
    const text = chosen.map(textOf).filter(Boolean).join('\n');
    lastCopy.current = { copy: clipboardOf(chosen), text };
    try {
      void globalThis.navigator?.clipboard?.writeText?.(text)?.catch(() => undefined);
    } catch {
      // The board copy above is enough for a paste on a board.
    }
  };

  /** Notes or a text made from pasted or dropped text; one that lands in a frame joins it. */
  const addPastedText = (text: string, at: BoardPoint) => {
    const added = pastedText(text, at);
    add(added, true, () => settleFrames(looseIds(added), new Set()));
  };

  /** Board objects copied, pasted with new ids, their box's corner at `at`; one step. */
  const pasteBoard = (copied: BoardClipboard, at: BoardPoint) => {
    // The copy is untrusted: only what normalises as a board is kept.
    const box = unionOf(copied.objects.map(extentOf).filter((extent): extent is BoardBounds => extent !== null));
    const offset: BoardPoint = box ? [Math.round(at[0] - box.x), Math.round(at[1] - box.y)] : [24, 24];
    let clean = copiesOf(copied.objects, offset);
    try {
      const { board: normalised } = normaliseBoard({ formatVersion: '1.0', objects: clean });
      clean = normalised.objects ?? [];
    } catch {
      clean = [];
    }
    if (clean.length === 0) return;
    // The images and the objects showing them travel in one change; a loose object pasted in a frame joins it.
    const loose = looseIds(clean);
    add(clean, true, () => {
      settleFrames(loose, new Set());
      for (const item of copied.media) {
        try {
          const binary = atob(item.base64);
          const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
          if (/^media\/[0-9a-f]{64}\.(png|jpg|gif|webp)$/.test(item.path)) shared.addMedia(item.path, bytes);
        } catch {
          // A broken image is left out; its object shows a placeholder.
        }
      }
    });
  };

  /**
   * The context menu's Paste, as Ctrl+V would: the system clipboard first. While it still holds the
   * text this editor's last copy put there, that copy is pasted as board objects; anything copied
   * since (in another application too) is pasted as text. When the system clipboard cannot be
   * read, the last copy is pasted.
   */
  const pasteFromMenu = (at: BoardPoint) => {
    if (!canEdit) return;
    const own = lastCopy.current;
    const fallback = () => {
      if (own) pasteBoard(own.copy, at);
    };
    let reading: Promise<string> | undefined;
    try {
      reading = globalThis.navigator?.clipboard?.readText?.();
    } catch {
      reading = undefined;
    }
    if (!reading) {
      fallback();
      return;
    }
    reading.then(
      (text) => {
        if (own && text === own.text) pasteBoard(own.copy, at);
        else if (text.trim()) addPastedText(text, at);
      },
      fallback,
    );
  };

  const onCut = (event: ReactClipboardEvent<HTMLDivElement>) => {
    pendingCopy.current = null;
    if (editing || selected.length === 0 || !canEdit || insideControls(event.target)) return;
    onCopy(event);
    removeIds(selection);
  };

  const onPaste = (event: ReactClipboardEvent<HTMLDivElement>) => {
    if (editing || !canEdit || insideControls(event.target)) return;
    const data = event.clipboardData;
    // At the local pointer, alone or in a room; the middle of the view when it is off the board.
    const at: BoardPoint = pointerPoint() ?? viewportCentre();
    const copied = parseClipboard(data.getData(BOARD_CLIPBOARD_TYPE));
    if (copied) {
      event.preventDefault();
      pasteBoard(copied, at);
      return;
    }
    const files = [...data.files].filter((file) => file.type.startsWith('image/') || file.name);
    if (files.length > 0) {
      event.preventDefault();
      for (const file of files) void file.arrayBuffer().then((buffer) => insertImage(new Uint8Array(buffer), at));
      return;
    }
    const html = data.getData('text/html');
    const own = lastCopy.current;
    const plain = data.getData('text/plain');
    if (own && plain === own.text && (plain !== '' || !html)) {
      // The text this editor's last copy put on the clipboard, with no board of its own (a copy
      // made without a copy event, as in Safari): that copy is pasted as board objects.
      event.preventDefault();
      pasteBoard(own.copy, at);
      return;
    }
    const text = plain || (html ? htmlText(html) : '');
    if (text.trim()) {
      event.preventDefault();
      addPastedText(text, at);
    }
  };

  // Text editing ----------------------------------------------------------------------------

  const editedObject = editing ? (byId.get(editing) ?? (draft?.id === editing ? draft : undefined)) : undefined;
  const editText = (value: string) => {
    if (editedObject) writeText(editedObject, value);
  };

  /** The text of `editedObject` set to `value`, within its limit; a text object's height follows. */
  function writeText(editedObject: BoardObject, value: string) {
    const limit = editedObject.type === 'frame' || editedObject.type === 'connector' ? 200 : 5000;
    if (value.length > limit) setNotice(labels.textLimit);
    const text = value.slice(0, limit);
    if (editedObject.type === 'frame') shared.updateObject(editedObject.id, { title: text.replace(/\n/g, ' ') });
    else if (editedObject.type === 'connector') shared.updateObject(editedObject.id, { label: text });
    else if (editedObject.type === 'text') {
      let height = editedObject.height;
      try {
        height = Math.ceil(boardTextHeight(text, { fontFamily: editedObject.fontFamily, bold: editedObject.bold, italic: editedObject.italic, fontSize: editedObject.fontSize ?? 24 }, editedObject.width));
      } catch {
        // Keep the height when the runtime is not there.
      }
      height = Math.max(height, minHeights.current.get(editedObject.id) ?? 0, 1);
      if (!byId.has(editedObject.id)) {
        // The draft's first character: the object reaches the board, with the arrow of a quick
        // create routed to it, as one step to undo.
        if (text.length === 0) return;
        const object = { ...editedObject, text, height } as BoardObject;
        const placed = new Map([...byId, [object.id, object]]);
        const companions = draftWith
          .filter((item) => item.type !== 'connector' || [item.from, item.to].every((end) => !('objectId' in end) || placed.has(end.objectId)))
          .map((item) => (item.type === 'connector' ? { ...item, points: routed(item, placed) } : item));
        if (!add([object, ...companions], false)) return;
        setDraft(null);
        setDraftWith([]);
        setSelection([object.id]);
        return;
      }
      shared.updateObject(editedObject.id, { text, height });
    } else shared.updateObject(editedObject.id, { text });
  }

  // The caret goes to the end of the text whenever an editing starts.
  useEffect(() => {
    const element = editorRef.current;
    if (element) element.setSelectionRange?.(element.value.length, element.value.length);
  }, [editing]);

  const editor = (() => {
    if (!editedObject || !canEdit || !editsText(editedObject)) return null;
    const value = textOf(editedObject);
    let box: BoardBounds | null;
    let rotation = 0;
    let fontSize = 16;
    let color = '#1F2328';
    let align: 'left' | 'center' | 'right' = 'left';
    if (editedObject.type === 'connector') {
      // Centred where the label is drawn: the middle of the route, as the renderer finds it.
      const middle = routeMiddle(editedObject) ?? [0, 0];
      box = { x: middle[0] - 100, y: middle[1] - 16, width: 200, height: 32 };
      fontSize = 14;
      align = 'center';
    } else if (editedObject.type === 'frame') {
      box = { x: editedObject.x, y: editedObject.y - 32, width: Math.max(200, editedObject.width / 2), height: 26 };
      fontSize = 16;
    } else {
      box = boundsOf(editedObject);
      rotation = rotationOf(editedObject);
      const layout = textLayout(editedObject);
      fontSize = layout?.fontSize ?? (editedObject as { fontSize?: number }).fontSize ?? 24;
      if (editedObject.type === 'note') {
        color = BOARD_PALETTE[editedObject.color ?? 'yellow'].text;
        align = editedObject.textAlign ?? 'center';
      } else if (editedObject.type === 'shape') {
        color = editedObject.fill && editedObject.fill !== 'none' ? BOARD_PALETTE[editedObject.fill].text : '#1F2328';
        align = 'center';
      } else if (editedObject.type === 'text') {
        color = BOARD_PALETTE[editedObject.color ?? 'black'].hex;
      }
    }
    if (!box) return null;
    const padding = editedObject.type === 'note' ? 12 : editedObject.type === 'shape' ? 8 : 0;
    return (
      <textarea
        className="rely-board-text-editor"
        aria-label={editedObject.type === 'frame' ? labels.title : editedObject.type === 'connector' ? labels.label : labels.tools[editedObject.type as 'note' | 'shape' | 'text']}
        // eslint-disable-next-line jsx-a11y/no-autofocus -- the person asked to type here
        autoFocus
        value={value}
        maxLength={editedObject.type === 'frame' || editedObject.type === 'connector' ? 200 : 5000}
        onChange={(event) => editText(event.target.value)}
        onBlur={() => {
          shared.stopCapturing();
          setEditing(null);
        }}
        ref={editorRef}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            setEditing(null);
            rootRef.current?.focus();
          } else if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && (editedObject.type === 'frame' || editedObject.type === 'connector')) {
            // A frame's title and a connector's label are one line: Enter finishes them
            // (Shift+Enter still breaks a connector's label).
            event.preventDefault();
            shared.stopCapturing();
            setEditing(null);
            rootRef.current?.focus();
          } else if (event.key === 'Tab' && !event.shiftKey && editedObject.type === 'note') {
            // Tab: the next note to the right, typed in at once.
            event.preventDefault();
            shared.stopCapturing();
            nextNote(editedObject);
          } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && (editedObject.type === 'shape' || editedObject.type === 'note')) {
            // Ctrl+Enter: the next shape to the right, connected, typed in at once.
            event.preventDefault();
            shared.stopCapturing();
            quickCreate(editedObject, 'right', { edit: true, connect: true });
          }
        }}
        style={{
          left: (box.x - camera.x) * camera.zoom,
          top: (box.y - camera.y) * camera.zoom,
          width: box.width * camera.zoom,
          height: box.height * camera.zoom,
          padding: padding * camera.zoom,
          fontSize: fontSize * camera.zoom,
          lineHeight: 1.25,
          color,
          textAlign: align,
          fontFamily: editedObject.type === 'text' && editedObject.fontFamily === 'serif' ? "'Liberation Serif', serif" : editedObject.type === 'text' && editedObject.fontFamily === 'mono' ? "'Liberation Mono', monospace" : "'Liberation Sans', Arial, sans-serif",
          fontWeight: editedObject.type === 'text' && editedObject.bold ? 700 : editedObject.type === 'frame' ? 700 : 400,
          fontStyle: editedObject.type === 'text' && editedObject.italic ? 'italic' : 'normal',
          transform: rotation ? `rotate(${rotation}deg)` : undefined,
        }}
      />
    );
  })();

  // Drawing ---------------------------------------------------------------------------------

  const viewBox = { x: camera.x, y: camera.y, width: size.width / camera.zoom, height: size.height / camera.zoom };
  const margin = 200 / camera.zoom;
  const visibleArea = { x: viewBox.x - margin, y: viewBox.y - margin, width: viewBox.width + 2 * margin, height: viewBox.height + 2 * margin };
  const drawn = useMemo(() => {
    const frames = objects.filter((object) => object.type === 'frame');
    const rest = objects.filter((object) => object.type !== 'frame');
    return [...frames, ...rest];
  }, [objects]);
  const lastVote = board.votes?.[board.votes.length - 1];
  const totals = useMemo(() => new Map((lastVote?.totals ?? []).map((total) => [total.objectId, total.count])), [lastVote]);
  const myVotes = running && canVote ? shared.ballot(voter) : [];

  const peers = useMemo(() => {
    if (!awareness) return [];
    const list: { client: number; name: string; color: string; presence: BoardPresence }[] = [];
    for (const [client, state] of awareness.getStates()) {
      const user = (state as { user?: { name?: string; color?: string } }).user;
      const presence = ((state as { board?: BoardPresence }).board ?? {}) as BoardPresence;
      list.push({ client, name: String(user?.name ?? ''), color: String(user?.color ?? '#57606a'), presence });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- presence changes bump the render
  }, [awareness, awareness?.getStates().size, drag, selection]);

  const backgroundPattern = board.canvas?.background ?? 'dots';
  const gridStep = 24;

  const selectionOutline = (object: BoardObject, color: string, key: string) => {
    const extent = extentOf(object);
    if (!extent) return null;
    if (isBoxed(object) && rotates(object) && rotationOf(object) !== 0) {
      const bounds = boundsOf(object)!;
      return (
        <rect
          key={key}
          x={bounds.x - 3 / camera.zoom}
          y={bounds.y - 3 / camera.zoom}
          width={bounds.width + 6 / camera.zoom}
          height={bounds.height + 6 / camera.zoom}
          transform={`rotate(${rotationOf(object)} ${bounds.x + bounds.width / 2} ${bounds.y + bounds.height / 2})`}
          fill="none"
          stroke={color}
          strokeWidth={2 / camera.zoom}
          pointerEvents="none"
        />
      );
    }
    return (
      <rect
        key={key}
        x={extent.x - 3 / camera.zoom}
        y={extent.y - 3 / camera.zoom}
        width={extent.width + 6 / camera.zoom}
        height={extent.height + 6 / camera.zoom}
        fill="none"
        stroke={color}
        strokeWidth={2 / camera.zoom}
        pointerEvents="none"
      />
    );
  };

  const handles = (() => {
    if (!canEdit || selected.length !== 1 || editing || tool !== 'select') return null;
    const object = selected[0]!;
    // On a finger each handle gets an invisible target of 20 pixels around it.
    const target = 20 / camera.zoom;
    if (object.type === 'connector') {
      const points = object.points ?? [];
      if (points.length < 2) return null;
      return (['from', 'to'] as const).map((end) => {
        const point = end === 'from' ? points[0]! : points[points.length - 1]!;
        return (
          <g key={end}>
            {coarse && <circle data-endpoint={end} className="rely-board-hit-target" cx={point[0]} cy={point[1]} r={target / 2} fill="transparent" style={{ cursor: 'crosshair' }} />}
            <circle data-endpoint={end} className="rely-board-handle" cx={point[0]} cy={point[1]} r={7 / camera.zoom} fill="#FFFFFF" stroke={SELECTION_COLOR} strokeWidth={2 / camera.zoom} style={{ cursor: 'crosshair' }} />
          </g>
        );
      });
    }
    const bounds = boundsOf(object)!;
    const rotation = rotationOf(object);
    const centre = centreOf(bounds);
    const size = 10 / camera.zoom;
    const items = (Object.keys(HANDLES) as Handle[]).map((handle) => {
      const [hx, hy] = HANDLES[handle];
      const point = turn([centre[0] + (hx * bounds.width) / 2, centre[1] + (hy * bounds.height) / 2], centre, rotation);
      return (
        <g key={handle}>
          {coarse && <rect data-handle={handle} className="rely-board-hit-target" x={point[0] - target / 2} y={point[1] - target / 2} width={target} height={target} fill="transparent" style={{ cursor: `${handle}-resize` }} />}
          <rect data-handle={handle} className="rely-board-handle" x={point[0] - size / 2} y={point[1] - size / 2} width={size} height={size} fill="#FFFFFF" stroke={SELECTION_COLOR} strokeWidth={1.5 / camera.zoom} style={{ cursor: `${handle}-resize` }} />
        </g>
      );
    });
    if (rotates(object)) {
      // Above the top connection dot, never on it.
      const point = turn([centre[0], bounds.y - 36 / camera.zoom], centre, rotation);
      items.push(
        <g key="rotate">
          {coarse && <circle data-handle="rotate" className="rely-board-hit-target" cx={point[0]} cy={point[1]} r={target / 2} fill="transparent" style={{ cursor: 'grab' }} />}
          <circle data-handle="rotate" className="rely-board-handle" cx={point[0]} cy={point[1]} r={7 / camera.zoom} fill="#FFFFFF" stroke={SELECTION_COLOR} strokeWidth={1.5 / camera.zoom} style={{ cursor: 'grab' }} />
        </g>,
      );
    }
    return items;
  })();

  /** The box around several selected objects, with eight handles that resize them together. */
  const groupHandles = (() => {
    if (!canEdit || selected.length < 2 || editing || tool !== 'select' || (drag && drag.kind !== 'groupResize')) return null;
    const box = selectionExtent(selection);
    if (!box) return null;
    const gap = 4 / camera.zoom;
    const handleSize = 10 / camera.zoom;
    const target = 20 / camera.zoom;
    const outer = { x: box.x - gap, y: box.y - gap, width: box.width + 2 * gap, height: box.height + 2 * gap };
    return (
      <g className="rely-board-group-box">
        <rect x={outer.x} y={outer.y} width={outer.width} height={outer.height} fill="none" stroke={SELECTION_COLOR} strokeWidth={1 / camera.zoom} strokeDasharray={`${4 / camera.zoom}`} pointerEvents="none" />
        {(Object.keys(HANDLES) as Handle[]).map((handle) => {
          const [hx, hy] = HANDLES[handle];
          const x = outer.x + ((hx + 1) / 2) * outer.width;
          const y = outer.y + ((hy + 1) / 2) * outer.height;
          return (
            <g key={handle}>
              {coarse && <rect data-group-handle={handle} className="rely-board-hit-target" x={x - target / 2} y={y - target / 2} width={target} height={target} fill="transparent" style={{ cursor: `${handle}-resize` }} />}
              <rect data-group-handle={handle} className="rely-board-handle" x={x - handleSize / 2} y={y - handleSize / 2} width={handleSize} height={handleSize} fill="#FFFFFF" stroke={SELECTION_COLOR} strokeWidth={1.5 / camera.zoom} style={{ cursor: `${handle}-resize` }} />
            </g>
          );
        })}
      </g>
    );
  })();

  /** The guides a dragged object lines up with, across the view, in the overlay. */
  const guideLines = guides && (
    <g className="rely-board-guides" pointerEvents="none">
      {guides.vertical.map((x) => (
        <line key={`v${x}`} x1={x} y1={viewBox.y} x2={x} y2={viewBox.y + viewBox.height} stroke={GUIDE_COLOR} strokeWidth={1 / camera.zoom} />
      ))}
      {guides.horizontal.map((y) => (
        <line key={`h${y}`} x1={viewBox.x} y1={y} x2={viewBox.x + viewBox.width} y2={y} stroke={GUIDE_COLOR} strokeWidth={1 / camera.zoom} />
      ))}
    </g>
  );

  /** A ring around the selection that shows only while the canvas has the keyboard focus. */
  const focusRing = (() => {
    const box = canEdit || selected.length > 0 ? selectionExtent(selection) : null;
    if (!box) return null;
    const gap = 8 / camera.zoom;
    return (
      <rect
        className="rely-board-focus-ring"
        x={box.x - gap}
        y={box.y - gap}
        width={box.width + 2 * gap}
        height={box.height + 2 * gap}
        rx={4 / camera.zoom}
        fill="none"
        stroke={SELECTION_COLOR}
        strokeWidth={2 / camera.zoom}
        strokeDasharray={`${6 / camera.zoom} ${3 / camera.zoom}`}
        pointerEvents="none"
      />
    );
  })();

  /** What a screen reader is told of the selection: its kind and text, its place in the Tab order, what it is connected to. */
  const describeSelection = (): string => {
    if (selection.length === 0) return '';
    if (selection.length > 1) return labels.announceMany(selection.length);
    const object = byId.get(selection[0]!);
    if (!object) return '';
    const kindOf = (item: BoardObject) => (item.type === 'ink' ? labels.tools.pen : labels.tools[item.type]);
    const nameOf = (item: BoardObject) => textOf(item).trim().slice(0, 80) || kindOf(item);
    const position = tabOrder.indexOf(object.id);
    const total = tabOrder.length;
    const text = object.type === 'image' ? object.altText?.trim() || labels.imageWithoutDescription : textOf(object).trim().slice(0, 200);
    const said = labels.announceObject(kindOf(object), text, position + 1 || 1, Math.max(total, 1));
    if (object.type === 'connector') {
      const end = (endpoint: BoardEndpoint) => {
        const target = 'objectId' in endpoint ? byId.get(endpoint.objectId) : undefined;
        return target ? nameOf(target) : labels.freeEnd;
      };
      return `${said}, ${labels.connectorBetween(end(object.from), end(object.to))}`;
    }
    const names: string[] = [];
    for (const connector of connectorsOf(objects, new Set([object.id]))) {
      for (const end of [connector.from, connector.to]) {
        if (!('objectId' in end) || end.objectId === object.id) continue;
        const other = byId.get(end.objectId);
        if (other) names.push(nameOf(other));
      }
    }
    return names.length > 0 ? `${said}, ${labels.connectedTo([...new Set(names)])}` : said;
  };
  // Said once when the selection changes, never again while it stays: typing in the selected note,
  // a peer's edit or a connector routed again would otherwise read the whole object out each time.
  const [announcement, setAnnouncement] = useState('');
  const selectionKey = selection.join(' ');
  useEffect(() => {
    setAnnouncement(describeSelection());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new selection is announced
  }, [selectionKey]);

  // The floating toolbar's size, measured after it is drawn, places it next time.
  useLayoutEffect(() => {
    const rect = toolbarRef.current?.getBoundingClientRect();
    const next = { width: Math.round(rect?.width ?? 0), height: Math.round(rect?.height ?? 0) };
    if (next.width !== toolbarSize.width || next.height !== toolbarSize.height) setToolbarSize(next);
  });

  // The context menu's "alternative text" puts the focus in the field of the floating toolbar.
  useEffect(() => {
    if (altFocus > 0) toolbarRef.current?.querySelector<HTMLInputElement>('[data-field="alt-text"]')?.focus();
  }, [altFocus]);

  /** The object a connector end is about to bind to: an accent outline and its four sides, the chosen one filled. */
  const targetHighlight = (target: Exclude<BoardObject, BoardConnector>, end: BoardEndpoint) => {
    const chosen = 'objectId' in end ? end.anchor : undefined;
    return (
      <g className="rely-board-connect-target">
        {selectionOutline(target, SELECTION_COLOR, 'target')}
        {target.type !== 'frame' &&
          BOARD_SIDES.map((side) => {
            const [x, y] = anchorPoint(target, side);
            return <circle key={side} data-anchor={side} cx={x} cy={y} r={DOT_RADIUS / camera.zoom} fill={chosen === side ? SELECTION_COLOR : '#FFFFFF'} stroke={SELECTION_COLOR} strokeWidth={1.5 / camera.zoom} />;
          })}
      </g>
    );
  };

  /** The connector being drawn as it will be made: its real route, style and the target it binds to. */
  const connectorPreview = (connector: BoardConnector, target: Exclude<BoardObject, BoardConnector> | null, end: BoardEndpoint, ghost: BoardBounds | null) => (
    <g className="rely-board-connector-preview" data-points={JSON.stringify(connector.points ?? [])} pointerEvents="none">
      {target && targetHighlight(target, end)}
      {ghost && <rect className="rely-board-ghost" x={ghost.x} y={ghost.y} width={ghost.width} height={ghost.height} fill="rgba(37, 99, 235, 0.06)" stroke={SELECTION_COLOR} strokeWidth={1.5 / camera.zoom} strokeDasharray={`${6 / camera.zoom}`} />}
      <BoardObjectView object={connector} />
    </g>
  );

  const preview = (() => {
    if (!drag) return null;
    const stroke = 1.5 / camera.zoom;
    switch (drag.kind) {
      case 'marquee':
      case 'create': {
        const box = { x: Math.min(drag.start[0], drag.current[0]), y: Math.min(drag.start[1], drag.current[1]), width: Math.abs(drag.current[0] - drag.start[0]), height: Math.abs(drag.current[1] - drag.start[1]) };
        return <rect x={box.x} y={box.y} width={box.width} height={box.height} fill="rgba(37, 99, 235, 0.08)" stroke={SELECTION_COLOR} strokeWidth={stroke} strokeDasharray={`${4 / camera.zoom}`} pointerEvents="none" />;
      }
      case 'connector': {
        if (Math.hypot(drag.current[0] - drag.start[0], drag.current[1] - drag.start[1]) * camera.zoom < CLICK_DISTANCE) return null;
        const { connector, target } = tentative(drag);
        // Dragged from a dot onto empty space: the copy the drop will add, under the pointer.
        const source = 'objectId' in drag.from ? byId.get(drag.from.objectId) : undefined;
        const ghost = drag.dot && !target && !drag.keys.free && isNode(source) ? { x: drag.current[0] - source.width / 2, y: drag.current[1] - source.height / 2, width: source.width, height: source.height } : null;
        return connectorPreview(connector, target, connector.to, ghost);
      }
      case 'endpoint': {
        if (Math.hypot(drag.current[0] - drag.start[0], drag.current[1] - drag.start[1]) * camera.zoom < CLICK_DISTANCE) return null;
        const next = movedEnd(drag);
        if (!next) return null;
        const end = next[drag.end];
        const target = 'objectId' in end ? (byId.get(end.objectId) as Exclude<BoardObject, BoardConnector> | undefined) ?? null : null;
        return connectorPreview(next, target, end, null);
      }
      case 'ink':
        return <polyline points={drag.points.map((point) => `${point[0]},${point[1]}`).join(' ')} fill="none" stroke={BOARD_PALETTE[penColor].hex} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />;
      default:
        return null;
    }
  })();

  const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const presenceLayer = peers.map((peer) => {
    const mine = peer.client === awareness?.clientID;
    const items: ReactNode[] = [];
    if (!mine) {
      for (const id of peer.presence.selection ?? []) {
        const object = byId.get(id);
        if (object) items.push(selectionOutline(object, peer.color, `sel-${peer.client}-${id}`));
      }
      const pointer = peer.presence.pointer;
      if (pointer) {
        const scale = 1 / camera.zoom;
        items.push(
          <g key={`pointer-${peer.client}`} transform={`translate(${pointer[0]} ${pointer[1]}) scale(${scale})`} pointerEvents="none">
            <path d="M0 0 L0 16 L4.5 12 L8 19 L10.5 18 L7 11 L13 11 Z" fill={peer.color} stroke="#FFFFFF" strokeWidth={1} />
            <rect x={12} y={16} rx={4} height={18} width={Math.max(24, peer.name.length * 7 + 10)} fill={peer.color} />
            <text x={17} y={29} fontSize={12} fill="#FFFFFF" fontFamily="var(--rely-font)">
              {peer.name}
            </text>
          </g>,
        );
      }
    }
    const reaction = peer.presence.reaction;
    if (reaction && Date.now() - reaction.at < REACTION_MS) {
      items.push(
        <text
          key={`reaction-${peer.client}-${reaction.at}`}
          x={reaction.point[0]}
          y={reaction.point[1]}
          fontSize={28 / camera.zoom}
          className={reducedMotion ? undefined : 'rely-board-reaction'}
          pointerEvents="none"
        >
          {REACTION_EMOJI[reaction.kind]}
        </text>,
      );
    }
    return items;
  });

  const api: WhiteboardEditorHandle = {
    board: () => shared.read(),
    media: () => shared.mediaFiles(),
    selection: () => selection,
    selectedFrame: () => selectedFrame,
    fitView,
    zoomToSelection,
    insertImage: (bytes, options = {}) => insertImage(bytes, options.at, options.altText ?? '', options.select !== false),
    insertObjects,
    viewportCenter: viewportCentre,
    pointer: pointerPoint,
    openQuickInsert: () => openPalette(),
    element: () => rootRef.current,
    align: alignSelection,
    distribute: distributeSelection,
    reorder: restack,
    shared,
  };
  // A new handle each render: its methods read the board, the view and the selection of now.
  useImperativeHandle(ref, () => api);

  // Quick insert -------------------------------------------------------------------------------

  const paletteEntries = ((): InsertEntry[] => {
    if (!palette) return [];
    const at = palette.at;
    const it = ITALIAN_WHITEBOARD_EDITOR_LABELS;
    const en = ENGLISH_WHITEBOARD_EDITOR_LABELS;
    const used = (id: string, run: () => boolean | void) => () => {
      setRecentInserts((list) => [id, ...list.filter((item) => item !== id)].slice(0, 5));
      return run();
    };
    const emoji = (Object.keys(BOARD_EMOJI) as BoardEmojiName[]).map(
      (name): InsertEntry => ({
        id: `emoji:${name}`,
        label: labels.emojiNames[name],
        keywords: [it.emojiNames[name], en.emojiNames[name], it.emoji, en.emoji],
        icon: BOARD_EMOJI[name],
        searchOnly: !palette.emoji,
        run: used(`emoji:${name}`, () => {
          add([framed(newEmoji(BOARD_EMOJI[name], at))]);
        }),
      }),
    );
    if (palette.emoji) return emoji;
    const entries: InsertEntry[] = [
      ...NOTE_COLORS.map(
        (color): InsertEntry => ({
          id: `note:${color}`,
          label: labels.noteOf(labels.colors[color]),
          keywords: [it.tools.note, en.tools.note, it.colors[color], en.colors[color], 'post-it', 'sticky'],
          icon: <span className="rely-board-palette-swatch" style={{ background: BOARD_PALETTE[color].hex }} />,
          run: used(`note:${color}`, () => insertNote(color, at)),
        }),
      ),
      ...SHAPE_GEOMETRIES.map(
        (value): InsertEntry => ({
          id: `shape:${value}`,
          label: labels.geometries[value],
          keywords: [it.tools.shape, en.tools.shape, it.geometries[value], en.geometries[value]],
          icon: <GeometryIcon geometry={value} />,
          run: used(`shape:${value}`, () => insertShape(value, at)),
        }),
      ),
      { id: 'text', label: labels.tools.text, keywords: [it.tools.text, en.tools.text], icon: <BoardIcon name="text" />, run: used('text', () => create('text', at, at)) },
      { id: 'frame', label: labels.tools.frame, keywords: [it.tools.frame, en.tools.frame, 'cornice', 'section', 'sezione'], icon: <BoardIcon name="frame" />, run: used('frame', () => create('frame', at, at)) },
      { id: 'connector', label: labels.tools.connector, keywords: [it.tools.connector, en.tools.connector, 'freccia', 'arrow', 'linea', 'line'], icon: <BoardIcon name="connector" />, run: used('connector', () => setTool('connector')) },
      {
        id: 'image',
        label: labels.imageFromComputer,
        keywords: [it.tools.image, en.tools.image, it.imageFromComputer, en.imageFromComputer, 'foto', 'photo', 'upload', 'carica'],
        icon: <BoardIcon name="image" />,
        run: used('image', () => {
          pendingImageAt.current = at;
          fileRef.current?.click();
        }),
      },
      {
        id: 'emoji',
        label: labels.emoji,
        keywords: [it.emoji, en.emoji, 'sticker', 'adesivo', 'emoticon'],
        icon: BOARD_EMOJI.smile,
        run: () => {
          setPalette({ at, emoji: true });
          return true;
        },
      },
      ...(props.insertItems ?? []).map(
        (item): InsertEntry => ({
          id: `host:${item.id}`,
          label: item.label,
          keywords: item.keywords,
          icon: item.icon,
          run: used(`host:${item.id}`, () => item.run({ at, handle: api })),
        }),
      ),
      ...emoji,
    ];
    return entries;
  })();

  const stageDragTypes = (event: ReactDragEvent<HTMLElement>): string[] => [...(event.dataTransfer?.types ?? [])];

  const onStageDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!canEdit) return;
    const types = stageDragTypes(event);
    if (!props.onExternalDrop && !types.some((type) => type === 'Files' || type === 'text/plain' || type === 'text/html' || type === SHAPE_DRAG_TYPE)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    if (!dropping) setDropping(true);
  };

  const onStageDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
  };

  /** A drop on the canvas: the host first, then a shape from the menu, files as images, text as notes. */
  const onStageDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    setDropping(false);
    if (!canEdit) return;
    event.preventDefault();
    const at = toBoard(event.clientX, event.clientY);
    if (props.onExternalDrop?.(event, at)) return;
    const data = event.dataTransfer;
    if (!data) return;
    const dropped = data.getData(SHAPE_DRAG_TYPE) as BoardShapeGeometry;
    if (SHAPE_GEOMETRIES.includes(dropped)) {
      insertShape(dropped, at);
      return;
    }
    const files = [...(data.files ?? [])];
    if (files.length > 0) {
      // Several files cascade from the drop point, 24 units apart, in the order they came.
      void files.reduce<Promise<unknown>>(
        (previous, file, index) => previous.then(() => file.arrayBuffer().then((buffer) => insertImage(new Uint8Array(buffer), [at[0] + index * 24, at[1] + index * 24]))),
        Promise.resolve(),
      );
      return;
    }
    const html = data.getData('text/html');
    const text = data.getData('text/plain') || (html ? htmlText(html) : '');
    if (text.trim()) addPastedText(text, at);
  };

  // The object a drag of the selection would drop into: its frame lights up as a target.
  const dropFrame = (() => {
    if (drag?.kind !== 'move' || !drag.moved) return null;
    const moving = [...drag.originals.keys()].map((id) => byId.get(id)).filter((object): object is BoardObject => object !== undefined);
    if (moving.some((object) => object.type === 'frame')) return null;
    const box = unionOf(moving.filter((object) => object.type !== 'connector').map(extentOf).filter((extent): extent is BoardBounds => extent !== null));
    return box ? frameAt(objects, centreOf(box)) : null;
  })();

  // Properties of the selection --------------------------------------------------------------

  const update = (patch: Record<string, unknown>) => {
    shared.updateObjects(selected.map((object) => ({ id: object.id, patch })));
    shared.stopCapturing();
  };

  const selectedConnectors = selected.filter((object): object is BoardConnector => object.type === 'connector');
  const onlyConnectors = selected.length > 0 && selectedConnectors.length === selected.length;
  /** What the properties chose for connectors becomes the style of the next ones. */
  const remember = (patch: Partial<ConnectorStyle>) => {
    if (onlyConnectors) setConnectorStyle((style) => ({ ...style, ...patch }));
  };

  /** One field of the outline, each object keeping the others: three widths stay three widths. */
  const updateStroke = (field: keyof BoardStroke, value: BoardStroke[keyof BoardStroke]) => {
    shared.updateObjects(selected.map((object) => ({ id: object.id, patch: { stroke: { ...((object as { stroke?: BoardStroke }).stroke ?? {}), [field]: value } } })));
    shared.stopCapturing();
    remember({ stroke: { ...connectorStyle.stroke, [field]: value } });
  };

  const setRoute = (route: BoardRoute) => {
    shared.updateObjects(selectedConnectors.map((connector) => ({ id: connector.id, patch: { route, points: routed({ ...connector, route }, byId) } })));
    shared.stopCapturing();
    remember({ route });
  };

  /** An arrow toggle: off when every selected connector has it, else on for all. */
  const toggleMarker = (field: 'startMarker' | 'endMarker', on: boolean) => {
    const marker: BoardMarker = on ? 'none' : 'arrow';
    update({ [field]: marker });
    remember({ [field]: marker });
  };

  const reverseSelected = () => {
    shared.updateObjects(
      selectedConnectors.map((connector) => {
        const next = reversed(connector);
        return { id: connector.id, patch: { from: next.from, to: next.to, points: routed(next, byId) } };
      }),
    );
    shared.stopCapturing();
  };

  // The floating toolbar hides while something is dragged, so it never covers what moves.
  const properties = (() => {
    if (!canEdit || selected.length === 0 || (drag && drag.kind !== 'dot')) return null;
    const first = selected[0]!;
    const same = selected.every((object) => object.type === first.type);
    const controls: ReactNode[] = [];
    const swatches = (colors: readonly BoardPaletteColor[], current: string | undefined, onPick: (color: BoardPaletteColor) => void, label: string) => (
      <div key={label} className="rely-tool-group" role="group" aria-label={label}>
        {colors.map((color) => (
          <button
            key={color}
            type="button"
            className="rely-board-swatch"
            aria-label={labels.colors[color]}
            title={labels.colors[color]}
            aria-pressed={current === color}
            style={{ background: BOARD_PALETTE[color].hex }}
            onClick={() => onPick(color)}
          />
        ))}
      </div>
    );
    if (same && first.type === 'note') {
      controls.push(swatches(NOTE_COLORS, first.color ?? 'yellow', (color) => update({ color }), labels.color));
      controls.push(
        <div key="align" className="rely-tool-group" role="group">
          {(['left', 'center', 'right'] as const).map((align) => (
            <button key={align} type="button" className="rely-tool" aria-pressed={(first.textAlign ?? 'center') === align} title={align === 'left' ? labels.alignLeft : align === 'center' ? labels.alignCenter : labels.alignRight} aria-label={align === 'left' ? labels.alignLeft : align === 'center' ? labels.alignCenter : labels.alignRight} onClick={() => update({ textAlign: align })}>
              <BoardIcon name={align === 'left' ? 'textLeft' : align === 'center' ? 'textCenter' : 'textRight'} />
            </button>
          ))}
        </div>,
      );
    }
    if (same && first.type === 'shape') {
      controls.push(
        <select key="geometry" className="rely-tool-select" aria-label={labels.tools.shape} value={first.geometry ?? 'rectangle'} onChange={(event) => update({ geometry: event.target.value })}>
          {SHAPE_GEOMETRIES.map((value) => (
            <option key={value} value={value}>
              {labels.geometries[value]}
            </option>
          ))}
        </select>,
      );
      controls.push(swatches(PALETTE_COLORS, first.fill ?? 'none', (color) => update({ fill: color }), labels.fill));
      controls.push(
        <button key="nofill" type="button" className="rely-tool" aria-pressed={(first.fill ?? 'none') === 'none'} onClick={() => update({ fill: 'none' })}>
          {labels.noFill}
        </button>,
      );
    }
    if (same && (first.type === 'shape' || first.type === 'connector')) {
      const stroke = first.stroke ?? {};
      controls.push(swatches(PALETTE_COLORS, stroke.color ?? 'black', (color) => updateStroke('color', color), labels.stroke));
      controls.push(
        <select key="stroke-style" className="rely-tool-select" aria-label={labels.strokeStyle} value={stroke.style ?? 'solid'} onChange={(event) => updateStroke('style', event.target.value as BoardStroke['style'])}>
          {(['solid', 'dashed', 'dotted'] as const).map((style) => (
            <option key={style} value={style}>
              {labels.strokeStyles[style]}
            </option>
          ))}
        </select>,
      );
      controls.push(
        <select key="stroke-width" className="rely-tool-select" aria-label={labels.strokeWidth} value={stroke.width ?? 2} onChange={(event) => updateStroke('width', Number(event.target.value))}>
          {[1, 2, 3, 4, 6, 8, 12, 16].map((width) => (
            <option key={width} value={width}>
              {width}
            </option>
          ))}
        </select>,
      );
    }
    if (same && first.type === 'connector') {
      const route = first.route ?? 'straight';
      const sameRoute = selectedConnectors.every((connector) => (connector.route ?? 'straight') === route);
      controls.push(
        <div key="route" className="rely-tool-group rely-board-segmented" role="group" aria-label={labels.route}>
          {(['straight', 'elbow', 'curved'] as const).map((value) => (
            <button key={value} type="button" className="rely-tool" aria-pressed={sameRoute && route === value} title={labels.routes[value]} aria-label={labels.routes[value]} onClick={() => setRoute(value)}>
              <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden="true">
                <path d={ROUTE_ICONS[value]} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          ))}
        </div>,
      );
      const startOn = selectedConnectors.every((connector) => connector.startMarker === 'arrow');
      const endOn = selectedConnectors.every((connector) => (connector.endMarker ?? 'arrow') === 'arrow');
      controls.push(
        <button key="start" type="button" className="rely-tool" aria-pressed={startOn} onClick={() => toggleMarker('startMarker', startOn)}>
          {labels.startArrow}
        </button>,
        <button key="end" type="button" className="rely-tool" aria-pressed={endOn} onClick={() => toggleMarker('endMarker', endOn)}>
          {labels.endArrow}
        </button>,
        <button key="reverse" type="button" className="rely-tool" title={labels.reverse} onClick={reverseSelected}>
          {labels.reverse}
        </button>,
      );
      if (selected.length === 1) {
        controls.push(
          <label key="label" className="rely-board-field">
            {labels.label}
            <input
              type="text"
              maxLength={200}
              value={first.label ?? ''}
              onChange={(event) => shared.updateObject(first.id, { label: event.target.value.slice(0, 200) })}
              onBlur={() => shared.stopCapturing()}
            />
          </label>,
        );
      }
    }
    if (same && first.type === 'text') {
      controls.push(swatches(PALETTE_COLORS, first.color ?? 'black', (color) => update({ color }), labels.color));
      controls.push(
        <select key="family" className="rely-tool-select" aria-label={labels.fontFamily} value={first.fontFamily ?? 'sans'} onChange={(event) => update({ fontFamily: event.target.value })}>
          {(['sans', 'serif', 'mono'] as const).map((family) => (
            <option key={family} value={family}>
              {labels.fontFamilies[family]}
            </option>
          ))}
        </select>,
        <button key="bold" type="button" className="rely-tool" aria-pressed={Boolean(first.bold)} aria-label={labels.bold} title={labels.bold} onClick={() => update({ bold: !first.bold })}>
          <Icon name="bold" />
        </button>,
        <button key="italic" type="button" className="rely-tool" aria-pressed={Boolean(first.italic)} aria-label={labels.italic} title={labels.italic} onClick={() => update({ italic: !first.italic })}>
          <Icon name="italic" />
        </button>,
      );
    }
    if (same && (first.type === 'note' || first.type === 'shape' || first.type === 'text')) {
      controls.push(
        <select key="size" className="rely-tool-select" aria-label={labels.fontSize} value={first.fontSize ?? 24} onChange={(event) => update({ fontSize: Number(event.target.value) })}>
          {[12, 14, 16, 18, 24, 32, 40, 48, 64, 96, 128].map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>,
      );
    }
    if (same && first.type === 'ink') {
      controls.push(swatches(PALETTE_COLORS, first.color ?? 'black', (color) => update({ color }), labels.color));
      const widths = new Set(selected.map((object) => (object as BoardInk).strokeWidth ?? 3));
      controls.push(
        <select key="ink-width" className="rely-tool-select" aria-label={labels.strokeWidth} value={widths.size === 1 ? String([...widths][0]) : ''} onChange={(event) => update({ strokeWidth: Number(event.target.value) })}>
          {widths.size > 1 && <option value="">-</option>}
          {[...new Set([...INK_WIDTHS, ...widths])]
            .sort((left, right) => left - right)
            .map((width) => (
              <option key={width} value={String(width)}>
                {width}
              </option>
            ))}
        </select>,
      );
    }
    if (!same && selected.every((object) => object.type === 'shape' || object.type === 'connector')) {
      // Shapes and connectors together share the outline colour.
      const colors = new Set(selected.map((object) => (object as { stroke?: BoardStroke }).stroke?.color ?? 'black'));
      controls.push(swatches(PALETTE_COLORS, colors.size === 1 ? [...colors][0] : undefined, (color) => updateStroke('color', color), labels.stroke));
    }
    if (same && first.type === 'frame') {
      controls.push(swatches(PALETTE_COLORS, first.fill ?? 'none', (color) => update({ fill: color }), labels.fill));
      controls.push(
        <button key="nofill" type="button" className="rely-tool" aria-pressed={(first.fill ?? 'none') === 'none'} onClick={() => update({ fill: 'none' })}>
          {labels.noFill}
        </button>,
      );
    }
    if (selected.length === 1 && first.type === 'image') {
      controls.push(
        <label key="alt" className="rely-board-field">
          {labels.altText}
          <input type="text" data-field="alt-text" maxLength={500} value={first.altText ?? ''} onChange={(event) => shared.updateObject(first.id, { altText: event.target.value })} onBlur={() => shared.stopCapturing()} />
        </label>,
      );
    }
    const arranged = selected.filter(isBoxed).length;
    if (arranged >= 2) {
      controls.push(
        <div key="arrange" className="rely-tool-group" role="group" aria-label={labels.align}>
          {(['left', 'center', 'right', 'top', 'middle', 'bottom'] as const).map((alignment) => (
            <button key={alignment} type="button" className="rely-tool" title={labels.alignments[alignment]} aria-label={labels.alignments[alignment]} onClick={() => alignSelection(alignment)}>
              <BoardIcon name={`align${alignment[0]!.toUpperCase()}${alignment.slice(1)}` as BoardIconName} />
            </button>
          ))}
          {(['horizontal', 'vertical'] as const).map((distribution) => (
            <button key={distribution} type="button" className="rely-tool" disabled={arranged < 3} title={labels.distributions[distribution]} aria-label={labels.distributions[distribution]} onClick={() => distributeSelection(distribution)}>
              <BoardIcon name={distribution === 'horizontal' ? 'distributeHorizontal' : 'distributeVertical'} />
            </button>
          ))}
        </div>,
      );
    }
    const action = (key: string, label: string, icon: BoardIconName, run: () => void) => (
      <button key={key} type="button" className="rely-tool" title={label} aria-label={label} onClick={run}>
        <BoardIcon name={icon} />
      </button>
    );
    controls.push(
      <div key="actions" className="rely-tool-group" role="group">
        {selected.filter(isBoxed).length === 2 && (
          <button type="button" className="rely-tool" title={`${labels.connect} (L)`} onClick={connectSelected}>
            <BoardIcon name="link" /> {labels.connect}
          </button>
        )}
        {action('forward', labels.bringForward, 'forward', () => restack('forward'))}
        {action('backward', labels.sendBackward, 'backward', () => restack('backward'))}
        {action('front', labels.bringToFront, 'front', () => restack('front'))}
        {action('back', labels.sendToBack, 'back', () => restack('back'))}
        {action('duplicate', labels.duplicate, 'duplicate', duplicate)}
        {action('delete', labels.delete, 'trash', deleteSelection)}
      </div>,
    );
    // Above the selection, clear of its dots and rotation handle; below it near the top edge.
    const extent = selectionExtent(selection);
    if (!extent) return null;
    const left = (extent.x - camera.x) * camera.zoom;
    const top = (extent.y - camera.y) * camera.zoom;
    const bottom = top + extent.height * camera.zoom;
    const height = toolbarSize.height || 40;
    const width = toolbarSize.width;
    const above = top - TOOLBAR_GAP - height;
    const y = above >= 8 ? above : Math.min(bottom + TOOLBAR_GAP, Math.max(8, size.height - height - 8));
    const x = clamp(left + (extent.width * camera.zoom) / 2 - width / 2, 8, Math.max(8, size.width - width - 8));
    return (
      <div
        ref={toolbarRef}
        className="rely-toolbar rely-board-properties"
        role="toolbar"
        aria-label={labels.selectionToolbar}
        data-placement={above >= 8 ? 'above' : 'below'}
        style={{ left: x, top: y }}
      >
        {controls}
      </div>
    );
  })();

  const contents = panel === 'contents' && (
    <aside className="rely-board-panel rely-board-contents" aria-label={labels.contents}>
      <h3>{labels.contents}</h3>
      {objects.length === 0 ? (
        <p>{labels.contentsEmpty}</p>
      ) : (
        <ul>
          {readingOrder(objects).map((group) => {
            const entry = (object: BoardObject) => {
              const text = object.type === 'image' ? object.altText?.trim() || labels.imageWithoutDescription : textOf(object).trim();
              const kind = object.type === 'ink' ? labels.tools.pen : object.type === 'frame' ? labels.tools.frame : labels.tools[object.type];
              return (
                <li key={object.id}>
                  <button
                    type="button"
                    className="rely-board-entry"
                    aria-current={selection.includes(object.id)}
                    onClick={() => {
                      setSelection([object.id]);
                      bringIntoView(object);
                    }}
                  >
                    <span className="rely-board-entry-kind">{kind}</span> {text || (object.type === 'frame' ? labels.untitledFrame : '')}
                  </button>
                </li>
              );
            };
            if (!group.frame) return group.members.map(entry);
            return (
              <li key={group.frame.id}>
                <button
                  type="button"
                  className="rely-board-entry"
                  aria-current={selection.includes(group.frame.id)}
                  onClick={() => {
                    setSelection([group.frame!.id]);
                    bringIntoView(group.frame!);
                  }}
                >
                  <span className="rely-board-entry-kind">{labels.tools.frame}</span> {group.frame.title?.trim() || labels.untitledFrame}
                </button>
                {group.members.length > 0 && <ul>{group.members.map(entry)}</ul>}
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );

  // The line under the toolbar: what Ctrl and Alt do while a connector is drawn, a locked tool,
  // else a hint for the active tool, which the viewer can hide for good.
  const hint = ((): { text: string; dismissable: boolean } | null => {
    if (!canEdit) return null;
    if (drag?.kind === 'connector' || drag?.kind === 'endpoint') return { text: labels.connectorModifiers, dismissable: false };
    if (locked && CREATION_TOOLS.includes(tool)) return { text: labels.toolLockedHint(labels.tools[tool]), dismissable: false };
    if (preferences.hideHints) return null;
    if (tool === 'connector') return { text: `${labels.connectorHint(labels.routes[connectorStyle.route])} · ${labels.connectorModifiers}`, dismissable: true };
    return { text: labels.toolHints[tool], dismissable: true };
  })();

  const tools: WhiteboardTool[] = canEdit ? ['select', 'hand', 'note', 'shape', 'text', 'connector', 'pen', 'eraser', 'image', 'frame'] : ['select', 'hand'];

  return (
    <div
      ref={rootRef}
      className={`rely-whiteboard-editor${props.className ? ` ${props.className}` : ''}`}
      tabIndex={0}
      role="application"
      aria-roledescription={labels.canvas}
      aria-label={labels.canvas}
      onKeyDown={(event) => {
        onKeyDown(event);
        // Save, bookmark and reload never reach the browser, whatever has the focus in the editor.
        keepBrowserKeys(event, props.onSaveShortcut);
      }}
      onKeyUp={onKeyUp}
      onCopy={onCopy}
      onCut={onCut}
      onPaste={onPaste}
    >
      <div className="rely-toolbar-wrap">
        <div className="rely-toolbar" role="toolbar" aria-label={labels.toolbar}>
          <div className="rely-tool-group" role="group">
            {tools.map((name) => {
              const button = (
                <button
                  key={name}
                  type="button"
                  className="rely-tool"
                  aria-pressed={tool === name}
                  title={name === 'shape' ? `${labels.tools.shape}: ${labels.geometries[geometry]}` : labels.tools[name]}
                  aria-label={labels.tools[name]}
                  onClick={() => (name === 'image' ? fileRef.current?.click() : setTool(name))}
                  // A double click locks a creation tool, as Q does.
                  onDoubleClick={() => {
                    if (!CREATION_TOOLS.includes(name)) return;
                    setTool(name);
                    setLocked(true);
                  }}
                >
                  {name === 'shape' ? <GeometryIcon geometry={geometry} /> : <BoardIcon name={TOOL_ICONS[name]} />}
                </button>
              );
              if (name !== 'shape') return button;
              return (
                <span key={name} className="rely-board-split">
                  {button}
                  <button ref={shapeCaretRef} type="button" className="rely-tool rely-board-caret" aria-haspopup="menu" aria-expanded={shapeMenu} title={labels.shapeMenu} aria-label={labels.shapeMenu} onClick={() => setShapeMenu((open) => !open)}>
                    <BoardIcon name="caret" size={12} />
                  </button>
                  {shapeMenu && (
                    <ShapeMenu
                      labels={labels}
                      current={geometry}
                      onPick={(chosen) => {
                        setShapeMenu(false);
                        // The canvas takes the keyboard; the new shape's text editor takes it next.
                        rootRef.current?.focus({ preventScroll: true });
                        insertShape(chosen);
                      }}
                      onClose={(refocus) => {
                        setShapeMenu(false);
                        if (refocus) shapeCaretRef.current?.focus();
                      }}
                    />
                  )}
                </span>
              );
            })}
            {canEdit && (
              <button type="button" className="rely-tool" aria-pressed={locked} title={labels.lockTool} aria-label={labels.lockTool} onClick={() => setLocked((value) => !value)}>
                <LockIcon shut={locked} />
              </button>
            )}
            {canEdit && (
              <button type="button" className="rely-tool" title={`${labels.quickInsert} (Ctrl+/)`} aria-label={labels.quickInsert} aria-haspopup="dialog" onClick={() => openPalette()}>
                <BoardIcon name="plus" />
              </button>
            )}
          </div>
          {canEdit && tool === 'pen' && (
            <div className="rely-tool-group" role="group" aria-label={labels.color}>
              {PALETTE_COLORS.map((color) => (
                <button key={color} type="button" className="rely-board-swatch" aria-label={labels.colors[color]} aria-pressed={penColor === color} style={{ background: BOARD_PALETTE[color].hex }} onClick={() => setPenColor(color)} />
              ))}
            </div>
          )}
          {canEdit && (
            <div className="rely-tool-group" role="group">
              <button type="button" className="rely-tool" disabled={!shared.canUndo()} title={labels.undo} aria-label={labels.undo} onClick={undo}>
                <BoardIcon name="undo" />
              </button>
              <button type="button" className="rely-tool" disabled={!shared.canRedo()} title={labels.redo} aria-label={labels.redo} onClick={redo}>
                <BoardIcon name="redo" />
              </button>
            </div>
          )}
          <div className="rely-tool-group" role="group" aria-label={labels.zoom}>
            <button type="button" className="rely-tool" title={labels.zoomOut} aria-label={labels.zoomOut} onClick={() => zoomAt(nextZoom(camera.zoom, -1))}>
              <BoardIcon name="minus" />
            </button>
            <select
              className="rely-tool-select"
              aria-label={labels.zoom}
              value={String(camera.zoom)}
              onChange={(event) => {
                if (event.target.value === 'selection') zoomToSelection();
                else zoomAt(Number(event.target.value));
              }}
            >
              {/* The current zoom is the label of the menu: an entry of its own when it is no step. */}
              {[...new Set([0.01, 0.1, 0.25, 0.5, 1, 1.5, 2, 4, camera.zoom])]
                .sort((left, right) => left - right)
                .map((zoom) => (
                  <option key={zoom} value={String(zoom)}>
                    {Math.round(zoom * 100)}%
                  </option>
                ))}
              {selection.length > 0 && <option value="selection">{labels.zoomToSelection}</option>}
            </select>
            <button type="button" className="rely-tool" title={labels.zoomIn} aria-label={labels.zoomIn} onClick={() => zoomAt(nextZoom(camera.zoom, 1))}>
              <BoardIcon name="plus" />
            </button>
            <button type="button" className="rely-tool" onClick={fitView}>
              {labels.fitView}
            </button>
          </div>
          {canEdit && (
            <select className="rely-tool-select" aria-label={labels.background} value={backgroundPattern} onChange={(event) => shared.setBackground(event.target.value as 'dots' | 'squares' | 'plain')}>
              {(['dots', 'squares', 'plain'] as const).map((value) => (
                <option key={value} value={value}>
                  {labels.backgrounds[value]}
                </option>
              ))}
            </select>
          )}
          {canEdit && (
            <button type="button" className="rely-tool" aria-pressed={snapGrid} title={labels.snapToGrid} aria-label={labels.snapToGrid} onClick={() => prefer({ snapToGrid: !snapGrid })}>
              <BoardIcon name="grid" />
            </button>
          )}
          <div className="rely-tool-group" role="group">
            <button type="button" className="rely-tool" aria-pressed={panel === 'contents'} onClick={() => setPanel(panel === 'contents' ? null : 'contents')}>
              {labels.contents}
            </button>
            {workshop && (
              <>
                <button type="button" className="rely-tool" aria-pressed={panel === 'vote'} onClick={() => setPanel(panel === 'vote' ? null : 'vote')}>
                  {labels.vote}
                </button>
                <button type="button" className="rely-tool" aria-pressed={panel === 'timer'} onClick={() => setPanel(panel === 'timer' ? null : 'timer')}>
                  {labels.timer}
                </button>
              </>
            )}
            <button type="button" className="rely-tool" title={labels.shortcuts} aria-label={labels.shortcuts} onClick={() => setShortcuts(true)}>
              <BoardIcon name="help" />
            </button>
          </div>
          {workshop && awareness && <ReactionPicker labels={labels} onReact={react} />}
          {props.toolbarEnd}
        </div>
        {hint && (
          <div className="rely-board-hint" role="status">
            <span>{hint.text}</span>
            {hint.dismissable && (
              <button type="button" className="rely-board-hint-close" title={labels.hideHints} aria-label={labels.hideHints} onClick={() => prefer({ hideHints: true })}>
                <BoardIcon name="close" size={12} />
              </button>
            )}
          </div>
        )}
      </div>
      {(newer || !canEdit || phone) && (
        <div className="rely-board-banner" role="status">
          {newer ? labels.newerVersion : phone ? labels.phoneBanner : labels.readOnly}
        </div>
      )}
      {running && canVote && (
        <div className="rely-board-banner" role="status">
          {running.votesPerPerson - myVotes.length > 0 ? labels.votesLeft(running.votesPerPerson - myVotes.length) : labels.noVotesLeft}
        </div>
      )}
      {notice && (
        <div className="rely-board-notice" role="alert">
          {notice}
        </div>
      )}
      <div className="rely-board-workspace">
        <div ref={stageRef} className="rely-board-stage" onDragOver={onStageDragOver} onDragLeave={onStageDragLeave} onDrop={onStageDrop}>
          <svg
            ref={svgRef}
            className={`rely-board-canvas rely-board-tool-${drag?.kind === 'pan' ? 'panning' : spaceDown ? 'hand' : tool}`}
            width={size.width}
            height={size.height}
            viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => {
              // Off the board there is no pointer to insert at: the palette and a paste fall back.
              lastClient.current = null;
              if (!dragRef.current) pending.current = null;
              setPresence({ pointer: null });
              updateHover(null);
            }}
            onDoubleClick={onDoubleClick}
            onContextMenu={onContextMenu}
            role="img"
            aria-label={labels.canvas}
          >
            <defs>
              <pattern id="rely-board-dots" width={gridStep} height={gridStep} patternUnits="userSpaceOnUse">
                <circle cx={1} cy={1} r={1.2 / Math.max(camera.zoom, 0.5)} fill="#C4C9D0" />
              </pattern>
              <pattern id="rely-board-squares" width={gridStep} height={gridStep} patternUnits="userSpaceOnUse">
                <path d={`M ${gridStep} 0 L 0 0 0 ${gridStep}`} fill="none" stroke="#E1E4E8" strokeWidth={1 / camera.zoom} />
              </pattern>
            </defs>
            <rect x={viewBox.x} y={viewBox.y} width={viewBox.width} height={viewBox.height} fill={CANVAS_COLOR} />
            {backgroundPattern !== 'plain' && camera.zoom > 0.2 && (
              <rect x={viewBox.x} y={viewBox.y} width={viewBox.width} height={viewBox.height} fill={`url(#rely-board-${backgroundPattern})`} />
            )}
            {drawn.map((object) => {
              const extent = extentOf(object);
              if (extent && !(extent.x <= visibleArea.x + visibleArea.width && visibleArea.x <= extent.x + extent.width && extent.y <= visibleArea.y + visibleArea.height && visibleArea.y <= extent.y + extent.height)) return null;
              return (
                <BoardObjectView
                  key={object.id}
                  object={object}
                  imageUrl={object.type === 'image' ? imageUrls.get(object.media) : undefined}
                  editing={editing === object.id}
                  votes={!running ? totals.get(object.id) : undefined}
                />
              );
            })}
            {running &&
              canVote &&
              [...new Set(myVotes)].map((noteId) => {
                const note = byId.get(noteId);
                if (!note || note.type !== 'note') return null;
                const count = myVotes.filter((id) => id === noteId).length;
                return Array.from({ length: count }, (_, index) => (
                  <circle
                    // eslint-disable-next-line react/no-array-index-key -- a vote has no identity of its own
                    key={`${noteId}-${index}`}
                    data-vote={noteId}
                    cx={note.x + 16 + index * 22}
                    cy={note.y + note.height - 16}
                    r={9}
                    fill={SELECTION_COLOR}
                    stroke="#FFFFFF"
                    strokeWidth={2}
                    style={{ cursor: 'pointer' }}
                  />
                ));
              })}
            <g className="rely-board-overlay">
              <HoverOutline hover={hover} byId={byId} zoom={camera.zoom} selection={selection} />
              {canEdit && tool === 'select' && !editing && !drag && <DwellDots dwell={dwell} byId={byId} zoom={camera.zoom} coarse={coarse} labels={labels} selection={selection} />}
              {dropFrame && (
                <rect
                  className="rely-board-drop-target"
                  x={dropFrame.x}
                  y={dropFrame.y}
                  width={dropFrame.width}
                  height={dropFrame.height}
                  fill="rgba(37, 99, 235, 0.06)"
                  stroke={SELECTION_COLOR}
                  strokeWidth={3 / camera.zoom}
                  pointerEvents="none"
                />
              )}
            </g>
            {selected.map((object) => selectionOutline(object, SELECTION_COLOR, `own-${object.id}`))}
            {focusRing}
            {groupHandles}
            {guideLines}
            {presenceLayer}
            {/* The dots stay while the object's own text is typed: a click on one carries on the diagram. */}
            {canEdit && tool === 'select' && (!editing || editing === selection[0]) && (!drag || drag.kind === 'dot') && selected.length === 1 && showsDots(selected[0], camera.zoom) && (
              <ConnectionDots object={selected[0]} zoom={camera.zoom} coarse={coarse} labels={labels} />
            )}
            {handles}
            {preview}
            {draft && editing === draft.id && draftWith.length > 0 && (
              <g className="rely-board-draft" pointerEvents="none">
                {draftWith.map((item) => (
                  <BoardObjectView key={item.id} object={item} />
                ))}
              </g>
            )}
          </svg>
          {editor}
          {properties}
          {objects.length === 0 && !draft && canEdit && (
            <div className="rely-board-empty">
              <p className="rely-board-empty-title">{labels.welcomeTitle}</p>
              <p>{labels.emptyHint}</p>
              <div className="rely-board-empty-actions">
                <button type="button" className="rely-tool" onClick={() => insertNote('yellow', viewportCentre())}>
                  <BoardIcon name="note" /> {labels.addNote}
                </button>
                <button type="button" className="rely-tool" onClick={() => openPalette()}>
                  <BoardIcon name="plus" /> {labels.quickInsert}
                </button>
                <button type="button" className="rely-tool" onClick={() => setShortcuts(true)}>
                  <BoardIcon name="help" /> {labels.shortcuts}
                </button>
              </div>
            </div>
          )}
          {menu && <BoardContextMenu label={labels.contextMenu} items={menuItems(menu.at, menu.onObject)} x={menu.x} y={menu.y} onClose={closeMenu} />}
          {dropping && (
            <div className="rely-board-drop-overlay" role="status">
              {labels.dropHint}
            </div>
          )}
          {palette && (
            <QuickInsertPalette key={palette.emoji ? 'emoji' : 'all'} labels={labels} title={palette.emoji ? labels.emoji : labels.quickInsert} entries={paletteEntries} recent={recentInserts} columns={palette.emoji ? 8 : 1} onClose={closePalette} />
          )}
        </div>
        {contents}
        {panel === 'vote' && workshop && <VotePanel shared={shared} board={board} labels={labels} canVote={canVote} voter={voter} now={now} selectedFrame={selectedFrame} />}
        {panel === 'timer' && workshop && <TimerControl shared={shared} labels={labels} canControl={canVote} now={now} />}
      </div>
      {frameDelete && (
        <div className="rely-board-dialog" role="dialog" aria-modal="true" aria-label={labels.deleteFrameTitle}>
          <h3>{labels.deleteFrameTitle}</h3>
          <button
            type="button"
            className="rely-tool"
            // eslint-disable-next-line jsx-a11y/no-autofocus -- the default choice of the dialog
            autoFocus
            onClick={() => {
              removeIds(frameDelete.ids);
              setFrameDelete(null);
            }}
          >
            {labels.deleteFrameOnly}
          </button>
          <button
            type="button"
            className="rely-tool"
            onClick={() => {
              removeIds([...frameDelete.ids, ...frameDelete.members]);
              setFrameDelete(null);
            }}
          >
            {labels.deleteFrameAndContent(frameDelete.members.length)}
          </button>
          <button type="button" className="rely-tool" onClick={() => setFrameDelete(null)}>
            {labels.cancel}
          </button>
        </div>
      )}
      {shortcuts && (
        <div className="rely-board-dialog" role="dialog" aria-modal="true" aria-label={labels.shortcuts} onKeyDown={onShortcutsKeyDown}>
          <h3>{labels.shortcuts}</h3>
          <dl>
            {labels.shortcutList.map(([keys, action]) => (
              <div key={keys}>
                <dt>{keys}</dt>
                <dd>{action}</dd>
              </div>
            ))}
          </dl>
          <fieldset className="rely-board-preferences">
            <legend>{labels.preferences}</legend>
            <label className="rely-board-check">
              <input type="checkbox" checked={singleKeys} onChange={(event) => prefer({ singleKeyShortcuts: event.target.checked })} />
              {labels.singleKeyShortcutsOption}
            </label>
            <label className="rely-board-check">
              <input type="checkbox" checked={tabConnectors} onChange={(event) => prefer({ connectorsInTabOrder: event.target.checked })} />
              {labels.connectorsInTabOrder}
            </label>
            <label className="rely-board-check">
              <input type="checkbox" checked={!preferences.hideHints} onChange={(event) => prefer({ hideHints: !event.target.checked })} />
              {labels.toolHintsOption}
            </label>
          </fieldset>
          <button
            type="button"
            className="rely-tool"
            // eslint-disable-next-line jsx-a11y/no-autofocus -- the dialog's main action
            autoFocus
            onClick={closeShortcuts}
          >
            {labels.close}
          </button>
        </div>
      )}
      {shownText !== null && (
        <div className="rely-board-dialog" role="dialog" aria-modal="true">
          <p className="rely-board-shown-text">{shownText}</p>
          <button type="button" className="rely-tool" onClick={() => setShownText(null)}>
            {labels.close}
          </button>
        </div>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          // From the palette at its point; from the button beside the selection or in the middle of the view.
          const at = pendingImageAt.current ?? undefined;
          pendingImageAt.current = null;
          if (file) void file.arrayBuffer().then((buffer) => insertImage(new Uint8Array(buffer), at));
        }}
      />
      <div className="rely-board-live" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
      {props.poweredBy !== false && <PoweredBy />}
    </div>
  );
});
