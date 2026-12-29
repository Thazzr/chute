import { expect, test } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { pressPlayKey, startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import { armPlayState } from './support.ts';

test.afterAll(stopFakeServers);

test('player: a paused film says what it is above the bar, gives way to a menu and to Back and goes when it plays on, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ tall: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const card = page.getByRole('button', { name: /Second Title/ }).first();
  await card.waitFor({ timeout: 10_000 });
  await card.focus();
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
  await armPlayState(page);

  // Home may have read the film for its hero; the player reads it at the first pause, and once.
  const reads = () => seen.filter((e) => e.path === '/api/v2/catalog/items/m2').length;
  const readBefore = reads();
  const osd = page.getByTestId('player-osd');
  const view = page.getByTestId('player-pause');
  // No part of the overlay: it would stay over the picture when only the overlay goes.
  const shade = page.locator('.player-pause-shade');
  await expect(view).toBeEmpty();

  await page.keyboard.press('Enter');
  await expect(view.getByText('2021 · PG · 1 Std. 30 Min. · Drama, Crime')).toBeVisible();
  await expect(view.getByText('Regie: Dana Director')).toBeVisible();
  await expect(view.getByText(/^The second title, half way through/)).toBeVisible();
  await expect(view.getByRole('listitem')).toHaveText([
    /Ann Actor.*Role 0/,
    /Bo Actor.*Role 1/,
    /Cy Actor.*Role 2/,
    /Di Actor.*Role 3/,
  ]);
  await expect(shade).toBeVisible();
  // Nothing in it is in the way of the keys: the focus is on Play, and two steps on is a menu.
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Einstellungen' })).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player-menu-settings')).toBeVisible();
  await expect(view).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('player-menu-settings')).toHaveCount(0);
  await expect(view).toBeVisible();

  // Back leaves the plain picture, still paused; a key brings the bar back, and the view with it.
  await page.keyboard.press('Escape');
  await expect(osd).toBeHidden();
  await expect(shade).toBeHidden();
  await expect(page.getByTestId('player')).toBeVisible();
  await page.keyboard.press('ArrowUp');
  await expect(view).toBeVisible();

  // OK plays on: the bar stays for its five seconds, the view does not.
  await page.keyboard.press('Enter');
  await expect(view).toBeHidden();
  await expect(osd).toBeVisible();

  // The next pause shows what the first one has read.
  await page.keyboard.press('Enter');
  await expect(view).toBeVisible();
  expect(reads()).toBe(readBefore + 1);
});
