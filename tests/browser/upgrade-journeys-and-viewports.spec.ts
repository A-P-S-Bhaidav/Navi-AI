import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { createSyntheticPdf } from '../../src/documents/syntheticFixtures';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'qa-artifacts/screenshots');
mkdirSync(SCREENSHOT_DIR, { recursive: true });

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => {
    return document.documentElement.scrollWidth - window.innerWidth;
  });
  expect(overflow, `Horizontal overflow at ${label}`).toBeLessThanOrEqual(1);
}

test.describe('Navi AI Revision 3 — Voice Replies Preference, Browser-Local Documents, Subordinate Tasks & Accessibility', () => {
  test('voice-enabled typed turn survives input switch', async ({ page }) => {
    let voiceApiCallCount = 0;
    let sessionCreateCount = 0;
    let turnApiCount = 0;

    page.on('request', (req) => {
      const u = req.url();
      if (u.includes('/api/v1/voice')) voiceApiCallCount += 1;
      if (u.includes('/api/v1/session') && req.method() === 'POST') sessionCreateCount += 1;
      if (u.includes('/api/v1/turn')) turnApiCount += 1;
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    // Clicking the single understated example ONLY prefills composer — 0 network calls!
    await page.locator('.understated-example-btn').click();
    const composer = page.locator('textarea.composer-textarea');
    await expect(composer).toHaveValue('My name is different on two papers.');
    expect(sessionCreateCount).toBe(0);
    expect(turnApiCount).toBe(0);
    expect(voiceApiCallCount).toBe(0);

    // R10 Step 1: Type once in default Auto -> 0 automatic TTS calls!
    await page.locator('button.composer-send-btn').click();
    await expect(page.locator('.turn-assistant').last()).toContainText(
      /Which two documents show different names/i,
    );
    expect(voiceApiCallCount).toBe(0);

    // R10 Step 2: Enable Voice replies = On, then type TWICE -> speech dispatches on BOTH On turns (typing does NOT reset On!)
    const voiceSelect = page.getByLabel('Voice replies');
    await voiceSelect.selectOption('on');
    await expect(voiceSelect).toHaveValue('on');

    await composer.fill('What is 17% of 850?');
    await page.locator('button.composer-send-btn').click();
    await expect(page.locator('.turn-assistant').last()).toContainText('144.5');
    await expect.poll(() => voiceApiCallCount, { timeout: 5000 }).toBe(1);
    await expect(voiceSelect).toHaveValue('on');

    await composer.fill('How do I compress a PDF?');
    await page.locator('button.composer-send-btn').click();
    await expect(page.locator('.turn-assistant').last()).toContainText(/150–200 DPI/i);
    await expect.poll(() => voiceApiCallCount, { timeout: 5000 }).toBe(2);
    await expect(voiceSelect).toHaveValue('on');

    // R10 Step 3: Switch to Off, type again -> 0 automatic TTS calls
    await voiceSelect.selectOption('off');
    await expect(voiceSelect).toHaveValue('off');

    await composer.fill('What does DPI mean?');
    await page.locator('button.composer-send-btn').click();
    await expect(page.locator('.turn-assistant').last()).toContainText(/Dots Per Inch/i);
    await page.waitForTimeout(250);
    expect(voiceApiCallCount).toBe(2);

    // R10 Step 4: Explicit Listen plays once, and replay uses volatile tab cache (0 extra TTS calls) while keeping preference Off!
    await page.getByRole('button', { name: 'Listen' }).click();
    await expect.poll(() => voiceApiCallCount, { timeout: 5000 }).toBe(3);
    await expect(voiceSelect).toHaveValue('off');

    // Wait for short fixture audio to finish or stop, then click Listen again -> cached in memory (still 3!)
    await page.waitForTimeout(600);
    const stopIfPlaying = page.getByRole('button', { name: 'Stop' });
    if (await stopIfPlaying.isVisible()) {
      await stopIfPlaying.click();
    }
    await page.getByRole('button', { name: 'Listen' }).click();
    await page.waitForTimeout(250);
    expect(voiceApiCallCount).toBe(3);
    await expect(voiceSelect).toHaveValue('off');
  });

  test('R18 & R19: browser-local PDF review sends ZERO multipart file bytes to server, detects on-device name discrepancy, and updates conversation', async ({
    page,
  }) => {
    let multipartDocUploads = 0;
    page.on('request', (req) => {
      if (
        req.url().includes('/api/v1/documents') &&
        (req.headers()['content-type'] ?? '').includes('multipart/form-data')
      ) {
        multipartDocUploads += 1;
      }
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    // Click Attach in composer -> review location disclosure is shown BEFORE file selection!
    await page.getByRole('button', { name: 'Attach or review file' }).click();
    const docDialog = page.locator('dialog.doc-review-dialog');
    await expect(docDialog).toBeVisible();
    await expect(docDialog).toContainText(/zero original file bytes leave your browser/i);

    const pdfA = await createSyntheticPdf([
      {
        kind: 'digital',
        lines: [
          'ELECTRICITY BILL',
          'HOLDER NAME: R. K. Sharma',
          'ISSUE DATE: 2026-11-14',
        ],
      },
    ]);
    const pdfB = await createSyntheticPdf([
      {
        kind: 'digital',
        lines: [
          'ELECTRICITY BILL',
          'HOLDER NAME: Rahul Kumar Sharma',
          'ISSUE DATE: 2026-12-14',
        ],
      },
    ]);

    const fileInput = docDialog.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'fictional-bill-1.pdf',
      mimeType: 'application/pdf',
      buffer: pdfA,
    });
    await expect(docDialog).toContainText('Paper 1 of 1');

    await fileInput.setInputFiles({
      name: 'fictional-bill-2.pdf',
      mimeType: 'application/pdf',
      buffer: pdfB,
    });
    await expect(docDialog).toContainText('Paper 2 of 2');
    await expect(docDialog).toContainText('Name difference noticed across documents');

    // Verify ZERO multipart uploads left the browser!
    expect(multipartDocUploads).toBe(0);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'rev3-local-doc-review-1440x900.png'),
    });

    await docDialog.getByRole('button', { name: 'Confirm these details' }).click();
    await expect(docDialog).toBeHidden();
    await expect(page.locator('.turn-user').last()).toContainText('electricity bill');
    expect(multipartDocUploads).toBe(0);
  });

  test('R25: reduced motion, Hindi Devanagari input, keyboard navigation, 320px narrow mobile, and 200% zoom without clipping', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');

    // Keyboard Tab reaches skip link first, and activating it focuses #main-content cleanly
    await page.keyboard.press('Tab');
    await expect(page.locator('.skip-link')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();

    // Switch to Hindi and send Devanagari mismatch sentence at 320px width
    await page.getByRole('button', { name: /Switch language/i }).click();
    await expect(page.locator('h1')).toHaveText('मैं आपकी क्या मदद करूँ?');
    await assertNoHorizontalOverflow(page, '320px-hindi-empty');

    const composer = page.locator('textarea.composer-textarea');
    await composer.fill('मेरे दो कागज़ों में नाम अलग-अलग है।');
    await page.locator('button.composer-send-btn').click();

    await expect(page.locator('.turn-user').last()).toHaveText('मेरे दो कागज़ों में नाम अलग-अलग है।');
    await expect(page.locator('.turn-assistant').last()).toContainText('किन दो दस्तावेज़ों');
    await assertNoHorizontalOverflow(page, '320px-hindi-thread');

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'rev3-hindi-thread-320x568.png'),
    });

    // 200% root font scaling on desktop viewport
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    await expect(page.locator('button.composer-send-btn')).toBeVisible();
    await assertNoHorizontalOverflow(page, '200pct-zoom-1280x800');
  });
});
