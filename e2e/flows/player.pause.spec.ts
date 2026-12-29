import { expect, test, type Page } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { pressPlayKey, startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import { textFaults } from '../textFit.ts';
import { armPlayState, armVideo, moveTo, stallTwice } from './support.ts';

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
  await expect(osd).toBeVisible();

  // The next pause shows it at once too, though a skip has only just ended, and reads nothing.
  await page.keyboard.press('ArrowRight');
  await page.clock.runFor(200);
  await expect(preview).toHaveCount(0);
  await page.clock.runFor(1);
  await page.keyboard.press('Enter');
  await expect(view).toBeVisible();
  expect(reads()).toBe(readBefore + 1);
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
      await armPlayState(page);
      await page.keyboard.press('Enter');
      await expect(view).toHaveCSS('opacity', '1');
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
