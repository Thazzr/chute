import { expect, test } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';

test.afterAll(stopFakeServers);

test('an error outside drawing is recorded on the TV, without the address it quotes', async ({
  page,
}) => {
  const { origin } = await startFakeSilo();
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  // Thrown by a script of the test: this shows that the app listens. Of an error in the bundle itself,
  // which is loaded from file://, this Chromium tells the page no more than "Script error.".
  await page.evaluate((address) => {
    setTimeout(() => {
      throw new RangeError(`GET ${address}/api/v2/items?token=abc failed`);
    });
  }, origin);

  await expect
    .poll(() => page.evaluate(`JSON.parse(localStorage.getItem('chute.failures') ?? '[]')`))
    .toMatchObject([{ kind: 'error', name: 'RangeError', message: 'GET <url> failed' }]);
});
