import { expect, test } from '@playwright/test';

/**
 * A downloaded file, checked by its bytes rather than by the click that asked for it: a
 * document written in the browser can fail inside the library and still look like a
 * success on screen.
 */
test.describe('reports', () => {
  test('writes the record of an entity as a PDF', async ({ page }) => {
    await page.goto('/entities/Gene/672');
    await expect(page.locator('.identity h1')).toHaveText('BRCA1');

    await page.locator('app-download-report button').first().click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('menuitem', { name: /PDF/i }).click(),
    ]);

    expect(download.suggestedFilename()).toMatch(
      /^biograph-entity-record-brca1-\d{4}-\d{2}-\d{2}\.pdf$/,
    );
    const path = await download.path();
    const bytes = await (await import('node:fs/promises')).readFile(path);
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    // The content streams are deflated, so the size says little; the page objects are not,
    // and an entity with 781 relationships fills more than one page. An empty document, or
    // one that failed inside the library, would hold a single page.
    const pages = bytes.toString('latin1').match(/\/Type \/Page[^s]/g) ?? [];
    expect(pages.length).toBeGreaterThan(1);
    expect(bytes.byteLength).toBeGreaterThan(5_000);
  });

  test('writes the graph insights as a workbook', async ({ page }) => {
    await page.goto('/insights');
    await expect(page.getByRole('heading', { name: 'Graph insights' })).toBeVisible();
    await expect(page.locator('app-download-report')).toBeVisible();

    await page.locator('app-download-report button').first().click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('menuitem', { name: /Excel/i }).click(),
    ]);

    expect(download.suggestedFilename()).toMatch(
      /^biograph-graph-insights-whole-graph-\d{4}-\d{2}-\d{2}\.xlsx$/,
    );
    const path = await download.path();
    const bytes = await (await import('node:fs/promises')).readFile(path);
    // A workbook is a zip archive: the local file header of its first entry.
    expect(bytes.subarray(0, 2).toString()).toBe('PK');
    expect(bytes.byteLength).toBeGreaterThan(5_000);
  });
});
