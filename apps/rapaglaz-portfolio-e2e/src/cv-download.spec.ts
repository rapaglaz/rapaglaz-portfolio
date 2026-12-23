import AxeBuilder from '@axe-core/playwright';
import { devices, expect, test, type Page } from '@playwright/test';
import { waitForEntranceAnimations } from './animations';
import {
  mockCVDownload,
  mockInteractiveTurnstile,
  mockTurnstileAPI,
  switchLanguage,
  tabKey,
  visitPortfolio,
} from './utils';

type CancelMethod = 'button' | 'close' | 'Escape' | 'backdrop';

const CANCEL_DIALOG: Record<CancelMethod, (page: Page) => Promise<void>> = {
  button: page => page.getByRole('dialog').getByRole('button', { name: 'Abbrechen' }).click(),
  close: page => page.getByRole('dialog').getByRole('button', { name: 'Schließen' }).click(),
  Escape: page => page.keyboard.press('Escape'),
  backdrop: page => page.locator('.cdk-overlay-backdrop').click({ position: { x: 5, y: 5 } }),
};

test.describe('CV Download', () => {
  test.beforeEach(async ({ page }) => {
    await mockCVDownload(page);
    await visitPortfolio(page);
  });

  test('downloads CV in the active language', async ({ page }) => {
    const cvButton = page.getByRole('button', { name: 'CV' });

    const enDownloadPromise = page.waitForEvent('download');
    await cvButton.click();
    const enDownload = await enDownloadPromise;
    expect(enDownload.suggestedFilename()).toBe('Radoslaw_Pawel_Glaz_CV-EN.pdf');

    await switchLanguage(page, 'DE');

    const deDownloadPromise = page.waitForEvent('download');
    await cvButton.click();
    const deDownload = await deDownloadPromise;
    expect(deDownload.suggestedFilename()).toBe('Radoslaw_Pawel_Glaz_CV-DE.pdf');
  });
});

test.describe('Interactive CV verification', () => {
  test.beforeEach(async ({ page }) => {
    await mockInteractiveTurnstile(page);
  });

  test('keeps the entire challenge visible at 320 CSS pixels', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await visitPortfolio(page, '/de');
    await page.getByTestId('cv-download-btn').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Schließen' })).toBeFocused();
    const fits = await dialog.evaluate(element => {
      const content = element.querySelector<HTMLElement>('app-turnstile-modal > div');
      const frame = element.querySelector('iframe');
      if (!content || !frame) return false;
      const card = content.getBoundingClientRect();
      const widget = frame.getBoundingClientRect();
      return (
        content.scrollWidth <= content.clientWidth &&
        widget.left >= card.left &&
        widget.right <= card.right
      );
    });
    expect(fits).toBe(true);
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(page.getByTestId('cv-download-btn')).toBeFocused();
  });

  for (const locale of ['en', 'de'] as const) {
    test(`keeps keyboard focus inside the ${locale} dialog and restores it after download`, async ({
      page,
      browserName,
    }) => {
      await visitPortfolio(page, `/${locale}`);
      const cvButton = page.getByTestId('cv-download-btn');
      await cvButton.focus();
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog');
      const cancel = dialog.getByRole('button', { name: locale === 'de' ? 'Abbrechen' : 'Cancel' });
      const close = dialog.getByRole('button', {
        name: locale === 'de' ? 'Schließen' : 'Close',
        exact: true,
      });
      await expect(dialog).toHaveAttribute('aria-modal', 'true');
      await expect(close).toBeFocused();
      await expect(page.locator('app-root')).toHaveAttribute('aria-hidden', 'true');
      await expect(dialog.locator('iframe')).toHaveAttribute('data-mock-language', locale);
      const frame = dialog.frameLocator('iframe');
      const tab = tabKey(browserName);

      await page.keyboard.press(tab);
      await expect(frame.getByRole('button', { name: 'Verify', exact: true })).toBeFocused();
      await page.keyboard.press(tab);
      await expect(frame.getByRole('button', { name: 'Fail verification' })).toBeFocused();
      await page.keyboard.press(tab);
      await expect(cancel).toBeFocused();
      await page.keyboard.press(tab);
      await expect(close).toBeFocused();
      await page.keyboard.press(`Shift+${tab}`);
      await expect(cancel).toBeFocused();
      await page.keyboard.press(`Shift+${tab}`);
      await expect(frame.getByRole('button', { name: 'Fail verification' })).toBeFocused();
      await page.keyboard.press(`Shift+${tab}`);
      await expect(frame.getByRole('button', { name: 'Verify', exact: true })).toBeFocused();
      await page.keyboard.press(`Shift+${tab}`);
      await expect(close).toBeFocused();
      expect(
        await close.evaluate(button => Number.parseFloat(getComputedStyle(button).outlineWidth)),
      ).toBeGreaterThanOrEqual(2);

      await waitForEntranceAnimations(dialog);
      const results = await new AxeBuilder({ page })
        .include('[role="dialog"]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations).toEqual([]);
      const downloadPromise = page.waitForEvent('download');
      await page.keyboard.press(tab);
      await expect(frame.getByRole('button', { name: 'Verify', exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe(
        `Radoslaw_Pawel_Glaz_CV-${locale.toUpperCase()}.pdf`,
      );
      await expect(dialog).toHaveCount(0);
      await expect(cvButton).toBeFocused();
      expect(
        await cvButton.evaluate(button => Number.parseFloat(getComputedStyle(button).outlineWidth)),
      ).toBeGreaterThanOrEqual(2);
      await expect(cvButton).toHaveAttribute('aria-disabled', 'false');
      await expect(page.locator('app-root')).not.toHaveAttribute('aria-hidden');
    });
  }

  for (const method of ['button', 'close', 'Escape', 'backdrop'] as const) {
    test(`cancels through ${method}, sends no download and allows retry`, async ({ page }) => {
      const downloads: string[] = [];
      page.on('request', request => {
        if (request.url().includes('/download?file=')) downloads.push(request.url());
      });
      await visitPortfolio(page, '/de');
      const cvButton = page.getByTestId('cv-download-btn');
      await cvButton.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('button', { name: 'Schließen' })).toBeFocused();
      await CANCEL_DIALOG[method](page);

      await expect(dialog).toHaveCount(0);
      await expect(cvButton).toBeFocused();
      await expect(cvButton).toHaveAttribute('aria-busy', 'false');
      await expect(page.getByRole('alert')).toHaveCount(0);
      expect(downloads).toEqual([]);

      await cvButton.click();
      await expect(dialog).toBeVisible();
      const downloadPromise = page.waitForEvent('download');
      await dialog
        .frameLocator('iframe')
        .getByRole('button', { name: 'Verify', exact: true })
        .click();
      await downloadPromise;
      expect(downloads).toHaveLength(1);
      await expect(cvButton).toBeFocused();
    });
  }

  test('restores CV focus after an interactive verification error', async ({ page }) => {
    await visitPortfolio(page, '/en');
    const cvButton = page.getByTestId('cv-download-btn');
    await cvButton.click();
    const dialog = page.getByRole('dialog');
    await dialog.frameLocator('iframe').getByRole('button', { name: 'Fail verification' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('alert')).toContainText('Download failed');
    await expect(cvButton).toBeFocused();
    await expect(cvButton).toHaveAttribute('aria-busy', 'false');
  });
});

test.describe('CV Download - Android phone', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Pixel 7 emulates Chrome on Android');

  // only context options: defaultBrowserType cannot be set inside a describe group
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
  test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

  test('downloads the CV with a tap', async ({ page }) => {
    await mockCVDownload(page);
    await visitPortfolio(page);

    const cvButton = page.getByTestId('cv-download-btn');
    await expect(cvButton).toBeInViewport();

    const downloadPromise = page.waitForEvent('download');
    await cvButton.tap();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('Radoslaw_Pawel_Glaz_CV-EN.pdf');
  });

  test('keeps the verification dialog on screen and downloads after verifying', async ({
    page,
  }) => {
    const downloads: string[] = [];
    page.on('request', request => {
      if (request.url().includes('/download?file=')) downloads.push(request.url());
    });
    await mockInteractiveTurnstile(page);
    await visitPortfolio(page, '/de');

    const cvButton = page.getByTestId('cv-download-btn');
    await cvButton.tap();
    const dialog = page.getByRole('dialog');
    const card = dialog.locator('app-turnstile-modal > div');
    const close = dialog.getByRole('button', { name: 'Schließen' });
    await expect(close).toBeVisible();
    await expect(card).toBeInViewport({ ratio: 1 });
    await expect(close).toBeInViewport({ ratio: 1 });
    expect(await card.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true);

    await close.tap();
    await expect(dialog).toHaveCount(0);
    expect(downloads).toEqual([]);

    await cvButton.tap();
    const downloadPromise = page.waitForEvent('download');
    await dialog.frameLocator('iframe').getByRole('button', { name: 'Verify', exact: true }).tap();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('Radoslaw_Pawel_Glaz_CV-DE.pdf');
    expect(downloads).toHaveLength(1);
    await expect(dialog).toHaveCount(0);
  });
});

test.describe('CV Download - Turnstile Verification Failures', () => {
  test('handles Turnstile verification error', async ({ page }) => {
    // mock must be installed before navigation, otherwise the widget mock
    // never loads and the test exercises the script-load failure path instead
    await mockTurnstileAPI(page, 'error');
    await visitPortfolio(page);

    const cvButton = page.getByRole('button', { name: 'CV' });
    await cvButton.click();

    const toast = page.getByRole('alert');
    await expect(toast).toBeVisible();
    await expect(toast).toContainText(/failed|fehlgeschlagen|error/i);
    await expect(cvButton).toBeEnabled();
  });

  test('shows an error and allows a retry when Turnstile never answers', async ({ page }) => {
    await page.clock.install();
    await mockTurnstileAPI(page, 'silent');
    await visitPortfolio(page);

    const cvButton = page.getByTestId('cv-download-btn');
    await cvButton.click();
    await expect(cvButton).toHaveAttribute('aria-busy', 'true');
    // the timeout starts when the widget is rendered
    await page.locator('body > div[style*="-9999px"]').waitFor({ state: 'attached' });
    await page.clock.fastForward(31_000);

    await expect(page.getByRole('alert')).toContainText('Download failed');
    await expect(cvButton).toHaveAttribute('aria-busy', 'false');
    await expect(cvButton).toHaveAttribute('aria-disabled', 'false');
  });

  test('handles Turnstile script load failure', async ({ page }) => {
    await visitPortfolio(page);
    await page.route('**/challenges.cloudflare.com/**', route => route.abort('failed'));

    const cvButton = page.getByRole('button', { name: 'CV' });
    await cvButton.click();

    const toast = page.getByRole('alert');
    await expect(toast).toBeVisible();
    await expect(toast).toContainText(/failed|fehlgeschlagen|error/i);
    await expect(cvButton).toBeEnabled();
  });
});
