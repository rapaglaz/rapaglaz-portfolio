import type { Cell } from './hero-dots';

const TRAIL_WIDTH_PX = 1;

// Placement of a trail span and the values its animations need, all in pixels
export type TrailSegment = {
  x: number;
  y: number;
  width: number;
  height: number;
  origin: string;
  axis: 'X' | 'Y';
  shift: number;
};

/*
 * Walkers jump only along rows and columns, so every segment is a straight span. It covers both
 * dot centers plus half the line width at each end, like the round cap of a stroke. The head grows
 * from the start end; the tail moves by `shift` to the target while it shrinks.
 */
export function trailSegment(from: Cell, to: Cell, gapPx: number): TrailSegment {
  const horizontal = from.y === to.y;
  const cells = horizontal ? to.x - from.x : to.y - from.y;
  const length = Math.abs(cells) * gapPx;
  const forward = cells > 0;
  const half = TRAIL_WIDTH_PX / 2;
  let origin: string;
  if (horizontal) {
    origin = forward ? 'left center' : 'right center';
  } else {
    origin = forward ? 'center top' : 'center bottom';
  }
  return {
    x: (Math.min(from.x, to.x) + 0.5) * gapPx - half,
    y: (Math.min(from.y, to.y) + 0.5) * gapPx - half,
    width: horizontal ? length + TRAIL_WIDTH_PX : TRAIL_WIDTH_PX,
    height: horizontal ? TRAIL_WIDTH_PX : length + TRAIL_WIDTH_PX,
    origin,
    axis: horizontal ? 'X' : 'Y',
    shift: forward ? length : -length,
  };
}
