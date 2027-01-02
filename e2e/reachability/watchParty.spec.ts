import { expect, type Page } from '@playwright/test';
import { openFromBar } from '../bar.ts';
import { partySuggestion, routeRoomSocket } from '../fake/watchParty.ts';
import type { FakeOptions } from '../fakeSilo.ts';
import { armVideo, pressUntilFocused } from '../flows/support.ts';
import { activate, byKey, holdCard, RICH, screenTest, setUpAudits, tab } from './harness.ts';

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
  return socket;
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
screenTest('watch party to go back to', PARTY, async (page) => {
  await openRoom(page, 'guest');
  await page.keyboard.press('Escape');
  await expect(byKey(page, 'party-recent:K7QM2XPD')).toBeVisible();
});
screenTest('watch party for a title', PARTY, async (page) => {
  await holdCard(
    page,
    page.getByTestId('row-continue_watching').getByRole('button', { name: /Second Title/ }),
  );
  await activate(page, tab(page, 'Watch Party starten'));
  await expect(tab(page, 'Watch Party erstellen')).toBeVisible();
});
screenTest(
  'watch party rules',
  PARTY,
  async (page) => {
    await openRoom(page, 'host_pick');
    await activate(page, byKey(page, 'party-rules'));
    await expect(page.getByTestId('party-rules')).toBeVisible();
  },
  '[data-testid="party-rules"]',
);
screenTest('watch party room', PARTY, async (page) => {
  await openRoom(page, 'host_pick');
});
screenTest('watch party vote', PARTY, async (page) => {
  await openRoom(page, 'vote');
});
screenTest('watch party room with a title', PARTY, async (page) => {
  await openRoom(page, 'guest');
});
screenTest('watch party room with a title to go on with', PARTY, async (page) => {
  const socket = await openRoom(page, 'host_pick');
  socket.change({ selected_content_id: 'm2', resume_position_seconds: 6067 });
  await expect(byKey(page, 'party-restart')).toBeVisible();
});
screenTest('watch party room while it plays', PARTY, async (page) => {
  await openStart(page);
  const socket = await routeRoomSocket(page);
  await activate(page, tab(page, 'Watch Party erstellen'));
  await expect.poll(socket.closed).toBe(false);
  socket.start();
  await expect(page.getByTestId('player')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(byKey(page, 'party-stop')).toBeVisible();
});
screenTest(
  'watch party people in the player',
  PARTY,
  async (page) => {
    const socket = await openRoom(page, 'guest');
    socket.start();
    await armVideo(page);
    await expect(page.getByTestId('player-cue')).toHaveText('Warten auf Mia Sommer');
    // The bar comes by itself, as the room stands; before the first frame no key but Back does anything.
    await expect(byKey(page, 'scrubber')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await pressUntilFocused(page, 'ArrowRight', tab(page, 'Dabei'));
    await page.keyboard.press('Enter');
    await expect(byKey(page, 'player-menu-people-list')).toBeFocused();
  },
  '[data-testid="player-menu-people"]',
);
screenTest('watch party next episode', PARTY, async (page) => {
  const socket = await openRoom(page, 'host_pick');
  socket.next('e12', 600);
  await expect(byKey(page, 'party-next-cancel')).toBeVisible();
});
screenTest('watch party picker', PARTY, openPicker);
screenTest('watch party search', PARTY, openSearch);
screenTest('watch party series', PARTY, openSeries);
screenTest('watch party episode', PARTY, async (page) => {
  await openSeries(page);
  await activate(page, page.getByTestId('party-episodes').locator('.card').nth(1));
  await expect(byKey(page, 'party-choose')).toBeVisible();
});
