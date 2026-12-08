// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// The keyboard rules every editor shares: what counts as a command key, which targets are someone
// typing, and the browser keys an editor never lets through (Save page, bookmark, reload).

/** The parts of a keyboard event these rules read; React's and the DOM's events both fit. */
export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  getModifierState?: (key: 'AltGraph') => boolean;
}

/**
 * Whether AltGr is held. On Windows the browser reports AltGr as Ctrl+Alt, so a character typed
 * with it (`@`, `#`, `[`, `€` on an Italian keyboard) must never be read as a Ctrl command.
 */
export function isAltGraph(event: KeyLike): boolean {
  if (event.getModifierState?.('AltGraph')) return true;
  return event.ctrlKey && event.altKey && !event.metaKey;
}

/** Ctrl on Windows and Linux, Cmd on a Mac: both are accepted everywhere, AltGr never is. */
export function isCommand(event: KeyLike): boolean {
  return (event.ctrlKey || event.metaKey) && !isAltGraph(event);
}

/** Whether the page runs on a Mac, an iPhone or an iPad, where Cmd is the command key. */
export function isApplePlatform(): boolean {
  try {
    const navigator = globalThis.navigator as (Navigator & { userAgentData?: { platform?: string } }) | undefined;
    const platform = navigator?.userAgentData?.platform ?? navigator?.platform ?? '';
    return /mac|iphone|ipad|ipod/i.test(platform);
  } catch {
    return false;
  }
}

/**
 * The modifiers as a Mac menu writes them, in the order it writes them. Shift is also read in
 * the words a localised menu writes it with (Italian `Maiusc`, German `Umschalt`, French `Maj`,
 * Spanish `Mayús`).
 */
const APPLE_MODIFIERS: [RegExp, string][] = [
  [/^(alt|option)$/i, '⌥'],
  [/^(shift|maiusc|umschalt|maj|may[uú]s)$/i, '⇧'],
  [/^(ctrl|cmd|meta)$/i, '⌘'],
];

/**
 * A shortcut hint as the platform writes it. Menus name shortcuts as `Ctrl+Shift+V`, which
 * Windows and Linux show as it is; on a Mac, where Cmd is the command key, it reads `⇧⌘V`,
 * the modifiers as symbols in the order macOS menus give them.
 */
export function shortcutHint(keys: string, apple = isApplePlatform()): string {
  if (!apple) return keys;
  // A shortcut on the `+` key itself ends in `++`.
  const plusKey = keys.endsWith('++');
  const parts = (plusKey ? keys.slice(0, -2) : keys).split('+').filter((part) => part !== '');
  const key = plusKey ? '+' : parts.pop() ?? '';
  const known = parts.every((part) => APPLE_MODIFIERS.some(([name]) => name.test(part)));
  if (!known) return keys;
  const symbols = APPLE_MODIFIERS.filter(([name]) => parts.some((part) => name.test(part))).map(([, symbol]) => symbol);
  return `${symbols.join('')}${key}`;
}

/**
 * The name of the key that deletes, for a menu's hint: `name` (`Canc` on an Italian keyboard,
 * `Del` on an English one), or `⌫` on a Mac, whose key reads delete with that symbol.
 */
export function deleteKeyHint(name: string, apple = isApplePlatform()): string {
  return apple ? '⌫' : name;
}

/**
 * Whether a key types one character: no Ctrl or Cmd command, and Alt only as AltGr, or as the
 * Option key a Mac types `@`, `#` or `€` with.
 */
export function typesCharacter(event: KeyLike): boolean {
  if ([...event.key].length !== 1) return false;
  if (isAltGraph(event)) return true;
  if (event.ctrlKey || event.metaKey) return false;
  return !event.altKey || isApplePlatform();
}

/**
 * Whether `target` is a field someone types in (an input, a textarea, a select or an editable
 * element) other than `own`, the editor's own typing surface, and outside it.
 */
export function isTypingTarget(target: EventTarget | null, own?: Element | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  const element = target as HTMLElement;
  if (own && (own === element || own.contains(element))) return false;
  const tag = element.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (element.isContentEditable) return true;
  // jsdom does not compute isContentEditable: read the attribute up the tree.
  const editable = element.closest('[contenteditable]');
  return editable !== null && editable.getAttribute('contenteditable') !== 'false';
}

/**
 * The browser keys an editor keeps for itself, whatever has the focus inside it:
 * - Ctrl/Cmd+S never opens "Save page as"; it calls `onSave` (the host's save) when given.
 * - Ctrl/Cmd+D (bookmark) and Ctrl/Cmd+R (reload), with or without Shift, never reach the browser.
 *
 * Returns true when the key was one of them. Call it from the editor's root `onKeyDown`, after
 * the editor's own handlers, so Ctrl+D can still duplicate or fill down before it lands here.
 */
export function keepBrowserKeys(event: KeyLike & { preventDefault(): void }, onSave?: () => void): boolean {
  if (!isCommand(event) || event.altKey) return false;
  const key = event.key.toLowerCase();
  if (key === 's' && !event.shiftKey) {
    event.preventDefault();
    onSave?.();
    return true;
  }
  if (key === 'd' || key === 'r') {
    event.preventDefault();
    return true;
  }
  return false;
}
