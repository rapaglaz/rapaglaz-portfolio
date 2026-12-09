import { describe, expect, it } from 'vitest';
import {
  createRandom,
  fragmentJumps,
  isInside,
  nextCell,
  randomCellInside,
  type Bounds,
  type Cell,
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
});
