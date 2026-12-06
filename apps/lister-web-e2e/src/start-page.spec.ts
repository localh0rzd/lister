import { type Page } from '@playwright/test';
import { expect, test } from './support/fixtures';
import { addItem, synced, unique } from './support/app';
import {
  createAccount,
  signedOutPage,
  signInThroughTheUi,
} from './support/accounts';

async function startRun(page: Page, title: string) {
  await page.goto('/runs');
  await page.getByRole('button', { name: 'New run' }).click();
  const dialog = page.getByRole('dialog', { name: 'New run' });
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByRole('button', { name: 'Start' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: title }),
  ).toBeVisible();
}

async function chooseStartPage(page: Page, option: string) {
  await page.goto('/settings');
  await page.getByRole('combobox', { name: 'Start page' }).click();
  await page.getByRole('option', { name: option }).click();
}

test('the app opens on the chosen start page, and a finished run sends it to Runs', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const title = unique('Groceries');

  await test.step('Lists is the default', async () => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/lists$/);
  });

  await test.step('Runs', async () => {
    await chooseStartPage(page, 'Runs');
    await page.goto('/');
    await expect(page).toHaveURL(/\/runs$/);
    // A link to another page still opens that page.
    await page.goto('/lists');
    await expect(page).toHaveURL(/\/lists$/);
  });

  await startRun(page, title);
  await addItem(page, 'Milk');
  await synced(page);
  const runUrl = page.url();

  await test.step('a specific run', async () => {
    await chooseStartPage(page, `Run: ${title}`);
    await page.goto('/');
    await expect(page).toHaveURL(runUrl);
    await expect(
      page.getByRole('heading', { level: 1, name: title }),
    ).toBeVisible();
  });

  await test.step('finishing it sends / to Runs', async () => {
    await page.getByRole('checkbox', { name: /^Milk\b/ }).click();
    await expect(page).toHaveURL(/\/runs$/);
    await page.goto('/');
    await expect(page).toHaveURL(/\/runs$/);
  });
});

test('signing out keeps the start page: the next sign-in opens the chosen run', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  // Its own account: signing out ends the session of whoever is signed in.
  const account = await createAccount('start-page');
  const page = await signedOutPage(browser);
  await signInThroughTheUi(page, account);
  const title = unique('Groceries');
  await startRun(page, title);
  const runUrl = page.url();
  await chooseStartPage(page, `Run: ${title}`);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  // Signing out wiped the local database; the run comes back with the first sync.
  await page.getByLabel('Username').fill(account.username);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(runUrl);
  await expect(
    page.getByRole('heading', { level: 1, name: title }),
  ).toBeVisible();
  await page.context().close();
});
