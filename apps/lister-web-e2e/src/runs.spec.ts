import { type Page } from '@playwright/test';
import { expect, test } from './support/fixtures';
import {
  addItem,
  createList,
  includeList,
  openList,
  otherDevice,
  itemTitles,
  pasteItems,
  synced,
  unique,
} from './support/app';

const checkbox = (page: Page, title: string) =>
  page.getByRole('checkbox', { name: new RegExp(`^${title}\\b`) });

const runLink = (page: Page, title: string | RegExp) =>
  page.getByRole('list', { name: 'Runs' }).getByRole('link', { name: title });

/** A list with items, and an included list sharing one of them. Returns the list's title. */
async function packingList(page: Page) {
  const basics = await createList(page, unique('Basics'));
  await openList(page, basics);
  await pasteItems(page, ['Headlamp', 'Socks']);
  // Local first: wait for the items before navigating away (a reload would drop them).
  await expect(itemTitles(page)).toHaveText(['Headlamp', 'Socks']);
  await synced(page);
  const trip = await createList(page, unique('Trip'));
  await openList(page, trip);
  await pasteItems(page, ['Tent', 'Headlamp']);
  await includeList(page, basics);
  return { trip, basics };
}

for (const [device, viewport] of [
  ['phone', { width: 375, height: 812 }],
  ['desktop', { width: 1280, height: 800 }],
] as const) {
  test.describe(`runs on a ${device}`, () => {
    test.use({ viewport });

    test('start a run from a list, check, skip, move checked items to Done, add items, finish with Undo', async ({
      page,
      expectAccessible,
    }) => {
      test.setTimeout(60_000);
      const { trip, basics } = await packingList(page);

      await test.step('Start run copies the list, merging identical items', async () => {
        await page.getByRole('button', { name: 'Start run' }).click();
        await expect(
          page.getByRole('heading', {
            level: 1,
            name: new RegExp(`^${trip} · `),
          }),
        ).toBeVisible();
        await expect(
          page.getByRole('heading', { level: 2, name: trip }),
        ).toBeVisible();
        await expect(page.getByText(`Also from ${basics}`)).toBeVisible();
        await expect(page.getByText('0 of 3 done')).toBeVisible();
        await expectAccessible();
      });

      await test.step('check, skip, Done section', async () => {
        await checkbox(page, 'Tent').check();
        await expect(page.locator('.checked .title')).toHaveText('Tent');
        // Who checked it and when ("E2E user · 14:02").
        await expect(page.locator('.checked-by')).toHaveText([
          /^E2E user · \d{1,2}[:.]\d{2}/,
        ]);
        await page.getByRole('button', { name: 'More for Socks' }).click();
        await page.getByRole('menuitem', { name: 'Skip' }).click();
        await expect(page.getByText('2 of 3 done')).toBeVisible();
        await expect(page.locator('.checked-by')).toHaveCount(2);
        await page
          .getByRole('switch', { name: 'Move checked items to “Done”' })
          .click();
        await expect(
          page.getByRole('region', { name: 'Done' }).locator('.title'),
        ).toHaveText(['Tent', 'Socks']);
        await page
          .getByRole('switch', { name: 'Move checked items to “Done”' })
          .click();
      });

      await test.step('"Group by list" off shows one plain list, A–Z (D33)', async () => {
        const group = page.getByRole('switch', { name: 'Group by list' });
        await group.click();
        await expect(
          page.getByRole('heading', { level: 2, name: trip }),
        ).toHaveCount(0);
        await expect(page.getByText(`Also from ${basics}`)).toHaveCount(0);
        await expect(page.locator('.item .title')).toHaveText([
          'Headlamp',
          'Socks',
          'Tent',
        ]);
        await group.click();
        await expect(
          page.getByRole('heading', { level: 2, name: trip }),
        ).toBeVisible();
      });

      await test.step('item details show who changed it last', async () => {
        await page.getByRole('button', { name: 'More for Tent' }).click();
        await page.getByRole('menuitem', { name: 'Edit' }).click();
        const dialog = page.getByRole('dialog', { name: 'Edit item' });
        await expect(dialog).toContainText(/Last changed by E2E user · /);
        await dialog.getByRole('button', { name: 'Cancel' }).click();
      });

      await test.step('add an item to this run only', async () => {
        await addItem(page, 'Sunscreen');
        await expect(
          page.getByRole('region', { name: 'Added to this run' }),
        ).toContainText('Sunscreen');
        await expect(page.getByText('2 of 4 done')).toBeVisible();
      });

      const runTitle = (
        await page.getByRole('heading', { level: 1 }).innerText()
      ).trim();

      await test.step('the Runs page shows it with its progress', async () => {
        await page.getByRole('link', { name: 'All runs' }).click();
        await expect(runLink(page, runTitle)).toBeVisible();
        await expectAccessible();
        await runLink(page, runTitle).click();
      });

      await test.step('the last check finishes it; Undo brings it back', async () => {
        await checkbox(page, 'Headlamp').check();
        // The last check finishes the run and leaves its page: `check()` could lose the box.
        await checkbox(page, 'Sunscreen').click();
        await expect(page).toHaveURL(/\/runs$/);
        await expect(runLink(page, runTitle)).toHaveCount(0);
        await page.getByRole('button', { name: 'Undo' }).click();
        await expect(runLink(page, runTitle)).toBeVisible();
        await expect(
          page
            .getByRole('list', { name: 'Runs' })
            .getByRole('listitem')
            .filter({ has: page.getByRole('link', { name: runTitle }) }),
        ).toContainText('3 of 4 done');
      });
    });

    test('New run starts an empty ad-hoc run for typed and pasted items', async ({
      page,
      expectAccessible,
    }) => {
      const title = unique('Groceries');
      await page.goto('/runs');
      await page.getByRole('button', { name: 'New run' }).click();
      const dialog = page.getByRole('dialog', { name: 'New run' });
      await dialog.getByLabel('Title').fill(title);
      await dialog.getByRole('button', { name: 'Start' }).click();
      await expect(
        page.getByRole('heading', { level: 1, name: title }),
      ).toBeVisible();
      await expect(page.getByText('No items yet')).toHaveCount(1);

      await addItem(page, 'Milk');
      await pasteItems(page, ['Bread', 'milk']);
      // "milk" is the same item as "Milk" (D16).
      await expect(page.locator('.item .title')).toHaveText(['Milk', 'Bread']);
      await expectAccessible();
    });

    test('Save as list in a run menu copies its items into a new list; the run stays as it is', async ({
      page,
      expectAccessible,
    }) => {
      const title = unique('Weekend');
      await page.goto('/runs');
      await page.getByRole('button', { name: 'New run' }).click();
      const start = page.getByRole('dialog', { name: 'New run' });
      await start.getByLabel('Title').fill(title);
      await start.getByRole('button', { name: 'Start' }).click();
      await pasteItems(page, ['Tent', 'Stove', 'Map']);
      await expect(page.locator('.item .title')).toHaveText([
        'Tent',
        'Stove',
        'Map',
      ]);
      await checkbox(page, 'Stove').check();
      // Never suggested: only the run menu offers it.
      await expect(page.getByText('Save as list')).toHaveCount(0);

      await page.getByRole('button', { name: 'More for this run' }).click();
      await page.getByRole('menuitem', { name: 'Save as list' }).click();
      const dialog = page.getByRole('dialog', { name: 'Save as list' });
      const field = dialog.getByLabel('Title');
      await expect(field).toBeFocused();
      await expect(field).toHaveValue(title);
      await expectAccessible();
      const listTitle = unique('Weekend gear');
      await field.fill(listTitle);
      await dialog.getByRole('button', { name: 'Save' }).click();

      await expect(
        page.getByText(`Saved “${listTitle}” as a list`),
      ).toBeVisible();
      // The run is unchanged.
      await expect(page.locator('.item .title')).toHaveText([
        'Tent',
        'Stove',
        'Map',
      ]);
      await expect(page.locator('.checked .title')).toHaveText('Stove');

      await page.getByRole('button', { name: 'Open' }).click();
      await expect(
        page.getByRole('heading', { level: 1, name: listTitle }),
      ).toBeVisible();
      await expect(itemTitles(page)).toHaveText(['Tent', 'Stove', 'Map']);
      await expectAccessible();
    });
  });
}

test('two people check items in the same run live, and both see it disappear when finished', async ({
  page: a,
  browser,
}) => {
  test.setTimeout(60_000);
  const list = await createList(a, unique('Shared'));
  await openList(a, list);
  await addItem(a, 'Tent');
  await addItem(a, 'Stove');
  // Start run copies the list on screen, which catches up with the save a moment later.
  await expect(itemTitles(a)).toHaveText(['Tent', 'Stove']);
  await a.getByRole('button', { name: 'Start run' }).click();
  const runTitle = (
    await a
      .getByRole('heading', { level: 1, name: new RegExp(`^${list} · `) })
      .innerText()
  ).trim();
  await synced(a);

  const b = await otherDevice(browser);
  await b.goto('/runs');
  await runLink(b, runTitle).click();
  await expect(checkbox(b, 'Tent')).not.toBeChecked();

  await checkbox(a, 'Tent').check();
  await expect(checkbox(b, 'Tent')).toBeChecked();
  await expect(b.getByText('1 of 2 done')).toBeVisible();

  await checkbox(b, 'Stove').click(); // the last check: the page leaves, see above
  for (const page of [a, b]) {
    await expect(page).toHaveURL(/\/runs$/);
    await expect(runLink(page, runTitle)).toHaveCount(0);
  }
  await expect(a.getByText(`“${runTitle}” is finished`)).toBeVisible();
  await b.context().close();
});

test('delete a run from its menu: gone on a second device, Undo brings it back', async ({
  page: a,
  browser,
}) => {
  test.setTimeout(60_000);
  const title = unique('Weekend');
  await a.goto('/runs');
  await a.getByRole('button', { name: 'New run' }).click();
  const dialog = a.getByRole('dialog', { name: 'New run' });
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByRole('button', { name: 'Start' }).click();
  await addItem(a, 'Tent');
  await synced(a);

  // The second device has the run open: it is told, and goes back to Runs.
  const b = await otherDevice(browser);
  await b.goto(new URL(a.url()).pathname);
  await expect(b.getByRole('heading', { name: title })).toBeVisible();

  await test.step('Delete run opens Runs and the run is gone on both devices', async () => {
    await a.getByRole('button', { name: 'More for this run' }).click();
    await a.getByRole('menuitem', { name: 'Delete run' }).click();
    await expect(a).toHaveURL(/\/runs$/);
    await expect(a.getByText(`Deleted “${title}”`)).toBeVisible();
    await expect(runLink(a, title)).toHaveCount(0);
    await expect(b.getByText(`“${title}” was deleted`)).toBeVisible();
    await expect(b).toHaveURL(/\/runs$/);
    await expect(runLink(b, title)).toHaveCount(0);
  });

  await test.step('Undo brings it back on both devices', async () => {
    await a.getByRole('button', { name: 'Undo' }).click();
    await expect(runLink(a, title)).toBeVisible();
    await expect(runLink(b, title)).toBeVisible();
  });
  await b.context().close();
});
