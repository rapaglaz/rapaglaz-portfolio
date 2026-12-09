import { describe, expect, it } from 'vitest';
import {
  cellsOnPath,
  coversAt,
  createRandom,
  firstHit,
  fragmentJumps,
  isInside,
  nextCell,
  randomCellInside,
  randomGait,
  seekHit,
  sparkWindow,
  walkersForArea,
  type Bounds,
  type Cell,
  type Line,
} from './hero-dots';

const BOUNDS: Bounds = { cx: 32, cy: 15, rx: 26, ry: 10 };

const chebyshev = (jump: Cell): number => Math.max(Math.abs(jump.x), Math.abs(jump.y));
const isAlongGrid = (jump: Cell): boolean => (jump.x === 0) !== (jump.y === 0);

describe('hero dots', () => {
  it('produces the same sequence for the same seed', () => {
    const first = createRandom(7);
    const second = createRandom(7);

    const values = Array.from({ length: 5 }, () => first());

    expect(Array.from({ length: 5 }, () => second())).toEqual(values);
    for (const value of values) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('treats empty bounds as having no cell inside', () => {
    expect(isInside({ x: 0, y: 0 }, { cx: 0, cy: 0, rx: 0, ry: 0 })).toBe(false);
    expect(isInside({ x: 31, y: 14 }, BOUNDS)).toBe(true);
    expect(isInside({ x: 0, y: 0 }, BOUNDS)).toBe(false);
  });

  it('places random cells inside the bounds', () => {
    const random = createRandom(3);

    for (let index = 0; index < 200; index++) {
      expect(isInside(randomCellInside(BOUNDS, random), BOUNDS)).toBe(true);
    }
  });

  it('walks inside the bounds along rows and columns, 2 to 3 cells per jump, without turning back', () => {
    const random = createRandom(11);
    let cell: Cell = { x: 31, y: 14 };
    let lastJump: Cell | undefined;
    let straightJumps = 0;

    for (let index = 0; index < 500; index++) {
      const next = nextCell(cell, lastJump, BOUNDS, random);
      const jump = { x: next.x - cell.x, y: next.y - cell.y };

      expect(isInside(next, BOUNDS)).toBe(true);
      expect(isAlongGrid(jump)).toBe(true);
      expect(chebyshev(jump)).toBeGreaterThanOrEqual(2);
      expect(chebyshev(jump)).toBeLessThanOrEqual(3);
      if (lastJump) {
        expect(jump.x * lastJump.x + jump.y * lastJump.y).toBeGreaterThanOrEqual(0);
        straightJumps += jump.x * lastJump.x + jump.y * lastJump.y > 0 ? 1 : 0;
      }
      cell = next;
      lastJump = jump;
    }
    // Straight jumps happen, so the path is not a staircase of turns only
    expect(straightJumps).toBeGreaterThan(100);
  });

  it('gives every walker its own temperament within calm limits', () => {
    const random = createRandom(21);
    const gaits = Array.from({ length: 300 }, () => randomGait(random));

    for (const gait of gaits) {
      expect(gait.straightChance).toBeGreaterThanOrEqual(0.15);
      expect(gait.straightChance).toBeLessThan(0.65);
      expect(gait.minJump).toBeGreaterThanOrEqual(1);
      expect(gait.maxJump).toBeGreaterThan(gait.minJump);
      expect(gait.maxJump).toBeLessThanOrEqual(4);
    }
    expect(new Set(gaits.map(gait => `${gait.minJump}-${gait.maxJump}`))).toEqual(
      new Set(['1-2', '1-3', '2-3', '2-4']),
    );
  });

  it('walks with the jump lengths and the straight chance of its gait', () => {
    const walk = (straightChance: number): { lengths: Set<number>; straight: number } => {
      const random = createRandom(22);
      const gait = { straightChance, minJump: 1, maxJump: 4 };
      let cell: Cell = { x: 31, y: 14 };
      let lastJump: Cell | undefined;
      const lengths = new Set<number>();
      let straight = 0;
      for (let index = 0; index < 500; index++) {
        const next = nextCell(cell, lastJump, BOUNDS, random, gait);
        const jump = { x: next.x - cell.x, y: next.y - cell.y };
        expect(isInside(next, BOUNDS)).toBe(true);
        expect(isAlongGrid(jump)).toBe(true);
        lengths.add(chebyshev(jump));
        if (lastJump && jump.x * lastJump.x + jump.y * lastJump.y > 0) {
          straight++;
        }
        cell = next;
        lastJump = jump;
      }
      return { lengths, straight };
    };

    const calm = walk(0.9);
    const restless = walk(0.1);

    expect(calm.lengths).toEqual(new Set([1, 2, 3, 4]));
    expect(calm.straight).toBeGreaterThan(restless.straight + 100);
  });

  it('turns back to the center along one axis when the walker is outside the bounds', () => {
    expect(nextCell({ x: 100, y: 15 }, undefined, BOUNDS, createRandom(5))).toEqual({
      x: 98,
      y: 15,
    });
    expect(nextCell({ x: 32, y: 60 }, undefined, BOUNDS, createRandom(5))).toEqual({
      x: 32,
      y: 58,
    });
  });

  it('sends the fragments along the grid, never back where the walker came from', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const random = createRandom(seed);
      const incoming = { x: 0, y: -3 };

      for (const jumps of [fragmentJumps(random, incoming), fragmentJumps(random)]) {
        const directions = jumps.map(jump => `${Math.sign(jump.x)},${Math.sign(jump.y)}`);

        expect(jumps).toHaveLength(3);
        expect(new Set(directions).size).toBe(3);
        for (const jump of jumps) {
          expect(isAlongGrid(jump)).toBe(true);
          expect(chebyshev(jump)).toBeGreaterThanOrEqual(2);
          expect(chebyshev(jump)).toBeLessThanOrEqual(3);
        }
      }
      expect(fragmentJumps(random, incoming).some(jump => jump.y > 0)).toBe(false);
    }
  });

  describe('collisions', () => {
    // A horizontal line through (10..14, 5): the head runs 0-1000 ms, the tail 1000-2000 ms
    const line: Line = { from: { x: 10, y: 5 }, to: { x: 14, y: 5 }, startMs: 0, durationMs: 1000 };

    it('lists the cells of a hop in walking order, both ends included', () => {
      expect(cellsOnPath({ x: 3, y: 2 }, { x: 3, y: -1 })).toEqual([
        { x: 3, y: 2 },
        { x: 3, y: 1 },
        { x: 3, y: 0 },
        { x: 3, y: -1 },
      ]);
    });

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
      expect(firstHit(...down, 300, 1000, [line])).toEqual({ x: 12, y: 5 });
      // At 3500 ms the tail has left the line
      expect(firstHit(...down, 2500, 1000, [line])).toBeUndefined();
      expect(firstHit(...down, 300, 1000, [])).toBeUndefined();
    });

    it('stops a head-on hop on the first visible cell, never on its own start', () => {
      // Walks back along the row from (16, 5); at the end of the hop, 1400 ms, (14, 5) is visible
      expect(firstHit({ x: 16, y: 5 }, { x: 12, y: 5 }, 1000, 400, [line])).toEqual({
        x: 14,
        y: 5,
      });
      expect(firstHit({ x: 12, y: 5 }, { x: 12, y: 8 }, 1300, 1000, [line])).toBeUndefined();
    });

    it('finds the bright middle of the current cycle of a twinkling dot', () => {
      // 4 s cycle, a quarter done at 10 s: the cycle runs 9-13 s, bright 10.2-11.8 s
      expect(sparkWindow(0.25, 4000, 10_000)).toEqual({ fromMs: 10_200, toMs: 11_800 });
    });

    it('stops a hop on a dot that shines when the head arrives', () => {
      const spark = { cell: { x: 4, y: 2 }, fromMs: 900, toMs: 1500 };
      const right = [
        { x: 2, y: 2 },
        { x: 6, y: 2 },
      ] as const;

      // The head arrives at the end of the hop: at 1500 ms the dot shines, at 500 ms not yet
      expect(firstHit(...right, 500, 1000, [], [spark])).toEqual({ x: 4, y: 2 });
      expect(firstHit(...right, -500, 1000, [], [spark])).toBeUndefined();
      expect(firstHit({ x: 4, y: 2 }, { x: 4, y: 5 }, 500, 1000, [], [spark])).toBeUndefined();
    });

    it('turns toward a hit within reach, but never back and never out of bounds', () => {
      const timing = { startMs: 300, durationMs: 1000 };
      const targets = { lines: [line], sparks: [] };
      const bounds: Bounds = { cx: 12, cy: 5, rx: 10, ry: 10 };

      // (12, 3) reaches the line 2 cells down
      expect(seekHit({ x: 12, y: 3 }, undefined, bounds, () => 0, timing, targets)).toEqual({
        x: 12,
        y: 5,
      });
      // Coming down from above, the way back up is never taken; down is still free
      expect(seekHit({ x: 12, y: 3 }, { x: 0, y: 2 }, bounds, () => 0.9, timing, targets)).toEqual({
        x: 12,
        y: 5,
      });
      expect(seekHit({ x: 12, y: 3 }, { x: 0, y: -2 }, bounds, () => 0, timing, targets)).toBe(
        undefined,
      );
      const narrow: Bounds = { cx: 12, cy: 2, rx: 3, ry: 1.5 };
      expect(seekHit({ x: 12, y: 3 }, undefined, narrow, () => 0, timing, targets)).toBe(undefined);
    });

    it('scales the walker count with the square root of the area, within the limits', () => {
      expect(walkersForArea(943, 4, 9)).toBe(9);
      expect(walkersForArea(654, 4, 9)).toBe(8);
      expect(walkersForArea(238, 4, 9)).toBe(5);
      expect(walkersForArea(0, 4, 9)).toBe(4);
      expect(walkersForArea(10_000, 4, 9)).toBe(9);
      expect(walkersForArea(943, 4, 1)).toBe(1);
    });
  });
});
