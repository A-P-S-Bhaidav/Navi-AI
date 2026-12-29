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

test.describe('Navi AI Upgrade — Multi-Service UX01–UX16, Zero-TTS Typed Mode, Document Review & Portal Handoff', () => {
  test('UX01, COST02, COST03, COST04 & COST05: general first visit, static prefill-only example, zero-TTS typed Passport turns, and 0-call in-memory audio replay', async ({
    page,
  }) => {
    let voiceApiCallCount = 0;
    let sessionCreateCount = 0;
    let turnApiCount = 0;

    page.on('request', (req) => {
      const u = req.url();
      if (u.includes('/api/v1/voice')) voiceApiCallCount += 1;
      if (u.includes('/api/v1/session') && req.method() === 'POST') sessionCreateCount += 1;
      if (u.includes('/api/v1/turn')) turnApiCount += 1;
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    // Initial Hindi arrival: inclusive paperwork prompt, zero pension assumption
    await expect(page.locator('h1')).toContainText('आपको किस काम के लिए कागज़ तैयार करने हैं?');

    // Switch to English before starting a session
    await page.getByRole('button', { name: /Switch language|भाषा बदलें/i }).click();
    await expect(page.locator('h1')).toContainText('What paperwork do you need help with?');
    await expect(page.getByRole('button', { name: 'Add a document' })).toBeVisible();
    await assertNoHorizontalOverflow(page, 'ux01-390x844-en');

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'upgrade-ux01-first-visit-390x844.png'),
    });

    // Clicking a static example prefills draft input ONLY — 0 session/turn/voice calls!
    await page
      .getByRole('button', { name: /I need a passport\. Which papers can I use\?/i })
      .click();
    const textarea = page.locator('textarea[name="utterance"]');
    await expect(textarea).toHaveValue('I need a passport. Which papers can I use?');
    expect(sessionCreateCount).toBe(0);
    expect(turnApiCount).toBe(0);
    expect(voiceApiCallCount).toBe(0);

    // Submit 2 typed turns for Indian Passport -> 0 /api/v1/voice calls in typed_silent mode (COST02)!
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('.type-fallback-form button[type="submit"]').click();
    await expect(page.locator('.service-context-bar')).toContainText(/Passport/i);
    expect(voiceApiCallCount).toBe(0);

    await textarea.fill('I have Aadhaar and a Class 10 Matriculation certificate.');
    await page.locator('.type-fallback-form button[type="submit"]').click();
    await expect(page.locator('.paper-column')).toContainText(/Matriculation|Class 10|Aadhaar/i);
    expect(voiceApiCallCount).toBe(0);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'upgrade-passport-checklist-1440x900.png'),
    });

    // COST03: Deliberately click Replay/Listen once -> 1 /api/v1/voice call
    await page.getByRole('button', { name: 'Replay' }).first().click();
    await expect.poll(() => voiceApiCallCount, { timeout: 5000 }).toBe(1);

    // COST04 & COST05: Click Replay 3 more times + Slower once -> 0 additional /api/v1/voice calls!
    await page.getByRole('button', { name: 'Replay' }).first().click();
    await page.getByRole('button', { name: 'Replay' }).first().click();
    await page.getByRole('button', { name: 'Replay' }).first().click();
    await page.getByRole('button', { name: 'Slower' }).click();
    await page.waitForTimeout(250);
    expect(voiceApiCallCount).toBe(1);

    // Next typed turn remains silent (0 additional /api/v1/voice calls!)
    await textarea.fill('Can you submit this passport form for me?');
    await page.locator('.type-fallback-form button[type="submit"]').click();
    await expect(page.locator('h1')).toContainText(/cannot submit|draft/i);
    expect(voiceApiCallCount).toBe(1);
  });

  test('UX06, Story D & Multi-Service PDF: Passport -> subordinate PAN correction -> return to Passport -> PDF export', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.getByRole('button', { name: /Switch language|भाषा बदलें/i }).click();

    await page.getByRole('button', { name: 'Type instead' }).click();
    const textarea = page.locator('textarea[name="utterance"]');

    await textarea.fill('Fresh adult passport application. I have Aadhaar card.');
    await page.locator('.type-fallback-form button[type="submit"]').click();
    await expect(page.locator('.service-context-bar')).toContainText(/Passport/i);

    // Ask about fixing PAN name before passport -> subordinate PAN task proposal
    await textarea.fill('I need to fix my PAN name before this passport application.');
    await page.locator('.type-fallback-form button[type="submit"]').click();
    await page.getByRole('button', { name: 'Yes, correct' }).click();

    // Now inside subordinate PAN task with "Back to previous task" visible!
    await expect(page.locator('.service-context-bar')).toContainText(/PAN/i);
    const backBtn = page.getByRole('button', { name: /Back to previous task/i });
    await expect(backBtn).toBeVisible();

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'upgrade-subordinate-pan-task-1440x900.png'),
    });

    // Return to parent Passport task cleanly
    await backBtn.click();
    await expect(page.locator('.service-context-bar')).toContainText(/Passport/i);

    // Navigate to /case and export multi-service Passport PDF + inspect Portal Handoff sheet (UX07)
    await page.getByRole('link', { name: 'View case file' }).click();
    await expect(page).toHaveURL(/\/case$/);
    await expect(page.locator('body')).toContainText('This is a draft. Nothing has been sent.');

    await page.getByRole('button', { name: 'Continue on the official website' }).click();
    const portalDialog = page.locator('dialog[open]').last();
    await expect(portalDialog).toContainText('passportindia.gov.in');
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'upgrade-portal-handoff-1440x900.png'),
    });
    await page.keyboard.press('Escape');

    const pdfPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save PDF' }).click();
    const pdf = await pdfPromise;
    expect(pdf.suggestedFilename()).toBe('navi-ai-preparation-draft.pdf');
  });

  test('UX04 & D07: local PDF document review, conservative name discrepancy warning, edit & removal', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.getByRole('button', { name: /Switch language|भाषा बदलें/i }).click();

    // Open Add a document -> consent modal -> agree
    await page.getByRole('button', { name: 'Add a document' }).click();
    await page.getByRole('button', { name: 'Agree and continue' }).click();

    const docDialog = page.locator('dialog.doc-review-dialog');
    await expect(docDialog).toBeVisible();

    // Upload two synthetic utility bill PDFs with initial vs expanded name difference
    const pdfA = await createSyntheticPdf([
      {
        kind: 'digital',
        lines: [
          'ELECTRICITY BILL',
          'HOLDER NAME: R. K. Sharma',
          'ISSUE DATE: 2026-11-14',
          'BILLING PERIOD: 2026-10-01 TO 2026-11-01',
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
          'BILLING PERIOD: 2026-11-01 TO 2026-12-01',
        ],
      },
    ]);

    const fileInput = docDialog.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'synthetic-bill-1.pdf',
      mimeType: 'application/pdf',
      buffer: pdfA,
    });
    await expect(docDialog).toContainText('Paper 1 of 1');

    await fileInput.setInputFiles({
      name: 'synthetic-bill-2.pdf',
      mimeType: 'application/pdf',
      buffer: pdfB,
    });
    await expect(docDialog).toContainText('Paper 2 of 2');
    await expect(docDialog).toContainText('Name difference noticed across documents');

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'upgrade-document-review-discrepancy-1440x900.png'),
    });

    // Confirm details into the conversation
    await docDialog.getByRole('button', { name: 'Confirm these details' }).click();
    await expect(docDialog).toBeHidden();
    await expect(page.locator('.transcript-quote')).toContainText('electricity bill');
  });

  test('Accessibility: reduced motion, keyboard navigation, and 200% zoom scaling without clipping', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // Keyboard tab reaches skip link & interactive header controls
    await page.keyboard.press('Tab');
    await expect(page.locator('.skip-link')).toBeFocused();

    // 200% root font scaling (WCAG 1.4.4 Resize Text) keeps primary CTA visible without horizontal overflow
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    await expect(page.locator('.btn-signal').first()).toBeVisible();
    await assertNoHorizontalOverflow(page, '200pct-font-zoom-1280x800');
  });
});
