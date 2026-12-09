import {
  fragmentJumps,
  isInside,
  nextCell,
  randomCellInside,
  type Bounds,
  type Cell,
} from './hero-dots';

export type AtomFieldOptions = {
  walkers: number;
  splitChance: number;
  splitCooldownMs: number;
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
  dot: Element | null;
};

const DEFAULT_OPTIONS: AtomFieldOptions = {
  walkers: 4,
  splitChance: 0.12,
  splitCooldownMs: 3000,
  now: () => performance.now(),
};

const DEFAULT_GAP_PX = 22;
const EASING = 'cubic-bezier(0.37, 0, 0.63, 1)';
const FRAGMENT_PEAK = 0.7;
const SPLIT_FLASH_SCALE = 2.2;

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

/*
 * Walkers move like snakes from dot to dot: the head draws the next segment while the tail of
 * the previous one follows. A walker can split an atom: it ends there, one fragment carries the
 * walk on and the others fade out after 1-2 jumps. All elements come from fixed pools that the
 * template renders, so even a bug in the split rules cannot flood the page.
 */
export class AtomField {
  private readonly options: AtomFieldOptions;
  private readonly lineElements: SVGLineElement[];
  private readonly dotElements: HTMLElement[];
  private readonly lines: Pool<SVGLineElement>;
  private readonly dots: Pool<HTMLElement>;
  private gapPx = DEFAULT_GAP_PX;
  private stopped = false;
  private activeFragments = 0;
  private lastSplitAt = Number.NEGATIVE_INFINITY;
  private activeWalkers = 0;

  constructor(
    private readonly container: HTMLElement,
    private readonly random: () => number,
    options: Partial<AtomFieldOptions> = {},
  ) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.lineElements = [...container.querySelectorAll<SVGLineElement>('.hero-trail')];
    this.dotElements = [...container.querySelectorAll<HTMLElement>('.hero-atom-dot')];
    this.lines = new Pool(this.lineElements);
    this.dots = new Pool(this.dotElements);
  }

  get walkerCount(): number {
    return this.activeWalkers;
  }

  start(): void {
    const gap = Number.parseFloat(
      getComputedStyle(this.container).getPropertyValue('--hero-dot-gap'),
    );
    this.gapPx = gap > 0 ? gap : DEFAULT_GAP_PX;
    for (let index = 0; index < this.options.walkers; index++) {
      void this.run({
        cell: randomCellInside(this.bounds(), this.random),
        generation: 0,
        hopsLeft: Number.POSITIVE_INFINITY,
        duration: 1600 + this.random() * 600,
        peak: 1,
        dot: null,
      });
    }
  }

  stop(): void {
    this.stopped = true;
    for (const element of [...this.lineElements, ...this.dotElements]) {
      for (const animation of element.getAnimations()) {
        animation.cancel();
      }
    }
  }

  // Inside the visible part of the background mask (ellipse 55% 42% at 50% 42%), with a margin
  private bounds(): Bounds {
    const width = this.container.clientWidth / this.gapPx;
    const height = this.container.clientHeight / this.gapPx;
    return { cx: width * 0.5, cy: height * 0.42, rx: width * 0.41, ry: height * 0.31 };
  }

  private center(cells: number): number {
    return (cells + 0.5) * this.gapPx;
  }

  private async run(walker: Walker): Promise<void> {
    this.activeWalkers++;
    walker.dot = this.light(walker.cell);
    try {
      while (!this.stopped && walker.hopsLeft > 0) {
        const target =
          walker.next ?? nextCell(walker.cell, walker.lastJump, this.bounds(), this.random);
        walker.next = undefined;
        await this.hop(walker, target);
        walker.hopsLeft--;
        if (walker.generation === 0 && this.canSplit()) {
          this.split(walker);
        }
      }
      if (walker.dot) {
        this.dim(walker.dot);
      }
    } catch {
      // stop() cancelled the animation this walker waited for
    } finally {
      this.activeWalkers--;
    }
  }

  private async hop(walker: Walker, target: Cell): Promise<void> {
    const jump = { x: target.x - walker.cell.x, y: target.y - walker.cell.y };
    const line = this.lines.acquire();
    if (line) {
      const length = Math.ceil(Math.hypot(jump.x, jump.y) * this.gapPx);
      line.setAttribute('x1', String(this.center(walker.cell.x)));
      line.setAttribute('y1', String(this.center(walker.cell.y)));
      line.setAttribute('x2', String(this.center(target.x)));
      line.setAttribute('y2', String(this.center(target.y)));
      line.style.strokeDasharray = `${length}px`;
      const draw = line.animate(
        [
          { strokeDashoffset: `${length}px`, opacity: 0 },
          { opacity: walker.peak, offset: 0.3 },
          { strokeDashoffset: '0px', opacity: walker.peak },
        ],
        { duration: walker.duration, easing: EASING, fill: 'forwards' },
      );
      await draw.finished;
      this.retract(line, length, walker);
    } else {
      await new Promise(resolve => setTimeout(resolve, walker.duration));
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
  private retract(line: SVGLineElement, length: number, walker: Walker): void {
    const retract = line.animate(
      [
        { strokeDashoffset: '0px', opacity: walker.peak },
        { opacity: walker.peak, offset: 0.5 },
        { strokeDashoffset: `${-length}px`, opacity: 0 },
      ],
      { duration: walker.duration, easing: EASING, fill: 'forwards' },
    );
    cancelOthers(line, retract);
    retract.finished.then(() => this.lines.release(line), ignoreCancel);
  }

  private light(cell: Cell): HTMLElement | null {
    const dot = this.dots.acquire();
    if (!dot) {
      return null;
    }
    dot.style.translate = `${cell.x * this.gapPx}px ${cell.y * this.gapPx}px`;
    dot.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 500,
      easing: 'ease-out',
      fill: 'forwards',
    });
    return dot;
  }

  private dim(dot: Element): void {
    const from = getComputedStyle(dot).opacity;
    const fade = dot.animate([{ opacity: from }, { opacity: 0 }], {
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
      this.lines.size >= 6 &&
      this.dots.size >= 3 &&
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
    walker.dot?.animate([{ scale: 1 }, { scale: SPLIT_FLASH_SCALE }, { scale: 1 }], {
      duration: 900,
      easing: 'ease-out',
    });
    walker.next = { x: walker.cell.x + carrier.x, y: walker.cell.y + carrier.y };

    for (const jump of fragments) {
      this.activeFragments++;
      void this.run({
        cell: { ...walker.cell },
        next: { x: walker.cell.x + jump.x, y: walker.cell.y + jump.y },
        generation: 1,
        hopsLeft: 1 + Math.floor(this.random() * 2),
        duration: 1100 + this.random() * 300,
        peak: FRAGMENT_PEAK,
        dot: null,
      }).finally(() => {
        this.activeFragments--;
        if (this.activeFragments === 0) {
          this.lastSplitAt = this.options.now();
        }
      });
    }
  }
}
