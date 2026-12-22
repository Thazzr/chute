import { expect, test, type Page } from '@playwright/test';
import { distIndexUrl } from './paths.ts';
import { startFakeSilo, stopFakeServers } from './fakeSilo.ts';

test.afterAll(stopFakeServers);

test.use({ viewport: { width: 1920, height: 1080 } });

const rects = async (page: Page) => {
  const hero = await page.getByTestId('hero').evaluate((el) => el.getBoundingClientRect().toJSON());
  const rows = await page
    .locator('.home-rows')
    .evaluate((el) => el.getBoundingClientRect().toJSON());
  return { top: hero.top, bottom: hero.bottom, height: hero.height, rowsTop: rows.top };
};

// Waits until the hero's rect has been the same for several frames (the stage's transition ended).
const settled = (page: Page) =>
  page.getByTestId('hero').evaluate(
    (el) =>
      new Promise<void>((resolve) => {
        const win = el.ownerDocument.defaultView!;
        let last = el.getBoundingClientRect().top;
        let still = 0;
        const tick = () => {
          const now = el.getBoundingClientRect().top;
          still = now === last ? still + 1 : 0;
          last = now;
          if (still >= 10) resolve();
          else win.requestAnimationFrame(tick);
        };
        win.requestAnimationFrame(tick);
      }),
  );

test('Home: the featured hero stands on whole pixels, in the carousel and with the focus in the rows, at 1080p', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ featured: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('hero-carousel')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator(".home[data-featured='true']")).toBeVisible();

  await settled(page);
  const inCarousel = await rects(page);
  expect(Number.isInteger(inCarousel.top)).toBe(true);
  expect(Number.isInteger(inCarousel.bottom)).toBe(true);
  expect(Number.isInteger(inCarousel.height)).toBe(true);

  // Down from the tab bar and the buttons into the first row of cards.
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press('ArrowDown');
    if (await page.locator('.home-rows :focus').count()) break;
  }
  await expect(page.locator('.home-rows :focus')).toHaveCount(1);
  await settled(page);
  const inRows = await rects(page);
  expect(inRows.top).toBeLessThan(0);
  for (const value of [inRows.top, inRows.bottom, inRows.height, inRows.rowsTop]) {
    expect(Number.isInteger(value)).toBe(true);
  }
});
