import { describe, expect, it } from 'vitest';
import { readSparks } from './hero-sparks';

function twinkleDot(left: number, top: number, timing: Partial<ComputedEffectTiming>): HTMLElement {
  const dot = document.createElement('span');
  dot.classList.add('hero-dot');
  Object.defineProperty(dot, 'offsetLeft', { value: left });
  Object.defineProperty(dot, 'offsetTop', { value: top });
  dot.getAnimations = (): Animation[] => [
    { effect: { getComputedTiming: () => timing } } as unknown as Animation,
  ];
  return dot;
}

describe('readSparks', () => {
  it('reads the cell and the bright window of every running twinkling dot', () => {
    const container = document.createElement('div');
    container.append(
      twinkleDot(88, 44, { progress: 0.5, duration: 6000 }),
      // Still in its start delay
      twinkleDot(22, 22, { progress: null, duration: 6000 }),
      twinkleDot(22, 22, { progress: 0.1, duration: 'auto' }),
    );

    expect(readSparks(container, 22, 10_000)).toEqual([
      { cell: { x: 4, y: 2 }, fromMs: 8800, toMs: 11_200 },
    ]);
  });

  it('skips a dot without an animation', () => {
    const container = document.createElement('div');
    const dot = document.createElement('span');
    dot.classList.add('hero-dot');
    dot.getAnimations = (): Animation[] => [];
    container.append(dot);

    expect(readSparks(container, 22, 0)).toEqual([]);
  });
});
