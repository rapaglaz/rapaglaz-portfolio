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

const JUMP_ATTEMPTS = 40;
const STRAIGHT_CHANCE = 0.4;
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

export function createTwinkleDots(count: number, random: () => number): TwinkleDot[] {
  return Array.from({ length: count }, () => {
    const duration = 6 + random() * 6;
    return {
      ...randomPointInMask(random),
      // A negative delay starts every dot in the middle of its own cycle, so they do not pulse together
      delay: `${(-random() * duration).toFixed(1)}s`,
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

function jumpLength(random: () => number): number {
  return 2 + Math.floor(random() * 2);
}

function isReverse(direction: Cell, lastJump: Cell | undefined): boolean {
  return lastJump !== undefined && direction.x * lastJump.x + direction.y * lastJump.y < 0;
}

/*
 * Next cell of a walk: a horizontal or vertical jump of 2-3 cells inside the bounds, so the line
 * runs over the grid dots. The walk goes straight or turns by 90 degrees and turns back only
 * when nothing else fits; a walker outside the bounds (after a resize) goes back to the center.
 */
export function nextCell(
  cell: Cell,
  lastJump: Cell | undefined,
  bounds: Bounds,
  random: () => number,
): Cell {
  let fallback: Cell | undefined;
  for (let attempt = 0; attempt < JUMP_ATTEMPTS; attempt++) {
    // Going straight on is a bit more likely than every single turn, so the path flows
    const keepsDirection = attempt === 0 && lastJump !== undefined && random() < STRAIGHT_CHANCE;
    const direction = keepsDirection
      ? { x: Math.sign(lastJump.x), y: Math.sign(lastJump.y) }
      : DIRECTIONS[Math.floor(random() * DIRECTIONS.length)];
    const length = jumpLength(random);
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
