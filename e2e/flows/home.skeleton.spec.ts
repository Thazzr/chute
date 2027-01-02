import { expect, test, type Page, type Route } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';

test.afterAll(stopFakeServers);

test.use({ viewport: { width: 1920, height: 1080 } });

/**
 * How far the first row's cards stand below the top of the rows they are in. The row's own top is
 * not the reference: a margin of the stand-in folds out of its section and moves that box too.
 */
const cardsTop = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((section) => {
      const strip = section.querySelector('.row-strip')!;
      const rows = section.parentElement!;
      return Math.round(strip.getBoundingClientRect().top - rows.getBoundingClientRect().top);
    });

// The stand-in of a row holds the height of the title line the real row has, so the cards that
// replace it stand where the stand-in's cards stood.
for (const [name, options] of [
  ['the default text size', {}],
  ['the largest text size', { largeText: true }],
] as const) {
  test(`a Home row's skeleton and the row that replaces it have their cards at the same height, at ${name}`, async ({
    page,
  }) => {
    const { origin } = await startFakeSilo(options);
    const sectionsPath = /\/api\/v2\/home\/sections(\?|$)/;
    const held: Route[] = [];
    let holding = true;
    await page.route(sectionsPath, (route) => {
      if (holding) held.push(route);
      else void route.continue();
    });
    await page.goto(`${distIndexUrl}?server=${origin}`);
    await expect(page.getByLabel('Serveradresse')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('row-skeleton').first()).toBeVisible();
    const standIn = await cardsTop(page, '[data-testid="row-skeleton"]');

    holding = false;
    for (const route of held) await route.continue();
    await expect(page.getByTestId('row-skeleton')).toHaveCount(0, { timeout: 5000 });
    const row = await cardsTop(page, '.row-section:not(.row-skeleton)');

    expect(row).toBe(standIn);
  });
}
