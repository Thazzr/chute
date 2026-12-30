import { expect, test, type Page } from '@playwright/test';
import { startFakeSilo, stopFakeServers, type FakeOptions } from '../fakeSilo.ts';
import { distIndexUrl } from '../paths.ts';
import { pressUntilFocused } from './support.ts';

test.afterAll(stopFakeServers);

const key = (page: Page, id: string) => page.locator('[data-focus-key="' + id + '"]');

async function open(page: Page, options: FakeOptions = { live: 'allowed' }) {
  const { origin, seen } = await startFakeSilo(options);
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
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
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
