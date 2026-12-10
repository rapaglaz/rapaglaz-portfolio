/*
 * Pure helpers of the hero background, without DOM, so the rules are testable on their own.
 *
 * - `createRandom()`: seeded random, so the prerendered HTML and the client render the same dots.
 * - `createTwinkleDots()`, `randomPointInMask()`: places and timing of the bright dots.
 * - `nextCell()`, `randomGait()`, `fragmentJumps()`: the walk rules of `AtomField`; collisions
 *   are in `hero-hits.ts`.
 * - `walkersForArea()`: how many walkers the visible area holds. Collisions need pairs, so their
 *   rate grows with the square of the count and falls with the area; a count that grows with the
 *   square root of the area keeps a similar rhythm on a phone and on a wide screen.
 *
 * Positions are in grid cells; `AtomField` turns them into pixels with `--hero-dot-gap`.
 */
export type TwinkleDot = {
  x: string;
  y: string;
  delay: string;
  duration: string;
};

// A grid cell or a jump between cells, in whole cells
export type Cell = {
  x: number;
  y: number;
};

// An ellipse in cells: center and radii
export type Bounds = {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
};

// How a walker moves: the chance to keep its direction and its jump lengths in cells
export type Gait = {
  straightChance: number;
  minJump: number;
  maxJump: number;
};

export const DEFAULT_GAIT: Gait = { straightChance: 0.4, minJump: 2, maxJump: 3 };

const JUMP_ATTEMPTS = 40;
const WALKERS_PER_ROOT_CELL = 0.3;
// Only along the rows and columns of the grid, never diagonal
export const DIRECTIONS: readonly Cell[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

// Seeded so that the prerendered HTML and the hydrated client produce the same dots
export function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A point inside the visible part of the background mask (ellipse 55% 42% at 50% 42%)
export function randomPointInMask(random: () => number): Pick<TwinkleDot, 'x' | 'y'> {
  const radius = 0.85 * Math.sqrt(random());
  const angle = 2 * Math.PI * random();
  return {
    x: `${(50 + radius * 55 * Math.cos(angle)).toFixed(1)}%`,
    y: `${(42 + radius * 42 * Math.sin(angle)).toFixed(1)}%`,
  };
}

// The delay counts from the end of the grid fade-in, so the dots light up one by one on a calm grid
export function createTwinkleDots(
  count: number,
  random: () => number,
  startSpreadS: number,
): TwinkleDot[] {
  return Array.from({ length: count }, () => {
    const duration = 6 + random() * 6;
    return {
      ...randomPointInMask(random),
      delay: `${(random() * startSpreadS).toFixed(1)}s`,
      duration: `${duration.toFixed(1)}s`,
    };
  });
}

export function isInside(cell: Cell, bounds: Bounds): boolean {
  if (bounds.rx <= 0 || bounds.ry <= 0) {
    return false;
  }
  const nx = (cell.x + 0.5 - bounds.cx) / bounds.rx;
  const ny = (cell.y + 0.5 - bounds.cy) / bounds.ry;
  return nx * nx + ny * ny <= 1;
}

export function randomCellInside(bounds: Bounds, random: () => number): Cell {
  // 0.9 leaves room for snapping the point to the nearest cell center
  const radius = 0.9 * Math.sqrt(random());
  const angle = 2 * Math.PI * random();
  return {
    x: Math.round(bounds.cx + radius * bounds.rx * Math.cos(angle) - 0.5),
    y: Math.round(bounds.cy + radius * bounds.ry * Math.sin(angle) - 0.5),
  };
}

function stepTowardCenter(cell: Cell, bounds: Bounds): Cell {
  const dx = bounds.cx - (cell.x + 0.5);
  const dy = bounds.cy - (cell.y + 0.5);
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) {
    return { x: cell.x + 2, y: cell.y };
  }
  return Math.abs(dx) >= Math.abs(dy)
    ? { x: cell.x + 2 * Math.sign(dx), y: cell.y }
    : { x: cell.x, y: cell.y + 2 * Math.sign(dy) };
}

function jumpLength(random: () => number, gait: Gait = DEFAULT_GAIT): number {
  return gait.minJump + Math.floor(random() * (gait.maxJump - gait.minJump + 1));
}

/*
 * Every walker gets its own temperament: some go mostly straight with long jumps, others turn
 * often with short ones. The jumps stay between 1 and 4 cells, so the lines still run over dots.
 */
export function randomGait(random: () => number): Gait {
  const minJump = 1 + Math.floor(random() * 2);
  return {
    straightChance: 0.15 + random() * 0.5,
    minJump,
    maxJump: minJump + 1 + Math.floor(random() * 2),
  };
}

export function isReverse(direction: Cell, lastJump: Cell | undefined): boolean {
  return lastJump !== undefined && direction.x * lastJump.x + direction.y * lastJump.y < 0;
}

/*
 * Next cell of a walk: a horizontal or vertical jump inside the bounds, as long as the gait allows,
 * so the line runs over the grid dots. The walk goes straight or turns by 90 degrees and turns back
 * only when nothing else fits; a walker outside the bounds (after a resize) goes back to the center.
 */
export function nextCell(
  cell: Cell,
  lastJump: Cell | undefined,
  bounds: Bounds,
  random: () => number,
  gait: Gait = DEFAULT_GAIT,
): Cell {
  let fallback: Cell | undefined;
  for (let attempt = 0; attempt < JUMP_ATTEMPTS; attempt++) {
    // Going straight on is a bit more likely than every single turn, so the path flows
    const keepsDirection =
      attempt === 0 && lastJump !== undefined && random() < gait.straightChance;
    const direction = keepsDirection
      ? { x: Math.sign(lastJump.x), y: Math.sign(lastJump.y) }
      : DIRECTIONS[Math.floor(random() * DIRECTIONS.length)];
    const length = jumpLength(random, gait);
    const target = { x: cell.x + direction.x * length, y: cell.y + direction.y * length };
    if (isInside(target, bounds)) {
      if (!isReverse(direction, lastJump)) {
        return target;
      }
      fallback ??= target;
    }
  }
  return fallback ?? stepTowardCenter(cell, bounds);
}

export function walkersForArea(areaCells: number, min: number, max: number): number {
  const count = Math.round(WALKERS_PER_ROOT_CELL * Math.sqrt(Math.max(areaCells, 0)));
  return Math.min(max, Math.max(min, count));
}

/*
 * Jumps of the fragments after a split: one per grid direction, 2-3 cells long, except the
 * direction the walker came from.
 */
export function fragmentJumps(random: () => number, incoming?: Cell): Cell[] {
  const skipped = Math.floor(random() * DIRECTIONS.length);
  const directions = incoming
    ? DIRECTIONS.filter(direction => !isReverse(direction, incoming))
    : DIRECTIONS.filter((_, index) => index !== skipped);
  return directions.map(direction => {
    const length = jumpLength(random);
    return { x: direction.x * length, y: direction.y * length };
  });
}
