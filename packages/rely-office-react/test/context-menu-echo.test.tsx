// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// A real right click soon after a menu opened from the keyboard opens the menu at the pointer.

import { fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { ContextMenu, useContextMenu } from '../src/index.js';

function Surface() {
  const ref = useRef<HTMLDivElement>(null);
  const { menu, close, handlers } = useContextMenu({ ref });
  return (
    <div>
      <div ref={ref} tabIndex={0} data-testid="surface" {...handlers} />
      {menu ? <ContextMenu label="Menu" x={menu.x} y={menu.y} onClose={close} items={[{ id: 'one', label: 'One', run: () => undefined }]} /> : null}
    </div>
  );
}

describe('a right click soon after a keyboard menu', () => {
  it('opens the menu at the pointer once the keyboard menu was closed', () => {
    render(<Surface />);
    const surface = screen.getByTestId('surface');
    surface.focus();
    fireEvent.keyDown(surface, { key: 'F10', shiftKey: true });
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    // A mouse press, then the right click it makes: the user's own, not the browser's echo.
    fireEvent.pointerDown(surface, { button: 2, clientX: 300, clientY: 200 });
    fireEvent.mouseDown(surface, { button: 2, clientX: 300, clientY: 200 });
    fireEvent.contextMenu(surface, { clientX: 300, clientY: 200 });
    expect(screen.getByRole('menu').style.left).toBe('300px');
  });
});
