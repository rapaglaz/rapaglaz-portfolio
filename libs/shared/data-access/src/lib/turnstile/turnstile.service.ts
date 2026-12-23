import type { Dialog, DialogRef } from '@angular/cdk/dialog';
import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { inject, Injector, PLATFORM_ID, Service } from '@angular/core';
import {
  DEFAULT_LANG,
  injectActiveLang,
  isAvailableLang,
  LoggerService,
} from '@rapaglaz/shared/util';
import {
  catchError,
  defer,
  finalize,
  forkJoin,
  Observable,
  of,
  retry,
  shareReplay,
  Subscription,
  switchMap,
  throwError,
  timeout,
  timer,
} from 'rxjs';
import { TurnstileModal } from './turnstile-modal';

type TurnstileAPI = {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      size?: 'compact' | 'normal' | 'flexible';
      appearance?: 'always' | 'execute' | 'interaction-only';
      execution?: 'render' | 'execute';
      language?: string;
      callback?: (token: string) => void;
      'error-callback'?: () => void;
      'before-interactive-callback'?: () => void;
    },
  ): string;
  remove(widgetId?: string): void;
};

type TurnstileWindow = Window & { turnstile?: TurnstileAPI };

type WidgetContext = {
  widgetId: string;
  container: HTMLElement | null;
  dialogRef: DialogRef<undefined, TurnstileModal> | null;
  subscriptions: Subscription;
};

@Service()
export class TurnstileService {
  private readonly injector = inject(Injector);
  private readonly activeLang = injectActiveLang();
  private readonly document = inject(DOCUMENT);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly logger = inject(LoggerService);

  private static readonly SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
  // all attempts together
  private static readonly SCRIPT_TIMEOUT_MS = 15_000;
  // only until the challenge becomes interactive, then the user has the time they need
  private static readonly SILENT_TIMEOUT_MS = 30_000;

  private scriptLoad$: Observable<void> | null = null;
  private dialog: Dialog | null = null;
  private dialogLoad: Promise<void> | null = null;

  getToken$(siteKey: string, restoreFocus?: HTMLElement): Observable<string> {
    if (!isPlatformBrowser(this.platformId)) {
      return throwError(() => new Error('Turnstile is only available in the browser'));
    }

    return forkJoin([this.loadScript(), defer(() => this.loadDialog())]).pipe(
      switchMap(() => this.renderWidget(siteKey, restoreFocus)),
    );
  }

  private loadDialog(): Promise<void> {
    this.dialogLoad ??= import('./turnstile-dialog').then(
      ({ Dialog }) => {
        this.dialog = this.injector.get(Dialog);
      },
      (error: unknown) => {
        this.dialogLoad = null;
        throw error;
      },
    );
    return this.dialogLoad;
  }

  private loadScript(): Observable<void> {
    if (this.scriptLoad$) return this.scriptLoad$;

    const win: TurnstileWindow | null = this.document.defaultView;
    if (!win) {
      return throwError(() => new Error('Window not available'));
    }

    if (win.turnstile) {
      this.scriptLoad$ = of(undefined).pipe(shareReplay(1));
      return this.scriptLoad$;
    }

    this.scriptLoad$ = defer(() => {
      this.document.head
        .querySelector<HTMLScriptElement>(`script[src="${TurnstileService.SCRIPT_SRC}"]`)
        ?.remove();

      const script = this.document.createElement('script');
      script.src = TurnstileService.SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      this.document.head.appendChild(script);

      return new Observable<void>(subscriber => {
        script.onload = (): void => {
          if (win.turnstile) {
            subscriber.next();
            subscriber.complete();
          } else {
            subscriber.error(new Error('Turnstile API not available'));
          }
        };
        script.onerror = (): void => subscriber.error(new Error('Failed to load Turnstile script'));
      });
    }).pipe(
      retry({ count: 2 }),
      timeout({
        first: TurnstileService.SCRIPT_TIMEOUT_MS,
        with: () => throwError(() => new Error('Turnstile script timed out')),
      }),
      catchError(err => {
        this.scriptLoad$ = null;
        return throwError(() => err);
      }),
      shareReplay(1),
    );

    return this.scriptLoad$;
  }

  private renderWidget(siteKey: string, restoreFocus?: HTMLElement): Observable<string> {
    return defer(() => {
      const win: TurnstileWindow | null = this.document.defaultView;
      if (!win?.turnstile || !this.document.body) {
        return throwError(() => new Error('Turnstile not available'));
      }

      const turnstile = win.turnstile;
      const context = this.createWidgetContext();
      context.container = this.createHiddenContainer();

      return new Observable<string>(subscriber => {
        if (!context.container) {
          subscriber.error(new Error('Container not initialized'));
          return;
        }

        const silentTimeout = timer(TurnstileService.SILENT_TIMEOUT_MS).subscribe(() =>
          subscriber.error(new Error('Turnstile verification timed out')),
        );
        context.subscriptions.add(silentTimeout);

        try {
          const language = this.activeLang();
          context.widgetId = turnstile.render(context.container, {
            sitekey: siteKey,
            size: 'compact',
            appearance: 'interaction-only',
            execution: 'render',
            language: isAvailableLang(language) ? language : DEFAULT_LANG,
            callback: token => {
              subscriber.next(token);
              subscriber.complete();
            },
            'error-callback': () => subscriber.error(new Error('Turnstile verification failed')),
            'before-interactive-callback': () => {
              silentTimeout.unsubscribe();
              if (!subscriber.closed) {
                this.showModalWithWidget(context, () => subscriber.complete(), restoreFocus);
              }
            },
          });
        } catch (error) {
          subscriber.error(new Error(`Failed to render widget: ${error}`));
        }
      }).pipe(finalize(() => this.cleanupWidget(win.turnstile, context)));
    });
  }

  private createHiddenContainer(): HTMLElement {
    const body = this.document.body;
    if (!body) {
      throw new Error('document.body not available');
    }

    const container = this.document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    // not visibility:hidden: api.js then logs postMessage origin errors while the iframe starts
    body.appendChild(container);
    return container;
  }

  private createWidgetContext(): WidgetContext {
    return {
      widgetId: '',
      container: null,
      dialogRef: null,
      subscriptions: new Subscription(),
    };
  }

  private showModalWithWidget(
    context: WidgetContext,
    onCancel: () => void,
    restoreFocus?: HTMLElement,
  ): void {
    if (context.dialogRef || !context.container || !this.dialog) return;

    const dialogRef = this.dialog.open<undefined, unknown, TurnstileModal>(TurnstileModal, {
      ariaModal: true,
      ariaLabelledBy: 'turnstile-modal-title',
      ariaDescribedBy: 'turnstile-modal-description',
      autoFocus: '[data-turnstile-close]',
      restoreFocus: restoreFocus ?? true,
      width: 'calc(100% - 2rem)',
      maxWidth: '28rem',
      backdropClass: ['cdk-overlay-dark-backdrop', 'backdrop-blur-sm'],
    });

    context.dialogRef = dialogRef;
    const container = context.container;
    context.subscriptions.add(
      dialogRef.componentInstance?.widgetReady.subscribe((modalContainer: HTMLElement) => {
        this.moveWidgetToModal(container, modalContainer);
        dialogRef.componentInstance?.setLoading(false);
      }),
    );
    context.subscriptions.add(
      dialogRef.componentInstance?.cancelled.subscribe(() => dialogRef.close()),
    );
    context.subscriptions.add(
      dialogRef.closed.subscribe(() => {
        context.dialogRef = null;
        onCancel();
      }),
    );
  }

  private moveWidgetToModal(widgetContainer: HTMLElement, modalContainer: HTMLElement): void {
    widgetContainer.style.position = '';
    widgetContainer.style.left = '';
    modalContainer.appendChild(widgetContainer);
  }

  private cleanupWidget(turnstile: TurnstileAPI | undefined, context: WidgetContext): void {
    if (context.widgetId && turnstile) {
      try {
        turnstile.remove(context.widgetId);
      } catch (error) {
        this.logger.warn('Failed to remove Turnstile widget', error);
      }
    }

    context.subscriptions.unsubscribe();

    if (context.container) {
      context.container.parentNode?.removeChild(context.container);
    }

    context.dialogRef?.close();
    context.dialogRef = null;
  }
}
