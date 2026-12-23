import type { Locator, Page } from '@playwright/test';

const MOCK_PDF_CONTENT = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj
3 0 obj<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R/Resources<<>>>>endobj
xref
0 4
0000000000 65535 f
0000000009 00000 n
0000000052 00000 n
0000000101 00000 n
trailer<</Size 4/Root 1 0 R>>
startxref
190
%%EOF`;

export async function mockFeatureFlag(page: Page, openToWork = true): Promise<void> {
  await page.route('https://rapaglaz.de/feature-flag/**', async route => {
    const url = new URL(route.request().url());
    const flagName = url.pathname.split('/').pop() ?? 'openToWork';
    const value = flagName === 'openToWork' ? openToWork : false;

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ [flagName]: value }),
    });
  });
}

// WebKit moves the focus to links and buttons only with Alt+Tab, like Safari without full keyboard
// access
export function tabKey(browserName: string): string {
  return browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
}

export function heroBadge(page: Page, isMobile: boolean): Locator {
  return page.getByTestId(isMobile ? 'hero-badge-mobile' : 'hero-badge');
}

export async function visitPortfolio(page: Page, url = '/', openToWork = true): Promise<void> {
  await mockFeatureFlag(page, openToWork);
  await page.goto(url);
  await page.getByTestId('section-hero').waitFor({ state: 'visible' });
  await page.getByTestId('navbar').waitFor({ state: 'visible' });
}

export async function mockTurnstileAPI(
  page: Page,
  outcome: 'token' | 'error' | 'silent' = 'token',
): Promise<void> {
  // must be registered before page.goto - init scripts don't apply to a loaded page
  await page.addInitScript(mockOutcome => {
    (window as Window & { turnstile?: unknown }).turnstile = {
      render: (
        _container: HTMLElement,
        options: {
          callback?: (token: string) => void;
          'error-callback'?: () => void;
          'before-interactive-callback'?: () => void;
        },
      ): string => {
        if (mockOutcome === 'silent') return 'mock-widget-id';
        setTimeout(() => {
          if (mockOutcome === 'error') {
            options['error-callback']?.();
          } else {
            options.callback?.('test-token');
          }
        }, 50);
        return 'mock-widget-id';
      },
      remove: (): void => undefined,
    };
  }, outcome);

  await page.route('**/challenges.cloudflare.com/**', route => route.abort());
}

export async function mockCVDownload(page: Page): Promise<void> {
  await mockTurnstileAPI(page);

  await page.route('**/download?file=**', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'application/pdf',
      body: MOCK_PDF_CONTENT,
    });
  });
}

export async function mockInteractiveTurnstile(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let timer: ReturnType<typeof setTimeout>;
    (window as Window & { turnstile?: unknown }).turnstile = {
      render: (
        container: HTMLElement,
        options: {
          language: string;
          size: 'normal' | 'compact' | 'flexible';
          callback: (token: string) => void;
          'error-callback': () => void;
          'before-interactive-callback': () => void;
        },
      ): string => {
        const frame = document.createElement('iframe');
        frame.title = 'Mock security verification';
        frame.tabIndex = 0;
        frame.width = options.size === 'compact' ? '150' : '300';
        frame.height = options.size === 'compact' ? '140' : '65';
        frame.dataset['mockLanguage'] = options.language;
        frame.srcdoc =
          '<html><head><style>button { min-height: 32px; margin-bottom: 8px; }</style></head><body><button id="verify">Verify</button><button id="fail">Fail verification</button></body></html>';
        frame.addEventListener('load', () => {
          frame.contentDocument
            ?.getElementById('verify')
            ?.addEventListener('click', () => options.callback('interactive-token'));
          frame.contentDocument
            ?.getElementById('fail')
            ?.addEventListener('click', options['error-callback']);
        });
        container.appendChild(frame);
        timer = setTimeout(options['before-interactive-callback'], 50);
        return 'mock-interactive-widget';
      },
      remove: (): void => clearTimeout(timer),
    };
  });
  await page.route('**/challenges.cloudflare.com/**', route => route.abort());
  await page.route('**/download?file=**', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/pdf',
      body: MOCK_PDF_CONTENT,
    }),
  );
}

export async function switchLanguage(page: Page, lang: 'EN' | 'DE'): Promise<void> {
  await page.getByRole('option', { name: lang }).click();

  const expectedText = lang === 'DE' ? 'ÜBER MICH' : 'ABOUT ME';
  await page
    .getByTestId('section-about')
    .locator('h2')
    .getByText(expectedText, { exact: false })
    .waitFor({ state: 'visible' });
}
