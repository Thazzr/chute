import { expect, test, type Page } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import { armVideo, moveTo } from './support.ts';

test.afterAll(stopFakeServers);

/** The parts of the column stand under each other, inside the column and the safe area. */
async function expectColumnFits(page: Page) {
  const boxes = (await page.evaluate(`(() => {
    const column = document.querySelector('.player-end-column');
    const parts = ':scope > :not(.player-end-next):not(.player-end-row), .player-end-next > *';
    return [...column.querySelectorAll(parts)].map((part) => {
        const { top, bottom } = part.getBoundingClientRect();
        const rights = [part, ...part.querySelectorAll('button')].map(
          (box) => box.getBoundingClientRect().right,
        );
        return [top, bottom, Math.max(...rights)].map(Math.round);
      });
  })()`)) as [number, number, number][];
  expect(boxes[0]![0]).toBeGreaterThanOrEqual(54);
  for (const [i, [top, , right]] of boxes.entries()) {
    if (i > 0) expect(top).toBeGreaterThanOrEqual(boxes[i - 1]![1]);
    expect(right).toBeLessThanOrEqual(1024 + 640);
  }
  const captions = page.getByTestId('player-end-ondeck').locator('.card-caption > :last-child');
  const last = (await captions.first().boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual(1026);
}

test('shuffle: a library plays in random order with Pick Another, Play Next Up and Stop shuffling, and leads back to its button, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ shuffle: true, upNext: { rich: true } });
  const asked = () =>
    seen
      .filter(
        (e) =>
          (e.path.startsWith('/api/v2/shuffles') && !e.path.endsWith('/capabilities')) ||
          e.path === '/api/v2/playback/start',
      )
      .map((e) => `${e.method} ${e.path.replace('/api/v2/', '')}`);
  const bodies = (path: string) =>
    seen.filter((e) => e.path === path && e.method === 'POST').map((e) => JSON.parse(e.body));
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const shuffle = page.getByRole('button', { name: 'Zufallswiedergabe', exact: true });
  await expect(shuffle).toBeVisible();

  // The button stands at the right end of every view's header, after the tools of the library view.
  const tab = (name: string) => page.getByTestId('view-pills').getByRole('tab', { name });
  await page.keyboard.press('ArrowDown');
  await expect(tab('Empfohlen')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(shuffle).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(tab('Sammlungen')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  const filter = page.getByRole('button', { name: 'Filter', exact: true });
  await expect(filter).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /^Sortierung/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(shuffle).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(filter).toBeFocused();
  await page.keyboard.press('ArrowRight');

  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  expect(bodies('/api/v2/shuffles')).toEqual([{ scope: { kind: 'library', id: 'lib-1' } }]);
  await expect.poll(() => bodies('/api/v2/playback/start')).toMatchObject([{ start_position: 0 }]);
  await armVideo(page);
  await moveTo(page, 2670);

  const next = page.getByTestId('player-end-series');
  const play = page.getByRole('button', { name: 'Nächstes abspielen' });
  const pick = page.getByRole('button', { name: 'Anderes wählen' });
  await expect(page.getByTestId('player-end-chip')).toHaveText('Zufallswiedergabe: Movies');
  await expect(page.getByText('Als Nächstes per Zufall')).toBeVisible();
  await expect(next).toHaveText('Seventh Title');
  await expect(play).toBeFocused();
  await expect(page.getByTestId('player-end-ondeck')).toBeVisible();
  await expectColumnFits(page);
  await page.keyboard.press('ArrowRight');
  await expect(pick).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(next).toHaveText('Second Title');
  await expect(pick).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');

  // "Second Title" is half watched and still plays from the beginning, without a question. Its end
  // asks again: now with an episode, the tallest card.
  await expect(page.getByTestId('player-end')).toHaveCount(0);
  await expect.poll(() => bodies('/api/v2/playback/start')).toHaveLength(2);
  expect(bodies('/api/v2/playback/start')[1]).toMatchObject({ start_position: 0 });
  await armVideo(page);
  await page.evaluate('window.__endVideo()');
  await expect(next).toHaveText('A Show');
  await expect(page.getByTestId('player-end-code')).toHaveText('S1:F2');
  await expect(play).toBeFocused();
  await expect(page.getByTestId('player-end-startsin')).toBeVisible();
  await expect(page.getByTestId('player-end-ondeck')).toBeVisible();
  await expectColumnFits(page);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('player-end-autoplay')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Zufallswiedergabe beenden' })).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page.getByTestId('player')).toHaveCount(0);
  await expect(shuffle).toBeFocused();
  await expect
    .poll(asked)
    .toEqual([
      'POST shuffles',
      'POST playback/start',
      'GET shuffles/sh1',
      'POST shuffles/sh1/skip',
      'POST shuffles/sh1/advance',
      'POST playback/start',
      'GET shuffles/sh1',
      'DELETE shuffles/sh1',
    ]);
  expect(bodies('/api/v2/shuffles/sh1/skip')).toEqual([{ next_content_id: 'm5' }]);
  expect(bodies('/api/v2/shuffles/sh1/advance')).toEqual([{ from_content_id: 'm4' }]);
});

test('shuffle: a collection, a series and a season each start one of their own and get the focus back where it was started, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    shuffle: true,
    seriesLibrary: true,
    upNext: { rich: true },
  });
  const bodies = (path: string) =>
    seen.filter((e) => e.path === path && e.method === 'POST').map((e) => JSON.parse(e.body));
  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  /** The player that a start opened: from the beginning, and its end card names the scope. */
  const expectShuffling = async (scope: string, starts: number) => {
    await expect(page.getByTestId('player')).toBeVisible();
    await expect
      .poll(() => bodies('/api/v2/playback/start').map((body) => body.start_position))
      .toEqual(Array(starts).fill(0));
    await armVideo(page);
    await moveTo(page, 2670);
    await expect(page.getByTestId('player-end-chip')).toHaveText(`Zufallswiedergabe: ${scope}`);
    await expect(page.getByRole('button', { name: 'Nächstes abspielen' })).toBeFocused();
  };

  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await press('ArrowDown', 'Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await press('ArrowRight', 'ArrowRight', 'Enter');
  await expect(page.getByTestId('view-pills')).toBeVisible();
  await press('ArrowDown', 'ArrowRight', 'ArrowRight', 'Enter');
  await expect(page.getByRole('button', { name: /Space Saga/ })).toBeVisible();
  await press('ArrowDown', 'Enter');

  // The collection opens on its grid; Shuffle stands above it.
  const card = page.getByRole('button', { name: /A Show/ });
  const button = page.getByRole('button', { name: 'Zufallswiedergabe', exact: true });
  await expect(button).toBeVisible();
  await expect(card).toBeFocused();
  await press('ArrowUp');
  await expect(button).toBeFocused();
  await press('ArrowDown');
  await expect(card).toBeFocused();
  await press('ArrowUp', 'Enter');
  await expectShuffling('Space Saga', 1);
  await press('Escape');
  await expect(button).toBeFocused();

  // The series: Shuffle is in the More menu, and the More button gets the focus back.
  await press('ArrowDown', 'Enter');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await expect(page.getByTestId('season-rail')).toBeVisible();
  const more = page.getByRole('button', { name: 'Weitere Aktionen' });
  await press('ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight');
  await expect(more).toBeFocused();
  await press('Enter');
  await expect(button).toBeFocused();
  await press('Enter');
  await expectShuffling('A Show', 2);
  await press('ArrowDown');
  await expect(page.getByTestId('player-end-autoplay')).toBeFocused();
  await press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Zufallswiedergabe beenden' })).toBeFocused();
  await press('Enter');
  await expect(more).toBeFocused();

  // The season: Shuffle is all its menu holds.
  await press('ArrowDown', 'Enter');
  await expect(page.getByTestId('episode-grid')).toBeVisible();
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await press('ArrowRight', 'ArrowRight');
  await expect(more).toBeFocused();
  await press('Enter');
  await expect(button).toBeFocused();
  await press('Enter');
  await expectShuffling('A Show, Season 1', 3);
  await press('Escape');
  await expect(more).toBeFocused();

  expect(bodies('/api/v2/shuffles').map((body) => body.scope)).toEqual([
    { kind: 'library_collection', id: 'c1' },
    { kind: 'series', id: 's1' },
    { kind: 'season', id: 'season-1' },
  ]);
});
