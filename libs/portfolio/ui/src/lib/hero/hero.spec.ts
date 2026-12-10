import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AtomField } from '@rapaglaz/portfolio/util/hero-background';
import { provideTranslocoTesting } from '@rapaglaz/shared/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hero } from './hero';

describe('Hero', () => {
  let fixture: ComponentFixture<Hero>;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [Hero], providers: [provideTranslocoTesting()] });
    fixture = TestBed.createComponent(Hero);
    fixture.detectChanges();
  });

  it('renders the name in two parts and sets the first name in a lighter weight', () => {
    const element = fixture.nativeElement as HTMLElement;
    const firstName = element.querySelector('[data-testid="hero-firstname"]');
    const lastName = element.querySelector('[data-testid="hero-lastname"]');

    expect(firstName?.textContent?.trim()).toBe('Radek');
    expect(lastName?.textContent?.trim()).toBe('Glaz');
    expect(firstName?.classList.contains('font-medium')).toBe(true);
    expect(lastName?.classList.contains('font-medium')).toBe(false);
  });

  it('renders the scroll cue as a labelled button and reports clicks', () => {
    const element = fixture.nativeElement as HTMLElement;
    const cue = element.querySelector<HTMLButtonElement>('[data-testid="hero-scroll-cue"]');
    let clicks = 0;
    fixture.componentInstance.scrollCueClick.subscribe(() => clicks++);

    cue?.click();

    expect(cue?.tagName).toBe('BUTTON');
    expect(cue?.getAttribute('aria-label')).toBe('Scroll to About Me');
    expect(cue?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(clicks).toBe(1);
  });

  it('renders the availability badge only while openToWork is set', () => {
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('[data-testid="hero-badge-mobile"]')).toBeNull();

    fixture.componentRef.setInput('openToWork', true);
    fixture.detectChanges();

    expect(element.querySelector('[data-testid="hero-badge-mobile"]')?.textContent?.trim()).toBe(
      'Open to Work',
    );
    expect(element.querySelector('img')?.getAttribute('alt')).toBe('Radek Glaz');

    fixture.componentRef.setInput('openToWork', false);
    fixture.detectChanges();
    expect(element.querySelector('[data-testid="hero-badge-mobile"]')).toBeNull();
  });

  it('renders the twinkling dots hidden from assistive technology, inside the mask area and the same on every render', () => {
    const readDots = (host: HTMLElement): Record<'x' | 'y' | 'delay' | 'duration', number>[] =>
      Array.from(host.querySelectorAll<HTMLElement>('.hero-dot'), dot => ({
        x: Number.parseFloat(dot.style.getPropertyValue('--dot-x')),
        y: Number.parseFloat(dot.style.getPropertyValue('--dot-y')),
        delay: Number.parseFloat(dot.style.getPropertyValue('--dot-delay')),
        duration: Number.parseFloat(dot.style.getPropertyValue('--dot-duration')),
      }));
    const element = fixture.nativeElement as HTMLElement;
    const dots = readDots(element);

    const secondFixture = TestBed.createComponent(Hero);
    secondFixture.detectChanges();

    expect(element.querySelector('[data-testid="hero-dots"]')?.getAttribute('aria-hidden')).toBe(
      'true',
    );
    expect(dots).toHaveLength(36);
    for (const dot of dots) {
      expect(dot.x).toBeGreaterThanOrEqual(0);
      expect(dot.x).toBeLessThanOrEqual(100);
      expect(dot.y).toBeGreaterThanOrEqual(0);
      expect(dot.y).toBeLessThanOrEqual(100);
      expect(dot.delay).toBeGreaterThanOrEqual(0);
      expect(dot.delay).toBeLessThanOrEqual(4);
      expect(dot.duration).toBeGreaterThanOrEqual(6);
    }
    expect(readDots(secondFixture.nativeElement as HTMLElement)).toEqual(dots);
  });

  it('moves a twinkling dot to a new random position after each animation cycle', () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    const element = fixture.nativeElement as HTMLElement;
    const dot = element.querySelector<HTMLElement>('.hero-dot');
    const before = dot?.style.getPropertyValue('--dot-x');

    dot?.dispatchEvent(new Event('animationiteration', { bubbles: true }));
    random.mockRestore();

    expect(before).not.toBe('50.0%');
    expect(dot?.style.getPropertyValue('--dot-x')).toBe('50.0%');
    expect(dot?.style.getPropertyValue('--dot-y')).toBe('42.0%');
  });

  describe('atom field', () => {
    const prototype = Element.prototype as unknown as Record<string, unknown>;
    const originalMatchMedia = window.matchMedia;
    let animate: ReturnType<typeof vi.fn>;
    let motionFixture: ComponentFixture<Hero> | undefined;

    let motionListeners: ((event: { matches: boolean }) => void)[];
    let removeMotionListener: ReturnType<typeof vi.fn>;

    const renderWithMotion = (reduceMotion: boolean): HTMLElement => {
      motionListeners = [];
      removeMotionListener = vi.fn();
      window.matchMedia = vi.fn().mockReturnValue({
        matches: reduceMotion,
        addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) =>
          motionListeners.push(listener),
        removeEventListener: removeMotionListener,
      });
      motionFixture = TestBed.createComponent(Hero);
      motionFixture.detectChanges();
      return motionFixture.nativeElement as HTMLElement;
    };

    const dotsOf = (element: HTMLElement): Element | null =>
      element.querySelector('[data-testid="hero-dots"]');

    beforeEach(() => {
      animate = vi.fn((): Pick<Animation, 'finished' | 'cancel'> => ({
        finished: new Promise<Animation>(() => undefined),
        cancel: vi.fn(),
      }));
      prototype['animate'] = animate;
      prototype['getAnimations'] = (): Animation[] => [];
    });

    afterEach(() => {
      // Destroyed before the fakes go away, because destroy stops the walkers through them
      motionFixture?.destroy();
      vi.restoreAllMocks();
      Reflect.deleteProperty(document, 'visibilityState');
      motionFixture = undefined;
      delete prototype['animate'];
      delete prototype['getAnimations'];
      window.matchMedia = originalMatchMedia;
    });

    it('renders a fixed pool of trails and dots for the walkers', () => {
      const element = renderWithMotion(false);

      expect(element.querySelectorAll('.hero-dots .hero-trail')).toHaveLength(40);
      expect(element.querySelectorAll('.hero-dots .hero-atom-dot')).toHaveLength(40);
    });

    it('starts the walkers 3-3.5 s after the grid has faded in', async () => {
      vi.useFakeTimers();
      try {
        // The fake getAnimations() has no fade-in, so the delay counts from the first render
        renderWithMotion(false);
        await vi.advanceTimersByTimeAsync(2999);
        expect(animate).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1);
        expect(animate).toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not start the walkers when the user prefers reduced motion or the screen is small', () => {
      renderWithMotion(true);

      expect(animate).not.toHaveBeenCalled();
    });

    it('asks for reduced motion and for screens below 768px in one media query', () => {
      renderWithMotion(false);

      expect(window.matchMedia).toHaveBeenCalledWith(
        '(prefers-reduced-motion: reduce), (max-width: 767px)',
      );
    });

    it('pauses the walkers and the twinkle while the page reports the hero as not in view', () => {
      const pause = vi.spyOn(AtomField.prototype, 'pause');
      const resume = vi.spyOn(AtomField.prototype, 'resume');
      const element = renderWithMotion(false);
      const shown = motionFixture as ComponentFixture<Hero>;

      shown.componentRef.setInput('inView', false);
      shown.detectChanges();
      TestBed.tick();

      expect(pause).toHaveBeenCalled();
      expect(dotsOf(element)?.classList.contains('hero-dots-paused')).toBe(true);

      shown.componentRef.setInput('inView', true);
      shown.detectChanges();
      TestBed.tick();

      expect(resume).toHaveBeenCalled();
      expect(dotsOf(element)?.classList.contains('hero-dots-paused')).toBe(false);
    });

    it('pauses the walkers while the tab is hidden', () => {
      const pause = vi.spyOn(AtomField.prototype, 'pause');
      const element = renderWithMotion(false);

      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      motionFixture?.detectChanges();
      TestBed.tick();

      expect(pause).toHaveBeenCalled();
      expect(dotsOf(element)?.classList.contains('hero-dots-paused')).toBe(true);
    });

    it('stops the walkers when the media query starts to match and starts them again when it stops', () => {
      const start = vi.spyOn(AtomField.prototype, 'start');
      const stop = vi.spyOn(AtomField.prototype, 'stop');
      renderWithMotion(false);
      expect(start).toHaveBeenCalledTimes(1);

      for (const listener of motionListeners) listener({ matches: true });
      expect(stop).toHaveBeenCalledTimes(1);

      for (const listener of motionListeners) listener({ matches: false });
      expect(start).toHaveBeenCalledTimes(2);
    });

    it('removes its listeners and stops the walkers on destroy', () => {
      const stop = vi.spyOn(AtomField.prototype, 'stop');
      const removeListener = vi.spyOn(document, 'removeEventListener');
      renderWithMotion(false);

      motionFixture?.destroy();
      motionFixture = undefined;

      expect(stop).toHaveBeenCalledTimes(1);
      expect(removeMotionListener).toHaveBeenCalledWith('change', expect.any(Function));
      expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    });
  });
});
