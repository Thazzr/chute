import { expect, test } from '@playwright/test';
import { pickEntry } from '../bar.ts';
import { stopFakeServers } from '../fakeSilo.ts';
import { openHome, pressUntilFocused } from './support.ts';

test.afterAll(stopFakeServers);

test('Watch Party: create one, see its code, open the vote, leave it; the next one is ended', async ({
  page,
}) => {
  const { seen } = await openHome(page, { watchParty: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await pressUntilFocused(page, 'ArrowRight', button('Deine Inhalte'));
  await pickEntry(page, 'Watch Party');
  await page.keyboard.press('ArrowDown');
  await expect(button('Watch Party erstellen')).toBeFocused();
  await page.keyboard.press('Enter');

  const room = page.getByTestId('party-room');
  await expect(room.getByRole('heading', { level: 1 })).toHaveText('K7QM2XPD');
  await expect(page.getByTestId('party-people')).toContainText('Alex (du)');
  await expect(room.getByTestId('qr')).toBeVisible();
  await pressUntilFocused(page, 'ArrowDown', button('Alle abstimmen lassen'));
  await page.keyboard.press('Enter');
  await expect(room).toContainText('Abstimmung · 1 dabei');
  // The pressed button has gone, and the keys go on from a neighbour.
  await pressUntilFocused(page, 'ArrowLeft', button('Party verlassen'));
  await page.keyboard.press('Enter');
  await expect(button('Watch Party erstellen')).toBeFocused();

  await page.keyboard.press('Enter');
  await pressUntilFocused(page, 'ArrowRight', button('Party beenden'));
  await page.keyboard.press('Enter');
  await expect(button('Abbrechen')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(button('Watch Party erstellen')).toBeFocused();

  const calls = seen.filter(({ path }) => path.startsWith('/api/v2/watch-together/rooms'));
  const ids = calls
    .filter(({ method }) => method === 'POST')
    .map(({ body }) => (JSON.parse(body) as { room_id: string }).room_id);
  // The room that was left goes on; only the second one was ended.
  expect(ids).toHaveLength(2);
  expect(calls.filter(({ method }) => method === 'DELETE').map(({ path }) => path)).toEqual([
    `/api/v2/watch-together/rooms/${ids[1]}`,
  ]);
});
