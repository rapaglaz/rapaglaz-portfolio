/*
 * The twinkling dots of the hero background, without DOM.
 *
 * - `createRandom()`: seeded random, so the prerendered HTML and the client render the same dots.
 * - `createTwinkleDots()`, `randomPointInMask()`: places and timing of the bright dots.
 */
export type TwinkleDot = {
  x: string;
  y: string;
  delay: string;
  duration: string;
};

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
