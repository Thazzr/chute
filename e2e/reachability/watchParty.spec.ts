import { expect, type Page } from '@playwright/test';
import { openFromBar } from '../bar.ts';
import { partySuggestion, routeRoomSocket } from '../fake/watchParty.ts';
import type { FakeOptions } from '../fakeSilo.ts';
import { activate, byKey, RICH, screenTest, setUpAudits, tab } from './harness.ts';

setUpAudits();

const PARTY: FakeOptions = { ...RICH, watchParty: 'next' };

const openStart = async (page: Page) => {
  await openFromBar(page, 'Deine Inhalte', 'Watch Party');
  await expect(tab(page, 'Watch Party erstellen')).toBeVisible();
};
/** A room of one's own with something suggested, or the one of Mia Sommer. */
const openRoom = async (page: Page, mode: 'host_pick' | 'vote' | 'guest') => {
  const socket = await routeRoomSocket(page);
  await openStart(page);
  if (mode === 'guest') {
    await page.getByLabel('Raumcode').fill('K7QM2XPD');
    await activate(page, tab(page, 'Beitreten'));
  } else await activate(page, tab(page, 'Watch Party erstellen'));
  await expect.poll(socket.closed).toBe(false);
  if (mode !== 'guest') socket.change({ selection_mode: mode, selected_content_id: undefined });
  socket.suggest(() =>
    ['Mondgärten', 'Nachtbus 41', 'Stille Post'].map((one) => partySuggestion(one)),
  );
  await expect(
    byKey(page, mode === 'vote' ? 'suggestion:Stille Post' : 'party-suggestions-open'),
  ).toBeVisible();
};
const openPicker = async (page: Page) => {
  await openRoom(page, 'host_pick');
  await activate(page, byKey(page, 'party-pick'));
  await expect(page.getByTestId('party-picker').locator('.card').first()).toBeVisible();
};
const openSearch = async (page: Page) => {
  await openPicker(page);
  await activate(page, page.getByRole('tab', { name: 'Suche' }));
  await activate(page, page.getByTestId('osk-a'));
  await expect(page.getByTestId('search-results').locator('.card').first()).toBeVisible();
};
const openSeries = async (page: Page) => {
  await openPicker(page);
  await activate(page, page.getByRole('button', { name: /A Show/ }).first());
  await expect(page.getByTestId('party-episodes')).toBeVisible();
};

screenTest('watch party', PARTY, openStart);
screenTest('watch party room', PARTY, (page) => openRoom(page, 'host_pick'));
screenTest('watch party vote', PARTY, (page) => openRoom(page, 'vote'));
screenTest('watch party room with a title', PARTY, (page) => openRoom(page, 'guest'));
screenTest('watch party picker', PARTY, openPicker);
screenTest('watch party search', PARTY, openSearch);
screenTest('watch party series', PARTY, openSeries);
screenTest('watch party episode', PARTY, async (page) => {
  await openSeries(page);
  await activate(page, page.getByTestId('party-episodes').locator('.card').nth(1));
  await expect(byKey(page, 'party-choose')).toBeVisible();
});
