import { expect, type Page } from '@playwright/test';
import type { FakeOptions } from '../fakeSilo.ts';
import { activate, LARGE_TEXT, RICH, screenTest, setUpAudits, tab } from './harness.ts';

setUpAudits();

screenTest('search', RICH, async (page) => {
  await activate(page, tab(page, 'Suche'));
  await expect(page.getByTestId('search-hint')).toBeVisible();
});

const openResults = async (page: Page) => {
  await activate(page, tab(page, 'Suche'));
  for (const letter of ['s', 'a', 'g']) await activate(page, page.getByTestId(`osk-${letter}`));
  await expect(page.getByTestId('row-search-boxsets')).toBeVisible();
};
screenTest('search results', RICH, openResults);
screenTest('search results in large text', LARGE_TEXT, async (page) => {
  await openResults(page);
  // The walk starts in the titles, which move the rows above them out of the way. (The row of people
  // lies below a 720 px window at every text size.)
  await page.getByTestId('search-page').locator('.card-grid').first().focus();
});

// What a profile that may request titles finds: in its own segment, in the row under the library's titles,
// and below a person where the library has no title for the text.
const search = async (page: Page, text: string) => {
  await activate(page, tab(page, 'Suche'));
  for (const letter of text) await activate(page, page.getByTestId(`osk-${letter}`));
};
const inTheGrid = (page: Page, title: string) =>
  page.getByTestId('grid-track').locator('.card', { hasText: title });
const MAY_REQUEST: FakeOptions = { ...LARGE_TEXT, requests: true };
screenTest('search for titles to request in large text', MAY_REQUEST, async (page) => {
  await search(page, 'ti');
  await activate(page, page.getByRole('tab', { name: 'Anfragen' }));
  await expect(inTheGrid(page, 'Fields of Tin')).toBeVisible();
});
screenTest('search results with titles to request in large text', MAY_REQUEST, async (page) => {
  await search(page, 'ti');
  await expect(page.getByTestId('row-search-requests')).toBeAttached();
  await page.getByTestId('grid-track').locator('.card').first().focus();
});
screenTest(
  'search results with a person and titles to request in large text',
  MAY_REQUEST,
  async (page) => {
    await search(page, 'or');
    await expect(page.getByTestId('row-search-people')).toBeVisible();
    await expect(inTheGrid(page, 'Orchard on Stilts')).toBeAttached();
    await inTheGrid(page, 'Orchard on Stilts').focus();
  },
);
