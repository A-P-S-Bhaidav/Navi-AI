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

test.describe('Navi AI — End-to-End Bilingual Journey, Accessibility & Multi-Viewport Verification', () => {
  test('renders initial workspace across all 7 required viewports with zero horizontal overflow', async ({
    page,
  }) => {
    const viewports = [
      { width: 320, height: 640, name: '320x640-narrow-phone' },
      { width: 390, height: 844, name: '390x844-mobile-portrait' },
      { width: 844, height: 390, name: '844x390-mobile-landscape' },
      { width: 768, height: 1024, name: '768x1024-tablet-portrait' },
      { width: 1024, height: 768, name: '1024x768-tablet-landscape' },
      { width: 1440, height: 900, name: '1440x900-desktop' },
      { width: 1920, height: 1080, name: '1920x1080-widescreen' },
    ];

    await page.goto('/');
    await expect(page.locator('.brand-wordmark')).toHaveText('Navi AI');
    await expect(page.locator('header')).toHaveCount(1);
    await expect(page.locator('main')).toHaveCount(1);
    await expect(page.locator('h1')).toHaveCount(1);

    // Ensure "Ek Sawaal" never appears anywhere on the page
    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toContain('Ek Sawaal');

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await assertNoHorizontalOverflow(page, `initial-${vp.name}`);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `initial-${vp.name}.png`),
        fullPage: false,
      });
    }
  });

  test('executes full worked correction story, C01–C10 interactions, language switch, PDF & C07 audio export', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    // Switch to English UI first to verify bilingual toggle, then back and forth
    await page.getByRole('button', { name: /Switch language|भाषा बदलें/i }).click();
    await expect(page.locator('h1')).toContainText('What paperwork do you need help with?');

    // Open Simulated Speech drawer and trigger Turn 1: Class 10 certificate (no birth cert)
    await page.locator('.sim-drawer summary').click();
    await page.getByRole('button', { name: /1\. Opening: Widow pension \+ Class 10/i }).click();

    await expect(page.locator('.paper-column')).toContainText('Class 10 certificate');
    await expect(page.locator('h1')).toContainText('How long have you lived in Delhi?');

    // Trigger Turn 3a: C02 ambiguous 3 vs 8 years
    await page.getByRole('button', { name: /3a\. Noisy audio: Ambiguous 3 years vs 8 years/i }).click();
    await expect(page.locator('h1')).toContainText('3 years or 8 years');
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'confirmation-1440x900.png'),
    });

    // Resolve with clear 8 years stay + confirm
    await page.getByRole('button', { name: /3b\. Clear stay: "Living in Delhi for 8 years"/i }).click();
    await page.getByRole('button', { name: 'Yes, correct' }).click();
    await expect(page.locator('.paper-column')).toContainText('8 years');

    // Report no residence papers at all + confirm -> two-witness procedure
    await page.getByRole('button', { name: /4\. No residence documents at all/i }).click();
    await page.getByRole('button', { name: 'Yes, correct' }).click();
    await expect(page.locator('h1')).toContainText('two-witness');

    // C04/C06 Live interruption: "Wait, found 2 years of electricity bills!"
    await page.getByRole('button', { name: /5\. Live interruption: "Wait, found 2 years/i }).click();
    await expect(page.locator('h1')).toContainText('2 years of electricity bills');

    // Confirm correction -> witness advice disappears, 8 years & 2 years stay distinct, Class 10 survives!
    await page.getByRole('button', { name: 'Yes, correct' }).click();
    await expect(page.locator('.updated-mark')).toHaveText('Updated');
    await expect(page.locator('.paper-column')).toContainText('Class 10 certificate');
    await expect(page.locator('.paper-column')).toContainText('8 years');
    await expect(page.locator('.paper-column')).toContainText('Electricity bills');
    await expect(page.locator('.paper-column')).toContainText('2 years');
    await expect(page.locator('.next-step-band')).toContainText('बाकी समय के लिए कौन से कागज़');

    // Collapse sim drawer momentarily & scroll to top for crisp desktop 1440x900 & mobile 390x844 framing
    await page.locator('.sim-drawer summary').click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'corrected-referral-1440x900.png'),
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(page, 'corrected-390x844');
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'corrected-referral-390x844.png'),
      fullPage: true,
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('.sim-drawer summary').click();

    // C03 Voluntary teach-back repair ("So do I need 5 years of new bills?")
    await page.getByRole('button', { name: /6\. Teach-back check/i }).click();
    await expect(page.locator('.teachback-box')).toContainText('do not need to get five years of new bills');

    // Open Source Reader Dialog and verify verbatim excerpt + Escape focus handling
    await page.locator('.next-step-band .source-link-btn').first().click();
    const sourceDialog = page.locator('dialog.source-sheet-dialog');
    await expect(sourceDialog).toBeVisible();
    await expect(sourceDialog).toContainText('Residence proof of last 5 year residence in Delhi.');
    await page.keyboard.press('Escape');
    await expect(sourceDialog).toBeHidden();

    // Navigate to full /case file view
    await page.getByRole('link', { name: 'View case file' }).click();
    await expect(page).toHaveURL(/\/case$/);
    await expect(page.locator('h1')).toContainText('Your full preparation file');

    // Expand C10 "What changed?" disclosure and verify superseded vs active entries
    await page.locator('.disclosure-panel summary').click();
    await expect(page.locator('.history-list')).toContainText('Superseded');
    await expect(page.locator('.history-list')).toContainText('Active');

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'full-case-file-1440x900.png'),
      fullPage: true,
    });

    // Verify PDF download works from /case
    const pdfDownloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save PDF' }).click();
    const pdfDownload = await pdfDownloadPromise;
    expect(pdfDownload.suggestedFilename()).toBe('navi-ai-preparation-draft.pdf');

    // Verify C07 Save Audio requires explicit opt-in consent checkbox
    await page.getByRole('button', { name: 'Save audio' }).click();
    const saveAudioBtn = page.getByRole('button', { name: 'Save audio (.wav)' });
    await expect(saveAudioBtn).toBeDisabled();
    await page.getByLabel(/I want to save this preparation audio reminder/i).check();
    await expect(saveAudioBtn).toBeEnabled();
    const wavDownloadPromise = page.waitForEvent('download');
    await saveAudioBtn.click();
    const wavDownload = await wavDownloadPromise;
    expect(wavDownload.suggestedFilename()).toBe('preparation-next-step.wav');

    // Return to conversation and test C05 exact 5-year source conflict comparison dialog
    await page.getByRole('link', { name: 'Back to conversation' }).click();
    await page.locator('.sim-drawer summary').click();
    await page.getByRole('button', { name: /7\. Source conflict: "Completed exactly 5 years today"/i }).click();
    await page.getByRole('button', { name: 'Yes, correct' }).click();
    await expect(page.locator('h1')).toContainText('different wording');
    await page.locator('.next-step-band .source-link-btn').click();
    await expect(sourceDialog).toBeVisible();
    await expect(sourceDialog.locator('mark')).toHaveCount(2);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'source-conflict-comparison-1440x900.png'),
    });
    await page.keyboard.press('Escape');
  });

  test('isolates concurrent browser contexts and clears session cleanly on Start over', async ({
    browser,
  }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    await pageA.goto('/');
    await pageA.getByRole('button', { name: /Type instead|टाइप करके लिखें/i }).click();
    await pageA
      .locator('textarea[name="utterance"]')
      .fill('Delhi widow pension. Birth certificate nahi hai, par dasvi ka certificate hai.');
    await pageA.locator('.type-fallback-form button[type="submit"]').click();
    await expect(pageA.locator('.paper-column')).toContainText(/दसवीं का प्रमाणपत्र|Class 10/);

    // Context B must see completely empty initial screen with zero leakage from Context A!
    await pageB.goto('/');
    await expect(pageB.locator('.paper-column')).not.toContainText(/दसवीं का प्रमाणपत्र|Class 10/);

    // Start over in Context A clears session state completely
    await pageA.setViewportSize({ width: 1440, height: 900 });
    await pageA.getByRole('button', { name: /Start over|फिर से शुरू करें/i }).click();
    await pageA.getByRole('button', { name: /Clear case|जानकारी हटाएँ/i }).click();
    await expect(pageA.locator('.paper-column')).not.toContainText(/दसवीं का प्रमाणपत्र|Class 10/);

    await ctxA.close();
    await ctxB.close();
  });
});
