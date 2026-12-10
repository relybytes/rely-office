// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Deep round-trip checks of slides written as pptx and odp and read back.

import { newGeometryShape, newTextShape } from '../src/index.js';
import { newTableShape, presetGeometry, withTableCell } from '../src/slides/slide-tools.js';
import { withBodyText } from '../src/slides/slide-model.js';
import { readPresentation, writeOdp, writePptx, type Presentation, type SlideShape } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0,
  0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
  0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

const W = 12_192_000;
const H = 6_858_000;

beforeAll(loadWasm);

function deck(slides: Presentation['slides'], media: Presentation['media'] = []): Presentation {
  return { widthEmu: W, heightEmu: H, truncated: false, media, slides };
}

const formats = [
  ['pptx', writePptx],
  ['odp', writeOdp],
] as const;

const text = (shape: SlideShape | undefined) =>
  shape && shape.content.type === 'text'
    ? shape.content.paragraphs.map((p) => p.runs.map((r) => (r.lineBreak ? '\n' : r.text)).join('')).join('\n')
    : null;

describe.each(formats)('%s round trip', (_name, write) => {
  const roundTrip = (p: Presentation) => readPresentation(write(p));

  test('slide size is kept', () => {
    const back = roundTrip({ ...deck([{ shapes: [] }]), widthEmu: 9_144_000, heightEmu: 6_858_000 });
    expect(back.widthEmu).toBe(9_144_000);
    expect(back.heightEmu).toBe(6_858_000);
  });

  test('slide count and order are kept', () => {
    const back = roundTrip(
      deck(['uno', 'due', 'tre', 'quattro'].map((t) => ({ shapes: [newTextShape({ x: 0, y: 0, width: 3_000_000, height: 600_000 }, t)] }))),
    );
    expect(back.slides).toHaveLength(4);
    expect(back.slides.map((s) => text(s.shapes!.find((sh) => !sh.inherited)))).toEqual(['uno', 'due', 'tre', 'quattro']);
  });

  test('text box frame, text and run look survive', () => {
    const shape = newTextShape({ x: 914_400, y: 457_200, width: 4_572_000, height: 914_400 }, 'Caffè è “buono” & <ok>');
    if (shape.content.type !== 'text') throw new Error();
    shape.content.paragraphs[0].runs[0] = { ...shape.content.paragraphs[0].runs[0], bold: true, italic: true, underline: true, size: 2400, colour: 'FF0000' };
    const back = roundTrip(deck([{ shapes: [shape] }]));
    const read = back.slides[0].shapes!.find((s) => !s.inherited)!;
    expect(read.frame).toEqual(shape.frame);
    expect(text(read)).toBe('Caffè è “buono” & <ok>');
    const run = read.content.type === 'text' ? read.content.paragraphs[0].runs[0] : null;
    expect(run?.bold).toBe(true);
    expect(run?.italic).toBe(true);
    expect(run?.underline).toBe(true);
    expect(run?.size).toBe(2400);
    expect(run?.colour.toUpperCase()).toBe('FF0000');
  });

  test('strike-through and font family survive', () => {
    const shape = newTextShape({ x: 0, y: 0, width: 4_000_000, height: 900_000 }, 'barrato');
    if (shape.content.type !== 'text') throw new Error();
    shape.content.paragraphs[0].runs[0] = { ...shape.content.paragraphs[0].runs[0], strike: true, family: 'Arial' };
    const read = roundTrip(deck([{ shapes: [shape] }])).slides[0].shapes!.find((s) => !s.inherited)!;
    const run = read.content.type === 'text' ? read.content.paragraphs[0].runs[0] : null;
    expect(run?.strike).toBe(true);
    expect(run?.family).toBe('Arial');
  });

  test('several paragraphs, alignment and line breaks survive', () => {
    const base = newTextShape({ x: 0, y: 0, width: 4_000_000, height: 2_000_000 }, 'x');
    if (base.content.type !== 'text') throw new Error();
    const body = withBodyText(base.content, 'primo\nsecondo\nterzo');
    body.paragraphs[1] = { ...body.paragraphs[1], align: 'center' };
    body.paragraphs[2] = { ...body.paragraphs[2], align: 'right' };
    body.paragraphs[0] = {
      ...body.paragraphs[0],
      runs: [
        { ...body.paragraphs[0].runs[0], text: 'a' },
        { ...body.paragraphs[0].runs[0], text: '', lineBreak: true },
        { ...body.paragraphs[0].runs[0], text: 'b' },
      ],
    };
    const shape: SlideShape = { ...base, content: { type: 'text', ...body } };
    const read = roundTrip(deck([{ shapes: [shape] }])).slides[0].shapes!.find((s) => !s.inherited)!;
    expect(text(read)).toBe('a\nb\nsecondo\nterzo');
    if (read.content.type !== 'text') throw new Error();
    expect(read.content.paragraphs).toHaveLength(3);
    expect(read.content.paragraphs.map((p) => p.align)).toEqual(['left', 'center', 'right']);
  });

  test('bullets survive', () => {
    const base = newTextShape({ x: 0, y: 0, width: 4_000_000, height: 2_000_000 }, 'x');
    if (base.content.type !== 'text') throw new Error();
    const body = withBodyText(base.content, 'uno\ndue');
    body.paragraphs = body.paragraphs.map((p) => ({ ...p, bullet: { type: 'character', text: '•' } }));
    const read = roundTrip(deck([{ shapes: [{ ...base, content: { type: 'text', ...body } }] }])).slides[0].shapes!.find((s) => !s.inherited)!;
    if (read.content.type !== 'text') throw new Error();
    expect(read.content.paragraphs.map((p) => p.bullet?.text)).toEqual(['•', '•']);
  });

  test('geometry shape fill, line, rotation survive', () => {
    const shape: SlideShape = { ...newGeometryShape({ x: 1_000_000, y: 1_000_000, width: 2_000_000, height: 1_000_000 }, { type: 'ellipse' }), rotation: 45 };
    const read = roundTrip(deck([{ shapes: [shape] }])).slides[0].shapes!.find((s) => !s.inherited)!;
    expect(read.geometry.type).toBe('ellipse');
    expect(read.fill).toEqual({ type: 'solid', colour: '4472C4' });
    expect(read.line?.colour.toUpperCase()).toBe('2F528F');
    expect(read.line?.widthEmu).toBe(12_700);
    expect(read.rotation).toBe(45);
    // odp stores lengths as points to 4 decimals (about 1.27 EMU), so it may be off by an EMU or two.
    const tolerance = _name === 'pptx' ? 0 : 2;
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      expect(Math.abs(read.frame[key] - shape.frame[key])).toBeLessThanOrEqual(tolerance);
    }
  });

  test.each([30, 90, 180, 270, 359])('rotation %i is kept', (rotation) => {
    const shape: SlideShape = { ...newGeometryShape({ x: 1_000_000, y: 1_000_000, width: 2_000_000, height: 1_000_000 }, { type: 'rectangle' }), rotation };
    const read = roundTrip(deck([{ shapes: [shape] }])).slides[0].shapes!.find((s) => !s.inherited)!;
    expect(read.rotation).toBe(rotation);
    expect(read.frame.x).toBeCloseTo(1_000_000, -3);
    expect(read.frame.y).toBeCloseTo(1_000_000, -3);
    expect(read.frame.width).toBeCloseTo(2_000_000, -3);
  });

  test('rounded rectangle and lines survive', () => {
    const read = roundTrip(
      deck([
        {
          shapes: [
            newGeometryShape({ x: 0, y: 0, width: 1_000_000, height: 1_000_000 }, { type: 'roundedRectangle' }),
            newGeometryShape({ x: 0, y: 2_000_000, width: 1_000_000, height: 500_000 }, { type: 'line', flipped: false }),
            newGeometryShape({ x: 2_000_000, y: 2_000_000, width: 1_000_000, height: 500_000 }, { type: 'line', flipped: true }),
          ],
        },
      ]),
    ).slides[0].shapes!.filter((s) => !s.inherited);
    expect(read.map((s) => s.geometry)).toEqual([{ type: 'roundedRectangle' }, { type: 'line', flipped: false }, { type: 'line', flipped: true }]);
  });

  test('preset path shapes keep their outline points', () => {
    const frame = { x: 1_000_000, y: 1_000_000, width: 2_000_000, height: 1_000_000 };
    const geometry = presetGeometry('star', frame.width, frame.height);
    const read = roundTrip(deck([{ shapes: [newGeometryShape(frame, geometry)] }])).slides[0].shapes!.find((s) => !s.inherited)!;
    expect(read.geometry.type).toBe('path');
    if (read.geometry.type !== 'path' || geometry.type !== 'path') throw new Error();
    const pts = (g: typeof geometry) => g.paths[0].commands.filter((c) => c.type !== 'close').length;
    expect(pts(read.geometry)).toBe(pts(geometry));
    const first = read.geometry.paths[0].commands[0];
    const expected = geometry.paths[0].commands[0];
    if (first.type !== 'moveTo' || expected.type !== 'moveTo') throw new Error();
    expect(first.to.x).toBeCloseTo(expected.to.x, -2);
    expect(first.to.y).toBeCloseTo(expected.to.y, -2);
  });

  test('a picture keeps its media bytes and content type', () => {
    const shape: SlideShape = {
      frame: { x: 0, y: 0, width: 1_000_000, height: 1_000_000 },
      rotation: 0,
      geometry: { type: 'rectangle' },
      fill: null,
      line: null,
      content: { type: 'picture', media: 0 },
    };
    const back = roundTrip(deck([{ shapes: [shape] }], [{ index: 0, contentType: 'image/png', bytes: PNG }]));
    const read = back.slides[0].shapes!.find((s) => !s.inherited)!;
    expect(read.content.type).toBe('picture');
    const content = read.content;
    const media = content.type === 'picture' ? back.media.find((m) => m.index === content.media) : undefined;
    expect(media?.contentType).toBe('image/png');
    expect([...(media?.bytes ?? [])]).toEqual([...PNG]);
  });

  test('a picture naming a media index that is not its position keeps its image', () => {
    const OTHER = Uint8Array.from([...PNG.slice(0, PNG.length - 1), 0x83]);
    const shapes: SlideShape[] = [
      { frame: { x: 0, y: 0, width: 1_000_000, height: 1_000_000 }, rotation: 0, geometry: { type: 'rectangle' }, fill: null, line: null, content: { type: 'picture', media: 7 } },
    ];
    // media listed out of index order: index 7 first, index 2 second
    const back = roundTrip(
      deck([{ shapes }], [
        { index: 2, contentType: 'image/png', bytes: PNG },
        { index: 7, contentType: 'image/png', bytes: OTHER },
      ]),
    );
    const read = back.slides[0].shapes!.find((s) => !s.inherited)!;
    const content = read.content;
    const media = content.type === 'picture' ? back.media.find((m) => m.index === content.media) : undefined;
    expect(media).toBeDefined();
    expect([...(media?.bytes ?? [])]).toEqual([...OTHER]);
  });

  test('a picture fill on a shape survives', () => {
    const shape: SlideShape = { ...newGeometryShape({ x: 0, y: 0, width: 1_000_000, height: 1_000_000 }, { type: 'rectangle' }), fill: { type: 'picture', media: 0 } };
    const back = roundTrip(deck([{ shapes: [shape] }], [{ index: 0, contentType: 'image/png', bytes: PNG }]));
    const read = back.slides[0].shapes!.find((s) => !s.inherited)!;
    expect(read.fill?.type).toBe('picture');
  });

  test('a table keeps rows, columns, cell text, fills and widths', () => {
    let table = newTableShape({ x: 500_000, y: 500_000, width: 6_000_000, height: 1_500_000 }, 3, 3);
    if (table.content.type !== 'table') throw new Error();
    let content = table.content;
    for (let r = 0; r < 3; r += 1)
      for (let c = 0; c < 3; c += 1)
        content = { ...content, ...withTableCell(content, r, c, (cell) => ({ ...cell, body: withBodyText(cell.body, `r${r}c${c}`) })) };
    table = { ...table, content };
    const read = roundTrip(deck([{ shapes: [table] }])).slides[0].shapes!.find((s) => !s.inherited)!;
    expect(read.content.type).toBe('table');
    if (read.content.type !== 'table') throw new Error();
    expect(read.content.rows).toHaveLength(3);
    expect(read.content.columnWidthsEmu).toEqual([2_000_000, 2_000_000, 2_000_000]);
    const cellText = (r: number, c: number) =>
      read.content.type === 'table' ? read.content.rows[r].cells[c].body.paragraphs.map((p) => p.runs.map((x) => x.text).join('')).join('\n') : '';
    expect(cellText(0, 0)).toBe('r0c0');
    expect(cellText(2, 2)).toBe('r2c2');
    expect(cellText(1, 2)).toBe('r1c2');
    expect(read.content.rows[0].cells[0].fill?.toUpperCase()).toBe('4472C4');
    expect(read.content.rows[1].cells[0].fill?.toUpperCase()).toBe('CFD5EA');
    expect(read.content.rows[2].cells[0].fill?.toUpperCase()).toBe('E9EBF5');
  });

  test('a merged table cell survives', () => {
    const table = newTableShape({ x: 500_000, y: 500_000, width: 6_000_000, height: 1_500_000 }, 2, 3);
    if (table.content.type !== 'table') throw new Error();
    table.content.rows[0].cells[0] = { ...table.content.rows[0].cells[0], colSpan: 2 };
    table.content.rows[0].cells[1] = { ...table.content.rows[0].cells[1], covered: true };
    const read = roundTrip(deck([{ shapes: [table] }])).slides[0].shapes!.find((s) => !s.inherited)!;
    if (read.content.type !== 'table') throw new Error('not a table');
    expect(read.content.rows[0].cells[0].colSpan).toBe(2);
    expect(read.content.rows[0].cells[1].covered).toBe(true);
  });

  test('speaker notes survive', () => {
    const base = newTextShape({ x: 0, y: 0, width: 1, height: 1 }, '');
    if (base.content.type !== 'text') throw new Error();
    const { type: _t, ...body } = base.content;
    const notes = withBodyText(body, 'Ricorda di salutare\nseconda riga');
    const back = roundTrip(deck([{ shapes: [], notes }, { shapes: [] }]));
    expect(back.slides[0].notes?.paragraphs.map((p) => p.runs.map((r) => r.text).join(''))).toEqual(['Ricorda di salutare', 'seconda riga']);
    const second = back.slides[1].notes;
    expect(second == null || second.paragraphs.every((p) => p.runs.every((r) => r.text === ''))).toBe(true);
  });

  test('hidden slides stay hidden', () => {
    const back = roundTrip(deck([{ shapes: [] }, { shapes: [], hidden: true }, { shapes: [] }]));
    expect(back.slides.map((s) => !!s.hidden)).toEqual([false, true, false]);
  });

  test('solid background survives', () => {
    const back = roundTrip(deck([{ shapes: [], background: { type: 'solid', colour: '112233' } }]));
    expect(back.slides[0].background).toEqual({ type: 'solid', colour: '112233' });
  });

  test('gradient fill survives', () => {
    const shape: SlideShape = {
      ...newGeometryShape({ x: 0, y: 0, width: 1_000_000, height: 1_000_000 }, { type: 'rectangle' }),
      fill: { type: 'gradient', gradient: { stops: [{ offset: 0, colour: 'FF0000' }, { offset: 1, colour: '0000FF' }], kind: { type: 'linear', angle: 90 } } },
    };
    const read = roundTrip(deck([{ shapes: [shape] }])).slides[0].shapes!.find((s) => !s.inherited)!;
    expect(read.fill?.type).toBe('gradient');
    if (read.fill?.type !== 'gradient') throw new Error();
    // An odp gradient reads as start, start at its border (0 here), end (core opendocument/presentation tests).
    const stops = read.fill.gradient.stops;
    expect([...new Set(stops.map((s) => s.colour.toUpperCase()))]).toEqual(['FF0000', '0000FF']);
    expect(stops[0].offset).toBe(0);
    expect(stops[stops.length - 1].offset).toBe(1);
  });

  test('transition survives', () => {
    const back = roundTrip(deck([{ shapes: [], transition: { effect: 'fade', durationMs: 700, advanceOnClick: true, advanceAfterMs: 3000 } }]));
    expect(back.slides[0].transition?.effect).toBe('fade');
    expect(back.slides[0].transition?.advanceAfterMs).toBe(3000);
    expect(back.slides[0].transition?.advanceOnClick).toBe(true);
  });

  test('animations survive with their shape, trigger and timing', () => {
    const shapes = [
      newGeometryShape({ x: 0, y: 0, width: 1_000_000, height: 1_000_000 }, { type: 'rectangle' }),
      newGeometryShape({ x: 2_000_000, y: 0, width: 1_000_000, height: 1_000_000 }, { type: 'ellipse' }),
    ];
    const back = roundTrip(
      deck([
        {
          shapes,
          animations: [
            { shape: 1, class: 'entrance', preset: 10, presetSubtype: 0, trigger: 'onClick', delayMs: 0, durationMs: 500 },
            { shape: 0, class: 'exit', preset: 10, presetSubtype: 0, trigger: 'afterPrevious', delayMs: 250, durationMs: 1000 },
          ],
        },
      ]),
    );
    const own = back.slides[0].shapes!.map((s, i) => (s.inherited ? -1 : i)).filter((i) => i >= 0);
    const anims = back.slides[0].animations ?? [];
    expect(anims).toHaveLength(2);
    expect(anims[0].shape).toBe(own[1]);
    expect(anims[0].class).toBe('entrance');
    expect(anims[0].trigger).toBe('onClick');
    expect(anims[1].shape).toBe(own[0]);
    expect(anims[1].class).toBe('exit');
    expect(anims[1].trigger).toBe('afterPrevious');
    expect(anims[1].delayMs).toBe(250);
    expect(anims[1].durationMs).toBe(1000);
  });

  test('empty text box survives as an empty text box', () => {
    const read = roundTrip(deck([{ shapes: [newTextShape({ x: 0, y: 0, width: 1_000_000, height: 500_000 })] }])).slides[0].shapes!.filter((s) => !s.inherited);
    expect(read).toHaveLength(1);
    expect(read[0].content.type).toBe('text');
  });

  test('a presentation with no slides writes and reads', () => {
    const back = roundTrip(deck([]));
    // A pptx always gets one blank slide (docs/editing.md, Writing a pptx); an odp keeps none.
    expect(back.slides).toHaveLength(_name === 'pptx' ? 1 : 0);
    expect(back.slides.every((s) => (s.shapes ?? []).every((sh) => sh.inherited))).toBe(true);
  });

  test('a second round trip is stable', () => {
    const shape = newTextShape({ x: 914_400, y: 457_200, width: 4_572_000, height: 914_400 }, 'stabile');
    const once = roundTrip(deck([{ shapes: [shape, newGeometryShape({ x: 0, y: 0, width: 100_000, height: 100_000 }, { type: 'ellipse' })] }]));
    const twice = roundTrip({ ...once, slides: once.slides.map((s) => ({ ...s, shapes: s.shapes?.filter((x) => !x.inherited) })) });
    const strip = (p: Presentation) => p.slides.map((s) => s.shapes?.filter((x) => !x.inherited).map(({ id: _id, ...rest }) => rest));
    expect(strip(twice)).toEqual(strip(once));
  });
});

describe('cross-format', () => {
  test('pptx to odp to pptx keeps text and frames', () => {
    const shape = newTextShape({ x: 914_400, y: 457_200, width: 4_572_000, height: 914_400 }, 'Viaggio');
    const first = readPresentation(writePptx(deck([{ shapes: [shape] }])));
    const second = readPresentation(writeOdp({ ...first, slides: first.slides.map((s) => ({ ...s, shapes: s.shapes?.filter((x) => !x.inherited) })) }));
    const read = second.slides[0].shapes!.find((s) => !s.inherited)!;
    expect(text(read)).toBe('Viaggio');
    expect(read.frame).toEqual(shape.frame);
  });
});
