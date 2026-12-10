import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_GAIT } from './grid';
import { lineHits, type Line } from './hits';
import {
  keepLast,
  lastHopEnd,
  planFragments,
  planHop,
  planWalker,
  type WalkerState,
  type World,
} from './plan';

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

describe('planFragments', () => {
  it('draws each fragment in full before the next one', () => {
    // fragmentJumps: skipped direction, then three lengths; then per fragment hops, duration,
    // gait (3 draws), start delay and the end of the last hop
    const random = draws(
      ...[0, 0, 0, 0],
      ...[0, 0, 0, 0, 0, 0, 0],
      ...[0.99, 0.99, 0, 0, 0, 0.99, 0.5],
      ...[0, 0, 0, 0, 0, 0, 1],
    );
    const fragments = planFragments({ x: 12, y: 5 }, undefined, world({}).bounds, random);

    expect(fragments.map(fragment => fragment.next)).toEqual([
      { x: 10, y: 5 },
      { x: 12, y: 7 },
      { x: 12, y: 3 },
    ]);
    expect(fragments[0]).toMatchObject({
      hops: 1,
      durationMs: 800,
      startDelayMs: 0,
      lastGapShare: 0.2,
    });
    expect(fragments[1].hops).toBe(3);
    expect(fragments[1].durationMs).toBeCloseTo(1037.6);
    expect(fragments[1].startDelayMs).toBeCloseTo(247.5);
    expect(fragments[1].lastGapShare).toBeCloseTo(0.5);
    expect(fragments[2].lastGapShare).toBeCloseTo(0.8);
  });

  it('plans no fragments and draws no more when fewer than two fit in the bounds', () => {
    const narrow = { cx: 12.5, cy: 5.5, rx: 2.5, ry: 0.6 };

    expect(planFragments({ x: 12, y: 5 }, { x: 1, y: 0 }, narrow, draws(0, 0, 0, 0))).toEqual([]);
  });
});

describe('lastHopEnd', () => {
  it('ends the head inside the last gap between two dots', () => {
    expect(lastHopEnd({ x: 3, y: 0 }, 0.5)).toBeCloseTo(2.5 / 3);
    expect(lastHopEnd({ x: 0, y: -1 }, 0.2)).toBeCloseTo(0.2);
    expect(lastHopEnd({ x: 0, y: 0 }, 0.5)).toBe(1);
  });
});

describe('planWalker', () => {
  it('starts inside the bounds with a lifespan from the range', () => {
    const bounds = world({}).bounds;
    const planned = planWalker(bounds, [6, 20], draws(0, 0, 0.99, 0.5, 0, 0, 0));

    expect(planned).toMatchObject({
      cell: { x: 12, y: 5 },
      generation: 0,
      hops: 20,
      duration: 1900,
    });
  });
});

describe('keepLast', () => {
  it('adds the item and keeps only the last ones, without changing the input', () => {
    const items = [1, 2] as const;

    expect(keepLast(items, 3, 2)).toEqual([2, 3]);
    expect(keepLast([], 1, 2)).toEqual([1]);
    expect(items).toEqual([1, 2]);
  });
});
