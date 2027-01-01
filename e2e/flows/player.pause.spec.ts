import { expect, test, type Page } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { pressPlayKey, startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import { textFaults } from '../textFit.ts';
import { armPlayState, armVideo, moveTo, pressUntilFocused, stallTwice } from './support.ts';

test.afterAll(stopFakeServers);

async function signIn(page: Page, origin: string) {
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
}

/** Plays the title of a card on Home; its first picture is still to come (`armPlayState`). */
async function play(page: Page, name: RegExp) {
  const card = page.getByRole('button', { name }).first();
  await card.waitFor({ timeout: 10_000 });
  await card.focus();
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
}

test('player: a paused film says at once what it is above the bar, gives way to a skip, a menu and Back and goes when it plays on, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ tall: true });
  // Only a phone scanning the code should contact a third party.
  const external: string[] = [];
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ['file:', 'data:', 'blob:'].includes(url.protocol)) {
      return route.continue();
    }
    external.push(url.origin);
    return route.abort();
  });
  await signIn(page, origin);
  await play(page, /Second Title/);

  // Home may have read the film for its hero; the player reads it at its first picture, and once.
  const reads = () => seen.filter((e) => e.path === '/api/v2/catalog/items/m2').length;
  const readBefore = reads();
  const osd = page.getByTestId('player-osd');
  const view = page.getByTestId('player-pause');
  // No part of the overlay: it would stay over the picture when only the overlay goes.
  const shade = page.locator('.player-pause-shade');
  const preview = page.getByTestId('player-preview');
  await expect(view).toBeEmpty();
  await armPlayState(page);
  const facts = view.getByText('2021 · PG · 1 Std. 30 Min. · Drama, Crime');
  await expect(facts).toBeAttached();
  await expect(facts).toBeHidden();

  // The page's clock stands still from here on: what shows has waited for nothing.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  await page.keyboard.press('Enter');
  await expect(facts).toBeVisible();
  const qr = view.getByRole('img', { name: /IMDb/ });
  await expect.soft(qr).toBeInViewport({ ratio: 1 });
  // This film's IMDb code is 29 modules across. The square above the caption adds three per edge.
  const tag = (await qr.locator('..').boundingBox())!;
  const ink = (await qr.locator('path').boundingBox())!;
  const unit = tag.width / (29 + 2 * 3);
  expect.soft(tag.width).toBeCloseTo(268, 0);
  expect.soft(ink.width).toBeCloseTo(29 * unit, 0);
  expect.soft(ink.height).toBeCloseTo(29 * unit, 0);
  expect.soft(ink.x - tag.x).toBeCloseTo(3 * unit, 0);
  expect.soft(ink.y - tag.y).toBeCloseTo(3 * unit, 0);
  await expect(view.getByText('Regie: Dana Director')).toBeVisible();
  await expect(view.getByText(/^The second title, half way through/)).toBeVisible();
  await expect(view.getByRole('listitem')).toHaveText([
    /Ann Actor.*Role 0/,
    /Bo Actor.*Role 1/,
    /Cy Actor.*Role 2/,
    /Di Actor.*Role 3/,
  ]);
  await expect(shade).toBeVisible();
  // Nothing in it is in the way of the keys: the focus is on Play, and one step on is a skip.
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(preview).toBeVisible();
  // It gives way to the skip and comes back when two seconds have passed since the seek.
  await page.clock.runFor(200);
  await expect(preview).toHaveCount(0);
  await page.clock.runFor(1_999);
  await expect(view).toBeHidden();
  await page.clock.runFor(1);
  await expect(view).toBeVisible();

  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Einstellungen' })).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player-menu-settings')).toBeVisible();
  await expect(view).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('player-menu-settings')).toHaveCount(0);
  await expect(view).toBeVisible();

  // Back leaves the plain picture, still paused; a key brings the bar back, and the view with it.
  await page.keyboard.press('Escape');
  await expect(osd).toBeHidden();
  await expect(shade).toBeHidden();
  await expect(page.getByTestId('player')).toBeVisible();
  await page.keyboard.press('ArrowUp');
  await expect(view).toBeVisible();

  // OK plays on: the bar stays for its five seconds, the view does not.
  await page.keyboard.press('Enter');
  await expect(view).toBeHidden();
  await expect(qr).toBeHidden();
  await expect(osd).toBeVisible();

  // The next pause shows it at once too, though a skip has only just ended, and reads nothing.
  await page.keyboard.press('ArrowRight');
  await page.clock.runFor(200);
  await expect(preview).toHaveCount(0);
  await page.clock.runFor(1);
  await page.keyboard.press('Enter');
  await expect(view).toBeVisible();
  expect(reads()).toBe(readBefore + 1);
  expect(external).toEqual([]);
});

test('player: the pause QR code follows This TV across restarts, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ rewatch: true, tall: true });
  await signIn(page, origin);
  const home = page.getByRole('button', { name: 'Start', exact: true });
  await expect(home).toBeFocused({ timeout: 10_000 });
  const row = page.getByRole('radiogroup', { name: /QR/i });
  const on = row.getByRole('radio', { name: 'An', exact: true });
  const off = row.getByRole('radio', { name: 'Aus' });
  for (const enable of [false, true]) {
    await pressUntilFocused(page, 'ArrowRight', page.getByRole('button', { name: /Profilmenü/ }));
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Dieser TV' })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await pressUntilFocused(page, 'ArrowDown', enable ? off : on);
    await expect(enable ? off : on).toBeChecked();
    await page.keyboard.press(enable ? 'ArrowLeft' : 'ArrowRight');
    await page.keyboard.press('Enter');
    await expect(enable ? on : off).toBeChecked();

    await page.goto(distIndexUrl);
    await expect(home).toBeFocused();
    await expect(page.getByTestId('row-continue_watching')).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();
    await pressPlayKey(page);
    await expect(page.getByTestId('player')).toBeVisible();
    await armPlayState(page);
    await page.keyboard.press('Enter');
    const view = page.getByTestId('player-pause');
    await expect(view).toBeVisible();
    await expect(view.getByTestId('qr')).toBeVisible({ visible: enable });
    await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(home).toBeFocused();
  }
  const writes = seen.filter((e) => e.method === 'PUT' && e.path.startsWith('/api/v2/settings/'));
  expect(writes).toEqual([]);
});

const LARGE = { width: 1920, height: 1080 };
const SMALL = { width: 1280, height: 720 };

for (const [size, playerBar] of [
  [LARGE, 'long'],
  // A name of one line leaves room for more lines than the description may have.
  [LARGE, 'usual'],
  [SMALL, 'long'],
] as const) {
  test(`player: the pause view has as many whole lines of a long description as fit, for a film and an episode, with title art and with a ${playerBar} name, in the three text sizes, at ${size.width} px`, async ({
    page,
  }) => {
    // Only the large window has room for the cast under the description.
    const wide = size === LARGE;
    await page.setViewportSize(size);
    const { origin } = await startFakeSilo({
      rewatch: true,
      longStory: true,
      playerBar,
      titleArt: true,
    });
    const store = (key: string, value: unknown) =>
      page.request.put(`${origin}/api/v2/settings/values/${key}?scope=profile`, {
        data: { value },
      });
    await signIn(page, origin);
    const view = page.getByTestId('player-pause');
    for (const [name, most] of [
      [/Second Title/, 5],
      [/A Show/, 4],
    ] as const) {
      await play(page, name);
      // Chromium 79 can ignore the clamp when the description loads behind the playing picture.
      // Check the first pause before a settings change can trigger another layout.
      const ignoredClamp = await page.addStyleTag({
        content: '.player-pause-overview p { -webkit-line-clamp: none !important; }',
      });
      await armPlayState(page);
      const overview = view.locator('.player-pause-overview p');
      await expect(overview).toHaveText(/\S/);
      await expect(overview).toBeHidden();
      await page.keyboard.press('Enter');
      await expect(view).toHaveCSS('opacity', '1');
      await expect(overview).toBeVisible();
      const { shown, fit, gap } = await overview.evaluate((p) => {
        const line = parseFloat(p.ownerDocument.defaultView!.getComputedStyle(p).lineHeight);
        const { height, bottom } = p.getBoundingClientRect();
        const cast = p.ownerDocument.querySelector('.player-pause-cast')!;
        return {
          shown: height / line,
          fit: Math.floor(p.parentElement!.getBoundingClientRect().height / line),
          gap: cast.getBoundingClientRect().top - bottom,
        };
      });
      expect(shown, `${name}, first pause`).toBeCloseTo(Math.min(most, Math.max(1, fit)), 1);
      if (wide) expect(gap).toBeGreaterThanOrEqual(24);
      await ignoredClamp.evaluate((el) => el.parentNode!.removeChild(el));
      for (const head of ['img', 'heading'] as const) {
        for (const [textSize, scale] of [
          ['default', 1],
          ['large', 1.125],
          ['x-large', 1.25],
        ] as const) {
          const at = `${name}, its ${head}, ${textSize} text`;
          // Changed on another device and read again as the app comes back to the foreground.
          await store('ui.title_art', head === 'img');
          await store('ui.text_scale', textSize);
          await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))");
          await expect(page.locator('html')).toHaveAttribute(
            'style',
            new RegExp(`--text-scale: ${scale};`),
          );
          await expect(view.getByRole(head), at).toBeVisible();

          expect(await textFaults(page), at).toEqual([]);
          const { exit, told, text, line, cast, clock } = await page
            .getByTestId('player')
            .evaluate((player) => {
              const box = (selector: string) => {
                const { top, bottom } = player.querySelector(selector)!.getBoundingClientRect();
                return { top, bottom };
              };
              const { getComputedStyle } = player.ownerDocument.defaultView!;
              const description = player.querySelector('.player-pause-overview')!;
              return {
                exit: box('.player-exit'),
                told: box('.player-pause-text'),
                text: box('.player-pause-overview p'),
                line: parseFloat(getComputedStyle(description).lineHeight),
                cast: box('.player-pause-cast'),
                clock: box('.player-osd-clock'),
              };
            });
          expect(told.top, at).toBeGreaterThan(exit.bottom);
          // The cast stands on the air above the clock, in the large window only.
          const end = clock.top - 23;
          expect(cast.bottom > cast.top, at).toBe(wide);
          if (wide) expect(cast.bottom, at).toBeCloseTo(end, 0);
          const room = (wide ? cast.top - 24 : end) - text.top;
          const lines = Math.min(most, Math.max(1, Math.floor(room / line)));
          expect((text.bottom - text.top) / line, at).toBeCloseTo(lines, 1);
          if (wide) expect(lines, at).toBeGreaterThanOrEqual(scale === 1 ? most : 2);
        }
      }
      // The first Back hides the bar, the second one leaves.
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('player')).toHaveCount(0);
    }
  });
}

for (const size of [LARGE, SMALL]) {
  test(`player: a pill in the corner covers nothing of the pause view, at ${size.width} px`, async ({
    page,
  }) => {
    const wide = size === LARGE;
    await page.setViewportSize(size);
    // The largest text has the widest pills.
    const { origin } = await startFakeSilo({
      longStory: true,
      largeText: true,
      buffering: 'ask',
      markers: true,
      playerTracks: true,
    });
    await page.clock.install();
    await signIn(page, origin);
    await play(page, /Second Title/);
    await page.evaluate(
      "document.querySelector('video').dispatchEvent(new Event('loadedmetadata'))",
    );
    await armPlayState(page);
    await armVideo(page);
    const view = page.getByTestId('player-pause');
    const people = view.getByRole('listitem');
    /** The boxes of each person's portrait and two lines. */
    const places = () =>
      people.evaluateAll((all) =>
        all.map((el) =>
          [...el.children].map((part) => {
            const { left, top, right } = part.getBoundingClientRect();
            return { left, top, right };
          }),
        ),
      );
    for (const [id, bring] of [
      ['player-buffering', () => stallTwice(page)],
      ['player-skip', () => moveTo(page, 20)],
    ] as const) {
      await bring();
      const pill = page.getByTestId(id);
      await expect(pill).toBeVisible();
      await page.evaluate(
        "document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 19, bubbles: true }))",
      );
      // Beside it the first five of the cast are left; the small window has no room beside it.
      await expect(view).toBeVisible({ visible: wide });
      await expect(people).toHaveCount(wide ? 5 : 0);
      const beside = await places();
      const { x } = (await pill.boundingBox())!;
      for (const { right } of beside.flat()) expect(right, id).toBeLessThanOrEqual(x);

      await page.keyboard.press('Escape');
      await expect(pill).toHaveCount(0);
      await expect(view).toBeVisible();
      await expect(people).toHaveCount(wide ? 9 : 0);
      const starts = (all: typeof beside) => all.map((parts) => parts.map((p) => [p.left, p.top]));
      expect(starts((await places()).slice(0, 5))).toEqual(starts(beside));
    }
  });
}
