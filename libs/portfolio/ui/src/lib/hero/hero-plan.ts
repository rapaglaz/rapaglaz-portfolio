import { nextCell, type Bounds, type Cell, type Gait } from './hero-dots';
import { firstHit, seekHit, type HitTest } from './hero-hits';

/*
 * Planning of one hop, without DOM, so the walk of `AtomField` can be tested and simulated on its
 * own. `AtomField` takes a snapshot of the field (`World`) before each hop, `planHop()` decides
 * where the hop goes and whether it ends in a collision, and the field only animates the result.
 *
 * The random draws keep a fixed order, so a seed gives the same walk: the next cell, then (only
 * when a split is possible) the seek chance after a miss, the seek direction and the split chance
 * on a hit. `hits` is read only when a split is possible, because the shell reads the bright dots
 * from the DOM.
 */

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

const SEEK_CHANCE = 0.3;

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
