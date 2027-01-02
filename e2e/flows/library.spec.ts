import { expect, test, type Locator, type Page } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { startFakeSilo, stopFakeServers, type FakeOptions } from '../fakeSilo.ts';
import { expectBarShown, openHome, restPointerOnBar } from './support.ts';

test.afterAll(stopFakeServers);

test('Movies: Browse filtered by watch state with the remote; an older server shows no Status section', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo();
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  const posters = page.getByTestId('card-title');
  await expect(posters).toHaveCount(6);

  // Filter, then Status (the third facet): "Gesehen" is one choice; Back leaves it, Back applies.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Genre/ })).toBeFocused();
  await expect(page.getByRole('button', { name: /^Status/ })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /^Status/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemradio', { name: 'Alle', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitemradio', { name: 'Gesehen', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemradio', { name: 'Gesehen', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^Status/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('filter-panel')).toHaveCount(0);
  await expect(page.getByTestId('filter-count')).toHaveText('1');
  // The grid shows the server's answer: the watched titles.
  await expect(posters).toHaveText(['Alpha Title', 'First Title', 'Third Title']);
  const sent = seen.filter((e) => e.path === '/api/v2/catalog' && e.search.includes('watched'));
  const last = new URLSearchParams(sent[sent.length - 1]?.search ?? '');
  expect(JSON.parse(last.get('groups') ?? '[]')).toEqual([
    { match: 'any', rules: [{ field: 'watched', op: 'is', value: true }] },
  ]);
});

test('Movies: a server that answers the watch-rule probe with 422 shows no Status section', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ noWatchRules: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  await expect(page.getByTestId('card-title')).toHaveCount(6);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Genre/ })).toBeFocused();
  await expect(page.getByRole('button', { name: /^Altersfreigabe/ })).toBeVisible();
  expect(seen.some((e) => e.path === '/api/v2/catalog' && e.search.includes('watched'))).toBe(true);
  await expect(page.getByRole('button', { name: /^Status/ })).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Movies: Browse filtered by two content ratings with the remote, then Back to the grid', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo();
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Mediathek' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  const posters = page.getByTestId('card-title');
  await expect(posters).toHaveCount(6);

  // Filter, then Altersfreigabe (the fourth facet, after the Status section the probe let in): two values; Back leaves the values, Back applies.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Genre/ })).toBeFocused();
  await expect(page.getByRole('button', { name: /^Status/ })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /^Altersfreigabe/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemcheckbox', { name: 'FSK 12' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemcheckbox', { name: 'FSK 16' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(page.getByRole('menuitemcheckbox', { name: 'FSK 18' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^Altersfreigabe/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('filter-panel')).toHaveCount(0);
  await expect(page.getByTestId('filter-count')).toHaveText('1');
  // The grid shows the server's answer: the titles rated FSK 16 or FSK 18.
  await expect(posters).toHaveText(['Fourth Title', 'Second Title', 'Seventh Title']);
  const rated = seen.filter(
    (e) => e.path === '/api/v2/catalog' && e.search.includes('content_rating='),
  );
  const params = new URLSearchParams(rated[rated.length - 1]?.search ?? '');
  expect(params.getAll('content_rating')).toEqual(['FSK 16', 'FSK 18']);
  // Back closed the panel onto the Filter pill; the grid is one Down away.
  await expect(page.getByRole('button', { name: /^Filter/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Fourth Title/ })).toBeFocused();
});

test('Browse: the focus stays on Filter and on Sort after their lists were closed with Back', async ({
  page,
}) => {
  // The navigation library restores the focus of a group 300 ms after an element left it.
  const RESTORE_PASSED_MS = 500;
  const { origin } = await startFakeSilo();
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();

  const sort = page.getByRole('button', { name: 'Sortierung · Titel' });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(sort).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemradio', { name: /^Titel/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sort-list')).toHaveCount(0);
  await page.waitForTimeout(RESTORE_PASSED_MS);
  await expect(sort).toBeFocused();

  const filter = page.getByRole('button', { name: 'Filter', exact: true });
  await page.keyboard.press('ArrowRight');
  await expect(filter).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Genre/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('filter-panel')).toHaveCount(0);
  await page.waitForTimeout(RESTORE_PASSED_MS);
  await expect(filter).toBeFocused();
});

test('Movies: Browse sorted by year, filtered by genre, a letter jump, a detail and Back to the same poster; Series: Collections', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ seriesLibrary: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();

  // Movies: OK on the tab shows it at once; Down reaches the sub-view pills (Recommended is open).
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Filme', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  // Right onto Browse and OK: the library's titles, A to Z.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Mediathek' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  const posters = page.getByTestId('card-title');
  await expect(posters).toHaveText([
    'Alpha Title',
    'First Title',
    'Fourth Title',
    'Second Title',
    'Seventh Title',
    'Third Title',
  ]);

  // Sort by year: the list marks the current sort; Year starts with the newest.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Sortierung · Titel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemradio', { name: /^Titel/ })).toBeFocused();
  await expect(page.getByRole('menuitemradio', { name: /^Titel/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitemradio', { name: /^Jahr/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Sortierung · Jahr' })).toBeFocused();
  await expect(posters).toHaveText([
    'Second Title',
    'Third Title',
    'First Title',
    'Fourth Title',
    'Seventh Title',
    'Alpha Title',
  ]);
  expect(seen.some((e) => e.path === '/api/v2/catalog' && e.search.includes('sort=-year'))).toBe(
    true,
  );

  // Filter by genre: the facet's values are checkboxes; Back leaves them, Back again applies.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Genre/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemcheckbox', { name: 'Action' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemcheckbox', { name: 'Action' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^Genre/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('filter-panel')).toHaveCount(0);
  await expect(page.getByTestId('filter-count')).toHaveText('1');
  await expect(posters).toHaveText(['Second Title', 'Fourth Title', 'Seventh Title']);
  const filtered = seen.filter((e) => e.path === '/api/v2/catalog' && e.search.includes('groups='));
  expect(decodeURIComponent(filtered[filtered.length - 1]?.search ?? '')).toContain('"Action"');

  // The alphabet rail only exists in title order: back to Title (the sort pill is a Left away).
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button', { name: 'Sortierung · Jahr' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemradio', { name: /^Jahr/ })).toBeFocused();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('menuitemradio', { name: /^Titel/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Sortierung · Titel' })).toBeFocused();
  await expect(posters).toHaveText(['Fourth Title', 'Second Title', 'Seventh Title']);
  // Only F and S have titles now. The rail's letters come with the filtered list's own answer;
  // until they do, no letter is a target and Right has nowhere to go.
  await expect(page.getByRole('button', { name: 'Springe zu S' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Springe zu B' })).toBeDisabled();
  // Right from the last poster reaches the rail.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Fourth Title/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Seventh Title/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(() => page.evaluate(`document.activeElement?.getAttribute('aria-label')`))
    .toMatch(/^Springe zu /);
  for (let i = 0; i < 30; i += 1) {
    const label = await page.evaluate(`document.activeElement?.getAttribute('aria-label')`);
    if (label === 'Springe zu S') break;
    await page.keyboard.press('ArrowDown');
  }
  await expect(page.getByRole('button', { name: 'Springe zu S' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Springe zu B' })).toBeDisabled();
  // OK jumps to S and leaves the list whole; the focus stays on the rail. Left enters the grid.
  await page.keyboard.press('Enter');
  await expect(posters).toHaveText(['Fourth Title', 'Second Title', 'Seventh Title']);
  await expect(page.getByRole('button', { name: 'Springe zu S' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Springe zu S' })).toHaveAttribute(
    'aria-current',
    'true',
  );
  expect(seen.some((e) => e.path === '/api/v2/catalog' && e.search.includes('name_prefix'))).toBe(
    false,
  );
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();

  // Open a title; Back returns to the same poster with the same sort and filter.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('browse')).toBeVisible();
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();
  await expect(posters).toHaveText(['Fourth Title', 'Second Title', 'Seventh Title']);
  await expect(page.getByTestId('filter-count')).toHaveText('1');

  // Back from the poster: the sub-view pills, then the tab bar.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tab', { name: 'Mediathek' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Filme', exact: true })).toBeFocused();

  // Series: the Collections view lists the library's collections; OK opens one as a page.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-series')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Sammlungen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('card-title')).toHaveText(['Space Saga']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Space Saga/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('collection-title')).toHaveText('Space Saga');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  // Back: the collection's poster has the focus again.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('collections')).toBeVisible();
  await expect(page.getByRole('button', { name: /Space Saga/ })).toBeFocused();
});

test('detail page: a movie in a box set shows its row; Explore all opens the box set page, a film opens its page, and Back returns step by step, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ boxSet: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');

  // The row carries the box set's title; the film on screen is marked and the row ends with Explore all.
  const row = page.getByTestId('row-boxset');
  await expect(row).toBeVisible();
  await expect(row.getByRole('heading', { name: 'Saga Box Set' })).toBeVisible();
  await expect(row.getByTestId('card-title')).toHaveText([
    'Saga One',
    'Second Title',
    'Saga Three',
  ]);
  await expect(row.getByTestId('card-pill-foot')).toHaveText('DIESER FILM');
  expect(
    seen.some(
      (e) => e.path === '/api/v2/catalog/items/m2/box-set' && e.search.includes('poster_width=195'),
    ),
  ).toBe(true);

  // Down from Play to the row, Right to Explore all (after the three films), OK opens the page.
  await page.keyboard.press('ArrowDown');
  await expect(row.getByRole('button', { name: /Saga One/ })).toBeFocused();
  await expect.poll(async () => Math.abs((await row.boundingBox())!.y - 54)).toBeLessThanOrEqual(2);
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight');
  await expect(row.getByRole('button', { name: /Alle entdecken/ })).toBeFocused();
  await page.keyboard.press('Enter');

  // The box set page: the title at once, then the chip line and the label of a set in progress.
  await expect(page.getByTestId('boxset-title')).toHaveText('Saga Box Set');
  await expect(page.getByTestId('boxset-meta')).toHaveText(
    'FILMREIHE · 3 Filme · 2001–2023 · 1 von 3 gesehen',
  );
  const play = page.getByRole('button', { name: 'Weiter · Second Title' });
  await expect(play).toBeFocused();
  expect(
    seen.some(
      (e) => e.path === '/api/v2/catalog/box-sets/bs1' && e.search.includes('library_id=lib-1'),
    ),
  ).toBe(true);

  // Down enters the grid; the films block scrolls to the safe line and the hero fades.
  const films = page.getByTestId('boxset-films');
  await page.keyboard.press('ArrowDown');
  await expect(films.getByRole('button', { name: /Saga One/ })).toBeFocused();
  await expect
    .poll(async () => Math.abs((await films.getByRole('heading').boundingBox())!.y - 54))
    .toBeLessThanOrEqual(8);
  await expect
    .poll(() =>
      page
        .locator('.detail-text')
        .first()
        .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).opacity),
    )
    .toBe('0');
  await page.keyboard.press('ArrowRight');
  await expect(films.getByRole('button', { name: /Second Title/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');

  // Back: the box set page with the same film focused; Back again: the movie's page, Explore all focused.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('boxset-title')).toHaveText('Saga Box Set');
  await expect(films.getByRole('button', { name: /Second Title/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await expect(
    page.getByTestId('row-boxset').getByRole('button', { name: /Alle entdecken/ }),
  ).toBeFocused();
});

// Native focus scrolling is off (preventScroll); the navigation scrolls what really scrolls.
test('a long filter list scrolls so the focused genre is visible, Down and Up', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ seriesLibrary: true, genres: 40 });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  await expect(page.getByTestId('card-title').first()).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Sortierung · Titel' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Genre/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemcheckbox', { name: 'Action' })).toBeFocused();

  const inList = async (name: string) => {
    const item = page.getByRole('menuitemcheckbox', { name, exact: true });
    await expect(item).toBeFocused();
    await expect
      .poll(async () => {
        const box = (await item.boundingBox())!;
        const list = (await page.locator('.lib-panel-list').boundingBox())!;
        return box.y >= list.y - 1 && box.y + box.height <= list.y + list.height + 1;
      })
      .toBe(true);
  };
  for (let i = 0; i < 41; i += 1) await page.keyboard.press('ArrowDown');
  await inList('Genre 40');
  expect(await page.locator('.lib-panel-list').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  // The panel sits in a fixed backdrop; a step inside the visible part must not move the list.
  const listTop = () => page.locator('.lib-panel-list').evaluate((el) => el.scrollTop);
  const atEnd = await listTop();
  await page.keyboard.press('ArrowUp');
  await inList('Genre 39');
  expect(await listTop()).toBe(atEnd);
  await page.keyboard.press('ArrowDown');
  await inList('Genre 40');
  expect(await listTop()).toBe(atEnd);
  for (let i = 0; i < 41; i += 1) await page.keyboard.press('ArrowUp');
  await inList('Action');
  expect(await listTop()).toBe(0);
});

test('Movies: Recommended opens with the carousel under the pills, Down reaches its buttons and then the rows, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ featured: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const carousel = page.getByTestId('hero-carousel');
  await expect(carousel).toBeVisible();
  await expect(page.getByTestId('hero-slide-number')).toHaveText('01');
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);

  // The hero reaches the top edge of the window, behind the top bar and the pills (which stay on top
  // of it); below the bar it is what it was, 760 px.
  const hero = await page.getByTestId('hero').boundingBox();
  expect(hero!.y).toBeCloseTo(0, 0);
  expect(hero!.height).toBeCloseTo(760 + 141, 0);
  const pill = page.getByRole('tab', { name: 'Empfohlen' });
  const box = await pill.boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(hero!.y + 141);
  expect(box!.y + box!.height).toBeLessThanOrEqual(hero!.y + 141 + 200);
  const topmost = await page.evaluate(
    `document.elementFromPoint(${box!.x + box!.width / 2}, ${box!.y + box!.height / 2})?.closest('[role="tab"]')?.textContent ?? null`,
  );
  expect(topmost).toBe('Empfohlen');

  // Down from the pills reaches "Abspielen", Down again the first row, Up the button again.
  await page.keyboard.press('ArrowDown');
  await expect(
    page.getByTestId('library-screen').getByRole('tab', { name: 'Empfohlen' }),
  ).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /First Title/ })).toBeFocused();
  await expect(carousel).toHaveCSS('opacity', '0');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await expect(carousel).toHaveCSS('opacity', '1');
});

/** What lies at a point: the class of the nearest library header or grid card, or null. */
async function topmostAt(page: Page, x: number, y: number) {
  return page.evaluate(
    `(() => {
      const el = document.elementFromPoint(${x}, ${y});
      if (el?.closest('.library-head')) return 'head';
      if (el?.closest('.grid-slot, .card')) return 'card';
      return el?.className ?? null;
    })()`,
  );
}

const centreOf = async (loc: Locator) => {
  const box = (await loc.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

// The browser rounds the start and the width of an element each on its own: with these widths, seen on
// one machine, "Mediathek" ends at 291 + 203 = 494 and "Sammlungen", which touches it, starts at 493.
test('library header: Right and Left reach every segment of the view switch when their edges fall between two pixels', async ({
  page,
}) => {
  await openHome(page, {});
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  const segment = (name: string) => page.getByRole('tab', { name, exact: true });
  await expect(segment('Empfohlen')).toBeFocused();
  for (const [name, width] of [
    ['Empfohlen', 210.563],
    ['Mediathek', 202.594],
    ['Sammlungen', 241.11],
  ] as const) {
    await segment(name).evaluate((el, w) => {
      Object.assign(el.style, { boxSizing: 'border-box', width: `${w}px` });
    }, width);
  }
  expect(await segment('Sammlungen').evaluate((el) => el.getBoundingClientRect().left)).toBeCloseTo(
    493.16,
    1,
  );
  for (const [key, name] of [
    ['ArrowRight', 'Mediathek'],
    ['ArrowRight', 'Sammlungen'],
    ['ArrowLeft', 'Mediathek'],
    ['ArrowLeft', 'Empfohlen'],
  ] as const) {
    await page.keyboard.press(key);
    await expect(segment(name)).toBeFocused();
  }
});

test('library header on Movies, Recommended with a hero: it leaves with the top bar while the focus is in the rows, takes no pointer, and comes back with the carousel, the pointer at the top edge and a key', async ({
  page,
}) => {
  await openHome(page, { featured: true, crowded: true });
  await restPointerOnBar(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('hero-carousel')).toBeVisible();
  const head = page.locator('.library-head');
  const segment = page.getByRole('tab', { name: 'Mediathek' });
  const at = await centreOf(segment);
  await expect(head).toHaveCSS('opacity', '1');

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-poster:focus')).toBeFocused();
  await expectBarShown(page, false);
  await expect(head).toHaveCSS('opacity', '0');
  // Nothing of the header lies at the segment's place: the hero (or the rows) is there.
  expect(await topmostAt(page, at.x, at.y)).not.toBe('head');
  // A click where the segment was changes nothing.
  await page.mouse.click(at.x, at.y);
  await expect(page.getByTestId('browse')).toHaveCount(0);

  // The pointer resting at the top edge brings back the bar and the header together.
  await page.mouse.move(960, 5);
  await page.mouse.move(962, 6);
  await expectBarShown(page, true);
  await expect(head).toHaveCSS('opacity', '1');
  // It can travel from the bar to the header without either leaving.
  await page.mouse.move(at.x, at.y - 40, { steps: 4 });
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await expectBarShown(page, true);
  await expect(head).toHaveCSS('opacity', '1');
  // A key forgets the pointer, and the rows have the focus: both leave again.
  await page.keyboard.press('ArrowDown');
  await expectBarShown(page, false);
  await expect(head).toHaveCSS('opacity', '0');

  // Up to the carousel: the header is back, and Up from the carousel reaches the selected segment.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await expect(head).toHaveCSS('opacity', '1');
  await expectBarShown(page, true);
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await expect(head).toHaveCSS('opacity', '1');
});

test('library header on Movies, Recommended without a hero: it leaves with the top bar once the rows have scrolled, the row above is drawn in the band they left, and it comes back on the first row', async ({
  page,
}) => {
  await openMovies(page, { movieRows: 6 });
  await restPointerOnBar(page);
  const head = page.locator('.library-head');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card:focus')).toBeFocused();
  // At rest the first card sits at 310 px (measured with the reach rules removed): the reach moves
  // nothing.
  await expectFocusedCardAt(page, 310);
  await expect(head).toHaveCSS('opacity', '1');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  await expectBarShown(page, false);
  await expect(head).toHaveCSS('opacity', '0');
  // The row above the focused one has scrolled up behind where the bar and the header were, and
  // is drawn there: a card of it lies under a point inside the 0-248 px band.
  const above = page.getByTestId('row-lib-1/rec3');
  const card = (await above.locator('.card').first().boundingBox())!;
  const bandY = (Math.max(card.y, 0) + Math.min(card.y + card.height, 248)) / 2;
  expect(card.y).toBeLessThan(248);
  expect(card.y + card.height).toBeGreaterThan(0);
  const hit = await page.evaluate(
    `document.elementFromPoint(${card.x + card.width / 2}, ${bandY})?.closest('[data-testid="row-lib-1/rec3"] .card') !== null`,
  );
  expect(hit).toBe(true);
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowUp');
  await expectBarShown(page, true);
  await expect(head).toHaveCSS('opacity', '1');
  await expectFocusedCardAt(page, 310);
});

test('library header on Movies, Browse: it leaves with the top bar when the grid has scrolled, the grid is drawn up to the window edge with every card in place, and the pointer at the top edge brings back both', async ({
  page,
}) => {
  await openMovies(page, { crowded: true });
  await restPointerOnBar(page);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('grid-track')).toBeVisible();
  const head = page.locator('.library-head');
  const segment = page.getByRole('tab', { name: 'Mediathek' });
  const sort = page.getByRole('button', { name: /^Sortierung/ });
  const segmentAt = await centreOf(segment);
  const sortAt = await centreOf(sort);
  const restBox = (await head.boundingBox())!;
  await expect(head).toHaveCSS('opacity', '1');
  await expectBarShown(page, true);

  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card:focus')).toBeFocused();
  await expectFocusedCardAt(page, 262);
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowDown');
  await expectBarShown(page, false);
  await expect(head).toHaveCSS('opacity', '0');
  // It slides up like the bar: once the transition is done its box lies above where it rested.
  await expect
    .poll(async () => {
      const box = (await head.boundingBox())!;
      return box.y + box.height <= restBox.y + 1;
    })
    .toBe(true);
  // It takes no pointer where it actually sits now: over a grid card, in the translated box.
  const slid = (await head.boundingBox())!;
  expect(await topmostAt(page, 210, slid.y + slid.height / 2)).toBe('card');
  // The grid is drawn where the header and the bar were: a poster, not an empty strip. The
  // focused row sits where it sat before the grid reached up (262 px, measured on the old layout).
  expect(await topmostAt(page, sortAt.x, sortAt.y)).toBe('card');
  expect(await topmostAt(page, segmentAt.x, segmentAt.y)).toBe('card');
  await expectFocusedCardAt(page, 262);

  // The pointer at the top edge brings back the bar and the header, over the grid; Sort opens.
  await page.mouse.move(960, 5);
  await page.mouse.move(962, 6);
  await expectBarShown(page, true);
  await expect(head).toHaveCSS('opacity', '1');
  await page.mouse.move(sortAt.x, sortAt.y - 60, { steps: 4 });
  await page.mouse.move(sortAt.x, sortAt.y, { steps: 4 });
  await expect(head).toHaveCSS('opacity', '1');
  await page.mouse.click(sortAt.x, sortAt.y);
  await expect(page.getByTestId('sort-list')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sort-list')).toHaveCount(0);

  // Back up the grid: the header is shown again with the bar, and Up from the first row reaches
  // it (the Sort button above the grid).
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card:focus')).toBeFocused();
  for (let i = 0; i < 15 && !(await sort.evaluate((el) => el.matches(':focus'))); i += 1)
    await page.keyboard.press('ArrowUp');
  await expect(sort).toBeFocused();
  await expectBarShown(page, true);
  await expect(head).toHaveCSS('opacity', '1');
});

test('library header on Series, Collections: it leaves with the top bar when the grid has scrolled, the grid is drawn up to the window edge, and it comes back at the top', async ({
  page,
}) => {
  await openMovies(page, { seriesLibrary: true, collections: 30, crowded: true });
  await restPointerOnBar(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-series')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('collections')).toBeVisible();
  const head = page.locator('.library-head');
  const segment = page.getByRole('tab', { name: 'Sammlungen' });
  const segmentAt = await centreOf(segment);
  await expect(head).toHaveCSS('opacity', '1');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card:focus')).toBeFocused();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  await expectBarShown(page, false);
  await expect(head).toHaveCSS('opacity', '0');
  expect(await topmostAt(page, segmentAt.x, segmentAt.y)).toBe('card');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowUp');
  await expectBarShown(page, true);
  await expect(head).toHaveCSS('opacity', '1');
  await page.keyboard.press('ArrowUp');
  await expect(segment).toBeFocused();
});

/** The pixels of a one-pixel-wide screenshot strip, one [r, g, b] per row. */
async function pixelStrip(page: Page, x: number, y: number, height: number) {
  const png = await page.screenshot({ clip: { x, y, width: 1, height } });
  return (await page.evaluate(
    `(async () => {
      const img = new Image();
      img.src = 'data:image/png;base64,${png.toString('base64')}';
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = ${height};
      const context = canvas.getContext('2d');
      context.drawImage(img, 0, 0);
      const data = context.getImageData(0, 0, 1, ${height}).data;
      return Array.from({ length: ${height} }, (_, row) => Array.from(data.slice(row * 4, row * 4 + 3)));
    })()`,
  )) as number[][];
}

/** The pixel at a point of the window. */
const pixelAt = async (page: Page, x: number, y: number) => (await pixelStrip(page, x, y, 1))[0]!;
/** The darkest channel of a pixel: 253 or more is the focus fill's plain white. */
const darkest = (pixel: number[]) => Math.min(...pixel);

/** Waits for the slide to end: in its last frames the card is still a fraction of a pixel off. */
const expectFocusedCardAt = (page: Page, y: number) =>
  expect.poll(async () => (await page.locator('.card:focus').boundingBox())!.y).toBeCloseTo(y, 0);

/** Opens the Movies tab (Recommended) of a fresh fake server with the remote. */
async function openMovies(page: Page, options: FakeOptions = {}) {
  const { origin, seen } = await startFakeSilo(options);
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('library-screen')).toBeVisible();
  // The tab's own rows have arrived; before that the content holds nothing to land on below the pills.
  await expect(page.getByTestId('row-title').first()).toBeVisible();
  return { origin, seen };
}

test('library header: one row with the view switch at the left and the Browse tools at the right, and the focus walk between them, keyboard only', async ({
  page,
}) => {
  await openMovies(page);
  const tabs = ['Empfohlen', 'Mediathek', 'Sammlungen'].map((name) =>
    page.getByTestId('view-pills').getByRole('tab', { name }),
  );
  const segmentBoxes = async () =>
    Promise.all(tabs.map(async (tab) => (await tab.boundingBox())!)).then((boxes) =>
      boxes.map(({ x, width }) => ({ x, width })),
    );

  // Down from the top bar lands on the selected segment.
  await expect(page.getByRole('button', { name: 'Filme', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(tabs[0]!).toBeFocused();

  // The switch is one capsule at x 80, y 157 (16 px below the top bar), 75 px high.
  const sw = (await page.getByTestId('view-pills').boundingBox())!;
  expect([sw.x, sw.y, sw.height]).toEqual([80, 157, 75]);
  // The segments lie edge to edge, each 75 px high, the first at the capsule's left edge and the
  // last at its right edge; the capsule's outline is drawn over them.
  const segments = await Promise.all(tabs.map(async (tab) => (await tab.boundingBox())!));
  for (const box of segments) expect([box.y, box.height]).toEqual([157, 75]);
  expect(segments[0]!.x).toBe(80);
  for (let i = 1; i < segments.length; i += 1) {
    expect(Math.abs(segments[i]!.x - (segments[i - 1]!.x + segments[i - 1]!.width))).toBeLessThan(
      0.01,
    );
  }
  const last = segments[segments.length - 1]!;
  expect(Math.abs(last.x + last.width - (sw.x + sw.width))).toBeLessThan(0.01);
  const outline = (await page.evaluate(
    `(() => {
      const style = getComputedStyle(document.querySelector('[data-testid="view-pills"]'), '::after');
      return [style.borderTopWidth, style.borderTopColor];
    })()`,
  )) as string[];
  expect(outline).toEqual(['2px', 'rgba(255, 255, 255, 0.1)']);
  // Recommended has no tools.
  await expect(page.getByTestId('browse-count')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toHaveCount(0);

  // Picking another view moves no segment and changes no width.
  const before = await segmentBoxes();
  // The selected segment has the focus: the focus look, bold.
  await expect(tabs[0]!).toHaveCSS('color', 'rgb(0, 0, 0)');
  await expect(tabs[0]!).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.keyboard.press('ArrowRight');
  await expect(tabs[1]!).toBeFocused();
  // An unselected segment with the focus has the same look.
  await expect(tabs[1]!).toHaveCSS('color', 'rgb(0, 0, 0)');
  await expect(tabs[1]!).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  // The selected one at rest: white on a light fill, bold.
  await expect(tabs[0]!).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(tabs[0]!).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.2)');
  await expect(tabs[0]!).toHaveCSS('font-weight', '700');
  // An unselected one at rest: the dimmer text colour, no fill of its own, semi-bold.
  await expect(tabs[2]!).toHaveCSS('color', 'rgba(237, 237, 237, 0.6)');
  await expect(tabs[2]!).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(tabs[2]!).toHaveCSS('font-weight', '600');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  await expect(tabs[1]!).toHaveAttribute('aria-selected', 'true');
  expect(await segmentBoxes()).toEqual(before);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(tabs[2]!).toHaveAttribute('aria-selected', 'true');
  expect(await segmentBoxes()).toEqual(before);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(tabs[1]!).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('browse')).toBeVisible();

  // Browse: the tools at the right end of the same row, the grid's box at y 248.
  const sort = page.getByRole('button', { name: 'Sortierung · Titel' });
  const filter = page.getByRole('button', { name: 'Filter', exact: true });
  await expect(page.getByTestId('browse-count')).toHaveText('6 Filme');
  const filterBox = (await filter.boundingBox())!;
  const sortBox = (await sort.boundingBox())!;
  expect(filterBox.x + filterBox.width).toBe(1840);
  expect([filterBox.y, filterBox.height, sortBox.y, sortBox.height]).toEqual([157, 75, 157, 75]);
  expect(filterBox.x - (sortBox.x + sortBox.width)).toBe(12);
  const countBox = (await page.getByTestId('browse-count').boundingBox())!;
  expect(sortBox.x - (countBox.x + countBox.width)).toBe(28);
  expect((await page.locator('.browse-main').boundingBox())!.y).toBe(248);

  // The focus walk: the selected segment, Right to the last one, to the sort button and the
  // filter button; Left lands on the selected segment from the sort button.
  await expect(tabs[1]!).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(tabs[2]!).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(sort).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(filter).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(sort).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(tabs[1]!).toBeFocused();

  // Down enters the grid, Up from its first row lands on the tool that had the focus last.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Alpha Title/ })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(sort).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(filter).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Alpha Title/ })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(filter).toBeFocused();

  // Up from a tool goes to the top bar, and Down from there lands on the selected segment again,
  // not on the tool.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Filme', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(tabs[1]!).toBeFocused();
  // Up from a segment goes to the top bar too.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Filme', exact: true })).toBeFocused();
});

for (const largeText of [false, true])
  test(`library header: Collections shows its count and no buttons, its heading scrolls away with the grid and comes back, and Up lands on the selected segment${largeText ? ', in large text' : ''}`, async ({
    page,
  }) => {
    await openMovies(page, { seriesLibrary: true, collections: 14, largeText });
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('tab-series')).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('collections')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Sortierung/ })).toHaveCount(0);
    // The count ends where the row of the header ends.
    const count = page.getByTestId('browse-count');
    await expect(count).toHaveText('14 Sammlungen');
    const countBox = (await count.boundingBox())!;
    expect(countBox.x + countBox.width).toBeCloseTo(1840, 0);

    // The heading stands between the header (its lower edge at y 248) and the first row.
    const heading = page.getByRole('heading', { name: 'Sammlungen' });
    const note = page.getByText('Handverlesene Regale und intelligente Listen dieser Mediathek.');
    const slots = page.locator('.grid-slot');
    const top = async (target: Locator) => (await target.boundingBox())!.y;
    await expect(note).toBeVisible();
    const headingTop = await top(heading);
    expect(headingTop).toBeGreaterThanOrEqual(248);
    const noteBox = (await note.boundingBox())!;
    const firstRowTop = await top(slots.first());
    expect(firstRowTop - (noteBox.y + noteBox.height)).toBeGreaterThanOrEqual(24);

    // Down: the first card, then the second row, which takes the place of the heading.
    await page.keyboard.press('ArrowDown');
    await expect(slots.first().getByRole('button')).toBeFocused();
    expect(await top(heading)).toBe(headingTop);
    await page.keyboard.press('ArrowDown');
    await expect(slots.nth(6).getByRole('button')).toBeFocused();
    await expect.poll(() => top(slots.nth(6))).toBe(262);
    expect(await top(heading)).toBeLessThan(0);
    // Up: the heading is back with the first row, and is no stop on the way to the header.
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => top(heading)).toBe(headingTop);
    await page.keyboard.press('ArrowUp');
    await expect(page.getByRole('tab', { name: 'Sammlungen' })).toBeFocused();
  });

test("library header: the hero's scrim starts at the window's top and leaves no hard edge under the top bar", async ({
  page,
}) => {
  await openMovies(page, { featured: true, posters: true });
  await expect(page.getByTestId('hero-carousel')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  const scrim = page.locator('.library-stage .hero-top-scrim').first();
  await expect(scrim).toHaveCSS('top', '0px');
  await expect(scrim).toHaveCSS('height', '340px');
  expect((await scrim.boundingBox())!.y).toBe(0);
  // The picture has to be there, or there is no edge to look for.
  await expect
    .poll(async () => (await pixelStrip(page, 1300, 400, 1))[0]![0], { timeout: 10_000 })
    .toBeGreaterThan(60);
  // Two pixel rows either side of the bar's lower edge (y 141), well right of the avatar and the
  // tabs: the picture, the bar's own fade and the scrim must not step at that edge.
  const rows = await pixelStrip(page, 1600, 136, 8);
  for (let channel = 0; channel < 3; channel += 1) {
    expect(Math.abs(rows[3]![channel]! - rows[7]![channel]!)).toBeLessThanOrEqual(6);
  }
});

test("library header: a focused control is plain white, the top bar's fade does not dim it", async ({
  page,
}) => {
  await openMovies(page);
  const select = page.getByTestId('view-pills').getByRole('tab', { name: 'Mediathek' });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  // The selected segment: 6 px below its top edge and 6 px above its bottom edge.
  await expect(select).toBeFocused();
  const segment = (await select.boundingBox())!;
  const x = segment.x + 12;
  expect(darkest(await pixelAt(page, x, segment.y + 6))).toBeGreaterThanOrEqual(253);
  expect(darkest(await pixelAt(page, x, segment.y + segment.height - 6))).toBeGreaterThanOrEqual(
    253,
  );

  // The Filter button.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const filter = page.getByRole('button', { name: 'Filter', exact: true });
  await expect(filter).toBeFocused();
  const button = (await filter.boundingBox())!;
  expect(darkest(await pixelAt(page, button.x + 24, button.y + 6))).toBeGreaterThanOrEqual(253);
  expect(
    darkest(await pixelAt(page, button.x + 24, button.y + button.height - 6)),
  ).toBeGreaterThanOrEqual(253);
});

test('library header: a focused segment over the hero is plain white', async ({ page }) => {
  await openMovies(page, { featured: true, posters: true });
  await expect(page.getByTestId('hero-carousel')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  const tab = page.getByTestId('view-pills').getByRole('tab', { name: 'Empfohlen' });
  await expect(tab).toBeFocused();
  const box = (await tab.boundingBox())!;
  // The first segment's left end is rounded, so the points lie 24 px in.
  expect(darkest(await pixelAt(page, box.x + 24, box.y + 6))).toBeGreaterThanOrEqual(253);
  expect(darkest(await pixelAt(page, box.x + 24, box.y + box.height - 6))).toBeGreaterThanOrEqual(
    253,
  );
});

test('library header: the sort list and the filter panel open over the header row', async ({
  page,
}) => {
  await openMovies(page);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  const head = page.getByTestId('library-head-row');
  const topmost = (x: number, y: number) =>
    page.evaluate(
      `document.elementFromPoint(${x}, ${y})?.closest('.dialog-backdrop, [data-testid="library-head-row"]')?.className ?? null`,
    );
  // Right, Right: the sort button; Enter opens the list. The header row is under its backdrop.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const sortList = page.getByTestId('sort-list');
  await expect(sortList).toBeVisible();
  const row = (await head.boundingBox())!;
  const sortBox = (await sortList.boundingBox())!;
  // Under the header's controls and in its empty middle the backdrop is on top. The panel does not
  // reach the header row (it is centred lower), so there is no point both cover.
  expect(sortBox.y).toBeGreaterThan(row.y + row.height);
  expect(await topmost(1840 - 60, row.y + 37)).toBe('dialog-backdrop');
  expect(await topmost(200, row.y + 37)).toBe('dialog-backdrop');
  await page.keyboard.press('Escape');
  await expect(sortList).toHaveCount(0);

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const panel = page.getByTestId('filter-panel');
  await expect(panel).toBeVisible();
  const panelBox = (await panel.boundingBox())!;
  expect(panelBox.y).toBeGreaterThan(row.y + row.height);
  expect(await topmost(1840 - 60, row.y + 37)).toBe('dialog-backdrop');
  expect(await topmost(200, row.y + 37)).toBe('dialog-backdrop');
});
