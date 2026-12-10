import { DIRECTIONS, isInside, isReverse, type Bounds, type Cell } from './hero-dots';

/*
 * Collisions of the hero walkers, without DOM. A `HitTest` says whether a cell is hit at a time;
 * `lineHits()` and `sparkHits()` build one from the visible lines of the other walkers and from the
 * bright dots, and `anyHit()` joins them, so `firstHit()` and `seekHit()` take one test.
 *
 * Progress is taken as linear in time; `HIT_MARGIN` cuts the ends of a line's visible window for
 * the eased motion, and a dot is bright in the middle of its cycle (`BRIGHT_FROM`), where its
 * opacity is above 0.7.
 */

// A drawn trail: the head runs to `to` in `durationMs`, then the tail follows in the same time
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

export type HitTest = (cell: Cell, timeMs: number) => boolean;

const HIT_MARGIN = 0.1;
const HIT_REACH = 4;
const BRIGHT_FROM = 0.3;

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

export function lineHits<K>(linesByOwner: ReadonlyMap<K, readonly Line[]>, except?: K): HitTest {
  const lines: Line[] = [];
  for (const [owner, ownLines] of linesByOwner) {
    if (owner !== except) {
      lines.push(...ownLines);
    }
  }
  return (cell, timeMs) => lines.some(line => coversAt(line, cell, timeMs));
}

export function hitOwners<K>(
  linesByOwner: ReadonlyMap<K, readonly Line[]>,
  cell: Cell,
  timeMs: number,
  except?: K,
): K[] {
  const owners: K[] = [];
  for (const [owner, lines] of linesByOwner) {
    if (owner !== except && lines.some(line => coversAt(line, cell, timeMs))) {
      owners.push(owner);
    }
  }
  return owners;
}

export function sparkHits(sparks: readonly Spark[]): HitTest {
  return (cell, timeMs) =>
    sparks.some(
      spark =>
        spark.cell.x === cell.x &&
        spark.cell.y === cell.y &&
        timeMs >= spark.fromMs &&
        timeMs <= spark.toMs,
    );
}

export function anyHit(...tests: readonly HitTest[]): HitTest {
  return (cell, timeMs) => tests.some(test => test(cell, timeMs));
}

/*
 * The first cell of a planned hop where the head meets a hit. Hops run only along rows and
 * columns; a line is met at a crossing or head-on on the same row or column. The hop is cut at the
 * hit and keeps its duration, so the head arrives there at the end of the hop. The start cell does
 * not count, because the walker leaves it.
 */
export function firstHit(from: Cell, to: Cell, arrivalMs: number, hits: HitTest): Cell | undefined {
  const steps = Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
  const dx = Math.sign(to.x - from.x);
  const dy = Math.sign(to.y - from.y);
  for (let step = 1; step <= steps; step++) {
    const cell = { x: from.x + dx * step, y: from.y + dy * step };
    if (hits(cell, arrivalMs)) {
      return cell;
    }
  }
  return undefined;
}

/*
 * A hit within reach in any direction except back, for a walker that turns toward a collision.
 * The reach is the longest jump of a gait, so the walker does not jump further than usual. The
 * directions are tried from a random one, so no direction is preferred.
 */
export function seekHit(
  from: Cell,
  lastJump: Cell | undefined,
  bounds: Bounds,
  arrivalMs: number,
  hits: HitTest,
  random: () => number,
): Cell | undefined {
  const first = Math.floor(random() * DIRECTIONS.length);
  for (let offset = 0; offset < DIRECTIONS.length; offset++) {
    const direction = DIRECTIONS[(first + offset) % DIRECTIONS.length];
    if (isReverse(direction, lastJump)) {
      continue;
    }
    const far = { x: from.x + direction.x * HIT_REACH, y: from.y + direction.y * HIT_REACH };
    const hit = firstHit(from, far, arrivalMs, hits);
    if (hit && isInside(hit, bounds)) {
      return hit;
    }
  }
  return undefined;
}
