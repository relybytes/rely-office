// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Slides written as pptx and odp and read back: shape kinds, rotations and the images pictures name.

import { newGeometryShape } from '../src/index.js';
import { readPresentation, writeOdp, writePptx, type Presentation, type SlideShape } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0,
  0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
  0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);
const OTHER = Uint8Array.from([...PNG.slice(0, PNG.length - 1), 0x83]);

beforeAll(loadWasm);

function deck(slides: Presentation['slides'], media: Presentation['media'] = []): Presentation {
  return { widthEmu: 12_192_000, heightEmu: 6_858_000, truncated: false, media, slides };
}

const own = (presentation: Presentation) => presentation.slides[0].shapes!.filter((shape) => !shape.inherited);

const picture = (media: number): SlideShape => ({
  frame: { x: 0, y: 0, width: 1_000_000, height: 1_000_000 },
  rotation: 0,
  geometry: { type: 'rectangle' },
  fill: null,
  line: null,
  content: { type: 'picture', media },
});

describe.each([
  ['pptx', writePptx],
  ['odp', writeOdp],
] as const)('slides written as %s', (_name, write) => {
  const roundTrip = (presentation: Presentation) => readPresentation(write(presentation));

  test.each([30, 45, 90, 180, 270, 359])('a rotation of %i degrees reads back exactly', (rotation) => {
    const shape = { ...newGeometryShape({ x: 1_000_000, y: 1_000_000, width: 2_000_000, height: 1_000_000 }, { type: 'rectangle' }), rotation };
    const [read] = own(roundTrip(deck([{ shapes: [shape] }])));
    expect(read.rotation).toBe(rotation);
    expect(read.frame.x).toBeCloseTo(1_000_000, -3);
    expect(read.frame.y).toBeCloseTo(1_000_000, -3);
  });

  test('a rounded rectangle and lines read back as themselves', () => {
    const read = own(
      roundTrip(
        deck([
          {
            shapes: [
              newGeometryShape({ x: 0, y: 0, width: 1_000_000, height: 1_000_000 }, { type: 'roundedRectangle' }),
              newGeometryShape({ x: 0, y: 2_000_000, width: 1_000_000, height: 500_000 }, { type: 'line', flipped: false }),
              newGeometryShape({ x: 2_000_000, y: 2_000_000, width: 1_000_000, height: 500_000 }, { type: 'line', flipped: true }),
            ],
          },
        ]),
      ),
    );
    expect(read.map((shape) => shape.geometry)).toEqual([{ type: 'roundedRectangle' }, { type: 'line', flipped: false }, { type: 'line', flipped: true }]);
  });

  test('a picture naming a media index that is not its place in the list keeps its image', () => {
    const back = roundTrip(
      deck([{ shapes: [picture(7)] }], [
        { index: 2, contentType: 'image/png', bytes: PNG },
        { index: 7, contentType: 'image/png', bytes: OTHER },
      ]),
    );
    const [read] = own(back);
    const media = read?.content.type === 'picture' ? back.media.find((item) => item.index === (read.content as { media: number }).media) : undefined;
    expect([...(media?.bytes ?? [])]).toEqual([...OTHER]);
  });

  test('a picture fill and a slide background keep their images when the indexes have gaps', () => {
    const filled = { ...newGeometryShape({ x: 0, y: 0, width: 1_000_000, height: 1_000_000 }, { type: 'rectangle' }), fill: { type: 'picture', media: 9 } as const };
    const back = roundTrip(
      deck([{ background: { type: 'picture', media: 4 }, shapes: [filled] }], [
        { index: 4, contentType: 'image/png', bytes: PNG },
        { index: 9, contentType: 'image/png', bytes: OTHER },
      ]),
    );
    const bytesOf = (index: number | undefined) => [...(back.media.find((item) => item.index === index)?.bytes ?? [])];
    const [read] = own(back);
    expect(bytesOf(read.fill?.type === 'picture' ? read.fill.media : undefined)).toEqual([...OTHER]);
    const background = back.slides[0].background;
    expect(bytesOf(background?.type === 'picture' ? background.media : undefined)).toEqual([...PNG]);
  });
});
