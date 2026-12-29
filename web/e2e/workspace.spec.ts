import { expect, test } from '@playwright/test';

/**
 * The paths a unit test cannot take: the four spaces of the rail, a search that opens an
 * entity, and the explorer drawing the graph the API returned.
 */
test.describe('the workspace', () => {
  test('opens each of the four spaces from the rail', async ({ page }) => {
    await page.goto('/start');
    const rail = page.locator('.rail-item:not(.compact)');
    await expect(rail).toHaveCount(4);
    await expect(rail).toHaveText(['Start', 'Explore', 'Understand', 'Leads']);

    await rail.nth(2).click();
    await expect(page).toHaveURL(/\/insights/);
    await expect(page.getByRole('heading', { name: 'Graph insights' })).toBeVisible();
    // The findings are computed from the graph, so the figures are real, and the first
    // reading of a cold graph takes its time. Until then the cards are skeletons.
    await expect(page.locator('.insight.rise').first()).toContainText(/relationships/i, {
      timeout: 60_000,
    });

    await rail.nth(3).click();
    await expect(page).toHaveURL(/\/hypotheses/);
    await expect(page.getByRole('heading', { name: 'Repurposing hypotheses' })).toBeVisible();

    // The start page is a launcher, so the first space took its tab; the second opened its
    // own. Each tab is named after what it shows.
    const tabs = page.locator('app-tab-strip [role="tab"]');
    await expect(tabs).toHaveCount(2);
    await expect(tabs.first()).toContainText('Insights');
    await expect(tabs.last()).toContainText('Repurposing');
  });

  test('finds an entity from the start page and opens its record', async ({ page }) => {
    await page.goto('/start');
    const search = page.getByRole('combobox');
    await search.fill('BRCA1');

    const results = page.getByRole('option');
    await expect(results.first()).toContainText('BRCA1');
    await results.first().click();

    await expect(page).toHaveURL(/\/explore\/Gene\/672/);
    await expect(page.locator('.focus h1')).toHaveText('BRCA1');
  });

  test('draws the neighbourhood of an entity and opens the inspector', async ({ page }) => {
    await page.goto('/explore/Gene/672');
    await expect(page.locator('.focus h1')).toHaveText('BRCA1');

    // Cytoscape draws on a canvas, so the count of what is on it comes from the filters.
    const filters = page.locator('app-graph-filters, .filters').first();
    await expect(filters).toContainText(/entities/i);
    await expect(page.locator('canvas').first()).toBeVisible();

    await expect(page.locator('app-inspector')).toContainText('BRCA1');
    await expect(page.locator('app-inspector')).toContainText('781');
  });

  test('reads the record of an entity with its relationships and its neighbours', async ({
    page,
  }) => {
    await page.goto('/entities/Gene/672');

    await expect(page.locator('.identity h1')).toHaveText('BRCA1');
    await expect(page.locator('.hero')).toContainText('781 relationships');
    // The summary of relationships, by type and direction.
    await expect(page.locator('.summary li, .summary .row').first()).toContainText('INTERACTS');
    // The entities that resemble it, from the structural embeddings.
    await expect(page.locator('app-similar-entities')).toContainText('%');
  });

  test('says what it is waiting for and offers a way out of an empty view', async ({ page }) => {
    await page.goto('/hypotheses');
    // Nothing is chosen yet: the blank state says so and offers three diseases.
    const blank = page.locator('app-blank');
    await expect(blank).toContainText('Start with a disease');
    await expect(blank.locator('button')).toHaveCount(3);

    await blank.getByRole('button', { name: "Alzheimer's disease" }).click();
    await expect(page).toHaveURL(/disease=DOID%3A10652|disease=DOID:10652/);
    // The wait names its step rather than showing a bar alone.
    await expect(page.locator('app-working')).toContainText('Reading the paths');
  });
});
