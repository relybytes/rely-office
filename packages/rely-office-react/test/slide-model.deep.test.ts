// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Deep checks of the pure slide model helpers.

import type { Presentation, Slide, SlideShape, SlideTable } from '../src/model.js';
import {
  DEFAULT_RUN,
  MINIMUM_SHAPE_EMU,
  duplicatedSlide,
  moved,
  movedFrame,
  newGeometryShape,
  newTextShape,
  resizedFrame,
  textBodyText,
  withBodyText,
  withMedia,
  withNotesText,
  withShapeAtEdge,
  withShapeOrder,
  withoutShape,
} from '../src/slides/slide-model.js';
import {
  framesBounds,
  framesOverlap,
  initiallyHidden,
  newTableShape,
  pastedShapes,
  presetGeometry,
  rotationTowards,
  scaledGeometry,
  showSteps,
  shownSlides,
  snapFrame,
  withPastedShapes,
  withTableColumn,
  withTableRow,
  withoutShapes,
  withoutTableColumn,
  withoutTableRow,
  SHAPE_PRESETS,
} from '../src/slides/slide-tools.js';

const W = 12_192_000;
const H = 6_858_000;
const size = { widthEmu: W, heightEmu: H };
const box = (x: number, y: number, width = 1_000_000, height = 1_000_000) => newGeometryShape({ x, y, width, height }, { type: 'rectangle' });
const anim = (shape: number, extra: Partial<NonNullable<Slide['animations']>[number]> = {}) => ({
  shape,
  class: 'entrance' as const,
  preset: 10,
  presetSubtype: 0,
  trigger: 'onClick' as const,
  delayMs: 0,
  durationMs: 500,
  ...extra,
});

describe('frames', () => {
  test('a move keeps at least half of the shape on the slide', () => {
    const f = { x: 0, y: 0, width: 1_000_000, height: 1_000_000 };
    expect(movedFrame(f, -5_000_000, 0, size).x).toBe(-500_000);
    expect(movedFrame(f, 50_000_000, 0, size).x).toBe(W - 500_000);
    expect(movedFrame(f, 0, 50_000_000, size).y).toBe(H - 500_000);
    expect(movedFrame(f, 10, 20, size)).toEqual({ ...f, x: 10, y: 20 });
  });

  test.each([
    ['bottomRight', 100, 200, { x: 0, y: 0, width: 1_000_100, height: 1_000_200 }],
    ['topLeft', 100, 200, { x: 100, y: 200, width: 999_900, height: 999_800 }],
    ['topRight', 100, 200, { x: 0, y: 200, width: 1_000_100, height: 999_800 }],
    ['bottomLeft', 100, 200, { x: 100, y: 0, width: 999_900, height: 1_000_200 }],
  ] as const)('resize by %s', (handle, dx, dy, expected) => {
    expect(resizedFrame({ x: 0, y: 0, width: 1_000_000, height: 1_000_000 }, handle, dx, dy)).toEqual(expected);
  });

  test('a resize never goes below the minimum and keeps the opposite corner', () => {
    const f = resizedFrame({ x: 0, y: 0, width: 1_000_000, height: 1_000_000 }, 'topLeft', 5_000_000, 5_000_000);
    expect(f.width).toBe(MINIMUM_SHAPE_EMU);
    expect(f.height).toBe(MINIMUM_SHAPE_EMU);
    expect(f.x + f.width).toBe(1_000_000);
    expect(f.y + f.height).toBe(1_000_000);
  });

  test('bounds and overlap', () => {
    expect(framesBounds([])).toBeNull();
    expect(framesBounds([{ x: 0, y: 0, width: 10, height: 10 }, { x: 20, y: -5, width: 5, height: 5 }])).toEqual({ x: 0, y: -5, width: 25, height: 15 });
    expect(framesOverlap({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 0, width: 10, height: 10 })).toBe(false);
    expect(framesOverlap({ x: 0, y: 0, width: 10, height: 10 }, { x: 9, y: 9, width: 10, height: 10 })).toBe(true);
  });

  test('snapping to slide centre and other shapes', () => {
    const snapped = snapFrame({ x: W / 2 - 500_000 + 3000, y: 100_000, width: 1_000_000, height: 1_000_000 }, [], size, 10_000);
    expect(snapped.frame.x).toBe(W / 2 - 500_000);
    expect(snapped.guides.vertical).toContain(W / 2);
    const other = snapFrame({ x: 2_005_000, y: 3_000_000, width: 500_000, height: 500_000 }, [{ x: 1_000_000, y: 0, width: 1_000_000, height: 100 }], size, 10_000);
    expect(other.frame.x).toBe(2_000_000);
    const none = snapFrame({ x: 3_333_333, y: 3_111_111, width: 10, height: 10 }, [], size, 10);
    expect(none.frame).toEqual({ x: 3_333_333, y: 3_111_111, width: 10, height: 10 });
    expect(none.guides).toEqual({ vertical: [], horizontal: [] });
  });

  test.each([
    [{ x: 0, y: -100 }, false, 0],
    [{ x: 100, y: 0 }, false, 90],
    [{ x: 0, y: 100 }, false, 180],
    [{ x: -100, y: 0 }, false, 270],
    [{ x: 100, y: -95 }, true, 45],
    [{ x: -1, y: -100 }, true, 0],
  ])('rotation towards %o (snap %s) is %i', (offset, snap, expected) => {
    const frame = { x: 0, y: 0, width: 200, height: 200 };
    expect(rotationTowards(frame, { x: 100 + offset.x, y: 100 + offset.y }, snap)).toBe(expected);
  });
});

describe('geometry', () => {
  test.each(SHAPE_PRESETS)('preset %s draws inside its frame', (preset) => {
    const g = presetGeometry(preset, 1000, 500);
    if (g.type !== 'path') return;
    for (const path of g.paths)
      for (const c of path.commands) {
        const points = c.type === 'close' ? [] : c.type === 'cubicTo' ? [...c.controls, c.to] : [c.to];
        for (const p of points) {
          expect(p.x).toBeGreaterThanOrEqual(0);
          expect(p.x).toBeLessThanOrEqual(1000);
          expect(p.y).toBeGreaterThanOrEqual(0);
          expect(p.y).toBeLessThanOrEqual(500);
        }
      }
  });

  test('a path stretches with its frame and other shapes stay', () => {
    const g = presetGeometry('triangle', 1000, 1000);
    const s = scaledGeometry(g, { x: 0, y: 0, width: 1000, height: 1000 }, { x: 5, y: 5, width: 2000, height: 500 });
    if (s.type !== 'path') throw new Error();
    expect(s.paths[0].commands[1]).toEqual({ type: 'lineTo', to: { x: 2000, y: 500 } });
    expect(scaledGeometry({ type: 'ellipse' }, { x: 0, y: 0, width: 1, height: 1 }, { x: 0, y: 0, width: 5, height: 5 })).toEqual({ type: 'ellipse' });
  });
});

describe('text bodies', () => {
  const body = () => {
    const s = newTextShape({ x: 0, y: 0, width: 1, height: 1 }, 'x');
    if (s.content.type !== 'text') throw new Error();
    const { type: _t, ...b } = s.content;
    return b;
  };

  test('text round trips through withBodyText', () => {
    for (const t of ['', 'one', 'a\nb', 'a\n\nb', '\n', 'trailing\n']) expect(textBodyText(withBodyText(body(), t))).toBe(t);
  });

  test('the look of each paragraph is kept by line', () => {
    const b = withBodyText(body(), 'a\nb');
    b.paragraphs[1] = { ...b.paragraphs[1], align: 'right', runs: [{ ...b.paragraphs[1].runs[0], bold: true }] };
    const c = withBodyText(b, 'x\ny\nz');
    expect(c.paragraphs.map((p) => p.align)).toEqual(['left', 'right', 'right']);
    expect(c.paragraphs.map((p) => p.runs[0].bold)).toEqual([false, true, true]);
  });

  test('a body with no paragraphs gets the default look', () => {
    const b = withBodyText({ ...body(), paragraphs: [] }, 'hi');
    expect(b.paragraphs[0].runs[0]).toEqual({ ...DEFAULT_RUN, text: 'hi' });
  });

  test('notes are set, cleared and left absent', () => {
    expect(withNotesText({ shapes: [] }, '')).toEqual({ shapes: [] });
    const n = withNotesText({ shapes: [] }, 'nota');
    expect(textBodyText(n.notes)).toBe('nota');
    expect(textBodyText(withNotesText(n, '').notes)).toBe('');
  });
});

describe('shape order and removal', () => {
  const slide = (): Slide => ({
    shapes: [{ ...box(0, 0), inherited: true }, box(1, 1), box(2, 2), box(3, 3)],
    animations: [anim(1), anim(2), anim(3)],
  });

  test('forward and backward swap and animations follow', () => {
    const f = withShapeOrder(slide(), 1, 1);
    expect(f.shapes![2].frame.x).toBe(1);
    expect(f.animations!.map((a) => a.shape)).toEqual([2, 1, 3]);
    expect(withShapeOrder(slide(), 1, -1)).toEqual(slide());
    expect(withShapeOrder(slide(), 3, 1)).toEqual(slide());
  });

  test('to the front and to the back above the layout', () => {
    const front = withShapeAtEdge(slide(), 1, 'front');
    expect(front.shapes!.map((s) => s.frame.x)).toEqual([0, 2, 3, 1]);
    expect(front.animations!.map((a) => a.shape)).toEqual([3, 1, 2]);
    const back = withShapeAtEdge(slide(), 3, 'back');
    expect(back.shapes!.map((s) => s.frame.x)).toEqual([0, 3, 1, 2]);
    expect(back.animations!.map((a) => a.shape)).toEqual([2, 3, 1]);
    expect(withShapeAtEdge(slide(), 0, 'front')).toEqual(slide());
  });

  test('removing shapes renumbers the animations', () => {
    const one = withoutShape(slide(), 2);
    expect(one.shapes).toHaveLength(3);
    expect(one.animations!.map((a) => a.shape)).toEqual([1, 2]);
    const many = withoutShapes(slide(), [1, 3]);
    expect(many.shapes!.map((s) => s.frame.x)).toEqual([0, 2]);
    expect(many.animations!.map((a) => a.shape)).toEqual([1]);
  });

  test('duplicating a slide drops ids and deep-copies', () => {
    const s: Slide = { shapes: [{ ...box(1, 1), id: 7 }], notes: withBodyText({ paragraphs: [], anchor: 'top', insetsEmu: [0, 0, 0, 0], wrap: true }, 'n') };
    const d = duplicatedSlide(s);
    expect(d.shapes![0].id).toBeUndefined();
    d.shapes![0].frame.x = 99;
    expect(s.shapes![0].frame.x).toBe(1);
    expect(textBodyText(d.notes)).toBe('n');
  });

  test('moved list items', () => {
    expect(moved([1, 2, 3], 0, 2)).toEqual([2, 3, 1]);
    expect(moved([1, 2, 3], 2, 0)).toEqual([3, 1, 2]);
    expect(moved([1, 2, 3], 1, 5)).toEqual([1, 2, 3]);
  });
});

describe('media and pasting', () => {
  const PNG_A = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  const PNG_B = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 9, 9, 9, 9]);
  const pres = (media: Presentation['media'] = []): Presentation => ({ ...size, truncated: false, media, slides: [{ shapes: [] }] });
  const pic = (media: number): SlideShape => ({ frame: { x: 0, y: 0, width: 100, height: 100 }, rotation: 0, geometry: { type: 'rectangle' }, fill: null, line: null, content: { type: 'picture', media } });

  test('media gets the next free index', () => {
    const first = withMedia(pres(), PNG_A, 'image/png');
    expect(first.index).toBe(0);
    expect(withMedia(pres([{ index: 4, contentType: 'image/png', bytes: PNG_A }]), PNG_B, 'image/png').index).toBe(5);
  });

  test('pasted shapes are offset, without ids or the inherited mark', () => {
    const [p] = pastedShapes([{ ...box(10, 20), id: 3, inherited: true }], 100, size);
    expect(p.frame.x).toBe(110);
    expect(p.frame.y).toBe(120);
    expect(p.id).toBeUndefined();
    expect(p.inherited).toBeUndefined();
  });

  test('pasting keeps a shape on the slide', () => {
    const [p] = pastedShapes([box(W - 100, H - 100)], 1_000_000, size);
    expect(p.frame.x).toBeLessThanOrEqual(W - 500_000);
    expect(p.frame.y).toBeLessThanOrEqual(H - 500_000);
  });

  test('a picture pasted from another presentation keeps its own image even when the bytes differ but the length matches', () => {
    const target = pres([{ index: 0, contentType: 'image/png', bytes: PNG_A }]);
    const { presentation, added } = withPastedShapes(target, 0, { shapes: [pic(0)], media: [{ index: 0, contentType: 'image/png', bytes: PNG_B }] }, 0);
    const shape = presentation.slides[0].shapes![added[0]];
    const content = shape.content;
    const media = content.type === 'picture' ? presentation.media.find((m) => m.index === content.media) : undefined;
    expect([...(media?.bytes ?? [])]).toEqual([...PNG_B]);
  });

  test('a picture pasted from another presentation joins its media', () => {
    const target = pres([]);
    const { presentation } = withPastedShapes(target, 0, { shapes: [pic(3), pic(3)], media: [{ index: 3, contentType: 'image/png', bytes: PNG_A }] }, 0);
    expect(presentation.media).toHaveLength(1);
    const shapes = presentation.slides[0].shapes!;
    expect(shapes.map((s) => (s.content.type === 'picture' ? s.content.media : -1))).toEqual([0, 0]);
  });
});

describe('tables', () => {
  const table = (rows = 3, cols = 3): SlideTable => {
    const s = newTableShape({ x: 0, y: 0, width: 3_000_000, height: 900_000 }, rows, cols);
    if (s.content.type !== 'table') throw new Error();
    const { type: _t, ...t } = s.content;
    return t;
  };

  test('a new table has the asked size with a heading row', () => {
    const t = table(4, 2);
    expect(t.rows).toHaveLength(4);
    expect(t.columnWidthsEmu).toEqual([1_500_000, 1_500_000]);
    expect(t.rows.every((r) => r.cells.length === 2)).toBe(true);
    expect(t.rows[0].cells[0].fill).toBe('4472C4');
  });

  test('column widths of a new table add up to its frame', () => {
    const s = newTableShape({ x: 0, y: 0, width: 1_000_000, height: 900_000 }, 1, 3);
    if (s.content.type !== 'table') throw new Error();
    expect(s.content.columnWidthsEmu.reduce((a, b) => a + b, 0)).toBe(1_000_000);
  });

  test('rows and columns are added and removed', () => {
    const t = table();
    expect(withTableRow(t, 0).rows).toHaveLength(4);
    expect(withTableColumn(t, 2).columnWidthsEmu).toHaveLength(4);
    expect(withTableColumn(t, 2).rows.every((r) => r.cells.length === 4)).toBe(true);
    expect(withoutTableRow(t, 1).rows).toHaveLength(2);
    expect(withoutTableColumn(t, 0).rows.every((r) => r.cells.length === 2)).toBe(true);
    expect(withoutTableRow(table(1, 1), 0).rows).toHaveLength(1);
    expect(withoutTableColumn(table(1, 1), 0).columnWidthsEmu).toHaveLength(1);
  });

  test('deleting the row that starts a vertical merge leaves no covered cell without its anchor', () => {
    const t = table(3, 2);
    t.rows[0].cells[0] = { ...t.rows[0].cells[0], rowSpan: 2 };
    t.rows[1].cells[0] = { ...t.rows[1].cells[0], covered: true };
    const after = withoutTableRow(t, 0);
    expect(after.rows[0].cells[0].covered).toBe(false);
  });

  test('deleting a covered row shrinks the merge that spans it', () => {
    const t = table(3, 2);
    t.rows[0].cells[0] = { ...t.rows[0].cells[0], rowSpan: 3 };
    t.rows[1].cells[0] = { ...t.rows[1].cells[0], covered: true };
    t.rows[2].cells[0] = { ...t.rows[2].cells[0], covered: true };
    const after = withoutTableRow(t, 1);
    expect(after.rows[0].cells[0].rowSpan).toBe(2);
  });

  test('deleting a column covered by a horizontal merge shrinks the merge', () => {
    const t = table(2, 3);
    t.rows[0].cells[0] = { ...t.rows[0].cells[0], colSpan: 2 };
    t.rows[0].cells[1] = { ...t.rows[0].cells[1], covered: true };
    const after = withoutTableColumn(t, 1);
    expect(after.rows[0].cells[0].colSpan).toBe(1);
  });

  test('adding a row inside a vertical merge keeps the table rectangular in the merge', () => {
    const t = table(3, 2);
    t.rows[0].cells[0] = { ...t.rows[0].cells[0], rowSpan: 2 };
    t.rows[1].cells[0] = { ...t.rows[1].cells[0], covered: true };
    const after = withTableRow(t, 0);
    // The new row 1 sits inside the merge: either the merge grows (rowSpan 3, new cell covered) or the merge is unaffected but consistent.
    const anchor = after.rows[0].cells[0];
    const newCell = after.rows[1].cells[0];
    expect(anchor.rowSpan === 3 ? newCell.covered : !after.rows[2].cells[0].covered || anchor.rowSpan >= 3).toBe(true);
  });
});

describe('show steps', () => {
  test('steps split at clicks and timings chain', () => {
    const s: Slide = {
      shapes: [box(0, 0), box(1, 1), box(2, 2)],
      animations: [
        anim(0, { trigger: 'withPrevious', durationMs: 400 }),
        anim(1, { trigger: 'onClick', durationMs: 300 }),
        anim(2, { trigger: 'afterPrevious', delayMs: 100, durationMs: 200 }),
        anim(0, { trigger: 'withPrevious', class: 'exit', delayMs: 50 }),
      ],
    };
    const steps = showSteps(s);
    expect(steps).toHaveLength(2);
    expect(steps[0].map((e) => e.startMs)).toEqual([0]);
    expect(steps[1].map((e) => e.startMs)).toEqual([0, 400, 450]);
  });

  test('only shapes whose first effect is an entrance start hidden', () => {
    const s: Slide = { shapes: [box(0, 0), box(1, 1)], animations: [anim(0, { class: 'exit' }), anim(0), anim(1)] };
    expect([...initiallyHidden(s)]).toEqual([1]);
  });

  test('hidden slides are not shown', () => {
    expect(shownSlides({ ...size, truncated: false, media: [], slides: [{}, { hidden: true }, {}] })).toEqual([0, 2]);
  });
});
