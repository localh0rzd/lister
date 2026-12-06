import { expect, test } from './support/fixtures';
import { addItem, createList, openList, unique } from './support/app';
import type { Page } from '@playwright/test';

/** On phones the field is behind a search button (an M3 search view); open it there. */
async function openSearch(page: Page) {
  const opener = page.getByRole('button', { name: 'Search', exact: true });
  const field = page.getByRole('combobox', { name: 'Search' });
  // The bar's search arrives deferred; wait for whichever form it takes.
  await expect(opener.or(field)).toBeVisible();
  if (await opener.isVisible()) await opener.click();
  await expect(field).toBeVisible();
  return field;
}

for (const [device, viewport] of [
  ['phone', { width: 320, height: 568 }],
  ['desktop', { width: 1280, height: 800 }],
] as const) {
  test.describe(`search on a ${device}`, () => {
    test.use({ viewport });

    test('finds an item, names its list and opens it; finds a list; Escape clears', async ({
      page,
      expectAccessible,
    }) => {
      const stove = unique('Kocher');
      const camping = await createList(page, unique('Camping'));
      await openList(page, camping);
      await addItem(page, stove);
      await page.goto('/lists');

      // "/" focuses the field; accents and case are ignored.
      const field = page.getByRole('combobox', { name: 'Search' });
      await expect(
        device === 'phone'
          ? page.getByRole('button', { name: 'Search', exact: true })
          : field,
      ).toBeVisible();
      await page.keyboard.press('/');
      await expect(field).toBeVisible();
      await expect(field).toBeFocused();
      await field.fill(stove.toUpperCase().replace('KOCHER', 'kôcher'));
      const option = page.getByRole('option', {
        name: `${stove} in ${camping}`,
      });
      await expect(option).toBeVisible();
      await expect(page.getByRole('group', { name: 'Items' })).toBeVisible();
      // Nothing sticks out of the screen, even at 320 px.
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await expectAccessible();
      // Nothing of the field (no floating label either) sticks out of its app bar. (The results
      // panel is a popover placed inside the field, so it is left out.)
      const bar = await page
        .locator('lister-search-field')
        .evaluate((host) => host.closest('.top-bar')?.getBoundingClientRect());
      const parts = await page
        .locator('lister-search-field mat-form-field *')
        .evaluateAll((elements) =>
          elements
            .filter((e) => !e.closest('.cdk-overlay-popover'))
            .map((e) => e.getBoundingClientRect())
            .filter((r) => r.height > 0),
        );
      for (const part of parts) {
        expect(part.top).toBeGreaterThanOrEqual(bar?.top ?? NaN);
        expect(part.bottom).toBeLessThanOrEqual(bar?.bottom ?? NaN);
      }

      // Arrow and Enter open the list the item is in.
      await field.press('ArrowDown');
      await field.press('Enter');
      await expect(
        page.getByRole('heading', { level: 1, name: camping }),
      ).toBeVisible();
      if (device === 'desktop') await expect(field).toHaveValue('');

      // A list is found by its title, by tapping the result; Escape clears the field.
      await page.goto('/lists');
      await openSearch(page);
      await field.fill(camping.slice(0, -3));
      await page
        .getByRole('group', { name: 'Lists' })
        .getByRole('option', { name: camping })
        .click();
      await expect(
        page.getByRole('heading', { level: 1, name: camping }),
      ).toBeVisible();
      await openSearch(page);
      await field.fill('nothing like this zzz');
      await expect(
        page.getByRole('option', { name: 'No matches' }),
      ).toBeVisible();
      await field.press('Escape');
      if (device === 'desktop') await expect(field).toHaveValue('');
      if (device === 'phone') {
        // The search view closes and the focus goes back to the search button.
        await expect(field).toBeHidden();
        await expect(
          page.getByRole('button', { name: 'Search', exact: true }),
        ).toBeFocused();
      }
    });

    test('finds an active run', async ({ page }) => {
      const list = await createList(page, unique('Weekend'));
      await openList(page, list);
      await addItem(page, unique('Item'));
      await page.getByRole('button', { name: 'Start run' }).click();
      await page.waitForURL(/\/runs\/.+/);
      await page.goto('/runs');
      const field = await openSearch(page);
      await field.fill(list);
      await page
        .getByRole('group', { name: 'Runs' })
        .getByRole('option', { name: list })
        .click();
      await expect(page).toHaveURL(/\/runs\/.+/);
    });
  });
}

test('on a phone the search view closes with Back and shows a long result in full', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 700 });
  const long = unique(
    'A very long item title that has to wrap onto several lines ' +
      'instead of being cut off with an ellipsis at the end of the first one',
  );
  const list = await createList(page, unique('Long things'));
  await openList(page, list);
  await addItem(page, long);
  await page.goto('/lists');

  const opener = page.getByRole('button', { name: 'Search', exact: true });
  await opener.click();
  const field = page.getByRole('combobox', { name: 'Search' });
  await expect(field).toBeFocused();
  await field.fill(long.slice(0, 30));
  const option = page.getByRole('option', { name: `${long} in ${list}` });
  await expect(option).toBeVisible();
  // The results use the whole screen width.
  expect((await option.boundingBox())!.width).toBeGreaterThanOrEqual(375 - 16);
  for (const text of [long, `in ${list}`]) {
    const part = option.getByText(text, { exact: true });
    const box = (await part.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
    // Wrapped, not cut off.
    expect(await part.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    expect(await part.evaluate((el) => getComputedStyle(el).textOverflow)).toBe(
      'clip',
    );
  }
  expect((await option.getByText(long).boundingBox())!.height).toBeGreaterThan(
    40,
  );

  await page.getByRole('button', { name: 'Close search' }).click();
  await expect(field).toBeHidden();
  await expect(opener).toBeFocused();
});

test('the page does not jump when the search field arrives', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/space');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { tops: number[] };
    w.tops = [];
    const tick = () => {
      const main = document.querySelector('main');
      if (main) w.tops.push(Math.round(main.getBoundingClientRect().top));
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.getByRole('link', { name: 'Lists' }).first().click();
  await expect(page.getByRole('combobox', { name: 'Search' })).toBeVisible();
  const tops = await page.evaluate(
    () => (window as unknown as { tops: number[] }).tops,
  );
  // The app bar (space button) is on every page, so the content does not move when the search
  // field arrives.
  expect(tops.filter((top, i) => i === 0 || top !== tops[i - 1])).toHaveLength(
    1,
  );

  // The jump above shows only when a slow frame is painted before the field is styled. Check the
  // rule behind it on every run: the field keeps the placeholder's 48 px even while its content
  // is taller, as on that unstyled frame (76 px).
  const host = page.locator('lister-search-field:not(.compact)');
  await host
    .locator('mat-form-field')
    .evaluate((field: HTMLElement) => (field.style.height = '76px'));
  expect((await host.boundingBox())?.height).toBe(48);
});
