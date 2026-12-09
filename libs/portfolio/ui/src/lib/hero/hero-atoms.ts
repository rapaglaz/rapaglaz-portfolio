import {
  fragmentJumps,
  isInside,
  nextCell,
  randomCellInside,
  randomGait,
  type Bounds,
  type Cell,
  type Gait,
} from './hero-dots';

// Inclusive range from which a value is drawn at random
export type Range = readonly [min: number, max: number];

export type AtomFieldOptions = {
  walkers: number;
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
  walkers: 7,
  splitChance: 0.16,
  splitCooldownMs: 3000,
  startDelayMs: 0,
  startStaggerMs: 0,
  lifespanHops: [6, 20],
  respawnDelayMs: [500, 3000],
  now: () => performance.now(),
};

const DEFAULT_GAP_PX = 22;
const EASING = 'cubic-bezier(0.37, 0, 0.63, 1)';
const FRAGMENT_PEAK = 0.9;
const FRAGMENT_HOPS: Range = [1, 3];
const FRAGMENT_DURATION_MS: Range = [900, 1500];
// Fragments leave one after another, so the split does not look like one rigid shape
const FRAGMENT_START_SPREAD_MS = 250;
const TRAIL_WIDTH_PX = 1;
const SPLIT_FLASH_SCALE = 2.8;

// Placement of a trail span and the values its animations need, all in pixels
export type TrailSegment = {
  x: number;
  y: number;
  width: number;
  height: number;
  origin: string;
  axis: 'X' | 'Y';
  shift: number;
};

/*
 * Walkers jump only along rows and columns, so every segment is a straight span. It covers both
 * dot centers plus half the line width at each end, like the round cap of a stroke. The head grows
 * from the start end; the tail moves by `shift` to the target while it shrinks.
 */
export function trailSegment(from: Cell, to: Cell, gapPx: number): TrailSegment {
  const horizontal = from.y === to.y;
  const cells = horizontal ? to.x - from.x : to.y - from.y;
  const length = Math.abs(cells) * gapPx;
  const forward = cells > 0;
  const half = TRAIL_WIDTH_PX / 2;
  let origin: string;
  if (horizontal) {
    origin = forward ? 'left center' : 'right center';
  } else {
    origin = forward ? 'center top' : 'center bottom';
  }
  return {
    x: (Math.min(from.x, to.x) + 0.5) * gapPx - half,
    y: (Math.min(from.y, to.y) + 0.5) * gapPx - half,
    width: horizontal ? length + TRAIL_WIDTH_PX : TRAIL_WIDTH_PX,
    height: horizontal ? TRAIL_WIDTH_PX : length + TRAIL_WIDTH_PX,
    origin,
    axis: horizontal ? 'X' : 'Y',
    shift: forward ? length : -length,
  };
}

class Pool<T extends Element> {
  private readonly free: T[];

  constructor(items: Iterable<T>) {
    this.free = [...items];
  }

  get size(): number {
    return this.free.length;
  }

  acquire(): T | undefined {
    return this.free.pop();
  }

  release(item: T): void {
    for (const animation of item.getAnimations()) {
      animation.cancel();
    }
    this.free.push(item);
  }
}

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
 * - `start()` opens one slot per walker. A slot (`live()`) runs a walker for a random number of
 *   hops, then starts the next one on a new cell after a random pause.
 * - `hop()` draws a trail to the next dot; its tail follows while the next trail is drawn.
 * - `split()` breaks the atom under a walker: the walker goes on as one fragment, the others walk
 *   off as short random snakes of 1-3 hops. One split at a time and fragments never split, so
 *   there is no chain reaction.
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
    for (let index = 0; index < this.options.walkers; index++) {
      void this.live(this.options.startDelayMs + index * this.options.startStaggerMs, after);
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
   * random pause, and each appears on a new random cell. delay() holds a wait while paused and
   * ends it on stop(). The next life starts without await, so the promise chain does not grow.
   */
  private async live(delayMs: number, after?: Promise<unknown>): Promise<void> {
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
    await this.run(this.newWalker());
    if (!this.stopped) {
      void this.live(this.between(this.options.respawnDelayMs));
    }
  }

  private async run(walker: Walker): Promise<void> {
    this.activeWalkers++;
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
    }
  }

  private async walk(walker: Walker): Promise<void> {
    if (this.stopped || walker.hopsLeft <= 0) {
      return;
    }
    const target =
      walker.next ??
      nextCell(walker.cell, walker.lastJump, this.bounds(), this.random, walker.gait);
    walker.next = undefined;
    await this.hop(walker, target);
    walker.hopsLeft--;
    if (walker.generation === 0 && this.canSplit()) {
      this.split(walker);
    }
    await this.walk(walker);
  }

  private async hop(walker: Walker, target: Cell): Promise<void> {
    const jump = { x: target.x - walker.cell.x, y: target.y - walker.cell.y };
    const trail = this.trails.acquire();
    if (trail) {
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
      this.dots.size >= 6 &&
      this.random() < this.options.splitChance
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
