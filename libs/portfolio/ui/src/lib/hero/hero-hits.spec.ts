import { describe, expect, it } from 'vitest';
import type { Bounds } from './hero-dots';
import {
  anyHit,
  coversAt,
  firstHit,
  hitOwners,
  lineHits,
  seekHit,
  sparkHits,
  sparkWindow,
  type HitTest,
  type Line,
} from './hero-hits';

// A horizontal line through (10..14, 5): the head runs 0-1000 ms, the tail 1000-2000 ms
const line: Line = { from: { x: 10, y: 5 }, to: { x: 14, y: 5 }, startMs: 0, durationMs: 1000 };

const linesOfOther = (...lines: Line[]): HitTest => lineHits(new Map([['other', lines]]));

describe('hero hits', () => {
  it('sees a cell of a line from the pass of the head until the pass of the tail', () => {
    const middle = { x: 12, y: 5 };

    expect(coversAt(line, middle, 500)).toBe(false);
    expect(coversAt(line, middle, 700)).toBe(true);
    expect(coversAt(line, middle, 1300)).toBe(true);
    expect(coversAt(line, middle, 1500)).toBe(false);
    expect(coversAt(line, { x: 12, y: 6 }, 1000)).toBe(false);
    expect(coversAt(line, { x: 15, y: 5 }, 1000)).toBe(false);
  });

  it('stops a crossing hop on the line while the line is visible', () => {
    const down = [
      { x: 12, y: 3 },
      { x: 12, y: 7 },
    ] as const;

    // The hop is cut at (12, 5), so the head arrives there at its end, at 1300 ms
    expect(firstHit(...down, 1300, linesOfOther(line))).toEqual({ x: 12, y: 5 });
    // At 3500 ms the tail has left the line
    expect(firstHit(...down, 3500, linesOfOther(line))).toBeUndefined();
    expect(firstHit(...down, 1300, linesOfOther())).toBeUndefined();
  });

  it('stops a head-on hop on the first visible cell, never on its own start', () => {
    // Walks back along the row from (16, 5); at the end of the hop, 1400 ms, (14, 5) is visible
    expect(firstHit({ x: 16, y: 5 }, { x: 12, y: 5 }, 1400, linesOfOther(line))).toEqual({
      x: 14,
      y: 5,
    });
    expect(firstHit({ x: 12, y: 5 }, { x: 12, y: 8 }, 2300, linesOfOther(line))).toBeUndefined();
  });

  it('never hits the lines of the walker itself', () => {
    const lines = new Map([['self', [line]]]);
    const cell = { x: 12, y: 5 };

    expect(lineHits(lines, 'self')(cell, 1000)).toBe(false);
    expect(lineHits(lines, 'other')(cell, 1000)).toBe(true);
  });

  it('lists every other walker whose visible line covers the cell', () => {
    const column: Line = {
      from: { x: 12, y: 3 },
      to: { x: 12, y: 7 },
      startMs: 0,
      durationMs: 1000,
    };
    const lines = new Map([
      ['row', [line]],
      ['column', [column]],
      ['self', [line]],
      ['away', [{ ...line, startMs: 5000 }]],
    ]);

    expect(hitOwners(lines, { x: 12, y: 5 }, 1000, 'self')).toEqual(['row', 'column']);
  });

  it('finds the bright middle of the current cycle of a twinkling dot', () => {
    // 4 s cycle, a quarter done at 10 s: the cycle runs 9-13 s, bright 10.2-11.8 s
    expect(sparkWindow(0.25, 4000, 10_000)).toEqual({ fromMs: 10_200, toMs: 11_800 });
  });

  it('stops a hop on a dot that shines when the head arrives', () => {
    const sparks = sparkHits([{ cell: { x: 4, y: 2 }, fromMs: 900, toMs: 1500 }]);
    const right = [
      { x: 2, y: 2 },
      { x: 6, y: 2 },
    ] as const;

    // The head arrives at the end of the hop: at 1500 ms the dot shines, at 500 ms not yet
    expect(firstHit(...right, 1500, sparks)).toEqual({ x: 4, y: 2 });
    expect(firstHit(...right, 500, sparks)).toBeUndefined();
    expect(firstHit({ x: 4, y: 2 }, { x: 4, y: 5 }, 1500, sparks)).toBeUndefined();
  });

  it('hits where any of the joined tests hits', () => {
    const never: HitTest = () => false;
    const sparks = sparkHits([{ cell: { x: 4, y: 2 }, fromMs: 0, toMs: 2000 }]);

    expect(anyHit(never, sparks)({ x: 4, y: 2 }, 1000)).toBe(true);
    expect(anyHit(never, linesOfOther(line))({ x: 12, y: 5 }, 1000)).toBe(true);
    expect(anyHit(never, sparks)({ x: 5, y: 2 }, 1000)).toBe(false);
    expect(anyHit()({ x: 4, y: 2 }, 1000)).toBe(false);
  });

  it('turns toward a hit within reach, but never back and never out of bounds', () => {
    const hits = linesOfOther(line);
    const bounds: Bounds = { cx: 12, cy: 5, rx: 10, ry: 10 };

    // (12, 3) reaches the line 2 cells down
    expect(seekHit({ x: 12, y: 3 }, undefined, bounds, 1300, hits, () => 0)).toEqual({
      x: 12,
      y: 5,
    });
    // Coming down from above, the way back up is never taken; down is still free
    expect(seekHit({ x: 12, y: 3 }, { x: 0, y: 2 }, bounds, 1300, hits, () => 0.9)).toEqual({
      x: 12,
      y: 5,
    });
    expect(seekHit({ x: 12, y: 3 }, { x: 0, y: -2 }, bounds, 1300, hits, () => 0)).toBe(undefined);
    const narrow: Bounds = { cx: 12, cy: 2, rx: 3, ry: 1.5 };
    expect(seekHit({ x: 12, y: 3 }, undefined, narrow, 1300, hits, () => 0)).toBe(undefined);
  });
});
