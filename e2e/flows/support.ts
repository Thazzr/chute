import { expect, type Page } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { pressPlayKey, startFakeSilo, type FakeOptions } from '../fakeSilo.ts';

/** Signs in to the fake server with the keys and opens the settings from the avatar menu. */
export async function openSettingsFromHome(page: Page, origin: string) {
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
  await expect(page.getByTestId(seasons === 1 ? 'episode-grid' : 'season-rail')).toBeVisible();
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
  const { origin } = await startFakeSilo(options);
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
}

/**
 * No media plays in the fake server: the video element gets a playhead of its own, which the test
 * moves, and the events the player listens to are sent by hand. Call it once per episode that
 * starts (every episode has a new element).
 */
export async function armVideo(page: Page) {
  await page.evaluate(`(() => {
    const video = document.querySelector('video');
    let time = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: (value) => { time = value; },
      configurable: true,
    });
    window.__moveTo = (seconds) => {
      time = seconds;
      video.dispatchEvent(new Event('timeupdate'));
    };
    window.__endVideo = () => video.dispatchEvent(new Event('ended'));
    video.dispatchEvent(new Event('playing'));
  })()`);
}
export const moveTo = (page: Page, seconds: number) => page.evaluate(`window.__moveTo(${seconds})`);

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
