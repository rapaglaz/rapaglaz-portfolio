import {
  fragmentJumps,
  isInside,
  nextCell,
  randomCellInside,
  randomGait,
  type Bounds,
  type Cell,
  type Gait,
} from './grid';
import { firstHit, seekHit, type HitTest } from './hits';

/*
 * Planning of the walk, without DOM, so the rules of `AtomField` can be tested and simulated on
 * their own; the field only animates the result.
 *
 * - `planWalker()`: a new walker on a random cell, with its lifespan, speed and gait.
 * - `planHop()`: from a snapshot of the field (`World`), where the hop goes and whether it ends in
 *   a collision. `hits` is read only when a split is possible, because the shell reads the bright
 *   dots from the DOM.
 * - `planFragments()`: the fragments of a split, or none when fewer than two fit in the bounds.
 * - `lastHopEnd()`: where the last hop of a fragment fades out, between two dots.
 *
 * The random draws keep a fixed order, so a seed gives the same walk. A hop draws the next cell,
 * then, only when a split is possible, the seek chance after a miss, the seek direction and the
 * split chance on a hit. A fragment draws its hops, duration, gait, start delay and the end of its
 * last hop before the next fragment draws.
 */

// Inclusive range from which a value is drawn at random
export type Range = readonly [min: number, max: number];

export type WalkerState = {
  cell: Cell;
  next?: Cell;
  lastJump?: Cell;
  // Only generation 0 can split an atom, so fragments never start a chain reaction
  generation: 0 | 1;
  duration: number;
  gait: Gait;
};

export type World = {
  nowMs: number;
  bounds: Bounds;
  canSplit: boolean;
  splitChance: number;
  hits: () => HitTest;
};

export type HopPlan = {
  target: Cell;
  hit: boolean;
};

export type FragmentPlan = {
  next: Cell;
  hops: number;
  durationMs: number;
  gait: Gait;
  startDelayMs: number;
  // Where the last hop fades out, as a share of its last gap between two dots
  lastGapShare: number;
};

const SEEK_CHANCE = 0.3;
const FRAGMENT_HOPS: Range = [1, 3];
const FRAGMENT_DURATION_MS: Range = [800, 1040];
const FRAGMENT_START_SPREAD_MS = 250;
const FRAGMENT_LAST_GAP_SHARE: Range = [0.2, 0.8];

export function between([min, max]: Range, random: () => number): number {
  return min + random() * (max - min);
}

export function wholeBetween([min, max]: Range, random: () => number): number {
  return min + Math.floor(random() * (max - min + 1));
}

export function keepLast<T>(items: readonly T[], item: T, count: number): T[] {
  return [...items, item].slice(-count);
}

export function planWalker(
  bounds: Bounds,
  lifespanHops: Range,
  random: () => number,
): WalkerState & { hops: number } {
  const cell = randomCellInside(bounds, random);
  const hops = wholeBetween(lifespanHops, random);
  const duration = 1600 + random() * 600;
  return { cell, generation: 0, hops, duration, gait: randomGait(random) };
}

export function planHop(walker: WalkerState, world: World, random: () => number): HopPlan {
  const target =
    walker.next ?? nextCell(walker.cell, walker.lastJump, world.bounds, random, walker.gait);
  if (walker.generation !== 0 || world.splitChance <= 0 || !world.canSplit) {
    return { target, hit: false };
  }
  const arrivalMs = world.nowMs + walker.duration;
  const hits = world.hits();
  const hit =
    firstHit(walker.cell, target, arrivalMs, hits) ??
    (random() < SEEK_CHANCE
      ? seekHit(walker.cell, walker.lastJump, world.bounds, arrivalMs, hits, random)
      : undefined);
  return hit && random() < world.splitChance ? { target: hit, hit: true } : { target, hit: false };
}

export function planFragments(
  cell: Cell,
  lastJump: Cell | undefined,
  bounds: Bounds,
  random: () => number,
): FragmentPlan[] {
  const targets = fragmentJumps(random, lastJump)
    .map(jump => ({ x: cell.x + jump.x, y: cell.y + jump.y }))
    .filter(target => isInside(target, bounds));
  if (targets.length < 2) {
    return [];
  }
  return targets.map(next => ({
    next,
    hops: wholeBetween(FRAGMENT_HOPS, random),
    durationMs: between(FRAGMENT_DURATION_MS, random),
    gait: randomGait(random),
    startDelayMs: random() * FRAGMENT_START_SPREAD_MS,
    lastGapShare: between(FRAGMENT_LAST_GAP_SHARE, random),
  }));
}

export function lastHopEnd(jump: Cell, lastGapShare: number): number {
  const gaps = Math.abs(jump.x) + Math.abs(jump.y);
  return gaps === 0 ? 1 : (gaps - 1 + lastGapShare) / gaps;
}
