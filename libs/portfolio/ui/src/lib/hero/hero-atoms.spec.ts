import {
  installFakeAnimations,
  type FakeAnimation,
  type FakeAnimations,
} from '@rapaglaz/shared/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AtomField } from './hero-atoms';
import { createContainer, STEADY } from './hero-atoms.fixture';
import { createRandom } from './hero-dots';

let animations: FakeAnimations;

// Finishes every running animation and lets the walkers start their next animations
const flush = (): Promise<void> => animations.flush();

function allAnimations(container: HTMLElement): FakeAnimation[] {
  return [...container.querySelectorAll('.hero-trail, .hero-atom-dot')].flatMap(element =>
    animations.of(element),
  );
}

function countAnimated(container: HTMLElement, selector: string): number {
  return [...container.querySelectorAll(selector)].filter(element =>
    animations.of(element).some(animation => animation.playState !== 'finished'),
  ).length;
}

function useFakeTimersPerTest(): void {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
}

describe('AtomField', () => {
  beforeEach(() => {
    animations = installFakeAnimations();
  });

  afterEach(() => {
    animations.restore();
  });

  it('starts every walker on its own lit dot and draws its first segment', () => {
    const container = createContainer();
    const field = new AtomField(container, createRandom(1), {
      ...STEADY,
      splitChance: 0,
    });

    field.start();

    expect(field.walkerCount).toBe(4);
    expect(countAnimated(container, '.hero-atom-dot')).toBe(4);
    expect(countAnimated(container, '.hero-trail')).toBe(4);
    field.stop();
  });

  it('draws a trail with transform only and lets the tail follow to the target', async () => {
    const container = createContainer();
    const field = new AtomField(container, createRandom(10), {
      ...STEADY,
      maxWalkers: 1,
      splitChance: 0,
    });

    field.start();
    const trail = [...container.querySelectorAll<HTMLElement>('.hero-trail')].find(
      element => animations.of(element).length > 0,
    );
    const [draw] = trail ? animations.of(trail) : [];
    const axis = Number.parseFloat(trail?.style.width ?? '') > 1 ? 'X' : 'Y';

    expect(trail?.style.translate).toMatch(/^-?[\d.]+px -?[\d.]+px$/);
    expect(trail?.style.transformOrigin).not.toBe('');
    expect(draw.keyframes.map(keyframe => keyframe['transform'])).toEqual([
      `scale${axis}(0)`,
      undefined,
      `scale${axis}(1)`,
    ]);
    expect(draw.keyframes.flatMap(Object.keys)).not.toContain('strokeDashoffset');

    await flush();
    const retract = trail ? animations.of(trail).find(item => item !== draw) : undefined;
    expect(retract?.keyframes.at(-1)?.['transform']).toMatch(
      new RegExp(`^translate${axis}\\(-?\\d+px\\) scale${axis}\\(0\\)$`),
    );
    field.stop();
  });

  it('keeps the number of walkers constant without splits', async () => {
    const container = createContainer();
    const field = new AtomField(container, createRandom(2), {
      ...STEADY,
      splitChance: 0,
    });

    field.start();
    for (let step = 0; step < 20; step++) {
      await flush();
      expect(field.walkerCount).toBe(4);
    }
    field.stop();
  });

  it('stops all walkers and cancels their animations', async () => {
    const container = createContainer();
    const field = new AtomField(container, createRandom(4), STEADY);

    field.start();
    await flush();
    field.stop();
    await flush();

    expect(field.walkerCount).toBe(0);
    expect(allAnimations(container)).toHaveLength(0);
  });

  it('freezes all walkers while paused and continues after resume', async () => {
    const container = createContainer();
    const field = new AtomField(container, createRandom(5), {
      ...STEADY,
      splitChance: 0,
    });

    field.start();
    await flush();
    field.pause();
    const frozen = allAnimations(container);
    const frozenStates = frozen.map(animation => animation.playState);
    for (let step = 0; step < 5; step++) {
      await flush();
    }

    expect(allAnimations(container).map(animation => animation.playState)).toEqual(frozenStates);
    expect(frozenStates).not.toContain('running');
    expect(field.walkerCount).toBe(4);

    field.resume();
    await flush();
    expect(allAnimations(container).some(animation => !frozen.includes(animation))).toBe(true);
    field.stop();
  });

  it('keeps finished animations at their end state across pause and resume', () => {
    const container = createContainer();
    const field = new AtomField(container, createRandom(6), {
      ...STEADY,
      splitChance: 0,
    });

    field.start();
    // The dots are lit while the walkers still draw their first segments
    const lights = [...container.querySelectorAll('.hero-atom-dot')].flatMap(dot =>
      animations.of(dot),
    );
    for (const light of lights) {
      light.finish();
    }
    field.pause();
    field.resume();

    expect(lights).toHaveLength(4);
    expect(lights.every(light => light.playState === 'finished')).toBe(true);
    expect(animations.replayedFinished()).toBe(0);
    field.stop();
  });

  it('starts animations paused when a hop begins right after pause', async () => {
    const container = createContainer();
    const field = new AtomField(container, createRandom(7), {
      ...STEADY,
      splitChance: 0,
    });

    field.start();
    const firstDraws = animations.pending();
    for (const animation of firstDraws) {
      animation.finish();
    }
    // The walkers continue in microtasks that are already queued when pause() runs
    field.pause();
    await new Promise(resolve => setTimeout(resolve, 0));

    const started = allAnimations(container).filter(
      animation => !firstDraws.includes(animation) && animation.playState !== 'finished',
    );
    expect(started.length).toBeGreaterThan(0);
    expect(started.every(animation => animation.playState === 'paused')).toBe(true);
    field.stop();
  });

  it('ignores pause and resume after stop', async () => {
    const container = createContainer();
    const field = new AtomField(container, createRandom(8), STEADY);

    field.start();
    field.pause();
    field.stop();
    field.resume();
    field.pause();
    await flush();

    expect(field.walkerCount).toBe(0);
    expect(allAnimations(container)).toHaveLength(0);
  });

  it('waits without trails while paused and ends the wait on stop', async () => {
    const container = createContainer();
    container.querySelectorAll('.hero-trail').forEach(trail => trail.remove());
    const field = new AtomField(container, createRandom(9), {
      ...STEADY,
      maxWalkers: 1,
      splitChance: 0,
    });
    vi.useFakeTimers();
    try {
      field.start();
      field.pause();
      await vi.advanceTimersByTimeAsync(5000);
      const lit = allAnimations(container).length;
      await vi.advanceTimersByTimeAsync(5000);
      expect(allAnimations(container)).toHaveLength(lit);

      field.resume();
      await vi.advanceTimersByTimeAsync(0);
      expect(allAnimations(container).length).toBeGreaterThan(lit);

      field.pause();
      await vi.advanceTimersByTimeAsync(5000);
      field.stop();
      await vi.advanceTimersByTimeAsync(0);
      expect(field.walkerCount).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('walker count', () => {
    useFakeTimersPerTest();

    it('runs fewer walkers on a small area and adapts after a resize', async () => {
      const container = createContainer(390, 740);
      const field = new AtomField(container, createRandom(17), {
        splitChance: 0,
        lifespanHops: [1, 1],
        respawnDelayMs: [100, 100],
      });

      field.start();
      expect(field.walkerCount).toBe(5);

      Object.assign(container, { clientWidth: 1440 });
      // flush() waits on a timer, so the clock has to move with it
      await Promise.all([flush(), vi.advanceTimersByTimeAsync(100)]);
      expect(field.walkerCount).toBe(9);
      field.stop();
    });
  });

  describe('lifespan', () => {
    useFakeTimersPerTest();

    const finishRunning = async (): Promise<void> => {
      for (const animation of animations.pending().filter(item => item.playState === 'running')) {
        animation.finish();
      }
      await vi.advanceTimersByTimeAsync(0);
    };

    it('fades a walker out after its hops and starts the next one after a pause', async () => {
      const container = createContainer();
      const field = new AtomField(container, createRandom(15), {
        maxWalkers: 1,
        splitChance: 0,
        lifespanHops: [2, 2],
        respawnDelayMs: [1000, 1000],
      });

      field.start();
      expect(field.walkerCount).toBe(1);
      await finishRunning();
      await finishRunning();
      expect(field.walkerCount).toBe(0);

      await vi.advanceTimersByTimeAsync(999);
      expect(field.walkerCount).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(field.walkerCount).toBe(1);
      field.stop();
    });

    it('starts no next walker when stopped during the pause', async () => {
      const container = createContainer();
      const field = new AtomField(container, createRandom(16), {
        maxWalkers: 1,
        splitChance: 0,
        lifespanHops: [1, 1],
        respawnDelayMs: [1000, 1000],
      });

      field.start();
      await finishRunning();
      expect(field.walkerCount).toBe(0);
      field.stop();
      await vi.advanceTimersByTimeAsync(5000);

      expect(field.walkerCount).toBe(0);
      expect(allAnimations(container)).toHaveLength(0);
    });
  });

  describe('delayed start', () => {
    const delayed = { ...STEADY, splitChance: 0, startDelayMs: 1500, startStaggerMs: 170 };

    useFakeTimersPerTest();

    it('starts the walkers one by one after the given promise and the start delay', async () => {
      const container = createContainer();
      const field = new AtomField(container, createRandom(11), delayed);
      let fadeInDone: () => void = () => undefined;
      const fadeIn = new Promise<void>(resolve => {
        fadeInDone = resolve;
      });

      field.start(fadeIn);
      await vi.advanceTimersByTimeAsync(5000);
      expect(field.walkerCount).toBe(0);
      expect(allAnimations(container)).toHaveLength(0);

      fadeInDone();
      await vi.advanceTimersByTimeAsync(1499);
      expect(field.walkerCount).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(field.walkerCount).toBe(1);
      await vi.advanceTimersByTimeAsync(3 * 170);
      expect(field.walkerCount).toBe(4);
      field.stop();
    });

    it('starts no walker when stopped during the start delay', async () => {
      const container = createContainer();
      const field = new AtomField(container, createRandom(12), delayed);

      field.start(Promise.resolve());
      await vi.advanceTimersByTimeAsync(1000);
      field.stop();
      await vi.advanceTimersByTimeAsync(5000);

      expect(field.walkerCount).toBe(0);
      expect(allAnimations(container)).toHaveLength(0);
    });

    it('holds the start while paused and continues after resume', async () => {
      const container = createContainer();
      const field = new AtomField(container, createRandom(13), delayed);

      field.start(Promise.resolve());
      field.pause();
      await vi.advanceTimersByTimeAsync(5000);
      expect(field.walkerCount).toBe(0);

      field.resume();
      await vi.advanceTimersByTimeAsync(0);
      expect(field.walkerCount).toBe(4);
      field.stop();
    });
  });
});
