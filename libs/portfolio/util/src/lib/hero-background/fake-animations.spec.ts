import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installFakeAnimations, type FakeAnimations } from './fake-animations';

describe('installFakeAnimations', () => {
  let animations: FakeAnimations;
  let element: HTMLElement;

  beforeEach(() => {
    animations = installFakeAnimations();
    element = document.createElement('div');
  });

  afterEach(() => {
    animations.restore();
  });

  it('keeps an animation running until flush and then on its element as finished', async () => {
    const animation = element.animate([{ opacity: 0 }, { opacity: 1 }]);

    expect(animations.pending()).toHaveLength(1);
    expect(animation.playState).toBe('running');

    await animations.flush();
    await expect(animation.finished).resolves.toBeUndefined();
    expect(animation.playState).toBe('finished');
    expect(animations.pending()).toHaveLength(0);
    expect(element.getAnimations()).toEqual([animation]);
  });

  it('rejects finished and removes the animation on cancel', async () => {
    const animation = element.animate([{ opacity: 0 }]);

    animation.cancel();
    animation.cancel();

    await expect(animation.finished).rejects.toThrow('Aborted');
    expect(animation.playState).toBe('idle');
    expect(animations.of(element)).toHaveLength(0);
  });

  it('holds a paused animation on flush and counts a replay of a finished one', async () => {
    const paused = element.animate([{ opacity: 0 }]);
    paused.pause();
    await animations.flush();
    expect(paused.playState).toBe('paused');

    paused.play();
    await animations.flush();
    expect(animations.replayedFinished()).toBe(0);

    paused.play();
    expect(animations.replayedFinished()).toBe(1);
  });

  it('removes the fake from Element on restore', () => {
    animations.restore();

    expect('animate' in element).toBe(false);
    expect('getAnimations' in element).toBe(false);
    animations = installFakeAnimations();
  });
});
