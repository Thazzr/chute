import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import { openHome } from './support.ts';

test.afterAll(stopFakeServers);

test('search: type with the on-screen keyboard, results with a box set, open a title and come back, clear again, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ boxSet: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });

  // The magnifier follows the last tab; Down from it lands on the keyboard, on "a".
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Deine Inhalte', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Suche', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-hint')).toContainText('Finde Filme, Serien und Personen');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('osk-a')).toBeFocused();

  // "sag" with the arrow keys: s is in the third row (o p q r s t u), fifth column.
  const press = async (key: string, times = 1) => {
    for (let i = 0; i < times; i += 1) await page.keyboard.press(key);
  };
  await press('ArrowDown', 2);
  await press('ArrowRight', 4);
  await expect(page.getByTestId('osk-s')).toBeFocused();
  await page.keyboard.press('Enter');
  await press('ArrowUp', 2);
  await press('ArrowLeft', 4);
  await expect(page.getByTestId('osk-a')).toBeFocused();
  await page.keyboard.press('Enter');
  await press('ArrowRight', 6);
  await expect(page.getByTestId('osk-g')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-text')).toHaveText('sag');
  // Typing keeps the focus on the keyboard.
  await expect(page.getByTestId('osk-g')).toBeFocused();

  // One request after the pause: the box set row and the titles appear.
  await expect(page.getByTestId('row-search-boxsets')).toBeVisible();
  await expect(page.getByTestId('search-count')).toHaveText('2 Ergebnisse');
  await expect(page.getByTestId('grid-track').getByTestId('card-title')).toHaveText([
    'Saga One',
    'Saga Three',
  ]);
  expect(
    seen.filter((e) => e.path === '/api/v2/catalog' && e.search.includes('q=sag')),
  ).toHaveLength(1);

  // A short text starts at the left of the field, like the placeholder.
  const run = page.getByTestId('search-run');
  const fieldBox = (await page.getByTestId('search-field').boundingBox())!;
  const runBox = (await run.boundingBox())!;
  expect(runBox.x - fieldBox.x).toBeLessThan(40);
  await expect(run).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
  // With the box set row, the people row and the segments all present, the count line and the top
  // of the first title row are on screen before the focus moves into the results.
  await expect(page.getByTestId('search-count')).toHaveText('2 Ergebnisse');
  await expect(page.getByTestId('row-search-people')).toBeVisible();
  const countBox = (await page.getByTestId('search-count').boundingBox())!;
  expect(countBox.y + countBox.height).toBeLessThan(1080 - 54);
  const firstTitle = (await page
    .getByTestId('grid-track')
    .getByRole('button', { name: /Saga One/ })
    .boundingBox())!;
  expect(firstTitle.y).toBeLessThan(1080 - 54);
  const peopleBox = (await page.getByTestId('row-search-people').boundingBox())!;
  expect(peopleBox.height).toBeLessThanOrEqual(280);
  // Right from the keyboard's edge: the box set first. Down to the titles; OK opens the second.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('row-search-boxsets').getByRole('button')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('row-search-people').getByRole('button')).toBeFocused();
  await expect(page.getByTestId('row-search-people')).toContainText('Personen');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Saga One/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Saga Three/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toBeVisible();

  // Back: the search is as it was, with the same card focused.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('search-text')).toHaveText('sag');
  await expect(page.getByRole('button', { name: /Saga Three/ })).toBeFocused();

  // Left to the first column, then to the keyboard (the key last used); Delete three times: the
  // hint is back.
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button', { name: /Saga One/ })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('osk-g')).toBeFocused();
  await press('ArrowDown', 6);
  await press('ArrowLeft');
  await expect(page.getByTestId('osk-delete')).toBeFocused();
  await press('Enter', 3);
  await expect(page.getByTestId('search-hint')).toBeVisible();
  await expect(page.getByTestId('search-field')).toContainText('Suchen');
});

test('search: the magnifier opens it, Right leads on to the avatar, Back from the keyboard lands on the magnifier and the next Back on Home, keyboard only', async ({
  page,
}) => {
  await openHome(page, {});
  const home = page.getByRole('button', { name: 'Start', exact: true });
  const magnifier = page.getByRole('button', { name: 'Suche', exact: true });
  const avatar = page.getByRole('button', { name: /Profilmenü für/ });
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowRight');
  await expect(magnifier).toBeFocused();
  await expect(magnifier).not.toHaveAttribute('aria-current');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-hint')).toBeVisible();
  await expect(magnifier).toHaveAttribute('aria-current', 'page');
  await expect(home).not.toHaveAttribute('aria-current');

  // The clock between the two is no stop.
  await page.keyboard.press('ArrowRight');
  await expect(avatar).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(magnifier).toBeFocused();

  // Up from the keyboard's left edge, far from the magnifier, and Back both land on it.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('osk-a')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(magnifier).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('osk-a')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(magnifier).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(home).toBeFocused();
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(home).toHaveAttribute('aria-current', 'page');
});

test('search: OK on a box set card opens the box set, and Back lands on that card with the query and results as they were', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ boxSet: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('osk-a')).toBeFocused();

  // "sag", as in the search flow above.
  const press = async (key: string, times = 1) => {
    for (let i = 0; i < times; i += 1) await page.keyboard.press(key);
  };
  await press('ArrowDown', 2);
  await press('ArrowRight', 4);
  await page.keyboard.press('Enter');
  await press('ArrowUp', 2);
  await press('ArrowLeft', 4);
  await page.keyboard.press('Enter');
  await press('ArrowRight', 6);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-text')).toHaveText('sag');
  await expect(page.getByTestId('row-search-boxsets')).toBeVisible();

  await page.keyboard.press('ArrowRight');
  const card = page.getByTestId('row-search-boxsets').getByRole('button');
  await expect(card).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('boxset-title')).toHaveText('Saga Box Set');
  await expect(page.getByTestId('boxset-meta')).toContainText('FILMREIHE');

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('search-text')).toHaveText('sag');
  await expect(page.getByTestId('search-count')).toHaveText('2 Ergebnisse');
  await expect(card).toBeFocused();
  await expect(page.getByRole('button', { name: 'Suche', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

test('search: a query wider than the field keeps its end and the caret in view', async ({
  page,
}) => {
  const { origin } = await startFakeSilo();
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  // "m" is in the second row, sixth column.
  await page.keyboard.press('ArrowDown');
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('osk-m')).toBeFocused();
  for (let i = 0; i < 40; i += 1) await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-text')).toHaveText('m'.repeat(40));
  const field = page.getByTestId('search-field');
  const text = page.getByTestId('search-text');
  // The text is wider than the field and shifted left: the field's right edge shows its end.
  await expect
    .poll(async () => {
      const f = (await field.boundingBox())!;
      const t = (await text.boundingBox())!;
      return t.x < f.x && t.x + t.width <= f.x + f.width;
    })
    .toBe(true);
});

test('search: without CSS inset the screen fills the space below the top bar, keyboard only', async ({
  page,
}) => {
  // Drop the shorthand before Chromium parses it, so any fallback longhands still apply.
  let servedStylesheet = false;
  await page.route('**/*.css', async (route) => {
    const css = readFileSync(new URL(route.request().url()), 'utf-8');
    const body = css.replace(/([;{])\s*inset\s*:[^;}]*/gi, '$1');
    await route.fulfill({ contentType: 'text/css', body });
    servedStylesheet = true;
  });
  await openHome(page, {});
  expect(servedStylesheet).toBe(true);
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-field')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('osk-a')).toBeFocused();

  const { width, height } = page.viewportSize()!;
  const bar = (await page.getByTestId('topbar').boundingBox())!;
  const top = bar.y + bar.height;
  expect(await page.getByTestId('search').boundingBox()).toEqual({
    x: 0,
    y: top,
    width,
    height: height - top,
  });
  expect((await page.getByTestId('search-field').boundingBox())!.y).toBeGreaterThanOrEqual(top);
  await expect(page.getByTestId('search-hint')).toBeInViewport({ ratio: 1 });
});
