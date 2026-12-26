import { expect, test, type Page } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { startFakeSilo, stopFakeServers, type FakeOptions } from '../fakeSilo.ts';
import { openSecondTitle, openSeriesDetail } from './support.ts';

test.afterAll(stopFakeServers);

test('detail page: a focused action pill is black on white, a focused season card shows its ring and grows', async ({
  page,
}) => {
  await openSeriesDetail(page);
  const paint = (locator: ReturnType<Page['locator']>) =>
    locator.evaluate((el) => {
      const style = el.ownerDocument.defaultView!.getComputedStyle(el);
      return { color: style.color, background: style.backgroundColor };
    });
  const white = { color: 'rgb(0, 0, 0)', background: 'rgb(255, 255, 255)' };

  // The focused action pill.
  const play = page.getByRole('button', { name: 'Ab Folge 1 starten' });
  expect(await paint(play)).toEqual(white);

  // The focused season card: the ring is drawn and the poster has grown by 5 %.
  const ring = (card: ReturnType<Page['locator']>) =>
    card
      .locator('.card-ring')
      .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).opacity);
  const scale = (card: ReturnType<Page['locator']>) =>
    card.locator('.card-art').evaluate((el) => {
      const w = el.ownerDocument.defaultView!;
      return Math.round(new w.DOMMatrix(w.getComputedStyle(el).transform).a * 100);
    });
  await page.keyboard.press('ArrowDown');
  const season1 = page.getByRole('button', { name: /Staffel 1/ });
  await expect(season1).toBeFocused();
  await expect.poll(() => ring(season1)).toBe('1');
  await expect.poll(() => scale(season1)).toBe(105);

  // Another season focused: the first is back to its resting look.
  await page.keyboard.press('ArrowRight');
  const season2 = page.getByRole('button', { name: /Staffel 2/ });
  await expect(season2).toBeFocused();
  await expect.poll(() => ring(season2)).toBe('1');
  await expect.poll(() => ring(season1)).toBe('0');
  await expect.poll(() => scale(season1)).toBe(100);
});

test('detail page: the backdrop stays, the page snaps to the seasons row, the title block is narrow', async ({
  page,
}) => {
  await openSeriesDetail(page);
  const layer = page.getByTestId('detail-backdrop-layer');
  const before = await layer.boundingBox();
  expect(before).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });

  // The hero's title block, beside the cover, ends inside the full-strength shade (1421 px);
  // the synopsis below runs at most 1300 px wide from the cover's left edge.
  const column = await page.locator('.detail-head').boundingBox();
  expect(column!.x + column!.width).toBeLessThanOrEqual(1421);
  const synopsis = await page.getByTestId('detail-synopsis').boundingBox();
  expect(synopsis!.width).toBeLessThanOrEqual(1300);

  // Down to the seasons: the actions are out of view, and no pill reaches into the top
  // safe-area band (54 px).
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  // The page has scrolled (400 ms) when the heading of the row sits on the safe line.
  const head = page.getByTestId('seasons-head');
  await expect.poll(async () => Math.round((await head.boundingBox())!.y)).toBe(54);
  const pills = await page
    .locator('.detail-actions .detail-pill')
    .evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect()).map((r) => [r.top, r.bottom]),
    );
  expect(pills.length).toBeGreaterThan(0);
  for (const [top, bottom] of pills) {
    expect(bottom <= 0 || top >= 54).toBe(true);
  }
  expect(Math.abs((await head.boundingBox())!.y - 54)).toBeLessThanOrEqual(2);
  expect(await layer.boundingBox()).toEqual(before);
  await expect(page.getByTestId('detail-dim')).toHaveAttribute('data-scrolled', 'true');
});

async function openMovieDetail(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  const { origin } = await startFakeSilo({ tall: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
}

/**
 * The cover top left, as tall as the title block beside it (from its first element's top to its
 * last element's bottom, at least 300 px, 2:3 wide), and the synopsis below both from the cover's
 * left edge. Returns the boxes.
 */
async function expectCoverBesideTitleBlock(page: Page) {
  const poster = (await page.getByTestId('detail-poster').boundingBox())!;
  const head = (await page.locator('.detail-head').boundingBox())!;
  const first = (await page.locator('.detail-head > :first-child').boundingBox())!;
  const last = (await page.locator('.detail-head > :last-child').boundingBox())!;
  const synopsis = (await page.getByTestId('detail-synopsis').boundingBox())!;
  const titleBlockHeight = last.y + last.height - first.y;
  expect(Math.abs(first.y - head.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(poster.y - first.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(poster.height - Math.max(300, titleBlockHeight))).toBeLessThanOrEqual(1);
  expect(Math.abs(poster.width - (poster.height * 2) / 3)).toBeLessThanOrEqual(1);
  expect(Math.round(poster.x)).toBe(100);
  // 40 px between the cover and the title block.
  expect(Math.round(head.x - (poster.x + poster.width))).toBe(40);
  // The synopsis starts at the cover's left edge, below the cover and the title block.
  expect(Math.round(synopsis.x)).toBe(Math.round(poster.x));
  expect(synopsis.y).toBeGreaterThanOrEqual(poster.y + poster.height + 16 - 1);
  expect(synopsis.y).toBeGreaterThanOrEqual(last.y + last.height + 16 - 1);
  return { poster, head, first, last, synopsis };
}

/** The cover beside the title block, the synopsis below them in the wide width, inside the safe area. */
async function expectHeroLayout(page: Page, size: { width: number; height: number }) {
  const { poster, head, synopsis } = await expectCoverBesideTitleBlock(page);
  // The title block is 800 px wide, and in a 1280 px window it ends at the right safe margin (95 %).
  expect(head.x + head.width).toBeLessThanOrEqual(size.width * 0.95 + 1);
  expect(Math.round(head.width)).toBeLessThanOrEqual(800);
  // The synopsis is wider than the old 800 px column, at most 1300 px, and keeps the safe area.
  expect(synopsis.width).toBeGreaterThan(size.width === 1920 ? 800 : 700);
  expect(synopsis.width).toBeLessThanOrEqual(1300);
  expect(synopsis.x + synopsis.width).toBeLessThanOrEqual(size.width * 0.95 + 1);
  // The shade stays at full strength (0.92) up to 74 % of the width, past the widest text (1400 px).
  const shade = await page
    .locator('.detail-shade')
    .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).backgroundImage);
  expect(shade).toContain('rgba(0, 0, 0, 0.92) 74%');
  const image = page.getByTestId('detail-poster').locator('img');
  await expect(image).toBeVisible();
  // Nothing in the title block reaches under the cover.
  const left = await page.locator('.detail-head *').evaluateAll((els) =>
    Math.min(
      ...els
        .map((el) => el.getBoundingClientRect())
        // A `display: contents` list has no box of its own.
        .filter((rect) => rect.width > 0)
        .map((rect) => rect.left),
    ),
  );
  expect(left).toBeGreaterThanOrEqual(poster.x + poster.width + 40 - 1);
}

for (const size of [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
]) {
  test(`detail page: a movie hero has the web's parts, the cover beside the title block and the text below at ${size.width} px`, async ({
    page,
  }) => {
    await openMovieDetail(page, size);
    await expectHeroLayout(page, size);

    await expect(page.getByTestId('detail-kicker')).toHaveText('FilmStudio Ponoc');
    await expect(page.getByTestId('detail-tagline')).toHaveText(
      'Half way through is still on the way.',
    );
    await expect(page.locator('.detail-chip')).toHaveText(['2021', 'PG', '1 Std. 43 Min.']);
    await expect(page.locator('.detail-badge')).toHaveText(['2160P', 'HDR10', 'DTS']);
    await expect(page.locator('.detail-ratings li')).toHaveText([
      'IMDb 8.1',
      'TMDB 7.9',
      'RT 93%',
      'Metacritic 71',
    ]);
    await expect(page.getByTestId('detail-credits')).toHaveText(
      'Regie: Dana Director · Drehbuch: Wen Writer · Drama · Crime',
    );
    // The long synopsis is cut at six lines (36 px each), and Mehr appears. A 720 px window has
    // no room for them: the hero keeps the least, two lines.
    const synopsis = (await page.getByTestId('detail-synopsis').boundingBox())!;
    expect(Math.round(synopsis.height)).toBe(size.height === 1080 ? 216 : 72);
    await expect(page.getByRole('button', { name: 'Mehr' })).toBeVisible();
  });

  test(`detail page: a series hero cuts the synopsis at three lines and counts its seasons at ${size.width} px`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openSeriesDetail(page, true);
    await expectHeroLayout(page, size);

    await expect(page.getByTestId('detail-kicker')).toHaveText('SerieAMC');
    await expect(page.getByTestId('detail-tagline')).toHaveText('A show about a school.');
    await expect(page.locator('.detail-chip')).toHaveText([
      '2008–2013',
      '18',
      '2 Staffeln',
      '4 Folgen',
    ]);
    await expect(page.locator('.detail-badge')).toHaveCount(0);
    await expect(page.getByTestId('detail-credits')).toHaveText(
      'Erstellt von Vince Creator · Drama · Crime · Thriller',
    );
    // Three lines, or the least (two) in a 720 px window, which has no room for the third.
    const synopsis = (await page.getByTestId('detail-synopsis').boundingBox())!;
    expect(Math.round(synopsis.height)).toBe(size.height === 1080 ? 108 : 72);
    await expect(page.getByRole('button', { name: 'Mehr' })).toBeVisible();
  });
}

test('detail page: a movie with a logo, tagline and ratings has its cover exactly as tall as the title block, and the text below it', async ({
  page,
}) => {
  await openLongMovie(page, {});
  const { poster, first, last, synopsis } = await expectCoverBesideTitleBlock(page);
  // The cover runs from the kicker's top to the ratings' bottom.
  const kicker = (await page.getByTestId('detail-kicker').boundingBox())!;
  const ratings = (await page.getByTestId('detail-ratings').boundingBox())!;
  expect(Math.abs(poster.y - kicker.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(poster.y + poster.height - (ratings.y + ratings.height))).toBeLessThanOrEqual(1);
  expect(poster.height).toBeGreaterThan(300);
  expect(first.y).toBe(kicker.y);
  expect(last.y + last.height).toBe(ratings.y + ratings.height);
  // The synopsis takes the wide width, not the title block's 800 px.
  expect(synopsis.width).toBeGreaterThan(800);
  expect(synopsis.width).toBeLessThanOrEqual(1300);
  expect((await heroFit(page)).pillsBottom).toBeLessThanOrEqual(1026);
});

test('detail page: a credit line longer than 1300 px wraps inside the text width', async ({
  page,
}) => {
  await page.route('**/api/v2/catalog/items/m2*', async (route) => {
    const response = await route.fetch();
    const item = await response.json();
    // Long names and many genres make one credit line far wider than 1300 px if nothing caps it
    // (the line names two directors and two writers at most).
    const name = (who: string) => `${who} with a remarkably long name of many parts`;
    item.crew = [
      { person_id: 'c1', name: name('Dana Director'), job: 'Director' },
      { person_id: 'c2', name: name('Dino Director'), job: 'Director' },
      { person_id: 'c3', name: name('Wen Writer'), job: 'Writer' },
      { person_id: 'c4', name: name('Wim Writer'), job: 'Writer' },
    ];
    item.genres = ['Drama', 'Crime', 'Thriller', 'Mystery', 'Adventure', 'Documentary'];
    await route.fulfill({ response, json: item });
  });
  await openLongMovie(page, {});
  // Only 1920 px discriminates: at 1280 px the body is narrower than 1300 px anyway.
  const credits = (await page.getByTestId('detail-credits').boundingBox())!;
  expect(credits.width).toBeLessThanOrEqual(1300);
  expect(credits.x + credits.width).toBeLessThanOrEqual(1400);
  // The line did wrap: it is more than one 31 px line high.
  expect(credits.height).toBeGreaterThan(62);
});

test('detail page: a movie with a short title block has a 300 px cover and the text 16 px below it', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({});
  await openSecondTitle(page, origin);
  await expect(page.getByTestId('detail-tagline')).toHaveCount(0);
  await expect(page.getByTestId('detail-ratings')).toHaveCount(0);
  const { poster, head, synopsis } = await expectCoverBesideTitleBlock(page);
  expect(head.height).toBeLessThan(300);
  expect(Math.round(poster.height)).toBe(300);
  expect(Math.round(poster.width)).toBe(200);
  expect(Math.round(synopsis.y - (poster.y + poster.height))).toBe(16);
});

test('detail page: a series page and a season page have the cover beside the title block', async ({
  page,
}) => {
  await openSeriesDetail(page, true);
  const series = await expectCoverBesideTitleBlock(page);
  expect(series.poster.height).toBeGreaterThan(300);
  expect(series.synopsis.width).toBeGreaterThan(800);

  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
  const season = await expectCoverBesideTitleBlock(page);
  // The breadcrumb is the title block's first element.
  const crumb = (await page.getByTestId('detail-breadcrumb').boundingBox())!;
  expect(Math.abs(season.poster.y - crumb.y)).toBeLessThanOrEqual(1);
});

test('detail page: an episode page has no cover and its text takes the wide width', async ({
  page,
}) => {
  await openSeriesDetail(page, true);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toContainText('Folge');
  await expect(page.getByTestId('detail-poster')).toHaveCount(0);
  const head = (await page.locator('.detail-head').boundingBox())!;
  const body = (await page.locator('.detail-body').boundingBox())!;
  expect(Math.round(head.x)).toBe(100);
  expect(Math.round(body.x)).toBe(100);
  expect(body.width).toBeGreaterThan(1300);
  expect(body.y).toBeGreaterThanOrEqual(head.y + head.height + 16 - 1);
  const synopsis = (await page.getByTestId('detail-synopsis').boundingBox())!;
  expect(Math.round(synopsis.x)).toBe(100);
});

test('detail page: the poster fades with the text column once the focus has left the hero', async ({
  page,
}) => {
  await openMovieDetail(page, { width: 1920, height: 1080 });
  const opacity = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).opacity);
  expect(await opacity('.detail-poster')).toBe('1');
  // The pills row (this file has subtitles only) sits between the buttons and the strip.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
  await expect.poll(() => opacity('.detail-poster')).toBe('0');
  await expect.poll(() => opacity('.detail-text')).toBe('0');
});

test('detail page: many chips and badges wrap inside the text column', async ({ page }) => {
  await page.route('**/api/v2/catalog/items/m2*', async (route) => {
    const response = await route.fetch();
    const item = await response.json();
    item.content_rating = 'UNRATED EXTENDED DIRECTORS CUT EDITION';
    await route.fulfill({ response, json: item });
  });
  await openMovieDetail(page, { width: 1920, height: 1080 });
  await expect(page.locator('.detail-chip')).toHaveCount(3);
  const column = (await page.locator('.detail-head').boundingBox())!;
  const boxes = await page
    .locator('.detail-chip, .detail-badge')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((r) => [r.top, r.right]));
  expect(boxes).toHaveLength(6);
  // More than one line of chips, and none reaches out of the column.
  expect(new Set(boxes.map(([top]) => Math.round(top!))).size).toBeGreaterThan(1);
  for (const [, right] of boxes) expect(right!).toBeLessThanOrEqual(column.x + column.width + 1);
});

test('detail page: a tall hero holds its content, the page scrolls smoothly to measured tops and the hero fades', async ({
  page,
}) => {
  await openSeriesDetail(page, true);
  await expect(page.getByTestId('detail-logo')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mehr' })).toBeVisible();
  await expect(page.getByTestId('detail-credits')).toBeVisible();
  const box = (selector: string) => page.locator(selector).first().boundingBox();
  const opacity = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).opacity);
  const pageOffset = () =>
    page.locator('.detail-page').evaluate((el) => {
      const w = el.ownerDocument.defaultView!;
      return new w.DOMMatrix(w.getComputedStyle(el).transform).f;
    });

  // (a) On the hero the action pills end at least 40 px above the seasons row, and the hero is
  // taller than its 760 px minimum, so an absolutely placed column would have overflowed it.
  const seasonCard = page.getByRole('button', { name: /Staffel 1/ });
  const seasonsHead = page.getByTestId('seasons-head');
  const actions = (await box('.detail-actions'))!;
  const seasonsOnHero = (await seasonsHead.boundingBox())!;
  expect(actions.y + actions.height + 40).toBeLessThanOrEqual(seasonsOnHero.y);
  expect((await box('.detail-hero'))!.height).toBeGreaterThan(760);
  expect(await opacity('.detail-text')).toBe('1');

  // (e) The page scrolls over 400 ms, not the 150 ms of a focus effect.
  expect(
    await page
      .locator('.detail-page')
      .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).transitionDuration),
  ).toBe('0.4s');

  // The layers that animate over the 4K backdrop stay on permanent compositor layers, or each
  // transition start or end re-rasters the backdrop on the TV.
  const willChange = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).willChange);
  for (const selector of ['.detail-text', '[data-zone]', '.detail-dim', '.detail-backdrop-layer']) {
    expect(await willChange(selector), selector).toContain('opacity');
  }
  expect(await willChange('.detail-page')).toContain('transform');

  // (b) Down to the seasons: their heading ends on the top safe line, and the hero text is gone.
  await page.keyboard.press('ArrowDown');
  await expect(seasonCard).toBeFocused();
  await expect
    .poll(async () => Math.abs((await seasonsHead.boundingBox())!.y - 54))
    .toBeLessThanOrEqual(2);
  await expect.poll(() => opacity('.detail-text')).toBe('0');
  // The dim over the backdrop is at least 0.85 black once the focus has left the hero.
  await expect
    .poll(() =>
      page
        .getByTestId('detail-dim')
        .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).opacity),
    )
    .toBe('1');
  expect(
    await page
      .getByTestId('detail-dim')
      .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).backgroundColor),
  ).toBe('rgba(0, 0, 0, 0.85)');

  // (c) Along the row: the block stays where it is, the hero stays faded.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Staffel 2/ })).toBeFocused();
  expect(Math.abs((await seasonsHead.boundingBox())!.y - 54)).toBeLessThanOrEqual(2);
  expect(await opacity('.detail-text')).toBe('0');

  // (d) Up to the action pills: the hero text is back and the page is at its origin.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await expect.poll(() => opacity('.detail-text')).toBe('1');
  await expect.poll(pageOffset).toBe(0);
});

test('detail page: spoiler protection blurs an unwatched episode without requesting its still, a watched one shows it', async ({
  page,
}) => {
  const { seen } = await openSeriesDetail(page, false, 1, undefined, true);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();

  const first = page.getByRole('button', { name: /Episode 1.1/ });
  const second = page.getByRole('button', { name: /Episode 1.2/ });
  // The unwatched episode: its decoded preview, the notice instead of the description.
  await expect(first.getByTestId('art-protected')).toBeVisible();
  await expect(first.getByTestId('episode-synopsis-hidden')).toHaveText(
    'Beschreibung ausgeblendet',
  );
  await expect(first.getByTestId('episode-synopsis')).toHaveCount(0);
  // The watched one shows its still and its description.
  await expect(second.locator('img[src$="/img/still-12.png"]')).toBeVisible();
  await expect(second.getByTestId('episode-synopsis')).toHaveText('Synopsis of 1.2.');
  // The server saw a request for the watched still and never one for the unwatched still.
  expect(seen.some((entry) => entry.path === '/img/still-12.png')).toBe(true);
  expect(seen.some((entry) => entry.path === '/img/still-11.png')).toBe(false);
});

test('detail page: the profile setting ui.title_art decides between the logo and the text title', async ({
  page,
}) => {
  // Off: the text title, and the logo image is never requested.
  const off = await openSeriesDetail(page, true, undefined, false);
  await expect(page.getByTestId('detail-title')).toBeVisible();
  await expect(page.getByTestId('detail-logo')).toHaveCount(0);
  expect(off.seen.some((entry) => entry.path === '/img/logo.png')).toBe(false);
  // The settings reads carried the profile and asked for the keys one by one.
  const read = off.seen.find((entry) => entry.path === '/api/v2/settings/values/effective');
  expect(read?.profileId).toBe('profile-1');
  expect(read?.search).toContain('keys=ui.title_art&keys=');

  // On: the logo, and no text title.
  await openSeriesDetail(page, true, undefined, true);
  await expect(page.getByTestId('detail-logo')).toBeVisible();
  await expect(page.getByTestId('detail-title')).toHaveCount(0);
});

test('detail page: a movie scrolls to the similar row, whose top meets the safe line, and the cast row fades', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ tall: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await expect(page.getByTestId('row-cast')).toBeVisible();
  await expect(page.getByTestId('row-similar')).toBeVisible();

  const top = async (testId: string) => (await page.getByTestId(testId).boundingBox())!.y;
  const opacity = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).opacity);

  // Down from the action pills to the cast row, then to the similar row.
  // The pills row (this file has subtitles only) sits between the buttons and the strip.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
  await expect.poll(async () => Math.abs((await top('row-cast')) - 54)).toBeLessThanOrEqual(2);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Similar 1/ })).toBeFocused();
  await expect.poll(async () => Math.abs((await top('row-similar')) - 54)).toBeLessThanOrEqual(2);
  await expect.poll(() => opacity('[data-zone="cast"]')).toBe('0');
  await expect.poll(() => opacity('.detail-text')).toBe('0');
  expect(await opacity('[data-zone="similar"]')).toBe('1');
});

test('detail page: going up animates the transform and never scrolls the clipping box natively', async ({
  page,
}) => {
  await openSeriesDetail(page, true);
  const seasonCard = page.getByRole('button', { name: /Staffel 1/ });
  await page.keyboard.press('ArrowDown');
  await expect(seasonCard).toBeFocused();
  await expect
    .poll(async () => Math.round((await page.getByTestId('seasons-head').boundingBox())!.y))
    .toBe(54);

  // Capture phase on the window, so the record is taken before the page's own scroll handler
  // resets the box. A sampler records the page transform on every frame.
  await page.evaluate(`
    window.__scrolls = [];
    window.__offsets = [];
    window.addEventListener('scroll', (e) => {
      if (e.target.classList && e.target.classList.contains('detail')) {
        window.__scrolls.push(e.target.scrollTop);
      }
    }, true);
    const pageEl = document.querySelector('.detail-page');
    const sample = () => {
      window.__offsets.push(new DOMMatrix(getComputedStyle(pageEl).transform).f);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  `);
  const start = await page
    .locator('.detail-page')
    .evaluate(
      (el) =>
        new el.ownerDocument.defaultView!.DOMMatrix(
          el.ownerDocument.defaultView!.getComputedStyle(el).transform,
        ).f,
    );
  expect(start).toBeLessThan(-100);

  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await expect
    .poll(() =>
      page
        .locator('.detail-page')
        .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).transform),
    )
    .toMatch(/^matrix\(1, 0, 0, 1, 0, -?0\)$|^none$/);

  const scrolls = (await page.evaluate('window.__scrolls')) as number[];
  const offsets = (await page.evaluate('window.__offsets')) as number[];
  // The box was never scrolled (a native scroll would have fired an event with a non-zero top).
  expect(scrolls.filter((top) => top !== 0)).toEqual([]);
  // The transform passed through values between the start and the origin: it animated.
  expect(offsets.some((f) => f < -1 && f > start + 1)).toBe(true);
});

const pageOffset = (page: Page) =>
  page.locator('.detail-page').evaluate((el) => {
    const w = el.ownerDocument.defaultView!;
    return new w.DOMMatrix(w.getComputedStyle(el).transform).f;
  });

async function openLongMovie(page: Page, options: FakeOptions) {
  const { origin } = await startFakeSilo({ longMovie: true, titleArt: true, ...options });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-logo')).toBeVisible();
  await expect(page.getByTestId('pill-subtitles')).toBeVisible();
  await expect(page.getByTestId('detail-primary')).toBeFocused();
}

/** The lines the synopsis draws and needs, and the bottom of the pills row in the window. */
async function heroFit(page: Page) {
  const synopsis = await page.getByTestId('detail-synopsis').evaluate((el) => {
    const lineHeight = parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).lineHeight);
    return {
      lines: Math.round(el.clientHeight / lineHeight),
      contentLines: Math.round(el.scrollHeight / lineHeight),
    };
  });
  const pills = (await page.locator('.detail-pills').boundingBox())!;
  return { ...synopsis, pillsBottom: pills.y + pills.height };
}

test('detail page: a long movie hero gives its synopsis lines up so the pills end in the safe area, and More opens the rest', async ({
  page,
}) => {
  await openLongMovie(page, {});
  // Many lines of text, six at the most on a movie: fewer are drawn, and the pills end above the
  // 5 % bottom safe line (1080 - 54 = 1026) with the page at its origin.
  const fit = await heroFit(page);
  expect(fit.contentLines).toBeGreaterThanOrEqual(9);
  expect(fit.lines).toBeGreaterThanOrEqual(2);
  expect(fit.lines).toBeLessThan(6);
  expect(fit.pillsBottom).toBeLessThanOrEqual(1026);
  await expect(page.getByRole('button', { name: 'Mehr' })).toBeVisible();
  expect(await pageOffset(page)).toBe(0);

  // Down to the pills and Up again do not move the page.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-audio')).toBeFocused();
  await page.waitForTimeout(500);
  expect(await pageOffset(page)).toBe(0);
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await page.waitForTimeout(500);
  expect(await pageOffset(page)).toBe(0);

  // What the lines cut is one OK away: Up to Mehr, and the dialog has the whole text.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Mehr' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('synopsis-full')).toContainText('THE END');
});

test('detail page: a long movie hero in a short window keeps two synopsis lines and scrolls the pills in, and back', async ({
  page,
}) => {
  // The pills no longer wrap at the hero's full width, so the window is short: even two synopsis
  // lines (the least) leave the hero ending below the bottom safe line (800 - 54 = 746).
  await page.setViewportSize({ width: 1920, height: 800 });
  await openLongMovie(page, { pills: true });
  const fit = await heroFit(page);
  expect(fit.lines).toBe(2);
  expect(fit.pillsBottom).toBeGreaterThan(746);
  expect(await pageOffset(page)).toBe(0);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-version')).toBeFocused();
  await expect.poll(async () => (await heroFit(page)).pillsBottom).toBeLessThanOrEqual(746);
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await expect.poll(async () => (await heroFit(page)).pillsBottom).toBeGreaterThan(746);
});

test('detail page: a movie with a short synopsis shows all of it and no More', async ({ page }) => {
  const { origin } = await startFakeSilo({ pills: true, titleArt: true });
  await openSecondTitle(page, origin);
  await expect(page.getByTestId('detail-synopsis')).toHaveText(
    'The second title, half way through.',
  );
  await expect(page.getByRole('button', { name: 'Mehr' })).toHaveCount(0);
  const synopsis = (await page.getByTestId('detail-synopsis').boundingBox())!;
  expect(Math.round(synopsis.height)).toBe(36);
});
