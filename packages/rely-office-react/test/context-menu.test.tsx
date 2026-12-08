// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { act, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef } from 'react';
import { vi } from 'vitest';
import {
  ContextMenu,
  ENGLISH_CONTEXT_MENU_LABELS,
  ITALIAN_CONTEXT_MENU_LABELS,
  canReadClipboard,
  isContextMenuKey,
  pasteMenuItem,
  readClipboard,
  useContextMenu,
  type ContextMenuItem,
  type UseContextMenuOptions,
} from '../src/index.js';
import { deleteKeyHint, shortcutHint } from '../src/keyboard.js';

function entry(name: string | RegExp): HTMLElement {
  return screen.getByRole('menuitem', { name });
}

function items(run: (id: string) => void): ContextMenuItem[] {
  return [
    { id: 'cut', label: 'Cut', shortcut: 'Ctrl+X', run: () => run('cut') },
    { id: 'copy', label: 'Copy', shortcut: 'Ctrl+C', run: () => run('copy') },
    { id: 'paste', label: 'Paste', disabled: true, hint: 'Use Ctrl+V', run: () => run('paste') },
    { id: 'duplicate', label: 'Duplicate', run: () => run('duplicate') },
    {
      id: 'arrange',
      label: 'Arrange',
      separator: true,
      submenu: [
        { id: 'front', label: 'Bring to front', run: () => run('front') },
        { id: 'back', label: 'Send to back', run: () => run('back') },
      ],
    },
    { id: 'grid', label: 'Show grid', checked: true, run: () => run('grid') },
    { id: 'delete', label: 'Delete', destructive: true, separator: true, run: () => run('delete') },
  ];
}

function openMenu(extra: Partial<Parameters<typeof ContextMenu>[0]> = {}) {
  const ran: string[] = [];
  const onClose = vi.fn();
  const behind = vi.fn();
  const view = render(
    <div onKeyDown={behind}>
      <button type="button">outside</button>
      <ContextMenu label="Actions" items={items((id) => ran.push(id))} x={40} y={50} onClose={onClose} {...extra} />
    </div>,
  );
  return { ran, onClose, behind, view, menu: screen.getByRole('menu', { name: 'Actions' }) };
}

function key(name: string, extra: Record<string, unknown> = {}) {
  fireEvent.keyDown(document.activeElement!, { key: name, ...extra });
}

describe('the shared context menu', () => {
  it('is a menu of entries with their shortcuts, separators, toggles, hints and destructive look', () => {
    const { menu } = openMenu();
    expect(menu.style.left).toBe('40px');
    expect(menu.style.top).toBe('50px');
    const names = [...menu.querySelectorAll('[data-action]')].map((element) => element.getAttribute('data-action'));
    expect(names).toEqual(['cut', 'copy', 'paste', 'duplicate', 'arrange', 'grid', 'delete']);
    // The shortcut is shown but kept out of the entry's name.
    expect(entry('Cut').textContent).toContain('Ctrl+X');
    expect(entry('Cut').querySelector('kbd')!.getAttribute('aria-hidden')).toBe('true');
    const paste = entry('Paste');
    expect(paste.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(paste.getAttribute('aria-describedby')!)!.textContent).toBe('Use Ctrl+V');
    const grid = screen.getByRole('menuitemcheckbox', { name: 'Show grid' });
    expect(grid.getAttribute('aria-checked')).toBe('true');
    expect(entry('Delete').className).toContain('rely-context-menu-destructive');
    expect(within(menu).getAllByRole('separator')).toHaveLength(2);
    expect(entry('Arrange').getAttribute('aria-haspopup')).toBe('menu');
    expect(entry('Arrange').getAttribute('aria-expanded')).toBe('false');
  });

  it('focuses the first enabled entry and moves with the arrows, Home, End and typeahead, skipping disabled ones', () => {
    render(
      <ContextMenu
        label="Actions"
        x={0}
        y={0}
        onClose={() => undefined}
        items={[
          { id: 'off', label: 'Off', disabled: true, run: () => undefined },
          { id: 'one', label: 'One', run: () => undefined },
          { id: 'two', label: 'Two', run: () => undefined },
          { id: 'three', label: 'Three', run: () => undefined },
        ]}
      />,
    );
    expect(document.activeElement).toBe(entry('One'));
    key('ArrowUp');
    expect(document.activeElement).toBe(entry('Three'));
    key('ArrowDown');
    expect(document.activeElement).toBe(entry('One'));
    key('End');
    expect(document.activeElement).toBe(entry('Three'));
    key('Home');
    expect(document.activeElement).toBe(entry('One'));
    key('t');
    expect(document.activeElement).toBe(entry('Two'));
    key('h');
    expect(document.activeElement).toBe(entry('Three'));
    key('o', { ctrlKey: true });
    expect(document.activeElement).toBe(entry('Three'));
  });

  it('runs an entry with Enter, Space or a click after closing with refocus, and runs nothing disabled', () => {
    const { ran, onClose } = openMenu();
    key('Enter');
    expect(ran).toEqual(['cut']);
    expect(onClose).toHaveBeenLastCalledWith(true);
    key('ArrowDown');
    key(' ');
    expect(ran).toEqual(['cut', 'copy']);
    fireEvent.click(entry('Paste'));
    expect(ran).toEqual(['cut', 'copy']);
    fireEvent.click(entry('Duplicate'));
    expect(ran).toEqual(['cut', 'copy', 'duplicate']);
  });

  it('closes with Escape and Tab (refocus), with a press outside (no refocus), not with one inside', () => {
    const { onClose, behind, menu } = openMenu();
    key('Escape');
    expect(onClose).toHaveBeenLastCalledWith(true);
    key('Tab');
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenLastCalledWith(true);
    fireEvent.pointerDown(entry('Copy'));
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'outside' }));
    expect(onClose).toHaveBeenLastCalledWith(false);
    // A key in the menu never reaches the editor behind it.
    key('x');
    expect(behind).not.toHaveBeenCalled();
    // Nor does the browser's own menu open on it.
    expect(fireEvent.contextMenu(menu)).toBe(false);
  });

  it('stays inside the window near its right and bottom edges', () => {
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { x: 0, y: 0, left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100, toJSON: () => ({}) } as DOMRect;
    });
    try {
      render(<ContextMenu label="Edge" items={[{ id: 'a', label: 'A', run: () => undefined }]} x={window.innerWidth - 10} y={window.innerHeight - 10} onClose={() => undefined} />);
      const menu = screen.getByRole('menu', { name: 'Edge' });
      expect(menu.style.left).toBe(`${window.innerWidth - 204}px`);
      expect(menu.style.top).toBe(`${window.innerHeight - 104}px`);
    } finally {
      spy.mockRestore();
    }
  });

  it('opens a submenu with ArrowRight, Enter or a click, goes back with ArrowLeft or Escape, runs its entries', () => {
    const { ran, onClose } = openMenu();
    entry('Arrange').focus();
    key('ArrowRight');
    const sub = screen.getByRole('menu', { name: 'Arrange' });
    expect(entry('Arrange').getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(within(sub).getByRole('menuitem', { name: 'Bring to front' }));
    key('ArrowDown');
    expect(document.activeElement).toBe(entry('Send to back'));
    key('ArrowLeft');
    expect(screen.queryByRole('menu', { name: 'Arrange' })).toBeNull();
    expect(document.activeElement).toBe(entry('Arrange'));
    key('Enter');
    expect(screen.getByRole('menu', { name: 'Arrange' })).toBeDefined();
    key('Escape');
    expect(screen.queryByRole('menu', { name: 'Arrange' })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(entry('Arrange'));
    key('Enter');
    expect(ran).toEqual(['front']);
    expect(onClose).toHaveBeenLastCalledWith(true);
  });

  it('opens a submenu under the pointer without taking the focus, and closes it over another entry', () => {
    openMenu();
    fireEvent.pointerEnter(entry('Arrange'));
    expect(screen.getByRole('menu', { name: 'Arrange' })).toBeDefined();
    expect(document.activeElement).toBe(entry('Cut'));
    // A press inside the submenu is inside the menu.
    fireEvent.pointerEnter(entry('Duplicate'));
    expect(screen.queryByRole('menu', { name: 'Arrange' })).toBeNull();
  });

  it('keeps the old class names of the sheet and the whiteboard as extra classes', () => {
    const { menu } = openMenu({ className: 'rely-board-menu' });
    expect(menu.className).toBe('rely-context-menu rely-board-menu');
  });
});

function Surface(props: Partial<UseContextMenuOptions> & { field?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const { field, ...options } = props;
  const { menu, close, handlers } = useContextMenu({ ref, ...options });
  return (
    <div>
      <div ref={ref} tabIndex={0} data-testid="surface" {...handlers}>
        {field ? <input aria-label="field" /> : null}
      </div>
      {menu ? (
        <ContextMenu
          label={`Menu from ${menu.source}`}
          x={menu.x}
          y={menu.y}
          onClose={close}
          items={[{ id: 'one', label: 'One', run: () => undefined }]}
        />
      ) : null}
    </div>
  );
}

describe('useContextMenu', () => {
  it('opens on a right click at the pointer, instead of the browser’s menu, and gives the focus back on close', () => {
    render(<Surface />);
    const surface = screen.getByTestId('surface');
    surface.focus();
    expect(fireEvent.contextMenu(surface, { clientX: 30, clientY: 60 })).toBe(false);
    const menu = screen.getByRole('menu', { name: 'Menu from mouse' });
    expect([menu.style.left, menu.style.top]).toEqual(['30px', '60px']);
    key('Escape');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(surface);
  });

  it('leaves Ctrl or Shift with a right click to the browser’s menu in a text surface (spelling)', () => {
    render(<Surface textSurface />);
    const surface = screen.getByTestId('surface');
    expect(fireEvent.contextMenu(surface, { ctrlKey: true })).toBe(true);
    expect(fireEvent.contextMenu(surface, { shiftKey: true })).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(fireEvent.contextMenu(surface)).toBe(false);
    expect(screen.getByRole('menu')).toBeDefined();
  });

  it('takes Ctrl or Shift with a right click outside text surfaces', () => {
    render(<Surface />);
    expect(fireEvent.contextMenu(screen.getByTestId('surface'), { shiftKey: true })).toBe(false);
    expect(screen.getByRole('menu')).toBeDefined();
  });

  it('opens from Shift+F10 and the Menu key, not with Ctrl, Alt (AltGr) or Meta, nor in a field of its own', () => {
    render(<Surface field />);
    const surface = screen.getByTestId('surface');
    surface.focus();
    for (const modifiers of [{ ctrlKey: true }, { altKey: true }, { ctrlKey: true, altKey: true }, { metaKey: true }]) {
      expect(fireEvent.keyDown(surface, { key: 'F10', shiftKey: true, ...modifiers })).toBe(true);
    }
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'field' }), { key: 'ContextMenu' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(fireEvent.keyDown(surface, { key: 'F10', shiftKey: true })).toBe(false);
    expect(screen.getByRole('menu', { name: 'Menu from keyboard' })).toBeDefined();
    key('Escape');
    expect(document.activeElement).toBe(surface);
    fireEvent.keyDown(surface, { key: 'ContextMenu' });
    expect(screen.getByRole('menu')).toBeDefined();
    // The browser's own event that follows the Menu key opens nothing more.
    expect(fireEvent.contextMenu(surface, { clientX: 300, clientY: 300 })).toBe(false);
    expect(screen.getByRole('menu').style.left).not.toBe('300px');
  });

  it('opens a field accepted as the surface’s own from the keyboard, and at the anchor given', () => {
    render(<Surface field ownField={() => true} keyboardAnchor={() => ({ x: 12, y: 34 })} />);
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'field' }), { key: 'ContextMenu' });
    const menu = screen.getByRole('menu');
    expect([menu.style.left, menu.style.top]).toEqual(['12px', '34px']);
  });

  it('keeps the browser’s menu when onOpen refuses, and opens nothing while disabled', () => {
    const { rerender } = render(<Surface onOpen={() => false} />);
    expect(fireEvent.contextMenu(screen.getByTestId('surface'))).toBe(true);
    rerender(<Surface disabled />);
    expect(fireEvent.contextMenu(screen.getByTestId('surface'))).toBe(true);
    expect(fireEvent.keyDown(screen.getByTestId('surface'), { key: 'ContextMenu' })).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  describe('a long press', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    function touch(type: 'pointerDown' | 'pointerMove' | 'pointerUp', target: Element, x: number, y: number, pointerId = 1) {
      const event = createEvent[type](target, { clientX: x, clientY: y, pointerId });
      Object.defineProperty(event, 'pointerType', { value: 'touch' });
      fireEvent(target, event);
    }

    it('of a finger opens the menu where it rests, drifting up to 8 pixels', () => {
      render(<Surface />);
      const surface = screen.getByTestId('surface');
      touch('pointerDown', surface, 100, 100);
      touch('pointerMove', surface, 105, 105);
      act(() => void vi.advanceTimersByTime(499));
      expect(screen.queryByRole('menu')).toBeNull();
      act(() => void vi.advanceTimersByTime(1));
      const menu = screen.getByRole('menu', { name: 'Menu from touch' });
      expect([menu.style.left, menu.style.top]).toEqual(['100px', '100px']);
      // The browser's own long press menu that may follow is swallowed.
      expect(fireEvent.contextMenu(surface)).toBe(false);
    });

    it('is no menu when the finger moves, lifts, or a second finger joins', () => {
      render(<Surface />);
      const surface = screen.getByTestId('surface');
      touch('pointerDown', surface, 100, 100);
      touch('pointerMove', surface, 109, 100);
      act(() => void vi.advanceTimersByTime(600));
      touch('pointerUp', surface, 109, 100);
      touch('pointerDown', surface, 100, 100);
      touch('pointerUp', surface, 100, 100);
      act(() => void vi.advanceTimersByTime(600));
      touch('pointerDown', surface, 100, 100, 1);
      touch('pointerDown', surface, 200, 100, 2);
      act(() => void vi.advanceTimersByTime(600));
      expect(screen.queryByRole('menu')).toBeNull();
    });

    it('is off when the surface asks', () => {
      render(<Surface longPress={false} />);
      touch('pointerDown', screen.getByTestId('surface'), 100, 100);
      act(() => void vi.advanceTimersByTime(600));
      expect(screen.queryByRole('menu')).toBeNull();
    });
  });

  it('knows the context menu key', () => {
    const base = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
    expect(isContextMenuKey({ ...base, key: 'ContextMenu' })).toBe(true);
    expect(isContextMenuKey({ ...base, key: 'F10', shiftKey: true })).toBe(true);
    expect(isContextMenuKey({ ...base, key: 'F10' })).toBe(false);
    expect(isContextMenuKey({ ...base, key: 'F10', shiftKey: true, ctrlKey: true, altKey: true })).toBe(false);
  });
});

describe('Paste from a menu', () => {
  function withClipboard(value: Partial<Clipboard> | undefined, run: () => Promise<void> | void) {
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value });
    return Promise.resolve()
      .then(run)
      .finally(() => {
        if (original) Object.defineProperty(navigator, 'clipboard', original);
        else delete (navigator as { clipboard?: unknown }).clipboard;
      });
  }

  it('is on with the editor’s own copy, else only when the browser may read the clipboard, and says why it is off', async () => {
    const run = () => undefined;
    await withClipboard(undefined, () => {
      expect(canReadClipboard()).toBe(false);
      expect(pasteMenuItem(ENGLISH_CONTEXT_MENU_LABELS, { internal: true, run })).toMatchObject({ id: 'paste', label: 'Paste', shortcut: 'Ctrl+V', disabled: false, hint: undefined });
      expect(pasteMenuItem(ITALIAN_CONTEXT_MENU_LABELS, { internal: false, run })).toMatchObject({
        label: 'Incolla',
        disabled: true,
        hint: 'Usa Ctrl+V per incollare: questo browser non permette alla pagina di leggere gli appunti',
      });
      // A Mac pastes with Cmd+V: the hint names the key that works there.
      const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
      try {
        expect(pasteMenuItem(ENGLISH_CONTEXT_MENU_LABELS, { internal: false, run }).hint).toBe(
          'Use ⌘V to paste: this browser does not let the page read the clipboard',
        );
      } finally {
        platform.mockRestore();
      }
    });
    await withClipboard({ readText: async () => 'x' }, () => {
      expect(canReadClipboard()).toBe(true);
      expect(pasteMenuItem(ENGLISH_CONTEXT_MENU_LABELS, { internal: false, run, label: 'Paste here' })).toMatchObject({ label: 'Paste here', disabled: false });
    });
  });

  it('reads the HTML and the text with read, the text with readText, and nothing when refused', async () => {
    const blob = (text: string) => ({ text: async () => text }) as Blob;
    const item = { types: ['text/html', 'text/plain'], getType: async (type: string) => blob(type === 'text/html' ? '<b>x</b>' : 'x') } as unknown as ClipboardItem;
    await withClipboard({ read: async () => [item], readText: async () => 'plain' }, async () => {
      expect(await readClipboard({ html: true })).toEqual({ text: 'x', html: '<b>x</b>' });
      expect(await readClipboard()).toEqual({ text: 'plain' });
    });
    await withClipboard({ read: async () => Promise.reject(new Error('denied')), readText: async () => 'plain' }, async () => {
      expect(await readClipboard({ html: true })).toEqual({ text: 'plain' });
    });
    await withClipboard({ readText: async () => Promise.reject(new Error('denied')) }, async () => {
      expect(await readClipboard()).toBeNull();
    });
    await withClipboard(undefined, async () => {
      expect(await readClipboard()).toBeNull();
    });
  });
});

describe('the shortcut hints', () => {
  it('stay as written on Windows and Linux and take the Mac symbols on a Mac', () => {
    expect(shortcutHint('Ctrl+Shift+V', false)).toBe('Ctrl+Shift+V');
    expect(shortcutHint('Ctrl+C', true)).toBe('⌘C');
    expect(shortcutHint('Ctrl+Shift+V', true)).toBe('⇧⌘V');
    expect(shortcutHint('Shift+Alt+Ctrl+K', true)).toBe('⌥⇧⌘K');
    expect(shortcutHint('Ctrl+]', true)).toBe('⌘]');
    expect(shortcutHint('Ctrl++', true)).toBe('⌘+');
    expect(shortcutHint('V', true)).toBe('V');
    expect(shortcutHint('Fn+F2', true)).toBe('Fn+F2');
    expect(deleteKeyHint(ITALIAN_CONTEXT_MENU_LABELS.deleteKey, false)).toBe('Canc');
    expect(deleteKeyHint(ENGLISH_CONTEXT_MENU_LABELS.deleteKey, false)).toBe('Del');
    expect(deleteKeyHint(ITALIAN_CONTEXT_MENU_LABELS.deleteKey, true)).toBe('⌫');
  });

  it('are drawn as the platform writes them', () => {
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    try {
      render(<ContextMenu label="Actions" x={10} y={10} items={items(() => undefined)} onClose={() => undefined} />);
      expect(entry('Copy').querySelector('kbd')?.textContent).toBe('⌘C');
    } finally {
      platform.mockRestore();
    }
  });
});

describe('the shared labels', () => {
  it('have the same entries in Italian and English, none empty', () => {
    expect(Object.keys(ITALIAN_CONTEXT_MENU_LABELS).sort()).toEqual(Object.keys(ENGLISH_CONTEXT_MENU_LABELS).sort());
    for (const value of [...Object.values(ITALIAN_CONTEXT_MENU_LABELS), ...Object.values(ENGLISH_CONTEXT_MENU_LABELS)]) expect(value).not.toBe('');
  });
});
