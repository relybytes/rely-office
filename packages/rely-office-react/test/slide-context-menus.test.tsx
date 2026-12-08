// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import { ITALIAN_SLIDE_EDITOR_LABELS, SlideEditor, newGeometryShape, newTextShape, textBodyText, type SlideEditorHandle } from '../src/index.js';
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
          newGeometryShape({ x: 2_000_000, y: 4_000_000, width: 1_000_000, height: 1_000_000 }, { type: 'rectangle' }),
        ],
      },
      { shapes: [newTextShape({ x: 0, y: 0, width: 3_000_000, height: 800_000 }, 'Seconda')] },
    ],
  };
}

function mount(props: Partial<Parameters<typeof SlideEditor>[0]> = {}) {
  const ref = createRef<SlideEditorHandle>();
  const view = render(<SlideEditor ref={ref} presentation={presentation()} {...props} />);
  const stage = view.container.querySelector('.rely-slide-stage') as HTMLElement;
  const shape = (number: number) => view.container.querySelector(`[data-shape="${number - 1}"]`) as HTMLElement;
  const canvas = () => stage.querySelector('.rely-slide') as HTMLElement;
  const thumbnail = (number: number) => view.container.querySelectorAll<HTMLElement>('.rely-slide-thumbnail')[number - 1]!;
  const current = () => ref.current!.getPresentation();
  const choose = (number: number) => {
    fireEvent.pointerDown(shape(number), { button: 0 });
    fireEvent.pointerUp(window);
  };
  return { ref, stage, canvas, shape, thumbnail, current, choose };
}

const actions = (menu: HTMLElement) => [...menu.querySelectorAll('[role^="menuitem"]')].map((item) => item.getAttribute('data-action'));
const entry = (menu: HTMLElement, name: string) => within(menu).getByRole('menuitem', { name });
const shapeKinds = (presentation: Presentation) =>
  presentation.slides[0]!.shapes!.map((each) => (each.content.type === 'text' ? textBodyText(each.content) : each.geometry?.type ?? each.content.type));

afterEach(() => Reflect.deleteProperty(navigator, 'clipboard'));

describe('the slide thumbnail menu', () => {
  test('adds, duplicates, moves, hides and deletes the slide it opened on', () => {
    const { thumbnail, current } = mount();
    fireEvent.contextMenu(thumbnail(2));
    const menu = screen.getByRole('menu', { name: 'Slide actions' });
    expect(actions(menu)).toEqual(['addSlide', 'duplicateSlide', 'deleteSlide', 'moveSlideUp', 'moveSlideDown', 'hideSlide']);
    // The slide right clicked is the current one.
    expect(thumbnail(2).getAttribute('aria-current')).toBe('true');
    expect(entry(menu, 'Move slide down').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(entry(menu, 'Move slide up'));
    expect(current().slides.map((slide) => slide.shapes?.length)).toEqual([1, 3]);

    fireEvent.contextMenu(thumbnail(1));
    fireEvent.click(entry(screen.getByRole('menu'), 'Duplicate slide'));
    expect(current().slides).toHaveLength(3);

    fireEvent.contextMenu(thumbnail(2));
    const hide = within(screen.getByRole('menu')).getByRole('menuitemcheckbox', { name: 'Hide slide in the show' });
    expect(hide.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(hide);
    expect(current().slides[1]!.hidden).toBe(true);

    fireEvent.contextMenu(thumbnail(3));
    fireEvent.click(entry(screen.getByRole('menu'), 'Delete slide'));
    expect(current().slides).toHaveLength(2);

    fireEvent.contextMenu(thumbnail(1));
    fireEvent.click(entry(screen.getByRole('menu'), 'New slide'));
    expect(current().slides).toHaveLength(3);
    expect(current().slides[1]!.shapes).toEqual([]);
  });

  test('opens from Shift+F10 on a thumbnail and gives the focus back to it', () => {
    const { thumbnail } = mount({ labels: ITALIAN_SLIDE_EDITOR_LABELS });
    thumbnail(1).focus();
    fireEvent.keyDown(thumbnail(1), { key: 'F10', shiftKey: true });
    const menu = screen.getByRole('menu', { name: 'Azioni sulla diapositiva' });
    expect(document.activeElement).toBe(entry(menu, 'Nuova diapositiva'));
    // The delete key is named as an Italian keyboard prints it.
    expect(entry(menu, 'Elimina diapositiva').querySelector('kbd')?.textContent).toBe('Canc');
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(document.activeElement).toBe(thumbnail(1));
    // The arrows still move through the slides.
    fireEvent.keyDown(thumbnail(1), { key: 'ArrowDown' });
    expect(thumbnail(2).getAttribute('aria-current')).toBe('true');
  });

  test('keeps the focus on the slide a keyboard action moved, added or left current', () => {
    vi.useFakeTimers();
    try {
      const { thumbnail, current } = mount({ labels: ITALIAN_SLIDE_EDITOR_LABELS });
      const fromKeyboard = (number: number, name: string) => {
        thumbnail(number).focus();
        fireEvent.keyDown(thumbnail(number), { key: 'F10', shiftKey: true });
        fireEvent.click(entry(screen.getByRole('menu'), name));
        act(() => void vi.runAllTimers());
      };
      // The second slide moves up: the focus and the current slide go with it.
      fromKeyboard(2, 'Sposta su');
      expect(current().slides.map((slide) => slide.shapes?.length)).toEqual([1, 3]);
      expect(document.activeElement).toBe(thumbnail(1));
      expect(thumbnail(1).getAttribute('aria-current')).toBe('true');
      // A second move from where the focus is moves the same slide back down.
      fireEvent.keyDown(document.activeElement!, { key: 'F10', shiftKey: true });
      fireEvent.click(entry(screen.getByRole('menu'), 'Sposta giù'));
      act(() => void vi.runAllTimers());
      expect(current().slides.map((slide) => slide.shapes?.length)).toEqual([3, 1]);
      expect(document.activeElement).toBe(thumbnail(2));

      fromKeyboard(2, 'Duplica diapositiva');
      expect(current().slides).toHaveLength(3);
      expect(document.activeElement).toBe(thumbnail(3));
      expect(thumbnail(3).getAttribute('aria-current')).toBe('true');

      // Deleting the last slide leaves the focus on the one before, not on the page.
      fromKeyboard(3, 'Elimina diapositiva');
      expect(current().slides).toHaveLength(2);
      expect(document.activeElement).toBe(thumbnail(2));

      fromKeyboard(1, 'Nuova diapositiva');
      expect(current().slides).toHaveLength(3);
      expect(document.activeElement).toBe(thumbnail(2));
      expect(thumbnail(2).getAttribute('aria-current')).toBe('true');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the shape menu', () => {
  test('cuts, copies, pastes, duplicates and deletes the shapes chosen', () => {
    const { shape, current } = mount();
    fireEvent.contextMenu(shape(2));
    const menu = screen.getByRole('menu', { name: 'Shape actions' });
    expect(actions(menu)).toEqual(['cut', 'copy', 'paste', 'duplicate', 'delete', 'bringForward', 'sendBackward', 'bringToFront', 'sendToBack']);
    expect(shape(2).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(entry(menu, 'Copy'));

    fireEvent.contextMenu(shape(2));
    fireEvent.click(entry(screen.getByRole('menu'), 'Paste'));
    expect(current().slides[0]!.shapes).toHaveLength(4);

    fireEvent.contextMenu(shape(1));
    fireEvent.click(entry(screen.getByRole('menu'), 'Duplicate'));
    expect(current().slides[0]!.shapes).toHaveLength(5);

    fireEvent.contextMenu(shape(5));
    fireEvent.click(entry(screen.getByRole('menu'), 'Delete shape'));
    expect(current().slides[0]!.shapes).toHaveLength(4);

    fireEvent.contextMenu(shape(4));
    fireEvent.click(entry(screen.getByRole('menu'), 'Cut'));
    expect(current().slides[0]!.shapes).toHaveLength(3);
  });

  test('changes the drawing order, to the front and the back too', () => {
    const { shape, current } = mount();
    fireEvent.contextMenu(shape(1));
    const menu = screen.getByRole('menu');
    expect(entry(menu, 'Send to back').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(entry(menu, 'Bring to front'));
    expect(shapeKinds(current())).toEqual(['ellipse', 'rectangle', 'Titolo']);
    fireEvent.contextMenu(shape(3));
    fireEvent.click(entry(screen.getByRole('menu'), 'Send to back'));
    expect(shapeKinds(current())).toEqual(['Titolo', 'ellipse', 'rectangle']);
    fireEvent.contextMenu(shape(1));
    fireEvent.click(entry(screen.getByRole('menu'), 'Bring forward'));
    expect(shapeKinds(current())).toEqual(['ellipse', 'Titolo', 'rectangle']);
    fireEvent.contextMenu(shape(2));
    fireEvent.click(entry(screen.getByRole('menu'), 'Send backward'));
    expect(shapeKinds(current())).toEqual(['Titolo', 'ellipse', 'rectangle']);
  });

  test('a text box offers Edit text, and the text being written has its own menu', () => {
    const { shape, stage } = mount();
    fireEvent.contextMenu(shape(1));
    fireEvent.click(entry(screen.getByRole('menu'), 'Edit text'));
    const editing = shape(1).querySelector<HTMLElement>('[contenteditable="true"]')!;
    expect(editing).toBeTruthy();
    editing.focus();
    fireEvent.contextMenu(editing);
    const menu = screen.getByRole('menu', { name: 'Text actions' });
    // The focus in the menu leaves the text being written.
    expect(editing.getAttribute('contenteditable')).toBe('true');
    expect(actions(menu)).toEqual(['cut', 'copy', 'paste', 'selectAll']);
    fireEvent.click(entry(menu, 'Select all'));
    expect(document.activeElement).toBe(editing);
    expect(window.getSelection()?.toString()).toBe('Titolo');
    // Ctrl or Shift with the right click leaves the browser menu, with its spelling suggestions.
    expect(fireEvent.contextMenu(editing, { shiftKey: true })).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    // Shift+F10 in the text opens the text menu too.
    fireEvent.keyDown(editing, { key: 'F10', shiftKey: true });
    expect(screen.getByRole('menu', { name: 'Text actions' })).toBeTruthy();
    expect(stage.contains(editing)).toBe(true);
  });

  test('the text menu copies and pastes the text being written', async () => {
    const writeText = vi.fn(async () => undefined);
    const readText = vi.fn(async () => 'nuovo');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText, readText }, configurable: true });
    const { shape } = mount();
    fireEvent.contextMenu(shape(1));
    fireEvent.click(entry(screen.getByRole('menu'), 'Edit text'));
    const editing = shape(1).querySelector<HTMLElement>('[contenteditable="true"]')!;
    editing.focus();
    fireEvent.contextMenu(editing);
    fireEvent.click(entry(screen.getByRole('menu'), 'Select all'));
    fireEvent.contextMenu(editing);
    fireEvent.click(entry(screen.getByRole('menu'), 'Copy'));
    expect(writeText).toHaveBeenCalledWith('Titolo');
    fireEvent.contextMenu(editing);
    const menu = screen.getByRole('menu');
    await act(async () => {
      fireEvent.click(entry(menu, 'Paste'));
    });
    expect(editing.textContent).toBe('nuovo');
  });
});

describe('the empty slide menu', () => {
  test('pastes, chooses everything and inserts', () => {
    const { canvas, current } = mount();
    fireEvent.contextMenu(canvas());
    const menu = screen.getByRole('menu', { name: 'Slide content actions' });
    expect(actions(menu)).toEqual(['paste', 'selectAll', 'textBox', 'rectangle', 'ellipse']);
    fireEvent.click(entry(menu, 'Select all'));
    expect(document.querySelectorAll('.rely-slide-selected')).toHaveLength(3);
    fireEvent.contextMenu(canvas());
    fireEvent.click(entry(screen.getByRole('menu'), 'Rectangle'));
    expect(current().slides[0]!.shapes).toHaveLength(4);
  });

  test('Shift+F10 on the slide opens the menu of the shapes chosen, or of the slide', () => {
    const { stage, choose } = mount();
    stage.focus();
    fireEvent.keyDown(stage, { key: 'F10', shiftKey: true });
    expect(screen.getByRole('menu', { name: 'Slide content actions' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    choose(2);
    fireEvent.keyDown(stage, { key: 'ContextMenu' });
    expect(screen.getByRole('menu', { name: 'Shape actions' })).toBeTruthy();
  });

  test('a presentation that cannot be changed opens no menu', () => {
    const { canvas, thumbnail } = mount({ editable: false });
    fireEvent.contextMenu(canvas());
    fireEvent.contextMenu(thumbnail(1));
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
