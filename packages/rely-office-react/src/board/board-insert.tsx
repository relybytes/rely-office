// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// What inserts things on the whiteboard besides the tools: the menu of shapes and the quick insert
// palette (Ctrl+/) with its emoji stickers.

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import type { BoardShapeGeometry } from '../model.js';
import { SHAPE_GEOMETRIES, searchScore } from './board-model.js';
import type { WhiteboardEditorLabels } from './labels.js';

/** The data type a shape dragged from the shape menu travels under: its geometry. */
export const SHAPE_DRAG_TYPE = 'application/x-rely-board-shape';

/** A small drawing of each geometry, for the toolbar and the menu. */
export function GeometryIcon({ geometry }: Readonly<{ geometry: BoardShapeGeometry }>) {
  const shape = (() => {
    switch (geometry) {
      case 'roundedRectangle':
        return <rect x={2} y={4} width={12} height={8} rx={3} />;
      case 'ellipse':
        return <ellipse cx={8} cy={8} rx={6} ry={4.5} />;
      case 'diamond':
        return <path d="M8 2 L14 8 L8 14 L2 8 Z" />;
      case 'triangle':
        return <path d="M8 3 L14 13 L2 13 Z" />;
      default:
        return <rect x={2} y={4} width={12} height={8} />;
    }
  })();
  return (
    <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round">
      {shape}
    </svg>
  );
}

/**
 * The menu of the five geometries: a click inserts one, a drag places it where it is dropped. Esc
 * and Tab close it and give the keyboard back to the button that opened it (`onClose(true)`);
 * the keyboard moving elsewhere closes it where the keyboard went (`onClose(false)`).
 */
export function ShapeMenu({
  labels,
  current,
  onPick,
  onClose,
}: Readonly<{ labels: WhiteboardEditorLabels; current: BoardShapeGeometry; onPick: (geometry: BoardShapeGeometry) => void; onClose: (refocus: boolean) => void }>) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"], button')?.focus();
  }, []);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      items[(at + 1) % items.length]?.focus();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      items[(at - 1 + items.length) % items.length]?.focus();
    }
  };
  return (
    <div
      ref={menu}
      className="rely-board-shape-menu"
      role="menu"
      aria-label={labels.shapeMenu}
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        // The keyboard left for something else; the button beside the menu toggles it itself.
        const next = event.relatedTarget as Node | null;
        if (next && !event.currentTarget.parentElement?.contains(next)) onClose(false);
      }}
    >
      {SHAPE_GEOMETRIES.map((geometry) => (
        <button
          key={geometry}
          type="button"
          role="menuitemradio"
          aria-checked={geometry === current}
          className="rely-tool"
          title={labels.geometries[geometry]}
          aria-label={labels.geometries[geometry]}
          draggable
          onDragStart={(event) => {
            event.dataTransfer.setData(SHAPE_DRAG_TYPE, geometry);
            event.dataTransfer.effectAllowed = 'copy';
          }}
          onClick={() => onPick(geometry)}
        >
          <GeometryIcon geometry={geometry} />
        </button>
      ))}
    </div>
  );
}

/** One entry of the quick insert palette. */
export interface InsertEntry {
  id: string;
  label: string;
  /** Other words it is found by, in any language. */
  keywords?: readonly string[];
  icon?: ReactNode;
  /** Found only by a search, never listed when the search is empty. */
  searchOnly?: boolean;
  /** Runs the entry; true keeps the palette open (an entry that opens another list). */
  run: () => boolean | void;
}

/** Entries matching `query`, best first; the recently used first when nothing is typed. */
export function rankEntries(entries: readonly InsertEntry[], query: string, recent: readonly string[]): InsertEntry[] {
  const boost = (id: string) => {
    const at = recent.indexOf(id);
    return at < 0 ? 0 : 1 - at / (recent.length + 1);
  };
  if (!query.trim()) {
    const listed = entries.filter((entry) => !entry.searchOnly);
    const first = recent.map((id) => listed.find((entry) => entry.id === id)).filter((entry): entry is InsertEntry => entry !== undefined);
    return [...first, ...listed.filter((entry) => !recent.includes(entry.id))];
  }
  return entries
    .map((entry, index) => ({ entry, index, score: searchScore(query, [entry.label, ...(entry.keywords ?? [])]) }))
    .filter((item): item is { entry: InsertEntry; index: number; score: number } => item.score !== null)
    .sort((left, right) => right.score + boost(right.entry.id) - (left.score + boost(left.entry.id)) || left.index - right.index)
    .map((item) => item.entry);
}

/**
 * The quick insert palette: a search box over a list of entries, operated from the keyboard
 * (arrows, Enter, Esc) as a combobox with a listbox. `columns` above 1 lays the list out as a grid
 * the arrows move through in two directions (the emoji).
 */
export function QuickInsertPalette({
  labels,
  title,
  entries,
  recent,
  columns = 1,
  onClose,
}: Readonly<{
  labels: WhiteboardEditorLabels;
  title: string;
  entries: readonly InsertEntry[];
  recent: readonly string[];
  columns?: number;
  /** Closes the palette; `refocus` when it closed by Esc or a choice, false when the keyboard went elsewhere. */
  onClose: (refocus: boolean) => void;
}>) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const shown = useMemo(() => rankEntries(entries, query, recent), [entries, query, recent]);
  const current = Math.min(active, Math.max(0, shown.length - 1));
  const optionId = (index: number) => `${listId}-option-${index}`;

  // The palette is opened anew for each list (it is keyed by it): the search box takes the keyboard once.
  useEffect(() => {
    input.current?.focus();
  }, []);
  useEffect(() => {
    document.getElementById(optionId(current))?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the id follows the active option
  }, [current]);

  const choose = (entry: InsertEntry | undefined) => {
    if (!entry) return;
    if (entry.run() !== true) onClose(true);
    else setQuery('');
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    const step = (delta: number) => {
      event.preventDefault();
      if (shown.length > 0) setActive((current + delta + shown.length) % shown.length);
    };
    if (event.key === 'ArrowDown') step(columns);
    else if (event.key === 'ArrowUp') step(-columns);
    else if (columns > 1 && event.key === 'ArrowRight') step(1);
    else if (columns > 1 && event.key === 'ArrowLeft') step(-1);
    else if (event.key === 'Enter') {
      event.preventDefault();
      choose(shown[current]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    }
  };

  return (
    <div className="rely-board-palette" role="dialog" aria-label={title}>
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={shown.length > 0 ? optionId(current) : undefined}
        aria-label={title}
        placeholder={labels.quickInsertPlaceholder}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          if (!event.currentTarget.parentElement?.contains(event.relatedTarget as Node | null)) onClose(false);
        }}
      />
      <ul id={listId} role="listbox" aria-label={title} className={columns > 1 ? 'rely-board-palette-grid' : undefined} style={columns > 1 ? { gridTemplateColumns: `repeat(${columns}, 1fr)` } : undefined}>
        {shown.map((entry, index) => (
          <li
            key={entry.id}
            id={optionId(index)}
            role="option"
            aria-selected={index === current}
            title={columns > 1 ? entry.label : undefined}
            aria-label={columns > 1 ? entry.label : undefined}
            // The search box keeps the keyboard: a press on an entry never takes it away.
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => setActive(index)}
            onClick={() => choose(entry)}
          >
            {entry.icon !== undefined && <span className="rely-board-palette-icon" aria-hidden="true">{entry.icon}</span>}
            {columns === 1 && <span>{entry.label}</span>}
          </li>
        ))}
        {shown.length === 0 && (
          <li className="rely-board-palette-empty" role="presentation">
            {labels.quickInsertEmpty}
          </li>
        )}
      </ul>
    </div>
  );
}
