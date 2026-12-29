import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { mkdirSync } from 'node:fs';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'qa-artifacts/screenshots');
mkdirSync(SCREENSHOT_DIR, { recursive: true });

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => {
    return document.documentElement.scrollWidth - window.innerWidth;
  });
  expect(overflow, `Horizontal overflow detected at ${label}`).toBeLessThanOrEqual(1);
}

test.describe('Navi AI Revision 3 — Unified Single-Thread Layout, Delhi C01–C10 Preservation & Session Isolation', () => {
  test('R01 & R25: renders unified single-thread empty state across 320, 360, 390, 768, 1024, and 1440 px viewports with zero split screen or overflow', async ({
    page,
  }) => {
    const viewports = [
      { width: 320, height: 640, name: '320x640-narrow-phone' },
      { width: 360, height: 780, name: '360x780-android-phone' },
      { width: 390, height: 844, name: '390x844-mobile-portrait' },
      { width: 768, height: 1024, name: '768x1024-tablet-portrait' },
      { width: 1024, height: 768, name: '1024x768-tablet-landscape' },
      { width: 1440, height: 900, name: '1440x900-desktop' },
    ];

    await page.goto('/');
    await expect(page.locator('.brand-wordmark')).toHaveText('Navi AI');
    await expect(page.locator('header')).toHaveCount(1);
    await expect(page.locator('main')).toHaveCount(1);
    await expect(page.locator('h1')).toHaveText('What can I help you with?');

    // Verify permanent split screen (.workspace-grid / .paper-column) and simulation clutter are gone on /
    await expect(page.locator('.workspace-grid')).toHaveCount(0);
    await expect(page.locator('.paper-column')).toHaveCount(0);
    await expect(page.getByLabel('Voice replies')).toHaveValue('auto');

    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toContain('Ek Sawaal');
    expect(bodyText).not.toContain('River Library');

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await assertNoHorizontalOverflow(page, `rev3-empty-${vp.name}`);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `rev3-empty-${vp.name}.png`),
        fullPage: false,
      });
    }
  });

  test('preserves C01–C10 Delhi widow pension deterministic flow, on-demand checklist drawer, source inspection, /case printable route & exports', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    const composer = page.locator('textarea.composer-textarea');
    const sendBtn = page.locator('button.composer-send-btn');

    // Start Delhi widow pension explicitly via typed conversation
    await composer.fill('Delhi widow pension. Birth certificate nahi hai, par dasvi ka certificate hai.');
    await sendBtn.click();
    await expect(page.locator('.turn-assistant').last()).toContainText(/How long have you lived in Delhi|कितने समय/i);

    // Report 8 years stay + confirm (wait for pending card to clear after Confirm)
    await composer.fill('I have been living in Delhi for 8 years.');
    await sendBtn.click();
    const confirmBtn = page.getByRole('button', { name: 'Confirm' });
    await confirmBtn.click();
    await expect(confirmBtn).toBeHidden();

    // Report no residence papers + confirm -> two-witness procedure
    await composer.fill('I do not have any residence documents at all.');
    await sendBtn.click();
    await confirmBtn.click();
    await expect(confirmBtn).toBeHidden();
    await expect(page.locator('.turn-assistant').last()).toContainText(/two-witness|दो गवाह/i);

    // C04/C06 Correction: found 2 years of electricity bills -> witness advice withdrawn!
    await composer.fill('Wait, I found 2 years of electricity bills in my name.');
    await sendBtn.click();
    await confirmBtn.click();
    await expect(confirmBtn).toBeHidden();
    await expect(page.locator('.turn-assistant').last()).toContainText(/remaining period|बाकी समय/i);

    // Open on-demand Case Checklist Drawer (desktop) and verify single deduplicated checklist
    await page.getByRole('button', { name: 'View checklist' }).first().click();
    const drawer = page.locator('dialog.case-drawer-dialog');
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText('Class 10');

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'rev3-case-drawer-1440x900.png'),
    });

    // Open verbatim source excerpt from inside drawer
    await drawer.locator('.source-link-btn').first().click();
    const sourceDialog = page.locator('dialog.source-sheet-dialog');
    await expect(sourceDialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sourceDialog).toBeHidden();

    // Navigate to /case printable view and test PDF download
    await drawer.getByRole('link', { name: 'Printable view' }).click();
    await expect(page).toHaveURL(/\/case$/);
    const pdfDownloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save PDF' }).click();
    const pdfDownload = await pdfDownloadPromise;
    expect(pdfDownload.suggestedFilename()).toBe('navi-ai-preparation-draft.pdf');
  });

  test('R17: isolates concurrent browser contexts and clears conversation cleanly with confirmation', async ({
    browser,
  }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    await pageA.setViewportSize({ width: 1440, height: 900 });
    await pageA.goto('/');
    await pageA.locator('textarea.composer-textarea').fill('What is 17% of 850?');
    await pageA.locator('button.composer-send-btn').click();
    await expect(pageA.locator('.turn-assistant').last()).toContainText('144.5');

    // Context B sees fresh empty state with zero leakage from Context A
    await pageB.goto('/');
    await expect(pageB.locator('h1')).toHaveText('What can I help you with?');
    await expect(pageB.locator('.turn-assistant')).toHaveCount(0);

    // Clear conversation in Context A via overflow menu + confirmation modal
    await pageA.locator('.overflow-menu-details summary').click();
    await pageA.getByRole('menuitem', { name: 'Clear conversation' }).click();
    await pageA.getByRole('button', { name: /Clear case|जानकारी हटाएँ/i }).click();
    await expect(pageA.locator('h1')).toHaveText('What can I help you with?');

    await ctxA.close();
    await ctxB.close();
  });
});
