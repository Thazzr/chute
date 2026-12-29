import { expect, test } from '@playwright/test';
import { pickEntry } from '../bar.ts';
import { distIndexUrl } from '../paths.ts';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';

test.afterAll(stopFakeServers);

test('Your Stuff: the three lists, a title and back onto its card, one off the watchlist and one off the history, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ lists: true, series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  const view = (name: string) => page.getByRole('tab', { name, exact: true });
  const card = (name: RegExp) => page.getByTestId('browse').getByRole('button', { name });
  const count = page.getByTestId('browse-count');
  /** The types the app can open, which "Alle Medien" asks for. */
  const openable = {
    match: 'any',
    rules: ['movie', 'series', 'season', 'episode'].map((value) => ({
      field: 'type',
      op: 'is',
      value,
    })),
  };
  /** The bodies the server got under a path. */
  const bodies = (path: string): unknown[] =>
    seen.filter((entry) => entry.path === path).map((entry) => JSON.parse(entry.body!) as unknown);
  const lastRead = () => bodies('/api/v2/catalog/query').pop();
  /** Opens the menu of the focused card with the held OK and goes down to an entry. */
  const choose = async (name: string) => {
    await page.keyboard.down('Enter');
    await expect(page.getByTestId('card-menu')).toBeVisible();
    await page.keyboard.up('Enter');
    const entries = page.getByTestId('card-menu').getByRole('button');
    await expect(entries.first()).toBeFocused();
    const at = (await entries.allTextContents()).indexOf(name);
    for (let i = 1; i <= at; i += 1) {
      await press('ArrowDown');
      await expect(entries.nth(i)).toBeFocused();
    }
    await expect(entries.nth(at)).toHaveText(name);
    await press('Enter');
  };

  // The last tab; its menu opens on the favourites.
  for (let i = 0; i < 4; i += 1) await press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Deine Inhalte', exact: true })).toBeFocused();
  await press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Favoriten' })).toBeFocused();
  await press('Enter');
  await expect(count).toHaveText('3 Ergebnisse');
  expect(lastRead()).toEqual({ source: 'favorites', limit: 40, groups: [openable] });

  // A title of the favourites and back onto its card.
  await press('ArrowDown');
  await expect(view('Favoriten')).toBeFocused();
  await press('ArrowDown', 'ArrowRight', 'ArrowRight');
  await expect(card(/A Show/)).toBeFocused();
  await press('Enter');
  await expect(page.getByTestId('detail-title')).toBeVisible();
  await press('Escape');
  await expect(card(/A Show/)).toBeFocused();
  await page.waitForTimeout(500);
  await expect(card(/A Show/)).toBeFocused();

  // The watchlist by title: the first one leaves, and the next has the focus.
  await press('Escape');
  await expect(view('Favoriten')).toBeFocused();
  await press('ArrowRight', 'Enter');
  await expect(view('Merkliste')).toHaveAttribute('aria-selected', 'true');
  await expect(count).toHaveText('3 Ergebnisse');
  await press('ArrowRight', 'ArrowRight');
  await expect(page.getByRole('button', { name: /^Sortierung/ })).toBeFocused();
  await press('Enter', 'ArrowDown', 'Enter');
  await expect(page.getByRole('button', { name: 'Sortierung · Titel' })).toBeFocused();
  await expect
    .poll(lastRead)
    .toEqual({ source: 'watchlist', sort: 'title', order: 'asc', limit: 40, groups: [openable] });
  // Until the answer is drawn there is no card for Down to land on.
  await expect(page.getByTestId('browse').locator('.card').first()).toContainText('A Show');
  await press('ArrowDown');
  await expect(card(/A Show/)).toBeFocused();
  await choose('Von der Merkliste entfernen');
  await expect(card(/A Show/)).toHaveCount(0);
  await expect(count).toHaveText('2 Ergebnisse');
  await expect(card(/First Title/)).toBeFocused();
  await expect(page.getByTestId('notice')).toBeVisible();
  expect(seen.some((e) => e.method === 'DELETE' && e.path === '/api/v2/watchlist/s1')).toBe(true);

  // The history asks first; Back keeps the title, the second button takes it off.
  await press('Escape', 'ArrowRight', 'Enter');
  await expect(view('Verlauf')).toHaveAttribute('aria-selected', 'true');
  await expect(count).toHaveText('3 Ergebnisse');
  await press('ArrowDown');
  await expect(card(/A Show/)).toBeFocused();
  const dialog = page.getByTestId('history-remove');
  await choose('Aus dem Verlauf entfernen');
  await expect(dialog).toContainText('Wiedergabedaten der Serie entfernen?');
  await expect(dialog.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
  await press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(card(/A Show/)).toBeFocused();
  await choose('Aus dem Verlauf entfernen');
  await expect(dialog.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
  await press('ArrowDown');
  await expect(dialog.getByRole('button', { name: 'Entfernen' })).toBeFocused();
  await press('Enter');
  await expect(card(/A Show/)).toHaveCount(0);
  await expect(count).toHaveText('2 Ergebnisse');
  await expect(card(/First Title/)).toBeFocused();
  await expect(page.getByTestId('notice')).toHaveText('Wiedergabedaten entfernt');
  expect(bodies('/api/v2/history/remove')).toEqual([
    { targets: [{ content_id: 's1', scope: 'show' }] },
  ]);
});

test('Your Stuff: a sort of the watchlist is saved on the server and found on the next visit, and so is the own order, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ lists: true, series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  const tab = (name: string) => page.getByRole('button', { name, exact: true });
  const watchlist = page.getByRole('tab', { name: 'Merkliste', exact: true });
  const sort = page.getByRole('button', { name: /^Sortierung/ });
  const cards = page.getByTestId('browse').locator('.card');
  const shows = async (name: string, titles: RegExp[]) => {
    await expect(cards).toHaveText(titles);
    await expect(sort).toHaveText(`Sortierung · ${name}`);
  };
  const writes = (): unknown[] =>
    seen
      .filter((entry) => entry.path === '/api/v2/collections/sort-preference')
      .map(({ method, profileId, body }) => [method, profileId, JSON.parse(body!)]);
  /** Goes from the watchlist's segment to the Sort button and opens its list. */
  const openSort = async () => {
    await press('ArrowRight', 'ArrowRight');
    await expect(sort).toBeFocused();
    await press('Enter');
    await expect(page.getByTestId('sort-list')).toBeVisible();
  };
  /** From the Sort button to the calendar and back to the watchlist, which is still the view. */
  const comeBack = async () => {
    await press('Escape');
    await expect(watchlist).toBeFocused();
    await press('Escape');
    await expect(tab('Deine Inhalte')).toBeFocused();
    await press('ArrowLeft');
    await pickEntry(page, 'Kalender');
    await expect(page.getByTestId('browse')).toHaveCount(0);
    await press('ArrowRight', 'Enter');
    await expect(page.getByRole('menuitem', { name: 'Merkliste' })).toBeFocused();
    await press('Enter');
    await expect(watchlist).toHaveAttribute('aria-selected', 'true');
  };
  const own = [/Third Title/, /A Show/, /First Title/];
  const byTitle = [/A Show/, /First Title/, /Third Title/];

  for (let i = 0; i < 4; i += 1) await press('ArrowRight');
  await pickEntry(page, 'Favoriten');
  await press('ArrowDown', 'ArrowRight', 'Enter');
  await expect(watchlist).toHaveAttribute('aria-selected', 'true');
  await shows('Listenreihenfolge', own);

  await openSort();
  await press('ArrowDown', 'Enter');
  await shows('Titel', byTitle);
  await expect(sort).toBeFocused();
  await expect.poll(writes).toHaveLength(1);
  await comeBack();
  await shows('Titel', byTitle);

  await press('ArrowDown');
  await expect(watchlist).toBeFocused();
  await openSort();
  await press('ArrowUp', 'Enter');
  await shows('Listenreihenfolge', own);
  await comeBack();
  await shows('Listenreihenfolge', own);
  expect(writes()).toEqual([
    ['PUT', 'profile-1', { collection_kind: 'watchlist', field: 'title', order: 'asc' }],
    ['PUT', 'profile-1', { collection_kind: 'watchlist', field: '', order: '' }],
  ]);
});
