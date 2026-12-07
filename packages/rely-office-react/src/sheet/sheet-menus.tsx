// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import type { SheetGridLabels } from './labels.js';

/** One entry of a context menu; `separator` draws a line before it. */
export interface SheetMenuItem {
  key: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  separator?: boolean;
}

/** Where a menu opens, in the coordinates of the page. */
export interface MenuPosition {
  x: number;
  y: number;
}

/**
 * A context menu of the grid: a real menu, focused on its first entry when it opens, moved
 * through with the arrow keys, Home and End, chosen with Enter or Space, closed with Escape or
 * Tab or a click outside it; closing gives the focus back to whoever opened it (`onClose`).
 */
export function SheetContextMenu({
  label,
  items,
  position,
  onClose,
}: {
  label: string;
  items: SheetMenuItem[];
  position: MenuPosition;
  onClose: () => void;
}): ReactElement {
  const menu = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState(position);

  // Kept inside the window: a menu opened near its right or bottom edge opens the other way.
  useLayoutEffect(() => {
    const element = menu.current;
    if (!element || typeof window === 'undefined') return;
    const { width, height } = element.getBoundingClientRect();
    setPlace({
      x: Math.max(0, Math.min(position.x, window.innerWidth - width - 4)),
      y: Math.max(0, Math.min(position.y, window.innerHeight - height - 4)),
    });
  }, [position]);

  useEffect(() => {
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
  }, []);

  useEffect(() => {
    const outside = (event: MouseEvent) => {
      if (menu.current && !menu.current.contains(event.target as Node)) onClose();
    };
    window.addEventListener('mousedown', outside);
    return () => window.removeEventListener('mousedown', outside);
  }, [onClose]);

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const entries = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? []);
    const current = entries.indexOf(document.activeElement as HTMLElement);
    const focus = (index: number) => entries[(index + entries.length) % entries.length]?.focus();
    if (event.key === 'ArrowDown') focus(current + 1);
    else if (event.key === 'ArrowUp') focus(current < 0 ? entries.length - 1 : current - 1);
    else if (event.key === 'Home') focus(0);
    else if (event.key === 'End') focus(entries.length - 1);
    else if (event.key === 'Escape' || event.key === 'Tab') onClose();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      ref={menu}
      className="rely-sheet-context-menu"
      role="menu"
      aria-label={label}
      style={{ left: place.x, top: place.y }}
      onKeyDown={keys}
      onContextMenu={(event) => event.preventDefault()}
    >
      {items.map((item) => (
        <div key={item.key} className="rely-sheet-context-group">
          {item.separator ? <div className="rely-sheet-context-separator" role="separator" /> : null}
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            aria-disabled={item.disabled || undefined}
            className="rely-sheet-context-item"
            onClick={() => {
              if (item.disabled) return;
              onClose();
              item.onSelect();
            }}
          >
            {item.label}
          </button>
        </div>
      ))}
    </div>
  );
}

/**
 * The size of rows or columns, as Google Sheets asks it: a number of pixels, or fitted to the
 * data (their automatic size).
 */
export function SizePanel({
  words,
  title,
  axis,
  initial,
  position,
  onApply,
  onClose,
}: {
  words: SheetGridLabels;
  title: string;
  axis: 'row' | 'column';
  /** The size the panel starts from, in pixels. */
  initial: number;
  position: MenuPosition;
  /** The pixels chosen, or null to fit the data. */
  onApply: (pixels: number | null) => void;
  onClose: () => void;
}): ReactElement {
  const [fit, setFit] = useState(false);
  const [pixels, setPixels] = useState(String(Math.round(initial)));
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.select(), []);
  const value = Number(pixels);
  const valid = fit || (Number.isFinite(value) && value >= 0 && value <= 2000);
  const sizeLabel = axis === 'row' ? words.rowHeightPixels : words.columnWidthPixels;
  return (
    <form
      className="rely-sheet-size-panel"
      role="dialog"
      aria-label={title}
      style={{ left: position.x, top: position.y }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) onApply(fit ? null : value);
      }}
    >
      <strong>{title}</strong>
      <label>
        <input type="radio" name="rely-sheet-size" checked={!fit} onChange={() => setFit(false)} />
        <span>{sizeLabel}</span>
      </label>
      <input
        ref={input}
        type="number"
        min={0}
        max={2000}
        aria-label={sizeLabel}
        value={pixels}
        disabled={fit}
        onChange={(event) => setPixels(event.target.value)}
      />
      <label>
        <input type="radio" name="rely-sheet-size" checked={fit} onChange={() => setFit(true)} />
        <span>{words.fitToData}</span>
      </label>
      <div className="rely-sheet-filter-actions">
        <button type="submit" disabled={!valid}>
          {words.apply}
        </button>
        <button type="button" onClick={onClose}>
          {words.cancel}
        </button>
      </div>
    </form>
  );
}
