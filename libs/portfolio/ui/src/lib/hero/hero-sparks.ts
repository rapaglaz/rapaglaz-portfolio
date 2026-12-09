import { sparkWindow, type Spark } from './hero-dots';

/*
 * Where the twinkling dots are and when they shine, read from their CSS animations. The progress
 * of a CSS animation is linear in time, so it gives the phase of the cycle without a style read.
 * A dot before its start delay has no progress and does not count.
 */
export function readSparks(container: HTMLElement, gapPx: number, nowMs: number): Spark[] {
  const sparks: Spark[] = [];
  for (const dot of container.querySelectorAll<HTMLElement>('.hero-dot')) {
    const timing = dot.getAnimations()[0]?.effect?.getComputedTiming();
    const duration = Number(timing?.duration);
    if (timing?.progress == null || !(duration > 0)) {
      continue;
    }
    sparks.push({
      // CSS snaps the dot to a grid cell, so the division gives whole cells
      cell: { x: Math.round(dot.offsetLeft / gapPx), y: Math.round(dot.offsetTop / gapPx) },
      ...sparkWindow(timing.progress, duration, nowMs),
    });
  }
  return sparks;
}
