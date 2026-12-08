// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// The whiteboard's context menu (right click, long press, Shift+F10 or the Menu key): a list of
// actions operable by the keyboard, each naming its shortcut.

import type { ReactElement } from 'react';
import { ContextMenu, type ContextMenuItem } from '../menu/context-menu.js';

/** One entry of the context menu; `separator` draws a line above it. */
export interface BoardMenuItem extends ContextMenuItem {
  run: () => void;
}

/**
 * The shared `ContextMenu` at (`x`, `y`) of the window, kept inside it: the first entry takes the
 * focus, the arrows, Home, End and the first letters move through the entries, Enter runs one,
 * Esc and Tab close it (`refocus` true), as does a press anywhere else (`refocus` false).
 */
export function BoardContextMenu({
  label,
  items,
  x,
  y,
  onClose,
}: Readonly<{ label: string; items: readonly BoardMenuItem[]; x: number; y: number; onClose: (refocus: boolean) => void }>): ReactElement {
  return <ContextMenu label={label} items={items} x={x} y={y} onClose={onClose} className="rely-board-menu" />;
}
