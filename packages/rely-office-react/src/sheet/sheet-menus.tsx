// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { ContextMenu, type ContextMenuItem } from '../menu/context-menu.js';
import { Icon } from '../icons.js';
import type { SheetGridLabels } from './labels.js';

/** One entry of a context menu; `separator` draws a line before it. */
export interface SheetMenuItem {
  key: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  separator?: boolean;
  /** The shortcut that does the same, shown at the end of the entry. */
  shortcut?: string;
  /** Why the entry is off, shown under it. */
  hint?: string;
  destructive?: boolean;
  /** A toggle, drawn with a check mark when true. */
  checked?: boolean;
  /** Entries of a submenu the entry opens instead of running `onSelect`. */
  submenu?: readonly ContextMenuItem[];
}

/** Where a menu opens, in the coordinates of the page. */
export interface MenuPosition {
  x: number;
  y: number;
}

/**
 * A context menu of the grid, the shared `ContextMenu`: focused on its first entry when it opens,
 * moved through with the arrow keys, Home, End and the first letters, chosen with Enter or Space,
 * closed with Escape or Tab or a press outside it; closing calls `onClose`, which gives the focus
 * back to the grid.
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
  return (
    <ContextMenu
      label={label}
      className="rely-sheet-context-menu"
      x={position.x}
      y={position.y}
      onClose={onClose}
      items={items.map(({ key, onSelect, ...item }) => ({ ...item, id: key, run: onSelect }))}
    />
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

/** One choice of a list validation; `value` is what the cell gets, '' to empty it. */
export interface ValidationChoice {
  value: string;
  label: string;
}

/** The cell a list menu opens from, in the coordinates of the page. */
export interface ValidationAnchor {
  left: number;
  top: number;
  bottom: number;
  width: number;
}

const TYPEAHEAD_PAUSE_MS = 700;

/**
 * The choices of a cell with a list validation, as the arrow of Excel and Google Sheets opens
 * them: every item of the list, whatever the cell holds, the current one checked. It opens under
 * the cell (above it when there is no room below), focused on the current choice; the arrow keys,
 * Home, End and typing the start of an item move through it, Enter or Space chooses, Escape or
 * Tab or a press outside it closes it.
 */
export function ValidationListMenu({
  label,
  choices,
  current,
  start,
  anchor,
  onChoose,
  onClose,
}: {
  label: string;
  choices: ValidationChoice[];
  /** The value of the cell, checked in the list when it is one of the choices. */
  current: string;
  /** The choice focused when it opens; the checked one, or the first, when not given. */
  start?: number;
  anchor: ValidationAnchor;
  onChoose: (value: string) => void;
  /** `refocus` is false when a press elsewhere closed it, so the focus stays where it went. */
  onClose: (refocus: boolean) => void;
}): ReactElement {
  const menu = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ x: anchor.left, y: anchor.bottom });
  const typed = useRef({ text: '', at: 0 });
  // The engine accepts the items whatever their case, so 'assente' checks 'Assente'.
  const checked = choices.findIndex((choice) => choice.value.toLowerCase() === current.toLowerCase());

  // Kept inside the window: with no room under the cell it opens above it.
  useLayoutEffect(() => {
    const element = menu.current;
    if (!element || typeof window === 'undefined') return;
    const { width, height } = element.getBoundingClientRect();
    const below = anchor.bottom + height + 4 <= window.innerHeight;
    const y = below ? anchor.bottom : anchor.top - height;
    setPlace({
      x: Math.max(0, Math.min(anchor.left, window.innerWidth - width - 4)),
      y: Math.max(0, Math.min(y, window.innerHeight - height - 4)),
    });
  }, [anchor]);

  useEffect(() => {
    const options = menu.current?.querySelectorAll<HTMLElement>('[role="option"]');
    const first = options?.[start ?? Math.max(0, checked)];
    first?.focus({ preventScroll: true });
    first?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it opens, the focus is the reader's afterwards
  }, []);

  useEffect(() => {
    const outside = (event: Event) => {
      const target = event.target as Element | null;
      if (!menu.current || menu.current.contains(target)) return;
      // The arrow toggles the menu itself; closing here would reopen it on the click.
      if (target?.closest?.('.rely-sheet-validation-arrow')) return;
      onClose(false);
    };
    // The menu is fixed where its cell was when it opened: a scroll of the page or of a box
    // around the grid, or a resize of the window, would leave it floating away, so they close it.
    // The focus goes back to the grid when it was in the menu, which is about to go.
    const moved = (event: Event) => {
      const target = event.target as Node | null;
      if (menu.current && target instanceof Node && menu.current.contains(target)) return;
      onClose(menu.current?.contains(document.activeElement) ?? false);
    };
    window.addEventListener('pointerdown', outside);
    window.addEventListener('mousedown', outside);
    window.addEventListener('scroll', moved, true);
    window.addEventListener('resize', moved);
    return () => {
      window.removeEventListener('pointerdown', outside);
      window.removeEventListener('mousedown', outside);
      window.removeEventListener('scroll', moved, true);
      window.removeEventListener('resize', moved);
    };
  }, [onClose]);

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const options = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
    const at = options.indexOf(document.activeElement as HTMLElement);
    const focus = (index: number) => {
      const option = options[Math.max(0, Math.min(index, options.length - 1))];
      option?.focus({ preventScroll: true });
      option?.scrollIntoView?.({ block: 'nearest' });
    };
    // A space typed soon after letters is part of the item searched for ('Non p'), not a choice.
    const searching =
      event.key === ' ' && typed.current.text !== '' && Date.now() - typed.current.at <= TYPEAHEAD_PAUSE_MS;
    if (event.key === 'ArrowDown') focus(at + 1);
    else if (event.key === 'ArrowUp') focus(at < 0 ? options.length - 1 : at - 1);
    else if (event.key === 'Home') focus(0);
    else if (event.key === 'End') focus(options.length - 1);
    else if (event.key === 'PageDown') focus(at + 8);
    else if (event.key === 'PageUp') focus(at - 8);
    else if ((event.key === 'Enter' || (event.key === ' ' && !searching)) && at >= 0) onChoose(choices[at].value);
    else if (event.key === 'Escape' || event.key === 'Tab') onClose(true);
    else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // Typeahead: the letters typed in a short while name the item to go to.
      const now = Date.now();
      const text = (now - typed.current.at > TYPEAHEAD_PAUSE_MS ? '' : typed.current.text) + event.key.toLowerCase();
      typed.current = { text, at: now };
      const from = text.length === 1 ? at + 1 : Math.max(0, at);
      for (let step = 0; step < choices.length; step += 1) {
        const index = (from + step) % choices.length;
        if (choices[index].label.toLowerCase().startsWith(text)) {
          focus(index);
          break;
        }
      }
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      ref={menu}
      className="rely-sheet-validation-menu"
      role="listbox"
      aria-label={label}
      style={{ left: place.x, top: place.y, minWidth: Math.max(120, anchor.width) }}
      onKeyDown={keys}
      onContextMenu={(event) => event.preventDefault()}
    >
      {choices.map((choice, index) => (
        <div
          key={`${index}:${choice.value}`}
          role="option"
          tabIndex={-1}
          aria-selected={index === checked}
          className={['rely-sheet-validation-option', choice.value === '' ? 'rely-sheet-validation-empty' : '']
            .filter(Boolean)
            .join(' ')}
          onMouseDown={(event) => event.preventDefault()}
          onMouseMove={(event) => {
            // The row under the pointer takes the focus, so it is the one marked and chosen by Enter.
            if (document.activeElement !== event.currentTarget) event.currentTarget.focus({ preventScroll: true });
          }}
          onClick={() => onChoose(choice.value)}
        >
          <span className="rely-sheet-validation-check" aria-hidden="true">
            {index === checked ? <Icon name="check" /> : null}
          </span>
          {choice.label}
        </div>
      ))}
    </div>
  );
}
