import { walkersForArea, type Bounds, type Cell } from './grid';
import { anyHit, hitOwners, lineHits, sparkHits, type Line } from './hits';
import {
  between,
  keepLast,
  lastHopEnd,
  planFragments,
  planHop,
  planWalker,
  type Range,
  type WalkerState,
  type World,
} from './plan';
import { Pool } from './pool';
import { readSparks } from './sparks';
import { trailSegment, type TrailSegment } from './trail-segment';

export type AtomFieldOptions = {
  maxWalkers: number;
  splitChance: number;
  splitCooldownMs: number;
  startDelayMs: number;
  startStaggerMs: number;
  // A walker lives this many hops; then it fades out and the next one appears after a pause
  lifespanHops: Range;
  respawnDelayMs: Range;
  now: () => number;
};

type Walker = WalkerState & {
  hopsLeft: number;
  speedUp: number;
  peak: number;
  dot: Element | null;
  lastGapShare: number;
};

const DEFAULT_OPTIONS: AtomFieldOptions = {
  maxWalkers: 9,
  splitChance: 1,
  splitCooldownMs: 2000,
  startDelayMs: 0,
  startStaggerMs: 0,
  lifespanHops: [6, 20],
  respawnDelayMs: [500, 3000],
  now: () => performance.now(),
};

const DEFAULT_GAP_PX = 22;
const MIN_WALKERS = 4;
const LINES_PER_WALKER = 2;
const EASING = 'cubic-bezier(0.37, 0, 0.63, 1)';
const FADE_EASING = 'ease-in';
const FRAGMENT_SPEED_UP = 0.65;
const SPLIT_FLASH_SCALE = 3.4;

function cancelOthers(element: Element, keep: Animation): void {
  for (const animation of element.getAnimations()) {
    if (animation !== keep) {
      animation.cancel();
    }
  }
}

function ignoreCancel(): void {
  // A cancelled animation rejects its promise; stop() cancels on purpose
}

function aborted(): DOMException {
  return new DOMException('The atom field was stopped', 'AbortError');
}

/**
 * Walkers move like snakes from dot to dot on the grid of the hero background.
 *
 * - `start()` opens `maxWalkers` slots. A slot (`live()`) runs a walker for a random number of
 *   hops, then starts the next one on a new cell after a random pause. A slot above the count
 *   for the current area (`walkersForArea()`, 4 at least) waits instead, so a resize changes
 *   the count.
 * - `hop()` draws a trail to the next dot; its tail follows while the next trail is drawn. A
 *   walker keeps its last two lines, because the tail of the older one can still be visible.
 * - `planHop()` (plan.ts) plans each hop from a snapshot of the field (`world()`) and looks
 *   for a collision: the visible line of another walker or a bright twinkling dot on the way. In
 *   some hops the walker also turns toward a hit within reach, so collisions do not depend on
 *   luck alone. The hop is cut at the hit.
 * - `split()` ends the walker at the hit, and the walker it hit after its current hop. Up to 3
 *   fragments leave one after another in the other directions: brighter trails, no lit dots,
 *   1-3 hops, each hop faster (`speedUp`). The last hop of a fragment fades out on the way,
 *   ends at a random point between two dots and leaves no line to hit, so the fragment does not
 *   stop on a dot. The split dot fades only after its flash, because `dim()` would cancel the
 *   flash. Fragments never split, so there is no chain reaction; splits may overlap after the
 *   cooldown, as long as the trail pool has room.
 * - All elements come from fixed pools that the template renders, so the field never adds DOM.
 * - Only `transform` and `opacity` are animated, so the compositor runs the field. `pause()`
 *   holds every animation and the clock of the lines (`clock()`), and the walkers wait on
 *   `finished` until `resume()`.
 */
export class AtomField {
  private readonly options: AtomFieldOptions;
  private readonly trailElements: HTMLElement[];
  private readonly dotElements: HTMLElement[];
  private readonly trails: Pool<HTMLElement>;
  private readonly dots: Pool<HTMLElement>;
  private gapPx = DEFAULT_GAP_PX;
  private stopped = false;
  private paused = false;
  private resumeWaiters: (() => void)[] = [];
  private lastSplitAt = Number.NEGATIVE_INFINITY;
  private activeWalkers = 0;
  private readonly lines = new Map<Walker, readonly Line[]>();
  private pausedAt = 0;
  private pausedTotalMs = 0;

  constructor(
    private readonly container: HTMLElement,
    private readonly random: () => number,
    options: Partial<AtomFieldOptions> = {},
  ) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.trailElements = [...container.querySelectorAll<HTMLElement>('.hero-trail')];
    this.dotElements = [...container.querySelectorAll<HTMLElement>('.hero-atom-dot')];
    this.trails = new Pool(this.trailElements);
    this.dots = new Pool(this.dotElements);
  }

  get walkerCount(): number {
    return this.activeWalkers;
  }

  start(after?: Promise<unknown>): void {
    const gap = Number.parseFloat(
      getComputedStyle(this.container).getPropertyValue('--hero-dot-gap'),
    );
    this.gapPx = gap > 0 ? gap : DEFAULT_GAP_PX;
    for (let slot = 0; slot < this.options.maxWalkers; slot++) {
      void this.live(slot, this.options.startDelayMs + slot * this.options.startStaggerMs, after);
    }
  }

  stop(): void {
    this.stopped = true;
    for (const animation of this.animations()) {
      animation.cancel();
    }
    this.wakeWaiters();
  }

  // The walkers wait on finished, which stays pending while their animations are paused
  pause(): void {
    if (this.paused || this.stopped) {
      return;
    }
    this.paused = true;
    this.pausedAt = this.options.now();
    for (const animation of this.animations()) {
      if (animation.playState === 'running') {
        animation.pause();
      }
    }
  }

  resume(): void {
    if (!this.paused || this.stopped) {
      return;
    }
    this.paused = false;
    this.pausedTotalMs += this.options.now() - this.pausedAt;
    for (const animation of this.animations()) {
      // Only paused ones: play() on a finished animation rewinds it and plays it again
      if (animation.playState === 'paused') {
        animation.play();
      }
    }
    this.wakeWaiters();
  }

  private animations(): Animation[] {
    return [...this.trailElements, ...this.dotElements].flatMap(element => element.getAnimations());
  }

  private clock(): number {
    return (this.paused ? this.pausedAt : this.options.now()) - this.pausedTotalMs;
  }

  private wakeWaiters(): void {
    const waiters = this.resumeWaiters;
    this.resumeWaiters = [];
    for (const wake of waiters) {
      wake();
    }
  }

  // A finished callback can start the next hop right after pause(), so new animations check it too
  private animate(
    element: Element,
    keyframes: Keyframe[],
    options: KeyframeAnimationOptions,
  ): Animation {
    const animation = element.animate(keyframes, options);
    if (this.paused) {
      animation.pause();
    }
    return animation;
  }

  private async delay(ms: number): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, ms));
    // A pause() after the wake-up is covered by animate(), which starts the next hop paused
    if (this.paused && !this.stopped) {
      await new Promise<void>(resolve => this.resumeWaiters.push(resolve));
    }
    if (this.stopped) {
      throw aborted();
    }
  }

  // Inside the visible part of the background mask (ellipse 55% 42% at 50% 42%), with a margin
  private bounds(): Bounds {
    const width = this.container.clientWidth / this.gapPx;
    const height = this.container.clientHeight / this.gapPx;
    return { cx: width * 0.5, cy: height * 0.42, rx: width * 0.41, ry: height * 0.31 };
  }

  private wantedWalkers(): number {
    const { rx, ry } = this.bounds();
    return walkersForArea(Math.PI * rx * ry, MIN_WALKERS, this.options.maxWalkers);
  }

  // The cell is chosen after the wait, so a resize during the wait moves the start too
  private newWalker(): Walker {
    const { hops, ...walker } = planWalker(this.bounds(), this.options.lifespanHops, this.random);
    return { ...walker, hopsLeft: hops, speedUp: 1, peak: 1, dot: null, lastGapShare: 1 };
  }

  /*
   * One walker slot: the first walker waits for `after` and the start delay, every next one for a
   * random pause, and each appears on a new random cell. A slot that the area does not need waits
   * one more pause and asks again. delay() holds a wait while paused and ends it on stop(). The
   * next life starts without await, so the promise chain does not grow.
   */
  private async live(slot: number, delayMs: number, after?: Promise<unknown>): Promise<void> {
    try {
      if (after !== undefined) {
        await after;
      }
      if (delayMs > 0) {
        await this.delay(delayMs);
      }
    } catch {
      return;
    }
    if (this.stopped) {
      return;
    }
    if (slot < this.wantedWalkers()) {
      await this.run(this.newWalker());
    }
    if (!this.stopped) {
      void this.live(slot, between(this.options.respawnDelayMs, this.random));
    }
  }

  private async run(walker: Walker): Promise<void> {
    this.activeWalkers++;
    this.lines.set(walker, []);
    walker.dot = this.light(walker, walker.cell);
    try {
      await this.walk(walker);
      if (walker.dot) {
        this.dim(walker.dot);
      }
    } catch {
      // stop() cancelled the animation or the delay this walker waited for
    } finally {
      this.activeWalkers--;
      this.lines.delete(walker);
    }
  }

  private async walk(walker: Walker): Promise<void> {
    if (this.stopped || walker.hopsLeft <= 0) {
      return;
    }
    // The hop ends where it hits a line, so the split happens right on that line
    const { target, hit } = planHop(walker, this.world(walker), this.random);
    walker.next = undefined;
    await this.hop(walker, target, walker.generation === 1 && walker.hopsLeft === 1);
    walker.hopsLeft--;
    walker.duration *= walker.speedUp;
    // Another split may have started during the hop, so the rules are checked again
    if (hit && this.canSplit()) {
      this.split(walker);
    }
    await this.walk(walker);
  }

  private world(walker: Walker): World {
    const nowMs = this.clock();
    return {
      nowMs,
      bounds: this.bounds(),
      canSplit: this.canSplit(),
      splitChance: this.options.splitChance,
      hits: () =>
        anyHit(
          lineHits(this.lines, walker),
          sparkHits(readSparks(this.container, this.gapPx, nowMs)),
        ),
    };
  }

  private async hop(walker: Walker, target: Cell, fades = false): Promise<void> {
    const jump = { x: target.x - walker.cell.x, y: target.y - walker.cell.y };
    const trail = this.trails.acquire();
    if (trail) {
      // The hit test expects a tail that follows the head, and a fading trail has none
      if (!fades) {
        this.remember(walker, target);
      }
      trail.classList.toggle('hero-trail-fragment', walker.generation === 1);
      const segment = trailSegment(walker.cell, target, this.gapPx);
      trail.style.translate = `${segment.x}px ${segment.y}px`;
      trail.style.width = `${segment.width}px`;
      trail.style.height = `${segment.height}px`;
      trail.style.transformOrigin = segment.origin;
      // Only transform and opacity, so the compositor runs the trail without main-thread frames
      const draw = this.animate(
        trail,
        [
          { transform: `scale${segment.axis}(0)`, opacity: 0 },
          { opacity: walker.peak, offset: 0.3 },
          {
            transform: `scale${segment.axis}(${fades ? lastHopEnd(jump, walker.lastGapShare) : 1})`,
            opacity: fades ? 0 : walker.peak,
          },
        ],
        { duration: walker.duration, easing: fades ? FADE_EASING : EASING, fill: 'forwards' },
      );
      await draw.finished;
      if (fades) {
        this.trails.release(trail);
      } else {
        this.retract(trail, segment, walker);
      }
    } else {
      await this.delay(walker.duration);
    }
    // The head entered the target dot and the tail leaves the previous one
    if (walker.dot) {
      this.dim(walker.dot);
    }
    walker.dot = this.light(walker, target);
    walker.lastJump = jump;
    walker.cell = target;
  }

  private remember(walker: Walker, target: Cell): void {
    const lines = this.lines.get(walker);
    if (lines) {
      const line = {
        from: walker.cell,
        to: target,
        startMs: this.clock(),
        durationMs: walker.duration,
      };
      this.lines.set(walker, keepLast(lines, line, LINES_PER_WALKER));
    }
  }

  // The tail follows the head with the same duration, so the visible snake keeps its length
  private retract(trail: HTMLElement, segment: TrailSegment, walker: Walker): void {
    const { axis, shift } = segment;
    const retract = this.animate(
      trail,
      [
        { transform: `translate${axis}(0px) scale${axis}(1)`, opacity: walker.peak },
        { opacity: walker.peak, offset: 0.5 },
        { transform: `translate${axis}(${shift}px) scale${axis}(0)`, opacity: 0 },
      ],
      { duration: walker.duration, easing: EASING, fill: 'forwards' },
    );
    cancelOthers(trail, retract);
    retract.finished.then(() => this.trails.release(trail), ignoreCancel);
  }

  private light(walker: Walker, cell: Cell): HTMLElement | null {
    const dot = walker.generation === 0 ? this.dots.acquire() : undefined;
    if (!dot) {
      return null;
    }
    dot.style.translate = `${cell.x * this.gapPx}px ${cell.y * this.gapPx}px`;
    this.animate(dot, [{ opacity: 0 }, { opacity: 1 }], {
      duration: 500,
      easing: 'ease-out',
      fill: 'forwards',
    });
    return dot;
  }

  private dim(dot: Element): void {
    const from = getComputedStyle(dot).opacity;
    const fade = this.animate(dot, [{ opacity: from }, { opacity: 0 }], {
      duration: 1400,
      easing: 'ease-in-out',
      fill: 'forwards',
    });
    cancelOthers(dot, fade);
    fade.finished.then(() => this.dots.release(dot as HTMLElement), ignoreCancel);
  }

  private canSplit(): boolean {
    return (
      this.options.now() - this.lastSplitAt >= this.options.splitCooldownMs &&
      // Three fragment snakes hold up to two trails each
      this.trails.size >= 6
    );
  }

  private split(walker: Walker): void {
    const fragments = planFragments(walker.cell, walker.lastJump, this.bounds(), this.random);
    if (fragments.length === 0) {
      return;
    }
    this.lastSplitAt = this.options.now();
    walker.hopsLeft = 0;
    for (const other of hitOwners(this.lines, walker.cell, this.clock(), walker)) {
      other.hopsLeft = 0;
    }
    const dot = walker.dot;
    walker.dot = null;
    if (dot) {
      const flash = this.animate(
        dot,
        [
          { scale: 1 },
          { scale: SPLIT_FLASH_SCALE, offset: 0.2 },
          { scale: SPLIT_FLASH_SCALE, offset: 0.45 },
          { scale: 1 },
        ],
        { duration: 1300, easing: 'ease-out' },
      );
      flash.finished.then(() => this.dim(dot), ignoreCancel);
    }

    for (const { next, hops, durationMs, gait, startDelayMs, lastGapShare } of fragments) {
      void this.runFragment(startDelayMs, {
        cell: { ...walker.cell },
        next,
        generation: 1,
        hopsLeft: hops,
        duration: durationMs,
        speedUp: FRAGMENT_SPEED_UP,
        peak: 1,
        gait,
        dot: null,
        lastGapShare,
      });
    }
  }

  private async runFragment(delayMs: number, fragment: Walker): Promise<void> {
    try {
      await this.delay(delayMs);
    } catch {
      return;
    }
    await this.run(fragment);
  }
}
