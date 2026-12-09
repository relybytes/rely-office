// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Slide tables with merged cells as rows and columns come and go, and pictures pasted between
// presentations.

import type { Presentation, SlideShape, SlideTable } from '../src/model.js';
import { newTableShape, withPastedShapes, withTableColumn, withTableRow, withoutTableColumn, withoutTableRow } from '../src/slides/slide-tools.js';

function table(rows: number, columns: number): SlideTable {
  const shape = newTableShape({ x: 0, y: 0, width: 3_000_000, height: 900_000 }, rows, columns);
  if (shape.content.type !== 'table') throw new Error('not a table');
  const { type: _type, ...content } = shape.content;
  return content;
}

/** The table with a merge from a cell over the cells it spans. */
function merged(source: SlideTable, row: number, column: number, rowSpan: number, colSpan: number): SlideTable {
  const result = structuredClone(source);
  for (let r = row; r < row + rowSpan; r += 1) {
    for (let c = column; c < column + colSpan; c += 1) {
      result.rows[r].cells[c] = r === row && c === column ? { ...result.rows[r].cells[c], rowSpan, colSpan } : { ...result.rows[r].cells[c], covered: true };
    }
  }
  return result;
}

/** Each cell as `A` for a merge anchor with its spans, `-` covered, `.` plain. */
const grid = (t: SlideTable) => t.rows.map((row) => row.cells.map((cell) => (cell.covered ? '-' : cell.rowSpan > 1 || cell.colSpan > 1 ? `A${cell.rowSpan}x${cell.colSpan}` : '.')).join(' '));

describe('tables with merged cells', () => {
  test('deleting the row that starts a vertical merge moves the merge to the row below', () => {
    const t = merged(table(3, 2), 0, 0, 2, 1);
    t.rows[0].cells[0].body.paragraphs[0].runs[0].text = 'merged';
    const after = withoutTableRow(t, 0);
    expect(after.rows[0].cells[0].covered).toBe(false);
    expect(after.rows[0].cells[0].body.paragraphs[0].runs[0].text).toBe('merged');
    expect(grid(after)).toEqual(['. .', '. .']);
  });

  test('deleting a covered row shrinks the merge that spans it', () => {
    const after = withoutTableRow(merged(table(3, 2), 0, 0, 3, 1), 1);
    expect(grid(after)).toEqual(['A2x1 .', '- .']);
  });

  test('deleting the row that starts a merge over two columns keeps the rest of the merge', () => {
    const after = withoutTableRow(merged(table(3, 3), 0, 0, 3, 2), 0);
    expect(grid(after)).toEqual(['A2x2 - .', '- - .']);
  });

  test('deleting a column covered by a horizontal merge shrinks the merge', () => {
    const after = withoutTableColumn(merged(table(2, 3), 0, 0, 1, 2), 1);
    expect(grid(after)).toEqual(['. .', '. .']);
    expect(withoutTableColumn(merged(table(2, 4), 0, 0, 1, 3), 1).rows.map((row) => row.cells.length)).toEqual([3, 3]);
    expect(grid(withoutTableColumn(merged(table(2, 4), 0, 0, 1, 3), 1))).toEqual(['A1x2 - .', '. . .']);
  });

  test('deleting the column that starts a horizontal merge moves the merge to the right', () => {
    const after = withoutTableColumn(merged(table(2, 4), 0, 0, 2, 3), 0);
    expect(grid(after)).toEqual(['A2x2 - .', '- - .']);
  });

  test('adding a row inside a vertical merge grows the merge', () => {
    const after = withTableRow(merged(table(3, 2), 0, 0, 2, 1), 0);
    expect(grid(after)).toEqual(['A3x1 .', '- .', '- .', '. .']);
  });

  test('adding a row after a merge leaves it as it was', () => {
    const after = withTableRow(merged(table(3, 2), 0, 0, 2, 1), 1);
    expect(grid(after)).toEqual(['A2x1 .', '- .', '. .', '. .']);
  });

  test('adding a column inside a horizontal merge grows the merge', () => {
    const after = withTableColumn(merged(table(2, 3), 0, 0, 2, 2), 0);
    expect(grid(after)).toEqual(['A2x3 - - .', '- - - .']);
  });
});

describe('pasting pictures', () => {
  const PNG_A = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  const PNG_B = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 9, 9, 9, 9]);
  const presentation = (media: Presentation['media']): Presentation => ({ widthEmu: 12_192_000, heightEmu: 6_858_000, truncated: false, media, slides: [{ shapes: [] }] });
  const picture: SlideShape = { frame: { x: 0, y: 0, width: 100, height: 100 }, rotation: 0, geometry: { type: 'rectangle' }, fill: null, line: null, content: { type: 'picture', media: 0 } };

  test('a picture pasted from another presentation keeps its own image when another of the same size holds its index', () => {
    const target = presentation([{ index: 0, contentType: 'image/png', bytes: PNG_A }]);
    const { presentation: pasted, added } = withPastedShapes(target, 0, { shapes: [picture], media: [{ index: 0, contentType: 'image/png', bytes: PNG_B }] }, 0);
    const content = pasted.slides[0].shapes![added[0]].content;
    const media = content.type === 'picture' ? pasted.media.find((item) => item.index === content.media) : undefined;
    expect([...(media?.bytes ?? [])]).toEqual([...PNG_B]);
    expect(pasted.media).toHaveLength(2);
  });

  test('a picture pasted with the same image as the target reuses it', () => {
    const target = presentation([{ index: 0, contentType: 'image/png', bytes: PNG_A }]);
    const { presentation: pasted } = withPastedShapes(target, 0, { shapes: [picture], media: [{ index: 0, contentType: 'image/png', bytes: PNG_A.slice() }] }, 0);
    expect(pasted.media).toHaveLength(1);
  });
});
