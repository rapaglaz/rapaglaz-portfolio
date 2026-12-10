import { describe, expect, it } from 'vitest';
import { createRandom, createTwinkleDots } from './twinkle';

describe('twinkle', () => {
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

  it('places the dots inside the mask with a delay within the spread and a 6-12 s cycle', () => {
    const dots = createTwinkleDots(50, createRandom(2290), 4);

    expect(dots).toHaveLength(50);
    expect(createTwinkleDots(50, createRandom(2290), 4)).toEqual(dots);
    for (const dot of dots) {
      const x = (Number.parseFloat(dot.x) - 50) / 55;
      const y = (Number.parseFloat(dot.y) - 42) / 42;
      expect(x * x + y * y).toBeLessThanOrEqual(0.86 * 0.86);
      expect(Number.parseFloat(dot.delay)).toBeLessThanOrEqual(4);
      expect(Number.parseFloat(dot.duration)).toBeGreaterThanOrEqual(6);
      expect(Number.parseFloat(dot.duration)).toBeLessThanOrEqual(12);
    }
  });
});
