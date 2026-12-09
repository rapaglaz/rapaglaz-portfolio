import { DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { TranslocoService } from '@jsverse/transloco';
import { About, Certifications, Contact, Hero, Languages, Skills } from '@rapaglaz/portfolio/ui';
import { CONTACT_ITEMS } from '@rapaglaz/portfolio/util';
import { FeatureFlagService, SITE_ORIGIN } from '@rapaglaz/shared/data-access';
import {
  AVAILABLE_LANGS,
  DEFAULT_LANG,
  isAvailableLang,
  type AvailableLang,
} from '@rapaglaz/shared/util';
import { CERTIFICATIONS } from './content/certifications.content';
import { SKILL_CATEGORIES } from './content/skills.content';

const OG_LOCALE: Record<AvailableLang, string> = { de: 'de_DE', en: 'en_US' };
const SEO_LINK_ATTR = 'data-seo-id';
const SEO_IMAGE = `${SITE_ORIGIN}/images/IMG_2290-384.webp`;

function toAvailableLang(lang: string): AvailableLang {
  return isAvailableLang(lang) ? lang : DEFAULT_LANG;
}

@Component({
  selector: 'app-portfolio-page',
  imports: [Hero, About, Skills, Languages, Certifications, Contact],
  styles: `
    @keyframes hero-fade {
      to {
        opacity: 0;
      }
    }

    @keyframes sections-reveal {
      from {
        opacity: 0;
        pointer-events: none;
      }
    }

    @keyframes hero-recede {
      to {
        opacity: 0;
        transform: translateY(-8svh) scale(0.96);
      }
    }

    @keyframes sections-slide-in {
      from {
        transform: translateY(calc(40svh - var(--navbar-height, 7rem) + var(--curtain-edge, 8rem)));
      }

      to {
        transform: translateY(0);
      }
    }

    /* The scroll range in which the hero is visible. The sentinel tells the hero when to stop its animations. */
    main {
      position: relative;
      --hero-visible-range: 100svh;
    }

    .hero-range {
      position: absolute;
      inset-inline: 0;
      top: 0;
      height: var(--hero-visible-range);
      pointer-events: none;
    }

    /* One wrapper for all sections: separately moved sections leave hairline gaps at fractional offsets. */
    @supports (animation-timeline: scroll()) {
      @media (prefers-reduced-motion: no-preference) {
        main > * {
          display: block;
          animation-timeline: scroll(root block);
          animation-timing-function: linear;
          animation-fill-mode: both;
        }

        @media (max-width: 1023px) {
          main {
            --hero-visible-range: 70svh;
          }

          main > * {
            animation-range: 30svh var(--hero-visible-range);
          }

          app-hero {
            animation-name: hero-fade;
          }

          main > .sections {
            margin-top: var(--hero-pull-up, min(calc(22rem - 50svh), -3rem));
            animation-name: sections-reveal;
          }
        }

        @media (min-width: 1024px) {
          /* Browsers keep the scroll area of the last layout, so the shifted curtain would leave a gap under the footer. clip, because hidden would break the sticky hero. */
          main {
            overflow-y: clip;
            --hero-visible-range: 45svh;
          }

          main > app-hero {
            position: sticky;
            top: 0;
            animation-name: hero-recede;
            animation-timing-function: cubic-bezier(0.4, 0, 0.6, 1);
            animation-range: 0 var(--hero-visible-range);
          }

          /* Above the pinned hero. The background closes the seams where two sections meet at a fractional pixel. */
          main > .sections {
            --curtain-edge: clamp(8rem, 12svh, 16rem);
            position: relative;
            z-index: 1;
            background-color: var(--color-base-100);
            margin-top: calc(var(--navbar-height, 7rem) - 40svh);
            /* Without it a very tall screen ends the page before the curtain lands, and main clips the rest. */
            min-height: 100svh;
            animation-name: sections-slide-in;
            animation-timing-function: cubic-bezier(0.25, 0.46, 0.45, 0.94);
            animation-range: 0 60svh;
          }

          main > .sections::before {
            content: '';
            position: absolute;
            inset-inline: 0;
            bottom: 100%;
            height: var(--curtain-edge);
            background: linear-gradient(to bottom, transparent, var(--color-base-100));
            pointer-events: none;
          }
        }
      }
    }
  `,
  template: `
    <main
      id="main-content"
      class="focus-visible:outline-primary min-h-screen focus-visible:outline-2 focus-visible:-outline-offset-2"
      tabindex="-1">
      <div
        #heroRange
        class="hero-range"
        aria-hidden="true"></div>
      <app-hero
        [openToWork]="openToWork()"
        [inView]="heroInView()"
        (scrollCueClick)="scrollToFirstSection()" />
      <div class="sections">
        <app-about />
        <app-certifications [items]="certifications" />
        <app-skills [categories]="skillCategories" />
        <app-languages />
        <app-contact [items]="contactItems" />
      </div>
    </main>
  `,
})
export class PortfolioPage {
  protected readonly openToWork = inject(FeatureFlagService).getFlagValue('openToWork');
  protected readonly certifications = CERTIFICATIONS;
  protected readonly skillCategories = SKILL_CATEGORIES;
  protected readonly contactItems = CONTACT_ITEMS;
  protected readonly heroInView = signal(true);

  private readonly meta = inject(Meta);
  private readonly titleService = inject(Title);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly transloco = inject(TranslocoService);
  private readonly activeLang = toAvailableLang(this.transloco.getActiveLang());
  private readonly heroRange = viewChild.required<ElementRef<HTMLElement>>('heroRange');

  constructor() {
    this.initSeoTags();
    this.destroyRef.onDestroy(() => this.cleanupSeoTags());
    afterNextRender(() => this.observeHeroRange());
  }

  protected scrollToFirstSection(): void {
    const win = this.document.defaultView;
    const section = this.document.getElementById('about');
    const band = section?.querySelector<HTMLElement>('.title-band');
    if (!win || !section || !band) return;

    let top = 0;
    for (let el: HTMLElement | null = section; el; el = el.offsetParent as HTMLElement | null) {
      top += el.offsetTop;
    }
    top += band.getBoundingClientRect().top - section.getBoundingClientRect().top;
    const stickyTop = Number.parseFloat(win.getComputedStyle(band).top) || 0;
    const reduceMotion = win.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    win.scrollTo({ top: top - stickyTop, behavior: reduceMotion ? 'auto' : 'smooth' });
    band.querySelector<HTMLElement>('h2 button')?.focus({ preventScroll: true });
  }

  // The hero cannot see that it is covered: from lg it stays sticky under the sections
  private observeHeroRange(): void {
    if (typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(entries => {
      const entry = entries.at(-1);
      if (entry) {
        this.heroInView.set(entry.isIntersecting);
      }
    });
    observer.observe(this.heroRange().nativeElement);
    this.destroyRef.onDestroy(() => observer.disconnect());
  }

  private initSeoTags(): void {
    const locale = OG_LOCALE[this.activeLang];
    const name = `${this.transloco.translate('common.firstName')} ${this.transloco.translate('common.lastName')}`;
    const title = `${name} - ${this.transloco.translate('common.role')}`;
    const description = this.transloco.translate<string>('portfolio.hero.description');
    const pageUrl = `${SITE_ORIGIN}/${this.activeLang}`;

    this.titleService.setTitle(title);
    this.meta.updateTag({ name: 'description', content: description });
    this.meta.updateTag({ property: 'og:title', content: title });
    this.meta.updateTag({ property: 'og:description', content: description });
    this.meta.updateTag({ property: 'og:type', content: 'website' });
    this.meta.updateTag({ property: 'og:url', content: pageUrl });
    this.meta.updateTag({ property: 'og:image', content: SEO_IMAGE });
    this.meta.updateTag({ property: 'og:site_name', content: name });
    this.meta.updateTag({ property: 'og:locale', content: locale });

    for (const lang of AVAILABLE_LANGS) {
      if (lang !== this.activeLang) {
        this.meta.updateTag(
          { property: 'og:locale:alternate', content: OG_LOCALE[lang] },
          'property="og:locale:alternate"',
        );
      }
    }

    this.setLink('canonical', { rel: 'canonical', href: `${SITE_ORIGIN}/${this.activeLang}` });

    for (const lang of AVAILABLE_LANGS) {
      this.setLink(`alternate-${lang}`, {
        rel: 'alternate',
        hreflang: lang,
        href: `${SITE_ORIGIN}/${lang}`,
      });
    }

    this.setLink('alternate-x-default', {
      rel: 'alternate',
      hreflang: 'x-default',
      href: `${SITE_ORIGIN}/${DEFAULT_LANG}`,
    });
  }

  private setLink(id: string, attrs: Record<string, string>): void {
    const head = this.document.head;
    const existing = head.querySelector<HTMLLinkElement>(`link[${SEO_LINK_ATTR}="${id}"]`);
    const el = existing ?? this.document.createElement('link');

    if (!existing) {
      el.setAttribute(SEO_LINK_ATTR, id);
      head.appendChild(el);
    }

    for (const [key, value] of Object.entries(attrs)) {
      el.setAttribute(key, value);
    }
  }

  private cleanupSeoTags(): void {
    this.document.head.querySelectorAll(`link[${SEO_LINK_ATTR}]`).forEach(el => el.remove());
    const ogProperties = [
      'og:title',
      'og:description',
      'og:type',
      'og:url',
      'og:image',
      'og:site_name',
      'og:locale',
      'og:locale:alternate',
    ];
    for (const property of ogProperties) {
      this.meta.removeTag(`property="${property}"`);
    }
  }
}
