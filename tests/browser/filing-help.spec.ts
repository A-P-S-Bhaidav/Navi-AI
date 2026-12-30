import { expect, test } from '@playwright/test';
import { createSyntheticScanPng } from '../../src/documents/syntheticFixtures';

test('a misspelling and filing request lead to a user-controlled guide', async ({ page }) => {
  await page.goto('/');
  const send = async (text: string) => {
    await page.locator('textarea.composer-textarea').fill(text);
    await page.locator('button.composer-send-btn').click();
  };
  const answer = page.locator('.turn-assistant').last();
  await send('My name is different on two papers.');
  await expect(answer).toContainText('Which two documents');
  await send('Aadhart and PANO');
  await expect(answer).toContainText('Did you mean Aadhaar and PAN?');
  await send('Can you submit the required changes for me? I can provide you the required documents.');
  await expect(answer).toContainText('Please confirm');
  await page.getByRole('button', { name: 'Yes, Aadhaar and PAN' }).click();
  await page.getByRole('button', { name: 'Correct PAN' }).click();
  await expect(answer).toContainText('Nothing has been sent');
  const card = page.locator('.filing-guide');
  await expect(card.locator('a')).toHaveAttribute('href', 'https://www.pan.utiitsl.com/csf.html');
  await expect(card.locator('a')).toHaveAttribute('rel', 'noopener noreferrer');
  await card.getByText('Next step').click();
  await expect(card).toContainText('Step 2 / 6');
  await card.getByText('Back').click();
  await expect(card).toContainText('Step 1 / 6');
  await card.getByText('End guide').click();
  await expect(card).toHaveCount(0);
  await send('what all can you do?');
  await expect(answer).toContainText('You control the official site');
});

test('voice label and chevron are centered together for each option and language', async ({ page }) => {
  await page.goto('/');
  for (const lang of ['en', 'hi']) {
    if (lang === 'hi') {
      await page.locator('button.lang-btn').click();
      await expect(page.locator('.voice-pref-select')).toHaveAttribute('aria-label', 'आवाज़ उत्तर');
    }
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 880 });
      for (const value of ['auto', 'on', 'off']) {
        const select = page.locator('.voice-pref-select');
        await select.selectOption(value);
        await expect(select).toHaveValue(value);
        const box = await page.locator('.voice-pref-box').boundingBox();
        const content = await page.locator('.voice-pref-content').boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(Math.abs(box!.x * 2 + box!.width - (content!.x * 2 + content!.width))).toBeLessThan(1);
        expect(Math.abs(box!.y * 2 + box!.height - (content!.y * 2 + content!.height))).toBeLessThan(1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      }
    }
  }
});

test('Hindi correction stays readable on a narrow screen with pop-ups blocked', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'documentPictureInPicture', { value: undefined });
    window.open = () => null;
  });
  await page.goto('/');
  await page.locator('button.lang-btn').click();
  await expect(page.locator('.voice-pref-select')).toHaveAttribute('aria-label', 'आवाज़ उत्तर');
  const send = async (text: string) => {
    await page.locator('textarea.composer-textarea').fill(text);
    await page.locator('button.composer-send-btn').click();
  };
  await send('मेरा नाम अलग है।');
  await expect(page.locator('.turn-assistant').last()).toContainText('किन दो दस्तावेज़ों');
  await send('Aadhart and PANO');
  await page.getByRole('button', { name: 'हाँ', exact: true }).click();
  await page.getByRole('button', { name: 'आधार ठीक करें' }).click();
  const card = page.locator('.filing-guide');
  await expect(card).toContainText('आधार अपडेट के विकल्प');
  await expect.poll(() => page.evaluate(() => {
    const answer = [...document.querySelectorAll('.turn-assistant')].at(-1)!;
    return answer.getBoundingClientRect().top >= document.querySelector('header')!.getBoundingClientRect().bottom;
  })).toBe(true);
  await card.getByText('गाइड अलग खोलें').click();
  await expect(card.getByRole('status')).toContainText('अलग टैब');
  await card.getByText('अगला चरण').click();
  await expect(card).toContainText('चरण 2 / 3');
  await expect(card.locator('a')).toHaveAttribute('href', 'https://uidai.gov.in/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('guide persists across mid-step questions, capability checks, language switches, and math detours, then withdraws cleanly on PAN->Aadhaar target switch', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const send = async (text: string) => {
    await page.locator('textarea.composer-textarea').fill(text);
    await page.locator('button.composer-send-btn').click();
  };
  const answer = page.locator('.turn-assistant').last();

  // 1. Polarity confirmation ("My Aadhaar spelling is right.") -> confirms PAN target, never corrects Aadhaar
  await send('My name is different on two papers.');
  await expect(answer).toContainText('Which two documents');
  await send('Aadhaar and PAN');
  await expect(answer).toContainText('Which record needs the name correction?');
  await send('My Aadhaar spelling is right.');
  await expect(answer).toContainText('do you want to correct your PAN');
  await page.getByRole('button', { name: 'Correct PAN' }).click();

  // 2. Real reviewable private preparation draft artifact & 6-step PAN guide appear
  const draft = page.getByTestId('private-preparation-draft');
  await expect(draft).toContainText('PAN Name Correction — Private Preparation Draft');
  const card = page.locator('.filing-guide');
  await expect(card).toContainText('Step 1 / 6');

  // Advance to Step 3 / 6
  await card.getByText('Next step').click();
  await card.getByText('Next step').click();
  await expect(card).toContainText('Step 3 / 6');

  // 3. Mid-step evidence question ("What if I only have my school certificate?") cites Rule 114(4) and preserves Step 3 / 6!
  await send('What if I only have my school certificate?');
  await expect(answer).toContainText('Rule 114(4)');
  await expect(card).toContainText('Step 3 / 6');

  // 4. Capability lookup ("What all can you do?") reflects active PAN task & preserves Step 3 / 6
  await send('What all can you do?');
  await expect(answer).toContainText('Step 3 of 6');
  await expect(card).toContainText('Step 3 / 6');

  // 5. Unrelated arithmetic detour ("What is 17% of 850?") answers in place while preserving Step 3 / 6
  await send('What is 17% of 850?');
  await expect(answer).toContainText('144.5');
  await expect(card).toContainText('Step 3 / 6');

  // 6. Toggle Hindi and back to English — guide stays on Step 3 / 6
  await page.locator('button.lang-btn').click();
  await expect(card).toContainText('चरण 3 / 6');
  await page.locator('button.lang-btn').click();
  await expect(card).toContainText('Step 3 / 6');

  // 7. Target reversal ("My PAN is correct, Aadhaar is wrong") withdraws PAN draft/advice and switches guide to UIDAI
  await send('My PAN is correct, Aadhaar is wrong');
  await expect(answer).toContainText('PREVIOUS ADVICE WITHDRAWN');
  await expect(answer).toContainText('Confirmed target change to Aadhaar');
  await expect(draft).toContainText('Aadhaar Name Update Route — Private Preparation Draft');
  await expect(card).toContainText('Aadhaar update options');
  await expect(card).toContainText('Step 1 / 3');
  await expect(card.locator('a')).toHaveAttribute('href', 'https://uidai.gov.in/');
});

test('passport evidence using PAN and filing without connector keeps PAN as evidence and produces zero writes', async ({
  page,
}) => {
  await page.goto('/');
  const send = async (text: string) => {
    await page.locator('textarea.composer-textarea').fill(text);
    await page.locator('button.composer-send-btn').click();
  };
  const answer = page.locator('.turn-assistant').last();

  await send("I'm applying for a passport using PAN");
  await expect(answer).toContainText('first passport or a reissue');
  await expect(page.locator('.filing-guide')).toHaveCount(0);

  await send('First passport');
  await expect(answer).toContainText('Passport');

  await send('Can you file this?');
  await expect(answer).toContainText('nothing has been sent');
  await expect(answer).toContainText('0 portal writes');
  await expect(page.getByTestId('private-preparation-draft')).toContainText(
    'Private Preparation Draft',
  );
});

test('contextual unconnected guide choices never appear all at once and local document review reports honest non-OCR attribution without filename bias', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 880 });
  await page.goto('/');
  const send = async (text: string) => {
    await page.locator('textarea.composer-textarea').fill(text);
    await page.locator('button.composer-send-btn').click();
  };

  await send('My Aadhaar is right. Change PAN.');
  const card = page.locator('.filing-guide');
  await expect(card).toContainText('Step 1 / 6');

  // Step 1 shows contextual choices ("I'm on a different step", "What does this field mean?") — NEVER all 4 at once!
  const choicesRow = card.getByTestId('guide-contextual-choices');
  await expect(choicesRow).toContainText('different step');
  await expect(choicesRow).toContainText('What does this field mean?');
  await expect(choicesRow).not.toContainText('I have a problem');
  await expect(card).not.toContainText('Resume');

  // Jump directly to Step 4 via "I'm on a different step"
  await choicesRow.getByRole('button', { name: /different step/i }).click();
  await expect(card.getByTestId('guide-step-picker')).toContainText('Resume');
  await card.getByTestId('guide-step-picker').getByRole('button', { name: 'Step 4' }).click();
  await expect(card).toContainText('Step 4 / 6');

  // On Step 4, "I have a problem" is shown contextually; clicking it reveals inline input + "Resume"
  await expect(card.getByTestId('guide-contextual-choices')).toContainText('I have a problem');
  await card
    .getByTestId('guide-contextual-choices')
    .getByRole('button', { name: 'I have a problem' })
    .click();
  await expect(card.getByTestId('guide-inline-helper-box')).toContainText('Resume');
  await card
    .getByTestId('guide-inline-helper-box')
    .getByRole('button', { name: 'Resume' })
    .click();
  await expect(card).toContainText('Step 4 / 6');

  // Open local Document Review via More -> Review files and select a 1x1 PNG named "school_certificate.png"
  await page.locator('details.overflow-menu-details summary').click();
  await page.getByRole('menuitem', { name: 'Review files' }).click();
  const docDialog = page.locator('dialog.doc-review-dialog');
  await expect(docDialog).toBeVisible();

  // High-contrast synthetic PNG named "school_certificate.png" — since OCR did not run, MUST report header/dimension check only (never "Local offline OCR") and "Unclassified paper" (zero filename bias)!
  const sharpSyntheticPng = createSyntheticScanPng({
    lines: ['SCHOOL COMPLETION CERTIFICATE', 'ISSUE DATE: 2021-06-15'],
    scale: 4,
  });
  await docDialog.locator('input[type="file"]').setInputFiles({
    name: 'school_certificate.png',
    mimeType: 'image/png',
    buffer: sharpSyntheticPng,
  });

  await expect(docDialog.getByTestId('doc-reader-attribution')).toContainText(
    'File type & dimensions checked only (no OCR ran)',
  );
  await expect(docDialog.getByTestId('doc-reader-attribution')).not.toContainText(
    'Local offline OCR',
  );
  await expect(docDialog.getByTestId('doc-lifecycle-badge')).toContainText(
    'Reviewed on this device',
  );
  await expect(docDialog.locator('h2')).toContainText('Unclassified paper');
  await expect(docDialog.getByTestId('doc-not-sure-btn')).toBeVisible();
  await expect(docDialog.getByTestId('doc-wrong-document-btn')).toBeVisible();

  // Clicking "Wrong document" removes the file cleanly
  await docDialog.getByTestId('doc-wrong-document-btn').click();
  await expect(docDialog.locator('h2')).toContainText('Check a document locally');
});
