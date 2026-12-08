// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { isAltGraph, isCommand, isTypingTarget, keepBrowserKeys, typesCharacter, type KeyLike } from './keyboard.js';

const key = (value: string, modifiers: Partial<KeyLike> = {}): KeyLike & { preventDefault: () => void; prevented: boolean } => {
  const event = {
    key: value,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers,
    prevented: false,
    preventDefault() {
      event.prevented = true;
    },
  };
  return event;
};

describe('the shared keyboard rules', () => {
  test('Ctrl and Cmd are commands, AltGr never is', () => {
    expect(isCommand(key('z', { ctrlKey: true }))).toBe(true);
    expect(isCommand(key('z', { metaKey: true }))).toBe(true);
    expect(isCommand(key('z'))).toBe(false);
    expect(isAltGraph(key('@', { ctrlKey: true, altKey: true }))).toBe(true);
    expect(isCommand(key('@', { ctrlKey: true, altKey: true }))).toBe(false);
    expect(isCommand(key('e', { ctrlKey: true, getModifierState: (name) => name === 'AltGraph' }))).toBe(false);
  });

  test('a character is typed alone, with Shift or with AltGr, never with Ctrl or Cmd', () => {
    expect(typesCharacter(key('a'))).toBe(true);
    expect(typesCharacter(key('A', { shiftKey: true }))).toBe(true);
    expect(typesCharacter(key('€', { ctrlKey: true, altKey: true }))).toBe(true);
    expect(typesCharacter(key('a', { ctrlKey: true }))).toBe(false);
    expect(typesCharacter(key('a', { metaKey: true }))).toBe(false);
    expect(typesCharacter(key('Enter'))).toBe(false);
  });

  test('a field outside the editor surface is someone typing', () => {
    const surface = document.createElement('div');
    surface.setAttribute('contenteditable', 'true');
    const inner = document.createElement('p');
    surface.append(inner);
    const input = document.createElement('input');
    const plain = document.createElement('div');
    document.body.append(surface, input, plain);
    expect(isTypingTarget(input)).toBe(true);
    expect(isTypingTarget(document.createElement('textarea'))).toBe(true);
    expect(isTypingTarget(document.createElement('select'))).toBe(true);
    expect(isTypingTarget(inner)).toBe(true);
    expect(isTypingTarget(inner, surface)).toBe(false);
    expect(isTypingTarget(plain)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
    surface.remove();
    input.remove();
    plain.remove();
  });

  test('Save, bookmark and reload never reach the browser', () => {
    const onSave = vi.fn();
    const save = key('s', { ctrlKey: true });
    expect(keepBrowserKeys(save, onSave)).toBe(true);
    expect(save.prevented).toBe(true);
    expect(onSave).toHaveBeenCalledTimes(1);
    const bookmark = key('D', { metaKey: true, shiftKey: true });
    expect(keepBrowserKeys(bookmark)).toBe(true);
    expect(bookmark.prevented).toBe(true);
    const reload = key('r', { ctrlKey: true });
    expect(keepBrowserKeys(reload)).toBe(true);
    const typed = key('s', { ctrlKey: true, altKey: true });
    expect(keepBrowserKeys(typed, onSave)).toBe(false);
    expect(typed.prevented).toBe(false);
    expect(keepBrowserKeys(key('c', { ctrlKey: true }))).toBe(false);
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});
