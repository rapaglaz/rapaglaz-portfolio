import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_GAIT } from './hero-dots';
import { lineHits, type Line } from './hero-hits';
import { planHop, type WalkerState, type World } from './hero-plan';

// A horizontal line through (10..14, 5): the head runs 0-1000 ms, the tail 1000-2000 ms
const line: Line = { from: { x: 10, y: 5 }, to: { x: 14, y: 5 }, startMs: 0, durationMs: 1000 };

const walker = (state: Partial<WalkerState>): WalkerState => ({
  cell: { x: 12, y: 3 },
  generation: 0,
  duration: 1000,
  gait: DEFAULT_GAIT,
  ...state,
});

const world = (state: Partial<World>): World => ({
  nowMs: 300,
  bounds: { cx: 12, cy: 5, rx: 10, ry: 10 },
  canSplit: true,
  splitChance: 1,
  hits: () => lineHits(new Map([['other', [line]]])),
  ...state,
});

function draws(...values: number[]): () => number {
  return () => {
    const value = values.shift();
    if (value === undefined) {
      throw new Error('No random draw expected');
    }
    return value;
  };
}

describe('planHop', () => {
  it('takes the given next cell and looks for no hit when the walker cannot split', () => {
    const hits = vi.fn();
    const next = { x: 12, y: 7 };

    expect(planHop(walker({ next, generation: 1 }), world({ hits }), draws())).toEqual({
      target: next,
      hit: false,
    });
    expect(planHop(walker({ next }), world({ hits, canSplit: false }), draws())).toEqual({
      target: next,
      hit: false,
    });
    expect(planHop(walker({ next }), world({ hits, splitChance: 0 }), draws())).toEqual({
      target: next,
      hit: false,
    });
    expect(hits).not.toHaveBeenCalled();
  });

  it('cuts the hop at the first hit when the split chance allows it', () => {
    const next = { x: 12, y: 7 };

    // The head arrives at (12, 5) at 1300 ms, while the line is visible there
    expect(planHop(walker({ next }), world({}), draws(0))).toEqual({
      target: { x: 12, y: 5 },
      hit: true,
    });
    expect(planHop(walker({ next }), world({ splitChance: 0.5 }), draws(0.9))).toEqual({
      target: next,
      hit: false,
    });
  });

  it('turns toward a hit within reach only in some hops', () => {
    const next = { x: 14, y: 3 };

    expect(planHop(walker({ next }), world({}), draws(0.5))).toEqual({ target: next, hit: false });
    // Seek, then right and left find nothing, down meets the line; then the split chance
    expect(planHop(walker({ next }), world({}), draws(0.1, 0, 0))).toEqual({
      target: { x: 12, y: 5 },
      hit: true,
    });
  });

  it('draws the next cell from the walk rules when no cell is given', () => {
    // Direction up, then the shortest jump of the gait
    expect(planHop(walker({}), world({ canSplit: false }), draws(0.99, 0))).toEqual({
      target: { x: 12, y: 1 },
      hit: false,
    });
  });
});
