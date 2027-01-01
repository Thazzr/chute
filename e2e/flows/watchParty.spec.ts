import { expect, test, type Page } from '@playwright/test';
import { pickEntry } from '../bar.ts';
import { partyPerson, partySuggestion, routeRoomSocket } from '../fake/watchParty.ts';
import { stopFakeServers } from '../fakeSilo.ts';
import { openHome, pressUntilFocused } from './support.ts';

test.afterAll(stopFakeServers);

/** Opens the page of the Watch Party from the top bar, with the focus on its first button. */
async function openPartyPage(page: Page) {
  const socket = await routeRoomSocket(page);
  const { seen } = await openHome(page, { watchParty: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await pressUntilFocused(page, 'ArrowRight', button('Deine Inhalte'));
  await pickEntry(page, 'Watch Party');
  await page.keyboard.press('ArrowDown');
  await expect(button('Watch Party erstellen')).toBeFocused();
  return { seen, socket, button };
}

test('Watch Party: create one, see its code, somebody comes, open the vote and pick again, leave it; the next one is ended', async ({
  page,
}) => {
  const { seen, socket, button } = await openPartyPage(page);
  await page.keyboard.press('Enter');

  const room = page.getByTestId('party-room');
  await expect(room.getByRole('heading', { level: 1 })).toHaveText('K7QM2XPD');
  const people = page.getByTestId('party-people');
  await expect(people).toContainText('Alex (du)');
  await expect(room.getByTestId('qr')).toBeVisible();
  await expect(button('Titel aussuchen')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(button('Alle abstimmen lassen')).toBeFocused();
  const alex = partyPerson('Alex', { is_host: true, is_self: true });
  socket.change({ members: [alex, partyPerson('Mia Sommer', { lobby_ready: true })] });
  await expect(people).toContainText('Mia SommerBereit');
  await expect(room).toContainText('Live · 2 dabei');
  await expect(button('Alle abstimmen lassen')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(room).toContainText('Abstimmung · 2 dabei');
  // What is suggested stays when the host picks again, and can be put up next from there.
  socket.suggest(() => [partySuggestion('Second Title', { content_id: 'm2' })]);
  await expect(page.getByTestId('party-suggestion')).toContainText('von Mia Sommer');
  await expect(button('Selbst aussuchen')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(room).toContainText('Live · 2 dabei');
  await expect(button('Alle abstimmen lassen')).toBeFocused();
  await pressUntilFocused(page, 'ArrowUp', button('Vorschläge · 1'));
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Vorschläge' });
  await expect(dialog.getByRole('button', { name: /^Second Title 2021/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('party-title')).toContainText('Als Nächstes');
  await expect(button('Vorschläge · 1')).toBeFocused();
  await pressUntilFocused(page, 'ArrowUp', button('Party verlassen'));
  await page.keyboard.press('Enter');
  await expect(button('Watch Party erstellen')).toBeFocused();
  // The server counts who is connected, so a page that is left must let go.
  await expect.poll(socket.closed).toBe(true);

  await page.keyboard.press('Enter');
  await pressUntilFocused(page, 'ArrowRight', button('Party beenden'));
  await page.keyboard.press('Enter');
  await expect(button('Abbrechen')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(button('Watch Party erstellen')).toBeFocused();

  const calls = seen.filter(({ path }) => path.startsWith('/api/v2/watch-together/rooms'));
  const ids = calls
    .filter(({ method, path }) => method === 'POST' && path.endsWith('/rooms'))
    .map(({ body }) => (JSON.parse(body) as { room_id: string }).room_id);
  // The room that was left goes on; only the second one was ended.
  expect(ids).toHaveLength(2);
  expect(calls.filter(({ method }) => method === 'DELETE').map(({ path }) => path)).toEqual([
    `/api/v2/watch-together/rooms/${ids[1]}`,
  ]);
});

/** Joins the party of Mia Sommer by its code. */
async function joinParty(page: Page) {
  const party = await openPartyPage(page);
  await pressUntilFocused(page, 'ArrowRight', party.button('Beitreten'));
  await pressUntilFocused(page, 'ArrowUp', page.getByLabel('Raumcode'));
  await page.keyboard.type('k7qm2xpd');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect.poll(party.socket.closed).toBe(false);
  return party;
}

test('Watch Party: join one, say that you are ready and take it back, until the host ends it', async ({
  page,
}) => {
  const { socket, button } = await joinParty(page);
  const title = page.getByTestId('party-title');
  await expect(title).toContainText('1 von 2 bereit');
  await expect(button('Ich bin bereit')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(title).toContainText('2 von 2 bereit');
  await expect(button('Bereit')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(title).toContainText('1 von 2 bereit');
  await expect(button('Ich bin bereit')).toBeFocused();

  socket.send({ type: 'room_closed', reason: 'host_left' });
  await expect(page.getByRole('heading', { name: 'Die Party ist zu Ende' })).toBeVisible();
  await expect(button('Zurück zu Watch Party')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button('Beitreten')).toBeFocused();
});

test('Watch Party: vote for a suggestion and take it back while the list changes, until the host picks again', async ({
  page,
}) => {
  const { socket, button } = await joinParty(page);
  await expect(button('Ich bin bereit')).toBeFocused();
  socket.change({ selection_mode: 'vote', selected_content_id: undefined });
  await expect(page.getByTestId('party-stage')).toContainText('Noch nichts vorgeschlagen.');

  const row = (title: string) =>
    page.getByRole('button', { name: new RegExp(`^${title} .*Stimme`) });
  const titles = page.getByTestId('party-suggestion').locator('.line-title');
  socket.suggest(() => [partySuggestion('Die letzte Fähre')]);
  await pressUntilFocused(page, 'ArrowUp', row('Die letzte Fähre'));
  await expect(row('Die letzte Fähre')).toContainText('0 Stimmen');
  await page.keyboard.press('Enter');
  await expect(row('Die letzte Fähre')).toContainText('Vorne');
  await expect(row('Die letzte Fähre')).toContainText('1 Stimme');
  await expect(row('Die letzte Fähre')).toHaveAttribute('aria-pressed', 'true');

  // Another one overtakes it; the focus and the own vote stay with theirs.
  const mine = partySuggestion('Mondgärten', { vote_count: 2, suggester_profile_id: 'Alex' });
  socket.suggest((known) => [...known, mine]);
  await expect(titles).toHaveText(['Mondgärten', 'Die letzte Fähre']);
  await expect(row('Die letzte Fähre')).toBeFocused();
  await expect(row('Die letzte Fähre')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Enter');
  await expect(row('Die letzte Fähre')).toContainText('0 Stimmen');
  await expect(row('Die letzte Fähre')).toHaveAttribute('aria-pressed', 'false');

  // Only the own suggestion can be removed. Right has nowhere else to go.
  await page.keyboard.press('ArrowRight');
  await expect(row('Die letzte Fähre')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await expect(button('Mondgärten entfernen')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(row('Mondgärten')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(titles).toHaveText(['Die letzte Fähre']);
  await expect(row('Die letzte Fähre')).toBeFocused();

  socket.change({ selection_mode: 'host_pick' });
  await expect(button('Vorschläge · 1')).toBeVisible();
  await pressUntilFocused(page, 'ArrowDown', button('Vorschläge · 1'));
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Vorschläge' });
  await expect(dialog).not.toContainText('Stimme');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button('Vorschläge · 1')).toBeFocused();
});

test('Watch Party: a guest suggests a film from the watchlists; a host searches for a series and puts an episode up next', async ({
  page,
}) => {
  const { seen, button } = await joinParty(page);
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  const choice = page.getByTestId('party-choice');
  await pressUntilFocused(page, 'ArrowRight', button('Etwas vorschlagen'));
  await page.keyboard.press('Enter');
  await expect(tab('Alle')).toBeFocused();
  await pressUntilFocused(page, 'ArrowRight', tab('Merklisten'));
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('party-picker')).toContainText('Auf den Merklisten im Raum');
  await page.keyboard.press('ArrowDown');
  await expect(button('Mia Sommer Saga Three 2020')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('party-who-seen')).toContainText(
    'Mia SommerNoch nicht gesehen · Auf der Merkliste',
  );
  // Back is one step, to the card it came from.
  await expect(button('Vorschlagen')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button('Mia Sommer Saga Three 2020')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button('Vorschlagen')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Saga Three vorgeschlagen')).toBeVisible();
  await expect(button('Etwas vorschlagen')).toBeFocused();
  await expect(button('Vorschläge · 1')).toBeVisible();
  const sent = seen.find(({ method, path }) => method === 'POST' && path.endsWith('/suggestions'));
  expect(JSON.parse(sent!.body)).toMatchObject({ content_id: 'f3', title: 'Saga Three' });

  await page.keyboard.press('Escape');
  await pressUntilFocused(page, 'ArrowLeft', button('Watch Party erstellen'));
  await page.keyboard.press('Enter');
  await expect(button('Titel aussuchen')).toBeFocused();
  await page.keyboard.press('Enter');
  await pressUntilFocused(page, 'ArrowLeft', tab('Suche'));
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('osk-a')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button('A Show 2020')).toBeVisible();
  await pressUntilFocused(page, 'ArrowRight', button('A Show 2020'));
  await page.keyboard.press('Enter');
  // Alex has seen the first one.
  const next = page.getByRole('button', { name: /^Als Nächstes für 1 .*Episode 1\.2/ });
  await expect(next).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(choice).toContainText('Episode 1.2');
  await expect(button('Als Nächstes einplanen')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('party-title')).toContainText('Episode 1.2');
  await expect(button('Ändern')).toBeFocused();
});
