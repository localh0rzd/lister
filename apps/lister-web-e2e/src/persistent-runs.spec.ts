import { type Page } from '@playwright/test';
import { expect, test } from './support/fixtures';
import { addItem, synced, unique } from './support/app';

const checkbox = (page: Page, title: string) =>
  page.getByRole('checkbox', { name: new RegExp(`^${title}\\b`) });

test('a kept run is cleared, not finished, when everything is checked off, and Undo brings the items back', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const title = unique('Groceries');
  await page.goto('/runs');
  await page.getByRole('button', { name: 'New run' }).click();
  const dialog = page.getByRole('dialog', { name: 'New run' });
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByRole('button', { name: 'Start' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: title }),
  ).toBeVisible();

  await test.step('keep the run from its menu', async () => {
    await page.getByRole('button', { name: 'More for this run' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Keep this run' }).click();
    await page.getByRole('button', { name: 'More for this run' }).click();
    await expect(
      page.getByRole('menuitemcheckbox', { name: 'Keep this run' }),
    ).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
  });

  await addItem(page, 'Milk');
  await addItem(page, 'Bread');
  await expect(page.locator('.item .title')).toHaveText(['Milk', 'Bread']);

  await test.step('checking everything clears the run and keeps it', async () => {
    await checkbox(page, 'Milk').check();
    await checkbox(page, 'Bread').check();
    await expect(page.getByText(`“${title}” cleared`)).toBeVisible();
    await expect(page.locator('.item .title')).toHaveCount(0);
    await expect(
      page.getByRole('heading', { level: 1, name: title }),
    ).toBeVisible();
  });

  const row = page
    .getByRole('list', { name: 'Runs' })
    .getByRole('listitem')
    .filter({ hasText: title });

  await test.step('it stays among the runs, empty and pinned', async () => {
    await page.getByRole('link', { name: 'Runs' }).first().click();
    await expect(row).toContainText('Nothing here yet');
    await expect(row.getByRole('img', { name: 'Kept run' })).toBeVisible();
  });

  await test.step('Undo brings the items back, the one checked last open again', async () => {
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(row).toContainText('1 of 2 done');
    await synced(page);
    await row.getByRole('link', { name: title }).click();
    await expect(page.locator('.item .title')).toHaveText(['Milk', 'Bread']);
    await expect(checkbox(page, 'Bread')).not.toBeChecked();
    await expect(checkbox(page, 'Milk')).toBeChecked();
  });
});
