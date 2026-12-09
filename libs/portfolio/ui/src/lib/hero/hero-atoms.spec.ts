import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AtomField } from './hero-atoms';
import { createRandom } from './hero-dots';

type FakeAnimation = {
  done: boolean;
  finished: Promise<void>;
  finish: () => void;
  cancel: () => void;
};

const SVG_NS = 'http://www.w3.org/2000/svg';
const POOL_SIZE = 16;

// jsdom has no Web Animations API: this fake finishes animations only when the test says so
const active = new Map<Element, FakeAnimation[]>();
let pending: FakeAnimation[] = [];

function fakeAnimate(this: Element): FakeAnimation {
  let resolve: () => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const finished = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  finished.catch(() => undefined);
  const settle = (animation: FakeAnimation): void => {
    animation.done = true;
    active.set(
      this,
      (active.get(this) ?? []).filter(item => item !== animation),
    );
  };
  const animation: FakeAnimation = {
    done: false,
    finished,
    finish: () => {
      if (!animation.done) {
        settle(animation);
        resolve();
      }
    },
    cancel: () => {
      if (!animation.done) {
        settle(animation);
        reject(new DOMException('Aborted', 'AbortError'));
      }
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
  const batch = pending.filter(animation => !animation.done);
  pending = [];
  for (const animation of batch) {
    animation.finish();
  }
  await new Promise(resolve => setTimeout(resolve, 0));
}

function createContainer(): HTMLElement {
  const container = document.createElement('div');
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (let index = 0; index < POOL_SIZE; index++) {
    const line = document.createElementNS(SVG_NS, 'line');
    line.classList.add('hero-trail');
    svg.append(line);
    const dot = document.createElement('span');
    dot.classList.add('hero-atom-dot');
    container.append(dot);
  }
  container.append(svg);
  Object.defineProperty(container, 'clientWidth', { value: 1440 });
  Object.defineProperty(container, 'clientHeight', { value: 796 });
  return container;
}

function countAnimated(container: HTMLElement, selector: string): number {
  return [...container.querySelectorAll(selector)].filter(
    element => fakeGetAnimations.call(element).length > 0,
  ).length;
}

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
    expect(countAnimated(container, '.hero-atom-dot, .hero-trail')).toBe(0);
  });
});
