import { installFakeAnimations, type FakeAnimations } from '@rapaglaz/shared/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AtomField } from './hero-atoms';
import { createContainer } from './hero-atoms.fixture';
import { createRandom } from './hero-dots';

let animations: FakeAnimations;

function checksum(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193) >>> 0;
  }
  return hash.toString(16);
}

/*
 * Characterization of the whole field: the same seed must give the same animations in the same
 * order, with the same trail placement, against lines and twinkling dots that follow the fake
 * clock. A refactor of the walk rules must keep the order of the random draws, otherwise the
 * checksum changes. To see the difference, print `calls`.
 */
describe('AtomField replay', () => {
  beforeEach(() => {
    animations = installFakeAnimations();
    vi.useFakeTimers({ now: 0 });
  });

  afterEach(() => {
    vi.useRealTimers();
    animations.restore();
  });

  function addTwinkleDots(container: HTMLElement): void {
    for (let index = 0; index < 12; index++) {
      const dot = document.createElement('span');
      dot.classList.add('hero-dot');
      Object.defineProperty(dot, 'offsetLeft', { value: (22 + (index % 6) * 5) * 22 });
      Object.defineProperty(dot, 'offsetTop', { value: (index < 6 ? 11 : 19) * 22 });
      const duration = 6000 + index * 500;
      dot.getAnimations = (): Animation[] => [
        {
          effect: {
            getComputedTiming: () => ({ duration, progress: (Date.now() % duration) / duration }),
          },
        } as unknown as Animation,
      ];
      container.append(dot);
    }
  }

  async function replay(seed: number): Promise<{ calls: number; flashes: number; sum: string }> {
    const container = createContainer();
    addTwinkleDots(container);
    const animate = vi.spyOn(Element.prototype, 'animate');
    const field = new AtomField(container, createRandom(seed), {
      splitChance: 1,
      splitCooldownMs: 1500,
      now: (): number => Date.now(),
    });
    field.start();
    for (let index = 0; index < 40; index++) {
      await Promise.all([animations.flush(), vi.advanceTimersByTimeAsync(400)]);
    }
    field.stop();
    const calls = animate.mock.calls.map(([frames, options], call) => {
      const element = animate.mock.contexts[call] as HTMLElement;
      const { translate, width, height } = element.style;
      const duration = (options as KeyframeAnimationOptions).duration;
      return `${element.className}|${translate}|${width}|${height}|${JSON.stringify(frames)}|${duration}`;
    });
    animate.mockRestore();
    return {
      calls: calls.length,
      flashes: calls.filter(call => call.includes('"scale"')).length,
      sum: checksum(calls.join('\n')),
    };
  }

  it.each([
    [14, { calls: 1225, flashes: 7, sum: '7510ff87' }],
    [21, { calls: 1256, flashes: 6, sum: '3864309' }],
    [33, { calls: 1259, flashes: 5, sum: '7f2b538c' }],
  ])('replays the same animations for seed %i', async (seed, expected) => {
    expect(await replay(seed)).toEqual(expected);
  });
});
