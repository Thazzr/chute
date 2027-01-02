import { expect, test, type Locator, type Page } from '@playwright/test';
import { openFromBar, openGroup, pickEntry } from '../bar.ts';
import { distIndexUrl } from '../paths.ts';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import {
  expectBarShown,
  openHome,
  openSecondTitle,
  openSettingsFromHome,
  pressUntilFocused,
  restPointerOnBar,
} from './support.ts';

test.afterAll(stopFakeServers);

/** Walks to a control that opens an overlay and returns it with the overlay's first focused entry. */
const OVERLAYS: Record<string, (page: Page) => Promise<{ opener: Locator; entry: Locator }>> = {
  'the More menu of a page': async (page) => {
    await openSecondTitle(page, (await startFakeSilo()).origin);
    await expect(page.getByTestId('detail-primary')).toBeFocused();
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight');
    return {
      opener: page.getByRole('button', { name: 'Weitere Aktionen' }),
      entry: page.getByTestId('more-menu').getByRole('button').first(),
    };
  },
  'the avatar menu': async (page) => {
    await openHome(page, {});
    for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
    return {
      opener: page.getByRole('button', { name: /Profilmenü für/ }),
      entry: page.getByRole('menuitem', { name: 'Profil wechseln' }),
    };
  },
  'the sort list': async (page) => {
    await openHome(page, {});
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('browse')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    return {
      opener: page.getByRole('button', { name: 'Sortierung · Titel' }),
      entry: page.getByRole('menuitemradio', { name: /^Titel/ }),
    };
  },
  'a choice of the settings': async (page) => {
    await openSettingsFromHome(
      page,
      (await startFakeSilo({ rewatch: true, subtitles: true })).origin,
    );
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    return {
      opener: page.getByTestId('settings-bitrate'),
      entry: page.getByRole('radio', { name: 'Kein Limit' }),
    };
  },
};

for (const [name, walk] of Object.entries(OVERLAYS)) {
  test(`OK held on the control that opens it presses nothing in ${name}, and a new press does`, async ({
    page,
  }) => {
    const { opener, entry } = await walk(page);
    await expect(opener).toBeFocused();
    await page.keyboard.down('Enter');
    await expect(entry).toBeFocused();
    // Still down: every further `down` of the same key is a repeat, like the remote's.
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.down('Enter');
      await page.waitForTimeout(60);
      await expect(entry).toBeFocused();
    }
    await page.keyboard.up('Enter');
    await page.waitForTimeout(100);
    await expect(entry).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(entry).toHaveCount(0);
  });
}

test('Back on the server screen (the root) opens the exit popup; Cancel closes it', async ({
  page,
}) => {
  await page.goto(distIndexUrl);
  await expect(page.getByTestId('server-screen')).toBeVisible();
  await expect(page.getByLabel('Serveradresse')).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveText(/App beenden\?/);
  // Cancel has the focus first; the screen below no longer reacts to the pointer.
  await expect(page.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Beenden' })).toBeFocused();
  // The arrow keys cannot leave the popup.
  for (const key of ['ArrowRight', 'ArrowDown', 'ArrowUp']) {
    await page.keyboard.press(key);
    await expect(page.getByRole('button', { name: 'Beenden' })).toBeFocused();
  }
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
  for (const key of ['ArrowLeft', 'ArrowDown', 'ArrowUp']) {
    await page.keyboard.press(key);
    await expect(page.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
  }

  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // The focus is back on the input.
  await expect(page.getByLabel('Serveradresse')).toBeFocused();

  // Back closes the popup as well.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
});

test('the Magic Remote pointer moves the focus and clicks, and the keys continue from there', async ({
  page,
}) => {
  await page.goto(distIndexUrl);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.getByRole('button', { name: 'Verbinden' }).hover();
  await expect(page.getByRole('button', { name: 'Verbinden' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
});

test('the bundled Inter font loads under file://', async ({ page }) => {
  await page.goto(distIndexUrl);
  await expect(page.getByTestId('server-screen')).toBeVisible();
  // A string, not a function: the e2e config has no DOM types.
  const result = (await page.evaluate(`(async () => {
    await document.fonts.ready;
    // Faces load on first use; ask for the four weights the design uses.
    await Promise.all(
      [400, 500, 600, 700].map((weight) => document.fonts.load(weight + ' 26px Inter', 'Aä')),
    );
    const loaded = Array.from(document.fonts)
      .filter((face) => face.family.replace(/["']/g, '') === 'Inter' && face.status === 'loaded')
      .map((face) => face.weight)
      .sort();
    return {
      check: document.fonts.check('600 26px Inter'),
      loaded,
      heading: getComputedStyle(document.querySelector('h1')).fontFamily,
    };
  })()`)) as { check: boolean; loaded: string[]; heading: string };
  expect(result.check).toBe(true);
  expect(result.loaded).toEqual(['400', '500', '600', '700']);
  expect(result.heading).toContain('Inter');
});

// The Magic Remote wheel presses Up and Down (one step per 100 px, at most one per 120 ms). The
// pointer is wherever it is; the wheel works on the window, not on an element.
const WHEEL_GAP_MS = 200;

test('Magic Remote wheel: on Home it moves the focus between the rows, down and up', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({});
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  // Home's first row is in; a Down before that has no row to enter (the skeleton takes no focus).
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();

  await page.mouse.wheel(0, 100);
  await expect(page.getByRole('button', { name: /First Title/ })).toBeFocused();
  await page.waitForTimeout(WHEEL_GAP_MS);
  await page.mouse.wheel(0, -100);
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();
});

test('Magic Remote wheel: a long biography dialog scrolls its text', async ({ page }) => {
  const { origin } = await startFakeSilo({ tall: true, longBio: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  // The pills row (this file has subtitles only) sits between the buttons and the strip.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('person-name')).toHaveText('Ann Actor');
  await expect(page.getByRole('tab', { name: 'Alle', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Mehr' })).toBeFocused();
  await page.keyboard.press('Enter');
  const scroll = page.getByTestId('synopsis-scroll');
  await expect(scroll).toHaveAttribute('data-more-below', 'true');
  await expect(scroll).toHaveAttribute('data-more-above', 'false');

  await page.mouse.wheel(0, 100);
  await expect(scroll).toHaveAttribute('data-more-above', 'true');
  await page.waitForTimeout(WHEEL_GAP_MS);
  await page.mouse.wheel(0, -100);
  await expect(scroll).toHaveAttribute('data-more-above', 'false');
  // The focus stayed on Close; the wheel only moved the text.
  await expect(page.getByRole('button', { name: 'Schließen' })).toBeFocused();
});

test('Magic Remote wheel: in a long filter list it moves the focus and the list follows', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ seriesLibrary: true, genres: 40, rewatch: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  await expect(page.getByTestId('card-title').first()).toBeVisible();
  // Mediathek, Sammlungen, the sort button, the filter button.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  // The facets come from the server: until Genre is the focused row, OK would press whatever the
  // panel focused while it loaded (Done), not open Genre.
  await expect(page.getByRole('button', { name: /^Genre/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemcheckbox', { name: 'Action' })).toBeFocused();
  for (let i = 0; i < 41; i += 1) {
    await page.mouse.wheel(0, 100);
    await page.waitForTimeout(130);
  }
  const item = page.getByRole('menuitemcheckbox', { name: 'Genre 40', exact: true });
  await expect(item).toBeFocused();
  await expect
    .poll(async () => {
      const box = (await item.boundingBox())!;
      const list = (await page.locator('.lib-panel-list').boundingBox())!;
      return box.y >= list.y - 1 && box.y + box.height <= list.y + list.height + 1;
    })
    .toBe(true);
  expect(await page.locator('.lib-panel-list').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
});

test('Magic Remote wheel: on the settings screen in a small window nothing scrolls natively', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ rewatch: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();
  // Down to This TV, into its rows and down to the last one (the error log).
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  const last = page.getByTestId('settings-log');
  await pressUntilFocused(page, 'ArrowDown', last);
  await page.setViewportSize({ width: 1920, height: 620 });
  await expect(last).toBeFocused();
  await page.evaluate('window.scrollTo(0, 0)');
  // The error log is the last row: Down has nowhere to go, so the wheel must not fall back
  // to scrolling the page by itself.
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(WHEEL_GAP_MS);
  await page.mouse.wheel(0, 400);
  await expect(last).toBeFocused();
  expect(await page.evaluate<number>('window.scrollY')).toBe(0);
  expect(await page.evaluate<number>(`document.querySelector('.settings-pane').scrollTop`)).toBe(0);
});

// The Magic Remote pointer moves the focus and nothing else: a hovered card at the edge of the
// screen is focused where it sits, the page and the strip stay put, and only the next key scrolls
// (user decision 2026-11-09, TV test: the page ran away under a cursor near the edge).
const transformOf = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => (el as { style: { transform: string } }).style.transform);

test('the Magic Remote pointer focuses a half-visible card at the right edge of a row without scrolling the strip or the page', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ longRow: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  // Home's first row is in; a Down before that has no row to enter (the skeleton takes no focus).
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  const second = page.getByRole('button', { name: /Second Title/ });
  await expect(second).toBeFocused();
  const rows = '.home-rows-inner';
  expect(await transformOf(page, rows)).toBe('translateY(0px)');

  // The row's right edge: the card that starts on the screen and ends past it.
  const track = page.locator('[data-testid="row-continue_watching"] [data-testid="row-track"]');
  const before = await track.evaluate(
    (el) => (el as { style: { transform: string } }).style.transform,
  );
  const edgeKey = await page.evaluate(`(() => {
    const cards = Array.from(document.querySelectorAll('[data-testid="row-continue_watching"] [data-focus-key]'));
    const hit = cards.find((el) => {
      const r = el.getBoundingClientRect();
      return r.left < 1880 && r.right > 1920;
    });
    return hit ? hit.getAttribute('data-focus-key') : null;
  })()`);
  expect(edgeKey).not.toBeNull();
  const edge = page.locator(`[data-focus-key="${edgeKey}"]`);
  const box = (await edge.boundingBox())!;
  await page.mouse.move(Math.min(box.x + 60, 1910), box.y + box.height / 2);
  await expect(edge).toBeFocused();
  await page.waitForTimeout(700);
  expect(
    await track.evaluate((el) => (el as { style: { transform: string } }).style.transform),
  ).toBe(before);
  expect(await transformOf(page, rows)).toBe('translateY(0px)');

  // The next key moves on from the hovered card and shifts the strip as before.
  await page.keyboard.press('ArrowRight');
  await expect(edge).not.toBeFocused();
  await expect
    .poll(() => track.evaluate((el) => (el as { style: { transform: string } }).style.transform))
    .not.toBe(before);
});

test('the pointer turns a row of Home by a page: the keys go on from a card in view, and a focus in the row goes along', async ({
  page,
}) => {
  // Both rows are longer than the screen.
  await page.route('**/api/v2/home/sections*', async (route) => {
    const response = await route.fetch();
    const { sections } = (await response.json()) as { sections: { items: unknown[] }[] };
    sections[1]!.items = sections[0]!.items;
    await route.fulfill({ response, json: { sections } });
  });
  await openHome(page, { longRow: true });
  const row = page.getByTestId('row-continue_watching');
  // Five cards fit. The first is "Second Title", the others are "Extra 1" and so on.
  const extra = (n: number) => row.getByRole('button', { name: new RegExp(`Extra ${n}\\b`) });
  const place = async (n: number) => (await extra(n).boundingBox())!;
  const first = (await row.getByRole('button', { name: /Second Title/ }).boundingBox())!;

  // Nothing lies before the first card: no arrow there, and a click opens nothing, not even where the
  // arrow's place reaches over the card.
  await page.mouse.move(960, 500);
  await expect(row.getByTestId('page-back').locator('svg')).toBeHidden();
  await row.getByTestId('page-back').click({ position: { x: 82, y: 42 } });
  await row.getByTestId('page-on').click();
  await expect.poll(() => place(5)).toEqual(first);
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(extra(5)).toBeFocused();
  await expect(row.getByTestId('page-on')).toHaveCount(0);
  await page.waitForTimeout(500);
  const rest = await place(5);
  expect(rest.x).toBe(first.x);

  // Only the row under the pointer shows its arrows.
  const next = page.getByTestId('row-recently_added');
  const shown = '.row-arrow svg:visible';
  await next.getByTestId('row-title').hover();
  await expect(next.locator(shown)).toHaveCount(1);
  await expect(row.locator(shown)).toHaveCount(0);
  await row.getByTestId('page-on').click();
  await expect(row.locator(shown)).toHaveCount(2);
  await expect(next.locator(shown)).toHaveCount(0);
  await expect(extra(10)).toBeFocused();
  await expect.poll(() => place(10)).toEqual(rest);
  // They stand wholly on the screen and cover no whole card, but for 12 px of a grown first one.
  await page.waitForTimeout(500);
  const boxOf = async (at: Locator) => (await at.boundingBox())!;
  const back = await boxOf(row.getByTestId('page-back'));
  const art = await boxOf(extra(10).locator('.card-art'));
  const last = await place(14);
  const on = await boxOf(row.getByTestId('page-on'));
  expect([back.x, on.x + on.width]).toEqual([0, 1920]);
  expect(back.x + back.width).toBeLessThanOrEqual(art.x + 12);
  expect(on.x).toBeGreaterThanOrEqual(last.x + last.width + rest.x - art.x);
  expect(Math.abs(back.y + back.height / 2 - art.y - art.height / 2)).toBeLessThanOrEqual(1);
  await page.keyboard.press('ArrowRight');
  await expect(extra(11)).toBeFocused();
  await page.waitForTimeout(500);
  expect(await place(10)).toEqual(rest);
  // Beside the arrow the card opens its page, which the fake server does not have.
  await extra(10).click({ position: { x: 20, y: 40 } });
  await expect(page.getByText('Dieser Titel ist nicht verfügbar')).toBeVisible();
});

test('the Magic Remote pointer over the Movies tab does not lift Home back to its carousel; keys still move the rows', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ longRow: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  const second = page.getByRole('button', { name: /Second Title/ });
  await expect(second).toBeFocused();
  const stage = page.locator('.home-stage');
  await expect(stage).toHaveAttribute('data-rows', 'true');
  const stageTransform = () =>
    page.evaluate("getComputedStyle(document.querySelector('.home-stage')).transform");
  const rows = '.home-rows-inner';
  // Let the stage's own move settle before taking its position.
  await page.waitForTimeout(700);
  const lifted = await stageTransform();
  const rowsAt = await transformOf(page, rows);

  // The pointer over the Movies tab highlights it and moves nothing. The bar is away with the rows:
  // the pointer reaches it through the top edge.
  await page.mouse.move(960, 20);
  const tab = page.getByRole('button', { name: 'Filme', exact: true });
  await tab.hover();
  await expect(tab).toBeFocused();
  await page.waitForTimeout(700);
  await expect(stage).toHaveAttribute('data-rows', 'true');
  expect(await stageTransform()).toBe(lifted);
  expect(await transformOf(page, rows)).toBe(rowsAt);

  // Back over a card, then a key: the rows move by keys as before.
  await second.hover();
  await expect(second).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(second).not.toBeFocused();
  await expect(stage).toHaveAttribute('data-rows', 'true');
});

test('the Magic Remote pointer focuses a card of a lower block on the detail page without scrolling the page', async ({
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
  const top = async (testId: string) => (await page.getByTestId(testId).boundingBox())!.y;
  const castTop = await top('row-cast');

  // The cast row is on screen below the hero: the pointer focuses its card, the page stays.
  const card = (await page.getByRole('button', { name: /Ann Actor/ }).boundingBox())!;
  await page.mouse.move(card.x + card.width / 2, Math.min(card.y + card.height / 2, 1070));
  await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
  await page.waitForTimeout(700);
  expect(await top('row-cast')).toBe(castTop);

  // The next key scrolls: Down brings the similar row to the top safe-area line.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Similar 1/ })).toBeFocused();
  await expect.poll(async () => Math.abs((await top('row-similar')) - 54)).toBeLessThanOrEqual(2);
});

test('floating top bar on Home: no band, the hero behind it from the top edge, the bar leaves with the rows and returns with the carousel, keyboard only', async ({
  page,
}) => {
  await openHome(page, { featured: true });
  await restPointerOnBar(page);
  await expect(page.getByTestId('hero-carousel')).toBeVisible();
  const bar = page.getByTestId('topbar');
  const at = async (loc: ReturnType<Page['locator']>) => (await loc.boundingBox())!;

  // At rest: nothing of its own behind the tabs but a gradient (black 72 % at the top, 56 % under the text,
  // nothing at the foot) that belongs to the bar; the hero starts at the top edge of the window.
  await expect(bar).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const gradient = await page.evaluate(
    `getComputedStyle(document.querySelector('[data-testid="topbar"]'), '::before').backgroundImage`,
  );
  expect(gradient).toContain('linear-gradient');
  expect(gradient).toContain('rgba(0, 0, 0, 0.72) 0px');
  expect(gradient).toContain('rgba(0, 0, 0, 0.56) 112px');
  expect(gradient).toContain('rgba(0, 0, 0, 0) 100%');
  await expectBarShown(page, true);
  const hero = await at(page.getByTestId('hero'));
  expect(hero.y).toBe(0);
  expect(hero.height).toBe(843);
  // The bar's items sit where they did with a band: tabs on the 54 px safe line, 75 px high.
  const tab = await at(page.getByRole('button', { name: 'Start', exact: true }));
  expect([tab.y, tab.height]).toEqual([54, 75]);
  // The hero's text, buttons and pager stay at the screen positions they had below the band.
  expect((await at(page.getByTestId('hero-title'))).y).toBeCloseTo(546.4, 0);
  expect((await at(page.getByTestId('hero-synopsis'))).y).toBeCloseTo(677, 0);
  expect((await at(page.getByRole('button', { name: 'Abspielen' }))).y).toBeCloseTo(732, 0);
  expect((await at(page.getByRole('button', { name: 'Diashow pausieren' }))).y).toBeCloseTo(732, 0);

  // Down through the carousel's buttons into the rows: the bar leaves with the page, and the
  // focused row stays inside the safe area, with the rows where they were under the band.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await expectBarShown(page, true);
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-landscape:focus')).toBeFocused();
  await expectBarShown(page, false);
  await page.waitForTimeout(600);
  const caption = await page.locator('.card:focus .card-caption').boundingBox();
  expect(caption!.y + caption!.height).toBeLessThanOrEqual(1026);
  expect((await at(page.getByTestId('row-title').first())).y).toBeCloseTo(605, 0);

  // Up to the carousel brings it back, Up again focuses the tab.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await expectBarShown(page, true);
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await expectBarShown(page, true);
});

test('floating top bar on Home: a resting pointer in the top edge brings the bar back, hovering a tab moves nothing, and the bar leaves with the pointer', async ({
  page,
}) => {
  await openHome(page, { featured: true });
  await restPointerOnBar(page);
  await expect(page.getByTestId('hero-carousel')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-landscape:focus')).toBeFocused();
  await expectBarShown(page, false);
  await page.waitForTimeout(600);
  const rowTitle = page.getByTestId('row-title').first();
  const rowsAt = (await rowTitle.boundingBox())!.y;

  // The pointer rests in the top edge: the bar returns; the content does not move.
  await page.mouse.move(960, 20);
  await expectBarShown(page, true);
  expect((await rowTitle.boundingBox())!.y).toBe(rowsAt);

  // Hover on a tab focuses it, and still nothing moves: the rows stay where the keys left them.
  const movies = page.getByRole('button', { name: 'Filme', exact: true });
  const movieBox = (await movies.boundingBox())!;
  await page.mouse.move(movieBox.x + movieBox.width / 2, movieBox.y + movieBox.height / 2);
  await expect(movies).toBeFocused();
  await page.waitForTimeout(600);
  expect((await rowTitle.boundingBox())!.y).toBe(rowsAt);
  await expectBarShown(page, true);

  // The pointer leaves the bar: it goes again, though the hovered tab still has the focus.
  await page.mouse.move(960, 600);
  await expectBarShown(page, false);
  expect((await rowTitle.boundingBox())!.y).toBe(rowsAt);

  // A key press that moves the focus back into the content leaves the bar away.
  await page.keyboard.press('ArrowDown');
  await expectBarShown(page, false);
});

test('floating top bar on Home: a pointer that slips below the bar leaves it shown for a moment, and the wheel turned down hides it without the wait', async ({
  page,
}) => {
  await openHome(page, { featured: true });
  await restPointerOnBar(page);
  await expect(page.getByTestId('hero-carousel')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-landscape:focus')).toBeFocused();
  await expectBarShown(page, false);
  const bar = page.getByTestId('topbar');
  // The page's clock stands still from here on, so a slow machine cannot use up the grace period.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);

  // The bar ends at 141 px: the pointer rests in it, then just below it.
  const slipBelow = async () => {
    await page.mouse.move(960, 20);
    await expectBarShown(page, true);
    await page.mouse.move(960, 135);
    await page.mouse.move(960, 143);
  };
  await slipBelow();
  await page.clock.runFor(799);
  await expect(bar).toHaveAttribute('data-hidden', 'false');
  await page.clock.runFor(1);
  await expectBarShown(page, false);

  // Again, and the wheel turned down: it goes though the clock stands still.
  await slipBelow();
  await expect(bar).toHaveAttribute('data-hidden', 'false');
  await page.mouse.wheel(0, 10);
  await expectBarShown(page, false);

  // Onto the top edge and off again without a pause: the browser may never see the pointer on the
  // bar, so it reports no leave. The bar goes all the same.
  await page.mouse.move(960, 20);
  await page.mouse.move(960, 143);
  await page.clock.runFor(799);
  await expect(bar).toHaveAttribute('data-hidden', 'false');
  await page.clock.runFor(1);
  await expectBarShown(page, false);
});

test('floating top bar on Movies: it stays over the carousel, leaves with the rows and with a scrolled Browse grid, and comes back at the top, keyboard only', async ({
  page,
}) => {
  await openHome(page, { featured: true, crowded: true });
  await restPointerOnBar(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByTestId('hero-carousel')).toBeVisible();
  await expectBarShown(page, true);

  // Recommended: the switch lies 16 px below the bar, the hero reaches the top edge.
  const pills = (await page.getByRole('tab', { name: 'Empfohlen' }).boundingBox())!;
  expect(pills.y).toBe(157);
  expect((await page.getByTestId('hero').boundingBox())!.y).toBe(0);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await expectBarShown(page, true);
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-poster:focus')).toBeFocused();
  await expectBarShown(page, false);
  await page.keyboard.press('ArrowUp');
  await expectBarShown(page, true);

  // Browse: six titles and thirty more. At the top the bar is shown and the pills are below it.
  await page.keyboard.press('ArrowUp');
  await expect(
    page.getByTestId('library-screen').getByRole('tab', { name: 'Empfohlen' }),
  ).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  await expect(page.getByTestId('grid-track')).toBeVisible();
  await expectBarShown(page, true);
  // Down from the view switch enters the grid.
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card:focus')).toBeFocused();
  await expectBarShown(page, true);
  // Down the rows of the grid: once it has scrolled, the bar is gone.
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowDown');
  await expectBarShown(page, false);
  // Back leaves the scrolled grid for its pill and then for the tab: the grid stays scrolled, but a
  // key has put the focus on the bar, so the bar is shown (an invisible tab must never have it).
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tab', { name: 'Mediathek' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Filme', exact: true })).toBeFocused();
  await expectBarShown(page, true);
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card:focus')).toBeFocused();
  // Back up to the first row, the bar returns; Up again reaches the pills and the tabs.
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowUp');
  await expectBarShown(page, true);
});

test('floating top bar on Search: nothing of the page lies under the tabs at rest, and the bar leaves when the results scroll', async ({
  page,
}) => {
  await openHome(page, { crowded: true });
  await restPointerOnBar(page);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-hint')).toBeVisible();
  await expectBarShown(page, true);
  // At rest the field starts below the bar's band and the hint under it.
  expect((await page.getByTestId('search-field').boundingBox())!.y).toBeGreaterThanOrEqual(141);

  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('osk-a')).toBeFocused();
  const press = async (key: string, times = 1) => {
    for (let i = 0; i < times; i += 1) await page.keyboard.press(key);
  };
  // "sag": s is in the third row, fifth column of the keyboard.
  await press('ArrowDown', 2);
  await press('ArrowRight', 4);
  await page.keyboard.press('Enter');
  await press('ArrowUp', 2);
  await press('ArrowLeft', 4);
  await page.keyboard.press('Enter');
  await press('ArrowRight', 6);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-text')).toHaveText('sag');
  await expect(page.getByTestId('search-count')).toHaveText('32 Ergebnisse');
  await expectBarShown(page, true);

  // Into the titles and down their rows: the page scrolls, and the bar leaves.
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.card:focus')).toBeFocused();
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowDown');
  await expectBarShown(page, false);
  // Back to the first row of the results: the bar comes back.
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowUp');
  await expectBarShown(page, true);
});

/**
 * What every place of the bar shows when it is opened, and where two steps down lead from there; for
 * a tab with a menu also the entry the menu opens on.
 * The places come from the bar itself, so one that is added later is looked at too.
 */
async function lookAround(page: Page) {
  const looks: Record<string, string> = {};
  const places: { place: Locator; name: string; entry?: string }[] = [];
  for (const place of await page.getByRole('navigation').getByRole('button').all()) {
    const name = (await place.getAttribute('aria-label')) ?? (await place.innerText());
    if ((await place.getAttribute('aria-haspopup')) === null) {
      places.push({ place, name });
      continue;
    }
    await place.focus();
    const { focused, names } = await openGroup(page);
    looks[name] = await focused.innerText();
    await page.keyboard.press('Escape');
    await expect(place).toBeFocused();
    places.push(...names.map((entry) => ({ place, name: entry, entry })));
  }
  for (const { place, name, entry } of places) {
    await place.focus();
    if (entry === undefined) await page.keyboard.press('Enter');
    else await pickEntry(page, entry);
    let look = '';
    const settled = async () => {
      const before = look;
      look = await page.locator('[data-testid^="tab-"]').innerText();
      return look !== '' && look === before;
    };
    await expect(page.locator('[class*="skeleton"]')).toHaveCount(0);
    await expect.poll(settled, { intervals: [300] }).toBe(true);
    await page.keyboard.press('ArrowDown');
    await expect(place).not.toBeFocused();
    await page.keyboard.press('ArrowDown');
    look += await page.locator(':focus').getAttribute('data-focus-key');
    looks[name] = look;
  }
  return looks;
}

test('another profile finds nothing of what the last one chose, typed or stood on, in any place of the bar', async ({
  page,
}) => {
  const person = { has_pin: false, is_child: false };
  const { origin } = await startFakeSilo({
    lists: true,
    seriesLibrary: true,
    profiles: [
      { ...person, id: 'profile-1', name: 'Alex', is_primary: true },
      { ...person, id: 'profile-2', name: 'Sam', is_primary: false },
    ],
  });
  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  const activate = async (target: Locator) => {
    await target.focus();
    await press('Enter');
  };
  const named = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await press('ArrowDown', 'Enter');
  await activate(named('Alex'));
  await expect(named('Ja')).toBeFocused();
  await press('ArrowRight', 'Enter');
  await expect(page.getByTestId('launch-offer')).toHaveCount(0);
  const fresh = await lookAround(page);

  await activate(named('Suche'));
  await activate(page.getByTestId('osk-s'));
  await activate(named('Start'));
  await press('ArrowDown', 'ArrowDown');
  await activate(named('Filme'));
  await activate(page.getByRole('tab', { name: 'Mediathek' }));
  await activate(named('Sortierung · Titel'));
  await activate(page.getByRole('menuitemradio', { name: /^Jahr/ }));
  await activate(named('Serien'));
  await activate(page.getByRole('tab', { name: 'Sammlungen' }));
  await openFromBar(page, 'Entdecken', 'Für dich');
  await expect(page.locator('[data-testid="for-you"] .card').first()).toBeVisible();
  await press('ArrowDown', 'ArrowDown', 'ArrowRight');
  await openFromBar(page, 'Entdecken', 'Kalender');
  await activate(named('Nächste Woche'));
  for (const list of ['Favoriten', 'Merkliste', 'Verlauf']) {
    await openFromBar(page, 'Deine Inhalte', list);
    await activate(named('Alle Medien'));
    await activate(page.getByRole('menuitemradio', { name: 'Filme', exact: true }));
  }
  // All of it holds while the profile is open: no place looks as it did at first.
  const used = await lookAround(page);
  expect(Object.keys(fresh).filter((place) => used[place] === fresh[place])).toEqual([]);

  await activate(named('Profilmenü für Alex'));
  await activate(page.getByRole('menuitem', { name: 'Profil wechseln' }));
  await activate(named('Sam'));
  await expect(named('Start')).toBeFocused();
  await expect(named('Start')).toHaveAttribute('aria-current', 'page');
  expect(await lookAround(page)).toEqual(fresh);
});

test('a title given at launch opens on its page once the profile is open, and Back goes to Home', async ({
  page,
}) => {
  const { origin } = await startFakeSilo();
  await page.goto(`${distIndexUrl}?server=${origin}&title=m2`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title', { timeout: 10_000 });
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
});

test('the menus of the bar: Discover to the calendar, Back out of an open menu, and Your Stuff to the history, keyboard only', async ({
  page,
}) => {
  await openHome(page, { lists: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const entry = (name: string) => page.getByRole('menuitem', { name, exact: true });
  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  const discover = button('Entdecken');
  await press('ArrowRight', 'ArrowRight', 'ArrowRight');
  await expect(discover).toBeFocused();
  await expect(page.getByRole('menu')).toHaveCount(0);

  // OK opens the menu and leaves the page; Down and OK open the calendar.
  await press('Enter');
  await expect(entry('Für dich')).toBeFocused();
  await expect(discover).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('tab-home')).toBeVisible();
  await press('ArrowDown');
  await expect(entry('Kalender')).toBeFocused();
  await press('Enter');
  await expect(page.getByTestId('calendar')).toBeVisible();
  await expect(discover).toBeFocused();
  await expect(discover).toHaveAttribute('aria-current', 'page');

  // The menu opens on the calendar now, and Back closes it over the same page.
  await press('Enter');
  await expect(entry('Kalender')).toBeFocused();
  await press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(discover).toBeFocused();
  await expect(page.getByTestId('calendar')).toBeVisible();

  // Your Stuff opens on the chosen list, also from another one of the same page.
  const stuff = button('Deine Inhalte');
  await press('ArrowRight', 'Enter');
  await expect(entry('Favoriten')).toBeFocused();
  await press('Enter');
  await expect(page.getByTestId('browse-count')).toHaveText('3 Ergebnisse');
  await press('ArrowDown');
  await expect(page.getByTestId('browse').locator('.card').first()).toBeFocused();
  await press('Escape');
  await expect(stuff).toBeFocused();
  await press('Enter', 'ArrowDown', 'ArrowDown');
  await expect(entry('Verlauf')).toBeFocused();
  await press('Enter');
  await expect(stuff).toBeFocused();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Verlauf');

  // The menu opens on the shown list next.
  await press('Enter');
  await expect(entry('Verlauf')).toBeFocused();
});
