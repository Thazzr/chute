import { expect, type Page } from '@playwright/test';
import { openFromBar } from '../bar.ts';
import { activate, DIALOG, LARGE_TEXT, RICH, screenTest, setUpAudits, tab } from './harness.ts';

setUpAudits();

const openRequests = async (page: Page) => {
  await openFromBar(page, 'Entdecken', 'Anfragen');
  await expect(page.getByTestId('row-picked')).toBeVisible();
};
const openTitle = async (page: Page, title: RegExp) => {
  await openRequests(page);
  await activate(page, page.getByRole('button', { name: title }).first());
  await expect(page.getByTestId('request-actions')).toBeVisible();
};
// The viewer has asked for it, so that its page has the second button as well.
const openMovie = async (page: Page, origin: string) => {
  await page.request.post(`${origin}/api/v2/requests`, { data: { tmdb_id: 102 } });
  await openTitle(page, /The Seventh Allotment/);
  await expect(tab(page, 'Anfrage zurückziehen')).toBeVisible();
};
// The library has a part of it, so that its seasons have the longest words.
const openSeries = (page: Page) => openTitle(page, /Night Bus Society/);
const openSeasons = async (page: Page) => {
  await openSeries(page);
  await activate(page, tab(page, 'Serie anfragen'));
  await expect(page.getByTestId('request-seasons')).toBeVisible();
};

const openYours = async (page: Page) => {
  await openRequests(page);
  await activate(page, page.getByRole('tab', { name: /^Deine/ }));
  await expect(page.getByTestId('my-requests')).toBeVisible();
};

const openBarred = async (page: Page) => {
  await openFromBar(page, 'Entdecken', 'Anfragen');
  await expect(page.getByTestId('my-requests')).toBeVisible();
};

for (const [size, server] of [
  ['', RICH],
  [' in large text', LARGE_TEXT],
] as const) {
  const options = { ...server, requests: true };
  screenTest(`requests${size}`, options, openRequests);
  screenTest(`your requests${size}`, { ...options, requested: true }, openYours);
  screenTest(
    `requests of a barred profile${size}`,
    { ...options, requested: true, barred: true },
    openBarred,
  );
  screenTest(`page of a movie to request${size}`, options, openMovie);
  screenTest(`page of a series to request${size}`, options, openSeries);
  screenTest(`choice of seasons${size}`, options, openSeasons, DIALOG);
}
