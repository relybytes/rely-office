// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// The whiteboard's context menu (right click, long press, Shift+F10 or the Menu key): a list of
// actions operable by the keyboard, each naming its shortcut.

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';

/** One entry of the context menu; `separator` draws a line above it. */
export interface BoardMenuItem {
  id: string;
  label: string;
  /** The shortcut that does the same, shown at the end of the entry. */
  shortcut?: string;
  disabled?: boolean;
  separator?: boolean;
  run: () => void;
}

/**
 * The menu at (`x`, `y`) of its container, kept inside `bounds`: the first entry takes the focus,
 * the arrows, Home and End move through the entries, Enter runs one, Esc and Tab close it, as
 * does a press anywhere else.
 */
export function BoardContextMenu({
  label,
  items,
  x,
  y,
  bounds,
  onClose,
}: Readonly<{ label: string; items: readonly BoardMenuItem[]; x: number; y: number; bounds: { width: number; height: number }; onClose: (refocus: boolean) => void }>) {
  const menu = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const rect = menu.current?.getBoundingClientRect();
    const width = rect?.width ?? 0;
    const height = rect?.height ?? 0;
    setPlace({ left: Math.max(4, Math.min(x, bounds.width - width - 4)), top: Math.max(4, Math.min(y, bounds.height - height - 4)) });
  }, [bounds.height, bounds.width, x, y]);

  useEffect(() => {
    menu.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
    const onPress = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) onClose(false);
    };
    document.addEventListener('pointerdown', onPress, true);
    return () => document.removeEventListener('pointerdown', onPress, true);
  }, [onClose]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const entries = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? [])];
    const at = entries.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (index: number) => entries[(index + entries.length) % entries.length]?.focus();
    // The canvas's own keys never see what happens in the menu.
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      onClose(true);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      focus(at + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focus(at - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focus(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focus(entries.length - 1);
    }
  };

  return (
    <div ref={menu} className="rely-board-menu" role="menu" aria-label={label} style={{ left: place.left, top: place.top }} onKeyDown={onKeyDown} onContextMenu={(event) => event.preventDefault()}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          data-action={item.id}
          className={`rely-board-menu-item${item.separator ? ' rely-board-menu-separated' : ''}`}
          disabled={item.disabled}
          onClick={() => {
            onClose(true);
            item.run();
          }}
        >
          <span>{item.label}</span>
          {item.shortcut && (
            <kbd className="rely-board-menu-shortcut" aria-hidden="true">
              {item.shortcut}
            </kbd>
          )}
        </button>
      ))}
    </div>
  );
}
