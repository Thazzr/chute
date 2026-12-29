import { expect, test } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import { openHome, pressUntilFocused } from './support.ts';

test.afterAll(stopFakeServers);

test('rows do not wait for the home capabilities: Home and the Series tab show their rows while that request never answers', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    seriesLibrary: true,
    homeCapabilitiesNeverAnswer: true,
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 5000 });
  expect(seen.some((e) => e.path === '/api/v2/home/capabilities')).toBe(true);
  const sections = seen.find((e) => e.path === '/api/v2/home/sections');
  expect(sections?.search ?? '').not.toContain('item_limit');

  // Movies tab: its Recommended row shows although the capabilities are still pending.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich'], {
    timeout: 5000,
  });

  // Series tab: no skeleton is left waiting (the fake series library has no sections to show).
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-series')).toBeVisible();
  await expect(page.getByTestId('row-skeleton')).toHaveCount(0, { timeout: 5000 });
});

test('Home: the featured carousel turns every 8 s, stands still on its buttons, is paged from the indicator, and the hero shows the focused card in the rows, keyboard only', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { origin } = await startFakeSilo({ featured: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const carousel = page.getByTestId('hero-carousel');
  const slideNumber = page.getByTestId('hero-slide-number');
  await expect(carousel).toBeVisible({ timeout: 10_000 });

  // The featured section is the carousel, not a row; no kicker, the title as text, "01 -- 03".
  await expect(page.getByTestId('row-title')).toHaveText(['Weiterschauen', 'Kürzlich hinzugefügt']);
  await expect(slideNumber).toHaveText('01');
  await expect(page.getByTestId('hero-slide-count')).toHaveText('03');
  await expect(page.getByTestId('hero-title')).toHaveText('First Title');
  await expect(page.getByTestId('hero-synopsis')).toHaveText('First Title is on the carousel.');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mehr Infos' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Diashow pausieren' })).toBeVisible();

  // The hero is 65 % of the window (702 px at 1080 p) below the top bar's 141 px, and it reaches the
  // top edge behind the bar, so it is 843 px high. The first row shows its title below it, inside
  // the safe area.
  const hero = await page.getByTestId('hero').boundingBox();
  expect(hero!.y).toBe(0);
  expect(hero!.height).toBe(843);
  const rowTitle = await page.getByTestId('row-title').first().boundingBox();
  expect(rowTitle!.y).toBeGreaterThanOrEqual(hero!.y + hero!.height - 1);
  expect(rowTitle!.y + rowTitle!.height).toBeLessThanOrEqual(1080 - 54);

  // Left alone, the carousel turns after 8 s.
  await expect(slideNumber).toHaveText('02', { timeout: 14_000 });
  await expect(page.getByTestId('hero-title')).toHaveText('Second Title');

  // Down from the tab bar lands on "Abspielen"; on the buttons the carousel stands still.
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await page.waitForTimeout(9000);
  await expect(slideNumber).toHaveText('02');

  // Right twice reaches the indicator; Right there pages to the next slide.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Mehr Infos' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Diashow pausieren' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(slideNumber).toHaveText('03');

  // Down enters the first row; the hero shows the focused card and the carousel is out of sight.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();
  await expect(carousel).toHaveCSS('opacity', '0');
  // Out of sight it also paints and animates nothing: no slide pictures, no running rail, so it
  // keeps no compositor layer (the card over it would need one too).
  await expect(page.getByTestId('hero-slide').first()).toHaveCSS('visibility', 'hidden');
  await expect(page.getByTestId('hero-rail-fill')).toHaveCSS('animation-name', 'none');
  await expect(page.getByTestId('hero-card').getByTestId('hero-title')).toHaveText('Second Title');

  // Up returns to the indicator it left, and the carousel to the slide it showed.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Diashow pausieren' })).toBeFocused();
  await expect(carousel).toHaveCSS('opacity', '1');
  await expect(page.getByTestId('hero-slide').first()).toHaveCSS('visibility', 'visible');
  await expect(page.getByTestId('hero-rail-fill')).toHaveCSS('animation-name', 'hero-rail');
  await expect(slideNumber).toHaveText('03');
  await expect(page.getByTestId('hero-title')).toHaveText('Third Title');

  // OK on the indicator pauses; its name follows.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Diashow abspielen' })).toBeFocused();
});

test("Home: the carousel's picture is as bright as the web's, only the left third and the bottom are shaded", async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ featured: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('hero-carousel')).toBeVisible({ timeout: 10_000 });
  const brightnessAt = async (x: number, y: number) => {
    const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
    return page.evaluate(
      `(async () => {
        const img = new Image();
        img.src = 'data:image/png;base64,${png.toString('base64')}';
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        const context = canvas.getContext('2d');
        context.drawImage(img, 0, 0);
        const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
        return (r + g + b) / 3;
      })()`,
    ) as Promise<number>;
  };
  // The right half, above the copy and below the top bar's gradient (240 px): the picture (200) at
  // 90 % brightness is 180; at least 85 % of it. The hero reaches the top edge, so the bottom fade
  // starts 141 px lower than it did under a band.
  await expect.poll(() => brightnessAt(1300, 300), { timeout: 10_000 }).toBeGreaterThanOrEqual(170);
  // The left third under the text is shaded.
  expect(await brightnessAt(100, 400)).toBeLessThan(100);
});

test('Home rows like the web: wide Continue Watching cards with three lines, the hero repeating them, posters with the year line and Explore all, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ rewatch: true, series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ }).first()).toBeVisible({
    timeout: 10_000,
  });

  const sizeOf = (card: ReturnType<typeof page.locator>) =>
    card.evaluate((el) => ({
      width: el.clientWidth,
      art: el.querySelector('.card-art')!.clientHeight,
    }));

  // Down into Continue Watching, then Right to the episode: a 315x177 card with its three lines.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const episode = page.locator('.card-landscape:focus');
  await expect(episode).toBeFocused();
  expect(await sizeOf(episode)).toEqual({ width: 315, art: 177 });
  await expect(episode.getByTestId('card-title')).toHaveText('A Show');
  await expect(episode.getByTestId('card-episode')).toHaveText('Staffel 1 Folge 9 • Episode 1.9');
  await expect(episode.getByTestId('card-status')).toHaveText('Noch 35 Min.');
  // The hero repeats the lines once the focus has rested.
  await expect(page.getByTestId('hero-title')).toHaveText('A Show');
  await expect(page.getByTestId('hero-episode')).toHaveText('Staffel 1 Folge 9 • Episode 1.9');
  await expect(page.getByTestId('hero-status')).toHaveText('Noch 35 Min.');
  // The cards stand 335 px apart (315 + the web's 20 px gap).
  const lefts = await page
    .getByTestId('row-continue_watching')
    .locator('.row-slot')
    .evaluateAll((slots) => slots.map((slot) => slot.getBoundingClientRect().left));
  expect(lefts[1]! - lefts[0]!).toBe(335);

  // Down into Recently Added: 185x278 posters with the title and the year line; the hero follows
  // and drops the lines of the wide card.
  await page.keyboard.press('ArrowDown');
  const poster = page.locator('.card-poster:focus');
  await expect(poster).toBeFocused();
  expect(await sizeOf(poster)).toEqual({ width: 185, art: 278 });
  await expect(poster.getByTestId('card-title')).toBeVisible();
  await expect(poster.getByTestId('card-sub')).toHaveText(/^\d{4}( Serie)?$/);
  await expect(page.getByTestId('hero-title')).toHaveText(
    await poster.getByTestId('card-title').innerText(),
  );
  await expect(page.getByTestId('hero-episode')).toHaveCount(0);
  await expect(page.getByTestId('hero-status')).toHaveCount(0);

  // The row ends with the "Alle entdecken" card.
  // The series, the first and the third title come first.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Alle entdecken/ })).toBeFocused();
});

test("Home: the focused wide card's hero shows the card's small picture and lays the full-HD one of the item read over it", async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ heroArt: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();

  const small = page.getByTestId('hero-backdrop');
  const large = page.getByTestId('hero-backdrop-full');
  await expect(small).toHaveAttribute('src', /\/img\/bd-card\.svg$/);
  await expect(large).toHaveAttribute('src', /\/img\/bd-bright\.svg$/);
  // It has loaded and is drawn: opaque, over the small picture, in the same box.
  await expect(large).toHaveAttribute('data-loaded', 'true');
  await expect(large).toHaveCSS('opacity', '1');
  const boxes = await Promise.all([small.boundingBox(), large.boundingBox()]);
  expect(boxes[1]).toEqual(boxes[0]);
  expect(boxes[0]!.width).toBeGreaterThan(1000);

  // The row asks for the 300 px backdrop; the item read for the hero's full-HD one.
  const sections = seen.find((e) => e.path === '/api/v2/home/sections');
  expect(sections?.search).toContain('backdrop_width=300');
  const read = seen.find((e) => e.path === '/api/v2/catalog/items/m2');
  expect(read?.search).toContain('backdrop_width=1920');
});

test('rows mode keeps the focused row inside the safe area: its last caption line ends at or above 1026 px, wide and poster rows on Home, a poster row on Movies', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ rewatch: true, series: true, featured: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('hero-carousel')).toBeVisible({ timeout: 10_000 });
  // Where the focused card's caption ends, once the rows have settled under the focus.
  const captionEnd = async () => {
    await page.waitForTimeout(600);
    return page
      .locator('.card:focus .card-caption')
      .evaluate((el) => el.getBoundingClientRect().bottom);
  };

  // Down past the carousel's buttons into Continue Watching (wide), then into Recently Added.
  for (let i = 0; i < 2; i += 1) await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-landscape:focus')).toBeFocused();
  expect(await captionEnd()).toBeLessThanOrEqual(1026);
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-poster:focus')).toBeFocused();
  expect(await captionEnd()).toBeLessThanOrEqual(1026);

  // Movies: the Recommended view's first row.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('hero-slide-number')).toHaveText('01');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-poster:focus')).toBeFocused();
  expect(await captionEnd()).toBeLessThanOrEqual(1026);
});

test('Home: a row of a type the recipes mark does not repeat a card the row above shows, and the keys still walk the rows', async ({
  page,
}) => {
  await openHome(page, { avoidDuplicates: ['recently_added'] });
  const above = page.getByTestId('row-continue_watching');
  const below = page.getByTestId('row-recently_added');
  await expect(above.getByRole('button', { name: /Second Title/ })).toBeVisible();
  await expect(below.getByRole('button', { name: /First Title/ })).toBeVisible();
  await expect(below.getByRole('button', { name: /Second Title/ })).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(above.getByRole('button', { name: /Second Title/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(below.getByRole('button', { name: /First Title/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(below.getByRole('button', { name: /Third Title/ })).toBeFocused();
});

test("a row of collections on Home and in a library: OK opens the library's own and a personal one, and Back lands on the card, keyboard only", async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ seriesLibrary: true, collectionRow: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('row-title')).toHaveText(
    ['Weiterschauen', 'Kürzlich hinzugefügt', 'Shelf'],
    { timeout: 10_000 },
  );
  await expect(page.getByTestId('hero-carousel')).toHaveCount(0);

  const saga = page.getByRole('button', { name: 'Space Saga, 1 Titel' });
  const rainy = page.getByRole('button', { name: 'Rainy Days, 2 Titel, Benutzersammlung' });
  const title = page.getByTestId('collection-title');
  await pressUntilFocused(page, 'ArrowDown', saga);
  await expect(page.getByTestId('hero-title')).toHaveText('Space Saga');
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('Space Saga');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(saga).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(rainy).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('Rainy Days');
  await expect(page.getByRole('button', { name: /First Title/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(rainy).toBeFocused();

  // The Series tab: the library's Recommended view holds the row alone, and no hero.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await pressUntilFocused(
    page,
    'ArrowRight',
    page.getByRole('button', { name: 'Serien', exact: true }),
  );
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-series')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Shelf']);
  await expect(page.getByTestId('hero')).toHaveCount(0);
  await pressUntilFocused(page, 'ArrowDown', saga);
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('Space Saga');
  await page.keyboard.press('Escape');
  await expect(saga).toBeFocused();
});
