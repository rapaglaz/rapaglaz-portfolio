import { NgOptimizedImage } from '@angular/common';
import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { TranslocoModule } from '@jsverse/transloco';
import { Badge } from '@rapaglaz/shared/ui';
import { AtomField } from './hero-atoms';
import { createRandom, createTwinkleDots, randomPointInMask } from './hero-dots';

const TWINKLE_DOT_COUNT = 36;
const DOTS_SEED = 2290;
// Enough for 4 walkers and one split at a time, with a margin
const ATOM_POOL_SIZE = 16;

const TWINKLE_DOTS = createTwinkleDots(TWINKLE_DOT_COUNT, createRandom(DOTS_SEED));

@Component({
  selector: 'app-hero',
  imports: [NgOptimizedImage, TranslocoModule, Badge],
  templateUrl: './hero.html',
  styleUrl: './hero.css',
})
export class Hero {
  readonly openToWork = input(false);
  readonly scrollCueClick = output();

  protected readonly avatarImage = './images/IMG_2290-384.webp';
  protected readonly twinkleDots = TWINKLE_DOTS;
  protected readonly atomPool = Array.from({ length: ATOM_POOL_SIZE }, (_, index) => index);

  private readonly destroyRef = inject(DestroyRef);
  private readonly dotsContainer = viewChild.required<ElementRef<HTMLElement>>('dots');

  constructor() {
    // Runs only in the browser, after hydration, so the prerendered HTML stays static
    afterNextRender(() => {
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      if (reduceMotion || typeof Element.prototype.animate !== 'function') {
        return;
      }
      const field = new AtomField(this.dotsContainer().nativeElement, Math.random);
      field.start();
      this.destroyRef.onDestroy(() => field.stop());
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
}
