// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import { SlideEditor, newGeometryShape, newTextShape, textBodyText, type SlideEditorHandle } from '../src/index.js';
import type { Presentation } from '../src/runtime/index.js';

const WIDTH = 12_192_000;
const HEIGHT = 6_858_000;

function presentation(): Presentation {
  return {
    widthEmu: WIDTH,
    heightEmu: HEIGHT,
    truncated: false,
    media: [],
    slides: [
      {
        shapes: [
          newTextShape({ x: 1_000_000, y: 1_000_000, width: 4_000_000, height: 1_000_000 }, 'Titolo'),
          newGeometryShape({ x: 6_000_000, y: 3_000_000, width: 2_000_000, height: 2_000_000 }, { type: 'ellipse' }),
        ],
      },
      { shapes: [newTextShape({ x: 0, y: 0, width: 3_000_000, height: 800_000 }, 'Seconda')] },
    ],
  };
}

function mount(props: Partial<Parameters<typeof SlideEditor>[0]> = {}) {
  const ref = createRef<SlideEditorHandle>();
  const view = render(<SlideEditor ref={ref} presentation={presentation()} {...props} />);
  const root = view.container.querySelector('.rely-slide-editor') as HTMLElement;
  const stage = view.container.querySelector('.rely-slide-stage') as HTMLElement;
  const canvas = () => screen.getByRole('group', { name: 'Slide' });
  const shape = (number: number) => within(canvas()).getByRole('button', { name: `Shape ${number}` });
  const current = () => ref.current!.getPresentation();
  const choose = (number: number) => {
    fireEvent.pointerDown(shape(number), { button: 0 });
    fireEvent.pointerUp(window);
  };
  return { ref, root, stage, shape, current, choose };
}

/** A copy command that sends a copy event, as a browser does, to the focused element. */
function fakeCopyCommand(): Map<string, string> {
  const data = new Map<string, string>();
  const execCommand = (command: string) => {
    if (command !== 'copy') return false;
    const event = new Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { setData: (type: string, value: string) => data.set(type, value) } });
    (document.activeElement ?? document.body).dispatchEvent(event);
    return true;
  };
  Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true, writable: true });
  return data;
}

afterEach(() => {
  delete (document as unknown as { execCommand?: unknown }).execCommand;
});

describe('SlideEditor keyboard shortcuts', () => {
  test('the toolbar Copy writes the system clipboard, so Ctrl+V pastes the shapes and not an older text', () => {
    const { stage, current, choose } = mount();
    const data = fakeCopyCommand();
    choose(1);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(data.get('text/plain')).toBe('Titolo');
    fireEvent.paste(stage, { clipboardData: { getData: (type: string) => data.get(type) ?? '', files: [] } });
    const shapes = current().slides[0].shapes!;
    expect(shapes).toHaveLength(3);
    expect(shapes[2]!.content.type === 'text' && textBodyText(shapes[2]!.content)).toBe('Titolo');
    expect(shapes[2]!.frame.x).toBeGreaterThan(1_000_000);

    // A cut from the toolbar too.
    choose(2);
    fireEvent.click(screen.getByRole('button', { name: 'Cut' }));
    expect(current().slides[0].shapes).toHaveLength(2);
    expect(data.get('text/plain')).toBe('');
    fireEvent.paste(stage, { clipboardData: { getData: (type: string) => data.get(type) ?? '', files: [] } });
    expect(current().slides[0].shapes).toHaveLength(3);
  });

  test('without the copy command the Clipboard API gets the text', () => {
    const writeText = vi.fn(() => Promise.resolve());
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    try {
      const { choose } = mount();
      choose(1);
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      expect(writeText).toHaveBeenCalledWith('Titolo');
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  test('during the slide show the editing keys change nothing', () => {
    const { root, stage, current, choose } = mount();
    choose(2);
    fireEvent.keyDown(stage, { key: 'Delete' });
    expect(current().slides[0].shapes).toHaveLength(1);
    fireEvent.keyDown(root, { key: 'F5' });
    const show = screen.getByRole('dialog', { name: 'Slide show' });
    fireEvent.keyDown(show, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(show, { key: 'y', ctrlKey: true });
    fireEvent.keyDown(stage, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(stage, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(stage, { key: 'Delete' });
    expect(current().slides[0].shapes).toHaveLength(1);
    // Ctrl+S still saves, and never opens the browser's dialog.
    expect(fireEvent.keyDown(show, { key: 's', ctrlKey: true })).toBe(false);
    fireEvent.keyDown(show, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Slide show' })).toBeNull();
    fireEvent.keyDown(stage, { key: 'z', ctrlKey: true });
    expect(current().slides[0].shapes).toHaveLength(2);
  });

  test('Escape leaves the text being written and keeps it', () => {
    const { stage, shape, current } = mount();
    fireEvent.doubleClick(shape(1));
    const text = stage.querySelector('[contenteditable="true"]') as HTMLElement;
    expect(text).not.toBeNull();
    text.focus();
    text.querySelector('span')!.textContent = 'Nuovo titolo';
    fireEvent.keyDown(text, { key: 'Escape' });
    expect(stage.querySelector('[contenteditable="true"]')).toBeNull();
    const first = current().slides[0].shapes![0]!;
    expect(first.content.type === 'text' && textBodyText(first.content)).toBe('Nuovo titolo');
    expect(document.activeElement).toBe(stage);
  });

  test('Ctrl+S calls the host; Ctrl+D and Ctrl+R never reach the browser, even while writing', () => {
    const onSaveShortcut = vi.fn();
    const { stage, shape } = mount({ onSaveShortcut });
    expect(fireEvent.keyDown(stage, { key: 's', metaKey: true })).toBe(false);
    expect(onSaveShortcut).toHaveBeenCalledTimes(1);
    fireEvent.doubleClick(shape(1));
    const text = stage.querySelector('[contenteditable="true"]') as HTMLElement;
    expect(fireEvent.keyDown(text, { key: 'd', ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(text, { key: 'r', ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(screen.getByRole('textbox', { name: 'Speaker notes' }), { key: 's', ctrlKey: true })).toBe(false);
    expect(onSaveShortcut).toHaveBeenCalledTimes(2);
  });

  test('the slide list goes through the slides, duplicates and removes them from the keyboard', async () => {
    const { current, stage } = mount();
    const thumbnail = (number: number) => screen.getByRole('button', { name: `Slide ${number}` });
    thumbnail(1).focus();
    fireEvent.keyDown(thumbnail(1), { key: 'ArrowDown' });
    expect(thumbnail(2).getAttribute('aria-current')).toBe('true');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    expect(document.activeElement).toBe(thumbnail(2));
    fireEvent.keyDown(thumbnail(2), { key: 'd', ctrlKey: true });
    expect(current().slides).toHaveLength(3);
    expect(thumbnail(3).getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(thumbnail(3), { key: 'Delete' });
    expect(current().slides).toHaveLength(2);
    fireEvent.keyDown(thumbnail(2), { key: 'Home' });
    expect(thumbnail(1).getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(thumbnail(1), { key: 'Enter' });
    expect(document.activeElement).toBe(stage);
    // With nothing chosen, Page Down on the canvas goes to the next slide.
    fireEvent.keyDown(stage, { key: 'PageDown' });
    expect(thumbnail(2).getAttribute('aria-current')).toBe('true');
  });

  test('a shape inserted from the toolbar takes the keys at once', () => {
    const { stage, current } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Rectangle' }));
    expect(document.activeElement).toBe(stage);
    fireEvent.keyDown(stage, { key: 'Delete' });
    expect(current().slides[0].shapes).toHaveLength(2);
  });

  test('a read-only presentation keeps Ctrl+A from choosing the page', () => {
    const { stage } = mount({ editable: false });
    expect(fireEvent.keyDown(stage, { key: 'a', ctrlKey: true })).toBe(false);
  });
});
