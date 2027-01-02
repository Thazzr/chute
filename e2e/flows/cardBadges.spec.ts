import { expect, test } from '@playwright/test';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import { openSettingsFromHome, pressUntilFocused } from './support.ts';

test.afterAll(stopFakeServers);

test('Choose badges: a style, one turned off and one on show on the samples at once, Back lands on the entry, and Home draws them, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ badges: true, series: true });
  // Which ratings the server shows is answered late: one row more, above the one with the focus.
  let answerRatings = () => {};
  const ratingsAsked = new Promise<void>((resolve) => (answerRatings = resolve));
  await page.route('**/api/v2/capabilities/ratings', async (route) => {
    await ratingsAsked;
    await route.continue();
  });
  await openSettingsFromHome(page, origin);
  await pressUntilFocused(page, 'ArrowDown', page.getByTestId('settings-nav-appearance'));
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  const entry = page.getByTestId('settings-choose-badges');
  await pressUntilFocused(page, 'ArrowDown', entry);
  await page.keyboard.press('Enter');

  const sample = page.getByTestId('badges-sample-movie');
  const row = (id: string) => page.getByTestId(`badges-${id}`);
  const style = (id: string) => page.locator(`[data-focus-key="badges-style-${id}"]`);
  // It opens on the style of the server's default.
  await expect(style('pill')).toBeFocused();
  await expect(style('pill')).toHaveAttribute('aria-checked', 'true');
  await expect(sample.locator('.badge')).toHaveText(['4K', 'DV HDR10', 'Atmos', 'REMUX']);
  // Nothing is stored yet, so there is nothing to reset.
  await expect(row('reset')).toHaveCount(0);

  // Each style is drawn at once, and every badge is as high in all of them: what fits on a card is
  // counted in that height.
  const heights = () =>
    page
      .getByTestId('badges-samples')
      .locator('.badge')
      .evaluateAll((badges) => badges.map((badge) => badge.getBoundingClientRect().height));
  const height = await heights();
  const drawn = sample.locator('.card-badges');
  for (const [key, ids] of [
    ['ArrowLeft', ['vibrant', 'minimal', 'classic']],
    ['ArrowRight', ['square', 'plate']],
  ] as const) {
    for (const id of ids) {
      await pressUntilFocused(page, key, style(id));
      await page.keyboard.press('Enter');
      await expect(drawn).toHaveAttribute('data-badge-style', id);
      expect(await heights()).toEqual(height);
    }
  }
  // Right from the last one goes to the reset, and back from there to the style in effect.
  await page.keyboard.press('ArrowRight');
  await expect(row('reset')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(style('plate')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(row('resolution')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(style('plate')).toBeFocused();

  await pressUntilFocused(page, 'ArrowDown', row('hdr'));
  await page.keyboard.press('Enter');
  await expect(row('hdr')).toHaveAttribute('aria-checked', 'false');
  await expect(sample.locator('.badge')).toHaveText(['4K', 'Atmos', 'REMUX']);
  await expect(row('hdr')).toBeFocused();

  // Further down, across the group's edge, the list scrolls with the focus.
  await pressUntilFocused(page, 'ArrowDown', row('content_rating'), 20);
  await expect(row('rating_rt')).toHaveCount(0);
  answerRatings();
  await expect(row('rating_rt')).toHaveCount(1);
  await expect(row('content_rating')).toBeFocused();
  await expect(row('content_rating')).toBeInViewport({ ratio: 1 });
  await pressUntilFocused(page, 'ArrowUp', row('rating_imdb'));
  await expect(row('rating_imdb')).toBeInViewport({ ratio: 1 });
  await expect(row('rating_rt_audience')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(row('rating_imdb')).toHaveAttribute('aria-checked', 'true');
  await expect(sample.locator('.badge-stack-left-edge .badge')).toHaveText('IMDb8.1');

  // What is written is the server's default with the style and the two switches over it, and nothing else.
  const writes = () => seen.filter((e) => e.method === 'PUT');
  expect(writes().map((e) => `${e.path}${e.search}`)).toEqual(
    Array(7).fill('/api/v2/settings/values/ui.card_overlays?scope=profile'),
  );
  expect(JSON.parse(writes()[6]!.body)).toEqual({
    value: {
      version: 2,
      preset: 'plate',
      order: [],
      items: {
        hdr: { enabled: false, position: 'top-left' },
        rating_imdb: { enabled: true, position: 'left-edge' },
      },
    },
  });

  // The server's own badges are the last group; what is stored for them is a document of its own.
  await pressUntilFocused(page, 'ArrowDown', row('custom:oscars'), 20);
  await expect(row('custom:oscars')).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  await expect(sample.locator('.badge-stack-bottom-right .badge')).toHaveText('Oscar');
  expect(writes()[7]!.path).toBe('/api/v2/settings/values/ui.custom_card_overlays');

  await page.keyboard.press('Escape');
  await expect(entry).toBeFocused();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  const card = page.getByRole('button', { name: /Third Title/ }).first();
  await expect(card.locator('.badge-stack-left-edge .badge')).toHaveText('IMDb7.9');
  await expect(card.locator('.badge-stack-top-left .badge')).toHaveText(['4K', 'DTS-HD']);
});
