import {
  createAccount,
  signInThroughTheUi,
  signedOutPage,
} from './support/accounts';
import { createList, unique } from './support/app';
import { expect, test } from './support/fixtures';

const layouts = [
  ['a phone (375 px)', { width: 375, height: 812 }],
  ['a desktop (1280 px)', { width: 1280, height: 800 }],
] as const;

for (const [name, viewport] of layouts) {
  test.describe(`space button on ${name}`, () => {
    test.use({ viewport });

    test('shows the current space on every page and switches space from the app bar', async ({
      browser,
      expectAccessible,
    }) => {
      const account = await createAccount('spacebtn');
      const page = await signedOutPage(browser);
      await signInThroughTheUi(page, account);
      const other = unique('Trip');
      const button = (spaceName: string | RegExp) =>
        page.getByRole('button', {
          name: new RegExp(`^Space: ${spaceName}, switch space$`),
        });
      const anyButton = page.getByRole('button', {
        name: /^Space: .*, switch space$/,
      });

      await test.step('the name shows on Lists, also with one space', async () => {
        await page.goto('/lists');
        await expect(anyButton).toBeVisible();
        await expectAccessible(page);
      });

      const home = (await anyButton.getAttribute('aria-label'))!
        .replace(/^Space: /, '')
        .replace(/, switch space$/, '');
      const homeList = await createList(page, unique('Home list'));

      await test.step('it also shows on Settings', async () => {
        await page.goto('/settings');
        await expect(anyButton).toBeVisible();
      });

      await test.step('create another space', async () => {
        await page.goto('/space');
        await page.getByRole('button', { name: 'New space' }).click();
        const dialog = page.getByRole('dialog', { name: 'New space' });
        await dialog.getByLabel('Name').fill(other);
        await dialog.getByRole('button', { name: 'Create' }).click();
        await expect(dialog).toBeHidden();
        await expect(button(other)).toBeVisible();
      });

      await test.step('the menu marks the current space and switches', async () => {
        await page.goto('/lists');
        await expect(page.getByRole('link', { name: homeList })).toHaveCount(0);
        await button(other).click();
        await expect(
          page.getByRole('menuitemradio', { name: other }),
        ).toHaveAttribute('aria-checked', 'true');
        await expectAccessible(page);
        await page.getByRole('menuitemradio', { name: home }).click();
        await expect(button(home)).toBeVisible();
        await expect(page.getByRole('link', { name: homeList })).toBeVisible();
      });

      await test.step('the last entry opens the Space page', async () => {
        await button(home).click();
        await page.getByRole('menuitem', { name: 'Spaces…' }).click();
        await expect(page).toHaveURL(/\/space$/);
      });

      await test.step('a long name is cut off and keeps the bar in place', async () => {
        const long = unique('L'.repeat(60));
        await page.getByRole('button', { name: 'New space' }).click();
        const dialog = page.getByRole('dialog', { name: 'New space' });
        await dialog.getByLabel('Name').fill(long);
        await dialog.getByRole('button', { name: 'Create' }).click();
        await expect(dialog).toBeHidden();
        await page.goto('/lists');
        const trigger = anyButton;
        await expect(trigger).toContainText('LLLL');
        // The text itself is cut off inside the button, not painted over its neighbours.
        const name = trigger.locator('.name');
        expect(
          await name.evaluate((el) => el.scrollWidth > el.clientWidth),
        ).toBe(true);
        const nameBox = (await name.boundingBox())!;
        const triggerBox = (await trigger.boundingBox())!;
        expect(nameBox.x).toBeGreaterThanOrEqual(triggerBox.x);
        expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(
          triggerBox.x + triggerBox.width,
        );
        // On a phone the search button, on a desktop the search field, stays in view too.
        const search = page
          .getByRole('button', { name: 'Search', exact: true })
          .or(page.getByRole('combobox', { name: 'Search' }));
        await expect(search).toBeInViewport();
        const searchBox = (await search.boundingBox())!;
        expect(
          triggerBox.x + triggerBox.width <= searchBox.x ||
            searchBox.x + searchBox.width <= triggerBox.x,
        ).toBe(true);
        await trigger.hover();
        await expect(page.locator('.mat-mdc-tooltip-show')).toHaveText(long);
        await expectAccessible(page);
      });

      await test.step('a switch in another tab shows here too', async () => {
        const other = await page.context().newPage();
        await other.goto('/lists');
        await other
          .getByRole('button', { name: /^Space: .*, switch space$/ })
          .click();
        await other.getByRole('menuitemradio', { name: home }).click();
        await expect(button(home)).toBeVisible();
        await expect(page.getByRole('link', { name: homeList })).toBeVisible();
        await other.close();
      });
    });
  });
}

test('the search field does not move when the space button arrives', async ({
  page,
}) => {
  // Record the search field's left edge on every frame, from the start of each page load.
  await page.addInitScript(() => {
    const w = window as unknown as { lefts: number[] };
    w.lefts = [];
    const tick = () => {
      const slot = document.querySelector(
        'lister-search-field, .search-placeholder',
      );
      if (slot) w.lefts.push(Math.round(slot.getBoundingClientRect().left));
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  for (const width of [600, 840, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/lists');
    await expect(page.getByRole('combobox', { name: 'Search' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: /^Space: .*, switch space$/ }),
    ).toBeVisible();
    const lefts = await page.evaluate(
      () => (window as unknown as { lefts: number[] }).lefts,
    );
    expect(lefts.length).toBeGreaterThan(0);
    expect(
      new Set(lefts).size,
      `left edges at ${width} px: ${[...new Set(lefts)].join(', ')}`,
    ).toBe(1);
  }
});

test('the space button is the title of the phone app bar and opens its menu', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/lists');
  const button = page.getByRole('button', {
    name: /^Space: .*, switch space$/,
  });
  await expect(button).toBeVisible();
  // It is the leading item of the bar, where the brand used to be.
  expect((await button.boundingBox())!.x).toBeLessThan(24);
  await expect(page.locator('header .brand')).toHaveCount(0);
  await button.click();
  await expect(page.getByRole('menuitem', { name: 'Spaces…' })).toBeVisible();
});
