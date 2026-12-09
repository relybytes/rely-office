// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// The context menu every editor shares: a real menu (role="menu" of menuitem buttons) opened at a
// point of the window, operable by the keyboard, with shortcut hints and one level of submenus.
// Where it opens from (right click, long press, Shift+F10, the Menu key) is `useContextMenu`.

import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
} from 'react';
import { Icon } from '../icons.js';
import { isCommand, shortcutHint } from '../keyboard.js';

/** One entry of a context menu. */
export interface ContextMenuItem {
  /** Unique within its menu; also the entry's `data-action`. */
  id: string;
  label: string;
  /** What the entry does; an entry with a `submenu` opens it instead. */
  run?: () => void;
  /**
   * The shortcut that does the same, shown at the end of the entry, written as on Windows
   * (`Ctrl+C`, `Ctrl+Shift+V`): a Mac shows it with its own symbols (`⌘C`, `⇧⌘V`).
   */
  shortcut?: string;
  /** Shown and announced, but skipped by the arrow keys and not run. */
  disabled?: boolean;
  /** Why the entry is off, or what it needs: announced as its description and shown under it. */
  hint?: string;
  /** Draws a line above the entry. */
  separator?: boolean;
  /** An action that removes something, drawn in the danger colour. */
  destructive?: boolean;
  /** A toggle: `true` or `false` makes it a `menuitemcheckbox` with a check mark. */
  checked?: boolean;
  /** A colour drawn as a small square before the label, as a colour picker's entries show; `none` draws an empty one. */
  swatch?: string;
  /** Entries of a submenu (one level), opened by the entry with a click, Enter, Space or ArrowRight. */
  submenu?: readonly ContextMenuItem[];
}

export interface ContextMenuProps {
  /** The accessible name of the menu. */
  label: string;
  items: readonly ContextMenuItem[];
  /** Where the menu's top-left corner goes, in the coordinates of the window (`clientX`, `clientY`). */
  x: number;
  y: number;
  /**
   * Called once the menu should close: `refocus` is true when the focus should go back to whoever
   * opened it (an entry chosen, Escape, Tab), false for a press elsewhere, which keeps its own focus.
   */
  onClose: (refocus: boolean) => void;
  /** Extra class names for the menu element, for an editor that styles its own menus. */
  className?: string;
}

const ENABLED_ENTRY = '[role="menuitem"]:not([aria-disabled="true"]), [role="menuitemcheckbox"]:not([aria-disabled="true"])';
/** The gap kept between the menu and the edges of the window. */
const EDGE = 4;
/** How long letters typed in a row add up to one search. */
const TYPEAHEAD_MS = 700;

/** The menu at (`x`, `y`) of the window, kept inside it, its first enabled entry focused. */
export function ContextMenu({ label, items, x, y, onClose, className }: Readonly<ContextMenuProps>): ReactElement {
  const layer = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<{ id: string; x: number; flipX: number; y: number; focus: boolean } | null>(null);
  const parentFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onPress = (event: Event) => {
      if (!layer.current?.contains(event.target as Node)) onClose(false);
    };
    // Pointer events cover touch and pens; the mouse event covers what sends no pointer events.
    document.addEventListener('pointerdown', onPress, true);
    document.addEventListener('mousedown', onPress, true);
    return () => {
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('mousedown', onPress, true);
    };
  }, [onClose]);

  const openSubmenu = useCallback((item: ContextMenuItem, element: HTMLElement, focus: boolean) => {
    const rect = element.getBoundingClientRect();
    parentFocus.current = element;
    setOpen({ id: item.id, x: rect.right - 2, flipX: rect.left + 2, y: rect.top - EDGE, focus });
  }, []);

  const closeSubmenu = useCallback((refocus: boolean) => {
    setOpen(null);
    if (refocus) parentFocus.current?.focus();
  }, []);

  const activate = (item: ContextMenuItem, element: HTMLElement | null) => {
    if (item.disabled) return;
    if (item.submenu) {
      if (element) openSubmenu(item, element, true);
      return;
    }
    // Closed first, so the focus is back where it was before the action moves it.
    onClose(true);
    item.run?.();
  };

  const sub = open ? items.find((item) => item.id === open.id && item.submenu) : undefined;
  return (
    <div ref={layer} className="rely-context-menu-layer">
      <MenuPanel
        label={label}
        items={items}
        x={x}
        y={y}
        className={className}
        expanded={sub ? sub.id : null}
        focusFirst
        onActivate={activate}
        onOpenSubmenu={openSubmenu}
        onHover={(item, element) => {
          if (item.submenu && !item.disabled) openSubmenu(item, element, false);
          else if (open) setOpen(null);
        }}
        onEscape={() => onClose(true)}
        onTab={() => onClose(true)}
      />
      {sub && open ? (
        <MenuPanel
          key={sub.id}
          label={sub.label}
          items={sub.submenu ?? []}
          x={open.x}
          flipX={open.flipX}
          y={open.y}
          submenu
          expanded={null}
          focusFirst={open.focus}
          onActivate={activate}
          onOpenSubmenu={() => undefined}
          onHover={() => undefined}
          onBack={() => closeSubmenu(true)}
          onEscape={() => closeSubmenu(true)}
          onTab={() => onClose(true)}
        />
      ) : null}
    </div>
  );
}

/** One list of entries: the menu itself or its open submenu. */
function MenuPanel({
  label,
  items,
  x,
  y,
  flipX,
  className,
  submenu = false,
  expanded,
  focusFirst,
  onActivate,
  onOpenSubmenu,
  onHover,
  onBack,
  onEscape,
  onTab,
}: Readonly<{
  label: string;
  items: readonly ContextMenuItem[];
  x: number;
  y: number;
  /** A submenu with no room on the right opens to the left of this point. */
  flipX?: number;
  className?: string;
  submenu?: boolean;
  /** The entry whose submenu is open. */
  expanded: string | null;
  focusFirst: boolean;
  onActivate: (item: ContextMenuItem, element: HTMLElement | null) => void;
  onOpenSubmenu: (item: ContextMenuItem, element: HTMLElement, focus: boolean) => void;
  onHover: (item: ContextMenuItem, element: HTMLElement) => void;
  onBack?: () => void;
  onEscape: () => void;
  onTab: () => void;
}>): ReactElement {
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const [place, setPlace] = useState({ left: x, top: y });
  const typed = useRef({ text: '', at: 0 });

  // Kept inside the window: a menu opened near its right or bottom edge opens the other way.
  useLayoutEffect(() => {
    const rect = menu.current?.getBoundingClientRect();
    const width = rect?.width ?? 0;
    const height = rect?.height ?? 0;
    const viewWidth = typeof window === 'undefined' ? Infinity : window.innerWidth;
    const viewHeight = typeof window === 'undefined' ? Infinity : window.innerHeight;
    let left = x;
    if (left + width > viewWidth - EDGE && flipX !== undefined) left = flipX - width;
    setPlace({
      left: Math.max(EDGE, Math.min(left, viewWidth - width - EDGE)),
      top: Math.max(EDGE, Math.min(y, viewHeight - height - EDGE)),
    });
  }, [x, y, flipX]);

  useEffect(() => {
    if (!focusFirst) return;
    const first = menu.current?.querySelector<HTMLElement>(ENABLED_ENTRY);
    (first ?? menu.current)?.focus();
  }, [focusFirst]);

  const entries = () => [...(menu.current?.querySelectorAll<HTMLElement>(ENABLED_ENTRY) ?? [])];
  const itemOf = (element: Element | null) => {
    const action = element?.getAttribute('data-action');
    return action === null || action === undefined ? undefined : items.find((item) => item.id === action);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (isCommand(event) && !event.altKey) {
      const chord = event.key.toLowerCase();
      // Save goes on to the editor's root, which calls the host's save; bookmark and reload
      // never reach the browser. Both are kept from the browser even with the menu focused.
      if (chord === 's' && !event.shiftKey) {
        event.preventDefault();
        return;
      }
      if (chord === 'd' || chord === 'r') {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }
    // The editor's own keys never see what happens in the menu.
    event.stopPropagation();
    const list = entries();
    const active = document.activeElement as HTMLElement | null;
    const at = active ? list.indexOf(active) : -1;
    const focus = (index: number) => list[(index + list.length) % list.length]?.focus();
    const key = event.key;
    const current = at >= 0 ? itemOf(active) : undefined;
    if (key === 'ArrowDown') focus(at + 1);
    else if (key === 'ArrowUp') focus(at < 0 ? list.length - 1 : at - 1);
    else if (key === 'Home') focus(0);
    else if (key === 'End') focus(list.length - 1);
    else if (key === 'Enter' || key === ' ') {
      if (current && active) onActivate(current, active);
    } else if (key === 'ArrowRight' && current?.submenu && active) onOpenSubmenu(current, active, true);
    else if (key === 'ArrowLeft' && onBack) onBack();
    else if (key === 'Escape') onEscape();
    else if (key === 'Tab') onTab();
    else if (key.length === 1 && key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // Typeahead: the next entry whose label starts with the letters typed in a row.
      const now = Date.now();
      const text = now - typed.current.at < TYPEAHEAD_MS ? typed.current.text + key.toLowerCase() : key.toLowerCase();
      typed.current = { text, at: now };
      const labelOf = (element: HTMLElement) => (itemOf(element)?.label ?? '').toLowerCase();
      const start = text.length > 1 && at >= 0 ? at : at + 1;
      for (let step = 0; step < list.length; step += 1) {
        const index = (start + step) % list.length;
        if (labelOf(list[index]!).startsWith(text)) {
          focus(index);
          break;
        }
      }
    } else return;
    event.preventDefault();
  };

  const classes = ['rely-context-menu', submenu ? 'rely-context-submenu' : '', className ?? ''].filter(Boolean).join(' ');
  return (
    <div
      ref={menu}
      className={classes}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      style={{ left: place.left, top: place.top }}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      {items.map((item) => {
        const hintId = item.hint ? `${id}-${item.id}-hint` : undefined;
        const toggle = item.checked !== undefined;
        const itemClasses = ['rely-context-menu-item', item.destructive ? 'rely-context-menu-destructive' : ''].filter(Boolean).join(' ');
        return (
          <Fragment key={item.id}>
            {item.separator ? <div className="rely-context-menu-separator" role="separator" /> : null}
            <button
              type="button"
              role={toggle ? 'menuitemcheckbox' : 'menuitem'}
              aria-checked={toggle ? item.checked : undefined}
              tabIndex={-1}
              data-action={item.id}
              aria-disabled={item.disabled || undefined}
              aria-describedby={hintId}
              aria-haspopup={item.submenu ? 'menu' : undefined}
              aria-expanded={item.submenu ? expanded === item.id : undefined}
              className={itemClasses}
              onClick={(event) => onActivate(item, event.currentTarget)}
              onPointerEnter={(event) => onHover(item, event.currentTarget)}
            >
              {toggle ? (
                <span className="rely-context-menu-check" aria-hidden="true">
                  {item.checked ? <Icon name="check" /> : null}
                </span>
              ) : null}
              {item.swatch !== undefined ? (
                <span
                  className={['rely-context-menu-swatch', item.swatch === 'none' ? 'rely-context-menu-swatch-none' : ''].filter(Boolean).join(' ')}
                  style={item.swatch === 'none' ? undefined : { background: item.swatch }}
                  aria-hidden="true"
                />
              ) : null}
              <span className="rely-context-menu-label">
                {item.label}
                {item.hint ? (
                  // Hidden from the entry's name, read as its description.
                  <span id={hintId} className="rely-context-menu-hint" aria-hidden="true">
                    {item.hint}
                  </span>
                ) : null}
              </span>
              {item.shortcut ? (
                <kbd className="rely-context-menu-shortcut" aria-hidden="true">
                  {shortcutHint(item.shortcut)}
                </kbd>
              ) : null}
              {item.submenu ? (
                <span className="rely-context-menu-arrow" aria-hidden="true">
                  <Icon name="chevronRight" />
                </span>
              ) : null}
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}

