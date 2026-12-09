import {
  firstHit,
  fragmentJumps,
  isInside,
  nextCell,
  randomCellInside,
  randomGait,
  walkersForArea,
  type Bounds,
  type Cell,
  type Gait,
  type Line,
} from './hero-dots';
import { Pool } from './hero-pool';
import { trailSegment, type TrailSegment } from './hero-trail-segment';

// Inclusive range from which a value is drawn at random
export type Range = readonly [min: number, max: number];

export type AtomFieldOptions = {
  // The field runs between MIN_WALKERS and this many walkers, by the size of the visible area
  maxWalkers: number;
  // Chance that a hit on the visible line of another walker splits the atom
  splitChance: number;
  splitCooldownMs: number;
  startDelayMs: number;
  startStaggerMs: number;
  // A walker lives this many hops; then it fades out and the next one appears after a pause
  lifespanHops: Range;
  respawnDelayMs: Range;
  now: () => number;
};

type Walker = {
  cell: Cell;
  next?: Cell;
  lastJump?: Cell;
  // Only generation 0 can split an atom, so fragments never start a chain reaction
  generation: 0 | 1;
  hopsLeft: number;
  duration: number;
  peak: number;
  gait: Gait;
  dot: Element | null;
};

const DEFAULT_OPTIONS: AtomFieldOptions = {
  maxWalkers: 9,
  splitChance: 1,
  splitCooldownMs: 3000,
  startDelayMs: 0,
  startStaggerMs: 0,
  lifespanHops: [6, 20],
  respawnDelayMs: [500, 3000],
  now: () => performance.now(),
};

const DEFAULT_GAP_PX = 22;
const MIN_WALKERS = 4;
// The tail of the line before the current one can still be visible, so a walker keeps two
const LINES_PER_WALKER = 2;
const EASING = 'cubic-bezier(0.37, 0, 0.63, 1)';
const FRAGMENT_PEAK = 0.9;
const FRAGMENT_HOPS: Range = [1, 3];
const FRAGMENT_DURATION_MS: Range = [900, 1500];
// Fragments leave one after another, so the split does not look like one rigid shape
const FRAGMENT_START_SPREAD_MS = 250;
const SPLIT_FLASH_SCALE = 2.8;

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
 *   for the current area (`walkersForArea()`) waits instead, so a resize changes the count.
 * - `hop()` draws a trail to the next dot; its tail follows while the next trail is drawn.
 * - `split()` breaks the atom where a walker runs into the visible line of another one
 *   (`firstHit()`): the walker goes on as one fragment, the others walk off as short random
 *   snakes of 1-3 hops. One split at a time and fragments never split, so there is no chain
 *   reaction.
 * - All elements come from fixed pools that the template renders, so the field never adds DOM.
 * - Only `transform` and `opacity` are animated, so the compositor runs the field. `pause()`
 *   holds every animation, and the walkers wait on `finished` until `resume()`.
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
  private activeFragments = 0;
  private lastSplitAt = Number.NEGATIVE_INFINITY;
  private activeWalkers = 0;
  private readonly lines = new Map<Walker, Line[]>();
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

  // Time of the animations: it stands still while paused, like the lines on the screen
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
    return {
      cell: randomCellInside(this.bounds(), this.random),
      generation: 0,
      hopsLeft: this.between(this.options.lifespanHops, true),
      duration: 1600 + this.random() * 600,
      peak: 1,
      gait: randomGait(this.random),
      dot: null,
    };
  }

  private between([min, max]: Range, whole = false): number {
    return whole
      ? min + Math.floor(this.random() * (max - min + 1))
      : min + this.random() * (max - min);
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
      void this.live(slot, this.between(this.options.respawnDelayMs));
    }
  }

  private async run(walker: Walker): Promise<void> {
    this.activeWalkers++;
    this.lines.set(walker, []);
    walker.dot = this.light(walker.cell);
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
    const planned =
      walker.next ??
      nextCell(walker.cell, walker.lastJump, this.bounds(), this.random, walker.gait);
    walker.next = undefined;
    // The hop ends where it hits a line, so the split happens right on that line
    const hit = this.findHit(walker, planned);
    await this.hop(walker, hit ?? planned);
    walker.hopsLeft--;
    // Another split may have started during the hop, so the rules are checked again
    if (hit && this.canSplit()) {
      this.split(walker);
    }
    await this.walk(walker);
  }

  private findHit(walker: Walker, target: Cell): Cell | undefined {
    if (walker.generation !== 0 || this.options.splitChance <= 0 || !this.canSplit()) {
      return undefined;
    }
    const others = [...this.lines].flatMap(([other, lines]) => (other === walker ? [] : lines));
    const hit = firstHit(walker.cell, target, this.clock(), walker.duration, others);
    return hit && this.random() < this.options.splitChance ? hit : undefined;
  }

  private async hop(walker: Walker, target: Cell): Promise<void> {
    const jump = { x: target.x - walker.cell.x, y: target.y - walker.cell.y };
    const trail = this.trails.acquire();
    if (trail) {
      this.remember(walker, target);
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
          { transform: `scale${segment.axis}(1)`, opacity: walker.peak },
        ],
        { duration: walker.duration, easing: EASING, fill: 'forwards' },
      );
      await draw.finished;
      this.retract(trail, segment, walker);
    } else {
      await this.delay(walker.duration);
    }
    // The head entered the target dot and the tail leaves the previous one
    if (walker.dot) {
      this.dim(walker.dot);
    }
    walker.dot = this.light(target);
    walker.lastJump = jump;
    walker.cell = target;
  }

  private remember(walker: Walker, target: Cell): void {
    const lines = this.lines.get(walker);
    lines?.push({
      from: walker.cell,
      to: target,
      startMs: this.clock(),
      durationMs: walker.duration,
    });
    lines?.splice(0, Math.max(0, lines.length - LINES_PER_WALKER));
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

  private light(cell: Cell): HTMLElement | null {
    const dot = this.dots.acquire();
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
      this.activeFragments === 0 &&
      this.options.now() - this.lastSplitAt >= this.options.splitCooldownMs &&
      this.trails.size >= 6 &&
      // Three fragment snakes can hold two dots each while they fade
      this.dots.size >= 6
    );
  }

  private split(walker: Walker): void {
    const bounds = this.bounds();
    const jumps = fragmentJumps(this.random, walker.lastJump).filter(jump =>
      isInside({ x: walker.cell.x + jump.x, y: walker.cell.y + jump.y }, bounds),
    );
    if (jumps.length < 2) {
      return;
    }
    // The fragment closest to the old direction carries the walk on, like momentum
    const last = walker.lastJump ?? { x: 0, y: 0 };
    jumps.sort((a, b) => b.x * last.x + b.y * last.y - (a.x * last.x + a.y * last.y));
    const [carrier, ...fragments] = jumps;

    this.lastSplitAt = this.options.now();
    if (walker.dot) {
      this.animate(
        walker.dot,
        [
          { scale: 1 },
          { scale: SPLIT_FLASH_SCALE, offset: 0.25 },
          { scale: SPLIT_FLASH_SCALE, offset: 0.4 },
          { scale: 1 },
        ],
        { duration: 1100, easing: 'ease-out' },
      );
    }
    walker.next = { x: walker.cell.x + carrier.x, y: walker.cell.y + carrier.y };

    for (const jump of fragments) {
      this.activeFragments++;
      void this.runFragment({
        cell: { ...walker.cell },
        next: { x: walker.cell.x + jump.x, y: walker.cell.y + jump.y },
        generation: 1,
        hopsLeft: this.between(FRAGMENT_HOPS, true),
        duration: this.between(FRAGMENT_DURATION_MS),
        peak: FRAGMENT_PEAK,
        // The first hop leaves the split along the grid; then every fragment walks its own way
        gait: randomGait(this.random),
        dot: null,
      }).finally(() => {
        this.activeFragments--;
        if (this.activeFragments === 0) {
          this.lastSplitAt = this.options.now();
        }
      });
    }
  }

  private async runFragment(fragment: Walker): Promise<void> {
    try {
      await this.delay(this.random() * FRAGMENT_START_SPREAD_MS);
    } catch {
      return;
    }
    await this.run(fragment);
  }
}
