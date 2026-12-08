// @vitest-environment node
// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import {
  RelyOfficeError,
  boardExtent,
  boardGeometry,
  boardText,
  detectFormat,
  layoutBoardText,
  nearestBoardAnchor,
  normaliseBoard,
  readBoard,
  rerouteBoard,
  routeBoardConnector,
  simplifyBoardStroke,
  writeBoard,
  type BoardJson,
  type BoardObject,
} from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const corpus = join(root, 'corpus', 'boards');
const media = readdirSync(join(corpus, 'media')).map((name) => ({
  path: `media/${name}`,
  bytes: new Uint8Array(readFileSync(join(corpus, 'media', name))),
}));
const boards = readdirSync(corpus)
  .filter((name) => name.endsWith('.board.json'))
  .map((name) => ({ name, board: JSON.parse(readFileSync(join(corpus, name), 'utf8')) as BoardJson }));

const schema = JSON.parse(readFileSync(join(root, 'schemas', 'board-1.schema.json'), 'utf8'));
const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);

beforeAll(loadWasm);

describe('the board schema', () => {
  it.each(boards)('validates $name', ({ board }) => {
    expect(validate(board), JSON.stringify(validate.errors)).toBe(true);
  });

  it('validates what the writer writes', () => {
    for (const { board } of boards) {
      const written = writeBoard(board, media);
      expect(validate(readBoard(written.bytes).board), JSON.stringify(validate.errors)).toBe(true);
    }
  });

  it.each([
    ['a later major', { formatVersion: '2.0' }],
    ['a coordinate of 1e308', { formatVersion: '1.0', objects: [{ id: 'n', type: 'note', x: 1e308, y: 0, width: 1, height: 1 }] }],
    ['a colour off the palette', { formatVersion: '1.0', objects: [{ id: 'n', type: 'note', x: 0, y: 0, width: 1, height: 1, color: '#f00' }] }],
    ['a control character', { formatVersion: '1.0', objects: [{ id: 'n', type: 'note', x: 0, y: 0, width: 1, height: 1, text: 'a\u0007' }] }],
    ['an SVG image', { formatVersion: '1.0', objects: [{ id: 'i', type: 'image', x: 0, y: 0, width: 1, height: 1, media: `media/${'a'.repeat(64)}.svg` }] }],
    ['an end both attached and free', { formatVersion: '1.0', objects: [{ id: 'c', type: 'connector', from: { objectId: 'a', point: [0, 0] }, to: { point: [1, 1] } }] }],
  ])('refuses %s', (_, board) => {
    expect(validate(board)).toBe(false);
  });
});

describe('boards in the browser runtime', () => {
  it('writes and reads every corpus board as the core does', () => {
    for (const { name, board } of boards) {
      const written = writeBoard(board, media);
      expect(written.report.issues, name).toEqual([]);
      expect(detectFormat(written.bytes)).toBe('rboard');
      const read = readBoard(written.bytes);
      expect(read.formatVersion).toBe('1.0');
      expect(writeBoard(read.board, read.media).bytes).toEqual(written.bytes);
      // Routed as the geometry routes them.
      expect(rerouteBoard(read.board).changed, name).toEqual([]);
    }
  });

  it('reads a later minor and refuses a later major', () => {
    const later = writeBoard({ formatVersion: '1.0' }).bytes;
    expect(readBoard(later).formatVersion).toBe('1.0');
    expect(() => writeBoard({ formatVersion: '2.0' })).toThrow(RelyOfficeError);
    expect(() => readBoard(new Uint8Array([1, 2, 3]))).toThrow(RelyOfficeError);
  });

  it('normalises what a room holds and says so', () => {
    const { board, report } = normaliseBoard({
      formatVersion: '1.0',
      objects: [
        { id: 'n', type: 'note', x: 0, y: 0, width: 50, height: 50, color: 'red' as never, text: 'x' },
        { id: 'c', type: 'connector', from: { objectId: 'gone' }, to: { point: [5, 5] } },
      ],
    });
    expect(board.objects).toHaveLength(1);
    expect(report.issues.map((issue) => issue.action)).toEqual(['adjusted', 'dropped']);
    expect(boardText(board)).toEqual(['x']);
  });

  it('lays out text and routes connectors with the core geometry', () => {
    const constants = boardGeometry();
    expect(constants.lineHeight).toBe(1.25);
    const note: BoardObject = {
      id: 'n',
      type: 'note',
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      text: 'parola '.repeat(80),
    };
    const layout = layoutBoardText(note)!;
    expect(layout.fontSize).toBeLessThan(24);
    for (const line of layout.lines) {
      expect(line.width).toBeLessThanOrEqual(200 - 2 * constants.notePadding + 1e-9);
    }
    const a: BoardObject = { id: 'a', type: 'shape', x: 0, y: 0, width: 100, height: 100 };
    const b: BoardObject = { id: 'b', type: 'shape', x: 300, y: 0, width: 100, height: 100 };
    expect(
      routeBoardConnector(
        { id: 'c', type: 'connector', from: { objectId: 'a', anchor: 'right' }, to: { objectId: 'b', anchor: 'left' }, route: 'elbow' },
        [a, b],
      ),
    ).toEqual([
      [100, 50],
      [300, 50],
    ]);
    // Back to back, an elbow route goes around both shapes instead of through them.
    expect(
      routeBoardConnector(
        { id: 'c', type: 'connector', from: { objectId: 'b', anchor: 'right' }, to: { objectId: 'a', anchor: 'left' }, route: 'elbow' },
        [a, b],
      ),
    ).toEqual([
      [400, 50],
      [424, 50],
      [424, -24],
      [-24, -24],
      [-24, 50],
      [0, 50],
    ]);
    expect(nearestBoardAnchor(a, [50, -10])).toBe('top');
    expect(simplifyBoardStroke([[0, 0], [1, 0], [2, 0]])).toEqual([[0, 0], [2, 0]]);
    expect(boardExtent({ formatVersion: '1.0', objects: [a, b] })).toEqual({ x: 0, y: 0, width: 400, height: 100 });
  });
});
