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
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent as ReactClipboardEvent,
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
  BoardFrame,
  BoardInk,
  BoardJson,
  BoardMarker,
  BoardMediaFile,
  BoardObject,
  BoardPaletteColor,
  BoardPoint,
  BoardRoute,
  BoardShapeGeometry,
  BoardStroke,
} from '../model.js';
import { PoweredBy } from '../powered-by.js';
import {
  boardExtent,
  boardTextHeight,
  nearestBoardAnchor,
  normaliseBoard,
  routeBoardConnector,
  simplifyBoardStroke,
  boardStrokeBounds,
} from '../runtime/boards.js';
import { BoardImageError, imageUrl, prepareBoardImage } from './board-images.js';
import {
  BOARD_CLIPBOARD_TYPE,
  BOARD_PALETTE,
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
import { ITALIAN_WHITEBOARD_EDITOR_LABELS, type BoardReaction, type WhiteboardEditorLabels } from './labels.js';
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

const TOOL_ICONS: Record<WhiteboardTool, string> = {
  select: '↖',
  hand: '✋',
  note: '▤',
  shape: '◇',
  text: 'T',
  connector: '↗',
  pen: '✎',
  eraser: '⌫',
  image: '🖼',
  frame: '⬚',
};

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
  /** The host's own buttons at the end of the toolbar: export, save a version, Rely. */
  toolbarEnd?: ReactNode;
  /** False hides the "Powered by RelyBytes S.r.l." line, which needs RelyBytes S.r.l.'s written permission. */
  poweredBy?: boolean;
  className?: string;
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
  | { kind: 'move'; start: BoardPoint; originals: Map<string, BoardObject>; moved: boolean }
  | { kind: 'marquee'; start: BoardPoint; current: BoardPoint; additive: boolean }
  | { kind: 'resize'; id: string; handle: Handle; original: BoardObject }
  | { kind: 'rotate'; id: string; original: BoardObject }
  | { kind: 'create'; tool: 'note' | 'shape' | 'text' | 'frame'; start: BoardPoint; current: BoardPoint }
  // `armed`: a click (not a drag) started the connector; the next click ends it.
  | { kind: 'connector'; start: BoardPoint; fromId: string | null; current: BoardPoint; armed: boolean }
  | { kind: 'endpoint'; id: string; end: 'from' | 'to'; current: BoardPoint }
  | { kind: 'ink'; points: BoardPoint[] }
  | { kind: 'erase' };

function newShared(initial: WhiteboardEditorProps['board']): SharedBoard {
  const shared = new SharedBoard(new Y.Doc());
  shared.seed(initial?.board ?? { formatVersion: '1.0' }, initial?.media ?? []);
  return shared;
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

/** A press moving less than this, in board units, is a click. */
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
  const [notice, setNotice] = useState<string | null>(null);
  const [panel, setPanel] = useState<'contents' | 'vote' | 'timer' | null>(null);
  const [shortcuts, setShortcuts] = useState(false);
  const [frameDelete, setFrameDelete] = useState<{ ids: string[]; members: string[] } | null>(null);
  const [shownText, setShownText] = useState<string | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [connectorStyle, setConnectorStyle] = useState<ConnectorStyle>(DEFAULT_CONNECTOR_STYLE);
  // A text object being typed that holds nothing yet: it reaches the board with its first character.
  const [draft, setDraft] = useState<BoardObject | null>(null);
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

  useEffect(() => {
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
  }, [objects, shared]);
  useEffect(() => () => urls.current.forEach((url) => URL.revokeObjectURL?.(url)), []);

  const toBoard = useCallback(
    (clientX: number, clientY: number): BoardPoint => {
      const rect = svgRef.current?.getBoundingClientRect();
      return [(clientX - (rect?.left ?? 0)) / camera.zoom + camera.x, (clientY - (rect?.top ?? 0)) / camera.zoom + camera.y];
    },
    [camera],
  );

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
    (added: BoardObject[], select = true): boolean => {
      if (objects.length + added.length > MAX_OBJECTS) {
        setNotice(labels.objectLimit);
        return false;
      }
      shared.addObjects(added);
      shared.stopCapturing();
      if (select) setSelection(added.map((object) => object.id));
      return true;
    },
    [labels, objects.length, shared],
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
      const shift = (point: BoardPoint): BoardPoint => [point[0] + dx, point[1] + dy];
      for (const original of originals.values()) {
        if (original.type === 'connector') {
          const points = original.points ?? [];
          const patch: Partial<BoardConnector> = { points: points.map(shift) };
          // An end bound to an object that stays behind lets go where the line now ends, so the
          // line never shows away from an object it still claims to be bound to.
          const freed = (end: BoardConnector['from'], fallback: BoardPoint | undefined) => {
            if ('point' in end) return { point: shift(end.point) };
            if (originals.has(end.objectId) || !fallback) return null;
            return { point: shift(fallback) };
          };
          const from = freed(original.from, points[0]);
          const to = freed(original.to, points[points.length - 1]);
          if (from) patch.from = from;
          if (to) patch.to = to;
          patches.set(original.id, patch);
        } else if (original.type === 'ink') {
          patches.set(original.id, { x: original.x + dx, y: original.y + dy, points: original.points.map(shift) } as Partial<BoardInk>);
        } else {
          patches.set(original.id, { x: original.x + dx, y: original.y + dy });
        }
      }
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
    add(copiesOf(selected, [24, 24]));
  }, [add, canEdit, selected]);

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

  const insertImage = useCallback(
    async (bytes: Uint8Array, at?: BoardPoint) => {
      if (!canEdit) return;
      try {
        const image = await prepareBoardImage(bytes);
        const total = shared.mediaFiles().reduce((sum, item) => sum + item.bytes.length, 0);
        if (shared.mediaFiles().length >= 100 || total + image.bytes.length > 20 * 1024 * 1024) {
          setNotice(labels.imageLimit);
          return;
        }
        const scale = Math.min(1, 400 / Math.max(image.width, image.height));
        const width = Math.max(1, Math.round(image.width * scale));
        const height = Math.max(1, Math.round(image.height * scale));
        const centre = at ?? [camera.x + size.width / 2 / camera.zoom, camera.y + size.height / 2 / camera.zoom];
        shared.addMedia(image.path, image.bytes);
        add([{ id: newObjectId(), type: 'image', x: Math.round(centre[0] - width / 2), y: Math.round(centre[1] - height / 2), width, height, media: image.path, altText: '' }]);
      } catch (error) {
        const reason = error instanceof BoardImageError ? error.reason : 'unreadable';
        setNotice(reason === 'svg' ? labels.svgRefused : reason === 'type' ? labels.imageTypeRefused : reason === 'tooLarge' ? labels.imageLimit : labels.imageUnreadable);
      }
    },
    [add, camera, canEdit, labels, shared, size],
  );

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

  /** The outline under the pointer and the cursor that tells what a press there does. */
  const updateHover = (point: BoardPoint | null) => {
    const svg = svgRef.current;
    if (!point || tool !== 'select' || spaceDown || editing) {
      hover.set(null);
      if (svg) svg.style.cursor = '';
      return;
    }
    const hit = objectAt(objects, point, slack, lineSlack);
    hover.set(hit?.id ?? null);
    if (svg) svg.style.cursor = !hit ? '' : selection.includes(hit.id) && canEdit ? 'move' : hit.type === 'connector' ? 'pointer' : '';
  };

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button === 2) {
      // A right click lets go of a connector waiting for its second click.
      if (dragRef.current?.kind === 'connector') setDrag(null);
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
    const target = event.target as Element;
    const handle = target.getAttribute?.('data-handle');
    const endpoint = target.getAttribute?.('data-endpoint');
    if (editing) setEditing(null);
    hover.set(null);
    const waiting = dragRef.current;
    if (waiting?.kind === 'connector' && waiting.armed) {
      // The second click of a connector: it ends where the button comes up.
      setDrag({ ...waiting, current: point });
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
    if (handle === 'rotate' && selected.length === 1) {
      setDrag({ kind: 'rotate', id: selected[0]!.id, original: selected[0]! });
      return;
    }
    if (handle && selected.length === 1) {
      setDrag({ kind: 'resize', id: selected[0]!.id, handle: handle as Handle, original: selected[0]! });
      return;
    }
    if (endpoint && selected.length === 1 && selected[0]!.type === 'connector') {
      setDrag({ kind: 'endpoint', id: selected[0]!.id, end: endpoint as 'from' | 'to', current: point });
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
        const hit = connectTargetAt(objects, point, slack, frameReach);
        setDrag({ kind: 'connector', start: point, fromId: hit?.id ?? null, current: point, armed: false });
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
    const hit = objectAt(objects, point, slack, lineSlack);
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
    shared.stopCapturing();
    setDrag({ kind: 'move', start: point, originals: moveSet(ids), moved: false });
  };

  const eraseAt = (point: BoardPoint) => {
    const hit = [...objects].reverse().find((object) => object.type === 'ink' && objectAt([object], point, 6 / camera.zoom));
    if (hit) removeIds([hit.id]);
  };

  const frame = useRef<number | null>(null);
  const pending = useRef<{ clientX: number; clientY: number } | null>(null);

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
    pending.current = { clientX: event.clientX, clientY: event.clientY };
    if (frame.current !== null) return;
    const schedule = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (callback: () => void) => setTimeout(callback, 0) as unknown as number;
    frame.current = schedule(() => {
      frame.current = null;
      const latest = pending.current;
      pending.current = null;
      if (latest) handleMove(latest.clientX, latest.clientY);
    });
  };

  const handleMove = (clientX: number, clientY: number) => {
    const point = toBoard(clientX, clientY);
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
        const dx = Math.round(point[0] - drag.start[0]);
        const dy = Math.round(point[1] - drag.start[1]);
        if (!drag.moved && Math.hypot(dx, dy) < 2) return;
        moveBy(drag.originals, dx, dy);
        if (!drag.moved) setDrag({ ...drag, moved: true });
        return;
      }
      case 'marquee':
      case 'create':
      case 'connector':
      case 'endpoint':
        setDrag({ ...drag, current: point });
        return;
      case 'ink':
        setDrag({ kind: 'ink', points: [...drag.points, point] });
        return;
      case 'erase':
        eraseAt(point);
        return;
      case 'resize':
        resize(drag, point);
        return;
      case 'rotate': {
        const bounds = boundsOf(drag.original)!;
        const centre = centreOf(bounds);
        let degrees = (Math.atan2(point[1] - centre[1], point[0] - centre[0]) * 180) / Math.PI + 90;
        degrees = ((Math.round(degrees) % 360) + 360) % 360;
        shared.updateObjects(withRoutes(new Map([[drag.id, { rotation: degrees } as Partial<BoardObject>]])));
        return;
      }
      default:
        break;
    }
  };

  const resize = (current: Extract<Drag, { kind: 'resize' }>, point: BoardPoint) => {
    const original = current.original;
    const bounds = boundsOf(original);
    if (!bounds) return;
    const rotation = rotationOf(original);
    const centre = centreOf(bounds);
    const local = turn(point, centre, -rotation);
    const [hx, hy] = HANDLES[current.handle];
    let [left, top, right, bottom] = [bounds.x, bounds.y, bounds.x + bounds.width, bounds.y + bounds.height];
    if (hx < 0) left = Math.min(local[0], right - 8);
    if (hx > 0) right = Math.max(local[0], left + 8);
    if (hy < 0) top = Math.min(local[1], bottom - 8);
    if (hy > 0) bottom = Math.max(local[1], top + 8);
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
    const current = dragRef.current;
    setDrag(null);
    if (!current) return;
    // The last move may still wait for its frame: it is applied before the drop.
    pending.current = null;
    let moved = false;
    if (current.kind === 'move') {
      const dx = Math.round(point[0] - current.start[0]);
      const dy = Math.round(point[1] - current.start[1]);
      moved = current.moved || Math.hypot(dx, dy) >= 2;
      if (moved) moveBy(current.originals, dx, dy);
    } else if (current.kind === 'resize') {
      resize(current, point);
    } else if (current.kind === 'ink') {
      current.points.push(point);
    }
    switch (current.kind) {
      case 'move':
        if (moved) settleFrames(current.originals.keys(), new Set([...current.originals.values()].filter((object) => object.frameId && current.originals.has(object.frameId)).map((object) => object.id)));
        shared.stopCapturing();
        return;
      case 'marquee': {
        const box = { x: Math.min(current.start[0], point[0]), y: Math.min(current.start[1], point[1]), width: Math.abs(point[0] - current.start[0]), height: Math.abs(point[1] - current.start[1]) };
        if (box.width < 2 && box.height < 2) return;
        const inside = objectsInside(objects, box);
        setSelection(current.additive ? [...new Set([...selection, ...inside])] : inside);
        return;
      }
      case 'create':
        create(current.tool, current.start, point);
        return;
      case 'connector': {
        const click = Math.hypot(point[0] - current.start[0], point[1] - current.start[1]) < CLICK_DISTANCE;
        // A click arms the connector: a line follows the pointer to the next click.
        if (click && !current.armed) setDrag({ ...current, current: point, armed: true });
        else if (!click) finishConnector(current.start, current.fromId, point);
        return;
      }
      case 'endpoint': {
        const connector = byId.get(current.id) as BoardConnector | undefined;
        if (!connector) return;
        // The end never lands on the object the other end is bound to: no loop onto itself.
        const other = current.end === 'from' ? connector.to : connector.from;
        const except = new Set([current.id, ...('objectId' in other ? [other.objectId] : [])]);
        const hit = connectTargetAt(objects, point, slack, frameReach, except);
        const end = hit ? { objectId: hit.id, anchor: anchorOf(hit, point) } : { point: [Math.round(point[0]), Math.round(point[1])] as BoardPoint };
        const next = { ...connector, [current.end]: end } as BoardConnector;
        shared.updateObject(current.id, { [current.end]: end, points: routed(next, byId) });
        shared.stopCapturing();
        return;
      }
      case 'ink':
        finishInk(current.points);
        return;
      case 'resize':
      case 'rotate':
        settleFrames([current.id], new Set());
        shared.stopCapturing();
        return;
      default:
        shared.stopCapturing();
    }
  };

  const create = (kind: 'note' | 'shape' | 'text' | 'frame', start: BoardPoint, end: BoardPoint) => {
    const dragged = Math.abs(end[0] - start[0]) > 8 && Math.abs(end[1] - start[1]) > 8;
    const sizes = { note: [200, 200], shape: [160, 100], text: [240, 30], frame: [600, 400] } as const;
    const [defaultWidth, defaultHeight] = sizes[kind];
    const box = dragged
      ? { x: Math.min(start[0], end[0]), y: Math.min(start[1], end[1]), width: Math.abs(end[0] - start[0]), height: Math.abs(end[1] - start[1]) }
      : { x: start[0] - defaultWidth / 2, y: start[1] - defaultHeight / 2, width: defaultWidth, height: defaultHeight };
    const base = { id: newObjectId(), x: Math.round(box.x), y: Math.round(box.y), width: Math.round(Math.max(8, box.width)), height: Math.round(Math.max(8, box.height)) };
    let object: BoardObject;
    if (kind === 'note') object = { ...base, type: 'note', color: 'yellow', text: '', fontSize: 24, textAlign: 'center' };
    else if (kind === 'shape') object = { ...base, type: 'shape', geometry, fill: 'none', stroke: { color: 'black', width: 2, style: 'solid' }, text: '', fontSize: 24 };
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
      setSelection([]);
      setTool('select');
      setEditing(object.id);
      return;
    }
    if (!add([object])) return;
    setTool('select');
    if (kind !== 'frame') setEditing(object.id);
  };

  /** A connector from `start` to `end`; the connector tool stays on for the next one. */
  const finishConnector = (start: BoardPoint, fromId: string | null, end: BoardPoint) => {
    if (Math.hypot(end[0] - start[0], end[1] - start[1]) < CLICK_DISTANCE) return;
    const from = fromId ? byId.get(fromId) : undefined;
    const target = connectTargetAt(objects, end, slack, frameReach, new Set(from ? [from.id] : []));
    const connector = newConnector(
      from ? { objectId: from.id, anchor: anchorOf(from, start) } : { point: [Math.round(start[0]), Math.round(start[1])] },
      target ? { objectId: target.id, anchor: anchorOf(target, end) } : { point: [Math.round(end[0]), Math.round(end[1])] },
    );
    connector.points = routed(connector, byId);
    if (connector.points.length === 0) connector.points = [start, end];
    add([connector]);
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

  const onDoubleClick = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (!canEdit) return;
    const point = toBoard(event.clientX, event.clientY);
    const hit = objectAt(objects, point, slack, lineSlack);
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

  // Space held for panning is let go of when the page loses the keyboard, so panning never sticks.
  useEffect(() => {
    const release = () => setSpaceDown(false);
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
      return;
    }
    const object = shared.object(left);
    if (object?.type === 'text' && !(object.text ?? '').trim()) removeIds([left]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the end of an editing matters
  }, [editing]);

  // Keyboard and clipboard ------------------------------------------------------------------

  const order = useMemo(() => readingIds(objects), [objects]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    const command = event.ctrlKey || event.metaKey;
    const key = event.key;
    if (key === ' ') {
      setSpaceDown(true);
      event.preventDefault();
      return;
    }
    if (command && key.toLowerCase() === 'z') {
      event.preventDefault();
      if (!canEdit) return;
      if (event.shiftKey) shared.redo();
      else shared.undo();
      return;
    }
    if (command && key.toLowerCase() === 'y') {
      event.preventDefault();
      if (canEdit) shared.redo();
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
    if (command) return;
    if (key === 'Tab') {
      if (order.length === 0) return;
      event.preventDefault();
      const at = selection.length === 1 ? order.indexOf(selection[0]!) : -1;
      const next = order[(at + (event.shiftKey ? -1 : 1) + order.length) % order.length]!;
      setSelection([next]);
      const object = byId.get(next);
      if (object) bringIntoView(object);
      return;
    }
    if (key === 'Escape' && dragRef.current?.kind === 'connector') {
      // Esc drops the connector being drawn and keeps the tool for the next one.
      setDrag(null);
      return;
    }
    if (key === 'Escape') {
      setEditing(null);
      setSelection([]);
      setShortcuts(false);
      setFrameDelete(null);
      setTool('select');
      return;
    }
    if (key === 'Enter' && selected.length === 1 && canEdit) {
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
    if (key === '!' || (event.shiftKey && event.code === 'Digit1')) {
      fitView();
      return;
    }
    if (key === '@' || (event.shiftKey && event.code === 'Digit2')) {
      zoomToSelection();
      return;
    }
    if (key.toLowerCase() === 'c' && tool === 'connector' && canEdit) {
      // C again goes through the routes of the next connectors.
      setConnectorStyle((style) => ({ ...style, route: ROUTES[(ROUTES.indexOf(style.route) + 1) % ROUTES.length]! }));
      return;
    }
    if (key.toLowerCase() === 'l') {
      connectSelected();
      return;
    }
    const chosen = TOOL_KEYS[key.toLowerCase()];
    if (chosen && (canEdit || chosen === 'select' || chosen === 'hand')) {
      if (chosen === 'image') fileRef.current?.click();
      else setTool(chosen);
    }
  };

  const onKeyUp = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === ' ') setSpaceDown(false);
  };

  const clipboardOf = (chosen: BoardObject[]): BoardClipboard => {
    const paths = new Set(chosen.filter((object) => object.type === 'image').map((object) => (object as { media: string }).media));
    const media = [...paths].flatMap((path) => {
      const bytes = shared.mediaBytes(path);
      if (!bytes || bytes.length > 2 * 1024 * 1024) return [];
      let binary = '';
      bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
      return [{ path, base64: btoa(binary) }];
    });
    return { format: 'rely-board', objects: chosen, media };
  };

  const onCopy = (event: ReactClipboardEvent<HTMLDivElement>) => {
    if (editing || selected.length === 0) return;
    event.preventDefault();
    event.clipboardData.setData(BOARD_CLIPBOARD_TYPE, JSON.stringify(clipboardOf(selected)));
    event.clipboardData.setData('text/plain', selected.map(textOf).filter(Boolean).join('\n'));
  };

  const onCut = (event: ReactClipboardEvent<HTMLDivElement>) => {
    if (editing || selected.length === 0 || !canEdit) return;
    onCopy(event);
    removeIds(selection);
  };

  const onPaste = (event: ReactClipboardEvent<HTMLDivElement>) => {
    if (editing || !canEdit) return;
    const data = event.clipboardData;
    const state = awareness?.getLocalState()?.board as BoardPresence | undefined;
    const at: BoardPoint = state?.pointer ?? [camera.x + size.width / 2 / camera.zoom, camera.y + size.height / 2 / camera.zoom];
    const copied = parseClipboard(data.getData(BOARD_CLIPBOARD_TYPE));
    if (copied) {
      event.preventDefault();
      // The copy is untrusted: only what normalises as a board is kept.
      const box = unionOf(copied.objects.map(extentOf).filter((extent): extent is BoardBounds => extent !== null));
      const offset: BoardPoint = box ? [Math.round(at[0] - box.x), Math.round(at[1] - box.y)] : [24, 24];
      for (const item of copied.media) {
        try {
          const binary = atob(item.base64);
          const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
          if (/^media\/[0-9a-f]{64}\.(png|jpg|gif|webp)$/.test(item.path)) shared.addMedia(item.path, bytes);
        } catch {
          // A broken image is left out; its object shows a placeholder.
        }
      }
      let clean = copiesOf(copied.objects, offset);
      try {
        const { board: normalised } = normaliseBoard({ formatVersion: '1.0', objects: clean });
        clean = normalised.objects ?? [];
      } catch {
        clean = [];
      }
      add(clean);
      return;
    }
    const files = [...data.files].filter((file) => file.type.startsWith('image/') || file.name);
    if (files.length > 0) {
      event.preventDefault();
      for (const file of files) void file.arrayBuffer().then((buffer) => insertImage(new Uint8Array(buffer), at));
      return;
    }
    const html = data.getData('text/html');
    const text = data.getData('text/plain') || (html ? htmlText(html) : '');
    if (text.trim()) {
      event.preventDefault();
      add(pastedText(text, at));
    }
  };

  // Text editing ----------------------------------------------------------------------------

  const editedObject = editing ? (byId.get(editing) ?? (draft?.id === editing ? draft : undefined)) : undefined;
  const editText = (value: string) => {
    if (!editedObject) return;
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
        // The draft's first character: the object reaches the board, as one step to undo.
        if (text.length > 0 && add([{ ...editedObject, text, height }])) setDraft(null);
        return;
      }
      shared.updateObject(editedObject.id, { text, height });
    } else shared.updateObject(editedObject.id, { text });
  };

  const editor = (() => {
    if (!editedObject || !canEdit) return null;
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
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            setEditing(null);
            rootRef.current?.focus();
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
      const point = turn([centre[0], bounds.y - 24 / camera.zoom], centre, rotation);
      items.push(
        <g key="rotate">
          {coarse && <circle data-handle="rotate" className="rely-board-hit-target" cx={point[0]} cy={point[1]} r={target / 2} fill="transparent" style={{ cursor: 'grab' }} />}
          <circle data-handle="rotate" className="rely-board-handle" cx={point[0]} cy={point[1]} r={7 / camera.zoom} fill="#FFFFFF" stroke={SELECTION_COLOR} strokeWidth={1.5 / camera.zoom} style={{ cursor: 'grab' }} />
        </g>,
      );
    }
    return items;
  })();

  const preview = (() => {
    if (!drag) return null;
    const stroke = 1.5 / camera.zoom;
    switch (drag.kind) {
      case 'marquee':
      case 'create': {
        const box = { x: Math.min(drag.start[0], drag.current[0]), y: Math.min(drag.start[1], drag.current[1]), width: Math.abs(drag.current[0] - drag.start[0]), height: Math.abs(drag.current[1] - drag.start[1]) };
        return <rect x={box.x} y={box.y} width={box.width} height={box.height} fill="rgba(37, 99, 235, 0.08)" stroke={SELECTION_COLOR} strokeWidth={stroke} strokeDasharray={`${4 / camera.zoom}`} pointerEvents="none" />;
      }
      case 'connector':
        return <line x1={drag.start[0]} y1={drag.start[1]} x2={drag.current[0]} y2={drag.current[1]} stroke={SELECTION_COLOR} strokeWidth={2 / camera.zoom} pointerEvents="none" />;
      case 'endpoint': {
        const connector = byId.get(drag.id) as BoardConnector | undefined;
        const points = connector?.points ?? [];
        const fixed = drag.end === 'from' ? points[points.length - 1] : points[0];
        return fixed ? <line x1={fixed[0]} y1={fixed[1]} x2={drag.current[0]} y2={drag.current[1]} stroke={SELECTION_COLOR} strokeWidth={2 / camera.zoom} pointerEvents="none" /> : null;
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

  useImperativeHandle(
    ref,
    () => ({
      board: () => shared.read(),
      media: () => shared.mediaFiles(),
      selection: () => selection,
      selectedFrame: () => selectedFrame,
      fitView,
      zoomToSelection,
      shared,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- zoomToSelection reads the selection
    [fitView, fitBox, byId, selectedFrame, selection, shared],
  );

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

  const properties = (() => {
    if (!canEdit || selected.length === 0) return null;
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
              {align === 'left' ? '⯇' : align === 'center' ? '≡' : '⯈'}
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
          <b>B</b>
        </button>,
        <button key="italic" type="button" className="rely-tool" aria-pressed={Boolean(first.italic)} aria-label={labels.italic} title={labels.italic} onClick={() => update({ italic: !first.italic })}>
          <i>I</i>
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
          <input type="text" maxLength={500} value={first.altText ?? ''} onChange={(event) => shared.updateObject(first.id, { altText: event.target.value })} />
        </label>,
      );
    }
    controls.push(
      <div key="actions" className="rely-tool-group" role="group">
        {selected.filter(isBoxed).length === 2 && (
          <button type="button" className="rely-tool" onClick={connectSelected}>
            {labels.connect}
          </button>
        )}
        <button type="button" className="rely-tool" title={labels.bringToFront} aria-label={labels.bringToFront} onClick={() => shared.reorder(selection, 'front')}>
          ⤒
        </button>
        <button type="button" className="rely-tool" title={labels.sendToBack} aria-label={labels.sendToBack} onClick={() => shared.reorder(selection, 'back')}>
          ⤓
        </button>
        <button type="button" className="rely-tool" title={labels.duplicate} aria-label={labels.duplicate} onClick={duplicate}>
          ⧉
        </button>
        <button type="button" className="rely-tool" title={labels.delete} aria-label={labels.delete} onClick={deleteSelection}>
          🗑
        </button>
      </div>,
    );
    return (
      <div className="rely-toolbar rely-board-properties" role="toolbar" aria-label={labels.toolbar}>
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

  const tools: WhiteboardTool[] = canEdit ? ['select', 'hand', 'note', 'shape', 'text', 'connector', 'pen', 'eraser', 'image', 'frame'] : ['select', 'hand'];

  return (
    <div
      ref={rootRef}
      className={`rely-whiteboard-editor${props.className ? ` ${props.className}` : ''}`}
      tabIndex={0}
      role="application"
      aria-roledescription={labels.canvas}
      aria-label={labels.canvas}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onCopy={onCopy}
      onCut={onCut}
      onPaste={onPaste}
    >
      <div className="rely-toolbar-wrap">
        <div className="rely-toolbar" role="toolbar" aria-label={labels.toolbar}>
          <div className="rely-tool-group" role="group">
            {tools.map((name) => (
              <button
                key={name}
                type="button"
                className="rely-tool"
                aria-pressed={tool === name}
                title={labels.tools[name]}
                aria-label={labels.tools[name]}
                onClick={() => (name === 'image' ? fileRef.current?.click() : setTool(name))}
              >
                <span aria-hidden="true">{TOOL_ICONS[name]}</span>
              </button>
            ))}
          </div>
          {canEdit && tool === 'shape' && (
            <select className="rely-tool-select" aria-label={labels.tools.shape} value={geometry} onChange={(event) => setGeometry(event.target.value as BoardShapeGeometry)}>
              {SHAPE_GEOMETRIES.map((value) => (
                <option key={value} value={value}>
                  {labels.geometries[value]}
                </option>
              ))}
            </select>
          )}
          {canEdit && tool === 'pen' && (
            <div className="rely-tool-group" role="group" aria-label={labels.color}>
              {PALETTE_COLORS.map((color) => (
                <button key={color} type="button" className="rely-board-swatch" aria-label={labels.colors[color]} aria-pressed={penColor === color} style={{ background: BOARD_PALETTE[color].hex }} onClick={() => setPenColor(color)} />
              ))}
            </div>
          )}
          {canEdit && (
            <div className="rely-tool-group" role="group">
              <button type="button" className="rely-tool" disabled={!shared.canUndo()} title={labels.undo} aria-label={labels.undo} onClick={() => shared.undo()}>
                ↶
              </button>
              <button type="button" className="rely-tool" disabled={!shared.canRedo()} title={labels.redo} aria-label={labels.redo} onClick={() => shared.redo()}>
                ↷
              </button>
            </div>
          )}
          <div className="rely-tool-group" role="group" aria-label={labels.zoom}>
            <button type="button" className="rely-tool" title={labels.zoomOut} aria-label={labels.zoomOut} onClick={() => zoomAt(nextZoom(camera.zoom, -1))}>
              −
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
              +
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
              ?
            </button>
          </div>
          {workshop && awareness && <ReactionPicker labels={labels} onReact={react} />}
          {props.toolbarEnd}
        </div>
        {properties}
        {canEdit && tool === 'connector' && (
          <div className="rely-board-hint" role="status">
            {labels.connectorHint(labels.routes[connectorStyle.route])}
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
        <div ref={stageRef} className="rely-board-stage">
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
              setPresence({ pointer: null });
              updateHover(null);
            }}
            onDoubleClick={onDoubleClick}
            onContextMenu={(event) => event.preventDefault()}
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
            </g>
            {selected.map((object) => selectionOutline(object, SELECTION_COLOR, `own-${object.id}`))}
            {presenceLayer}
            {handles}
            {preview}
          </svg>
          {editor}
          {objects.length === 0 && canEdit && <div className="rely-board-empty">{labels.emptyHint}</div>}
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
        <div className="rely-board-dialog" role="dialog" aria-modal="true" aria-label={labels.shortcuts}>
          <h3>{labels.shortcuts}</h3>
          <dl>
            {labels.shortcutList.map(([keys, action]) => (
              <div key={keys}>
                <dt>{keys}</dt>
                <dd>{action}</dd>
              </div>
            ))}
          </dl>
          <button
            type="button"
            className="rely-tool"
            // eslint-disable-next-line jsx-a11y/no-autofocus -- the dialog's only action
            autoFocus
            onClick={() => setShortcuts(false)}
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
          if (file) void file.arrayBuffer().then((buffer) => insertImage(new Uint8Array(buffer)));
        }}
      />
      {props.poweredBy !== false && <PoweredBy />}
    </div>
  );
});
