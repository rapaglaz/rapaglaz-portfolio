/*
 * Pure helpers of the hero background, without DOM, so the rules are testable on their own.
 *
 * - `createRandom()`: seeded random, so the prerendered HTML and the client render the same dots.
 * - `createTwinkleDots()`, `randomPointInMask()`: places and timing of the bright dots.
 * - `nextCell()`, `randomGait()`, `fragmentJumps()`: the walk rules of `AtomField`.
 * - `firstHit()`, `seekHit()`, `coversAt()`, `sparkWindow()`: where a walker runs into the visible line of
 *   another walker or into a bright dot.
 * - `walkersForArea()`: how many walkers the visible area holds.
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

// A drawn trail: the head runs from `from` to `to` in `durationMs`, then the tail follows in the same time
export type Line = {
  from: Cell;
  to: Cell;
  startMs: number;
  durationMs: number;
};

// A twinkling dot on the grid and the time in which it shines
export type Spark = {
  cell: Cell;
  fromMs: number;
  toMs: number;
};

export const DEFAULT_GAIT: Gait = { straightChance: 0.4, minJump: 2, maxJump: 3 };

const JUMP_ATTEMPTS = 40;
// Share of a line's duration cut off at both ends of its visible window, for the eased motion
const HIT_MARGIN = 0.1;
// The longest jump of a gait, so a walker that seeks a hit does not jump further than usual
const HIT_REACH = 4;
// A twinkling dot counts as bright in the middle of its cycle, where its opacity is above 0.7
const BRIGHT_FROM = 0.3;
// Measured in a simulation: about one collision every 8-9 s on a phone, a laptop and a wide screen
const WALKERS_PER_ROOT_CELL = 0.3;
// Only along the rows and columns of the grid, never diagonal
const DIRECTIONS: readonly Cell[] = [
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

function isReverse(direction: Cell, lastJump: Cell | undefined): boolean {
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

// The cells a hop passes, both ends included; hops run only along rows and columns
export function cellsOnPath(from: Cell, to: Cell): Cell[] {
  const steps = Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
  const dx = Math.sign(to.x - from.x);
  const dy = Math.sign(to.y - from.y);
  return Array.from({ length: steps + 1 }, (_, index) => ({
    x: from.x + dx * index,
    y: from.y + dy * index,
  }));
}

function within(value: number, a: number, b: number): boolean {
  return value >= Math.min(a, b) && value <= Math.max(a, b);
}

// Where the cell lies on the line, from 0 at the start to 1 at the end; undefined when off the line
function shareOfLine(line: Line, cell: Cell): number | undefined {
  const { from, to } = line;
  const onRow = from.y === to.y && cell.y === from.y && within(cell.x, from.x, to.x);
  const onColumn = from.x === to.x && cell.x === from.x && within(cell.y, from.y, to.y);
  if (!onRow && !onColumn) {
    return undefined;
  }
  const length = Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
  return length === 0 ? 0 : (Math.abs(cell.x - from.x) + Math.abs(cell.y - from.y)) / length;
}

/*
 * A cell of the line is visible from the moment the head passes it until the tail passes it, so
 * for exactly one duration. The progress is taken as linear, and HIT_MARGIN cuts off both ends of
 * the window, because the real easing is slower at the start and at the end of a hop.
 */
export function coversAt(line: Line, cell: Cell, timeMs: number): boolean {
  const share = shareOfLine(line, cell);
  if (share === undefined) {
    return false;
  }
  const margin = HIT_MARGIN * line.durationMs;
  const headPasses = line.startMs + share * line.durationMs;
  return timeMs >= headPasses + margin && timeMs <= headPasses + line.durationMs - margin;
}

/*
 * The bright part of the current cycle of a twinkling dot. The dot moves to a new cell when the
 * cycle ends, so the window never reaches into the next cycle.
 */
export function sparkWindow(
  progress: number,
  durationMs: number,
  nowMs: number,
): Pick<Spark, 'fromMs' | 'toMs'> {
  const cycleStart = nowMs - progress * durationMs;
  return {
    fromMs: cycleStart + BRIGHT_FROM * durationMs,
    toMs: cycleStart + (1 - BRIGHT_FROM) * durationMs,
  };
}

function shinesAt(spark: Spark, cell: Cell, timeMs: number): boolean {
  return (
    spark.cell.x === cell.x &&
    spark.cell.y === cell.y &&
    timeMs >= spark.fromMs &&
    timeMs <= spark.toMs
  );
}

/*
 * The first cell of a planned hop where the head meets a visible line or a bright dot. A line is
 * met at a crossing or head-on on the same row or column. The hop is cut at the hit and keeps its
 * duration, so the head arrives there at the end of the hop. The start cell does not count,
 * because the walker leaves it.
 */
export function firstHit(
  from: Cell,
  to: Cell,
  startMs: number,
  durationMs: number,
  lines: readonly Line[],
  sparks: readonly Spark[] = [],
): Cell | undefined {
  const arrival = startMs + durationMs;
  return cellsOnPath(from, to)
    .slice(1)
    .find(
      cell =>
        lines.some(line => coversAt(line, cell, arrival)) ||
        sparks.some(spark => shinesAt(spark, cell, arrival)),
    );
}

/*
 * A hit within reach in any direction except back, for a walker that turns toward a collision.
 * The directions are tried from a random one, so no direction is preferred.
 */
export function seekHit(
  from: Cell,
  lastJump: Cell | undefined,
  bounds: Bounds,
  random: () => number,
  timing: { startMs: number; durationMs: number },
  targets: { lines: readonly Line[]; sparks: readonly Spark[] },
): Cell | undefined {
  const first = Math.floor(random() * DIRECTIONS.length);
  for (let offset = 0; offset < DIRECTIONS.length; offset++) {
    const direction = DIRECTIONS[(first + offset) % DIRECTIONS.length];
    if (isReverse(direction, lastJump)) {
      continue;
    }
    const far = { x: from.x + direction.x * HIT_REACH, y: from.y + direction.y * HIT_REACH };
    const { startMs, durationMs } = timing;
    const hit = firstHit(from, far, startMs, durationMs, targets.lines, targets.sparks);
    if (hit && isInside(hit, bounds)) {
      return hit;
    }
  }
  return undefined;
}

/*
 * Collisions need pairs of walkers: their rate grows with the square of the count and falls with
 * the area. A count that grows with the square root of the area keeps the same rhythm of splits on
 * a phone and on a wide screen.
 */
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
