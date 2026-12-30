import { expect, test, type Page } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { plainPicture } from '../fake/media.ts';
import { textFaults } from '../textFit.ts';
import { pressPlayKey, startFakeSilo, stopFakeServers, type FakeOptions } from '../fakeSilo.ts';

test.afterAll(stopFakeServers);

test('Home: OK on a Continue Watching episode opens its page, OK there resumes, Back returns step by step; the Play key plays the card at once', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ rewatch: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();

  // OK opens the episode's page (like the web's card), it does not play.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.9');
  expect(seen.some((e) => e.path === '/api/v2/watch/e9')).toBe(false);
  // The primary button has the focus; OK offers the saved position, OK again resumes 7 s before it.
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Bei 10:00 fortsetzen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await expect
    .poll(() => {
      const start = seen.find((e) => e.path === '/api/v2/playback/start');
      return start ? (JSON.parse(start.body) as { start_position?: number }).start_position : null;
    })
    .toBe(593);
  // Back from the player: the episode's page; Back again: Home on the card.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.9');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();

  // The Play key on the card starts the player at once, without a page and without asking.
  const starts = () => seen.filter((e) => e.path === '/api/v2/playback/start').length;
  const before = starts();
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('resume-prompt')).toHaveCount(0);
  await expect.poll(starts).toBe(before + 1);
  const last = seen.filter((e) => e.path === '/api/v2/playback/start').pop();
  expect(JSON.parse(last?.body ?? '{}')).toMatchObject({ start_position: 593 });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
});

test('Home: the Play key on a movie card and on a series card with a target episode plays them, and Back returns to the card', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();

  // The series' target episode (e11) plays; the series page is never opened.
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect.poll(() => seen.some((e) => e.path === '/api/v2/watch/e11')).toBe(true);
  expect(seen.some((e) => e.path === '/api/v2/catalog/items/s1')).toBe(false);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();

  // A movie of the same row plays itself.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /First Title/ })).toBeFocused();
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect.poll(() => seen.some((e) => e.path === '/api/v2/watch/m1')).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /First Title/ })).toBeFocused();
});

/** Home, signed in, with the cards' states on the server and the focus on its first card. */
async function toHomeCard(page: Page, options: FakeOptions = {}) {
  const fake = await startFakeSilo({ cardStates: true, ...options });
  await page.goto(`${distIndexUrl}?server=${fake.origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  const card = page
    .getByTestId('row-continue_watching')
    .getByRole('button', { name: /Second Title/ });
  await expect(card).toBeFocused();
  return { ...fake, card };
}

test('Home: OK held on a card opens its menu, the held key chooses nothing, and marking it watched shows on the card', async ({
  page,
}) => {
  const { seen } = await toHomeCard(page);
  await page.keyboard.press('ArrowDown');
  const card = page.getByRole('button', { name: /First Title/ });
  await expect(card).toBeFocused();
  await expect(card.getByTestId('watch-status-done')).toHaveCount(0);

  await page.keyboard.down('Enter');
  const menu = page.getByTestId('card-menu');
  await expect(menu).toContainText('First Title');
  await expect(menu.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  // Still down: a second `down` of the same key is a repeat, like the remote's. It would press Play.
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(menu.getByRole('button', { name: 'Abspielen' })).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('button', { name: 'Als gesehen markieren' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId('notice')).toHaveText('Als gesehen markiert');
  await expect(card.getByTestId('watch-status-done')).toBeVisible();
  await expect(card).toBeFocused();
  expect(seen.some((e) => e.method === 'POST' && e.path === '/api/v2/watched/m1')).toBe(true);
  // The arrow keys go on from the card.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Third Title/ })).toBeFocused();
});

test('Home: the menu of a Continue Watching card resumes it without asking, and Back lands on the card', async ({
  page,
}) => {
  const { seen, card } = await toHomeCard(page);
  await page.keyboard.down('Enter');
  await expect(page.getByRole('button', { name: 'Fortsetzen', exact: true })).toBeFocused();
  await page.keyboard.up('Enter');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await expect.poll(() => seen.some((e) => e.path === '/api/v2/playback/start')).toBe(true);
  const start = seen.find((e) => e.path === '/api/v2/playback/start');
  // 22:30, minus the default rewind of 7 s.
  expect(JSON.parse(start?.body ?? '{}')).toMatchObject({ start_position: 1343 });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(card).toBeFocused();
});

test('series page: OK held on an episode opens its menu; marked watched it shows the check, and Play starts that episode', async ({
  page,
}) => {
  // One season: the series page lists its episodes itself.
  const { seen } = await toHomeCard(page, { series: true, seasons: 1 });
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('A Show');
  await expect(page.getByTestId('episode-grid')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const card = page.getByRole('button', { name: /Episode 1.2/ });
  await expect(card).toBeFocused();

  await page.keyboard.down('Enter');
  const menu = page.getByRole('dialog', { name: 'S01F02 · Episode 1.2' });
  await expect(menu.getByRole('button', { name: 'Abspielen', exact: true })).toBeFocused();
  await page.keyboard.up('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('button', { name: 'Als gesehen markieren' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId('notice')).toHaveText('Als gesehen markiert');
  await expect(card.getByTestId('episode-watched')).toBeVisible();
  await expect(page.getByTestId('episode-watched')).toHaveCount(1);
  await expect(card).toBeFocused();
  expect(seen.some((e) => e.method === 'POST' && e.path === '/api/v2/watched/e12')).toBe(true);

  await page.keyboard.down('Enter');
  await expect(menu.getByRole('button', { name: 'Abspielen', exact: true })).toBeFocused();
  await page.keyboard.up('Enter');
  expect(seen.some((e) => e.path.startsWith('/api/v2/watch/'))).toBe(false);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await expect.poll(() => seen.some((e) => e.path === '/api/v2/watch/e12')).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-title')).toHaveText('A Show');
  await expect(card).toBeFocused();
});

test('series page: an episode in progress goes on at its position without asking, from its menu, with the Play key and with the play disc', async ({
  page,
}) => {
  const { seen } = await toHomeCard(page, { series: true, seasons: 1, episodeInProgress: true });
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('episode-grid')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  const card = page.getByRole('button', { name: /Episode 1.2/ });
  await expect(card).toBeFocused();

  const starts = () => seen.filter((e) => e.path === '/api/v2/playback/start');
  /** The player is on the picture, from 22:30 minus the default rewind of 7 s; Back leaves it. */
  const resumedAndBack = async (count: number) => {
    await expect(page.getByTestId('player')).toBeVisible();
    await expect.poll(() => starts().length).toBe(count);
    await expect(page.getByTestId('resume-prompt')).toHaveCount(0);
    expect(JSON.parse(starts()[count - 1]?.body ?? '{}')).toMatchObject({ start_position: 1343 });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('episode-grid')).toBeVisible();
    await expect(card).toBeFocused();
  };
  await page.keyboard.down('Enter');
  await expect(page.getByRole('button', { name: 'Fortsetzen', exact: true })).toBeFocused();
  await page.keyboard.up('Enter');
  await page.keyboard.press('Enter');
  await resumedAndBack(1);
  await pressPlayKey(page);
  await resumedAndBack(2);
  // Waits until the card stands still, and leaves the pointer on its picture's middle.
  await card.locator('.card-art').hover();
  await card.getByTestId('card-play').click();
  await resumedAndBack(3);
});

/** Removes the focused Continue Watching card with the last entry of its menu. */
async function removeCard(page: Page) {
  await page.keyboard.down('Enter');
  await expect(page.getByTestId('card-menu')).toBeVisible();
  await page.keyboard.up('Enter');
  // The last of eight entries, the longest menu there is: seen without scrolling, or the pointer
  // could not get to it.
  const remove = page.getByRole('button', { name: 'Aus „Weiterschauen“ entfernen' });
  await expect(remove).toBeInViewport({ ratio: 1 });
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowDown');
  await expect(remove).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Aus „Weiterschauen“ entfernt' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rückgängig' })).toBeFocused();
  // It was the only card of its row: the row goes with it.
  await expect(page.getByTestId('row-continue_watching')).toHaveCount(0);
}
const dismissals = (seen: { method: string; path: string }[]) =>
  seen.filter((e) => e.path.includes('/dismissals/')).map((e) => `${e.method} ${e.path}`);

test('Home: a card removed with its menu comes back with Undo and has the focus again', async ({
  page,
}) => {
  const { seen, card } = await toHomeCard(page);
  await removeCard(page);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('notice')).toHaveCount(0);
  await expect(card).toBeFocused();
  expect(dismissals(seen)).toEqual([
    'PUT /api/v2/home/dismissals/continue_watching/m2',
    'DELETE /api/v2/home/dismissals/continue_watching/m2',
  ]);
  // The arrow keys go on from the card.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /First Title/ })).toBeFocused();
});

test('Home: a removed card stays away when the notice runs out, and the next row has the focus', async ({
  page,
}) => {
  const { seen } = await toHomeCard(page);
  await removeCard(page);
  await expect(page.getByTestId('notice')).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByRole('button', { name: /First Title/ })).toBeFocused();
  await expect(page.getByTestId('row-continue_watching')).toHaveCount(0);
  expect(dismissals(seen)).toEqual(['PUT /api/v2/home/dismissals/continue_watching/m2']);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Third Title/ })).toBeFocused();
});

test('Home: the pointer held on a card opens its menu, the release chooses nothing, and a click on an entry does', async ({
  page,
}) => {
  // The arrow key has scrolled the row into view; the pointer scrolls nothing.
  const { seen, card } = await toHomeCard(page);
  // Waits until the card stands still and does nothing else: the page slides to the row first.
  await card.hover({ trial: true });

  const box = (await card.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 3 };
  await page.mouse.move(at.x, at.y - 40);
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await page.mouse.down();
  const menu = page.getByTestId('card-menu');
  await expect(menu).toContainText('Second Title');
  await page.mouse.up();
  // Longer than a click needs to choose an entry or to open the card's page.
  await page.waitForTimeout(300);
  await expect(menu).toBeVisible();

  await menu.getByRole('button', { name: 'Als gesehen markieren' }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId('notice')).toHaveText('Als gesehen markiert');
  await expect(card).toBeFocused();
  expect(seen.some((e) => e.method === 'POST' && e.path === '/api/v2/watched/m2')).toBe(true);
});

/** Home with the pointer beside the centre of the first card's picture, and where that centre is. */
async function toPointedCard(page: Page) {
  const { seen, card } = await toHomeCard(page);
  // Waits until the card stands still, and leaves the pointer on it: off the card again, the disc goes.
  await card.hover({ trial: true });
  const art = (await card.locator('.card-art').boundingBox())!;
  const centre = { x: art.x + art.width / 2, y: art.y + art.height / 2 };
  await page.mouse.move(art.x + 30, art.y - 30);
  await expect(page.getByTestId('card-play')).toHaveCount(0);
  await expect(card).toBeFocused();
  const beside = { x: art.x + 30, y: centre.y };
  await page.mouse.move(beside.x, beside.y - 20);
  await page.mouse.move(beside.x, beside.y, { steps: 4 });
  await expect(card.getByTestId('card-play')).toBeVisible();
  return { seen, card, centre, beside };
}

test('Home: under the pointer a card shows the play disc, and a click on it resumes without asking', async ({
  page,
}) => {
  const { seen, card, centre } = await toPointedCard(page);
  await expect(page.getByTestId('card-play')).toHaveCount(1);
  await page.mouse.move(centre.x, centre.y, { steps: 4 });
  await page.mouse.click(centre.x, centre.y);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('resume-prompt')).toHaveCount(0);
  await expect.poll(() => seen.some((e) => e.path === '/api/v2/playback/start')).toBe(true);
  const start = seen.find((e) => e.path === '/api/v2/playback/start');
  // 22:30, minus the default rewind of 7 s: where the Play key and the menu resume it, too.
  expect(JSON.parse(start?.body ?? '{}')).toMatchObject({ start_position: 1343 });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(card).toBeFocused();
  await expect(page.getByTestId('card-play')).toHaveCount(0);
});

test('Home: a click beside the play disc opens the page and plays nothing', async ({ page }) => {
  const { seen, beside } = await toPointedCard(page);
  await page.mouse.click(beside.x, beside.y);
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await expect(page.getByTestId('player')).toHaveCount(0);
  expect(seen.some((e) => e.path === '/api/v2/playback/start')).toBe(false);
});

test('Home: a key press takes the play disc away, and only a moving pointer brings one back', async ({
  page,
}) => {
  const { beside } = await toPointedCard(page);
  // Down slides the next row under the resting pointer.
  await page.keyboard.press('ArrowDown');
  const next = page.getByRole('button', { name: /First Title/ });
  await expect(next).toBeFocused();
  await expect(page.getByTestId('card-play')).toHaveCount(0);
  await page.waitForTimeout(700);
  await expect(page.getByTestId('card-play')).toHaveCount(0);
  await expect(next).toBeFocused();
  await page.mouse.move(beside.x + 4, beside.y, { steps: 2 });
  await expect(page.getByTestId('card-play')).toHaveCount(1);
});

test('cards: a Home row card shows the profile badges top left and the watch state top right, 16 px round, 20 px text', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ badges: true, series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const first = page.getByRole('button', { name: /First Title/ }).first();
  await expect(first).toBeVisible({ timeout: 10_000 });

  // The default badges of the server: resolution, range and audio top left, the release bottom left.
  const badges = first.locator('.badge-stack-top-left .badge');
  await expect(badges).toHaveText([/1080p/i, 'DV', 'EAC3']);
  // The pill preset draws a monitor before the resolution and a speaker before the audio codec,
  // none before the Dolby Vision wordmark.
  await expect(badges.nth(0).locator('svg')).toHaveCount(1);
  await expect(badges.nth(1).locator('svg')).toHaveCount(0);
  await expect(badges.nth(2).locator('svg')).toHaveCount(1);
  await expect(first.locator('.badge-stack-bottom-left .badge')).toHaveText('BluRay');
  // At the default text size the lower wide card has room for the full set too.
  const wide = page.getByRole('button', { name: /Second Title/ }).first();
  await expect(wide.locator('.badge')).toHaveText(['4K', 'DV HDR10+', 'DTS-HD', 'BluRay']);
  for (const badge of await wide.locator('.badge').all())
    await expect(badge).toBeInViewport({ ratio: 1 });
  // They read as upper case, in at least 20 px.
  const look = await badges.first().evaluate((el) => {
    const style = el.ownerDocument.defaultView!.getComputedStyle(el);
    return { size: parseFloat(style.fontSize), transform: style.textTransform };
  });
  expect(look.size).toBeGreaterThanOrEqual(20);
  expect(look.transform).toBe('uppercase');

  // A watched title has the green check in the top-right corner, the badges are on the left.
  const art = (await first.locator('.card-art').boundingBox())!;
  const check = (await first.getByTestId('watch-status-done').boundingBox())!;
  expect(check.x + check.width).toBeGreaterThan(art.x + art.width - 16);
  expect(check.y).toBeLessThan(art.y + 16);
  expect(check.width).toBeGreaterThanOrEqual(40);
  const badge = (await badges.first().boundingBox())!;
  expect(badge.x).toBeLessThan(art.x + 16);
  expect(badge.x + badge.width).toBeLessThan(check.x);

  // The art's corners are 16 px round.
  await expect(first.locator('.card-art')).toHaveCSS('border-radius', '16px');
  // Each card's art has its own compositor layer, so a focus move does not re-raster the row.
  await expect(first.locator('.card-art')).toHaveCSS('will-change', 'transform');
  await expect(first.locator('.art')).toHaveCSS('border-radius', '16px');

  // A started series shows how many episodes it has left, and has no file data for badges.
  const show = page.getByRole('button', { name: /A Show/ }).first();
  await expect(show.getByTestId('watch-status-left')).toHaveText('3');
  await expect(show.locator('.card-badges')).toHaveCount(0);
});

test('cards: the status sits at half the height of every picture, and the badges of a poster are read in full', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ badges: true });
  await page.route('**/api/v2/settings/overlay-config*', async (route) => {
    const response = await route.fetch();
    const items = {
      availability: { enabled: true },
      show_status: { enabled: true },
      rating_imdb: { enabled: true, position: 'right-edge' },
      rating_tmdb: { enabled: true, position: 'right-edge' },
    };
    const defaults = JSON.stringify({ version: 2, preset: 'pill', order: [], items });
    await route.fulfill({ response, json: { ...(await response.json()), defaults } });
  });
  const show = (id: string, status: string, file: object, more: object = {}) => ({
    content_id: id,
    title: id,
    type: 'series',
    show_status: status,
    overlay_summary: file,
    user_state: { played: false, watched_count: 1, unplayed_count: 12 },
    ...more,
  });
  const release_type = 'BluRay';
  const complete = { availability: { have: 3, total: 3 } };
  const ratings = { rating_imdb: 7.9, rating_tmdb: 8.1 };
  const full = { resolution: '1080p', audio: 'EAC3', release_type };
  await page.route('**/api/v2/home/sections?*', async (route) => {
    const response = await route.fetch();
    const home = await response.json();
    home.sections[0].items = [
      show('wide', 'ended', { release_type }, { position_seconds: 600, duration_seconds: 2700 }),
    ];
    home.sections[1].items = [
      show('none', 'ended', {}),
      show('one', 'returning', { release_type }, complete),
      show('two', 'ended', { resolution: '1080p' }, complete),
      show('three', 'returning', full, complete),
      show('rail', 'ended', {}, ratings),
      show('crowded', 'ended', full, { ...complete, ...ratings }),
    ];
    await route.fulfill({ response, json: home });
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /crowded/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.badge-stack-right-edge')).toHaveCount(7);

  // What each rail shows, and how far the middle of it lies from the middle of the picture.
  const rails = await page.locator('.badge-stack-right-edge').evaluateAll((stacks) =>
    stacks.map((stack) => {
      const art = stack.closest('.card-art')!.getBoundingClientRect();
      const { left } = stack.getBoundingClientRect();
      // What has no room lies past the edge that cuts.
      const shown = [...stack.children]
        .map((badge) => ({ text: badge.textContent, box: badge.getBoundingClientRect() }))
        .filter(({ box }) => box.right > left + 1);
      const middle = (shown[0]!.box.top + shown[shown.length - 1]!.box.bottom) / 2;
      return {
        texts: shown.map(({ text }) => text),
        off: Math.round(middle - (art.top + art.bottom) / 2),
        gap: Math.round(art.right - shown[0]!.box.right),
      };
    }),
  );
  const centred = (...texts: string[]) => ({ texts, off: 0, gap: 0 });
  expect(rails).toEqual([
    centred('Beendet'),
    centred('Beendet'),
    centred('Läuft'),
    centred('Beendet'),
    centred('Läuft'),
    centred('IMDb 7.9', 'TMDB 8.1', 'Beendet'),
    // Three badges at the top left leave room for one.
    centred('IMDb 7.9'),
  ]);
  const cutTexts = await page
    .locator('.badge-text')
    .evaluateAll((texts) =>
      texts.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent),
    );
  expect(cutTexts).toEqual([]);
  expect(await textFaults(page)).toEqual([]);
});

test("cards: the server's own badges stand at their place on posters and wide cards, and cover no other", async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ badges: true });
  const badge = (slug: string, more: object) => ({
    id: `custom:${slug}`,
    slug,
    name: slug,
    source: 'items',
    label_mode: 'static',
    default_enabled: true,
    default_position: 'top-left',
    sort_order: 1,
    ...more,
  });
  await page.route('**/api/v2/settings/overlay-config*', async (route) => {
    const response = await route.fetch();
    const custom_overlays = [
      badge('top-250', { label: 'Top 250', label_mode: 'rank', default_position: 'left-edge' }),
      badge('oscars', { label: 'Oscars', default_position: 'bottom-right' }),
      badge('crowded', { label: 'No room' }),
      badge('hidden', { label: 'Hidden', default_enabled: false }),
    ];
    await route.fulfill({ response, json: { ...(await response.json()), custom_overlays } });
  });
  await page.route('**/api/v2/settings/values/effective*', async (route) => {
    const response = await route.fetch();
    const answer = await response.json();
    for (const item of answer.items)
      if (item.key === 'ui.custom_card_overlays')
        item.value = { version: 1, items: { 'custom:oscars': { position: 'right-edge' } } };
    await route.fulfill({ response, json: answer });
  });
  const item = (id: string) => ({
    content_id: id,
    title: id,
    type: 'movie',
    overlay_summary: { resolution: '1080p', hdr: 'DV', audio: 'EAC3', release_type: 'BluRay' },
    custom_overlays: [
      { id: 'custom:top-250', rank: 14 },
      { id: 'custom:oscars' },
      { id: 'custom:crowded' },
      { id: 'custom:hidden' },
      { id: 'custom:unknown' },
    ],
  });
  await page.route('**/api/v2/home/sections?*', async (route) => {
    const response = await route.fetch();
    const home = await response.json();
    home.sections[0].items = [item('wide')];
    home.sections[1].items = [item('poster')];
    await route.fulfill({ response, json: home });
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  for (const name of ['wide', 'poster']) {
    const card = page.getByRole('button', { name }).first();
    await expect(card).toBeVisible({ timeout: 10_000 });
    // The built-in badges fill the corner, so the one the server puts there too has no room.
    await expect(card.locator('.badge-stack-top-left .badge')).toHaveText(['1080p', 'DV', 'EAC3']);
    await expect(card.locator('.badge-stack-left-edge .badge')).toHaveText('Top 250 #14');
    // The profile's choice wins over the corner the server names.
    await expect(card.locator('.badge-stack-right-edge .badge')).toHaveText('Oscars');
    await expect(card.locator('.badge')).toHaveCount(6);
  }
  expect(await textFaults(page)).toEqual([]);
});

test('cards: the pictures chosen for badges stand in full in every place, and one that does not load leaves the text', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ badges: true });
  const image = (ref: string, width: number) => ({
    ref,
    name: ref,
    url: `/overlay-images/${ref}`,
    width,
    height: 60,
  });
  await page.route('**/overlay-images/*', (route) => {
    const width = /(\d+)\.svg$/.exec(route.request().url())?.[1];
    return width
      ? route.fulfill({
          contentType: 'image/svg+xml',
          body: plainPicture(Number(width), 60, 'rgb(20,120,220)'),
        })
      : route.fulfill({ status: 404 });
  });
  const valueImages = (value: string, ref: string) => ({
    enabled: true,
    valueImages: { [value]: ref },
  });
  await page.route('**/api/v2/settings/overlay-config*', async (route) => {
    const response = await route.fetch();
    const items = {
      resolution: valueImages('2160p', 'uhd-120.svg'),
      hdr: valueImages('DV', 'wide-600.svg'),
      audio: valueImages('Atmos', 'atmos-180.svg'),
      release_type: valueImages('BluRay', 'gone.webp'),
      edition: valueImages('IMAX', 'deleted.svg'),
      rating_imdb: { enabled: true, image: 'imdb-120.svg' },
      rating_tmdb: { enabled: true, image: 'gone.webp' },
      show_status: valueImages('Ended', 'wide-600.svg'),
    };
    const defaults = JSON.stringify({ version: 2, preset: 'classic', order: [], items });
    const images = [
      image('uhd-120.svg', 120),
      image('wide-600.svg', 600),
      image('atmos-180.svg', 180),
      image('imdb-120.svg', 120),
      image('gone.webp', 120),
    ];
    await route.fulfill({ response, json: { ...(await response.json()), defaults, images } });
  });
  const item = (id: string, file: object, more: object = {}) => ({
    content_id: id,
    title: id,
    type: 'series',
    overlay_summary: file,
    ...more,
  });
  const full = { resolution: '2160p', hdr: 'DV', audio: 'Atmos', release_type: 'BluRay' };
  const rails = { rating_imdb: 7.9, rating_tmdb: 8.1, show_status: 'ended' };
  await page.route('**/api/v2/home/sections?*', async (route) => {
    const response = await route.fetch();
    const home = await response.json();
    home.sections[0].items = [item('wide', full)];
    home.sections[1].items = [
      item('value', { resolution: '2160p' }),
      item('corner', { ...full, edition: 'IMAX' }),
      item('rails', {}, rails),
    ];
    await route.fulfill({ response, json: home });
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const card = (name: string) => page.getByRole('button', { name }).first();
  await expect(card('value')).toBeVisible({ timeout: 10_000 });
  await expect(card('value').getByTestId('card-badge')).toHaveText(['']);
  await expect(card('value').locator('.badge-replacement')).toHaveCount(1);
  for (const name of ['wide', 'corner'])
    await expect(card(name).locator('.badge-stack-top-left .badge-replacement')).toHaveCount(3);
  // The server does not list the picture of the edition, and answers that of the release with a 404.
  await expect(card('corner').locator('.badge')).toHaveText(['BluRay', 'IMAX']);
  await expect(card('rails').locator('.badge')).toHaveText(['7.9', 'TMDB 8.1']);
  await expect(card('rails').locator('.badge-stack-right-edge .badge-replacement')).toHaveCount(1);

  // Every badge lies whole on the art and clear of the others, whatever its picture measures.
  const faults = await page.locator('.card-art').evaluateAll((arts) =>
    arts.flatMap((art) => {
      const outer = art.getBoundingClientRect();
      const boxes = [...art.querySelectorAll('[data-testid="card-badge"]')].map((el) => ({
        id: el.getAttribute('data-badge'),
        box: el.getBoundingClientRect(),
      }));
      return boxes.flatMap(({ id, box }, i) => [
        ...(box.width < 8 || box.height < 8 ? [`${id} has no size`] : []),
        ...(box.left < outer.left - 1 ||
        box.right > outer.right + 1 ||
        box.top < outer.top ||
        box.bottom > outer.bottom
          ? [`${id} is cut`]
          : []),
        ...boxes
          .slice(i + 1)
          .filter(
            ({ box: other }) =>
              box.left < other.right &&
              other.left < box.right &&
              box.top < other.bottom &&
              other.top < box.bottom,
          )
          .map((other) => `${id} covers ${other.id}`),
      ]);
    }),
  );
  expect(faults).toEqual([]);
  // The picture beside a score has its room there too.
  const [beside, score] = await card('rails')
    .locator('.badge', { has: page.locator('.badge-picture') })
    .evaluate((badge) =>
      ['.badge-picture', '.badge-text'].map((part) => {
        const { x, y, right, bottom } = badge.querySelector(part)!.getBoundingClientRect();
        return { x, y, right, bottom };
      }),
    );
  expect(beside!.right).toBeLessThanOrEqual(score!.x);
  expect(beside!.y).toBeLessThan(score!.bottom);
  expect(beside!.bottom).toBeGreaterThan(score!.y);
  expect(await textFaults(page)).toEqual([]);
});

test('cards: the picture of a rating stays beside its score in large text, with a wide picture on the other edge', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ badges: true, largeText: true });
  await page.route('**/overlay-images/*', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: plainPicture(600, 60, 'rgb(20,120,220)'),
    }),
  );
  await page.route('**/api/v2/settings/overlay-config*', async (route) => {
    const response = await route.fetch();
    const image = 'wide.svg';
    const items = {
      rating_imdb: { enabled: true, image },
      rating_rt: { enabled: true, image },
      show_status: { enabled: true, valueImages: { Ended: image } },
    };
    const defaults = JSON.stringify({ version: 2, preset: 'classic', order: [], items });
    const images = [
      { ref: image, name: image, url: '/overlay-images/wide', width: 600, height: 60 },
    ];
    await route.fulfill({ response, json: { ...(await response.json()), defaults, images } });
  });
  await page.route('**/api/v2/home/sections?*', async (route) => {
    const response = await route.fetch();
    const home = await response.json();
    home.sections[1].items = [
      {
        content_id: 'rails',
        title: 'rails',
        type: 'series',
        rating_imdb: 7.9,
        rating_rt_critic: 100,
        show_status: 'ended',
      },
    ];
    await route.fulfill({ response, json: home });
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const card = page.getByRole('button', { name: 'rails' }).first();
  await expect(card.locator('.badge')).toHaveText(['7.9', '100%'], { timeout: 10_000 });
  await expect(card.locator('.badge-replacement')).toHaveCount(1);
  // One reading for the three, so that a page still moving cannot part them.
  const rows = await card.locator('.badge').evaluateAll((badges) =>
    badges.map((badge) => {
      const box = (part: string) => {
        const { x, y, right, bottom, width } = badge.querySelector(part)!.getBoundingClientRect();
        return { x, y, right, bottom, width };
      };
      return {
        body: box('.badge-body'),
        picture: box('.badge-picture'),
        score: box('.badge-text'),
        whole:
          badge.querySelector('.badge-text')!.scrollWidth <=
          badge.querySelector('.badge-text')!.clientWidth,
      };
    }),
  );
  for (const { body, picture, score, whole } of rows) {
    expect(whole).toBe(true);
    expect(picture.width).toBeGreaterThanOrEqual(6);
    expect(picture.y).toBeGreaterThanOrEqual(body.y);
    expect(picture.bottom).toBeLessThanOrEqual(body.bottom);
    expect(picture.x).toBeGreaterThanOrEqual(body.x);
    expect(picture.right).toBeLessThanOrEqual(score.x);
  }
});

test('cards: the library grid draws badges on its posters', async ({ page }) => {
  const { origin } = await startFakeSilo({ badges: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  await expect(page.getByTestId('card-title')).toHaveCount(6);
  const grid = page.getByTestId('browse').locator('.card-grid');
  await expect(grid.first().locator('.badge-stack-top-left .badge')).toHaveText('4K');
  await expect(grid.first().locator('.card-art')).toHaveCSS('border-radius', '16px');
  await expect(grid.first().locator('.card-art')).toHaveCSS('will-change', 'transform');
});

test('cards: the seasons of a started series show the check and the episodes left', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true, posters: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('row-seasons')).toBeVisible();
  const first = page.getByRole('button', { name: /Staffel 1/ });
  const second = page.getByRole('button', { name: /Staffel 2/ });
  await expect(first.getByTestId('watch-status-done')).toBeVisible();
  await expect(second.getByTestId('watch-status-left')).toHaveText('1');
  await expect(second.getByTestId('watch-status-done')).toHaveCount(0);
  await expect(first.locator('.card-art')).toHaveCSS('border-radius', '16px');
});
