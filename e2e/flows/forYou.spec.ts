import { expect, test } from '@playwright/test';
import { pickEntry } from '../bar.ts';
import { distIndexUrl } from '../paths.ts';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';

test.afterAll(stopFakeServers);

test('For You: into the second row, its full list and back to that card, and a title and back to its card', async ({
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
  for (const name of ['Filme', 'Serien', 'Entdecken']) {
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('button', { name, exact: true })).toBeFocused();
  }
  await pickEntry(page, 'Für dich');
  await expect(page.getByRole('heading', { level: 1, name: 'Für dich' })).toBeVisible();
  await expect(page.getByTestId('taste-card')).toContainText('Krimi, Drama');
  await expect(page.getByTestId('row-title')).toHaveText([
    'Weil du Krimi magst',
    'Beliebt auf diesem Server',
    'Picked by hand',
  ]);

  // The first row leaves the heading and the bar where they are; the second one takes their place.
  const watchTonight = page.getByRole('button', { name: 'Heute Abend' });
  await page.keyboard.press('ArrowDown');
  await expect(watchTonight).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator(':focus')).toContainText('First Title');
  await page.keyboard.press('ArrowUp');
  await expect(watchTonight).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator(':focus')).toContainText('First Title');
  await expect(page.getByTestId('topbar')).toHaveAttribute('data-hidden', 'false');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator(':focus')).toContainText('Second Title');
  await expect(page.getByTestId('topbar')).toHaveAttribute('data-hidden', 'true');

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const explore = page.getByRole('button', { name: 'Alle entdecken: Beliebt auf diesem Server' });
  await expect(explore).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('section-grid-title')).toHaveText('Beliebt auf diesem Server');
  await expect(page.locator(':focus')).toContainText('Pick 1');
  await page.keyboard.press('Escape');
  await expect(explore).toBeFocused();

  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-hero')).toContainText('Second Title');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('row-popular:popular:').locator(':focus')).toContainText(
    'Second Title',
  );
});
