import { expect, test, type Page } from '@playwright/test';
import type { components } from '../../src/api/generated/schema';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import { OWN_ROW } from '../fake/homeRows.ts';
import { distIndexUrl } from '../paths.ts';
import { hold, openSettingsFromHome, pressUntilFocused } from './support.ts';

test.afterAll(stopFakeServers);

const surfaceOn = (page: Page) => (id: string) => page.getByTestId(`arrange-row-${id}`);
/** The ids of the page's rows in their order. */
const rowsOn = (page: Page) =>
  page
    .locator('[data-testid^="arrange-row-"]')
    .evaluateAll((rows) =>
      rows.map((row) => row.getAttribute('data-testid')!.slice('arrange-row-'.length)),
    );
/** From the section list of the settings to the button that opens the page. */
async function toEntry(page: Page) {
  await pressUntilFocused(page, 'ArrowDown', page.getByTestId('settings-nav-home'));
  await page.keyboard.press('Enter');
  const entry = page.getByTestId('settings-arrange-rows');
  // It does not join the rows while the focus is in them.
  await expect(entry).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(entry).toBeFocused();
  return entry;
}

test('Arrange rows: a row is carried two places down and another one hidden, Back lands on the entry, and Home shows the new order, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    series: true,
    homeLibraries: true,
    collectionRow: true,
    arrangeRows: true,
  });
  await openSettingsFromHome(page, origin);
  const surface = surfaceOn(page);
  const order = async () => (await rowsOn(page)).slice(0, 4);
  const saves = () =>
    seen
      .filter((e) => e.method === 'PUT' && e.path === '/api/v2/profile/sections')
      .map((e) => {
        expect(e.search).toBe('?scope=home');
        return JSON.parse(e.body) as components['schemas']['SectionOverrideSet'];
      });

  const entry = await toEntry(page);
  await page.keyboard.press('Enter');
  await expect(surface('trending')).toBeFocused();
  expect(await order()).toEqual(['trending', 'continue_watching', 'recently_added', 'shelf']);

  // OK held on picks the row up once. Left does nothing now, and the row keeps the focus on its way.
  await page.keyboard.press('ArrowDown');
  await hold(page, 'Enter');
  const hint = page.getByTestId('arrange-hint');
  await expect(hint).toContainText('brich mit Zurück ab');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect.poll(order).toEqual(['trending', 'recently_added', 'shelf', 'continue_watching']);
  await expect(surface('continue_watching')).toBeFocused();
  expect(saves()).toEqual([]);

  const homeReads = seen.filter((e) => e.path === '/api/v2/home/sections').length;

  // Put down: every row has its place, and the profile's own row is sent as it was saved.
  await page.keyboard.press('Enter');
  await expect(hint).toContainText('Drück OK');
  await expect.poll(() => saves().length).toBe(1);
  const moved = saves()[0]!;
  expect(moved.listed_ids!.slice(0, 4)).toEqual([
    'trending',
    'recently_added',
    'shelf',
    'continue_watching',
  ]);
  expect(moved.overrides.map((o) => o.section_id || o.id)).toEqual(moved.listed_ids);
  expect(moved.overrides.map((o) => o.position)).toEqual(moved.listed_ids!.map((_, at) => at));
  expect(moved.overrides.find((o) => o.id === OWN_ROW.id)).toMatchObject({
    user_section_type: 'hidden_gems',
    user_title: 'Hidden gems',
    user_config: { min_rating: 7 },
  });
  await expect(surface('continue_watching')).toBeFocused();
  await expect(surface('continue_watching')).toHaveAttribute('aria-disabled', 'false');
  // Home is read again now, so that it opens in the new order.
  expect(seen.filter((e) => e.path === '/api/v2/home/sections').length).toBeGreaterThan(homeReads);

  // Hide the row two places up, from its second pill.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(surface('recently_added')).toContainText('Ausgeblendet');
  expect(saves()).toHaveLength(2);
  expect(
    saves()[1]!
      .overrides.filter((o) => o.hidden)
      .map((o) => o.section_id),
  ).toEqual(['recently_added']);

  await page.keyboard.press('Escape');
  await expect(entry).toBeFocused();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await expect
    .poll(() =>
      page
        .getByTestId('home')
        .locator('[data-testid^="row-"][data-testid*="_"], [data-testid="row-shelf"]')
        .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-testid'))),
    )
    .toEqual(['row-shelf', 'row-continue_watching']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('row-shelf').locator(':focus')).toHaveCount(1);
});

test("Arrange rows: in large text a row at the edge of the screen stays whole when it is picked up, a held key carries it to the end of the list, and the reset brings the server's rows back with the focus on the first, keyboard only", async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    series: true,
    homeLibraries: true,
    arrangeRows: true,
    largeText: true,
  });
  await openSettingsFromHome(page, origin);
  const surface = surfaceOn(page);
  const writes = (method: string) =>
    seen.filter((e) => e.method === method && e.path === '/api/v2/profile/sections').length;
  const entry = await toEntry(page);
  await page.keyboard.press('Enter');
  await expect(surface('trending')).toBeFocused();
  const before = await rowsOn(page);

  // The line above the list needs a second line while a row is carried, which takes room from the list.
  await pressUntilFocused(page, 'ArrowDown', surface('documentaries'));
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('arrange-hint')).toContainText('brich mit Zurück ab');
  await expect(surface('documentaries')).toBeInViewport({ ratio: 1 });

  for (let i = 0; i < 4; i += 1) await hold(page, 'ArrowDown');
  expect(await rowsOn(page)).toEqual([
    ...before.filter((id) => id !== 'documentaries'),
    'documentaries',
  ]);
  await expect(surface('documentaries')).toBeFocused();
  await expect(surface('documentaries')).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  await expect.poll(() => writes('PUT')).toBe(1);
  await expect(surface('documentaries')).toHaveAttribute('aria-disabled', 'false');

  // The question opens on the answer that changes nothing, which gives the focus back.
  const reset = page.getByTestId('arrange-reset');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toContainText('Die Reihe, die du angelegt hast');
  await page.keyboard.press('Enter');
  await expect(reset).toBeFocused();
  expect(writes('DELETE')).toBe(0);

  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(surface('trending')).toBeFocused();
  await expect(reset).toHaveCount(0);
  expect(await rowsOn(page)).toEqual(before.filter((id) => id !== OWN_ROW.id));
  await expect(surface('trending')).toBeInViewport({ ratio: 1 });
  expect(writes('DELETE')).toBe(1);

  await page.keyboard.press('Escape');
  await expect(entry).toBeFocused();
});

test('Arrange rows: Back leads to the entry when the rows cannot be read, and Home says that it is empty once every row is hidden, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({
    series: true,
    homeLibraries: true,
    arrangeRows: true,
  });
  await page.route('**/profile/sections/settings?*', (route) => route.abort());
  await openSettingsFromHome(page, origin);
  const entry = await toEntry(page);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('arrange-retry')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(entry).toBeFocused();

  await page.unroute('**/profile/sections/settings?*');
  await page.keyboard.press('Enter');
  await expect(surfaceOn(page)('trending')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  for (const id of await rowsOn(page)) {
    const hide = page.locator(`[data-focus-key="arrange-row-${id}-hide"]`);
    await pressUntilFocused(page, 'ArrowDown', hide, 1);
    await page.keyboard.press('Enter');
    await expect(hide).toBeChecked();
    await expect(hide).toHaveAttribute('aria-disabled', 'false');
  }

  await page.keyboard.press('Escape');
  await expect(entry).toBeFocused();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Escape');
  await expect(page.getByTestId('home-empty')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('topbar').locator(':focus')).toHaveCount(1);
});

test('Arrange rows: an On Now row of Live TV is moved below another section and one is hidden, and Home shows both, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    series: true,
    homeLibraries: true,
    collectionRow: true,
    arrangeRows: true,
    live: 'allowed',
  });
  await openSettingsFromHome(page, origin);
  const surface = surfaceOn(page);
  const writes = () =>
    seen
      .filter((e) => e.method !== 'GET')
      .filter((e) => /\/(home-rows|profile\/sections)$/.test(e.path))
      .map((e) => [
        e.path,
        (JSON.parse(e.body) as components['schemas']['TVHomeRowReplace']).items.map(
          ({ id, after, hidden }) => [id, after, hidden],
        ),
      ]);

  const entry = await toEntry(page);
  await page.keyboard.press('Enter');
  await expect(surface('air')).toBeFocused();
  expect((await rowsOn(page)).slice(0, 7)).toEqual([
    'air',
    'trending',
    'continue_watching',
    'evening',
    'recently_added',
    'sports',
    'shelf',
  ]);
  // The name stands for the title it does not have, and is no note as well.
  await expect(page.locator('#arrange-row-air-title')).toHaveText('Jetzt im TV');
  await expect(surface('air')).toHaveText('Jetzt im TV');
  await expect(surface('evening')).toHaveText('Evening NewsVon dir angelegt · Jetzt im TV');
  await expect(surface('sports')).toContainText('Jetzt im TV · Sender nicht verfügbar');

  await pressUntilFocused(page, 'ArrowDown', surface('evening'));
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(surface('evening')).toBeFocused();
  await expect(surface('evening')).toHaveAttribute('aria-disabled', 'false');
  await pressUntilFocused(page, 'ArrowUp', surface('air'));
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(surface('air')).toContainText('Ausgeblendet');
  const placed = [
    ['evening', 'recently_added', false],
    ['sports', 'recently_added', false],
  ];
  expect(writes()).toEqual([
    ['/api/v2/tv/home-rows', [['air', null, false], ...placed]],
    ['/api/v2/tv/home-rows', [['air', null, true], ...placed]],
  ]);

  await page.keyboard.press('Escape');
  await expect(entry).toBeFocused();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Escape');
  await expect
    .poll(() =>
      page
        .getByTestId('home')
        .locator('[data-testid^="row-"][data-testid*="_"], [data-testid^="row-tv:"]')
        .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-testid'))),
    )
    .toEqual(['row-continue_watching', 'row-recently_added', 'row-tv:evening']);
});

test('Arrange rows: with the pointer a press picks a row up, and the next one puts it down where it lands', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    series: true,
    homeLibraries: true,
    arrangeRows: true,
  });
  await openSettingsFromHome(page, origin);
  await toEntry(page);
  await page.keyboard.press('Enter');
  const surface = surfaceOn(page);
  await expect(surface('trending')).toBeFocused();
  const [first, ...others] = await rowsOn(page);
  const saves = () => seen.filter((e) => e.method === 'PUT').length;

  // On itself: nothing has moved.
  await surface('trending').click();
  await expect(surface('trending')).toHaveAttribute('aria-pressed', 'true');
  await surface('trending').click();
  await expect(surface('trending')).toHaveAttribute('aria-pressed', 'false');

  // The carried row keeps the focus under the moving cursor, and no other control can be used.
  await surface('trending').click();
  await surface('continue_watching').hover();
  await page.getByRole('tab', { name: 'Movies', exact: true }).click();
  await page.getByTestId('arrange-banner').click({ force: true });
  await page.locator('[data-focus-key="arrange-row-recently_added-hide"]').click({ force: true });
  await page.waitForTimeout(200);
  await expect(surface('trending')).toBeFocused();
  expect(saves()).toBe(0);

  await surface('shelf').click();
  await expect.poll(saves).toBe(1);
  expect(await rowsOn(page)).toEqual([...others.slice(0, 3), first, ...others.slice(3)]);
  await expect(surface('trending')).toBeFocused();
  await expect(page.getByText('Ausgeblendet')).toHaveCount(0);

  // The pills, the button of the banner and its choices take a press too.
  await page.getByRole('tab', { name: 'Movies', exact: true }).click();
  await page.getByTestId('arrange-banner').click();
  await page.getByRole('radio', { name: 'Empfohlen für dich' }).click();
  await expect(page.getByTestId('arrange-banner-title')).toHaveText('Empfohlen für dich');
  await expect(page.getByTestId('arrange-banner')).toBeFocused();
});

test('Arrange rows: a library gets another order and another banner from its own page, and its Recommended view opens with both, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    series: true,
    homeLibraries: true,
    arrangeRows: true,
    movieRows: 3,
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  // The library is visited first: what it has read then must not be what it opens with later.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const titles = page.getByTestId('recommended').getByTestId('row-title');
  await expect(titles).toHaveText(['Empfohlen für dich', 'More 2', 'More 3']);
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await toEntry(page);
  await page.keyboard.press('Enter');
  const surface = surfaceOn(page);
  const pill = (name: string) => page.getByRole('tab', { name, exact: true });
  const change = page.getByTestId('arrange-banner');
  const saves = () =>
    seen
      .filter((e) => e.method === 'PUT' && e.path === '/api/v2/profile/sections')
      .map((e) => {
        expect(e.search).toBe('?scope=library&library_id=1');
        return JSON.parse(e.body) as components['schemas']['SectionOverrideSet'];
      });
  const libraryReads = () =>
    seen.filter((e) => e.path === '/api/v2/library/1/sections' && e.method === 'GET').length;

  // Up from the first row leads past the banner to the pills. OK on one shows its rows.
  await expect(surface('trending')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(change).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(pill('Start')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(surface('rec3')).toBeVisible();
  await expect(pill('Movies')).toBeFocused();
  expect(await rowsOn(page)).toEqual(['lib-trending', 'rec', 'lib-shelf', 'rec2', 'rec3']);

  await page.keyboard.press('ArrowDown');
  await expect(change).toBeFocused();
  await page.keyboard.press('Enter');
  // A row of collections is not on offer.
  const choices = page.getByTestId('arrange-banner-dialog').getByRole('radio');
  await expect(choices).toHaveText([
    'Kein Banner',
    'Trending',
    'Empfohlen für dich',
    'More 2',
    'More 3',
  ]);
  await expect(choices.nth(1)).toBeFocused();
  await expect(choices.nth(1)).toBeChecked();
  await page.keyboard.press('Enter');
  await expect(change).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('arrange-banner-title')).toHaveText('More 2');
  await expect(change).toBeFocused();
  // What was set already has sent nothing.
  expect(saves().map(({ overrides }) => overrides.map((o) => [o.section_id, o.featured]))).toEqual([
    [
      ['lib-trending', false],
      ['rec2', true],
    ],
  ]);

  const readsBefore = libraryReads();
  await pressUntilFocused(page, 'ArrowDown', surface('rec3'));
  await page.keyboard.press('Enter');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect.poll(() => saves().length).toBe(2);
  await expect.poll(libraryReads).toBeGreaterThan(readsBefore);
  expect(await rowsOn(page)).toEqual(['lib-trending', 'rec3', 'rec', 'lib-shelf', 'rec2']);

  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Escape');
  await expect(page.getByTestId('hero-carousel')).toBeVisible();
  await expect(titles).toHaveText(['More 3', 'Empfohlen für dich']);
  expect(seen.some((e) => e.path === '/api/v2/library/1/sections/rec2/items')).toBe(true);
});

test('Arrange rows: pills that arrive late leave the focused row in view at the foot of the list', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true, homeLibraries: true, arrangeRows: true });
  let answer = () => {};
  const late = new Promise<void>((resolve) => (answer = resolve));
  await page.route(/\/user\/libraries$/, async (route) => {
    await late;
    await route.continue();
  });
  await openSettingsFromHome(page, origin);
  await toEntry(page);
  await page.keyboard.press('Enter');
  const surface = surfaceOn(page);
  await expect(surface('trending')).toBeFocused();
  await pressUntilFocused(page, 'ArrowDown', surface('returning'));
  await expect(page.getByRole('tab')).toHaveCount(0);
  answer();
  await expect(page.getByRole('tab')).toHaveCount(4);
  await expect(surface('returning')).toBeFocused();
  await expect(surface('returning')).toBeInViewport({ ratio: 1 });
});

test('Arrange rows: on a library without rows Down leaves the focus on its pill, and Back leads to the entry, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true, homeLibraries: true, arrangeRows: true });
  await page.route(/\/profile\/sections\/settings\?.*library_id/, (route) =>
    route.fulfill({ json: { items: [] } }),
  );
  await openSettingsFromHome(page, origin);
  const entry = await toEntry(page);
  await page.keyboard.press('Enter');
  const movies = page.getByRole('tab', { name: 'Movies', exact: true });
  await expect(surfaceOn(page)('trending')).toBeFocused();
  await pressUntilFocused(page, 'ArrowUp', page.getByRole('tab', { name: 'Start', exact: true }));
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('arrange-hint')).toHaveText('Movies hat keine Reihen.');
  await page.keyboard.press('ArrowDown');
  // The browser's own focus would stay on the pill even if the navigation had left it.
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(movies).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(entry).toBeFocused();
});
