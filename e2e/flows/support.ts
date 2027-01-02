import { expect, type Locator, type Page } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { pressPlayKey, startFakeSilo, type FakeOptions } from '../fakeSilo.ts';

/** Signs in to the fake server with the keys and opens the settings from the avatar menu. */
export async function openSettingsFromHome(page: Page, origin: string) {
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  // How many tabs stand before it depends on what the server offers.
  await pressUntilFocused(page, 'ArrowRight', page.locator('[data-focus-key="shell-avatar"]'));
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();
  // Which section is first depends on what the server knows.
  await expect(page.getByTestId(/^settings-nav-/).first()).toBeFocused();
}

/**
 * Presses `key` until `target` has the focus, at most `most` times. It first waits for the target:
 * a part of a screen can arrive with an answer of its own (a section of the settings), and keys
 * pressed before that walk past the place where it will stand. Every press has to move the focus.
 */
export async function pressUntilFocused(page: Page, key: string, target: Locator, most = 10) {
  await expect(target).toBeVisible();
  const goal = await target.getAttribute('data-focus-key');
  const focused = () =>
    page.evaluate<string | null>(`document.activeElement?.getAttribute('data-focus-key') ?? null`);
  let at = await focused();
  for (let presses = 0; at !== goal; presses += 1) {
    const from = at;
    expect(presses, `${key} towards ${goal}: the focus is on ${from}`).toBeLessThan(most);
    await page.keyboard.press(key);
    await expect
      .poll(focused, `${key} towards ${goal}: the focus stopped on ${from}`)
      .not.toBe(from);
    at = await focused();
  }
  await expect(target).toBeFocused();
}

/** Presses a key and holds it on: every further `down` of it is a repeat, like the remote's. */
export async function hold(page: Page, key: string) {
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.down(key);
    await page.waitForTimeout(60);
  }
  await page.keyboard.up(key);
}

export async function openSeriesDetail(
  page: Page,
  tall = false,
  seasons?: number,
  titleArt?: boolean,
  spoilers?: boolean,
  posters?: boolean,
) {
  const { origin, seen } = await startFakeSilo({
    series: true,
    tall,
    seasons,
    titleArt,
    spoilers,
    posters,
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  // The label no longer waits for the episodes (it follows the series' counts), so wait for the
  // seasons row (or the grid of a one-season series) before a key moves down to it.
  await expect(page.getByTestId(seasons === 1 ? 'episode-grid' : 'row-seasons')).toBeVisible();
  return { seen };
}

export async function openSecondTitle(page: Page, origin: string, title = 'Second Title') {
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText(title);
}

/** The floating top bar: shown (fully opaque, on screen) or away (invisible and up out of the screen). */
export async function expectBarShown(page: Page, shown: boolean) {
  const bar = page.getByTestId('topbar');
  await expect(bar).toHaveCSS('opacity', shown ? '1' : '0');
  await expect
    .poll(async () => {
      const box = (await bar.boundingBox())!;
      return box.y + box.height;
    })
    .toBe(shown ? 141 : 0);
}

/**
 * Rests the mouse inside the bar, like Playwright's mouse at (0, 0) on CI or a Magic Remote cursor
 * left at the top: the browser fires `mouseenter` when the layout under it changes, though nothing
 * moves, and the keys must hide the bar all the same.
 */
export async function restPointerOnBar(page: Page) {
  await page.mouse.move(5, 5);
}

/** Opens the app on Home with the carousel showing, signed in as the fake server's one profile. */
export async function openHome(page: Page, options: FakeOptions) {
  const server = await startFakeSilo(options);
  await page.goto(`${distIndexUrl}?server=${server.origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  return server;
}

/**
 * No media plays in the fake server: the video element gets a playhead of its own, which the test
 * moves, and the events the player listens to are sent by hand. Call it once per episode or stream
 * that starts (each has a new element): it waits for an element that is not armed yet, because the
 * new one is drawn only after the server's answer, and the one before may stand until then.
 */
export async function armVideo(page: Page) {
  await page.locator('video:not([data-armed])').evaluate((video) => {
    video.setAttribute('data-armed', '');
    let time = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: (value: number) => {
        time = value;
      },
      configurable: true,
    });
    Object.assign(globalThis, {
      __moveTo: (seconds: number) => {
        time = seconds;
        video.dispatchEvent(new Event('timeupdate'));
      },
      __endVideo: () => video.dispatchEvent(new Event('ended')),
    });
    video.dispatchEvent(new Event('playing'));
  });
}
export const moveTo = (page: Page, seconds: number) => page.evaluate(`window.__moveTo(${seconds})`);

/**
 * The startup grace of 10 s and then two stalls of 1.5 s, enough for the prompt to lower the
 * quality. The stall rules run on real time: the test installs the page's clock before it opens the
 * app, and the clock is moved instead of waited for.
 */
export async function stallTwice(page: Page) {
  const send = (event: string) =>
    page.evaluate(`document.querySelector('video').dispatchEvent(new Event('${event}'))`);
  for (const before of [11_000, 1_000]) {
    await page.clock.fastForward(before);
    // Media data arrived just before: the link is not silent.
    await send('progress');
    await send('waiting');
    await page.clock.fastForward(1_500);
    await send('playing');
  }
}

/**
 * Gives the player's video a play state of its own, which the events follow, and its first frame:
 * the fake server has no media that could play or pause. The loading cue leaves in the render that
 * takes the frame in (the Pause label reads Pause from the start and proves nothing).
 */
export async function armPlayState(page: Page) {
  const cue = page.getByTestId('player-cue');
  await expect(cue).toBeVisible();
  await page.evaluate(`(() => {
    const video = document.querySelector('video');
    let paused = false;
    Object.defineProperty(video, 'paused', { get: () => paused });
    video.play = () => {
      paused = false;
      video.dispatchEvent(new Event('play'));
      video.dispatchEvent(new Event('playing'));
      return Promise.resolve();
    };
    video.pause = () => {
      paused = true;
      video.dispatchEvent(new Event('pause'));
    };
    video.dispatchEvent(new Event('playing'));
  })()`);
  await expect(cue).toHaveCount(0);
}

/** Home to the rewatch card (the second card of Continue Watching), and the Play key on it. */
export async function playRewatchFromHome(page: Page, origin: string) {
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
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
}

/**
 * Watches every frame of a list of lines (LineList) from here on, with its slide at an even pace. It keeps
 * in the page: `jumps`, the lines that a frame moved further than its time allows (a slide goes over
 * `longest` px at most); `empty`, the indices of lines that stood in the window without being drawn; and
 * `highest`, the index of the topmost line that was in it.
 */
export async function watchLines(page: Page, longest: number) {
  await page.addStyleTag({ content: ':root { --transition: 100ms linear !important; }' });
  await page.evaluate(`(() => {
    const jumps = (window.jumps = []);
    let last = new Map();
    // Not the time now: the first frame can carry an earlier one.
    let then = 0;
    window.highest = Infinity;
    const empty = (window.empty = new Set());
    const look = (now) => {
      const seen = new Map();
      for (const [index, item] of document.querySelectorAll('.line-item').entries()) {
        const { top, bottom } = item.getBoundingClientRect();
        if (bottom <= 0 || top >= innerHeight) continue;
        seen.set(item, top);
        if (!item.querySelector('button')) empty.add(index);
        window.highest = Math.min(window.highest, index);
        const moved = Math.abs(top - (last.get(item) ?? top));
        if (moved > ${(longest / 100) * 1.02} * (now - then) + 20) {
          jumps.push(item.textContent.slice(0, 20) + ': ' + moved + ' px in ' + (now - then) + ' ms');
        }
      }
      last = seen;
      then = now;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  })()`);
}
