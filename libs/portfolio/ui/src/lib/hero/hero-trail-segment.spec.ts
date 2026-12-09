import { describe, expect, it } from 'vitest';
import { trailSegment } from './hero-trail-segment';

describe('trailSegment', () => {
  const GAP = 22;

  it.each([
    { name: 'right', to: { x: 8, y: 4 }, origin: 'left center', axis: 'X', shift: 66, x: 120.5 },
    { name: 'left', to: { x: 2, y: 4 }, origin: 'right center', axis: 'X', shift: -66, x: 54.5 },
  ])('covers a horizontal jump to the $name with round ends', ({ to, origin, axis, shift, x }) => {
    const segment = trailSegment({ x: 5, y: 4 }, to, GAP);

    expect(segment).toEqual({ x, y: 98.5, width: 67, height: 1, origin, axis, shift });
  });

  it.each([
    { name: 'down', to: { x: 5, y: 6 }, origin: 'center top', shift: 44, y: 98.5 },
    { name: 'up', to: { x: 5, y: 2 }, origin: 'center bottom', shift: -44, y: 54.5 },
  ])('covers a vertical jump $name with round ends', ({ to, origin, shift, y }) => {
    const segment = trailSegment({ x: 5, y: 4 }, to, GAP);

    expect(segment).toEqual({ x: 120.5, y, width: 1, height: 45, origin, axis: 'Y', shift });
  });
});
