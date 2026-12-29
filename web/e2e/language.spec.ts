import { expect, test } from '@playwright/test';

/**
 * The interface in French, chosen the way a person chooses it and kept the way the
 * application keeps it: a preference saved under the account, not a URL.
 */
test('switches the whole interface to French and remembers it', async ({ page }) => {
  await page.goto('/insights');
  await expect(page.getByRole('heading', { name: 'Graph insights' })).toBeVisible();

  await page.locator('.rail-item.compact').last().click();
  const settings = page.locator('.cdk-overlay-pane');
  await expect(settings).toBeVisible();
  await settings.getByRole('button', { name: 'Appearance' }).click();
  // The two languages are one choice, so they are radios rather than buttons.
  await settings.getByRole('radio', { name: /Fran\u00e7ais/ }).click();
  await page.keyboard.press('Escape');

  // The rail, the view and the figures follow at once. The findings are read again in the
  // other language, which takes a minute on a cold graph, so the figures are waited for.
  await expect(page.locator('.rail-item').nth(2)).toHaveText('Comprendre');
  await expect(page.getByRole('heading', { name: 'Analyses du graphe' })).toBeVisible();
  const finding = page.locator('.insight.rise').first();
  await expect(finding).toContainText('relations', { timeout: 60_000 });
  // French groups thousands with a narrow space, so no figure reads as 23879.
  await expect(finding).toContainText(/\d\u202f\d{3}|\d\u00a0\d{3}/);

  await page.reload();
  await expect(page.locator('.rail-item').nth(2)).toHaveText('Comprendre');

  // Put it back, so the next run starts from the same place.
  await page.locator('.rail-item.compact').last().click();
  await expect(page.locator('.cdk-overlay-pane')).toBeVisible();
  await page.locator('.cdk-overlay-pane').getByRole('button', { name: 'Apparence' }).click();
  await page.locator('.cdk-overlay-pane').getByRole('radio', { name: 'English' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.rail-item').nth(2)).toHaveText('Understand');
});
