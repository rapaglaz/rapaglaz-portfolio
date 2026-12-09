import { DOCUMENT, NgOptimizedImage } from '@angular/common';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TranslocoModule } from '@jsverse/transloco';
import { Badge } from '@rapaglaz/shared/ui';
import { AtomField } from './hero-atoms';
import { createRandom, createTwinkleDots, randomPointInMask } from './hero-dots';

const TWINKLE_DOT_COUNT = 36;
// The bright dots start at random within 4 s after the grid fade-in
const TWINKLE_START_SPREAD_S = 4;
const DOTS_SEED = 2290;
// A walker holds up to 2 trails and 2 dots: 9 walkers need 18, every running split up to 6 more
const ATOM_POOL_SIZE = 40;
// The walkers start one by one 3-3.5 s after the grid has faded in, when the first bright dots shine
const ATOM_START_DELAY_MS = 3000;
const ATOM_START_STAGGER_MS = 85;

const TWINKLE_DOTS = createTwinkleDots(
  TWINKLE_DOT_COUNT,
  createRandom(DOTS_SEED),
  TWINKLE_START_SPREAD_S,
);

/**
 * The first section: avatar, name, description and the animated dot background.
 *
 * The background starts in three steps: the grid fades in (CSS), the bright dots start one by one
 * (CSS, seeded delays), then `AtomField` starts the walkers. The walkers run only in the browser
 * and pause while `inView` is false or the tab is hidden; with reduced motion the background
 * stays static.
 */
@Component({
  selector: 'app-hero',
  imports: [NgOptimizedImage, TranslocoModule, Badge],
  templateUrl: './hero.html',
  styleUrl: './hero.css',
})
export class Hero {
  readonly openToWork = input(false);
  // The page knows when the hero is invisible: from lg it stays sticky under the sections
  readonly inView = input(true);
  readonly scrollCueClick = output();

  protected readonly avatarImage = './images/IMG_2290-384.webp';
  protected readonly twinkleDots = TWINKLE_DOTS;
  protected readonly atomPool = Array.from({ length: ATOM_POOL_SIZE }, (_, index) => index);

  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly dotsContainer = viewChild.required<ElementRef<HTMLElement>>('dots');
  private readonly tabVisible = signal(true);
  private readonly field = signal<AtomField | undefined>(undefined);

  protected readonly animating = computed(() => this.inView() && this.tabVisible());

  constructor() {
    // Runs only in the browser, after hydration, so the prerendered HTML stays static
    afterNextRender(() => this.startMotion());

    effect(() => {
      const field = this.field();
      if (this.animating()) {
        field?.resume();
      } else {
        field?.pause();
      }
    });
  }

  // Every cycle ends at opacity 0, so the dot moves to a new grid cell while it is invisible
  protected moveTwinkleDot(event: Event): void {
    const dot = event.target;
    if (!(dot instanceof HTMLElement) || !dot.classList.contains('hero-dot')) {
      return;
    }
    const { x, y } = randomPointInMask(Math.random);
    dot.style.setProperty('--dot-x', x);
    dot.style.setProperty('--dot-y', y);
  }

  private startMotion(): void {
    if (typeof Element.prototype.animate !== 'function') {
      return;
    }
    const document = this.document;
    const onVisibilityChange = (): void => {
      this.tabVisible.set(document.visibilityState !== 'hidden');
    };
    onVisibilityChange();
    document.addEventListener('visibilitychange', onVisibilityChange);

    const reduceMotion = document.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onMotionChange = (event: Pick<MediaQueryListEvent, 'matches'>): void => {
      this.field()?.stop();
      this.field.set(event.matches ? undefined : this.createField());
    };
    onMotionChange({ matches: reduceMotion?.matches ?? false });
    reduceMotion?.addEventListener?.('change', onMotionChange);

    this.destroyRef.onDestroy(() => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      reduceMotion?.removeEventListener?.('change', onMotionChange);
      this.field()?.stop();
    });
  }

  private createField(): AtomField {
    const container = this.dotsContainer().nativeElement;
    const field = new AtomField(container, Math.random, {
      startDelayMs: ATOM_START_DELAY_MS,
      startStaggerMs: ATOM_START_STAGGER_MS,
    });
    // Without subtree only the CSS fade-in of the grid, so the start does not depend on hydration time
    const gridFadeIn = container.getAnimations().map(animation => animation.finished);
    field.start(Promise.allSettled(gridFadeIn));
    return field;
  }
}
