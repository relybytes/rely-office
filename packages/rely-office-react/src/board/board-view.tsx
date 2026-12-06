// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// A board drawn as SVG, the way the renderer draws it to PDF: the same palette, outlines and
// arrows, and every line of text where the core's shared geometry laid it out.

import { memo, type ReactElement } from 'react';
import type { BoardConnector, BoardObject, BoardPoint, BoardTextLayout } from '../model.js';
import { layoutBoardText } from '../runtime/boards.js';
import {
  BOARD_PALETTE,
  CONNECTOR_LABEL_FONT_SIZE,
  FRAME_FILL_OPACITY,
  FRAME_OUTLINE,
  FRAME_TITLE_FONT_SIZE,
  FRAME_TITLE_GAP,
  INK,
  LINE_HEIGHT,
  SANS_ASCENT,
  SANS_DESCENT,
  rotationOf,
  routeMiddle,
} from './board-model.js';

const layouts = new WeakMap<BoardObject, BoardTextLayout | null>();

/** The text of a note, shape or text object as the shared geometry lays it out, cached per object. */
export function textLayout(object: BoardObject): BoardTextLayout | null {
  if (layouts.has(object)) return layouts.get(object)!;
  let layout: BoardTextLayout | null = null;
  try {
    layout = layoutBoardText(object);
  } catch {
    layout = null;
  }
  layouts.set(object, layout);
  return layout;
}

const TEXT_STYLE = { fontKerning: 'none', fontVariantLigatures: 'none', whiteSpace: 'pre' } as const;

function Lines({ layout, fill }: Readonly<{ layout: BoardTextLayout; fill: string }>): ReactElement {
  return (
    <g
      fontFamily={layout.cssFontFamily}
      fontSize={layout.fontSize}
      fontWeight={layout.bold ? 700 : 400}
      fontStyle={layout.italic ? 'italic' : 'normal'}
      fill={fill}
      style={TEXT_STYLE}
    >
      {layout.lines.map((line, index) =>
        line.text.trim() === '' ? null : (
          // eslint-disable-next-line react/no-array-index-key -- lines have no identity of their own
          <text key={index} x={line.x} y={line.baseline}>
            {line.text}
          </text>
        ),
      )}
    </g>
  );
}

function dash(style: string | undefined, width: number): string | undefined {
  if (style === 'dashed') return `${width * 3} ${width * 2}`;
  if (style === 'dotted') return `0 ${width * 2}`;
  return undefined;
}

function pathOf(connector: BoardConnector): string {
  const points = connector.points ?? [];
  if (points.length === 0) return '';
  const [first, ...rest] = points;
  if (connector.route === 'curved' && points.length === 4) {
    const [, a, b, end] = points as [BoardPoint, BoardPoint, BoardPoint, BoardPoint];
    return `M${first![0]} ${first![1]}C${a[0]} ${a[1]} ${b[0]} ${b[1]} ${end[0]} ${end[1]}`;
  }
  return `M${first![0]} ${first![1]}${rest.map((point) => `L${point[0]} ${point[1]}`).join('')}`;
}

function arrow(from: BoardPoint, tip: BoardPoint, width: number): string | null {
  const dx = tip[0] - from[0];
  const dy = tip[1] - from[1];
  const length = Math.hypot(dx, dy);
  if (length === 0) return null;
  const [ux, uy] = [dx / length, dy / length];
  const size = 8 + 2 * width;
  const back: BoardPoint = [tip[0] - ux * size, tip[1] - uy * size];
  const half = size / 2;
  return `${tip[0]},${tip[1]} ${back[0] - uy * half},${back[1] + ux * half} ${back[0] + uy * half},${back[1] - ux * half}`;
}

/** A single line of sans text at `size`, its box's top at `top`: what the editor sets itself. */
function baselineOf(top: number, size: number): number {
  const content = (SANS_ASCENT + SANS_DESCENT) * size;
  return top + (size * LINE_HEIGHT - content) / 2 + SANS_ASCENT * size;
}

function ConnectorView({ connector }: Readonly<{ connector: BoardConnector }>): ReactElement | null {
  const points = connector.points ?? [];
  if (points.length < 2) return null;
  const stroke = connector.stroke ?? {};
  const width = stroke.width ?? 2;
  const color = BOARD_PALETTE[stroke.color ?? 'black'].hex;
  const end = connector.endMarker ?? 'arrow';
  const start = connector.startMarker ?? 'none';
  const tipEnd = end === 'arrow' ? arrow(points[points.length - 2]!, points[points.length - 1]!, width) : null;
  const tipStart = start === 'arrow' ? arrow(points[1]!, points[0]!, width) : null;
  const middle = connector.label?.trim() ? routeMiddle(connector) : null;
  const lines = connector.label?.split('\n') ?? [];
  const height = lines.length * CONNECTOR_LABEL_FONT_SIZE * LINE_HEIGHT;
  const longest = Math.max(...lines.map((line) => line.length), 0) * CONNECTOR_LABEL_FONT_SIZE * 0.55;
  return (
    <g>
      <path
        d={pathOf(connector)}
        fill="none"
        stroke={color}
        strokeWidth={width}
        strokeDasharray={dash(stroke.style, width)}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {tipEnd && <polygon points={tipEnd} fill={color} />}
      {tipStart && <polygon points={tipStart} fill={color} />}
      {middle && (
        <g>
          <rect x={middle[0] - longest / 2 - 4} y={middle[1] - height / 2} width={longest + 8} height={height} fill="#FFFFFF" />
          <g fontFamily="'Liberation Sans', Arial, sans-serif" fontSize={CONNECTOR_LABEL_FONT_SIZE} fill={INK} textAnchor="middle" style={TEXT_STYLE}>
            {lines.map((line, index) => (
              // eslint-disable-next-line react/no-array-index-key -- lines have no identity of their own
              <text key={index} x={middle[0]} y={baselineOf(middle[1] - height / 2 + index * CONNECTOR_LABEL_FONT_SIZE * LINE_HEIGHT, CONNECTOR_LABEL_FONT_SIZE)}>
                {line}
              </text>
            ))}
          </g>
        </g>
      )}
    </g>
  );
}

function shapeOutline(object: Extract<BoardObject, { type: 'shape' }>): ReactElement {
  const { width, height } = object;
  const stroke = object.stroke ?? {};
  const strokeWidth = stroke.width ?? 2;
  const props = {
    fill: object.fill && object.fill !== 'none' ? BOARD_PALETTE[object.fill].hex : 'none',
    stroke: BOARD_PALETTE[stroke.color ?? 'black'].hex,
    strokeWidth,
    strokeDasharray: dash(stroke.style, strokeWidth),
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  switch (object.geometry ?? 'rectangle') {
    case 'roundedRectangle': {
      const radius = Math.min(Math.min(width, height) * 0.15, 24);
      return <rect width={width} height={height} rx={radius} {...props} />;
    }
    case 'ellipse':
      return <ellipse cx={width / 2} cy={height / 2} rx={width / 2} ry={height / 2} {...props} />;
    case 'diamond':
      return <polygon points={`${width / 2},0 ${width},${height / 2} ${width / 2},${height} 0,${height / 2}`} {...props} />;
    case 'triangle':
      return <polygon points={`${width / 2},0 ${width},${height} 0,${height}`} {...props} />;
    default:
      return <rect width={width} height={height} {...props} />;
  }
}

export interface BoardObjectViewProps {
  object: BoardObject;
  /** A `blob:` address of an image object's bytes. */
  imageUrl?: string;
  /** The object's text is being typed in a box over it: it is not drawn. */
  editing?: boolean;
  /** The totals of the last ended vote, drawn on a note as a number. */
  votes?: number;
}

/** One object of a board, in board units. */
export const BoardObjectView = memo(function BoardObjectView({ object, imageUrl, editing, votes }: Readonly<BoardObjectViewProps>): ReactElement | null {
  switch (object.type) {
    case 'connector':
      return <ConnectorView connector={object} />;
    case 'ink': {
      const color = BOARD_PALETTE[object.color ?? 'black'].hex;
      const width = object.strokeWidth ?? 3;
      if (object.points.length === 1) {
        return <circle cx={object.points[0]![0]} cy={object.points[0]![1]} r={width / 2} fill={color} />;
      }
      return (
        <polyline
          points={object.points.map((point) => `${point[0]},${point[1]}`).join(' ')}
          fill="none"
          stroke={color}
          strokeWidth={width}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    }
    case 'frame': {
      const title = object.title?.replace(/\n/g, ' ') ?? '';
      const titleTop = object.y - FRAME_TITLE_GAP - FRAME_TITLE_FONT_SIZE * LINE_HEIGHT;
      return (
        <g>
          <rect
            x={object.x}
            y={object.y}
            width={object.width}
            height={object.height}
            rx={4}
            fill={object.fill && object.fill !== 'none' ? BOARD_PALETTE[object.fill].hex : '#FFFFFF'}
            fillOpacity={object.fill && object.fill !== 'none' ? FRAME_FILL_OPACITY : 1}
            stroke={FRAME_OUTLINE}
            strokeWidth={1}
          />
          {title.trim() && !editing && (
            <text
              x={object.x}
              y={baselineOf(titleTop, FRAME_TITLE_FONT_SIZE)}
              fontFamily="'Liberation Sans', Arial, sans-serif"
              fontSize={FRAME_TITLE_FONT_SIZE}
              fontWeight={700}
              fill={INK}
              style={TEXT_STYLE}
            >
              {title}
            </text>
          )}
        </g>
      );
    }
    default:
      break;
  }
  const rotation = rotationOf(object);
  const transform = `translate(${object.x} ${object.y})${rotation ? ` rotate(${rotation} ${object.width / 2} ${object.height / 2})` : ''}`;
  const layout = editing ? null : textLayout(object);
  let body: ReactElement;
  let textFill = INK;
  switch (object.type) {
    case 'note': {
      const palette = BOARD_PALETTE[object.color ?? 'yellow'];
      textFill = palette.text;
      body = <rect width={object.width} height={object.height} rx={2} fill={palette.hex} />;
      break;
    }
    case 'shape':
      textFill = object.fill && object.fill !== 'none' ? BOARD_PALETTE[object.fill].text : INK;
      body = shapeOutline(object);
      break;
    case 'text':
      textFill = BOARD_PALETTE[object.color ?? 'black'].hex;
      body = <rect width={object.width} height={object.height} fill="transparent" />;
      break;
    case 'image':
      body = imageUrl ? (
        <image href={imageUrl} width={object.width} height={object.height} preserveAspectRatio="none">
          <title>{object.altText ?? ''}</title>
        </image>
      ) : (
        <rect width={object.width} height={object.height} fill="#F0F0F0" stroke={FRAME_OUTLINE} />
      );
      break;
    default:
      return null;
  }
  return (
    <g transform={transform}>
      {body}
      {layout && <Lines layout={layout} fill={textFill} />}
      {votes !== undefined && votes > 0 && (
        <g transform={`translate(${object.width - 14} -10)`}>
          <circle r={14} fill="#1F2328" />
          <text textAnchor="middle" y={5} fontSize={14} fontWeight={700} fill="#FFFFFF" fontFamily="'Liberation Sans', Arial, sans-serif">
            {votes}
          </text>
        </g>
      )}
    </g>
  );
});
