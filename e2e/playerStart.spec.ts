import { expect, test } from '@playwright/test';
import { distIndexUrl } from './paths.ts';
import { startFakeSilo, stopFakeServers } from './fakeSilo.ts';

test.afterAll(stopFakeServers);

test.use({ viewport: { width: 1920, height: 1080 } });

test('the start of a playback shows the loading cue without a gap until the first frame plays', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  await expect(page.getByTestId('season-rail')).toBeVisible();

  // Every animation frame from here on: is a player layer up, and is the cue missing from it?
  await page.evaluate(`
    window.cueGaps = [];
    window.stopSampling = false;
    const begun = performance.now();
    const tick = () => {
      const layer = document.querySelector('[data-testid="player-loading"], [data-testid="player"]');
      if (layer && !document.querySelector('[data-testid="player-cue"]')) {
        window.cueGaps.push(Math.round(performance.now() - begun));
      }
      if (!window.stopSampling) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  `);

  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  // Longer than the spinner's delay, so a late cue would have shown by now.
  await expect(page.getByTestId('player-cue')).toBeVisible();
  await page.waitForTimeout(1500);
  const gaps = await page.evaluate<number[]>('window.stopSampling = true; window.cueGaps');
  expect(gaps, 'frames with a player layer and no cue').toEqual([]);

  // The first frame ends the cue.
  await page.evaluate("document.querySelector('video').dispatchEvent(new Event('playing'))");
  await expect(page.getByTestId('player-cue')).toHaveCount(0);
});
