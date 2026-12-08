// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Menu shortcut hints written with localised modifier names take the Mac symbols on a Mac.

import { ITALIAN_WHITEBOARD_EDITOR_LABELS } from '../src/board/labels.js';
import { shortcutHint } from '../src/keyboard.js';

describe('shortcut hints with the Italian Shift key name on a Mac', () => {
  const shift = ITALIAN_WHITEBOARD_EDITOR_LABELS.keys.shift;

  it('writes Ctrl+Maiusc+] (Bring to front of the whiteboard menu) with the Mac symbols', () => {
    expect(shortcutHint(`Ctrl+${shift}+]`, true)).toBe('⇧⌘]');
  });

  it('writes Maiusc+1 (Fit view of the whiteboard menu) with the Mac symbols', () => {
    expect(shortcutHint(`${shift}+1`, true)).toBe('⇧1');
  });
});
