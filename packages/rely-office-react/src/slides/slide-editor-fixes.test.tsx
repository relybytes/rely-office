// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Slide editor regressions: text kept on a click elsewhere, the caret on Enter, the toolbar Paste,
// the shapes gallery, collaborative undo, speaker notes, the slide show and the toolbar icons.

import { act, fireEvent, render, screen } from '@testing-library/react';
import * as Y from 'yjs';
import { SharedPresentation } from '../collab/slides-collab.js';
import type { Presentation } from '../model.js';
import { SlideEditor } from './slide-editor.js';
import { newGeometryShape, newTextShape, textBodyText } from './slide-model.js';
import { newTableShape } from './slide-tools.js';

function presentation(): Presentation {
  return {
    widthEmu: 12_192_000,
    heightEmu: 6_858_000,
    truncated: false,
    media: [],
    slides: [
      {
        shapes: [
          newTextShape({ x: 1_000_000, y: 1_000_000, width: 4_000_000, height: 1_000_000 }, 'Hello'),
          newGeometryShape({ x: 6_000_000, y: 3_000_000, width: 2_000_000, height: 2_000_000 }, { type: 'rectangle' }),
        ],
      },
    ],
  };
}

function shapeElement(container: HTMLElement, index: number): HTMLElement {
  return container.querySelector(`[data-shape="${index}"]`) as HTMLElement;
}

function stage(container: HTMLElement): HTMLElement {
  return container.querySelector('.rely-slide-stage') as HTMLElement;
}

describe('slide editor', () => {
  test('text typed in a shape is kept when the user clicks another shape', () => {
    let latest: Presentation | null = null;
    const { container } = render(<SlideEditor presentation={presentation()} onChange={(next) => (latest = next)} />);
    fireEvent.doubleClick(shapeElement(container, 0));
    const editable = container.querySelector('[contenteditable="true"]') as HTMLElement;
    expect(editable).not.toBeNull();
    editable.querySelector('[data-run="0"]')!.textContent = 'Hello world';

    // A click on another shape: pointerdown first (React commits the end of the editing), then the
    // mousedown moves the focus and the text being written blurs.
    fireEvent.pointerDown(shapeElement(container, 1), { button: 0 });
    fireEvent.blur(editable);

    const text = latest === null ? 'Hello' : textBodyText((latest as Presentation).slides[0].shapes![0].content as never);
    expect(text).toBe('Hello world');
  });

  test('text typed in a shape is kept when the user clicks the empty slide', () => {
    let latest: Presentation | null = null;
    const { container } = render(<SlideEditor presentation={presentation()} onChange={(next) => (latest = next)} />);
    fireEvent.doubleClick(shapeElement(container, 0));
    const editable = container.querySelector('[contenteditable="true"]') as HTMLElement;
    editable.querySelector('[data-run="0"]')!.textContent = 'Hello world';

    fireEvent.pointerDown(container.querySelector('.rely-slide[role="group"]')!, { button: 0 });
    fireEvent.blur(editable);

    const text = latest === null ? 'Hello' : textBodyText((latest as Presentation).slides[0].shapes![0].content as never);
    expect(text).toBe('Hello world');
  });

  test('Enter on a selected text shape puts the caret in its text', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    const { container } = render(<SlideEditor presentation={presentation()} />);
    fireEvent.pointerDown(shapeElement(container, 0), { button: 0 });
    fireEvent.pointerUp(window);
    stage(container).focus();
    focus.mockClear();
    fireEvent.keyDown(stage(container), { key: 'Enter' });

    const editable = container.querySelector('[contenteditable="true"]');
    expect(editable).not.toBeNull();
    // The focus moves into the text, so the keys typed next go into it.
    expect(focus.mock.contexts).toContain(editable);
    focus.mockRestore();
  });

  test('the toolbar Paste pastes the clipboard text, as the menu Paste does', async () => {
    const readText = vi.fn(async () => 'From another app');
    Object.defineProperty(navigator, 'clipboard', { value: { readText, writeText: vi.fn(async () => undefined) }, configurable: true });
    let latest: Presentation | null = null;
    render(<SlideEditor presentation={presentation()} onChange={(next) => (latest = next)} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
    });

    expect(latest).not.toBeNull();
    expect((latest as unknown as Presentation).slides[0].shapes).toHaveLength(3);
  });

  test('the shapes gallery closes on Escape and on a click elsewhere', () => {
    const { container } = render(<SlideEditor presentation={presentation()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Shapes' }));
    expect(container.querySelector('.rely-slide-shape-menu')).not.toBeNull();

    fireEvent.keyDown(container.querySelector('.rely-slide-shape-menu')!, { key: 'Escape' });
    fireEvent.pointerDown(container.querySelector('.rely-slide[role="group"]')!, { button: 0 });
    fireEvent.mouseDown(document.body);

    expect(container.querySelector('.rely-slide-shape-menu')).toBeNull();
  });

  test('in a collaboration, undo takes back one action, not the one before it too', () => {
    const shared = new SharedPresentation(new Y.Doc(), 1);
    shared.seed(presentation());
    render(<SlideEditor presentation={presentation()} collaboration={{ shared, seed: false }} />);

    fireEvent.click(screen.getByRole('button', { name: 'New slide' }));
    fireEvent.click(screen.getByRole('button', { name: 'Text box' }));
    expect(shared.read().slides).toHaveLength(2);
    expect(shared.read().slides[1].shapes).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

    // Only the text box goes: the new slide stays.
    expect(shared.read().slides).toHaveLength(2);
    expect(shared.read().slides[1].shapes).toHaveLength(0);
  });

  test('text typed in a shape is kept when it blurs with nothing else clicked', () => {
    let latest: Presentation | null = null;
    const { container } = render(<SlideEditor presentation={presentation()} onChange={(next) => (latest = next)} />);
    fireEvent.doubleClick(shapeElement(container, 0));
    const editable = container.querySelector('[contenteditable="true"]') as HTMLElement;
    editable.querySelector('[data-run="0"]')!.textContent = 'Hello world';
    fireEvent.blur(editable);
    expect(textBodyText((latest as unknown as Presentation).slides[0].shapes![0].content as never)).toBe('Hello world');
  });

  test('undo of the speaker notes shows the notes as they were', () => {
    const { container } = render(<SlideEditor presentation={presentation()} />);
    const notes = screen.getByRole('textbox', { name: 'Speaker notes' }) as HTMLTextAreaElement;
    fireEvent.change(notes, { target: { value: 'Remember the numbers' } });
    fireEvent.blur(notes);

    fireEvent.keyDown(stage(container), { key: 'z', ctrlKey: true });

    // The field shows the notes of the model, so a later blur writes nothing back.
    expect((screen.getByRole('textbox', { name: 'Speaker notes' }) as HTMLTextAreaElement).value).toBe('');
  });

  test('a slide show stays open when the presentation changes in a collaboration', async () => {
    const doc = new Y.Doc();
    const shared = new SharedPresentation(doc, 1);
    shared.seed(presentation());
    const other = new SharedPresentation(doc, 2);
    let full: Element | null = null;
    Object.defineProperty(document, 'fullscreenElement', { get: () => full, configurable: true });
    const changed = () => document.dispatchEvent(new Event('fullscreenchange'));
    // A browser grants the full screen only inside a user gesture: the key that started the show.
    let gesture = true;
    const request = vi.fn(function (this: Element) {
      if (!gesture) return Promise.reject(new TypeError('Permissions check failed'));
      gesture = false;
      full = this;
      changed();
      return Promise.resolve();
    });
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', { value: request, configurable: true });
    Object.defineProperty(document, 'exitFullscreen', {
      value: vi.fn(() => {
        full = null;
        return Promise.resolve().then(changed);
      }),
      configurable: true,
    });

    const { container } = render(<SlideEditor presentation={presentation()} collaboration={{ shared, seed: false }} />);
    fireEvent.keyDown(stage(container), { key: 'F5' });
    expect(screen.getByRole('dialog', { name: 'Slide show' })).not.toBeNull();

    // Another client adds a slide while the show plays.
    await act(async () => {
      const current = other.read();
      other.write({ ...current, slides: [...current.slides, { shapes: [] }] });
      await Promise.resolve();
      await Promise.resolve();
    });

    // The show keeps its full screen through the re-render.
    expect(screen.queryByRole('dialog', { name: 'Slide show' })).not.toBeNull();
  });

  test('F5 in the slide show does not reach the browser, which would reload the page', () => {
    const { container } = render(<SlideEditor presentation={presentation()} />);
    fireEvent.keyDown(stage(container), { key: 'F5' });
    const show = screen.getByRole('dialog', { name: 'Slide show' });

    const notPrevented = fireEvent.keyDown(show, { key: 'F5' });

    expect(notPrevented).toBe(false);
  });

  test('the toolbar draws Duplicate slide and Duplicate shape with different icons', () => {
    const { container } = render(<SlideEditor presentation={presentation()} />);
    const icon = (name: string) => screen.getByRole('button', { name }).querySelector('svg')?.getAttribute('data-icon');
    expect(container.querySelector('.rely-toolbar')).not.toBeNull();
    expect(icon('Duplicate slide')).not.toBe(icon('Duplicate'));
  });

  test('F5 in the slide show starts again from the first slide, Shift+F5 stays', () => {
    const deck = presentation();
    deck.slides.push({ shapes: [] }, { shapes: [] });
    const { container } = render(<SlideEditor presentation={deck} />);
    fireEvent.keyDown(stage(container), { key: 'F5' });
    const show = screen.getByRole('dialog', { name: 'Slide show' });
    fireEvent.keyDown(show, { key: 'ArrowRight' });
    fireEvent.keyDown(show, { key: 'ArrowRight' });
    const at = () => show.querySelector('.rely-slide-show-slide')?.getAttribute('aria-label');
    const third = at();
    expect(third).toMatch(/3/);
    expect(fireEvent.keyDown(show, { key: 'F5', shiftKey: true })).toBe(false);
    expect(at()).toBe(third);
    expect(fireEvent.keyDown(show, { key: 'F5' })).toBe(false);
    expect(at()).toMatch(/1/);
  });

  test('a table cell typed in is kept when the user clicks another cell', () => {
    let latest: Presentation | null = null;
    const deck = presentation();
    deck.slides[0].shapes = [newTableShape({ x: 1_000_000, y: 1_000_000, width: 4_000_000, height: 2_000_000 }, 2, 2)];
    const { container } = render(<SlideEditor presentation={deck} onChange={(next) => (latest = next)} />);
    fireEvent.pointerDown(shapeElement(container, 0), { button: 0 });
    fireEvent.pointerUp(window);
    fireEvent.doubleClick(shapeElement(container, 0));
    const editable = container.querySelector('[contenteditable="true"]') as HTMLElement;
    expect(editable).not.toBeNull();
    editable.textContent = 'cell one';
    const cells = shapeElement(container, 0).querySelectorAll('td');
    fireEvent.pointerDown(cells[1]!, { button: 0 });
    fireEvent.blur(editable);
    const content = (latest as unknown as Presentation).slides[0].shapes![0].content;
    expect(content.type).toBe('table');
    if (content.type === 'table') expect(textBodyText(content.rows[0]!.cells[0]!.body)).toBe('cell one');
  });
});

describe('the colour tools', () => {
  test('a disabled colour tool is dimmed, though a label never matches :disabled', async () => {
    const { readFile } = await import('node:fs/promises');
    const css = await readFile(`${process.cwd()}/src/styles.css`, 'utf8');
    const rule = /\.rely-tool-colour:has\(input:disabled\)[^{]*\{([^}]*)\}/.exec(css);
    expect(rule?.[1]).toMatch(/opacity:\s*0\.4/);
  });

  test('with nothing selected the colour pickers are disabled', () => {
    render(<SlideEditor presentation={presentation()} />);
    for (const name of ['Text colour', 'Fill', 'Outline']) {
      const input = screen.queryByLabelText(name) as HTMLInputElement | null;
      if (input) expect([name, input.disabled]).toEqual([name, true]);
    }
  });
});
