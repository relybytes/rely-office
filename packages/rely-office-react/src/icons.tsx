// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// The icons of the editors' toolbars and panels: line drawings on a 24 unit grid, stroked in the
// colour of the text around them and bundled as inline SVG. Text symbols and emoji took their
// size, weight and proportions from whatever font the system had, so they came out squashed and
// uneven; these are the same on every system. The stylesheet sizes them (16 pixels by default).

import type { ReactNode } from 'react';

/** One side or middle line of a cell, as the border icons draw it. */
type Edge = 'top' | 'bottom' | 'left' | 'right' | 'middleRow' | 'middleColumn';

const EDGES: Record<Edge, [number, number, number, number]> = {
  top: [4, 4, 20, 4],
  bottom: [4, 20, 20, 20],
  left: [4, 4, 4, 20],
  right: [20, 4, 20, 20],
  middleRow: [4, 12, 20, 12],
  middleColumn: [12, 4, 12, 20],
};

/** A border icon: the `solid` lines drawn, every other line of the cell dotted. */
function borders(...solid: Edge[]): ReactNode {
  const lines: string[] = [];
  const dots: string[] = [];
  for (const [edge, [x1, y1, x2, y2]] of Object.entries(EDGES) as [Edge, [number, number, number, number]][]) {
    if (solid.includes(edge)) {
      lines.push(`M${x1} ${y1} L${x2} ${y2}`);
      continue;
    }
    // A line of zero length with round caps is a dot: one every four units.
    for (let step = 0; step <= 4; step += 1) {
      const x = x1 + ((x2 - x1) * step) / 4;
      const y = y1 + ((y2 - y1) * step) / 4;
      dots.push(`M${x} ${y} h0`);
    }
  }
  return (
    <>
      {dots.length > 0 ? <path d={dots.join(' ')} /> : null}
      {lines.length > 0 ? <path d={lines.join(' ')} /> : null}
    </>
  );
}

const PATHS = {
  undo: <path d="M9 14 L4 9 L9 4 M4 9 H14.5 a5.5 5.5 0 0 1 0 11 H11" />,
  redo: <path d="M15 14 L20 9 L15 4 M20 9 H9.5 a5.5 5.5 0 0 0 0 11 H13" />,
  formatPainter: (
    <>
      <rect x={4} y={3} width={13} height={6} rx={1.5} />
      <path d="M17 6 H20 V11.5 H12 V14" />
      <rect x={10} y={14} width={4} height={7} rx={1} />
    </>
  ),
  bold: <path d="M7 5 H13 a3.5 3.5 0 0 1 0 7 H7 Z M7 12 H14 a3.5 3.5 0 0 1 0 7 H7 Z" />,
  italic: <path d="M10 5 H18 M6 19 H14 M14 5 L10 19" />,
  underline: <path d="M7 4 V11 a5 5 0 0 0 10 0 V4 M5 20 H19" />,
  strikethrough: (
    <path d="M4 12 H20 M16 7 C15.5 5.5 14 4.5 12 4.5 C9.8 4.5 8 5.8 8 7.8 C8 9.6 9.3 10.6 11 11 M13.5 13 C15 13.6 16 14.5 16 16.2 C16 18.3 14.2 19.5 12 19.5 C9.8 19.5 8.3 18.4 7.8 17" />
  ),
  superscript: <path d="M4 9 L11 18 M11 9 L4 18 M15 6.5 a2 2 0 0 1 4 0 c0 1.5 -4 2.5 -4 5 h4" />,
  subscript: <path d="M4 6 L11 15 M11 6 L4 15 M15 15.5 a2 2 0 0 1 4 0 c0 1.5 -4 2.5 -4 5 h4" />,
  code: <path d="M8 7 L3 12 L8 17 M16 7 L21 12 L16 17" />,
  codeBlock: (
    <>
      <rect x={3} y={4} width={18} height={16} rx={2} />
      <path d="M10 9.5 L7.5 12 L10 14.5 M14 9.5 L16.5 12 L14 14.5" />
    </>
  ),
  textColour: <path d="M7.5 14 L12 4 L16.5 14 M9.3 10.5 H14.7 M4 20 H20" />,
  fillColour: (
    <>
      <path d="M5 11 L12 4 L19 11 L13.4 16.6 a2 2 0 0 1 -2.8 0 Z M5 11 H19 M9 2 L11 4" />
      <path d="M20 15 c0 0 -1.5 2 -1.5 3.2 a1.5 1.5 0 0 0 3 0 c0 -1.2 -1.5 -3.2 -1.5 -3.2 Z" />
    </>
  ),
  outlineColour: <path d="M4 20 H20 M14.5 4.5 L17.5 7.5 L9 16 H6 V13 Z" />,
  highlight: <path d="M16 3 L21 8 L13 16 H9 V12 Z M9 16 L7 18 M3 21 H21" />,
  clearHighlight: <path d="M16 3 L21 8 L13 16 H9 V12 Z M3 17 L7 21 M7 17 L3 21" />,
  clearFormatting: <path d="M4 6 V4 H16 V6 M10 4 V20 M8 20 H12 M15 13 L21 19 M21 13 L15 19" />,
  alignLeft: <path d="M4 6 H20 M4 10 H14 M4 14 H20 M4 18 H14" />,
  alignCenter: <path d="M4 6 H20 M7 10 H17 M4 14 H20 M7 18 H17" />,
  alignRight: <path d="M4 6 H20 M10 10 H20 M4 14 H20 M10 18 H20" />,
  alignJustify: <path d="M4 6 H20 M4 10 H20 M4 14 H20 M4 18 H20" />,
  bulletList: <path d="M4.5 6 h0 M4.5 12 h0 M4.5 18 h0 M9 6 H20 M9 12 H20 M9 18 H20" />,
  numberedList: (
    <path d="M4 5 L5.5 4 V9 M4 9 H7 M4 14.5 a1.5 1.5 0 0 1 3 0 c0 1.2 -3 2 -3 3.5 h3 M10 6 H20 M10 12 H20 M10 18 H20" />
  ),
  taskList: <path d="M3.5 4.5 H8.5 V9.5 H3.5 Z M4.5 16.5 L6 18 L8.5 15 M11 7 H20 M11 17 H20" />,
  outdent: <path d="M4 5 H20 M11 10 H20 M11 14 H20 M4 19 H20 M8 9 L5 12 L8 15" />,
  indent: <path d="M4 5 H20 M11 10 H20 M11 14 H20 M4 19 H20 M4 9 L7 12 L4 15" />,
  quote: (
    <path d="M5 7 H10 V12 C10 15 8.5 16.5 6 17.5 M5 7 V12 H10 M14 7 H19 V12 C19 15 17.5 16.5 15 17.5 M14 7 V12 H19" />
  ),
  horizontalRule: <path d="M3 12 H21 M5 6.5 H13 M5 17.5 H16" />,
  pageBreak: <path d="M6 3 V8 H18 V3 M6 21 V16 H18 V21 M3 12 H6 M10.5 12 H13.5 M18 12 H21" />,
  link: (
    <path d="M10 13.5 a4 4 0 0 0 5.7 0.5 l3 -3 a4 4 0 0 0 -5.7 -5.7 l-1.5 1.5 M14 10.5 a4 4 0 0 0 -5.7 -0.5 l-3 3 a4 4 0 0 0 5.7 5.7 l1.5 -1.5" />
  ),
  image: (
    <>
      <rect x={3} y={4} width={18} height={16} rx={2} />
      <path d="M8.5 9.5 h0 M21 16 L16 11 L5 20" />
    </>
  ),
  equation: <path d="M18 6.5 V4 H6 L12 12 L6 20 H18 V17.5" />,
  table: (
    <>
      <rect x={3} y={4} width={18} height={16} rx={2} />
      <path d="M3 9.5 H21 M3 14.5 H21 M9 4 V20 M15 4 V20" />
    </>
  ),
  insertRow: (
    <>
      <rect x={3} y={3} width={18} height={8} rx={1.5} />
      <path d="M12 14 V21 M8.5 17.5 H15.5" />
    </>
  ),
  deleteRow: (
    <>
      <rect x={3} y={3} width={18} height={8} rx={1.5} />
      <path d="M9.5 15 L14.5 20 M14.5 15 L9.5 20" />
    </>
  ),
  insertColumn: (
    <>
      <rect x={3} y={3} width={8} height={18} rx={1.5} />
      <path d="M17.5 8.5 V15.5 M14 12 H21" />
    </>
  ),
  deleteColumn: (
    <>
      <rect x={3} y={3} width={8} height={18} rx={1.5} />
      <path d="M15 9.5 L20 14.5 M20 9.5 L15 14.5" />
    </>
  ),
  mergeCells: (
    <>
      <rect x={3} y={4} width={18} height={16} rx={2} />
      <path d="M12 4 V8 M12 16 V20 M5.5 12 H9.5 M7.5 10 L9.5 12 L7.5 14 M18.5 12 H14.5 M16.5 10 L14.5 12 L16.5 14" />
    </>
  ),
  splitCell: (
    <>
      <rect x={3} y={4} width={18} height={16} rx={2} />
      <path d="M12 4 V20 M8 10 L6 12 L8 14 M16 10 L18 12 L16 14" />
    </>
  ),
  trash: <path d="M4 7 H20 M10 11 V17 M14 11 V17 M6 7 L7 20 H17 L18 7 M9 7 V4 H15 V7" />,
  comment: <path d="M20 15 a2 2 0 0 1 -2 2 H8 L4 21 V6 a2 2 0 0 1 2 -2 H18 a2 2 0 0 1 2 2 Z" />,
  addComment: (
    <path d="M20 15 a2 2 0 0 1 -2 2 H8 L4 21 V6 a2 2 0 0 1 2 -2 H18 a2 2 0 0 1 2 2 Z M12 7.5 V13.5 M9 10.5 H15" />
  ),
  footnote: <path d="M4 8 H12 M4 13 H12 M4 18 H20 M16 5 L18 3.5 V10 M16 10 H20" />,
  trackChanges: <path d="M14 4.5 L17.5 8 L8 17.5 L4 18.5 L5 14.5 Z M15.5 19 H21 M18.25 16.25 V21.75" />,
  check: <path d="M5 12.5 L10 17.5 L19 7" />,
  checkAll: <path d="M2.5 13 L6.5 17 L14 8.5 M10.5 15.5 L12 17 L21.5 7" />,
  close: <path d="M6 6 L18 18 M18 6 L6 18" />,
  closeAll: <path d="M3 7 L10 14 M10 7 L3 14 M14 10 L21 17 M21 10 L14 17" />,
  find: <path d="M17.5 17.5 L21 21 M11 17.5 a6.5 6.5 0 1 0 0 -13 a6.5 6.5 0 0 0 0 13 Z" />,
  page: <path d="M14 3 H7 a2 2 0 0 0 -2 2 V19 a2 2 0 0 0 2 2 H17 a2 2 0 0 0 2 -2 V8 Z M14 3 V8 H19" />,
  chevronUp: <path d="M6 15 L12 9 L18 15" />,
  chevronDown: <path d="M6 9 L12 15 L18 9" />,
  chevronRight: <path d="M9 6 L15 12 L9 18" />,
  arrowUp: <path d="M12 19 V5 M6 11 L12 5 L18 11" />,
  arrowDown: <path d="M12 5 V19 M6 13 L12 19 L18 13" />,
  expandVertical: <path d="M12 4 V20 M8 8 L12 4 L16 8 M8 16 L12 20 L16 16" />,
  expandHorizontal: <path d="M4 12 H20 M8 8 L4 12 L8 16 M16 8 L20 12 L16 16" />,
  plus: <path d="M12 5 V19 M5 12 H19" />,
  minus: <path d="M5 12 H19" />,
  wrapText: <path d="M4 6 H20 M4 12 H17 a3 3 0 0 1 0 6 H13 M15 16 L13 18 L15 20 M4 18 H9" />,
  sortAscending: <path d="M7 4 V20 M3.5 16.5 L7 20 L10.5 16.5 M13 6 H15.5 M13 12 H18.5 M13 18 H21" />,
  sortDescending: <path d="M7 4 V20 M3.5 16.5 L7 20 L10.5 16.5 M13 6 H21 M13 12 H18.5 M13 18 H15.5" />,
  filter: <path d="M3 5 H21 L14 13 V19 L10 21 V13 Z" />,
  freeze: (
    <>
      <rect x={3} y={3} width={18} height={18} rx={2} />
      <path d="M3 9 H21 M9 3 V21" />
    </>
  ),
  conditionalFormat: (
    <>
      <circle cx={12} cy={12} r={9} />
      <path d="M12 3 a9 9 0 0 0 0 18 Z" fill="currentColor" />
    </>
  ),
  validation: (
    <>
      <rect x={3} y={3} width={18} height={18} rx={2} />
      <path d="M8 12 L11 15 L16 9" />
    </>
  ),
  chart: <path d="M4 4 V20 H20 M8.5 16 V11 M12.5 16 V7 M16.5 16 V12" />,
  pivotTable: (
    <>
      <rect x={3} y={3} width={18} height={18} rx={2} />
      <path d="M3 8.5 H21 M8.5 3 V21 M12.5 13 H15 a2 2 0 0 1 2 2 V17.5 M15.5 16 L17 17.5 L18.5 16" />
    </>
  ),
  name: <path d="M3 12 V4 a1 1 0 0 1 1 -1 H12 L21 12 L12 21 Z M7.5 7.5 h0" />,
  eraser: <path d="M9 20 L4.5 15.5 a1.5 1.5 0 0 1 0 -2.1 L13.4 4.5 a1.5 1.5 0 0 1 2.1 0 L20 9 a1.5 1.5 0 0 1 0 2.1 L11 20 Z M9 20 H20 M8 10 L14.5 16.5" />,
  borders: borders('top', 'bottom', 'left', 'right', 'middleRow', 'middleColumn'),
  borderAll: borders('top', 'bottom', 'left', 'right', 'middleRow', 'middleColumn'),
  borderOutline: borders('top', 'bottom', 'left', 'right'),
  borderInside: borders('middleRow', 'middleColumn'),
  borderTop: borders('top'),
  borderBottom: borders('bottom'),
  borderLeft: borders('left'),
  borderRight: borders('right'),
  borderNone: borders(),
  copy: (
    <>
      <rect x={8} y={8} width={13} height={13} rx={2} />
      <path d="M16 8 V5 a2 2 0 0 0 -2 -2 H5 a2 2 0 0 0 -2 2 V14 a2 2 0 0 0 2 2 H8" />
    </>
  ),
  duplicate: (
    <>
      <rect x={8} y={8} width={13} height={13} rx={2} />
      <path d="M16 8 V5 a2 2 0 0 0 -2 -2 H5 a2 2 0 0 0 -2 2 V14 a2 2 0 0 0 2 2 H8 M14.5 11.5 V17.5 M11.5 14.5 H17.5" />
    </>
  ),
  // Two slides, the front one with a plus: Duplicate slide, told apart from Duplicate (a shape).
  duplicateSlide: (
    <>
      <rect x={7} y={9} width={14} height={10} rx={1.5} />
      <path d="M3 13 V5.5 a1.5 1.5 0 0 1 1.5 -1.5 H15.5 a1.5 1.5 0 0 1 1.5 1.5 V9 M14 11.5 V16.5 M11.5 14 H16.5" />
    </>
  ),
  cut: (
    <>
      <circle cx={6} cy={6.5} r={3} />
      <circle cx={6} cy={17.5} r={3} />
      <path d="M8.5 8.3 L20 18 M8.5 15.7 L20 6" />
    </>
  ),
  paste: (
    <>
      <rect x={8} y={2.5} width={8} height={4} rx={1} />
      <path d="M16 4.5 H18 a2 2 0 0 1 2 2 V19 a2 2 0 0 1 -2 2 H6 a2 2 0 0 1 -2 -2 V6.5 a2 2 0 0 1 2 -2 H8" />
    </>
  ),
  hidden: (
    <path d="M3 3 L21 21 M10.6 5.1 C11 5 11.5 5 12 5 C16 5 19.5 7.7 21.5 12 C20.9 13.3 20.2 14.4 19.3 15.4 M14.1 14.2 a3 3 0 0 1 -4.3 -4.3 M6.6 6.6 C4.9 7.8 3.5 9.7 2.5 12 C4.5 16.3 8 19 12 19 C13.9 19 15.7 18.4 17.2 17.3" />
  ),
  textBox: <path d="M5 7 V4 H19 V7 M12 4 V20 M9 20 H15" />,
  rectangle: <rect x={3} y={6} width={18} height={12} rx={1.5} />,
  ellipse: <ellipse cx={12} cy={12} rx={9} ry={7} />,
  shapes: (
    <>
      <path d="M7.5 3 L12 10.5 H3 Z" />
      <circle cx={17} cy={7} r={3.5} />
      <rect x={4} y={14} width={7} height={7} rx={1} />
      <path d="M14.5 16 L17.5 19 L20.5 16" />
    </>
  ),
  bringForward: <path d="M12 3 V13 M8 7 L12 3 L16 7 M4 15.5 L12 19.5 L20 15.5" />,
  sendBackward: <path d="M12 3 V13 M8 9 L12 13 L16 9 M4 17 L12 21 L20 17" />,
  rotate: <path d="M19.8 8.5 A8.5 8.5 0 1 0 20.5 13 M20 3.5 V8.5 H15" />,
  effects: <path d="M11 4 L12.8 9.2 L18 11 L12.8 12.8 L11 18 L9.2 12.8 L4 11 L9.2 9.2 Z M19 3 V7 M17 5 H21" />,
  play: <path d="M7 4.5 V19.5 L19 12 Z" />,
  playFromStart: <path d="M6 5 V19 M18 5 V19 L9 12 Z" />,
} satisfies Record<string, ReactNode>;

/** The name of each icon of the editors. */
export type IconName = keyof typeof PATHS;

/** Every icon name, for tests and previews. */
export const ICON_NAMES = Object.keys(PATHS) as IconName[];

/** The icon called `name`, in the colour of the text around it. It is decoration: the button
 * that shows it carries the name a screen reader reads. */
export function Icon({ name }: Readonly<{ name: IconName }>) {
  return (
    <svg
      className="rely-icon"
      data-icon={name}
      viewBox="0 0 24 24"
      width={16}
      height={16}
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {PATHS[name]}
    </svg>
  );
}
