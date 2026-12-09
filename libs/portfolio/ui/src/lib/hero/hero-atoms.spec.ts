import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AtomField, trailSegment } from './hero-atoms';
import { createRandom } from './hero-dots';

type FakeAnimation = {
  playState: AnimationPlayState;
  keyframes: Keyframe[];
  finished: Promise<void>;
  finish: () => void;
  cancel: () => void;
  pause: () => void;
  play: () => void;
};

const POOL_SIZE = 16;

/*
 * jsdom has no Web Animations API. This fake finishes animations only when the test says so and,
 * like fill: forwards, keeps a finished animation on its element until it is cancelled.
 */
const active = new Map<Element, FakeAnimation[]>();
let pending: FakeAnimation[] = [];
let replayedFinished = 0;

function fakeAnimate(this: Element, keyframes: Keyframe[]): FakeAnimation {
  let resolve: () => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const finished = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  finished.catch(() => undefined);
  const animation: FakeAnimation = {
    playState: 'running',
    keyframes,
    finished,
    finish: () => {
      if (animation.playState === 'running') {
        animation.playState = 'finished';
        resolve();
      }
    },
    cancel: () => {
      if (animation.playState === 'idle') {
        return;
      }
      if (animation.playState !== 'finished') {
        reject(new DOMException('Aborted', 'AbortError'));
      }
      animation.playState = 'idle';
      active.set(
        this,
        (active.get(this) ?? []).filter(item => item !== animation),
      );
    },
    pause: () => {
      animation.playState = 'paused';
    },
    // The real play() rewinds a finished animation and plays it again, so the field must not call it
    play: () => {
      if (animation.playState === 'finished') {
        replayedFinished++;
      }
      animation.playState = 'running';
    },
  };
  active.set(this, [...(active.get(this) ?? []), animation]);
  pending.push(animation);
  return animation;
}

function fakeGetAnimations(this: Element): FakeAnimation[] {
  return [...(active.get(this) ?? [])];
}

// Finishes every running animation and lets the walkers start their next animations
async function flush(): Promise<void> {
  const batch = pending.filter(animation => animation.playState === 'running');
  pending = pending.filter(animation => !batch.includes(animation));
  for (const animation of batch) {
    animation.finish();
  }
  await new Promise(resolve => setTimeout(resolve, 0));
}

function allAnimations(container: HTMLElement): FakeAnimation[] {
  return [...container.querySelectorAll('.hero-trail, .hero-atom-dot')].flatMap(element =>
    fakeGetAnimations.call(element),
  );
}

function createContainer(): HTMLElement {
  const container = document.createElement('div');
  const trails = document.createElement('div');
  for (let index = 0; index < POOL_SIZE; index++) {
    const trail = document.createElement('span');
    trail.classList.add('hero-trail');
    trails.append(trail);
    const dot = document.createElement('span');
    dot.classList.add('hero-atom-dot');
    container.append(dot);
  }
  container.append(trails);
  Object.defineProperty(container, 'clientWidth', { value: 1440 });
  Object.defineProperty(container, 'clientHeight', { value: 796 });
  return container;
}

function countAnimated(container: HTMLElement, selector: string): number {
  return [...container.querySelectorAll(selector)].filter(element =>
    fakeGetAnimations.call(element).some(animation => animation.playState !== 'finished'),
  ).length;
}

describe('trailSegment', () => {
  const GAP = 22;

  it.each([
    { name: 'right', to: { x: 8, y: 4 }, origin: 'left center', axis: 'X', shift: 66, x: 120.5 },
    { name: 'left', to: { x: 2, y: 4 }, origin: 'right center', axis: 'X', shift: -66, x: 54.5 },
  ])('covers a horizontal jump to the $name with round ends', ({ to, origin, axis, shift, x }) => {
    const segment = trailSegment({ x: 5, y: 4 }, to, GAP);

    expect(segment).toEqual({ x, y: 98.5, width: 67, height: 1, origin, axis, shift });
  });

  it.each([
    { name: 'down', to: { x: 5, y: 6 }, origin: 'center top', shift: 44, y: 98.5 },
    { name: 'up', to: { x: 5, y: 2 }, origin: 'center bottom', shift: -44, y: 54.5 },
  ])('covers a vertical jump $name with round ends', ({ to, origin, shift, y }) => {
    const segment = trailSegment({ x: 5, y: 4 }, to, GAP);

    expect(segment).toEqual({ x: 120.5, y, width: 1, height: 45, origin, axis: 'Y', shift });
  });
});

describe('AtomField', () => {
  const prototype = Element.prototype as unknown as Record<string, unknown>;

  beforeEach(() => {
    prototype['animate'] = fakeAnimate;
    prototype['getAnimations'] = fakeGetAnimations;
  });

  afterEach(() => {
    delete prototype['animate'];
    delete prototype['getAnimations'];
    active.clear();
    pending = [];
    replayedFinished = 0;
  });

  it('starts every walker on its own lit dot and draws its first segment', () => {
    const container = createContainer();
    const field = new AtomField(container, createRandom(1), { splitChance: 0 });

    field.start();

    expect(field.walkerCount).toBe(4);
    expect(countAnimated(container, '.hero-atom-dot')).toBe(4);
    expect(countAnimated(container, '.hero-trail')).toBe(4);
    field.stop();
  });

  it('draws a trail with transform only and lets the tail follow to the target', async () => {
    const container = createContainer();
    const field = new AtomField(container, createRandom(10), { walkers: 1, splitChance: 0 });

    field.start();
    const trail = [...container.querySelectorAll<HTMLElement>('.hero-trail')].find(
      element => fakeGetAnimations.call(element).length > 0,
    );
    const [draw] = trail ? fakeGetAnimations.call(trail) : [];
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
    const retract = trail ? fakeGetAnimations.call(trail).find(item => item !== draw) : undefined;
    expect(retract?.keyframes.at(-1)?.['transform']).toMatch(
      new RegExp(`^translate${axis}\\(-?\\d+px\\) scale${axis}\\(0\\)$`),
    );
    field.stop();
  });

  it('keeps the number of walkers constant without splits', async () => {
    const container = createContainer();
    const field = new AtomField(container, createRandom(2), { splitChance: 0 });

    field.start();
    for (let step = 0; step < 20; step++) {
      await flush();
      expect(field.walkerCount).toBe(4);
    }
    field.stop();
  });

  it('splits atoms without a chain reaction, even when every hit splits', async () => {
    const container = createContainer();
    const field = new AtomField(container, createRandom(3), {
      splitChance: 1,
      splitCooldownMs: 0,
      now: (): number => 0,
    });
    let maxWalkers = 0;

    field.start();
    for (let step = 0; step < 40; step++) {
      await flush();
      maxWalkers = Math.max(maxWalkers, field.walkerCount);
    }

    // 4 walkers plus at most 2 fragments of one split
    expect(maxWalkers).toBeGreaterThan(4);
    expect(maxWalkers).toBeLessThanOrEqual(6);
    field.stop();
  });

  it('stops all walkers and cancels their animations', async () => {
    const container = createContainer();
    const field = new AtomField(container, createRandom(4));

    field.start();
    await flush();
    field.stop();
    await flush();

    expect(field.walkerCount).toBe(0);
    expect(allAnimations(container)).toHaveLength(0);
  });

  it('freezes all walkers while paused and continues after resume', async () => {
    const container = createContainer();
    const field = new AtomField(container, createRandom(5), { splitChance: 0 });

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
    const field = new AtomField(container, createRandom(6), { splitChance: 0 });

    field.start();
    // The dots are lit while the walkers still draw their first segments
    const lights = [...container.querySelectorAll('.hero-atom-dot')].flatMap(dot =>
      fakeGetAnimations.call(dot),
    );
    for (const light of lights) {
      light.finish();
    }
    field.pause();
    field.resume();

    expect(lights).toHaveLength(4);
    expect(lights.every(light => light.playState === 'finished')).toBe(true);
    expect(replayedFinished).toBe(0);
    field.stop();
  });

  it('starts animations paused when a hop begins right after pause', async () => {
    const container = createContainer();
    const field = new AtomField(container, createRandom(7), { splitChance: 0 });

    field.start();
    const firstDraws = [...pending];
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
    const field = new AtomField(container, createRandom(8));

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
    const field = new AtomField(container, createRandom(9), { walkers: 1, splitChance: 0 });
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

  describe('delayed start', () => {
    const delayed = { splitChance: 0, startDelayMs: 1500, startStaggerMs: 170 };

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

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
