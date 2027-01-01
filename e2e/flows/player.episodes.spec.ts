import { expect, test, type Locator, type Page } from '@playwright/test';
import { startFakeSilo, stopFakeServers, type FakeOptions } from '../fakeSilo.ts';
import { armVideo, playRewatchFromHome } from './support.ts';

test.afterAll(stopFakeServers);

test('player: the episode list opens on the playing episode, switches the season, plays another episode in its place, and Back leaves to where the first one was started, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ rewatch: true, posters: true, episodeCount: 9 });
  await playRewatchFromHome(page, origin);
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.1');
  await armVideo(page);
  await expect(page.getByTestId('player-cue')).toHaveCount(0);

  const button = page.getByRole('button', { name: 'Folgen', exact: true });
  const list = page.getByRole('dialog', { name: 'Folgen' });
  const row = (title: string) => list.getByRole('menuitem', { name: title });
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  // Right of Pause are forward, Next episode and the first menu button.
  await expect(page.getByRole('button', { name: 'Pause' })).toBeFocused();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight');
  await expect(button).toBeFocused();

  // It opens on the season and the episode that play.
  const open = async () => {
    await page.keyboard.press('Enter');
    await expect(row('Episode 1.1')).toBeFocused();
    // The list takes keys from the task after the one that drew it, sooner than a hand can press.
    await page.evaluate('new Promise((resolve) => setTimeout(resolve))');
  };
  await open();
  await expect(list.locator('[aria-current="true"]')).toHaveText(/Episode 1\.1/);
  await expect(list.locator('[aria-pressed="true"]')).toHaveText('Staffel 1');
  await expect(list.getByRole('menuitem')).toHaveCount(9);

  // Back closes the list, and so does OK on the episode that plays, which plays on.
  const starts = () =>
    seen.filter((e) => e.method === 'POST' && e.path === '/api/v2/playback/start').length;
  for (const close of ['Escape', 'Enter']) {
    await page.keyboard.press(close);
    await expect(list).toHaveCount(0);
    await expect(button).toBeFocused();
    await open();
  }
  expect(starts()).toBe(1);

  // The seasons stand above the episodes; the focus alone changes nothing, OK shows the season's.
  await page.keyboard.press('ArrowUp');
  await expect(list.getByRole('button', { name: 'Staffel 1' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(list.getByRole('button', { name: 'Staffel 2' })).toBeFocused();
  await expect(row('Episode 1.2')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(row('Episode 2.1')).toBeVisible();
  await expect(row('Episode 1.2')).toHaveCount(0);
  await expect(list.locator('[aria-current]')).toHaveCount(0);
  await expect(list.getByRole('button', { name: 'Staffel 2' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(row('Episode 1.2')).toBeVisible();

  // Another episode plays in this one's place, as Next plays it.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(row('Episode 1.2')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(starts).toBe(2);
  await expect
    .poll(
      () => seen.some((e) => e.method === 'DELETE' && e.path === '/api/v2/playback/e2e-session'),
      { timeout: 15_000 },
    )
    .toBe(true);
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.2');
  await expect(list).toHaveCount(0);

  // Back leaves the player for the card it was started from.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('player')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
});

const SERIES = '/api/v2/catalog/series/s1/seasons';

/** Makes the rewatch another episode than 1.1. */
async function rewatchIs(page: Page, season_number: number, episode_number: number) {
  await page.route('**/api/v2/watch/e9', async (route) => {
    const response = await route.fetch();
    const json = { ...(await response.json()), season_number, episode_number };
    await route.fulfill({ response, json });
  });
}

/** Plays the rewatch and presses OK on the list's button. */
async function openList(page: Page, options: FakeOptions) {
  const { origin, seen } = await startFakeSilo({ rewatch: true, ...options });
  await playRewatchFromHome(page, origin);
  await armVideo(page);
  await expect(page.getByTestId('player-cue')).toHaveCount(0);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  const button = page.getByRole('button', { name: 'Folgen', exact: true });
  await expect(async () => {
    await page.keyboard.press('ArrowRight');
    await expect(button).toBeFocused({ timeout: 100 });
  }).toPass();
  await page.keyboard.press('Enter');
  const list = page.getByRole('dialog', { name: 'Folgen' });
  await expect(list.locator(':focus')).toHaveCount(1);
  return {
    button,
    list,
    seen,
    row: (number: string) =>
      list.getByRole('menuitem', { name: new RegExp(`Episode ${number.replace('.', '\\.')}\\b`) }),
    season: (n: number) => list.getByRole('button', { name: `Staffel ${n}`, exact: true }),
    /** The pointer's arrows beside the line of seasons. */
    back: list.getByTestId('page-back'),
    on: list.getByTestId('page-on'),
    retry: list.getByRole('button', { name: 'Erneut versuchen' }),
    starts: () =>
      seen.filter((e) => e.method === 'POST' && e.path === '/api/v2/playback/start').length,
  };
}

test('player: the episode list covers an unwatched still, keeps an episode that cannot play without starting it, says that a season is empty, Up leads back to the chosen season, and seasons that fit into their line get no arrows', async ({
  page,
}) => {
  const { list, row, season, on, starts } = await openList(page, {
    spoilers: true,
    seasons: 5,
    episodeCount: 3,
    unreadable: ['e12'],
    emptySeason: 2,
  });
  // 1.1 is unwatched, 1.2 is watched.
  await expect(row('1.1').getByTestId('art-protected')).toBeVisible();
  await expect(row('1.2').getByTestId('art')).toBeVisible();

  await page.keyboard.press('ArrowDown');
  await expect(row('1.2')).toBeFocused();
  await expect(row('1.2')).toHaveAttribute('aria-disabled', 'true');
  await expect(row('1.2')).toContainText('Nicht verfügbar');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(row('1.3')).toBeFocused();
  await expect(list.locator('[aria-disabled]')).toHaveCount(1);
  expect(starts()).toBe(1);

  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(list).toContainText('Für diese Staffel sind noch keine Folgen verfügbar.');
  await page.keyboard.press('ArrowDown');
  await expect(season(2)).toBeFocused();

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(row('3.1')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(row('3.1')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(season(3)).toBeFocused();

  await season(5).hover();
  await expect(season(5)).toBeFocused();
  await expect(on).toBeHidden();
});

test('player: an episode list that cannot be read offers another try, at opening and for one season, and the other seasons stay', async ({
  page,
}) => {
  // The server reads this list on every request, so what fails changes as the test goes on.
  const failing = [SERIES, `${SERIES}/1/episodes`];
  const { list, row, season, retry } = await openList(page, { seasons: 3, failing });
  await expect(retry).toBeFocused();
  await expect(list.getByRole('alert')).toHaveText('Die Folgen konnten nicht geladen werden.');
  failing.splice(0, 2, `${SERIES}/3/episodes`);
  await page.keyboard.press('Enter');
  await expect(row('1.1')).toBeFocused();

  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(list.getByRole('alert')).toBeVisible();
  await expect(season(3)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(row('2.1')).toBeVisible();
  await expect(list.getByRole('alert')).toHaveCount(0);

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(list.getByRole('alert')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(retry).toBeFocused();
  failing.pop();
  await page.keyboard.press('Enter');
  await expect(row('3.1')).toBeVisible();
  // The row that had the focus is gone; the keys go on from its season.
  await expect(season(3)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(row('3.1')).toBeFocused();
});

test('player: the list of a long season opens on a late episode of a late season inside a 1280x720 window with its season in view, and the pointer and its wheel work it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await rewatchIs(page, 9, 40);
  const { list, seen, row, season, on, starts } = await openList(page, {
    seasons: 12,
    episodeCount: 100,
    posters: true,
    // The longest choices push the list's button furthest to the left.
    playerBar: 'long',
  });
  await expect(row('9.40')).toBeFocused();
  await expect(list).toBeInViewport({ ratio: 1 });
  await expect(season(9)).toBeInViewport({ ratio: 1 });
  for (const number of ['9.38', '9.39', '9.40']) {
    await expect(row(number)).toBeInViewport({ ratio: 1 });
  }

  // The next row is cut by the list's lower edge: the pointer focuses it and moves nothing.
  const cut = (await row('9.41').boundingBox())!;
  await expect(row('9.41')).not.toBeInViewport({ ratio: 1 });
  await page.mouse.move(cut.x + 200, cut.y + 4);
  await page.mouse.move(cut.x + 210, cut.y + 4);
  await expect(row('9.41')).toBeFocused();
  expect(await row('9.41').boundingBox()).toEqual(cut);
  await expect(on).toBeVisible();

  // The wheel goes on from there, one row per notch, as the arrow keys do.
  for (const number of ['9.42', '9.43', '9.44']) {
    // Notches that come faster than this are one spin.
    await page.waitForTimeout(150);
    await page.mouse.wheel(0, 100);
    await expect(row(number)).toBeFocused();
  }
  await expect(row('9.44')).toBeInViewport({ ratio: 1 });
  await expect(on).toBeHidden();
  // Only the stills near the view were asked for.
  const stills = () => seen.map((e) => e.path);
  await expect.poll(stills).toContain('/img/still-940.png');
  expect(stills()).not.toContain('/img/still-9100.png');

  // Another season starts at its top, however far the one before was scrolled.
  await season(8).click();
  await expect(season(8)).toBeFocused();
  await expect(row('8.1')).toBeInViewport({ ratio: 1 });
  await row('8.2').click();
  await expect(list).toHaveCount(0);
  await expect.poll(starts).toBe(2);
});

test('player: the episode list opened again at once shows the season that plays, not the one it was left on', async ({
  page,
}) => {
  // The rewatch is the first episode of season 12.
  await page.route('**/api/v2/watch/e9', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), season_number: 12 } });
  });
  const { list, row, season } = await openList(page, { seasons: 12 });
  await expect(row('12.1')).toBeFocused();
  await expect(season(12)).toBeInViewport({ ratio: 1 });

  await page.keyboard.press('ArrowUp');
  await expect(season(12)).toBeFocused();
  for (let n = 11; n >= 1; n -= 1) {
    await page.keyboard.press('ArrowLeft');
    await expect(season(n)).toBeFocused();
  }
  await expect(season(12)).not.toBeInViewport();

  // The navigation forgets a button that is gone by itself, but only after 300 ms.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await expect(row('12.1')).toBeFocused();
  await expect(season(12)).toBeInViewport({ ratio: 1 });
  await expect(list).toHaveCount(1);
});

test('player: the pointer turns twelve seasons page by page with two arrows, which take neither the focus nor the chosen season, and the next key takes them away without moving the line', async ({
  page,
}) => {
  const { list, seen, row, season, back, on } = await openList(page, {
    seasons: 12,
    episodeCount: 3,
  });
  const box = async (one: Locator) => (await one.boundingBox())!;
  const rest = await box(season(1));
  /** The season stands where the first one does in a line at rest. */
  const begins = async (n: number) =>
    expect(Math.round((await box(season(n))).x - rest.x), `page of season ${n}`).toBe(0);
  const dimmed = (arrow: Locator) => expect(arrow).toHaveCSS('opacity', '0.35');
  await expect(on).toBeHidden();

  // They come with the first movement, also beside every element, and move nothing.
  await page.mouse.move(rest.x, rest.y - 20);
  await dimmed(back);
  await begins(1);
  const line = season(1).locator('..');
  await expect(line).not.toHaveCSS('mask-image', 'none');

  await on.click();
  await begins(5);
  await on.click();
  // The last page ends with the last season, beside the arrows and without the fade. An arrow that
  // leads nowhere stays in its place and takes the click.
  for (let i = 0; i < 2; i += 1) {
    await dimmed(on);
    await expect(line).toHaveCSS('mask-image', 'none');
    const last = await box(season(12));
    expect(Math.round((await box(back)).x - last.x - last.width)).toBe(8);
    await on.click();
  }
  await back.click();
  await begins(5);
  await back.click();
  await begins(1);
  await dimmed(back);
  await back.click();
  await begins(1);

  await expect(row('1.1')).toBeFocused();
  await expect(list.locator('[aria-pressed="true"]')).toHaveText('Staffel 1');
  // The player reads the season that plays and, for Next, the one after it. The pages read nothing.
  const read = () =>
    [...new Set(seen.map((e) => e.path).filter((path) => path.startsWith(`${SERIES}/`)))].sort();
  await expect.poll(read).toEqual([1, 2].map((n) => `${SERIES}/${n}/episodes`));

  // The keys go on from the focused episode, and what they focus comes into view.
  await on.click();
  await on.click();
  await dimmed(on);
  const last = await box(season(12));
  await page.keyboard.press('ArrowDown');
  await expect(row('1.2')).toBeFocused();
  await expect(on).toBeHidden();
  expect(await box(season(12))).toEqual(last);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(season(1)).toBeFocused();
  await begins(1);

  // What still shows of a season in the fade takes the pointer.
  await page.mouse.click((await box(season(5))).x + 20, rest.y + 40);
  await expect(season(5)).toHaveAttribute('aria-pressed', 'true');
});

test('player: opened with the pointer, the episode list shows the last season left of the arrows, where Up leaves it, and for the keys the line is whole and ends with it', async ({
  page,
}) => {
  await rewatchIs(page, 12, 1);
  const { button, list, row, season, back, on } = await openList(page, {
    seasons: 12,
    episodeCount: 3,
  });
  /** The last season stands 8 px before `x`. */
  const endsBefore = (x: number) =>
    expect
      .poll(async () => {
        const last = (await season(12).boundingBox())!;
        return Math.round(x - last.x - last.width);
      })
      .toBe(8);
  const line = (await list.getByRole('group', { name: 'Staffeln' }).boundingBox())!;
  await endsBefore(line.x + line.width);
  await page.keyboard.press('ArrowUp');
  await expect(season(12)).toBeFocused();
  await endsBefore(line.x + line.width);

  // Closed from an episode: a season would get the focus back for a moment and scroll the line.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await button.click();
  await expect(row('12.1')).toBeFocused();
  const arrows = (await back.boundingBox())!;
  await endsBefore(arrows.x);
  await page.keyboard.press('ArrowUp');
  await expect(season(12)).toBeFocused();
  await expect(on).toBeHidden();
  await endsBefore(arrows.x);

  // The room of the arrows goes with the first scroll of the keys.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowLeft');
  await expect(season(9)).toBeFocused();
  await endsBefore(line.x + line.width);

  // The arrows come without moving the scrolled line. When they go, all of it shows, also on a page
  // that only the narrower line reaches.
  await page.mouse.move(line.x, line.y - 20);
  await expect(on).toBeVisible();
  await endsBefore(line.x + line.width);
  await back.click();
  await on.click();
  const eighth = await season(8).boundingBox();
  await expect(season(12)).not.toBeInViewport({ ratio: 1 });
  await page.keyboard.press('ArrowDown');
  await expect(season(12)).toBeInViewport({ ratio: 1 });
  expect(await season(8).boundingBox()).toEqual(eighth);
});

test('player: the episode list opens on a season whose name is wider than the line at the beginning of the name, where Up leaves it and one click on the arrow goes on from it', async ({
  page,
}) => {
  const name =
    'A season with a name so long that it does not fit into any line of this list, not even into one that is a good deal wider';
  await page.route(/\/series\/s1\/seasons(\?|$)/, async (route) => {
    const response = await route.fetch();
    const { items } = await response.json();
    items[1].title = name;
    await route.fulfill({ response, json: { items } });
  });
  await rewatchIs(page, 2, 1);
  const { list, on } = await openList(page, { seasons: 3 });
  const line = (await list.getByRole('group', { name: 'Staffeln' }).boundingBox())!;
  const season = list.getByRole('button', { name });
  const opened = (await season.boundingBox())!;
  expect(opened.width).toBeGreaterThan(line.width);
  expect(opened.x).toBeGreaterThan(line.x);
  await page.keyboard.press('ArrowUp');
  await expect(season).toBeFocused();
  expect(await season.boundingBox()).toEqual(opened);

  await page.mouse.move(line.x, line.y - 20);
  await on.click();
  await expect(list.getByRole('button', { name: 'Staffel 3' })).toBeInViewport({ ratio: 1 });
});
