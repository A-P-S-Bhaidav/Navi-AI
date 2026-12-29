import { expect, test } from '@playwright/test';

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
