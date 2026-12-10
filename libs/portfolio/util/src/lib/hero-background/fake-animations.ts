export type FakeAnimation = {
  playState: AnimationPlayState;
  keyframes: Keyframe[];
  finished: Promise<void>;
  finish: () => void;
  cancel: () => void;
  pause: () => void;
  play: () => void;
};

export type FakeAnimations = {
  // Finishes every running animation, then waits one task, so the code can start the next ones
  flush: () => Promise<void>;
  // Animations created since the last flush
  pending: () => FakeAnimation[];
  // Animations on the element, like getAnimations()
  of: (element: Element) => FakeAnimation[];
  // How often play() rewound a finished animation; the real API plays it again from the start
  replayedFinished: () => number;
  restore: () => void;
};

/*
 * jsdom has no Web Animations API. This fake replaces animate() and getAnimations() on Element.
 * It finishes animations only when the test says so and, like fill: forwards, keeps a finished
 * animation on its element until it is cancelled.
 */
export function installFakeAnimations(): FakeAnimations {
  const prototype = Element.prototype as unknown as Record<string, unknown>;
  const active = new Map<Element, FakeAnimation[]>();
  let pending: FakeAnimation[] = [];
  let replayed = 0;

  const of = (element: Element): FakeAnimation[] => [...(active.get(element) ?? [])];

  function animate(this: Element, keyframes: Keyframe[]): FakeAnimation {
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
          of(this).filter(item => item !== animation),
        );
      },
      pause: () => {
        animation.playState = 'paused';
      },
      play: () => {
        if (animation.playState === 'finished') {
          replayed++;
        }
        animation.playState = 'running';
      },
    };
    active.set(this, [...of(this), animation]);
    pending.push(animation);
    return animation;
  }

  prototype['animate'] = animate;
  prototype['getAnimations'] = function (this: Element): FakeAnimation[] {
    return of(this);
  };

  return {
    flush: async (): Promise<void> => {
      const batch = pending.filter(animation => animation.playState === 'running');
      pending = pending.filter(animation => !batch.includes(animation));
      for (const animation of batch) {
        animation.finish();
      }
      await new Promise(resolve => setTimeout(resolve, 0));
    },
    pending: () => [...pending],
    of,
    replayedFinished: () => replayed,
    restore: (): void => {
      delete prototype['animate'];
      delete prototype['getAnimations'];
    },
  };
}
