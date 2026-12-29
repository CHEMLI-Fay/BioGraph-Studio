import { expect, test as setup } from '@playwright/test';

const SESSION = './e2e/.auth/session.json';

/**
 * Signs in through Keycloak once and keeps the session for the other files.
 *
 * The credentials come from the environment, never from the repository: the same two
 * variables the Docker stack reads. Without them the run stops here with a sentence saying
 * what to set, rather than failing later on a login form nobody filled in.
 */
setup('sign in through Keycloak', async ({ page }) => {
  const username = process.env.BIOGRAPH_USER ?? 'admin';
  const password = process.env.BIOGRAPH_USER_PASSWORD;
  expect(
    password,
    'Set BIOGRAPH_USER_PASSWORD (and BIOGRAPH_USER if it is not "admin") before running the end-to-end tests.',
  ).toBeTruthy();

  await page.goto('/');
  // Keycloak takes the page over before the application starts.
  await page.waitForURL(/\/realms\/biograph\//);
  await page.fill('#username', username);
  await page.fill('#password', password!);
  await page.click('#kc-login');

  // Back from Keycloak, wherever the application is served from.
  await page.waitForURL((url) => !url.pathname.includes('/realms/'));
  await expect(page.locator('.rail-item').first()).toBeVisible();
  await page.context().storageState({ path: SESSION });
});
