// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Where a context menu opens from: a right click, a finger resting on the surface, Shift+F10 and
// the Menu key. The hook keeps whether the menu is open and where, and gives the focus back on close.

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';

/** What opened a context menu. */
export type ContextMenuSource = 'mouse' | 'touch' | 'keyboard';

/** An open context menu: where it goes, in the coordinates of the window, and what opened it. */
export interface ContextMenuState {
  x: number;
  y: number;
  source: ContextMenuSource;
  /** The element the right click or the press was on, or the focused one for the keyboard. */
  target: EventTarget | null;
}

export interface UseContextMenuOptions {
  /** The surface the menu belongs to: its events open the menu, and it takes the focus back on close. */
  ref: RefObject<HTMLElement | null>;
  /** No menu opens, and the browser's own menu is left alone. */
  disabled?: boolean;
  /**
   * Called before the menu opens, with where it will go; `false` keeps it closed (and, for a right
   * click, leaves the browser's own menu).
   */
  onOpen?: (state: ContextMenuState) => boolean | void;
  /** Where the keyboard opens the menu (the selection, the caret); by default the caret, else the middle of the surface. */
  keyboardAnchor?: () => { x: number; y: number } | null;
  /**
   * A surface where the user types (a document, a text box being edited): a right click with Ctrl
   * or Shift goes to the browser's own menu, which has the spelling suggestions.
   */
  textSurface?: boolean;
  /** Whether a finger resting on the surface opens the menu (true by default). */
  longPress?: boolean;
  /** Whether a field inside the surface is the surface's own text (its keys open the menu); by default only the surface itself is. */
  ownField?: (element: Element) => boolean;
}

export interface UseContextMenu {
  /** The open menu, or null. */
  menu: ContextMenuState | null;
  /** Opens the menu at a point of the window. */
  open: (x: number, y: number, source: ContextMenuSource, target?: EventTarget | null) => void;
  /** Closes the menu; with `refocus` the focus goes back to where it was when it opened. */
  close: (refocus?: boolean) => void;
  /** The handlers to put on the surface (or to call from its own handlers). */
  handlers: {
    onContextMenu: (event: ReactMouseEvent) => void;
    onKeyDown: (event: ReactKeyboardEvent) => void;
    onPointerDown: (event: ReactPointerEvent) => void;
    onPointerMove: (event: ReactPointerEvent) => void;
    onPointerUp: (event: ReactPointerEvent) => void;
    onPointerCancel: (event: ReactPointerEvent) => void;
  };
}

/** How long a finger rests before the menu opens. */
export const LONG_PRESS_MS = 500;
/** How far a finger may drift, in pixels, and still be resting. */
export const LONG_PRESS_SLOP = 8;
/** A browser's own `contextmenu` that follows a menu just opened by a key or a finger opens nothing more. */
const ECHO_MS = 1000;

const FIELD = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';

/**
 * Whether a key event belongs to a field the user types in that is not the surface's own: an
 * input, a text area, a select or an editable element inside (or outside) the editor, which keep
 * their keys. The surface itself, and what `ownField` accepts, are not foreign.
 */
export function isForeignField(target: EventTarget | null, surface: Element | null, ownField?: (element: Element) => boolean): boolean {
  if (!(target instanceof Element)) return false;
  if (target === surface) return false;
  const field = target.closest(FIELD);
  if (!field) return false;
  if (field === surface) return false;
  return !ownField?.(field);
}

/** Whether a key event is the context menu key: the Menu key, or Shift+F10 alone (no Ctrl, Alt or Meta). */
export function isContextMenuKey(event: { key: string; shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }): boolean {
  if (event.key === 'ContextMenu') return true;
  return event.key === 'F10' && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey;
}

/** The caret or the selection inside `surface`, where a menu from the keyboard opens. */
function caretPoint(surface: Element): { x: number; y: number } | null {
  const selection = typeof window === 'undefined' ? null : window.getSelection?.();
  if (!selection || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!surface.contains(range.commonAncestorContainer)) return null;
  const rect = range.getBoundingClientRect?.();
  if (!rect || (rect.width === 0 && rect.height === 0 && rect.left === 0 && rect.top === 0)) return null;
  return { x: rect.left, y: rect.bottom };
}

/** Wires a surface's context menu: right click, long press (touch), Shift+F10 and the Menu key. */
export function useContextMenu(options: UseContextMenuOptions): UseContextMenu {
  const latest = useRef(options);
  latest.current = options;
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const press = useRef<{ id: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const touches = useRef(new Set<number>());
  const openedAt = useRef(0);

  const cancelPress = useCallback(() => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  }, []);
  useEffect(() => cancelPress, [cancelPress]);

  const open = useCallback((x: number, y: number, source: ContextMenuSource, target: EventTarget | null = null) => {
    const { onOpen, ref } = latest.current;
    const state: ContextMenuState = { x, y, source, target };
    if (onOpen?.(state) === false) return false;
    const active = typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null);
    returnFocus.current = active && ref.current?.contains(active) ? active : ref.current;
    if (source !== 'mouse') openedAt.current = Date.now();
    setMenu(state);
    return true;
  }, []);

  const close = useCallback((refocus = true) => {
    // A right click after this is the user's own, never the echo of the menu just closed.
    openedAt.current = 0;
    setMenu(null);
    if (!refocus) return;
    const target = returnFocus.current?.isConnected ? returnFocus.current : latest.current.ref.current;
    target?.focus({ preventScroll: true });
  }, []);

  const onContextMenu = (event: ReactMouseEvent) => {
    const { disabled, textSurface } = latest.current;
    cancelPress();
    if (disabled) return;
    // The spelling suggestions live in the browser's menu: Ctrl or Shift reaches it in a text surface.
    if (textSurface && (event.ctrlKey || event.shiftKey)) return;
    if (Date.now() - openedAt.current < ECHO_MS) {
      // The browser's own event after a Menu key or a long press already handled.
      event.preventDefault();
      return;
    }
    if (open(event.clientX, event.clientY, 'mouse', event.target)) event.preventDefault();
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    const { disabled, ref, keyboardAnchor, ownField } = latest.current;
    if (disabled || event.defaultPrevented || !isContextMenuKey(event)) return;
    if (isForeignField(event.target, ref.current, ownField)) return;
    const surface = ref.current;
    let at = keyboardAnchor?.() ?? (surface ? caretPoint(surface) : null);
    if (!at && surface) {
      const rect = surface.getBoundingClientRect();
      at = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    if (!at) return;
    if (open(at.x, at.y, 'keyboard', event.target)) event.preventDefault();
  };

  const onPointerDown = (event: ReactPointerEvent) => {
    if (event.pointerType !== 'touch') {
      // A mouse or pen press starts a real right click; the echo of a key or a long press has none.
      openedAt.current = 0;
      return;
    }
    touches.current.add(event.pointerId);
    cancelPress();
    // Two fingers pinch or scroll: no menu.
    if (latest.current.disabled || latest.current.longPress === false || touches.current.size > 1) return;
    const { clientX: x, clientY: y, pointerId: id, target } = event;
    press.current = {
      id,
      x,
      y,
      timer: setTimeout(() => {
        press.current = null;
        open(x, y, 'touch', target);
      }, LONG_PRESS_MS),
    };
  };

  const onPointerMove = (event: ReactPointerEvent) => {
    const current = press.current;
    if (current && current.id === event.pointerId && Math.hypot(event.clientX - current.x, event.clientY - current.y) > LONG_PRESS_SLOP) cancelPress();
  };

  const onPointerEnd = (event: ReactPointerEvent) => {
    touches.current.delete(event.pointerId);
    if (press.current?.id === event.pointerId) cancelPress();
  };

  return {
    menu,
    open: (x, y, source, target) => void open(x, y, source, target ?? null),
    close,
    handlers: { onContextMenu, onKeyDown, onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd },
  };
}
