// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// The whiteboard's icons: line drawings on a 24 unit grid, bundled as inline SVG so they look the
// same on every system, whatever fonts it has (Unicode symbols and emoji did not).

import type { ReactNode } from 'react';

/** The name of each icon of the whiteboard. */
export type BoardIconName =
  | 'select'
  | 'hand'
  | 'note'
  | 'text'
  | 'connector'
  | 'pen'
  | 'eraser'
  | 'image'
  | 'frame'
  | 'plus'
  | 'minus'
  | 'undo'
  | 'redo'
  | 'help'
  | 'trash'
  | 'duplicate'
  | 'front'
  | 'back'
  | 'forward'
  | 'backward'
  | 'alignLeft'
  | 'alignCenter'
  | 'alignRight'
  | 'alignTop'
  | 'alignMiddle'
  | 'alignBottom'
  | 'distributeHorizontal'
  | 'distributeVertical'
  | 'textLeft'
  | 'textCenter'
  | 'textRight'
  | 'caret'
  | 'magnet'
  | 'grid'
  | 'link'
  | 'close'
  | 'fit';

const PATHS: Record<BoardIconName, ReactNode> = {
  select: <path d="M5 3 L5 19 L9.5 14.5 L12.5 21 L15 20 L12 13.5 L18 13.5 Z" />,
  hand: (
    <>
      <path d="M8 13 V5.5 a1.5 1.5 0 0 1 3 0 V11" />
      <path d="M11 10.5 V4 a1.5 1.5 0 0 1 3 0 V11" />
      <path d="M14 10.5 V5.5 a1.5 1.5 0 0 1 3 0 V12" />
      <path d="M17 9.5 a1.5 1.5 0 0 1 3 0 V14 a7 7 0 0 1 -7 7 h-1 a7 7 0 0 1 -5.6 -2.8 L3.6 14.6 a1.6 1.6 0 0 1 2.6 -1.9 L8 15" />
    </>
  ),
  note: (
    <>
      <path d="M4 4 H20 V14 L14 20 H4 Z" />
      <path d="M14 20 V14 H20" />
    </>
  ),
  text: (
    <>
      <path d="M5 6 V4 H19 V6" />
      <path d="M12 4 V20" />
      <path d="M9 20 H15" />
    </>
  ),
  connector: (
    <>
      <path d="M5 19 L19 5" />
      <path d="M11 5 H19 V13" />
    </>
  ),
  pen: (
    <>
      <path d="M16.5 3.5 a2.1 2.1 0 0 1 3 3 L7 19 L3 20 L4 16 Z" />
      <path d="M14.5 5.5 L18.5 9.5" />
    </>
  ),
  eraser: (
    <>
      <path d="M7 21 L3.5 17.5 a2 2 0 0 1 0 -2.8 L13.7 4.5 a2 2 0 0 1 2.8 0 L20.5 8.5 a2 2 0 0 1 0 2.8 L11 21 Z" />
      <path d="M9 11 L15 17" />
      <path d="M11 21 H21" />
    </>
  ),
  image: (
    <>
      <rect x={3} y={4} width={18} height={16} rx={2} />
      <circle cx={9} cy={10} r={2} />
      <path d="M21 16 L16 11 L6 20" />
    </>
  ),
  frame: (
    <>
      <path d="M7 3 V21" />
      <path d="M17 3 V21" />
      <path d="M3 7 H21" />
      <path d="M3 17 H21" />
    </>
  ),
  plus: (
    <>
      <path d="M12 5 V19" />
      <path d="M5 12 H19" />
    </>
  ),
  minus: <path d="M5 12 H19" />,
  undo: (
    <>
      <path d="M9 14 L4 9 L9 4" />
      <path d="M4 9 H14 a6 6 0 0 1 0 12 H11" />
    </>
  ),
  redo: (
    <>
      <path d="M15 14 L20 9 L15 4" />
      <path d="M20 9 H10 a6 6 0 0 0 0 12 H13" />
    </>
  ),
  help: (
    <>
      <circle cx={12} cy={12} r={9} />
      <path d="M9.5 9.5 a2.5 2.5 0 0 1 4.9 0.8 c0 1.7 -2.4 2.2 -2.4 3.7" />
      <path d="M12 17 h0.01" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7 H20" />
      <path d="M9 7 V4 H15 V7" />
      <path d="M6 7 L7 20 H17 L18 7" />
      <path d="M10 11 V16" />
      <path d="M14 11 V16" />
    </>
  ),
  duplicate: (
    <>
      <rect x={8} y={8} width={13} height={13} rx={2} />
      <path d="M16 8 V5 a2 2 0 0 0 -2 -2 H5 a2 2 0 0 0 -2 2 V14 a2 2 0 0 0 2 2 H8" />
    </>
  ),
  front: (
    <>
      <rect x={8} y={8} width={12} height={12} rx={1.5} fill="currentColor" fillOpacity={0.25} />
      <path d="M4 15 V5 a1 1 0 0 1 1 -1 H15" />
    </>
  ),
  back: (
    <>
      <rect x={4} y={4} width={12} height={12} rx={1.5} fill="currentColor" fillOpacity={0.25} />
      <path d="M20 9 V19 a1 1 0 0 1 -1 1 H9" />
    </>
  ),
  forward: (
    <>
      <path d="M12 19 V5" />
      <path d="M6 11 L12 5 L18 11" />
    </>
  ),
  backward: (
    <>
      <path d="M12 5 V19" />
      <path d="M6 13 L12 19 L18 13" />
    </>
  ),
  alignLeft: (
    <>
      <path d="M4 3 V21" />
      <rect x={7} y={6} width={12} height={4} rx={1} />
      <rect x={7} y={14} width={7} height={4} rx={1} />
    </>
  ),
  alignCenter: (
    <>
      <path d="M12 3 V21" />
      <rect x={5} y={6} width={14} height={4} rx={1} />
      <rect x={8} y={14} width={8} height={4} rx={1} />
    </>
  ),
  alignRight: (
    <>
      <path d="M20 3 V21" />
      <rect x={5} y={6} width={12} height={4} rx={1} />
      <rect x={10} y={14} width={7} height={4} rx={1} />
    </>
  ),
  alignTop: (
    <>
      <path d="M3 4 H21" />
      <rect x={6} y={7} width={4} height={12} rx={1} />
      <rect x={14} y={7} width={4} height={7} rx={1} />
    </>
  ),
  alignMiddle: (
    <>
      <path d="M3 12 H21" />
      <rect x={6} y={5} width={4} height={14} rx={1} />
      <rect x={14} y={8} width={4} height={8} rx={1} />
    </>
  ),
  alignBottom: (
    <>
      <path d="M3 20 H21" />
      <rect x={6} y={5} width={4} height={12} rx={1} />
      <rect x={14} y={10} width={4} height={7} rx={1} />
    </>
  ),
  distributeHorizontal: (
    <>
      <path d="M3 3 V21" />
      <path d="M21 3 V21" />
      <rect x={9} y={7} width={6} height={10} rx={1} />
    </>
  ),
  distributeVertical: (
    <>
      <path d="M3 3 H21" />
      <path d="M3 21 H21" />
      <rect x={7} y={9} width={10} height={6} rx={1} />
    </>
  ),
  textLeft: (
    <>
      <path d="M4 6 H20" />
      <path d="M4 12 H14" />
      <path d="M4 18 H17" />
    </>
  ),
  textCenter: (
    <>
      <path d="M4 6 H20" />
      <path d="M7 12 H17" />
      <path d="M5 18 H19" />
    </>
  ),
  textRight: (
    <>
      <path d="M4 6 H20" />
      <path d="M10 12 H20" />
      <path d="M7 18 H20" />
    </>
  ),
  caret: <path d="M7 10 L12 15 L17 10" />,
  magnet: (
    <>
      <path d="M6 3 V12 a6 6 0 0 0 12 0 V3" />
      <path d="M6 7 H10" />
      <path d="M14 7 H18" />
      <path d="M10 3 V12 a2 2 0 0 0 4 0 V3" />
    </>
  ),
  grid: (
    <>
      <rect x={3} y={3} width={18} height={18} rx={2} />
      <path d="M9 3 V21" />
      <path d="M15 3 V21" />
      <path d="M3 9 H21" />
      <path d="M3 15 H21" />
    </>
  ),
  link: (
    <>
      <path d="M10 14 a4 4 0 0 0 5.7 0 l3 -3 a4 4 0 0 0 -5.7 -5.7 l-1 1" />
      <path d="M14 10 a4 4 0 0 0 -5.7 0 l-3 3 a4 4 0 0 0 5.7 5.7 l1 -1" />
    </>
  ),
  close: (
    <>
      <path d="M6 6 L18 18" />
      <path d="M18 6 L6 18" />
    </>
  ),
  fit: (
    <>
      <path d="M4 9 V4 H9" />
      <path d="M15 4 H20 V9" />
      <path d="M20 15 V20 H15" />
      <path d="M9 20 H4 V15" />
    </>
  ),
};

/** The icon called `name`, `size` pixels square, in the colour of the text around it. */
export function BoardIcon({ name, size = 16 }: Readonly<{ name: BoardIconName; size?: number }>) {
  return (
    <svg
      className="rely-board-icon"
      data-icon={name}
      viewBox="0 0 24 24"
      width={size}
      height={size}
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
