import { expect, test, type Page } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { pressPlayKey, startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import { openSeriesDetail } from './support.ts';

test.afterAll(stopFakeServers);

test('Home to a series, a season, an episode and Back to each card, then play the season, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });

  // Down to Recently Added; its first card is the series, OK opens its page.
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  // Home's first row is in; a Down before that has no row to enter (the skeleton takes no focus).
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('A Show');
  // The server's play target (S1 E1) is on Play; the seasons are a row of cards, no grid.
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  await expect(page.getByTestId('row-seasons')).toBeVisible();
  await expect(page.getByTestId('season-label')).toHaveText(['Staffel 1', 'Staffel 2']);
  await expect(page.getByTestId('season-count')).toHaveText(['2 Folgen', '2 Folgen']);
  await expect(page.getByTestId('row-seasons')).toContainText('2 insgesamt');
  await expect(page.getByTestId('episode-grid')).toHaveCount(0);

  // Down to the first season, Right to the second, OK opens its page: the series title with the
  // path above it, the season's chips and overview, and the grid of its episodes.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Staffel 2/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 2');
  await expect(page.getByTestId('detail-title')).toHaveText('A Show');
  await expect(page.locator('.detail-chip')).toHaveText(['2008', 'Staffel 2', '2 Folgen']);
  await expect(page.getByTestId('detail-synopsis')).toHaveText('What happens in season 2.');
  await expect(page.getByTestId('episode-title')).toHaveText([
    'S02F01 · Episode 2.1',
    'S02F02 · Episode 2.2',
  ]);
  await expect(page.getByTestId('episodes-head-total')).toHaveText('2 insgesamt');
  await expect(page.getByRole('button', { name: 'Erste Folge abspielen' })).toBeFocused();

  // Down into the grid, onward to the second episode, OK opens that episode's page.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 2.1/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Episode 2.2/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 2.2');
  expect(seen.some((e) => e.path === '/api/v2/catalog/items/e22')).toBe(true);
  // Opening a page never plays.
  expect(seen.some((e) => e.path === '/api/v2/watch/e22')).toBe(false);

  // Back: the season page, and the same episode card has the focus.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 2');
  await expect(page.getByRole('button', { name: /Episode 2.2/ })).toBeFocused();
  // Back again: the series page, and the second season card has the focus.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('row-seasons')).toBeVisible();
  await expect(page.getByRole('button', { name: /Staffel 2/ })).toBeFocused();

  // OK on the season again, then Play on the season page plays its first episode.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Erste Folge abspielen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await expect.poll(() => seen.some((e) => e.path === '/api/v2/watch/e21')).toBe(true);
  // Back from the player: the season page, on its Play button.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 2');
  await expect(page.getByRole('button', { name: 'Erste Folge abspielen' })).toBeFocused();
});

test('Season page to an episode page, its More Episodes row, a sibling and Back to the season page, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('A Show');
  await expect(page.getByTestId('row-seasons')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');

  // Down into the grid, OK on the first episode: its page, with the path, no poster and the
  // episode's own actions; the focus is on the primary button.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.1');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1Folge 1');
  await expect(page.getByTestId('detail-poster')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Folge abspielen' })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Weitere Folgen' })).toBeVisible();
  await expect(page.getByTestId('episode-now')).toHaveText('Aktuell');

  // Down: the pills row (this file has subtitles only); Down again: the current episode's card.
  // Right: the next one. OK opens its page.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Episode 1.2/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1Folge 2');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.2');
  // A page opened from a sibling card starts on its own card in the row, not on Play.
  await expect(page.getByRole('button', { name: /Episode 1.2/ })).toBeFocused();

  // Playing from that page and coming back: the focus is on the button that started playback,
  // not on the card the page started on.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Folge abspielen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.2');
  await expect(page.getByRole('button', { name: 'Folge abspielen' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.2/ })).toBeFocused();

  // The sibling's page replaced the first episode's: one Back leaves for the season page, with
  // the focus on the card of the episode last viewed.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
  await expect(page.getByRole('button', { name: /Episode 1.2/ })).toBeFocused();
});

/** Where the page and the focused card stand, to compare before leaving a page and after Back. */
async function pageGeometry(page: Page) {
  const focused = await page.locator('*:focus').evaluate((el) => {
    const box = el.getBoundingClientRect();
    return { key: el.getAttribute('data-focus-key'), top: box.top, bottom: box.bottom };
  });
  const transform = await page
    .locator('.detail-page')
    .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).transform);
  return { ...focused, transform };
}

/** The geometry once the page has stopped moving (its roll is a transition): two equal reads. */
async function settledGeometry(page: Page) {
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await pageGeometry(page));
      const settled = now === last;
      last = now;
      return settled;
    })
    .toBe(true);
  return pageGeometry(page);
}

async function openSeasonPage(page: Page, origin: string) {
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('A Show');
  await expect(page.getByTestId('row-seasons')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
}

test('detail page: Back from an episode page puts the season page back as it was, the episode card in view', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({
    series: true,
    seasonCredits: true,
    episodeCredits: true,
    episodeCount: 6,
  });
  await openSeasonPage(page, origin);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Episode 1.2/ })).toBeFocused();
  const before = await settledGeometry(page);
  expect(before.transform).not.toBe('matrix(1, 0, 0, 1, 0, 0)');

  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1Folge 2');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
  await expect(page.getByRole('button', { name: /Episode 1.2/ })).toBeFocused();
  expect(await settledGeometry(page)).toEqual(before);
  expect(before.bottom).toBeLessThanOrEqual(1080);
});

test('a file that holds several episodes: its range in the grid, on its page and in the player, and a pill per episode that shows its description, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true, episodeCount: 3, heldEpisodes: 2 });
  await openSeasonPage(page, origin);
  await expect(page.getByTestId('episode-title')).toHaveText([
    'S01F01 · Episode 1.1',
    'S01F02–F03 · Episode 1.2',
    'S01F04 · Episode 1.4',
  ]);
  await expect(page.getByTestId('episode-count')).toHaveText(['2 Folgen']);
  // The count has a line of its own: the date and the runtime under it are whole, and the caption is
  // as high as the others.
  const meta = page.getByTestId('episode-meta').nth(1);
  await expect(meta).toHaveText(/^12\. Jan\. 2001\s+·\s+1 Std\. 28 Min\.$/);
  expect(await meta.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  const heights = await page
    .locator('.card-episode .card-caption')
    .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
  expect(new Set(heights).size).toBe(1);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1Folge 2–3');
  await expect(page.locator('.detail-chip').first()).toHaveText('2 Folgen');

  const pills = page.getByTestId('detail-parts').getByRole('tab');
  await expect(pills).toHaveText(['F02 · Episode 1.2', 'F03 · Episode 1.3']);
  await expect(page.getByTestId('detail-actions').locator(':focus')).toHaveCount(1);
  await page.keyboard.press('ArrowUp');
  await expect(pills.first()).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(pills.last()).toBeFocused();
  await expect(page.getByTestId('detail-synopsis')).toHaveText('Synopsis of 1.2.');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-synopsis')).toHaveText('Synopsis of 1.3.');
  await expect(pills.last()).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('detail-actions').locator(':focus')).toHaveCount(1);
  await page.getByTestId('detail-primary').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player-detail')).toContainText('S1 · F2–F3 — EPISODE 1.2');
});

test('a season with missing and upcoming episodes: a long run unfolds, a missing one requests the season once, and Back finds its card, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true, posters: true, gaps: true });
  await openSeasonPage(page, origin);
  const card = (n: number) => page.getByRole('button', { name: new RegExp(`Episode 1\\.${n}\\b`) });
  const stack = page.getByRole('button', { name: '5 fehlende Folgen' });
  const gaps = page.getByTestId('gap-title');
  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  await expect(gaps).toHaveText(['S01F01 · Episode 1.1', 'S01F04–F08', 'S01F10 · Episode 1.10']);
  // The episodes that are there.
  await expect(page.getByTestId('episodes-head-total')).toHaveText('3 insgesamt');

  // The grid starts on the first episode that is there. OK on a missing one only asks, and Back leaves
  // it at that; the Play key does nothing.
  await press('ArrowDown');
  await expect(card(2)).toBeFocused();
  await press('ArrowLeft');
  await expect(card(1)).toBeFocused();
  await expect(card(1)).toContainText('Lief am 1. Feb. 2008');
  await expect(card(1)).toContainText('FehltAnfragen');
  await pressPlayKey(page);
  const dialog = page.getByRole('dialog', { name: 'Staffel 1 anfragen?' });
  await expect(dialog).toHaveCount(0);
  await press('Enter');
  await expect(dialog).toBeVisible();
  await press('Escape');
  await expect(card(1)).toBeFocused();

  await press('ArrowRight', 'ArrowRight', 'ArrowRight');
  await expect(stack).toBeFocused();
  await expect(stack).toContainText(/24\. Dez\. 2008\s–\s28\. Sept\. 2009/);
  await press('Enter');
  await expect(card(4)).toBeFocused();
  await expect(gaps).toHaveCount(7);

  const requests = () => seen.filter((e) => e.method === 'POST' && e.path === '/api/v2/requests');
  await press('Enter');
  await expect(dialog.getByRole('button', { name: 'Anfragen' })).toBeFocused();
  expect(requests()).toHaveLength(0);
  await press('Enter');
  await expect(card(4)).toBeFocused();
  await expect(card(4)).toContainText('Angefragt');
  await expect(card(4)).not.toContainText('Anfragen');
  await expect(page.getByTestId('episode-grid').getByText('Angefragt')).toHaveCount(6);
  await press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(requests().map(({ body }) => JSON.parse(body) as unknown)).toEqual([
    {
      media_type: 'series',
      tmdb_id: 4711,
      title: 'A Show',
      seasons: [1],
      catalog_season_id: 'season-1',
    },
  ]);

  // OK on one that is still to air does nothing.
  await press('ArrowDown', 'ArrowRight');
  await expect(card(10)).toBeFocused();
  await expect(card(10)).toContainText('in 5 Tagen');
  await press('Enter');
  await expect(card(10)).toBeFocused();

  // The row of an episode's page has the same cards, folded, and starts on its own episode. The
  // season's page is left unfolded, and Back finds the episode the walk ended on.
  await press('ArrowLeft', 'Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.9');
  await expect(gaps).toHaveCount(3);
  await press('ArrowDown', 'ArrowDown');
  await expect(card(9)).toBeFocused();
  await press('ArrowLeft');
  await expect(stack).toBeFocused();
  await press('ArrowLeft', 'Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.3');
  await expect(card(3)).toBeFocused();
  await press('Escape');
  await expect(gaps).toHaveCount(7);
  await expect(card(3)).toBeFocused();
});

test('a refused request for a season says so, gives the focus back to its card and shows what holds then; a held OK asks nothing', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true, posters: true, gaps: 'refused' });
  await openSeasonPage(page, origin);
  const missing = page.getByRole('button', { name: /Episode 1\.1\b/ });
  const card = page.getByRole('button', { name: /Episode 1\.2\b/ });
  const dialog = page.getByRole('dialog');
  const requests = () => seen.filter((e) => e.method === 'POST' && e.path === '/api/v2/requests');
  const refused = page.getByText('Die Anfrage kam nicht an. Versuch es noch einmal.');

  // From "More Episodes" on the page of an episode.
  await expect(missing).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(card).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.2');
  await expect(missing).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(card).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(missing).toBeFocused();
  await expect(missing).toContainText('Anfragen');

  // Held, by the key (which repeats) and by the button under the pointer.
  await page.keyboard.down('Enter');
  await page.waitForTimeout(800);
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await missing.hover();
  await page.mouse.down();
  await page.waitForTimeout(800);
  await page.mouse.up();
  await expect(missing).toBeFocused();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('card-menu')).toHaveCount(0);

  await page.mouse.down();
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(missing).toBeFocused();
  expect(requests()).toHaveLength(0);

  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Anfragen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(refused).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(missing).toBeFocused();
  await expect(missing).toContainText('Anfragen');

  // Back on the season's page the same, and by now someone else has asked for the season.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
  await expect(card).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(missing).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Anfragen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(missing).toContainText('Angefragt');
  await expect(missing).toBeFocused();
  await expect(refused).toBeVisible();
  expect(requests()).toHaveLength(2);
});

test('detail page: Back from a crew card of an episode page lands on the episode card of the season page', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({
    series: true,
    seasonCredits: true,
    episodeCredits: true,
    episodeCount: 6,
  });
  await openSeasonPage(page, origin);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  const before = await settledGeometry(page);
  expect(before.transform).not.toBe('matrix(1, 0, 0, 1, 0, 0)');

  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1Folge 1');
  const crew = page.getByTestId('row-crew');
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press('ArrowDown');
    if (
      await crew
        .getByRole('button')
        .first()
        .evaluate((el) => el.ownerDocument.activeElement === el)
    )
      break;
  }
  await expect(crew.getByRole('button').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  expect(await settledGeometry(page)).toEqual(before);
  expect(before.bottom).toBeLessThanOrEqual(1080);
});

test('Season page to episode 1, then Weitere Folgen to episodes 2 and 3: Back leaves the walk at once, onto the last episode of the season page, then the season card', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true, episodeCount: 3 });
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
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.1');

  // Down to the current card of the row (past the pills), then on to episode 2 and episode 3.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Episode 1.2/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.2');
  await expect(page.getByRole('button', { name: /Episode 1.2/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Episode 1.3/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.3');

  // One Back: the season page, on the card of the last episode viewed.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
  await expect(page.getByRole('button', { name: /Episode 1.3/ })).toBeFocused();
  // Another Back: the series page, on the season's card.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('row-seasons')).toBeVisible();
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
});

test('Home: a sibling hop from a Continue Watching episode replaces its page, and Back lands on Home on the original card', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ rewatch: true });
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
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.9');

  // Down to the row (its first card: the page's own episode is not in the season's list).
  const first = page.getByRole('button', { name: /Episode 1.1/ });
  for (let i = 0; i < 4; i += 1) {
    if (await first.evaluate('el => el === document.activeElement')) break;
    await page.keyboard.press('ArrowDown');
  }
  await expect(first).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.2');

  // Home does not show that episode, so its focus stays where it was.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
});

test('detail page: with many seasons the focused card stays fully on screen at both ends', async ({
  page,
}) => {
  await openSeriesDetail(page, false, 12);
  await page.keyboard.press('ArrowDown');
  const first = page.locator('[data-focus-key="card:seasons:1"]');
  await expect(first).toBeFocused();
  for (let n = 2; n <= 12; n += 1) await page.keyboard.press('ArrowRight');
  const last = page.locator('[data-focus-key="card:seasons:12"]');
  await expect(last).toBeFocused();
  // Fully inside the screen (the focused poster is 5 % larger than its slot).
  await expect
    .poll(async () => {
      const box = (await last.locator('.card-art').boundingBox())!;
      return box.x >= 0 && box.x + box.width <= 1920;
    })
    .toBe(true);
  for (let n = 2; n <= 12; n += 1) await page.keyboard.press('ArrowLeft');
  await expect(first).toBeFocused();
  await expect
    .poll(async () => {
      const box = (await first.locator('.card-art').boundingBox())!;
      return box.x >= 0 && box.x + box.width <= 1920;
    })
    .toBe(true);
});

test('detail page: the pointer alone reaches every season of a long row, and Back lands on the card it clicked', async ({
  page,
}) => {
  await openSeriesDetail(page, false, 29);
  const row = page.getByTestId('row-seasons');
  const season = (n: number) => page.locator(`[data-focus-key="card:seasons:${n}"]`);
  const back = row.getByTestId('page-back');
  const on = row.getByTestId('page-on');
  const place = async (n: number) => (await season(n).boundingBox())!.x;
  const total = row.getByText('29 insgesamt');
  const totalAt = await total.boundingBox();
  const first = await place(1);
  await expect(on).toHaveCount(0);

  await page.mouse.move(960, 400);
  await expect(on).toBeVisible();
  await expect(back.locator('svg')).toBeHidden();
  expect(await total.boundingBox()).toEqual(totalAt);
  for (const n of [7, 13, 19]) {
    await on.click();
    await expect.poll(() => place(n)).toBe(first);
  }
  await on.click();
  await expect(on.locator('svg')).toBeHidden();
  await expect(season(29)).toBeInViewport();
  await expect.poll(() => place(24)).toBe(first);
  // The page's button kept the focus: no turn took it, nor does one click too many.
  await on.click();
  await page.waitForTimeout(500);
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();

  await back.click();
  await expect.poll(() => place(18)).toBe(first);
  // The next page's first card peeks in: hovering it moves nothing.
  await season(24).hover({ position: { x: 20, y: 40 } });
  await expect(season(24)).toBeFocused();
  await page.waitForTimeout(500);
  expect(await place(18)).toBe(first);

  // The focus in the row goes along, and the page stays under the cursor.
  await back.click();
  await expect(season(17)).toBeFocused();
  await expect.poll(() => place(12)).toBe(first);
  await page.waitForTimeout(500);
  expect(await total.boundingBox()).toEqual(totalAt);

  // Beside the play disc, which would play.
  await season(14).click({ position: { x: 20, y: 40 } });
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 14');
  await page.keyboard.press('Escape');
  await expect(season(14)).toBeFocused();
  await expect(season(14)).toBeInViewport();

  // In a small window and the largest text a long title still ends before the total.
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate("document.documentElement.style.setProperty('--text-scale', '1.25')");
  await page.mouse.move(640, 360);
  const title = row.getByTestId('row-title');
  await title.evaluate((el) => (el.textContent = 'A long title '.repeat(20)));
  const edges = await Promise.all([title, total].map((el) => el.boundingBox()));
  const line = edges.flatMap((box) => [box!.x, box!.x + box!.width]);
  expect(line).toEqual([...line].sort((a, b) => a - b));
  expect(line.at(-1)).toBeLessThanOrEqual(1280);
});

test('detail page: scrolled down a long episode grid, no row above the viewport shows at its top edge', async ({
  page,
}) => {
  await page.route('**/api/v2/catalog/series/s1/seasons/1/episodes*', async (route) => {
    const items = Array.from({ length: 12 }, (_, i) => ({
      content_id: `e1${i + 1}`,
      season_number: 1,
      episode_number: i + 1,
      title: `Episode 1.${i + 1}`,
      runtime: 45,
      overview:
        'A synopsis that runs over the three lines of the caption and a bit further. '.repeat(3),
    }));
    await route.fulfill({ json: { items } });
  });
  await openSeriesDetail(page, false, 1);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.11/ })).toBeFocused();
  await page.waitForTimeout(800);
  const top = (await page.locator('.detail-episode-grid .grid-viewport').boundingBox())!.y;
  // A card that starts above the viewport's top edge and is not drawn invisible.
  const above = await page
    .locator('.card-episode')
    .evaluateAll(
      (els, edge) =>
        els.filter(
          (el) =>
            el.getBoundingClientRect().top < edge &&
            el.ownerDocument.defaultView!.getComputedStyle(el.parentElement!).opacity !== '0',
        ).length,
      top,
    );
  expect(top).toBeGreaterThan(0);
  expect(above).toBe(0);
});
