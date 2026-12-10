import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AtomField } from './atom-field';
import { createContainer, STEADY } from './atom-field.fixture';
import { installFakeAnimations, type FakeAnimations } from './fake-animations';
import { createRandom } from './twinkle';

let animations: FakeAnimations;

const flush = (): Promise<void> => animations.flush();

describe('AtomField split', () => {
  beforeEach(() => {
    animations = installFakeAnimations();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    animations.restore();
  });

  // Finishes the running animations and lets the start offset of the fragments pass
  const step = async (): Promise<void> => {
    await Promise.all([flush(), vi.advanceTimersByTimeAsync(300)]);
  };
  const splitting = { splitChance: 1, splitCooldownMs: 0, now: (): number => Date.now() };

  it('lets splits overlap only as far as the pools have room', async () => {
    const field = new AtomField(createContainer(), createRandom(14), {
      ...splitting,
      lifespanHops: [1000, 1000],
    });
    let maxWalkers = 0;
    field.start();
    for (let index = 0; index < 40; index++) {
      await step();
      maxWalkers = Math.max(maxWalkers, field.walkerCount);
    }
    // 9 walkers hold 18 of 40 trails; every running split needs 6 more for its 3 fragments
    expect(maxWalkers).toBeGreaterThan(9);
    expect(maxWalkers).toBeLessThanOrEqual(9 + 3 * Math.floor((40 - 18) / 6));
    field.stop();
  });

  it('ends the walker in the split and fades its dot only after the flash', async () => {
    const field = new AtomField(createContainer(), createRandom(14), {
      ...splitting,
      lifespanHops: [1000, 1000],
    });
    const animate = vi.spyOn(Element.prototype, 'animate');
    field.start();
    let flash: Animation | undefined;
    for (let index = 0; index < 40 && !flash; index++) {
      await step();
      flash = animate.mock.results
        .map(result => result.value as Animation)
        .find((_, call) => (animate.mock.calls[call][0] as Keyframe[]).some(f => f['scale']));
    }
    // The walk ended right after the split, but the flash still runs
    expect(flash?.playState).toBe('running');
    await step();
    // Cancelled while running, finished would reject
    await expect(flash?.finished).resolves.toBeUndefined();
    field.stop();
  });

  it('lights dots only for walkers, never for the fragments of a split', async () => {
    const animate = vi.spyOn(Element.prototype, 'animate');
    // Walkers that end in a split do not come back during the test, so only 4 walkers start
    const field = new AtomField(createContainer(), createRandom(3), {
      ...STEADY,
      ...splitting,
      respawnDelayMs: [1e6, 1e6],
    });
    field.start();
    for (let index = 0; index < 20; index++) {
      await step();
    }
    field.stop();
    const calls = animate.mock.calls.map(([frames, options]) => ({
      frames: frames as Keyframe[],
      duration: Number((options as KeyframeAnimationOptions).duration),
    }));
    const lights = calls.filter(
      call => call.frames.at(-1)?.['opacity'] === 1 && call.duration === 500,
    );
    // A walker lights a dot when it starts and when its tail starts to follow after a hop
    const walkerTails = calls.filter(
      call => String(call.frames[0]['transform']).startsWith('translate') && call.duration >= 1600,
    );
    expect(calls.some(call => call.duration < 1600)).toBe(true);
    expect(lights).toHaveLength(4 + walkerTails.length);
  });

  it('splits only where a walker runs into the line of another one', async () => {
    const field = new AtomField(createContainer(), createRandom(14), {
      ...STEADY,
      ...splitting,
      maxWalkers: 1,
    });
    field.start();
    for (let index = 0; index < 40; index++) {
      await step();
      expect(field.walkerCount).toBe(1);
    }
    field.stop();
  });

  it('lets every fragment walk 1 to 3 hops', async () => {
    const draws: number[] = [];
    const durations: number[] = [];
    for (let seed = 1; seed <= 30; seed++) {
      // An endless cooldown allows one split only, so every fragment draw is its own
      const field = new AtomField(createContainer(), createRandom(seed), {
        ...STEADY,
        ...splitting,
        splitCooldownMs: Number.POSITIVE_INFINITY,
      });
      const animate = vi.spyOn(Element.prototype, 'animate');
      field.start();
      for (let index = 0; index < 20; index++) {
        await step();
      }
      field.stop();
      // Fragments start with hops of 800-1040 ms and get faster, walkers take 1600-2200 ms
      const fragmentDraws = animate.mock.calls
        .filter(([frames]) => (frames as Keyframe[]).some(frame => frame.offset === 0.3))
        .map(([, options]) => Number((options as KeyframeAnimationOptions).duration))
        .filter(duration => duration < 1600);
      draws.push(fragmentDraws.length);
      durations.push(...fragmentDraws);
      animate.mockRestore();
    }
    const splits = draws.filter(count => count > 0);
    // Two or three fragments (near the edge a jump can leave the bounds) with 1-3 hops each;
    // more than 6 draws needs a 3-hop fragment, so a range of 1-2 would fail
    expect(splits.length).toBeGreaterThan(10);
    expect(Math.min(...splits)).toBeGreaterThanOrEqual(2);
    expect(Math.max(...splits)).toBeGreaterThan(6);
    expect(Math.max(...splits)).toBeLessThanOrEqual(9);
    // Third hops run at 0.65 * 0.65 of the first one
    expect(Math.min(...durations)).toBeLessThan(1040 * 0.65 * 0.65 + 1);
  });

  it('fades every fragment out on its last hop, without a tail that stops on a dot', async () => {
    let retracted = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const field = new AtomField(createContainer(), createRandom(seed), {
        ...STEADY,
        ...splitting,
        splitCooldownMs: Number.POSITIVE_INFINITY,
      });
      const animate = vi.spyOn(Element.prototype, 'animate');
      field.start();
      for (let index = 0; index < 20; index++) {
        await step();
      }
      field.stop();
      const fragmentCalls = animate.mock.calls
        .map(([frames, options]) => ({
          frames: frames as Keyframe[],
          options: options as KeyframeAnimationOptions,
        }))
        .filter(call => Number(call.options.duration) < 1600);
      const draws = fragmentCalls.filter(call => call.frames.some(frame => frame.offset === 0.3));
      const fades = draws.filter(
        call => call.frames.at(-1)?.['opacity'] === 0 && call.options.easing === 'ease-in',
      );
      const tails = fragmentCalls.filter(call =>
        String(call.frames[0]['transform']).startsWith('translate'),
      );
      animate.mockRestore();
      if (draws.length === 0) {
        continue;
      }
      // One fading hop per fragment; every earlier hop keeps its tail
      expect(fades.length).toBeGreaterThanOrEqual(2);
      expect(fades.length).toBeLessThanOrEqual(3);
      expect(tails).toHaveLength(draws.length - fades.length);
      // The head stops in the last gap, short of the target dot
      for (const fade of fades) {
        const scale = Number(/\(([\d.]+)\)/.exec(String(fade.frames.at(-1)?.['transform']))?.[1]);
        expect(scale).toBeGreaterThanOrEqual(0.2);
        expect(scale).toBeLessThan(1);
      }
      retracted += tails.length;
    }
    expect(retracted).toBeGreaterThan(0);
  });
});
