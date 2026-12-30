import { expect, test, type Page } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import { openSecondTitle, pressUntilFocused } from './support.ts';

test.afterAll(stopFakeServers);

test('detail page: Extras (one row per kind) play a local extra from its start and Trailer & mehr lists the YouTube videos; Back returns to the same card, keyboard only', async ({
  page,
}) => {
  const { origin, seen, stills } = await startFakeSilo({ extras: true }, page);
  const requested: string[] = [];
  page.on('request', (request) => requested.push(request.url()));
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');

  // "Extras": the local extras, one row per kind in the server's order (a caption, else the kind).
  const extras = page.getByTestId('detail-extras');
  await expect(extras.getByRole('heading', { name: 'Extras', exact: true })).toBeVisible();
  await expect(extras.locator('.row-title')).toHaveText(['Trailer', 'Featurettes']);
  await expect(extras.getByTestId('extra-title')).toHaveText(['Official Trailer', 'Featurette']);
  await expect(extras.getByTestId('extra-runtime')).toHaveText(['2:05', '10:00']);
  // "Trailer & mehr": the YouTube video, its kind and the Official badge.
  const trailers = page.getByTestId('row-trailers');
  await expect(trailers.getByRole('heading', { name: 'Trailer & mehr' })).toBeVisible();
  await expect(trailers.getByTestId('extra-title')).toHaveText(['The Teaser']);
  await expect(trailers.getByTestId('extra-kind')).toHaveText(['Teaser']);
  await expect(trailers.getByTestId('extra-official')).toHaveText(['Offiziell']);

  // Down from Play through the three rows and back; OK on the first card plays the extra.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Official Trailer/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Featurette/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /The Teaser/ })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: /Official Trailer/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  // The playback is the extra's own, from the beginning (no resume prompt, position 0).
  await expect.poll(() => seen.some((e) => e.path === '/api/v2/playback/start')).toBe(true);
  expect(seen.some((e) => e.path === '/api/v2/watch/local-x1')).toBe(true);
  const start = JSON.parse(seen.find((e) => e.path === '/api/v2/playback/start')!.body) as {
    file_id: string;
    start_position: number;
  };
  expect(start.file_id).toBe('file-local-x1');
  expect(start.start_position).toBe(0);

  // Back: the detail page with the same extra focused.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await expect(page.getByRole('button', { name: /Official Trailer/ })).toBeFocused();
  // Of YouTube and Google only the still of the listed video was requested (again when the page
  // came back, if at all), each time with nothing of ours.
  const outside = requested.filter((url) =>
    /youtube|youtu\.be|ytimg|google|gstatic|ggpht/i.test(url),
  );
  expect([...new Set(outside)]).toEqual(['https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg']);
  expect(new Set(stills.map((still) => still.url))).toEqual(new Set(outside));
  for (const still of stills) {
    expect(still.method).toBe('GET');
    // A header the browser always sends: the record is real, so what it lacks was not sent.
    expect(still.headers['user-agent']).toBeTruthy();
    expect(
      Object.keys(still.headers).filter((name) =>
        /^(authorization|referer|cookie|x-silo-.*|x-profile-.*)$/.test(name),
      ),
    ).toEqual([]);
  }
});

test('the fake Silo refuses to list YouTube videos without the page whose requests it has to answer', async () => {
  for (const options of [{ extras: true }, { moreVideos: true }]) {
    await expect(startFakeSilo(options)).rejects.toThrow(
      "pass the test's page, startFakeSilo(options, page)",
    );
  }
});

/** Walks from the title's Play button down to the first card of "Trailer & mehr". */
async function walkToTrailers(page: Page) {
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Official Trailer/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Featurette/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /The Teaser/ })).toBeFocused();
}

/** The picture of each trailer card once it is loaded: what it is, and how it sits in its art. */
const trailerPictures = (page: Page) =>
  page
    .getByTestId('row-trailers')
    .locator('.card-art img')
    .evaluateAll((images) =>
      images.map((img) => {
        const picture = img as unknown as {
          currentSrc: string;
          complete: boolean;
          naturalWidth: number;
          naturalHeight: number;
        };
        const own = img.getBoundingClientRect();
        const art = img.closest('.card-art')!.getBoundingClientRect();
        return {
          src: picture.currentSrc,
          natural: picture.complete ? [picture.naturalWidth, picture.naturalHeight] : null,
          offset: Math.max(
            Math.abs(own.left - art.left),
            Math.abs(own.top - art.top),
            Math.abs(own.right - art.right),
            Math.abs(own.bottom - art.bottom),
          ),
          fit: img.ownerDocument.defaultView!.getComputedStyle(img).objectFit,
        };
      }),
    );

test("detail page: each trailer card fills its art with its video's own still, and with the title's backdrop when YouTube has none, keyboard only", async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ extras: true, moreVideos: true, heroArt: true }, page);
  await openSecondTitle(page, origin);
  const trailers = page.getByTestId('row-trailers');
  await expect(trailers.getByTestId('extra-title')).toHaveText([
    'The Teaser',
    'The Clip',
    'The Lost One',
  ]);
  await walkToTrailers(page);
  await expect
    .poll(async () => (await trailerPictures(page)).map(({ src, natural }) => ({ src, natural })))
    .toEqual([
      { src: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg', natural: [480, 360] },
      { src: 'https://i.ytimg.com/vi/e2eStill-02/hqdefault.jpg', natural: [480, 360] },
      { src: `${origin}/img/bd-bright.svg`, natural: [1920, 1080] },
    ]);
  for (const picture of await trailerPictures(page)) {
    expect(picture.fit).toBe('cover');
  }
  // The focused card is scaled while its transition runs, its picture and its art alike.
  await expect
    .poll(async () => Math.max(...(await trailerPictures(page)).map(({ offset }) => offset)))
    .toBeLessThanOrEqual(1);
});

test("detail page: with YouTube's picture host unreachable every trailer card shows the backdrop, and OK still hands the video to YouTube, keyboard only", async ({
  page,
}) => {
  // The browser build opens the video in a new tab; the test only records it.
  await page.addInitScript(
    'window.opened = []; window.open = (...args) => { window.opened.push(args); return null; };',
  );
  const { origin, stills } = await startFakeSilo(
    { extras: true, moreVideos: true, heroArt: true, stillsUnreachable: true },
    page,
  );
  await openSecondTitle(page, origin);
  const backdrop = { src: `${origin}/img/bd-bright.svg`, natural: [1920, 1080] };
  await expect
    .poll(async () => (await trailerPictures(page)).map(({ src, natural }) => ({ src, natural })))
    .toEqual([backdrop, backdrop, backdrop]);
  // Each still was asked for once: a failure is not retried.
  expect(stills.map((still) => still.url).sort()).toEqual([
    'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
    'https://i.ytimg.com/vi/e2eGone--03/hqdefault.jpg',
    'https://i.ytimg.com/vi/e2eStill-02/hqdefault.jpg',
  ]);

  await walkToTrailers(page);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /The Clip/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect
    .poll(() => page.evaluate('window.opened'))
    .toEqual([['https://www.youtube.com/watch?v=e2eStill-02', '_blank', 'noopener']]);
  expect(stills).toHaveLength(3);
});

test('detail page: Cast & Crew leads with the director, a rotated label stands before the writers and the cast, and Back returns to the writer, keyboard only', async ({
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

  const strip = page.getByTestId('row-cast');
  await expect(strip.getByRole('heading', { name: 'Besetzung & Crew' })).toBeVisible();
  await expect(strip.getByTestId('card-title')).toHaveText([
    'Dana Director',
    'Wen Writer',
    'Ann Actor',
    'Bo Actor',
    'Cy Actor',
    'Di Actor',
  ]);
  await expect(strip.getByTestId('card-sub')).toHaveText([
    'Regie',
    'Drehbuch',
    'Role 0',
    'Role 1',
    'Role 2',
    'Role 3',
  ]);
  // The labels stand in the gap before the writers and before the cast, rotated, 20 px or more.
  const dividers = strip.getByTestId('credit-divider');
  await expect(dividers).toHaveCount(2);
  await expect(dividers.locator('.credit-divider-label')).toHaveText(['Drehbuch', 'Besetzung']);
  const label = dividers.locator('.credit-divider-label').first();
  expect(
    await label.evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).writingMode),
  ).toBe('vertical-rl');
  expect(
    await label.evaluate((el) =>
      parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).fontSize),
    ),
  ).toBeGreaterThanOrEqual(20);
  const writer = (await page.getByRole('button', { name: /Wen Writer/ }).boundingBox())!;
  const director = (await page.getByRole('button', { name: /Dana Director/ }).boundingBox())!;
  const gap = (await label.boundingBox())!;
  expect(gap.x).toBeGreaterThan(director.x + director.width);
  expect(gap.x + gap.width).toBeLessThan(writer.x);

  // Down to the director, Right across the "Drehbuch" label to the writer, OK opens the page.
  // The pills row (this file has subtitles only) sits between the buttons and the strip.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Wen Writer/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('person-name')).toHaveText('Wen Writer');

  // Back: the detail page with the same card focused.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await expect(page.getByRole('button', { name: /Wen Writer/ })).toBeFocused();
});

/** A fake film's cast with `extra` more actors, so the "Cast & Crew" strip is wider than the screen. */
async function openWithLongCredits(page: Page, extra: number) {
  await page.route('**/api/v2/catalog/items/m2*', async (route) => {
    const response = await route.fetch();
    const item = await response.json();
    for (let i = 0; i < extra; i += 1) {
      item.cast.push({ person_id: `x${i}`, name: `Extra ${i}`, character: '', order: 10 + i });
    }
    await route.fulfill({ response, json: item });
  });
  const { origin } = await startFakeSilo({ tall: true });
  await openSecondTitle(page, origin);
}

test('detail page: a group marker of the Cast & Crew strip has room, and the focus stays inside the row, keyboard only', async ({
  page,
}) => {
  await openWithLongCredits(page, 12);
  const strip = page.getByTestId('row-cast');
  const dividers = strip.getByTestId('credit-divider');
  await expect(dividers).toHaveCount(2);
  // The marker spans the 120 px between the previous card's right edge and its own card; the
  // label starts 40 px in and is 24 px wide, the hairline stands 80 px in.
  const slots = strip.locator('.row-slot');
  for (const index of [0, 1]) {
    const divider = dividers.nth(index);
    const dividerBox = (await divider.boundingBox())!;
    const label = (await divider.locator('.credit-divider-label').boundingBox())!;
    const own = (await divider.locator('xpath=..').boundingBox())!;
    expect(dividerBox.width).toBeCloseTo(120, 1);
    expect(label.x - dividerBox.x).toBeCloseTo(40, 1);
    expect(label.width).toBeCloseTo(24, 1);
    expect(own.x - dividerBox.x).toBeCloseTo(120, 1);
    const hairline = await divider.evaluate((el) => {
      const style = el.ownerDocument.defaultView!.getComputedStyle(el, '::after');
      return [style.left, style.width];
    });
    expect(hairline).toEqual(['80px', '1px']);
  }
  // The previous card's right edge is the marker's left edge: 185 px art, then 120 px.
  const first = (await slots.nth(0).boundingBox())!;
  const second = (await slots.nth(1).boundingBox())!;
  expect(second.x - (first.x + first.width)).toBeCloseTo(120, 1);

  // The strip's limits are the detail inset (100 px) and the width the row guarantees at its
  // usual count: 8 cards of the 225 px step less the last gap, 100 + 8 * 225 - 40 = 1860 px.
  const LEFT_LIMIT = 100;
  const RIGHT_LIMIT = 100 + 8 * 225 - 40;
  const focusedSlot = async () => {
    const box = await page
      .locator(':focus')
      .locator('xpath=ancestor::*[contains(@class,"row-slot")]')
      .boundingBox();
    return { left: box!.x, right: box!.x + box!.width };
  };
  await page.getByRole('button', { name: /Dana Director/ }).focus();
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
  let steps = 0;
  while (steps < 40) {
    const before = await page.locator(':focus').innerText();
    steps += 1;
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(150);
    const box = await focusedSlot();
    expect(box.left).toBeGreaterThanOrEqual(LEFT_LIMIT - 1);
    expect(box.right).toBeLessThanOrEqual(RIGHT_LIMIT + 1);
    // The last card has no right neighbour: the focus stayed.
    if ((await page.locator(':focus').innerText()) === before) break;
  }
  // The director, the writers and the strip's 12 cast cards: far more than fit the screen.
  expect(steps).toBeGreaterThan(12);
  for (let step = 1; step < steps; step += 1) await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
  await page.waitForTimeout(400);
  const back = (await slots.nth(0).boundingBox())!;
  expect(back.x).toBeCloseTo(100, 1);
});

test('detail page: a season shows Besetzung and a Crew row of person cards; a card opens the person page, and Back returns to the same card, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true, seasonCredits: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('A Show');
  // Down to the seasons row, OK on the first season opens its page.
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  await expect(page.getByTestId('row-seasons')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toContainText('Staffel 1');
  await expect(page.getByTestId('episode-grid')).toBeVisible();

  // Besetzung: the cast only. Crew: a row of person cards, one group per job; Screenplay is no
  // writer here.
  await expect(
    page.getByTestId('row-cast').getByRole('heading', { name: 'Besetzung' }),
  ).toBeVisible();
  await expect(page.getByTestId('row-cast').getByTestId('card-title')).toHaveText([
    'Ann Actor',
    'Bo Actor',
  ]);
  const crew = page.getByTestId('row-crew');
  await expect(crew.getByRole('heading', { name: 'Crew', exact: true })).toBeVisible();
  await expect(crew.getByTestId('card-title')).toHaveText([
    'Dana Director',
    'Wen Writer',
    'Pia Producer',
    'Pat Producer',
  ]);
  await expect(crew.getByText('Sam Screen')).toHaveCount(0);
  await expect(crew.getByTestId('credit-divider')).toHaveText(['Drehbuch', 'Produktion']);

  // Down into the grid and past it to Besetzung, then to the first crew card.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Wen Writer/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Pia Producer/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Pat Producer/ })).toBeFocused();
  // OK opens the person page.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('person-name')).toHaveText(/./);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-breadcrumb')).toContainText('Staffel 1');
  await expect(page.getByRole('button', { name: /Pat Producer/ })).toBeFocused();
});

test('detail page: a mouse resting on a card the page scrolls under never takes the focus back while the arrow keys scroll the page between Besetzung and Crew', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true, seasonCredits: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('A Show');
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  // Down from Play has nothing to land on while the seasons' skeleton stands in: the row comes first.
  await expect(page.getByTestId('row-seasons')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('episode-grid')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();

  // The mouse rests on the second crew card and never moves again. Up scrolls the page to
  // Besetzung and slides the second cast card under the mouse; Down slides the crew card back.
  // The keys decide where the focus goes, and the pointer's old position is no hover.
  await page.waitForTimeout(800);
  const crewCard = (await page.getByRole('button', { name: /Wen Writer/ }).boundingBox())!;
  await page.mouse.move(crewCard.x + crewCard.width / 2, crewCard.y + crewCard.height / 2);
  await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 4; i += 1) {
    await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
    await page.waitForTimeout(500);
    await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
    await page.waitForTimeout(500);
  }
});

test('detail page: Down from the last row of a scrolling episode grid lands on Besetzung, Up from it on the grid card it left', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true, seasonCredits: true, episodeCount: 12 });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  await expect(page.getByTestId('row-seasons')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('episode-grid')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Erste Folge abspielen' })).toBeFocused();

  // Down into the grid and through its three rows (the grid scrolls inside its viewport).
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1\.1(?!\d)/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1\.6(?!\d)/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1\.11(?!\d)/ })).toBeFocused();
  // Down again: the next block is Besetzung, not the Crew row.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
  // Up: the grid, on the card it was left from, not the Play button.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: /Episode 1\.11(?!\d)/ })).toBeFocused();
});

test('detail page: a series scrolls to Extras and Trailer & mehr between its seasons and its cast', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true, extras: true, tall: true }, page);
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  const top = async (selector: string) => (await page.locator(selector).first().boundingBox())!.y;
  await expect(page.getByTestId('row-seasons')).toBeVisible();
  // Down: the seasons, then the first row of extras.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Official Trailer/ })).toBeFocused();
  await expect
    .poll(async () => Math.abs((await top('[data-testid="detail-extras"]')) - 54))
    .toBeLessThanOrEqual(2);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /The Teaser/ })).toBeFocused();
  await expect
    .poll(async () => Math.abs((await top('[data-testid="row-trailers"]')) - 54))
    .toBeLessThanOrEqual(2);
  // The cast and crew of a series are one strip: its first card is the creator, the cast follows.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Vince Creator/ })).toBeFocused();
  await expect(page.getByTestId('row-cast').getByTestId('card-sub').first()).toHaveText('Idee');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
});

test('detail page: the marker of the film on screen sits at the foot of its poster and covers no badge, tick or text', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ boxSet: true, badges: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  const row = page.getByTestId('row-boxset');
  const current = row.getByRole('button', { name: /Second Title/ });
  const neighbour = row.getByRole('button', { name: /Saga One/ });
  await expect(current.locator('.badge-stack-top-left')).toBeVisible();
  await expect(neighbour.locator('.badge-stack-bottom-left')).toBeVisible();

  const rects = await current.evaluate((card) => {
    const box = (selector: string) => {
      const el = card.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    const pill = card.querySelector('.card-pill')!;
    const picture = card.querySelector('.art')!;
    const ring = card.querySelector('.card-current-ring')!;
    const style = (el: typeof ring) => card.ownerDocument.defaultView!.getComputedStyle(el);
    return {
      art: box('.card-art'),
      ring: box('.card-current-ring'),
      pill: box('.card-pill'),
      tick: box('.watch-status'),
      topLeft: box('.badge-stack-top-left'),
      bottomLeft: box('.badge-stack-bottom-left'),
      bottomRight: box('.badge-stack-bottom-right'),
      pillOverflow: pill.scrollWidth - pill.clientWidth,
      shadow: style(ring).boxShadow,
      ringZ: style(ring).zIndex,
      pictureZ: style(picture).zIndex,
      ringAfterPicture:
        (picture.compareDocumentPosition(ring) & picture.DOCUMENT_POSITION_FOLLOWING) !== 0,
      ringRadius: style(ring).borderTopLeftRadius,
      pictureRadius: style(picture).borderTopLeftRadius,
    };
  });
  const art = rects.art!;
  const pill = rects.pill!;
  const touches = (a: typeof art, b: typeof art) =>
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  expect(Math.abs((pill.left + pill.right) / 2 - (art.left + art.right) / 2)).toBeLessThanOrEqual(
    1,
  );
  expect(Math.abs(art.bottom - pill.bottom - 10)).toBeLessThanOrEqual(1);
  expect(pill.left).toBeGreaterThanOrEqual(art.left);
  expect(pill.right).toBeLessThanOrEqual(art.right);
  expect(pill.top).toBeGreaterThanOrEqual(art.top);
  expect(touches(rects.tick!, pill)).toBe(false);
  expect(touches(rects.topLeft!, pill)).toBe(false);
  expect(rects.bottomLeft).toBeNull();
  expect(rects.bottomRight).toBeNull();
  expect(rects.pillOverflow).toBeLessThanOrEqual(0);
  expect(rects.shadow).toMatch(/^rgba\(255, 255, 255, 0\.8\) 0px 0px 0px 2px inset$/);
  // The ring covers the whole art, rounded like the picture.
  const ring = rects.ring!;
  for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
    expect(Math.abs(ring[edge] - art[edge]), `ring, ${edge} edge`).toBeLessThanOrEqual(1);
  }
  expect(rects.ringRadius).not.toBe('0px');
  expect(rects.ringRadius).toBe(rects.pictureRadius);
  // It paints over the picture: at an equal z-index the later element is on top.
  expect(rects.ringZ).toMatch(/^\d+$/);
  expect(Number(rects.ringZ)).toBeGreaterThanOrEqual(Number(rects.pictureZ));
  expect(rects.ringAfterPicture).toBe(true);
  await expect(neighbour.locator('.card-current-ring')).toHaveCount(0);
  await expect(row.locator('.card-current-ring')).toHaveCount(1);
});

test('detail page: a movie in several collections shows a card for each; OK opens the collection, and Back lands on the card, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ alsoIn: 'several' });
  await openSecondTitle(page, origin);
  const row = page.getByTestId('row-also-in');
  await expect(row.getByRole('heading', { name: 'Auch enthalten in', exact: true })).toBeVisible();
  const saga = row.getByRole('button', { name: 'Space Saga, 1 Titel' });
  const rainy = row.getByRole('button', { name: 'Rainy Days, 2 Titel, Benutzersammlung' });
  const title = page.getByTestId('collection-title');
  await pressUntilFocused(page, 'ArrowDown', saga);
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('Space Saga');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(saga).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(rainy).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('Rainy Days');
  await page.keyboard.press('Escape');
  await expect(rainy).toBeFocused();
});

test('detail page: a movie in one collection shows its other titles; a title opens its page, Explore all the collection, and Back lands on the card, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ alsoIn: 'one' });
  await openSecondTitle(page, origin);
  const row = page.getByTestId('row-also-in');
  await expect(row.getByRole('heading', { name: 'Space Saga', exact: true })).toBeVisible();
  await expect(row.getByTestId('card-title')).toHaveText(['Saga One', 'Saga Three']);
  const third = row.getByRole('button', { name: /Saga Three/ });
  const explore = row.getByRole('button', { name: 'Alle entdecken: Space Saga' });
  await pressUntilFocused(page, 'ArrowDown', row.getByRole('button', { name: /Saga One/ }));
  await page.keyboard.press('ArrowRight');
  await expect(third).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Saga Three');
  await page.keyboard.press('Escape');
  await expect(third).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(explore).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('collection-title')).toHaveText('Space Saga');
  await page.keyboard.press('Escape');
  await expect(explore).toBeFocused();
});

test('detail page: a movie in no collection has no such row', async ({ page }) => {
  const { origin, seen } = await startFakeSilo({ boxSet: true });
  await openSecondTitle(page, origin);
  await expect(page.getByTestId('row-boxset')).toBeVisible();
  await expect
    .poll(() => seen.some(({ path }) => path === '/api/v2/catalog/items/m2/collections'))
    .toBe(true);
  await page.waitForTimeout(300);
  await expect(page.getByTestId('row-also-in')).toHaveCount(0);
});
