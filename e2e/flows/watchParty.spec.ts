import { expect, test, type Page } from '@playwright/test';
import { pickEntry } from '../bar.ts';
import { partyPerson, routeRoomSocket } from '../fake/watchParty.ts';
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

test('Watch Party: create one, see its code, somebody comes, open the vote, leave it; the next one is ended', async ({
  page,
}) => {
  const { seen, socket, button } = await openPartyPage(page);
  await page.keyboard.press('Enter');

  const room = page.getByTestId('party-room');
  await expect(room.getByRole('heading', { level: 1 })).toHaveText('K7QM2XPD');
  const people = page.getByTestId('party-people');
  await expect(people).toContainText('Alex (du)');
  await expect(room.getByTestId('qr')).toBeVisible();
  await pressUntilFocused(page, 'ArrowDown', button('Alle abstimmen lassen'));
  const alex = partyPerson('Alex', { is_host: true, is_self: true });
  socket.change({ members: [alex, partyPerson('Mia Sommer', { lobby_ready: true })] });
  await expect(people).toContainText('Mia SommerBereit');
  await expect(room).toContainText('Live · 2 dabei');
  await expect(button('Alle abstimmen lassen')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(room).toContainText('Abstimmung · 2 dabei');
  // The pressed button has gone, and the keys go on from a neighbour.
  await pressUntilFocused(page, 'ArrowLeft', button('Party verlassen'));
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

test('Watch Party: join one, say that you are ready and take it back, until the host ends it', async ({
  page,
}) => {
  const { socket, button } = await openPartyPage(page);
  await pressUntilFocused(page, 'ArrowRight', button('Beitreten'));
  await pressUntilFocused(page, 'ArrowUp', page.getByLabel('Raumcode'));
  await page.keyboard.type('k7qm2xpd');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');

  const title = page.getByTestId('party-title');
  await expect(title).toContainText('1 von 2 bereit');
  await pressUntilFocused(page, 'ArrowDown', button('Ich bin bereit'));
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
