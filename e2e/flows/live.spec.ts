import { expect, test, type Page } from '@playwright/test';
import { startFakeSilo, stopFakeServers, type FakeOptions } from '../fakeSilo.ts';
import { distIndexUrl } from '../paths.ts';
import { pressUntilFocused } from './support.ts';

test.afterAll(stopFakeServers);

const key = (page: Page, id: string) => page.locator('[data-focus-key="' + id + '"]');

async function open(page: Page, options: FakeOptions = { live: 'allowed' }) {
  const { origin, seen } = await startFakeSilo({ playerTracks: true, ...options });
  const prefix = '/api/v2/tv/';
  const calls = () =>
    seen
      .filter(({ path }) => path.startsWith(prefix))
      .map(({ method, path }) => method + ' ' + path.slice(prefix.length));
  await page.goto(distIndexUrl + '?server=' + origin);
  await expect(page.getByLabel(/^(Serveradresse|Server address)$/)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(key(page, 'shell-tab-home')).toBeFocused({ timeout: 10_000 });
  await expect.poll(calls).toContain('GET capabilities');
  return { calls, seen };
}

for (const access of ['missing', 'denied'] as const) {
  test('Live TV stays hidden when the capability is ' + access, async ({ page }) => {
    const { calls } = await open(page, { live: access === 'missing' ? undefined : access });
    await expect(page.getByTestId('hero-title')).toHaveText('Second Title');
    await expect(key(page, 'shell-tab-live')).toHaveCount(0);
    expect(calls()).toEqual(['GET capabilities']);
  });
}

test('Live TV opens the timed guide, reads a program, and returns focus without tuning', async ({
  page,
}) => {
  const { calls, seen } = await open(page);
  await pressUntilFocused(page, 'ArrowRight', key(page, 'shell-tab-series'));
  await page.keyboard.press('ArrowRight');
  await expect(key(page, 'shell-tab-live')).toBeFocused();
  await expect(key(page, 'shell-tab-home')).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('ArrowRight');
  await expect(key(page, 'shell-tab-discover')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(key(page, 'shell-tab-live')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(key(page, 'live:1:0')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(key(page, 'live-full')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const program = key(page, 'live:1:0');
  await expect(program).toBeFocused();
  await expect(program).toContainText('Northern Lights');
  await page.keyboard.press('ArrowRight');
  const later = key(page, 'live:1:1');
  await expect(later).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(later).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(program).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(key(page, 'live:2:0')).toBeFocused();
  // This channel's long name must not push its row off the time scale: it would tell a wrong time.
  const left = async (id: string) => (await key(page, id).boundingBox())!.x;
  expect(await left('live:2:0')).toBe(await left('live:1:0'));
  await page.keyboard.press('ArrowRight');
  await expect(key(page, 'live:2:1')).toBeFocused();
  const start = () => seen.filter(({ path }) => path === '/api/v2/tv/guide').at(-1)?.search;
  const firstWindow = start();
  const initialTicks = await page.locator('.live-guide-time').textContent();
  await page.keyboard.press('ArrowRight');
  await expect(key(page, 'live:2:0')).toBeFocused();
  expect(start()).not.toBe(firstWindow);
  await expect(page.locator('.live-guide-time')).not.toHaveText(initialTicks!);
  await page.keyboard.press('ArrowLeft');
  await expect(key(page, 'live:2:1')).toBeFocused();
  await expect(page.locator('.live-guide-time')).toHaveText(initialTicks!);
  await page.keyboard.press('ArrowLeft');
  await expect(key(page, 'live:2:0')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(key(page, 'live:2:-1')).toBeFocused();
  expect(calls()).toContain('GET guide');
  expect(calls().every((call) => call.startsWith('GET '))).toBe(true);
});

/**
 * Holds the answer to the channel list until the returned function is called. It is set before the
 * page loads: the first route of a page that has loaded can miss a request made right after it,
 * which then goes past it to the server.
 */
async function holdChannels(page: Page) {
  let answer!: () => void;
  const ready = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/v2/tv/channels?*', async (route) => {
    await ready;
    await route.continue();
  });
  return answer;
}

async function checkChannelList(page: Page, answer: () => void) {
  await page.keyboard.press('ArrowDown');
  const list = page.locator('.live-channel-list');
  await expect(key(page, 'live-cancel')).toBeFocused();
  await expect(list.getByRole('button')).toHaveCount(1);
  const placeholders = list.locator('.skeleton');
  await expect(placeholders).toHaveCount(8);
  const rows = await placeholders.evaluateAll((items) =>
    items.map((item) => {
      const { width, height, top, bottom } = item.getBoundingClientRect();
      const win = item.ownerDocument.defaultView!;
      const style = win.getComputedStyle(item);
      const visible =
        top >= 0 &&
        bottom <= win.innerHeight &&
        item.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
        style.backgroundColor !== 'rgba(0, 0, 0, 0)';
      const inert = item.tabIndex < 0 && style.pointerEvents === 'none';
      return { width, height, top, visible, inert };
    }),
  );
  answer();
  const channels = list.locator('button[aria-pressed]');
  await expect(channels.first()).toBeFocused();
  const { width, height, y } = (await channels.first().boundingBox())!;
  const step = (await channels.nth(1).boundingBox())!.y - y;
  for (const [i, row] of rows.entries()) {
    const top = rows[0]!.top + i * step;
    expect(row).toEqual({ width, height, top, visible: true, inert: true });
  }
  await page.keyboard.press('Escape');
  await expect(key(page, 'live-toggle')).toBeFocused();
}

for (const width of [1920, 1280]) {
  test(
    'Live TV guide tunes a scheduled library file and Back stops it at ' + width + ' px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: (width * 9) / 16 });
      const answerChannels = await holdChannels(page);
      const { calls, seen } = await open(page);
      await pressUntilFocused(page, 'ArrowRight', key(page, 'shell-tab-live'));
      await page.keyboard.press('Enter');
      await expect(key(page, 'live:1:0')).toBeVisible();
      await page.keyboard.press('ArrowDown');
      await expect(key(page, 'live-full')).toBeFocused();
      await page.keyboard.press('ArrowDown');
      const program = key(page, 'live:1:0');
      await expect(program).toBeFocused();
      await expect(program).toContainText('Northern Lights');
      await page.keyboard.press('Enter');
      await expect(key(page, 'live-toggle')).toBeFocused();
      const start = () => seen.find((call) => call.path === '/api/v2/playback/start');
      await expect.poll(start).toBeDefined();
      const request = JSON.parse(start()!.body);
      expect(request).toMatchObject({
        protocol_version: 3,
        origin: 'tv',
        progress_persistence: 'client',
        file_id: 'file-m2',
        start_position: expect.any(Number),
      });
      expect(request.start_position).toBeGreaterThanOrEqual(600);
      expect(calls().filter((call) => call === 'POST channels/1/tune')).toHaveLength(1);
      await checkChannelList(page, answerChannels);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('live-player')).toHaveCount(0);
      await expect(program).toBeFocused();
      for (let n = 2; n <= 7; n++) {
        await page.keyboard.press('ArrowDown');
        await expect(key(page, 'live:' + n + ':0')).toBeFocused();
        await expect(key(page, 'live:' + n + ':0')).toBeInViewport({ ratio: 0.99 });
      }
      await expect
        .poll(() =>
          seen.some(
            (item) => item.path === '/api/v2/playback/e2e-session' && item.method === 'DELETE',
          ),
        )
        .toBe(true);
    },
  );
}

test('Live TV from a Home row opens a live session, plays its HLS URL and stops on exit', async ({
  page,
}) => {
  const { calls, seen } = await open(page, { live: 'allowed', titleArt: true });
  const card = page.getByRole('button', { name: /City News.*Morning Edition/ });
  await expect(card).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(card).toBeFocused();
  await expect(page.getByTestId('live-hero')).toContainText('Morning Edition');
  await page.keyboard.press('Enter');
  await expect(key(page, 'live-toggle')).toBeFocused();
  await expect.poll(calls).toContain('GET media/master.m3u8');
  await expect.poll(calls).toContain('POST sessions/air/heartbeat');
  expect(seen.find(({ path }) => path === '/api/v2/tv/media/master.m3u8')).toMatchObject({
    authorization: undefined,
    profileId: undefined,
    search: '',
  });
  expect(calls()).toContain('POST channels/2/session');
  await page.keyboard.press('ArrowDown');
  const channels = page.locator('.live-channel-list button[aria-pressed]');
  await expect(channels).toHaveCount(6);
  await expect(channels.first()).toContainText('City News');
  await page.keyboard.press('Escape');
  await pressUntilFocused(page, 'ArrowLeft', key(page, 'live-lists'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'City', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await pressUntilFocused(page, 'ArrowUp', key(page, 'live-filter-0'));
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /^(Favorites|Favoriten)$/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(channels).toHaveCount(3);
  await expect(channels.first()).toBeFocused();
  await expect(channels.first()).toContainText('Harbor Films');
  expect(calls()).not.toContain('POST channels/1/tune');
  await page.keyboard.press('PageUp');
  await expect.poll(calls).toContain('POST channels/1/tune');
  await expect(key(page, 'live-toggle')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('live-player')).toHaveCount(0);
  await expect(card).toBeFocused();
  await expect(key(page, 'shell-tab-home')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('live-player')).toHaveCount(0);
  await expect.poll(calls).toContain('DELETE sessions/air');
});

for (const locale of ['en-US', 'de-DE']) {
  test.describe('720p Live tab in ' + locale, () => {
    test.use({ locale });
    for (const largeText of [false, true]) {
      test(
        'fits beside the group menus at ' + (largeText ? 'extra-large' : 'standard') + ' text size',
        async ({ page }) => {
          await page.setViewportSize({ width: 1280, height: 720 });
          await open(page, {
            live: 'allowed',
            largeText,
            name: 'A deliberately long synthetic media server name',
          });
          await expect(key(page, 'shell-tab-live')).toBeVisible();
          const bar = page.getByTestId('topbar');
          await expect
            .poll(() =>
              bar.evaluate((el) => {
                const win = el.ownerDocument.defaultView!;
                return win.getComputedStyle(el).getPropertyValue('--text-scale').trim();
              }),
            )
            .toBe(largeText ? '1.25' : '1');
          const bounds = await bar.evaluate((el) => {
            const controls = [...el.querySelectorAll('.tabs button, .topbar-end > *')];
            const boxes = controls.map((c) => c.getBoundingClientRect());
            return {
              count: boxes.length,
              fits: boxes.every(
                (r, i) =>
                  r.width > 0 &&
                  r.left >= 0 &&
                  r.right <= 1280 &&
                  (i === 0 || r.left >= boxes[i - 1]!.right - 1),
              ),
            };
          });
          expect(bounds).toEqual({ count: 9, fits: true });
          await expect(key(page, 'shell-tab-discover')).toHaveAttribute('aria-haspopup', 'menu');
          await expect(key(page, 'shell-tab-yourStuff')).toHaveAttribute('aria-haspopup', 'menu');
        },
      );
    }
  });
}
