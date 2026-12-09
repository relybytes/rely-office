// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// The slide editor after a change of structure: the speaker notes of a deleted slide, the frame
// of a table that gains a column, and a show slide that does not advance on a click.

import { fireEvent, render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import { SlideEditor, newTextShape, textBodyText, type SlideEditorHandle } from '../src/index.js';
import type { Presentation } from '../src/model.js';
import { withNotesText } from '../src/slides/slide-model.js';

const W = 12_192_000;
const H = 6_858_000;

function deck(): Presentation {
  const slide = (text: string, notes: string) => withNotesText({ shapes: [newTextShape({ x: 1_000_000, y: 1_000_000, width: 4_000_000, height: 1_000_000 }, text)] }, notes);
  return { widthEmu: W, heightEmu: H, truncated: false, media: [], slides: [slide('Uno', 'note uno'), slide('Due', 'note due'), slide('Tre', 'note tre')] };
}

function mount(presentation = deck()) {
  const ref = createRef<SlideEditorHandle>();
  const view = render(<SlideEditor ref={ref} presentation={presentation} />);
  const notes = () => screen.getByLabelText('Speaker notes') as HTMLTextAreaElement;
  const button = (name: string) => screen.getByRole('button', { name });
  return { ref, view, notes, button, current: () => ref.current!.getPresentation() };
}

describe('the speaker notes after a slide is deleted', () => {
  test('the notes field shows the notes of the slide that takes the place of the deleted one', () => {
    const { notes, button } = mount();
    expect(notes().value).toBe('note uno');
    fireEvent.click(button('Delete slide'));
    expect(notes().value).toBe('note due');
  });

  test('leaving the notes field after deleting the first slide does not copy its notes onto the next', () => {
    const { notes, button, current } = mount();
    fireEvent.click(button('Delete slide'));
    fireEvent.focus(notes());
    fireEvent.blur(notes());
    expect(current().slides.map((slide) => textBodyText(slide.notes))).toEqual(['note due', 'note tre']);
  });
});

describe('a table on a slide', () => {
  test('keeps its frame as wide as its columns after a column is added or deleted', () => {
    const { view, button, current } = mount();
    fireEvent.click(button('Table'));
    const index = current().slides[0].shapes!.length - 1;
    const canvas = screen.getByRole('group', { name: 'Slide' });
    fireEvent.pointerDown(within(canvas).getByRole('button', { name: `Shape ${index + 1}` }), { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerUp(window);
    fireEvent.keyDown(view.container.querySelector('.rely-slide-stage') as HTMLElement, { key: 'Enter' });
    const widths = () => {
      const shape = current().slides[0].shapes![index];
      if (shape.content.type !== 'table') throw new Error('not a table');
      return { frame: shape.frame.width, columns: shape.content.columnWidthsEmu.reduce((total, width) => total + width, 0), count: shape.content.columnWidthsEmu.length };
    };
    const before = widths();
    fireEvent.click(button('Add column right'));
    const added = widths();
    expect(added.count).toBe(before.count + 1);
    expect(added.frame - added.columns).toBe(before.frame - before.columns);
    fireEvent.click(button('Delete column'));
    expect(widths()).toEqual(before);
  });
});

describe('the slide show', () => {
  test('a slide that does not advance on a click stays on a click but moves on with a key', () => {
    const presentation = deck();
    presentation.slides[0].transition = { effect: 'fade', advanceOnClick: false, advanceAfterMs: 60_000 };
    render(<SlideEditor presentation={presentation} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play from the start' }));
    const show = screen.getByRole('dialog');
    fireEvent.click(show);
    expect(within(show).getByText('1 / 3')).toBeTruthy();
    fireEvent.keyDown(show, { key: 'ArrowRight' });
    expect(within(show).getByText('2 / 3')).toBeTruthy();
    fireEvent.click(show);
    expect(within(show).getByText('3 / 3')).toBeTruthy();
  });
});
