import { expect, test, type Locator, type Page } from '@playwright/test';
import { openFromBar } from './bar.ts';
import { distIndexUrl } from './paths.ts';
import { startFakeSilo, stopFakeServers, type FakeOptions } from './fakeSilo.ts';

test.afterAll(stopFakeServers);

test.use({ viewport: { width: 1920, height: 1080 } });

const rects = async (page: Page) => {
  const hero = await page.getByTestId('hero').evaluate((el) => el.getBoundingClientRect().toJSON());
  const rows = await page
    .locator('.home-rows')
    .evaluate((el) => el.getBoundingClientRect().toJSON());
  return { top: hero.top, bottom: hero.bottom, height: hero.height, rowsTop: rows.top };
};

// Waits until the hero's rect has been the same for several frames (the stage's transition ended).
const settled = (page: Page) =>
  page.getByTestId('hero').evaluate(
    (el) =>
      new Promise<void>((resolve) => {
        const win = el.ownerDocument.defaultView!;
        let last = el.getBoundingClientRect().top;
        let still = 0;
        const tick = () => {
          const now = el.getBoundingClientRect().top;
          still = now === last ? still + 1 : 0;
          last = now;
          if (still >= 10) resolve();
          else win.requestAnimationFrame(tick);
        };
        win.requestAnimationFrame(tick);
      }),
  );

test('Home: the featured hero stands on whole pixels, in the carousel and with the focus in the rows, at 1080p', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ featured: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('hero-carousel')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator(".home[data-featured='true']")).toBeVisible();

  await settled(page);
  const inCarousel = await rects(page);
  expect(Number.isInteger(inCarousel.top)).toBe(true);
  expect(Number.isInteger(inCarousel.bottom)).toBe(true);
  expect(Number.isInteger(inCarousel.height)).toBe(true);

  // Down from the tab bar and the buttons into the first row of cards.
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press('ArrowDown');
    if (await page.locator('.home-rows :focus').count()) break;
  }
  await expect(page.locator('.home-rows :focus')).toHaveCount(1);
  await settled(page);
  const inRows = await rects(page);
  expect(inRows.top).toBeLessThan(0);
  for (const value of [inRows.top, inRows.bottom, inRows.height, inRows.rowsTop]) {
    expect(Number.isInteger(value)).toBe(true);
  }
});

const noticeBox = (notice: Locator) =>
  notice.evaluate((el) => {
    const { left, bottom, height } = el.getBoundingClientRect();
    return { left, bottom, height: Math.round(height) };
  });

/**
 * Whether nothing is drawn over the notice's centre. The pointer goes through the notice, so the
 * hit test would never name it; it takes the pointer for the moment of the question.
 */
const drawnOnTop = (notice: Locator) =>
  notice.evaluate((el) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    el.style.pointerEvents = 'auto';
    const hit = el.ownerDocument.elementFromPoint(left + width / 2, top + height / 2);
    el.style.pointerEvents = '';
    return hit === el;
  });

/** Of the second row's titles the fake server has no page: they get the one of "Second Title". */
async function serveRowTitles(page: Page) {
  for (const [id, title] of [
    ['m1', 'First Title'],
    ['m3', 'Third Title'],
  ]) {
    await page.route(`**/api/v2/catalog/items/${id}*`, async (route) => {
      const url = route.request().url().replace(`/items/${id}`, '/items/m2');
      const response = await route.fetch({ url });
      const item = await response.json();
      await route.fulfill({ response, json: { ...item, content_id: id, title } });
    });
  }
}

/**
 * Raises a notice on the page of "First Title", opened from Home's second row, and goes Back to
 * its card. The page's clock stands still from the notice on: it stays for as long as a test needs.
 */
async function noticeOverHome(page: Page) {
  await page.clock.install();
  const { origin } = await startFakeSilo({ tall: true });
  await serveRowTitles(page);
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const row = page.getByTestId('row-recently_added');
  const first = row.getByRole('button', { name: /First Title/ });
  await first.waitFor({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(first).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-focus-key="detail-play"]')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-focus-key="detail-favorite"]')).toBeFocused();
  await page.keyboard.press('Enter');
  const notice = page.getByTestId('notice');
  await expect(notice).toBeVisible();
  await page.clock.pauseAt((await page.evaluate<number>('Date.now()')) + 100);
  await page.keyboard.press('Escape');
  await page.clock.runFor(1000);
  await expect(first).toBeFocused();
  await expect(notice).toBeVisible();
  return { notice, row };
}

for (const size of [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
]) {
  test(`a notice stands at the bottom left inside the safe area, over an open dialog too, at ${size.width} px, keyboard only`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    const { origin } = await startFakeSilo({ tall: true });
    // The write is answered (refused) only once the dialog is open, so the notice comes over it.
    let answer = () => {};
    const dialogOpen = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route('**/api/v2/favorites/**', async (route) => {
      await dialogOpen;
      await route.continue();
    });
    await page.goto(`${distIndexUrl}?server=${origin}`);
    await expect(page.getByLabel('Serveradresse')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    const second = page.getByRole('button', { name: /Second Title/ }).first();
    await second.waitFor({ timeout: 10_000 });
    await second.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-focus-key="detail-play"]')).toBeFocused();
    const heart = page.locator('[data-focus-key="detail-favorite"]');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(heart).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp');
    await expect(page.getByRole('button', { name: 'Mehr', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('synopsis-dialog')).toBeVisible();

    answer();
    const notice = page.getByTestId('notice');
    await expect(notice).toHaveText('Favoriten konnten nicht aktualisiert werden');
    // One line of text with its padding and border, on the 54 px safe margin.
    expect(await noticeBox(notice)).toEqual({ left: 100, bottom: size.height - 54, height: 73 });
    expect(await drawnOnTop(notice)).toBe(true);
    await expect(page.getByTestId('synopsis-dialog').locator(':focus')).toHaveCount(1);
  });
}

test('a notice of the detail page stays over Home and over the exit popup until its time is over, keyboard only', async ({
  page,
}) => {
  // The page's clock is stepped by hand from the notice on, so the walk fits into its four seconds
  // on any machine.
  await page.clock.install();
  const { origin } = await startFakeSilo({ tall: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-focus-key="detail-play"]')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-focus-key="detail-favorite"]')).toBeFocused();
  await page.keyboard.press('Enter');
  const notice = page.getByTestId('notice');
  await expect(notice).toBeVisible();
  await page.clock.pauseAt((await page.evaluate<number>('Date.now()')) + 100);

  // Back to the card on Home, to the tab bar, to the exit popup.
  await page.keyboard.press('Escape');
  await page.clock.runFor(500);
  await expect(second).toBeFocused();
  await expect(notice).toBeVisible();
  await page.keyboard.press('Escape');
  await page.clock.runFor(500);
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('exit-dialog')).toBeVisible();
  expect(await drawnOnTop(notice)).toBe(true);

  await page.clock.runFor(4000);
  await expect(notice).toHaveCount(0);
  await expect(page.getByTestId('exit-dialog')).toBeVisible();
});

test('a notice stays where it is when the window under it is scrolled', async ({ page }) => {
  const { notice } = await noticeOverHome(page);
  const box = { left: 100, bottom: 1080 - 54, height: 73 };
  expect(await noticeBox(notice)).toEqual(box);
  // No page with title cards scrolls the window today (they move their rows with a transform), so
  // the document is made taller by hand.
  await page.evaluate("document.body.style.paddingBottom = '2000px'; window.scrollTo(0, 500);");
  expect(await page.evaluate<number>('window.scrollY')).toBe(500);
  expect(await noticeBox(notice)).toEqual(box);
});

test('the pointer goes through a notice: a click on it opens the card that lies under it', async ({
  page,
}) => {
  const { notice, row } = await noticeOverHome(page);
  const card = row.getByRole('button', { name: /Third Title/ });
  const over = (await notice.boundingBox())!;
  const under = (await card.boundingBox())!;
  // The middle of the part of the card that the notice covers.
  const top = Math.max(over.y, under.y);
  const bottom = Math.min(over.y + over.height, under.y + under.height);
  expect(bottom - top).toBeGreaterThan(20);
  const x = under.x + under.width / 2;
  const y = (top + bottom) / 2;
  expect(x).toBeGreaterThan(over.x);
  expect(x).toBeLessThan(over.x + over.width);

  await page.mouse.move(x - 40, y);
  await page.mouse.move(x, y, { steps: 4 });
  await expect(notice).toBeVisible();
  await page.mouse.click(x, y);
  // The page of the title loads in real time again.
  await page.clock.resume();
  await expect(page.getByTestId('detail-title')).toHaveText('Third Title');
});

/** Home at the given window, just after "Second Title" was removed with its menu. */
async function removedFromHome(page: Page) {
  const { origin, seen } = await startFakeSilo({ tall: true, cardStates: true });
  await serveRowTitles(page);
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const card = page
    .getByTestId('row-continue_watching')
    .getByRole('button', { name: /Second Title/ });
  await card.waitFor({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await expect(card).toBeFocused();
  await page.keyboard.down('Enter');
  await expect(page.getByTestId('card-menu')).toBeVisible();
  await page.keyboard.up('Enter');
  await page.getByRole('button', { name: 'Aus „Weiterschauen“ entfernen' }).focus();
  await page.keyboard.press('Enter');
  const undo = page.getByRole('button', { name: 'Rückgängig' });
  await expect(undo).toBeFocused();
  await expect(card).toHaveCount(0);
  return { undo, card, seen };
}

for (const size of [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
]) {
  test(`the notice with Undo stands where a plain one does, its button is a full target, and the page stays on its rows, at ${size.width} px`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    const { undo } = await removedFromHome(page);
    const { left, bottom } = await noticeBox(page.getByTestId('notice'));
    expect({ left, bottom }).toEqual({ left: 100, bottom: size.height - 54 });
    const button = await undo.evaluate((el) => {
      const { width, height } = el.getBoundingClientRect();
      const { fontSize } = el.ownerDocument.defaultView!.getComputedStyle(el);
      return { width, height, font: parseFloat(fontSize) };
    });
    expect(button.width).toBeGreaterThanOrEqual(75);
    expect(button.height).toBeGreaterThanOrEqual(75);
    expect(button.font).toBeGreaterThanOrEqual(20);
    await expect(page.locator('.home-stage')).toHaveAttribute('data-rows', 'true');
  });
}

/** Where a notice with a button lies, how many lines its text has, and how high it is with one. */
const actionNoticeBox = (notice: Locator) =>
  notice.evaluate((el) => {
    const { left, right, height } = el.getBoundingClientRect();
    const range = el.ownerDocument.createRange();
    range.selectNodeContents(el.querySelector('p')!);
    const rects: { top: number }[] = Array.from(range.getClientRects());
    const style = el.ownerDocument.defaultView!.getComputedStyle(el);
    const frame = [
      style.paddingTop,
      style.paddingBottom,
      style.borderTopWidth,
      style.borderBottomWidth,
    ].reduce((sum: number, value: string) => sum + parseFloat(value), 0);
    const button = el.querySelector('button')!.getBoundingClientRect().height;
    return {
      left,
      right,
      height,
      lines: new Set(rects.map((rect) => rect.top)).size,
      oneLine: button + frame,
    };
  });

for (const size of [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
]) {
  test(`the notice with Undo keeps its longest text on one line inside the safe area, at ${size.width} px`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    const { origin } = await startFakeSilo({ rewatch: true, cardStates: true });
    await page.goto(`${distIndexUrl}?server=${origin}`);
    await expect(page.getByLabel('Serveradresse')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    // An episode takes its show out of both rows, which is what the longest text says.
    const card = page.getByRole('button', { name: /A Show/ });
    await card.waitFor({ timeout: 10_000 });
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(card).toBeFocused();
    await page.keyboard.down('Enter');
    await expect(page.getByTestId('card-menu')).toBeVisible();
    await page.keyboard.up('Enter');
    await page.getByRole('button', { name: 'Aus „Weiterschauen“ entfernen' }).focus();
    await page.keyboard.press('Enter');
    const notice = page.getByTestId('notice');
    await expect(notice.locator('p')).toHaveText(
      'Aus „Weiterschauen“ und „Nächste Folgen“ entfernt',
    );
    const expectOneLine = async () => {
      const box = await actionNoticeBox(notice);
      expect(box.lines).toBe(1);
      expect(box.height).toBeCloseTo(box.oneLine, 1);
      expect(box.left).toBeGreaterThanOrEqual(size.width * 0.05);
      expect(box.right).toBeLessThanOrEqual(size.width * 0.95);
      return box.right - box.left;
    };
    await expectOneLine();
    // That text ends a few pixels short of the 1000 px a plain notice may have. A slightly longer
    // one, as another title or font would make it, needs more and still fits the safe area.
    await notice.locator('p').evaluate((el) => el.append(' jetzt'));
    expect(await expectOneLine()).toBeGreaterThan(1000);
  });
}

const removalWrites = (seen: { method: string; path: string }[]) =>
  seen.filter((e) => e.path.includes('/dismissals/')).map((e) => e.method);

test('a click on the text of the notice with Undo opens the card that lies under it, and the notice goes with the page', async ({
  page,
}) => {
  const { seen } = await removedFromHome(page);
  const text = (await page.getByTestId('notice').getByText('entfernt').boundingBox())!;
  await page.mouse.click(text.x + text.width / 2, text.y + text.height / 2);
  await expect(page.getByTestId('detail-title')).toBeVisible();
  await expect(page.getByTestId('notice')).toHaveCount(0);
  // The card goes before the server has the removal.
  await expect.poll(() => removalWrites(seen)).toEqual(['PUT']);
});

test('a click on the button of the notice with Undo brings the card back', async ({ page }) => {
  const { undo, card, seen } = await removedFromHome(page);
  await undo.click();
  await expect(page.getByTestId('notice')).toHaveCount(0);
  await expect(card).toBeFocused();
  expect(removalWrites(seen)).toEqual(['PUT', 'DELETE']);
});

test('the play disc is a round target of at least 75 px in the middle of the picture, and grows under the cursor', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ posters: true });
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

  // A poster is the narrowest card.
  const card = page.locator('.card-poster:focus');
  // Waits until the card stands still, and leaves the pointer in its middle, on the disc, which grows.
  // Off the card the disc goes; the one that comes back has not been under the cursor.
  await card.hover({ trial: true });
  const art = (await card.locator('.card-art').boundingBox())!;
  await page.mouse.move(art.x + 12, art.y - 30);
  await expect(page.getByTestId('card-play')).toHaveCount(0);
  await page.mouse.move(art.x + 12, art.y + 40);
  await page.mouse.move(art.x + 16, art.y + 44, { steps: 3 });
  const disc = card.getByTestId('card-play');
  await expect(disc).toBeVisible();
  const box = (await disc.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(75);
  expect(box.width).toBeCloseTo(box.height, 1);
  expect(Math.abs(box.x + box.width / 2 - (art.x + art.width / 2))).toBeLessThan(1);
  expect(Math.abs(box.y + box.height / 2 - (art.y + art.height / 2))).toBeLessThan(1);
  await expect(disc).toHaveCSS('border-radius', '50%');

  const scale = () =>
    disc.evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).transform);
  expect(await scale()).toBe('none');
  await page.mouse.move(art.x + art.width / 2, art.y + art.height / 2, { steps: 3 });
  await expect.poll(scale).toBe('matrix(1.1, 0, 0, 1.1, 0, 0)');
});

/** Home with everything in the top bar as wide as it gets: German tabs, a long server name, `12:55 PM`. */
async function widestTopBar(page: Page, live = false) {
  await page.clock.install({ time: new Date(2026, 11, 23, 12, 55, 10) });
  // An option that turns the settings contract on; the 12-hour format is laid over its answer.
  const { origin } = await startFakeSilo({ titleArt: true, live: live ? 'allowed' : undefined });
  await page.route('**/api/v2/settings/values/effective*', async (route) => {
    const response = await route.fetch();
    const answer = (await response.json()) as { items: { key: string; value: unknown }[] };
    const items = answer.items.map((item) =>
      item.key === 'ui.time_format' ? { ...item, value: '12h' } : item,
    );
    await route.fulfill({ response, json: { ...answer, items } });
  });
  await page.route('**/api/v2/theme/branding', async (route) => {
    const response = await route.fetch();
    const answer = await response.json();
    const server_name = 'The Extraordinarily Long Family Media Server Name';
    await route.fulfill({ response, json: { ...answer, server_name } });
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await expect(page.getByTestId('server-name')).toContainText('Extraordinarily');
  await expect(page.getByTestId('topbar-clock')).toHaveText('12:55 PM');
}

/** What the bar's items take up, and how wide and high their text is, from left to right in the document. */
const barItems = (page: Page) =>
  page
    .locator('.topbar-brand > *, .topbar .tab, .topbar .bar-button, .topbar-clock')
    .evaluateAll((items) =>
      items.map((el) => {
        const { left, right, width, height } = el.getBoundingClientRect();
        const range = el.ownerDocument.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect();
        const { fontSize } = el.ownerDocument.defaultView!.getComputedStyle(el);
        return {
          name: el.getAttribute('data-focus-key') ?? el.getAttribute('data-testid'),
          left,
          right,
          width,
          height,
          text: { width: text.width, height: text.height },
          font: parseFloat(fontSize),
        };
      }),
    );

for (const { live, ...size } of [
  { width: 1920, height: 1080, live: false },
  { width: 1280, height: 720, live: false },
  { width: 1920, height: 1080, live: true },
  { width: 1280, height: 720, live: true },
]) {
  test(`the top bar holds its widest labels side by side, the server's name giving way to them, at ${size.width} px${live ? ' with Live' : ''}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await widestTopBar(page, live);
    if (live) await expect(page.getByRole('button', { name: 'Live', exact: true })).toBeVisible();
    // Where there is no room for it the name is not drawn at all, and the server keeps its mark.
    const named = size.width === 1920;
    const items = (await barItems(page)).filter((item) => item.width > 0);
    expect(items.map((item) => item.name)).toEqual([
      'server-badge',
      ...(named ? ['server-name'] : []),
      'shell-tab-search',
      'shell-tab-home',
      'shell-tab-movies',
      'shell-tab-series',
      ...(live ? ['shell-tab-live'] : []),
      'shell-tab-discover',
      'shell-tab-yourStuff',
      'topbar-clock',
      'shell-avatar',
    ]);
    // Side by side, and inside the bar's 88 px at either end.
    expect(items[0]!.left).toBe(88);
    expect(items[items.length - 1]!.right).toBe(size.width - 88);
    items.slice(1).forEach((item, i) => {
      expect(item.left, `${item.name} after ${items[i]!.name}`).toBeGreaterThanOrEqual(
        items[i]!.right,
      );
    });
    // Every label fits on one line; only the server's name is cut, and something of it still shows.
    // The mark keeps its shape; where the name has no room, not even a stub of it is drawn.
    expect(items[0]!.width).toBe(48);
    await expect(page.getByTestId('server-name')).toHaveCSS('display', named ? 'block' : 'none');
    if (named) {
      const name = items[1]!;
      expect(name.text.width).toBeGreaterThan(name.width);
      expect(name.width).toBeGreaterThan(40);
    }
    const magnifier = items.find((item) => item.name === 'shell-tab-search');
    const [clock, avatar] = items.slice(-2);
    for (const item of items.filter(({ name }) => !name!.startsWith('server-'))) {
      expect(item.text.width, item.name!).toBeLessThanOrEqual(item.width);
      expect(item.text.height, item.name!).toBeLessThan(60);
    }

    // The magnifier and the avatar are full targets of one size; the clock can be read.
    expect(magnifier!.width).toBeGreaterThanOrEqual(75);
    expect(magnifier!.height).toBeGreaterThanOrEqual(75);
    expect([avatar!.width, avatar!.height]).toEqual([magnifier!.width, magnifier!.height]);
    expect(clock!.font).toBeGreaterThanOrEqual(20);
  });
}

test('nothing in the top bar moves when the clock changes, not even from 12:59 PM to 1:00 PM', async ({
  page,
}) => {
  await widestTopBar(page);
  const boxes = async () =>
    (await barItems(page)).map(({ name, left, right }) => [name, left, right]);
  const before = await boxes();
  await page.clock.runFor(5 * 60_000);
  await expect(page.getByTestId('topbar-clock')).toHaveText('1:00 PM');
  expect(await boxes()).toEqual(before);
});

test('the magnifier looks different at rest, selected, focused, and both, and is focused like the avatar', async ({
  page,
}) => {
  const { origin } = await startFakeSilo();
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  const look = (key: string) =>
    page.locator(`[data-focus-key="${key}"] > span`).evaluate((el) => {
      const style = el.ownerDocument.defaultView!.getComputedStyle(el);
      return { fill: style.backgroundColor, ring: style.boxShadow };
    });
  const FILL = 'rgba(255, 255, 255, 0.14)';
  const ACCENT = 'rgb(229, 160, 13) 0px -4px 0px 0px inset';
  const ACCENT_INSIDE = 'rgb(229, 160, 13) 0px -8px 0px 0px inset';
  const RING = 'rgba(255, 255, 255, 0.7) 0px 0px 0px 4px inset';
  await expect
    .poll(() =>
      page.evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--accent')`),
    )
    .toBe('#e5a00d');

  expect(await look('shell-tab-search')).toEqual({
    fill: 'rgba(0, 0, 0, 0)',
    ring: 'none',
  });
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('[data-focus-key="shell-tab-search"]')).toBeFocused();
  expect(await look('shell-tab-search')).toEqual({
    fill: 'rgba(0, 0, 0, 0)',
    ring: RING,
  });
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-hint')).toBeVisible();
  expect(await look('shell-tab-search')).toEqual({
    fill: FILL,
    ring: `${RING}, ${ACCENT_INSIDE}`,
  });
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-focus-key="shell-avatar"]')).toBeFocused();
  expect(await look('shell-tab-search')).toEqual({ fill: FILL, ring: ACCENT });
  expect(await look('shell-avatar')).toEqual({ fill: FILL, ring: RING });
});

for (const accent of [true, false]) {
  test(`the selected settings section has a 4 px bar at its left edge, with and without the focus, ${accent ? "in the server's accent" : 'also on a server without an accent'}`, async ({
    page,
  }) => {
    const { origin } = await startFakeSilo({ subtitles: true });
    if (!accent) {
      await page.route('**/api/v2/theme/branding', async (route) => {
        const response = await route.fetch();
        const body = (await response.json()) as Record<string, unknown>;
        await route.fulfill({ response, json: { ...body, accent_color: '' } });
      });
    }
    await page.goto(`${distIndexUrl}?server=${origin}`);
    await expect(page.getByLabel('Serveradresse')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
      timeout: 10_000,
    });
    for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect
      .poll(() =>
        page.evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--accent')`),
      )
      .toBe(accent ? '#e5a00d' : '');
    const entry = (section: string) => page.getByTestId(`settings-nav-${section}`);
    await expect(entry('playback')).toBeFocused();

    /** The colours along the entry's middle, from its left edge: what is drawn, not what is styled. */
    const edge = async (section: string) => {
      const box = (await entry(section).boundingBox())!;
      const shot = await page.screenshot({
        clip: { x: Math.round(box.x), y: Math.round(box.y + box.height / 2), width: 8, height: 1 },
      });
      return page.evaluate<number[][]>(`(async () => {
        const image = new Image();
        image.src = 'data:image/png;base64,${shot.toString('base64')}';
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = 8;
        canvas.height = 1;
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        return Array.from({ length: 8 }, (_, x) =>
          Array.from(context.getImageData(x, 0, 1, 1).data.slice(0, 3)));
      })()`);
    };
    const textLeft = (section: string) =>
      entry(section).evaluate((el) => {
        const range = el.ownerDocument.createRange();
        range.selectNodeContents(el);
        return range.getBoundingClientRect().left;
      });
    const bar = (colour: number[], rest: number[]) => [
      ...Array.from({ length: 4 }, () => colour),
      ...Array.from({ length: 4 }, () => rest),
    ];
    const ACCENT = [229, 160, 13];
    const WHITE = [255, 255, 255];
    const FILL = [36, 36, 36];

    // Selected and focused: the bar shows on the focus's white fill.
    expect(await edge('playback')).toEqual(bar(accent ? ACCENT : [0, 0, 0], WHITE));

    // The focus is elsewhere: that entry is white from its edge, and the selected one keeps its mark.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(entry('appearance')).toBeFocused();
    expect(await edge('appearance')).toEqual(bar(WHITE, WHITE));
    expect(await edge('playback')).toEqual(bar(accent ? ACCENT : [237, 237, 237], FILL));
    // The bar moves no text: the selected entry's stands where the others' stand.
    expect(await textLeft('playback')).toBe(await textLeft('language'));
  });
}

for (const size of [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
]) {
  test(`Your Stuff: the list's name, the count and the tools with their longest texts share one row inside the safe area, at ${size.width} px`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    const { origin } = await startFakeSilo({ lists: true });
    await page.goto(`${distIndexUrl}?server=${origin}`);
    await expect(page.getByLabel('Serveradresse')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
      timeout: 10_000,
    });
    const activate = async (target: Locator) => {
      await target.focus();
      await page.keyboard.press('Enter');
    };
    await openFromBar(page, 'Deine Inhalte', 'Favoriten');
    // The sort with the longest name; it brings the type of the episodes with it.
    await activate(page.getByRole('button', { name: /^Sortierung/ }));
    await activate(page.getByRole('menuitemradio', { name: 'Ausstrahlung der neuesten Folge' }));
    const sort = page.getByRole('button', { name: /^Sortierung/ });
    await expect(sort).toHaveText('Sortierung · Ausstrahlung der neuesten Folge');
    const count = page.getByTestId('browse-count');
    await expect(count).toBeVisible();
    const box = (target: Locator) =>
      target.evaluate((el) => {
        const { left, right, height } = el.getBoundingClientRect();
        return { left, right, height };
      });
    // Neither button keeps the size of the focus.
    await page.keyboard.press('ArrowDown');
    await page.getByRole('button', { name: 'Deine Inhalte', exact: true }).focus();
    const type = page.getByRole('button', { name: 'Folgen', exact: true });
    await expect.poll(async () => (await box(sort)).height).toBe(75);
    const [name, countBox, sortBox, typeBox] = [
      await box(page.getByRole('heading', { name: 'Favoriten' })),
      await box(count),
      await box(sort),
      await box(type),
    ];
    expect(countBox.left).toBeGreaterThanOrEqual(name.right + 10);
    expect(sortBox.left).toBe(countBox.right + 28);
    expect(typeBox.left).toBe(sortBox.right + 12);
    expect(typeBox.right).toBe(size.width - 80);
    expect(typeBox.height).toBe(75);
    // The name is cut only where it has to be.
    const cut = await sort
      .locator('.lib-tool-name')
      .evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(cut).toBe(size.width === 1280);
  });
}

/** A tab scrolled down by the keys, with the bar shown by the pointer in the top edge. */
async function openScrolled(
  page: Page,
  tab: string,
  options: FakeOptions = { crowded: true, movieRows: 6, featured: true },
) {
  const { origin } = await startFakeSilo(options);
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const button = page.getByRole('button', { name: tab, exact: true });
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('row-title').first()).toBeVisible();
  await expect(page.getByTestId('bar-surface')).toHaveCount(0);
  await expect.poll(() => barGradient(page)).toBe('visible');
  const bar = page.getByTestId('topbar');
  for (let i = 0; i < 8 && (await bar.getAttribute('data-hidden')) === 'false'; i += 1) {
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(100);
  }
  // Hidden, the surface paints nothing.
  await expect(page.getByTestId('bar-surface')).toHaveCSS('visibility', 'hidden');
  await expect(page.getByTestId('bar-surface')).toHaveCSS('will-change', 'auto');
  // The gradient comes back only once the surface has faded.
  expect(
    await page.evaluate(
      `getComputedStyle(document.querySelector('[data-testid="topbar"]'), '::before').transitionDelay`,
    ),
  ).toBe('0.15s');
  await page.mouse.move(960, 20);
  await expect(bar).toHaveCSS('opacity', '1');
  await expect(page.getByTestId('bar-surface')).toHaveCSS('opacity', '1');
  await expect.poll(async () => (await surfaceBox(page)).top).toBe(0);
}

const barGradient = (page: Page) =>
  page.evaluate(
    `getComputedStyle(document.querySelector('[data-testid="topbar"]'), '::before').visibility`,
  );

const surfaceBox = (page: Page) =>
  page.getByTestId('bar-surface').evaluate((el) => {
    const { top, left, right, bottom } = el.getBoundingClientRect();
    return { top, left, right, bottom };
  });

test('the glass behind the bar and the library header: one blurred surface over scrolled rows, gone at the top', async ({
  page,
}) => {
  await openScrolled(page, 'Filme');
  const surface = page.getByTestId('bar-surface');
  await expect(surface).toHaveCSS('backdrop-filter', 'blur(28px)');
  await expect(surface).toHaveCSS('background-color', 'rgba(10, 10, 12, 0.55)');
  await expect(surface).toHaveCSS('visibility', 'visible');
  await expect(surface).toHaveCSS('pointer-events', 'none');
  expect(await barGradient(page)).toBe('hidden');
  // Down to 16 px below the header's controls, which is the foot of the header.
  const controls = (await page.getByTestId('library-head-row').boundingBox())!;
  expect(await surfaceBox(page)).toEqual({
    top: 0,
    left: 0,
    right: 1920,
    bottom: controls.y + controls.height + 16,
  });
  expect(controls.y + controls.height + 16).toBe(248);

  // Back at the top there is no surface, and the bar has its gradient again.
  for (let i = 0; i < 8 && (await surface.count()) > 0; i += 1) {
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(100);
  }
  await expect(surface).toHaveCount(0);
  await expect(page.getByTestId('topbar')).toHaveCSS('opacity', '1');
  await expect.poll(() => barGradient(page)).toBe('visible');
});

test('the glass behind the bar on Home, which has no header: it ends 16 px below the tabs', async ({
  page,
}) => {
  await openScrolled(page, 'Start');
  const tab = (await page.getByRole('button', { name: 'Start', exact: true }).boundingBox())!;
  expect((await surfaceBox(page)).bottom).toBe(tab.y + tab.height + 16);
});

test('the glass behind the bar and a library header with two rows: it reaches down behind both', async ({
  page,
}) => {
  await openScrolled(page, 'Filme', { homeLibraries: true, featured: true, movieRows: 6 });
  await expect(page.getByTestId('library-pills')).toBeVisible();
  const controls = (await page.getByTestId('library-head-row').boundingBox())!;
  expect((await surfaceBox(page)).bottom).toBe(controls.y + controls.height + 16);
});

test.describe('on an engine older than Chromium 120', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV) Chrome/108.0.0.0 Safari/537.36' });

  test('the surface is a gradient without a blur, 224 px longer than the glass', async ({
    page,
  }) => {
    await openScrolled(page, 'Filme');
    const surface = page.getByTestId('bar-surface');
    await expect(surface).toHaveCSS('backdrop-filter', 'none');
    await expect(surface).toHaveCSS(
      'background-image',
      'linear-gradient(rgba(0, 0, 0, 0.97) 0px, rgba(0, 0, 0, 0.96) 248px, rgba(0, 0, 0, 0.55) 312px, rgba(0, 0, 0, 0.2) 392px, rgba(0, 0, 0, 0) 472px)',
    );
    expect((await surfaceBox(page)).bottom).toBe(248 + 224);
  });
});
