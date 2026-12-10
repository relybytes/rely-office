// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Deep interaction checks of the slide editor: pointer drags, slides, notes, tables, show.

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import { SlideEditor, newGeometryShape, newTextShape, textBodyText, type SlideEditorHandle } from '../src/index.js';
import { withNotesText } from '../src/slides/slide-model.js';
import { readPresentation, type Presentation } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

const W = 12_192_000;
const H = 6_858_000;
const SCALE = 960 / W;

function deck(): Presentation {
  return {
    widthEmu: W,
    heightEmu: H,
    truncated: false,
    media: [],
    slides: [
      withNotesText(
        {
          shapes: [
            { ...newTextShape({ x: 0, y: 0, width: W, height: 600_000 }, 'Layout'), inherited: true },
            newTextShape({ x: 1_000_000, y: 1_000_000, width: 4_000_000, height: 1_000_000 }, 'Titolo'),
            newGeometryShape({ x: 6_000_000, y: 3_000_000, width: 2_000_000, height: 2_000_000 }, { type: 'ellipse' }),
          ],
        },
        'note uno',
      ),
      withNotesText({ shapes: [newTextShape({ x: 0, y: 0, width: 3_000_000, height: 800_000 }, 'Seconda')], hidden: true }, 'note due'),
      withNotesText({ shapes: [newTextShape({ x: 0, y: 0, width: 3_000_000, height: 800_000 }, 'Terza')] }, 'note tre'),
    ],
  };
}

function mount(props: Partial<Parameters<typeof SlideEditor>[0]> = {}) {
  const ref = createRef<SlideEditorHandle>();
  const onChange = vi.fn();
  const view = render(<SlideEditor ref={ref} presentation={deck()} onChange={onChange} {...props} />);
  const canvas = () => screen.getByRole('group', { name: 'Slide' });
  const shape = (name: string) => within(canvas()).getByRole('button', { name });
  const stage = () => canvas().closest('.rely-slide-stage') as HTMLElement;
  const root = view.container.querySelector('.rely-slide-editor') as HTMLElement;
  const p = () => ref.current!.getPresentation();
  const button = (name: string) => screen.getByRole('button', { name });
  const notes = () => screen.getByLabelText('Speaker notes') as HTMLTextAreaElement;
  return { ref, onChange, canvas, shape, stage, root, p, button, notes };
}

function drag(target: Element, from: [number, number], to: [number, number], options: { altKey?: boolean; shiftKey?: boolean } = {}) {
  fireEvent.pointerDown(target, { button: 0, clientX: from[0], clientY: from[1] });
  const steps = 4;
  for (let i = 1; i <= steps; i += 1) {
    fireEvent.pointerMove(window, {
      clientX: from[0] + ((to[0] - from[0]) * i) / steps,
      clientY: from[1] + ((to[1] - from[1]) * i) / steps,
      ...options,
    });
  }
  fireEvent.pointerUp(window);
}

const select = (el: Element) => {
  fireEvent.pointerDown(el, { button: 0, clientX: 0, clientY: 0 });
  fireEvent.pointerUp(window);
};

beforeAll(loadWasm);

describe('SlideEditor slides', () => {
  test('a new slide goes right after the current one and becomes current', () => {
    const { p, button } = mount();
    fireEvent.click(button('New slide'));
    expect(p().slides).toHaveLength(4);
    expect(p().slides[1].shapes).toEqual([]);
    expect(screen.getByRole('button', { name: 'Slide 2' }).getAttribute('aria-current')).toBe('true');
  });

  test('duplicate slide copies shapes and notes after the current', () => {
    const { p, button } = mount();
    fireEvent.click(button('Duplicate slide'));
    expect(p().slides).toHaveLength(4);
    expect(textBodyText(p().slides[1].notes)).toBe('note uno');
    expect(p().slides[1].shapes).toHaveLength(3);
  });

  test('move slide down and up reorders and follows the slide', () => {
    const { p, button } = mount();
    fireEvent.click(button('Move slide down'));
    expect(p().slides.map((s) => textBodyText(s.notes))).toEqual(['note due', 'note uno', 'note tre']);
    expect(screen.getByRole('button', { name: 'Slide 2' }).getAttribute('aria-current')).toBe('true');
    fireEvent.click(button('Move slide up'));
    expect(p().slides.map((s) => textBodyText(s.notes))).toEqual(['note uno', 'note due', 'note tre']);
  });

  test('hide toggles the hidden flag', () => {
    const { p, button } = mount();
    fireEvent.click(button('Hide slide in the show'));
    expect(p().slides[0].hidden).toBe(true);
    fireEvent.click(button('Hide slide in the show'));
    expect(p().slides[0].hidden).toBe(false);
  });

  test('delete slide removes the current and the last slide cannot be deleted', () => {
    const { p, button } = mount();
    fireEvent.click(button('Delete slide'));
    fireEvent.click(button('Delete slide'));
    expect(p().slides).toHaveLength(1);
    expect((button('Delete slide') as HTMLButtonElement).disabled).toBe(true);
  });

  test('slide list keys: arrows go through slides, Delete removes, Ctrl+D duplicates', () => {
    const { p } = mount();
    const list = screen.getByRole('list', { name: 'Slides' });
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(screen.getByRole('button', { name: 'Slide 2' }).getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(list, { key: 'End' });
    expect(screen.getByRole('button', { name: 'Slide 3' }).getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(list, { key: 'd', ctrlKey: true });
    expect(p().slides).toHaveLength(4);
    fireEvent.keyDown(list, { key: 'Delete' });
    expect(p().slides).toHaveLength(3);
  });

  test('the notes field shows the notes of the slide that takes the place of a deleted one', () => {
    const { notes, button } = mount();
    expect(notes().value).toBe('note uno');
    fireEvent.click(button('Delete slide'));
    expect(notes().value).toBe('note due');
  });

  test('leaving the notes field after deleting the first slide does not copy its notes onto the next', () => {
    const { notes, button, p } = mount();
    fireEvent.click(button('Delete slide'));
    fireEvent.focus(notes());
    fireEvent.blur(notes());
    expect(textBodyText(p().slides[0].notes)).toBe('note due');
  });

  test('the notes field follows an undo of a notes edit', () => {
    const { notes, root, p } = mount();
    fireEvent.change(notes(), { target: { value: 'cambiato' } });
    fireEvent.blur(notes());
    expect(textBodyText(p().slides[0].notes)).toBe('cambiato');
    fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    expect(textBodyText(p().slides[0].notes)).toBe('note uno');
    expect(notes().value).toBe('note uno');
  });

  test('notes edited then switching slides keeps each slide own notes', () => {
    const { notes, p } = mount();
    fireEvent.change(notes(), { target: { value: 'nuova nota' } });
    fireEvent.blur(notes());
    fireEvent.click(screen.getByRole('button', { name: 'Slide 3' }));
    expect(notes().value).toBe('note tre');
    expect(textBodyText(p().slides[0].notes)).toBe('nuova nota');
  });
});

describe('SlideEditor shapes', () => {
  test('toolbar inserts text box, rectangle, ellipse and table centred', () => {
    const { p, button } = mount();
    fireEvent.click(button('Text box'));
    fireEvent.click(button('Rectangle'));
    fireEvent.click(button('Ellipse'));
    fireEvent.click(button('Table'));
    const shapes = p().slides[0].shapes!;
    expect(shapes).toHaveLength(7);
    expect(shapes[3].content.type).toBe('text');
    expect(shapes[4].geometry.type).toBe('rectangle');
    expect(shapes[5].geometry.type).toBe('ellipse');
    expect(shapes[6].content.type).toBe('table');
    for (const s of shapes.slice(3)) expect(s.frame.x + s.frame.width / 2).toBeCloseTo(W / 2, -1);
  });

  test('every preset of the shapes menu can be inserted', () => {
    const { p, button } = mount();
    const names = ['Rounded rectangle', 'Line', 'Triangle', 'Star', 'Heart', 'Speech bubble', 'Right arrow', 'Plus'];
    for (const name of names) {
      fireEvent.click(button('Shapes'));
      fireEvent.click(within(screen.getByRole('menu', { name: 'Shapes' })).getByRole('menuitem', { name }));
    }
    expect(p().slides[0].shapes).toHaveLength(3 + names.length);
    expect(screen.queryByRole('menu', { name: 'Shapes' })).toBeNull();
  });

  test('a drag snaps the centre of a shape to the centre of the slide', () => {
    const { p, shape } = mount();
    const dx = (W / 2 + 30_000 - 7_000_000) * SCALE;
    drag(shape('Shape 3'), [500, 300], [500 + dx, 300]);
    expect(p().slides[0].shapes![2].frame.x).toBe(W / 2 - 1_000_000);
  });

  test('a drag with Alt does not snap', () => {
    const { p, shape } = mount();
    const dx = (W / 2 + 30_000 - 7_000_000) * SCALE;
    drag(shape('Shape 3'), [500, 300], [500 + dx, 300], { altKey: true });
    expect(p().slides[0].shapes![2].frame.x).toBeCloseTo(W / 2 + 30_000 - 1_000_000, -3);
  });

  test('a tiny pointer jitter is a click, not a move', () => {
    const { p, shape, onChange } = mount();
    fireEvent.pointerDown(shape('Shape 3'), { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 100.5, clientY: 100.5 });
    fireEvent.pointerUp(window);
    expect(p().slides[0].shapes![2].frame.x).toBe(6_000_000);
    expect(onChange).not.toHaveBeenCalled();
  });

  test('a layout shape cannot be dragged', () => {
    const { p, canvas } = mount();
    drag(within(canvas()).getByRole('button', { name: 'From the layout' }), [10, 10], [200, 200]);
    expect(p().slides[0].shapes![0].frame).toEqual({ x: 0, y: 0, width: W, height: 600_000 });
  });

  test('top-left corner drag resizes keeping the bottom-right corner', () => {
    const { p, shape } = mount();
    select(shape('Shape 3'));
    const handle = shape('Shape 3').querySelector('.rely-slide-handle-topLeft')!;
    drag(handle, [0, 0], [-20, -10]);
    const f = p().slides[0].shapes![2].frame;
    expect(f.x + f.width).toBe(8_000_000);
    expect(f.y + f.height).toBe(5_000_000);
    expect(f.width).toBeCloseTo(2_000_000 + 20 / SCALE, -3);
  });

  test('a resize cannot make a shape smaller than the minimum', () => {
    const { p, shape } = mount();
    select(shape('Shape 3'));
    drag(shape('Shape 3').querySelector('.rely-slide-handle-bottomRight')!, [0, 0], [-900, -900]);
    const f = p().slides[0].shapes![2].frame;
    expect(f.width).toBe(91_440);
    expect(f.height).toBe(91_440);
    expect(f.x).toBe(6_000_000);
  });

  test('a path shape stretches its outline with a resize', () => {
    const { p, button, canvas } = mount();
    fireEvent.click(button('Shapes'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Triangle' }));
    const index = p().slides[0].shapes!.length;
    const before = p().slides[0].shapes![index - 1];
    const el = within(canvas()).getByRole('button', { name: `Shape ${index}` });
    drag(el.querySelector('.rely-slide-handle-bottomRight')!, [0, 0], [before.frame.width * SCALE, 0]);
    const after = p().slides[0].shapes![index - 1];
    expect(after.frame.width).toBeCloseTo(before.frame.width * 2, -3);
    if (after.geometry.type !== 'path') throw new Error();
    const right = after.geometry.paths[0].commands[1];
    expect(right.type === 'lineTo' && right.to.x).toBeCloseTo(after.frame.width, -2);
  });

  test('the rotate handle turns a shape toward the pointer, snapping with Shift', () => {
    const { p, shape } = mount();
    select(shape('Shape 3'));
    const handle = shape('Shape 3').querySelector('.rely-slide-rotate')!;
    const cx = 7_000_000 * SCALE;
    const cy = 4_000_000 * SCALE;
    drag(handle, [cx, cy - 50], [cx + 100, cy]);
    expect(p().slides[0].shapes![2].rotation).toBe(90);
    drag(handle, [cx, cy - 50], [cx + 100, cy - 95], { shiftKey: true });
    expect(p().slides[0].shapes![2].rotation).toBe(45);
  });

  test('rotation field normalises values', () => {
    const { p, shape } = mount();
    select(shape('Shape 3'));
    const input = screen.getByRole('spinbutton', { name: 'Rotate' });
    fireEvent.change(input, { target: { value: '370' } });
    expect(p().slides[0].shapes![2].rotation).toBe(10);
    fireEvent.change(input, { target: { value: '-30' } });
    expect(p().slides[0].shapes![2].rotation).toBe(330);
  });

  test('a marquee drag on the canvas selects the touched own shapes only', () => {
    const { canvas, shape } = mount();
    drag(canvas(), [1, 1], [10_000_000 * SCALE, 6_000_000 * SCALE]);
    expect(shape('Shape 2').getAttribute('aria-pressed')).toBe('true');
    expect(shape('Shape 3').getAttribute('aria-pressed')).toBe('true');
    expect(within(canvas()).getByRole('button', { name: 'From the layout' }).getAttribute('aria-pressed')).toBe('false');
  });

  test('two selected shapes move together', () => {
    const { p, shape } = mount();
    select(shape('Shape 2'));
    fireEvent.pointerDown(shape('Shape 3'), { button: 0, shiftKey: true });
    fireEvent.pointerUp(window);
    drag(shape('Shape 3'), [0, 0], [10, 0], { altKey: true });
    expect(p().slides[0].shapes![1].frame.x).toBeCloseTo(1_000_000 + 10 / SCALE, -3);
    expect(p().slides[0].shapes![2].frame.x).toBeCloseTo(6_000_000 + 10 / SCALE, -3);
  });

  test('Ctrl+A selects all own shapes; Delete removes them; layout stays', () => {
    const { p, stage } = mount();
    fireEvent.keyDown(stage(), { key: 'a', ctrlKey: true });
    fireEvent.keyDown(stage(), { key: 'Delete' });
    expect(p().slides[0].shapes).toHaveLength(1);
    expect(p().slides[0].shapes![0].inherited).toBe(true);
  });

  test('arrow nudges by small and Shift by large steps, both axes', () => {
    const { p, shape, stage } = mount();
    select(shape('Shape 3'));
    fireEvent.keyDown(stage(), { key: 'ArrowLeft' });
    fireEvent.keyDown(stage(), { key: 'ArrowUp', shiftKey: true });
    const f = p().slides[0].shapes![2].frame;
    expect(f.x).toBe(6_000_000 - 45_720);
    expect(f.y).toBe(3_000_000 - 457_200);
  });

  test('copy then paste twice adds offset copies', () => {
    const { p, shape, button } = mount();
    select(shape('Shape 3'));
    fireEvent.click(button('Copy'));
    fireEvent.click(button('Paste'));
    fireEvent.click(button('Paste'));
    const s = p().slides[0].shapes!;
    expect(s).toHaveLength(5);
    expect(s[3].frame.x).toBe(6_000_000 + 182_880);
    expect(s[4].frame.x).toBe(6_000_000 + 2 * 182_880);
  });

  test('Ctrl+D duplicates the selection', () => {
    const { p, shape, stage } = mount();
    select(shape('Shape 2'));
    fireEvent.keyDown(stage(), { key: 'd', ctrlKey: true });
    expect(p().slides[0].shapes).toHaveLength(4);
    const copy = p().slides[0].shapes![3].content;
    expect(textBodyText(copy.type === 'text' ? copy : null)).toBe('Titolo');
  });

  test('cut removes and paste brings back on another slide', () => {
    const { p, shape, button } = mount();
    select(shape('Shape 3'));
    fireEvent.click(button('Cut'));
    expect(p().slides[0].shapes).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Slide 3' }));
    fireEvent.click(button('Paste'));
    expect(p().slides[2].shapes).toHaveLength(2);
    expect(p().slides[2].shapes![1].geometry.type).toBe('ellipse');
  });

  test('bring forward and send backward move in the drawing order but not behind the layout', () => {
    const { p, shape, button } = mount();
    select(shape('Shape 2'));
    fireEvent.click(button('Bring forward'));
    expect(p().slides[0].shapes![2].content.type).toBe('text');
    expect(within(screen.getByRole('group', { name: 'Slide' })).getByRole('button', { name: 'Shape 3' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(button('Send backward'));
    expect(p().slides[0].shapes![1].content.type).toBe('text');
    expect((button('Send backward') as HTMLButtonElement).disabled).toBe(true);
  });

  test('undo and redo through a drag, a delete and an insert', () => {
    const { p, shape, stage, root, button } = mount();
    drag(shape('Shape 3'), [0, 0], [50, 0], { altKey: true });
    fireEvent.keyDown(stage(), { key: 'Delete' });
    fireEvent.click(button('Rectangle'));
    expect(p().slides[0].shapes).toHaveLength(3);
    fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    expect(p().slides[0].shapes).toHaveLength(3);
    expect(p().slides[0].shapes![2].frame.x).toBeGreaterThan(6_000_000);
    fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    expect(p().slides[0].shapes![2].frame.x).toBe(6_000_000);
    fireEvent.keyDown(root, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(p().slides[0].shapes![2].frame.x).toBeGreaterThan(6_000_000);
  });

  test('undo of a slide delete brings it back', () => {
    const { p, button, root } = mount();
    fireEvent.click(button('Delete slide'));
    expect(p().slides).toHaveLength(2);
    fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    expect(p().slides).toHaveLength(3);
    expect(textBodyText(p().slides[0].notes)).toBe('note uno');
  });

  test('a no-op bring forward on the topmost shape adds no undo step', () => {
    const { shape, button, onChange } = mount();
    select(shape('Shape 3'));
    expect((button('Bring forward') as HTMLButtonElement).disabled).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  test('read only: no toolbar, no move, no delete', () => {
    const { p, shape, stage } = mount({ editable: false });
    expect(screen.queryByRole('toolbar')).toBeNull();
    drag(shape('Shape 3'), [0, 0], [100, 100]);
    fireEvent.keyDown(stage(), { key: 'Delete' });
    expect(p().slides[0].shapes![2].frame.x).toBe(6_000_000);
    expect(p().slides[0].shapes).toHaveLength(3);
    expect((screen.getByLabelText('Speaker notes') as HTMLTextAreaElement).readOnly).toBe(true);
  });
});

describe('SlideEditor text and tables', () => {
  test('bold, italic, size and alignment apply to the selected text box', () => {
    const { p, shape, button } = mount();
    select(shape('Shape 2'));
    fireEvent.click(button('Bold'));
    fireEvent.click(button('Italic'));
    fireEvent.click(button('Underline'));
    fireEvent.change(screen.getByLabelText('Font size'), { target: { value: '40' } });
    fireEvent.click(button('Align right'));
    const c = p().slides[0].shapes![1].content;
    if (c.type !== 'text') throw new Error();
    expect(c.paragraphs[0].runs[0]).toMatchObject({ bold: true, italic: true, underline: true, size: 4000 });
    expect(c.paragraphs[0].align).toBe('right');
    fireEvent.click(button('Bold'));
    const d = p().slides[0].shapes![1].content;
    expect(d.type === 'text' && d.paragraphs[0].runs[0].bold).toBe(false);
  });

  test('Enter edits the text; Escape keeps what was written', () => {
    const { p, shape, stage } = mount();
    select(shape('Shape 2'));
    fireEvent.keyDown(stage(), { key: 'Enter' });
    const editable = shape('Shape 2').querySelector('[contenteditable="true"]') as HTMLElement;
    expect(editable).toBeTruthy();
    editable.focus();
    editable.querySelector('[data-run="0"]')!.textContent = 'Nuovo';
    fireEvent.keyDown(editable, { key: 'Escape' });
    const c = p().slides[0].shapes![1].content;
    expect(c.type === 'text' && textBodyText(c)).toBe('Nuovo');
  });

  test('a table gets rows and columns from the toolbar', () => {
    const { p, button, stage, canvas } = mount();
    fireEvent.click(button('Table'));
    const index = p().slides[0].shapes!.length - 1;
    select(within(canvas()).getByRole('button', { name: `Shape ${index + 1}` }));
    fireEvent.keyDown(stage(), { key: 'Enter' });
    fireEvent.click(button('Add row below'));
    fireEvent.click(button('Add column right'));
    const t = p().slides[0].shapes![index].content;
    if (t.type !== 'table') throw new Error();
    expect(t.rows).toHaveLength(4);
    expect(t.columnWidthsEmu).toHaveLength(4);
    expect(t.rows.every((r) => r.cells.length === 4)).toBe(true);
  });

  test('a table keeps its frame width in step with its columns after adding one', () => {
    const { p, button, stage, canvas } = mount();
    fireEvent.click(button('Table'));
    const index = p().slides[0].shapes!.length - 1;
    select(within(canvas()).getByRole('button', { name: `Shape ${index + 1}` }));
    fireEvent.keyDown(stage(), { key: 'Enter' });
    fireEvent.click(button('Add column right'));
    const s = p().slides[0].shapes![index];
    if (s.content.type !== 'table') throw new Error();
    expect(s.content.columnWidthsEmu.reduce((a, b) => a + b, 0)).toBeCloseTo(s.frame.width, -3);
  });

  test('a cell edited in place keeps its text', () => {
    const { p, button, stage, canvas } = mount();
    fireEvent.click(button('Table'));
    const index = p().slides[0].shapes!.length - 1;
    const el = within(canvas()).getByRole('button', { name: `Shape ${index + 1}` });
    fireEvent.doubleClick(el);
    const cell = el.querySelector('[contenteditable="true"]') as HTMLElement;
    expect(cell).toBeTruthy();
    cell.textContent = 'cella';
    fireEvent.blur(cell);
    const t = p().slides[0].shapes![index].content;
    if (t.type !== 'table') throw new Error();
    expect(t.rows[0].cells[0].body.paragraphs.map((x) => x.runs.map((r) => r.text).join('')).join('')).toBe('cella');
    void stage;
  });

  test('a saved pptx reads back with the inserted shapes', () => {
    const { ref, button } = mount();
    fireEvent.click(button('Rectangle'));
    fireEvent.click(button('Table'));
    const back = readPresentation(ref.current!.savePptx());
    const own = back.slides[0].shapes!.filter((s) => !s.inherited);
    // A pptx is written with layout shapes resolved onto the slide (docs/editing.md, Writing a pptx),
    // so the inherited 'Layout' box comes back as an own text shape ahead of the others.
    expect(own.map((s) => s.content.type)).toEqual(['text', 'text', 'none', 'none', 'table']);
  });
});

describe('SlideEditor show', () => {
  test('play from start skips hidden slides and ends', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Play from the start' }));
    const show = screen.getByRole('dialog', { name: 'Slide show' });
    expect(within(show).getByText('1 / 2')).toBeTruthy();
    fireEvent.keyDown(show, { key: 'ArrowRight' });
    expect(within(show).getByText('2 / 2')).toBeTruthy();
    expect(within(show).getByText('Terza')).toBeTruthy();
    fireEvent.keyDown(show, { key: 'ArrowRight' });
    expect(within(show).getByText('End of the show. Click to leave.')).toBeTruthy();
    fireEvent.keyDown(show, { key: 'ArrowLeft' });
    expect(within(show).getByText('2 / 2')).toBeTruthy();
    fireEvent.keyDown(show, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Slide show' })).toBeNull();
  });

  test('F5 plays from the start and Shift+F5 from the current slide', () => {
    const { root } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Slide 3' }));
    fireEvent.keyDown(root, { key: 'F5', shiftKey: true });
    expect(within(screen.getByRole('dialog')).getByText('2 / 2')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    fireEvent.keyDown(root, { key: 'F5' });
    expect(within(screen.getByRole('dialog')).getByText('1 / 2')).toBeTruthy();
  });

  test('the show does not change the presentation', () => {
    const { root, onChange } = mount();
    fireEvent.keyDown(root, { key: 'F5' });
    const show = screen.getByRole('dialog');
    fireEvent.keyDown(show, { key: 'Delete' });
    fireEvent.keyDown(show, { key: 'z', ctrlKey: true });
    expect(onChange).not.toHaveBeenCalled();
  });

  test('a slide timed to advance moves on by itself', () => {
    vi.useFakeTimers();
    try {
      const p = deck();
      p.slides[0].transition = { effect: 'fade', advanceOnClick: true, advanceAfterMs: 1000 };
      render(<SlideEditor presentation={p} />);
      fireEvent.click(screen.getByRole('button', { name: 'Play from the start' }));
      const show = screen.getByRole('dialog');
      expect(within(show).getByText('1 / 2')).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(1100);
      });
      expect(within(show).getByText('2 / 2')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  test('a slide that does not advance on click stays on click', () => {
    const p = deck();
    p.slides[0].transition = { effect: 'fade', advanceOnClick: false, advanceAfterMs: 60_000 };
    render(<SlideEditor presentation={p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play from the start' }));
    const show = screen.getByRole('dialog');
    fireEvent.click(show);
    expect(within(show).getByText('1 / 2')).toBeTruthy();
  });

  test('entrance animations reveal shapes on click', () => {
    const p = deck();
    p.slides[0].animations = [{ shape: 2, class: 'entrance', preset: 10, presetSubtype: 0, trigger: 'onClick', delayMs: 0, durationMs: 500 }];
    render(<SlideEditor presentation={p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play from the start' }));
    const show = screen.getByRole('dialog');
    expect(show.querySelector('[data-shape="2"]')).toBeNull();
    fireEvent.keyDown(show, { key: ' ' });
    expect(show.querySelector('[data-shape="2"]')).not.toBeNull();
    expect(within(show).getByText('1 / 2')).toBeTruthy();
  });
});
