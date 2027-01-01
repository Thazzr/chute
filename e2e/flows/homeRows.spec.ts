import { expect, test, type Page } from '@playwright/test';
import type { components } from '../../src/api/generated/schema';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import { OWN_ROW } from '../fake/homeRows.ts';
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
  await page.keyboard.press('ArrowRight');
  const entry = page.getByTestId('settings-arrange-rows');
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
  await page.locator('[data-focus-key="arrange-row-recently_added-hide"]').click({ force: true });
  await page.waitForTimeout(200);
  await expect(surface('trending')).toBeFocused();
  expect(saves()).toBe(0);

  await surface('shelf').click();
  await expect.poll(saves).toBe(1);
  expect(await rowsOn(page)).toEqual([...others.slice(0, 3), first, ...others.slice(3)]);
  await expect(surface('trending')).toBeFocused();
  await expect(page.getByText('Ausgeblendet')).toHaveCount(0);
});
