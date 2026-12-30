import { expect, test } from '@playwright/test';
import { pickEntry } from '../bar.ts';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import { distIndexUrl } from '../paths.ts';
import { pressUntilFocused } from './support.ts';

test.afterAll(stopFakeServers);

test('Requests: a title of the library, a movie asked for and withdrawn, and a series with some of its seasons', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ requests: true }, page);
  const asked = () =>
    seen.filter(({ body }) => body).map(({ body }) => JSON.parse(body) as Record<string, unknown>);
  const focused = page.locator(':focus');
  const notice = page.getByTestId('notice');
  const send = page.getByTestId('request-actions').getByRole('button').first();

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
  await pickEntry(page, 'Anfragen');
  await expect(page.getByRole('heading', { level: 1, name: 'Anfragen' })).toBeVisible();

  // The server's order, without its row of studios and the one that has no titles.
  await expect(page.getByTestId('row-title')).toHaveText(['Filme im Trend', 'Picked by hand']);
  await expect(page.getByTestId('row-trending_movies').locator('.card')).toContainText([
    /^VerfügbarSecond TitleFilm · 2023$/,
    /^The Seventh AllotmentFilm · 2026$/,
    /^AngefragtMoss and Signal/,
    /^In ArbeitPaper Lantern Hill/,
    /^Limit erreichtFields of Tin/,
    /^GesperrtBlue Kettle Road/,
  ]);

  // A title the library has opens its own page there.
  await page.keyboard.press('ArrowDown');
  await expect(focused).toContainText('Second Title');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await page.keyboard.press('Escape');
  await expect(focused).toContainText('Second Title');

  // OK on the pill of a missing movie asks first. Back and "Abbrechen" lead back to it, and nothing was sent.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(send).toBeFocused();
  await expect(send).toHaveText('Film anfragen');
  await expect(page.getByTestId('detail-title')).toHaveText('The Seventh Allotment');
  await expect(page.getByTestId('detail-ratings')).toHaveText('TMDB 7.5');
  const question = page.getByRole('dialog', { name: 'Film anfragen?' });
  const answer = (name: string) => question.getByRole('button', { name, exact: true });
  await page.keyboard.press('Enter');
  await expect(question.getByText('The Seventh Allotment (2026)', { exact: true })).toBeVisible();
  await expect(answer('Anfragen')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(send).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(answer('Anfragen')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(answer('Abbrechen')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(send).toBeFocused();
  await expect(question).toHaveCount(0);
  expect(asked()).toEqual([]);

  // "Anfragen" sends it: the pill then says so, and another OK on it does nothing.
  await page.keyboard.press('Enter');
  await expect(answer('Anfragen')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(notice).toHaveText('Anfrage gesendet');
  await expect(send).toHaveText('Angefragt');
  await expect(send).toBeFocused();
  await expect(question).toHaveCount(0);
  await page.keyboard.press('Enter');

  // It is taken back after a question, and can be asked for again.
  await page.keyboard.press('ArrowRight');
  await expect(focused).toHaveText('Anfrage zurückziehen');
  await page.keyboard.press('Enter');
  await expect(focused).toHaveText('Behalten');
  await page.keyboard.press('ArrowDown');
  await expect(focused).toHaveText('Zurückziehen');
  await page.keyboard.press('Enter');
  await expect(notice).toHaveText('Anfrage zurückgezogen');
  await expect(send).toHaveText('Film anfragen');
  await expect(send).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(focused).toContainText('The Seventh Allotment');

  // What someone else has asked for can only be looked at, from the same pill.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Moss and Signal');
  await expect(send).toHaveText('Angefragt');
  await expect(send).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(focused).toContainText('Ada Quill');
  await page.keyboard.press('ArrowUp');
  await expect(send).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(focused).toContainText('Moss and Signal');

  // Of a series the viewer changes what is chosen, and exactly that is sent.
  await page.keyboard.press('ArrowDown');
  await expect(focused).toContainText('Lowland Weather Club');
  await page.keyboard.press('Enter');
  await expect(focused).toHaveText('Serie anfragen');
  await page.keyboard.press('Enter');
  await expect(focused).toHaveText('Staffeln 1–3 anfragen');
  const season = (number: number) => page.getByRole('checkbox', { name: `Staffel ${number}` });
  await expect(season(4)).toContainText('Kommt noch');
  await pressUntilFocused(page, 'ArrowDown', season(2));
  await page.keyboard.press('Enter');
  await expect(season(2)).not.toBeChecked();
  await pressUntilFocused(page, 'ArrowDown', season(4));
  await page.keyboard.press('Enter');
  await expect(season(4)).toBeChecked();
  await pressUntilFocused(
    page,
    'ArrowUp',
    page.getByRole('button', { name: 'Staffeln 1, 3–4 anfragen' }),
  );
  await page.keyboard.press('Enter');
  await expect(notice).toHaveText('Anfrage gesendet');
  await expect(page.getByTestId('request-seasons')).toHaveCount(0);
  await expect(send).toHaveText('Angefragt');
  await expect(send).toBeFocused();
  expect(asked()).toMatchObject([
    { media_type: 'movie', tmdb_id: 102, title: 'The Seventh Allotment' },
    { media_type: 'series', tmdb_id: 201, seasons: [1, 3, 4] },
  ]);
  expect(asked()[0]).not.toHaveProperty('seasons');

  // The card it came from now says so.
  await page.keyboard.press('Escape');
  await expect(focused).toContainText('Lowland Weather Club');
  await expect(focused.getByTestId('card-pill-corner')).toHaveText('Angefragt');
});
